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

internal static class ProcessAudio {
    internal const int MaxInputs=6;
    static readonly object Lock=new object();
    static readonly Dictionary<string,App> Offers=new Dictionary<string,App>();
    static int active;
    static readonly int desktopSession=Process.GetCurrentProcess().SessionId;
    static readonly int self=Process.GetCurrentProcess().Id;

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
    static bool Supported(){
        var v=new OsVersion {size=(uint)Marshal.SizeOf(typeof(OsVersion))};
        if(RtlGetVersion(ref v)!=0)return false;
        int revision=0;
        if(v.build==19045){
            try{
                using(var baseKey=Microsoft.Win32.RegistryKey.OpenBaseKey(Microsoft.Win32.RegistryHive.LocalMachine,
                        Environment.Is64BitOperatingSystem?Microsoft.Win32.RegistryView.Registry64:Microsoft.Win32.RegistryView.Registry32))
                using(var key=baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion")){
                    object value=key==null?null:key.GetValue("UBR");
                    if(value is int)revision=(int)value;
                }
            }catch(UnauthorizedAccessException){}catch(System.Security.SecurityException){}catch(IOException){}
        }
        return CanTry(v.build,revision);
    }
    sealed class App {
        public int id,windows;
        public long created;
        public string token,name;
        public bool canExclude;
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
    // Electron keeps Discord's main process alive when its tray window is hidden.
    // Only the root of a Discord process tree can be excluded. Do not choose a
    // renderer or guess between independent copies.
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
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern bool Process32NextW(SafeFileHandle h,ref ProcessEntry entry);
    static HashSet<int> DiscordRoots(){
        var parents=new Dictionary<int,int>();
        using(var snap=CreateToolhelp32Snapshot(2,0)){
            var e=new ProcessEntry {size=(uint)Marshal.SizeOf(typeof(ProcessEntry))};
            if(!snap.IsInvalid&&Process32FirstW(snap,ref e))do{
                if(e.file!=null&&e.file.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)&&
                   DiscordNames.Contains(e.file.Substring(0,e.file.Length-4)))parents[(int)e.id]=(int)e.parent;
            }while(Process32NextW(snap,ref e));
        }
        var roots=new HashSet<int>();
        foreach(var pair in parents)if(!parents.ContainsKey(pair.Value))roots.Add(pair.Key);
        return roots;
    }
    // The optional handle comes from the selected Chrome window capture track.
    // Resolve only an exact top-level window in this session, never a title, size or focus match.
    internal static byte[] List(string window=null){
        var supported=Supported();
        var apps=new Dictionary<int,App>();
        uint selected=0;
        int match=0;
        if(window!=null&&!UInt32.TryParse(window,System.Globalization.NumberStyles.None,
            System.Globalization.CultureInfo.InvariantCulture,out selected))selected=0;
        if(supported)EnumWindows(delegate(IntPtr w,IntPtr unused){
            int pid;
            if(IsWindowVisible(w)&&GetWindowTextLengthW(w)>0&&GetWindowThreadProcessId(w,out pid)!=0){
                Add(apps,pid);
                if(selected!=0&&unchecked((uint)w.ToInt64())==selected)match=pid;
            }
            return true;
        },IntPtr.Zero);
        var roots=supported?DiscordRoots():new HashSet<int>();
        foreach(int id in roots)if(!apps.ContainsKey(id))Add(apps,id,0);
        var counts=new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);
        int discordCount=0;
        foreach(var a in apps.Values){
            int count;
            counts.TryGetValue(a.name,out count);counts[a.name]=count+1;
            if(DiscordNames.Contains(a.name)&&roots.Contains(a.id))discordCount++;
        }
        var result=new List<object>();
        lock(Lock){
            var previous=new Dictionary<int,App>();
            foreach(var a in Offers.Values)previous[a.id]=a;
            Offers.Clear();
            foreach(var a in apps.Values){
                App old;
                bool discord=DiscordNames.Contains(a.name);
                a.canExclude=discord?roots.Contains(a.id)&&discordCount==1:counts[a.name]==1;
                a.token=previous.TryGetValue(a.id,out old)&&old.created==a.created?old.token:Guid.NewGuid().ToString("N");
                Offers.Add(a.token,a);
                if(window==null||match==a.id)
                    result.Add(new { key=a.token, name=a.name, windows=a.windows, discord, canExclude=a.canExclude });
            }
        }
        return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new { supported, max=MaxInputs, apps=result }));
    }

    // One POST response multiplexes all sources, reserving other browser connections for controls.
    // Header: source index, event (0 PCM, 1 ready, 2 ended, 3 heartbeat), stereo frame count LE16.
    internal static void Stream(Socket socket,NetworkStream stream,string requested,bool exclude,Func<bool> session){
        if(String.IsNullOrEmpty(requested)||requested.Length>MaxInputs*33||!session())return;
        var inputs=new List<App>();
        var seen=new HashSet<string>(StringComparer.Ordinal);
        lock(Lock){
            foreach(string key in requested.Split(',')){
                App a;
                if(key.Length!=32||inputs.Count>=MaxInputs||!seen.Add(key)||!Offers.TryGetValue(key,out a))return;
                if(exclude&&(!a.canExclude||inputs.Count!=0))return;
                inputs.Add(a);
            }
        }
        if(Interlocked.Increment(ref active)>2){Interlocked.Decrement(ref active);return;}
        var pipes=new Pipe[inputs.Count];
        var events=new List<WaitHandle>();
        try {
            var head=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\nConnection: close\r\n\r\n");
            stream.Write(head,0,head.Length);
            for(int i=0;i<inputs.Count;i++){
                if(!session()||socket.Poll(0,SelectMode.SelectRead))return;
                pipes[i]=new Pipe();
                events.Add(pipes[i].signal);
                try{pipes[i].Open(inputs[i],exclude);}
                catch(Exception){stream.Write(new byte[]{(byte)i,2,0,0},0,4);return;}
            }
            var wake=events.ToArray();
            stream.Write(new byte[]{255,1,0,0},0,4);
            var clock=Stopwatch.StartNew();
            var pulse=new byte[]{255,3,0,0};
            var buffer=new byte[4+4*8192];
            int left=pipes.Length;
            while(left>0 && session() && !socket.Poll(0,SelectMode.SelectRead)){
                WaitHandle.WaitAny(wake,50);
                for(int i=0;i<pipes.Length;i++){
                    var pipe=pipes[i];
                    if(pipe==null)continue;
                    if(!pipe.SendPackets(stream,buffer,i)){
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
    static IAudioClient StartClient(int pid,bool exclude){
        // PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0, EXCLUDE_TARGET_PROCESS_TREE = 1.
        var param=new Params {type=1,pid=pid,mode=exclude?1:0};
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
        internal void Open(App a,bool exclude){
            process=OpenProcess(0x101000,false,a.id); // synchronize + limited query
            if(Created(process)!=a.created||WaitForSingleObject(process,0)!=258)throw new InvalidOperationException();
            client=StartClient(a.id,exclude);
            var format=new Format{tag=1,channels=2,rate=48000,bytesPerSecond=192000,block=4,bits=16};
            const uint loopback=0x20000,events=0x40000,autoPcm=0x80000000;
            Marshal.ThrowExceptionForHR(client.Initialize(0,loopback|events|autoPcm,0,0,ref format,IntPtr.Zero));
            Marshal.ThrowExceptionForHR(client.SetEventHandle(signal.SafeWaitHandle.DangerousGetHandle()));
            Guid iid=typeof(ICapture).GUID;object service;
            Marshal.ThrowExceptionForHR(client.GetService(ref iid,out service));
            capture=(ICapture)service;
            Marshal.ThrowExceptionForHR(client.Start());
        }
        internal bool SendPackets(NetworkStream stream,byte[] buf,int index){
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
                stream.Write(buf,0,count+4);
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
