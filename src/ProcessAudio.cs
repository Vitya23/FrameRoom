// Local opt-in Windows process loopback for FrameRoom.
// No recording or audio endpoint fallback. Only current interactive applications can be selected.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static partial class ProcessAudio {
    internal const int MaxInputs=6;
    static readonly object Lock=new object();
    static readonly Dictionary<string,App> Offers=new Dictionary<string,App>();
    static int active;
    static readonly int desktopSession=Process.GetCurrentProcess().SessionId;
    static readonly int self=Process.GetCurrentProcess().Id;
    static readonly object viewChanged=new object();
    static volatile int[] viewProcesses=new int[0];
    internal static void KeepWebViewProcesses(List<int> processes){
        foreach(int pid in viewProcesses)if(!processes.Contains(pid))processes.Add(pid);
    }
    internal static void ProtectWebView(int[] processes){
        // The array identity is also the generation. Invalidate existing
        // approvals at call start, even if the process IDs look unchanged.
        lock(viewChanged){
            viewProcesses=processes;
            Monitor.PulseAll(viewChanged);
        }
    }

    [DllImport("ntdll.dll")] static extern int RtlGetVersion(ref OsVersion value);
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct OsVersion {
        public uint size,major,minor,build,platform;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)]public string label;
    }
    // The native mixer targets Windows 10 22H2 (19045.4046) and later.
    // Activation and Initialize must also succeed. No endpoint fallback.
    internal static bool CanTry(uint build,int revision){
        return build>19045 || (build==19045 && revision>=4046);
    }
    internal static uint WindowsBuild(){
        var v=new OsVersion {size=(uint)Marshal.SizeOf(typeof(OsVersion))};
        return RtlGetVersion(ref v)==0?v.build:0;
    }
    static bool Supported(){
        uint build=WindowsBuild();
        int revision=0;
        if(build==19045){
            try{
                using(var baseKey=Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.LocalMachine,
                        Environment.Is64BitOperatingSystem?Microsoft.Win32.RegistryView.Registry64:Microsoft.Win32.RegistryView.Registry32))
                using(var key=baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion")){
                    object value=key==null?null:key.GetValue("UBR");
                    if(value is int)revision=(int)value;
                }
            }catch(UnauthorizedAccessException){}catch(System.Security.SecurityException){}catch(IOException){}
        }
        return CanTry(build,revision);
    }
    sealed class App {
        public int id,windows;
        public long created;
        public string token,name;
    }
    delegate bool WindowVisitor(IntPtr window,IntPtr arg);
    [DllImport("user32.dll")]static extern bool EnumWindows(WindowVisitor callback,IntPtr data);
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]static extern int GetWindowTextLengthW(IntPtr window);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr window,out int pid);
    [DllImport("kernel32.dll",SetLastError=true)]static extern SafeProcessHandle OpenProcess(uint rights,bool inherit,int pid);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetProcessTimes(SafeProcessHandle p,out long created,out long exited,out long kernel,out long user);
    [DllImport("kernel32.dll")]static extern uint WaitForSingleObject(SafeProcessHandle process,uint ms);

    static long Created(SafeProcessHandle handle){
        long started,exited,kernel,user;
        return !handle.IsInvalid && GetProcessTimes(handle,out started,out exited,out kernel,out user)?started:0;
    }
    static void Add(Dictionary<int,App> apps,int pid,int windows=1){
        if(pid<=0 || pid==self)return;
        App app;
        if(apps.TryGetValue(pid,out app)){app.windows++;return;}
        try {
            using(var process=Process.GetProcessById(pid))
            using(var handle=OpenProcess(0x101000,false,pid)){
                if(process.SessionId!=desktopSession)return;
                long created=Created(handle);
                if(created==0)return;
                string name=process.ProcessName;
                switch(name.ToLowerInvariant()){
                    case "explorer":case "sihost":case "system":case "dwm":case "applicationframehost":
                    case "startmenuexperiencehost":case "shellexperiencehost":case "frameroom":return;
                }
                if(name.Length<1 || name.Length>96)return;
                apps.Add(pid,new App{id=pid,created=created,name=name,windows=windows});
            }
        } catch(ArgumentException){} catch(InvalidOperationException){} catch(System.ComponentModel.Win32Exception){}
    }
    // Treat the desktop Discord clients as a single exclusion, even in the tray.
    static readonly HashSet<string> DiscordNames=new HashSet<string>(StringComparer.OrdinalIgnoreCase){
        "Discord","DiscordPTB","DiscordCanary","DiscordDevelopment","Vesktop","ArmCord","Legcord","WebCord"
    };
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct ProcessEntry {
        public uint size,usage,id;
        public UIntPtr heap;
        public uint module,threads,parent;
        public int priority;
        public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)] public string file;
    }
    [DllImport("kernel32.dll")]static extern SafeFileHandle CreateToolhelp32Snapshot(uint flags,uint id);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern bool Process32FirstW(SafeFileHandle h,ref ProcessEntry entry);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool Process32NextW(SafeFileHandle h,ref ProcessEntry entry);

    // The optional handle comes from the selected Chrome window capture track.
    // Resolve only an exact top-level window in this session, never a title, size or focus match.
    internal static byte[] List(string window=null){
        var supported=Supported();
        var eligible=supported?MixerChoices():null;
        var apps=new Dictionary<int,App>();
        uint selected=0;
        int match=0;
        if(window!=null&&!UInt32.TryParse(window,System.Globalization.NumberStyles.None,
            System.Globalization.CultureInfo.InvariantCulture,out selected))selected=0;
        if(supported)EnumWindows(delegate(IntPtr w,IntPtr unused){
            int pid;
            if(IsWindowVisible(w)&&GetWindowTextLengthW(w)>0&&GetWindowThreadProcessId(w,out pid)!=0&&eligible.Contains(pid)){
                Add(apps,pid);
                if(selected!=0&&unchecked((uint)w.ToInt64())==selected)match=pid;
            }
            return true;
        },IntPtr.Zero);
        // Also offer audio-only apps (e.g. a player minimized to the tray).
        if(supported&&window==null)try{
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach(var app in apps.Values)names.Add(app.name);
            foreach(var pid in RenderProcesses())if(eligible.Contains(pid)&&!apps.ContainsKey(pid)){
                Add(apps,pid,0);
                App audio;
                if(apps.TryGetValue(pid,out audio)&&!names.Add(audio.name))apps.Remove(pid);
            }
        }catch(COMException){}catch(InvalidCastException){}
        var result=new List<object>();
        lock(Lock){
            var previous=new Dictionary<int,App>();
            foreach(var a in Offers.Values)previous[a.id]=a;
            Offers.Clear();
            foreach(var a in apps.Values){
                App old;
                bool discord=DiscordNames.Contains(a.name);
                a.token=previous.TryGetValue(a.id,out old)&&old.created==a.created?old.token:Guid.NewGuid().ToString("N");
                Offers.Add(a.token,a);
                if(window==null||match==a.id)
                    result.Add(new {key=a.token,name=a.name,windows=a.windows,discord});
            }
        }
        return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new { supported, max=MaxInputs, apps=result }));
    }

    static void BeginAudio(NetworkStream stream){
        var head=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\nConnection: close\r\n\r\n");
        stream.Write(head,0,head.Length);
    }

    // One POST response multiplexes all sources, reserving other browser connections for controls.
    // Header: source index, event (0 PCM, 1 ready, 2 ended, 3 heartbeat), stereo frame count LE16.
    internal static void Stream(Socket socket,NetworkStream stream,string requested,Func<bool> session){
        if(String.IsNullOrEmpty(requested)||requested.Length>MaxInputs*33||!session())return;
        var inputs=new List<App>();
        var seen=new HashSet<string>(StringComparer.Ordinal);
        lock(Lock){
            foreach(string key in requested.Split(',')){
                App a;
                if(key.Length!=32||inputs.Count>=MaxInputs||!seen.Add(key)||!Offers.TryGetValue(key,out a))return;
                inputs.Add(a);
            }
        }
        // A saved picker ticket predates this stream. Repeat the ancestry
        // check before opening it. Pipe.Open also validates process creation.
        var approved=viewProcesses;
        var eligible=MixerChoices();
        foreach(var input in inputs)if(!eligible.Contains(input.id))return;
        if(Interlocked.Increment(ref active)>2){Interlocked.Decrement(ref active);return;}
        var pipes=new Pipe[inputs.Count];
        var events=new List<WaitHandle>();
        try {
            BeginAudio(stream);
            for(int i=0;i<inputs.Count;i++){
                if(!session()||socket.Poll(0,SelectMode.SelectRead))return;
                pipes[i]=new Pipe();
                events.Add(pipes[i].signal);
                try{pipes[i].Open(inputs[i]);}
                catch(Exception){stream.Write(new byte[]{(byte)i,2,0,0},0,4);return;}
            }
            var wake=events.ToArray();
            stream.Write(new byte[]{255,1,0,0},0,4);
            var clock=Stopwatch.StartNew();
            var pulse=new byte[]{255,3,0,0};
            var buffer=new byte[4+4*8192];
            int left=pipes.Length;
            Action<byte[],int> write=(data,length)=>{
                if(approved==viewProcesses)stream.Write(data,0,length);
            };
            while(left>0 && session() && !socket.Poll(0,SelectMode.SelectRead)){
                WaitHandle.WaitAny(wake,50);
                bool recheck=approved!=viewProcesses;
                if(recheck){
                    // Revalidate all open trees once per change, never per
                    // packet. Unaffected selections keep their WASAPI pipe.
                    approved=viewProcesses;
                    eligible=MixerChoices();
                }
                for(int i=0;i<pipes.Length;i++){
                    var pipe=pipes[i];
                    if(pipe==null)continue;
                    if((recheck&&!eligible.Contains(inputs[i].id))||!pipe.SendPackets(write,buffer,i)){
                        stream.Write(new byte[]{(byte)i,2,0,0},0,4);
                        pipe.CloseClient();pipes[i]=null;left--;
                    }
                }
                if(clock.ElapsedMilliseconds>=850){stream.Write(pulse,0,pulse.Length);clock.Restart();}
            }
        } finally {
            foreach(var pipe in pipes)if(pipe!=null)pipe.CloseClient();
            foreach(var pipeEvent in events)pipeEvent.Close();
            Interlocked.Decrement(ref active);
        }
    }

    [StructLayout(LayoutKind.Sequential)] struct Params { public int type,pid,mode; }
    [StructLayout(LayoutKind.Sequential)] struct Blob { public uint length; public IntPtr bytes; }
    [StructLayout(LayoutKind.Sequential)] struct Variant { public ushort type,r1,r2,r3; public Blob blob; }
    [DllImport("Mmdevapi.dll",ExactSpelling=true,CharSet=CharSet.Unicode)]
    static extern int ActivateAudioInterfaceAsync(string path,ref Guid iid,ref Variant data,IAudioReady callback,out IAudioOperation operation);
    static IAudioClient StartClient(int pid){
        // Only ever open an individual process tree, including for the screen mixer.
        var param=new Params {type=1,pid=pid,mode=0};
        int size=Marshal.SizeOf(typeof(Params));
        var blob=new Blob {length=(uint)size,bytes=Marshal.AllocHGlobal(size)};
        var variant=new Variant {type=65,blob=blob}; // VT_BLOB
        var iid=typeof(IAudioClient).GUID;
        var done=new AudioReady();
        IAudioOperation op=null;
        try{
            Marshal.StructureToPtr(param,blob.bytes,false);
            Marshal.ThrowExceptionForHR(ActivateAudioInterfaceAsync(@"VAD\Process_Loopback",ref iid,ref variant,done,out op));
            return (IAudioClient)done.Get();
        } finally {
            Marshal.FreeHGlobal(blob.bytes);
            if(op!=null)Marshal.ReleaseComObject(op);
            GC.KeepAlive(done);
        }
    }
    [StructLayout(LayoutKind.Sequential,Pack=2)]
    struct Format {
        public ushort tag,channels;
        public uint rate,bytesPerSecond;
        public ushort block,bits,extra;
    }
    [ComImport,Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient {
        [PreserveSig]int Initialize(int mode,uint flags,long buffer,long period,ref Format format,IntPtr session);
        void GetBufferSize();void GetStreamLatency();void GetCurrentPadding();void IsFormatSupported();void GetMixFormat();void GetDevicePeriod();
        [PreserveSig]int Start();
        [PreserveSig]int Stop();
        void Reset();
        [PreserveSig]int SetEventHandle(IntPtr handle);
        [PreserveSig]int GetService(ref Guid iid,[MarshalAs(UnmanagedType.IUnknown)]out object service);
    }
    [ComImport,Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICapture {
        [PreserveSig]int GetBuffer(out IntPtr p,out uint frames,out uint flags,IntPtr position,IntPtr time);
        [PreserveSig]int ReleaseBuffer(uint frames);
        [PreserveSig]int GetNextPacketSize(out uint frames);
    }
    sealed class Pipe {
        internal readonly AutoResetEvent signal=new AutoResetEvent(false);
        SafeProcessHandle process;
        IAudioClient client;
        ICapture capture;
        internal void Open(App a){
            process=OpenProcess(0x101000,false,a.id); // synchronize + limited query
            if(Created(process)!=a.created||WaitForSingleObject(process,0)!=258)throw new InvalidOperationException();
            client=StartClient(a.id);
            var format=new Format{tag=1,channels=2,rate=48000,bytesPerSecond=192000,block=4,bits=16};
            const uint loopback=0x20000,events=0x40000,autoPcm=0x80000000;
            Marshal.ThrowExceptionForHR(client.Initialize(0,loopback|events|autoPcm,0,0,ref format,IntPtr.Zero));
            Marshal.ThrowExceptionForHR(client.SetEventHandle(signal.SafeWaitHandle.DangerousGetHandle()));
            Guid iid=typeof(ICapture).GUID;object service;
            Marshal.ThrowExceptionForHR(client.GetService(ref iid,out service));
            capture=(ICapture)service;
            Marshal.ThrowExceptionForHR(client.Start());
        }
        internal bool SendPackets(Action<byte[],int> write,byte[] buf,int index){
            if(WaitForSingleObject(process,0)!=258)return false;
            for(int i=0;i<8;i++){
                uint frames,flags;
                if(capture.GetNextPacketSize(out frames)<0)return false;
                if(frames==0)break;
                IntPtr p;
                int hr=capture.GetBuffer(out p,out frames,out flags,IntPtr.Zero,IntPtr.Zero);
                if(hr<0)return false;
                if(hr!=0)break;
                bool silent=(flags&2)!=0;
                int count;
                try {
                    if(frames==0||frames>8192)return false;
                    count=(int)frames*4;
                    if(!silent)Marshal.Copy(p,buf,4,count);
                } finally {Marshal.ThrowExceptionForHR(capture.ReleaseBuffer(frames));}
                if(silent)continue;
                buf[0]=(byte)index;buf[1]=0;buf[2]=(byte)frames;buf[3]=(byte)(frames>>8);
                if(WaitForSingleObject(process,0)!=258)return false;
                write(buf,count+4);
            }
            return true;
        }
        internal void CloseClient(){
            // A device may have disappeared. Always release the other inputs and process handles.
            try{if(client!=null)client.Stop();}catch(COMException){}
            try{if(capture!=null)Marshal.ReleaseComObject(capture);}catch(InvalidComObjectException){}
            try{if(client!=null)Marshal.ReleaseComObject(client);}catch(InvalidComObjectException){}
            if(process!=null)process.Dispose();
            capture=null;client=null;process=null;
        }
    }
}

// COM callbacks are public so .NET exposes their IIDs to the Windows audio service.
[ComImport,Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioOperation {
    [PreserveSig]int GetActivateResult(out int hr,[MarshalAs(UnmanagedType.IUnknown)]out object activated);
}
[ComVisible(true),Guid("41D949AB-9862-444A-80F6-C261334DA5EB"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioReady {
    [PreserveSig]int ActivateCompleted(IAudioOperation operation);
}
[ComVisible(true),Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioAgile {}
[ComVisible(true),ClassInterface(ClassInterfaceType.None)]
public sealed class AudioReady : IAudioReady,IAudioAgile {
    readonly object gate=new object();
    object client;
    bool ready;
    int result;
    public int ActivateCompleted(IAudioOperation op){
        lock(gate){
            try{
                int status=op.GetActivateResult(out result,out client);
                if(status<0)result=status;
            }catch(Exception e){result=e.HResult;}
            ready=true;Monitor.PulseAll(gate);
        }
        return 0;
    }
    internal object Get(){
        lock(gate){
            if(!ready&&!Monitor.Wait(gate,4200))throw new TimeoutException();
            Marshal.ThrowExceptionForHR(result);
            if(client==null)throw new InvalidOperationException();
            return client;
        }
    }
}
