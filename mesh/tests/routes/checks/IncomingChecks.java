package app.frameroom.mesh;

import android.content.Context;
import android.net.*;
import java.util.ArrayDeque;
import java.util.Queue;
import org.json.JSONObject;

/** Simulate changes to the default network during a listening window. */
public final class IncomingChecks {
    static int n;
    static void require(boolean ok){if(!ok)throw new AssertionError("incoming test "+n);n++;}
    static final Context ctx=new Context();
    static final ConnectivityManager manager=ctx.getSystemService(ConnectivityManager.class);
    static final Queue<JSONObject> events=new ArrayDeque<>();
    static final RoomTransport room=new RoomTransport(ctx,(e,done)->events.add(e));
    static final String sid="aabbccdd";
    static void address(String s){manager.link.locals.add(new LinkAddress(s));}
    static IncomingNetwork capture(){return IncomingNetwork.capture(manager,null,null);}
    static void change(){manager.watch.onLinkPropertiesChanged(manager.active,manager.link);}
    public static void main(String[] args)throws Exception{
        manager.caps.net=NetworkCapabilities.TRANSPORT_WIFI;
        address("127.0.0.1");address("::1");address("fe80::1");address("2600:222::3");
        require(capture().endpoints.isEmpty());
        address("192.168.11.21");address("fd30::2");address("192.168.11.22");
        IncomingNetwork wifi=capture();
        require(wifi.endpoints.size()==2&&wifi.endpoints.values().stream().allMatch("LV"::equals));
        room.command("roomInit",new JSONObject());
        JSONObject first=events.remove();
        require(Boolean.TRUE.equals(first.opt("canListen"))&&"".equals(first.opt("listenIssue")));
        require(first.opt("ips")==null&&first.opt("ticket")==null);
        room.command("roomListen",new JSONObject().put("sid",sid)); // the web bridge alone may not start a server
        require(RoomHost.last==null);
        room.listen(sid);
        RoomHost old=RoomHost.last;
        require(old.allowed.getAsBoolean()&&"fake".equals(room.invitationForCopy(sid)));
        require(room.invitationForCopy("00000000")==null);
        room.pauseInvitations();
        require("background".equals(old.stopped)&&!old.allowed.getAsBoolean()&&room.invitationForCopy(sid)==null);
        room.listen(sid);
        manager.watch.onBlockedStatusChanged(manager.active,true);
        require("blocked".equals(RoomHost.last.stopped));
        RoomHost previous=RoomHost.last;
        room.listen(sid);require(previous==RoomHost.last);
        manager.watch.onBlockedStatusChanged(manager.active,false);
        room.listen(sid);
        room.command("roomConfirm",new JSONObject().put("sid",sid).put("epoch",1));
        require(room.connected()&&!room.connected(sid)); // no APK source for a reverse connection
        room.pauseInvitations();require(room.connected());
        manager.link.locals.clear();change();
        require("changed".equals(RoomHost.last.stopped)&&!room.connected());
        manager.caps.net=NetworkCapabilities.TRANSPORT_CELLULAR;
        address("10.1.2.3");address("100.65.1.2");address("192.0.0.4");
        require("cellular".equals(capture().issue));
        address("2600:abc::1");change();
        require(capture().endpoints.size()==1&&capture().endpoints.containsValue("MV"));
        room.listen(sid);
        manager.caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_CELLULAR;
        manager.watch.onCapabilitiesChanged(manager.active,manager.caps);
        require("changed".equals(RoomHost.last.stopped));
        require(capture().endpoints.values().stream().allMatch("V"::equals));
        manager.link.locals.clear();address("10.22.1.22");change();
        room.listen(sid);
        require(RoomHost.last.endpoints.size()==1&&RoomHost.last.endpoints.containsValue("V"));
        manager.active=new Network();manager.watch.onAvailable(manager.active);
        require("changed".equals(RoomHost.last.stopped));
        manager.link.locals.clear();
        LinkAddress expired=new LinkAddress("10.22.1.22");expired.flags=0x20;
        manager.link.locals.add(expired);
        require("vpn".equals(capture().issue));
        room.destroy();
        System.out.println("PASS incoming address selection, gesture boundary, background and network revocation: "+n);
    }
}
