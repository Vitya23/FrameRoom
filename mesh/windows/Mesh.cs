using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Diagnostics;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using System.Threading;

// Commands and deferred event delivery run on the owner thread. Each connection
// has its own reader and bounded writer. A SID never travels over the socket.
internal sealed class Mesh : IDisposable {
    readonly Dictionary<string,Session> sessions=new Dictionary<string,Session>();
    readonly Action<Func<object>> enqueue;
    bool stopped;
    internal Mesh(Action<Func<object>> post){enqueue=post;}
    internal static string Field(Dictionary<string,object> message,string key){
        object value;
        return message.TryGetValue(key,out value)?value as string:null;
    }
    static bool Flag(Dictionary<string,object> message,string key,out bool enabled){
        object value;
        enabled=false;
        if(!message.TryGetValue(key,out value))return true;
        if(!(value is bool))return false;
        enabled=(bool)value;
        return true;
    }
    void Error(string sid,string reason){
        enqueue(()=>stopped||sessions.ContainsKey(sid)?null:new {type="closed",sid=sid,reason=reason});
    }
    internal void Command(Dictionary<string,object> message){
        if(stopped)return;
        string op=Field(message,"op"),sid=Field(message,"sid");
        if(op=="init"){
            object info=new Interfaces.Snapshot().Info();
            enqueue(()=>stopped?null:info);
            return;
        }
        if(sid==null||!Regex.IsMatch(sid,@"\A[0-9a-f]{8,32}\z")){Error("","invalid");return;}
        Session active;
        bool exists=sessions.TryGetValue(sid,out active);
        if(op=="close"){
            if(exists){sessions.Remove(sid);active.Stop("closed");Error(sid,"closed");}
        }else if(op=="send"){
            if(exists)active.Send(Field(message,"data"));
            else Error(sid,"closed");
        }else if(op=="listen"||op=="join"){
            if(exists)return;
            if(sessions.Count>=5){Error(sid,"busy");return;}
            var link=new Session(this,sid);
            sessions.Add(sid,link);
            if(op=="listen"){
                bool mobile,vpn;
                if(!Flag(message,"mobile",out mobile)||!Flag(message,"vpn",out vpn)||(mobile&&vpn)){
                    link.Stop("invalid");return;
                }
                link.Listen(Field(message,"ip"),mobile,vpn);
            }
            else link.Join(Field(message,"ticket"));
        }else if(!exists)Error(sid,"invalid");
    }
    internal void Post(Session link,object value,bool last){
        enqueue(delegate{
            Session current;
            if(stopped||!sessions.TryGetValue(link.Sid,out current)||current!=link)return null;
            if(last)sessions.Remove(link.Sid);
            else link.Received();
            return value;
        });
    }
    public void Dispose(){
        if(stopped)return;
        stopped=true;
        foreach(Session link in sessions.Values)link.Stop("closed");
        sessions.Clear();
    }
}

