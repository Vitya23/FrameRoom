package app.frameroom.mesh;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ProtocolException;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.security.auth.x500.X500Principal;

/** One temporary invitation, one admitted channel across all local addresses.
 * RoomTransport supplies native addresses and invalidates this instance on a
 * network change. No profile, persistent key or Android service lives here. */
final class RoomHost {
    private static final long INVITE_MS=120000,RESUME_MS=300000;
    private static final int HANDSHAKE_MS=6000;
    private static final SecureRandom RANDOM=new SecureRandom();
    private static final class Endpoint {
        final ServerSocket server;
        final String modes;
        final ArrayDeque<Long> failures=new ArrayDeque<>();
        Endpoint(ServerSocket server,String modes){this.server=server;this.modes=modes;}
        boolean limited(){
            long now=nowMs();
            while(!failures.isEmpty()&&now-failures.peek()>=30000)failures.remove();
            return failures.size()>=8;
        }
    }
    private static final class Peer {
        final int epoch;
        final Socket raw;
        final ArrayBlockingQueue<String> queue=new ArrayBlockingQueue<>(96);
        volatile boolean draining;
        Thread writer;
        boolean open,confirmed;
        Peer(Socket raw,int epoch){this.raw=raw;this.epoch=epoch;}
        void abort(){
            if(writer!=null)writer.interrupt();
            close(raw);
        }
    }

    final String sid;
    private final Map<InetAddress,String> addresses;
    private final RoomTransport.Sink sink;
    private final BooleanSupplier allowed;
    private final java.util.function.BiPredicate<InetAddress,InetAddress> acceptPeer;
    private final boolean reverse;
    private final ScheduledThreadPoolExecutor timers=new ScheduledThreadPoolExecutor(1,
        task->thread("Mesh deadlines",task));
    private final ArrayList<Endpoint> endpoints=new ArrayList<>();
    private final Set<Socket> pending=new HashSet<>();
    private final Semaphore deliveries=new Semaphore(64);
    private ScheduledFuture<?> expiry;
    private long deadline;
    private int sequence;
    private boolean started,opened,rotated,confirmedOnce,reserved;
    private volatile boolean stopped;
    private String token,ticket;
    private Peer active;

