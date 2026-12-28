package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/** An invitation can advertise only addresses of the app's current default network.
 * No requests for another network, wildcard listeners, or addresses supplied by JS. */
final class IncomingNetwork {
    private static final int INVALID_FLAGS=0x08|0x20|0x40; // DADFAILED, DEPRECATED, TENTATIVE
    final Network network;
    final String type;
    final Map<InetAddress,String> endpoints;
    final String issue;
    private final String iface;

    private IncomingNetwork(Network network,String type,String iface,Map<InetAddress,String> addresses,String issue){
        this.network=network;
        this.type=type;
        this.iface=iface;
        this.endpoints=Collections.unmodifiableMap(addresses);
        this.issue=issue;
    }
    private static IncomingNetwork empty(String issue){
        return new IncomingNetwork(null,"","",Collections.emptyMap(),issue);
    }
    boolean same(IncomingNetwork other){
        return other!=null&&Objects.equals(network,other.network)&&type.equals(other.type)&&iface.equals(other.iface)&&
            endpoints.equals(other.endpoints)&&issue.equals(other.issue);
    }
    static IncomingNetwork capture(ConnectivityManager manager,Network changed,LinkProperties properties){
        try{
            Network current=manager.getActiveNetwork();
            if(current==null)return empty("offline");
            NetworkCapabilities caps=manager.getNetworkCapabilities(current);
            if(caps==null)return empty("unknown");
            boolean vpn=VpnRoute.tunnel(caps);
            boolean cell=CellularRoute.cellular(caps);
            if(!vpn&&(CellularRoute.vpn(caps)||(!cell&&(caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)||
                !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))))))
                return empty("unknown");
            String type=vpn?"vpn":cell?"cellular":"lan";
            LinkProperties lp=current.equals(changed)?properties:manager.getLinkProperties(current);
            if(lp==null||lp.getInterfaceName()==null||lp.getInterfaceName().isEmpty())return empty("unknown");
            // Prefer one stable source per family. A public mobile address is
            // never advertised on a Wi-Fi invitation. CLAT is outbound only.
            InetAddress v4=null,v6=null;
            boolean temp6=true;
            for(LinkAddress link:lp.getLinkAddresses()){
                InetAddress ip=link.getAddress();
                if((link.getFlags()&INVALID_FLAGS)!=0||ip.isLoopbackAddress()||ip.isAnyLocalAddress()||
                        ip.isLinkLocalAddress()||ip.isMulticastAddress())continue;
                byte[] bytes=ip.getAddress();
                if(!Ticket.vpnHost(bytes))continue;
                if(!vpn&&cell!=Ticket.global(bytes))continue;
                if(ip instanceof Inet6Address){
                    if(((Inet6Address)ip).getScopeId()!=0)continue;
                    boolean temp=(link.getFlags()&1)!=0;
                    if(v6==null||temp6&&!temp){v6=ip;temp6=temp;}
                }else if(v4==null)v4=ip;
            }
            if(!current.equals(manager.getActiveNetwork()))return empty("unknown");
            Map<InetAddress,String> rows=new LinkedHashMap<>();
            String modes=vpn?"V":cell?"MV":"LV";
            if(v4!=null)rows.put(v4,modes);
            if(v6!=null)rows.put(v6,modes);
            return new IncomingNetwork(current,type,lp.getInterfaceName(),rows,rows.isEmpty()?type:"");
        }catch(RuntimeException unavailable){return empty("unknown");}
    }
}
