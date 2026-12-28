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
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Optional FRM1 on an explicitly excluded, directly connected LAN. Android
 * retains the routing decision. No Network.bindSocket, process binding,
 * network requests, public destinations or fallback on a missing route.
 */
final class LocalVpnLan {
    private static final int UNUSABLE=0x08|0x20|0x40; // DADFAILED, DEPRECATED, TENTATIVE
    private static final LocalVpnLan EMPTY=new LocalVpnLan(null,Collections.emptySet(),null,
        Collections.emptyList(),Collections.emptySet(),Collections.emptyMap());

    final Map<InetAddress,String> endpoints;
    private final ConnectivityManager manager;
    // This set is read only when obtaining a fresh snapshot. The captured
    // rules, eligible sources and identity never change after construction.
    private final Set<Network> usable;
    private final Table vpn;
    private final List<Source> sources;
    private final Set<InetAddress> own;
    private final Map<List<?>,Integer> identity;

    static final class Selection {
        final MeshLink.BoundLan route;
        final String issue;
        private Selection(MeshLink.BoundLan route,String issue){this.route=route;this.issue=issue;}
    }

    private static final class Rule {
        final IpPrefix prefix;
        final String iface;
        final int type;
        final boolean gateway;
        Rule(RouteInfo row){
            prefix=row.getDestination();
            iface=row.getInterface();
            type=row.getType();
            gateway=row.hasGateway();
        }
    }

    private static final class Table {
        final Network network;
        final String iface;
        final IpPrefix nat;
        final List<Rule> rules=new ArrayList<>();
        Table(Network network,LinkProperties link,Map<List<?>,Integer> stamp){
            this.network=network;
            iface=link.getInterfaceName();
            nat=link.getNat64Prefix();
            stamp.put(Arrays.asList(network,iface,nat),1);
            for(RouteInfo row:link.getRoutes()){
                Rule rule=new Rule(row);
                rules.add(rule);
                stamp.merge(Arrays.asList(network,rule.prefix,rule.iface,rule.type,row.getGateway()),1,Integer::sum);
            }
        }
        // Select the most specific matching prefix, including every reject.
        // Throw routes in Android can have an unspecified outgoing interface.
        String issue(InetAddress target,boolean tunnel,int subnetBits){
            if(nat!=null&&nat.contains(target))return "excluded";
            Rule best=null;
            int bits=-1;
            boolean tie=false;
            for(Rule row:rules){
                if(!row.prefix.contains(target))continue;
                int n=row.prefix.getPrefixLength();
                if(n>bits){bits=n;best=row;tie=false;}
                else if(n==bits)tie=true;
            }
            if(best==null)return "nomatch";
            if(tie)return "ambiguous";
            if(best.gateway||best.type!=(tunnel?RouteInfo.RTN_THROW:RouteInfo.RTN_UNICAST))return "excluded";
            if(!iface.equals(best.iface)&&!(tunnel&&best.iface==null))return "interface";
            if(!tunnel&&bits!=subnetBits)return "nomatch";
            return null;
        }
    }

    private static final class Source {
        final Table table;
        final InetAddress ip;
        final IpPrefix subnet;
        final boolean temporary;
        Source(Table table,LinkAddress link){
            this.table=table;
            ip=link.getAddress();
            subnet=new IpPrefix(ip,link.getPrefixLength());
            temporary=ip instanceof Inet6Address&&(link.getFlags()&1)!=0;
        }
        boolean v6(){return ip instanceof Inet6Address;}
        boolean host(InetAddress ip){
            if(!subnet.contains(ip))return false;
            byte[] bytes=ip.getAddress();
            boolean zero=true,ones=true;
            for(int bit=subnet.getPrefixLength();bit<bytes.length*8;bit++){
                if((bytes[bit/8]&(128>>(bit%8)))==0)ones=false;
                else zero=false;
            }
            return !zero&&!ones;
        }
        String issue(InetAddress target){
            if(!host(target))return "excluded";
            return table.issue(target,false,subnet.getPrefixLength());
        }
    }

