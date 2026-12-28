// Standalone direct UDP. Only numeric invitations and recently observed
// socket/remote tuples can become destinations. There is no native reply.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;

internal sealed class ConnectMeet : IDisposable {
    const int Lease=8000,Window=240000;
    sealed class Rate {
        int count;
        long until;
        internal bool Take(long now,int max){
            if(now>=until){until=now+1000;count=0;}
            if(count>=max)return false;
            count++;return true;
        }
    }
    sealed class Lane {
        internal IPAddress Address;
        internal string Modes,Adapter;
        internal int Index;
        internal Socket Socket;
        internal volatile bool Closed;
        internal bool RepliesOnly;
        // The gate protects this set. Only the five registered routes can add
        // an address, after a successful datagram on this particular socket.
        internal readonly HashSet<IPAddress> Contacted=new HashSet<IPAddress>();
        internal void Close(){Closed=true;Socket.Close();}
        internal bool Allows(ConnectDial.Path path){
            return !Closed&&path!=null&&Address.Equals(path.Source)&&Index==path.Index&&Adapter==path.Adapter;
        }
    }
    sealed class Target {
        internal Lane Lane;
        internal IPEndPoint Peer;
        internal Protocol.Invitation Ticket;
        internal ConnectDial.Path Path;
        internal readonly Rate Rate=new Rate();
        internal long Checked,Seen;
        internal int Id;
        internal bool Matches(Lane lane,IPEndPoint peer){return Lane==lane&&Peer.Equals(peer);}
    }
    readonly object gate=new object();
    readonly BlockingCollection<Action> jobs=new BlockingCollection<Action>(96);
    readonly Action<ConnectMeet,object,bool> post;
    readonly Predicate<IPEndPoint> only;
    readonly List<Lane> lanes=new List<Lane>();
    readonly List<Target> sources=new List<Target>();
    readonly Target[] routes=new Target[5];
    readonly bool[] registered=new bool[5];
    readonly Protocol.Invitation[] pending=new Protocol.Invitation[5];
    RouteWatch watch;
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Rate rx=new Rate(),tx=new Rate(),unknown=new Rate();
    readonly int ttl,window;
    internal readonly string Sid;
    int sequence;
    bool started,consent,vpn,onlyOutgoing,resume,confirmQueued;
    volatile bool closing;
    Timer drain;
    volatile bool stopped;
    volatile Target pinned;
    Target selected;

