// FrameRoom - local UI, desktop launcher and Windows hotkeys.
// Only explicit shortcuts registered via RegisterHotKey. No keyboard hooks or startup tasks.
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;


internal class PanelHost {
    [StructLayout(LayoutKind.Sequential)]
    struct Msg { public IntPtr wnd; public uint message; public UIntPtr wp; public IntPtr lp; public uint time; public int x,y; public uint priv; }
    [DllImport("user32.dll",SetLastError=true)] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd,int id);
    [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg,IntPtr hwnd,uint lo,uint hi,uint remove);

    static string Prefix="/"+Guid.NewGuid().ToString("N")+"/";
#if DESKTOP
    // A 1.x updater polls its existing URL once and reloads it. That URL must
    // never expose the new desktop session or any of its capture capabilities.
    static string previousBrowser;
    static void BrowserNotice(NetworkStream s){
        Respond(s,"text/html; charset=utf-8",Encoding.UTF8.GetBytes(
            "<!doctype html><html lang=ru><meta charset=utf-8><meta name=referrer content=no-referrer>"+
            "<title>FrameRoom · Обновлено</title><body style='background:#111216;color:#eee;font:18px/1.5 Segoe UI,sans-serif;max-width:560px;margin:14vh auto;padding:32px'>"+
            "<h1 style='color:#bdf86a'>FrameRoom "+Updates.Current+"</h1>"+
            "<p>Обновление установлено. Продолжайте в отдельном окне FrameRoom. Это окно можно закрыть.</p>"+
            "<p>Откройте «Друзья», создайте новый профиль и обменяйтесь новыми кодами. Прежний профиль остался в браузере.</p></body></html>"));
    }
