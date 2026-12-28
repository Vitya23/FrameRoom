package app.frameroom.mesh;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * An independent UDP meeting. A single worker serializes peer selection and
 * all sends. Readers never send replies, expose source addresses to the page
 * or promote a socket on receipt. JS verifies the sealed frame first.
 */
final class RoomMeet {
    static final int RESUME_PORT=47863;
    interface Policy {
        boolean valid();
        void bind(InetAddress local,DatagramSocket socket)throws IOException;
        Decision check(InetAddress local,String mode,InetAddress peer);
    }
    static final class Decision {
        final InetAddress address;
        final String issue;
        private Decision(InetAddress address,String issue){this.address=address;this.issue=issue;}
        static Decision allow(InetAddress ip){return new Decision(ip,null);}
        static Decision deny(String issue){return new Decision(null,issue);}
    }
    private static final int MIN=32,MAX=1200;
    private static final long FRESH=TimeUnit.SECONDS.toNanos(8),INVITE=TimeUnit.MINUTES.toNanos(4);
    private static final Base64.Encoder ENCODE=Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODE=Base64.getUrlDecoder();
    private static final class Limit {
        private int count;
        private long since=System.nanoTime();
        synchronized boolean allow(){
            long now=System.nanoTime();
            if(now-since>=TimeUnit.SECONDS.toNanos(1)){since=now;count=0;}
            if(count>=80)return false;
            count++;return true;
        }
    }
    private static final class Local {
        final DatagramSocket socket;
        final InetAddress ip;
        final String mode;
        final boolean outboundOnly;
        Local(DatagramSocket socket,InetAddress ip,String flags){
            this.socket=socket;this.ip=ip;
            outboundOnly="m".equals(flags);
            mode=outboundOnly?"M":flags.substring(0,1);
        }
    }
    private static class Route {
        final Local local;
        final InetAddress original,ip;
        final int port;
        boolean sent;
        Route(Local local,InetAddress original,InetAddress ip,int port){
            this.local=local;this.original=original;this.ip=ip;this.port=port;
        }
        boolean matches(Local ep,InetAddress addr,int n){return local==ep&&ip.equals(addr)&&port==n;}
    }
    private static final class Seen extends Route {
        final int id;
        long at;
        Seen(int id,Local ep,InetAddress origin,InetAddress addr,int port,long now){
            super(ep,origin,addr,port);this.id=id;at=now;
        }
    }
    final String sid;
    final boolean resume,hybrid;
    private final Map<InetAddress,String> sources;
    private final Policy policy;
    private final RoomTransport.Sink sink;
    private final ScheduledThreadPoolExecutor worker=new ScheduledThreadPoolExecutor(1,t->thread("Meet packets",t));
    private final java.util.concurrent.CopyOnWriteArrayList<Local> locals=new java.util.concurrent.CopyOnWriteArrayList<>();
    private final Route[] routes=new Route[5];
    private final boolean[] attempted=new boolean[5];
    private final Map<Integer,Seen> seen=new LinkedHashMap<>();
    private final Limit rx=new Limit(),tx=new Limit();
    private final Semaphore sends=new Semaphore(24),deliveries=new Semaphore(24),commands=new Semaphore(24);
    private volatile boolean stopped,confirmed,finishing;
    private volatile String list;
    private final java.util.concurrent.atomic.AtomicLong received=new java.util.concurrent.atomic.AtomicLong();
    long receivedCount(){return received.get();}
    private boolean started,bindFailed;
    private long startTime;
    private int nextId;
    private Seen selected;

