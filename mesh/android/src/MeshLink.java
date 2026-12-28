package app.frameroom.mesh;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import javax.net.ssl.*;

/** One pinned connection for signaling and direct fallback data. */
final class MeshLink {
    interface Events {
        void post(MeshLink link,String type,String value,Runnable consumed);
    }

    // Android supplies an FRM1 guard or an explicitly bound FRM2/FRM3 route.
    interface Route {
        void bind(Socket socket)throws IOException;
        boolean valid();
        default InetAddress socketPeer(InetAddress original){return original;}
    }
    // Companion calls bind LAN sockets too. Existing Mesh LAN tests use a guard only.
    interface BoundLan extends Route {}
    private final Route route;
    private final boolean diagnostics;
    final boolean cellular,vpn,ipv6;
    private static final int MAX=32768;
    private static final Pattern PACKET=Pattern.compile("[A-Za-z0-9_-]+");
    private final ArrayBlockingQueue<String> outgoing=new ArrayBlockingQueue<>(96);
    private final Semaphore pending=new Semaphore(64);
    private final AtomicReference<String> closed=new AtomicReference<>();
    private final Events events;
    final String sid;
    private volatile Socket transport;
    private volatile Thread writer;
    private volatile boolean authorized,finishing;
    private final Thread reader;

    MeshLink(String sid,Ticket ticket,Events events){this(sid,ticket,events,null);}
    MeshLink(String sid,Ticket ticket,Events events,Route route){this(sid,ticket,events,route,false);}
    MeshLink(String sid,Ticket ticket,Events events,Route route,boolean diagnostics){
        this.diagnostics=diagnostics;
        this.ipv6=ticket.peer instanceof Inet6Address;
        this.cellular=ticket.cellular;
        this.vpn=ticket.vpn;
        this.route=route;
        this.sid=sid;
        this.events=events;
        reader=new Thread(()->receive(ticket),"Mesh signaling");
    }
    void start(){reader.start();}
    // Only the native companion snapshots the pair. No endpoint goes to JS.
    Socket channel(){
        Socket raw=transport;
        return authorized&&!finishing&&closed.get()==null&&raw!=null&&!raw.isClosed()&&current()?raw:null;
    }
    private void progress(String phase){
        if(diagnostics&&closed.get()==null)events.post(this,"progress",phase,null);
    }
    boolean current(){return route==null?!cellular&&!vpn:route.valid();}
    String changed(){return vpn?"vpnchanged":(cellular||route instanceof BoundLan)?"changed":"vpn";}

    static boolean packet(String value){
        return value!=null&&value.length()<=MAX&&PACKET.matcher(value).matches();
    }
    synchronized void send(String value){
        if(finishing||closed.get()!=null)return;
        if(!authorized||!packet(value)){stop("invalid");return;}
        if(!outgoing.offer(value))stop(cellular||vpn?"io":"busy");
    }
    // Local hangup only. Preserve the order of previously accepted records (including bye).
    // A blocked TLS write must never stall the UI or keep the connection alive indefinitely.
    synchronized void finish(){
        if(finishing||closed.get()!=null)return;
        Thread output=writer;
        if(!authorized||output==null){stop("closed");return;}
        finishing=true;
        // Empty strings are not valid packets. If full, the writer will see the
        // finishing flag after the last queued record and leave without a marker.
        outgoing.offer("");
        Thread deadline=new Thread(()->{
            try{output.join(400);}
            catch(InterruptedException cancelled){Thread.currentThread().interrupt();}
            finally{stop("closed");}
        },"Mesh close");
        deadline.setDaemon(true);
        deadline.start();
    }
    void stop(String reason){
        if(!closed.compareAndSet(null,reason))return;
        reader.interrupt();
        Thread output=writer;
        if(output!=null)output.interrupt();
        closeSocket();
    }
    private void closeSocket(){
        Socket raw=transport;
        if(raw!=null)try{raw.close();}catch(IOException ignored){}
    }

    private static final class Pinned implements X509TrustManager {
        final byte[] fingerprint;
        volatile boolean mismatch;
        Pinned(byte[] fingerprint){this.fingerprint=fingerprint;}
        public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
        public void checkClientTrusted(X509Certificate[] chain,String type)throws CertificateException{
            throw new CertificateException();
        }
        public void checkServerTrusted(X509Certificate[] chain,String type)throws CertificateException{
            try{
                if(chain==null||chain.length==0)throw new CertificateException();
                byte[] actual=MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                if(!MessageDigest.isEqual(fingerprint,actual))throw new CertificateException();
                chain[0].checkValidity();
            }catch(GeneralSecurityException invalid){
                mismatch=true;
                throw new CertificateException();
            }
        }
    }

