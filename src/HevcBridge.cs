// One local document and one native encoder at a time.
// No native handles, file paths, input devices or caller-supplied byte counts.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32.SafeHandles;

// Per-worker one-shot timer. No process-wide timer resolution changes.
internal sealed class FrameTimer : IDisposable {
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern SafeWaitHandle CreateWaitableTimerExW(IntPtr attributes,IntPtr name,uint flags,uint access);
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern bool SetWaitableTimer(SafeWaitHandle timer,ref long due,int period,IntPtr callback,IntPtr state,bool resume);
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern uint WaitForSingleObject(SafeWaitHandle timer,uint timeout);
    const uint HighResolution=2,Synchronize=0x100000,ModifyState=2;
    readonly SafeWaitHandle timer=CreateWaitableTimerExW(IntPtr.Zero,IntPtr.Zero,HighResolution,Synchronize|ModifyState);
    internal bool Wait(int microseconds){
        long due=-10L*microseconds;
        return !timer.IsInvalid&&SetWaitableTimer(timer,ref due,0,IntPtr.Zero,IntPtr.Zero,false)&&WaitForSingleObject(timer,50)==0;
    }
    public void Dispose(){timer.Dispose();}
}

internal sealed class HevcBridge : IDisposable {
    const int Slots=3,MaxFrame=4*1024*1024;
    const long MaxStamp=9007199254740991L;
    // Resolve only this verified module's exports and only on the encoder
    // worker. Windows N without Media Foundation can still use other codecs.
    sealed class Encoder {
        internal delegate IntPtr Start(int width,int height,int fps,int kbits);
        internal delegate int Submit(IntPtr ctx,IntPtr pixels,int length,long timestamp,int forceKey);
        internal delegate int Receive(IntPtr ctx,IntPtr dst,int capacity,out long timestamp,out int key);
        internal delegate int Transform(IntPtr src,IntPtr dst,int width,int height,int format);
        internal delegate void Stop(IntPtr ctx);
        [DllImport("kernel32.dll",ExactSpelling=true)]
        static extern IntPtr GetProcAddress(IntPtr dll,string name);
        readonly IntPtr module=DesktopRuntime.LoadEncoder();
        T Export<T>(string name) where T:class{
            return Marshal.GetDelegateForFunctionPointer<T>(GetProcAddress(module,name));
        }
        internal readonly Start Open;
        internal readonly Submit Push;
        internal readonly Receive Read;
        internal readonly Transform Convert;
        internal readonly Stop Close;
        internal Encoder(){
            Open=Export<Start>("HevcOpen");Push=Export<Submit>("HevcPush");
            Read=Export<Receive>("HevcRead");Convert=Export<Transform>("HevcConvert");
            Close=Export<Stop>("HevcClose");
        }
    }
    static readonly Lazy<Encoder> Native=new Lazy<Encoder>(()=>new Encoder());
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern IntPtr MapViewOfFile(SafeHandle handle,uint access,uint high,uint low,UIntPtr bytes);
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern bool UnmapViewOfFile(IntPtr address);

    sealed class Frame {
        internal int Slot,Key,Format;
        internal long Stamp;
    }
    sealed class Session {
        internal string Id;
        internal int Width,Height,Fps,Kbits,Stride;
        internal long Last=-1;
        internal bool Started;
        internal IntPtr Address;
        internal readonly Queue<Frame> Queue=new Queue<Frame>(Slots);
        internal readonly bool[] Inputs=new bool[Slots];
        // 0 free, 1 queued for the UI thread, 2 posted and awaiting an ack.
        internal readonly byte[] Outputs=new byte[Slots];
    }
    readonly CoreWebView2 core;
    readonly Control ui;
    readonly string home;
    readonly object gate=new object();
    Thread worker;
    Session current;
    bool disposed;

