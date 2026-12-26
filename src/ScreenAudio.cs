// Automatic screen audio. Enumerate render sessions, then open only allowed
// process trees. Never capture the entire endpoint and try to subtract a call.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static partial class ProcessAudio {
    [ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]class Devices{}
    [ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevices {void EnumAudioEndpoints(int flow,int mask,out IEndpoints endpoints);}
    [ComImport,Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IEndpoints {void GetCount(out uint count);void Item(uint index,out IEndpoint endpoint);}
    [ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IEndpoint {void Activate(ref Guid iid,int flags,IntPtr parameters,[MarshalAs(UnmanagedType.IUnknown)]out object manager);}
    [ComImport,Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISessionManager {
        void GetAudioSessionControl();void GetSimpleAudioVolume();
        void GetSessionEnumerator(out ISessions sessions);
    }
    [ComImport,Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISessions {void GetCount(out int count);void GetSession(int index,[MarshalAs(UnmanagedType.IUnknown)]out object session);}
    [ComImport,Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISession {
        void GetState(out int state);void GetDisplayName();void SetDisplayName();void GetIconPath();void SetIconPath();
        void GetGroupingParam();void SetGroupingParam();void RegisterNotification();void UnregisterNotification();
        void GetSessionIdentifier();void GetSessionInstanceIdentifier();
        [PreserveSig]int GetProcessId(out int pid);
        [PreserveSig]int IsSystemSoundsSession();
    }
    static void Release(object obj){
        if(obj!=null)Marshal.ReleaseComObject(obj);
    }
    // Only active output sessions with an unambiguous owner. A process can
    // play on several devices: its Windows loopback captures all of them once.
    static HashSet<int> RenderProcesses(){
        var ids=new HashSet<int>();
        var devices=(IDevices)new Devices();
        IEndpoints endpoints=null;
        try{
            uint count;
            devices.EnumAudioEndpoints(0,1,out endpoints);
            endpoints.GetCount(out count);
            for(uint i=0;i<count;i++){
                IEndpoint device=null;
                object manager=null;
                ISessions sessions=null;
                try{
                    endpoints.Item(i,out device);
                    var iid=typeof(ISessionManager).GUID;
                    device.Activate(ref iid,23,IntPtr.Zero,out manager);
                    ((ISessionManager)manager).GetSessionEnumerator(out sessions);
                    int n;sessions.GetCount(out n);
                    for(int j=0;j<n;j++){
                        object item=null;
                        try{
                            sessions.GetSession(j,out item);
                            var control=(ISession)item;
                            int state,pid;control.GetState(out state);
                            if(state==1&&control.IsSystemSoundsSession()==1&&
                               control.GetProcessId(out pid)==0&&pid>0)ids.Add(pid);
                        }catch(COMException){}finally{Release(item);}
                    }
                }catch(COMException){}finally{Release(sessions);Release(manager);Release(device);}
            }
        }finally{Release(endpoints);Release(devices);}
        return ids;
    }

    // No PIDs, window identifiers or transient capture tickets in saved rules.
    static HashSet<string> Rules(string value){
        if(String.IsNullOrEmpty(value)||value.Length>5000)throw new InvalidDataException();
        var names=new JavaScriptSerializer().Deserialize<string[]>(
            new UTF8Encoding(false,true).GetString(Convert.FromBase64String(value)));
        return BuildRules(names);
    }
    static HashSet<string> BuildRules(string[] names){
        if(names==null||names.Length>64)throw new InvalidDataException();
        var blocked=new HashSet<string>(DiscordNames,StringComparer.OrdinalIgnoreCase);
        foreach(var name in names){
            if(String.IsNullOrWhiteSpace(name)||name.Length>96||name.IndexOfAny(Path.GetInvalidFileNameChars())>=0)
                throw new InvalidDataException();
            blocked.Add(name);
        }
        return blocked;
    }
    static void ProtectHosts(HashSet<int> denied){
        // WASAPI includes a selected process's descendants. Protect the host
        // and its own WebView2 runtime, including a separate audio service.
        denied.Add(self);
        denied.UnionWith(viewProcesses);
    }
    static Dictionary<int,int> Snapshot(HashSet<string> blocked,HashSet<int> denied,Dictionary<int,string> names){
        ProtectHosts(denied);
        var parents=new Dictionary<int,int>();
        using(var snap=CreateToolhelp32Snapshot(2,0)){
            var e=new ProcessEntry {size=(uint)Marshal.SizeOf(typeof(ProcessEntry))};
            if(snap.IsInvalid||!Process32FirstW(snap,ref e))throw new IOException();
            do{
                int pid=(int)e.id;
                var name=e.file??"";
                if(name.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))name=name.Substring(0,name.Length-4);
                parents[pid]=(int)e.parent;
                if(names!=null)names[pid]=name;
                if(String.Equals(name,"FrameRoom",StringComparison.OrdinalIgnoreCase)||
                    (blocked!=null&&blocked.Contains(name)))denied.Add(pid);
            }while(Process32NextW(snap,ref e));
            if(Marshal.GetLastWin32Error()!=18)throw new IOException();
        }
        return parents;
    }
    static bool HasAncestor(int id,Dictionary<int,int> parents,HashSet<int> set){
        int parent;
        for(int depth=0;depth<128;depth++){
            if(!parents.TryGetValue(id,out parent)||parent<=0)return false;
            if(set.Contains(parent))return true;
            id=parent;
        }
        return true; // cyclic or ambiguous process tree
    }
    // Avoid both a child of an excluded program and a parent whose loopback
    // would include an excluded descendant. Keep independent siblings.
    static HashSet<int> Eligible(IEnumerable<int> playing,Dictionary<int,int> parents,HashSet<int> denied){
        var unsafeParents=new HashSet<int>();
        foreach(int pid in denied){
            int p=pid;
            while(parents.TryGetValue(p,out p)&&p>0&&unsafeParents.Add(p)){}
        }
        var candidates=new HashSet<int>();
        foreach(int pid in playing)if(parents.ContainsKey(pid)&&!denied.Contains(pid)&&
            !unsafeParents.Contains(pid)&&!HasAncestor(pid,parents,denied))candidates.Add(pid);
        return candidates;
    }
    // Manual selection keeps all independent choices, including sibling
    // browsers. It must never offer the app's own renderer or its ancestors.
    static HashSet<int> MixerChoices(){
        var denied=new HashSet<int>();
        var parents=Snapshot(null,denied,null);
        return Eligible(parents.Keys,parents,denied);
    }
    static HashSet<int> SelectRoots(HashSet<int> playing,Dictionary<int,int> parents,HashSet<int> denied){
        var candidates=Eligible(playing,parents,denied);
        var roots=new HashSet<int>();
        foreach(int pid in candidates)if(!HasAncestor(pid,parents,candidates))roots.Add(pid);
        return roots;
    }
    static Dictionary<int,App> Targets(HashSet<string> blocked,Dictionary<int,string> protectedTree){
        var playing=RenderProcesses();
        var denied=new HashSet<int>();
        var names=new Dictionary<int,string>();
        var parents=Snapshot(blocked,denied,names);
        // Keep a known helper excluded even when it outlives its parent.
        // This history is local to one capture and cleared when the process disappears.
        foreach(var old in protectedTree){
            string current;
            if(names.TryGetValue(old.Key,out current)&&String.Equals(old.Value,current,StringComparison.OrdinalIgnoreCase))
                denied.Add(old.Key);
        }
        protectedTree.Clear();
        foreach(var process in names)
            if(denied.Contains(process.Key)||HasAncestor(process.Key,parents,denied))
                protectedTree[process.Key]=process.Value;
        var verified=new Dictionary<int,App>();
        foreach(int id in playing){
            string name;
            if(!names.TryGetValue(id,out name))continue;
#if TEST
            // Tests must never send unrelated desktop audio into the test browser.
            if(!TestFeed.AudioProbe(name))continue;
#endif
            Add(verified,id,0);
            App a;
            if(verified.TryGetValue(id,out a)&&(!String.Equals(a.name,name,StringComparison.OrdinalIgnoreCase)||
                blocked.Contains(a.name)))denied.Add(id);
        }
        var roots=SelectRoots(new HashSet<int>(verified.Keys),parents,denied);
        var result=new Dictionary<int,App>();
        foreach(int id in roots)result[id]=verified[id];
        return result;
    }
    // Each stream owns its own gate. Do not hold that gate during WASAPI
    // activation or enumeration: a new player must not stall existing audio.
    sealed class ScreenMix {
        sealed class Input {
            internal App app;
            internal volatile bool stopped,failed;
        }
        readonly Input[] slots=new Input[24];
        readonly object output=new object();
        readonly NetworkStream stream;
        int[] approved;
        volatile bool closed;
        bool warned;
        internal ScreenMix(NetworkStream s){stream=s;}
        void Event(int index,int kind){
            stream.Write(new byte[]{(byte)index,(byte)kind,0,0},0,4);
        }
        void Capture(Input input,int index){
            var pipe=new Pipe();
            try{
                if(input.stopped||closed)return;
                pipe.Open(input.app);
                var buffer=new byte[4+4*8192];
                Action<byte[],int> send=(data,length)=>{
                    lock(output){
                        if(!input.stopped&&!closed&&approved==viewProcesses)stream.Write(data,0,length);
                    }
                };
                while(!input.stopped&&!closed){
                    pipe.signal.WaitOne(50);
                    if(!pipe.SendPackets(send,buffer,index))break;
                }
            }catch(Exception){input.failed=true;}
            finally{
                input.stopped=true;
                try{pipe.CloseClient();}catch(Exception){}
                pipe.signal.Close();
            }
        }
        void Update(Dictionary<int,App> next,int[] generation){
            lock(output){
                if(generation!=viewProcesses)return;
                bool failed=false;
                for(int i=0;i<slots.Length;i++){
                    Input input=slots[i];
                    if(input==null)continue;
                    App a;
                    if(next.TryGetValue(input.app.id,out a)&&a.created==input.app.created){
                        next.Remove(a.id);
                        if(!input.stopped)continue;
                        if(input.failed)failed=true;
                    }
                    input.stopped=true;slots[i]=null;
                    Event(i,2); // discard only the completed worklet queue
                }
                foreach(var app in next.Values){
                    int index=Array.IndexOf(slots,null);
                    if(index<0){failed=true;break;}
                    var input=slots[index]=new Input{app=app};
                    new Thread(()=>Capture(input,index)){IsBackground=true}.Start();
                }
                if(failed&&!warned){warned=true;Event(255,4);}
                approved=generation;
            }
        }
        internal void Run(Socket socket,HashSet<string> blocked,Func<bool> session){
            try{
                var protectedTree=new Dictionary<int,string>();
                var generation=viewProcesses;
                var snapshot=Targets(blocked,protectedTree);
                BeginAudio(stream);
                Event(255,1);
                int untilPulse=0;
                while(session()&&!socket.Poll(0,SelectMode.SelectRead)){
                    Update(snapshot,generation);
                    if(++untilPulse==3){
                        lock(output)Event(255,3);
                        untilPulse=0;
                    }
                    // Wake discovery early on a new exclusion list. No
                    // enumeration or extra locks in the PCM callback.
                    lock(viewChanged){
                        if(generation==viewProcesses)Monitor.Wait(viewChanged,300);
                        generation=viewProcesses;
                    }
                    if(!session()||socket.Poll(0,SelectMode.SelectRead))break;
                    snapshot=Targets(blocked,protectedTree);
                }
            }finally{
                lock(output){
                    closed=true;
                    foreach(var input in slots)if(input!=null)input.stopped=true;
                }
            }
        }
    }
    internal static void Filtered(Socket socket,NetworkStream stream,string requested,Func<bool> session){
        if(!session()||!Supported())return;
        var rules=Rules(requested);
        if(Interlocked.Increment(ref active)>2){Interlocked.Decrement(ref active);return;}
        try{new ScreenMix(stream).Run(socket,rules,session);}
        finally{Interlocked.Decrement(ref active);}
    }
}
