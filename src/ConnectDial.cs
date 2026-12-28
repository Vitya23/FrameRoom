// One outgoing connection to a numeric destination from an Android invitation.
// Route selection never changes system routes and never tries a second interface.
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Threading;

internal sealed class ConnectDial : IDisposable {
    // IP Helper chooses the interface for the destination first. Query that
    // interface for Windows' chosen source. No discovery or DNS traffic.
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")]
    static extern uint GetBestInterfaceEx(byte[] destination,out uint index);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")]
    static extern uint GetBestRoute2(IntPtr luid,uint index,IntPtr source,byte[] destination,
        uint options,out Interfaces.RouteRow row,[Out] byte[] selected);

    static bool Tunnel(NetworkInterface a){
        return a.OperationalStatus==OperationalStatus.Up&&Interfaces.Tunnel(a.NetworkInterfaceType,a.Description);
    }
    internal static bool ActiveTunnel(){
        try{return Array.Exists(NetworkInterface.GetAllNetworkInterfaces(),Tunnel);}
        catch(Exception){return true;} // Unknown policy cannot allow a direct dial.
    }
    internal sealed class Path {
        internal IPAddress Source;
        internal int Index,Prefix;
        internal string Adapter;
        internal bool LanWithVpn;
        internal Interfaces.RouteRow Route;
        internal bool Same(Path other){
            return other!=null&&Source.Equals(other.Source)&&Index==other.Index&&Adapter==other.Adapter&&
                LanWithVpn==other.LanWithVpn&&Prefix==other.Prefix&&Route.Prefix==other.Route.Prefix&&
                Route.NextFamily==other.Route.NextFamily&&Route.Next4==other.Route.Next4&&
                Route.Next6High==other.Route.Next6High&&Route.Next6Low==other.Route.Next6Low&&
                Route.NextScope==other.Route.NextScope;
        }
    }

    internal static bool Allowed(Protocol.Invitation ticket,bool activeVpn,bool consent,out bool local){
        local=activeVpn&&consent&&!ticket.Vpn&&!ticket.Mobile;
        return activeVpn==ticket.Vpn||local;
    }
    // In particular, the shared CGNAT range is never private LAN consent.
    static int PrivatePrefix(IPAddress address){
        byte[] b=address.GetAddressBytes();
        if(b.Length==16)return address.ScopeId==0&&(b[0]&0xfe)==0xfc?7:0;
        if(b[0]==10)return 8;
        if(b[0]==172&&(b[1]&0xf0)==16)return 12;
        return b[0]==192&&b[1]==168?16:0;
    }
    internal static string LanIssue(IPAddress peer,IPAddress source,int prefix,Interfaces.RouteRow route){
        if(peer.Equals(source)||route.Loopback!=0)return "self";
        int min=PrivatePrefix(peer);
        if(min==0)return "excluded";
        if(source==null||source.AddressFamily!=peer.AddressFamily||PrivatePrefix(source)==0)return "nosource";
        if(PrivatePrefix(source)!=min)return "nomatch";
        bool v6=peer.AddressFamily==AddressFamily.InterNetworkV6;
        if(prefix<min||prefix>(v6?127:30))return "nomatch";
        // Windows must already route this exact target on-link. A default,
        // a gateway or a VPN's own private address never proves proximity.
        if(route.Family!=(ushort)peer.AddressFamily||route.NextFamily!=route.Family||
           route.Prefix<prefix||route.Prefix>(v6?128:32)||route.Lifetime==0||
           (v6?(route.Next6High|route.Next6Low)!=0:route.Next4!=0))return "excluded";
        byte[] a=peer.GetAddressBytes(),b=source.GetAddressBytes();
        int host=0,other=0,hostInv=0,otherInv=0;
        for(int i=0;i<a.Length;i++){
            // Mask the host bits, including non-byte-aligned subnet prefixes.
            int mask=255>>Math.Min(8,Math.Max(0,prefix-i*8));
            if(((a[i]^b[i])&~mask)!=0)return "nomatch";
            host|=a[i]&mask;other|=b[i]&mask;
            hostInv|=~a[i]&mask;otherInv|=~b[i]&mask;
        }
        if(host==0||(!v6&&hostInv==0))return "excluded";
        return other==0||(!v6&&otherInv==0)?"nosource":null;
    }

