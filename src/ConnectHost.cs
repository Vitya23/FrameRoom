// A single invitation can contain multiple automatically selected local routes.
// The certificate, admission token, timers and authenticated client are shared
// across those listeners. No device credential or endpoint is saved here.
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using System.Threading;

internal sealed class ConnectHost : IDisposable {
    sealed class Endpoint {
        internal TcpListener Listener;
        internal string Modes;
        internal readonly Queue<long> Failures=new Queue<long>();
        internal bool Limited(long now){
            while(Failures.Count>0&&now-Failures.Peek()>=30000)Failures.Dequeue();
            return Failures.Count>=8;
        }
    }
    sealed class Peer {
        internal TcpClient Client;
        internal readonly BlockingCollection<string> Outgoing=new BlockingCollection<string>(128);
        internal readonly ManualResetEventSlim Drained=new ManualResetEventSlim();
        internal volatile bool Finishing;
        internal ConnectPaths.Pair Paths;
        internal void Close(bool finish=false){
            // A user-initiated exit queues a final "bye" before roomClose.
            // Never block the UI, nor wait for a failing peer indefinitely.
            Finishing=finish;
            Outgoing.CompleteAdding();
            if(!finish){Client.Close();return;}
            ThreadPool.QueueUserWorkItem(delegate{Drained.Wait(400);Client.Close();});
        }
    }
    const int Window=120000;
    readonly object gate=new object();
    readonly List<Endpoint> endpoints=new List<Endpoint>();
    readonly HashSet<TcpClient> pending=new HashSet<TcpClient>();
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Action<ConnectHost,object,bool> deliver;
    internal readonly string Sid;
    string token;
    Peer active;
    ConnectPaths.Pair previous;
    bool confirmed,opened;
    volatile bool stopped;
    Timer expiry;
    long deadline;

