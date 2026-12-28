package android.net;
public class NetworkCapabilities{public static final int TRANSPORT_CELLULAR=1,TRANSPORT_WIFI=2,TRANSPORT_VPN=4,TRANSPORT_ETHERNET=8;
public static final int NET_CAPABILITY_NOT_VPN=1,NET_CAPABILITY_INTERNET=2,NET_CAPABILITY_NOT_SUSPENDED=4;
public int net=1,caps=7;
public boolean hasTransport(int which){return (net&which)!=0;} public boolean hasCapability(int which){return (caps&which)!=0;}}