    RoomMeet(String sid,Map<InetAddress,String> sources,Policy policy,RoomTransport.Sink sink){
        this(sid,sources,policy,sink,false);
    }
    RoomMeet(String sid,Map<InetAddress,String> sources,Policy policy,RoomTransport.Sink sink,boolean resume){
        this(sid,sources,policy,sink,resume,false);
    }
    RoomMeet(String sid,Map<InetAddress,String> sources,Policy policy,RoomTransport.Sink sink,boolean resume,boolean hybrid){
        this.hybrid=hybrid;
        this.sid=sid;
        this.resume=resume;
        this.sources=new LinkedHashMap<>(sources);
        this.policy=policy;
        this.sink=sink;
        worker.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }
    private static Thread thread(String name,Runnable task){
        Thread t=new Thread(task,name);t.setDaemon(true);return t;
    }
    static int number(JSONObject m,String key){
        Object v=m.opt(key);
        return v instanceof Integer?(int)v:Integer.MIN_VALUE;
    }
    private static String field(JSONObject m,String key){
        Object v=m.opt(key);return v instanceof String?(String)v:"";
    }
    private static boolean unicast(InetAddress ip){
        return ip!=null&&!ip.isLoopbackAddress()&&!ip.isAnyLocalAddress()&&!ip.isLinkLocalAddress()&&
            !ip.isMulticastAddress()&&!ip.getHostAddress().contains("%");
    }
    boolean valid(){
        try{return !stopped&&policy.valid();}
        catch(RuntimeException unavailable){return false;}
    }
    boolean confirmed(){return confirmed&&!finishing&&valid();}
    String invitationList(){return !resume&&!confirmed&&!finishing&&valid()&&System.nanoTime()-startTime<INVITE?list:null;}
    private boolean live(){
        if(stopped)return false;
        if(!confirmed&&System.nanoTime()-startTime>=INVITE){stop("expired");return false;}
        if(!valid()){stop("changed");return false;}
        return true;
    }
    private void emit(JSONObject event){
        if(!stopped)sink.emit(event,null);
    }
    private void enqueue(Runnable task){
        try{worker.execute(()->{
            if(stopped)return;
            try{task.run();}catch(RuntimeException unexpected){stop("io");}
        });}catch(RejectedExecutionException closed){/* session revoked */}
    }
    synchronized void start(){
        if(started||stopped)return;
        started=true;startTime=System.nanoTime();
        worker.schedule(()->{if(!confirmed)stop("expired");},INVITE,TimeUnit.NANOSECONDS);
        enqueue(this::open);
    }
    private void open(){
        if(!live())return;
        if(sources.size()>5){stop("invalid");return;}
        nextId=1+new SecureRandom().nextInt(1<<30);
        ArrayList<String> entries=new ArrayList<>();
        for(Map.Entry<InetAddress,String> source:sources.entrySet()){
            InetAddress ip=source.getKey();
            String flags=source.getValue();
            if(!unicast(ip)||flags==null||resume&&flags.startsWith("L"))continue;
            if("LVm".equals(flags)){
                // Keep the advertised LAN port isolated. Only the hidden M
                // socket may accept Internet replies to its own sent probes.
                openLocal(ip,"LV",entries);
                openLocal(ip,"m",entries);
            }else if(flags.matches("LV?|MV?|V|m")){
                openLocal(ip,flags,entries);
            }
            if(stopped)return;
            if(bindFailed)break;
        }
        if(!live())return;
        if(locals.isEmpty()&&!hybrid){stop("bind");return;}
        list=String.join(";",entries);
        emit(RoomTransport.event("meetReady","sid",sid,"list",list));
        for(Local ep:locals)thread("Meet receive",()->receive(ep)).start();
    }
    private void openLocal(InetAddress ip,String flags,ArrayList<String> entries){
        if(!live())return;
        DatagramSocket socket=null;
        try{
            socket=new DatagramSocket(null);
            socket.setBroadcast(false);
            socket.setReuseAddress(false);
            policy.bind(ip,socket);
            socket.bind(new InetSocketAddress(ip,resume?RESUME_PORT:0));
            int port=socket.getLocalPort();
            if(!ip.equals(socket.getLocalAddress())||port<1024||port>65535||resume&&port!=RESUME_PORT)
                throw new IOException();
            Local ep=new Local(socket,ip,flags);
            synchronized(this){
                if(stopped)return;
                locals.add(ep);
                socket=null;
            }
            if(!ep.outboundOnly)entries.add(flags+","+ip.getHostAddress()+","+port);
        }catch(IOException|SecurityException unavailable){
            // No alternate port or partial listener during automatic recovery.
            if(resume){
                if(!hybrid)stop("bind");
                else{
                    for(Local ep:locals)ep.socket.close();
                    locals.clear();entries.clear();bindFailed=true;
                }
            }
        }finally{if(socket!=null)socket.close();}
    }
    private Decision check(Local ep,InetAddress target){
        if(!unicast(target))return Decision.deny("excluded");
        if(sources.containsKey(target))return Decision.deny("self");
        try{
            Decision result=policy.check(ep.ip,ep.mode,target);
            if(result==null)return Decision.deny("unknown");
            if(result.address==null)return result;
            if(!unicast(result.address)||sources.containsKey(result.address))return Decision.deny("excluded");
            if((result.address instanceof Inet6Address)!=(ep.ip instanceof Inet6Address))return Decision.deny("nosource");
            return result;
        }catch(RuntimeException unavailable){return Decision.deny("unknown");}
    }
    private void reject(int route,String reason,String issue){
        emit(RoomTransport.event("meetRoute","sid",sid,"route",route,"ok",false,"reason",reason,"issue",issue));
    }
    private void peer(int route,String ticket){
        if(route<0||route>=routes.length||confirmed)return;
        if(attempted[route]){reject(route,"invalid","duplicate");return;}
        attempted[route]=true;
        Ticket t=Ticket.parse(ticket);
        if(t==null||t.port<1024||resume&&(t.port!=RESUME_PORT||(!t.cellular&&!t.vpn))){
            reject(route,"invalid","excluded");return;
        }
        String mode=t.vpn?"V":t.cellular?"M":"L";
        String reason=t.vpn?"vpnroute":t.cellular?"cellroute":"lanroute";
        String issue="nosource";
        for(Local ep:locals){
            if(!ep.mode.equals(mode))continue;
            Decision result=check(ep,t.peer);
            if(result.address==null){
                if(!"nosource".equals(result.issue))issue=result.issue;
                continue;
            }
            for(Route existing:routes)if(existing!=null&&existing.matches(ep,result.address,t.port)){
                reject(route,"invalid","duplicate");return;
            }
            routes[route]=new Route(ep,t.peer,result.address,t.port);
            emit(RoomTransport.event("meetRoute","sid",sid,"route",route,"ok",true));
            return;
        }
        reject(route,reason,issue);
    }
    private void receive(Local ep){
        DatagramSocket socket=ep.socket;
        byte[] bytes=new byte[MAX+1];
        DatagramPacket packet=new DatagramPacket(bytes,bytes.length);
        try{
            while(!stopped&&!socket.isClosed()){
                packet.setLength(bytes.length);
                socket.receive(packet);
                received.incrementAndGet();
                InetAddress ip=packet.getAddress();
                int port=packet.getPort(),n=packet.getLength();
                // After confirmation, unrelated datagrams must not consume the
                // packet budget of the selected socket and remote endpoint.
                if(confirmed&&(selected==null||!selected.matches(ep,ip,port)))continue;
                if(n<MIN||n>MAX||port<1024||!rx.allow()||!deliveries.tryAcquire())continue;
                long now=System.nanoTime();
                byte[] copy=java.util.Arrays.copyOf(bytes,n);
                enqueue(()->{
                    if(!accept(ep,ip,port,copy,now))deliveries.release();
                });
            }
        }catch(IOException|RuntimeException failure){
            if(!stopped&&!socket.isClosed())enqueue(()->{
                if(locals.contains(ep))stop("io");
            });
        }
    }
    private boolean accept(Local ep,InetAddress ip,int port,byte[] frame,long now){
        if(finishing||ep.socket.isClosed()||System.nanoTime()-now>=FRESH)return false;
        boolean matches=selected!=null&&selected.matches(ep,ip,port);
        if(confirmed&&!matches||!live())return false;
        InetAddress original=matches?selected.original:null;
        if(original==null)for(Route route:routes){
            if(route!=null&&route.local==ep&&route.ip.equals(ip)&&(!ep.outboundOnly||route.sent)){
                original=route.original;break;
            }
        }
        if(original==null){
            if(ep.outboundOnly)return false;
            original=ip;
        }
        // For NAT64 validate the original IPv4 destination again. An arbitrary
        // datagram carrying a synthesized source cannot create a new route.
        if(!ip.equals(check(ep,original).address))return false;
        Seen entry=matches?selected:null;
        if(entry==null){
            seen.values().removeIf(v->v!=selected&&now-v.at>=FRESH);
            for(Seen v:seen.values())if(v.matches(ep,ip,port)){entry=v;break;}
        }
        if(entry==null){
            if(seen.size()>=24||nextId<=0)return false;
            entry=new Seen(nextId++,ep,original,ip,port,now);
            seen.put(entry.id,entry);
        }
        entry.at=Math.max(entry.at,now);
        if(stopped)return false;
        sink.emit(RoomTransport.event("meetData","sid",sid,"from",entry.id,"data",ENCODE.encodeToString(frame),
            "family",ip instanceof Inet6Address?"IPv6":"IPv4","mode",ep.mode),deliveries::release);
        return true;
    }
    private void use(int id){
        Seen known=seen.get(id);
        boolean ok=known!=null&&(!confirmed||known==selected)&&
            (confirmed||System.nanoTime()-known.at<FRESH)&&known.ip.equals(check(known.local,known.original).address);
        if(ok)selected=known;
        emit(RoomTransport.event("meetUse","sid",sid,"from",id,"ok",ok));
    }
    private void confirm(){
        if(confirmed)return;
        if(selected==null||System.nanoTime()-selected.at>=FRESH){stop("expired");return;}
        if(!selected.ip.equals(check(selected.local,selected.original).address)){stop("changed");return;}
        confirmed=true;
        seen.clear();
        seen.put(selected.id,selected);
        java.util.Arrays.fill(routes,null);
        // CopyOnWriteArrayList lets other reader threads exit independently.
        for(Local ep:locals){
            if(ep!=selected.local){locals.remove(ep);ep.socket.close();}
        }
    }
    private void send(int index,String value){
        Route target=index==-1?selected:index>=0&&index<routes.length?routes[index]:null;
        if(target==null||value.length()<43||value.length()>1600)return;
        byte[] bytes;
        try{bytes=DECODE.decode(value);}catch(IllegalArgumentException invalid){return;}
        if(bytes.length<MIN||bytes.length>MAX||!ENCODE.encodeToString(bytes).equals(value))return;
        if(!target.ip.equals(check(target.local,target.original).address)){
            if(confirmed)stop("changed");
            return;
        }
        try{
            if(stopped||target.local.socket.isClosed())return;
            target.local.socket.send(new DatagramPacket(bytes,bytes.length,target.ip,target.port));
            target.sent=true;
        }catch(IOException|RuntimeException unavailable){
            if(confirmed)stop("io");
        }
    }
    void command(String op,JSONObject message){
        if(stopped||!sid.equals(message.opt("sid")))return;
        if("roomClose".equals(op)){stop("closed");return;}
        if(finishing)return;
        if("roomMeetStop".equals(op)){finish();return;}
        if("roomMeetSend".equals(op)){
            int route=number(message,"route");
            String data=field(message,"data");
            if(data.length()>1600||!tx.allow()||!sends.tryAcquire())return;
            enqueue(()->{
                try{if(live())send(route,data);}finally{sends.release();}
            });
            return;
        }
        if(!commands.tryAcquire())return;
        enqueue(()->{
            try{
                if(!live())return;
                switch(op){
                    case "roomMeetPeer":peer(number(message,"route"),field(message,"ticket"));break;
                    case "roomMeetUse":use(number(message,"from"));break;
                    case "roomMeetConfirm":
                        // Only the packaged hybrid page can select WebRTC. Keep the
                        // foreground/network lease for mic consent, never a TLS/APK lease.
                        if(hybrid&&Boolean.TRUE.equals(message.opt("webRTC"))&&!confirmed){
                            for(Local ep:locals)ep.socket.close();
                            locals.clear();seen.clear();java.util.Arrays.fill(routes,null);
                            selected=null;confirmed=true;
                        }else confirm();
                        break;
                }
            }finally{commands.release();}
        });
    }
    private synchronized void finish(){
        if(stopped||finishing)return;
        if(!confirmed){stop("closed");return;}
        finishing=true;
        // FIFO with preceding authenticated bye. The deadline is independent of
        // the sender, so a blocked kernel operation cannot extend the session.
        enqueue(()->stop("closed"));
        thread("Meet close",()->{
            try{Thread.sleep(150);}catch(InterruptedException ignored){}
            stop("closed");
        }).start();
    }
    synchronized void stop(String reason){
        if(stopped)return;
        stopped=true;
        for(Local ep:locals)ep.socket.close();
        worker.shutdownNow();
        sink.emit(RoomTransport.event("meetClosed","sid",sid,"reason",reason),null);
    }
}
