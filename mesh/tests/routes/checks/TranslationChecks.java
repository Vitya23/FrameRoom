package app.frameroom.mesh;

import android.content.Context;
import android.net.*;
import android.os.Build;
import java.io.IOException;
import java.net.InetAddress;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.Objects;
import java.util.Queue;
import org.json.JSONObject;

/** Offline scenarios with real destination checks, including translated route changes. */
public final class TranslationChecks {
    private static final String V4="45.8.20.70", V6="2601:ab::dec1", PREFIX="64:ff9b::/96";
    private static final String MAPPED="64:ff9b::2d08:1446";
    private static final Context context=new Context();
    private static final ConnectivityManager cm=context.getSystemService(ConnectivityManager.class);
    private static final Queue<JSONObject> events=new ArrayDeque<>();
    private static final RoomTransport room=new RoomTransport(context,(event,done)->events.add(event));
    private static int count;

    private static InetAddress ip(String text){return InetAddresses.parseNumericAddress(text);}
    private static void check(boolean ok,String test){
        if(!ok)throw new AssertionError(test+" (case "+count+")");
        count++;
    }
    private static void equal(Object expected,Object actual,String test){
        check(Objects.equals(expected,actual),test+" expected "+expected+" got "+actual);
    }
    private static RouteInfo add(String prefix){
        RouteInfo row=new RouteInfo(prefix);
        row.iface=cm.link.iface;
        cm.link.routes.add(row);
        return row;
    }
    private static void fresh(){
        Build.VERSION.SDK_INT=34;
        SystemClat.address=null;
        cm.link=new LinkProperties();
        cm.link.iface="rmnet0";
        cm.link.nat=new IpPrefix(PREFIX);
        cm.caps.net=NetworkCapabilities.TRANSPORT_CELLULAR;
        cm.link.locals.add(new LinkAddress("2601:aa::1"));
        add("::/0");
    }
    private static CellularRoute choose(String target,String translation,String expected)throws Exception{
        CellularRoute.Selection selection=CellularRoute.select(cm,cm.active,ip(target));
        CellularRoute path=selection.route;
        check(path!=null&&path.valid(),"expected usable "+translation+" path, issue "+selection.issue);
        equal(translation,path.translation,"path type");
        equal(ip(expected),path.socketPeer(ip(target)),"physical destination");
        int before=cm.active.bound;
        try(Socket unconnected=new Socket()){
            path.bind(unconnected);
            equal(before+1,cm.active.bound,"bind to selected network");
            check(!unconnected.isConnected()&&path.valid(),"route after bind");
        }
        return path;
    }
    private static void denied(String test){
        CellularRoute.Selection s=CellularRoute.select(cm,cm.active,ip(V4));
        check(s.route==null&&s.issue!=null,test);
    }
    // Simulate the local source selected by the kernel after connect(), with no network I/O.
    private static final class SourceSocket extends Socket {
        InetAddress local;
        @Override public boolean isConnected(){return local!=null;}
        @Override public InetAddress getLocalAddress(){return local;}
    }
    private static void boundSource(String expected,String mismatch)throws Exception{
        CellularRoute route=CellularRoute.select(cm,cm.active,ip(V4)).route;
        try(SourceSocket stub=new SourceSocket()){
            route.bind(stub);
            stub.local=ip(expected);
            check(route.valid(),"active selected source");
            stub.local=ip(mismatch);
            check(!route.valid(),"bound source from another path");
        }
    }
    private static void selectPaths()throws Exception{
        fresh();
        CellularRoute.State state=CellularRoute.inspect(cm);
        check(state.v4&&state.v6&&!state.address4&&!state.route4&&state.nat64&&!state.clat,
              "IPv6-only network with working IPv4 translation");
        choose(V6,"",V6);
        CellularRoute nat=choose(V4,"nat64",MAPPED);
        boundSource("2601:aa::1","2601:cc::1");
        try{nat.socketPeer(ip("45.8.20.71"));throw new AssertionError("reused for new ticket");}
        catch(IllegalArgumentException expected){check(nat.valid(),"rejected destination mismatch");}
        cm.link.nat=new IpPrefix("2601:cc::/96");
        check(!nat.valid(),"a different prefix invalidates the previous destination");
        choose(V4,"nat64","2601:cc::2d08:1446");
        cm.link.nat=null;
        denied("never guess the NAT64 prefix");
        check(!CellularRoute.inspect(cm).v4,"no effective IPv4 without translator");
        cm.link.nat=new IpPrefix("64:ff9b::/64");
        denied("invalid prefix");
        cm.link.nat=new IpPrefix(PREFIX);
        Build.VERSION.SDK_INT=29;
        check(!CellularRoute.inspect(cm).nat64,"no NAT64 prefix API before 30");
        denied("no synthesis on API 29");
        Build.VERSION.SDK_INT=30;
        choose(V4,"nat64",MAPPED);
        fresh();
        cm.link.routes.clear();
        denied("prefix without route");
        add(PREFIX);
        check(CellularRoute.inspect(cm).v4,"carrier routes just its translated prefix");
        choose(V4,"nat64",MAPPED);
        add("::/0");
        cm.link.locals.clear();
        denied("prefix without source");
        fresh();
        SystemClat.address=ip("192.0.0.4");
        state=CellularRoute.inspect(cm);
        check(state.v4&&state.v6&&state.clat,"CLAT on IPv6-only mobile");
        boundSource("192.0.0.4","10.8.0.2");
        CellularRoute clat=choose(V4,"clat",V4);
        SystemClat.address=null;
        check(!clat.valid(),"stale CLAT route");
        choose(V4,"nat64",MAPPED);
        SystemClat.address=ip("192.0.0.4");
        cm.link.nat=null;
        choose(V4,"clat",V4);
        cm.link.nat=new IpPrefix(PREFIX);
        cm.link.locals.add(new LinkAddress("10.8.0.2"));
        add("0.0.0.0/0");
        state=CellularRoute.inspect(cm);
        check(state.v4&&state.v6&&state.address4&&state.route4,"dual stack");
        choose(V4,"",V4);
        choose(V6,"",V6);
    }
    private static void restrictions()throws Exception{
        for(boolean clat:new boolean[]{false,true}){
            fresh();
            if(clat)SystemClat.address=ip("192.0.0.4");
            add(V4+"/32").type=RouteInfo.RTN_THROW;
            denied("explicit IPv4 exclusion");
            cm.link.locals.add(new LinkAddress("10.8.0.2"));
            add("0.0.0.0/0");
            denied("no fallback for excluded native IPv4");
            fresh();
            if(clat)SystemClat.address=ip("192.0.0.4");
            add(MAPPED+"/128").type=RouteInfo.RTN_UNREACHABLE;
            denied("excluded translated destination");
        }
        fresh();
        add("64:ff9b::/96").iface="wlan9";
        denied("different interface");
        fresh();
        add("::/0");
        denied("ambiguous route");
        fresh();
        cm.link.locals.add(new LinkAddress(MAPPED));
        denied("translated self");
        fresh();
        cm.link.nat=new IpPrefix("2601:cc::/96");
        String embedded="2601:cc::a00:1";
        check(Ticket.parse("FRM2|"+embedded+"|12345|"+"0".repeat(64)+"|"+"1".repeat(64))!=null,
              "a direct global IPv6 passes static ticket validation");
        CellularRoute.Selection disguised=CellularRoute.select(cm,cm.active,ip(embedded));
        check(disguised.route==null,"a direct IPv6 ticket must not smuggle a private IPv4 through NAT64");
        equal("excluded",disguised.issue,"active NAT64 network prefix exclusion");
        check(CellularRoute.select(cm,cm.active,ip("10.0.0.1")).route==null,
              "no translation of private IPv4");
        fresh();
        CellularRoute route=choose(V4,"nat64",MAPPED);
        cm.caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_CELLULAR;
        SystemClat.address=ip("192.0.0.4");
        CellularRoute.State state=CellularRoute.inspect(cm);
        check(!state.nat64&&!state.clat&&!route.valid(),"VPN invalidates mobile translation");
        denied("never use underlying cellular network from VPN");
        int before=cm.active.bound;
        try(Socket unconnected=new Socket()){
            try{route.bind(unconnected);throw new AssertionError("stale bind");}
            catch(IOException expected){equal(before,cm.active.bound,"no bind after network change");}
        }
        fresh();
        route=choose(V4,"nat64",MAPPED);
        cm.active=new Network();
        check(!route.valid(),"network identity changed");
    }
    private static JSONObject event(String type){
        JSONObject e=events.remove();
        equal(type,e.opt("type"),"event");
        for(String field:new String[]{"ip","prefix","peerIp","ticket","interface","address","gateway"}){
            equal(null,e.opt(field),"no "+field+" in event");
        }
        return e;
    }
    private static void connect(String id,String mode)throws Exception{
        String ticket="FRM2|"+V4+"|41234|"+"a".repeat(64)+"|"+"b".repeat(64);
        room.command("roomJoin",new JSONObject().put("sid",id).put("ticket",ticket));
        equal("binding",event("progress").opt("stage"),"bind");
        JSONObject tcp=event("progress");
        equal("tcp",tcp.opt("stage"),"socket stage");
        equal(mode,tcp.opt("translation"),"progress route");
        JSONObject open=event("open");
        equal(mode,open.opt("translation"),"open route");
        equal(true,open.opt("cellularBound"),"selected cellular");
        check(room.connected()&&events.isEmpty(),"open");
    }
    private static void changed(boolean clat){
        cm.watch.onLinkPropertiesChanged(cm.active,cm.link);
        equal("changed",event("closed").opt("reason"),"old path retired");
        JSONObject state=event("network");
        equal(clat,state.opt("cellClat"),"CLAT flag");
        equal(true,state.opt("mobileV4"),"IPv4 remains available");
        if(!clat)equal(true,state.opt("cellNat64"),"NAT64 flag");
        check(!room.connected()&&events.isEmpty(),"not connected after change");
        cm.watch.onLinkPropertiesChanged(cm.active,cm.link);
        check(events.isEmpty(),"identical snapshot");
    }
    private static void bridge()throws Exception{
        fresh();
        MeshLink.status="ok";
        cm.watch.onAvailable(cm.active);
        room.command("roomInit",new JSONObject());
        JSONObject init=event("init");
        equal(true,init.opt("cellNat64"),"NAT64 advertised");
        equal(true,init.opt("mobileV4"),"IPv4 effective");
        equal(false,init.opt("cellAddressV4"),"no native IPv4");
        equal(true,init.opt("mobileV6"),"native IPv6");
        connect("abcd1000","nat64");
        cm.link.nat=new IpPrefix("2601:dd::/96");
        changed(false);
        connect("abcd1001","nat64");
        SystemClat.address=ip("192.0.0.4");
        changed(true);
        connect("abcd1002","clat");
        SystemClat.address=null;
        changed(false);
        connect("abcd1003","nat64");
        cm.caps.net=NetworkCapabilities.TRANSPORT_VPN;
        cm.watch.onCapabilitiesChanged(cm.active,cm.caps);
        equal("vpn",event("closed").opt("reason"),"VPN activated");
        equal("vpn",event("network").opt("network"),"VPN is now active");
        check(events.isEmpty()&&!room.connected(),"no connection on stale network");
        room.destroy();
    }
    public static void main(String[] args)throws Exception{
        selectPaths();
        restrictions();
        bridge();
        System.out.println("PASS dual stack, NAT64, CLAT, exclusions and mobile network events ("+count+" checks)");
    }
}
