package app.frameroom.mesh;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Isolated loopback sockets only. The bridge sees opaque peer IDs, never a remote IP. */
public final class MeetChecks {
    private static final String SID="a1b2c3d4",HEX="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private static int count;
    private static void check(boolean ok,String label){
        if(!ok)throw new AssertionError(label+" ("+count+")");
        count++;
    }
    private static InetAddress local(int last)throws Exception{
        InetAddress ip=InetAddress.getByAddress(new byte[]{127,0,0,(byte)last});
        check(ip.isLoopbackAddress(),"local only");
        return ip;
    }
    private static String frame(int n){
        byte[] raw=new byte[n];new SecureRandom().nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }
    private static final class Side implements RoomMeet.Policy,AutoCloseable {
        final RoomMeet meet;
        final LinkedBlockingQueue<JSONObject> inbox=new LinkedBlockingQueue<>();
        final String list;
        volatile boolean live=true,permit=true;
        Side(int addr,String mode,boolean dual)throws Exception{
            this(addr,mode,dual,false);
        }
        Side(int addr,String mode,boolean dual,boolean resume)throws Exception{
            Map<InetAddress,String> sources=new LinkedHashMap<>();
            sources.put(local(addr),mode);
            if(dual)sources.put(local(3),mode);
            meet=new RoomMeet(SID,sources,this,(e,done)->{inbox.add(e);if(done!=null)done.run();},resume);
            meet.start();
            list=(String)next("meetReady").opt("list");
            MeetChecks.check(resume?meet.invitationList()==null:list.equals(meet.invitationList()),"local copy policy");
        }
        public boolean valid(){return live;}
        public void bind(InetAddress ip,DatagramSocket socket){
            if(!ip.isLoopbackAddress())throw new AssertionError("attempted external bind");
        }
        public RoomMeet.Decision check(InetAddress local,String mode,InetAddress peer){
            if(!local.isLoopbackAddress()||!peer.isLoopbackAddress())throw new AssertionError("external destination");
            return permit?RoomMeet.Decision.allow(peer):RoomMeet.Decision.deny("excluded");
        }
        void command(String op,Object... fields)throws Exception{
            meet.command(op,RoomTransport.event("cmd",fields).put("sid",SID));
        }
        JSONObject next(String type)throws Exception{
            JSONObject e=inbox.poll(3,TimeUnit.SECONDS);
            MeetChecks.check(e!=null&&type.equals(e.opt("type")),"expected "+type);
            MeetChecks.check(SID.equals(e.opt("sid"))&&e.opt("ticket")==null&&e.opt("ip")==null&&
                e.opt("address")==null&&e.opt("port")==null,"opaque events");
            return e;
        }
        int port(int n){return Integer.parseInt(list.split(";")[n].split(",")[2]);}
        void peer(int route,int port,boolean mobile,boolean expected)throws Exception{
            String ticket=(mobile?"FRM2":"FRM1")+"|127.0.0.1|"+port+"|"+HEX+"|"+HEX;
            command("roomMeetPeer","ticket",ticket,"route",route);
            JSONObject e=next("meetRoute");
            MeetChecks.check((int)e.opt("route")==route&&Boolean.valueOf(expected).equals(e.opt("ok")),"route result");
        }
        void send(int route,String data)throws Exception{command("roomMeetSend","route",route,"data",data);}
        int packet(String data,String mode)throws Exception{
            JSONObject e=next("meetData");
            MeetChecks.check(data.equals(e.opt("data"))&&"IPv4".equals(e.opt("family"))&&
                mode.equals(e.opt("mode")),"opaque UDP frame");
            int from=(int)e.opt("from");
            MeetChecks.check(from>0,"positive local peer ID");
            return from;
        }
        void use(int from,boolean ok)throws Exception{
            command("roomMeetUse","from",from);
            JSONObject e=next("meetUse");
            MeetChecks.check((int)e.opt("from")==from&&Boolean.valueOf(ok).equals(e.opt("ok")),"fresh tuple");
        }
        void confirm()throws Exception{
            command("roomMeetConfirm");
            for(int i=0;i<100&&!meet.confirmed();i++)Thread.sleep(10);
            MeetChecks.check(meet.confirmed()&&meet.invitationList()==null,"confirmed, no copy");
        }
        void quiet()throws Exception{MeetChecks.check(inbox.poll(100,TimeUnit.MILLISECONDS)==null,"no event");}
        public void close(){meet.stop("closed");}
    }
    private static void exercise(boolean mobile)throws Exception{
        try(Side a=new Side(1,"LV",true);Side b=new Side(2,mobile?"m":"LV",false)){
            check(a.list.split(";").length==2&&b.list.isEmpty()==mobile,"private mobile source omitted");
            int target=a.port(0);
            b.peer(0,target,mobile,true);
            b.peer(0,target,mobile,false);
            b.peer(1,target,mobile,false);
            b.peer(2,1023,mobile,false);
            b.permit=false;b.peer(3,target,mobile,false);b.permit=true;
            b.send(0,frame(31));b.send(0,frame(1201));b.send(0,frame(32)+"=");
            String first=frame(32),reply=frame(1200);
            b.send(0,first);
            int ab=a.packet(first,"L");
            a.use(-1,false);a.use(ab,true);
            a.send(-1,reply);
            int ba=b.packet(reply,mobile?"M":"L");
            b.use(ba,true);
            b.send(-1,first);check(a.packet(first,"L")==ab,"peer ID retained");
            int alternate=a.port(1);
            a.confirm();b.confirm();
            try(DatagramSocket different=new DatagramSocket(0,local(4))){
                byte[] bytes=new byte[64];
                different.send(new DatagramPacket(bytes,bytes.length,local(1),target));
                different.send(new DatagramPacket(bytes,bytes.length,local(3),alternate));
            }
            a.quiet();b.send(0,first);a.quiet(); // after confirm, signed tuple only
            b.send(-1,reply);check(a.packet(reply,"L")==ab,"frozen identity");
            b.use(ba+1,false);
            a.send(-1,first);check(b.packet(first,mobile?"M":"L")==ba,"confirmed reply");
            String last=frame(48);
            b.send(-1,last);b.command("roomMeetStop");
            check(a.packet(last,"L")==ab,"final bye");
            check("closed".equals(b.next("meetClosed").opt("reason")),"closed");
        }
    }
    private static void reject()throws Exception{
        try(Side a=new Side(1,"LV",false);Side b=new Side(2,"LV",false)){
            b.peer(4,a.port(0),false,true);
            a.permit=false;b.send(4,frame(40));a.quiet();
            check(a.meet.receivedCount()==1,"pre-filter count");
            a.permit=true;
            String data=frame(49);b.send(4,data);
            int from=a.packet(data,"L");
            a.use(from,true);
            a.permit=false;a.command("roomMeetConfirm");
            check("changed".equals(a.next("meetClosed").opt("reason")),"revoked route");
            b.live=false;b.send(4,data);
            check("changed".equals(b.next("meetClosed").opt("reason")),"revoked network");
        }
        try(Side a=new Side(1,"LV",false)){
            a.command("roomMeetConfirm");
            check("expired".equals(a.next("meetClosed").opt("reason")),"no fresh selection");
        }
    }
    private static void wifi()throws Exception{
        try(Side wifi=new Side(2,"LVm",false);Side neighbour=new Side(1,"LV",false);
            DatagramSocket remote=new DatagramSocket(0,local(1));DatagramSocket stranger=new DatagramSocket(0,local(4))){
            remote.setSoTimeout(2500);
            check(wifi.list.equals("LV,127.0.0.2,"+wifi.port(0)),"only LAN listener in invitation");
            wifi.peer(0,neighbour.port(0),false,true);
            wifi.peer(1,remote.getLocalPort(),true,true);
            String data=frame(64);
            wifi.send(0,data);
            int from=neighbour.packet(data,"L");
            neighbour.use(from,true);neighbour.send(-1,data);
            int lan=wifi.packet(data,"L");
            wifi.send(1,data);
            DatagramPacket probe=new DatagramPacket(new byte[128],128);
            remote.receive(probe);
            check(probe.getAddress().equals(local(2))&&probe.getPort()!=wifi.port(0)&&probe.getLength()==64,
                "Internet probe from a distinct unadvertised socket");
            stranger.send(probe);
            wifi.quiet();
            remote.send(probe);
            int reply=wifi.packet(data,"M");
            check(reply!=lan,"independent LAN and Internet endpoints");
            wifi.use(reply,true);wifi.confirm();
            neighbour.send(-1,data);wifi.quiet();
            wifi.send(-1,data);remote.receive(probe);remote.send(probe);
            check(wifi.packet(data,"M")==reply,"confirmed Internet pair remains on its own socket");
        }
    }
    private static void resume()throws Exception{
        // The isolated test build substitutes loopback for the two public IPs.
        // The production Ticket parser and OS network policy remain unchanged.
        try(Side a=new Side(1,"MV",false,true);Side b=new Side(2,"m",false,true)){
            int port=RoomMeet.RESUME_PORT;
            check(port==47863&&a.port(0)==port&&b.list.isEmpty(),"fixed port and hidden NAT source");
            check(!a.meet.confirmed()&&!b.meet.confirmed(),"no microphone authorisation on bind");
            b.peer(0,port-1,true,false);
            b.peer(1,port,false,false);
            b.peer(2,port,true,true);
            String msg=frame(32);
            b.send(2,msg);int from=a.packet(msg,"M");a.use(from,true);
            a.send(-1,msg);int back=b.packet(msg,"M");b.use(back,true);
            check(!a.meet.confirmed()&&!b.meet.confirmed(),"use is not confirmation");
            a.confirm();b.confirm();
            b.send(-1,msg);check(a.packet(msg,"M")==from,"same fixed socket");
            LinkedBlockingQueue<JSONObject> events=new LinkedBlockingQueue<>();
            Map<InetAddress,String> sources=new LinkedHashMap<>();
            sources.put(local(3),"MV");
            sources.put(local(1),"MV");
            RoomMeet conflict=new RoomMeet(SID,sources,a,(e,done)->events.add(e),true);
            try{
                conflict.start();
                JSONObject e=events.poll(3,TimeUnit.SECONDS);
                check(e!=null&&"meetClosed".equals(e.opt("type"))&&"bind".equals(e.opt("reason")),
                    "port conflict fails without fallback");
                try(DatagramSocket released=new DatagramSocket(port,local(3))){
                    check(released.getLocalPort()==port,"partial listener released");
                }
            }finally{conflict.stop("closed");}
        }
        try(Side again=new Side(1,"MV",false,true)){
            check(again.port(0)==RoomMeet.RESUME_PORT,"port released on stop");
        }
    }
    // Optional wall-clock check for the JVM suite. Device smoke tests remain short.
    private static void freshness()throws Exception{
        try(Side a=new Side(1,"LV",false);Side b=new Side(2,"LV",false);
            DatagramSocket alt=new DatagramSocket(0,local(4))){
            b.peer(0,a.port(0),false,true);
            String data=frame(48);
            b.send(0,data);
            int prior=a.packet(data,"L");
            byte[] bytes=Base64.getUrlDecoder().decode(data);
            DatagramPacket packet=new DatagramPacket(bytes,bytes.length,local(1),a.port(0));
            alt.send(packet);
            int refreshed=a.packet(data,"L");
            check(prior!=refreshed,"distinct opaque IDs");
            for(int i=0;i<3;i++){
                Thread.sleep(2850);
                alt.send(packet);
                check(a.packet(data,"L")==refreshed,"heartbeat refresh");
            }
            a.use(prior,false);a.use(refreshed,true);
            b.send(0,data);check(a.packet(data,"L")!=prior,"expired ID not reused");
            a.confirm();
            for(int i=0;i<90;i++)b.send(0,data);
            alt.send(packet);
            check(a.packet(data,"L")==refreshed,"other peers cannot exhaust confirmed packet budget");
        }
    }
    public static void main(String[] args)throws Exception{
        exercise(false);exercise(true);reject();wifi();resume();
        if(args.length==1&&"timed".equals(args[0]))freshness();
        System.out.println("PASS Android UDP-only loopback, stable peer, hidden cellular address, confirmation and bye: "+count);
    }
}
