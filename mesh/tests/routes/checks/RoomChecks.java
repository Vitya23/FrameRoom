package app.frameroom.mesh;
import android.net.*;
import org.json.*;
import android.content.Context;
import java.util.*;
public class RoomChecks{
 static int count;
 static void check(boolean value){if(!value)throw new AssertionError("case "+count);count++;}
 static final Context context=new Context();
 static final ConnectivityManager manager=context.getSystemService(ConnectivityManager.class);
 static final Queue<JSONObject> events=new LinkedList<>();
 static final RoomTransport room=new RoomTransport(context,(value,callback)->events.add(value));
 static JSONObject next(String type){JSONObject v=events.remove();check(type.equals(v.opt("type")));return v;}
 static void attempt(boolean ipv6,String result)throws Exception{
   String ticket="FRM1|"+(ipv6?"fd42::9":"10.22.5.7")+"|48201|"+"a".repeat(64)+"|"+"b".repeat(64);
   room.command("roomJoin",new JSONObject().put("sid","beef1234").put("ticket",ticket));
   check("binding".equals(next("progress").opt("stage")));
   if(!result.equals("wrongmode")&&!result.equals("vpn")&&!result.equals("offline"))
       check("tcp".equals(next("progress").opt("stage")));
   if(result.equals("ok"))next("open");
   else check(result.equals(next("closed").opt("reason")));
   check(events.isEmpty());
 }
 public static void main(String[] args)throws Exception{
  manager.caps.net=2;
  room.command("roomInit",new JSONObject());check("wifi".equals(next("init").opt("network")));
  attempt(false,"unreachable");
  manager.link.locals.add(new LinkAddress("192.168.1.11"));
  manager.link.routes.add(new RouteInfo("0.0.0.0/0"));
  attempt(false,"unreachable");
  attempt(true,"noipv6");
  manager.link.routes.add(new RouteInfo("fd42::/56"));attempt(true,"unreachable");
  manager.link.locals.clear();manager.link.locals.add(new LinkAddress("fd42::2"));
  manager.link.routes.clear();manager.link.routes.add(new RouteInfo("::/0"));
  attempt(false,"noipv4");attempt(true,"unreachable");
  manager.link.nat=new IpPrefix("64:ff9b::/96");attempt(false,"unreachable");
  manager.link.nat=null;
  manager.watch.onLinkPropertiesChanged(manager.active,manager.link);
  JSONObject v6=next("network");
  check(Boolean.TRUE.equals(v6.opt("lanAddressV6"))&&Boolean.FALSE.equals(v6.opt("lanAddressV4")));
  manager.link.locals.add(new LinkAddress("192.168.1.11"));
  manager.watch.onLinkPropertiesChanged(manager.active,manager.link);
  JSONObject dual=next("network");
  check(Boolean.TRUE.equals(dual.opt("lanAddressV4"))&&Boolean.TRUE.equals(dual.opt("lanAddressV6")));
  attempt(false,"unreachable");
  MeshLink.status="refused";attempt(false,"refused");
  MeshLink.status="timeout";attempt(false,"timeout");
  manager.caps.net=1;attempt(false,"wrongmode");
  manager.caps.net=4;attempt(false,"vpn");
  manager.caps.net=2;
  MeshLink.status="ok";attempt(false,"ok");check(room.connected());
  manager.active=new Network();manager.watch.onAvailable(manager.active);
  check(!room.connected());check("changed".equals(next("closed").opt("reason")));check("wifi".equals(next("network").opt("network")));
  manager.active=null;attempt(false,"offline");room.destroy();
  System.out.println("PASS RoomTransport offline Android simulation: "+count+" event and routing checks; no real sockets.");
 }
}
