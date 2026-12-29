// AirPlay runs in an independent process. Android uses an ephemeral TLS listener.
// Only one phone may be active, bound to an explicit same-origin panel request.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

internal static class PhoneHost {
    static int active;
    internal static bool Running {get{return Thread.VolatileRead(ref active)!=0;}}

    static string Digest(byte[] bytes) {
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","");
    }
    sealed class Network {
        internal IPAddress mask;
        public string address {get;set;}
        public string label {get;set;}
        public int rank {get;set;}
    }
    static IEnumerable<Network> Networks(){
        var result=new List<Network>();
        foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces()){
            if(adapter.OperationalStatus!=OperationalStatus.Up||!adapter.SupportsMulticast||
               adapter.NetworkInterfaceType==NetworkInterfaceType.Loopback||
               adapter.NetworkInterfaceType==NetworkInterfaceType.Tunnel||
               adapter.NetworkInterfaceType==NetworkInterfaceType.Ppp)continue;
            try{
                var ip=adapter.GetIPProperties();
                var text=(adapter.Name+" "+adapter.Description).ToLowerInvariant();
                if(new[]{"vpn","virtual","wireguard","wintun","-tun","tailscale","hyper-v","virtualbox","zerotier","tap-windows"}.Any(text.Contains))continue;
                foreach(var unicast in ip.UnicastAddresses){
                    if(unicast.Address.AddressFamily!=AddressFamily.InterNetwork)continue;
                    var a=unicast.Address.GetAddressBytes();
                    if(a[0]!=10&&!(a[0]==172&&a[1]>=16&&a[1]<=31)&&!(a[0]==192&&a[1]==168))continue;
                    result.Add(new Network {address=unicast.Address.ToString(),mask=unicast.IPv4Mask,label=adapter.Name,
                        rank=(ip.GatewayAddresses.Count>0?0:2)+(adapter.NetworkInterfaceType==NetworkInterfaceType.Wireless80211?0:1)});
                }
            }catch(NetworkInformationException){}
        }
        return result.OrderBy(n=>n.rank);
    }
    internal static byte[] Options(){
        return Encoding.UTF8.GetBytes(new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(Networks().ToArray()));
    }
    // Apply identical restrictions to manual entries and mDNS suggestions.
    // Only a unicast IPv4 on the chosen home subnet is valid.
    internal static bool Endpoint(string local,string target){
        var parts=target.Split(':');
        IPAddress address;
        ushort port;
        if(parts.Length!=2||!IPAddress.TryParse(parts[0],out address)||address.AddressFamily!=AddressFamily.InterNetwork||
           address.ToString()!=parts[0]||!ushort.TryParse(parts[1],out port)||port<1024||port==5555||port.ToString()!=parts[1])return false;
        var networks=Networks().ToArray();
        var src=networks.FirstOrDefault(n=>n.address==local);
        if(src==null||src.mask==null||networks.Any(n=>n.address==parts[0]))return false;
        byte[] a=IPAddress.Parse(local).GetAddressBytes(),b=address.GetAddressBytes(),mask=src.mask.GetAddressBytes();
        if(b[0]!=10&&!(b[0]==172&&b[1]>=16&&b[1]<=31)&&!(b[0]==192&&b[1]==168))return false;
        bool network=true,broadcast=true;
        for(int i=0;i<4;i++){
            if((a[i]&mask[i])!=(b[i]&mask[i]))return false;
            if((b[i]&~mask[i])!=0)network=false;
            if((b[i]|mask[i])!=255)broadcast=false;
        }
        return !network&&!broadcast;
    }
    static byte[] Result(string status){
        return Encoding.ASCII.GetBytes("{\"status\":\""+status+"\"}");
    }
    internal static byte[] AndroidAction(string key,Func<bool> alive){
        if(key=="check"||key=="launch"||key=="settings"){
#if TEST
            if(key!="check")return Result("blocked");
#endif
            if(key=="settings"){
                using(Process.Start(new ProcessStartInfo("ms-settings:project"){UseShellExecute=true})){}
                return Result("settings");
            }
            int state=CaptureHost.WirelessDisplay(key=="launch");
            if((state&8)!=0)return Result("launched");
            if((state&3)<2&&!NetworkInterface.GetAllNetworkInterfaces().Any(i=>i.NetworkInterfaceType==NetworkInterfaceType.Wireless80211))
                return Result("noWifi");
            if((state&3)==1)return Result("unsupported");
            if((state&4)==0)return Result("setup");
            return Result(key=="launch"?"setup":(state&3)==0?"unknown":"ready");
        }
        var pair=key.Split('-');
#if TEST
        if(Environment.GetEnvironmentVariable("FR_ADB_TEST")!="1")return Result("blocked");
#endif
        if(key=="usbList"){
            if(Interlocked.CompareExchange(ref active,1,0)!=0)return Result("busy");
            try{
                using(var adb=new ScrcpyHost.Adb(alive,true)){
                    var items=adb.Phones().Select(kv=>new {label=kv.Value[0],key=kv.Key}).ToArray();
                    return Encoding.UTF8.GetBytes(new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(items));
                }
            }finally{Interlocked.Exchange(ref active,0);}
        }
        if(key=="forget"){
            WirelessDiscovery.Remember(null);
            return Result("forgotten");
        }
        if(pair[0]=="discover"||pair[0]=="pairqr"){
            bool qr=pair[0]=="pairqr";
            if(qr?pair.Length!=5:pair.Length!=2&&pair.Length!=3)return Result("invalid");
            string local=pair[1],ip=pair.Length>=3&&pair[2]!="auto"?pair[2]:null;
            if(!Networks().Any(n=>n.address==local))return Result("invalid");
            if(ip!=null&&!Endpoint(local,ip+":5353"))return Result("invalid");
            if(qr){
                if(pair[3].Length!=10||pair[4].Length!=16||
                   (pair[3]+pair[4]).Any(c=>!(c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9')))return Result("invalid");
                if(Interlocked.CompareExchange(ref active,1,0)!=0)return Result("busy");
                try{return WirelessDiscovery.PairQr(local,ip,pair[3],pair[4],alive);}
                finally{Interlocked.Exchange(ref active,0);}
            }
            if(Running)return Result("busy");
            return WirelessDiscovery.Find(local,()=>alive()&&!Running,ip);
        }
        if(pair.Length!=4||pair[0]!="pair"||!Endpoint(pair[1],pair[2])||
           pair[3].Length!=6||pair[3].Any(c=>c<'0'||c>'9'))return Result("invalid");
        if(Interlocked.CompareExchange(ref active,1,0)!=0)return Result("busy");
        try {
            if(!ScrcpyHost.Pair(pair[2],pair[3],alive))return Result("failed");
            WirelessDiscovery.Remember(pair[2].Split(':')[0]);
            return Result("paired");
        }
        finally{Interlocked.Exchange(ref active,0);}
    }
    static Process Launch(string name,string address,string size,string rate,string label) {
        var binary=Updates.Resource("FrameRoom-Air.exe");
        string hash=Digest(binary);
#if TEST
        string root=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"AirPlay","bin",hash);
#else
        string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FrameRoom","AirPlay","bin",hash);
#endif
        Directory.CreateDirectory(root);
        string exe=Path.Combine(root,"FrameRoom-Air.exe");
        if(!File.Exists(exe)){
            using(var output=new FileStream(exe,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                output.Write(binary,0,binary.Length);
        }
        using(var file=new FileStream(exe,FileMode.Open,FileAccess.Read,FileShare.Read))
        using(var sha=SHA256.Create()){
            if(BitConverter.ToString(sha.ComputeHash(file)).Replace("-","")!=hash)throw new InvalidDataException();
            var start=new ProcessStartInfo(exe,name+" "+address){
                UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=root,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
            };
            start.EnvironmentVariables["FR_AIR_SIZE"]=size;
            start.EnvironmentVariables["FR_AIR_RATE"]=rate;
            start.EnvironmentVariables["FR_AIR_LABEL"]=label;
            return Process.Start(start);
        }
    }

    internal static void Receive(Socket socket, NetworkStream output, string request, Func<bool> connected) {
#if TEST
        if(Environment.GetEnvironmentVariable("FR_AIR_TEST")!="1")return;
#endif
        var fields=request.Split('-');
        bool adb=fields[0]=="scrcpy";
        string label="";
        if(fields[0]=="air"&&fields.Length==5){
            if(fields[4].Length>96)return;
            try{label=new UTF8Encoding(false,true).GetString(Convert.FromBase64String(fields[4]));}
            catch(Exception){return;}
            if(!System.Text.RegularExpressions.Regex.IsMatch(label,@"\A[A-Za-zА-Яа-яЁё0-9 _-]{1,20}\z")||
               Encoding.UTF8.GetByteCount(label)>35||label.Trim()!=label)return;
            fields=fields.Take(4).ToArray();
        }
        if(fields.Length!=(adb?5:4)||(!adb&&fields[0]!="air"&&fields[0]!="android")||
           !new[]{"720","1080","1440","2160"}.Contains(fields[2])||(fields[3]!="30"&&fields[3]!="60"))return;
        if(adb){
#if TEST
            if(Environment.GetEnvironmentVariable("FR_ADB_TEST")!="1")return;
#endif
            if(fields[2]=="2160"||(System.Text.RegularExpressions.Regex.IsMatch(fields[4],@"\Ausb(?:[0-9A-F]{24})?\z")?fields[1]!="local":!Endpoint(fields[1],fields[4])))return;
        }else if(!Networks().Any(n=>n.address==fields[1]))return;
        if(!Environment.Is64BitProcess)return;
        // Allow the previous receiver to finish its shutdown on quick reconnect.
        for(int retry=0;Interlocked.CompareExchange(ref active,1,0)!=0;retry++){
            if(retry>=24||!connected()||socket.Poll(0,SelectMode.SelectRead))return;
            Thread.Sleep(75);
        }
        try{
            if(!connected()||socket.Poll(0,SelectMode.SelectRead))return;
            if(adb){
                ScrcpyHost.Receive(output,fields[4],Int32.Parse(fields[2]),Int32.Parse(fields[3]),
                    ()=>connected()&&!socket.Poll(0,SelectMode.SelectRead));
                return;
            }
            if(fields[0]=="android"){
                AndroidHost.Receive(output,fields[1],Int32.Parse(fields[2]),Int32.Parse(fields[3]),
                    ()=>connected()&&!socket.Poll(0,SelectMode.SelectRead));
                return;
            }
            string name=Guid.NewGuid().ToString("N").Substring(0,4).ToUpperInvariant();
            using(var p=Launch(name,fields[1],fields[2],fields[3],label)){
                try{
                    p.BeginErrorReadLine();
                    var start=Encoding.ASCII.GetBytes("FR-AIR2\n");
                    p.StandardInput.BaseStream.Write(start,0,start.Length);
                    p.StandardInput.BaseStream.Flush();
                    var header=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n"+
                        "X-Frame-Receiver: "+name+"\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\n"+
                        "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
                    output.Write(header,0,header.Length);
                    var input=p.StandardOutput.BaseStream;
                    byte[] buf=new byte[65536];
                    while(connected()&&!socket.Poll(0,SelectMode.SelectRead)){
                        int count=input.Read(buf,0,buf.Length);
                        if(count<=0)break;
                        output.Write(buf,0,count);
                    }
                }finally{
                    try{p.StandardInput.Close();}catch(IOException){}
                    if(!p.WaitForExit(2200))p.Kill();
                }
            }
        }finally{Interlocked.Exchange(ref active,0);}
    }
}
