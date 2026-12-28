package app.frameroom.mesh;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.LinkAddress;
import android.net.RouteInfo;
import android.os.Build;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.Socket;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Companion adapter for the Mesh transport. The APK shares its TLS and address policy sources. */
public final class RoomTransport {
    public interface Sink {void emit(JSONObject event,Runnable consumed);}
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ConnectivityManager manager;
    private final Sink sink;
    private final boolean resumeEnabled;
    private String lastResumeList="";
    private boolean lastResumeMobile;
    private boolean monitoring,open,closing,watchingLan,localWithVpn;
    private final java.util.Set<Network> usableLan=new java.util.concurrent.CopyOnWriteArraySet<>();
    private LocalVpnLan lastLocal;
    private volatile LocalVpnLan incomingLocal;
    private String lastVia="other";
    // Android can replace Wi-Fi with cellular while retaining the same
    // default VPN, addresses and routes. Re-evaluate failed dials in that case.
    private String via(CellularRoute.State state){
        if(!"vpn".equals(state.type)||state.network==null)return "other";
        try{
            NetworkCapabilities caps=manager.getNetworkCapabilities(state.network);
            if(!VpnRoute.tunnel(caps))return "other";
            boolean wifi=caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            boolean cell=caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
            boolean eth=caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            if((wifi?1:0)+(cell?1:0)+(eth?1:0)!=1)return "other";
            return wifi?"wifi":cell?"mobile":"ethernet";
        }catch(RuntimeException unavailable){return "other";}
    }
    private LocalVpnLan localSnapshot(){return LocalVpnLan.capture(manager,usableLan);}
    private Network selected;
    private CellularRoute.State last;
    private Map<List<?>,Integer> lastPaths=Collections.emptyMap();
    private final java.util.Set<Network> blockedNetworks=new java.util.HashSet<>();
    private Network defaultNetwork;
    private boolean lastBlocked;
    private MeshLink active;
    private RoomHost host;
    private IncomingNetwork incoming,lastOffer;
    private boolean hostConfirmed;
    private volatile boolean hostingAllowed;
    private RoomMeet meet;
    private MeetNetwork meetNetwork;
    // A single owner may open the fixed UDP socket. Other friends keep a
    // foreground WebRTC lease with no sockets and no permission to install APKs.
    private final Map<String,RoomMeet> onlineFriends=new java.util.HashMap<>();
    private final Map<String,MeetNetwork> friendNetworks=new java.util.HashMap<>();
    private void endFriend(String sid,String reason){
        RoomMeet old=onlineFriends.remove(sid);
        friendNetworks.remove(sid);
        if(old!=null){
            old.stop(reason);
            if(last!=null)emit(event("meetClosed","sid",sid,"reason",reason));
        }
    }
    private void endFriends(String reason){
        for(String id:new java.util.ArrayList<>(onlineFriends.keySet()))endFriend(id,reason);
    }

