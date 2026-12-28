package android.net;

import android.os.Build;
import java.util.ArrayList;
import java.util.List;

public class LinkProperties {
    public IpPrefix nat;
    public String iface="tun0";
    public final List<LinkAddress> locals=new ArrayList<>();
    public final List<RouteInfo> routes=new ArrayList<>();

    public IpPrefix getNat64Prefix(){
        if(Build.VERSION.SDK_INT<30)throw new AssertionError("NAT64 API on Android 10");
        return nat;
    }
    public String getInterfaceName(){return iface;}
    public List<LinkAddress> getLinkAddresses(){return locals;}
    public List<RouteInfo> getRoutes(){return routes;}
}
