package app.frameroom.mesh;

import android.net.ConnectivityManager;
import android.net.InetAddresses;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.IpPrefix;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.Collections;
import java.util.Set;
import android.content.Context;
import java.util.ArrayDeque;
import org.json.JSONObject;

/** Verify real Android network policy on synthetic LinkProperties. No UDP packets. */
public final class MeetNetworkChecks {
    private static int count;
    private static void check(boolean b,String label){if(!b)throw new AssertionError(label+" ("+count+")");count++;}
    private static InetAddress ip(String value){return InetAddresses.parseNumericAddress(value);}
    private static final String LAN="192.168.50.5",LAN_PEER="192.168.50.6";
    private static final String TUN="10.8.0.2",PUB="45.8.20.70";
    private static RouteInfo add(LinkProperties link,String destination,int type){
        RouteInfo route=new RouteInfo(destination);
        route.type=type;route.iface=link.iface;link.routes.add(route);
        return route;
    }
    private static final class Manager extends ConnectivityManager {
        final Network wifi=new Network();
        final Set<Network> usable=Collections.singleton(wifi);
        final LinkProperties lan=new LinkProperties();
        final NetworkCapabilities physical=new NetworkCapabilities();
        Manager(){
            physical.net=NetworkCapabilities.TRANSPORT_WIFI;
            lan.iface="wlan0";
            lan.locals.add(new LinkAddress(LAN+"/26"));
            add(lan,"192.168.50.0/26",RouteInfo.RTN_UNICAST);
            caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_WIFI;
            caps.caps&=~NetworkCapabilities.NET_CAPABILITY_NOT_VPN;
            link.locals.add(new LinkAddress(TUN+"/32"));
            add(link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
            add(link,"192.168.50.0/26",RouteInfo.RTN_THROW);
        }
        public NetworkCapabilities getNetworkCapabilities(Network n){return n==wifi?physical:super.getNetworkCapabilities(n);}
        public LinkProperties getLinkProperties(Network n){return n==wifi?lan:super.getLinkProperties(n);}
        MeetNetwork capture(boolean consent){
            return new MeetNetwork(this,IncomingNetwork.capture(this,null,null),usable,consent);
        }
        MeetNetwork resume(){return MeetNetwork.resume(this,IncomingNetwork.capture(this,null,null));}
    }
    private static void allowed(MeetNetwork policy,String local,String mode,String peer){
        check(policy.valid()&&ip(peer).equals(policy.check(ip(local),mode,ip(peer)).address),"route admitted "+mode);
    }
    private static void denied(MeetNetwork policy,String local,String mode,String peer){
        RoomMeet.Decision result=policy.check(ip(local),mode,ip(peer));
        check(result.address==null&&result.issue!=null,"route denied "+mode);
    }
    private static void vpn()throws Exception{
        Manager m=new Manager();
        MeetNetwork strict=m.capture(false);
        check(strict.sources.size()==1&&"V".equals(strict.sources.get(ip(TUN))),"no split by default");
        allowed(strict,TUN,"V","10.8.0.3");
        denied(strict,TUN,"V",LAN_PEER);
        denied(strict,TUN,"V",TUN);
        denied(strict,TUN,"L",LAN_PEER);
        denied(strict,LAN,"L",LAN_PEER);
        MeetNetwork opted=m.capture(true);
        check("L".equals(opted.sources.get(ip(LAN))),"explicit LAN");
        allowed(opted,LAN,"L",LAN_PEER);
        denied(opted,LAN,"L","192.168.50.63");
        denied(opted,LAN,"L",PUB);
        denied(opted,LAN,"V",LAN_PEER);
        try(DatagramSocket sock=new DatagramSocket(null)){
            opted.bind(ip(LAN),sock);
            check(m.active.bound==0&&m.wifi.bound==0,"LAN never overrides Network");
            opted.bind(ip(TUN),sock);
            check(m.active.bound==1&&m.wifi.bound==0,"VPN-bound datagram");
        }
        m.caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_CELLULAR;
        check(!strict.valid()&&!opted.valid(),"unchanged VPN handle, new transport");
        check(m.capture(true).sources.size()==1,"no LAN on cellular VPN");
        m.caps.net=NetworkCapabilities.TRANSPORT_VPN|NetworkCapabilities.TRANSPORT_WIFI;
        m.link.routes.get(1).type=RouteInfo.RTN_UNREACHABLE;
        check(!opted.valid(),"route revoked");
        denied(m.capture(true),TUN,"V",LAN_PEER);
        denied(m.capture(true),LAN,"L",LAN_PEER);
    }
    private static void lan(){
        Manager m=new Manager();m.caps=m.physical;m.link=m.lan;
        MeetNetwork p=m.capture(false);
        check("LV".equals(p.sources.get(ip(LAN))),"LAN offer");
        allowed(p,LAN,"L",LAN_PEER);
        denied(p,LAN,"L","192.168.50.63");
        denied(p,LAN,"L","192.168.50.0");
        denied(p,LAN,"L","192.168.51.5");
        denied(p,LAN,"L",PUB);
        denied(p,LAN,"M",PUB);
        m.link.routes.get(0).iface="other";
        check(!p.valid(),"interface changed");
        denied(m.capture(false),LAN,"L",LAN_PEER);
        m.link.routes.get(0).iface=m.lan.iface;
        add(m.link,"192.168.50.0/26",RouteInfo.RTN_UNICAST);
        denied(m.capture(false),LAN,"L",LAN_PEER);
    }
    private static void mobile()throws Exception{
        Manager m=new Manager();m.caps=new NetworkCapabilities();
        m.link=new LinkProperties();m.link.iface="rmnet0";
        add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        for(String addr:new String[]{"100.92.12.1","10.23.1.1","172.22.1.3","192.168.0.2","45.8.20.71"}){
            m.link.locals.clear();m.link.locals.add(new LinkAddress(addr+"/32"));
            MeetNetwork p=m.capture(true);
            String mode=Ticket.global(ip(addr).getAddress())?"MV":"m";
            check(p.sources.size()==1&&mode.equals(p.sources.get(ip(addr))),"private mobile source hidden");
            allowed(p,addr,"M",PUB);
            denied(p,addr,"M",LAN_PEER);
            denied(p,addr,"L",LAN_PEER);
            denied(p,addr,"M",addr);
            denied(p,addr,"M","224.0.0.1");
            int before=m.active.bound;
            try(DatagramSocket d=new DatagramSocket(null)){p.bind(ip(addr),d);}
            check(m.active.bound==before+1,"same carrier Network");
            add(m.link,PUB+"/32",RouteInfo.RTN_UNREACHABLE);
            check(!p.valid(),"mobile route withdrawn");
            denied(m.capture(false),addr,"M",PUB);
            m.link.routes.remove(1);
        }
        m.link.routes.clear();m.link.locals.clear();
        String v6="2600:aa::8";
        m.link.locals.add(new LinkAddress(v6+"/64"));
        add(m.link,"::/0",RouteInfo.RTN_UNICAST);
        m.link.nat=new IpPrefix("64:ff9b::/96");
        MeetNetwork v6only=m.capture(false);
        check(ip("64:ff9b::2d08:1446").equals(v6only.check(ip(v6),"M",ip(PUB)).address),"NAT64 mapping");
        denied(v6only,v6,"M","64:ff9b::2d08:1446");
        SystemClat.address=ip("192.0.0.4");
        MeetNetwork translated=m.capture(false);
        check("m".equals(translated.sources.get(SystemClat.address)),"CLAT hidden");
        allowed(translated,"192.0.0.4","M",PUB);
        denied(translated,v6,"M",PUB);
        SystemClat.address=null;
    }
    private static void qr(){
        String head="FRU2|1900000000|"+"a".repeat(64)+"|"+"B".repeat(87)+"|";
        String pair="LV,192.168.9.5,10025;MV,2600:7::1,41060;V,10.5.0.3,48880";
        check(RoomTransport.invitation(head),"empty list");
        check(RoomTransport.invitation(head+pair),"valid QR");
        for(String bad:new String[]{"L,127.0.0.1,10000","V,host,10100","L,192.168.1.4,20","MV,10.2.0.1,40500",
                "V,10.2.0.1,65536","L,192.168.1.9,41000;L,192.168.1.9,41000",";","V,::1,7777",
                "V,10.1.1.1,12000;V,10.1.1.2,12000;V,10.1.1.3,12000;V,10.1.1.4,12000;V,10.1.1.5,12000;V,10.1.1.6,12000"})
            check(!RoomTransport.invitation(head+bad),"invalid list");
        check(!RoomTransport.invitation(head.replace("1900000000","100000000")),"expiry digits");
        check(!RoomTransport.invitation(head.replace('a','A')),"secret syntax");
        check(!RoomTransport.invitation(head.replace('B','+')),"key syntax");
        check(!RoomTransport.invitation(head+"A".repeat(461)),"length");
        check(RoomTransport.invitation("FRC1|"+"a".repeat(64)+"|"+"b".repeat(64)+"|"+pair),"legacy QR");
    }
    private static void resume()throws Exception{
        Manager m=new Manager();
        MeetNetwork vpn=m.resume();
        check(!vpn.mobile()&&vpn.sources.size()==1&&vpn.resumeList().equals("V,"+TUN+",47863"),"only VPN");
        allowed(vpn,TUN,"V",PUB);
        allowed(vpn,TUN,"V","10.8.0.3");
        IncomingNetwork previous=IncomingNetwork.capture(m,null,null);
        m.link.locals.set(0,new LinkAddress("10.8.0.8/32"));
        check(MeetNetwork.resume(m,previous).resumeList().isEmpty(),"stale address is not advertised");
        m.link.locals.set(0,new LinkAddress(TUN+"/32"));
        denied(vpn,TUN,"V",LAN_PEER);
        denied(vpn,TUN,"M",PUB);
        denied(vpn,LAN,"L",LAN_PEER);
        check(m.capture(true).sources.containsKey(ip(LAN)),"ordinary gesture keeps LAN option");
        m.link.routes.get(0).type=RouteInfo.RTN_UNREACHABLE;
        check(!vpn.valid()&&m.resume().resumeList().isEmpty(),"no advertised route after VPN revocation");
        m.caps=m.physical;m.link=m.lan;
        check(m.resume().sources.isEmpty(),"subnet alone gives no Internet");
        add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        MeetNetwork wifi=m.resume();
        check(wifi.mobile()&&wifi.resumeList().isEmpty()&&"m".equals(wifi.sources.get(ip(LAN))),"outbound-only Wi-Fi");
        allowed(wifi,LAN,"M",PUB);
        denied(wifi,LAN,"M",LAN_PEER);
        denied(wifi,LAN,"L",LAN_PEER);
        denied(wifi,LAN,"M","100.75.0.25");
        denied(wifi,LAN,"V",PUB);
        allowed(m.capture(false),LAN,"M",PUB);
        try(DatagramSocket socket=new DatagramSocket(null)){
            int before=m.active.bound;
            wifi.bind(ip(LAN),socket);
            check(m.active.bound==before+1,"outbound socket pinned to current Wi-Fi");
        }
        add(m.link,PUB+"/32",RouteInfo.RTN_THROW);
        check(!wifi.valid(),"specific exclusion invalidates Wi-Fi");
        denied(m.resume(),LAN,"M",PUB);
        m.link.routes.remove(2);
        m.caps.caps&=~NetworkCapabilities.NET_CAPABILITY_INTERNET;
        check(!wifi.valid()&&m.resume().sources.isEmpty(),"no internet capability");
        m.caps.caps|=NetworkCapabilities.NET_CAPABILITY_INTERNET;
        m.link.locals.add(new LinkAddress("45.8.20.71/32"));
        m.link.locals.add(new LinkAddress("2600:aa::8/64"));
        add(m.link,"::/0",RouteInfo.RTN_UNICAST);
        MeetNetwork dual=m.resume();
        check(dual.sources.size()==2&&dual.resumeList().startsWith("MV,45.8.20.71,47863;MV,")&&
            !dual.resumeList().contains(LAN),"public addresses only, no Wi-Fi LAN");
        allowed(dual,"45.8.20.71","M",PUB);
        allowed(dual,"2600:aa::8","M","2600:aa::9");
        denied(dual,"2600:aa::8","M","fd40::9");
        m.link.locals.remove(0);m.link.locals.remove(0);
        m.link.routes.remove(0);m.link.routes.remove(0);
        m.link.nat=new IpPrefix("64:ff9b::/96");
        MeetNetwork nat=m.resume();
        check(ip("64:ff9b::2d08:1446").equals(nat.check(ip("2600:aa::8"),"M",ip(PUB)).address),"Wi-Fi NAT64");
        denied(nat,"2600:aa::8","M","64:ff9b::2d08:1446");
        m.caps.net|=NetworkCapabilities.TRANSPORT_VPN;
        check(!nat.valid(),"activation of VPN retires Wi-Fi");
        denied(nat,"2600:aa::8","M",PUB);
        m.caps=new NetworkCapabilities();m.link=new LinkProperties();
        m.link.locals.add(new LinkAddress("100.70.11.2/32"));
        add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        MeetNetwork mobile=m.resume();
        check(mobile.mobile()&&mobile.resumeList().isEmpty(),"CGNAT not shared");
        allowed(mobile,"100.70.11.2","M",PUB);
        denied(mobile,"100.70.11.2","L",LAN_PEER);
    }
    private static void physicalInternet(){
        for(int transport:new int[]{NetworkCapabilities.TRANSPORT_WIFI,NetworkCapabilities.TRANSPORT_ETHERNET}){
            Manager m=new Manager();m.caps=m.physical;m.link=m.lan;m.caps.net=transport;
            add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
            MeetNetwork first=m.capture(false);
            check("LVm".equals(first.sources.get(ip(LAN))),"one LAN IP, separate hidden Internet socket");
            allowed(first,LAN,"L",LAN_PEER);
            allowed(first,LAN,"M",PUB);
            denied(first,LAN,"M",LAN_PEER);
            denied(first,LAN,"L",PUB);
            denied(first,LAN,"M","100.67.45.1");
            denied(first,LAN,"V",PUB);
            MeetNetwork ordinary=new MeetNetwork(m,IncomingNetwork.capture(m,null,null),m.usable,false,false,false);
            denied(ordinary,LAN,"M",PUB);
            allowed(ordinary,LAN,"L",LAN_PEER);
            m.link.routes.remove(1);
            add(m.link,"0.0.0.0/2",RouteInfo.RTN_UNICAST);
            allowed(m.capture(false),LAN,"M",PUB);
            denied(m.resume(),LAN,"M","89.23.41.10");
            add(m.link,"0.0.0.0/2",RouteInfo.RTN_UNICAST);
            denied(m.capture(false),LAN,"M",PUB);
            check(m.resume().sources.isEmpty(),"ambiguous route is not an Internet hint");
            m.link.routes.remove(2);m.link.routes.remove(1);
            add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
            String v6="2600:aa::8",public4="45.8.20.71";
            m.link.locals.add(new LinkAddress(public4+"/32"));
            m.link.locals.add(new LinkAddress("2600:aa::9/64"));m.link.locals.get(2).flags=1;
            m.link.locals.add(new LinkAddress(v6+"/64"));
            add(m.link,"::/0",RouteInfo.RTN_UNICAST);
            MeetNetwork dual=m.capture(false);
            check(!first.valid()&&dual.sources.size()==3&&"LV".equals(dual.sources.get(ip(LAN)))&&
                "MV".equals(dual.sources.get(ip(public4)))&&"MV".equals(dual.sources.get(ip(v6))),
                "first contact keeps LAN and both public families");
            allowed(dual,public4,"M",PUB);
            allowed(dual,v6,"M","2600:bb::7");
            denied(dual,public4,"L",LAN_PEER);
            denied(dual,LAN,"M",PUB);
            denied(dual,v6,"M","2600:aa::9");
            denied(dual,v6,"M","fd22::9");
            denied(dual,v6,"M","fe80::7");
            add(m.link,PUB+"/32",RouteInfo.RTN_THROW);
            denied(m.capture(false),public4,"M",PUB);
            m.caps.caps&=~NetworkCapabilities.NET_CAPABILITY_INTERNET;
            check(!dual.valid()&&m.capture(false).sources.size()==1,"physical Internet revoked, LAN unchanged");
            allowed(m.capture(false),LAN,"L",LAN_PEER);
            m.caps.caps|=NetworkCapabilities.NET_CAPABILITY_INTERNET;
            first=m.capture(false);
            m.caps.net|=NetworkCapabilities.TRANSPORT_VPN;
            check(!first.valid(),"VPN switch revokes physical path");
            denied(first,v6,"M","2600:bb::7");
            denied(m.capture(true),v6,"M","2600:bb::7");
        }
    }
    private static void translatedInternet(){
        String ipv6="2600:aa::8",mapped="64:ff9b::2d08:1446",clat="192.0.0.4";
        for(int transport:new int[]{NetworkCapabilities.TRANSPORT_WIFI,NetworkCapabilities.TRANSPORT_CELLULAR}){
            Manager m=new Manager();m.caps=m.physical;m.caps.net=transport;m.link=new LinkProperties();
            m.link.iface=transport==NetworkCapabilities.TRANSPORT_WIFI?"wlan0":"rmnet0";
            m.link.locals.add(new LinkAddress(ipv6+"/64"));
            m.link.nat=new IpPrefix("64:ff9b::/96");
            add(m.link,"64:ff9b::/96",RouteInfo.RTN_UNICAST);
            for(boolean resume:new boolean[]{false,true}){
                MeetNetwork net=resume?m.resume():m.capture(false);
                check("m".equals(net.sources.get(ip(ipv6)))&&net.resumeList().isEmpty(),"prefix-only egress not advertised");
                check(ip(mapped).equals(net.check(ip(ipv6),"M",ip(PUB)).address),"NAT64 without default");
                denied(net,ipv6,"M",mapped);
                denied(net,ipv6,"M",LAN_PEER);
                denied(net,ipv6,"M","2600:bb::7");
            }
            if(transport==NetworkCapabilities.TRANSPORT_CELLULAR){
                CellularRoute.State state=CellularRoute.inspect(m);
                check(state.v4&&!state.v6&&state.nat64,"translation-only cellular hint");
            }
            if(transport==NetworkCapabilities.TRANSPORT_WIFI){
                m.link.locals.add(new LinkAddress(LAN+"/26"));
                add(m.link,"192.168.50.0/26",RouteInfo.RTN_UNICAST);
                MeetNetwork mixed=m.capture(false);
                allowed(mixed,LAN,"L",LAN_PEER);
                check(ip(mapped).equals(mixed.check(ip(ipv6),"M",ip(PUB)).address),"LAN-only IPv4 does not hide NAT64");
                m.link.locals.remove(1);m.link.routes.remove(1);
            }
            m.link.routes.clear();add(m.link,"::/0",RouteInfo.RTN_UNICAST);
            for(boolean useClat:new boolean[]{false,true}){
                SystemClat.address=useClat?ip(clat):null;
                String source=useClat?clat:ipv6;
                for(String blocked:new String[]{PUB+"/32",mapped+"/128"}){
                    RouteInfo specific=add(m.link,blocked,RouteInfo.RTN_THROW);
                    denied(m.capture(false),source,"M",PUB);
                    specific.type=RouteInfo.RTN_UNREACHABLE;
                    denied(m.resume(),source,"M",PUB);
                    specific.type=RouteInfo.RTN_UNICAST;specific.iface="other";
                    denied(m.capture(false),source,"M",PUB);
                    specific.iface=m.link.iface;
                    add(m.link,blocked,RouteInfo.RTN_UNICAST);
                    denied(m.resume(),source,"M",PUB);
                    m.link.routes.remove(2);m.link.routes.remove(1);
                }
            }
            m.link.nat=null;
            MeetNetwork stacked=m.capture(false);
            check("m".equals(stacked.sources.get(ip(clat)))&&!m.resume().resumeList().contains(clat),
                "system CLAT hidden without NAT64 prefix");
            allowed(stacked,clat,"M",PUB);
            allowed(m.resume(),clat,"M",PUB);
            denied(stacked,clat,"M",LAN_PEER);
            SystemClat.address=null;
            check(!stacked.matches(m.active,m.link),"stacked address disappeared on unchanged parent");
            denied(stacked,clat,"M",PUB);
            denied(m.capture(false),ipv6,"M",PUB);
            m.link.nat=new IpPrefix("2601:cc::/96");
            m.link.routes.clear();add(m.link,"2601:cc::/96",RouteInfo.RTN_UNICAST);
            MeetNetwork routed=m.resume();
            check(routed.mobile()&&routed.resumeList().isEmpty(),"routed translator is not a general IPv6 listener");
            check(ip("2601:cc::2d08:1446").equals(routed.check(ip(ipv6),"M",ip(PUB)).address),"network-specific NAT64");
            denied(routed,ipv6,"M","2601:cc::a00:1");
            m.link.locals.get(0).flags=0x40;
            check(m.resume().sources.isEmpty(),"tentative IPv6 source ignored");
        }
    }
    private static void bridge(){
        String sid="a1b2c3d4";
        Manager m=new Manager();
        Context ctx=new Context(){
            @Override public <T> T getSystemService(Class<T> type){return type.cast(m);}
        };
        ArrayDeque<JSONObject> events=new ArrayDeque<>();
        RoomTransport ordinary=new RoomTransport(ctx,(e,d)->events.add(e));
        ordinary.command("roomInit",new JSONObject());
        JSONObject normal=events.remove();
        check(normal.opt("resumeVersion")==null&&normal.opt("resumeList")==null&&normal.opt("meetInternet")==null,
            "no external hints in regular build");
        ordinary.resumeMeet(sid);
        check("listen".equals(events.remove().opt("reason"))&&m.active.bound==0,"regular build denies resume");
        ordinary.destroy();
        RoomTransport mesh=new RoomTransport(ctx,(e,d)->events.add(e),true);
        mesh.command("roomInit",new JSONObject());
        JSONObject state=events.remove();
        check("init".equals(state.opt("type"))&&Integer.valueOf(1).equals(state.opt("resumeVersion"))&&
            ("V,"+TUN+",47863").equals(state.opt("resumeList"))&&Boolean.FALSE.equals(state.opt("resumeMobile")),"Mesh init");
        check(Boolean.FALSE.equals(state.opt("meetInternet")),"no physical Internet on VPN");
        m.watch.onBlockedStatusChanged(m.active,true);
        check("".equals(events.remove().opt("resumeList")),"no hints while blocked");
        mesh.resumeMeet(sid);
        check("blocked".equals(events.remove().opt("reason"))&&!mesh.connected(),"blocked session");
        m.watch.onBlockedStatusChanged(m.active,false);
        check(("V,"+TUN+",47863").equals(events.remove().opt("resumeList")),"VPN hints restored");
        m.caps=m.physical;m.link=m.lan;
        m.watch.onCapabilitiesChanged(m.active,m.caps);
        state=events.remove();
        check(Boolean.FALSE.equals(state.opt("resumeMobile"))&&Boolean.FALSE.equals(state.opt("meetInternet")),"no internet path");
        add(m.link,"0.0.0.0/0",RouteInfo.RTN_UNICAST);
        mesh.refreshNetwork();
        state=events.remove();
        check("network".equals(state.opt("type"))&&"".equals(state.opt("resumeList"))&&
            Boolean.TRUE.equals(state.opt("resumeMobile"))&&Boolean.TRUE.equals(state.opt("meetInternet")),
            "foreground refresh, hidden Wi-Fi");
        mesh.command("roomInit",new JSONObject());
        check(Boolean.TRUE.equals(events.remove().opt("meetInternet")),"first QR on Wi-Fi");
        m.watch.onBlockedStatusChanged(m.active,true);
        check(Boolean.FALSE.equals(events.remove().opt("meetInternet")),"physical network blocked");
        m.watch.onBlockedStatusChanged(m.active,false);
        check(Boolean.TRUE.equals(events.remove().opt("meetInternet")),"physical network unblocked");
        mesh.refreshNetwork();check(events.isEmpty(),"unchanged foreground snapshot");
        m.link.locals.add(new LinkAddress(PUB+"/32"));
        m.watch.onLinkPropertiesChanged(m.active,m.link);
        check(("MV,"+PUB+",47863").equals(events.remove().opt("resumeList")),"first public address");
        m.link.locals.get(1).flags=0x40;
        m.watch.onLinkPropertiesChanged(m.active,m.link);
        check("".equals(events.remove().opt("resumeList")),"remove tentative source");
        m.caps.caps&=~NetworkCapabilities.NET_CAPABILITY_INTERNET;
        m.watch.onCapabilitiesChanged(m.active,m.caps);
        check(Boolean.FALSE.equals(events.remove().opt("resumeMobile")),"lost capability");
        m.caps.caps|=NetworkCapabilities.NET_CAPABILITY_INTERNET;
        m.link.locals.clear();m.link.routes.clear();
        m.link.locals.add(new LinkAddress("2601:aa::8/64"));
        add(m.link,"::/0",RouteInfo.RTN_UNICAST);
        mesh.refreshNetwork();
        check(Boolean.TRUE.equals(events.remove().opt("meetInternet")),"Wi-Fi IPv6 only");
        SystemClat.address=ip("192.0.0.4");
        m.watch.onLinkPropertiesChanged(m.active,m.link);
        state=events.remove();
        check("network".equals(state.opt("type"))&&!state.opt("resumeList").toString().contains("192.0.0.4"),
            "CLAT-only change notifies bridge without publishing source");
        SystemClat.address=null;
        m.watch.onLinkPropertiesChanged(m.active,m.link);
        check("network".equals(events.remove().opt("type")),"CLAT removal notified");
        mesh.pauseResume();mesh.reset();mesh.resumeMeet(sid);
        check(m.active.bound==0&&events.isEmpty()&&!mesh.connected(),"reset removes bridge authorization");
        mesh.destroy();
    }
    public static void main(String[] args)throws Exception{
        vpn();lan();mobile();qr();resume();physicalInternet();translatedInternet();bridge();
        System.out.println("PASS UDP-only Android network, exclusions, CGNAT, NAT64/CLAT and FRU2 QR: "+count);
    }
}
