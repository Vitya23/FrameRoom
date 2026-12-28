package app.frameroom.mesh;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;

/** RFC 6052. Only the active network may supply a prefix. Never infer one from a ticket. */
final class Nat64 {
    private Nat64(){}

    static boolean validPrefix(InetAddress prefix,int bits){
        if(!(prefix instanceof Inet6Address)||((Inet6Address)prefix).getScopeId()!=0)return false;
        if(bits!=32&&bits!=40&&bits!=48&&bits!=56&&bits!=64&&bits!=96)return false;
        byte[] bytes=prefix.getAddress();
        // Reject host bits and the nonzero reserved octet even for a /96.
        if(bytes[8]!=0)return false;
        for(int i=bits/8;i<16;i++)if(bytes[i]!=0)return false;
        if(bytes[0]==0&&bytes[1]==0x64&&(bytes[2]&255)==0xff&&(bytes[3]&255)==0x9b){
            // RFC 8215 permits subprefixes within the local-use /48.
            if(bits>=48&&bytes[4]==0&&bytes[5]==1)return true;
            // The well-known prefix is exactly 64:ff9b::/96.
            if(bits!=96)return false;
            for(int i=4;i<12;i++)if(bytes[i]!=0)return false;
            return true;
        }
        // Other network-specific prefixes follow the ticket policy for
        // global unicast or ULA, excluding transition and special-use ranges.
        return Ticket.vpnHost(bytes);
    }

    static Inet6Address synthesize(InetAddress prefix,int bits,InetAddress target){
        if(!(target instanceof Inet4Address)||!validPrefix(prefix,bits))return null;
        byte[] v4=target.getAddress();
        if(!Ticket.global(v4))return null;
        byte[] result=prefix.getAddress();
        // The zero host bits supply the reserved u octet and trailing suffix.
        int offset=bits/8;
        for(byte octet:v4){
            if(offset==8)offset++;
            result[offset++]=octet;
        }
        try{return Inet6Address.getByAddress(null,result,-1);}
        catch(UnknownHostException invalid){return null;}
    }
}
