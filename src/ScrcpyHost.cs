// View-only scrcpy 5.2 integration. No control socket, input, clipboard,
// persistent TCP debugging, or shell provided by a user.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

internal static class ScrcpyHost {
    const string Version="5.2";
    const int MaxFrame=8*1024*1024;
    internal sealed class Adb : IDisposable {
        // Also close the private bridge if FrameRoom exits unexpectedly.
        [StructLayout(LayoutKind.Sequential)]
        struct JobLimits {
            public long perProcessTime,perJobTime;
            public uint flags;
            public UIntPtr minSet,maxSet;
            public uint processCount;
            public UIntPtr affinity;
            public uint priority,scheduling;
            public ulong reads,writes,other,bytesRead,bytesWritten,bytesOther;
            public UIntPtr processMemory,jobMemory,peakProcess,peakJob;
        }
        [DllImport("kernel32.dll")]
        static extern SafeFileHandle CreateJobObjectW(IntPtr attributes,IntPtr name);
        [DllImport("kernel32.dll")]
        static extern bool SetInformationJobObject(SafeFileHandle job,int type,ref JobLimits limits,int size);
        [DllImport("kernel32.dll")]
        static extern bool AssignProcessToJobObject(SafeFileHandle job,IntPtr process);
        SafeFileHandle job;
        readonly List<FileStream> held=new List<FileStream>();
        readonly Func<bool> alive;
        readonly bool discover;
        readonly string root;
        readonly int port;
        Process daemon;
        internal string device;

