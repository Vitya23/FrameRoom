package app.frameroom.mesh;

import android.net.InetAddresses;
import java.net.InetAddress;
import java.util.regex.Pattern;

/** One out-of-band invitation. Only numeric unicast addresses, never DNS. */
final class Ticket {
    private static final Pattern HEX=Pattern.compile("[0-9a-f]{64}");
    final InetAddress peer;
    final int port;
    final byte[] pin=new byte[32];
    final String token;
    final boolean cellular,vpn;

    static Ticket parse(String value){
        if(value==null||value.length()>190)return null;
        String[] fields=value.split("\\|",-1);
        boolean cellular=fields.length==5&&fields[0].equals("FRM2");
        boolean vpn=fields.length==5&&fields[0].equals("FRM3");
        if(fields.length!=5||(!cellular&&!vpn&&!fields[0].equals("FRM1"))||!fields[2].matches("[1-9][0-9]{0,4}")||
                !HEX.matcher(fields[3]).matches()||!HEX.matcher(fields[4]).matches())return null;
        int port=Integer.parseInt(fields[2]);
        if(port>65535)return null;
        String address=fields[1];
        boolean v6=address.indexOf(':')>=0;
        if(v6?!address.matches("[0-9a-fA-F:]{3,39}"):
                !address.matches("(?:0|[1-9][0-9]{0,2})(?:\\.(?:0|[1-9][0-9]{0,2})){3}"))return null;
        InetAddress host;
        try{host=InetAddresses.parseNumericAddress(address);}
        catch(IllegalArgumentException invalid){return null;}
        byte[] ip=host.getAddress();
        if(host.isAnyLocalAddress()||host.isLoopbackAddress()||host.isLinkLocalAddress()||
                host.isMulticastAddress())return null;
        if(v6){
            // Global IPv6 unicast 2000::/3 and unique-local fc00::/7 only.
            if(ip.length!=16||((ip[0]&0xe0)!=0x20&&(ip[0]&0xfe)!=0xfc))return null;
        }else if(ip.length!=4||ip[0]==0||(ip[0]&255)>=224)return null;
        if(cellular&&!global(ip))return null;
        if(vpn&&!vpnHost(ip))return null;
        return new Ticket(host,port,fields[3],fields[4],cellular,vpn);
    }

    // FRM2 addresses are public destinations, never private or special-use.
    static boolean global(byte[] ip){
        int a=ip[0]&255,b=ip[1]&255,c=ip[2]&255;
        if(ip.length==4){
            if(a==0||a==10||a==127||a>=224||(ip[3]&255)==255)return false;
            if(a==100&&b>=64&&b<=127||a==169&&b==254||a==172&&b>=16&&b<=31)return false;
            if(a==192&&(b==168||b==0&&(c==0||c==2)||b==88&&c==99))return false;
            if(a==198&&(b==18||b==19||b==51&&c==100)||a==203&&b==0&&c==113)return false;
            return true;
        }
        if(ip.length!=16||(a&0xe0)!=0x20)return false;
        if(a==0x20&&(b==2||b==1&&(c<2||c==0x0d&&(ip[3]&255)==0xb8)))return false;
        if(a==0x3f&&(b==0xfe||b==0xff&&c<16))return false;
        return !((ip[8]&0xfd)==0&&ip[9]==0&&(ip[10]&255)==0x5e&&(ip[11]&255)==0xfe);
    }

    // FRM3 may also target an address explicitly routed by the active VPN.
    static boolean vpnHost(byte[] ip){
        if(global(ip))return true;
        if(ip.length==16)return (ip[0]&0xfe)==0xfc&&
            !((ip[8]&0xfd)==0&&ip[9]==0&&(ip[10]&255)==0x5e&&(ip[11]&255)==0xfe);
        if(ip.length!=4||(ip[3]&255)==255)return false;
        int a=ip[0]&255,b=ip[1]&255;
        return a==10||a==172&&b>=16&&b<=31||a==192&&b==168||a==100&&b>=64&&b<=127;
    }

    private Ticket(InetAddress peer,int port,String fingerprint,String token,boolean cellular,boolean vpn){
        this.vpn=vpn;
        this.cellular=cellular;
        this.peer=peer;
        this.port=port;
        this.token=token;
        for(int i=0;i<pin.length;i++)pin[i]=(byte)Integer.parseInt(fingerprint.substring(i*2,i*2+2),16);
    }
}
