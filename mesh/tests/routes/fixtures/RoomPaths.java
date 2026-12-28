package app.frameroom.mesh;

import java.io.IOException;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.Socket;
import java.util.concurrent.Executor;
import org.json.JSONObject;

/** Only the bridge lifecycle is simulated. PathChecks exercises the real sockets separately. */
final class RoomPaths {
    interface Policy {
        boolean valid();
        void bind(Socket socket)throws IOException;
        void bind(DatagramSocket socket)throws IOException;
    }
    static RoomPaths last;
    final String sid,path,mode;
    final InetAddress local,peer;
    final Policy policy;
    final RoomTransport.Sink sink;
    final boolean listen;
    boolean confirmed,stopped,lost,changed,draining;
    RoomPaths(String sid,String path,InetAddress local,InetAddress peer,String mode,boolean listen,
              Policy policy,Executor ui,RoomTransport.Sink sink){
        this.sid=sid;this.path=path;this.local=local;this.peer=peer;this.mode=mode;
        this.listen=listen;this.policy=policy;this.sink=sink;
    }
    void start(){last=this;}
    boolean valid(){return !stopped&&policy.valid();}
    boolean networkValid(){return policy.valid();}
    boolean confirmed(){return confirmed&&valid();}
    void command(String op,JSONObject m){
        if("roomPathConfirm".equals(op))confirmed=true;
        if("roomPathDrop".equals(op)&&"reverse".equals(m.opt("kind"))){
            confirmed=false;
            sink.emit(RoomTransport.event("pathDown","sid",sid,"path",path,"kind","reverse"),null);
        }
    }
    void primaryLost(){lost=true;if(!confirmed())stop();}
    void changed(){changed=true;stop();}
    boolean finish(){draining=confirmed();if(!draining)stop();return draining;}
    void stop(){stopped=true;draining=false;}
}
