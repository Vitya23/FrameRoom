// Extra paths belong to exactly one admitted TCP pair. The WebView can
// exchange ports and opaque records, never a target address or interface.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;

internal sealed class ConnectPaths : IDisposable {
    internal sealed class Pair {
        internal readonly object Owner;
        internal readonly IPAddress Local,Remote;
        internal readonly ConnectDial.Path Initial;
        internal volatile bool Reserved;
        internal Pair(TcpClient client,object owner,ConnectDial.Path initial){
            Owner=owner;Initial=initial;
            Local=((IPEndPoint)client.Client.LocalEndPoint).Address;
            Remote=((IPEndPoint)client.Client.RemoteEndPoint).Address;
        }
    }
    // Distinguish bounded reliable data from terminal control events at
    // the WebView queue, without inspecting serialized user records.
    internal sealed class Record {
        public string type{get{return "pathPacket";}}
        public string sid{get;private set;}
        public string path{get;private set;}
        public string data{get;private set;}
        internal Record(string id,string route,string value){sid=id;path=route;data=value;}
    }
    sealed class Rate {
        long until;
        int remaining;
        internal bool Take(long now){
            if(now>=until){until=now+1000;remaining=80;}
            if(remaining==0)return false;
            remaining--;return true;
        }
    }
    readonly object gate=new object();
    readonly Action<ConnectPaths,object,bool> post;
    readonly Pair pair;
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Rate incoming=new Rate(),outgoing=new Rate();
    readonly Dictionary<int,long> recent=new Dictionary<int,long>();
    readonly BlockingCollection<byte[]> send=new BlockingCollection<byte[]>(24);
    internal readonly string Sid,Id;
    internal object Owner{get{return pair.Owner;}}
    internal IPAddress Local{get{return pair.Local;}}
    internal IPAddress Remote{get{return pair.Remote;}}
    bool Initiator{get{return pair.Initial!=null;}}

    Protocol.Invitation target;
    ConnectDial.Path route;
    ConnectHost listener;
    ConnectDial caller;
    bool consent,started,ready,disposed,ended,opened,confirmed,udpEnded,primaryGone;
    int udpPort,checking;
    string pending;
    Socket udp;
    Timer watch;

    internal ConnectPaths(string sid,string id,Pair pair,Action<ConnectPaths,object,bool> deliver){
        Sid=sid;Id=id;this.pair=pair;post=deliver;
    }
    static bool ValidPort(int port){return port>=1024&&port<=65535;}
    static bool Key(string value){
        return value!=null&&Regex.IsMatch(value,@"\A[a-f0-9]{64}\z");
    }
    static void Worker(ThreadStart action){new Thread(action){IsBackground=true}.Start();}
    internal void Start(bool allowLan){
        lock(gate){
            if(disposed||started)return;
            started=true;consent=allowLan;
            Worker(Prepare);
        }
    }
    bool Select(){
#if FRAMEROOM_DIAL_TEST
        if(!Local.Equals(IPAddress.Loopback)||!Remote.Equals(IPAddress.Loopback))return false;
        target=new Protocol.Invitation{Address=Remote};
#else
        if(Local.Equals(Remote)||IPAddress.IsLoopback(Local)||IPAddress.IsLoopback(Remote)||
           Local.AddressFamily!=Remote.AddressFamily)return false;
        string kind=Interfaces.Kind(Remote);
        if(kind!="public"&&kind!="lan")return false;
        bool vpn=ConnectDial.ActiveTunnel();
        target=new Protocol.Invitation{Address=Remote,Vpn=vpn,Mobile=!vpn&&kind=="public"};
#endif
        string reason,issue;
        route=ConnectDial.Resolve(target,consent,out reason,out issue,true);
        // A local exception is available only with this device's consent.
        // Resolve independently verifies the OS's physical, on-link route.
        if(route==null&&target.Vpn&&consent&&Interfaces.Kind(Remote)=="lan"){
            target.Vpn=false;
            route=ConnectDial.Resolve(target,consent,out reason,out issue,true);
        }
        return route!=null&&Local.Equals(route.Source)&&(!Initiator||pair.Initial.Same(route));
    }
    internal bool Matches(IPAddress address,ConnectDial.Path path){
        lock(gate)return ready&&!disposed&&!ended&&Remote.Equals(address)&&route.Same(path);
    }
    internal bool Current(){
        lock(gate)if(disposed||!ready||ended&&udpEnded)return false;
        string reason,issue;
        return route.Same(ConnectDial.Resolve(target,consent,out reason,out issue,true));
    }
    void Prepare(){
        try{
            if(!Select()){Fail("unavailable");return;}
            lock(gate){
                if(disposed||primaryGone||ended&&udpEnded)return;
                ready=true;
                watch=new Timer(Check,null,1200,1200);
                if(Initiator&&!ended){
                    listener=new ConnectHost(this);
                    listener.Start(new string[]{Local.ToString()});
                }else Launch();
            }
            lock(gate)if(udpEnded)return;
            OpenUdp();
        }catch(Exception){Fail("unavailable");}
    }
    void Check(object unused){
        if(Interlocked.Exchange(ref checking,1)!=0)return;
        try{
            if(!Current()){Fail("changed");return;}
            if(clock.ElapsedMilliseconds>=20000){
                bool late,noPort;
                lock(gate){late=!confirmed;noPort=udpPort==0;}
                if(late)End("timeout");
                if(noPort)EndUdp("timeout");
            }
        }catch(Exception){Fail("changed");}
        finally{Interlocked.Exchange(ref checking,0);}
    }
    void Idle(){
        if(ended&&udpEnded&&watch!=null){watch.Dispose();watch=null;}
    }
    void Fail(string reason){EndUdp(reason);End(reason);}

