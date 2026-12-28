package app.frameroom.mesh;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.InetAddresses;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.util.ArrayDeque;
import java.util.Queue;
import org.json.JSONObject;

/** Exercise RoomTransport, not just its route selectors. All networks and sockets are fixtures. */
public final class CombinedChecks {
    private static final int WIFI=NetworkCapabilities.TRANSPORT_WIFI,CELL=NetworkCapabilities.TRANSPORT_CELLULAR;
    private static final int VPN=NetworkCapabilities.TRANSPORT_VPN;
    private static final String SID="a1234567",LAN="192.168.17.20",PEER="192.168.17.30",TUN="10.9.0.2";
    private static final String PATH="abc12345".repeat(4);
    private static int count;
    private static void check(boolean ok,String label){
        if(!ok)throw new AssertionError(label+" ("+count+")");
        count++;
    }
    private static InetAddress ip(String s){return InetAddresses.parseNumericAddress(s);}
    private static final class Manager extends ConnectivityManager {
        final Network wifi=new Network();
        final NetworkCapabilities physical=new NetworkCapabilities();
        final LinkProperties wlan=new LinkProperties();
        final RouteInfo exception=new RouteInfo("192.168.17.0/24");
        Manager(){
            caps.net=VPN|WIFI;
            caps.caps&=~NetworkCapabilities.NET_CAPABILITY_NOT_VPN;
            link.locals.add(new LinkAddress(TUN+"/32"));
            link.routes.add(new RouteInfo("0.0.0.0/0"));
            exception.type=RouteInfo.RTN_THROW;
            link.routes.add(exception);
            physical.net=WIFI;
            wlan.iface="wlan0";
            wlan.locals.add(new LinkAddress(LAN+"/24"));
            RouteInfo subnet=new RouteInfo("192.168.17.0/24");
            subnet.iface=wlan.iface;
            wlan.routes.add(subnet);
        }
        public NetworkCapabilities getNetworkCapabilities(Network n){return n==wifi?physical:super.getNetworkCapabilities(n);}
        public LinkProperties getLinkProperties(Network n){return n==wifi?wlan:super.getLinkProperties(n);}
        void via(int transport){
            caps.net=VPN|transport;
            watch.onCapabilitiesChanged(active,caps);
        }
        void vpnChanged(){watch.onLinkPropertiesChanged(active,link);}
        void lanBlocked(boolean denied){localWatch.onBlockedStatusChanged(wifi,denied);}
    }
    private static final class Probe extends Socket {
        InetSocketAddress source;
        InetAddress remote=ip(PEER);
        boolean denied;
        int attempts;
        public void bind(SocketAddress address)throws IOException{
            attempts++;
            if(denied)throw new IOException();
            source=(InetSocketAddress)address;
        }
        public boolean isBound(){return source!=null;}
        public InetAddress getInetAddress(){return remote;}
        public InetAddress getLocalAddress(){return source==null?null:source.getAddress();}
    }
    private static final class Session extends Context implements AutoCloseable {
        final Manager m=new Manager();
        final Queue<JSONObject> events=new ArrayDeque<>();
        final RoomTransport room=new RoomTransport(this,(event,done)->events.add(event));
        final Probe socket=new Probe();
        public <T> T getSystemService(Class<T> type){return type.cast(m);}
        Session(){
            MeshLink.testSocket=socket;
            MeshLink.status="ok";
            RoomHost.last=null;
            RoomPaths.last=null;
            m.watch.onAvailable(m.active);
            room.command("roomInit",new JSONObject());
            JSONObject init=event("init");
            check(Integer.valueOf(1).equals(init.opt("pathVersion")),"path feature advertisement");
            check("vpn".equals(init.opt("network"))&&"wifi".equals(init.opt("vpnTransport")),"VPN via Wi-Fi");
            check(Boolean.valueOf(Build.VERSION.SDK_INT>=33).equals(init.opt("lanWithVpn")),"supported API");
            check(Boolean.FALSE.equals(init.opt("lanAvailable")),"no LAN before callback");
        }
        JSONObject event(String type){
            JSONObject e=events.poll();
            check(e!=null&&type.equals(e.opt("type")),"expected "+type);
            return e;
        }
        void closed(String reason){
            JSONObject e=event("closed");
            check(reason.equals(e.opt("reason"))&&SID.equals(e.opt("sid"))&&!room.connected(),"closed "+reason);
        }
        void network(String transport,boolean lan){
            JSONObject e=event("network");
            check(Integer.valueOf(1).equals(e.opt("pathVersion")),"feature survives network change");
            check("vpn".equals(e.opt("network"))&&transport.equals(e.opt("vpnTransport")),"VPN via "+transport);
            check(Boolean.valueOf(lan).equals(e.opt("lanAvailable")),"LAN availability");
        }
        void enable(){
            m.localWatch.onAvailable(m.wifi);
            check(events.isEmpty(),"wait for unblocked status");
            m.lanBlocked(false);
            network("wifi",true);
        }
        void dial(int mode,String address,Object consent)throws Exception{
            String ticket="FRM"+mode+"|"+address+"|48431|"+"a".repeat(64)+"|"+"b".repeat(64);
            JSONObject req=new JSONObject().put("sid",SID).put("ticket",ticket);
            if(consent!=null)req.put("allowLan",consent);
            room.command("roomJoin",req);
            check("binding".equals(event("progress").opt("stage")),"binding stage");
        }
        void denied(String reason,String issue){
            JSONObject e=event("closed");
            check(reason.equals(e.opt("reason"))&&issue.equals(e.opt("routeIssue")),"denied "+reason+" "+issue);
            check(!room.connected()&&events.isEmpty(),"no fallback");
        }
        void tcp(){check("tcp".equals(event("progress").opt("stage")),"TCP stage");}
        void path(String op,int epoch,boolean allowLan)throws Exception{
            room.command(op,new JSONObject().put("sid",SID).put("path",PATH).put("epoch",epoch)
                .put("allowLan",allowLan).put("ip","10.0.0.4"));
        }
        void openLan()throws Exception{
            dial(1,PEER,true);tcp();
            JSONObject e=event("open");
            check(Boolean.TRUE.equals(e.opt("lanWithVpn"))&&e.opt("vpnBound")==null,"LAN identified separately");
            check(room.connected(SID)&&socket.attempts==1&&socket.source.getAddress().equals(ip(LAN))&&
                socket.source.getPort()==0,"exact LAN source");
            check(m.active.bound==0&&m.wifi.bound==0,"no Network.bindSocket for LAN with VPN");
        }
        RoomHost listen(boolean allow){
            room.listen(SID,allow);
            event("type-test");
            RoomHost host=RoomHost.last;
            check(host.allowed.getAsBoolean()&&"fake".equals(room.invitationForCopy(SID)),"current invitation");
            return host;
        }
        public void close()throws IOException{
            room.destroy();socket.close();MeshLink.testSocket=null;
            check(events.isEmpty(),"no unexpected events");
        }
    }
    private static void consent()throws Exception{
        try(Session s=new Session()){
            s.dial(1,PEER,true);s.denied("lanroute","nosource");
            s.enable();
            for(Object consent:new Object[]{null,false,"true",1}){
                s.dial(1,PEER,consent);s.closed("vpn");
            }
            s.dial(3,PEER,true);s.denied("vpnroute","excluded");
            s.dial(1,LAN,true);s.denied("lanroute","self");
            s.dial(1,"192.168.18.20",true);s.denied("lanroute","excluded");
            s.m.exception.type=RouteInfo.RTN_UNREACHABLE;s.m.vpnChanged();s.network("wifi",false);
            s.dial(1,PEER,true);s.denied("lanroute","excluded");
            check(s.socket.attempts==0&&s.m.active.bound==0&&s.m.wifi.bound==0,"all denied before bind");
        }
        Build.VERSION.SDK_INT=32;
        try(Session s=new Session()){
            check(s.m.localWatch==null,"no LAN watcher on unsupported platform");
            s.dial(1,PEER,true);s.closed("vpn");
            check(s.listen(true).endpoints.size()==1&&RoomHost.last.endpoints.containsValue("V"),"legacy VPN only");
        }finally{Build.VERSION.SDK_INT=35;}
    }
    private static void outbound()throws Exception{
        try(Session s=new Session()){
            s.enable();s.socket.denied=true;
            s.dial(1,PEER,true);s.closed("unreachable");
            check(s.socket.attempts==1&&s.m.active.bound==0&&s.m.wifi.bound==0,"OS bind denial preserved");
            s.dial(1,PEER,null);s.closed("vpn"); // consent does not carry over
        }
        try(Session s=new Session()){
            s.enable();s.openLan();
            s.m.via(WIFI);
            check(s.events.isEmpty()&&s.room.connected(SID),"unchanged VPN capabilities preserve LAN");
            s.m.lanBlocked(true);s.closed("changed");s.network("wifi",false);
            s.dial(1,PEER,true);s.denied("lanroute","nosource");
        }
        try(Session s=new Session()){
            s.enable();s.openLan();
            s.m.link.routes.remove(s.m.exception);
            check(!s.room.connected(),"exception withdrawn before UI callback");
            s.m.vpnChanged();s.closed("changed");s.network("wifi",false);
        }
        try(Session s=new Session()){
            s.enable();s.openLan();
            s.m.watch.onBlockedStatusChanged(s.m.active,true);
            s.closed("blocked");check(Boolean.TRUE.equals(s.event("network").opt("blocked")),"VPN blocked");
            s.dial(1,PEER,true);s.closed("blocked");
        }
    }
    private static void transport()throws Exception{
        try(Session s=new Session()){
            Network same=s.m.active;
            MeshLink.status="pending";
            s.dial(3,"10.9.0.3",false);s.tcp();
            s.m.via(CELL);
            s.closed("vpnchanged");s.network("mobile",false);
            check(s.m.active==same&&!s.room.connected(),"same tunnel, new transport");
            s.m.via(CELL);check(s.events.isEmpty(),"deduplicate unchanged transport");
            s.dial(1,PEER,true);s.denied("lanroute","nosource");
            MeshLink.status="ok";
            s.dial(3,"10.9.0.3",true);s.tcp();
            JSONObject e=s.event("open");
            check(Boolean.TRUE.equals(e.opt("vpnBound"))&&e.opt("lanWithVpn")==null,"VPN remains VPN");
            check(same.bound==2&&s.socket.attempts==0&&s.m.wifi.bound==0,"only VPN network binding");
            s.m.via(WIFI);s.network("wifi",false);
            check(s.m.active==same&&s.room.connected(SID),"connected tunnel survives handover");
            s.m.via(WIFI|CELL);s.network("other",false);
        }
    }
    private static void inbound()throws Exception{
        try(Session s=new Session()){
            s.enable();
            s.room.command("roomListen",new JSONObject().put("sid",SID).put("allowLan",true));
            check(RoomHost.last==null,"bridge alone cannot listen");
            RoomHost strict=s.listen(false);
            check(strict.endpoints.size()==1&&"V".equals(strict.endpoints.get(ip(TUN))),"VPN only by default");
            s.room.pauseInvitations();s.closed("background");
            RoomHost host=s.listen(true);
            check(host.endpoints.size()==2&&"L".equals(host.endpoints.get(ip(LAN)))&&
                "V".equals(host.endpoints.get(ip(TUN))),"separate LAN and tunnel listeners");
            check(host.checkPeer.test(ip(LAN),ip(PEER))&&host.checkPeer.test(ip(TUN),ip("10.9.0.3")),"eligible peers");
            check(!host.checkPeer.test(ip(LAN),ip(LAN))&&!host.checkPeer.test(ip(LAN),ip("192.168.18.3")),
                "self and off-link peer denied");
            s.room.command("roomConfirm",new JSONObject().put("sid",SID).put("epoch",1));
            check(s.room.connected()&&!s.room.connected(SID),"incoming role cannot supply APK");
            s.m.localWatch.onLost(s.m.wifi);s.closed("changed");s.network("wifi",false);
            check("changed".equals(host.stopped)&&!host.allowed.getAsBoolean()&&
                !host.checkPeer.test(ip(LAN),ip(PEER)),"obsolete endpoint revoked");
        }
        try(Session s=new Session()){
            s.enable();
            s.m.link.locals.clear();s.m.vpnChanged();s.network("wifi",true);
            s.room.listen(SID,false);s.closed("listen");
            RoomHost host=s.listen(true);
            check(host.endpoints.size()==1&&"L".equals(host.endpoints.get(ip(LAN))),"LAN only with consent");
            s.m.wlan.locals.clear();
            check(!host.allowed.getAsBoolean()&&s.room.invitationForCopy(SID)==null,"address lost before callback");
            s.m.localWatch.onLinkPropertiesChanged(s.m.wifi,s.m.wlan);s.closed("changed");s.network("wifi",false);
            s.room.listen(SID,true);s.closed("listen");
        }
    }
    private static void paths()throws Exception{
        for(boolean changed:new boolean[]{false,true}){
            try(Session s=new Session()){
                s.enable();s.openLan();
                s.path("roomPathStart",1,true);s.path("roomPathConfirm",1,true);
                RoomPaths extra=RoomPaths.last;
                s.path("roomPathStop",1,true);
                check(extra.draining&&s.room.connected(SID),"drain reverse separately from primary");
                if(changed){
                    s.m.lanBlocked(true);s.closed("changed");s.network("wifi",false);
                    check(extra.stopped&&!extra.draining,"LAN revocation interrupts drain");
                }else{
                    s.room.command("roomClose",new JSONObject().put("sid",SID));
                    check(!s.room.connected()&&extra.draining,"primary close does not discard queued reverse bye");
                }
                android.os.Handler.delayed.run();
                check(extra.stopped&&!extra.draining,"drain deadline");
            }
        }
        try(Session s=new Session()){
            s.enable();
            s.path("roomPathStart",1,true);
            check(RoomPaths.last==null,"no path before TCP");
            s.openLan();
            s.path("roomPathStart",1,false);
            for(int i=0;i<2;i++)check("unavailable".equals(s.event("pathDown").opt("reason")),"missing LAN consent");
            check(RoomPaths.last==null,"no additional socket without LAN consent");
        }
        try(Session s=new Session()){
            s.enable();s.openLan();
            s.path("roomPathStart",1,true);
            RoomPaths extra=RoomPaths.last;
            check(extra.valid()&&extra.listen&&"L".equals(extra.mode),"LAN reverse listener");
            check(extra.local.equals(ip(LAN))&&extra.peer.equals(ip(PEER)),"TCP pair only, no bridge IP");
            try(Probe tcp=new Probe();java.net.DatagramSocket udp=new java.net.DatagramSocket(null)){
                extra.policy.bind(tcp);extra.policy.bind(udp);
                check(s.m.active.bound==0&&s.m.wifi.bound==0,"no network override for LAN with VPN");
            }
            s.path("roomPathStart",1,true);
            check(extra==RoomPaths.last,"one reverse channel");
            s.room.command("roomPathConfirm",new JSONObject().put("sid",SID).put("path","b".repeat(32)));
            check(!extra.confirmed(),"wrong path ignored");
            s.path("roomPathConfirm",1,true);
            MeshLink.last.lose();s.event("closed");
            check(extra.lost&&s.room.connected()&&!s.room.connected(SID),"reverse keeps microphone, no APK");
            s.m.via(CELL);s.network("mobile",false);
            check(extra.changed&&!s.room.connected(),"reject reverse LAN after mobile handover");
        }
        try(Session s=new Session()){
            RoomHost primary=s.listen(false);
            s.socket.source=new InetSocketAddress(ip(TUN),0);
            s.socket.remote=ip("10.9.0.3");
            s.path("roomPathStart",1,false);
            check(RoomPaths.last==null,"unconfirmed host");
            s.room.command("roomConfirm",new JSONObject().put("sid",SID).put("epoch",1));
            s.path("roomPathStart",2,false);
            check(RoomPaths.last==null,"stale host epoch");
            s.path("roomPathStart",1,false);
            RoomPaths extra=RoomPaths.last;
            check(extra.valid()&&!extra.listen&&"V".equals(extra.mode),"VPN reverse dial");
            try(Probe tcp=new Probe();java.net.DatagramSocket udp=new java.net.DatagramSocket(null)){
                extra.policy.bind(tcp);extra.policy.bind(udp);
                check(s.m.active.bound==2&&s.m.wifi.bound==0,"UDP and reverse stay in VPN");
            }
            s.path("roomPathConfirm",0,false);
            primary.confirmed=false;
            primary.sink.emit(RoomTransport.event("lost","sid",SID,"epoch",1),null);s.event("lost");
            check(primary.stopped==null&&primary.reserved&&extra.confirmed()&&s.room.connected(),"retain primary reconnect window");
            primary.sink.emit(RoomTransport.event("open","sid",SID,"epoch",2),null);
            primary.sink.emit(RoomTransport.event("lost","sid",SID,"epoch",2),null);
            check(s.events.isEmpty()&&extra.confirmed()&&s.room.connected(),"candidate cannot evict reverse");
            primary.sink.emit(RoomTransport.event("closed","sid",SID,"reason","expired"),null);s.event("closed");
            check(s.room.connected()&&extra.confirmed(),"reserve outlives expired invitation");
            s.room.command("roomClose",new JSONObject().put("sid",SID));
            check(extra.stopped&&!s.room.connected(),"close after primary is gone");
        }
        try(Session s=new Session()){
            RoomHost primary=s.listen(false);
            s.socket.source=new InetSocketAddress(ip(TUN),0);
            s.socket.remote=ip("10.9.0.3");
            s.room.command("roomConfirm",new JSONObject().put("sid",SID).put("epoch",1));
            s.path("roomPathStart",1,false);s.path("roomPathConfirm",1,false);
            primary.confirmed=false;
            primary.sink.emit(RoomTransport.event("lost","sid",SID,"epoch",1),null);s.event("lost");
            s.room.command("roomPathDrop",new JSONObject().put("sid",SID).put("path",PATH).put("kind","reverse"));
            s.event("pathDown");
            check(!primary.reserved&&!s.room.connected()&&primary.stopped==null,"resume after both paths lost");
            primary.sink.emit(RoomTransport.event("open","sid",SID,"epoch",2),null);s.event("open");
            check(RoomPaths.last.stopped,"old paths cleared on resume");
        }
        try(Session s=new Session()){
            s.m.caps.net=CELL;
            s.m.caps.caps|=NetworkCapabilities.NET_CAPABILITY_NOT_VPN;
            s.m.link.iface="rmnet0";s.m.link.locals.clear();s.m.link.routes.clear();
            s.m.link.locals.add(new LinkAddress("2600:abc::9/64"));
            RouteInfo mobile=new RouteInfo("::/0");mobile.iface="rmnet0";s.m.link.routes.add(mobile);
            s.m.watch.onCapabilitiesChanged(s.m.active,s.m.caps);s.event("network");
            s.listen(false);
            s.socket.source=new InetSocketAddress(ip("2600:abc::9"),0);s.socket.remote=ip("2600:abc::8");
            s.room.command("roomConfirm",new JSONObject().put("sid",SID).put("epoch",1));
            s.path("roomPathStart",1,false);
            RoomPaths extra=RoomPaths.last;
            check("M".equals(extra.mode)&&extra.valid()&&!extra.listen,"cellular reverse dial");
            RouteInfo denied=new RouteInfo("2600:abc::8/128");denied.type=RouteInfo.RTN_UNREACHABLE;
            denied.iface="rmnet0";s.m.link.routes.add(denied);
            s.m.vpnChanged();s.event("network");
            check(extra.changed&&s.room.connected(),"cell route revoked without dropping primary");
        }
    }
    public static void main(String[] args)throws Exception{
        consent();transport();inbound();outbound();paths();
        System.out.println("PASS combined VPN, LAN consent, listener admission, handover and revocation: "+count);
    }
}