    readonly ConnectPaths reverse;
    internal ConnectHost(string sid,Action<ConnectHost,object,bool> post){Sid=sid;deliver=post;}
    internal ConnectHost(ConnectPaths parent):this(parent.Sid,delegate{}){reverse=parent;}
    internal ConnectPaths.Pair ClaimPaths(){
        lock(gate){
            if(reverse!=null||stopped||!confirmed||active==null||active.Paths!=null)return null;
            return active.Paths=new ConnectPaths.Pair(active.Client,active,null);
        }
    }
    static Thread Worker(ThreadStart action){
        var thread=new Thread(action){IsBackground=true};
        thread.Start();
        return thread;
    }
    internal void Start(IList ips){
        if(ips==null||ips.Count==0||ips.Count>5){Stop("invalid");return;}
        var addresses=new List<IPAddress>();
        foreach(object value in ips){
            IPAddress ip;
            if(!Interfaces.Parse(value as string,out ip)||addresses.Contains(ip)){Stop("invalid");return;}
            addresses.Add(ip);
        }
        Worker(()=>Run(addresses));
    }
    // Re-check adapter ownership and capabilities at binding time, never trust
    // client-supplied flags. The local test address is only valid for LAN mode.
    static string Routes(IPAddress ip,ref Interfaces.Snapshot snapshot){
        if(ip.Equals(IPAddress.Loopback))return "L";
        if(snapshot==null)snapshot=new Interfaces.Snapshot();
        if(!snapshot.Allows(ip,true))return "";
        string modes=snapshot.Lan(ip)?"L":"";
        if(snapshot.Mobile(ip))modes+="M";
        if(snapshot.Vpn(ip))modes+="V";
        return modes;
    }
    void Run(List<IPAddress> addresses){
        try{
            // Renewed sessions can outlive the original two-minute invitation.
            // This private key still belongs only to the current open room.
            using(var certificate=Protocol.Certificate(TimeSpan.FromDays(365))){
                var threads=new List<Thread>();
                try{
                    Register(addresses,certificate);
                    if(stopped)return;
                    foreach(var item in endpoints){
                        var ep=item;
                        threads.Add(Worker(()=>Accept(ep,certificate)));
                    }
                }catch(SocketException){Stop("bind");}
                catch(Exception){Stop("io");}
                finally{foreach(var worker in threads)worker.Join();}
            }
        }catch(Exception){Stop("io");}
    }
    void Register(List<IPAddress> addresses,X509Certificate2 certificate){
        Interfaces.Snapshot snapshot=null;
        var parts=new List<string>();
        // Start already rejected malformed entries and duplicates as a batch.
        // Adapter removal and per-address bind errors can happen after selection.
        // Only successfully bound addresses from the request enter the QR.
        foreach(var ip in addresses){
            // The return listener accepts only the already connected peer.
            // Its peer chooses the wire mode according to its own network.
            if(reverse!=null&&!reverse.Local.Equals(ip))continue;
            string modes=reverse==null?Routes(ip,ref snapshot):"LMV";
            if(modes.Length==0)continue;
            lock(gate){
                if(stopped)return;
                TcpListener listener=null;
                try{
                    listener=new TcpListener(ip,0);
                    listener.ExclusiveAddressUse=true;
                    if(ip.AddressFamily==AddressFamily.InterNetworkV6)listener.Server.DualMode=false;
                    listener.Start(4);
                    parts.Add(modes+","+ip+","+((IPEndPoint)listener.LocalEndpoint).Port);
                    endpoints.Add(new Endpoint{Listener=listener,Modes=modes});
                }catch(SocketException){
                    if(listener!=null)listener.Stop();
                }
            }
        }
        lock(gate){
            if(stopped)return;
            if(parts.Count==0){Stop("bind");return;}
            token=Protocol.Secret();
            expiry=new Timer(Expire,null,Timeout.Infinite,Timeout.Infinite);
            Arm();
            if(reverse!=null){
                reverse.Offer(((IPEndPoint)endpoints[0].Listener.LocalEndpoint).Port,Protocol.Pin(certificate),token);
                return;
            }
            deliver(this,new {type="ticket",sid=Sid,skipped=addresses.Count-parts.Count,
                ticket="FRC1|"+Protocol.Pin(certificate)+"|"+token+"|"+String.Join(";",parts)},false);
        }
    }
    void Arm(){
        deadline=clock.ElapsedMilliseconds+Window;
        expiry.Change(Window,Timeout.Infinite);
    }
    void Expire(object unused){
        lock(gate){
            if(stopped||confirmed)return;
            long left=deadline-clock.ElapsedMilliseconds;
            if(left>0)expiry.Change((int)left,Timeout.Infinite);
            else Stop("expired");
        }
    }
    void Accept(Endpoint ep,X509Certificate2 certificate){
        try{
            while(!stopped){
                using(var client=ep.Listener.AcceptTcpClient()){
                    if(reverse!=null){
                        if(!reverse.Remote.Equals(((IPEndPoint)client.Client.RemoteEndPoint).Address))continue;
                        if(!reverse.Current()){Stop("changed");return;}
                    }
                    lock(gate){
                        // Unrelated connections never displace the active channel.
                        if(stopped||active!=null||ep.Limited(clock.ElapsedMilliseconds))continue;
                        // Keep the invitation live, but never let a returning
                        // client displace a confirmed reverse connection.
                        if(previous!=null&&previous.Reserved)continue;
                        previous=null;
                        pending.Add(client);
                        deliver(this,new {type="progress",sid=Sid,stage="incoming"},false);
                    }
                    try{Handshake(ep,client,certificate);}
                    catch(Exception){
                        if(reverse!=null){Stop("invalid");return;}
                        lock(gate){
                            if(!stopped&&active==null&&pending.Contains(client)){
                                ep.Failures.Enqueue(clock.ElapsedMilliseconds);
                                deliver(this,new {type="progress",sid=Sid,stage="failed"},false);
                            }
                        }
                    }finally{lock(gate){pending.Remove(client);}}
                }
            }
        }catch(Exception){if(!stopped)Stop("io");}
    }
    void Handshake(Endpoint ep,TcpClient client,X509Certificate2 certificate){
        client.NoDelay=true;
        client.SendTimeout=8000;
        client.Client.SetSocketOption(SocketOptionLevel.Socket,SocketOptionName.KeepAlive,true);
        using(var watchdog=new Timer(delegate{
            lock(gate){if(pending.Contains(client))client.Close();}
        },null,6000,Timeout.Infinite))
        using(var tls=new SslStream(client.GetStream(),false)){
            tls.AuthenticateAsServer(certificate,false,SslProtocols.Tls12,false);
            lock(gate){
                if(stopped||active!=null||!pending.Contains(client))return;
                deliver(this,new {type="progress",sid=Sid,stage="admission"},false);
            }
            var lines=new Protocol.Lines(tls);
            string hello=lines.Read(69);
            string mode=hello.StartsWith("FRM1|",StringComparison.Ordinal)?"L":
                hello.StartsWith("FRM2|",StringComparison.Ordinal)?"M":
                hello.StartsWith("FRM3|",StringComparison.Ordinal)?"V":null;
            var peer=new Peer{Client=client};
            lock(gate){
                if(stopped||active!=null||!pending.Contains(client))return;
                if(!confirmed&&clock.ElapsedMilliseconds>=deadline){Stop("expired");return;}
                if(mode==null||!ep.Modes.Contains(mode)||!Protocol.Equal(hello.Substring(5),token))throw new InvalidDataException();
                pending.Remove(client);
                foreach(var other in pending)other.Close();
                pending.Clear();
                active=peer;
                if(reverse!=null)ep.Listener.Stop();
            }
            try{
                Protocol.Write(tls,"OK");
                lock(gate){
                    if(stopped||active!=peer)return;
                    if(!opened){opened=true;Arm();}
                    ep.Failures.Clear();
                    string family=client.Client.AddressFamily==AddressFamily.InterNetworkV6?"IPv6":"IPv4";
                    if(reverse!=null)reverse.Open();
                    else deliver(this,new {type="open",sid=Sid,mode=mode,family=family},false);
                }
                Worker(()=>Write(peer,tls));
                while(!stopped){
                    string data=lines.Read(Protocol.Limit);
                    if(!Protocol.Packet(data))throw new InvalidDataException();
                    lock(gate){
                        if(stopped||active!=peer)return;
                        if(reverse!=null)reverse.Packet(data);
                        else deliver(this,new {type="data",sid=Sid,data=data},false);
                    }
                }
            }catch(EndOfStreamException){Lost(peer,"closed");}
            catch(InvalidDataException){Lost(peer,"invalid");}
            catch(Exception){Lost(peer,"io");}
            finally{if(peer.Finishing)peer.Drained.Wait(400);}
        }
    }
    void Write(Peer peer,SslStream stream){
        try{foreach(string data in peer.Outgoing.GetConsumingEnumerable())Protocol.Write(stream,data);}
        catch(Exception){Lost(peer,"io");}
        finally{peer.Drained.Set();}
    }
    void Lost(Peer peer,string reason){
        lock(gate){
            if(stopped||peer==null||active!=peer)return;
            previous=peer.Paths;
            active=null;
            peer.Close();
            if(reverse!=null)Stop(reason);
            else deliver(this,new {type="lost",sid=Sid,reason=reason},false);
        }
    }
    // A new TCP session always means a new transfer scope, even when a
    // verified room reconnects with the original sid.
    internal object ConfirmedPeer{get{lock(gate){return !stopped&&confirmed?active:null;}}}
    internal void Send(string data){
        lock(gate){
            if(stopped||active==null)return;
            if(!Protocol.Packet(data))Lost(active,"invalid");
            else if(!active.Outgoing.TryAdd(data))Lost(active,"busy");
        }
    }
    internal void Rotate(string next){
        lock(gate){
            if(stopped||active==null)return;
            if(!confirmed&&clock.ElapsedMilliseconds>=deadline){Stop("expired");return;}
            if(!opened||next==null||!Regex.IsMatch(next,@"\A[a-f0-9]{64}\z")||Protocol.Equal(next,token)){
                Stop("invalid");return;
            }
            token=next;
            confirmed=true;
            expiry.Change(Timeout.Infinite,Timeout.Infinite);
            deliver(this,new {type="rotated",sid=Sid},false);
        }
    }
    internal void Drop(){lock(gate){Lost(active,"closed");}}
    internal void Stop(string reason,bool finish=false){
        lock(gate){
            if(stopped)return;
            stopped=true;
            if(expiry!=null)expiry.Dispose();
            token=null;previous=null;
            foreach(var ep in endpoints)ep.Listener.Stop();
            foreach(var client in pending)client.Close();
            pending.Clear();
            if(active!=null){active.Close(finish);active=null;}
            if(reverse!=null)reverse.Closed(reason);
            else deliver(this,new {type="closed",sid=Sid,reason=reason},true);
        }
    }
    public void Dispose(){Stop("closed");}
}

