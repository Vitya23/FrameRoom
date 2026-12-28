package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.IpPrefix;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import java.io.IOException;
import java.net.InetAddress;
import java.net.Inet6Address;
import java.net.Socket;
import java.util.Objects;

/** Observe the existing default network. Never request a second network or switch the process. */
final class CellularRoute implements MeshLink.Route {
    static final class State {
        final Network network;
        final String type,mobile;
        final boolean v4,v6,vpnV4,vpnV6,address4,address6,route4,route6,nat64,clat;
        private final Translation paths;
        final int lanFamilies;
        State(Network network,String type,String mobile,boolean v4,boolean v6){
            this(network,type,mobile,v4,v6,v4,v6,false,false);
        }
        State(Network network,String type,String mobile,boolean address4,boolean address6,
                boolean route4,boolean route6,boolean vpnV4,boolean vpnV6){
            this(network,type,mobile,address4,address6,route4,route6,vpnV4,vpnV6,Translation.NONE,0);
        }
        private State(Network network,String type,String mobile,boolean address4,boolean address6,
                boolean route4,boolean route6,boolean vpnV4,boolean vpnV6,Translation paths,int lanFamilies){
            this.paths=paths;
            this.lanFamilies=lanFamilies;
            nat64=paths.prefix!=null;
            clat=paths.clat!=null;
            this.network=network;
            this.type=type;
            this.mobile=mobile;
            this.address4=address4;
            this.address6=address6;
            this.route4=route4;
            this.route6=route6;
            this.v4=(address4&&route4)||clat||nat64;
            this.v6=address6&&route6;
            this.vpnV4=vpnV4;
            this.vpnV6=vpnV6;
        }
        String error(boolean ipv6){
            if("offline".equals(mobile)||"vpn".equals(mobile))return mobile;
            if(!"ready".equals(mobile))return "cellular";
            if(ipv6?!v6:!v4)return ipv6?"noipv6":"noipv4";
            return null;
        }
        boolean same(State other){
            return other!=null&&type.equals(other.type)&&mobile.equals(other.mobile)&&
                address4==other.address4&&address6==other.address6&&route4==other.route4&&route6==other.route6&&
                lanFamilies==other.lanFamilies&&paths.same(other.paths)&&vpnV4==other.vpnV4&&vpnV6==other.vpnV6&&Objects.equals(network,other.network);
        }
    }