    // The primary dialler listens. Its peer can supply one ephemeral port
    // and one certificate/admission pair, never an alternate destination.
    internal void Offer(int port,string pin,string token){
        lock(gate){
            if(disposed||ended)return;
            if(!ValidPort(port)){ThreadPool.QueueUserWorkItem(delegate{End("unavailable");});return;}
            post(this,new {type="pathOffer",sid=Sid,path=Id,port=port,pin=pin,token=token},false);
        }
    }
    internal void Peer(string kind,int port,string pin,string token){
        lock(gate){
            if(disposed||primaryGone||!ValidPort(port))return;
            if(kind=="udp"){
                if(!udpEnded&&udpPort==0)udpPort=port;
            }else if(kind=="reverse"&&!Initiator&&!ended&&pending==null&&caller==null&&Key(pin)&&Key(token)){
                pending=port+"|"+pin+"|"+token;
                Launch();
            }
        }
    }
    void Launch(){
        if(!ready||pending==null||ended||disposed)return;
        string prefix=target.Vpn?"FRM3|":target.Mobile?"FRM2|":"FRM1|";
        caller=new ConnectDial(this);
        caller.Start(prefix+Remote+"|"+pending,consent);
        pending=null;
    }
    internal void Open(){
        lock(gate){
            if(disposed||ended||opened)return;
            opened=true;
            post(this,new {type="pathOpen",sid=Sid,path=Id},false);
        }
    }
    internal void Confirm(){
        ConnectHost server;
        lock(gate){
            if(disposed||primaryGone||ended||!opened||confirmed)return;
            confirmed=true;pair.Reserved=true;
            server=listener;
        }
        // The JS layer has authenticated the new TLS transcript both ways.
        // Burn the one-off admission token. No second client is accepted.
        if(server!=null)server.Rotate(Protocol.Secret());
    }
    internal void Packet(string data){
        lock(gate)if(opened&&!disposed&&!ended)
            post(this,new Record(Sid,Id,data),false);
    }
    internal void Send(string data){
        ConnectHost server;ConnectDial client;
        lock(gate){
            if(disposed||ended||!opened||!Protocol.Packet(data))return;
            server=listener;client=caller;
        }
        if(server!=null)server.Send(data);
        if(client!=null)client.Send(data);
    }
    internal void Closed(string code){
        string reason;
        switch(code){
            case "timeout":case "expired":reason="timeout";break;
            case "bind":case "denied":reason="unavailable";break;
            case "changed":case "vpnchanged":case "lanroute":case "vpnroute":reason="changed";break;
            case "pin":case "invalid":case "rejected":case "handshake":reason="invalid";break;
            case "closed":reason="closed";break;
            default:reason="io";break;
        }
        End(reason);
    }
    internal void End(string reason,bool finish=false){
        ConnectHost server;ConnectDial client;
        lock(gate){
            if(ended)return;
            ended=true;pair.Reserved=false;pending=null;
            server=listener;listener=null;client=caller;caller=null;
            if(!disposed)post(this,new {type="pathDown",sid=Sid,path=Id,kind="reverse",reason=reason},false);
            Idle();
        }
        // Do not enter a child lock while holding the path lock. A child
        // worker may already be posting its final event to us.
        if(server!=null)server.Stop("closed",finish);
        if(client!=null)client.Stop("closed",finish);
    }
    // Ciphertext only. Frames cross the bridge as canonical unpadded
    // base64url, and go over the wire as a single binary UDP datagram.
    static string Encode(byte[] bytes,int length){
        return Convert.ToBase64String(bytes,0,length).TrimEnd('=').Replace('+','-').Replace('/','_');
    }
    internal static byte[] Decode(string data){
        if(data==null||data.Length<43||data.Length>1600||data.Length%4==1||!Protocol.Packet(data))return null;
        try{
            byte[] packet=Convert.FromBase64String(data.Replace('-','+').Replace('_','/')+
                new string('=',(4-data.Length%4)%4));
            return packet.Length>=32&&packet.Length<=1200&&Encode(packet,packet.Length)==data?packet:null;
        }catch(FormatException){return null;}
    }
    void OpenUdp(){
        Socket sock=null;
        try{
            if(!Current()){Fail("changed");return;}
            sock=new Socket(Local.AddressFamily,SocketType.Dgram,ProtocolType.Udp);
            sock.ExclusiveAddressUse=true;
            if(Local.AddressFamily==AddressFamily.InterNetworkV6)sock.DualMode=false;
            if(target.Vpn)ConnectDial.KeepTunnel(sock,route);
            sock.ReceiveBufferSize=32768;sock.SendTimeout=1000;
            sock.Bind(new IPEndPoint(Local,0));
            int port=((IPEndPoint)sock.LocalEndPoint).Port;
            if(!ValidPort(port)){EndUdp("unavailable");return;}
            lock(gate){
                if(udpEnded||disposed)return;
                udp=sock;
                post(this,new {type="pathUdp",sid=Sid,path=Id,port=port},false);
            }
            Worker(()=>Transmit(sock));
            Receive(sock);
        }catch(Exception){EndUdp("unavailable");}
        finally{if(sock!=null)sock.Close();}
    }
    void Receive(Socket sock){
        var buffer=new byte[1201];
        EndPoint sender=new IPEndPoint(Remote,0);
        try{
            for(;;){
                int n;
                try{n=sock.ReceiveFrom(buffer,ref sender);}
                catch(SocketException ex){
                    if(ex.SocketErrorCode==SocketError.MessageSize||ex.SocketErrorCode==SocketError.ConnectionReset)continue;
                    throw;
                }
                var peer=sender as IPEndPoint;
                if(n<32||n>1200||peer==null||!ValidPort(peer.Port)||!Remote.Equals(peer.Address))continue;
                lock(gate){
                    if(udpEnded||disposed)return;
                    long now=clock.ElapsedMilliseconds;
                    if(udpPort==0||!incoming.Take(now))continue;
                    if(!recent.ContainsKey(peer.Port)&&recent.Count>=16){
                        int oldest=0;long first=Int64.MaxValue;
                        foreach(var p in recent)if(p.Value<first){oldest=p.Key;first=p.Value;}
                        recent.Remove(oldest);
                    }
                    recent[peer.Port]=now;
                    post(this,new {type="pathData",sid=Sid,path=Id,port=peer.Port,data=Encode(buffer,n)},true);
                }
            }
        }catch(Exception){EndUdp("io");}
    }
    internal void Udp(string data){
        byte[] bytes=Decode(data);
        if(bytes==null)return;
        lock(gate){
            if(!disposed&&!udpEnded&&udp!=null&&udpPort!=0&&outgoing.Take(clock.ElapsedMilliseconds))
                send.TryAdd(bytes);
        }
    }
    void Transmit(Socket sock){
        try{
            foreach(var data in send.GetConsumingEnumerable()){
                int port;
                lock(gate){if(udpEnded||disposed)return;port=udpPort;}
                sock.SendTo(data,new IPEndPoint(Remote,port));
            }
        }catch(Exception){EndUdp("io");}
    }
    // Changing a destination port requires a recent datagram from that
    // exact port and a separate authentication decision in the WebView.
    internal void Port(int port){
        lock(gate){
            long seen;
            if(!disposed&&!udpEnded&&udpPort!=0&&recent.TryGetValue(port,out seen)&&clock.ElapsedMilliseconds-seen<=8000)
                udpPort=port;
        }
    }
    void EndUdp(string reason){
        lock(gate){
            if(udpEnded)return;
            udpEnded=true;
            send.CompleteAdding();
            if(udp!=null){udp.Close();udp=null;}
            recent.Clear();
            if(!disposed&&reason!=null)post(this,new {type="pathDown",sid=Sid,path=Id,kind="udp",reason=reason},false);
            Idle();
        }
    }
    internal void Drop(string kind){
        if(kind=="udp")EndUdp("closed");
        else if(kind=="reverse")End("closed");
    }
    internal void PrimaryLost(){
        bool keep;
        lock(gate){if(primaryGone)return;primaryGone=true;keep=confirmed;}
        EndUdp(null);
        if(!keep)End("closed");
    }
    internal void Stop(bool finish){
        lock(gate){if(disposed)return;disposed=true;}
        EndUdp(null);End("closed",finish);
    }
    public void Dispose(){Stop(false);}
}
