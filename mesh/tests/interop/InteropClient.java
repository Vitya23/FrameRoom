package app.frameroom.mesh;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** No arguments. The parent passes each generated invitation through a private pipe. */
public final class InteropClient {
    private static final int COUNT=80;
    private static int stage;
    private static final String ADDRESS="127.0.0.1";
    private final LinkedBlockingQueue<String> events=new LinkedBlockingQueue<>();
    private final MeshLink link;
    private boolean bound;
    private final boolean bindingRequired;
    private final String loopback;

    private InteropClient(String invitation){
        Ticket ticket=Ticket.parse(invitation);
        check(ticket!=null&&ticket.peer.isLoopbackAddress());
        loopback=ticket.peer.getHostAddress();
        bindingRequired=ticket.cellular||ticket.vpn;
        MeshLink.Route route=new MeshLink.Route(){
            public boolean valid(){return true;}
            public void bind(java.net.Socket socket)throws java.io.IOException{
                check(!bound&&!socket.isConnected()&&ticket.peer.isLoopbackAddress());
                socket.bind(new java.net.InetSocketAddress(ticket.peer,0));
                bound=true;
            }
        };
        link=new MeshLink("beef0281",ticket,(source,type,value,done)->{
            events.add(type+"|"+value);
            if(done!=null)done.run();
        },route);
        link.start();
    }
    private static void check(boolean result){
        if(!result)throw new AssertionError();
    }
    private String next()throws InterruptedException{
        String result=events.poll(12,TimeUnit.SECONDS);
        check(result!=null);
        return result;
    }
    private void expect(String value)throws InterruptedException{
        String actual=next();
        if(stage==9&&!value.equals(actual)&&actual.startsWith("closed|")){
            stage=20+Arrays.asList("refused","unreachable","pin","timeout","cellular","changed","handshake","io","rejected").indexOf(actual.substring(7));
        }
        check(value.equals(actual));
    }

    private static String packet(String source,int number){
        byte[] bytes;
        if(number==COUNT-1){
            bytes=new byte[24576];
            Arrays.fill(bytes,(byte)0xff);
            bytes[0]=(byte)0xfb;
        }else bytes=("Пакет "+source+" "+number+" 🟣").getBytes(StandardCharsets.UTF_8);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    private static void reject(String ticket,int field,String reason)throws InterruptedException{
        String[] parts=ticket.split("\\|",-1);
        String original=parts[field];
        parts[field]=(original.charAt(0)=='a'?"b":"a")+original.substring(1);
        InteropClient client=new InteropClient(String.join("|",parts));
        try{client.expect("closed|"+reason);}
        finally{client.link.stop("closed");}
    }
    private void exchange(int round)throws InterruptedException{
        try{
            expect("open|"+loopback);
            check(bound==bindingRequired);
            for(int i=0;i<COUNT;i++)link.send(packet("android",i));
            for(int i=0;i<COUNT;i++)expect("data|"+packet("windows",i));
            // Receipt through the actual transport, not a second control socket.
            link.send("b2s");
            expect("data|b2s");
            if(round==1){
                link.send("a".repeat(32769));
                expect("closed|invalid");
            }else{
                link.send("ZG9uZQ");
                String end=next();
                check(end.equals("closed|closed")||end.equals("closed|io"));
            }
        }finally{link.stop("closed");}
    }

    public static void main(String[] args){
        stage=1;
        try{
            check(args.length==0);
            BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.US_ASCII));
            String ticket=input.readLine();
            check(ticket!=null&&ticket.startsWith("FRM1|"+ADDRESS+"|"));
            check(Ticket.parse(ticket.replace(ADDRESS,"192.168.1.1"))==null);
            stage=2;
            reject(ticket,3,"pin");
            stage=3;
            reject(ticket,4,"rejected");
            stage=4;
            new InteropClient(ticket).exchange(1);
            stage=5;
            new InteropClient(input.readLine()).exchange(2);
            stage=6;
            String cell=input.readLine();
            check(cell.startsWith("FRM2|"+ADDRESS+"|"));
            reject(cell,3,"pin");
            reject(cell,4,"rejected");
            new InteropClient(cell).exchange(3);
            stage=10;
            String vpn=input.readLine();
            check(vpn.startsWith("FRM3|"+ADDRESS+"|"));
            reject(vpn,3,"pin");
            reject(vpn,4,"rejected");
            // A valid token with the wrong mode must not cross protocols.
            InteropClient downgrade=new InteropClient(vpn.replace("FRM3|","FRM2|"));
            try{downgrade.expect("closed|rejected");}
            finally{downgrade.link.stop("closed");}
            new InteropClient(vpn).exchange(5);
            stage=7;
            Ticket local6=Ticket.parse(cell.replace(ADDRESS,"::1"));
            check(local6!=null&&local6.peer.isLoopbackAddress()&&local6.peer.getAddress().length==16);
            String ipv6=input.readLine();
            if(ipv6==null)return; // Host explicitly skipped a locally prohibited TCP test.
            check(ipv6.startsWith("FRM2|::1|"));
            stage=8;
            InteropClient finalClient=new InteropClient(ipv6);
            stage=9;
            finalClient.exchange(4);
            stage=11;
            String vpn6=input.readLine();
            check(vpn6.startsWith("FRM3|::1|"));
            new InteropClient(vpn6).exchange(6);
        }catch(Throwable failure){
            // Only a fixed stage exits the subprocess. No ticket or exception output.
            System.exit(stage);
        }
    }
}