    private void endMeet(String reason){
        RoomMeet old=meet;
        meet=null;meetNetwork=null;
        if(old==null)return;
        old.stop(reason);
        if(last!=null)emit(event("meetClosed","sid",old.sid,"reason",reason));
    }
    public void pauseMeet(){endFriends("background");endMeet("background");}
    public void pauseResume(){endFriends("background");if(meet!=null&&meet.resume)endMeet("background");}
    public String meetForCopy(String sid,String value){
        if(meet==null||!meet.sid.equals(sid)||!meetInvitation(value))return null;
        String list=meet.invitationList();
        return list!=null&&value.substring(value.lastIndexOf('|')+1).equals(list)?value:null;
    }
    // Ordinary invitations require a gesture or a successful scan. Only the
    // packaged Mesh client can request an automatic foreground session.
    public void meet(String sid,boolean allowLan){meet(sid,allowLan,false);}
    public void resumeMeet(String sid){resumeMeet(sid,false);}
    public void meet(String sid,boolean allowLan,boolean relayOnly){meet(sid,allowLan,false,relayOnly);}
    public void resumeMeet(String sid,boolean relayOnly){meet(sid,false,true,relayOnly);}
    private void meet(String sid,boolean allowLan,boolean resume,boolean relayOnly){
        if(last==null||sid==null||!sid.matches("[0-9a-f]{8,32}"))return;
        if(resume&&!resumeEnabled||relayOnly&&!hybrid){emit(event("meetClosed","sid",sid,"reason","listen"));return;}
        boolean rtc=hybrid&&relayOnly&&resume;
        if(meet!=null&&meet.sid.equals(sid)||onlineFriends.containsKey(sid))return;
        if(host!=null||active!=null||(!rtc&&meet!=null)||extra!=null||rtc&&onlineFriends.size()>=5){
            emit(event("meetClosed","sid",sid,"reason","busy"));return;
        }
        IncomingNetwork offer=IncomingNetwork.capture(manager,null,null);
        if(!monitoring||offer.network==null||blockedNetworks.contains(offer.network)){
            String reason=!monitoring?"unknown":offer.network==null?offer.issue:"blocked";
            emit(event("meetClosed","sid",sid,"reason",reason));return;
        }
        MeetNetwork source;
        try{source=resume?MeetNetwork.resume(manager,offer):
            new MeetNetwork(manager,offer,usableLan,allowLan&&watchingLan,false,resumeEnabled);}
        catch(RuntimeException unavailable){emit(event("meetClosed","sid",sid,"reason","changed"));return;}
        if(source.sources.isEmpty()&&!hybrid){
            emit(event("meetClosed","sid",sid,"reason","listen"));return;
        }
        if(rtc){
            RoomMeet friend=new RoomMeet(sid,Collections.emptyMap(),source,(e,done)->ui.post(()->{
                if(friendNetworks.get(sid)!=source){if(done!=null)done.run();return;}
                if("meetClosed".equals(e.opt("type"))){onlineFriends.remove(sid);friendNetworks.remove(sid);}
                sink.emit(e,done);
            }),true,true);
            friendNetworks.put(sid,source);onlineFriends.put(sid,friend);
            friend.start();
            return;
        }
        newPair();
        meetNetwork=source;
        meet=new RoomMeet(sid,relayOnly?Collections.emptyMap():source.sources,source,(e,done)->ui.post(()->{
            if(meetNetwork!=source){if(done!=null)done.run();return;}
            if("meetClosed".equals(e.opt("type"))){meet=null;meetNetwork=null;}
            sink.emit(e,done);
        }),resume,hybrid);
        meet.start();
    }
    public static boolean meetInvitation(String value){
        if(value==null||value.length()>460)return false;
        String[] parts=value.split("[|]",-1);
        if(parts.length!=5||!"FRU2".equals(parts[0])||!parts[1].matches("[1-9][0-9]{9}")||
                !parts[2].matches("[0-9a-f]{64}")||!parts[3].matches("[A-Za-z0-9_-]{87}"))return false;
        if(parts[4].isEmpty())return true;
        java.util.HashSet<String> rows=new java.util.HashSet<>();
        for(String row:parts[4].split(";",-1)){
            String[] item=row.split(",",-1);
            if(item.length!=3||!item[0].matches("LV?|MV?|V")||!rows.add(row)||rows.size()>5)return false;
            String tag=item[0].startsWith("L")?"FRM1":item[0].startsWith("M")?"FRM2":"FRM3";
            Ticket ticket=parse(tag+"|"+item[1]+"|"+item[2]+"|"+parts[2]+"|"+parts[2]);
            if(ticket==null||ticket.port<1024)return false;
        }
        return true;
    }
    private RoomPaths extra,drainingPath;
    private Network extraNetwork,drainingNetwork;
    private boolean pathStarted;
    private void cancelDrain(){
        if(drainingPath!=null)drainingPath.stop();
        drainingPath=null;drainingNetwork=null;
    }
    private void stopExtra(){stopExtra(false);}
    private void stopExtra(boolean graceful){
        RoomPaths old=extra;
        Network network=extraNetwork;
        extra=null;extraNetwork=null;
        if(host!=null)host.reserve(false);
        if(old==null)return;
        if(!graceful||blockedNetworks.contains(network)){old.stop();return;}
        if(old.finish()){
            drainingPath=old;drainingNetwork=network;
            ui.postDelayed(()->{if(drainingPath==old)cancelDrain();},400);
        }
    }
    private void primaryLost(){
        if(extra!=null)extra.primaryLost();
    }
    private void newPair(){
        cancelDrain();
        stopExtra();
        pathStarted=false;
    }
    private void changedPath(){
        if(extra!=null)extra.changed();
        stopExtra();
    }
    private static boolean source(LinkProperties link,InetAddress local,InetAddress peer){
        if(link==null)return false;
        boolean found=false;
        for(LinkAddress addr:link.getLinkAddresses()){
            if(addr.getAddress().equals(peer))return false;
            if(addr.getAddress().equals(local)&&(addr.getFlags()&(0x08|0x20|0x40))==0)found=true;
        }
        return found;
    }
    // Capture a policy independent of the primary socket lifetime. In particular,
    // closing TCP must not unbind an authenticated reverse channel from its VPN.
    private RoomPaths.Policy pathPolicy(Network network,MeshLink outgoing,IncomingNetwork original,
                                         LocalVpnLan split,InetAddress local,InetAddress peer){
        MeshLink.Route route;
        if(split!=null)route=split.select(peer).route;
        else if(outgoing!=null)route=null; // Its existing route includes the actual CLAT/NAT64 mapping.
        else if("vpn".equals(original.type))route=VpnRoute.select(manager,network,peer);
        else if("cellular".equals(original.type))route=CellularRoute.select(manager,network,peer).route;
        else route=lan(network);
        return new RoomPaths.Policy(){
            @Override public boolean valid(){
                if(!network.equals(manager.getActiveNetwork()))return false;
                if(split!=null){
                    return route!=null&&route.valid()&&!"mobile".equals(via(CellularRoute.inspect(manager)))&&
                        (outgoing!=null?outgoing.current():split.allowsPeer(local,peer));
                }
                if(outgoing!=null?!outgoing.current():route==null||!route.valid())return false;
                if(!original.same(IncomingNetwork.capture(manager,null,null)))return false;
                LinkProperties link=manager.getLinkProperties(network);
                if("vpn".equals(original.type)&&VpnRoute.resolve(link,peer,local)==null)return false;
                return source(link,local,peer);
            }
            @Override public void bind(Socket socket)throws IOException{
                if(split==null)network.bindSocket(socket);
            }
            @Override public void bind(java.net.DatagramSocket socket)throws IOException{
                if(split==null)network.bindSocket(socket);
            }
        };
    }
    private void pathCommand(String sid,String op,JSONObject message){
        String id=field(message,"path");
        if(!"roomPathStart".equals(op)){
            if(extra==null||!extra.sid.equals(sid)||!extra.path.equals(id))return;
            if("roomPathStop".equals(op))stopExtra(true);
            else{
                extra.command(op,message);
                if("roomPathConfirm".equals(op)&&host!=null&&extra.confirmed())host.reserve(true);
            }
            return;
        }
        if(pathStarted||extra!=null||!id.matches("[0-9a-f]{32}"))return;
        Socket channel;
        Network network;
        LocalVpnLan split;
        if(host!=null&&host.sid.equals(sid)){
            Object epoch=message.opt("epoch");
            if(!(epoch instanceof Integer))return;
            channel=host.channel((int)epoch);
            if(channel==null)return;
            network=incoming.network;
            split=incomingLocal!=null&&incomingLocal.endpoints.containsKey(channel.getLocalAddress())?incomingLocal:null;
        }else if(active!=null&&open&&!closing&&active.sid.equals(sid)){
            channel=active.channel();
            if(channel==null)return;
            network=selected;
            split=localWithVpn?localSnapshot():null;
        }else return;
        pathStarted=true;
        InetAddress local=channel.getLocalAddress(),peer=channel.getInetAddress();
        IncomingNetwork source=IncomingNetwork.capture(manager,null,null);
        if(network==null||!network.equals(source.network)||blockedNetworks.contains(network)||
                split!=null&&!Boolean.TRUE.equals(message.opt("allowLan"))){
            for(String kind:new String[]{"udp","reverse"})
                emit(event("pathDown","sid",sid,"path",id,"kind",kind,"reason","unavailable"));
            return;
        }
        String mode=split!=null?"L":"vpn".equals(source.type)?"V":"cellular".equals(source.type)?"M":"L";
        extraNetwork=network;
        extra=new RoomPaths(sid,id,local,peer,mode,active!=null,pathPolicy(network,active,source,split,local,peer),
            task->ui.post(task),(event,done)->{
                if(host!=null&&"pathDown".equals(event.opt("type"))&&"reverse".equals(event.opt("kind")))
                    host.reserve(false);
                sink.emit(event,done);
            });
        extra.start();
    }

