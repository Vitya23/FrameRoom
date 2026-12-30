// FrameRoom shell and compact call window. All commands return to the live
// profile through the original WebView's exact-origin bridge. The small view
// is an isolated, embedded document. It never navigates to the application.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static partial class DesktopWindow {
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h,uint affinity);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
    static readonly int TaskButtonReady=RegisterWindowMessage("TaskbarButtonCreated");
    const int StopShareButton=0x4253,ThumbnailClicked=0x1800;
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct ThumbButton {
        internal uint mask,id,bitmap;
        internal IntPtr icon;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)]internal string tip;
        internal uint flags;
    }
    [ComImport,Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList3 {
        void HrInit();
        void AddTab(IntPtr h);void DeleteTab(IntPtr h);void ActivateTab(IntPtr h);void SetActiveAlt(IntPtr h);
        void MarkFullscreenWindow(IntPtr h,[MarshalAs(UnmanagedType.Bool)]bool full);
        void SetProgressValue(IntPtr h,ulong a,ulong b);void SetProgressState(IntPtr h,int flags);
        void RegisterTab(IntPtr h,IntPtr parent);void UnregisterTab(IntPtr h);
        void SetTabOrder(IntPtr h,IntPtr before);void SetTabActive(IntPtr h,IntPtr parent,uint flags);
        void ThumbBarAddButtons(IntPtr h,uint count,ref ThumbButton buttons);
        void ThumbBarUpdateButtons(IntPtr h,uint count,ref ThumbButton buttons);
        void ThumbBarSetImageList(IntPtr h,IntPtr images);
        void SetOverlayIcon(IntPtr h,IntPtr icon,[MarshalAs(UnmanagedType.LPWStr)]string description);
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ForegroundRect {internal int left,top,right,bottom;}
    [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out ForegroundRect rect);
    [DllImport("user32.dll")]static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder text,int limit);
    static bool FullscreenSurface(Rectangle bounds,Rectangle screen,bool maximized,string kind){
        return !maximized&&bounds==screen&&kind!="WorkerW"&&kind!="Progman"&&kind!="Shell_TrayWnd";
    }
    static bool NotificationsAllowed(){
        int state;
        try{
            if(SHQueryUserNotificationState(out state)!=0||state!=5)return false;
            // Borderless games can look like ordinary windows to the shell.
            // Compare geometry locally. No process list, titles or capture.
            IntPtr h=GetForegroundWindow();
            ForegroundRect rect;
            if(h==IntPtr.Zero||!GetWindowRect(h,out rect)||IsZoomed(h))return true;
            var screen=Screen.FromHandle(h).Bounds;
            var bounds=Rectangle.FromLTRB(rect.left,rect.top,rect.right,rect.bottom);
            if(bounds!=screen)return true;
            var kind=new StringBuilder(64);
            GetClassName(h,kind,kind.Capacity);
            return !FullscreenSurface(bounds,screen,false,kind.ToString());
        }catch(EntryPointNotFoundException){return false;}
    }
    static Rectangle VisibleBounds(Rectangle target,Size minimum){
        var work=Screen.FromRectangle(target).WorkingArea;
        int w=Math.Min(work.Width,Math.Max(minimum.Width,target.Width));
        int h=Math.Min(work.Height,Math.Max(minimum.Height,target.Height));
        return new Rectangle(Math.Max(work.Left,Math.Min(work.Right-w,target.X)),
            Math.Max(work.Top,Math.Min(work.Bottom-h,target.Y)),w,h);
    }
    static Icon MakeIcon(Bitmap image){
        IntPtr h=image.GetHicon();
        try{using(var borrowed=Icon.FromHandle(h))return (Icon)borrowed.Clone();}
        finally{DestroyIcon(h);}
    }
    sealed class PanelState {
        readonly IDictionary<string,object> fields;
        internal PanelState(){fields=new Dictionary<string,object>();}
        internal PanelState(string source){
            fields=new JavaScriptSerializer{MaxJsonLength=8192,RecursionLimit=4}.Deserialize<Dictionary<string,object>>(source);
            Guid revision;
            if(fields==null||!Guid.TryParseExact(Text("revision"),"D",out revision))throw new ArgumentException();
        }
        internal string Text(string key){
            object value;return fields.TryGetValue(key,out value)?(value as string??""):"";
        }
        internal bool Flag(string key){
            object value;return fields.TryGetValue(key,out value)&&value is bool&&(bool)value;
        }
        internal Color Swatch(string name,int fallback){
            object theme,value;
            int rgb;
            if(fields.TryGetValue("theme",out theme)&&theme is IDictionary<string,object>&&
                ((IDictionary<string,object>)theme).TryGetValue(name,out value)){
                string text=value as string;
                if(text!=null&&text.Length==7&&text[0]=='#'&&Int32.TryParse(text.Substring(1),
                    System.Globalization.NumberStyles.AllowHexSpecifier,System.Globalization.CultureInfo.InvariantCulture,out rgb))
                    return Color.FromArgb(255,Color.FromArgb(rgb));
            }
            return Color.FromArgb(255,Color.FromArgb(fallback));
        }
        internal int Badge{
            get{object value;return fields.TryGetValue("badge",out value)&&value is int?Math.Max(0,Math.Min(999,(int)value)):0;}
        }
        internal int Number(string key,int fallback){
            object value;return fields.TryGetValue(key,out value)&&value is int?(int)value:fallback;
        }
        internal int CardRadius{get{return Math.Max(4,Math.Min(24,Number("radius",16)));}}
        internal int CardAlpha{get{return Math.Max(85,Math.Min(100,Number("glass",100)));}}
        internal string Slot{get{return Text("slot")==""?Text("revision"):Text("slot");}}
        internal List<PanelState> Cards(){
            var cards=new List<PanelState>();
            if(!Flag("notice"))return cards;
            var ids=new HashSet<Guid>();
            var slots=new HashSet<Guid>();
            Action<IDictionary<string,object>> add=source=>{
                object raw;
                Guid id;
                if(cards.Count==3||source==null||!source.TryGetValue("nid",out raw)||
                    !Guid.TryParseExact(raw as string,"D",out id)||!ids.Add(id))return;
                var card=new PanelState();
                foreach(var key in CardFields.Split(' ')){
                    if(source.TryGetValue(key,out raw))card.fields[key]=raw;
                }
                foreach(var key in "theme tight tone still light corner radius glass effect".Split(' ')){
                    if(fields.TryGetValue(key,out raw))card.fields[key]=raw;
                }
                Guid slot;
                if(!source.TryGetValue("slot",out raw)||!Guid.TryParseExact(raw as string,"D",out slot))slot=id;
                if(!slots.Add(slot))return;
                card.fields["slot"]=slot.ToString();
                card.fields["revision"]=id.ToString();
                cards.Add(card);
            };
            add(fields);
            object more;
            if(fields.TryGetValue("more",out more)&&more is System.Collections.IList)
                foreach(var child in (System.Collections.IList)more)add(child as IDictionary<string,object>);
            return cards;
        }
        const string CardFields="label name body noticeAvatar noticeAt noticeCount noticeLines noticeUntil thumb media canRead canMute canReply canDial editing pending held failed";
        internal int NoticeHeight{
            get{
                object lines;
                int h=fields.TryGetValue("noticeLines",out lines)&&lines is int?
                    (Flag("tight")?74:96)+20*Math.Max(0,Math.Min(2,(int)lines)-1):116;
                if(Flag("editing"))return h+(Flag("failed")?82:60);
                return h+(Flag("canRead")||Flag("canMute")||Flag("canDial")||Flag("canReply")?40:0);
            }
        }
        internal long Until(bool ring){
            object value;
            return fields.TryGetValue(ring?"ringUntil":"noticeUntil",out value)&&value is long?(long)value:0;
        }
        internal string Render(bool compact,bool share,bool ring,bool notice,bool reveal=false){
            // No conversation keys, navigation targets or sibling card contents.
            var state=new Dictionary<string,object>();
            var keys=ring?"caller ringAvatar waiting busy review video withMic":notice?CardFields:
                "title avatar started micLabel over mic sending ears cam channel source shareDetail paused mixer";
            if(ring||notice)keys+=" tight tone still light radius effect";
            foreach(var key in ("revision theme "+keys).Split(' ')){
                object value;
                if(fields.TryGetValue(key,out value))state[key]=value;
            }
            if(ring||notice)state["until"]=Until(ring);
            return new JavaScriptSerializer().Serialize(new {state,compact,share,ring,notice,reveal});
        }
    }

    static Rectangle AlertBounds(Rectangle work,float scale,bool ring,int linesHeight,bool tight=false,string corner="br"){
        int gap=(int)Math.Round(16*scale);
        int width=Math.Min(work.Width,(int)Math.Ceiling((tight?(ring?354:332):(ring?396:384))*scale));
        int height=Math.Min(work.Height,(int)Math.Ceiling((ring?(tight?196:320):linesHeight)*scale));
        if(ring)return new Rectangle(work.Left+(work.Width-width)/2,work.Top+(work.Height-height)/2,width,height);
        int dx=Math.Min(gap,work.Width-width),dy=Math.Min(gap,work.Height-height);
        return new Rectangle(corner=="bl"||corner=="tl"?work.Left+dx:work.Right-width-dx,
            corner=="tl"||corner=="tr"?work.Top+dy:work.Bottom-height-dy,width,height);
    }

    // A call and a screen share can outlive one another. Hiding either row
    // is local to its current session and never changes media or tray state.
    sealed class PanelVisibility {
        bool suppressed;
        internal bool Manual {get;private set;}
        internal bool Visible(bool minimized){return !suppressed&&(minimized||Manual);}
        internal void Select(bool show){suppressed=!show;Manual=show;}
        internal void Reset(){suppressed=Manual=false;}
        internal bool Update(bool active,bool minimized){
            if(!active)Reset();
            return active&&Visible(minimized);
        }
    }
    // Native secondary HWNDs use the same pinned runtime, but never the main
    // page, authenticated URLs, permission handlers, PTT or any host objects.
    sealed class SmallPanel : Form {
        readonly WebView2 page;
        readonly Action<string,string> run;
        readonly bool alert;
        string pending,revision;
        bool ready,positioned,incoming,editing;
        int outlineRadius;
        internal string Stamp{get{return revision;}}
        internal string Slot{get{return noticeState==null?null:noticeState.Slot;}}
        internal static bool CardCommand(PanelState state,string command){
            if(command=="open"||command=="hideNotice"||command=="hover"||command=="resume")return true;
            if(state.Flag("pending"))return false;
            if(command=="read")return state.Flag("canRead");
            if(command=="snooze")return state.Flag("canMute");
            if(command=="redial")return state.Flag("canDial");
            if(command=="edit")return state.Flag("canReply");
            if(command=="cancelReply")return state.Flag("editing");
            return state.Flag("editing")&&state.Flag("canReply")&&ValidReply(command);
        }
        static bool ValidReply(string command){
            if(!command.StartsWith("reply:",StringComparison.Ordinal)||command.Length<=6||command.Length>506)return false;
            foreach(char c in command)if(Char.IsControl(c))return false;
            return !String.IsNullOrWhiteSpace(command.Substring(6));
        }
        PanelState noticeState;
        // Showing a WebView before it has painted exposes the blank host
        // (or its previous occupant). Animate the whole HWND from the first
        // confirmed frame, once per appearance, never on hover/avatar updates.
        readonly Timer fade=new Timer{Interval=15};
        readonly System.Diagnostics.Stopwatch entrance=new System.Diagnostics.Stopwatch();
        bool waitingFrame,reduceMotion,leaving;
        readonly Timer motion=new Timer{Interval=15};
        readonly System.Diagnostics.Stopwatch travel=new System.Diagnostics.Stopwatch();
        Point origin,destination;
        double exitAlpha;
        internal bool Moving{get{return motion.Enabled;}}
        internal bool Leaving{get{return leaving;}}
        // The same window follows its conversation even when the stack is reordered.
        void PositionCard(Rectangle target,Rectangle work,bool move){
            if(move&&Visible&&!waitingFrame&&!reduceMotion&&!editing&&work.Contains(Bounds)&&
               Width==target.Width&&Left==target.Left&&Math.Abs(Top-target.Top)<Math.Max(Height*4,550)){
                if(motion.Enabled&&destination==target.Location&&Height==target.Height)return;
                if(Top!=target.Top&&work.Contains(new Rectangle(Location,target.Size))){
                    Size=target.Size;
                    origin=Location;destination=target.Location;
                    travel.Restart();motion.Start();return;
                }
            }
            motion.Stop();Bounds=target;
        }
        void MoveStep(){
            if(IsDisposed||!Visible){motion.Stop();return;}
            if(leaving){
                double progress=Math.Min(1,travel.Elapsed.TotalMilliseconds/165);
                Blend(exitAlpha*(1-progress*progress*(3-2*progress)));
                if(progress>=1)Conceal();
                return;
            }
            if(Expired){Dismiss();return;}
            double t=Math.Min(1,travel.Elapsed.TotalMilliseconds/215);
            int y=origin.Y+(int)Math.Round((destination.Y-origin.Y)*(1-Math.Pow(1-t,3)));
            Location=new Point(destination.X,y);
            if(t>=1)motion.Stop();
        }
        internal void Dismiss(){
            if(IsDisposed||leaving)return;
            if(!alert||!Visible||waitingFrame||editing||reduceMotion||RevealProgress<=0){Conceal();return;}
            // Invalidate all commands before the first departing frame.
            expiry.Stop();fade.Stop();revision=null;noticeState=null;pending=null;
            leaving=true;exitAlpha=RevealProgress;
            travel.Restart();motion.Start();
        }
        double limit=-1,alpha=1;
        internal double RevealProgress{get;private set;}
        void Blend(double fraction){
            RevealProgress=fraction;
            double next=alpha*fraction;
            if(Math.Abs(Opacity-next)>.0001)Opacity=next;
        }
        void FirstFrame(bool still){
            if(!waitingFrame)return;
            waitingFrame=false;
            reduceMotion=still;
            if(still){Blend(1);return;}
            entrance.Restart();
            fade.Start();
        }
        void FadeStep(){
            if(IsDisposed||!Visible){fade.Stop();return;}
            if(Expired){Dismiss();return;}
            double t=Math.Min(1,entrance.Elapsed.TotalMilliseconds/240);
            Blend(t*t*(3-2*t));
            if(t>=1){fade.Stop();entrance.Stop();}
        }
        readonly Timer expiry=new Timer();
        long until;
        bool Expired{get{return alert&&until<=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}}
        protected override bool ShowWithoutActivation{get{return true;}}
        protected override CreateParams CreateParams{
            get{var p=base.CreateParams;p.ExStyle|=editing?0x80:0x08000080;return p;} // NOACTIVATE | TOOLWINDOW
        }
        internal SmallPanel(CoreWebView2Environment environment,bool isAlert,Action<string,string> command){
            run=command;alert=isAlert;
            expiry.Tick+=delegate{Dismiss();};
            motion.Tick+=delegate{MoveStep();};
            fade.Tick+=delegate{FadeStep();};
            Disposed+=delegate{expiry.Dispose();fade.Dispose();motion.Dispose();};
            Text="FrameRoom";ShowInTaskbar=false;ShowIcon=false;StartPosition=FormStartPosition.Manual;
            FormBorderStyle=FormBorderStyle.None;BackColor=Surface;AutoScaleMode=AutoScaleMode.None;
            page=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=Surface};
            Controls.Add(page);
            CreateHandle();
            Boot(environment);
        }
        protected override void OnHandleCreated(EventArgs e){
            base.OnHandleCreated(e);
            int corner=2;
            DwmSetWindowAttribute(Handle,33,ref corner,4);
            SetWindowDisplayAffinity(Handle,0x11); // reapply on style/opacity changes
        }
        async void Boot(CoreWebView2Environment environment){
            try{
                await page.EnsureCoreWebView2Async(environment);
                if(IsDisposed)return;
                var browser=page.CoreWebView2;
                var cfg=browser.Settings;
                cfg.AreDevToolsEnabled=cfg.AreDefaultContextMenusEnabled=cfg.AreHostObjectsAllowed=false;
                cfg.IsZoomControlEnabled=cfg.IsStatusBarEnabled=cfg.AreBrowserAcceleratorKeysEnabled=false;
                cfg.IsPasswordAutosaveEnabled=cfg.IsGeneralAutofillEnabled=cfg.IsBuiltInErrorPageEnabled=false;
                try{cfg.IsNonClientRegionSupportEnabled=true;}catch(NotImplementedException){}
                page.AllowExternalDrop=false;
                browser.NewWindowRequested+=(s,a)=>a.Handled=true;
                browser.PermissionRequested+=(s,a)=>a.State=CoreWebView2PermissionState.Deny;
                browser.DownloadStarting+=(s,a)=>a.Cancel=true;
                browser.FrameNavigationStarting+=(s,a)=>a.Cancel=true;
                var source=Encoding.UTF8.GetString(Updates.Resource("DesktopPanel.html"));
                var font=Convert.ToBase64String(Updates.Resource("stream/assets/Manrope.ttf"));
                var html=source.Replace("__MANROPE__",font).Replace("__PANEL_NONCE__",Guid.NewGuid().ToString("N"))
                    .Replace("__CARD_STYLE__",Encoding.UTF8.GetString(Updates.Resource("noticeCards.css")))
                    .Replace("__CARD_MARKUP__",Encoding.UTF8.GetString(Updates.Resource("noticeCards.js")));
                // NavigateToString can report the encoded document before it
                // commits as about:blank. Accept just this one local payload.
                string initial="data:text/html;charset=utf-8;base64,"+Convert.ToBase64String(Encoding.UTF8.GetBytes(html));
                browser.NavigationStarting+=(s,a)=>{
                    a.Cancel=initial==null||(a.Uri!="about:blank"&&a.Uri!=initial);
                    initial=null;
                };
                browser.ProcessFailed+=(s,a)=>{if(!IsDisposed)Dispose();};
                browser.WebMessageReceived+=(s,a)=>{
                    if(IsDisposed||browser.Source!="about:blank"||a.Source!="about:blank"||
                       !a.WebMessageAsJson.StartsWith("\"",StringComparison.Ordinal)||a.WebMessageAsJson.Length>(editing?3300:140))return;
                    string value=a.TryGetWebMessageAsString();
                    if(value=="ready"){ready=true;Flush();return;}
                    if(!Visible||String.IsNullOrEmpty(revision)||!value.StartsWith(revision+":",StringComparison.Ordinal))return;
                    string command=value.Substring(revision.Length+1);
                    if(alert){
                        if(Expired||command=="expired"){Dismiss();return;}
                        if(command=="painted"||command=="paintedStill"){FirstFrame(command=="paintedStill");return;}
                        if(waitingFrame)return;
                        if(incoming?command!="answer"&&command!="answerMuted"&&command!="decline":
                           noticeState==null||!CardCommand(noticeState,command))return;
                    }else switch(command){
                        case "pin":case "hide":case "hideShare":case "return":case "mic":case "ears":case "cam":
                        case "leave":case "share":case "mixer":case "pause":case "stop":break;
                        default:return;
                    }
                    run(revision,command);
                };
                browser.NavigateToString(html);
            }catch(Exception){if(!IsDisposed)Dispose();}
        }
        void Flush(){
            if(!ready||pending==null||IsDisposed)return;
            if(Expired){Conceal();return;}
            try{
                page.CoreWebView2.PostWebMessageAsJson(pending);
                if(!Visible)Show();
            }catch(Exception){Dispose();}
        }
        internal void PaintState(PanelState model,Rectangle work,bool compact,bool sharing,bool ring,bool notice,int offset=0,Rectangle? reserved=null){
            if(IsDisposed)return;
            bool continuing=alert&&!leaving&&revision!=null&&!ring&&Slot==model.Slot;
            if(leaving)Conceal();
            float scale;
            using(var g=CreateGraphics())scale=g.DpiX/96f;
            Rectangle target;
            if(alert){
                // Background WebView timers may be throttled, including during cold start.
                until=model.Until(ring);
                long left=until-DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if(left<=0||left>(!ring&&model.Flag("held")?300000:32000)){Conceal();return;}
                expiry.Stop();expiry.Interval=(int)left;expiry.Start();
                incoming=ring;
                string corner=model.Text("corner");
                target=AlertBounds(work,scale,ring,model.NoticeHeight,model.Flag("tight"),corner);
                if(notice&&offset>0){
                    target.Offset(0,corner=="tl"||corner=="tr"?offset:-offset);
                    if(!work.Contains(target)){Conceal();return;}
                }
                if(notice&&reserved.HasValue&&target.IntersectsWith(reserved.Value)){Conceal();return;}
                if(limit<0)limit=Opacity;
                alpha=Math.Min(limit,model.CardAlpha/100d);
                if(revision==null||!ring&&Slot!=model.Slot){
                    fade.Stop();waitingFrame=true;reduceMotion=model.Flag("still");Blend(0);
                }else if(!waitingFrame){
                    if(model.Flag("still")){fade.Stop();reduceMotion=true;}
                    Blend(fade.Enabled?RevealProgress:1);
                }
            }else{
                int width=(int)Math.Ceiling(428*scale);
                int height=(int)Math.Ceiling(((compact?110:0)+(sharing?106:0))*scale);
                var origin=positioned?Location:new Point(work.Right-width-(int)Math.Round(16*scale),work.Top+(int)Math.Round(14*scale));
                target=VisibleBounds(new Rectangle(origin.X,origin.Y,width,height),Size.Empty);
            }
            int w=target.Width,h=target.Height;
            int radius=(int)Math.Round((alert?model.CardRadius:15)*scale);
            if(Region==null||Width!=w||Height!=h||outlineRadius!=radius){
                using(var outline=PromptShape(0,0,w,h,radius))Region=new Region(outline);
                outlineRadius=radius;
            }
            PositionCard(target,work,continuing&&!model.Flag("still")&&!model.Flag("editing")&&!reserved.HasValue);
            positioned=true;
            TopMost=alert||model.Flag("over");
            revision=model.Text("revision");
            noticeState=notice?model:null;
            bool edit=notice&&model.Flag("editing")&&model.Flag("canReply");
            bool focus=edit&&!editing;
            if(edit!=editing){editing=edit;UpdateStyles();}
            string next=model.Render(compact,sharing,ring,notice,waitingFrame);
            if(next!=pending||!Visible){pending=next;Flush();}
            if(focus&&Visible&&Opacity>0){
                // Only a validated click on Reply may take keyboard focus.
                Activate();page.Focus();
            }
        }
        internal void Conceal(){
            if(IsDisposed)return;
            expiry.Stop();fade.Stop();motion.Stop();travel.Reset();leaving=false;waitingFrame=false;entrance.Reset();
            if(pending==null&&!Visible)return;
            revision=pending=null;noticeState=null;
            if(Visible)Hide();
            if(editing){editing=false;UpdateStyles();}
            if(ready)try{page.CoreWebView2.PostWebMessageAsJson("null");}catch(Exception){}
        }
    }

    // Retain native keyboard navigation, accessibility and notification-area
    // owner behavior. Only the surface, icons and typography are custom.
    // Retain WinForms keyboard, role and DialogResult handling. A close prompt
    // must remain usable if the main web document has stopped responding.
    static GraphicsPath PromptShape(float x,float y,float width,float height,float radius){
        var shape=new GraphicsPath();
        float d=Math.Min(Math.Min(width,height),radius*2);
        shape.AddArc(x,y,d,d,180,90);shape.AddArc(x+width-d,y,d,d,270,90);
        shape.AddArc(x+width-d,y+height-d,d,d,0,90);shape.AddArc(x,y+height-d,d,d,90,90);
        shape.CloseFigure();return shape;
    }
    // GDI+ exposes the embedded variable font as a single face. Apply optical
    // tracking and a light outline to the native bold labels at the current DPI.
    static void PanelCaption(Graphics g,string text,Font font,Color color,RectangleF box,
                             float tracking,float stroke,bool centered=false){
        if(String.IsNullOrEmpty(text)||box.Width<=0||box.Height<=0)return;
        var saved=g.Save();
        try{
            g.SetClip(box,CombineMode.Intersect);
            g.TranslateTransform(box.X,box.Y);
            g.ScaleTransform(tracking,1);
            var bounds=new RectangleF(0,0,box.Width/tracking,box.Height);
            using(var format=new StringFormat(StringFormat.GenericTypographic))
            using(var brush=new SolidBrush(color))
            using(var path=new GraphicsPath()){
                format.FormatFlags|=StringFormatFlags.NoWrap;
                format.Trimming=StringTrimming.EllipsisCharacter;
                format.LineAlignment=StringAlignment.Center;
                if(centered)format.Alignment=StringAlignment.Center;
                g.SmoothingMode=SmoothingMode.AntiAlias;
                g.PixelOffsetMode=PixelOffsetMode.Half;
                try{
                    path.AddString(text,font.FontFamily,(int)font.Style,font.Size,bounds,format);
                }catch(ArgumentException){
                    g.DrawString(text,font,brush,bounds,format);
                    return;
                }
                g.FillPath(brush,path);
                // GDI+ clamps thin pens to one device pixel. Match the desired
                // fractional coverage by varying opacity below that threshold.
                float width=stroke*g.DpiX/96f;
                var ink=Color.FromArgb((int)Math.Round(Math.Min(1f,width)*255),color);
                using(var pen=new Pen(ink,Math.Max(1f,width))){
                    pen.LineJoin=LineJoin.Round;
                    g.DrawPath(pen,path);
                }
            }
        }finally{g.Restore(saved);}
    }
    sealed class PromptLabel : Label {
        internal bool Heading;
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;
            if(Heading){
                PanelCaption(g,Text,Font,ForeColor,ClientRectangle,.948f,.86f);
                return;
            }
            var state=g.Save();
            g.TextRenderingHint=TextRenderingHint.AntiAlias;
            g.ScaleTransform(.955f,1);
            using(var brush=new SolidBrush(ForeColor))
            using(var format=new StringFormat(StringFormat.GenericTypographic)){
                format.LineAlignment=StringAlignment.Center;
                g.DrawString(Text,Font,brush,new RectangleF(0,0,Width/.955f,Height),format);
            }
            g.Restore(state);
        }
    }
    sealed class PromptButton : Button {
        internal Color Fill,FocusColor;
        internal bool Cross;
        public PromptButton(){
            FlatStyle=FlatStyle.Flat;FlatAppearance.BorderSize=0;UseVisualStyleBackColor=false;
            Cursor=Cursors.Hand;DoubleBuffered=true;
        }
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;
            float scale=g.DpiX/96f;
            g.Clear(BackColor);g.SmoothingMode=SmoothingMode.AntiAlias;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            using(var shape=PromptShape(0,0,Width,Height,(Cross?8:12)*scale)){
                using(var bg=new SolidBrush(Fill))g.FillPath(bg,shape);
                if(ClientRectangle.Contains(PointToClient(System.Windows.Forms.Cursor.Position)))
                    using(var hover=new SolidBrush(Color.FromArgb(26,ForeColor)))g.FillPath(hover,shape);
                if(Focused&&ShowFocusCues)
                    using(var ring=PromptShape(scale,scale,Width-2*scale,Height-2*scale,(Cross?8:12)*scale))
                    using(var pen=new Pen(FocusColor,2*scale))g.DrawPath(pen,ring);
            }
            if(Cross){
                float x=Width/2f,y=Height/2f,d=5.83f*scale;
                using(var pen=new Pen(ForeColor,1.54f*scale)){
                    pen.StartCap=pen.EndCap=LineCap.Round;
                    g.DrawLine(pen,x-d,y-d,x+d,y+d);g.DrawLine(pen,x+d,y-d,x-d,y+d);
                }
            }else PanelCaption(g,Text,Font,ForeColor,ClientRectangle,.955f,.30f,true);
        }
    }
    sealed class PreferenceSwitch : CheckBox {
        internal Color On,Off,Edge,Knob,FocusColor;
        public PreferenceSwitch(){
            FlatStyle=FlatStyle.Flat;Cursor=Cursors.Hand;DoubleBuffered=true;
        }
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;
            float scale=g.DpiX/96f,size=18*scale,top=(Height-size)/2;
            g.Clear(BackColor);g.SmoothingMode=SmoothingMode.AntiAlias;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            using(var path=PromptShape(scale/2,top+scale/2,size-scale,size-scale,2*scale)){
                using(var fill=new SolidBrush(Checked?On:Off))g.FillPath(fill,path);
                using(var border=new Pen(Checked?On:Edge,scale))g.DrawPath(border,path);
                if(Checked)using(var mark=new Pen(Knob,2*scale)){
                    mark.StartCap=mark.EndCap=LineCap.Round;mark.LineJoin=LineJoin.Round;
                    g.DrawLines(mark,new[]{new PointF(4*scale,top+9*scale),new PointF(8*scale,top+13*scale),
                        new PointF(14*scale,top+5*scale)});
                }
                if(Focused&&ShowFocusCues)using(var pen=new Pen(FocusColor,2*scale))g.DrawPath(pen,path);
            }
            float left=size+8*scale;
            PanelCaption(g,Text,Font,ForeColor,new RectangleF(left,0,Width-left,Height),.958f,.54f);
        }
    }
    sealed class TrayMenu : ContextMenuStrip {
        internal int Inset=8;
        protected override Padding DefaultPadding {get{return new Padding(Inset);}}
    }
    sealed class TrayPaint : ToolStripProfessionalRenderer,IDisposable {
        internal enum Symbol {Chat,Phone,Mic,Mute,Compact,End,Stop,User,Gear,Exit,Min}
        readonly PrivateFontCollection fonts=new PrivateFontCollection();
        readonly Bitmap symbols;
        readonly FontFamily family;
        IntPtr buffer;
        Color side,surface,raised,fg,edge,line,danger,negative;
        internal TrayPaint(){
            RoundedEdges=false;
            using(var data=new MemoryStream(Updates.Resource("Tray/actions.png")))
            using(var image=new Bitmap(data))symbols=new Bitmap(image);
            try{
                var font=Updates.Resource("stream/assets/Manrope.ttf");
                buffer=Marshal.AllocHGlobal(font.Length);
                Marshal.Copy(font,0,buffer,font.Length);
                fonts.AddMemoryFont(buffer,font.Length);
                if(fonts.Families.Length>0)family=fonts.Families[0];
            }catch(ArgumentException){}
            if(family==null||!family.IsStyleAvailable(FontStyle.Regular))family=new FontFamily("Segoe UI");
            Palette(new PanelState());
        }
        internal Font UiFont(float pixels,bool bold){
            return new Font(family,pixels,bold&&family.IsStyleAvailable(FontStyle.Bold)?
                FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel);
        }
        internal void Palette(PanelState model){
            side=model.Swatch("side",0x202034);raised=model.Swatch("raised",0x333450);
            fg=model.Swatch("fg",0xf4f4ff);surface=model.Swatch("surface",0x292a42);
            edge=model.Swatch("edge",0x8489aa);line=model.Swatch("line",0x34354e);
            negative=model.Swatch("negative",0x50263f);danger=model.Swatch("danger",0xff9bab);
        }
        public void Dispose(){
            symbols.Dispose();family.Dispose();fonts.Dispose();
            if(buffer!=IntPtr.Zero){Marshal.FreeHGlobal(buffer);buffer=IntPtr.Zero;}
        }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e){
            e.Graphics.Clear(side);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e){
            if(!(e.ToolStrip is TrayMenu))
                using(var p=new Pen(edge))e.Graphics.DrawRectangle(p,0,0,e.ToolStrip.Width-1,e.ToolStrip.Height-1);
        }
        protected override void OnRenderImageMargin(ToolStripRenderEventArgs e){}
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e){
            int y=e.Item.Height/2;
            int pad=Math.Max(0,e.ToolStrip.Padding.Left-2);
            using(var p=new Pen(line))e.Graphics.DrawLine(p,pad,y,e.Item.Width-pad-1,y);
        }
        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e){
            if(Symbol.User.Equals(e.Item.Tag)&&!e.Item.Selected&&!e.Item.Pressed)return;
            e.ArrowColor=fg;base.OnRenderArrow(e);
        }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e){
            bool stop=Symbol.Stop.Equals(e.Item.Tag);
            if(e.Item.Enabled&&!stop&&!e.Item.Selected&&!e.Item.Pressed)return;
            int w=e.Item.Width,h=e.Item.Height,d=Math.Min(h,(int)(20*e.Graphics.DpiX/96));
            if(d<1||w<d)return;
            using(var path=new GraphicsPath())
            using(var brush=new SolidBrush(stop?negative:e.Item.Enabled?raised:surface)){
                path.AddArc(0,0,d,d,180,90);path.AddArc(w-d,0,d,d,270,90);
                path.AddArc(w-d,h-d,d,d,0,90);path.AddArc(0,h-d,d,d,90,90);path.CloseFigure();
                var save=e.Graphics.Save();
                e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
                e.Graphics.PixelOffsetMode=PixelOffsetMode.Half;
                e.Graphics.FillPath(brush,path);
                e.Graphics.Restore(save);
            }
        }
        void DrawSymbol(Graphics g,Rectangle destination,Symbol glyph,Color color){
            var tint=new ColorMatrix{Matrix40=color.R/255f,Matrix41=color.G/255f,Matrix42=color.B/255f};
            using(var options=new ImageAttributes()){
                options.SetColorMatrix(tint);
                g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                g.DrawImage(symbols,destination,80*(int)glyph,0,80,80,GraphicsUnit.Pixel,options);
            }
        }
        internal Icon StopIcon(){
            int size=SystemInformation.SmallIconSize.Width;
            using(var image=new Bitmap(size,size))
            using(var g=Graphics.FromImage(image)){
                DrawSymbol(g,new Rectangle(0,0,size,size),Symbol.Stop,Color.FromArgb(230,63,81));
                return MakeIcon(image);
            }
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e){
            var g=e.Graphics;
            var save=g.Save();
            float scale=g.DpiX/96f;
            var item=e.Item;
            bool icon=item.Tag is Symbol;
            var color=Symbol.Stop.Equals(item.Tag)?danger:fg;
            int left=icon?(int)(40*scale):item.Enabled?e.TextRectangle.Left:(int)(14*scale);
            if(icon){
                int size=(int)(20*scale);
                var destination=new Rectangle((int)(12*scale),(item.Height-size)/2,size,size);
                DrawSymbol(g,destination,(Symbol)item.Tag,color);
            }
            var bounds=new RectangleF(left,0,Math.Max(1,item.Width-left-(Symbol.User.Equals(item.Tag)?26:8)*scale),item.Height);
            float stroke=!item.Enabled?0.36f:Symbol.Stop.Equals(item.Tag)?0.31f:0.50f;
            using(var font=UiFont(14*scale,true))
                PanelCaption(g,e.Text,font,color,bounds,item.Enabled?0.957f:0.933f,stroke);
            g.Restore(save);
        }
    }

    sealed partial class Shell {
        readonly TrayPaint trayPaint=new TrayPaint();
        PanelState desk=new PanelState();
        SmallPanel compactPanel,ringPanel;
        readonly SmallPanel[] messagePanels=new SmallPanel[3];
        readonly Timer quietCheck=new Timer{Interval=600};
        int displayCount;
        void HideMessages(){
            foreach(var panel in messagePanels)if(panel!=null)panel.Conceal();
        }
        void ReleaseMessages(){
            for(int i=0;i<messagePanels.Length;i++){
                if(messagePanels[i]!=null)messagePanels[i].Dispose();
                messagePanels[i]=null;
            }
        }
        void CardAction(string stamp,string command){
            if(exiting||prompting||!desk.Flag("ready")||!NotificationsAllowed())return;
            var item=desk.Cards().Find(c=>c.Text("revision")==stamp);
            if(item==null||item.Until(false)<=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()||
                !SmallPanel.CardCommand(item,command))return;
            if(command=="open"||command=="redial")openingNotice=stamp;
            SendDesk("note:"+stamp+":"+command);
        }
        void PaintMessages(Rectangle work){
            var cards=desk.Cards();
            for(int i=0;i<messagePanels.Length;i++){
                var p=messagePanels[i];
                if(p==null)continue;
                if(p.IsDisposed)messagePanels[i]=null;
                else if(!cards.Exists(c=>c.Slot==p.Slot)){
                    if(desk.Flag("softExit"))p.Dismiss();else p.Conceal();
                }
            }
            int offset=0;
            if(desk.Text("corner")=="tr"&&compactPanel!=null&&compactPanel.Visible&&work.IntersectsWith(compactPanel.Bounds))
                offset=Math.Max(0,compactPanel.Bottom-work.Top+8);
            Rectangle? reserved=ringPanel!=null&&ringPanel.Stamp!=null?(Rectangle?)ringPanel.Bounds:null;
            foreach(var card in cards){
                int index=Array.FindIndex(messagePanels,p=>p!=null&&p.Slot==card.Slot);
                if(index<0)index=Array.FindIndex(messagePanels,p=>p==null||p.Stamp==null&&!p.Leaving);
                if(index<0)index=Array.FindIndex(messagePanels,p=>p!=null&&p.Leaving);
                if(index<0)break;
                var panel=messagePanels[index];
                if(panel==null)panel=messagePanels[index]=new SmallPanel(runtime,true,CardAction);
                panel.PaintState(card,work,false,false,false,true,offset,reserved);
                if(panel.Stamp!=null)offset+=panel.Height+Math.Max(8,panel.Width/38);
            }
        }
        bool? deskHidden;
        bool captionAvailable,customCaption,positionRestored;
        readonly PanelVisibility callBar=new PanelVisibility(),shareBar=new PanelVisibility();
        string trayMode="",windowMode="",openingNotice="";
        Icon originalSmall,currentSmall;
        int lastBadge=-1;
        bool taskReady,stopAdded,stopVisible;
        readonly Timer boundsDelay=new Timer{Interval=500};

        void SetupPanels(Icon initial){
            originalSmall=initial;
            menu.Renderer=trayPaint;
            menu.Items.Add(Text);
            menu.Padding=new Padding(8);
            menu.Font=new Font("Segoe UI",10f,FontStyle.Bold);
            boundsDelay.Tick+=delegate{
                boundsDelay.Stop();
                if(exiting||fullscreen||!desk.Flag("savePosition")||WindowState!=FormWindowState.Normal)return;
                SendDesk("bounds:"+Left+","+Top+","+Width+","+Height);
            };
            Move+=delegate{SaveBoundsSoon();};
            Resize+=delegate{SaveBoundsSoon();ReportWindowMode();RefreshPanels();};
            VisibleChanged+=delegate{RefreshPanels();};
            // Only poll while a popup is present, never on the network.
            // Entering a game or presentation also hides already visible cards.
            quietCheck.Tick+=delegate{
                bool any=ringPanel!=null&&ringPanel.Visible||Array.Exists(messagePanels,p=>p!=null&&p.Visible);
                if(!any){quietCheck.Stop();return;}
                if(!NotificationsAllowed()){
                    quietCheck.Stop();HideMessages();if(ringPanel!=null)ringPanel.Conceal();
                    SendDesk("quiet");
                }
            };
            Activated+=delegate{
                if(ringPanel!=null)ringPanel.Conceal();
                HideMessages();
                if(callBar.Manual||shareBar.Manual){
                    if(callBar.Manual)callBar.Reset();
                    if(shareBar.Manual)shareBar.Reset();
                    RefreshPanels();
                }
            };
            Deactivate+=delegate{
                if(!exiting&&IsHandleCreated&&desk.Flag("ring"))
                    BeginInvoke(new Action(RefreshPanels));
            };
        }
        void SaveBoundsSoon(){
            if(!exiting&&positionRestored&&Visible&&!fullscreen&&desk.Flag("savePosition")&&WindowState==FormWindowState.Normal){
                boundsDelay.Stop();boundsDelay.Start();
            }
        }
        [StructLayout(LayoutKind.Sequential)]
        struct MinMaxInfo {
            public Point reserved;
            public Size maxSize;
            public Point maxPosition;
            public Size minTrack,maxTrack;
        }
        bool PanelMessage(ref Message m){
            if(TaskButtonReady!=0&&m.Msg==TaskButtonReady&&!exiting&&tray!=null){
                taskReady=true;stopAdded=stopVisible=false;lastBadge=-1;TaskBadge();
            }
            if(m.Msg==0x0111&&m.LParam==IntPtr.Zero&&m.WParam.ToInt64()==((ThumbnailClicked<<16)|StopShareButton)){
                if(stopVisible&&Visible&&!exiting&&desk.Flag("ready")&&desk.Flag("sharing"))
                    DesktopAction(desk.Text("revision"),"stop");
                return true;
            }
            if(m.Msg==0x0024&&customCaption&&!fullscreen&&m.LParam!=IntPtr.Zero){ // WM_GETMINMAXINFO
                // Without WS_CAPTION Windows can maximize over the taskbar.
                // Preserve WinForms' tracking limits and fit the client to the
                // monitor's work area, including taskbars on the left or top.
                base.WndProc(ref m);
                var info=Marshal.PtrToStructure<MinMaxInfo>(m.LParam);
                var screen=Screen.FromHandle(m.HWnd);
                var work=screen.WorkingArea;
                info.maxSize=SizeFromClientSize(work.Size);
                info.maxPosition=new Point(work.Left-screen.Bounds.Left-(info.maxSize.Width-work.Width)/2,
                    work.Top-screen.Bounds.Top-(info.maxSize.Height-work.Height)/2);
                Marshal.StructureToPtr(info,m.LParam,false);
                m.Result=IntPtr.Zero;
                return true;
            }
            if(m.Msg==0x007E&&!exiting&&IsHandleCreated){ // WM_DISPLAYCHANGE
                displayCount=0;
                BeginInvoke(new Action(delegate{
                    if(IsDisposed||exiting)return;
                    if(!fullscreen&&WindowState==FormWindowState.Normal)Bounds=VisibleBounds(Bounds,MinimumSize);
                    RefreshPanels();
                }));
            }
            return false;
        }
        // WS_CAPTION combines WS_BORDER and WS_DLGFRAME. Keep WS_BORDER so
        // switching titles while maximized does not shift the resize edges.
        // Shrinking WM_NCCALCSIZE alone left DWM painting a second button row.
        protected override CreateParams CreateParams {
            get{
                var p=base.CreateParams;
                const int WS_DLGFRAME=0x00400000;
                if(customCaption&&!fullscreen)p.Style&=~WS_DLGFRAME;
                return p;
            }
        }
        void Caption(bool custom){
            custom=custom&&captionAvailable;
            if(customCaption==custom)return;
            customCaption=custom;
            if(IsHandleCreated&&!fullscreen&&!IsDisposed)UpdateStyles();
        }
        void SendDesk(string value){
            try{if(!exiting&&core!=null&&core.Source==home)core.PostWebMessageAsString("frameroom:desk:"+value);}
            catch(Exception){}
        }
        void ReportWindowMode(){
            if(exiting||core==null||WindowState==FormWindowState.Minimized)return;
            string mode=fullscreen?"full":WindowState==FormWindowState.Maximized?"max":"normal";
            if(windowMode==mode)return;
            windowMode=mode;SendDesk("zoom:"+mode);
        }
        void DeskMessage(string value){
            const string prefix="frameroom:desk:state:";
            if(exiting||value==null||value.Length>8192)return;
            if(value=="frameroom:desk:reset"){ResetPanels();return;}
            if(openingNotice.Length!=0&&value=="frameroom:desk:opened:"+openingNotice){
                openingNotice="";
                if(!prompting&&desk.Flag("ready"))BeginInvoke(new Action(Restore));
                return;
            }
            if(value=="frameroom:desk:compact:"+desk.Text("revision")){
                if(!prompting&&Visible&&ContainsFocus&&desk.Flag("ready")&&desk.Flag("call")){
                    callBar.Reset();
                    WindowState=FormWindowState.Minimized;
                    RefreshPanels();
                }
                return;
            }
            if(value.StartsWith("frameroom:desk:boot:",StringComparison.Ordinal)){
                if(Visible&&!prompting&&ContainsFocus&&desk.Flag("ready"))
                    BeginInvoke(new Action(()=>ChooseStartup(value.Substring("frameroom:desk:boot:".Length))));
                return;
            }
            if(value.StartsWith(prefix,StringComparison.Ordinal)){
                PanelState next;
                try{next=new PanelState(value.Substring(prefix.Length));}
                catch(Exception){return;}
                desk=next;
                if(!positionRestored){
                    positionRestored=true;
                    var v=desk.Text("bounds").Split(',');
                    int x,y,w,h;
                    if(desk.Flag("savePosition")&&v.Length==4&&Int32.TryParse(v[0],out x)&&Int32.TryParse(v[1],out y)&&
                       Int32.TryParse(v[2],out w)&&Int32.TryParse(v[3],out h)&&x>=-100000&&x<=100000&&y>=-100000&&y<=100000&&
                       w>=480&&w<=32000&&h>=320&&h<=32000&&WindowState==FormWindowState.Normal&&!fullscreen)
                        Bounds=VisibleBounds(new Rectangle(x,y,w,h),MinimumSize);
                }
                Caption(!desk.Flag("standard"));
                ReportWindowMode();RefreshPanels();
                return;
            }
            if(!customCaption||!Visible||fullscreen||prompting)return;
            if(value=="frameroom:desk:deskMin")WindowState=FormWindowState.Minimized;
            else if(value=="frameroom:desk:deskMax")WindowState=WindowState==FormWindowState.Maximized?
                FormWindowState.Normal:FormWindowState.Maximized;
            else if(value=="frameroom:desk:deskClose")BeginInvoke(new Action(()=>Request(!desk.Flag("tray"))));
        }
        void ChooseStartup(string mode){
            if(IsDisposed||exiting||prompting||!Visible||!ContainsFocus||!desk.Flag("ready")||core==null||core.Source!=home)return;
            string question=mode=="manual"?"Отключить запуск FrameRoom при входе в Windows?":
                mode=="window"?"Открывать окно FrameRoom при входе в Windows?":
                mode=="tray"?"При входе в Windows запускать FrameRoom в трее с подключением? При установленном PIN сначала понадобится разблокировка.":
                mode=="idle"?"При входе в Windows запускать FrameRoom в трее без подключения до первого открытия окна?":null;
            if(question==null)return;
            prompting=true;
            try{
                bool apply=MessageBox.Show(this,question,Text,MessageBoxButtons.YesNo,MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2)==DialogResult.Yes;
                SendDesk("boot:"+WindowsIntegration.StartupMode(apply?mode:null));
            }finally{prompting=false;RefreshPanels();}
        }
        void ResetPanels(){
            desk=new PanelState();windowMode=openingNotice="";deskHidden=null;
            callBar.Reset();shareBar.Reset();Caption(false);
            if(menu.Visible)menu.Close();
            if(compactPanel!=null){compactPanel.Dispose();compactPanel=null;}
            ReleaseMessages();displayCount=0;quietCheck.Stop();
            if(ringPanel!=null){ringPanel.Dispose();ringPanel=null;}
            RefreshPanels();
        }
        void DisposePanels(){
            boundsDelay.Stop();boundsDelay.Dispose();
            trayPaint.Dispose();
            if(compactPanel!=null)compactPanel.Dispose();
            ReleaseMessages();quietCheck.Stop();quietCheck.Dispose();
            if(ringPanel!=null)ringPanel.Dispose();
            if(currentSmall!=null){tray.Icon=originalSmall;currentSmall.Dispose();currentSmall=null;}
        }
        void TaskBadge(){
            if(!Visible||!IsHandleCreated||exiting)return;
            bool sharing=desk.Flag("ready")&&desk.Flag("sharing");
            bool changeStop=taskReady&&sharing!=stopVisible;
            if(lastBadge==desk.Badge&&!changeStop)return;
            ITaskbarList3 taskbar=null;
            try{
                taskbar=(ITaskbarList3)new TaskbarList();taskbar.HrInit();
                if(changeStop){
                    try{
                        using(var icon=trayPaint.StopIcon()){
                            // THB_ICON | THB_TOOLTIP | THB_FLAGS. Windows allows adding
                            // the toolbar just once per taskbar button, then updating it.
                            var button=new ThumbButton{mask=14,id=StopShareButton,icon=icon.Handle,
                                tip=sharing?"Остановить показ":"",flags=sharing?0u:9u};
                            if(!stopAdded)taskbar.ThumbBarAddButtons(Handle,1,ref button);
                            else taskbar.ThumbBarUpdateButtons(Handle,1,ref button);
                            stopAdded=true;stopVisible=sharing;
                        }
                    }catch(COMException){}
                }
                if(lastBadge==desk.Badge)return;
                if(desk.Badge==0)taskbar.SetOverlayIcon(Handle,IntPtr.Zero,"");
                else using(var image=new Bitmap(48,48))
                    using(var g=Graphics.FromImage(image))
                    using(var back=new SolidBrush(Accent))
                    using(var ink=new SolidBrush(Page))
                    using(var font=new Font("Segoe UI",desk.Badge>9?22f:29f,FontStyle.Bold,GraphicsUnit.Pixel))
                    using(var flags=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center}){
                        g.SmoothingMode=SmoothingMode.AntiAlias;
                        g.FillEllipse(back,0,0,47,47);
                        g.DrawString(desk.Badge>99?"99+":desk.Badge.ToString(),font,ink,new RectangleF(0,0,48,48),flags);
                        using(var mark=MakeIcon(image))taskbar.SetOverlayIcon(Handle,mark.Handle,"Непрочитанных "+desk.Badge);
                    }
                lastBadge=desk.Badge;
            }catch(COMException){}catch(InvalidCastException){}
            finally{if(taskbar!=null)Marshal.ReleaseComObject(taskbar);}
        }
        void TrayMark(bool active){
            TaskBadge();
            string mode=active?"live":desk.Badge>0?"news":"normal";
            int size=SystemInformation.SmallIconSize.Width;
            string key=mode+size;
            if(key!=trayMode){
                trayMode=key;
                try{
                    int pixels=256;
                    foreach(int n in new[]{16,20,24,32,40,48,64,96,128,256})if(size<=n){pixels=n;break;}
                    using(var buffer=new MemoryStream(Updates.Resource("Tray/"+mode+pixels+".png")))
                    using(var image=new Bitmap(buffer)){
                        Icon old=currentSmall;
                        currentSmall=MakeIcon(image);tray.Icon=currentSmall;
                        if(old!=null)old.Dispose();
                    }
                }catch(Exception){tray.Icon=originalSmall;}
            }
            tray.Text=!desk.Flag("ready")?"Откройте FrameRoom для подключения":desk.Flag("sharing")?"FrameRoom · Идёт показ":
                active?"FrameRoom · "+(desk.Flag("sending")?"Разговор":desk.Text("micLabel")):
                desk.Badge>0?"FrameRoom · Непрочитанных "+desk.Badge:Text;
        }
        void BuildTray(string openTitle){
            while(menu.Items.Count>0){var item=menu.Items[0];menu.Items.RemoveAt(0);item.Dispose();}
            trayPaint.Palette(desk);
            float scale;
            using(var g=menu.CreateGraphics())scale=g.DpiX/96f;
            int inset=(int)(8*scale);
            ((TrayMenu)menu).Inset=inset;
            menu.Padding=new Padding(inset);
            menu.AutoSize=false;
            string stamp=desk.Text("revision");
            Action<string,string,TrayPaint.Symbol> add=(label,command,icon)=>
                menu.Items.Add(label,null,delegate{DesktopAction(stamp,command);}).Tag=icon;
            menu.Items.Add(openTitle,null,delegate{Restore();}).Tag=TrayPaint.Symbol.Chat;
            if(!desk.Flag("ready"))menu.Items.Add("Откройте FrameRoom для подключения").Enabled=false;
            else{
                menu.Items.Add(new ToolStripSeparator());
                if(desk.Flag("call")){
                    menu.Items.Add(desk.Text("title")+" · "+desk.Text("micLabel")).Enabled=false;
                    add("Вернуться в разговор","return",TrayPaint.Symbol.Phone);
                    add(desk.Flag("mic")?"Выключить микрофон":"Включить микрофон","mic",
                        desk.Flag("sending")?TrayPaint.Symbol.Mic:TrayPaint.Symbol.Mute);
                    bool visible=callBar.Visible(MinimizedToTray);
                    add(visible?"Скрыть панель":"Показать панель",visible?"hide":"show",TrayPaint.Symbol.Compact);
                    add(desk.Flag("channel")?"Выйти из канала":"Завершить разговор","leave",TrayPaint.Symbol.End);
                }else if(desk.Flag("elsewhere"))menu.Items.Add("Разговор идёт на телефоне").Enabled=false;
                if(desk.Flag("sharing")){
                    bool visible=shareBar.Visible(MinimizedToTray);
                    add(visible?"Скрыть панель показа":"Показать панель показа",visible?"hideShare":"showShare",TrayPaint.Symbol.Compact);
                    add("Остановить показ","stop",TrayPaint.Symbol.Stop);
                }
                if(desk.Flag("call")||desk.Flag("sharing"))menu.Items.Add(new ToolStripSeparator());
                var status=new ToolStripMenuItem("Статус");
                status.Tag=TrayPaint.Symbol.User;
                string[] states={"online","away","dnd","invisible"},labels={"В сети","Отошёл","Не беспокоить","Невидимый"};
                for(int i=0;i<states.Length;i++){
                    string code=states[i];
                    var option=new ToolStripMenuItem(labels[i],null,delegate{DesktopAction(stamp,"status-"+code);});
                    option.Checked=code==desk.Text("presence");if(option.Checked)status.Text=labels[i];
                    status.DropDownItems.Add(option);
                }
                status.DropDown.BackColor=Surface;status.DropDown.ForeColor=Color.White;
                status.DropDown.Renderer=menu.Renderer;
                menu.Items.Add(status);
                add("Настройки","settings",TrayPaint.Symbol.Gear);
                if(Visible&&!prompting)menu.Items.Add("Свернуть в трей",null,delegate{Request(false);}).Tag=TrayPaint.Symbol.Min;
            }
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Выйти из FrameRoom",null,delegate{Request(true);}).Tag=TrayPaint.Symbol.Exit;
            foreach(ToolStripItem option in menu.Items){
                if(option is ToolStripSeparator){
                    option.AutoSize=false;
                    option.Size=new Size((int)(294*scale),(int)(13*scale));option.Margin=Padding.Empty;
                    continue;
                }
                int gap=(int)(2*scale);
                option.AutoSize=false;option.Size=new Size((int)(294*scale),(int)((option.Enabled?36:45)*scale));
                option.Margin=new Padding(inset,option==menu.Items[0]?0:TrayPaint.Symbol.Stop.Equals(option.Tag)?gap*3:gap,
                    inset,option==menu.Items[menu.Items.Count-1]?0:gap);
                option.TextAlign=ContentAlignment.MiddleLeft;
            }
            int height=2*inset;
            foreach(ToolStripItem item in menu.Items)height+=item.Height+item.Margin.Vertical;
            menu.Size=new Size((int)(294*scale)+2*inset,height);
            using(var outline=PromptShape(0,0,menu.Width,menu.Height,15*scale))menu.Region=new Region(outline);
        }
        bool MinimizedToTray{get{return !Visible||WindowState==FormWindowState.Minimized;}}
        void DesktopAction(string stamp,string command){
            if(exiting||prompting||!desk.Flag("ready")||stamp!=desk.Text("revision"))return;
            if(command=="hideShare"||command=="showShare"){
                if(!desk.Flag("sharing"))return;
                shareBar.Select(command=="showShare");RefreshPanels();return;
            }
            if(command=="hide"||command=="show"){
                if(!desk.Flag("call"))return;
                callBar.Select(command=="show");RefreshPanels();return;
            }
            if(command=="answer"||command=="answerMuted"||command=="decline"){
                if(!desk.Flag("ring")||desk.Until(true)<=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()||!NotificationsAllowed())return;
                if(ringPanel!=null)ringPanel.Conceal();
            }
            SendDesk("action:"+stamp+":"+command);
            if(command=="return"||command=="settings"||command=="answer"||command=="answerMuted"||command=="leave"||
               command=="mixer"||command=="share"||command=="cam"&&!desk.Flag("cam")||command=="mic"&&!desk.Flag("mic"))
                BeginInvoke(new Action(Restore));
        }
        void RefreshPanels(){
            if(exiting||IsDisposed||tray==null||desk==null)return;
            bool active=desk.Flag("ready"),call=active&&desk.Flag("call"),sharing=active&&desk.Flag("sharing");
            TrayMark(call||sharing);
            bool hidden=MinimizedToTray;
            bool compact=callBar.Update(call,hidden);
            bool showCapture=shareBar.Update(sharing,hidden);
            bool ring=active&&desk.Flag("ring"),notice=active&&desk.Flag("notice");
            if(runtime==null||core==null)return;
            if(!active){deskHidden=null;displayCount=0;}
            else if(hidden!=deskHidden){
                deskHidden=hidden;
                SendDesk(hidden?"visibility:hidden":"visibility:shown");
            }
            var work=WindowState==FormWindowState.Minimized&&!RestoreBounds.IsEmpty?
                Screen.FromRectangle(RestoreBounds).WorkingArea:Screen.FromControl(this).WorkingArea;
            if(compact||showCapture){
                if(compactPanel==null||compactPanel.IsDisposed)compactPanel=new SmallPanel(runtime,false,DesktopAction);
                compactPanel.PaintState(desk,work,compact,showCapture,false,false);
            }else if(compactPanel!=null)compactPanel.Conceal();
            if(displayCount==0||ring||notice){
                var screens=Screen.AllScreens;
                if(active&&displayCount!=screens.Length){
                    displayCount=screens.Length;SendDesk("monitors:"+displayCount);
                }
                int monitor=desk.Number("monitor",0);
                if(monitor>0&&monitor<=screens.Length)work=screens[monitor-1].WorkingArea;
            }
            bool allowed=(ring||notice)&&!prompting&&NotificationsAllowed();
            if(allowed)quietCheck.Start();
            else{
                quietCheck.Stop();
                if(!prompting&&(ring||notice))SendDesk("quiet");
            }
            // The active window already shows the in-app answer controls.
            if(allowed&&ring&&(hidden||!ContainsFocus)){
                if(ringPanel==null||ringPanel.IsDisposed)ringPanel=new SmallPanel(runtime,true,DesktopAction);
                ringPanel.PaintState(desk,work,false,false,true,false);
            }else if(ringPanel!=null){
                if(!ring&&active&&desk.Flag("softExit")&&!prompting&&ringPanel.Visible&&NotificationsAllowed())ringPanel.Dismiss();
                else ringPanel.Conceal();
            }
            if(allowed&&notice)PaintMessages(work);
            else if(!notice&&active&&!prompting&&desk.Flag("softExit")&&Array.Exists(messagePanels,p=>p!=null&&p.Visible)&&NotificationsAllowed()){
                foreach(var panel in messagePanels)if(panel!=null)panel.Dismiss();
            }else HideMessages();
        }
    }
}