#endif
    static int sessions;
    static volatile bool restarting;
    static int port;
    static bool Idle() {
        return !restarting && !PhoneHost.Running && Thread.VolatileRead(ref sessions)==1 && Thread.VolatileRead(ref controls)==0;
    }
    static readonly Stopwatch Clock=Stopwatch.StartNew();
    static long lastContact=0;
    static int clients=0, controls=0, opened=0;
    static string host;
    static void Write(NetworkStream s,string text){
        byte[] buf=Encoding.ASCII.GetBytes(text);
        s.Write(buf,0,buf.Length);
    }
    static void Respond(NetworkStream s,string mime,byte[] data){
        Write(s,"HTTP/1.1 200 OK\r\nContent-Type: "+mime+"\r\nContent-Length: "+data.Length+
            "\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n"+
            "Cross-Origin-Resource-Policy: same-origin\r\nPermissions-Policy: microphone=(), camera=(), geolocation=()\r\n"+
            "Cache-Control: no-store\r\nConnection: close\r\n\r\n");
        s.Write(data,0,data.Length);
    }
    static void Events(Socket c,NetworkStream s,bool keys){
        bool[] ok=new bool[3];
        string[] actions={"audio","pause","stop"};
        if(keys&&Interlocked.CompareExchange(ref controls,1,0)!=0)return;
        if(!keys)Interlocked.Increment(ref sessions);
        try {
            Write(s,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\r\nretry: 1100\n\n");
            if(keys) {
                string ready="";
                for(int i=0;i<3;i++){
                    ok[i]=RegisterHotKey(IntPtr.Zero,371+i,0x4006,(uint)(0x77+i));
                    ready+=ok[i]?"1":"0";
                }
                Write(s,"data: ready="+ready+"\n\n");
            }
            Interlocked.Exchange(ref opened,1);
            long pingAt=0;
            while(!c.Poll(0,SelectMode.SelectRead)){
                long now=Clock.ElapsedMilliseconds;
                Interlocked.Exchange(ref lastContact,now);
                if(now>=pingAt){Write(s,": ok\n\n");pingAt=now+1500;}
                if(keys) {
                    Msg msg;
                    while(PeekMessage(out msg,IntPtr.Zero,0x0312,0x0312,1)){
                        int i=(int)msg.wp.ToUInt64()-371;
                        if(i>=0&&i<3&&ok[i])Write(s,"data: "+actions[i]+"\n\n");
                    }
                }
                Thread.Sleep(keys?22:350);
            }
        } finally {
            if(keys) {
                for(int i=0;i<3;i++)if(ok[i])UnregisterHotKey(IntPtr.Zero,371+i);
                Interlocked.Exchange(ref controls,0);
            } else Interlocked.Decrement(ref sessions);
        }
    }
    static void Serve(object arg) {
        try {
            using(Socket client=(Socket)arg){
                client.ReceiveTimeout=2300;client.SendTimeout=2500;client.NoDelay=true;
                using(NetworkStream s=new NetworkStream(client,false)){
                    StringBuilder b=new StringBuilder();
                    while(b.Length<8192){
                        int v=s.ReadByte();if(v<0)return;
                        b.Append((char)v);
                        int n=b.Length;
                        if(n>3&&v==10&&b[n-2]=='\r'&&b[n-3]=='\n'&&b[n-4]=='\r')break;
                    }
                    if(b.Length>=8192)return;
                    string[] lines=b.ToString().Split(new string[]{"\r\n"},StringSplitOptions.None);
                    string[] req=lines[0].Split(' ');
                    if(req.Length!=3||(req[0]!="GET"&&req[0]!="POST"))return;
                    bool current=req[1].StartsWith(Prefix,StringComparison.Ordinal);
#if DESKTOP
                    if(!current&&(previousBrowser==null||!req[1].StartsWith(previousBrowser,StringComparison.Ordinal)))return;
#else
                    if(!current)return;
#endif
                    bool validHost=false, validOrigin=false, intent=false;
                    string target=null,audioKeys=null,windowHandle=null,videoKey=null;
                    int contentLength=-1;
                    bool audioIntent=false;
                    foreach(string line in lines){
                        if(line.StartsWith("Transfer-Encoding:",StringComparison.OrdinalIgnoreCase))return;
                        if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase)){
                            if(contentLength!=-1||!Int32.TryParse(line.Substring(15).Trim(),out contentLength)||contentLength<0)return;
                        }
                        if(line.StartsWith("Host:",StringComparison.OrdinalIgnoreCase)){
                            if(validHost||line.Substring(5).Trim()!=host)return;
                            validHost=true;
                        }
                        if(line.StartsWith("Origin:",StringComparison.OrdinalIgnoreCase)){
                            if(validOrigin||line.Substring(7).Trim()!="http://"+host)return;
                            validOrigin=true;
                        }
                        if(line.Equals("X-Update: 1",StringComparison.OrdinalIgnoreCase))intent=true;
                        if(line.StartsWith("X-Version:",StringComparison.OrdinalIgnoreCase))target=line.Substring(10).Trim();
                        if(line.Equals("X-Frame-Audio: 1",StringComparison.OrdinalIgnoreCase))audioIntent=true;
                        if(line.StartsWith("X-Frame-Sources:",StringComparison.OrdinalIgnoreCase))audioKeys=line.Substring(16).Trim();
                        if(line.StartsWith("X-Frame-Video:",StringComparison.OrdinalIgnoreCase))videoKey=line.Substring(14).Trim();
                        if(line.StartsWith("X-Frame-Window:",StringComparison.OrdinalIgnoreCase))windowHandle=line.Substring(15).Trim();
                    }
                    if(!validHost)return;
#if DESKTOP
                    if(!current){
                        if(req[0]=="GET"&&req[1]==previousBrowser)BrowserNotice(s);
                        else if(req[0]=="POST"&&req[1]==previousBrowser+"version"&&validOrigin&&intent)
                            Respond(s,"application/json",Encoding.UTF8.GetBytes("{\"current\":\""+Updates.Current+"\"}"));
                        return;
                    }
#endif
                    string path=req[1].Substring(Prefix.Length).Split('?')[0];
                    if(path.StartsWith("video-",StringComparison.Ordinal)){
                        if(req[0]!="POST"||!validOrigin||String.IsNullOrEmpty(videoKey)||restarting||Thread.VolatileRead(ref sessions)<1)return;
                        try{
                            if(path=="video-phone-options"&&videoKey=="adapters"){
                                Respond(s,"application/json; charset=utf-8",PhoneHost.Options());
                                return;
                            }
                            if(path=="video-android"){
                                Respond(s,"application/json; charset=utf-8",PhoneHost.AndroidAction(videoKey,
                                    ()=>!restarting&&Thread.VolatileRead(ref sessions)>0&&!client.Poll(0,SelectMode.SelectRead)));
                                return;
                            }
                            if(path=="video-phone"){
                                PhoneHost.Receive(client,s,videoKey,()=>!restarting&&Thread.VolatileRead(ref sessions)>0);
                                return;
                            }
                            var data=CaptureHost.Request(client,s,path,videoKey,()=>!restarting&&Thread.VolatileRead(ref sessions)>0);
                            if(data!=null)Respond(s,path=="video-still"?"image/jpeg":"application/json; charset=utf-8",data);
                        }catch(Exception){ /* Refuse stale or unavailable sources, never widen the capture. */ }
                        return;
                    }
                    if(path=="audio-list"||path=="audio-window"||path=="audio-stream"||path=="audio-exclude"){
                        if(req[0]!="POST"||!validOrigin||!audioIntent||restarting||Thread.VolatileRead(ref sessions)<1)return;
                        try {
                            if(path=="audio-list"||path=="audio-window"){
                                string handle=path=="audio-window"?windowHandle??"":null;
                                Respond(s,"application/json; charset=utf-8",ProcessAudio.List(handle));
                            }else{
                                Func<bool> alive=()=>!restarting && Thread.VolatileRead(ref sessions)>0;
                                if(path=="audio-exclude")ProcessAudio.Filtered(client,s,audioKeys,alive);
                                else ProcessAudio.Stream(client,s,audioKeys,alive);
                            }
                        } catch(Exception) { /* A failed audio source must close its local pipe, never switch devices. */ }
                        return;
                    }
                    if(path=="check"||path=="install"||path=="version"||
                       path=="prepare"||path=="discard"||path=="apply"||path=="recover"){
                        if(req[0]!="POST"||!validOrigin||!intent||restarting)return;
                        byte[] resumeState=null;
                        if(path=="apply"&&contentLength>0){
                            if(contentLength>Updates.MaxResumeSize)return;
                            resumeState=new byte[contentLength];
                            for(int pos=0;pos<contentLength;){
                                int read=s.Read(resumeState,pos,contentLength-pos);
                                if(read<=0)return;
                                pos+=read;
                            }
                        }
                        bool restart;
                        string reply=Updates.Request(path,target,Prefix,port,Idle,resumeState,out restart);
                        try{Respond(s,"application/json; charset=utf-8",Encoding.UTF8.GetBytes(reply));}
                        finally{if(restart)restarting=true;}
                        return;
                    }
                    if(req[0]!="GET")return;
                    if(path=="session"||path=="hotkeys"){Events(client,s,path=="hotkeys");return;}
                    string file=path==""?"index.html":path;
                    if(file!="index.html"&&file!="player.html"&&file!="help.txt"&&!file.StartsWith("stream/",StringComparison.Ordinal))return;
                    string type=file.EndsWith(".zip")?"application/zip":file.EndsWith(".js")?"text/javascript":file.EndsWith(".css")?"text/css":file.EndsWith(".svg")?"image/svg+xml":
                        file.EndsWith(".woff2")?"font/woff2":file.EndsWith(".webp")?"image/webp":file.EndsWith(".txt")?"text/plain":"text/html";
                    Respond(s,type.StartsWith("text/")?type+"; charset=utf-8":type,Updates.Resource(file));
                }
            }
        } catch(IOException){} catch(SocketException){} catch(ObjectDisposedException){} catch(UnauthorizedAccessException){}
        finally {Interlocked.Decrement(ref clients);}
    }
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int mode);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
#if !TEST
    // Launcher errors can occur before the web panel is available.
    static void LauncherNotice(string message){
        Application.EnableVisualStyles();
        using(var form=new Form())
        using(var heading=new System.Drawing.Font("Segoe UI",15,System.Drawing.FontStyle.Bold))
        using(var regular=new System.Drawing.Font("Segoe UI",10)){
            var accent=System.Drawing.Color.FromArgb(188,250,107);
            form.Text="FrameRoom";form.StartPosition=FormStartPosition.CenterScreen;
            form.FormBorderStyle=FormBorderStyle.None;form.BackColor=System.Drawing.Color.FromArgb(29,30,35);
            form.ForeColor=System.Drawing.Color.White;form.Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            form.Font=regular;form.Padding=new Padding(24);
            var layout=new TableLayoutPanel{AutoSize=true,ColumnCount=1,RowCount=3,Dock=DockStyle.Fill};
            layout.Controls.Add(new Label{Text="FrameRoom",Font=heading,AutoSize=true,ForeColor=accent});
            layout.Controls.Add(new Label{Text=message,AutoSize=true,MaximumSize=new System.Drawing.Size(400,0),Margin=new Padding(3,15,3,22)});
            var ok=new Button{Text="Понятно",DialogResult=DialogResult.OK,FlatStyle=FlatStyle.Flat,BackColor=accent,
                ForeColor=System.Drawing.Color.FromArgb(21,32,9),Width=115,Height=38,Anchor=AnchorStyles.Right};
            ok.FlatAppearance.BorderSize=0;layout.Controls.Add(ok);
            form.AcceptButton=form.CancelButton=ok;form.Controls.Add(layout);
            form.AutoSize=true;form.AutoSizeMode=AutoSizeMode.GrowAndShrink;
            form.ShowDialog();
        }
    }