    private String listenIssue(IncomingNetwork offer){
        return !monitoring?"unknown":blockedNetworks.contains(offer.network)?"blocked":offer.issue;
    }
    private boolean live(IncomingNetwork offer){
        LocalVpnLan split=incomingLocal;
        return hostingAllowed&&offer.same(IncomingNetwork.capture(manager,null,null))&&
            (split==null||split.same(localSnapshot()));
    }
    private void stopHost(String reason){
        RoomHost old=host;
        hostingAllowed=false;
        host=null;incoming=null;incomingLocal=null;hostConfirmed=false;
        if(old!=null){
            stopExtra();
            old.stop(reason);
            if(last!=null)closed(old.sid,reason);
        }
    }
    public void pauseInvitations(){
        if(host!=null&&!hostConfirmed)stopHost("background");
    }
    public String invitationForCopy(String sid){
        if(host==null||!host.sid.equals(sid)||!live(incoming))return null;
        return host.ticketForCopy();
    }
    // Called only after the Activity has verified an explicit foreground gesture.
    public void listen(String sid){listen(sid,false);}
    public void listen(String sid,boolean allowLan){
        if(last==null||sid==null||!sid.matches("[0-9a-f]{8,32}"))return;
        if(meet!=null){closed(sid,"busy");return;}
        if(host!=null||active!=null){
            if(host!=null&&host.sid.equals(sid)||active!=null&&active.sid.equals(sid))return;
            closed(sid,"busy");return;
        }
        IncomingNetwork offer=IncomingNetwork.capture(manager,null,null);
        LocalVpnLan option=allowLan&&"vpn".equals(offer.type)&&!"mobile".equals(via(last))?localSnapshot():null;
        final LocalVpnLan split=option!=null&&!option.endpoints.isEmpty()?option:null;
        String issue=listenIssue(offer);
        if(!issue.isEmpty()&&!("vpn".equals(issue)&&split!=null)){
            closed(sid,"blocked".equals(issue)?"blocked":"listen");return;
        }
        newPair();
        incoming=offer;
        incomingLocal=split;
        Map<java.net.InetAddress,String> listeners=new java.util.LinkedHashMap<>(offer.endpoints);
        if(split!=null)listeners.putAll(split.endpoints);
        hostingAllowed=true;
        hostConfirmed=false;
        final int[] ignoredEpoch={0};
        host=new RoomHost(sid,listeners,(message,consumed)->ui.post(()->{
            if(host==null||incoming!=offer){
                if(consumed!=null)consumed.run();
                return;
            }
            String type=field(message,"type");
            // A candidate may already have completed admission on a worker
            // when UI confirmation of the reverse channel arrives.
            Object epoch=message.opt("epoch");
            if(epoch instanceof Integer){
                if("open".equals(type)&&extra!=null&&extra.confirmed()){
                    ignoredEpoch[0]=(int)epoch;
                    host.drop(ignoredEpoch[0]);
                }
                if(ignoredEpoch[0]==(int)epoch){
                    if(consumed!=null)consumed.run();
                    return;
                }
            }
            if("lost".equals(type)||"closed".equals(type))primaryLost();
            else if("open".equals(type))newPair();
            if("closed".equals(type)){
                host=null;incoming=null;incomingLocal=null;hostConfirmed=false;hostingAllowed=false;
            }else if(("ticket".equals(type)||"open".equals(type))&&!live(offer)){
                if(consumed!=null)consumed.run();
                stopHost("changed");return;
            }
            sink.emit(message,consumed);
        }),()->live(offer),(local,peer)->split==null||!split.endpoints.containsKey(local)||split.allowsPeer(local,peer));
        host.start();
    }
    private void hostCommand(String op,JSONObject message){
        if("roomClose".equals(op)){stopHost("closed");return;}
        Object id=message.opt("epoch");
        if(!(id instanceof Integer)||(int)id<=0)return;
        int epoch=(int)id;
        switch(op){
            case "roomSend":host.send(epoch,field(message,"data"));break;
            case "roomDrop":host.drop(epoch);break;
            case "roomRotate":host.rotate(epoch,field(message,"token"));break;
            case "roomConfirm":
                host.confirm(epoch);
                hostConfirmed=host.connected();
                break;
        }
    }
    private String translation="";