    internal static Path Resolve(Protocol.Invitation ticket,bool consent,out string reason,out string issue,bool directOnly=false){
        var peer=ticket.Address;
        reason=ticket.Vpn?"vpnroute":ticket.Mobile?"cellroute":"unreachable";
        issue=null;
#if FRAMEROOM_DIAL_TEST
        // The isolated interop executable is incapable of a non-loopback dial.
        return peer.Equals(IPAddress.Loopback)?new Path{Source=peer,Index=0,Prefix=8,Adapter="",
            LanWithVpn=false,Route=new Interfaces.RouteRow()}:null;
#else
        try{
            var all=NetworkInterface.GetAllNetworkInterfaces();
            bool local;
            if(!Allowed(ticket,Array.Exists(all,Tunnel),consent,out local)){
                reason=ticket.Vpn?"novpn":"vpn";return null;
            }
            if(local)reason="lanroute";
            bool strict=local||directOnly&&!ticket.Vpn&&!ticket.Mobile;
            if(!new Interfaces.Snapshot().Allows(peer,false)){
                if(local)issue="excluded";else reason="invalid";
                return null;
            }
            if(strict&&PrivatePrefix(peer)==0){issue="excluded";return null;}
            var address=new IPEndPoint(peer,0).Serialize();
            var destination=new byte[28]; // SOCKADDR_INET
            for(int i=0;i<address.Size;i++)destination[i]=address[i];
            uint index;
            if(GetBestInterfaceEx(destination,out index)!=0||index==0){issue="nomatch";return null;}
            Interfaces.RouteRow route;
            var selected=new byte[28];
            if(GetBestRoute2(IntPtr.Zero,index,IntPtr.Zero,destination,0,out route,selected)!=0||
               route.Index!=index){issue="nomatch";return null;}
            if(route.Loopback!=0){issue="self";return null;}
            if(BitConverter.ToUInt16(selected,0)!=(ushort)peer.AddressFamily){issue="nosource";return null;}
            // A LAN invitation cannot send private addresses via a WAN default.
            if(!ticket.Mobile&&!ticket.Vpn&&route.Prefix==0){issue="nomatch";return null;}
            bool v6=peer.AddressFamily==AddressFamily.InterNetworkV6;
            var bytes=new byte[v6?16:4];
            Buffer.BlockCopy(selected,v6?8:4,bytes,0,bytes.Length);
            var source=new IPAddress(bytes);
            if(Interfaces.Kind(source)==null||IPAddress.IsLoopback(source)){issue="nosource";return null;}
            Path result=null;
            foreach(var adapter in all){
                if(adapter.OperationalStatus!=OperationalStatus.Up)continue;
                var properties=adapter.GetIPProperties();
                foreach(var entry in properties.UnicastAddresses){
                    if(entry.Address.Equals(peer)){
                        if(local)issue="self";else reason="invalid";
                        return null;
                    }
                    if(!entry.Address.Equals(source))continue;
                    if(result!=null){issue="ambiguous";return null;}
                    if(entry.DuplicateAddressDetectionState!=DuplicateAddressDetectionState.Preferred||
                       entry.AddressPreferredLifetime<=0||entry.AddressValidLifetime<=0){issue="nosource";return null;}
                    int actual=v6?properties.GetIPv6Properties().Index:properties.GetIPv4Properties().Index;
                    if(actual!=index){issue="ambiguous";return null;}
                    if(Tunnel(adapter)!=ticket.Vpn||strict&&!Interfaces.PhysicalLan(adapter,index)){
                        issue="interface";return null;
                    }
                    int prefix=!ticket.Vpn&&!ticket.Mobile?entry.PrefixLength:0;
                    if(strict){
                        issue=LanIssue(peer,source,prefix,route);
                        if(issue!=null)return null;
                    }
                    result=new Path{Source=source,Index=actual,Adapter=adapter.Id,
                        Prefix=prefix,Route=route,LanWithVpn=local};
                }
            }
            if(result==null)issue="nosource";
            return result;
        }catch(Exception){issue="unknown";return null;}
#endif
    }

