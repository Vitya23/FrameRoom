// Compiled twice by ConnectDial.ps1. Production mode uses no sockets.
// Test mode cannot connect to any address other than IPv4 loopback.
using System;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;

static class DialChecks {
    static void Check(bool ok,string cause){
        if(!ok)throw new Exception(cause);
    }
    static bool Flag(object value,string key){
        return (bool)value.GetType().GetProperty(key).GetValue(value,null);
    }
    static string Field(object value,string key){
        return (string)value.GetType().GetProperty(key).GetValue(value,null);
    }
#if FRAMEROOM_DIAL_TEST
    static object Pop(BlockingCollection<object> items,string kind){
        object e;
        Check(items.TryTake(out e,10000),"timeout waiting for "+kind);
        Check(Field(e,"type")==kind,"expected "+kind+", got "+Field(e,"type"));
        return e;
    }
    static void Stage(BlockingCollection<object> items,string stage){
        Check(Field(Pop(items,"progress"),"stage")==stage,"wrong connection stage");
    }
    static string Alter(string field){return (field[0]=='1'?"0":"1")+field.Substring(1);}
    static void Round(int error){
        var h=new BlockingCollection<object>();
        var c=new BlockingCollection<object>();
        using(var host=new ConnectHost("ababa888",(src,e,end)=>h.Add(e)))
        using(var client=new ConnectDial("ababab88",(src,e,end)=>c.Add(e))){
            host.Start(new string[]{"127.0.0.1"});
            var invite=Field(Pop(h,"ticket"),"ticket").Split('|');
            var row=invite[3].Split(',');
            Check(row[0]=="L"&&row[1]=="127.0.0.1","unexpected listener");
            if(error!=0)invite[error]=Alter(invite[error]);
            client.Start(String.Join("|","FRM1",row[1],row[2],invite[1],invite[2]));
            Stage(c,"binding");Stage(c,"tcp");Stage(c,"tls");
            Stage(h,"incoming");
            if(error==1){
                Check(Field(Pop(c,"closed"),"reason")=="pin","unexpected pin failure");
                return;
            }
            Stage(c,"admission");Stage(h,"admission");
            if(error==2){
                Check(Field(Pop(c,"closed"),"reason")=="rejected","unexpected token failure");
                return;
            }
            var opened=Pop(c,"open");
            Check(Field(opened,"family")=="IPv4"&&Field(opened,"mode")=="L","wrong peer metadata");
            Check(!Flag(opened,"lanWithVpn"),"loopback must not claim VPN LAN");
            Pop(h,"open");
            for(int k=1;k<=12;k++){
                string record=new string('x',k==12?Protocol.Limit:k);
                client.Send(record);
                Check(Field(Pop(h,"data"),"data")==record,"host data");
                host.Send(record);
                Check(Field(Pop(c,"data"),"data")==record,"client data");
            }
            client.Send("BYE");
            client.Stop("closed",true);
            Check(Field(Pop(h,"data"),"data")=="BYE","drain");
            Check(Field(Pop(c,"closed"),"reason")=="closed","close");
            client.Dispose();
            Check(c.Count==0,"duplicate close");
        }
    }
#else
    static Interfaces.RouteRow Route(bool v6,byte prefix){
        ushort family=(ushort)(v6?AddressFamily.InterNetworkV6:AddressFamily.InterNetwork);
        return new Interfaces.RouteRow{Family=family,NextFamily=family,Prefix=prefix,Lifetime=UInt32.MaxValue};
    }
    static void Lan(string peer,string source,int prefix,Interfaces.RouteRow route,string expected){
        string result=ConnectDial.LanIssue(IPAddress.Parse(peer),IPAddress.Parse(source),prefix,route);
        Check(result==expected,"LAN check expected "+(expected??"ok")+", got "+(result??"ok"));
    }
    static void LocalPolicy(string suffix){
        var l=Protocol.Invitation.ParseRemote("FRM1|192.168.1.5"+suffix);
        var m=Protocol.Invitation.ParseRemote("FRM2|2601:ab::4"+suffix);
        var v=Protocol.Invitation.ParseRemote("FRM3|192.168.1.5"+suffix);
        bool local;
        Check(!ConnectDial.Allowed(l,true,false,out local)&&!local,"consent required");
        Check(ConnectDial.Allowed(l,true,true,out local)&&local,"consent enables LAN check");
        Check(ConnectDial.Allowed(l,false,true,out local)&&!local,"regular LAN");
        Check(!ConnectDial.Allowed(m,true,true,out local)&&!local,"no mobile exception");
        Check(!ConnectDial.Allowed(v,false,true,out local)&&!local,"VPN requires tunnel");
        Check(ConnectDial.Allowed(v,true,true,out local)&&!local,"VPN remains bound");

        var snapshot=new Interfaces.Snapshot();
        Check(Flag(snapshot.DesktopInfo(true),"lanWithVpn")&&Flag(snapshot.DesktopInfo(false,true),"lanWithVpn"),"bridge capability");
        var eth=NetworkInterfaceType.Ethernet;
        Check(Interfaces.LanDriver(eth,"Ethernet Controller",5),"hardware Ethernet");
        Check(Interfaces.LanDriver(NetworkInterfaceType.Wireless80211,"Wi-Fi adapter",1),"wireless");
        Check(!Interfaces.LanDriver(NetworkInterfaceType.Tunnel,"Tunnel",1),"tunnel");
        Check(!Interfaces.LanDriver(eth,"Ethernet",0)&&!Interfaces.LanDriver(eth,"Ethernet",3),"software or filter");
        foreach(var driver in new[]{"WireGuard","Wintun","TAP-Windows","VMware","Hyper-V","VirtualBox","VirtIO","Tailscale"})
            Check(!Interfaces.LanDriver(eth,driver,5),"driver "+driver);

        var r4=Route(false,25);
        Lan("192.168.1.134","192.168.1.129",25,r4,null);
        Lan("192.168.1.130","192.168.1.130",25,r4,"self");
        Lan("192.168.1.127","192.168.1.129",25,r4,"nomatch");
        Lan("192.168.1.128","192.168.1.129",25,r4,"excluded");
        Lan("192.168.1.127","192.168.1.126",25,r4,"excluded");
        Lan("192.168.1.124","192.168.1.127",25,r4,"nosource");
        Lan("100.72.1.4","100.72.1.3",25,r4,"excluded");
        Lan("8.8.8.8","8.8.8.9",25,r4,"excluded");
        Lan("172.31.2.9","172.31.2.7",25,r4,null);
        Lan("172.32.2.9","172.32.2.7",25,r4,"excluded");
        Lan("10.2.0.1","10.2.0.2",7,r4,"nomatch");
        Lan("10.2.0.1","10.2.0.2",25,Route(false,0),"excluded");
        Lan("10.2.0.1","10.2.0.2",25,Route(false,32),null);
        r4.Next4=1;
        Lan("10.2.0.1","10.2.0.2",25,r4,"excluded");

        var r6=Route(true,64);
        Lan("fd00::2","fd00::1",64,r6,null);
        Lan("fc00::4","fc00::5",64,r6,null);
        Lan("fd00:0:0:1::1","fd00::1",64,r6,"nomatch");
        Lan("fd00::","fd00::1",64,r6,"excluded");
        Lan("fe80::2","fe80::1",64,r6,"excluded");
        Lan("2601:ab::2","2601:ab::1",64,r6,"excluded");
        Lan("fd00::2","fd00::1",64,r4,"excluded");
        r6.Next6Low=1;
        Lan("fd00::2","fd00::1",64,r6,"excluded");
        var first=new ConnectDial.Path{Source=l.Address,Index=1,Prefix=24,Adapter="a",Route=Route(false,24),LanWithVpn=true};
        var next=new ConnectDial.Path{Source=l.Address,Index=1,Prefix=24,Adapter="a",Route=Route(false,24),LanWithVpn=true};
        Check(first.Same(next),"unchanged route");
        next.LanWithVpn=false;
        Check(!first.Same(next),"VPN toggled");
        next.LanWithVpn=true;next.Index=2;
        Check(!first.Same(next),"interface changed");
        next.Index=1;next.Route.Next4=1;
        Check(!first.Same(next),"gateway appeared");
    }
#endif
    public static int Main(){
        string suffix="|40000|"+new string('a',64)+"|"+new string('b',64);
        Check(Protocol.Invitation.ParseRemote(null)==null,"missing");
        Check(Protocol.Invitation.ParseRemote("FRM1|host.invalid"+suffix)==null,"host name");
        Check(Protocol.Invitation.ParseRemote("FRM1|192.168.1.255"+suffix)==null,"broadcast");
#if FRAMEROOM_DIAL_TEST
        Check(Protocol.Invitation.ParseRemote("FRM1|10.1.2.3"+suffix)==null,"test isolation");
        Round(1);Round(2);Round(0);
        PathChecks.Run();
        var closed=new BlockingCollection<object>();
        using(var listener=new TcpListenerScope()){
            using(var client=new ConnectDial("fff11111",(src,e,end)=>closed.Add(e))){
                int port=((IPEndPoint)listener.Listener.LocalEndpoint).Port;
                client.Start("FRM1|127.0.0.1|"+port+"|"+new string('a',64)+"|"+new string('b',64));
                Stage(closed,"binding");Stage(closed,"tcp");Stage(closed,"tls");
                client.Dispose();
                Check(Field(Pop(closed,"closed"),"reason")=="closed","cancel in TLS");
            }
        }
        Console.WriteLine("PASS ConnectDial IPv4 loopback, certificate pin, token, TLS, records, drain, cancel.");
#else
        Check(Protocol.Invitation.ParseRemote("FRM1|127.0.0.1"+suffix)==null,"loopback");
        Check(Protocol.Invitation.ParseRemote("FRM1|10.1.2.3"+suffix)!=null,"private IPv4");
        Check(Protocol.Invitation.ParseRemote("FRM1|fd00::2"+suffix)!=null,"ULA");
        Check(Protocol.Invitation.ParseRemote("FRM2|10.1.2.3"+suffix)==null,"public only");
        Check(Protocol.Invitation.ParseRemote("FRM2|2601:ab::4"+suffix)!=null,"public IPv6");
        Check(Protocol.Invitation.ParseRemote("FRM3|10.1.2.3"+suffix)!=null,"VPN IPv4");
        Check(Protocol.Invitation.ParseRemote("FRM3|::ffff:10.1.2.3"+suffix)==null,"mapped");
        Check(Protocol.Invitation.ParseRemote("FRM1|10.1.2.3"+suffix+"\n")==null,"trailing data");
        LocalPolicy(suffix);
        Console.WriteLine("PASS ConnectDial production parser, opt-in LAN policy, physical adapters, IPv4/ULA and route changes.");
#endif
        return 0;
    }
#if FRAMEROOM_DIAL_TEST
    sealed class TcpListenerScope:IDisposable{
        internal readonly TcpListener Listener=new TcpListener(IPAddress.Loopback,0);
        internal TcpListenerScope(){Listener.Start(1);}
        public void Dispose(){Listener.Stop();}
    }
#endif
}
