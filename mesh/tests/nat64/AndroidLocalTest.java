package app.frameroom.mesh;

import android.net.InetAddresses;
import android.net.IpPrefix;
import android.net.LinkProperties;
import android.os.Build;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;

/** Development-only Android smoke test. No app context, contacts, network switch
 * or outside endpoints. Compile separately, never into the application APK. */
public final class AndroidLocalTest {
    private static void check(boolean ok){
        if(!ok)throw new AssertionError();
    }
    private static void echo(String literal,String family)throws Exception{
        InetAddress ip=InetAddresses.parseNumericAddress(literal);
        check(ip.isLoopbackAddress());
        try(ServerSocket host=new ServerSocket();Socket phone=new Socket()){
            host.bind(new InetSocketAddress(ip,0),1);
            host.setSoTimeout(1600);
            phone.bind(new InetSocketAddress(ip,0));
            phone.connect(new InetSocketAddress(ip,host.getLocalPort()),1600);
            phone.setSoTimeout(1600);
            try(Socket peer=host.accept()){
                peer.setSoTimeout(1600);
                check(peer.getInetAddress().equals(ip)&&phone.getInetAddress().equals(ip));
                phone.getOutputStream().write(71);
                check(peer.getInputStream().read()==71);
                peer.getOutputStream().write(72);
                check(phone.getInputStream().read()==72);
            }
        }
        System.out.println("PASS Android TCP loopback "+family+" both directions");
    }
    private static void prefix(){
        if(Build.VERSION.SDK_INT<30){System.out.println("SKIP Android NAT64 prefix API");return;}
        LinkProperties fixture=new LinkProperties();
        fixture.setNat64Prefix(new IpPrefix(InetAddresses.parseNumericAddress("64:ff9b::"),96));
        IpPrefix prefix=fixture.getNat64Prefix();
        String suffix="|12345|"+"a".repeat(64)+"|"+"b".repeat(64);
        Ticket t=Ticket.parse("FRM2|11.22.33.44"+suffix);
        check(t!=null&&t.cellular&&!t.vpn);
        InetAddress mapped=Nat64.synthesize(prefix.getAddress(),prefix.getPrefixLength(),t.peer);
        check(prefix.contains(mapped)&&mapped.equals(InetAddresses.parseNumericAddress("64:ff9b::b16:212c")));
        check(t.peer.getAddress().length==4);
        check(Ticket.parse("FRM2|64:ff9b::b16:212c"+suffix)==null);
        check(Ticket.parse("FRM2|10.0.0.1"+suffix)==null);
        System.out.println("PASS Android numeric ticket, synthetic LinkProperties and NAT64 prefix");
    }
    public static void main(String[] args)throws Exception{
        Nat64Test.main(args);
        prefix();
        echo("127.0.0.1","IPv4");
        echo("::1","IPv6");
    }
}