    readonly object gate=new object();
    readonly Action<ConnectDial,object,bool> deliver;
    readonly BlockingCollection<string> queue=new BlockingCollection<string>(96);
    readonly ManualResetEventSlim drained=new ManualResetEventSlim();
    internal readonly string Sid;
    volatile bool stopped;
    bool opened,finishing;
    TcpClient client;
    Timer deadline,watch;
    int checking;

    readonly ConnectPaths reverse;
    Path selectedPath;
    bool claimed;
    internal ConnectDial(string sid,Action<ConnectDial,object,bool> post){Sid=sid;deliver=post;}
    internal ConnectDial(ConnectPaths parent):this(parent.Sid,delegate{}){reverse=parent;}
    internal ConnectPaths.Pair ClaimPaths(){
        lock(gate){
            if(reverse!=null||claimed||stopped||!opened)return null;
            claimed=true;
            return new ConnectPaths.Pair(client,this,selectedPath);
        }
    }
    internal static void KeepTunnel(Socket socket,Path path){
        bool v6=socket.AddressFamily==AddressFamily.InterNetworkV6;
        socket.SetSocketOption(v6?SocketOptionLevel.IPv6:SocketOptionLevel.IP,
            (SocketOptionName)31,v6?path.Index:IPAddress.HostToNetworkOrder(path.Index));
    }
    internal void Start(string raw,bool allowLan=false){
        new Thread(()=>Run(raw,allowLan)){IsBackground=true}.Start();
    }
    void Progress(string stage){
        lock(gate)if(!stopped)deliver(this,new {type="progress",sid=Sid,stage=stage},false);
    }
    bool Current(Protocol.Invitation ticket,Path path){
        if(stopped)return false;
        string reason,issue;
        var latest=Resolve(ticket,path.LanWithVpn,out reason,out issue,reverse!=null);
        if(path.Same(latest))return !stopped;
        if(latest==null&&reason=="lanroute")Stop(reason,false,issue);
        else Stop(ticket.Vpn?"vpnchanged":"changed");
        return false;
    }
    void Watch(Protocol.Invitation ticket,Path path){
        if(stopped||Interlocked.Exchange(ref checking,1)!=0)return;
        try{Current(ticket,path);}
        finally{Interlocked.Exchange(ref checking,0);}
    }
    static string SocketReason(SocketError code){
        switch(code){
            case SocketError.AccessDenied:return "denied";
            case SocketError.ConnectionRefused:return "refused";
            case SocketError.TimedOut:return "timeout";
            default:return "unreachable";
        }
    }
    void Run(string raw,bool allowLan){
        bool mismatch=false;
        string failure="io";
        try{
            var ticket=Protocol.Invitation.ParseRemote(raw);
            if(ticket==null){Stop("invalid");return;}
            Progress("binding");
            string denial,issue;
            var path=Resolve(ticket,allowLan,out denial,out issue,reverse!=null);
            if(path==null){Stop(denial,false,issue);return;}
            if(reverse!=null&&!reverse.Matches(ticket.Address,path)){Stop("changed");return;}
            using(var tcp=new TcpClient(ticket.Address.AddressFamily)){
                lock(gate){
                    if(stopped)return;
                    client=tcp;
                    deadline=new Timer(delegate{lock(gate)if(!opened)Stop("timeout");},null,15000,Timeout.Infinite);
                    // A reverse client shares the pair's exact-route watchdog.
                    if(reverse==null)watch=new Timer(delegate{Watch(ticket,path);},null,1500,1500);
                }
                // A VPN connection must stay on the Windows-selected tunnel
                // even when an adapter disappears during the handshake.
                var socket=tcp.Client;
                if(ticket.Vpn&&path.Index!=0)KeepTunnel(socket,path);
                // With consent, leave the local socket entirely up to Windows.
                // Never request another adapter if VPN or firewall policy denies it.
                if(!path.LanWithVpn)socket.Bind(new IPEndPoint(path.Source,0));
                if(!Current(ticket,path))return;
                Progress("tcp");
                var request=tcp.BeginConnect(ticket.Address,ticket.Port,null,null);
                using(var wait=request.AsyncWaitHandle){
                    if(!wait.WaitOne(7000)){Stop("timeout");return;}
                    tcp.EndConnect(request);
                }
                if(!path.Source.Equals(((IPEndPoint)socket.LocalEndPoint).Address)){Stop("changed");return;}
                if(!Current(ticket,path))return;
                tcp.NoDelay=true;
                tcp.SendTimeout=8000;
                socket.SetSocketOption(SocketOptionLevel.Socket,SocketOptionName.KeepAlive,true);
                Progress("tls");
                failure="handshake";
                using(var tls=new SslStream(tcp.GetStream(),false,delegate(object sender,X509Certificate cert,X509Chain chain,SslPolicyErrors errors){
                    mismatch=true;
                    if(cert==null||!Protocol.Equal(Protocol.Pin(cert),ticket.Pin))return false;
                    using(var current=new X509Certificate2(cert)){
                        var now=DateTime.Now;
                        mismatch=now<current.NotBefore||now>current.NotAfter;
                        return !mismatch;
                    }
                })){
                    tls.AuthenticateAsClient("FrameRoom-Mesh",null,SslProtocols.Tls12,false);
                    if(!Current(ticket,path))return;
                    Progress("admission");
                    failure="rejected";
                    Protocol.Write(tls,(ticket.Vpn?"FRM3|":ticket.Mobile?"FRM2|":"FRM1|")+ticket.Secret);
                    ticket.Secret=null;
                    var lines=new Protocol.Lines(tls);
                    if(lines.Read(2)!="OK"){Stop("rejected");return;}
                    if(!Current(ticket,path))return;
                    lock(gate){
                        if(stopped)return;
                        opened=true;
                        selectedPath=path;
                        deadline.Dispose();
                        if(reverse!=null)reverse.Open();
                        else deliver(this,new {type="open",sid=Sid,mode=ticket.Vpn?"V":ticket.Mobile?"M":"L",
                            family=ticket.Address.AddressFamily==AddressFamily.InterNetworkV6?"IPv6":"IPv4",
                            vpnBound=ticket.Vpn,cellularBound=ticket.Mobile,lanWithVpn=path.LanWithVpn},false);
                    }
                    failure="io";
                    new Thread(()=>Write(tls)){IsBackground=true}.Start();
                    try{
                        while(!stopped){
                            var data=lines.Read(Protocol.Limit);
                            if(!Protocol.Packet(data)){Stop("invalid");return;}
                            lock(gate)if(!stopped){
                                if(reverse!=null)reverse.Packet(data);
                                else deliver(this,new {type="data",sid=Sid,data=data},false);
                            }
                        }
                    }finally{if(finishing)drained.Wait(400);}
                }
            }
        }catch(SocketException ex){Stop(SocketReason(ex.SocketErrorCode));}
        catch(EndOfStreamException){Stop(opened?"closed":failure);}
        catch(InvalidDataException){Stop(opened?"invalid":failure);}
        catch(Exception){Stop(mismatch?"pin":failure);}
        finally{Stop("closed");}
    }
    void Write(SslStream tls){
        try{foreach(string data in queue.GetConsumingEnumerable())Protocol.Write(tls,data);}
        catch(Exception){Stop("io");}
        finally{drained.Set();}
    }
    internal void Send(string data){
        lock(gate){
            if(stopped||!opened)return;
            if(!Protocol.Packet(data))Stop("invalid");
            else if(!queue.TryAdd(data))Stop("busy");
        }
    }
    internal void Stop(string reason,bool finish=false,string issue=null){
        lock(gate){
            if(stopped)return;
            finishing=finish&&opened;
            stopped=true;
            if(deadline!=null)deadline.Dispose();
            if(watch!=null)watch.Dispose();
            queue.CompleteAdding();
            if(finishing)ThreadPool.QueueUserWorkItem(delegate{drained.Wait(400);client.Close();});
            else if(client!=null)client.Close();
            if(reverse!=null){reverse.Closed(reason);return;}
            bool vpn=ActiveTunnel();
            if(reason=="lanroute")deliver(this,new {type="closed",sid=Sid,reason=reason,dialVpn=vpn,routeIssue=issue??"unknown"},true);
            else deliver(this,new {type="closed",sid=Sid,reason=reason,dialVpn=vpn},true);
        }
    }
    public void Dispose(){Stop("closed");}
}