    internal ConnectMeet(string sid,Action<ConnectMeet,object,bool> deliver,Predicate<IPEndPoint> restrict=null){
        Sid=sid;post=deliver;ttl=Lease;window=Window;only=restrict;
    }
#if FRAMEROOM_DIAL_TEST
    internal ConnectMeet(string sid,Action<ConnectMeet,object,bool> deliver,int lease,int timeout):this(sid,deliver){
        ttl=lease;window=timeout;
    }
    internal Func<bool> RouteReady {get;set;}
#endif
    // Windows may change the effective route without changing any address.
    // Keep the native callback rooted, and never touch a socket, the worker
    // queue, or a session from the IP Helper thread.
    internal sealed class RouteWatch : IDisposable {
        delegate void Changed(IntPtr context,IntPtr row,int kind);
        static int revision;
        static readonly Changed changed=delegate{Interlocked.Increment(ref revision);};
        long earliest,refresh;
        int observed;
#if FRAMEROOM_DIAL_TEST
        internal static void Signal(){changed(IntPtr.Zero,IntPtr.Zero,0);}
#else
        IntPtr handle;
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("iphlpapi.dll")]
        static extern uint NotifyRouteChange2(ushort family,Changed callback,IntPtr context,byte initial,out IntPtr handle);
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        [DllImport("iphlpapi.dll")]
        static extern uint CancelMibChangeNotify2(IntPtr handle);
#endif
        internal RouteWatch(long now){
            earliest=now+750;
#if !FRAMEROOM_DIAL_TEST
            try{
                if(NotifyRouteChange2(0,changed,IntPtr.Zero,0,out handle)!=0)handle=IntPtr.Zero;
            }catch(EntryPointNotFoundException){}
#endif
        }
        internal bool Due(long now){
            if(now<earliest)return false;
            int current=Volatile.Read(ref revision);
            // One catch-up for registration races, then coalesce bursts.
            // The slow fallback also covers late address readiness.
            if(current==observed&&now<refresh)return false;
            observed=current;earliest=now+1800;refresh=now+30000;
            return true;
        }
        public void Dispose(){
#if !FRAMEROOM_DIAL_TEST
            if(handle!=IntPtr.Zero){CancelMibChangeNotify2(handle);handle=IntPtr.Zero;}
#endif
        }
    }
    static void Worker(ThreadStart action){new Thread(action){IsBackground=true}.Start();}
    static bool Permitted(IPAddress address){
#if FRAMEROOM_DIAL_TEST
        return address.Equals(IPAddress.Loopback);
#else
        string kind=Interfaces.Kind(address);
        return kind=="lan"||kind=="public";
#endif
    }
    static bool Tunnel(){
#if FRAMEROOM_DIAL_TEST
        return false;
#else
        return ConnectDial.ActiveTunnel();
#endif
    }
    // Shared by recovery and the first FRU2 dial. An exact OS route can
    // use an unadvertised physical source behind NAT or without a default
    // gateway. "M" alone never appears in the offer and grants no LAN access.
    internal static string ResumeMode(bool vpn,bool tunnel,bool physical,string kind,bool mobile,bool outgoing){
        if(kind!="lan"&&kind!="public")return null;
        if(tunnel)return vpn?"V":null;
        if(vpn||!physical)return null;
        if(kind=="public"&&mobile)return "MV";
        return outgoing?"M":null;
    }
    internal static bool Supplement(bool empty,bool vpn,Protocol.Invitation ticket){
        // A bounded offer need not include the source chosen for this peer.
        // A missing VPN source can only be replaced by another tunnel source.
        if(ticket.Vpn)return vpn;
        if(ticket.Mobile)return !vpn;
        return empty;
    }
    internal static bool SenderAllowed(bool repliesOnly,string modes,HashSet<IPAddress> contacted,IPAddress peer){
        // A published LAN socket may also be Windows' NAT source. Public
        // packets on it are replies only. A NAT can change the reply port.
        return (!repliesOnly&&(modes!="LV"||Interfaces.Kind(peer)!="public"))||contacted.Contains(peer);
    }
    internal static bool ResumePeer(Protocol.Invitation ticket){
        return ticket!=null&&ticket.Port==Interfaces.ResumePort&&(ticket.Mobile||ticket.Vpn);
    }
    Lane Local(IPAddress ip,Interfaces.Snapshot snapshot,bool outgoing=false){
#if FRAMEROOM_DIAL_TEST
        if(!Permitted(ip))return null;
        return new Lane{Address=ip,Modes=resume?"MV":"L",Index=0,Adapter=""};
#else
        if(!Permitted(ip)||!snapshot.Vpn(ip))return null;
        bool v6=ip.AddressFamily==AddressFamily.InterNetworkV6;
        foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces()){
            if(adapter.OperationalStatus!=OperationalStatus.Up)continue;
            var props=adapter.GetIPProperties();
            foreach(var entry in props.UnicastAddresses){
                if(!entry.Address.Equals(ip))continue;
                if(entry.DuplicateAddressDetectionState!=DuplicateAddressDetectionState.Preferred||
                   entry.AddressPreferredLifetime<=0||entry.AddressValidLifetime<=0)return null;
                int index=v6?props.GetIPv6Properties().Index:props.GetIPv4Properties().Index;
                if(index<=0)return null;
                string modes;
                bool tunnel=Interfaces.Tunnel(adapter.NetworkInterfaceType,adapter.Description);
                if(resume||outgoing){
                    modes=ResumeMode(vpn,tunnel,!tunnel&&Interfaces.PhysicalLan(adapter,(uint)index),
                        Interfaces.Kind(ip),snapshot.Mobile(ip),outgoing);
                    if(modes==null)return null;
                }else if(tunnel){
                    if(!vpn)return null;
                    modes="V";
                }else{
                    if(!Interfaces.PhysicalLan(adapter,(uint)index))return null;
                    bool lan=snapshot.Lan(ip)&&(v6||ip.GetAddressBytes()[0]!=100);
                    if(lan&&(!vpn||consent))modes="LV";
                    else if(!vpn&&snapshot.Mobile(ip))modes="MV";
                    else return null;
                }
                return new Lane{Address=ip,Index=index,Adapter=adapter.Id,Modes=modes};
            }
        }
        return null;
