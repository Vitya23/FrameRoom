package app.frameroom.mesh;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.util.Collections;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/** Run the real RoomHost and MeshLink over TLS. Never contact a remote network. */
public final class HostChecks {
    private static final String SID="ab00cd11";
    private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
    private static String change(String s){return (s.charAt(0)=='a'?"b":"a")+s.substring(1);}

    private final InetAddress here;
    private final String flags;
    private final BlockingQueue<JSONObject> events=new LinkedBlockingQueue<>();
    private final AtomicBoolean allowed=new AtomicBoolean(true);
    private final RoomHost host;
    private String token,pin;
    private int port;

    private HostChecks(InetAddress address,String modes){
        here=address;
        flags=modes;
        host=new RoomHost(SID,Collections.singletonMap(here,flags),(event,done)->{
            events.add(event);
            if(done!=null)done.run();
        },allowed::get);
    }
    private JSONObject next(String type)throws InterruptedException{
        for(int i=0;i<32;i++){
            JSONObject event=events.poll(10,TimeUnit.SECONDS);
            check(event!=null,"missing "+type);
            check(SID.equals(event.opt("sid")),"session");
            if("progress".equals(event.opt("type")))continue;
            check(type.equals(event.opt("type")),"unexpected event while waiting for "+type);
            if(!"ticket".equals(type)){
                check(event.opt("ticket")==null&&event.opt("token")==null&&event.opt("pin")==null,"secret in event");
            }
            return event;
        }
        throw new AssertionError("callback limit");
    }
    private JSONObject epoch(String type,int expected)throws InterruptedException{
        JSONObject event=next(type);
        check(Integer.valueOf(expected).equals(event.opt("epoch")),"wrong epoch");
        return event;
    }
    private void start()throws Exception{
        check(here.isLoopbackAddress(),"non-loopback listener");
        host.start();
        String ticket=(String)next("ticket").opt("ticket");
        check(ticket!=null&&ticket.equals(host.ticketForCopy())&&!host.connected(),"ticket availability");
        String[] f=ticket.split("[|]",-1);
        check(f.length==4&&"FRC1".equals(f[0]),"invitation format");
        pin=f[1];token=f[2];
        check(pin.matches("[0-9a-f]{64}")&&token.matches("[0-9a-f]{64}"),"pin and token format");
        String[] item=f[3].split(",",-1);
        check(item.length==3&&item[0].equals(flags)&&item[1].equals(here.getHostAddress()),"exact endpoint");
        port=Integer.parseInt(item[2]);
        check(port>0&&port<65536,"ephemeral port");
    }
    private final class Client implements AutoCloseable {
        final BlockingQueue<String> notices=new LinkedBlockingQueue<>();
        final MeshLink link;
        Client(String mode,String fingerprint,String secret)throws Exception{
            check(here.isLoopbackAddress(),"non-loopback client");
            Ticket t=new Ticket(here,port,fingerprint,secret,"M".equals(mode),"V".equals(mode));
            MeshLink.BoundLan route=new MeshLink.BoundLan(){
                public boolean valid(){return true;}
                public void bind(Socket socket)throws IOException{socket.bind(new InetSocketAddress(here,0));}
            };
            link=new MeshLink("beef0088",t,(current,type,value,done)->{
                notices.add("open".equals(type)?type:type+"/"+value);
                if(done!=null)done.run();
            },route);
            link.start();
        }
        void expect(String value)throws InterruptedException{
            check(value.equals(notices.poll(10,TimeUnit.SECONDS)),"unexpected client state");
        }
        @Override public void close(){link.stop("closed");}
    }
    private void rejected(String mode,String fingerprint,String secret,String reason)throws Exception{
        try(Client client=new Client(mode,fingerprint,secret)){client.expect("closed/"+reason);}
        check(!host.connected(),"failed admission became trusted");
    }
    private void exercise(String mode)throws Exception{
        try{
            start();
            rejected(mode,change(pin),token,"pin");
            rejected(mode,pin,change(token),"rejected");
            rejected("M".equals(mode)?"L":"M",pin,token,"rejected");
            String nextToken=change(token);
            try(Client client=new Client(mode,pin,token)){
                client.expect("open");
                JSONObject open=epoch("open",1);
                check(mode.equals(open.opt("mode")),"unexpected mode");
                check((here.getAddress().length==4?"IPv4":"IPv6").equals(open.opt("family")),"unexpected family");
                check(host.ticketForCopy()==null&&!host.connected(),"not confirmed");
                host.send(1,"hello");client.expect("data/hello");
                client.link.send("hello");
                check("hello".equals(epoch("data",1).opt("data")),"return path");
                host.rotate(1,nextToken);
                epoch("rotated",1);
                check(!host.connected(),"rotation is not confirmation");
                host.confirm(1);
                check(host.connected(),"not connected after confirmation");
                host.reserve(true);
                host.drop(1);
                epoch("lost",1);
                check(!host.connected()&&host.ticketForCopy()==null,"stale QR after rotation");
            }
            // Even the rotated token cannot displace an active reverse channel.
            // No handshake is started, and admission resumes after its loss.
            try(Socket other=new Socket()){
                other.connect(new InetSocketAddress(here,port),1500);
                other.setSoTimeout(1500);
                check(other.getInputStream().read()==-1,"new candidate displaced reverse");
            }
            host.reserve(false);
            rejected(mode,pin,token,"rejected");
            try(Client client=new Client(mode,pin,nextToken)){
                client.expect("open");epoch("open",2);
                host.send(1,"obsolete");host.drop(1);host.confirm(1);host.rotate(1,token);
                check(!host.connected(),"stale confirmation reused");
                host.confirm(2);check(host.connected(),"resume");
                String limit="x".repeat(32768);
                host.send(2,limit);client.expect("data/"+limit);
                client.link.send(limit);
                check(limit.equals(epoch("data",2).opt("data")),"record boundary");
                host.send(2,"bye");host.stop("closed");
                client.expect("data/bye");
                check("closed".equals(next("closed").opt("reason")),"orderly close");
            }
            System.out.println("PASS  Android host "+(here.getAddress().length==4?"IPv4":"IPv6")+" "+mode+" TLS, invitation, confirmation, epoch, reconnect, 32 KiB and final record");
        }finally{host.stop("closed");}
    }
    private void revoke()throws Exception{
        try{
            start();
            allowed.set(false);
            try(Socket probe=new Socket()){
                probe.connect(new InetSocketAddress(here,port),1500);
                check("changed".equals(next("closed").opt("reason")),"revoked network retained");
                check(host.ticketForCopy()==null,"stale invitation after network change");
            }
        }finally{host.stop("closed");}
    }
    private void interrupted()throws Exception{
        try{
            start();
            try(Client c=new Client("L",pin,token)){
                c.expect("open");epoch("open",1);
                host.rotate(1,change(token));epoch("rotated",1);
                host.drop(1);epoch("lost",1);next("closed");
                check(host.ticketForCopy()==null&&!host.connected(),"incomplete rotation retained");
            }
        }finally{host.stop("closed");}
    }
    private static boolean localV6(InetAddress v6)throws IOException{
        check(v6.isLoopbackAddress(),"non-loopback control");
        try(ServerSocket listener=new ServerSocket(0,1,v6);Socket client=new Socket()){
            client.connect(new InetSocketAddress(v6,listener.getLocalPort()),1200);
            listener.setSoTimeout(1200);
            try(Socket peer=listener.accept()){return peer.getInetAddress().equals(v6);}
        }catch(SocketException unavailable){
            System.out.println("SKIP  IPv6 TCP loopback unavailable on this machine");
            return false;
        }
    }
    public static void main(String[] args)throws Exception{
        InetAddress v4=InetAddress.getByAddress(new byte[]{127,0,0,1});
        new HostChecks(v4,"LV").exercise("L");
        new HostChecks(v4,"MV").exercise("M");
        new HostChecks(v4,"V").exercise("V");
        new HostChecks(v4,"L").revoke();
        new HostChecks(v4,"L").interrupted();
        HostChecks invalid=new HostChecks(InetAddress.getByAddress(new byte[4]),"L");
        invalid.host.start();
        check("invalid".equals(invalid.next("closed").opt("reason")),"wildcard");
        System.out.println("PASS  Host network revocation, interrupted token rotation, wildcard refusal");
        byte[] bytes=new byte[16];bytes[15]=1;
        InetAddress v6=InetAddress.getByAddress(bytes);
        if(localV6(v6))new HostChecks(v6,"MV").exercise("M");
    }
}
