package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.InetAddresses;
import android.net.IpPrefix;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;

/** Pure routing fixtures. No real network, DNS queries or traffic. */
public final class LocalLanChecks {
    private static final InetAddress V4=ip("192.168.15.12"),PEER4=ip("192.168.15.33");
    private static final InetAddress V6=ip("fd34:7::1"),PEER6=ip("fd34:7::3");
    private static int count;
    private static void check(boolean b,String label){
        if(!b)throw new AssertionError(label+" ("+count+")");
        count++;
    }
    private static InetAddress ip(String literal){return InetAddresses.parseNumericAddress(literal);}
    private static final class Manager extends ConnectivityManager {
        final Map<Network,NetworkCapabilities> flags=new HashMap<>();
        final Map<Network,LinkProperties> links=new HashMap<>();
        final Set<Network> usable=new CopyOnWriteArraySet<>();
        final Network wifi=new Network();
        final LinkProperties wlan;
        Manager(){
            caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_WIFI;
            flags.put(active,caps);
            links.put(active,link);
            link.iface="tun0";
            link.locals.add(new LinkAddress("10.0.0.9/32"));
            add(link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
            add(link,"192.168.0.0/16",RouteInfo.RTN_THROW);
            add(link,"fc00::/7",RouteInfo.RTN_THROW);
            wlan=physical(wifi,"wlan0",NetworkCapabilities.TRANSPORT_WIFI);
            wlan.locals.add(new LinkAddress("192.168.15.12/26"));
            wlan.locals.add(new LinkAddress("fd34:7::1/64"));
            add(wlan,"192.168.15.0/26",RouteInfo.RTN_UNICAST);
            add(wlan,"fd34:7::/64",RouteInfo.RTN_UNICAST);
        }
        LinkProperties physical(Network id,String iface,int transport){
            NetworkCapabilities c=new NetworkCapabilities();
            c.net=transport;
            flags.put(id,c);
            LinkProperties l=new LinkProperties();
            l.iface=iface;
            links.put(id,l);
            usable.add(id);
            return l;
        }
        @Override public LinkProperties getLinkProperties(Network n){return links.get(n);}
        @Override public NetworkCapabilities getNetworkCapabilities(Network n){return flags.get(n);}
        LocalVpnLan current(){return LocalVpnLan.capture(this,usable);}
    }
    private static RouteInfo add(LinkProperties table,String prefix,int type){
        RouteInfo r=new RouteInfo(prefix);
        r.iface=table.iface;
        r.type=type;
        table.routes.add(r);
        return r;
    }
    private static void reject(Manager m,InetAddress peer,String issue){
        LocalVpnLan snapshot=m.current();
        LocalVpnLan.Selection s=snapshot.select(peer);
        check(s.route==null&&s.issue!=null,"rejected");
        if(issue!=null)check(issue.equals(s.issue),"issue "+issue);
        check(!snapshot.allowsPeer(V4,peer)&&!snapshot.allowsPeer(V6,peer),"inbound denied");
    }
    private static MeshLink.BoundLan choose(Manager m,InetAddress target){
        LocalVpnLan.Selection selected=m.current().select(target);
        check(selected.issue==null&&selected.route!=null&&selected.route.valid(),"eligible");
        return selected.route;
    }
    private static final class FakeSocket extends Socket {
        InetAddress local,remote;
        int port=-1;
        @Override public void bind(SocketAddress target){
            InetSocketAddress ep=(InetSocketAddress)target;
            local=ep.getAddress();port=ep.getPort();
        }
        @Override public boolean isBound(){return local!=null;}
        @Override public boolean isConnected(){return remote!=null;}
        @Override public InetAddress getLocalAddress(){return local;}
        @Override public InetAddress getInetAddress(){return remote;}
    }
    private static void local()throws Exception{
        Manager m=new Manager();
        LocalVpnLan snapshot=m.current();
        check(snapshot.hasV4()&&snapshot.hasV6(),"dual stack");
        check(snapshot.endpoints.size()==2&&"L".equals(snapshot.endpoints.get(V4))&&
            "L".equals(snapshot.endpoints.get(V6)),"L-only offers");
        try{snapshot.endpoints.clear();throw new AssertionError("mutable");}
        catch(UnsupportedOperationException expected){check(snapshot.endpoints.size()==2,"immutable");}
        check(snapshot.allowsPeer(V4,PEER4)&&snapshot.allowsPeer(V6,PEER6),"local addresses");
        check(!snapshot.allowsPeer(V4,PEER6)&&!snapshot.allowsPeer(PEER4,V4),"wrong listener");
        for(InetAddress peer:new InetAddress[]{PEER4,PEER6}){
            MeshLink.BoundLan route=choose(m,peer);
            try(FakeSocket s=new FakeSocket()){
                route.bind(s);
                check(s.port==0&&s.local.equals(peer.equals(PEER4)?V4:V6),"source-only socket bind");
                check(m.active.bound==0&&m.wifi.bound==0,"no network socket binding");
                s.remote=peer;
                check(route.valid(),"connected");
                s.remote=V6;
                check(!route.valid(),"unexpected remote");
                s.remote=peer;
                s.local=ip("10.0.0.9");
                check(!route.valid(),"unexpected local");
            }
        }
        Collections.reverse(m.wlan.routes);
        Collections.reverse(m.link.routes);
        Collections.reverse(m.wlan.locals);
        check(snapshot.same(m.current()),"ordering is irrelevant");
        MeshLink.BoundLan path=choose(m,PEER4);
        m.usable.clear();
        check(!path.valid()&&!snapshot.allowsPeer(V4,PEER4),"revoked callback");
        try(FakeSocket s=new FakeSocket()){
            try{path.bind(s);throw new AssertionError("stale bind");}
            catch(IOException expected){check(!s.isBound(),"refused before bind");}
        }
        m=new Manager();
        m.flags.get(m.wifi).net=NetworkCapabilities.TRANSPORT_ETHERNET;
        choose(m,PEER4);
        m=new Manager();
        m.link.routes.clear();
        add(m.link,"192.168.15.33/32",RouteInfo.RTN_THROW).iface=null;
        check(m.current().endpoints.isEmpty()&&m.current().hasV4(),"only remote address excluded");
        choose(m,PEER4);
        check(!m.current().allowsPeer(V4,PEER4),"local address needs its own exclusion");
    }
    private static void policy(){
        Manager m=new Manager();
        Build.VERSION.SDK_INT=32;
        reject(m,PEER4,"nosource");
        check(m.current().endpoints.isEmpty(),"API gate");
        Build.VERSION.SDK_INT=33;
        choose(m,PEER4);
        Build.VERSION.SDK_INT=35;
        m.link.routes.clear();
        reject(m,PEER4,"nomatch");
        add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        reject(m,PEER4,"excluded");
        add(m.link,"192.168.15.0/24",RouteInfo.RTN_THROW);
        LocalVpnLan before=m.current();
        MeshLink.BoundLan route=choose(m,PEER4);
        RouteInfo exact=add(m.link,"192.168.15.33/32",RouteInfo.RTN_UNREACHABLE);
        reject(m,PEER4,"excluded");
        check(!before.same(m.current())&&!route.valid()&&!before.allowsPeer(V4,PEER4),"changed VPN policy");
        exact.type=RouteInfo.RTN_UNICAST;
        reject(m,PEER4,"excluded");
        exact.type=RouteInfo.RTN_THROW;
        choose(m,PEER4);
        exact.iface="another";
        reject(m,PEER4,"interface");
        exact.iface=m.link.iface;
        add(m.link,"192.168.15.33/32",RouteInfo.RTN_THROW);
        reject(m,PEER4,"ambiguous");
        m=new Manager();
        add(m.link,"192.168.0.0/16",RouteInfo.RTN_UNICAST);
        reject(m,PEER4,"ambiguous");
        check(!m.current().endpoints.containsKey(V4),"ambiguous listener");
        m=new Manager();
        m.link.nat=new IpPrefix("fd34:7::/96");
        reject(m,PEER6,"excluded");
        m=new Manager();
        m.wlan.nat=new IpPrefix("fd34:7::/96");
        reject(m,PEER6,null);
        m=new Manager();
        m.caps.net=NetworkCapabilities.TRANSPORT_WIFI;
        reject(m,PEER4,"nosource");
        m=new Manager();
        m.active=null;
        reject(m,PEER4,"nosource");
        m=new Manager();
        m.link.locals.add(new LinkAddress("192.168.15.12/32"));
        check(!m.current().endpoints.containsKey(V4),"no ownership collision");
        reject(m,PEER4,"nosource");
    }
    private static void topology(){
        Manager m=new Manager();
        reject(m,V4,"self");
        reject(m,V6,"self");
        reject(m,ip("10.0.0.9"),"self");
        reject(m,ip("192.168.15.63"),"excluded");
        reject(m,ip("192.168.15.0"),"excluded");
        reject(m,ip("192.168.15.64"),"nomatch");
        reject(m,ip("fd34:7::"),"excluded");
        reject(m,ip("fd34:7::ffff:ffff:ffff:ffff"),"excluded");
        reject(m,ip("fd34:8::9"),"nomatch");
        for(String value:new String[]{"127.0.0.1","0.0.0.0","192.0.0.4","169.254.1.4","100.64.1.2",
                "203.0.113.2","224.1.1.1","255.255.255.255","::","::1","fe80::1","ff02::2","2001:db8::1"}){
            reject(m,ip(value),"excluded");
        }
        for(int flag:new int[]{8,32,64}){
            m=new Manager();m.wlan.locals.get(0).flags=flag;
            reject(m,PEER4,"nosource");
        }
        m=new Manager();
        m.wlan.locals.set(0,new LinkAddress("192.168.15.12/31"));
        reject(m,PEER4,"nosource");
        m=new Manager();
        m.wlan.locals.set(0,new LinkAddress("192.168.15.12/8"));
        reject(m,PEER4,"nosource");
        for(int kind:new int[]{0,NetworkCapabilities.TRANSPORT_CELLULAR,NetworkCapabilities.TRANSPORT_VPN,
            NetworkCapabilities.TRANSPORT_WIFI|NetworkCapabilities.TRANSPORT_CELLULAR,
            NetworkCapabilities.TRANSPORT_ETHERNET|NetworkCapabilities.TRANSPORT_VPN}){
            m=new Manager();m.flags.get(m.wifi).net=kind;
            reject(m,PEER4,"nosource");
        }
        for(int flag:new int[]{NetworkCapabilities.NET_CAPABILITY_NOT_VPN,NetworkCapabilities.NET_CAPABILITY_NOT_SUSPENDED}){
            m=new Manager();m.flags.get(m.wifi).caps&=~flag;
            reject(m,PEER4,"nosource");
        }
        m=new Manager();
        RouteInfo direct=m.wlan.routes.get(0);
        direct.gateway=ip("192.168.15.1");
        reject(m,PEER4,"excluded");
        check(!m.current().endpoints.containsKey(V4),"gateway cannot advertise");
        direct.gateway=null;
        direct.iface="other";
        reject(m,PEER4,"interface");
        direct.iface=m.wlan.iface;
        direct.type=RouteInfo.RTN_UNREACHABLE;
        reject(m,PEER4,"excluded");
        direct.type=RouteInfo.RTN_UNICAST;
        add(m.wlan,"192.168.15.0/26",RouteInfo.RTN_UNICAST);
        reject(m,PEER4,"ambiguous");
        m=new Manager();
        add(m.wlan,"192.168.15.33/32",RouteInfo.RTN_UNICAST).gateway=ip("192.168.15.1");
        reject(m,PEER4,"excluded");
        m=new Manager();
        m.wlan.routes.clear();
        add(m.wlan,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        reject(m,PEER4,"nomatch");
        m=new Manager();
        LinkProperties other=m.physical(new Network(),"eth0",NetworkCapabilities.TRANSPORT_ETHERNET);
        other.locals.add(new LinkAddress("192.168.15.27/26"));
        add(other,"192.168.15.0/26",RouteInfo.RTN_UNICAST);
        reject(m,PEER4,"ambiguous");
        check(!m.current().endpoints.containsKey(V4),"overlapping networks");
        m=new Manager();
        LinkAddress secondary=new LinkAddress("fd34:7::2/64");
        m.wlan.locals.add(secondary);
        m.wlan.locals.get(1).flags=1;
        check(m.current().endpoints.containsKey(secondary.getAddress())&&!m.current().endpoints.containsKey(V6),
            "stable IPv6 preferred");
    }
    public static void main(String[] args)throws Exception{
        local();
        policy();
        topology();
        System.out.println("PASS  Local VPN exception, exact on-link selection, OS routing, network changes: "+count+" checks");
    }
}
