// No external connections. The production run rejects loopback before bind.
// Only the separate FRAMEROOM_DIAL_TEST executable opens 127.0.0.1 sockets.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Net;
using System.Net.Sockets;
using System.Threading;

internal static class MeetChecks {
    static void Check(bool ok,string reason){if(!ok)throw new Exception("ConnectMeet: "+reason);}
    static object Get(object value,string key){return value.GetType().GetProperty(key).GetValue(value,null);}
    sealed class Side:IDisposable {
        internal readonly ConnectMeet Meet;
        readonly BlockingCollection<object> events=new BlockingCollection<object>();
        internal Side(int lease=8000,int window=240000){
#if FRAMEROOM_DIAL_TEST
            Meet=new ConnectMeet("7777aaaa",(m,e,f)=>{
                events.Add(e);
                if(AfterUse!=null&&(string)Get(e,"type")=="meetUse")AfterUse();
            },lease,window);
#else
            Meet=new ConnectMeet("7777aaaa",(m,e,f)=>events.Add(e));
#endif
        }
        internal object Pop(string kind){
            object next;
            Check(events.TryTake(out next,4000),"timeout "+kind);
            Check((string)Get(next,"type")==kind,"expected "+kind+" got "+Get(next,"type"));
            Check((string)Get(next,"sid")==Meet.Sid,"sid");
            return next;
        }
        internal void Quiet(){object next;Check(!events.TryTake(out next,100),"unexpected event");}
        public void Dispose(){Meet.Dispose();}
#if FRAMEROOM_DIAL_TEST
        internal Action AfterUse;
        internal int Start(bool publish=true){
            Meet.Start(publish?new[]{"127.0.0.1"}:new string[0],false);
            string list=(string)Get(Pop("meetReady"),"list");
            if(!publish){Check(list=="","outgoing ready");return 0;}
            var fields=list.Split(',');
            Check(fields.Length==3&&fields[0]=="L"&&fields[1]=="127.0.0.1","one local entry");
            int port=Int32.Parse(fields[2]);Check(port>=1024&&port<=65535,"port");
            return port;
        }
        internal void Peer(int route,int port,bool accepted){
            Meet.Peer(route,"FRM1|127.0.0.1|"+port+"|"+new string('a',64)+"|"+new string('b',64));
            var evt=Pop("meetRoute");
            Check((int)Get(evt,"route")==route&&(bool)Get(evt,"ok")==accepted,"route verdict");
        }
        internal int Data(string frame){
            var evt=Pop("meetData");
            Check((string)Get(evt,"data")==frame&&(string)Get(evt,"family")=="IPv4"&&
                  (string)Get(evt,"mode")=="L"&&evt.GetType().GetProperty("ip")==null,"opaque datagram");
            int id=(int)Get(evt,"from");Check(id>0,"positive id");return id;
        }
        internal void Use(int from,bool approved){
            Meet.Use(from);
            var evt=Pop("meetUse");
            Check((int)Get(evt,"from")==from&&(bool)Get(evt,"ok")==approved,"lease");
        }
#endif
    }
#if FRAMEROOM_DIAL_TEST
    static string Wire(int size){return Convert.ToBase64String(new byte[size]).TrimEnd('=');}
    static void Flow(){
        using(var a=new Side())using(var b=new Side()){
            int port=a.Start();b.Start(false);
            b.Peer(0,port,true);b.Peer(1,53,false);
            b.Meet.Peer(0,"invalid");b.Quiet();
            b.Meet.Send(0,Wire(31));b.Meet.Send(0,Wire(1201));a.Quiet();
            b.Meet.Send(0,Wire(32));
            int x=a.Data(Wire(32));b.Quiet(); // No automatic response
            b.Meet.Send(0,Wire(1200));Check(a.Data(Wire(1200))==x,"stable source");
            a.Meet.Send(-1,Wire(64));b.Quiet();
            a.Use(x,true);a.Meet.Send(-1,Wire(64));
            int y=b.Data(Wire(64));b.Use(y,true);
            a.Meet.Confirm();b.Meet.Confirm();
            b.Meet.Send(0,Wire(100));a.Quiet();
            using(var foreign=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
                foreign.Send(new byte[32],32,new IPEndPoint(IPAddress.Loopback,port));a.Quiet();
            }
            b.Meet.Send(-1,Wire(80));Check(a.Data(Wire(80))==x,"pinned source");
            a.Meet.Send(-1,Wire(96));a.Meet.Finish();
            Check(b.Data(Wire(96))==y,"final frame");
            a.Pop("meetClosed");a.Meet.Dispose();a.Quiet();
            b.Meet.Stop("closed");b.Pop("meetClosed");
        }
    }
    static void NatReply(){
        using(var side=new Side())
        using(var target=new UdpClient(new IPEndPoint(IPAddress.Loopback,0)))
        using(var translated=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            side.Start(false);
            int port=((IPEndPoint)target.Client.LocalEndPoint).Port;
            side.Meet.Peer(0,"FRM2|"+IPAddress.Loopback+"|"+port+"|"+new string('a',64)+"|"+new string('b',64));
            Check((bool)Get(side.Pop("meetRoute"),"ok"),"outbound FRU2 registration");
            side.Meet.Send(0,Wire(72));
            target.Client.ReceiveTimeout=2000;
            IPEndPoint source=null;
            Check(target.Receive(ref source).Length==72,"outbound FRU2 datagram");
            translated.Send(new byte[64],64,source);
            int from=side.Data(Wire(64));
            side.Use(from,true);side.Meet.Confirm();side.Meet.Send(-1,Wire(80));
            IPEndPoint reply=null;
            translated.Client.ReceiveTimeout=2000;
            Check(translated.Receive(ref reply).Length==80&&reply.Equals(source),"NAT changed reply port");
            target.Send(new byte[96],96,source);side.Quiet();
        }
    }
    static void RouteChanges(){
        using(var watch=new ConnectMeet.RouteWatch(0)){
            Check(!watch.Due(250)&&watch.Due(1000)&&!watch.Due(4000),"one registration catch-up");
            ConnectMeet.RouteWatch.Signal();
            Check(watch.Due(4000),"route-only wake");
            for(int i=0;i<40;i++)ConnectMeet.RouteWatch.Signal();
            Check(!watch.Due(4200)&&watch.Due(6000)&&!watch.Due(9000),"coalesce route events");
            Check(!watch.Due(35999)&&watch.Due(36000),"slow fallback");
        }
        using(var side=new Side())using(var sink=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            int calls=0,ready=0;
            side.Meet.RouteReady=delegate{Interlocked.Increment(ref calls);return Volatile.Read(ref ready)!=0;};
            side.Start(false);
            int port=((IPEndPoint)sink.Client.LocalEndPoint).Port;
            string ticket="FRM2|"+IPAddress.Loopback+"|"+port+"|"+new string('a',64)+"|"+new string('b',64);
            side.Meet.Peer(3,ticket);
            var denied=side.Pop("meetRoute");
            Check(!(bool)Get(denied,"ok")&&(int)Get(denied,"route")==3,"initial route unavailable");
            side.Meet.Send(3,Wire(64));
            Check(SpinWait.SpinUntil(()=>Volatile.Read(ref calls)>=2,3500),"re-evaluate missing route");
            side.Quiet();
            Volatile.Write(ref ready,1);
            ConnectMeet.RouteWatch.Signal();
            var ok=side.Pop("meetRoute");
            Check((bool)Get(ok,"ok")&&(int)Get(ok,"route")==3,"same route recovered");
            side.Meet.Peer(3,ticket);
            ConnectMeet.RouteWatch.Signal();side.Quiet();
            Check(!sink.Client.Poll(150000,SelectMode.SelectRead),"no automatic retry traffic");
            side.Meet.Send(3,Wire(64));
            sink.Client.ReceiveTimeout=2000;
            IPEndPoint remote=null;
            Check(sink.Receive(ref remote).Length==64,"only explicit send after route recovery");
        }
        using(var side=new Side())using(var client=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            int calls=0;
            side.Meet.RouteReady=delegate{return Interlocked.Increment(ref calls)>1;};
            int port=side.Start();
            int remote=((IPEndPoint)client.Client.LocalEndPoint).Port;
            side.Meet.Peer(1,"FRM2|"+IPAddress.Loopback+"|"+remote+"|"+new string('a',64)+"|"+new string('b',64));
            Check(!(bool)Get(side.Pop("meetRoute"),"ok"),"pending before inbound connection");
            client.Send(new byte[64],64,new IPEndPoint(IPAddress.Loopback,port));
            side.Use(side.Data(Wire(64)),true);side.Meet.Confirm();
            ConnectMeet.RouteWatch.Signal();Thread.Sleep(1300);side.Quiet();
            Check(Volatile.Read(ref calls)==1,"no retries after selection");
        }
    }
    static void Leases(){
        using(var server=new Side(450))using(var foreign=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            var address=new IPEndPoint(IPAddress.Loopback,server.Start());
            foreign.Send(new byte[32],32,address);int first=server.Data(Wire(32));
            Thread.Sleep(255);
            foreign.Send(new byte[32],32,address);Check(first==server.Data(Wire(32)),"lease refresh");
            Thread.Sleep(255);
            foreign.Send(new byte[32],32,address);Check(first==server.Data(Wire(32)),"active lease");
            Thread.Sleep(535);server.Use(first,false);
            foreign.Send(new byte[32],32,address);int second=server.Data(Wire(32));
            Check(first!=second,"expired lease reused");server.Use(second,true);
            server.Meet.Confirm();Thread.Sleep(540);
            foreign.Send(new byte[32],32,address);Check(second==server.Data(Wire(32)),"confirmed lease");
        }
        using(var timeout=new Side(100,300)){
            timeout.Start();
            Check((string)Get(timeout.Pop("meetClosed"),"reason")=="expired","pre-auth expiry");
        }
    }
    // Run all three calls on the worker itself, so Confirm cannot possibly
    // have reached the head of the queue by the time Finish is requested.
    static void FinalOrdering(bool resume){
        using(var side=new Side())using(var remote=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            side.Meet.Start(new[]{"127.0.0.1"},false,resume);
            int port=Int32.Parse(((string)Get(side.Pop("meetReady"),"list")).Split(',')[2]);
            var address=new IPEndPoint(IPAddress.Loopback,port);
            remote.Send(new byte[64],64,address);
            int id=(int)Get(side.Pop("meetData"),"from");
            side.AfterUse=delegate{
                side.Meet.Confirm();side.Meet.Send(-1,Wire(88));side.Meet.Finish();
            };
            side.Use(id,true);
            remote.Client.ReceiveTimeout=2000;
            IPEndPoint source=null;
            Check(remote.Receive(ref source).Length==88&&source.Equals(address),"confirm-send-finish ordering");
            side.Pop("meetClosed");side.Quiet();
        }
    }
    static void Budget(){
        using(var side=new Side())using(var sink=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            side.Start();
            side.Peer(0,((IPEndPoint)sink.Client.LocalEndPoint).Port,true);
            for(int i=0;i<16;i++)side.Meet.Send(0,Wire(64));
            IPEndPoint source=null;sink.Client.ReceiveTimeout=2500;
            for(int j=0;j<4;j++)Check(sink.Receive(ref source).Length==64,"initial budget");
            Check(!sink.Client.Poll(180000,SelectMode.SelectRead),"unconfirmed rate limit");
        }
    }
#endif
    static void OutboundPolicy(){
        var mobile=new Protocol.Invitation{Mobile=true};
        var tunnel=new Protocol.Invitation{Vpn=true};
        foreach(string issue in new[]{"nomatch","interface","ambiguous","nosource"}){
            Check(ConnectMeet.Retryable(true,tunnel,"vpnroute",issue),"temporary VPN denial");
            Check(ConnectMeet.Retryable(false,mobile,"cellroute",issue),"temporary internet denial");
            Check(!ConnectMeet.Retryable(true,mobile,"cellroute",issue),"no direct retry with VPN");
            Check(!ConnectMeet.Retryable(false,tunnel,"vpnroute",issue),"VPN retry requires VPN");
            Check(!ConnectMeet.Retryable(false,new Protocol.Invitation(),"cellroute",issue),"no LAN retry");
        }
        Check(!ConnectMeet.Retryable(false,mobile,"invalid","nomatch"),"invalid ticket not retained");
        Check(!ConnectMeet.Retryable(true,tunnel,"vpnroute","self"),"self route not retained");
        Check(!ConnectMeet.Retryable(true,tunnel,"vpnroute","excluded"),"excluded route not retained");
        foreach(bool empty in new[]{true,false}){
            Check(ConnectMeet.Supplement(empty,true,tunnel),"different VPN source");
            Check(!ConnectMeet.Supplement(empty,false,tunnel),"no VPN fallback");
            Check(ConnectMeet.Supplement(empty,false,mobile),"NAT or incomplete offer");
            Check(!ConnectMeet.Supplement(empty,true,mobile),"no direct source with VPN");
        }
        Check(!ConnectMeet.Supplement(false,false,new Protocol.Invitation()),"no extra LAN");
        Check(ConnectMeet.ResumeMode(false,false,true,"public",false,true)=="M","outbound exact route only");
        Check(ConnectMeet.ResumeMode(false,false,false,"lan",false,true)==null,"virtual NAT rejected");
        Check(ConnectMeet.ResumeMode(true,false,true,"public",true,true)==null,"VPN required on extra socket");
        Check(ConnectMeet.ResumeMode(true,true,false,"public",false,false)=="V","tunnel without default route");

        // Classification only. These values never reach a socket.
        var peer=new IPAddress(new byte[]{23,1,2,3});
        var other=new IPAddress(new byte[]{23,1,2,4});
        var local=new IPAddress(new byte[]{10,1,2,3});
        var sent=new HashSet<IPAddress>();
        foreach(string mode in new[]{"LV","MV","M","V"}){
            Check(!ConnectMeet.SenderAllowed(true,mode,sent,peer),"unsolicited extra source");
            Check(!ConnectMeet.SenderAllowed(true,mode,sent,local),"unsolicited private source");
        }
        Check(!ConnectMeet.SenderAllowed(false,"LV",sent,peer),"LAN not public");
        Check(ConnectMeet.SenderAllowed(false,"LV",sent,local),"advertised LAN");
        Check(ConnectMeet.SenderAllowed(false,"MV",sent,peer),"advertised internet");
        Check(ConnectMeet.SenderAllowed(false,"V",sent,local),"advertised tunnel");
        sent.Add(peer);
        foreach(string mode in new[]{"LV","MV","M","V"}){
            Check(ConnectMeet.SenderAllowed(true,mode,sent,peer),"solicited reply");
            Check(!ConnectMeet.SenderAllowed(true,mode,sent,other),"unrelated peer");
            Check(!ConnectMeet.SenderAllowed(true,mode,new HashSet<IPAddress>(),peer),"wrong socket");
        }
        Check(ConnectMeet.SenderAllowed(false,"LV",sent,peer),"LAN NAT reply");
        sent.Add(local);
        Check(ConnectMeet.SenderAllowed(true,"V",sent,local),"solicited VPN reply");
    }
    static void ResumePolicy(){
        Check(Interfaces.ResumePort==47863,"fixed UDP port");
        Check(ConnectMeet.ResumeMode(false,false,true,"lan",false,false)==null,"no LAN publishing");
        Check(ConnectMeet.ResumeMode(false,false,true,"lan",false,true)=="M","outgoing NAT only");
        Check(ConnectMeet.ResumeMode(false,false,true,"public",true,false)=="MV","public route");
        Check(ConnectMeet.ResumeMode(false,false,false,"public",true,false)==null,"virtual interface");
        Check(ConnectMeet.ResumeMode(false,false,true,"public",false,false)==null,"no gateway");
        Check(ConnectMeet.ResumeMode(true,false,true,"public",true,false)==null,"no bypass");
        Check(ConnectMeet.ResumeMode(true,false,true,"lan",false,true)==null,"no NAT bypass");
        Check(ConnectMeet.ResumeMode(true,true,false,"lan",false,false)=="V","VPN");
        Check(ConnectMeet.ResumeMode(false,true,false,"lan",false,true)==null,"VPN required");
        var invite=new Protocol.Invitation{Port=47863};
        Check(!ConnectMeet.ResumePeer(invite),"no FRM1");
        invite.Mobile=true;Check(ConnectMeet.ResumePeer(invite),"FRM2");
        invite.Vpn=true;invite.Mobile=false;Check(ConnectMeet.ResumePeer(invite),"FRM3");
        invite.Port--;Check(!ConnectMeet.ResumePeer(invite),"wrong port");
        var snapshot=new Interfaces.Snapshot();
        foreach(bool changed in new[]{false,true}){
            bool vpn=ConnectDial.ActiveTunnel();
            var info=snapshot.DesktopInfo(vpn,changed);
#if FRAMEROOM_MESH_ONLY
            Check((int)Get(info,"resumeVersion")==1,"resume capability");
            string list=(string)Get(info,"resumeList");
            if(list.Length>0){
                string[] rows=list.Split(';');
                Check(rows.Length<=5,"candidate limit");
                foreach(var row in rows){
                    var fields=row.Split(',');
                    Check(fields.Length==3&&fields[2]=="47863"&&fields[0]==(vpn?"V":"MV"),"resume list");
                    IPAddress ip;
                    Check(Interfaces.Parse(fields[1],out ip)&&snapshot.Vpn(ip)&&
                        (vpn||Interfaces.Kind(ip)=="public"&&snapshot.Mobile(ip)),"eligible addresses only");
                }
            }
#else
            Check(info.GetType().GetProperty("resumeVersion")==null&&info.GetType().GetProperty("resumeList")==null,
                "no resume in normal build");
#endif
        }
        using(var side=new Side()){
            side.Meet.Start(new string[0],true,true);
#if FRAMEROOM_MESH_ONLY
            Check((string)Get(side.Pop("meetReady"),"list")=="","outgoing-only resume");
#else
            Check((string)Get(side.Pop("meetClosed"),"reason")=="invalid","disabled outside Mesh");
#endif
        }
    }
#if FRAMEROOM_DIAL_TEST && FRAMEROOM_MESH_ONLY
    static void ResumeFlow(){
        using(var server=new Side())using(var client=new UdpClient(new IPEndPoint(IPAddress.Loopback,0))){
            var local=new[]{"127.0.0.1"};
            // In this fixture a second loopback endpoint on the fixed port
            // would be ourselves. Registration binds the extra source but
            // cannot send to it. It must never become a public listener.
            using(var extra=new Side()){
                extra.Meet.Start(new string[0],false,true);
                Check((string)Get(extra.Pop("meetReady"),"list")=="","hidden source");
                extra.Meet.Peer(0,"FRM2|"+IPAddress.Loopback+"|47863|"+new string('a',64)+"|"+new string('b',64));
                Check(!(bool)Get(extra.Pop("meetRoute"),"ok"),"no self dial");
                using(var duplicate=new Side()){
                    duplicate.Meet.Start(local,false,true);
                    Check((string)Get(duplicate.Pop("meetClosed"),"reason")=="bind","extra socket is bound");
                }
                client.Send(new byte[64],64,new IPEndPoint(IPAddress.Loopback,47863));
                extra.Quiet();
            }
            server.Meet.Start(local,true,true);
            Check((string)Get(server.Pop("meetReady"),"list")=="MV,127.0.0.1,47863","fixed test listener");
            using(var conflict=new Side()){
                conflict.Meet.Start(local,false,true);
                Check((string)Get(conflict.Pop("meetClosed"),"reason")=="bind","conflict fails closed");
            }
            server.Peer(0,47863,false);
            server.Meet.Peer(1,"FRM2|127.0.0.1|47864|"+new string('a',64)+"|"+new string('b',64));
            Check(!(bool)Get(server.Pop("meetRoute"),"ok"),"only known destination port");
            var address=new IPEndPoint(IPAddress.Loopback,47863);
            client.Send(new byte[64],64,address);
            var data=server.Pop("meetData");
            Check((string)Get(data,"mode")=="M"&&data.GetType().GetProperty("ip")==null&&
                data.GetType().GetProperty("port")==null,"opaque resume source");
            Check(!client.Client.Poll(100000,SelectMode.SelectRead),"no reply until selected");
            server.Use((int)Get(data,"from"),true);server.Meet.Confirm();
            server.Meet.Send(-1,Wire(48));
            IPEndPoint source=null;
            client.Client.ReceiveTimeout=2000;
            Check(client.Receive(ref source).Length==48&&source.Equals(address),"reply to observed source port");
            server.Meet.Finish();server.Pop("meetClosed");
            using(var reopened=new Side()){
                reopened.Meet.Start(local,false,true);
                Check((string)Get(reopened.Pop("meetReady"),"list")=="MV,127.0.0.1,47863","released port");
            }
        }
    }
#endif
    internal static int Main(){
        OutboundPolicy();ResumePolicy();
        Console.WriteLine("PASS first/recovery NAT, incomplete offers, VPN source and per-socket reply filters.");
#if FRAMEROOM_DIAL_TEST && FRAMEROOM_MESH_ONLY
        ResumeFlow();FinalOrdering(true);
        Console.WriteLine("PASS resume fixed port, exclusive bind, observed return port, release and privacy.");
#endif
#if FRAMEROOM_DIAL_TEST
        RouteChanges();
        Console.WriteLine("PASS route-only wake, no automatic packets, no retry after selection.");
        Flow();NatReply();Leases();Budget();FinalOrdering(false);
        Console.WriteLine("PASS ConnectMeet UDP loopback, opaque IDs, leases, no auto-replies, rate cap, confirmation, final frame.");
#else
        using(var instance=new Side()){
            instance.Meet.Start(new[]{"127.0.0.1"},true);
            Check((string)Get(instance.Pop("meetClosed"),"reason")=="invalid","production loopback isolation");
        }
        Console.WriteLine("PASS ConnectMeet production rejects loopback (no sockets).");
#endif
        return 0;
    }
}
