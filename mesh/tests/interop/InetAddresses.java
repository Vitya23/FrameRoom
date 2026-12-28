package android.net;

import java.net.InetAddress;
import java.net.UnknownHostException;

/** JVM-only replacement for the API 29 numeric parser. Never use DNS or a remote address. */
public final class InetAddresses {
    private InetAddresses(){}
    public static InetAddress parseNumericAddress(String input){
        byte[] address;
        if("127.0.0.1".equals(input))address=new byte[]{127,0,0,1};
        else if("::1".equals(input)){
            address=new byte[16];address[15]=1;
        }else throw new IllegalArgumentException();
        try{return InetAddress.getByAddress(address);}
        catch(UnknownHostException impossible){throw new AssertionError();}
    }
}