    // Keep the complete subnet inside RFC 1918 or fc00::/7. In particular,
    // an address from a carrier's shared IPv4 pool is never a local hint.
    private static int minimum(InetAddress ip){
        if(ip==null||!Ticket.vpnHost(ip.getAddress()))return -1;
        byte[] b=ip.getAddress();
        if(ip instanceof Inet6Address)return (b[0]&254)==252&&((Inet6Address)ip).getScopeId()==0?7:-1;
        int a=b[0]&255,n=b[1]&255;
        if(a==10)return 8;
        if(a==172&&n>=16&&n<=31)return 12;
        return a==192&&n==168?16:-1;
    }
    private static boolean physical(NetworkCapabilities caps){
        return caps!=null&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)&&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED)&&
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)&&
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)&&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }
    private static boolean named(LinkProperties link){
        return link!=null&&link.getInterfaceName()!=null&&!link.getInterfaceName().isEmpty();
    }
    static LocalVpnLan capture(ConnectivityManager manager,Set<Network> usable){
        if(Build.VERSION.SDK_INT<33||manager==null||usable==null||usable.isEmpty())return EMPTY;
        try{
            Network current=manager.getActiveNetwork();
            if(current==null||!VpnRoute.tunnel(manager.getNetworkCapabilities(current)))return EMPTY;
            LinkProperties tunnel=manager.getLinkProperties(current);
            if(!named(tunnel))return EMPTY;
            Map<List<?>,Integer> stamp=new HashMap<>();
            Table vpn=new Table(current,tunnel,stamp);
            Set<InetAddress> own=new HashSet<>(),duplicates=new HashSet<>();
            for(LinkAddress link:tunnel.getLinkAddresses()){
                own.add(link.getAddress());
                stamp.put(Arrays.asList(current,link.getAddress()),1);
            }
            List<Source> accepted=new ArrayList<>();
            Set<Network> observed=new HashSet<>(usable);
            for(Network lan:observed){
                if(lan==null||lan.equals(current)||!physical(manager.getNetworkCapabilities(lan)))continue;
                LinkProperties link=manager.getLinkProperties(lan);
                if(!named(link)||vpn.iface.equals(link.getInterfaceName()))continue;
                Table table=new Table(lan,link,stamp);
                for(LinkAddress local:link.getLinkAddresses()){
                    InetAddress ip=local.getAddress();
                    if(!own.add(ip))duplicates.add(ip);
                    int bits=local.getPrefixLength(),min=minimum(ip);
                    stamp.merge(Arrays.asList(lan,ip,bits,local.getFlags()),1,Integer::sum);
                    if(min<0||bits<min||bits>ip.getAddress().length*8-2||(local.getFlags()&UNUSABLE)!=0)continue;
                    if(vpn.nat!=null&&vpn.nat.contains(ip)||table.nat!=null&&table.nat.contains(ip))continue;
                    Source source=new Source(table,local);
                    if(source.host(ip))accepted.add(source);
                }
            }
            if(!observed.equals(usable)||!current.equals(manager.getActiveNetwork())||
                    !VpnRoute.tunnel(manager.getNetworkCapabilities(current)))return EMPTY;
            accepted.removeIf(source->duplicates.contains(source.ip));
            if(accepted.isEmpty())return EMPTY;
            // Prefer stable over temporary and make the result order-independent.
            accepted.sort((a,b)->{
                if(a.temporary!=b.temporary)return a.temporary?1:-1;
                return a.ip.getHostAddress().compareTo(b.ip.getHostAddress());
            });
            return new LocalVpnLan(manager,usable,vpn,accepted,own,stamp);
        }catch(RuntimeException unavailable){return EMPTY;}
    }

    private LocalVpnLan(ConnectivityManager manager,Set<Network> usable,Table vpn,List<Source> sources,
                        Set<InetAddress> own,Map<List<?>,Integer> stamp){
        this.manager=manager;
        this.usable=usable;
        this.vpn=vpn;
        this.sources=Collections.unmodifiableList(sources);
        this.own=Collections.unmodifiableSet(own);
        this.identity=Collections.unmodifiableMap(stamp);
        Map<InetAddress,String> offers=new LinkedHashMap<>();
        for(boolean v6:new boolean[]{false,true}){
            for(Source source:sources){
                if(source.v6()!=v6||source.issue(source.ip)!=null||vpn.issue(source.ip,true,0)!=null)continue;
                if(overlap(source,source.ip))continue;
                offers.put(source.ip,"L");
                break;
            }
        }
        endpoints=Collections.unmodifiableMap(offers);
    }
    boolean same(LocalVpnLan other){
        return other!=null&&identity.equals(other.identity)&&endpoints.equals(other.endpoints);
    }
    private boolean overlap(Source chosen,InetAddress peer){
        for(Source other:sources){
            if(!other.table.network.equals(chosen.table.network)&&other.subnet.contains(peer))return true;
        }
        return false;
    }
    // Preflight hints only. A /32 exception for the other party can permit
    // dialing even when this device has no address it may advertise.
    private boolean possible(boolean v6){
        for(Source source:sources){
            if(source.v6()!=v6||source.issue(source.ip)!=null)continue;
            for(Rule rule:vpn.rules){
                if(rule.type!=RouteInfo.RTN_THROW||rule.gateway)continue;
                if(rule.prefix.contains(source.ip)||source.subnet.contains(rule.prefix.getAddress()))return true;
            }
        }
        return false;
    }
    boolean hasV4(){return possible(false);}
    boolean hasV6(){return possible(true);}

    private String check(InetAddress peer){
        if(vpn==null)return "nosource";
        if(minimum(peer)<0)return "excluded";
        if(own.contains(peer))return "self";
        return vpn.issue(peer,true,0);
    }
    boolean allowsPeer(InetAddress local,InetAddress remote){
        if(!endpoints.containsKey(local)||check(remote)!=null)return false;
        for(Source source:sources){
            if(source.ip.equals(local)&&source.issue(remote)==null&&!overlap(source,remote))
                return same(capture(manager,usable));
        }
        return false;
    }
    Selection select(InetAddress peer){
        String issue=check(peer);
        if(issue!=null)return new Selection(null,issue);
        boolean family=false;
        for(Source source:sources){
            if(source.v6()!=(peer instanceof Inet6Address))continue;
            family=true;
            if(!source.subnet.contains(peer))continue;
            if(overlap(source,peer))return new Selection(null,"ambiguous");
            issue=source.issue(peer);
            if(issue!=null)return new Selection(null,issue);
            return new Selection(new LocalRoute(source.ip,peer),null);
        }
        return new Selection(null,family?"nomatch":"nosource");
    }

    private final class LocalRoute implements MeshLink.BoundLan {
        private final InetAddress source,peer;
        private volatile Socket bound;
        LocalRoute(InetAddress source,InetAddress peer){this.source=source;this.peer=peer;}
        @Override public boolean valid(){
            if(!same(capture(manager,usable)))return false;
            Socket socket=bound;
            if(socket==null||socket.isClosed())return true;
            return socket.isBound()&&source.equals(socket.getLocalAddress())&&
                (!socket.isConnected()||peer.equals(socket.getInetAddress()));
        }
        @Override public synchronized void bind(Socket socket)throws IOException{
            if(bound!=null||socket.isClosed()||socket.isBound()||!valid())throw new IOException();
            // A numeric source is the only socket hint. Policy routing, VPN
            // lockdown and system blocks continue to apply to this socket.
            socket.bind(new InetSocketAddress(source,0));
            bound=socket;
            if(!valid())throw new IOException();
        }
    }
}