    RoomHost(String sid,Map<InetAddress,String> endpoints,RoomTransport.Sink sink,BooleanSupplier allowed){
        this(sid,endpoints,sink,allowed,(local,peer)->true);
    }
    RoomHost(String sid,Map<InetAddress,String> endpoints,RoomTransport.Sink sink,BooleanSupplier allowed,
             java.util.function.BiPredicate<InetAddress,InetAddress> acceptPeer){
        this(sid,endpoints,sink,allowed,acceptPeer,false);
    }
    static RoomHost reverse(String sid,InetAddress local,InetAddress peer,RoomTransport.Sink sink,BooleanSupplier allowed){
        return new RoomHost(sid,java.util.Collections.singletonMap(local,"V"),sink,allowed,
            (source,remote)->local.equals(source)&&peer.equals(remote),true);
    }
    private RoomHost(String sid,Map<InetAddress,String> endpoints,RoomTransport.Sink sink,BooleanSupplier allowed,
             java.util.function.BiPredicate<InetAddress,InetAddress> acceptPeer,boolean reverse){
        this.reverse=reverse;
        this.acceptPeer=acceptPeer;
        this.sid=sid;
        this.addresses=new LinkedHashMap<>(endpoints);
        this.sink=sink;
        this.allowed=allowed;
        timers.setRemoveOnCancelPolicy(true);
    }
    private static Thread thread(String name,Runnable task){
        Thread t=new Thread(task,name);
        t.setDaemon(true);
        return t;
    }
    private static long nowMs(){return TimeUnit.NANOSECONDS.toMillis(System.nanoTime());}
    private static void close(Closeable socket){
        try{socket.close();}catch(IOException ignored){}
    }
    private boolean available(){
        try{return !stopped&&allowed.getAsBoolean();}
        catch(RuntimeException unavailable){return false;}
    }
    private void emit(String type,Object... fields){
        Object[] args=new Object[2+fields.length];
        args[0]="sid";args[1]=sid;
        System.arraycopy(fields,0,args,2,fields.length);
        sink.emit(RoomTransport.event(type,args),null);
    }
    private static boolean acceptable(InetAddress ip,String flags){
        if(ip==null||flags==null||!flags.matches("LV?|MV?|V")||ip.isAnyLocalAddress()||
                ip.isLinkLocalAddress()||ip.isMulticastAddress())return false;
        // Loopback is only for native offline fixtures. The WebView cannot
        // supply the map and RoomTransport never advertises loopback.
        if(ip.isLoopbackAddress())return true;
        byte[] bytes=ip.getAddress();
        return Ticket.vpnHost(bytes)&&("V".equals(flags)||flags.startsWith("M")==Ticket.global(bytes));
    }
    synchronized void start(){
        if(stopped||started)return;
        started=true;
        if(addresses.isEmpty()||addresses.size()>5){stop("invalid");return;}
        for(Map.Entry<InetAddress,String> row:addresses.entrySet()){
            if(!acceptable(row.getKey(),row.getValue())){stop("invalid");return;}
        }
        thread("Mesh invitation",this::listen).start();
    }
    private void listen(){
        try{
            if(!available()){stop("changed");return;}
            Identity id=new Identity();
            SSLContext context=SSLContext.getInstance("TLS");
            context.init(new KeyManager[]{id},null,RANDOM);
            String pin=hex(MessageDigest.getInstance("SHA-256").digest(id.certificate.getEncoded()));
            ArrayList<String> parts=new ArrayList<>();
            for(Map.Entry<InetAddress,String> row:addresses.entrySet()){
                if(!available()){stop("changed");return;}
                InetAddress ip=row.getKey();
                String literal=ip.getHostAddress();
                if(literal==null||literal.contains("%"))continue;
                ServerSocket server=new ServerSocket();
                try{
                    server.setReuseAddress(false);
                    server.bind(new InetSocketAddress(ip,0),4);
                    if(!ip.equals(server.getInetAddress()))continue;
                    synchronized(this){
                        if(stopped)return;
                        parts.add(row.getValue()+","+literal+","+server.getLocalPort());
                        endpoints.add(new Endpoint(server,row.getValue()));
                        server=null;  // Now owned by stop().
                    }
                }catch(IOException|SecurityException disabled){/* Skip only the unavailable address. */}
                finally{if(server!=null)close(server);}
            }
            if(!available()){stop("changed");return;}
            synchronized(this){
                if(stopped)return;
                if(parts.isEmpty()){stop("bind");return;}
                byte[] secret=new byte[32];
                RANDOM.nextBytes(secret);
                token=hex(secret);
                ticket="FRC1|"+pin+"|"+token+"|"+String.join(";",parts);
                if(ticket.length()>400){stop("invalid");return;}
                arm(INVITE_MS);
                emit("ticket","ticket",ticket,"skipped",addresses.size()-parts.size());
                for(Endpoint ep:endpoints)thread("Mesh accept",()->accept(ep,context)).start();
            }
        }catch(IOException|GeneralSecurityException|RuntimeException failure){stop("io");}
    }
    private void arm(long delay){
        if(expiry!=null)expiry.cancel(false);
        deadline=nowMs()+delay;
        expiry=timers.schedule(this::expire,delay,TimeUnit.MILLISECONDS);
    }
    private synchronized void expire(){
        if(stopped||expiry==null)return;
        long left=deadline-nowMs();
        if(left<=0)stop("expired");
        else expiry=timers.schedule(this::expire,left,TimeUnit.MILLISECONDS);
    }
    private boolean expired(){
        if(expiry==null||nowMs()<deadline)return false;
        stop("expired");
        return true;
    }
    synchronized String ticketForCopy(){return stopped||active!=null||expired()?null:ticket;}
    synchronized boolean connected(){return active!=null&&active.confirmed&&available();}
    // While the authenticated reverse path carries this session no new
    // admission may displace it. Keep the rotated secret and expiry intact.
    synchronized void reserve(boolean held){reserved=held;}
    synchronized Socket channel(int epoch){
        return owns(epoch)&&connected()&&!active.raw.isClosed()?active.raw:null;
    }

