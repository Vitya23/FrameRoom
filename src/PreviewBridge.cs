// Desktop preview can only subscribe to a capture already admitted by CaptureHost.
// The capture callback never waits for the message pump or for a DXGI flip.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed class PreviewBridge : IDisposable {
    static readonly Dictionary<string,Feed> feeds=new Dictionary<string,Feed>();
    static PreviewBridge shell;
    readonly CoreWebView2 core;
    readonly Form form;
    readonly Control view;
    readonly string home;
    bool disposed,hidden;
    Feed active;
    internal event Action VideoDoubleClick;
    void NotifyVideoDoubleClick(){
        var notify=VideoDoubleClick;
        if(notify!=null)notify();
    }
    internal PreviewBridge(CoreWebView2 web,Form owner,Control browser,string url){
        core=web;form=owner;view=browser;home=url;
        lock(feeds)shell=this;
        core.WebMessageReceived+=Message;
        core.NavigationStarting+=Navigate;
        core.ProcessFailed+=Failed;
        form.Resize+=Visibility;form.VisibleChanged+=Visibility;
    }
    internal static Feed Attach(string id){
        lock(feeds){
            if(shell==null||feeds.ContainsKey(id))return null;
            return feeds[id]=new Feed(shell,id);
        }
    }
    sealed class Surface : Panel {
        internal Surface(){
            SetStyle(ControlStyles.Opaque|ControlStyles.UserPaint|ControlStyles.StandardClick|ControlStyles.StandardDoubleClick,true);
            TabStop=false;Visible=false;
        }
        protected override void OnPaint(PaintEventArgs e){}
        protected override void OnPaintBackground(PaintEventArgs e){}
    }
    internal sealed class Feed : IDisposable {
        sealed class Request {
            internal IntPtr Window;
            internal int Status;
        }
        internal readonly PreviewBridge Owner;
        internal readonly string Id;
        volatile Request requested;
        Request previous;
        Surface panel;
        long lastMove;
        Point lastPointer;
        internal Feed(PreviewBridge owner,string id){Owner=owner;Id=id;}
        internal void CheckStatus(){
            var r=requested;
            if(r!=null&&r==previous&&r.Status==0)Report(r);
        }
        // Capture thread. A new Request also invalidates callbacks queued by
        // a previous view of the same capture, including a late first flip.
        internal void Offer(){
            var r=requested;
            // A fast close/open can happen between two captured frames. Give
            // the presenter one callback with no target to retire the old
            // picture (or error) before reusing the same HWND.
            if(previous!=null&&previous!=r){previous=null;return;}
            previous=r;
            if(r!=null)Report(r);
        }
        void Report(Request r){
            int state;
            try{state=CaptureHost.PreviewTarget(r.Window);}
            catch(Exception){state=-1;}
            if(state==r.Status)return;
            r.Status=state;
            if(state==0)return;
            try{
                Owner.form.BeginInvoke(new Action(delegate{
                    if(requested!=r||Owner.active!=this||Owner.disposed)return;
                    try{
                        if(state<0||Owner.form.WindowState==FormWindowState.Minimized||
                            !Owner.form.Visible||Owner.core.Source!=Owner.home){
                            Hide();Owner.Send(Id,"error");return;
                        }
                        panel.BringToFront();panel.Show();Owner.Send(Id,"ready");
                    }catch(Exception){Hide();}
                }));
            }catch(InvalidOperationException){}
        }
        internal void Hide(){
            requested=null;
            if(Owner.active==this)Owner.active=null;
            if(panel!=null&&!panel.IsDisposed)panel.Hide();
        }
        bool Interactive(){
            return !Owner.disposed&&!Owner.hidden&&Owner.active==this&&requested!=null&&!panel.IsDisposed&&panel.Visible;
        }
        internal void Place(Rectangle bounds,Rectangle clip){
            if(panel==null){
                panel=new Surface();
                Owner.form.Controls.Add(panel);
                panel.MouseMove+=(sender,e)=>{
                    long t=Stopwatch.GetTimestamp();
                    if(t-lastMove<=Stopwatch.Frequency/5||!Interactive())return;
                    var point=Control.MousePosition;
                    if(point==lastPointer)return;
                    lastPointer=point;lastMove=t;Owner.Send(Id,"motion");
                };
                panel.MouseDown+=(sender,e)=>{if(Interactive()){Owner.view.Focus();Owner.Send(Id,"motion");}};
                panel.MouseDoubleClick+=(sender,e)=>{
                    if(e.Button!=MouseButtons.Left||!Interactive())return;
                    Owner.NotifyVideoDoubleClick();
                    if(Interactive())Owner.Send(Id,"fullscreen");
                };
            }
            lastPointer=Control.MousePosition;
            panel.Bounds=bounds;
            var old=panel.Region;panel.Region=new Region(clip);
            if(old!=null)old.Dispose();
            Owner.active=this;
            if(requested==null)requested=new Request{Window=panel.Handle};
        }
        public void Dispose(){
            // Capture has returned and the native presenter released its HWND.
            lock(feeds)feeds.Remove(Id);
            try{Owner.form.BeginInvoke(new Action(delegate{
                Hide();if(panel!=null)panel.Dispose();
            }));}catch(InvalidOperationException){}
        }
    }
    void Send(string id,string op){
        try{if(!disposed&&core.Source==home)core.PostWebMessageAsString("fr-preview "+id+" "+op);}
        catch(Exception){}
    }
    void Visibility(object sender,EventArgs args){
        bool next=!form.Visible||form.WindowState==FormWindowState.Minimized;
        if(next==hidden)return;
        hidden=next;
        if(hidden&&active!=null)active.Hide();
        try{if(!disposed&&core.Source==home)core.PostWebMessageAsString(next?"fr-preview minimized":"fr-preview restored");}
        catch(Exception){}
    }
    void Navigate(object sender,CoreWebView2NavigationStartingEventArgs e){if(!e.Cancel&&active!=null)active.Hide();}
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){if(active!=null)active.Hide();}
    void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        string text;
        try{
            if(disposed||e.Source!=home||core.Source!=home)return;
            text=e.TryGetWebMessageAsString();
        }catch(Exception){return;}
        if(text==null||text.Length>146||!text.StartsWith("fr-preview ",StringComparison.Ordinal))return;
        var p=text.Split(' ');
        if(p.Length<3||p[1].Length!=32)return;
        Feed feed;
        lock(feeds)if(!feeds.TryGetValue(p[1],out feed)||feed.Owner!=this)return;
        if(p[2]=="hide"){feed.Hide();return;}
        if(p[2]!="place"||(p.Length!=9&&p.Length!=10))return;
        try{
            if(!form.Visible||form.WindowState==FormWindowState.Minimized){Visibility(null,EventArgs.Empty);return;}
            var values=new int[7];
            for(int i=0;i<p.Length-3;++i){
                int n;
                if(!Int32.TryParse(p[i+3],NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out n)||
                    n < -32768||n>32768){feed.Hide();return;}
                values[i]=n;
            }
            int x=values[0],y=values[1],w=values[2],h=values[3],top=values[4],bottom=values[5],right=values[6];
            if(w<2||h<2||w>16384||h>16384||top<0||bottom<0||top+bottom>=h||right<0||right>=w){feed.Hide();return;}
            var clip=Rectangle.Intersect(view.ClientRectangle,new Rectangle(x,y+top,w-right,h-top-bottom));
            if(clip.Width<=0||clip.Height<=0){feed.Hide();return;}
            clip.Offset(-x,-y);
            if(active!=null&&active!=feed)active.Hide();
            feed.Place(new Rectangle(x+view.Left,y+view.Top,w,h),clip);
        }catch(Exception){feed.Hide();Send(feed.Id,"error");}
    }
    public void Dispose(){
        disposed=true;
        lock(feeds)if(shell==this)shell=null;
        if(active!=null)active.Hide();
        form.Resize-=Visibility;form.VisibleChanged-=Visibility;
        try{core.WebMessageReceived-=Message;core.NavigationStarting-=Navigate;core.ProcessFailed-=Failed;}catch(Exception){}
    }
}
