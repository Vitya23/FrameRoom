package app.frameroom.mesh;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Standalone app_process or JVM run. Only the isolated build accepts loopback. */
public final class PathChecks {
    private static int checks;
    private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);checks++;}
    private static final String SID="abcdef1234",PATH="aaaabbbbccccdddd1111222233334444";
    private static InetAddress loop(int i)throws Exception{
        InetAddress address=InetAddress.getByAddress(new byte[]{127,0,0,(byte)i});
        check(address.isLoopbackAddress(),"loopback only");
        return address;
    }
    private static final class Side implements AutoCloseable {
        final ExecutorService ui=Executors.newSingleThreadExecutor();
        final RoomPaths paths;
        final BlockingQueue<JSONObject> inbox=new LinkedBlockingQueue<>();
        final ArrayList<JSONObject> pending=new ArrayList<>();
        volatile boolean allowed=true;
        int udp;
        Side(boolean first)throws Exception{
            InetAddress local=loop(first?1:2),peer=loop(first?2:1);
            paths=new RoomPaths(SID,PATH,local,peer,"L",first,new RoomPaths.Policy(){
                public boolean valid(){return allowed;}
                public void bind(Socket socket){}
                public void bind(DatagramSocket socket){}
            },task->{
                try{ui.execute(task);}catch(java.util.concurrent.RejectedExecutionException closed){}
            },(m,done)->{
                inbox.add(m);
                if(done!=null)done.run();
            });
            run(paths::start);
        }
        void run(Runnable job)throws Exception{ui.submit(job).get(5,TimeUnit.SECONDS);}
        void send(String op,Object... fields)throws Exception{
            JSONObject m=RoomTransport.event("command",fields).put("sid",SID).put("path",PATH);
            run(()->paths.command(op,m));
        }
        JSONObject next(String name)throws Exception{
            for(int i=0;i<pending.size();i++)if(name.equals(pending.get(i).opt("type")))return pending.remove(i);
            for(int i=0;i<8;i++){
                JSONObject m=inbox.poll(8,TimeUnit.SECONDS);
                check(m!=null,"missing "+name);
                check(SID.equals(m.opt("sid"))&&PATH.equals(m.opt("path")),"path identity");
                check(m.opt("ip")==null&&m.opt("peer")==null&&m.opt("ticket")==null,"no addresses");
                if(!"pathOffer".equals(m.opt("type")))check(m.opt("pin")==null&&m.opt("token")==null,"no secrets");
                if(name.equals(m.opt("type")))return m;
                if("pathDown".equals(m.opt("type")))throw new AssertionError(name+" failed: "+m.opt("kind")+" "+m.opt("reason"));
                pending.add(m);
            }
            throw new AssertionError("unexpected events");
        }
        void quiet()throws Exception{
            check(pending.isEmpty()&&inbox.poll(200,TimeUnit.MILLISECONDS)==null,"unexpected packet");
        }
        void up()throws Exception{
            udp=(int)next("pathUdp").opt("port");check(udp>=1024&&udp<=65535,"UDP port");
        }
        void peer(int p)throws Exception{send("roomPathPeer","kind","udp","port",p);}
        void reverse(JSONObject m)throws Exception{
            send("roomPathPeer","kind","reverse","port",m.opt("port"),"pin",m.opt("pin"),"token",m.opt("token"));
        }
        void down(String kind)throws Exception{check(kind.equals(next("pathDown").opt("kind")),"down "+kind);}
        boolean confirmed()throws Exception{return ui.submit(paths::confirmed).get(5,TimeUnit.SECONDS);}
        public void close()throws Exception{
            run(paths::stop);
            ui.shutdown();
        }
    }
    private static String frame(int count){
        byte[] bytes=new byte[count];new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    private static void transfer(Side sender,Side receiver,int n)throws Exception{
        String data=frame(n);
        sender.send("roomPathUdp","data",data);
        JSONObject m=receiver.next("pathData");
        check(data.equals(m.opt("data"))&&(int)m.opt("port")==sender.udp,"UDP frame");
    }
    private static void exercise()throws Exception{
        try(Side a=new Side(true);Side b=new Side(false)){
            a.up();
            b.peer(a.udp); // accept remote port even if the local announcement has not arrived
            b.up();a.peer(b.udp);
            a.peer(1024);a.send("roomPathPort","port",1024);
            a.send("roomPathUdp","data",frame(31));
            a.send("roomPathUdp","data",frame(1201));
            a.send("roomPathUdp","data",frame(32)+"=");
            JSONObject stale=RoomTransport.event("request","sid",SID,"path","wrong","data",frame(42));
            a.run(()->a.paths.command("roomPathUdp",stale));
            transfer(a,b,32);transfer(b,a,1200);
            byte[] bytes=new byte[64];
            try(DatagramSocket wrong=new DatagramSocket(0,loop(1))){
                wrong.send(new DatagramPacket(bytes,bytes.length,loop(1),a.udp));
            }
            try(DatagramSocket nat=new DatagramSocket(0,loop(2))){
                nat.setSoTimeout(2500);
                nat.send(new DatagramPacket(bytes,bytes.length,loop(1),a.udp));
                JSONObject m=a.next("pathData");
                check((int)m.opt("port")==nat.getLocalPort(),"translated port");
                transfer(a,b,48); // arrival alone is not authentication
                a.send("roomPathPort","port",nat.getLocalPort());
                String data=frame(96);
                a.send("roomPathUdp","data",data);
                DatagramPacket received=new DatagramPacket(new byte[128],128);
                nat.receive(received);
                check(received.getAddress().equals(loop(1))&&received.getPort()==a.udp&&
                    received.getLength()==96&&java.util.Arrays.equals(java.util.Arrays.copyOf(received.getData(),96),
                        Base64.getUrlDecoder().decode(data)),"binary UDP with verified port");
            }
            JSONObject offer=a.next("pathOffer");
            try(Socket wrong=new Socket()){
                wrong.bind(new InetSocketAddress(loop(1),0));
                wrong.connect(new InetSocketAddress(loop(1),(int)offer.opt("port")),1500);
                wrong.setSoTimeout(1500);
                check(wrong.getInputStream().read()==-1,"reject unrelated address before TLS");
            }
            b.reverse(offer);b.reverse(offer);
            a.next("pathOpen");b.next("pathOpen");
            check(!a.confirmed()&&!b.confirmed(),"application must authenticate reverse channel");
            a.send("roomPathSend","data","proof_A");
            check("proof_A".equals(b.next("pathPacket").opt("data")),"reverse hello");
            b.send("roomPathSend","data","proof_B");
            check("proof_B".equals(a.next("pathPacket").opt("data")),"reverse reply");
            a.send("roomPathConfirm");b.send("roomPathConfirm");
            check(a.confirmed()&&b.confirmed(),"mutual confirmation");
            a.send("roomPathDrop","kind","unknown");
            a.send("roomPathDrop","kind","udp");
            a.send("roomPathDrop","kind","udp");a.down("udp");
            check(a.confirmed(),"dropping UDP leaves reverse active");
            a.run(a.paths::primaryLost);b.run(b.paths::primaryLost);
            b.down("udp");
            check(a.confirmed()&&b.confirmed(),"reverse survived");
            String value=frame(24576);
            b.send("roomPathSend","data",value);
            check(value.equals(a.next("pathPacket").opt("data")),"32 KiB record after failover");
            a.send("roomPathUdp","data",frame(64));b.quiet();
            b.allowed=false;b.run(b.paths::changed);
            b.down("reverse");a.down("reverse");
            check(!a.confirmed()&&!b.confirmed(),"network revoked");
        }
    }
    private static void reject()throws Exception{
        try(Side a=new Side(true);Side b=new Side(false)){
            a.up();b.up();
            JSONObject bad=a.next("pathOffer");
            String pin=(String)bad.opt("pin");
            bad.put("pin",("a".equals(pin.substring(0,1))?"b":"a")+pin.substring(1));
            b.reverse(bad);b.down("reverse");
            b.peer(1023);b.down("udp");
            check(!a.confirmed()&&!b.confirmed(),"failed pin");
            a.run(a.paths::primaryLost);a.down("udp");a.down("reverse");
        }
    }
    private static void drop()throws Exception{
        try(Side a=new Side(true);Side b=new Side(false)){
            a.up();b.up();a.peer(b.udp);b.peer(a.udp);
            b.reverse(a.next("pathOffer"));a.next("pathOpen");b.next("pathOpen");
            a.send("roomPathConfirm");b.send("roomPathConfirm");
            a.send("roomPathDrop","kind","reverse");a.down("reverse");b.down("reverse");
            check(!a.confirmed()&&!b.confirmed(),"reverse drop");
            transfer(a,b,32);transfer(b,a,64);
        }
    }
    private static void bye(boolean fromListener)throws Exception{
        try(Side a=new Side(true);Side b=new Side(false)){
            a.up();b.up();
            b.reverse(a.next("pathOffer"));a.next("pathOpen");b.next("pathOpen");
            a.send("roomPathConfirm");b.send("roomPathConfirm");
            Side from=fromListener?a:b,to=fromListener?b:a;
            String large=frame(24576);
            JSONObject tail=RoomTransport.event("command","sid",SID,"path",PATH,"data",large);
            JSONObject bye=RoomTransport.event("command","sid",SID,"path",PATH,"data","Ynll");
            from.run(()->{
                from.paths.command("roomPathSend",tail);
                from.paths.command("roomPathSend",bye);
                from.paths.command("roomPathStop",bye);
                from.paths.command("roomPathSend",tail);
            });
            check(large.equals(to.next("pathPacket").opt("data")),"ordered data before hangup");
            check("Ynll".equals(to.next("pathPacket").opt("data")),"final bye before pathDown");
            to.down("reverse");
            check(!a.confirmed()&&!b.confirmed(),"reserve released after drain");
            to.quiet();
        }
    }
    public static void main(String[] args)throws Exception{
        exercise();reject();drop();bye(false);bye(true);
        System.out.println("PASS Android reverse TLS, primary loss, UDP binary, NAT port, bounds and pin: "+checks);
    }
}
