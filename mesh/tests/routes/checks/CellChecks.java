package app.frameroom.mesh;
import android.content.Context;
import android.net.*;
import android.os.Build;
import org.json.JSONObject;
import java.util.*;
import java.net.InetAddress;
public final class CellChecks{
 static final Context ctx=new Context();
 static final ConnectivityManager m=ctx.getSystemService(ConnectivityManager.class);
 static final Queue<JSONObject> events=new ArrayDeque<>();
 static final RoomTransport room=new RoomTransport(ctx,(event,done)->events.add(event));
 static final String pc4="45.8.20.70",pc6="2601:ab::dec1",id="ab12ef34";
 static int tests;
 static void check(boolean ok){
    if(!ok)throw new AssertionError("case "+tests);
    tests++;
 }
 static void eq(Object a,Object b){
    if(!Objects.equals(a,b))throw new AssertionError("case "+tests+" got "+a+" expected "+b);
    tests++;
 }
 static JSONObject pop(String type){
    JSONObject v=events.remove();
    eq(v.opt("type"),type);
    check(v.opt("ip")==null&&v.opt("gateway")==null&&v.opt("address")==null&&v.opt("peerIp")==null);
    return v;
 }
 static void none(){check(events.isEmpty());}
 static void outcome(String reason,String issue){
    JSONObject v=pop("closed");
    eq(v.opt("reason"),reason);
    eq(v.opt("routeIssue"),issue);eq(v.opt("sid"),id);
 }
 static void state(String network,boolean blocked,boolean a4,boolean a6,boolean r4,boolean r6,boolean init){
    JSONObject value=pop(init?"init":"network");
    eq(value.opt("network"),network);eq(value.opt("blocked"),blocked);
    eq(value.opt("cellAddressV4"),a4);eq(value.opt("cellAddressV6"),a6);
    eq(value.opt("cellRouteV4"),r4);eq(value.opt("cellRouteV6"),r6);
    eq(value.opt("mobileV4"),a4&&r4);eq(value.opt("mobileV6"),a6&&r6);
    none();
 }
 static void fresh(boolean a4,boolean a6,boolean r4,boolean r6){
    m.watch.onLinkPropertiesChanged(m.active,m.link);
    state("mobile",false,a4,a6,r4,r6,false);
 }
 static void attempt(String host,String reason,String issue)throws Exception{
    String ticket="FRM2|"+host+"|41234|"+"c".repeat(64)+"|"+"d".repeat(64);
    room.command("roomJoin",new JSONObject().put("ticket",ticket).put("sid",id));
    eq(pop("progress").opt("stage"),"binding");
    if(reason==null){
       eq(pop("progress").opt("stage"),"tcp");
       eq(pop("open").opt("cellularBound"),true);
       check(room.connected());
    }else{
       outcome(reason,issue);
       check(!room.connected());
    }
    none();
 }
 static void fail(String issue)throws Exception{attempt(pc4,"cellroute",issue);}
 public static void main(String[] args)throws Exception{
   MeshLink.status="ok";
   m.watch.onAvailable(m.active);
   m.watch.onBlockedStatusChanged(m.active,true);
   room.command("roomInit",new JSONObject());
   state("mobile",true,false,false,false,false,true);
   attempt(pc4,"blocked",null);
   m.watch.onBlockedStatusChanged(m.active,false);
   state("mobile",false,false,false,false,false,false);
   fail("nosource");
   m.link.locals.add(new LinkAddress("10.8.0.4"));
   fresh(true,false,false,false);
   fail("nomatch");
   m.link.routes.add(new RouteInfo("10.8.0.0/24"));
   fresh(true,false,false,false);
   fail("nomatch");
   RouteInfo split=new RouteInfo("45.8.20.0/24");
   m.link.routes.add(split);
   fresh(true,false,true,false);
   m.link.locals.add(new LinkAddress(pc4));fresh(true,false,true,false);fail("self");
   m.link.locals.remove(1);fresh(true,false,true,false);
   m.link.routes.add(new RouteInfo("0.0.0.0/0"));
   fresh(true,false,true,false);
   split.type=RouteInfo.RTN_THROW;
   fresh(true,false,true,false);
   fail("excluded");
   split.type=RouteInfo.RTN_UNREACHABLE;
   fresh(true,false,true,false);
   fail("excluded");
   split.type=RouteInfo.RTN_UNICAST;
   split.iface="wlan9";
   fresh(true,false,true,false);
   fail("interface");
   split.iface=m.link.iface;
   m.link.routes.add(new RouteInfo("45.8.20.0/24"));
   fresh(true,false,true,false);fail("ambiguous");
   m.link.routes.remove(3);fresh(true,false,true,false);
   m.link.routes.remove(2);
   fresh(true,false,true,false);
   attempt("45.9.0.1","cellroute","nomatch");
   LinkProperties saved=m.link;m.link=null;fail("unknown");m.link=saved;
   m.link.locals.add(new LinkAddress("fc22::1"));
   m.link.routes.add(new RouteInfo("::/0"));fresh(true,false,true,true);
   attempt(pc6,"cellroute","nosource");
   m.link.locals.add(new LinkAddress("2601:aa::1"));fresh(true,true,true,true);
   m.link.routes.remove(2);fresh(true,true,true,false);
   m.link.routes.add(new RouteInfo("2601:ab::/48"));fresh(true,true,true,true);
   for(int i=0;i<40;i++){
      Collections.reverse(m.link.routes);m.watch.onLinkPropertiesChanged(m.active,m.link);none();
   }
   m.link.locals.set(0,new LinkAddress("10.8.0.5"));fresh(true,true,true,true);
   Build.VERSION.SDK_INT=29;
   m.watch.onLinkPropertiesChanged(m.active,m.link);none();
   attempt(pc4,null,null);
   m.link.routes.add(new RouteInfo("44.0.0.0/8"));fresh(true,true,true,true);
   check(room.connected());
   m.watch.onBlockedStatusChanged(new Network(),true);none();check(room.connected());
   m.watch.onBlockedStatusChanged(m.active,true);
   outcome("blocked",null);
   state("mobile",true,true,true,true,true,false);
   attempt(pc4,"blocked",null);check(!room.connected());
   for(int i=0;i<40;i++){m.watch.onBlockedStatusChanged(m.active,true);none();}
   m.watch.onBlockedStatusChanged(m.active,false);
   state("mobile",false,true,true,true,true,false);
   Build.VERSION.SDK_INT=35;
   attempt(pc6,null,null);
   m.link.routes.add(new RouteInfo("2601:ab::/64"));m.watch.onLinkPropertiesChanged(m.active,m.link);
   outcome("changed",null);state("mobile",false,true,true,true,true,false);
   attempt(pc4,null,null);m.link.routes.remove(split);split=new RouteInfo("45.8.20.0/24");m.link.routes.add(split);split.gateway=InetAddresses.parseNumericAddress("10.8.0.1");
   m.watch.onLinkPropertiesChanged(m.active,m.link);outcome("changed",null);
   state("mobile",false,true,true,true,true,false);
   Network old=m.active;
   m.watch.onBlockedStatusChanged(old,true);
   state("mobile",true,true,true,true,true,false);
   m.active=new Network();
   m.watch.onAvailable(m.active);state("mobile",false,true,true,true,true,false);
   m.watch.onLost(old);none();
   m.caps.net=NetworkCapabilities.TRANSPORT_VPN;
   m.watch.onCapabilitiesChanged(m.active,m.caps);
   state("vpn",false,false,false,false,false,false);
   attempt(pc4,"vpn",null);
   m.watch.onBlockedStatusChanged(m.active,true);
   state("vpn",true,false,false,false,false,false);
   attempt(pc4,"blocked",null);
   Network vpn=m.active;
   m.active=null;m.watch.onBlockedStatusChanged(vpn,true);
   state("offline",true,false,false,false,false,false);
   m.watch.onLost(vpn);state("offline",false,false,false,false,false,false);
   attempt(pc4,"offline",null);
   room.destroy();
   System.out.println("PASS cellular route events, exclusions, Android block transitions, stale callbacks, privacy: "+tests+" checks");
 }
}
