package app.frameroom.mesh;
import android.net.*;
import android.os.Build;
import android.content.Context;
import org.json.JSONObject;
import java.util.*;

public class VpnChecks {
    static final Context ctx=new Context();
    static final ConnectivityManager m=ctx.getSystemService(ConnectivityManager.class);
    static final Queue<JSONObject> events=new ArrayDeque<>();
    static final RoomTransport room=new RoomTransport(ctx,(event,done)->events.add(event));
    static int tests;
    static boolean same(Object one,Object two){return Objects.equals(one,two);}
    static void check(boolean ok){
        if(!ok)throw new AssertionError("failure "+tests);
        tests++;
    }
    static JSONObject pop(String type){
        JSONObject value=events.remove();
        check(same(value.opt("type"),type));
        return value;
    }
    static void change(boolean expect){
        m.watch.onLinkPropertiesChanged(m.active,m.link);
        if(expect){
            JSONObject event=pop("network");
            check(same(event.opt("network"),"vpn"));
            check(event.opt("routeIssue")==null&&event.opt("ip")==null&&event.opt("sid")==null);
        }
        check(events.isEmpty());
    }
    static void attempt(String host,String issue)throws Exception{
        String id="beef1234";
        String ticket="FRM3|"+host+"|33215|"+"1".repeat(64)+"|"+"2".repeat(64);
        room.command("roomJoin",new JSONObject().put("sid",id).put("ticket",ticket));
        check(same(pop("progress").opt("stage"),"binding"));
        if(issue!=null){
            JSONObject close=pop("closed");
            check(same(close.opt("sid"),id));
            check(same(close.opt("reason"),"vpnroute"));
            check(same(close.opt("routeIssue"),issue));
            check(close.opt("gateway")==null&&close.opt("ip")==null&&close.opt("ticket")==null&&close.opt("peerIp")==null);
        }else{
            check(same(pop("progress").opt("stage"),"tcp"));
            check(same(pop("open").opt("vpnBound"),true));
        }
        check(events.isEmpty());
    }
    public static void main(String[] args)throws Exception{
        MeshLink.status="ok";
        String pc="192.168.3.4";
        m.caps.net=NetworkCapabilities.TRANSPORT_VPN;
        LinkProperties vpn=m.link;
        vpn.locals.add(new LinkAddress("10.0.0.2"));
        RouteInfo split=new RouteInfo("10.10.0.0/16");
        vpn.routes.add(split);
        room.command("roomInit",new JSONObject());
        JSONObject init=pop("init");
        check(same(init.opt("vpnV4"),true)&&same(init.opt("vpnV6"),false));
        attempt(pc,"nomatch");
        attempt("10.0.0.2","self");
        attempt("2601::42","nosource");
        change(false);
        m.link=null;attempt(pc,"unknown");m.link=vpn;
        RouteInfo def=new RouteInfo("0.0.0.0/0");
        vpn.routes.add(def);
        change(true);change(false);
        Collections.reverse(vpn.routes);change(false);
        vpn.routes.set(0,new RouteInfo("0.0.0.0/0"));change(false);
        vpn.locals.set(0,new LinkAddress("10.0.0.3"));
        change(true);change(false);
        RouteInfo exclusion=new RouteInfo("192.168.0.0/16");
        exclusion.type=RouteInfo.RTN_THROW;
        vpn.routes.add(exclusion);
        change(true);attempt(pc,"excluded");change(false);
        exclusion.type=RouteInfo.RTN_UNREACHABLE;
        change(true);attempt(pc,"excluded");
        exclusion.type=RouteInfo.RTN_UNICAST;
        exclusion.iface="wlan0";
        change(true);attempt(pc,"interface");
        exclusion.iface=vpn.iface;
        RouteInfo duplicate=new RouteInfo("192.168.0.0/16");
        vpn.routes.add(duplicate);
        change(true);attempt(pc,"ambiguous");change(false);
        Collections.reverse(vpn.routes);change(false);
        vpn.routes.remove(duplicate);change(true);
        exclusion.gateway=InetAddresses.parseNumericAddress("10.0.0.1");
        change(true);change(false);
        Build.VERSION.SDK_INT=29;
        change(false);
        attempt(pc,null);check(room.connected());
        Build.VERSION.SDK_INT=35;
        vpn.routes.add(new RouteInfo("172.16.0.0/12"));
        change(true);check(room.connected());
        for(int i=0;i<50;i++)change(false);
        exclusion.type=RouteInfo.RTN_THROW;
        m.watch.onLinkPropertiesChanged(m.active,vpn);
        check(same(pop("closed").opt("reason"),"vpnchanged"));pop("network");change(false);
        check(!room.connected());
        attempt(pc,"excluded");
        vpn.routes.remove(exclusion);
        change(true);attempt(pc,null);
        check(room.connected());
        m.active=new Network();
        m.watch.onAvailable(m.active);
        check(same(pop("closed").opt("reason"),"vpnchanged"));pop("network");change(false);
        room.reset();vpn.routes.clear();change(false);room.destroy();
        System.out.println("PASS Android VPN diagnostics, network-change reaction, event order and de-duplication ("+tests+" assertions, mock bridge, no sockets)");
    }
}
