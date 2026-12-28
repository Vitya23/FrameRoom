// Desktop-only output for the normal authenticated video-stream request.
// Web messages can reserve an empty mapping for a picker offer but never open
// a camera, window or monitor. Each mapping belongs to one top-level document.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// Shared by the two DXGI child windows. WebView content is behind them,
// so expose just the rounded control islands instead of clipping whole rows.
internal static class VideoPlacement {
    // x y w h top bottom [right [x y w h radius]...], in device pixels.
    // Legacy six- and seven-value placements remain valid.
    internal static Region Read(string[] words,Rectangle client,out Rectangle bounds){
        bounds=Rectangle.Empty;
        int count=words.Length-3;
        if(count!=6&&(count<7||count>37||(count-7)%5!=0))return null;
        var v=new int[Math.Max(7,count)];
        for(int i=0;i<count;i++){
            if(words[3+i].Length>9||!Int32.TryParse(words[3+i],NumberStyles.AllowLeadingSign,
               CultureInfo.InvariantCulture,out v[i])||v[i]<(i<2?-32768:0)||v[i]>32768)return null;
        }
        int x=v[0],y=v[1],w=v[2],h=v[3],top=v[4],bottom=v[5],right=v[6];
        if(w<2||h<2||w>16384||h>16384||top+bottom>=h||right>=w)return null;
        var clip=Rectangle.Intersect(client,new Rectangle(x,y+top,w-right,h-top-bottom));
        if(clip.Width<=0||clip.Height<=0)return null;
        clip.Offset(-x,-y);
        bounds=new Rectangle(x,y,w,h);
        var region=new Region(clip);
        try{
            for(int i=7;i<count;i+=5){
                int a=v[i],b=v[i+1],width=v[i+2],height=v[i+3];
                if(width==0||height==0||a>=w||b>=h)continue;
                int d=Math.Min(Math.Min(width,height),2*v[i+4]);
                if(d<2){region.Exclude(new Rectangle(a,b,width,height));continue;}
                using(var path=new GraphicsPath()){
                    path.AddArc(a,b,d,d,180,90);
                    path.AddArc(a+width-d,b,d,d,270,90);
                    path.AddArc(a+width-d,b+height-d,d,d,0,90);
                    path.AddArc(a,b+height-d,d,d,90,90);
                    path.CloseFigure();region.Exclude(path);
                }
            }
            return region;
        }catch{region.Dispose();throw;}
    }
}

internal sealed class CaptureBridge : IDisposable {
    const int Stride=2560*1440*3/2;
    static readonly Dictionary<string,Pipe> pipes=new Dictionary<string,Pipe>();
    readonly CoreWebView2 core;
    readonly Control ui;
    readonly string home;
    bool disposed;

