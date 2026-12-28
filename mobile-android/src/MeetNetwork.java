package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import java.io.IOException;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Native forwarding policy for UDP without an existing authenticated TCP pair. */
final class MeetNetwork implements RoomMeet.Policy {
    private static final int INVALID_FLAGS=0x08|0x20|0x40;
    final Network network;
    final Map<InetAddress,String> sources=new LinkedHashMap<>();
    private final ConnectivityManager manager;
    private final String type;
    private final LocalVpnLan split;
    private final Set<Network> usable;
    private final Map<List<?>,Integer> identity;
    private final String transport;
    private final boolean resume;
    private boolean watchClat;
    private InetAddress clat;

    MeetNetwork(ConnectivityManager manager,IncomingNetwork offer,Set<Network> usable,boolean allowLan){
        this(manager,offer,usable,allowLan,false,true);
    }
    static MeetNetwork resume(ConnectivityManager manager,IncomingNetwork offer){
        return new MeetNetwork(manager,offer,java.util.Collections.emptySet(),false,true,true);
    }
    MeetNetwork(ConnectivityManager manager,IncomingNetwork offer,Set<Network> usable,boolean allowLan,
            boolean resume,boolean mesh){
        this.resume=resume;
        this.manager=manager;
        this.usable=usable;
        network=offer.network;type=offer.type;
        LinkProperties link=manager.getLinkProperties(network);
        NetworkCapabilities caps=manager.getNetworkCapabilities(network);
        transport=transport(caps);
        identity=signature(link);
        split=!resume&&allowLan&&"vpn".equals(type)&&!transport.contains("C")?LocalVpnLan.capture(manager,usable):null;
        if(caps==null||("vpn".equals(type)?!VpnRoute.tunnel(caps):CellularRoute.vpn(caps)))return;
        if(!resume&&!"cellular".equals(type)){
            sources.putAll(offer.endpoints);
            if(split!=null)sources.putAll(split.endpoints);
        }
        if(!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED))return;
        if("vpn".equals(type)){
            if(resume&&VpnRoute.tunnel(caps))for(InetAddress ip:offer.endpoints.keySet()){
                if(!VpnRoute.family(link,ip instanceof Inet6Address))continue;
                // An interface callback can race a new address on the
                // same VPN handle. Do not advertise the stale address.
                for(LinkAddress row:link.getLinkAddresses())
                    if(ip.equals(row.getAddress())&&(row.getFlags()&INVALID_FLAGS)==0)sources.put(ip,"V");
            }
            return;
        }
        if(!internet(caps)||!mesh&&"lan".equals(type))return;
        addInternet(link);
    }
    private void addInternet(LinkProperties link){
        boolean route4=CellularRoute.family(link,false),route6=CellularRoute.family(link,true);
        InetAddress v4=null,v6=null;
        boolean temporary=true;
        for(LinkAddress row:link.getLinkAddresses()){
            InetAddress ip=row.getAddress();
            if(!CellularRoute.internetSource(row)||ip.getHostAddress().contains("%"))continue;
            if(ip instanceof Inet4Address){
                if(route4&&(v4==null||!Ticket.global(v4.getAddress())&&Ticket.global(ip.getAddress())))v4=ip;
            }else if(v6==null||temporary&&(row.getFlags()&1)==0){
                v6=ip;temporary=(row.getFlags()&1)!=0;
            }
        }
        if(v4!=null){
            if(Ticket.global(v4.getAddress()))sources.put(v4,"MV");
            // On Wi-Fi one private IP may serve a LAN listener and a separate,
            // unadvertised outgoing Internet socket. Only LV goes in the QR.
            else sources.put(v4,"LV".equals(sources.get(v4))?"LVm":"m");
        }
        if(v6!=null&&route6)sources.put(v6,"MV");
        CellularRoute.Translation translation=CellularRoute.Translation.detect(link,v4!=null,v6!=null,route6);
        watchClat=v4==null&&v6!=null&&(route6||translation.prefix!=null);
        clat=translation.clat;
        if(clat!=null)sources.put(clat,"m");
        // An IPv6 network routing only its NAT64 prefix can still reach an
        // IPv4 destination, but offers no general incoming IPv6 path.
        else if(!route6&&translation.prefix!=null)sources.put(v6,"m");
    }
    boolean mobile(){return resume&&!"vpn".equals(type)&&!sources.isEmpty();}
    String resumeList(){
        if(!resume)return "";
        java.util.ArrayList<String> rows=new java.util.ArrayList<>();
        for(Map.Entry<InetAddress,String> e:sources.entrySet()){
            if(!"m".equals(e.getValue()))
                rows.add(e.getValue()+","+e.getKey().getHostAddress()+","+RoomMeet.RESUME_PORT);
        }
        return String.join(";",rows);
    }
    private boolean internet(NetworkCapabilities caps){
        if(CellularRoute.vpn(caps)||!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET))return false;
        if("cellular".equals(type))return CellularRoute.cellular(caps);
        return "lan".equals(type)&&!caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)&&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }
    private String transport(NetworkCapabilities caps){
        if(caps==null)return "";
        return (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)?"V":"")+
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)?"W":"")+
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)?"E":"")+
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)?"C":"")+
            (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)?"N":"")+
            (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED)?"A":"")+
            (!"vpn".equals(type)&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)?"I":"");
    }
    private static Map<List<?>,Integer> signature(LinkProperties link){
        Map<List<?>,Integer> stamp=new HashMap<>();
        stamp.put(Arrays.asList(link.getInterfaceName(),Build.VERSION.SDK_INT>=30?link.getNat64Prefix():null),1);
        for(LinkAddress row:link.getLinkAddresses())
            stamp.merge(Arrays.asList(row.getAddress(),row.getPrefixLength(),row.getFlags()&INVALID_FLAGS),1,Integer::sum);
        for(RouteInfo row:link.getRoutes())
            stamp.merge(Arrays.asList(row.getDestination(),row.getInterface(),row.getGateway(),
                Build.VERSION.SDK_INT>=33?row.getType():RouteInfo.RTN_UNICAST),1,Integer::sum);
        return stamp;
    }
    boolean matches(Network changed,LinkProperties properties){
        try{
            if(!network.equals(manager.getActiveNetwork())||
                    !transport.equals(transport(manager.getNetworkCapabilities(network))))return false;
            LinkProperties lp=network.equals(changed)?properties:manager.getLinkProperties(network);
            if(lp==null||!identity.equals(signature(lp)))return false;
            // A stacked CLAT change may leave the parent link identical.
            if(watchClat&&network.equals(changed)&&
                !java.util.Objects.equals(clat,SystemClat.source(lp.getInterfaceName())))return false;
            if(split!=null&&!split.same(LocalVpnLan.capture(manager,usable)))return false;
            return network.equals(manager.getActiveNetwork());
        }catch(RuntimeException unavailable){return false;}
    }
    public boolean valid(){return matches(null,null);}
    private boolean exception(InetAddress local){return split!=null&&split.endpoints.containsKey(local);}
    public void bind(InetAddress local,DatagramSocket socket)throws IOException{
        if(!sources.containsKey(local)||!valid())throw new IOException();
        // An explicit LAN exclusion uses only the numeric local bind. Do not
        // move that socket onto another Network or override VPN policy.
        if(!exception(local))network.bindSocket(socket);
    }
    private static boolean special(LinkAddress local,InetAddress peer){
        if(!(peer instanceof Inet4Address)||!(local.getAddress() instanceof Inet4Address))return false;
        int prefix=local.getPrefixLength();
        if(prefix>=31)return false;
        int mask=prefix==0?0:-1<<(32-prefix);
        int a=java.nio.ByteBuffer.wrap(local.getAddress().getAddress()).getInt();
        int b=java.nio.ByteBuffer.wrap(peer.getAddress()).getInt();
        return (a&mask)==(b&mask)&&((b&~mask)==0||(b&~mask)==~mask);
    }
    private static String localRoute(LinkProperties link,InetAddress peer){
        RouteInfo winner=null;
        boolean duplicate=false;
        for(RouteInfo row:link.getRoutes()){
            if(!row.matches(peer))continue;
            if(winner==null||row.getDestination().getPrefixLength()>winner.getDestination().getPrefixLength()){
                winner=row;duplicate=false;
            }else if(row.getDestination().getPrefixLength()==winner.getDestination().getPrefixLength())duplicate=true;
        }
        if(winner==null)return "nomatch";
        if(duplicate)return "ambiguous";
        if(Build.VERSION.SDK_INT>=33&&winner.getType()!=RouteInfo.RTN_UNICAST)return "excluded";
        return link.getInterfaceName().equals(winner.getInterface())?null:"interface";
    }
    public RoomMeet.Decision check(InetAddress local,String mode,InetAddress peer){
        if(!sources.containsKey(local)||!network.equals(manager.getActiveNetwork()))return RoomMeet.Decision.deny("nosource");
        if((resume&&"L".equals(mode))||!transport.equals(transport(manager.getNetworkCapabilities(network))))
            return RoomMeet.Decision.deny("excluded");
        if(sources.containsKey(peer))return RoomMeet.Decision.deny("self");
        if(!Ticket.vpnHost(peer.getAddress()))return RoomMeet.Decision.deny("excluded");
        if(exception(local)){
            if(!"L".equals(mode)||!split.allowsPeer(local,peer))return RoomMeet.Decision.deny("excluded");
            return RoomMeet.Decision.allow(peer);
        }
        LinkProperties lp=manager.getLinkProperties(network);
        if(lp==null||!identity.equals(signature(lp)))return RoomMeet.Decision.deny("unknown");
        for(LinkAddress row:lp.getLinkAddresses()){
            if(peer.equals(row.getAddress()))return RoomMeet.Decision.deny("self");
            if(special(row,peer))return RoomMeet.Decision.deny("excluded");
        }
        if("M".equals(mode)){
            String flags=sources.get(local);
            if("vpn".equals(type)||!(flags.startsWith("M")||flags.endsWith("m")))return RoomMeet.Decision.deny("excluded");
            CellularRoute.Hop hop=CellularRoute.forward(lp,peer,local);
            if(!network.equals(manager.getActiveNetwork())||!transport.equals(transport(manager.getNetworkCapabilities(network))))
                return RoomMeet.Decision.deny("unknown");
            return hop.issue==null?RoomMeet.Decision.allow(hop.physical):RoomMeet.Decision.deny(hop.issue);
        }
        if((peer instanceof Inet4Address)!=(local instanceof Inet4Address))return RoomMeet.Decision.deny("nosource");
        if("vpn".equals(type)&&"V".equals(mode)){
            if(VpnRoute.resolve(lp,peer,local)==null){
                String issue=VpnRoute.inspect(manager,network,peer).issue;
                return RoomMeet.Decision.deny(issue==null?"nosource":issue);
            }
            return RoomMeet.Decision.allow(peer);
        }
        if("lan".equals(type)&&"L".equals(mode)&&sources.get(local).startsWith("L")&&!Ticket.global(peer.getAddress())){
            String issue=localRoute(lp,peer);
            return issue==null?RoomMeet.Decision.allow(peer):RoomMeet.Decision.deny(issue);
        }
        return RoomMeet.Decision.deny("excluded");
    }
}