    static boolean vpn(NetworkCapabilities caps){
        return caps!=null&&(caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)||
            !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN));
    }
    static boolean cellular(NetworkCapabilities caps){
        return caps!=null&&!vpn(caps)&&caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)&&
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)&&
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)&&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)&&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED);
    }
    // A private IPv4 address can originate probes behind NAT. Discard failed,
    // deprecated and tentative assignments on both physical transports.
    static boolean internetSource(LinkAddress entry){
        InetAddress address=entry.getAddress();
        if((entry.getFlags()&(0x08|0x20|0x40))!=0||address.isAnyLocalAddress()||address.isLoopbackAddress()||
                address.isLinkLocalAddress()||address.isMulticastAddress())return false;
        if(address instanceof Inet6Address)
            return ((Inet6Address)address).getScopeId()==0&&Ticket.global(address.getAddress());
        return Ticket.vpnHost(address.getAddress());
    }
    private static boolean source(LinkProperties lp,boolean v6,InetAddress required){
        if(lp==null)return false;
        for(LinkAddress entry:lp.getLinkAddresses()){
            InetAddress address=entry.getAddress();
            if((address instanceof Inet6Address)!=v6||!internetSource(entry))continue;
            if(required==null||address.equals(required))return true;
        }
        return false;
    }
    private static boolean unicast(RouteInfo route){
        return Build.VERSION.SDK_INT<33||route.getType()==RouteInfo.RTN_UNICAST;
    }
    private static boolean sameInterface(LinkProperties lp,RouteInfo route){
        String name=lp.getInterfaceName();
        return name!=null&&!name.isEmpty()&&name.equals(route.getInterface());
    }
    // A family flag is only a hint. Split prefixes can reach a public peer
    // without a default route, but a private on-link /24 alone cannot.
    static boolean family(LinkProperties lp,boolean v6){
        if(lp==null)return false;
        java.util.HashSet<IpPrefix> seen=new java.util.HashSet<>(),conflicts=new java.util.HashSet<>();
        for(RouteInfo route:lp.getRoutes())if(!seen.add(route.getDestination()))conflicts.add(route.getDestination());
        IpPrefix translated=v6&&Build.VERSION.SDK_INT>=30?lp.getNat64Prefix():null;
        for(RouteInfo route:lp.getRoutes()){
            InetAddress base=route.getDestination().getAddress();
            if((base instanceof Inet6Address)!=v6||conflicts.contains(route.getDestination())||
                    !unicast(route)||!sameInterface(lp,route))continue;
            int bits=route.getDestination().getPrefixLength();
            if(bits==(v6?128:32)&&lp.getLinkAddresses().stream().anyMatch(a->base.equals(a.getAddress())))continue;
            if(translated!=null&&bits>=translated.getPrefixLength()&&translated.contains(base))continue;
            byte[] bytes=base.getAddress();
            if(route.isDefaultRoute()||Ticket.global(bytes))return true;
            // A shorter prefix may start at a reserved network but cover
            // public space as well (for example 0.0.0.0/1 or 192.0.0.0/8).
            if(v6){
                if((bits<3&&(bytes[0]&0xe0)==0)||(bits<23&&(bytes[0]&0xe0)==0x20))return true;
            }else if(bits<8||(bits<24&&(bytes[0]&255)==192&&(bytes[1]&255)==0))return true;
        }
        return false;
    }
    // Hints only. Missing addresses do not prove a LAN destination is unreachable.
    private static int lanFamilies(LinkProperties lp){
        int mask=0;
        if(lp!=null)for(LinkAddress link:lp.getLinkAddresses()){
            InetAddress ip=link.getAddress();
            if(ip.isAnyLocalAddress()||ip.isLoopbackAddress()||ip.isLinkLocalAddress()||ip.isMulticastAddress())continue;
            mask|=ip instanceof Inet6Address?2:1;
        }
        return mask;
    }
    static State inspect(ConnectivityManager manager){return inspect(manager,null,null);}
    static State inspect(ConnectivityManager manager,Network changed,LinkProperties properties){
        try{
            Network network=manager.getActiveNetwork();
            if(network==null)return new State(null,"offline","offline",false,false);
            NetworkCapabilities caps=manager.getNetworkCapabilities(network);
            if(VpnRoute.tunnel(caps)){
                LinkProperties tunnel=network.equals(changed)?properties:manager.getLinkProperties(network);
                return new State(network,"vpn","vpn",false,false,false,false,
                    VpnRoute.family(tunnel,false),VpnRoute.family(tunnel,true));
            }
            if(vpn(caps))return new State(network,"other","vpn",false,false);
            if(!cellular(caps)){
                String type="other";
                if(caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))type="wifi";
                else if(caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))type="ethernet";
                if("other".equals(type))return new State(network,type,"other",false,false);
                int hint=0;
                try{hint=lanFamilies(network.equals(changed)?properties:manager.getLinkProperties(network));}
                catch(RuntimeException unavailable){/* Continue with both families. */}
                if(!network.equals(manager.getActiveNetwork()))return new State(null,"other","other",false,false);
                return new State(network,type,"other",false,false,false,false,false,false,Translation.NONE,hint);
            }
            LinkProperties lp=network.equals(changed)?properties:manager.getLinkProperties(network);
            if(!network.equals(manager.getActiveNetwork()))return new State(null,"other","other",false,false);
            boolean a4=source(lp,false,null),a6=source(lp,true,null);
            boolean r4=family(lp,false),r6=family(lp,true);
            return new State(network,"mobile","ready",a4,a6,r4,r6,false,false,
                Translation.detect(lp,a4&&r4,a6,r6),0);
        }catch(RuntimeException unavailable){return new State(null,"other","other",false,false);}
    }

    // A prefix is a property of the selected physical network, never a field in
    // an invitation. A stacked CLAT is a separate OS facility, not implied by NAT64.
    static final class Translation {
        static final Translation NONE=new Translation(null,null);
        final IpPrefix prefix;
        final InetAddress clat;
        Translation(IpPrefix prefix,InetAddress clat){this.prefix=prefix;this.clat=clat;}
        boolean same(Translation other){
            return Objects.equals(prefix,other.prefix)&&Objects.equals(clat,other.clat);
        }
        static Translation detect(LinkProperties lp,boolean native4,boolean a6,boolean r6){
            if(lp==null||native4||!a6)return NONE;
            IpPrefix prefix=Build.VERSION.SDK_INT>=30?lp.getNat64Prefix():null;
            if(prefix!=null&&!Nat64.validPrefix(prefix.getAddress(),prefix.getPrefixLength()))return NONE;
            // A carrier can route just its NAT64 prefix instead of ::/0.
            if(!r6&&(prefix==null||match(lp,prefix.getAddress()).issue!=null))return NONE;
            InetAddress clat=SystemClat.source(lp.getInterfaceName());
            return prefix==null&&clat==null?NONE:new Translation(prefix,clat);
        }
    }
    static final class Selection {
        final CellularRoute route;
        final String issue;
        Selection(CellularRoute route,String issue){this.route=route;this.issue=issue;}
    }
    private static final class Match {
        final RouteInfo route;
        final String issue;
        Match(RouteInfo route,String issue){this.route=route;this.issue=issue;}
    }
    // Test the longest prefix before inspecting its type. An exclusion or a
    // conflicting route is a hard stop, including for an IPv4 ticket on IPv6.
    private static Match match(LinkProperties lp,InetAddress peer){
        RouteInfo best=null;
        int bits=-1;
        boolean conflict=false;
        for(RouteInfo r:lp.getRoutes()){
            if(!r.matches(peer))continue;
            int n=r.getDestination().getPrefixLength();
            if(n>bits){best=r;bits=n;conflict=false;}
            else if(n==bits)conflict=true;
        }
        if(best==null)return new Match(null,"nomatch");
        if(conflict)return new Match(null,"ambiguous");
        if(!unicast(best))return new Match(null,"excluded");
        if(!sameInterface(lp,best))return new Match(null,"interface");
        return new Match(best,null);
    }
    static Selection select(ConnectivityManager manager,Network network,InetAddress peer){
        return select(manager,network,peer,null);
    }
    private static Selection reject(String issue){return new Selection(null,issue);}
    static Selection select(ConnectivityManager manager,Network network,InetAddress peer,InetAddress local){
        try{
            if(network==null||!network.equals(manager.getActiveNetwork())||
                    !cellular(manager.getNetworkCapabilities(network)))return reject("unknown");
            LinkProperties lp=manager.getLinkProperties(network);
            if(lp==null||!network.equals(manager.getActiveNetwork()))return reject("unknown");
            Hop hop=forward(lp,peer,local);
            if(hop.issue!=null)return reject(hop.issue);
            return new Selection(new CellularRoute(manager,network,peer,hop),null);
        }catch(RuntimeException unavailable){return reject("unknown");}
    }
    // Only the forwarding decision is shared with UDP on Wi-Fi/Ethernet.
    // The TCP selector above still requires the default cellular network.
    static final class Hop {
        final InetAddress physical;
        final String issue;
        private final RouteInfo original,onward;
        private final Translation paths;
        private Hop(InetAddress physical,RouteInfo original,RouteInfo onward,Translation paths,String issue){
            this.physical=physical;this.original=original;this.onward=onward;this.paths=paths;this.issue=issue;
        }
        private static Hop deny(String issue){return new Hop(null,null,null,Translation.NONE,issue);}
    }
    static Hop forward(LinkProperties lp,InetAddress peer,InetAddress local){
        try{
            boolean v6=peer instanceof Inet6Address;
            if(!Ticket.global(peer.getAddress()))return Hop.deny("excluded");
            if(v6&&Build.VERSION.SDK_INT>=30){
                IpPrefix prefix=lp.getNat64Prefix();
                // A translated target must pass the original public IPv4 policy.
                if(prefix!=null&&prefix.contains(peer))return Hop.deny("excluded");
            }
            for(LinkAddress entry:lp.getLinkAddresses())
                if(peer.equals(entry.getAddress()))return Hop.deny("self");
            Match nativePath=match(lp,peer);
            boolean a4=source(lp,false,null);
            if(v6||a4&&(nativePath.issue==null||family(lp,false))){
                if(!source(lp,v6,local))return Hop.deny("nosource");
                if(nativePath.issue!=null)return Hop.deny(nativePath.issue);
                return new Hop(peer,nativePath.route,null,Translation.NONE,null);
            }
            if(nativePath.issue!=null&&!"nomatch".equals(nativePath.issue))return Hop.deny(nativePath.issue);
            Translation paths=Translation.detect(lp,false,source(lp,true,null),family(lp,true));
            if(paths==Translation.NONE)return Hop.deny(a4?"nomatch":"nosource");
            InetAddress v6Peer=null;
            RouteInfo onward=null;
            if(paths.prefix!=null){
                v6Peer=Nat64.synthesize(paths.prefix.getAddress(),paths.prefix.getPrefixLength(),peer);
                if(v6Peer==null)return Hop.deny("excluded");
                for(LinkAddress entry:lp.getLinkAddresses())
                    if(v6Peer.equals(entry.getAddress()))return Hop.deny("self");
                Match mapped=match(lp,v6Peer);
                if(mapped.issue!=null)return Hop.deny(mapped.issue);
                onward=mapped.route;
            }
            // With a live CLAT, Android should carry the original IPv4 socket.
            // Otherwise only the physical destination changes, not the ticket.
            boolean clat=paths.clat!=null;
            if(local!=null&&(clat?!local.equals(paths.clat):!source(lp,true,local)))return Hop.deny("nosource");
            return new Hop(clat?peer:v6Peer,nativePath.route,onward,paths,null);
        }catch(RuntimeException unavailable){return Hop.deny("unknown");}
    }

    private final ConnectivityManager manager;
    final Network selected;
    final String translation;
    private final InetAddress destination,physical;
    private final RouteInfo original,onward;
    private final Translation paths;
    private volatile Socket bound;
    private CellularRoute(ConnectivityManager manager,Network network,InetAddress destination,Hop hop){
        this.manager=manager;
        this.selected=network;
        this.destination=destination;
        this.physical=hop.physical;
        this.original=hop.original;
        this.onward=hop.onward;
        this.paths=hop.paths;
        this.translation=paths.clat!=null?"clat":paths.prefix!=null?"nat64":"";
    }
    @Override public InetAddress socketPeer(InetAddress requested){
        if(!destination.equals(requested))throw new IllegalArgumentException();
        return physical;
    }
    private static boolean sameRoute(RouteInfo a,RouteInfo b){
        if(a==null||b==null)return a==b;
        return a.getDestination().equals(b.getDestination())&&a.getInterface().equals(b.getInterface())&&
            Objects.equals(a.getGateway(),b.getGateway());
    }
    @Override public boolean valid(){
        try{
            Socket socket=bound;
            InetAddress local=null;
            if(socket!=null&&socket.isConnected()&&!socket.isClosed()){
                local=socket.getLocalAddress();
                if(local==null||local.isAnyLocalAddress())return false;
            }
            CellularRoute current=select(manager,selected,destination,local).route;
            return current!=null&&physical.equals(current.physical)&&paths.same(current.paths)&&
                sameRoute(original,current.original)&&sameRoute(onward,current.onward);
        }catch(RuntimeException unavailable){return false;}
    }
    @Override public void bind(Socket socket)throws IOException{
        if(!valid())throw new IOException();
        selected.bindSocket(socket);
        bound=socket;
    }
}
