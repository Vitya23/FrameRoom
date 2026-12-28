package android.net;
public class ConnectivityManager{
 public Network active=new Network();public LinkProperties link=new LinkProperties();public NetworkCapabilities caps=new NetworkCapabilities();
 public Network getActiveNetwork(){return active;}public LinkProperties getLinkProperties(Network n){return link;}
 public NetworkCapabilities getNetworkCapabilities(Network n){return caps;}
 public NetworkCallback localWatch;
 public void registerNetworkCallback(NetworkRequest request,NetworkCallback callback,android.os.Handler handler){localWatch=callback;}
 public NetworkCallback watch; public void registerDefaultNetworkCallback(NetworkCallback callback,android.os.Handler handler){watch=callback;}
 public void unregisterNetworkCallback(NetworkCallback callback){}
 public static class NetworkCallback{
  public void onAvailable(Network n){} public void onLost(Network n){}public void onCapabilitiesChanged(Network n,NetworkCapabilities caps){}
  public void onLinkPropertiesChanged(Network n,LinkProperties p){} public void onBlockedStatusChanged(Network n,boolean b){}
 }
}
