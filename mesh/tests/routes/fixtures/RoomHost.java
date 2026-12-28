package app.frameroom.mesh;

import java.net.InetAddress;
import java.util.Map;
import java.util.function.BooleanSupplier;

/** No sockets in the route suite. The real host has its own TLS and USB tests. */
final class RoomHost {
    static RoomHost last;
    java.net.Socket channel(int epoch){return epoch==1&&connected()?MeshLink.testSocket:null;}
    final String sid;
    final Map<InetAddress,String> endpoints;
    final RoomTransport.Sink sink;
    final BooleanSupplier allowed;
    String stopped;
    boolean confirmed,reserved;
    void reserve(boolean held){reserved=held;}
    RoomHost(String sid,Map<InetAddress,String> endpoints,RoomTransport.Sink sink,BooleanSupplier allowed){
        this.sid=sid;this.endpoints=endpoints;this.sink=sink;this.allowed=allowed;
    }
    java.util.function.BiPredicate<InetAddress,InetAddress> checkPeer;
    RoomHost(String sid,Map<InetAddress,String> endpoints,RoomTransport.Sink sink,BooleanSupplier allowed,
             java.util.function.BiPredicate<InetAddress,InetAddress> checkPeer){
        this(sid,endpoints,sink,allowed);this.checkPeer=checkPeer;
    }
    void start(){last=this;sink.emit(RoomTransport.event("type-test","sid",sid),null);}
    void stop(String reason){stopped=reason;}
    void send(int epoch,String data){}
    void rotate(int epoch,String token){}
    void drop(int epoch){}
    void confirm(int epoch){confirmed=epoch==1;}
    boolean connected(){return confirmed&&stopped==null&&allowed.getAsBoolean();}
    String ticketForCopy(){return confirmed?null:"fake";}
}
