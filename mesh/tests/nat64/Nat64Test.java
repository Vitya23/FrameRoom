package app.frameroom.mesh;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;

/** Offline vectors. No DNS, sockets, Android context or real invitations. */
public final class Nat64Test {
    private static int checks;

    private static void check(boolean condition,String name){
        if(!condition)throw new AssertionError(name);
        checks++;
    }
    private static InetAddress v4(int a,int b,int c,int d)throws UnknownHostException{
        return InetAddress.getByAddress(new byte[]{(byte)a,(byte)b,(byte)c,(byte)d});
    }
    private static Inet6Address v6(String words)throws UnknownHostException{
        // Uncompressed hexadecimal groups with implicit trailing zeros.
        String[] groups=words.split(":");
        byte[] bytes=new byte[16];
        for(int i=0;i<groups.length;i++){
            int n=Integer.parseInt(groups[i],16);
            bytes[i*2]=(byte)(n>>8);
            bytes[i*2+1]=(byte)n;
        }
        return Inet6Address.getByAddress(null,bytes,-1);
    }
    private static void vector(String words,int bits,String expected)throws UnknownHostException{
        Inet6Address prefix=v6(words);
        byte[] before=prefix.getAddress();
        Inet6Address mapped=Nat64.synthesize(prefix,bits,v4(11,22,33,44));
        check(v6(expected).equals(mapped),"wrong synthesis for "+words+"/"+bits);
        check(Arrays.equals(before,prefix.getAddress()),"mutable prefix");
        check(mapped.getScopeId()==0&&mapped.getAddress()[8]==0,"reserved byte or scope");
        for(int i=bits/8;i<16;i++){
            byte[] bad=before.clone();
            bad[i]=1;
            check(!Nat64.validPrefix(Inet6Address.getByAddress(null,bad,-1),bits),"host bits "+bits+"/"+i);
        }
    }
    public static void main(String[] args)throws Exception{
        // Same bit layout as RFC 6052 section 2.4. Documentation addresses
        // from the RFC are disallowed by Ticket, so use other numeric inputs.
        vector("2600:1111",32,"2600:1111:b16:212c");
        vector("2600:1111:2200",40,"2600:1111:220b:1621:2c");
        vector("2600:1111:2233",48,"2600:1111:2233:b16:21:2c00");
        vector("2600:1111:2233:4400",56,"2600:1111:2233:440b:16:212c");
        vector("2600:1111:2233:4455",64,"2600:1111:2233:4455:b:1621:2c00");
        vector("2600:1111:2233:4455:66:7788",96,"2600:1111:2233:4455:66:7788:b16:212c");
        vector("64:ff9b",96,"64:ff9b:0:0:0:0:b16:212c");
        vector("64:ff9b:1",48,"64:ff9b:1:b16:21:2c00");
        vector("64:ff9b:1:4321",64,"64:ff9b:1:4321:b:1621:2c00");
        vector("64:ff9b:1:4321:fe:ba",96,"64:ff9b:1:4321:fe:ba:b16:212c");
        vector("fd01:2:3:4",96,"fd01:2:3:4:0:0:b16:212c");

        Inet6Address wkp=v6("64:ff9b");
        InetAddress peer=v4(11,22,33,44);
        check(Nat64.synthesize(null,96,peer)==null,"missing prefix");
        check(Nat64.synthesize(peer,32,peer)==null,"IPv4 prefix");
        check(Nat64.synthesize(Inet6Address.getByAddress(null,wkp.getAddress(),3),96,peer)==null,"scope");
        check(Nat64.synthesize(wkp,96,null)==null,"missing peer");
        check(Nat64.synthesize(wkp,96,v6("2600:1111"))==null,"IPv6 peer");
        check(Nat64.synthesize(wkp,96,v4(201,170,127,238)).equals(v6("64:ff9b:0:0:0:0:c9aa:7fee")),"high bits");
        for(int bits=-1;bits<=129;bits++){
            boolean valid=bits==32||bits==40||bits==48||bits==56||bits==64||bits==96;
            check(Nat64.validPrefix(v6("2600:1111"),bits)==valid,"prefix length "+bits);
            check(Nat64.validPrefix(wkp,bits)==(bits==96),"well-known length "+bits);
        }
        for(String invalid:new String[]{"0","0:0:0:0:0:ffff","fe80","ff02","fec0","2002","2001:0",
                "2001:db8","3ffe","3fff:0","2600:1:0:0:100","2600:1:0:0:0:5efe",
                "fd01:1:0:0:0:5efe","64:ff9b:2","64:ff9b:0:1","64:ff9b:1:1:ff00"}){
            check(Nat64.synthesize(v6(invalid),96,peer)==null,"invalid prefix "+invalid);
        }
        for(InetAddress special:new InetAddress[]{v4(0,0,0,0),v4(127,0,0,1),v4(10,0,0,1),v4(172,16,0,1),
                v4(192,168,0,1),v4(100,64,0,1),v4(169,254,1,1),v4(192,0,0,4),v4(192,0,2,33),
                v4(198,18,1,1),v4(198,51,100,1),v4(203,0,113,1),v4(224,1,1,1),v4(11,22,33,255)}){
            check(Nat64.synthesize(wkp,96,special)==null,"non-public target");
            check(Nat64.synthesize(v6("fd01:2"),64,special)==null,"non-public target via ULA");
        }
        System.out.println("PASS  "+checks+" NAT64 checks, RFC 6052 layouts and destination policy");
    }
}
