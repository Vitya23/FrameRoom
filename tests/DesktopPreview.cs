// A test-only gallery item stands in for "Entire screen". The only WGC target
// permitted here is the synthetic, animated window created by this process.
using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Updates {
    internal static byte[] Resource(string name){
        if(name!="Capture.dll")throw new ArgumentException();
        using(var s=typeof(Updates).Assembly.GetManifestResourceStream(name))
        using(var reader=new BinaryReader(s))return reader.ReadBytes(checked((int)s.Length));
    }
}
static class ProcessAudio {
    internal static uint WindowsBuild(){return 22631;}
}
internal static partial class CaptureHost {
    internal const string Id="0123456789abcdef0123456789abcdef";
    internal static void OfferPattern(Form pattern){
        using(var self=Process.GetCurrentProcess()){
            var item=new Item{handle=pattern.Handle,pid=self.Id,key=Id,window=true,expires=clock.ElapsedMilliseconds+30000};
            if(!item.Valid())throw new InvalidOperationException("Test window unavailable");
            lock(offers)offers.Add(Id,item);
        }
    }
    delegate long Count();
    static readonly Lazy<Count> flips=new Lazy<Count>(()=>Marshal.GetDelegateForFunctionPointer<Count>(GetProcAddress(Module.Value,"PreviewPresented")));
    internal static long Presented(){return Module.IsValueCreated?flips.Value():0;}
}
sealed class DesktopPreview : Form {
    static readonly string Home="http://127.0.0.1:57861/"+Guid.NewGuid().ToString("N")+"/";
    readonly bool shared;
    readonly WebView2 view=new WebView2{Dock=DockStyle.Fill};
    readonly TestPattern test=new TestPattern();
    readonly System.Windows.Forms.Timer timeout=new System.Windows.Forms.Timer{Interval=26000};
    volatile bool stopped;
    volatile bool headers;
    Thread producer;
    Socket receiver;
    PreviewBridge preview;
    CaptureBridge capture;
    int shown,hidden;
    long presented,lastChange;
    class TestPattern : Form {
        readonly System.Windows.Forms.Timer animate=new System.Windows.Forms.Timer{Interval=16};
        int x;
        internal TestPattern(){
            ShowInTaskbar=false;FormBorderStyle=FormBorderStyle.None;
            Size=new Size(320,180);StartPosition=FormStartPosition.Manual;
            Location=new Point(10,60);DoubleBuffered=true;
            animate.Tick+=delegate{x=(x+2)%300;Invalidate();};animate.Start();
        }
        protected override bool ShowWithoutActivation{get{return true;}}
        protected override void OnPaint(PaintEventArgs e){
            e.Graphics.Clear(Color.FromArgb(26,28,34));
            e.Graphics.FillRectangle(Brushes.LightGreen,x,34,16,112);
            e.Graphics.DrawString("FrameRoom test",SystemFonts.MessageBoxFont,Brushes.White,20,10);
        }
    }
    protected override bool ShowWithoutActivation{get{return true;}}
    DesktopPreview(bool useShared){
        shared=useShared;
        Console.WriteLine("Testing "+(shared?"shared":"HTTP fallback"));
        FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;Opacity=0;
        ClientSize=new Size(2552,1354);Controls.Add(view);
        timeout.Tick+=delegate{Console.WriteLine("timeout");Close();};
        Shown+=Initialize;
        FormClosing+=delegate(object sender,FormClosingEventArgs e){
            stopped=true;
            if(receiver!=null)receiver.Close();
            // The presentation thread can send window messages during shutdown.
            // Keep both HWNDs alive and the UI pumping until Capture returns.
            if(producer!=null&&producer.IsAlive){
                e.Cancel=true;timeout.Stop();
                System.Threading.Tasks.Task.Delay(50).ContinueWith(t=>BeginInvoke(new Action(Close)));
                return;
            }
            if(preview!=null)preview.Dispose();if(capture!=null)capture.Dispose();test.Dispose();
        };
    }
    bool Alive(){
        long n=CaptureHost.Presented();
        if(n>0&&Interlocked.Exchange(ref presented,n)!=n)Interlocked.Exchange(ref lastChange,Stopwatch.GetTimestamp());
        return !stopped;
    }
    void StartStream(string key){
        if(producer!=null||!key.StartsWith(CaptureHost.Id+".",StringComparison.Ordinal)||
           !key.EndsWith(shared?".on.shared":".on",StringComparison.Ordinal))throw new InvalidDataException("Unexpected stream key "+key);
        // Accept one connection from our own socket and close the listener
        // before making the capture call. Neither endpoint is exposed to JS.
        Socket sender;
        receiver=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp);
        using(var listener=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp)){
            listener.Bind(new IPEndPoint(IPAddress.Loopback,0));listener.Listen(1);
            receiver.Connect(listener.LocalEndPoint);
            sender=listener.Accept();
            if(!sender.RemoteEndPoint.Equals(receiver.LocalEndPoint)){sender.Close();throw new InvalidDataException();}
        }
        producer=new Thread(delegate(){
            try{
                using(sender)using(var stream=new NetworkStream(sender))
                    CaptureHost.Request(sender,stream,"video-stream",key,Alive);
                if(!stopped)throw new IOException("Capture ended prematurely");
            }catch(Exception error){Fail(error);}
        }){IsBackground=true};
        producer.Start();
        new Thread(ReadStream){IsBackground=true}.Start();
    }
    void Fail(Exception error){
        if(stopped)return;
        Console.WriteLine(error);BeginInvoke(new Action(Close));
    }
    void ReadStream(){
        try{
            using(var input=new BinaryReader(new NetworkStream(receiver))){
                var response=new StringBuilder();
                while(!response.ToString().EndsWith("\r\n\r\n",StringComparison.Ordinal)){
                    if(response.Length>1024)throw new InvalidDataException();
                    response.Append((char)input.ReadByte());
                }
                if(!response.ToString().StartsWith("HTTP/1.1 200 OK\r\n",StringComparison.Ordinal))throw new InvalidDataException();
                headers=true;
                if(shared){
                    if(input.BaseStream.ReadByte()!=-1)throw new InvalidDataException("Unexpected HTTP pixels");
                    return;
                }
                // Forward sampled HTTP packets to the real frames.js reader.
                // Drain every packet so the test transport cannot stall WGC.
                var clock=Stopwatch.StartNew();
                while(!stopped){
                    int w=input.ReadUInt16(),h=input.ReadUInt16();
                    if(w!=320||h!=180)throw new InvalidDataException("Unexpected pattern size "+w+"x"+h);
                    var packet=new byte[4+w*h*3/2];
                    packet[0]=(byte)w;packet[1]=(byte)(w>>8);packet[2]=(byte)h;packet[3]=(byte)(h>>8);
                    for(int i=4;i<packet.Length;){
                        int n=input.Read(packet,i,packet.Length-i);
                        if(n==0)throw new EndOfStreamException();
                        i+=n;
                    }
                    if(clock.ElapsedMilliseconds<75)continue;
                    clock.Restart();
                    var msg="test-pixels "+Convert.ToBase64String(packet);
                    BeginInvoke(new Action(delegate{if(!stopped)view.CoreWebView2.PostWebMessageAsString(msg);}));
                }
            }
        }catch(Exception error){Fail(error);}
    }
    async void Initialize(object sender,EventArgs args){
        try{
            timeout.Start();
            var opt=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-component-update --disable-sync --no-first-run --host-resolver-rules=\"MAP * ~NOTFOUND\" --proxy-server=127.0.0.1:0");
            var profile=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile-"+Guid.NewGuid().ToString("N"));
            foreach(string name in new[]{"ADDITIONAL_BROWSER_ARGUMENTS","BROWSER_EXECUTABLE_FOLDER","PIPE_FOR_SCRIPT_DEBUGGER","RELEASE_CHANNEL_PREFERENCE"})
                Environment.SetEnvironmentVariable("WEBVIEW2_"+name,null);
            Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER",profile);
            var env=await CoreWebView2Environment.CreateAsync(null,profile,opt);
            if(!String.Equals(env.UserDataFolder.TrimEnd('\\'),profile,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Unexpected profile");
            await view.EnsureCoreWebView2Async(env);
            var core=view.CoreWebView2;
            core.Settings.AreHostObjectsAllowed=false;
            core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            core.NavigationStarting+=(s,e)=>e.Cancel=e.Uri!=Home;
            core.FrameNavigationStarting+=(s,e)=>e.Cancel=true;
            core.NewWindowRequested+=(s,e)=>e.Handled=true;
            test.Show();CaptureHost.OfferPattern(test);
            if(shared)capture=new CaptureBridge(core,this,Home);
            preview=new PreviewBridge(core,this,view,Home);
            core.WebMessageReceived+=(s,e)=>{
                if(stopped||e.Source!=Home||core.Source!=Home)return;
                var msg=e.TryGetWebMessageAsString();
                if(!shared&&msg=="fr-capture open "+CaptureHost.Id){
                    core.PostWebMessageAsString("fr-capture unavailable "+CaptureHost.Id);
                }else if(msg.StartsWith("start-test ")){
                    try{StartStream(msg.Substring(11));}catch(Exception error){Fail(error);}
                }else if(msg.StartsWith("fr-preview ")){
                    Console.WriteLine(msg);
                }else if(msg.StartsWith("test ")){
                    bool visible=false;
                    foreach(Control child in Controls)if(child is Panel&&child.Visible)visible=true;
                    var n=Interlocked.Read(ref presented);
                    Console.WriteLine("{0} HWND={1} flips={2}",msg,visible,n);
                    if(msg.StartsWith("test visible")&&visible&&n>2&&
                       Stopwatch.GetTimestamp()-Interlocked.Read(ref lastChange)<Stopwatch.Frequency/2)shown++;
                    if(msg.StartsWith("test hidden")&&!visible)hidden++;
                    if(msg.StartsWith("test done")||msg.StartsWith("test error")){
                        if(msg=="test done"&&shown==4&&hidden==3&&headers&&producer!=null&&producer.IsAlive)Environment.ExitCode=0;
                        BeginInvoke(new Action(Close));
                    }
                }
            };
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,e)=>{
                var url=e.Request.Uri;
                e.Response=env.CreateWebResourceResponse(null,403,"Denied","");
                if(!url.StartsWith(Home,StringComparison.Ordinal))return;
                var key=url.Substring(Home.Length).Split('?')[0];
                if(key=="")key="index.html";
                else if(!key.StartsWith("stream/")||key.Contains("..")||key.Contains("\\")||key.Contains(":"))return;
                string file=Path.Combine("app",key);
                if(!File.Exists(file))return;
                string mime=key.EndsWith(".js")?"text/javascript":key.EndsWith(".css")?"text/css":key.EndsWith(".html")?"text/html":
                    key.EndsWith(".svg")?"image/svg+xml":key.EndsWith(".woff2")?"font/woff2":"image/webp";
                byte[] bytes=File.ReadAllBytes(file);
                if(key=="index.html"){
                    // Permit the fixture's in-memory frames.js worker and
                    // block page/worker networking, including WebSockets.
                    var html=Encoding.UTF8.GetString(bytes);
                    int start=html.IndexOf("connect-src ",StringComparison.Ordinal);
                    html=html.Substring(0,start)+"worker-src blob: 'self'; connect-src 'none'"+html.Substring(html.IndexOf(';',start));
                    bytes=Encoding.UTF8.GetBytes(html);
                }
                e.Response=env.CreateWebResourceResponse(new MemoryStream(bytes),200,"OK","Content-Type: "+mime+"; charset=utf-8");
            };
            var worker=Convert.ToBase64String(File.ReadAllBytes("app/stream/frames.js"));
            await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText("tests/DesktopPreview.js")
                .Replace("__SHARED__",shared?"true":"false").Replace("__FRAMES__",worker));
            core.Navigate(Home);
        }catch(Exception error){Console.WriteLine(error);Close();}
    }
    [DllImport("kernel32.dll")]static extern bool SetDefaultDllDirectories(uint flags);
    [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [STAThread] static void Main(string[] args){
        Environment.ExitCode=1;
        if(args.Length!=1||(args[0]!="shared"&&args[0]!="http")||!SetDefaultDllDirectories(0xA00))return;
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();Application.Run(new DesktopPreview(args[0]=="shared"));
    }
}