    // At most one handshake in progress per bound address. A fresh incoming
    // socket cannot displace the admitted peer, even during the profile check.
    private void accept(Endpoint ep,SSLContext context){
        try{
            while(!stopped){
                try(Socket raw=ep.server.accept()){
                    if(!available()){stop("changed");return;}
                    if(!acceptPeer.test(raw.getLocalAddress(),raw.getInetAddress()))continue;
                    synchronized(this){
                        if(stopped||expired())return;
                        if(reserved||active!=null||ep.limited()||!ep.server.getInetAddress().equals(raw.getLocalAddress()))continue;
                        pending.add(raw);
                        emit("progress","stage","incoming");
                    }
                    try{handshake(ep,context,raw);}
                    catch(IOException|RuntimeException failed){
                        synchronized(this){
                            if(!stopped&&active==null&&pending.contains(raw)){
                                ep.failures.add(nowMs());
                                emit("progress","stage","failed");
                            }
                        }
                    }finally{synchronized(this){pending.remove(raw);}}
                }
            }
        }catch(IOException|RuntimeException error){if(!stopped)stop("io");}
    }
    private void handshake(Endpoint ep,SSLContext context,Socket raw)throws IOException{
        raw.setTcpNoDelay(true);
        raw.setKeepAlive(true);
        ScheduledFuture<?> watchdog=timers.schedule(()->close(raw),HANDSHAKE_MS,TimeUnit.MILLISECONDS);
        try(SSLSocket tls=(SSLSocket)context.getSocketFactory().createSocket(
                raw,raw.getInetAddress().getHostAddress(),raw.getPort(),true)){
            tls.setUseClientMode(false);
            tls.setEnabledProtocols(new String[]{"TLSv1.2"});
            tls.setEnabledCipherSuites(new String[]{"TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256",
                "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384"});
            tls.setSoTimeout(HANDSHAKE_MS);
            if(!available()){stop("changed");return;}
            tls.startHandshake();
            if(!available()){stop("changed");return;}
            synchronized(this){
                if(stopped||reserved||active!=null||!pending.contains(raw))return;
                emit("progress","stage","admission");
            }
            InputStream input=new BufferedInputStream(tls.getInputStream(),32768);
            OutputStream output=tls.getOutputStream();
            String line=MeshLink.readLine(input,new byte[69]);
            String mode=line.startsWith("FRM1|")?"L":line.startsWith("FRM2|")?"M":
                line.startsWith("FRM3|")?"V":null;
            if(!available()){stop("changed");return;}
            Peer peer;
            synchronized(this){
                if(stopped||reserved||active!=null||!pending.contains(raw)||expired())return;
                // A reverse peer uses its own network mode. It has already
                // passed the exact TCP pair check and has a one-use secret.
                if(line.length()!=69||mode==null||(!reverse&&!ep.modes.contains(mode))||
                   !MessageDigest.isEqual(token.getBytes(StandardCharsets.US_ASCII),
                       line.substring(5).getBytes(StandardCharsets.US_ASCII)))throw new ProtocolException();
                pending.remove(raw);
                for(Socket other:pending)close(other);
                pending.clear();
                active=peer=new Peer(raw,++sequence);
            }
            try{
                writeLine(output,"OK");
                watchdog.cancel(false);
                tls.setSoTimeout(0);
                if(!available()){stop("changed");return;}
                synchronized(this){
                    if(stopped||active!=peer||expired())return;
                    if(!opened){opened=true;arm(INVITE_MS);}
                    if(reverse){rotated=true;ticket=token=null;}
                    ep.failures.clear();
                    peer.open=true;
                    peer.writer=thread("Mesh sender",()->write(peer,output));
                    peer.writer.start();
                    String family=raw.getLocalAddress() instanceof Inet6Address?"IPv6":"IPv4";
                    emit("open","epoch",peer.epoch,"mode",mode,"family",family);
                }
                byte[] buffer=new byte[32768];
                while(!stopped){
                    String data=MeshLink.readLine(input,buffer);
                    if(!MeshLink.packet(data))throw new ProtocolException();
                    if(!deliveries.tryAcquire(8,TimeUnit.SECONDS)){lost(peer,"busy");return;}
                    synchronized(this){
                        if(active!=peer||stopped){deliveries.release();return;}
                        sink.emit(RoomTransport.event("data","sid",sid,"epoch",peer.epoch,"data",data),deliveries::release);
                    }
                }
            }catch(EOFException ended){lost(peer,"closed");}
            catch(ProtocolException invalid){lost(peer,"invalid");}
            catch(InterruptedException interrupted){lost(peer,"closed");}
            catch(IOException|RuntimeException failure){lost(peer,"io");}
            finally{
                if(peer.draining)try{peer.writer.join(400);}
                catch(InterruptedException interrupted){Thread.currentThread().interrupt();}
            }
        }finally{watchdog.cancel(false);}
    }
    private static void writeLine(OutputStream output,String value)throws IOException{
        output.write((value+"\n").getBytes(StandardCharsets.US_ASCII));
        output.flush();
    }
    private void write(Peer peer,OutputStream output){
        try{
            while(true){
                String message=peer.queue.take();
                if(message.isEmpty())break;
                writeLine(output,message);
                if(peer.draining&&peer.queue.isEmpty())break;
            }
        }catch(InterruptedException stopped){/* channel released */}
        catch(IOException|RuntimeException failure){lost(peer,"io");}
        finally{if(peer.draining)close(peer.raw);}
    }
    private synchronized void lost(Peer peer,String reason){
        if(stopped||peer!=active)return;
        active=null;
        peer.abort();
        if(!peer.open)return;
        if(peer.confirmed)arm(RESUME_MS);
        emit("lost","epoch",peer.epoch,"reason",reason);
        if(reverse){stop("closed");return;}
        // A failed first rotation must never reactivate the published QR.
        if(rotated&&!confirmedOnce)stop("closed");
    }
    private boolean owns(int epoch){
        return !stopped&&active!=null&&active.open&&active.epoch==epoch&&!expired();
    }
    synchronized void send(int epoch,String data){
        if(!owns(epoch))return;
        if(!MeshLink.packet(data))lost(active,"invalid");
        else if(!active.queue.offer(data))lost(active,"busy");
    }
    synchronized void rotate(int epoch,String next){
        if(!owns(epoch))return;
        if(rotated||next==null||!next.matches("[0-9a-f]{64}")||next.equals(token)){stop("invalid");return;}
        ticket=null;
        token=next;
        rotated=true;
        emit("rotated","epoch",epoch);
    }
    synchronized void confirm(int epoch){
        if(!owns(epoch))return;
        if(!rotated){stop("invalid");return;}
        active.confirmed=confirmedOnce=true;
        if(expiry!=null)expiry.cancel(false);
        expiry=null;
    }
    synchronized void drop(int epoch){
        if(owns(epoch))lost(active,"closed");
    }
    synchronized void stop(String reason){
        if(stopped)return;
        stopped=true;
        if(expiry!=null)expiry.cancel(false);
        expiry=null;
        token=ticket=null;
        for(Endpoint ep:endpoints)close(ep.server);
        for(Socket socket:pending)close(socket);
        pending.clear();
        Peer peer=active;
        active=null;
        if(peer!=null){
            if(peer.confirmed&&"closed".equals(reason)){
                // Let a queued bye leave, without blocking Android's UI thread.
                peer.draining=true;
                peer.queue.offer("");
                timers.schedule(peer::abort,400,TimeUnit.MILLISECONDS);
            }else peer.abort();
        }
        timers.shutdown();
        emit("closed","reason",reason);
    }

