// Isolated Windows transport check, compiled only by ConnectDial.ps1.
// No raw invitation, payload, address, pin or token in the test output.
#if FRAMEROOM_DIAL_TEST
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;

static class PathChecks {
    static void Check(bool ok,string label){if(!ok)throw new Exception("Paths: "+label);}
    static string Text(object e,string key){return (string)e.GetType().GetProperty(key).GetValue(e,null);}
    static int Port(object e){return (int)e.GetType().GetProperty("port").GetValue(e,null);}
    sealed class Events {
        readonly BlockingCollection<object> queue=new BlockingCollection<object>();
        readonly List<object> saved=new List<object>();
        internal void Add(object value){queue.Add(value);}
        internal object Pop(string type){
            var clock=Stopwatch.StartNew();
            for(;;){
                int found=saved.FindIndex(e=>Text(e,"type")==type);
                if(found>=0){var entry=saved[found];saved.RemoveAt(found);return entry;}
                object next;
                if(clock.ElapsedMilliseconds>10000||!queue.TryTake(out next,10000))throw new Exception("Paths timeout: "+type);
                if(Text(next,"type")!="progress")saved.Add(next);
            }
        }
        internal void Quiet(){object extra;Check(saved.Count==0&&!queue.TryTake(out extra,120),"unexpected event");}
    }
    static string Frame(byte[] data){
        return Convert.ToBase64String(data).Replace('+','-').Replace('/','_').TrimEnd('=');
    }
    static void Frames(){
        Check(ConnectPaths.Decode(null)==null,"null");
        Check(ConnectPaths.Decode(Frame(new byte[31]))==null,"undersized");
        Check(ConnectPaths.Decode(Frame(new byte[1201]))==null,"oversized");
        Check(ConnectPaths.Decode(new string('A',42)+"B")==null,"non-canonical");
        Check(ConnectPaths.Decode(new string('A',43)+"=")==null,"padding");
        foreach(int length in new[]{32,33,34,1199,1200}){
            var bytes=new byte[length];bytes[0]=255;bytes[1]=239;
            var decoded=ConnectPaths.Decode(Frame(bytes));
            Check(decoded.Length==length&&decoded[0]==255&&decoded[1]==239,"frame round trip");
        }
    }
    static void Udp(ConnectPaths a,ConnectPaths b,Events ea,Events eb,int ap,int bp){
        Check(ap>=1024&&bp>=1024&&ap!=bp,"distinct ports");
        var frame=new byte[1200];frame[0]=0xFF;frame[4]=0xFB;
        a.Udp(Frame(frame));ea.Quiet();eb.Quiet();
        a.Peer("udp",80,null,null);
        a.Peer("udp",bp,null,null);
        b.Peer("udp",ap,null,null);
        using(var nat=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            int port=((IPEndPoint)nat.Client.LocalEndPoint).Port;
            nat.Client.ReceiveTimeout=2000;
            a.Peer("udp",port,null,null);a.Port(port);
            a.Udp("not-a-complete-frame");a.Udp(Frame(frame));
            var packet=eb.Pop("pathData");
            Check(Port(packet)==ap&&Text(packet,"data")==Frame(frame),"UDP maximum and initial target");
            b.Udp(Frame(new byte[32]));Check(Port(ea.Pop("pathData"))==bp,"UDP reply");
            var end=new IPEndPoint(IPAddress.Loopback,ap);
            nat.Send(new byte[31],31,end);nat.Send(new byte[1201],1201,end);
            ea.Quiet();
            nat.Send(frame,frame.Length,end);
            Check(Port(ea.Pop("pathData"))==port,"UDP observed port");
            a.Port(port);a.Udp(Frame(frame));
            IPEndPoint sender=null;
            var received=nat.Receive(ref sender);
            Check(sender.Equals(end)&&Frame(received)==Frame(frame),"UDP confirmed remap");
        }
    }
    static void Round(int variant){
        var h=new Events();var c=new Events();
        var a=new Events();var b=new Events();
        using(var host=new ConnectHost("ababa888",(source,e,final)=>h.Add(e)))
        using(var dial=new ConnectDial("ababab88",(source,e,final)=>c.Add(e))){
            host.Start(new string[]{"127.0.0.1"});
            var ticket=Text(h.Pop("ticket"),"ticket").Split('|');
            var endpoint=ticket[3].Split(',');
            var wire="FRM1|127.0.0.1|"+endpoint[2]+"|"+ticket[1]+"|";
            dial.Start(wire+ticket[2]);
            c.Pop("open");h.Pop("open");
            Check(host.ClaimPaths()==null,"unconfirmed host");
            var next=Protocol.Secret();
            host.Rotate(next);h.Pop("rotated");
            var local=dial.ClaimPaths();var remote=host.ClaimPaths();
            Check(local!=null&&remote!=null&&host.ClaimPaths()==null&&dial.ClaimPaths()==null,"single-use pair");
            using(var listener=new ConnectPaths(dial.Sid,new string('a',32),local,(source,e,lossy)=>a.Add(e)))
            using(var caller=new ConnectPaths(host.Sid,new string('b',32),remote,(source,e,lossy)=>b.Add(e))){
                listener.Start(false);caller.Start(false);
                var offer=a.Pop("pathOffer");
                int ap=Port(a.Pop("pathUdp")),bp=Port(b.Pop("pathUdp"));
                Check(Text(offer,"path")==listener.Id&&Text(offer,"sid")==dial.Sid,"offer binding");
                int port=Port(offer);
                string pin=Text(offer,"pin"),token=Text(offer,"token");
                if(variant==0){
                    Udp(listener,caller,a,b,ap,bp);
                    using(var stranger=new TcpClient(new IPEndPoint(IPAddress.Parse("127.0.0.2"),0))){
                        stranger.Connect(IPAddress.Loopback,port);
                        Check(stranger.Client.Poll(1500000,SelectMode.SelectRead)&&stranger.Available==0,"source filter before TLS");
                    }
                    a.Quiet();
                }
                if(variant==1)pin=(pin[0]=='0'?"1":"0")+pin.Substring(1);
                caller.Peer("reverse",80,pin,token);
                caller.Peer("reverse",port,"invalid",token);
                caller.Peer("reverse",port,pin,token);
                caller.Peer("reverse",port,pin,token);
                if(variant==1){
                    Check(Text(b.Pop("pathDown"),"reason")=="invalid","wrong pin");
                    Check(Text(a.Pop("pathDown"),"kind")=="reverse","listener stops after failed TLS");
                    host.Send("still_primary");
                    Check(Text(c.Pop("data"),"data")=="still_primary","independent failure");
                    return;
                }
                a.Pop("pathOpen");b.Pop("pathOpen");
                listener.Send("hello");caller.Send("proof");
                Check(Text(a.Pop("pathPacket"),"data")=="proof"&&Text(b.Pop("pathPacket"),"data")=="hello","auth records");
                if(variant==0||variant==3){listener.Confirm();caller.Confirm();}
                if(variant==3){
                    caller.Drop("reverse");caller.Drop("reverse");
                    Check(Text(b.Pop("pathDown"),"kind")=="reverse"&&Text(a.Pop("pathDown"),"kind")=="reverse","drop reverse");
                    a.Quiet();b.Quiet();
                    listener.Peer("udp",bp,null,null);caller.Peer("udp",ap,null,null);
                    listener.Udp(Frame(new byte[32]));b.Pop("pathData");
                    host.Send("primary");c.Pop("data");
                    return;
                }
                if(variant==0){
                    listener.Drop("other");a.Quiet();
                    listener.Drop("udp");listener.Drop("udp");
                    Check(Text(a.Pop("pathDown"),"kind")=="udp","drop UDP");
                    a.Quiet();caller.Send("alive");a.Pop("pathPacket");
                    host.Send("primary");c.Pop("data");
                }
                dial.Stop("closed");c.Pop("closed");h.Pop("lost");
                listener.PrimaryLost();caller.PrimaryLost();
                if(variant==2){
                    Check(Text(a.Pop("pathDown"),"kind")=="reverse"&&Text(b.Pop("pathDown"),"kind")=="reverse","unconfirmed cannot outlive primary");
                    return;
                }
                using(var duplicate=new ConnectDial("edededed",(source,e,final)=>c.Add(e))){
                    duplicate.Start(wire+next);c.Pop("closed");
                    h.Quiet();
                }
                string max=new string('x',Protocol.Limit);
                listener.Send(max);caller.Send("after_loss");
                Check(Text(a.Pop("pathPacket"),"data")=="after_loss"&&Text(b.Pop("pathPacket"),"data")==max,"survives primary loss");
                listener.Send("bye");listener.Stop(true);
                Check(Text(b.Pop("pathPacket"),"data")=="bye","final drain");
                Check(Text(b.Pop("pathDown"),"kind")=="reverse","single final");
                caller.Peer("reverse",port,pin,token);b.Quiet();
                using(var resume=new ConnectDial("dededede",(source,e,final)=>c.Add(e))){
                    resume.Start(wire+next);c.Pop("open");h.Pop("open");
                    Check(host.ClaimPaths().Owner!=remote.Owner,"fresh primary pair");
                }
            }
        }
    }
    internal static void Run(){
        Frames();Round(0);Round(1);Round(2);Round(3);
        Console.WriteLine("PASS ConnectPaths loopback: UDP wire, port correction, reverse TLS, wrong IP/pin, confirmation, independent drops, failover and resumption.");
    }
}
#endif