#endif
    }

    internal void Start(IList ips,bool allowLan,bool resume=false){
        lock(gate){
            if(started||stopped)return;
            started=true;
#if !FRAMEROOM_MESH_ONLY && !FRAMEROOM_HYBRID
            if(resume){Stop("invalid");return;}
#endif
            this.resume=resume;
            consent=allowLan&&!resume;
            if(ips==null||ips.Count>5){Stop("invalid");return;}
            var addresses=new List<IPAddress>();
            foreach(var item in ips){
                IPAddress ip;
                if(!Interfaces.Parse(item as string,out ip)||!Permitted(ip)||addresses.Contains(ip)){
                    Stop("invalid");return;
                }
                addresses.Add(ip);
            }
            onlyOutgoing=addresses.Count==0;
            Worker(()=>Run(addresses));
        }
    }
    Lane Bind(Lane lane){
        if(lane==null||stopped||lanes.Count>=10)return null; // Five advertised, at most five OS-selected sources.
        Socket socket=null;
        try{
            bool v6=lane.Address.AddressFamily==AddressFamily.InterNetworkV6;
            socket=new Socket(lane.Address.AddressFamily,SocketType.Dgram,ProtocolType.Udp);
            socket.ExclusiveAddressUse=true;
            if(v6)socket.DualMode=false;
            if(lane.Modes=="V")ConnectDial.KeepTunnel(socket,new ConnectDial.Path{Index=lane.Index});
            socket.SetSocketOption(v6?SocketOptionLevel.IPv6:SocketOptionLevel.IP,SocketOptionName.PacketInformation,true);
            socket.ReceiveBufferSize=32768;socket.SendTimeout=800;
            socket.Bind(new IPEndPoint(lane.Address,resume?Interfaces.ResumePort:0));
            var local=(IPEndPoint)socket.LocalEndPoint;
            if(!local.Address.Equals(lane.Address)||local.Port<1024||resume&&local.Port!=Interfaces.ResumePort){
                if(resume)Stop("bind");
                return null;
            }
            lock(gate){
                if(stopped)return null;
                lane.Socket=socket;socket=null;
                lanes.Add(lane);
                Worker(()=>Receive(lane));
                return lane;
            }
        }catch(SocketException){if(resume)Stop("bind");return null;}
        finally{if(socket!=null)socket.Close();}
    }
    void Run(List<IPAddress> addresses){
        try{
            var seed=new byte[4];using(var rng=RandomNumberGenerator.Create())rng.GetBytes(seed);
            sequence=BitConverter.ToInt32(seed,0)&Int32.MaxValue;
            vpn=Tunnel();
            var snapshot=new Interfaces.Snapshot();
            var list=new List<string>();
            foreach(var ip in addresses){
                var lane=Bind(Local(ip,snapshot));
                if(stopped)return;
                if(lane!=null)list.Add(lane.Modes+","+ip+","+((IPEndPoint)lane.Socket.LocalEndPoint).Port);
            }
            Emit(new {type="meetReady",sid=Sid,list=String.Join(";",list)});
            long check=0;
            while(!stopped){
                long now=clock.ElapsedMilliseconds;
                if(pinned==null&&now>=window){Stop("expired");return;}
                if(now>=check){
                    check=now+1000;
                    if(!Current()){Stop("changed");return;}
                    Prune(now);
                    if(watch!=null&&watch.Due(now))RecheckRoutes();
                }
                Action action;
                if(jobs.TryTake(out action,150)&&!stopped)action();
            }
        }catch(Exception){Stop("io");}
        finally{
            EndWatch();
            sources.Clear();Array.Clear(routes,0,routes.Length);
            selected=null;pinned=null;
            Action unused;while(jobs.TryTake(out unused)){}
        }
    }
    bool Current(){
        if(vpn!=Tunnel())return false;
        var snapshot=new Interfaces.Snapshot();
        foreach(var lane in lanes){
            if(lane.Closed)continue;
            var now=Local(lane.Address,snapshot,lane.Modes=="M");
            if(now==null||lane.Index!=now.Index||lane.Adapter!=now.Adapter||lane.Modes!=now.Modes)return false;
        }
        return selected==null||Check(selected,true);
    }
    bool Check(Target target,bool force){
        long now=clock.ElapsedMilliseconds;
        if(target.Lane.Closed)return false;
        if(!force&&now-target.Checked<750)return true;
        string reason,issue;
        var actual=ConnectDial.Resolve(target.Ticket,consent,out reason,out issue,true);
        if(!target.Lane.Allows(actual)||!target.Path.Same(actual))return false;
        target.Checked=now;return true;
    }
    void Emit(object value){lock(gate)if(!stopped&&!closing)post(this,value,false);}
    void Enqueue(Action action,bool data){
        lock(gate){
            if(stopped||closing||data&&jobs.Count>=64)return;
            if(!jobs.TryAdd(action)&&!data)Stop("busy");
        }
    }
    internal void Peer(int route,string raw){
        lock(gate){
            if(stopped||pinned!=null||route<0||route>=5||registered[route])return;
            registered[route]=true;
            var ticket=Protocol.Invitation.ParseRemote(raw);
            if(ticket!=null){ticket.Pin=null;ticket.Secret=null;}
            Enqueue(()=>Register(route,ticket),false);
        }
    }
    internal static bool Retryable(bool vpn,Protocol.Invitation ticket,string reason,string issue){
        if(vpn?!ticket.Vpn||reason!="vpnroute":!ticket.Mobile||reason!="cellroute")return false;
        return issue=="nomatch"||issue=="nosource"||issue=="interface"||issue=="ambiguous";
    }
    void EndWatch(){
        if(watch==null)return;
        watch.Dispose();watch=null;
        Array.Clear(pending,0,pending.Length);
    }
    void RecheckRoutes(){
        for(int i=0;i<pending.Length;i++){
            if(stopped||closing||selected!=null)return;
            var ticket=pending[i];
            if(ticket==null)continue;
            pending[i]=null;
            Register(i,ticket,true);
        }
        if(!Array.Exists(pending,t=>t!=null))EndWatch();
    }
    void Register(int route,Protocol.Invitation ticket,bool retry=false){
        if(pinned!=null||stopped||closing)return;
        string reason="invalid",issue="excluded";
        if(ticket!=null&&ticket.Port>=1024&&Permitted(ticket.Address)&&(!resume||ResumePeer(ticket))&&
           (only==null||only(new IPEndPoint(ticket.Address,ticket.Port)))){
            var path=ConnectDial.Resolve(ticket,consent,out reason,out issue,true);
#if FRAMEROOM_DIAL_TEST
            if(path!=null&&RouteReady!=null&&!RouteReady()){path=null;issue="interface";}
#endif
            if(path==null&&selected==null&&Retryable(vpn,ticket,reason,issue)){
                // Only the validated numeric ticket without secrets survives.
                // A retry can announce success once, never send a datagram.
                pending[route]=ticket;
                if(watch==null)watch=new RouteWatch(clock.ElapsedMilliseconds);
            }
            if(path!=null){
                var remote=new IPEndPoint(ticket.Address,ticket.Port);
                var lane=lanes.Find(l=>l.Allows(path));
                if(lane==null&&Supplement(onlyOutgoing,vpn,ticket)){
                    var local=Local(path.Source,new Interfaces.Snapshot(),ticket.Mobile);
                    if(local!=null&&local.Allows(path)){
                        local.RepliesOnly=true;
                        lane=Bind(local);
                    }
                }
                if(lane!=null&&lane.Allows(path)&&!remote.Equals(lane.Socket.LocalEndPoint)){
                    routes[route]=new Target{Lane=lane,Peer=remote,Ticket=ticket,Path=path};
                    Emit(new {type="meetRoute",sid=Sid,route=route,ok=true});return;
                }
                reason="bind";issue="interface";
            }
        }
        if(!retry)Emit(new {type="meetRoute",sid=Sid,route=route,ok=false,reason=reason,issue=issue??"unknown"});
    }
    // PacketInformation verifies the receiving interface and destination in
    // addition to the exact local bind. Nothing from a probe is auto-echoed.
    void Receive(Lane lane){
        var bytes=new byte[1201];
        EndPoint sender=new IPEndPoint(lane.Address,0);
        try{
            while(!stopped&&!lane.Closed){
                int size;IPPacketInformation info;
                var flags=SocketFlags.None;
                try{size=lane.Socket.ReceiveMessageFrom(bytes,0,bytes.Length,ref flags,ref sender,out info);}
                catch(SocketException ex){
                    if(ex.SocketErrorCode==SocketError.ConnectionReset||ex.SocketErrorCode==SocketError.MessageSize)continue;
                    throw;
                }
                var source=sender as IPEndPoint;
                if(flags!=SocketFlags.None||size<32||size>1200||source==null||source.Port<1024||
                   !lane.Address.Equals(info.Address)||lane.Index!=0&&info.Interface!=lane.Index||
                   source.Equals(lane.Socket.LocalEndPoint)||!Permitted(source.Address)||only!=null&&!only(source))continue;
                lock(gate){
                    if(stopped||closing||lane.Closed)return;
                    var connection=pinned;
                    if(connection!=null){
                        if(!connection.Matches(lane,source))continue;
                    }else if(!SenderAllowed(lane.RepliesOnly,lane.Modes,lane.Contacted,source.Address))continue;
                    long now=clock.ElapsedMilliseconds;
                    if(jobs.Count>=64||!rx.Take(now,connection==null?40:100))continue;
                    var endpoint=new IPEndPoint(source.Address,source.Port);
                    var data=Convert.ToBase64String(bytes,0,size).TrimEnd('=').Replace('+','-').Replace('/','_');
                    Enqueue(()=>Incoming(lane,endpoint,data,now),true);
                }
            }
        }catch(Exception){if(!stopped&&!lane.Closed)Stop("io");}
    }
    void Prune(long now){sources.RemoveAll(s=>s!=selected&&now-s.Seen>ttl);}
    Target Identify(Lane lane,IPEndPoint peer,long now){
        if(pinned!=null)return pinned.Matches(lane,peer)?pinned:null;
        Prune(now);
        var entry=sources.Find(s=>s.Matches(lane,peer));
        if(entry!=null)return entry;
        if(sources.Count>=16||!unknown.Take(now,8))return null;
        string kind=Interfaces.Kind(peer.Address);
        bool tunnel=lane.Modes=="V";
#if FRAMEROOM_DIAL_TEST
        if(resume&&peer.Address.Equals(IPAddress.Loopback))kind="public";
#endif
        if(resume&&!tunnel&&kind!="public")return null;
        var ticket=new Protocol.Invitation{Address=peer.Address,Port=peer.Port,Vpn=tunnel,Mobile=!tunnel&&kind=="public"};
        string reason,issue;
        var path=ConnectDial.Resolve(ticket,consent,out reason,out issue,true);
        if(!lane.Allows(path))return null;
        sequence=sequence==Int32.MaxValue?1:sequence+1;
        entry=new Target{Id=sequence,Lane=lane,Peer=peer,Ticket=ticket,Path=path,Checked=now};
        sources.Add(entry);
        return entry;
    }
    void Incoming(Lane lane,IPEndPoint peer,string data,long at){
        if(lane.Closed||clock.ElapsedMilliseconds-at>ttl)return;
        var target=Identify(lane,peer,at);
        if(target==null)return;
        if(!Check(target,false)){
            if(target==selected)Stop("changed");
            else sources.Remove(target);
            return;
        }
        target.Seen=at;
        Emit(new {type="meetData",sid=Sid,from=target.Id,data=data,
            family=peer.AddressFamily==AddressFamily.InterNetworkV6?"IPv6":"IPv4",
            mode=target.Ticket.Vpn?"V":target.Ticket.Mobile?"M":"L"});
    }
    internal void Use(int from){
        Enqueue(delegate{
            var item=sources.Find(t=>t.Id==from);
            bool ok=item!=null&&(pinned==null?clock.ElapsedMilliseconds-item.Seen<=ttl:pinned==item)&&Check(item,true);
            if(ok){selected=item;EndWatch();}
            Emit(new {type="meetUse",sid=Sid,from=from,ok=ok});
        },false);
    }
    internal void Confirm(){
        lock(gate){
            if(stopped||closing||confirmQueued)return;
            confirmQueued=true;
            Enqueue(Pin,false);
        }
    }
    void Pin(){
        if(selected==null){Stop("invalid");return;}
        if(!Check(selected,true)){Stop("changed");return;}
        pinned=selected;
        foreach(var lane in lanes)if(lane!=selected.Lane)lane.Close();
        Array.Clear(routes,0,routes.Length);
        sources.Clear();sources.Add(selected);
    }
    internal void Send(int route,string data){
        if(route< -1||route>=5||stopped)return;
        byte[] packet=ConnectPaths.Decode(data);
        if(packet==null)return;
        Enqueue(delegate{
            if(closing&&pinned==null)return;
            var target=route<0?selected:routes[route];
            if(target==null||pinned!=null&&target!=pinned||only!=null&&!only(target.Peer))return;
            long now=clock.ElapsedMilliseconds;
            if(!target.Rate.Take(now,pinned!=null?100:route<0?20:4)||!tx.Take(now,pinned==null?20:100))return;
            if(!Check(target,pinned==null||closing)){Stop("changed");return;}
            if(stopped)return;
            try{
                target.Lane.Socket.SendTo(packet,target.Peer);
                if(route>=0)lock(gate)target.Lane.Contacted.Add(target.Peer.Address);
            }
            catch(SocketException ex){
                if(ex.SocketErrorCode==SocketError.AccessDenied)Stop("denied");
                else if(ex.SocketErrorCode!=SocketError.ConnectionReset&&ex.SocketErrorCode!=SocketError.WouldBlock)Stop("io");
            }
        },true);
    }
    // A verified user exit can queue a final encrypted bye. Keep its
    // existing destination only, never wait on the WebView thread.
    internal void Finish(){
        lock(gate){
            if(stopped||closing)return;
            // Confirm, send and stop can arrive in one WebView callback.
            // Drain only frames following a successful Pin on this queue.
            if(!confirmQueued){Stop("closed");return;}
            closing=true;
            drain=new Timer(delegate{Stop("closed");},null,150,Timeout.Infinite);
            if(!jobs.TryAdd(delegate{Stop("closed");}))Stop("closed");
        }
    }
    internal void Stop(string reason){
        lock(gate){
            if(stopped)return;
            stopped=true;jobs.CompleteAdding();
            if(drain!=null)drain.Dispose();
            foreach(var lane in lanes)lane.Close();
            post(this,new {type="meetClosed",sid=Sid,reason=reason},true);
        }
    }
    public void Dispose(){Stop("closed");}
}
