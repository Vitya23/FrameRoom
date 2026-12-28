package android.net;

import java.net.InetAddress;

public class LinkAddress {
    private final InetAddress addr;
    public int flags;
    public int getFlags(){return flags;}
    private final int bits;
    public LinkAddress(String s){
        String[] parts=s.split("/");
        addr=InetAddresses.parseNumericAddress(parts[0]);
        bits=parts.length>1?Integer.parseInt(parts[1]):addr.getAddress().length==4?24:64;
    }
    public int getPrefixLength(){return bits;}
    public InetAddress getAddress(){return addr;}
}