    private static String hex(byte[] bytes){
        String alphabet="0123456789abcdef";
        StringBuilder result=new StringBuilder(bytes.length*2);
        for(byte b:bytes)result.append(alphabet.charAt((b&255)>>>4)).append(alphabet.charAt(b&15));
        return result.toString();
    }

    // Public JCA and JSSE only. One in-memory self-signed leaf per invitation,
    // retained for re-admission while this room is alive. The peer verifies
    // the DER fingerprint delivered in FRC1, never a system trust exception.
    private static final class Identity extends X509ExtendedKeyManager {
        private final PrivateKey key;
        final X509Certificate certificate;
        Identity()throws GeneralSecurityException{
            KeyPairGenerator generator=KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048,RANDOM);
            KeyPair pair=generator.generateKeyPair();
            key=pair.getPrivate();
            // sha256WithRSAEncryption with NULL parameters. Only the fixed
            // X.509 envelope is encoded here. JCA signs and parses the result.
            byte[] algorithm={48,13,6,9,42,(byte)134,72,(byte)134,(byte)247,13,1,1,11,5,0};
            byte[] name=new X500Principal("CN=FrameRoom-Mesh").getEncoded();
            long now=System.currentTimeMillis();
            byte[] validity=der(48,time(now-300000L),time(now+365L*86400000L));
            byte[] usage=der(48,new byte[]{6,3,85,29,15,1,1,(byte)255},
                der(4,new byte[]{3,2,7,(byte)128})); // digitalSignature
            byte[] purpose=der(48,new byte[]{6,3,85,29,37},
                der(4,new byte[]{48,10,6,8,43,6,1,5,5,7,3,1})); // serverAuth
            byte[] body=der(48,new byte[]{(byte)160,3,2,1,2},
                der(2,new BigInteger(128,RANDOM).setBit(127).toByteArray()),
                algorithm,name,validity,name,pair.getPublic().getEncoded(),
                der(163,der(48,usage,purpose)));
            Signature signature=Signature.getInstance("SHA256withRSA");
            signature.initSign(key,RANDOM);
            signature.update(body);
            byte[] leaf=der(48,body,algorithm,der(3,new byte[]{0},signature.sign()));
            certificate=(X509Certificate)CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(leaf));
            certificate.verify(pair.getPublic());
            certificate.checkValidity();
        }
        private static byte[] time(long millis){
            boolean utc=millis<2524608000000L; // Before 2050
            SimpleDateFormat fmt=new SimpleDateFormat(utc?"yyMMddHHmmss'Z'":"yyyyMMddHHmmss'Z'",Locale.US);
            fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
            return der(utc?23:24,fmt.format(new Date(millis)).getBytes(StandardCharsets.US_ASCII));
        }
        private static byte[] der(int tag,byte[]... values){
            int size=0;
            for(byte[] part:values)size+=part.length;
            if(size>65535)throw new IllegalArgumentException();
            int extra=size<128?0:size<256?1:2;
            byte[] encoded=new byte[2+extra+size];
            int i=0;
            encoded[i++]=(byte)tag;
            if(extra>0)encoded[i++]=(byte)(128+extra);
            if(extra==2)encoded[i++]=(byte)(size>>>8);
            encoded[i++]=(byte)size;
            for(byte[] part:values){
                System.arraycopy(part,0,encoded,i,part.length);
                i+=part.length;
            }
            return encoded;
        }
        @Override public String[] getClientAliases(String type,Principal[] issuers){return null;}
        @Override public String chooseClientAlias(String[] types,Principal[] issuers,Socket socket){return null;}
        @Override public String[] getServerAliases(String type,Principal[] issuers){
            return "RSA".equals(type)?new String[]{"room"}:null;
        }
        @Override public String chooseServerAlias(String type,Principal[] issuers,Socket socket){
            return "RSA".equals(type)?"room":null;
        }
        @Override public String chooseEngineServerAlias(String type,Principal[] issuers,SSLEngine engine){
            return "RSA".equals(type)?"room":null;
        }
        @Override public X509Certificate[] getCertificateChain(String alias){
            return "room".equals(alias)?new X509Certificate[]{certificate}:null;
        }
        @Override public PrivateKey getPrivateKey(String alias){return "room".equals(alias)?key:null;}
    }
}
