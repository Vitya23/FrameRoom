package app.frameroom.mesh;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Additional paths for one authenticated TCP pair. Only a port and credentials
 * cross the bridge. Local and remote addresses come from the original socket.
 * Commands and state transitions are serialized on the UI executor. Socket
 * I/O stays on workers. UDP is opaque: JS authenticates each frame before
 * accepting its data or asking us to adopt a translated source port.
 */
final class RoomPaths {
    interface Policy {
        boolean valid();
        void bind(Socket socket)throws IOException;
        void bind(DatagramSocket socket)throws IOException;
    }
    private static final long RECENT_NS=TimeUnit.SECONDS.toNanos(8);
    private static final int MIN=32,MAX=1200;
    private static final Base64.Encoder ENCODE=Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODE=Base64.getUrlDecoder();
    private static final class Rate {
        private long since=System.nanoTime();
        private int count;
        boolean permit(){
            long now=System.nanoTime();
            if(now-since>=TimeUnit.SECONDS.toNanos(1)){since=now;count=0;}
            if(count>=80)return false;
            count++;return true;
        }
    }
    final String sid,path;
    private final InetAddress local,peer;
    private final Policy policy;
    private final Executor ui;
    private final RoomTransport.Sink sink;
    private final String mode;
    private final boolean listen;
    private final ScheduledThreadPoolExecutor worker=new ScheduledThreadPoolExecutor(1,
        task->thread("Mesh path timer",task));
    private final Semaphore sends=new Semaphore(24),deliveries=new Semaphore(24);
    private final Rate sendRate=new Rate();
    private final LinkedHashMap<Integer,Long> observed=new LinkedHashMap<>();
    private volatile boolean stopped,udpDown,reverseDown;
    private volatile DatagramSocket udp;
    private volatile int port;
    private RoomHost server;
    private MeshLink dial;
    private Socket draining;
    private int epoch;
    private boolean offered,open,confirmed;

