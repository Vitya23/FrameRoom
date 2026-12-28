package android.net;
public class RouteInfo{public static final int RTN_UNICAST=1,RTN_THROW=9,RTN_UNREACHABLE=7;
 public String iface="tun0";public int type=1;public IpPrefix dest;public java.net.InetAddress gateway;
 public RouteInfo(String s){dest=new IpPrefix(s);}public boolean isDefaultRoute(){return dest.size==0;}
 public boolean matches(java.net.InetAddress peer){return dest.contains(peer);}
 public int getType(){if(android.os.Build.VERSION.SDK_INT<33)throw new AssertionError();return type;}
 public String getInterface(){return iface;}public IpPrefix getDestination(){return dest;}
 public boolean hasGateway(){return gateway!=null&&!gateway.isAnyLocalAddress();}
 public java.net.InetAddress getGateway(){return gateway;}}
