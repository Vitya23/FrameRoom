// Desktop-only output for the normal authenticated video-stream request.
// Web messages can reserve an empty mapping for a picker offer but never open
// a camera, window or monitor. Each mapping belongs to one top-level document.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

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
