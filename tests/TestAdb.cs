// Offline stand-in for adb. It accepts loopback clients only and never uses a phone.
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Text;
internal class TestAdb {
    static void Put(Stream socket,params byte[] b){socket.Write(b,0,b.Length);}
    static void Word(Stream socket,int n){Put(socket,(byte)(n>>24),(byte)(n>>16),(byte)(n>>8),(byte)n);}
    static void Packet(Stream s,byte flag,byte[] data){
        Put(s,flag,0,0,0,0,0,0,0);Word(s,data.Length);Put(s,data);
    }
    static void Frame(Stream s,int width,int height,string file){
        var b=File.ReadAllBytes(Path.Combine(Environment.GetEnvironmentVariable("FR_TEST_MEDIA"),file));
        Put(s,128,0,0,0);Word(s,width);Word(s,height);
        int i=4;
        while(i<b.Length-5&&!(b[i]==0&&b[i+1]==0&&b[i+2]==1&&(b[i+3]&31)==5))i++;
        if(i>=b.Length-5)throw new IOException();
        if(b[i-1]==0)i--;
        var config=new byte[i];Array.Copy(b,config,i);
        var key=new byte[b.Length-i];Array.Copy(b,i,key,0,key.Length);
        Packet(s,64,config);Packet(s,32,key);
    }
    static void Mirror(int port,bool usb){
        var listener=new TcpListener(IPAddress.Loopback,port);listener.Start();
        using(var v=listener.AcceptTcpClient()){
            var video=v.GetStream();Put(video,0);
            using(var a=listener.AcceptTcpClient()){
                listener.Stop();
                var audio=a.GetStream();
                Put(video,Encoding.ASCII.GetBytes("h264"));
                if(usb)Word(audio,0);else Put(audio,0,114,97,119);
                Frame(video,360,640,"portrait.h264");
                for(int i=0;i<160;i++){
                    if(i==37)Frame(video,640,360,"landscape.h264");
                    if(!usb)Packet(audio,0,new byte[3840]);
                    if(v.Client.Poll(0,SelectMode.SelectRead))break;
                    Thread.Sleep(20);
                }
            }
        }
    }
    static int Main(string[] args){
        try{
            string cmd=string.Join(" ",args);
            if(args[0]=="-P"&&cmd.EndsWith("server nodaemon")){
                var daemon=new TcpListener(IPAddress.Loopback,int.Parse(args[1]));
                daemon.Start();using(daemon.AcceptTcpClient()){}
                Thread.Sleep(65000);return 0;
            }
            if(args[0]!="-H"||args[1]!="127.0.0.1"||args[2]!="-P")return 3;
            string folder=Environment.GetEnvironmentVariable("FR_TEST_MEDIA");
            if(args[4]=="mdns"&&args[5]=="services"){
                if(Environment.GetEnvironmentVariable("ADB_MDNS")!="1"||
                   Environment.GetEnvironmentVariable("ADB_MDNS_AUTO_CONNECT")!="0")return 7;
                Console.WriteLine("List of discovered mdns services");
                Console.WriteLine(File.ReadAllText(Path.Combine(folder,"services.txt")));
                return 0;
            }
            if(Environment.GetEnvironmentVariable("ADB_MDNS")!="0")return 8;
            if(args[4]=="pair"){
                if(args.Length!=6)return 4;
                string code=Console.ReadLine();
                if(args[5].EndsWith(":37773")&&code!=null&&code.Length==16){
                    File.WriteAllText(Path.Combine(folder,"qr-paired.txt"),"yes");
                }else if(code!="000777")return 4;
                Console.WriteLine("Successfully paired to simulated Android");return 0;
            }
            if(args[4]=="connect"){
                File.WriteAllText(Path.Combine(folder,"connected.txt"),args[5]);
                return args[5]==File.ReadAllText(Path.Combine(folder,"expected.txt"))?0:9;
            }
            if(cmd.EndsWith("wait-for-device"))return 0;
            if(cmd.EndsWith("get-state")){Console.WriteLine("device");return 0;}
            if(cmd.Contains(" forward tcp:0 localabstract:scrcpy_")){
                var tmp=new TcpListener(IPAddress.Loopback,0);
                tmp.Start();int port=((IPEndPoint)tmp.LocalEndpoint).Port;tmp.Stop();
                File.WriteAllText(args[3]+".port",port.ToString());Console.WriteLine(port);return 0;
            }
            if(cmd.Contains(" push scrcpy-server /data/local/tmp/frameroom-"))return 0;
            if(cmd.Contains(" shell CLASSPATH=")&&cmd.Contains("control=false")&&cmd.Contains("clipboard_autosync=false")&&
               cmd.Contains("scrcpy.Server 5.2")&&cmd.Contains("audio_codec=raw")&&cmd.Contains("max_size=1920 max_fps=60")){
                var f=args[3]+".port";int port=int.Parse(File.ReadAllText(f));File.Delete(f);
                Mirror(port,args[4]=="-d");return 0;
            }
        }catch(Exception){return 5;}
        return 6;
    }
}
