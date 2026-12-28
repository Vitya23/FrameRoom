package app.frameroom.mesh;

import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.Socket;

/** Model only the bridge callbacks. No transport thread, TLS or external server. */
class MeshLink {
    interface Route {
        void bind(Socket socket)throws IOException;
        boolean valid();
        default InetAddress socketPeer(InetAddress original){return original;}
    }
    interface BoundLan extends Route {}
    interface Events {void post(MeshLink link,String type,String value,Runnable consumed);}

    static String status="unreachable";
    static Socket testSocket;
    static MeshLink last;
    final boolean vpn,cellular,ipv6,diagnostics;
    final String sid;
    private final Events cb;
    private final Route route;

    MeshLink(String id,Ticket t,Events events,Route path,boolean report){
        sid=id;
        cb=events;
        route=path;
        cellular=t.cellular;
        vpn=t.vpn;
        ipv6=t.peer instanceof Inet6Address;
        diagnostics=report;
    }
    boolean current(){return route.valid();}
    Socket channel(){return testSocket;}
    void lose(){cb.post(this,"closed","io",null);}
    String changed(){return vpn?"vpnchanged":"changed";}
    void finish(){}
    void send(String data){}
    void stop(String reason){}
    void start(){
        last=this;
        if(!cellular&&!vpn&&!(route instanceof BoundLan)||!diagnostics||!current())throw new AssertionError();
        if(testSocket!=null){
            try{route.bind(testSocket);}
            catch(IOException|RuntimeException denied){
                cb.post(this,"closed",vpn?"vpnbind":cellular?"cellbind":"unreachable",null);
                return;
            }
        }
        cb.post(this,"progress","tcp",null);
        if("pending".equals(status))return;
        if("ok".equals(status))cb.post(this,"open","",null);
        else cb.post(this,"closed",status,null);
    }
}
