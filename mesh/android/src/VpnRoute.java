package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import java.io.IOException;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.Socket;
import java.util.Objects;

/** Only the app's current VPN may carry FRM3. Never create or bypass a tunnel. */
final class VpnRoute implements MeshLink.Route {
    private final ConnectivityManager manager;
    private final Network network;
    private final InetAddress destination;
    private final RouteInfo original;
    private volatile Socket bound;

    private VpnRoute(ConnectivityManager manager,Network network,InetAddress destination,RouteInfo original){
        this.manager=manager;
        this.network=network;
        this.destination=destination;
        this.original=original;
    }

    static boolean tunnel(NetworkCapabilities caps){
        return caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
    }
    private static boolean unicast(RouteInfo route){
        // Android 13 introduced excluded prefixes and public route types together.
        return Build.VERSION.SDK_INT<33||route.getType()==RouteInfo.RTN_UNICAST;
    }
    private static boolean source(LinkProperties properties,boolean v6,InetAddress required){
        for(LinkAddress link:properties.getLinkAddresses()){
            InetAddress ip=link.getAddress();
            if((ip instanceof Inet6Address)!=v6||ip.isAnyLocalAddress()||ip.isLoopbackAddress()||
                    ip.isLinkLocalAddress()||ip.isMulticastAddress())continue;
            if(required==null||required.equals(ip))return true;
        }
        return false;
    }
    private static boolean usable(LinkProperties properties,RouteInfo route){
        String name=properties.getInterfaceName();
        return name!=null&&!name.isEmpty()&&name.equals(route.getInterface())&&unicast(route);
    }

    // This is a family hint only. A split tunnel still requires the destination check below.
    static boolean family(LinkProperties properties,boolean v6){
        if(properties==null||!source(properties,v6,null))return false;
        java.util.HashSet<android.net.IpPrefix> seen=new java.util.HashSet<>(),conflicts=new java.util.HashSet<>();
        for(RouteInfo route:properties.getRoutes()){
            if(!seen.add(route.getDestination()))conflicts.add(route.getDestination());
        }
        for(RouteInfo route:properties.getRoutes()){
            if(conflicts.contains(route.getDestination()))continue;
            InetAddress prefix=route.getDestination().getAddress();
            if((prefix instanceof Inet6Address)!=v6||!usable(properties,route))continue;
            if(route.getDestination().getPrefixLength()==(v6?128:32)&&
                    (source(properties,v6,prefix)||!Ticket.vpnHost(prefix.getAddress())))continue;
            return true;
        }
        return false;
    }

    // Keep the denial from the exact snapshot used for the decision. Re-reading
    // LinkProperties to diagnose a failed attempt can see a different VPN.
    static final class Selection<T> {
        final T route;
        final String issue;
        private Selection(T route,String issue){this.route=route;this.issue=issue;}
    }

    // Select the longest matching prefix *before* checking its type. Skipping
    // a throw/unreachable prefix could expose a destination excluded by the VPN.
    private static Selection<RouteInfo> match(LinkProperties properties,InetAddress destination,InetAddress local){
        boolean v6=destination instanceof Inet6Address;
        if(properties==null)return new Selection<>(null,"unknown");
        if(!source(properties,v6,local))return new Selection<>(null,"nosource");
        if(source(properties,v6,destination))return new Selection<>(null,"self");
        int longest=-1;
        boolean conflict=false;
        RouteInfo best=null;
        for(RouteInfo route:properties.getRoutes()){
            if(!route.matches(destination))continue;
            int prefix=route.getDestination().getPrefixLength();
            if(prefix>longest){longest=prefix;best=route;conflict=false;}
            else if(prefix==longest)conflict=true;
        }
        if(best==null)return new Selection<>(null,"nomatch");
        if(conflict)return new Selection<>(null,"ambiguous");
        if(!unicast(best))return new Selection<>(null,"excluded");
        if(!usable(properties,best))return new Selection<>(null,"interface");
        return new Selection<>(best,null);
    }
    static RouteInfo resolve(LinkProperties properties,InetAddress destination,InetAddress local){
        return match(properties,destination,local).route;
    }
    static Selection<VpnRoute> inspect(ConnectivityManager manager,Network selected,InetAddress peer){
        try{
            if(selected==null||!selected.equals(manager.getActiveNetwork())||
                    !tunnel(manager.getNetworkCapabilities(selected)))return new Selection<>(null,"unknown");
            Selection<RouteInfo> result=match(manager.getLinkProperties(selected),peer,null);
            if(!selected.equals(manager.getActiveNetwork()))return new Selection<>(null,"unknown");
            if(result.route==null)return new Selection<>(null,result.issue);
            return new Selection<>(new VpnRoute(manager,selected,peer,result.route),null);
        }catch(RuntimeException unavailable){return new Selection<>(null,"unknown");}
    }
    static VpnRoute select(ConnectivityManager manager,Network selected,InetAddress peer){
        return inspect(manager,selected,peer).route;
    }

    @Override public boolean valid(){
        try{
            if(!network.equals(manager.getActiveNetwork())||!tunnel(manager.getNetworkCapabilities(network)))return false;
            Socket connection=bound;
            InetAddress local=null;
            if(connection!=null&&connection.isConnected()&&!connection.isClosed()){
                local=connection.getLocalAddress();
                if(local==null||local.isAnyLocalAddress())return false;
            }
            RouteInfo route=resolve(manager.getLinkProperties(network),destination,local);
            return route!=null&&original.getInterface().equals(route.getInterface())&&
                original.getDestination().equals(route.getDestination())&&
                Objects.equals(original.getGateway(),route.getGateway())&&network.equals(manager.getActiveNetwork());
        }catch(RuntimeException unavailable){return false;}
    }
    @Override public void bind(Socket socket)throws IOException{
        if(!valid())throw new IOException();
        network.bindSocket(socket);
        bound=socket;
    }

    // FRM1 may use WebRTC. Refuse to start that mode if its network has become a VPN.
    static MeshLink.Route lan(ConnectivityManager manager){
        return new MeshLink.Route(){
            public void bind(Socket socket){throw new UnsupportedOperationException();}
            public boolean valid(){
                try{
                    Network current=manager.getActiveNetwork();
                    NetworkCapabilities caps=current==null?null:manager.getNetworkCapabilities(current);
                    return caps!=null&&!CellularRoute.vpn(caps);
                }catch(RuntimeException unavailable){return false;}
            }
        };
    }
}
