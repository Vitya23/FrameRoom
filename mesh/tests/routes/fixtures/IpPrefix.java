package android.net;

import java.net.InetAddress;

public class IpPrefix {
    final InetAddress addr;
    final int size;

    public IpPrefix(InetAddress ip,int bits){
        byte[] bytes=ip.getAddress();
        if(bits<0||bits>bytes.length*8)throw new IllegalArgumentException();
        for(int n=bits;n<bytes.length*8;n++)bytes[n/8]&=~(128>>(n%8));
        try{addr=InetAddress.getByAddress(bytes);}
        catch(java.net.UnknownHostException invalid){throw new AssertionError(invalid);}
        size=bits;
    }

    public IpPrefix(String s){
        String[] split=s.split("/");
        addr=InetAddresses.parseNumericAddress(split[0]);
        size=split.length==1?0:Integer.parseInt(split[1]);
    }
    public InetAddress getAddress(){return addr;}
    public int getPrefixLength(){return size;}
    @Override public int hashCode(){return addr.hashCode()*31+size;}
    @Override public boolean equals(Object other){
        return other instanceof IpPrefix&&size==((IpPrefix)other).size&&addr.equals(((IpPrefix)other).addr);
    }
    public boolean contains(InetAddress other){
        byte[] a=addr.getAddress(),b=other.getAddress();
        if(a.length!=b.length)return false;
        for(int i=0;i<size;i++)if(((a[i/8]^b[i/8])&(128>>(i%8)))!=0)return false;
        return true;
    }
}
