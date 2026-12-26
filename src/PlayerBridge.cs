// Verified compressed video only. The page may position a child surface
// inside the host client area. All handles and pointers stay in this process.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed class PlayerBridge : IDisposable {
    const int Large=4*1024*1024,Small=256*1024,Slots=8,Size=Large+(Slots-1)*Small;
    [DllImport("kernel32.dll",ExactSpelling=true)] static extern IntPtr MapViewOfFile(SafeHandle file,uint mode,uint high,uint low,UIntPtr bytes);
    [DllImport("kernel32.dll",ExactSpelling=true)] static extern bool UnmapViewOfFile(IntPtr view);
    [DllImport("kernel32.dll",ExactSpelling=true)] static extern IntPtr GetProcAddress(IntPtr dll,string name);
    delegate int Take(out IntPtr bytes,out int length,out long pts,out int key,out long arrival,out int slot);
    delegate void Report(int slot,int decoded,int shown,int skipped,int delay,int gap);
    delegate int Run(IntPtr window,int codec,int w,int h,IntPtr wake,Take take,Report report);
    static readonly Lazy<Run> native=new Lazy<Run>(()=>Marshal.GetDelegateForFunctionPointer<Run>(
        GetProcAddress(DesktopRuntime.LoadPlayer(),"PlayerRun")));
    sealed class Unit {
        internal int Slot,Length,Key;
        internal long Pts,Arrival;
    }
    sealed class Surface : Panel {
        internal Surface(){
            SetStyle(ControlStyles.Opaque|ControlStyles.UserPaint|ControlStyles.StandardClick|ControlStyles.StandardDoubleClick,true);
            TabStop=false;Visible=false;
        }
        protected override void OnPaint(PaintEventArgs e){}
        protected override void OnPaintBackground(PaintEventArgs e){}
    }
    sealed class Session {
        internal string Id;
        internal int Codec,W,H;
        internal IntPtr Mapping,Window;
        internal readonly AutoResetEvent Wake=new AutoResetEvent(false);
        internal readonly Queue<Unit> Queue=new Queue<Unit>();
        internal readonly bool[] Busy=new bool[Slots];
        internal readonly Surface Video=new Surface();
        internal bool Closed,Redraw,Started,Placed;
        internal long LastMove;
        internal Point LastPointer;
        internal int Next(out IntPtr bytes,out int length,out long pts,out int key,out long arrival,out int slot){
            bytes=IntPtr.Zero;length=key=slot=0;pts=arrival=0;
            lock(Queue){
                if(Closed)return -1;
                if(Queue.Count==0){
                    if(!Redraw)return 0;
                    Redraw=false;return 2;
                }
                Redraw=false;
                var u=Queue.Dequeue();slot=u.Slot;length=u.Length;pts=u.Pts;key=u.Key;arrival=u.Arrival;
                bytes=IntPtr.Add(Mapping,slot==0?0:Large+(slot-1)*Small);
                return 1;
            }
        }
    }
    readonly Form form;
    readonly Control view;
    readonly CoreWebView2 core;
    readonly string home;
    Session current;
    int workers;
    bool disposed;
    internal event Action VideoDoubleClick;
    internal PlayerBridge(CoreWebView2 web,Form owner,Control browser,string url){
        core=web;form=owner;view=browser;home=url;
        core.WebMessageReceived+=Message;
        core.NavigationStarting+=Navigate;
        core.ProcessFailed+=Failed;
        form.VisibleChanged+=Visibility;
        form.Resize+=Visibility;
    }
    bool hidden;
    void Visibility(object sender,EventArgs e){
        bool next=!form.Visible||form.WindowState==FormWindowState.Minimized;
        if(next==hidden)return;
        hidden=next;
        try{if(!disposed&&core.Source==home)core.PostWebMessageAsString(next?"fr-d3d minimized":"fr-d3d restored");}
        catch(Exception){}
    }
    void Navigate(object sender,CoreWebView2NavigationStartingEventArgs e){if(!e.Cancel)Stop();}
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){Stop();}
    public void Dispose(){
        disposed=true;Stop();
        form.VisibleChanged-=Visibility;form.Resize-=Visibility;
        try{core.WebMessageReceived-=Message;core.NavigationStarting-=Navigate;core.ProcessFailed-=Failed;}catch(Exception){}
    }
    void Stop(){
        var s=current;if(s==null)return;
        current=null;s.Video.Hide();
        lock(s.Queue){s.Closed=true;s.Queue.Clear();s.Wake.Set();}
        // DXGI can send WM_SIZE from Present. Never join the worker on the UI thread.
    }
    static int Number(string text,int max){
        int value;
        return text.Length<=9&&Int32.TryParse(text,NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out value)
            &&value>=-max&&value<=max?value:Int32.MinValue;
    }
    void Send(string id,string data){
        if(!disposed&&core.Source==home)core.PostWebMessageAsString("fr-d3d "+id+" "+data);
    }
    void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        string text;
        try{
            if(disposed||e.Source!=home||core.Source!=home)return;
            text=e.TryGetWebMessageAsString();
        }catch(Exception){return;}
        if(text==null||text.Length>160||!text.StartsWith("fr-d3d ",StringComparison.Ordinal))return;
        var p=text.Split(' ');
        if(p.Length<3||p[1].Length!=32)return;
        string id=p[1],op=p[2];
        foreach(char c in id)if(!(c>='0'&&c<='9'||c>='a'&&c<='f'))return;
        try{
            if(op=="open"&&p.Length==6){
                int codec=Number(p[3],2),w=Number(p[4],2560),h=Number(p[5],2560);
                if(current!=null||workers>=2||codec<1||w<2||h<2||Math.Min(w,h)>1440||((w|h)&1)!=0){
                    Send(id,"error");return;
                }
                if(!form.Visible||form.WindowState==FormWindowState.Minimized){
                    hidden=true;core.PostWebMessageAsString("fr-d3d minimized");return;
                }
                Start(new Session{Id=id,Codec=codec,W=w,H=h});return;
            }
            var s=current;
            if(s==null||s.Id!=id)return;
            if(op=="close"){Stop();return;}
            if(op=="hide"){s.Placed=false;s.Video.Hide();return;}
            if(op=="place"&&(p.Length==9||p.Length==10)){
                int x=Number(p[3],32768),y=Number(p[4],32768),w=Number(p[5],16384),h=Number(p[6],16384);
                int top=Number(p[7],16384),bottom=Number(p[8],16384);
                int right=p.Length==10?Number(p[9],16384):0;
                if(x==Int32.MinValue||y==Int32.MinValue||w<2||h<2||top<0||bottom<0||top+bottom>=h||right<0||right>=w)return;
                var r=new Rectangle(x,y,w,h);
                var clip=Rectangle.Intersect(view.ClientRectangle,new Rectangle(x,y+top,w-right,h-top-bottom));
                s.Placed=clip.Width>0&&clip.Height>0;
                if(!s.Placed){s.Video.Hide();return;}
                clip.Offset(-x,-y);r.Offset(view.Location);
                // Changing Region under the pointer may create WM_MOUSEMOVE.
                s.LastPointer=Control.MousePosition;
                s.Video.Bounds=r;
                var old=s.Video.Region;
                s.Video.Region=new Region(clip);if(old!=null)old.Dispose();
                if(s.Started)Reveal(s);
                return;
            }
            if(op=="push"&&p.Length==7){
                int slot=Number(p[3],Slots-1),size=Number(p[4],slot==0?Large:Small),key=Number(p[6],1);
                long pts;
                if(slot>=0&&size>0&&key>=0&&!s.Busy[slot]&&Int64.TryParse(p[5],NumberStyles.None,CultureInfo.InvariantCulture,out pts)
                    &&pts<=9007199254740991L){
                    var u=new Unit{Slot=slot,Key=key,Length=size,Pts=pts,Arrival=(long)(Stopwatch.GetTimestamp()*(1000000.0/Stopwatch.Frequency))};
                    s.Busy[slot]=true;
                    lock(s.Queue){s.Queue.Enqueue(u);s.Wake.Set();}
                    return;
                }
            }
            Stop();Send(id,"error");
        }catch(Exception){
            if(current!=null&&current.Id==id)Stop();
            try{Send(id,"error");}catch(Exception){}
        }
    }
    void Reveal(Session s){
        if(!s.Placed)return;
        s.Video.BringToFront();s.Video.Show();
        lock(s.Queue){s.Redraw=true;s.Wake.Set();}
    }
    bool Interactive(Session s){
        return !disposed&&!hidden&&current==s&&s.Started&&s.Placed&&!s.Video.IsDisposed&&s.Video.Visible;
    }
    void Start(Session s){
        current=s;
        try{
            s.Video.Bounds=view.Bounds;form.Controls.Add(s.Video);
            s.Window=s.Video.Handle;
            s.Video.MouseMove+=(o,e)=>{
                long t=Stopwatch.GetTimestamp();
                if(t-s.LastMove<=Stopwatch.Frequency/5||!Interactive(s))return;
                var point=Control.MousePosition;
                if(point==s.LastPointer)return;
                s.LastPointer=point;s.LastMove=t;Send(s.Id,"motion");
            };
            s.Video.MouseDown+=(o,e)=>{if(Interactive(s)){view.Focus();Send(s.Id,"motion");}};
            s.Video.MouseDoubleClick+=(o,e)=>{
                if(e.Button!=MouseButtons.Left||!Interactive(s))return;
                var notify=VideoDoubleClick;
                if(notify!=null)notify();
                if(Interactive(s))Send(s.Id,"fullscreen");
            };
            using(var buffer=core.Environment.CreateSharedBuffer(Size)){
                s.Mapping=MapViewOfFile(buffer.FileMappingHandle,4,0,0,(UIntPtr)Size);
                if(s.Mapping==IntPtr.Zero)throw new InvalidOperationException();
                core.PostSharedBufferToScript(buffer,CoreWebView2SharedBufferAccess.ReadWrite,
                    "{\"type\":\"fr-d3d\",\"id\":\""+s.Id+"\"}");
            }
            new Thread(()=>Work(s)){IsBackground=true,Name="FrameRoom Direct3D 11"}.Start();
            ++workers;
        }catch{
            current=null;
            if(s.Mapping!=IntPtr.Zero)UnmapViewOfFile(s.Mapping);
            s.Video.Dispose();s.Wake.Dispose();throw;
        }
    }
    void Work(Session s){
        int error=-1;
        try{
            error=native.Value(s.Window,s.Codec,s.W,s.H,s.Wake.SafeWaitHandle.DangerousGetHandle(),s.Next,
                delegate(int slot,int decoded,int shown,int skipped,int delay,int gap){
                    try{
                        form.BeginInvoke(new Action(delegate{
                            if(current!=s)return;
                            try{
                                if(core.Source!=home){Stop();return;}
                                if(slot>=0){
                                    s.Busy[slot]=false;
                                    Send(s.Id,String.Format(CultureInfo.InvariantCulture,"free {0} {1} {2} {3}",slot,decoded,shown,skipped));
                                }else{
                                    if(!s.Started){s.Started=true;Reveal(s);}
                                    Send(s.Id,String.Format(CultureInfo.InvariantCulture,"present {0} {1} {2} {3} {4}",decoded,shown,skipped,delay,gap));
                                }
                            }catch(Exception){Stop();}
                        }));
                    }catch(InvalidOperationException){lock(s.Queue)s.Closed=true;}
                });
        }catch(Exception){}
        finally{
            UnmapViewOfFile(s.Mapping);
            try{
                form.BeginInvoke(new Action(delegate{
                    --workers;
                    if(current==s){
                        Stop();
                        try{Send(s.Id,"error "+error.ToString("X8",CultureInfo.InvariantCulture));}catch(Exception){}
                    }
                    s.Video.Dispose();s.Wake.Dispose();
                }));
            }catch(InvalidOperationException){s.Wake.Dispose();}
        }
    }
}