    internal HevcBridge(CoreWebView2 core,Control ui,string home){
        this.core=core;this.ui=ui;this.home=home;
        core.WebMessageReceived+=Message;
        core.NavigationStarting+=Navigating;
        core.ProcessFailed+=ProcessFailed;
    }
    void Navigating(object sender,CoreWebView2NavigationStartingEventArgs e){
        if(!e.Cancel)Stop(null);
    }
    void ProcessFailed(object sender,CoreWebView2ProcessFailedEventArgs e){
        Session s;
        lock(gate)s=current;
        if(s!=null)Fail(s);
    }
    void Stop(Session s){
        lock(gate){
            if(s!=null&&s!=current)return;
            current=null;Monitor.Pulse(gate);
        }
    }
    public void Dispose(){
        lock(gate){
            if(disposed)return;
            disposed=true;current=null;Monitor.Pulse(gate);
        }
        // Never wait for the GPU driver on the window thread.
        try{
            core.WebMessageReceived-=Message;
            core.NavigationStarting-=Navigating;
            core.ProcessFailed-=ProcessFailed;
        }catch(Exception){}
    }
    static bool ValidId(string id){
        if(id.Length!=32)return false;
        foreach(char c in id)if(!((c>='0'&&c<='9')||(c>='a'&&c<='f')))return false;
        return true;
    }
    static long Number(string value,long limit){
        if(value.Length==0||value.Length>16)return -1;
        long n=0;
        foreach(char c in value){
            if(c<'0'||c>'9')return -1;
            n=n*10+c-'0';
            if(n>limit)return -1;
        }
        return n;
    }
    void Error(string id){
        try{if(!disposed&&core.Source==home)core.PostWebMessageAsString("fr-hevc error "+id);}catch(Exception){}
    }
    void Fail(Session s){
        lock(gate){if(current!=s)return;current=null;Monitor.Pulse(gate);}
        Error(s.Id);
    }
    void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        string text;
        try{
            if(disposed||e.Source!=home||core.Source!=home)return;
            text=e.TryGetWebMessageAsString();
        }catch(Exception){return;}
        if(text==null||text.Length>128||!text.StartsWith("fr-hevc ",StringComparison.Ordinal))return;
        string[] p=text.Split(' ');
        if(p.Length<3||!ValidId(p[2]))return;
        string op=p[1],id=p[2];
        if(op=="open"){
            if(p.Length!=7){Error(id);return;}
            int w=(int)Number(p[3],2560),h=(int)Number(p[4],2560);
            int fps=(int)Number(p[5],60),rate=(int)Number(p[6],22000);
            if(w<2||h<2||((w|h)&1)!=0||Math.Min(w,h)>1440||(fps!=30&&fps!=60)||rate<1){
                Error(id);return;
            }
            lock(gate){
                if(disposed||current!=null&&current.Id==id)return;
                if(worker==null){
                    worker=new Thread(Work){Name="FrameRoom HEVC",IsBackground=true};
                    worker.Start();
                }
                current=new Session{Id=id,Width=w,Height=h,Fps=fps,Kbits=rate,Stride=Math.Max(w*h*4,MaxFrame)};
                Monitor.Pulse(gate);
            }
            return;
        }
        Session s;
        lock(gate){
            s=current;
            if(s==null||s.Id!=id)return;
            if(op=="close"&&p.Length==3){Stop(s);return;}
            int slot=p.Length>3?(int)Number(p[3],Slots-1):-1;
            if(op=="ack"&&p.Length==4&&slot>=0&&s.Outputs[slot]==2){
                s.Outputs[slot]=0;Monitor.Pulse(gate);return;
            }
            if(op=="push"&&p.Length==7&&slot>=0&&s.Address!=IntPtr.Zero&&!s.Inputs[slot]){
                long stamp=Number(p[4],MaxStamp);
                int key=(int)Number(p[5],1),format=(int)Number(p[6],3);
                if(stamp>s.Last&&key>=0&&format>=0){
                    s.Inputs[slot]=true;s.Last=stamp;
                    s.Queue.Enqueue(new Frame{Slot=slot,Stamp=stamp,Key=key,Format=format});
                    Monitor.Pulse(gate);return;
                }
            }
        }
        Fail(s);
    }

    // CoreWebView2 and the SDK buffer object stay on the UI thread. Check the
    // session object as well as the URL on every delayed callback, even on reload.
    void Post(Session s,Action action){
        try{
            ui.BeginInvoke(new Action(delegate{
                lock(gate)if(s!=current)return;
                try{
                    if(core.Source!=home){Stop(s);return;}
                    action();
                }catch(Exception){Fail(s);}
            }));
        }catch(InvalidOperationException){Stop(s);}
    }
    void Share(Session s){
        int total=checked(2*Slots*s.Stride);
        using(var buffer=core.Environment.CreateSharedBuffer((ulong)total)){
            if(buffer.Size!=(ulong)total)throw new InvalidOperationException();
            // Own an independent OS view. Both JS and the native encoder can
            // keep their views after the UI releases its WebView2 mapping.
            IntPtr view=MapViewOfFile(buffer.FileMappingHandle,2,0,0,(UIntPtr)total);
            if(view==IntPtr.Zero)throw new InvalidOperationException();
            try{
                string data="{\"type\":\"fr-hevc\",\"id\":\""+s.Id+"\",\"stride\":"+
                    s.Stride.ToString(CultureInfo.InvariantCulture)+"}";
                core.PostSharedBufferToScript(buffer,CoreWebView2SharedBufferAccess.ReadWrite,data);
                lock(gate){
                    if(current!=s)return;
                    s.Address=view;view=IntPtr.Zero;Monitor.Pulse(gate);
                }
            }finally{if(view!=IntPtr.Zero)UnmapViewOfFile(view);}
        }
    }
    void Free(Session s,int slot){
        Post(s,delegate{
            lock(gate)s.Inputs[slot]=false;
            core.PostWebMessageAsString("fr-hevc free "+s.Id+" "+slot);
        });
    }
    void Chunk(Session s,int slot,long stamp,int key,int length){
        lock(gate)s.Outputs[slot]=1;
        Post(s,delegate{
            lock(gate)s.Outputs[slot]=2;
            core.PostWebMessageAsString(string.Format(CultureInfo.InvariantCulture,
                "fr-hevc chunk {0} {1} {2} {3} {4}",s.Id,slot,stamp,key,length));
        });
    }
    void Work(){
        for(;;){
            Session s;
            lock(gate){
                while(!disposed&&(current==null||current.Started))Monitor.Wait(gate);
                if(disposed)return;
                s=current;s.Started=true;
            }
            try{Encode(s);}
            catch(Exception){Post(s,delegate{Fail(s);});}
        }
    }
    void Encode(Session s){
        var codec=Native.Value;
        IntPtr ctx=IntPtr.Zero,temp=IntPtr.Zero;
        int length=checked(s.Width*s.Height*3/2);
        var timer=new FrameTimer();
        try{
            ctx=codec.Open(s.Width,s.Height,s.Fps,s.Kbits);
            if(ctx==IntPtr.Zero)throw new InvalidOperationException();
            Post(s,delegate{Share(s);});
            lock(gate){
                while(current==s&&s.Address==IntPtr.Zero)Monitor.Wait(gate);
                if(current!=s)return;
            }
            Frame next=null;
            IntPtr input=IntPtr.Zero;
            int pending=0;
            for(;;){
                int slot;
                lock(gate){
                    if(current!=s)return;
                    slot=Array.IndexOf(s.Outputs,(byte)0);
                    if(slot<0||next==null&&s.Queue.Count==0&&pending==0){Monitor.Wait(gate);continue;}
                    if(next==null&&s.Queue.Count!=0)next=s.Queue.Dequeue();
                }
                bool progress=false;
                if(next!=null){
                    if(input==IntPtr.Zero){
                        input=IntPtr.Add(s.Address,next.Slot*s.Stride);
                        if(next.Format!=0){
                            if(temp==IntPtr.Zero)temp=Marshal.AllocHGlobal(length);
                            if(codec.Convert(input,temp,s.Width,s.Height,next.Format)!=1)throw new InvalidOperationException();
                            input=temp;
                        }
                    }
                    int result=codec.Push(ctx,input,length,next.Stamp,next.Key);
                    if(result==1){
                        Free(s,next.Slot);next=null;input=IntPtr.Zero;
                        progress=true;pending++;
                    }else if(result!=0)throw new InvalidOperationException();
                }
                long stamp;int key;
                int n=codec.Read(ctx,IntPtr.Add(s.Address,(Slots+slot)*s.Stride),MaxFrame,out stamp,out key);
                if(n<0||n>MaxFrame)throw new InvalidOperationException();
                if(n>0){
                    if(stamp<0||stamp>MaxStamp||(key!=0&&key!=1))throw new InvalidOperationException();
                    Chunk(s,slot,stamp,key,n);progress=true;
                    if(pending>0)pending--;
                }
                // While the MFT is processing real frames, a coarse 1 ms
                // monitor timeout can consume almost a whole 60 Hz slot.
                // Do not hold the gate here. Idle sessions block above.
                if(!progress&&!timer.Wait(1000))lock(gate){if(current==s)Monitor.Wait(gate,1);}
            }
        }finally{
            timer.Dispose();
            try{if(ctx!=IntPtr.Zero)codec.Close(ctx);}
            finally{
                if(temp!=IntPtr.Zero)Marshal.FreeHGlobal(temp);
                if(s.Address!=IntPtr.Zero)UnmapViewOfFile(s.Address);
            }
        }
    }
}
