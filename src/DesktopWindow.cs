// Optional Windows desktop shell. The UI uses scoped message bridges with
// no host objects. Public links never carry our private path.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static partial class DesktopWindow {
    const string AppId=WindowsIntegration.AppId;
    const int RestoreMessage=0x8000+471;
    const int TalkShortcut=472;
    static readonly Color Page=Color.FromArgb(25,25,43);
    static readonly Color Surface=Color.FromArgb(41,42,66);
    static readonly Color Accent=Color.FromArgb(180,163,255);

    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetProp(IntPtr h,string key,IntPtr value);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr GetProp(IntPtr h,string key);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr h,string key);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd,int id,uint modifiers,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd,int id);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc,IntPtr l);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h,int attr,ref int value,int size);

    // Depending on the runtime, PermissionRequested.Uri identifies the
    // requesting origin or document. The top-level URL must be our exact
    // per-launch home in either case. Frames are never allowed to navigate.
    internal static bool VoiceRequest(string home,string source,string uri,bool action,bool call){
        const string origin="http://127.0.0.1:57861";
        Guid path;
        return (action||call)&&source==home&&home!=null&&home.Length==origin.Length+34&&
            home.StartsWith(origin+"/",StringComparison.Ordinal)&&home.EndsWith("/",StringComparison.Ordinal)&&
            Guid.TryParseExact(home.Substring(origin.Length+1,32),"N",out path)&&
            (uri==home||uri==origin||uri==origin+"/");
    }
    static void DarkCaption(Form f){
        int dark=1,caption=ColorTranslator.ToWin32(f.BackColor);
        if(DwmSetWindowAttribute(f.Handle,20,ref dark,4)!=0)DwmSetWindowAttribute(f.Handle,19,ref dark,4);
        DwmSetWindowAttribute(f.Handle,35,ref caption,4);
    }
    internal static void Run(string url,Func<bool> restarting,bool tray,bool lazy){
        Application.EnableVisualStyles();
        using(var data=new MemoryStream(Updates.Resource("FrameRoom.ico")))
        using(var original=new Icon(data))
        using(var icon=new Icon(original,SystemInformation.IconSize))
        using(var small=new Icon(original,SystemInformation.SmallIconSize))
        using(var window=new Shell(url,icon,small))
        using(var timer=new Timer{Interval=150}){
            timer.Tick+=delegate{
                if(!restarting())return;
                timer.Stop();
                window.Restart();
            };
            if(!lazy)timer.Start();
            else window.Shown+=delegate{timer.Start();};
            if(!tray)Application.Run(window);
            else using(var context=new ApplicationContext()){
                // Application.Run(form) would show and activate it on logon.
                window.FormClosed+=delegate{context.ExitThread();};
                window.StartHidden(lazy);
                Application.Run(context);
            }
        }
    }
    internal static bool ActivateExisting(){
        // Unlike Process.MainWindowHandle this also finds an invisible tray window.
        bool found=false;
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            if(GetProp(h,AppId)!=IntPtr.Zero)found=PostMessage(h,RestoreMessage,IntPtr.Zero,IntPtr.Zero);
            return !found;
        },IntPtr.Zero);
        return found;
    }

    // Mark only this window as full-screen. Explorer remains in control of its
    // own taskbar and brings it back when the user switches to another app.
    [ComImport,Guid("602D4995-B13A-429B-A66E-1935E44F4317"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList2 {
        void HrInit();
        void AddTab(IntPtr h);
        void DeleteTab(IntPtr h);
        void ActivateTab(IntPtr h);
        void SetActiveAlt(IntPtr h);
        void MarkFullscreenWindow(IntPtr h,[MarshalAs(UnmanagedType.Bool)]bool full);
    }
    [ComImport,Guid("56FDF344-FD6D-11D0-958A-006097C9A090")] class TaskbarList {}

    sealed partial class Shell : Form {
        WebView2 view;
        readonly NotifyIcon tray;
        readonly ContextMenuStrip menu;
        readonly string home;
        CoreWebView2 core;
        CoreWebView2Environment runtime;
        readonly Timer talkRelease=new Timer{Interval=16};
        bool voiceCall,talkWanted,talkRegistered,talking,releasePending;
        HevcBridge hevc;
        PlayerBridge player;
        PreviewBridge preview;
        CaptureBridge capture;
        ConnectBridge connect;
        ChannelDownload download;
#if FRAMEROOM_PUSH
        PushBridge push;
#endif
        bool fullscreen,prompting,exiting,nativeVideoFull;
        long videoGesture;
        void VideoGesture(){videoGesture=Stopwatch.GetTimestamp();}
        void ExitNativeVideo(){
            videoGesture=0;
            if(!nativeVideoFull)return;
            nativeVideoFull=false;
            Fullscreen(false);
        }
        Rectangle normalBounds;
        FormWindowState normalState;

        internal Shell(string url,Icon icon,Icon small){
            home=url;
            talkRelease.Tick+=delegate{if(releasePending||!TalkHeld())ReleaseTalk();};
            Text="FrameRoom";Icon=icon;ShowIcon=true;ShowInTaskbar=true;BackColor=Page;
            StartPosition=FormStartPosition.CenterScreen;
            var work=Screen.PrimaryScreen.WorkingArea;
            float scale;
            using(var g=Graphics.FromHwnd(IntPtr.Zero))scale=g.DpiX/96f;
            MinimumSize=new Size(Math.Min(work.Width,(int)(780*scale)),Math.Min(work.Height,(int)(560*scale)));
            Size=new Size(Math.Min(work.Width,1440),Math.Min(work.Height,936));
            menu=new TrayMenu {ShowImageMargin=false,BackColor=Surface,ForeColor=Color.White};
            menu.Opening+=delegate{BuildTray("Открыть FrameRoom");};
            tray=new NotifyIcon {Icon=small,Text=Text,ContextMenuStrip=menu,Visible=true};
            tray.MouseClick+=(s,e)=>{if(e.Button==MouseButtons.Left)Restore();};
            SetupPanels(small);
            Shown+=delegate{Initialize();};
        }
        internal void StartHidden(bool lazy){
            // Keep an HWND for a second normal launch, even before first Show.
            CreateHandle();
            if(lazy)tray.Text="Откройте FrameRoom для подключения";
            else BeginInvoke(new Action(Initialize));
        }
        protected override void OnHandleCreated(EventArgs e){
            base.OnHandleCreated(e);
            // Windows can add a caption when creating an overlapped HWND.
            if(customCaption&&!fullscreen)UpdateStyles();
            WindowsIntegration.IdentifyWindow(Handle,true);
            DarkCaption(this);
            SetProp(Handle,AppId,new IntPtr(1));
            if(talkWanted)EnableTalk();
        }
        protected override void OnHandleDestroyed(EventArgs e){
            UnregisterTalk();
            RemoveProp(Handle,AppId);
            WindowsIntegration.IdentifyWindow(Handle,false);
            base.OnHandleDestroyed(e);
        }
        protected override void WndProc(ref Message m){
            if(m.Msg==RestoreMessage){Restore();return;}
            if(m.Msg==0x0312&&m.WParam.ToInt64()==TalkShortcut){ // WM_HOTKEY
                if(voiceCall&&talkRegistered&&!talking&&!exiting&&TalkHeld()&&TalkEvent("down")){
                    talking=true;talkRelease.Start();
                }
                return;
            }
            if(m.Msg==0x0218&&m.WParam.ToInt64()==4)ReleaseTalk(); // PBT_APMSUSPEND
            if(PanelMessage(ref m))return;
            base.WndProc(ref m);
        }
        // Register only Ctrl+Space for a call with push-to-talk enabled.
        // WM_HOTKEY has no key-up notification. Check only these two keys,
        // only while held, including when another window is in the foreground.
        static bool TalkHeld(){return GetAsyncKeyState(0x11)<0&&GetAsyncKeyState(0x20)<0;}
        bool TalkEvent(string state){
            try{
                if(core==null||core.Source!=home)return false;
                core.PostWebMessageAsString("frameroom:voice-ptt:"+state);
                return true;
            }catch(Exception){return false;}
        }
        void EnableTalk(){
            if(!voiceCall||exiting){TalkEvent("unavailable");return;}
            if(!talkRegistered)talkRegistered=RegisterHotKey(Handle,TalkShortcut,0x4002,0x20);
            talkWanted=talkRegistered;
            TalkEvent(talkRegistered?"ready":"unavailable");
        }
        void ReleaseTalk(){
            if(!talking)return;
            // Don't forget a release on a transient WebView failure. Until
            // it goes through, a second press must not hide the pending up.
            if(!TalkEvent("up")&&voiceCall&&!exiting){
                releasePending=true;
                talkRelease.Interval=75;
                return;
            }
            talking=releasePending=false;
            talkRelease.Stop();talkRelease.Interval=16;
        }
        void UnregisterTalk(){
            ReleaseTalk();
            if(talkRegistered){UnregisterHotKey(Handle,TalkShortcut);talkRegistered=false;}
        }
        void StopVoice(){
            voiceCall=talkWanted=false;
            UnregisterTalk();
        }
        void RefreshAudioExclusions(object sender,object args){
            if(exiting||runtime==null)return;
            var pids=new List<int>();
            try{pids.Add((int)core.BrowserProcessId);}catch(Exception){ProcessAudio.KeepWebViewProcesses(pids);}
            try{
                foreach(var process in runtime.GetProcessInfos())pids.Add(process.ProcessId);
            }catch(Exception){
                // A transient failure must not unprotect known audio helpers.
                ProcessAudio.KeepWebViewProcesses(pids);
            }
            ProcessAudio.ProtectWebView(pids.ToArray());
        }
        void Restore(){
            if(IsDisposed||exiting)return;
            if(!Visible)Show();
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            Activate();
            if(view!=null)view.Focus();
            RefreshPanels();
        }
        void Fullscreen(bool on){
            if(fullscreen==on||IsDisposed)return;
            fullscreen=on;
            if(on){
                var screen=Screen.FromControl(this).Bounds;
                normalState=WindowState;
                normalBounds=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                WindowState=FormWindowState.Normal;
                FormBorderStyle=FormBorderStyle.None;
                Bounds=screen;
            }else{
                FormBorderStyle=FormBorderStyle.Sizable;
                Bounds=normalBounds;
                WindowState=normalState;
                DarkCaption(this);
            }
            ITaskbarList2 taskbar=null;
            try{
                taskbar=(ITaskbarList2)new TaskbarList();
                taskbar.HrInit();taskbar.MarkFullscreenWindow(Handle,on);
            }catch(COMException){} // Borderless bounds still work without Explorer.
            finally{if(taskbar!=null)Marshal.ReleaseComObject(taskbar);}
            ReportWindowMode();
        }
        async void Initialize(){
            if(view!=null||exiting||IsDisposed)return;
            try{
                tray.Text=Text;
                view=new WebView2 {Dock=DockStyle.Fill,DefaultBackgroundColor=Page};
                Controls.Add(view);
                VisibleChanged+=ClipVisibility;Resize+=ClipVisibility;
                var profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "FrameRoom","WebView2");
                var environment=await CoreWebView2Environment.CreateAsync(null,profile);
                if(IsDisposed)return;
                await view.EnsureCoreWebView2Async(environment);
                if(IsDisposed)return;
                core=view.CoreWebView2;
                runtime=environment;
                RefreshAudioExclusions(null,null);
                try{runtime.ProcessInfosChanged+=RefreshAudioExclusions;}catch(NotImplementedException){}
                hevc=new HevcBridge(core,this,home);
                view.AllowExternalDrop=false;
                var settings=core.Settings;
                settings.AreHostObjectsAllowed=false;
                settings.AreDevToolsEnabled=false;
                settings.AreBrowserAcceleratorKeysEnabled=false;
                settings.AreDefaultContextMenusEnabled=false;
                settings.IsStatusBarEnabled=false;
                settings.IsBuiltInErrorPageEnabled=false;
                settings.IsSwipeNavigationEnabled=false;
                settings.IsGeneralAutofillEnabled=false;
                settings.IsPasswordAutosaveEnabled=false;
                try{settings.IsNonClientRegionSupportEnabled=true;captionAvailable=settings.IsNonClientRegionSupportEnabled;}
                catch(NotImplementedException){captionAvailable=false;}
                core.NavigationStarting+=(s,a)=>{
                    a.Cancel=a.Uri!=home;
                    if(!a.Cancel){CloseClip();ExitNativeVideo();StopVoice();ResetPanels();}
                };
                core.ProcessFailed+=(s,a)=>{
                    CloseClip();ExitNativeVideo();
                    if(a.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
                       a.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited){StopVoice();ResetPanels();}
                    else ReleaseTalk();
                };
                connect=new ConnectBridge(core,this,home);
                download=new ChannelDownload(core,this,home);
                await core.AddScriptToExecuteOnDocumentCreatedAsync(download.Startup());
                if(IsDisposed||exiting)return;
#if FRAMEROOM_PUSH
                push=new PushBridge(core,home);
                await core.AddScriptToExecuteOnDocumentCreatedAsync(PushBridge.Startup(home));
                if(IsDisposed||exiting)return;
#endif
                capture=new CaptureBridge(core,this,home);
                player=new PlayerBridge(core,this,view,home);
                preview=new PreviewBridge(core,this,view,home);
                player.VideoDoubleClick+=VideoGesture;
                preview.VideoDoubleClick+=VideoGesture;
                core.FrameNavigationStarting+=(s,a)=>{a.Cancel=true;};
                core.NewWindowRequested+=(s,a)=>{
                    a.Handled=true;
                    if(a.IsUserInitiated&&core.Source==home){
                        string address=a.Uri;
                        BeginInvoke(new Action(()=>OpenLink(address)));
                    }
                };
                core.PermissionRequested+=(s,a)=>{
                    if(a.PermissionKind==CoreWebView2PermissionKind.Microphone||
                       a.PermissionKind==CoreWebView2PermissionKind.Camera){
                        // Never grant in code or persist consent. WebView2
                        // prompts the user, including on device changes where
                        // the original activation may already have expired.
                        try{
                            a.SavesInProfile=false;
                            a.State=!exiting&&VoiceRequest(home,core.Source,a.Uri,a.IsUserInitiated,voiceCall)?
                                CoreWebView2PermissionState.Default:CoreWebView2PermissionState.Deny;
                        }catch(Exception){a.State=CoreWebView2PermissionState.Deny;}
                        return;
                    }
                    if(a.PermissionKind!=CoreWebView2PermissionKind.Notifications||a.Uri!=home||!a.IsUserInitiated)
                        a.State=CoreWebView2PermissionState.Deny;
                };
                core.DownloadStarting+=(s,a)=>{
                    string uri=a.DownloadOperation.Uri;
                    Guid blob;
                    bool attachment=uri!=null&&uri.StartsWith("blob:http://127.0.0.1:57861/",StringComparison.Ordinal)&&
                        Guid.TryParseExact(uri.Substring("blob:http://127.0.0.1:57861/".Length),"D",out blob);
                    a.Cancel=core.Source!=home||(!attachment&&uri!=home+"player.html");
                };
                core.WebMessageReceived+=(s,a)=>{
                    if(exiting||a.Source!=home||core.Source!=home)return;
                    if(a.WebMessageAsJson.StartsWith("\"frameroom:clip:",StringComparison.Ordinal)){
                        ClipMessage(a.TryGetWebMessageAsString().Substring(ClipPrefix.Length));return;
                    }
                    if(a.WebMessageAsJson.StartsWith("\"frameroom:desk:",StringComparison.Ordinal)){
                        DeskMessage(a.TryGetWebMessageAsString());return;
                    }
                    switch(a.WebMessageAsJson){
                        // An HWND double click belongs to WinForms, not to the page.
                        // Only accept the corresponding, recent, one-use gesture.
                        case "\"frameroom:video-full:on\"":
                            if(videoGesture!=0&&Stopwatch.GetTimestamp()-videoGesture<2*Stopwatch.Frequency&&
                                !fullscreen&&Visible&&WindowState!=FormWindowState.Minimized){
                                nativeVideoFull=true;Fullscreen(true);
                            }
                            videoGesture=0;break;
                        case "\"frameroom:video-full:off\"":ExitNativeVideo();break;
                        case "\"frameroom:tray\"":BeginInvoke(new Action(()=>Request(false)));break;
                        case "\"frameroom:voice-call:on\"":
                            if(!voiceCall)RefreshAudioExclusions(null,null);
                            voiceCall=true;break;
                        case "\"frameroom:voice-call:off\"":StopVoice();break;
                        case "\"frameroom:voice-ptt:on\"":EnableTalk();break;
                        case "\"frameroom:voice-ptt:off\"":talkWanted=false;UnregisterTalk();break;
                    }
                };
                core.ContainsFullScreenElementChanged+=(s,a)=>{
                    if(core.ContainsFullScreenElement)nativeVideoFull=false;
                    Fullscreen(core.ContainsFullScreenElement||nativeVideoFull);
                };
                // Phone playback handles F11 at the dialog before the event bubbles here.
                await core.AddScriptToExecuteOnDocumentCreatedAsync(connect.Startup()+
                "window.frameRoomDesktop=true;window.frameRoomVideoLinks=true;window.frameRoomCaption="+(captionAvailable?"true":"false")+
                ";window.frameRoomStartup='"+WindowsIntegration.StartupMode(null)+"';"+
                @"window.frameRoomHevc=true;window.frameRoomCapture=true;window.frameRoomD3D=true;window.frameRoomPreview=true;window.frameRoomVoice=true;window.frameRoomVideoFull=true;
                window.addEventListener('keydown',event=>{
                    if(event.key!=='F11'||!event.isTrusted||event.defaultPrevented||event.repeat||
                        event.ctrlKey||event.altKey||event.shiftKey||event.metaKey)return;
                    event.preventDefault();
                    const theater=document.querySelector('#roomWatch:not([slot])')?.shadowRoot?.querySelector('#theater');
                    const target=theater&&!theater.hidden?theater:document.documentElement;
                    (document.fullscreenElement?document.exitFullscreen():target.requestFullscreen()).catch(()=>{});
                });");
                if(IsDisposed)return;
                if(Visible)view.Focus();
                core.Navigate(home);
            }catch(Exception){
                if(IsDisposed||exiting)return;
                MessageBox.Show(this,"Не удалось открыть окно FrameRoom. Проверьте установку Microsoft Edge WebView2 Runtime.",
                    Text,MessageBoxButtons.OK,MessageBoxIcon.Error);
                exiting=true;Close();
            }
        }
        void OpenLink(string address){
            if(IsDisposed||exiting)return;
            foreach(string file in new[]{"help.txt","stream/receiver.txt","stream/scrcpy.txt","stream/LICENSE-qr.txt","stream/WebView2-LICENSE.txt","stream/WebView2-NOTICE.txt"}){
                if(address!=home+file)continue;
                string text=Encoding.UTF8.GetString(Updates.Resource(file)).Replace("\r\n","\n").Replace("\n","\r\n");
                var help=new Form {Text=file=="help.txt"?"Справка FrameRoom":"Лицензии FrameRoom",Icon=Icon,
                    BackColor=Surface,StartPosition=FormStartPosition.CenterParent,Padding=new Padding(20),
                    Size=new Size(Math.Min(820,Width),Math.Min(760,Height))};
                help.Controls.Add(new TextBox {Multiline=true,ReadOnly=true,BackColor=Surface,ForeColor=Color.WhiteSmoke,
                    Dock=DockStyle.Fill,BorderStyle=BorderStyle.None,ScrollBars=ScrollBars.Vertical,
                    Font=new Font("Segoe UI",11f),Text=text,SelectionLength=0});
                DarkCaption(help);help.Show(this);return;
            }
            Uri link;
            if(!Uri.TryCreate(address,UriKind.Absolute,out link)||link.Scheme!=Uri.UriSchemeHttps||
                link.IsLoopback||link.UserInfo.Length!=0||address.Contains(new Uri(home).AbsolutePath))return;
            try{Process.Start(new ProcessStartInfo(link.AbsoluteUri){UseShellExecute=true});}
            catch(System.ComponentModel.Win32Exception){MessageBox.Show(this,"Не удалось открыть ссылку.",Text);}
        }
        bool Confirm(bool quit,bool sharing){
            float scale;
            using(var g=CreateGraphics())scale=g.DpiX/96f;
            Func<int,int> px=n=>(int)Math.Round(n*scale);
            var panel=desk.Swatch("panel",0x25263b);
            var surface=desk.Swatch("surface",0x292a42);
            var text=desk.Swatch("fg",0xf4f4ff);
            var focus=desk.Swatch("focus",0xd8d2ff);
            var title=quit?"Выйти из FrameRoom?":"Скрыть окно в трей?";
            bool option=!quit&&desk.Flag("tray")&&!desk.Flag("remember");
            int height=option?289:226;
            var alert=desk.Swatch("alert",0xffcf8c);
            // Match the application's warning surface (8% alert, 92% surface in sRGB).
            Func<int,int,int> tint=(p,c)=>(p*23+c*2+12)/25;
            var noteColor=quit?surface:
                Color.FromArgb(tint(surface.R,alert.R),tint(surface.G,alert.G),tint(surface.B,alert.B));
            bool dark=panel.GetBrightness()<.5f;
            using(var regular=trayPaint.UiFont(14*scale,true))
            using(var heavy=trayPaint.UiFont(14*scale,true))
            using(var large=trayPaint.UiFont(22*scale,true))
            using(var dialog=new Form {Text=title,BackColor=panel,ForeColor=text,AutoScaleMode=AutoScaleMode.None,
                FormBorderStyle=FormBorderStyle.None,ShowInTaskbar=false,ShowIcon=false,MinimizeBox=false,
                MaximizeBox=false,StartPosition=FormStartPosition.CenterParent,Font=regular,
                ClientSize=new Size(px(500),px(height))}){
                using(var shape=PromptShape(0,0,px(500),px(height),px(24)))dialog.Region=new Region(shape);
                dialog.Paint+=(s,e)=>{
                    using(var pen=new Pen(desk.Swatch("seam",0x40405a),scale)){
                        using(var bg=new SolidBrush(noteColor))
                        using(var note=PromptShape(px(26),px(73),px(448),px(66),px(12))){
                            var state=e.Graphics.Save();
                            e.Graphics.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                            e.Graphics.PixelOffsetMode=System.Drawing.Drawing2D.PixelOffsetMode.Half;
                            e.Graphics.FillPath(bg,note);
                            e.Graphics.Restore(state);
                        }
                        e.Graphics.DrawLine(pen,0,px(height-74),dialog.Width,px(height-74));
                    }
                };
                var heading=new PromptLabel {Left=px(26),Top=px(21),Width=px(400),Height=px(32),Font=large,Text=title,Heading=true,
                    UseCompatibleTextRendering=true,TextAlign=ContentAlignment.MiddleLeft};
                var close=new PromptButton {Name="W05.close",AccessibleName="Закрыть",TabIndex=3,
                    Left=px(448),Top=px(21),Width=px(32),Height=px(32),Cross=true,BackColor=panel,Fill=panel,
                    ForeColor=desk.Swatch("sub",0xb2b4cf),FocusColor=focus,DialogResult=DialogResult.Cancel};
                // Keep private names and capture titles inside the main window.
                // Describe actual sending state separately from microphone intent.
                var audio=desk.Flag("sending")?"Микрофон включён":
                    desk.Flag("mic")?"Звук не передаётся":"Микрофон выключен";
                var active=sharing?(desk.Flag("sharing")?"Показ":"Передача"):"";
                var continuation=voiceCall?(sharing?active+" и разговор продолжатся. ":"Разговор продолжится. "):
                    sharing?active+" продолжится. ":"";
                var body=new PromptLabel {Left=px(40),Top=px(75),Width=px(420),Height=px(62),UseCompatibleTextRendering=true,
                    BackColor=noteColor,TextAlign=ContentAlignment.MiddleLeft,UseMnemonic=false,ForeColor=quit?text:alert,
                    Text=quit?(desk.Flag("elsewhere")?"Телефон останется на связи. ":voiceCall?"Разговор на этом ПК завершится. ":"")+
                      "Захват, просмотр и приём событий на ПК прекратятся.":
                      continuation+(voiceCall?audio+(desk.Flag("cam")?", камера включена. ":", камера выключена. "):"")+
                      "Команды — у значка FrameRoom."};
                var remember=new PreferenceSwitch{Name="W05.remember",TabIndex=2,Left=px(26),Top=px(152),Width=px(448),
                    Height=px(42),Text="Больше не спрашивать без активной передачи",Visible=option,FocusColor=focus,
                    On=desk.Swatch("accent",0xb4a3ff),Off=dark?Color.FromArgb(59,59,59):Color.White,
                    Edge=dark?Color.FromArgb(133,133,133):Color.FromArgb(118,118,118),Knob=desk.Swatch("onAccent",0x19192b)};
                int actionWidth=quit?168:127,actionLeft=500-26-actionWidth;
                var cancel=new PromptButton {Name="W05.cancel",TabIndex=0,Left=px(actionLeft-94),Top=px(height-57),Width=px(84),Height=px(42),
                    BackColor=panel,Fill=panel,ForeColor=desk.Swatch("sub",0xb2b4cf),FocusColor=focus,
                    Font=heavy,Text="Отмена",DialogResult=DialogResult.Cancel};
                var accept=new PromptButton {Name=quit?"W05.confirm":"W05.hide",TabIndex=1,Left=px(actionLeft),Top=px(height-57),
                    Width=px(actionWidth),Height=px(42),BackColor=panel,FocusColor=focus,Font=heavy,
                    Fill=quit?desk.Swatch("negative",0x50263f):desk.Swatch("accent",0xb4a3ff),
                    ForeColor=quit?desk.Swatch("danger",0xff9bab):desk.Swatch("onAccent",0x19192b),
                    Text=quit?"Выйти полностью":"Скрыть в трей",DialogResult=DialogResult.OK};
                dialog.CancelButton=cancel;
                dialog.Controls.AddRange(new Control[]{heading,body,remember,cancel,accept,close});
                dialog.ActiveControl=cancel;
                if(dialog.ShowDialog(this)!=DialogResult.OK)return false;
                if(remember.Checked)SendDesk("remember:"+desk.Text("revision"));
                return true;
            }
        }
        async void Request(bool quit){
            if(IsDisposed||prompting||exiting)return;
            prompting=true;
            try{
                // Do not hide an active capture silently. On timeout require consent.
                bool idle=core==null;
                if(core!=null){
                    try{
                        var check=core.ExecuteScriptAsync("document.body?.dataset.state==='idle' && !document.querySelector('#phoneBox[open]')");
                        idle=await Task.WhenAny(check,Task.Delay(1000))==check&&await check=="true";
                    }catch(Exception){}
                }
                if(IsDisposed)return;
                if(!idle||voiceCall||(!quit&&desk.Flag("tray")&&!desk.Flag("remember"))){Restore();if(!Confirm(quit,!idle))return;}
                if(quit){
                    StopVoice();
                    exiting=true;
                    if(core!=null){
                        try{
#if FRAMEROOM_PUSH
                            // Finish promptly when drained. Give actual attachments a
                            // longer, bounded grace period for multi-part uploads.
                            var deadline=Task.Delay(2500);
                            bool extended=false;
                            while(!deadline.IsCompleted){
                                var state=core.ExecuteScriptAsync("window.FrameLumoPrepareExit?.() !== false ? 0 : window.FrameLumoPrepareExit.files?.() ? 2 : 1");
                                if(await Task.WhenAny(state,deadline)!=state)break;
                                var pending=await state;
                                if(pending!="1"&&pending!="2")break;
                                if(pending=="2"&&!extended){extended=true;deadline=Task.Delay(10000);}
                                await Task.Delay(80);
                            }
#endif
                            var stop=core.ExecuteScriptAsync("window.dispatchEvent(new PageTransitionEvent('pagehide'))");
                            await Task.WhenAny(stop,Task.Delay(400));
                        }catch(Exception){}
                    }
                    if(!IsDisposed)Close();
                }else Hide();
            }finally{prompting=false;RefreshPanels();}
        }
        internal void Restart(){
            exiting=true;
            Close();
        }
        protected override void OnFormClosing(FormClosingEventArgs e){
            if(!exiting&&e.CloseReason==CloseReason.UserClosing){
                e.Cancel=true;
                BeginInvoke(new Action(()=>Request(!desk.Flag("tray"))));
            }
            base.OnFormClosing(e);
        }
        protected override void Dispose(bool disposing){
            if(disposing){
                exiting=true;
                CloseClip();StopVoice();talkRelease.Dispose();
                if(runtime!=null){
                    try{runtime.ProcessInfosChanged-=RefreshAudioExclusions;}catch(Exception){}
                    runtime=null;
                }
#if FRAMEROOM_PUSH
                if(push!=null){push.Dispose();push=null;}
#endif
                if(download!=null){download.Dispose();download=null;}
                if(connect!=null){connect.Dispose();connect=null;}
                if(capture!=null){capture.Dispose();capture=null;}
                if(preview!=null){preview.Dispose();preview=null;}
                if(player!=null){player.Dispose();player=null;}
                if(hevc!=null){hevc.Dispose();hevc=null;}
                DisposePanels();
                if(tray!=null)tray.Dispose();
                if(menu!=null)menu.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