// Optional self-test. Bind loopback only, never an address selected for a
// public invitation. No room credentials, network configuration or peers.
internal static class MeshLocalProbe {
    internal static string Check(IPAddress address){
        if(!IPAddress.Loopback.Equals(address)&&!IPAddress.IPv6Loopback.Equals(address))return "invalid";
        string step="listen";
        TcpListener listener=null;
        try{
            listener=new TcpListener(address,0);
            listener.ExclusiveAddressUse=true;
            if(address.AddressFamily==AddressFamily.InterNetworkV6)listener.Server.DualMode=false;
            listener.Start(1);
            step="connect";
            using(var client=new TcpClient(address.AddressFamily)){
                var remote=(IPEndPoint)listener.LocalEndpoint;
                var request=client.BeginConnect(address,remote.Port,null,null);
                using(var wait=request.AsyncWaitHandle){
                    if(!wait.WaitOne(1200))return "timeout";
                    client.EndConnect(request);
                }
                step="accept";
                if(!listener.Pending())return "timeout";
                using(var peer=listener.AcceptTcpClient()){
                    return peer.Client.RemoteEndPoint.Equals(client.Client.LocalEndPoint)?"ok":"error";
                }
            }
        }catch(SocketException error){
            return error.SocketErrorCode==SocketError.AccessDenied?step+"Denied":"error";
        }catch(Exception){return "error";}
        finally{if(listener!=null)listener.Stop();}
    }
}