    RoomPaths(String sid,String path,InetAddress local,InetAddress peer,String mode,boolean listen,
              Policy policy,Executor ui,RoomTransport.Sink sink){
        this.sid=sid;this.path=path;this.local=local;this.peer=peer;this.mode=mode;this.listen=listen;
        this.policy=policy;this.ui=ui;this.sink=sink;
        worker.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }
    private static Thread thread(String name,Runnable run){
        Thread t=new Thread(run,name);
        t.setDaemon(true);
        return t;
    }
    private static String field(JSONObject m,String key){
        Object v=m.opt(key);
        return v instanceof String?(String)v:"";
    }
    private static int port(JSONObject m){
        Object p=m.opt("port");
        return p instanceof Integer&&(int)p>=1024&&(int)p<=65535?(int)p:0;
    }
    private void emit(String type,Object... args){
        if(stopped)return;
        Object[] all=new Object[4+args.length];
        all[0]="sid";all[1]=sid;all[2]="path";all[3]=path;
        System.arraycopy(args,0,all,4,args.length);
        sink.emit(RoomTransport.event(type,all),null);
    }
    boolean networkValid(){
        try{return policy.valid();}
        catch(RuntimeException unavailable){return false;}
    }
    boolean valid(){return !stopped&&networkValid();}
    boolean confirmed(){return confirmed&&!reverseDown&&valid();}
    private static boolean unicast(InetAddress ip){
        return ip!=null&&!ip.isAnyLocalAddress()&&!ip.isLinkLocalAddress()&&!ip.isLoopbackAddress()&&
            !ip.isMulticastAddress()&&!ip.getHostAddress().contains("%");
    }
    void start(){
        if(!unicast(local)||!unicast(peer)||local.equals(peer)||local.getAddress().length!=peer.getAddress().length){
            down("udp","invalid");down("reverse","invalid");return;
        }
        if(!valid()){changed();return;}
        thread("Mesh datagrams",this::receive).start();
        worker.schedule(()->ui.execute(()->{
            if(!confirmed)down("reverse","timeout");
        }),30,TimeUnit.SECONDS);
        if(listen){
            server=RoomHost.reverse(sid,local,peer,(event,done)->ui.execute(()->listener(event,done)),
                ()->!reverseDown&&valid());
            server.start();
        }
    }
    private static void release(Runnable done){if(done!=null)done.run();}
    private void listener(JSONObject e,Runnable done){
        if(stopped||reverseDown){release(done);return;}
        String type=field(e,"type");
        if("ticket".equals(type)){
            String[] t=field(e,"ticket").split("[|]",-1);
            if(t.length!=4||!"FRC1".equals(t[0])||!t[1].matches("[0-9a-f]{64}")||!t[2].matches("[0-9a-f]{64}")){
                down("reverse","invalid");return;
            }
            String[] row=t[3].split(",",-1);
            if(row.length!=3||!local.getHostAddress().equals(row[1])||!row[2].matches("[0-9]{4,5}")){
                down("reverse","unavailable");return;
            }
            int p=Integer.parseInt(row[2]);
            if(p<1024||p>65535){down("reverse","unavailable");return;}
            emit("pathOffer","port",p,"pin",t[1],"token",t[2]);
        }else if("open".equals(type)){
            epoch=(int)e.opt("epoch");
            opened();
        }else if("data".equals(type)){
            packet(field(e,"data"),done);
        }else if("lost".equals(type)||"closed".equals(type)){
            down("reverse",reason(field(e,"reason")));
        }
    }
    private static String reason(String value){
        switch(value){
            case "closed":case "invalid":case "timeout":case "changed":case "io":return value;
            case "expired":return "timeout";
            case "vpnchanged":return "changed";
            default:return "unavailable";
        }
    }
    private void opened(){
        if(!valid()){changed();return;}
        open=true;
        emit("pathOpen");
    }
    private void packet(String data,Runnable done){
        if(!open||stopped||reverseDown){release(done);return;}
        sink.emit(RoomTransport.event("pathPacket","sid",sid,"path",path,"data",data),done);
    }
    private void reverse(JSONObject m,int remote){
        if(listen||offered||reverseDown)return;
        offered=true;
        String pin=field(m,"pin"),token=field(m,"token");
        if(remote==0||!pin.matches("[0-9a-f]{64}")||!token.matches("[0-9a-f]{64}")){
            down("reverse","invalid");return;
        }
        String prefix="V".equals(mode)?"FRM3":"M".equals(mode)?"FRM2":"FRM1";
        Ticket t=Ticket.parse(prefix+"|"+peer.getHostAddress()+"|"+remote+"|"+pin+"|"+token);
        if(t==null||!peer.equals(t.peer)){down("reverse","unavailable");return;}
        MeshLink.BoundLan route=new MeshLink.BoundLan(){
            @Override public boolean valid(){return !reverseDown&&RoomPaths.this.valid();}
            @Override public void bind(Socket socket)throws IOException{
                if(!valid())throw new IOException();
                policy.bind(socket);
                socket.bind(new InetSocketAddress(local,0));
                if(!local.equals(socket.getLocalAddress())||!valid())throw new IOException();
            }
        };
        dial=new MeshLink(sid,t,(link,type,value,done)->ui.execute(()->{
            if(reverseDown||stopped){release(done);return;}
            if("open".equals(type))opened();
            else if("data".equals(type))packet(value,done);
            else if("closed".equals(type))down("reverse",reason(value));
        }),route,true);
        dial.start();
    }
    private void receive(){
        String failure="unavailable";
        try(DatagramSocket socket=new DatagramSocket(null)){
            if(stopped||udpDown)return;
            socket.setReuseAddress(false);
            socket.setBroadcast(false);
            if(!valid()){failure="changed";return;}
            policy.bind(socket);
            socket.bind(new InetSocketAddress(local,0));
            int own=socket.getLocalPort();
            if(!local.equals(socket.getLocalAddress())||own<1024||own>65535||!valid())return;
            udp=socket;
            ui.execute(()->{if(!udpDown)emit("pathUdp","port",own);});
            Rate rate=new Rate();
            byte[] buffer=new byte[MAX+1];
            DatagramPacket p=new DatagramPacket(buffer,buffer.length);
            failure="io";
            while(!stopped&&!udpDown){
                p.setLength(buffer.length);
                socket.receive(p);
                int len=p.getLength(),from=p.getPort();
                if(port==0||len<MIN||len>MAX||from<1024||!peer.equals(p.getAddress())||!rate.permit())continue;
                if(!deliveries.tryAcquire())continue;
                String data=ENCODE.encodeToString(java.util.Arrays.copyOf(buffer,len));
                long when=System.nanoTime();
                ui.execute(()->{
                    if(udpDown||stopped||System.nanoTime()-when>=RECENT_NS){deliveries.release();return;}
                    observed.remove(from);
                    observed.put(from,when);
                    if(observed.size()>24)observed.remove(observed.keySet().iterator().next());
                    sink.emit(RoomTransport.event("pathData","sid",sid,"path",path,"data",data,"port",from),
                        deliveries::release);
                });
            }
        }catch(IOException|RuntimeException unavailable){/* Report only a bounded reason. */}
        finally{
            String reason=failure;
            ui.execute(()->down("udp",reason));
        }
    }
    private void datagram(String data){
        DatagramSocket socket=udp;
        int remote=port;
        if(udpDown||socket==null||remote==0||data.length()<43||data.length()>1600||!sendRate.permit())return;
        byte[] bytes;
        try{bytes=DECODE.decode(data);}catch(IllegalArgumentException invalid){return;}
        if(bytes.length<MIN||bytes.length>MAX||!ENCODE.encodeToString(bytes).equals(data)||!sends.tryAcquire())return;
        try{
            worker.execute(()->{
                try{
                    if(stopped||udpDown||remote!=port)return;
                    if(!valid()){ui.execute(this::changed);return;}
                    socket.send(new DatagramPacket(bytes,bytes.length,peer,remote));
                }catch(IOException|RuntimeException failure){ui.execute(()->down("udp","io"));}
                finally{sends.release();}
            });
        }catch(RejectedExecutionException ended){sends.release();}
    }
    void command(String op,JSONObject m){
        if(stopped||!sid.equals(m.opt("sid"))||!path.equals(m.opt("path")))return;
        switch(op){
            case "roomPathPeer":
                int remote=port(m);
                if("udp".equals(m.opt("kind"))&&!udpDown&&port==0){
                    if(remote==0)down("udp","invalid");
                    else port=remote;
                }else if("reverse".equals(m.opt("kind")))reverse(m,remote);
                break;
            case "roomPathPort":
                int from=port(m);
                Long when=observed.remove(from);
                if(!udpDown&&when!=null&&System.nanoTime()-when<RECENT_NS)port=from;
                break;
            case "roomPathUdp":datagram(field(m,"data"));break;
            case "roomPathSend":
                String data=field(m,"data");
                if(!open||reverseDown||!MeshLink.packet(data))return;
                if(listen)server.send(epoch,data);else dial.send(data);
                break;
            case "roomPathConfirm":
                if(!open||reverseDown||confirmed||!valid())return;
                if(listen){server.confirm(epoch);confirmed=server.connected();}
                else confirmed=dial.channel()!=null;
                if(!confirmed)down("reverse","closed");
                break;
            case "roomPathDrop":
                String kind=field(m,"kind");
                if("udp".equals(kind)||"reverse".equals(kind))down(kind,"closed");
                break;
            case "roomPathStop":finish();break;
        }
    }
    private void dropUdp(){
        udpDown=true;
        observed.clear();
        DatagramSocket socket=udp;
        if(socket!=null)socket.close();
    }
    private void dropReverse(boolean flush){
        reverseDown=true;confirmed=false;open=false;
        if(server!=null)server.stop(flush?"closed":"changed");
        if(dial!=null){
            if(flush)dial.finish();
            else dial.stop("closed");
        }
    }
    private void down(String kind,String reason){
        if(stopped)return;
        if(kind.equals("udp")){
            if(udpDown)return;
            dropUdp();
        }else{
            if(reverseDown)return;
            dropReverse(false);
        }
        emit("pathDown","kind",kind,"reason",reason);
        if(udpDown&&reverseDown)worker.shutdownNow();
    }
    void primaryLost(){
        down("udp","closed");
        if(!confirmed())down("reverse","closed");
    }
    void changed(){
        down("udp","changed");
        down("reverse","changed");
        stop();
    }
    // Only a deliberate local hangup may drain an authenticated TLS writer.
    // Both writers already enforce a 400 ms deadline. Keep the underlying
    // socket so a network callback can still abort that drain immediately.
    boolean finish(){
        if(stopped)return false;
        if(confirmed())draining=listen?server.channel(epoch):dial.channel();
        close(draining!=null);
        return draining!=null;
    }
    private void close(boolean flush){
        stopped=true;
        dropUdp();dropReverse(flush);
        worker.shutdownNow();
    }
    void stop(){
        if(draining!=null){
            try{draining.close();}catch(IOException ignored){}
            draining=null;
        }
        if(!stopped)close(false);
    }
}