internal sealed class Session {
    internal readonly string Sid;
    readonly Mesh owner;
    readonly object gate=new object();
    readonly BlockingCollection<string> outgoing=new BlockingCollection<string>(96);
    TcpListener listener;
    TcpClient peer;
    Timer expiry;
    bool open;
    volatile bool stopped;
    int queued;
    internal Session(Mesh hub,string sid){owner=hub;Sid=sid;}
    static void Run(ThreadStart action){
        var t=new Thread(action){IsBackground=true};
        t.Start();
    }
    internal void Received(){Interlocked.Decrement(ref queued);}
    void Emit(object value){
        lock(gate){
            if(stopped)return;
            if(Interlocked.Increment(ref queued)>160){Stop("busy");return;}
            owner.Post(this,value,false);
        }
    }
    internal void Stop(string reason){
        lock(gate){
            if(stopped)return;
            stopped=true;
            if(expiry!=null)expiry.Dispose();
            outgoing.CompleteAdding();
            if(listener!=null)listener.Stop();
            if(peer!=null)peer.Close();
            owner.Post(this,new {type="closed",sid=Sid,reason=reason},true);
        }
    }
    internal void Send(string data){
        lock(gate){
            if(stopped)return;
            if(!open||!Protocol.Packet(data)){Stop("invalid");return;}
            if(!outgoing.TryAdd(data))Stop("busy");
        }
    }
    static void Configure(TcpClient client){
        client.NoDelay=true;
        client.SendTimeout=8000;
        client.Client.SetSocketOption(SocketOptionLevel.Socket,SocketOptionName.KeepAlive,true);
    }
    void Serve(SslStream tls,Protocol.Lines lines){
        // Only the address already authenticated by the TLS handshake is eligible for ICE.
        var remote=((IPEndPoint)peer.Client.RemoteEndPoint).Address;
        Emit(new {type="open",sid=Sid,peerIp=remote.ToString()});
        Run(delegate{
            try{foreach(var record in outgoing.GetConsumingEnumerable())Protocol.Write(tls,record);}
            catch(Exception){Stop("io");}
        });
        try{
            while(!stopped){
                var data=lines.Read(Protocol.Limit);
                if(!Protocol.Packet(data)){Stop("invalid");return;}
                Emit(new {type="data",sid=Sid,data=data});
            }
        }catch(EndOfStreamException){Stop("closed");}
        catch(InvalidDataException){Stop("invalid");}
        catch(Exception){Stop("io");}
    }
    void Expire(object reason){
        lock(gate){if(!open)Stop((string)reason);}
    }
    internal void Listen(string raw,bool mobile,bool vpn=false){
        Run(delegate{
            try{
                IPAddress address;
                if(!Interfaces.Parse(raw,out address)||(mobile&&vpn)){Stop("invalid");return;}
                bool allowed=vpn?Interfaces.AllowsVpn(address):mobile?Interfaces.AllowsMobile(address):Interfaces.Allows(address,true);
                if(!allowed){Stop("invalid");return;}
                string prefix=vpn?"FRM3|":mobile?"FRM2|":"FRM1|";
                bool diagnostics=mobile||vpn;
                using(var certificate=Protocol.Certificate()){
                    var token=Protocol.Secret();
                    string pin=Protocol.Pin(certificate);
                    int port;
                    var life=Stopwatch.StartNew();
                    lock(gate){
                        if(stopped)return;
                        listener=new TcpListener(address,0);
                        listener.ExclusiveAddressUse=true;
                        if(address.AddressFamily==AddressFamily.InterNetworkV6)listener.Server.DualMode=false;
                        listener.Start(4);
                        port=((IPEndPoint)listener.LocalEndpoint).Port;
                        life.Restart();
                        expiry=new Timer(Expire,"expired",120000,Timeout.Infinite);
                    }
                    Emit(new {type="ticket",sid=Sid,ticket=prefix+address+"|"+port+"|"+pin+"|"+token});
                    int attempts=0;
                    bool secure=false;
                    while(!stopped){
                        if(diagnostics&&attempts>=8){Stop("attempts");return;}
                        using(var client=listener.AcceptTcpClient()){
                            lock(gate){
                                if(stopped)return;
                                peer=client;
                            }
                            if(diagnostics&&++attempts==1)Emit(new {type="incoming",sid=Sid});
                            // A stalled or unrecognized visitor does not consume the QR.
                            using(var watchdog=new Timer(delegate{
                                lock(gate){if(peer==client&&!open)client.Close();}
                            },null,5000,Timeout.Infinite)){
                                try{
                                    Configure(client);
                                    using(var tls=new SslStream(client.GetStream(),false)){
                                        tls.AuthenticateAsServer(certificate,false,SslProtocols.Tls12,false);
                                        if(diagnostics&&!secure){
                                            secure=true;
                                            Emit(new {type="secure",sid=Sid});
                                        }
                                        var lines=new Protocol.Lines(tls);
                                        if(!Protocol.Equal(lines.Read(69),prefix+token))continue;
                                        lock(gate){
                                            if(stopped)return;
                                            if(life.ElapsedMilliseconds>=120000){Stop("expired");return;}
                                            open=true;expiry.Dispose();listener.Stop();listener=null;
                                        }
                                        Protocol.Write(tls,"OK");
                                        Serve(tls,lines);
                                        return;
                                    }
                                }catch(Exception){
                                    if(stopped)return;
                                    if(open){Stop("io");return;}
                                }finally{
                                    lock(gate){peer=null;}
                                }
                            }
                        }
                    }
                }
            }catch(SocketException){Stop("bind");}
            catch(Exception){Stop("io");}
        });
    }
    internal void Join(string raw){
        Run(delegate{
            bool pinFailure=false;
            try{
                var ticket=Protocol.Invitation.Parse(raw);
                if(ticket==null||ticket.Mobile||ticket.Vpn||!Interfaces.Allows(ticket.Address,false)){Stop("invalid");return;}
                using(var client=new TcpClient(ticket.Address.AddressFamily)){
                    lock(gate){
                        if(stopped)return;
                        peer=client;
                        expiry=new Timer(Expire,"timeout",12000,Timeout.Infinite);
                    }
                    client.Connect(ticket.Address,ticket.Port);
                    Configure(client);
                    // This callback is scoped to this one ticket and TLS connection.
                    using(var tls=new SslStream(client.GetStream(),false,delegate(object sender,X509Certificate certificate,X509Chain chain,SslPolicyErrors errors){
                        pinFailure=certificate==null||!Protocol.Equal(Protocol.Pin(certificate),ticket.Pin);
                        if(!pinFailure){
                            using(var actual=new X509Certificate2(certificate)){
                                var now=DateTime.Now;
                                pinFailure=now<actual.NotBefore||now>actual.NotAfter;
                            }
                        }
                        return !pinFailure;
                    })){
                        tls.AuthenticateAsClient("FrameRoom-Mesh",null,SslProtocols.Tls12,false);
                        Protocol.Write(tls,"FRM1|"+ticket.Secret);
                        var lines=new Protocol.Lines(tls);
                        if(lines.Read(2)!="OK"){Stop("rejected");return;}
                        lock(gate){
                            if(stopped)return;
                            open=true;expiry.Dispose();
                        }
                        Serve(tls,lines);
                    }
                }
            }catch(EndOfStreamException){Stop("rejected");}
            catch(InvalidDataException){Stop("invalid");}
            catch(SocketException){Stop("io");}
            catch(Exception){Stop(pinFailure?"pin":"io");}
        });
    }
}