    public RoomTransport(Context context,Sink sink){this(context,sink,false);}
    private final boolean hybrid;
    public RoomTransport(Context context,Sink sink,boolean meshOnly){
        this(context,sink,meshOnly,false);
    }
    public RoomTransport(Context context,Sink sink,boolean meshProfiles,boolean hybrid){
        this.hybrid=hybrid;
        resumeEnabled=meshProfiles;
        this.sink=sink;
        manager=context.getSystemService(ConnectivityManager.class);
        try{manager.registerDefaultNetworkCallback(monitor,ui);monitoring=true;}
        catch(RuntimeException unavailable){/* Never start a connection without change detection. */}
        if(monitoring&&Build.VERSION.SDK_INT>=33)try{
            android.net.NetworkRequest request=new android.net.NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET).build();
            // Observe existing networks only. Never request or activate one.
            manager.registerNetworkCallback(request,lanMonitor,ui);
            watchingLan=true;
        }catch(RuntimeException unavailable){/* Strict VPN only. */}
    }
    private final ConnectivityManager.NetworkCallback lanMonitor=new ConnectivityManager.NetworkCallback(){
        private void refresh(){ui.post(()->{if(watchingLan)update(null);});}
        @Override public void onLost(Network n){usableLan.remove(n);refresh();}
        @Override public void onBlockedStatusChanged(Network n,boolean blocked){
            if(blocked)usableLan.remove(n);else if(watchingLan)usableLan.add(n);
            refresh();
        }
        @Override public void onLinkPropertiesChanged(Network n,LinkProperties properties){refresh();}
        @Override public void onCapabilitiesChanged(Network n,NetworkCapabilities caps){refresh();}
    };
    private final ConnectivityManager.NetworkCallback monitor=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network network){defaultNetwork=network;update(null);}
        @Override public void onLost(Network network){
            if(network.equals(defaultNetwork))defaultNetwork=null;
            blockedNetworks.remove(network);
            update(network);
        }
        @Override public void onCapabilitiesChanged(Network network,NetworkCapabilities caps){
            boolean incompatible=active!=null&&((active.vpn||localWithVpn)?!VpnRoute.tunnel(caps):
                active.cellular?!CellularRoute.cellular(caps):!local(caps));
            update(incompatible?network:null);
        }
        @Override public void onLinkPropertiesChanged(Network network,LinkProperties properties){
            update(null,network,properties);
        }
        @Override public void onBlockedStatusChanged(Network network,boolean blocked){
            if(blocked)blockedNetworks.add(network);
            else blockedNetworks.remove(network);
            update(blocked?network:null);
        }
    };

    /** FRC1 lists possible routes. JS selects one and passes just that individual FRM ticket. */
    public static boolean invitation(String value){
        if(value!=null&&value.startsWith("FRU2|"))return meetInvitation(value);
        if(value==null||value.length()>400)return false;
        String[] parts=value.split("\\|",-1);
        if(parts.length!=4||!"FRC1".equals(parts[0]))return false;
        String[] routes=parts[3].split(";",-1);
        if(routes.length>5)return false;
        for(String route:routes){
            String[] entry=route.split(",",-1);
            if(entry.length!=3||!entry[0].matches("L|LV|M|MV|V"))return false;
            String prefix=entry[0].startsWith("L")?"FRM1":entry[0].startsWith("M")?"FRM2":"FRM3";
            if(parse(prefix+"|"+entry[1]+"|"+entry[2]+"|"+parts[1]+"|"+parts[2])==null)return false;
        }
        return true;
    }
    private static Ticket parse(String value){
        Ticket ticket=Ticket.parse(value);
        if(ticket==null)return null;
        byte[] ip=ticket.peer.getAddress();
        if(!ticket.vpn&&!ticket.cellular&&(!Ticket.vpnHost(ip)||Ticket.global(ip)))return null;
        return ticket;
    }
    private static boolean local(NetworkCapabilities caps){
        return caps!=null&&!CellularRoute.vpn(caps)&&!caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)&&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }
    // Diagnose a failed attempt, never reject a routed LAN just because it has
    // a different prefix. Incomplete Android snapshots are not proof of no route.
    private String failure(MeshLink link,String reason){
        if(localWithVpn||link.vpn||link.cellular||!"unreachable".equals(reason)||selected==null)return reason;
        try{
            LinkProperties lp=manager.getLinkProperties(selected);
            if(lp==null||lp.getLinkAddresses().isEmpty()||lp.getRoutes().isEmpty())return reason;
            if(!link.ipv6&&Build.VERSION.SDK_INT>=30&&lp.getNat64Prefix()!=null)return reason;
            boolean source=false;
            for(LinkAddress entry:lp.getLinkAddresses()){
                java.net.InetAddress ip=entry.getAddress();
                if(ip.isAnyLocalAddress()||ip.isLinkLocalAddress()||ip.isLoopbackAddress()||ip.isMulticastAddress())continue;
                if((ip instanceof Inet6Address)==link.ipv6)return reason;
                source=true;
            }
            for(RouteInfo route:lp.getRoutes()){
                if(Build.VERSION.SDK_INT>=33&&route.getType()!=RouteInfo.RTN_UNICAST)continue;
                if((route.getDestination().getAddress() instanceof Inet6Address)==link.ipv6)return reason;
            }
            if(source&&selected.equals(manager.getActiveNetwork()))return link.ipv6?"noipv6":"noipv4";
        }catch(RuntimeException unavailable){/* Preserve the original socket error. */}
        return reason;
    }
    private MeshLink.Route lan(Network network){
        return new MeshLink.BoundLan(){
            public boolean valid(){
                try{return network.equals(manager.getActiveNetwork())&&local(manager.getNetworkCapabilities(network));}
                catch(RuntimeException unavailable){return false;}
            }
            public void bind(Socket socket)throws IOException{
                if(!valid())throw new IOException();
                network.bindSocket(socket);
            }
        };
    }

    public static JSONObject event(String type,Object... fields){
        try{
            JSONObject result=new JSONObject().put("type",type);
            for(int i=0;i<fields.length;i+=2)result.put((String)fields[i],fields[i+1]);
            return result;
        }catch(JSONException invalid){throw new IllegalArgumentException();}
    }
    private static String field(JSONObject obj,String name){
        Object value=obj.opt(name);
        return value instanceof String?(String)value:"";
    }
    private void emit(JSONObject value){sink.emit(value,null);}
    // Compare forwarding inputs for the current VPN or physical link.
    // Ignore DNS, MTU and list order. Never inspect a VPN's underlying network.
    // Duplicate prefixes are significant because they make a route ambiguous.
    // Keep this table native. Only Mesh exposes eligible resume endpoints.
    private Map<List<?>,Integer> paths(CellularRoute.State state,Network changed,LinkProperties properties){
        if(state.network==null||(!resumeEnabled&&!"vpn".equals(state.type)&&!"mobile".equals(state.type)))return Collections.emptyMap();
        try{
            LinkProperties lp=state.network.equals(changed)?properties:manager.getLinkProperties(state.network);
            if(lp==null)return Collections.emptyMap();
            Map<List<?>,Integer> paths=new HashMap<>();
            paths.put(Collections.singletonList(lp.getInterfaceName()),1);
            if(resumeEnabled&&("wifi".equals(state.type)||"ethernet".equals(state.type)))
                paths.put(Arrays.asList(lp.getInterfaceName(),Build.VERSION.SDK_INT>=30?lp.getNat64Prefix():null,
                    SystemClat.source(lp.getInterfaceName())),1);
            for(LinkAddress address:lp.getLinkAddresses()){
                java.net.InetAddress ip=address.getAddress();
                if(!ip.isAnyLocalAddress()&&!ip.isLinkLocalAddress()&&!ip.isLoopbackAddress()&&!ip.isMulticastAddress())
                    paths.put(resumeEnabled?Arrays.asList(ip,address.getPrefixLength(),address.getFlags()):
                        Collections.singletonList(ip),1);
            }
            for(RouteInfo route:lp.getRoutes()){
                List<?> key=Arrays.asList(route.getDestination().getAddress(),route.getDestination().getPrefixLength(),
                    route.getInterface(),route.getGateway(),Build.VERSION.SDK_INT>=33?route.getType():RouteInfo.RTN_UNICAST);
                paths.put(key,paths.getOrDefault(key,0)+1);
            }
            return paths;
        }catch(RuntimeException unavailable){return Collections.emptyMap();}
    }
    private boolean blocked(CellularRoute.State state){
        // getActiveNetwork may be null for a denied network. Its callback
        // still identifies which default handle the decision applies to.
        Network handle=state.network==null?defaultNetwork:state.network;
        return handle!=null&&blockedNetworks.contains(handle);
    }
    private MeetNetwork resumeOffer(IncomingNetwork offer){
        if(!resumeEnabled||!monitoring||offer.network==null||blockedNetworks.contains(offer.network))return null;
        try{
            MeetNetwork source=MeetNetwork.resume(manager,offer);
            return source.valid()?source:null;
        }catch(RuntimeException unavailable){return null;}
    }
    private void network(String type,CellularRoute.State current,Map<List<?>,Integer> paths,IncomingNetwork offer,MeetNetwork resume){
        lastOffer=offer;lastLocal=localSnapshot();lastVia=via(current);
        last=current;lastPaths=paths;lastBlocked=blocked(current);
        JSONObject info=event(type,"platform","android","network",current.type,"addresses",new JSONArray(),"pathVersion",1,"meetVersion",1,
            "lanWithVpn",watchingLan,"lanAvailable",!"mobile".equals(lastVia)&&!lastLocal.endpoints.isEmpty(),"vpnTransport",lastVia,
            "canListen",true,"listenIssue",listenIssue(offer),"blocked",lastBlocked,"cellAddressV4",current.address4,"cellAddressV6",current.address6,
            "cellRouteV4",current.route4,"cellRouteV6",current.route6,
            "cellNat64",current.nat64,"cellClat",current.clat,
            "lanAddressV4",(current.lanFamilies&1)!=0,"lanAddressV6",(current.lanFamilies&2)!=0,
            "mobileState",current.mobile,"mobileV4",current.v4,"mobileV6",current.v6,
            "vpnV4",current.vpnV4,"vpnV6",current.vpnV6);
        if(resumeEnabled&&monitoring){
            lastResumeList=resume==null?"":resume.resumeList();
            lastResumeMobile=resume!=null&&resume.mobile();
            try{
                info.put("resumeVersion",1).put("resumeList",lastResumeList).put("resumeMobile",lastResumeMobile)
                    .put("meetInternet",lastResumeMobile&&!lastBlocked&&
                        ("wifi".equals(current.type)||"ethernet".equals(current.type)));
            }catch(JSONException invalid){throw new IllegalArgumentException();}
        }
        emit(info);
    }
    public void refreshNetwork(){update(null);}
    private void update(Network unavailable){update(unavailable,null,null);}
    private void update(Network unavailable,Network changed,LinkProperties properties){
        if(last==null)return;
        CellularRoute.State current=CellularRoute.inspect(manager,changed,properties);
        IncomingNetwork offer=IncomingNetwork.capture(manager,changed,properties);
        LocalVpnLan local=localSnapshot();
        String currentVia=via(current);
        for(String id:new java.util.ArrayList<>(friendNetworks.keySet())){
            MeetNetwork n=friendNetworks.get(id);
            if(blockedNetworks.contains(n.network))endFriend(id,"blocked");
            else if(n.network.equals(unavailable)||!n.matches(changed,properties))endFriend(id,"changed");
        }
        if(meet!=null){
            if(blockedNetworks.contains(meetNetwork.network))endMeet("blocked");
            else if(meetNetwork.network.equals(unavailable)||!meetNetwork.matches(changed,properties))endMeet("changed");
        }
        if(drainingPath!=null&&(drainingNetwork.equals(unavailable)||blockedNetworks.contains(drainingNetwork)||
                !drainingPath.networkValid()))cancelDrain();
        if(extra!=null&&(extraNetwork.equals(unavailable)||blockedNetworks.contains(extraNetwork)||!extra.valid()))
            changedPath();
        if(host!=null){
            if(blockedNetworks.contains(incoming.network))stopHost("blocked");
            else if(incoming.network.equals(unavailable)||!incoming.same(offer)||
                    incomingLocal!=null&&("mobile".equals(currentVia)||!incomingLocal.same(local)))stopHost("changed");
        }
        if(active!=null&&blockedNetworks.contains(selected))finish("blocked");
        else if(active!=null&&active.vpn&&!open&&!currentVia.equals(lastVia))finish("vpnchanged");
        else if(active!=null&&(selected.equals(unavailable)||localWithVpn&&"mobile".equals(currentVia)||!active.current()))
            finish(localWithVpn?"changed":changeReason(active,current));
        // Adding a more-specific route need not change the handle or family.
        Map<List<?>,Integer> snapshot=paths(current,changed,properties);
        MeetNetwork resume=resumeOffer(offer);
        if(blocked(current)!=lastBlocked||!current.same(last)||!snapshot.equals(lastPaths)||!offer.same(lastOffer)||
                !lastResumeList.equals(resume==null?"":resume.resumeList())||lastResumeMobile!=(resume!=null&&resume.mobile())||
                !local.same(lastLocal)||!currentVia.equals(lastVia))
            network("network",current,snapshot,offer,resume);
    }
    private static String changeReason(MeshLink link,CellularRoute.State state){
        if("offline".equals(state.type))return "offline";
        if(!link.vpn&&"vpn".equals(state.mobile))return "vpn";
        return link.changed();
    }
    public boolean connected(){
        for(RoomMeet friend:onlineFriends.values())if(friend.confirmed())return true;
        return meet!=null&&meet.confirmed()||extra!=null&&extra.confirmed()||
        (host!=null?host.connected():open&&active!=null&&!blockedNetworks.contains(selected)&&active.current());}
    // Only the original outgoing Android role may pull APKs from a desktop.
    public boolean connected(String sid){return active!=null&&open&&active.sid.equals(sid)&&
        !blockedNetworks.contains(selected)&&active.current();}
    private void closed(String sid,String reason){emit(event("closed","sid",sid,"reason",reason));}
    private void finish(String reason){
        MeshLink previous=active;
        closing=false;open=false;active=null;selected=null;translation="";localWithVpn=false;
        if(previous!=null){
            previous.stop(reason);
            primaryLost();
            if(last!=null)closed(previous.sid,reason);
        }
    }
    private void incoming(MeshLink link,String type,String value,Runnable done){
        ui.post(()->{
            if(link!=active||(closing&&!"closed".equals(type))){if(done!=null)done.run();return;}
            if("progress".equals(type)){
                if(translation.isEmpty())emit(event("progress","sid",link.sid,"stage",value));
                else emit(event("progress","sid",link.sid,"stage",value,"translation",translation));
                return;
            }
            if("data".equals(type)){
                sink.emit(event("data","sid",link.sid,"data",value),done);
                return;
            }
            if(!link.current()){finish(localWithVpn?"changed":changeReason(link,CellularRoute.inspect(manager)));return;}
            if("open".equals(type)){
                open=true;
                if(localWithVpn)emit(event("open","sid",link.sid,"lanWithVpn",true));
                else if(link.vpn)emit(event("open","sid",link.sid,"vpnBound",true));
                else if(link.cellular&&!translation.isEmpty())
                    emit(event("open","sid",link.sid,"cellularBound",true,"translation",translation));
                else if(link.cellular)emit(event("open","sid",link.sid,"cellularBound",true));
                else emit(event("open","sid",link.sid));
            }else finish(failure(link,value));
        });
    }
    public void command(String op,JSONObject message){
        if("roomInit".equals(op)){
            CellularRoute.State state=CellularRoute.inspect(manager);
            IncomingNetwork offer=IncomingNetwork.capture(manager,null,null);
            network("init",state,paths(state,null,null),offer,resumeOffer(offer));
            return;
        }
        String sid=field(message,"sid");
        if(last==null||!sid.matches("[0-9a-f]{8,32}"))return;
        RoomMeet rtc=onlineFriends.get(sid);
        if(rtc!=null){
            if("roomClose".equals(op)||"roomMeetStop".equals(op))endFriend(sid,"closed");
            else if("roomMeetConfirm".equals(op)&&Boolean.TRUE.equals(message.opt("webRTC")))rtc.command(op,message);
            return;
        }
        if(meet!=null){
            if("roomJoin".equals(op)){closed(sid,"busy");return;}
            if(!meet.sid.equals(sid))return;
            // An idle automatic listener owns a fixed port. Release its slot
            // synchronously before a subsequent manual meeting can start.
            if("roomClose".equals(op)||"roomMeetStop".equals(op)&&meet.resume&&!meet.confirmed())endMeet("closed");
            else if(op.startsWith("roomMeet"))meet.command(op,message);
            return;
        }
        if(op.startsWith("roomPath")){pathCommand(sid,op,message);return;}
        if("roomClose".equals(op)&&extra!=null&&extra.sid.equals(sid))stopExtra();
        if(host!=null){
            if(host.sid.equals(sid))hostCommand(op,message);
            else if("roomJoin".equals(op))closed(sid,"busy");
            return;
        }
        if("roomJoin".equals(op)){
            Ticket ticket=parse(field(message,"ticket"));
            if(ticket==null){closed(sid,"invalid");return;}
            if(active!=null&&active.sid.equals(sid))return;
            newPair();
            finish("closed");
            emit(event("progress","sid",sid,"stage","binding"));
            CellularRoute.State state=CellularRoute.inspect(manager);
            MeshLink.Route route;
            if(!monitoring){closed(sid,"io");return;}
            if(blocked(state)){closed(sid,"blocked");return;}
            if(ticket.vpn){
                if(!"vpn".equals(state.type)){closed(sid,"novpn");return;}
                VpnRoute.Selection<VpnRoute> selection=VpnRoute.inspect(manager,state.network,ticket.peer);
                if(selection.route==null){
                    emit(event("closed","sid",sid,"reason","vpnroute","routeIssue",selection.issue));
                    return;
                }
                route=selection.route;
            }else if(ticket.cellular){
                if(!"mobile".equals(state.type)){closed(sid,state.error(ticket.peer instanceof Inet6Address));return;}
                CellularRoute.Selection selection=CellularRoute.select(manager,state.network,ticket.peer);
                if(selection.route==null){
                    emit(event("closed","sid",sid,"reason","cellroute","routeIssue",selection.issue));
                    return;
                }
                route=selection.route;
                translation=selection.route.translation;
            }else if("vpn".equals(state.type)&&"vpn".equals(state.mobile)&&watchingLan&&Boolean.TRUE.equals(message.opt("allowLan"))){
                if("mobile".equals(via(state))){
                    emit(event("closed","sid",sid,"reason","lanroute","routeIssue","nosource"));return;
                }
                LocalVpnLan.Selection selection=localSnapshot().select(ticket.peer);
                if(selection.route==null){
                    emit(event("closed","sid",sid,"reason","lanroute","routeIssue",selection.issue));
                    return;
                }
                route=selection.route;
                localWithVpn=true;
            }else{
                if("vpn".equals(state.mobile)){closed(sid,"vpn");return;}
                if("offline".equals(state.type)){closed(sid,"offline");return;}
                if(state.network==null||(!"wifi".equals(state.type)&&!"ethernet".equals(state.type))){
                    closed(sid,"wrongmode");return;
                }
                route=lan(state.network);
                if(!route.valid()){closed(sid,"changed");return;}
            }
            selected=state.network;
            active=new MeshLink(sid,ticket,this::incoming,route,true);
            active.start();
        }else if(active!=null&&!closing&&active.sid.equals(sid)){
            if("roomSend".equals(op))active.send(field(message,"data"));
            if("roomClose".equals(op)){
                if(!open||!active.current()){finish("closed");return;}
                // Keep ownership during the short flush so network loss or
                // activity teardown still aborts this socket immediately.
                closing=true;open=false;
                active.finish();
            }
        }
    }
    public void reset(){last=null;lastOffer=null;endFriends("closed");endMeet("closed");newPair();stopHost("closed");lastPaths=Collections.emptyMap();lastBlocked=false;finish("closed");}
    public void destroy(){
        reset();
        if(monitoring)try{manager.unregisterNetworkCallback(monitor);}catch(RuntimeException ignored){}
        if(watchingLan)try{manager.unregisterNetworkCallback(lanMonitor);}catch(RuntimeException ignored){}
        watchingLan=false;usableLan.clear();monitoring=false;
    }
}