#endif
    static void AcceptOne(Socket server){
        if(!server.Poll(40000,SelectMode.SelectRead))return;
        Socket c=server.Accept();
        if(Interlocked.Increment(ref clients)>64){Interlocked.Decrement(ref clients);c.Close();}
        else ThreadPool.QueueUserWorkItem(Serve,c);
    }
    [STAThread]
    static void Main(string[] args){
        Socket server=null;
        try {
            int threads,io;ThreadPool.GetMinThreads(out threads,out io);
            if(threads<24)ThreadPool.SetMinThreads(24,io);
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            bool resume=args.Length==1&&args[0]=="--resume";
            foreach(string file in new[]{"index.html","stream/updates.js","stream/panel.js","public.xml"})Updates.Resource(file);
#if TEST
            port=0;
#else
            port=57861;
#endif
#if DESKTOP
            DesktopRuntime.Initialize();
#endif
            try {
                if(resume) {
                    server=Updates.Resume(ref Prefix,ref port);
                    if(server==null)return;
#if DESKTOP
                    if(Updates.FromBrowser){
                        previousBrowser=Prefix;
                        Prefix="/"+Guid.NewGuid().ToString("N")+"/";
                    }
#endif
                } else {
                    server=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp);
                    server.ExclusiveAddressUse=true;
                    server.Bind(new IPEndPoint(IPAddress.Loopback,port));
                    server.Listen(80);
                }
            }
            catch(SocketException){
#if TEST
                throw;
#elif DESKTOP
                if(!DesktopWindow.ActivateExisting())
                    LauncherNotice("Закройте прежнее окно FrameRoom и повторите запуск через несколько секунд. Локальный порт приложения занят.");
                return;
#else
                IntPtr handle=IntPtr.Zero;
                foreach(var proc in Process.GetProcessesByName("chrome")){
                    if(proc.MainWindowTitle.StartsWith("FrameRoom · Комнаты")){handle=proc.MainWindowHandle;break;}
                }
                if(handle!=IntPtr.Zero){if(IsIconic(handle))ShowWindow(handle,9);SetForegroundWindow(handle);}
                else LauncherNotice("Панель уже открыта или её локальный порт занят. Если только что закрыли панель, подождите несколько секунд и повторите запуск.");
                return;
#endif
            }
            port=((IPEndPoint)server.LocalEndPoint).Port;
            host="127.0.0.1:"+port;
            if(resume)Updates.Cleanup();
#if DESKTOP
            // The native window owns the lifetime, including tray mode.
            using(var closing=new ManualResetEvent(false)){
                var listener=new Thread(delegate(){
                    try{while(!closing.WaitOne(0))AcceptOne(server);}
                    catch(SocketException){}catch(ObjectDisposedException){}
                }) {IsBackground=true};
                listener.Start();
                try{DesktopWindow.Run("http://"+host+Prefix,()=>restarting);}
                finally{closing.Set();listener.Join();}
            }
#else
            if(!resume){
            string url="http://"+host+Prefix;
#if TEST
            Console.WriteLine(url);
#else
            string[] paths={Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)};
            string exe=null;
            foreach(string browser in new string[]{@"Google\Chrome\Application\chrome.exe",@"Microsoft\Edge\Application\msedge.exe"}){
                foreach(string baseDir in paths){
                    string candidate=Path.Combine(baseDir,browser);
                    if(File.Exists(candidate)){exe=candidate;break;}
                }
                if(exe!=null)break;
            }
            if(exe==null)throw new FileNotFoundException();
            var psi=new ProcessStartInfo(exe,"--app="+url+" --window-size="+Math.Min(1440,Screen.PrimaryScreen.WorkingArea.Width)+","+Math.Min(936,Screen.PrimaryScreen.WorkingArea.Height));
            psi.UseShellExecute=false;psi.WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory;Process.Start(psi);
#endif
            }
            while(!restarting&&Clock.ElapsedMilliseconds-Interlocked.Read(ref lastContact)<(Thread.VolatileRead(ref opened)==1?3500:45000)){
                AcceptOne(server);
            }
#endif
        }
#if TEST
        catch(Exception error){
            Console.Error.WriteLine(error.Message);
            Environment.ExitCode=2;
#else
        catch(Exception){
#if DESKTOP
            if(args.Length==0)LauncherNotice("Не удалось открыть FrameRoom. Проверьте установку Microsoft Edge WebView2 Runtime и доступ к локальной папке приложения.");
#else
            LauncherNotice("Проверьте наличие Chrome или Edge и запустите приложение ещё раз.");
#endif
#endif
        } finally {
            if(restarting){
                try {Updates.Handoff(server);}
                catch(Exception){
#if !TEST
                    LauncherNotice("Новая версия установлена. Закройте окно и откройте FrameRoom.exe снова.");
#endif
                }
            }
            if(server!=null)server.Dispose();
        }
    }
}
