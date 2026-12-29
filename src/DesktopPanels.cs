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
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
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
    static bool NotificationsAllowed(){
        int state;
        try{return SHQueryUserNotificationState(out state)==0&&state==5;}
        catch(EntryPointNotFoundException){return false;}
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
        internal int NoticeHeight{
            get{
                object lines;
                return fields.TryGetValue("noticeLines",out lines)&&lines is int?
                    92+20*Math.Max(0,Math.Min(2,(int)lines)):132;
            }
        }
        internal string Render(bool compact,bool share,bool ring,bool notice){
            return new JavaScriptSerializer().Serialize(new {state=fields,compact,share,ring,notice});
        }
    }

    // Native secondary HWNDs use the same pinned runtime, but never the main
    // page, authenticated URLs, permission handlers, PTT or any host objects.
    sealed class SmallPanel : Form {
        readonly WebView2 page;
        readonly Action<string,string> run;
        readonly bool alert;
        string pending,revision;
        bool ready,positioned;
        protected override bool ShowWithoutActivation{get{return true;}}
        protected override CreateParams CreateParams{
            get{var p=base.CreateParams;p.ExStyle|=0x08000080;return p;} // NOACTIVATE | TOOLWINDOW
        }
        internal SmallPanel(CoreWebView2Environment environment,bool isAlert,Action<string,string> command){
            run=command;alert=isAlert;
            Text="FrameRoom";ShowInTaskbar=false;ShowIcon=false;StartPosition=FormStartPosition.Manual;
            FormBorderStyle=FormBorderStyle.None;BackColor=Surface;AutoScaleMode=AutoScaleMode.None;
            page=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=Surface};
            Controls.Add(page);
            CreateHandle();
            int corner=2;
            DwmSetWindowAttribute(Handle,33,ref corner,4);
            SetWindowDisplayAffinity(Handle,0x11); // exclude from captures when supported
            Boot(environment);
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
                bool loading=true;
                browser.NavigationStarting+=(s,a)=>{
                    a.Cancel=!loading||a.Uri!="about:blank";
                    if(!a.Cancel)loading=false;
                };
                browser.ProcessFailed+=(s,a)=>{if(!IsDisposed)Dispose();};
                browser.WebMessageReceived+=(s,a)=>{
                    if(IsDisposed||browser.Source!="about:blank"||a.Source!="about:blank"||
                       !a.WebMessageAsJson.StartsWith("\"",StringComparison.Ordinal)||a.WebMessageAsJson.Length>140)return;
                    string value=a.TryGetWebMessageAsString();
                    if(value=="ready"){ready=true;Flush();return;}
                    if(!Visible||String.IsNullOrEmpty(revision)||!value.StartsWith(revision+":",StringComparison.Ordinal))return;
                    string command=value.Substring(revision.Length+1);
                    if(alert){
                        if(command=="expired"){Conceal();return;}
                        if(command!="answer"&&command!="decline"&&command!="open"&&command!="hideNotice")return;
                    }else switch(command){
                        case "pin":case "hide":case "return":case "mic":case "ears":case "cam":
                        case "leave":case "share":case "mixer":case "pause":case "stop":break;
                        default:return;
                    }
                    run(revision,command);
                };
                string source=Encoding.UTF8.GetString(Updates.Resource("DesktopPanel.html"));
                string font=Convert.ToBase64String(Updates.Resource("stream/assets/Manrope.ttf"));
                browser.NavigateToString(source.Replace("__MANROPE__",font).Replace("__PANEL_NONCE__",Guid.NewGuid().ToString("N")));
            }catch(Exception){if(!IsDisposed)Dispose();}
        }
        void Flush(){
            if(!ready||pending==null||IsDisposed)return;
            try{
                page.CoreWebView2.PostWebMessageAsJson(pending);
                if(!Visible)Show();
            }catch(Exception){Dispose();}
        }
        internal void PaintState(PanelState model,Rectangle work,bool compact,bool sharing,bool ring,bool notice){
            if(IsDisposed)return;
            float scale;
            using(var g=CreateGraphics())scale=g.DpiX/96f;
            int w=(int)Math.Ceiling((alert?380:428)*scale);
            int h=(int)Math.Ceiling((alert?(ring?166:model.NoticeHeight):(compact?110:0)+(sharing?106:0))*scale);
            var origin=alert||!positioned?new Point(work.Right-w-(int)Math.Round(16*scale),
                alert?work.Bottom-h-(int)Math.Round(14*scale):work.Top+(int)Math.Round(14*scale)):Location;
            if(Region==null||Width!=w||Height!=h){
                using(var outline=PromptShape(0,0,w,h,15*scale))Region=new Region(outline);
            }
            Bounds=VisibleBounds(new Rectangle(origin.X,origin.Y,w,h),Size.Empty);
            positioned=true;
            TopMost=alert||model.Flag("over");
            revision=model.Text("revision");
            pending=model.Render(compact,sharing,ring,notice);
            Flush();
        }
        internal void Conceal(){
            if(IsDisposed)return;
            revision=pending=null;
            if(Visible)Hide();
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
        SmallPanel compactPanel,alertPanel;
        bool captionAvailable,customCaption,positionRestored,suppressPanel,priorCall,manualPanel;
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
            Activated+=delegate{
                if(alertPanel!=null)alertPanel.Conceal();
                if(manualPanel){manualPanel=false;RefreshPanels();}
            };
        }
        void SaveBoundsSoon(){
            if(!exiting&&positionRestored&&Visible&&!fullscreen&&desk.Flag("savePosition")&&WindowState==FormWindowState.Normal){
                boundsDelay.Stop();boundsDelay.Start();
            }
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
            if(m.Msg==0x007E&&!exiting&&IsHandleCreated){ // WM_DISPLAYCHANGE
                BeginInvoke(new Action(delegate{
                    if(IsDisposed||exiting)return;
                    if(!fullscreen&&WindowState==FormWindowState.Normal)Bounds=VisibleBounds(Bounds,MinimumSize);
                    RefreshPanels();
                }));
            }
            if(m.Msg!=0x0083||!customCaption||fullscreen||m.WParam==IntPtr.Zero||m.LParam==IntPtr.Zero)return false;
            // WM_NCCALCSIZE keeps the system resize borders. Only remove the
            // caption height. Native snap, taskbar and Alt+Space are retained.
            int left=Marshal.ReadInt32(m.LParam,0),top=Marshal.ReadInt32(m.LParam,4);
            base.WndProc(ref m);
            int border=Math.Max(0,Math.Min(64,Marshal.ReadInt32(m.LParam,0)-left));
            Marshal.WriteInt32(m.LParam,4,top+border);
            m.Result=IntPtr.Zero;
            return true;
        }
        void Caption(bool custom){
            custom=custom&&captionAvailable;
            if(customCaption==custom)return;
            customCaption=custom;
            if(IsHandleCreated&&!fullscreen&&!IsDisposed)SetWindowPos(Handle,IntPtr.Zero,0,0,0,0,0x0037);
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
                    suppressPanel=false;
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
            }finally{prompting=false;}
        }
        void ResetPanels(){
            desk=new PanelState();windowMode=openingNotice="";
            suppressPanel=manualPanel=priorCall=false;Caption(false);
            if(menu.Visible)menu.Close();
            if(compactPanel!=null){compactPanel.Dispose();compactPanel=null;}
            if(alertPanel!=null){alertPanel.Dispose();alertPanel=null;}
            RefreshPanels();
        }
        void DisposePanels(){
            boundsDelay.Stop();boundsDelay.Dispose();
            trayPaint.Dispose();
            if(compactPanel!=null)compactPanel.Dispose();
            if(alertPanel!=null)alertPanel.Dispose();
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
                    bool visible=compactPanel!=null&&!compactPanel.IsDisposed&&compactPanel.Visible&&!suppressPanel;
                    add(visible?"Скрыть панель":"Показать панель",visible?"hide":"show",TrayPaint.Symbol.Compact);
                    add(desk.Flag("channel")?"Выйти из канала":"Завершить разговор","leave",TrayPaint.Symbol.End);
                }else if(desk.Flag("elsewhere"))menu.Items.Add("Разговор идёт на телефоне").Enabled=false;
                if(desk.Flag("sharing"))add("Остановить показ","stop",TrayPaint.Symbol.Stop);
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
        void DesktopAction(string stamp,string command){
            if(exiting||prompting||!desk.Flag("ready")||stamp!=desk.Text("revision"))return;
            if(command=="hide"||command=="show"){
                suppressPanel=command=="hide";manualPanel=!suppressPanel;RefreshPanels();return;
            }
            if(command=="answer"||command=="decline"||command=="open"||command=="hideNotice"){
                if(alertPanel!=null)alertPanel.Conceal();
            }
            if(command=="open")openingNotice=stamp;
            SendDesk("action:"+stamp+":"+command);
            if(command=="return"||command=="settings"||command=="answer"||command=="leave"||
               command=="mixer"||command=="share"||command=="cam"&&!desk.Flag("cam")||command=="mic"&&!desk.Flag("mic"))
                BeginInvoke(new Action(Restore));
        }
        void RefreshPanels(){
            if(exiting||IsDisposed||tray==null||desk==null)return;
            bool active=desk.Flag("ready"),call=active&&desk.Flag("call"),sharing=active&&desk.Flag("sharing");
            TrayMark(call||sharing);
            if(call!=priorCall){suppressPanel=manualPanel=false;priorCall=call;}
            bool hidden=!Visible||WindowState==FormWindowState.Minimized;
            bool compact=call&&!suppressPanel&&(hidden||manualPanel);
            bool showCapture=sharing&&(hidden||manualPanel);
            bool ring=active&&desk.Flag("ring"),notice=active&&desk.Flag("notice");
            bool alert=(ring||notice)&&!ContainsFocus&&NotificationsAllowed();
            if(runtime==null||core==null)return;
            var work=Screen.FromControl(this).WorkingArea;
            if(compact||showCapture){
                if(compactPanel==null||compactPanel.IsDisposed)compactPanel=new SmallPanel(runtime,false,DesktopAction);
                compactPanel.PaintState(desk,work,compact,showCapture,false,false);
            }else if(compactPanel!=null)compactPanel.Conceal();
            if(alert){
                if(alertPanel==null||alertPanel.IsDisposed)alertPanel=new SmallPanel(runtime,true,DesktopAction);
                alertPanel.PaintState(desk,work,false,false,ring,!ring&&notice);
            }else if(alertPanel!=null)alertPanel.Conceal();
        }
    }
}