        // Keep the embedded binaries locked against replacement for the whole session.
        void Extract(string file) {
            byte[] data=Updates.Resource("phone/"+file);
            var path=Path.Combine(root,file);
            if(!File.Exists(path)){
                using(var writer=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    writer.Write(data,0,data.Length);
            }
            var handle=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
            held.Add(handle);
            using(var sha=SHA256.Create())
                if(handle.Length!=data.Length||BitConverter.ToString(sha.ComputeHash(handle))!=BitConverter.ToString(sha.ComputeHash(data)))
                    throw new InvalidDataException();
        }
        internal Adb(Func<bool> active,bool usb=false,bool discovery=false) {
            alive=active;
            discover=discovery;
#if TEST
            root=AppDomain.CurrentDomain.BaseDirectory;
#else
            root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FrameRoom","Android","scrcpy-"+Version);
#endif
            Directory.CreateDirectory(root);
            try{
                foreach(var file in new[]{"AdbWinApi.dll","AdbWinUsbApi.dll","adb.exe","scrcpy-server"})Extract(file);
                job=CreateJobObjectW(IntPtr.Zero,IntPtr.Zero);
                var limits=new JobLimits{flags=0x2000}; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                if(job.IsInvalid||!SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(limits)))throw new IOException();
                // A private foreground server avoids resetting an existing Android Studio session.
                var temp=new TcpListener(IPAddress.Loopback,0);
                try{
                    temp.Start();
                    port=((IPEndPoint)temp.LocalEndpoint).Port;
                }finally{temp.Stop();}
                daemon=Start("-P "+port+(usb?"":" --one-device FrameRoom-WiFi-only")+" server nodaemon",true);
                var wait=Stopwatch.StartNew();
                while(alive()&&!daemon.HasExited&&wait.ElapsedMilliseconds<6000){
                    using(var probe=new TcpClient()){
                        try{probe.Connect(IPAddress.Loopback,port);return;}
                        catch(SocketException){Thread.Sleep(45);}
                    }
                }
                throw new IOException();
            }catch{Dispose();throw;}
        }
        Process Start(string args,bool server=false){
            if(!alive()||(!server&&daemon.HasExited))throw new IOException();
#if TEST
            const string program="TestAdb.exe";
#else
            const string program="adb.exe";
#endif
            var info=new ProcessStartInfo(Path.Combine(root,program),
                (server?"":"-H 127.0.0.1 -P "+port+" ")+args){
                WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
                RedirectStandardOutput=true,RedirectStandardError=true
            };
            foreach(string name in new[]{"ADB_SERVER_SOCKET","ANDROID_SERIAL","ADB_TRACE","ADB_VENDOR_KEYS","ANDROID_ADB_SERVER_PORT","ANDROID_ADB_SERVER_ADDRESS"})
                info.EnvironmentVariables.Remove(name);
            info.EnvironmentVariables["ADB_MDNS_AUTO_CONNECT"]="0";
            info.EnvironmentVariables["ADB_MDNS"]=discover?"1":"0";
            info.EnvironmentVariables["ADB_LOCAL_TRANSPORT_MAX_PORT"]="0";
            var p=Process.Start(info);
            if(server&&!AssignProcessToJobObject(job,p.Handle)){
                Stop(p);
                throw new IOException();
            }
            p.BeginErrorReadLine();
            if(server)p.BeginOutputReadLine();
            return p;
        }
        static void Stop(Process p){
            if(p==null)return;
            try{if(!p.HasExited){p.Kill();p.WaitForExit(1000);}}catch(Exception){}
            p.Dispose();
        }
        internal string Run(string args,int timeout=10000,string pin=null){
            var p=Start(args);
            try{
                var read=p.StandardOutput.ReadToEndAsync();
                if(pin!=null){p.StandardInput.WriteLine(pin);p.StandardInput.Flush();}
                p.StandardInput.Close();
                var wait=Stopwatch.StartNew();
                while(!p.WaitForExit(80)){
                    if(!alive()||daemon.HasExited||wait.ElapsedMilliseconds>timeout)throw new IOException();
                }
                if(p.ExitCode!=0||!read.Wait(1200))throw new IOException();
                return read.Result.Trim();
            }finally{Stop(p);}
        }
        // Resolve the opaque picker value again on the fresh, private ADB
        // server. Only use a transport ID obtained from that same server.
        internal Dictionary<string,string[]> Phones(){
            var list=new Dictionary<string,string[]>();
            var watch=Stopwatch.StartNew();
            do {
                list.Clear();
                foreach(string line in Run("devices -l",3000).Split('\n')){
                    var fields=line.Trim().Split(new[]{' ','\t'},StringSplitOptions.RemoveEmptyEntries);
                    if(fields.Length<3||fields[1]!="device"||fields[0].Length>128||
                       !System.Text.RegularExpressions.Regex.IsMatch(fields[0],@"\A[A-Za-z0-9_-]+\z")||
                       fields[0].StartsWith("emulator-"))continue;
                    string label="Android",transport="";
                    foreach(string field in fields){
                        if(field.StartsWith("model:")&&field.Length>6&&field.Length<55)
                            label=field.Substring(6).Replace('_',' ');
                        if(field.StartsWith("transport_id:"))transport=field.Substring(13);
                    }
                    if(!System.Text.RegularExpressions.Regex.IsMatch(transport,@"\A[1-9][0-9]{0,8}\z"))continue;
                    string token;
                    using(var hash=SHA256.Create())token="usb"+BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(fields[0])),0,12).Replace("-","");
                    if(list.ContainsKey(token))throw new IOException();
                    list[token]=new[]{label+" · "+token.Substring(23),transport};
                    if(list.Count>=16)break;
                }
                if(list.Count>0&&watch.ElapsedMilliseconds>700)break;
                Thread.Sleep(200);
            }while(alive()&&watch.ElapsedMilliseconds<3500);
            return list;
        }
        internal void Connect(string target){
            if(target=="usb"){
                device="-d ";
                Run(device+"wait-for-device",45000);
            }else if(target.StartsWith("usb")){
                string[] selected;
                if(!Phones().TryGetValue(target,out selected))throw new IOException();
                device="-t "+selected[1]+" ";
            }else{
                device="-s "+target+" ";
                Run("connect "+target,12000);
            }
            if(Run(device+"get-state")!="device")throw new IOException();
            if(!target.StartsWith("usb"))WirelessDiscovery.Remember(target.Split(':')[0]);
        }
        Process shell;
        internal int StartVideo(int height,int fps){
            string id=(BitConverter.ToUInt32(Guid.NewGuid().ToByteArray(),0)&0x7fffffff).ToString("x8");
            string jar="/data/local/tmp/frameroom-"+id+".jar";
            int forward;
            if(!int.TryParse(Run(device+"forward tcp:0 localabstract:scrcpy_"+id),out forward)||forward<1024||forward>65535)
                throw new IOException();
            Run(device+"push scrcpy-server "+jar,15000);
            int size=height==720?1280:height==1080?1920:2560;
            int mbps=height==720?6:height==1080?12:20;
            if(fps==30)mbps=mbps*2/3;
            shell=Start(device+"shell CLASSPATH="+jar+" app_process / com.genymobile.scrcpy.Server "+Version+
                " scid="+id+" tunnel_forward=true control=false clipboard_autosync=false power_on=false"+
                " video_codec=h264 audio_codec=raw audio_source=output max_size="+size+" max_fps="+fps+
                " video_bit_rate="+(mbps*1000000)+" send_device_meta=false send_frame_meta=true"+
                " send_stream_meta=true send_dummy_byte=true cleanup=true log_level=warn");
            shell.BeginOutputReadLine();
            return forward;
        }
        internal bool Live(){return alive()&&!daemon.HasExited&&shell!=null&&!shell.HasExited;}
        public void Dispose(){
            if(shell!=null)shell.WaitForExit(400);
            Stop(shell);
            // Closing our own server removes its forwards and connections only.
            Stop(daemon);
            if(job!=null)job.Dispose();
            foreach(var f in held)f.Dispose();
        }
    }

    internal static bool Pair(string address,string pin,Func<bool> alive){
        try{
            using(var adb=new Adb(alive)){
                return adb.Run("pair "+address,20000,pin).IndexOf("Successfully paired",StringComparison.OrdinalIgnoreCase)>=0;
            }
        }catch(Exception){return false;}
    }
    static void Read(Stream s,byte[] buf,int offset,int count){
        while(count>0){
            int n=s.Read(buf,offset,count);
            if(n<=0)throw new EndOfStreamException();
            offset+=n;count-=n;
        }
    }
    static int Number(byte[] b,int i){return (b[i]<<24)|(b[i+1]<<16)|(b[i+2]<<8)|b[i+3];}
    static void Mark(BinaryWriter output,char tag){
        output.Write((byte)tag);output.Write(0);
    }
    internal sealed class StreamReader52 {
        readonly bool video;
        readonly byte[] head=new byte[12];
        byte[] payload=new byte[65536],config;
        bool header=true,key;
        internal StreamReader52(bool isVideo){video=isVideo;}
        // scrcpy 5.2 sends a codec id and 12-byte big-endian headers.
        // Session headers (including rotations) carry dimensions, not a payload.
        internal bool Next(Stream stream,BinaryWriter panel){
            if(header){
                Read(stream,head,0,4);header=false;
                int codec=Number(head,0);
                if(!video&&codec==0){Mark(panel,'M');return false;}
                if(codec!=(video?0x68323634:0x00726177))throw new InvalidDataException();
                if(video)Mark(panel,'S');
                return true;
            }
            Read(stream,head,0,12);
            int size=Number(head,8);
            if((head[0]&128)!=0){
                if(!video||Number(head,4)<1||Number(head,4)>8192||size<1||size>8192)throw new InvalidDataException();
                config=null;key=false;return true;
            }
            if(size<1||size>(video?MaxFrame:65536)||(!video&&size%4!=0))throw new InvalidDataException();
            if(video&&(head[0]&64)!=0){
                if(size>65536)throw new InvalidDataException();
                config=new byte[size];Read(stream,config,0,size);
                return true;
            }
            bool idr=video&&(head[0]&32)!=0;
            int prefix=idr&&config!=null?config.Length:0;
            if(size+prefix>MaxFrame)throw new InvalidDataException();
            if(payload.Length<size+prefix)payload=new byte[size+prefix];
            if(prefix>0)Buffer.BlockCopy(config,0,payload,0,prefix);
            Read(stream,payload,prefix,size);
            if(idr)key=true;
            if(video&&!key)return true;
            panel.Write((byte)(video?(idr?'K':'V'):'A'));
            panel.Write(size+prefix);panel.Write(payload,0,size+prefix);
            return true;
        }
    }
    static TcpClient Video(int port,Func<bool> live){
        var wait=Stopwatch.StartNew();
        while(live()&&wait.ElapsedMilliseconds<12500){
            var tcp=new TcpClient{NoDelay=true,ReceiveTimeout=1800};
            try{
                tcp.Connect(IPAddress.Loopback,port);
                if(tcp.GetStream().ReadByte()==0)return tcp;
            }catch(SocketException){}catch(IOException){}
            tcp.Close();Thread.Sleep(65);
        }
        throw new IOException();
    }
    internal static void Relay(TcpClient video,TcpClient audio,BinaryWriter panel,Func<bool> live){
        var v=new StreamReader52(true);
        var a=new StreamReader52(false);
        var sockets=new List<Socket>(2);
        bool sound=true;
        var first=Stopwatch.StartNew();
        while(live()&&!video.Client.Poll(100000,SelectMode.SelectRead))
            if(first.ElapsedMilliseconds>12000)throw new IOException();
        if(!live())return;
        v.Next(video.GetStream(),panel);
        while(live()){
            sockets.Clear();sockets.Add(video.Client);
            if(sound)sockets.Add(audio.Client);
            Socket.Select(sockets,null,null,150000);
            if(sockets.Contains(video.Client))v.Next(video.GetStream(),panel);
            if(sound&&sockets.Contains(audio.Client)){
                try{sound=a.Next(audio.GetStream(),panel);}
                catch(IOException){sound=false;Mark(panel,'M');}
                if(!sound)audio.Close();
            }
        }
    }
    internal static void Receive(Stream output,string target,int height,int fps,Func<bool> alive){
        using(var panel=new BinaryWriter(output,Encoding.ASCII,true)){
            panel.Write(Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n"+
                "Cache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\n"+
                "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"));
            char error=target.StartsWith("usb")?'U':'D';
            try{
                using(var adb=new Adb(alive,target.StartsWith("usb"))){
                    adb.Connect(target);error='B';
                    Mark(panel,'W');
                    int port=adb.StartVideo(height,fps);
                    using(var video=Video(port,adb.Live))
                    using(var audio=new TcpClient{NoDelay=true,ReceiveTimeout=2500}){
                        audio.Connect(IPAddress.Loopback,port);
                        error='L';
                        Relay(video,audio,panel,adb.Live);
                    }
                }
            }catch(Exception){}
            if(alive())Mark(panel,error);
        }
    }
}
