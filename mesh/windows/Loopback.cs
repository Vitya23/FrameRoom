using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Web.Script.Serialization;
using System.Net.NetworkInformation;
using Modes=Interfaces.Modes;

// --self-test exercises the same two independent native hubs without creating
// a WebView, enumerating adapters, persisting reports or contacting any LAN.
internal static class Loopback {
    sealed class Side : IDisposable {
        readonly BlockingCollection<Func<object>> events=new BlockingCollection<Func<object>>();
        readonly JavaScriptSerializer json=new JavaScriptSerializer();
        readonly Mesh mesh;
        internal Side(){mesh=new Mesh(events.Add);}
        internal void Send(object command){
            mesh.Command(json.Deserialize<Dictionary<string,object>>(json.Serialize(command)));
        }
        internal Dictionary<string,object> Next(string type,string sid){
            var timer=Stopwatch.StartNew();
            while(timer.ElapsedMilliseconds<15000){
                Func<object> get;
                if(!events.TryTake(out get,200))continue;
                object value=get();
                if(value==null)continue;
                var row=json.Deserialize<Dictionary<string,object>>(json.Serialize(value));
                if(Mesh.Field(row,"type")!=type||Mesh.Field(row,"sid")!=sid)throw new InvalidDataException();
                return row;
            }
            throw new TimeoutException();
        }
        public void Dispose(){mesh.Dispose();}
    }
    static void Link(Side host,Side guest,string a,string b){
        host.Send(new {op="listen",sid=a,ip="127.0.0.1"});
        string ticket=Mesh.Field(host.Next("ticket",a),"ticket");
        var invite=Protocol.Invitation.Parse(ticket);
        if(invite==null||!invite.Address.Equals(System.Net.IPAddress.Loopback))throw new InvalidDataException();
        guest.Send(new {op="join",sid=b,ticket=ticket});
        host.Next("open",a);
        guest.Next("open",b);
    }
    static void Burst(Side source,Side target,string a,string b){
        for(int i=0;i<50;i++)source.Send(new {op="send",sid=a,data="m_"+i});
        for(int i=0;i<50;i++)if(Mesh.Field(target.Next("data",b),"data")!="m_"+i)throw new InvalidDataException();
    }
    static void Classify(){
        // Pure classification fixtures. None of these addresses are dialled.
        foreach(string value in new[]{"0.0.0.0","169.254.0.1","192.0.0.1","192.0.2.3","192.88.99.1",
             "198.18.0.1","198.19.255.1","198.51.100.7","203.0.113.8","224.0.0.1","255.255.255.255",
             "::","::1","fe80::1","ff02::1","2001::1","2001:2::1","2001:db8::1","2002::1","3fff::1",
             "2600::5efe:1234:5678","::ffff:127.0.0.1"}){
            if(Interfaces.Kind(System.Net.IPAddress.Parse(value))!=null)throw new InvalidDataException();
        }
        foreach(string value in new[]{"10.1.2.3","172.16.0.1","192.168.1.2","100.64.0.1","100.127.255.1","fd00::1"}){
            var ip=System.Net.IPAddress.Parse(value);
            if(Interfaces.Kind(ip)!="lan"||Interfaces.AllowsMobile(ip))throw new InvalidDataException();
        }
        foreach(string value in new[]{"2001:4860::1","2600::1","1.2.3.4"}){
            var ip=System.Net.IPAddress.Parse(value);
            if(Interfaces.Kind(ip)!="public"||Interfaces.Allows(ip,true)||Interfaces.Allows(ip,false))throw new InvalidDataException();
        }
        if(Interfaces.AllowsMobile(System.Net.IPAddress.Loopback)||
           Interfaces.AllowsVpn(System.Net.IPAddress.Loopback)||
           Interfaces.AllowsVpn(System.Net.IPAddress.IPv6Loopback))throw new InvalidDataException();
        // Synthetic adapter capabilities, without enumerating the user's routes.
        var ethernet=NetworkInterfaceType.Ethernet;
        foreach(var type in new[]{ethernet,NetworkInterfaceType.Tunnel,NetworkInterfaceType.Ppp}){
            if(Interfaces.Available("lan",type,false)!=(Modes.Lan|Modes.Vpn)||
               Interfaces.Available("loopback",type,true)!=Modes.None||
               Interfaces.Available(null,type,true)!=Modes.None||
               Interfaces.Tunnel(type)!=(type!=ethernet))throw new InvalidDataException();
        }
        if(Interfaces.Available("public",ethernet,false)!=Modes.Vpn||
           Interfaces.Available("public",ethernet,true)!=(Modes.Mobile|Modes.Vpn)||
           Interfaces.Available("public",NetworkInterfaceType.Tunnel,true)!=Modes.Vpn||
           Interfaces.Available("public",NetworkInterfaceType.Tunnel,false)!=Modes.Vpn||
           Interfaces.Available("public",NetworkInterfaceType.Ppp,false)!=Modes.Vpn)throw new InvalidDataException();
    }
    internal static int Test(){
        int phase=10;
        try{
            Runtime.Bind();
            if(Runtime.Read("web/index.html")==null)return phase;
            phase=19;Classify();
            using(var host=new Side())
            using(var guest=new Side()){
                const string a="11111111",b="22222222",c="33333333",d="44444444";
                phase=20;
                foreach(var requested in new object[]{true,"true",1,null}){
                    host.Send(new {op="listen",sid=a,ip="127.0.0.1",mobile=requested});
                    if(Mesh.Field(host.Next("closed",a),"reason")!="invalid")throw new InvalidDataException();
                    host.Send(new {op="listen",sid=a,ip="127.0.0.1",mobile=false,vpn=requested});
                    if(Mesh.Field(host.Next("closed",a),"reason")!="invalid")throw new InvalidDataException();
                }
                host.Send(new {op="listen",sid=a,ip="127.0.0.1",mobile=true,vpn=true});
                if(Mesh.Field(host.Next("closed",a),"reason")!="invalid")throw new InvalidDataException();
                phase=11;Link(host,guest,a,b);
                phase=12;Burst(host,guest,a,b);
                phase=13;Link(host,guest,c,d);
                phase=14;Burst(guest,host,d,c);
                phase=15;guest.Send(new {op="close",sid=d});guest.Next("closed",d);host.Next("closed",c);
                phase=16;Burst(guest,host,b,a);
                phase=17;
                string full=new string('A',Protocol.Limit);
                host.Send(new {op="send",sid=a,data=full});
                if(Mesh.Field(guest.Next("data",b),"data")!=full)throw new InvalidDataException();
                phase=18;
                host.Send(new {op="close",sid=a});host.Next("closed",a);guest.Next("closed",b);
            }
            return 0;
        }catch(Exception){return phase;}
    }
}