    private void receive(Ticket ticket){
        Pinned trust=new Pinned(ticket.pin);
        String reason="io";
        boolean sentTicket=false,connecting=false,connected=false,handshake=false;
        try(Socket raw=new Socket(Proxy.NO_PROXY)){
            transport=raw;
            if(closed.get()!=null)return;
            // Directed broadcast is subnet-specific. Do not assume every .255 is one.
            if(ticket.peer instanceof Inet4Address){
                java.util.Enumeration<NetworkInterface> all=NetworkInterface.getNetworkInterfaces();
                while(all!=null&&all.hasMoreElements()){
                    for(InterfaceAddress address:all.nextElement().getInterfaceAddresses())
                        if(ticket.peer.equals(address.getBroadcast())){reason="invalid";return;}
                }
            }
            raw.setTcpNoDelay(true);
            raw.setKeepAlive(true);
            if(cellular||vpn||route instanceof BoundLan){
                if(route==null){reason=vpn?"novpn":"cellular";return;}
                if(!current()){reason=changed();return;}
                try{route.bind(raw);}
                catch(IOException|RuntimeException denied){reason=vpn?"vpnbind":cellular&&diagnostics?"cellbind":"unreachable";return;}
            }
            if(!current()||closed.get()!=null){reason=changed();return;}
            progress("tcp");
            connecting=true;
            InetAddress target=cellular?route.socketPeer(ticket.peer):ticket.peer;
            raw.connect(new InetSocketAddress(target,ticket.port),8000);
            connected=true;
            if(!current()){reason=changed();return;}
            progress("tls");
            SSLContext context=SSLContext.getInstance("TLS");
            context.init(null,new TrustManager[]{trust},null);
            try(SSLSocket tls=(SSLSocket)context.getSocketFactory().createSocket(
                    raw,ticket.peer.getHostAddress(),ticket.port,true)){
                tls.setEnabledProtocols(new String[]{"TLSv1.2"});
                tls.setSoTimeout(8000);
                tls.startHandshake();
                handshake=true;
                if(closed.get()!=null)return;
                if(!current()){reason=changed();return;}
                OutputStream output=tls.getOutputStream();
                InputStream input=new BufferedInputStream(tls.getInputStream(),MAX);
                progress("admission");
                writeLine(output,(vpn?"FRM3|":cellular?"FRM2|":"FRM1|")+ticket.token);
                sentTicket=true;
                if(!"OK".equals(readLine(input,new byte[2]))){reason="rejected";return;}
                if(closed.get()!=null)return;
                if(!current()){reason=changed();return;}
                tls.setSoTimeout(0);
                writer=new Thread(()->transmit(output),"Mesh sender");
                authorized=true;
                writer.start();
                events.post(this,"open",ticket.peer.getHostAddress(),null);
                byte[] bytes=new byte[MAX];
                while(closed.get()==null){
                    String value=readLine(input,bytes);
                    if(!packet(value)){reason="invalid";return;}
                    // Limit outstanding UI callbacks even if the renderer is paused.
                    pending.acquire();
                    events.post(this,"data",value,pending::release);
                }
            }
        }catch(SocketTimeoutException timeout){reason="timeout";}
        catch(EOFException end){reason=authorized?"closed":!handshake?"handshake":"rejected";}
        catch(ProtocolException malformed){reason=authorized?"invalid":!handshake?"handshake":"rejected";}
        catch(InterruptedException cancelled){reason="closed";}
        catch(IOException|GeneralSecurityException|RuntimeException failure){
            if(trust.mismatch)reason="pin";
            else if(sentTicket&&!authorized)reason="rejected";
            else if(!connected)reason=connectError(failure,connecting);
            else if(!handshake)reason="handshake";
        }finally{
            if(route!=null&&!route.valid())reason=changed();
            stop(reason);
            events.post(this,"closed",closed.get(),null);
        }
    }

    private String connectError(Exception error,boolean connecting){
        // Android wraps errno in ConnectException/SocketException. Check a
        // bounded cause chain locally, never propagate exception text or IPs.
        Throwable cause=error;
        for(int depth=0;cause!=null&&depth<5;depth++,cause=cause.getCause()){
            String message=String.valueOf(cause.getMessage()).toLowerCase(java.util.Locale.ROOT);
            if(cause instanceof SecurityException||message.contains("eacces")||message.contains("eperm")||
                    message.contains("permission denied")||message.contains("operation not permitted")){
                if(diagnostics&&connecting)return "denied";
                if(vpn)return "vpnbind";
                return "unreachable";
            }
            if(message.contains("refused"))return "refused";
            if(diagnostics&&!cellular&&!vpn&&(message.contains("eafnosupport")||
                message.contains("address family not supported")))return ipv6?"noipv6":"noipv4";
            if(message.contains("timed out")||message.contains("etimedout"))return "timeout";
        }
        return "unreachable";
    }

    private void transmit(OutputStream output){
        try{
            while(closed.get()==null){
                String record=outgoing.take();
                if(record.isEmpty())break;
                writeLine(output,record);
                if(finishing&&outgoing.isEmpty())break;
            }
            if(finishing&&closed.get()==null)output.flush();
        }catch(InterruptedException cancelled){/* another thread already closed the link */}
        catch(IOException|RuntimeException disconnected){stop("io");}
    }

    // Protocol messages are the printable ASCII subset of UTF-8 terminated by LF.
    static String readLine(InputStream input,byte[] buffer)throws IOException{
        int count=0;
        while(true){
            int next=input.read();
            if(next<0)throw new EOFException();
            if(next=='\n')return new String(buffer,0,count,StandardCharsets.UTF_8);
            if(count==buffer.length||next<33||next>126)throw new ProtocolException();
            buffer[count++]=(byte)next;
        }
    }
    private static void writeLine(OutputStream output,String line)throws IOException{
        output.write((line+"\n").getBytes(StandardCharsets.UTF_8));
        output.flush();
    }
}