    internal CaptureBridge(CoreWebView2 core,Control ui,string home){
        this.core=core;this.ui=ui;this.home=home;
        core.WebMessageReceived+=Message;
        core.NavigationStarting+=Navigating;
        core.ProcessFailed+=Failed;
    }
    void Navigating(object sender,CoreWebView2NavigationStartingEventArgs e){
        if(!e.Cancel)StopAll();
    }
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){StopAll();}
    public void Dispose(){
        disposed=true;
        StopAll();
        try{
            core.WebMessageReceived-=Message;
            core.NavigationStarting-=Navigating;
            core.ProcessFailed-=Failed;
        }catch(Exception){}
    }
    void StopAll(){
        List<Pipe> owned;
        lock(pipes)owned=new List<Pipe>(pipes.Values);
        foreach(var pipe in owned)if(pipe.Owner==this)pipe.Close();
    }
    static Pipe Find(string id){
        Pipe pipe;
        lock(pipes)pipes.TryGetValue(id,out pipe);
        return pipe;
    }
    internal static Func<IntPtr,int,int,bool,bool> Writer(string id){
        Pipe pipe=Find(id);
        if(pipe==null)return null;
        return pipe.Write;
    }
    void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        string text;
        try{
            if(disposed||e.Source!=home||core.Source!=home)return;
            text=e.TryGetWebMessageAsString();
        }catch(Exception){return;}
        if(text==null||text.Length>64||!text.StartsWith("fr-capture ",StringComparison.Ordinal))return;
        string[] p=text.Split(' ');
        if(p.Length!=3||p[2].Length!=32)return;
        string id=p[2];
        Pipe pipe=Find(id);
        if(p[1]=="open"){
            if(pipe!=null||!CaptureHost.Offered(id))return;
            lock(pipes)if(pipes.Count>=2)return;
            try{
                pipe=new Pipe(this,id);
                pipe.Share();
            }catch(Exception){
                if(pipe!=null)pipe.Close();
                try{core.PostWebMessageAsString("fr-capture unavailable "+id);}catch(Exception){}
            }
        }else if(pipe!=null&&pipe.Owner==this){
            if(p[1]=="close")pipe.Close();
            else if(p[1]=="ready")pipe.Ready();
        }
    }
    sealed class Pipe {
        internal readonly CaptureBridge Owner;
        readonly string id;
        readonly object gate=new object();
        CoreWebView2SharedBuffer buffer;
        IntPtr address;
        int slot,width,height;
        bool border,pending,posted,busy,closed;
        internal Pipe(CaptureBridge owner,string id){Owner=owner;this.id=id;}
        internal void Share(){
            buffer=Owner.core.Environment.CreateSharedBuffer(2*Stride);
            address=buffer.Buffer;
            if(buffer.Size!=2*Stride||address==IntPtr.Zero)throw new InvalidOperationException();
            lock(pipes)pipes.Add(id,this);
            Owner.core.PostSharedBufferToScript(buffer,CoreWebView2SharedBufferAccess.ReadOnly,
                "{\"type\":\"fr-capture\",\"id\":\""+id+"\"}");
        }
        internal void Close(){
            lock(gate){
                if(closed)return;
                closed=true;
            }
            lock(pipes){
                Pipe current;
                if(pipes.TryGetValue(id,out current)&&current==this)pipes.Remove(id);
            }
            if(buffer!=null)try{buffer.Dispose();}catch(Exception){}
        }
        // Capture thread. While the renderer owns a slot, replace the other one
        // with the newest *complete* NV12 frame. No queue of UI work or images.
        internal unsafe bool Write(IntPtr pixels,int w,int h,bool showBorder){
            if(w<4||h<2||w>2560||h>1440||w%4!=0||h%2!=0||pixels==IntPtr.Zero)return false;
            lock(gate){
                if(closed||address==IntPtr.Zero)return false;
                Buffer.MemoryCopy(pixels.ToPointer(),IntPtr.Add(address,slot*Stride).ToPointer(),Stride,w*h*3/2);
                width=w;height=h;border=showBorder;pending=true;
                if(busy||posted)return true;
                posted=true;
            }
            try{Owner.ui.BeginInvoke(new Action(Publish));return true;}
            catch(InvalidOperationException){return false;}
        }
        // The SDK buffer, posting and disposal are all confined to the UI thread.
        internal void Ready(){
            lock(gate){
                if(closed||!busy)return;
                busy=false;
                if(!pending||posted)return;
                posted=true;
            }
            Publish();
        }
        void Publish(){
            string message;
            lock(gate){
                if(closed||busy||!posted||!pending)return;
                posted=pending=false;busy=true;
                message=String.Format(CultureInfo.InvariantCulture,"fr-capture frame {0} {1} {2} {3} {4}",
                    id,slot,width,height,border?1:0);
                slot=1-slot;
            }
            try{
                if(Owner.disposed||Owner.core.Source!=Owner.home){Close();return;}
                Owner.core.PostWebMessageAsString(message);
            }catch(Exception){Close();}
        }
    }
}
