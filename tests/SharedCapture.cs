// Compile with src/CaptureBridge.cs and the packaged WebView2 SDK. No capture
// APIs are linked. The page and all frames come from this isolated fixture.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class CaptureHost {
    public const string Id="0123456789abcdef0123456789abcdef";
    internal static bool Offered(string id){return id==Id;}
}
static class DesktopRuntime {
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string file,IntPtr reserved,uint flags);
    internal static IntPtr LoadEncoder(){
        return LoadLibraryEx(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Hevc.dll"),IntPtr.Zero,0x800);
    }
    internal static IntPtr LoadPlayer(){
        return LoadLibraryEx(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Player.dll"),IntPtr.Zero,0x800);
    }
}
sealed class SharedCapture : Form {
    // The virtual page is intercepted inside this isolated WebView. No server.
    const string Home="http://127.0.0.1:57861/test/";
    readonly WebView2 web=new WebView2{Dock=DockStyle.Fill};
    readonly System.Windows.Forms.Timer timeout=new System.Windows.Forms.Timer{Interval=15000};
    CaptureBridge bridge;
    PlayerBridge player;
    static readonly bool native=Array.IndexOf(Environment.GetCommandLineArgs(),"--player")>=0;
    static readonly bool adaptive=Array.IndexOf(Environment.GetCommandLineArgs(),"--adaptive")>=0;
    static readonly bool liveProfile=Array.IndexOf(Environment.GetCommandLineArgs(),"--live-profile")>=0;
    static readonly int recoveryRate=Array.IndexOf(Environment.GetCommandLineArgs(),"--recovery-2700")>=0?2700:
        Array.IndexOf(Environment.GetCommandLineArgs(),"--recovery-14000")>=0?14000:0;
    static readonly bool extended=adaptive||native&&Array.IndexOf(Environment.GetCommandLineArgs(),"--long")>=0;
    bool visiblePlayer;
    readonly Dictionary<int,double> cpu=new Dictionary<int,double>();
    readonly Stopwatch interval=new Stopwatch();
    // Include the isolated browser, renderer and GPU process. Count the
    // same live PIDs on both samples, never any production app instances.
    void Benchmark(CoreWebView2Environment env,string label){
        bool start=label=="start";
        if(start){cpu.Clear();interval.Restart();}
        var ids=new HashSet<int>();
        using(var self=Process.GetCurrentProcess())ids.Add(self.Id);
        foreach(var child in env.GetProcessInfos())ids.Add(child.ProcessId);
        double elapsed=0,ram=0;
        int count=0;
        foreach(int id in ids){
            try{
                using(var p=Process.GetProcessById(id)){
                    double total=p.TotalProcessorTime.TotalMilliseconds,prev;
                    if(start)cpu[id]=total;
                    else if(cpu.TryGetValue(id,out prev)){
                        elapsed+=total-prev;ram+=p.PrivateMemorySize64/1048576.0;++count;
                    }
                }
            }catch(ArgumentException){}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
        }
        if(!start)Console.WriteLine("{0} ({1} processes including source): {2:0.0} CPU ms/sec, private commit {3:0.0} MiB",
            label,count,elapsed/interval.Elapsed.TotalSeconds,ram);
    }
    HevcBridge encoder;
    static readonly bool hevc=Array.IndexOf(Environment.GetCommandLineArgs(),"--hevc")>=0;
    static readonly bool jitter=Array.IndexOf(Environment.GetCommandLineArgs(),"--jitter")>=0;
    static readonly bool video=Array.IndexOf(Environment.GetCommandLineArgs(),"--video")>=0;
    static readonly bool direct=Array.IndexOf(Environment.GetCommandLineArgs(),"--direct")>=0;
    readonly long[] sent=new long[extended?5401:native?1801:video?1021:271];
    readonly List<double> samples=new List<double>();
    bool started;
    volatile bool stopped;
    protected override bool ShowWithoutActivation {get{return true;}}
    SharedCapture(){
        ShowInTaskbar=false;Opacity=0;FormBorderStyle=FormBorderStyle.None;
        if(video)timeout.Interval=extended?90000:native?32000:24000;
        ClientSize=native?new System.Drawing.Size(960,540):new System.Drawing.Size(32,32);
        Controls.Add(web);
        timeout.Tick+=delegate{Console.WriteLine("timeout");Close();};
        Shown+=Initialize;
        FormClosing+=delegate{stopped=true;if(player!=null)player.Dispose();if(bridge!=null)bridge.Dispose();if(encoder!=null)encoder.Dispose();};
    }
    // 60 fps generator. Sequence number at the beginning of the Y plane.
    void Produce(){
        bool fullHD=hevc||recoveryRate!=0||adaptive||liveProfile;
        int W=fullHD?1920:2560,H=fullHD?1080:1440;
        var timer=new FrameTimer();
        IntPtr pixels=Marshal.AllocHGlobal(W*H*3/2);
        try{
            byte[] grey=new byte[W*H*3/2];
            for(int i=0;i<grey.Length;i++)grey[i]=128;
            Marshal.Copy(grey,0,pixels,grey.Length);
            var texture=new byte[2*W*H];
            if(video){
                var random=new Random(4711);
                for(int y=0;y<H;y+=4)for(int x=0;x<W;x+=4){
                    var value=(byte)random.Next(40,168);
                    for(int r=y;r<y+4;r++)for(int i=x;i<x+4;i++)
                        texture[r*2*W+i]=texture[r*2*W+i+W]=value;
                }
            }
            var send=CaptureBridge.Writer(CaptureHost.Id);
            if(send==null||send(pixels,2564,H,false)||send(pixels,W,1441,false))return;
            var clock=Stopwatch.StartNew();
            int n=0;
            while(!stopped&&n<sent.Length-1){
                // One slow delivery followed by an early one. The manual 60 fps
                // limiter must not discard every other real capture.
                double shift=jitter&&n%2==1?11:0;
                double delay=n*1000.0/60+shift-clock.Elapsed.TotalMilliseconds;
                if(delay>.5){if(!timer.Wait((int)(delay*1000)-250))Thread.Sleep(1);continue;}
                if(delay>0){Thread.SpinWait(40);continue;}
                sent[++n]=Stopwatch.GetTimestamp();
                if(video){
                    for(int y=0;y<H;y++)Buffer.BlockCopy(texture,y*2*W+(n*(4+2*(y*3/H)))%W,grey,y*W,W);
                    for(int y=0;y<32;y++)for(int x=0;x<18*32;x++){
                        int bit=x/32;
                        grey[y*W+x]=(byte)((bit==0||(bit<17&&(n&(1<<(bit-1)))!=0))?235:16);
                    }
                    Marshal.Copy(grey,0,pixels,W*H);
                }else{
                    Marshal.WriteInt32(pixels, n);
                    Marshal.WriteInt32(pixels,W*H-4,n);
                }
                if(!send(pixels,W,H,false))break;
            }
        }finally{Marshal.FreeHGlobal(pixels);timer.Dispose();}
    }
    async void Initialize(object sender,EventArgs args){
        try{
            timeout.Start();
            // There is no user gesture to start the silent test source.
            var opt=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-component-update --disable-sync --no-first-run"+
                (liveProfile?" --autoplay-policy=no-user-gesture-required":""));
            var profile=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile-"+Guid.NewGuid().ToString("N"));
            var env=await CoreWebView2Environment.CreateAsync(null,profile,opt);
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            core.ProcessFailed+=(s,e)=>{Console.WriteLine("Runtime failure: "+e.ProcessFailedKind);Close();};
            core.Settings.AreHostObjectsAllowed=false;
            bridge=new CaptureBridge(core,this,Home);
            if(hevc)encoder=new HevcBridge(core,this,Home);
            if(native)player=new PlayerBridge(core,this,web,Home);
            core.WebMessageReceived+=(s,e)=>{
                string msg=e.TryGetWebMessageAsString();
                if(msg=="start"&&!started){
                    started=true;
                    new Thread(Produce){IsBackground=true}.Start();
                }else if(msg.StartsWith("live ")&&liveProfile){
                    Console.WriteLine(msg);
                }else if(msg.StartsWith("bench ")&&native){
                    Benchmark(env,msg.Substring(6));
                }else if(msg=="hide-test"&&native){
                    BeginInvoke(new Action(delegate{
                        Hide();
                        var show=new System.Windows.Forms.Timer{Interval=500};
                        show.Tick+=delegate{show.Dispose();Show();};
                        show.Start();
                    }));
                }else if(msg=="resize"&&native){
                    foreach(Control c in Controls)if(c is Panel&&c.Visible&&c.Width>200&&c.Height>100)visiblePlayer=true;
                    Console.WriteLine("Visible player surface: "+visiblePlayer);
                    ClientSize=new System.Drawing.Size(800,500);
                }else if(msg.StartsWith("received ")){
                    int n;
                    if(Int32.TryParse(msg.Substring(9),out n)&&n>=60&&n<sent.Length)
                        samples.Add((Stopwatch.GetTimestamp()-sent[n])*1000.0/Stopwatch.Frequency);
                }else if(msg.StartsWith("ok ")||msg.StartsWith("error ")){
                    Console.WriteLine(msg);
                    if(samples.Count>0){
                        samples.Sort();
                        Console.WriteLine((video?"Generated NV12 to rendered player":"NV12 write to track readback")+" + notification: median {0:0.0} ms, p95 {1:0.0} ms",
                            samples[samples.Count/2],samples[(int)(samples.Count*.95)]);
                    }
                    if(msg.StartsWith("ok ")&&(native?visiblePlayer:samples.Count>=(video?48:120))&&CaptureBridge.Writer(CaptureHost.Id)==null)Environment.ExitCode=0;
                    BeginInvoke(new Action(Close));
                }
            };
            core.PermissionRequested+=(s,e)=>{e.State=CoreWebView2PermissionState.Deny;};
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,e)=>{
                if(e.Request.Uri!=Home){
                    e.Response=env.CreateWebResourceResponse(null,403,"Denied","");return;
                }
                string script=File.ReadAllText("app/stream/gallery.js");
                string html=@"<!doctype html>
<input id=showCaptureBorder><input id=qualityCaptureBorder><div id=prefsBox></div><div id=qualityBox></div>
<div id=showCaptureBorderNote></div><div id=qualityCaptureBorderNote></div>
<script>window.frameRoomCapture=true;</script><script>"+script+@"</script>
<script>
const web=chrome.webview,id='0123456789abcdef0123456789abcdef';
fetch=async(url,options)=>{
  if(url!=='./video-stream'||options.headers['X-Frame-Video']!==id+'.144060.off.shared')throw Error('request');
  web.postMessage('start');
  return new Response(new ReadableStream({}));
};
(async()=>{
  const stream=await FrameSources.open({id},'window',{height:{max:1440},frameRate:{max:60}},new AbortController().signal);
  const track=stream.getVideoTracks()[0],meta=FrameSources.info(track);
  const reader=new MediaStreamTrackProcessor({track}).readable.getReader();
  const bytes=new Uint8Array(2560*1440*1.5),ints=new DataView(bytes.buffer);
  let prev=0,stamp=-1,count=0,begin=0,skipped=0;
  for(;;){
    const {value:frame}=await reader.read();
    if(!frame||frame.codedWidth!==2560||frame.codedHeight!==1440||frame.timestamp<=stamp||meta.border!==false)throw Error('invalid frame');
    stamp=frame.timestamp;
    if(frame.format!=='NV12')throw Error('format '+frame.format);
    await frame.copyTo(bytes);frame.close();
    const n=ints.getUint32(0,true);
    if(n<=prev||n!==ints.getUint32(2560*1440-4,true))throw Error('stale or torn frame');
    if(!skipped&&prev>=20){
      const t=performance.now();
      while(performance.now()<200+t){}
      skipped=1;
    }else if(skipped&&skipped<10)skipped=Math.max(skipped,n-prev);
    prev=n;
    if(n>=60){
      web.postMessage('received '+n);
      count++;
      if(!begin)begin=performance.now();
      if(n>=240)break;
    }
  }
  const fps=(count-1)*1000/(performance.now()-begin);
  await reader.cancel();meta.close();
  if(fps<45||skipped<7)throw Error('rate or pressure '+fps+' skip '+skipped);
  web.postMessage('ok 1440p NV12 '+fps.toFixed(1)+' fps, 200 ms stall skipped '+(skipped-1)+' frames');
})().catch(e=>web.postMessage('error '+e.message));
</script>";
                if(video){
                    html=html.Substring(0,html.IndexOf("  const reader=new",StringComparison.Ordinal));
                    var code=new StringBuilder();
                    if(hevc||recoveryRate!=0||adaptive||liveProfile)
                        html=html.Replace("144060.off.shared","108060.off.shared").Replace("height:{max:1440}","height:{max:1080}");
                    if(recoveryRate!=0)code.AppendLine("window.recoveryRate="+recoveryRate+";");
                    if(adaptive)code.AppendLine("window.testAdaptation=true;");
                    if(liveProfile)code.AppendLine("window.testLiveProfile=true;");
                    if(Array.IndexOf(Environment.GetCommandLineArgs(),"--repair-pair")>=0)code.AppendLine("window.testRepairPair=true;");
                    if(hevc){
                        code.AppendLine("window.frameRoomHevc=true;").AppendLine(File.ReadAllText("app/stream/hevc.js"));
                    }
                    foreach(string name in new[]{"room-media","relay-codec","relay-plan","quality","relay-wire","relay-timing","relay-rtp","relay-media"})
                        code.AppendLine(File.ReadAllText("app/stream/"+name+".js"));
                    if(native){
                        html=html.Replace("<!doctype html>","<!doctype html><style>body{margin:0}input{display:none}</style><div id=watchMedia></div>");
                        code.AppendLine(extended?"window.longMeasurement=true;":"")
                            .AppendLine("window.frameRoomD3D=true;").AppendLine(File.ReadAllText("app/stream/native-player.js"))
                            .AppendLine(File.ReadAllText("app/stream/watch.js").Replace("<link rel=\"stylesheet\" href=\"stream/watch.css?v=7\">",
                                "<style>"+File.ReadAllText("app/stream/watch.css")+"</style>"))
                            .AppendLine(File.ReadAllText("tests/NativePlayer.js"));
                    }
                    html+=code.ToString()+File.ReadAllText("tests/SharedVideo.js")+"\nawait measureVideo(stream,meta,web,"+
                        (direct?"true":"false")+","+(hevc?"true":"false")+");})().catch(e=>web.postMessage('error '+e.message));</script>";
                }
                e.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),200,"OK","Content-Type: text/html; charset=utf-8");
            };
            Console.WriteLine("WebView2 "+env.BrowserVersionString);
            core.Navigate(Home);
        }catch(Exception error){Console.WriteLine(error);Close();}
    }
    static void CheckVideoPlacement(){
        var client=new System.Drawing.Rectangle(0,0,1280,720);
        System.Drawing.Rectangle bounds;
        const string head="fr-d3d 0123456789abcdef0123456789abcdef place 0 0 1280 720 ";
        using(var mask=VideoPlacement.Read((head+"0 0 0 20 15 160 34 8 900 660 350 44 12").Split(' '),client,out bounds)){
            if(mask==null||bounds!=client||mask.IsVisible(80,30)||mask.IsVisible(1000,680)||
               !mask.IsVisible(620,30)||!mask.IsVisible(620,680)||!mask.IsVisible(640,360))
                throw new Exception("D3D controls must expose only the control shapes, never a whole row");
        }
        using(var mask=VideoPlacement.Read((head+"0 0").Split(' '),client,out bounds)){
            if(mask==null||!mask.IsVisible(80,30)||!mask.IsVisible(1000,680))
                throw new Exception("A quiet player must show the whole frame");
        }
        foreach(string bad in new[]{"0 0 0 1","0 0 0 3 4 5 6 -1","710 40","0 0 1280","0 0 0 200000 1 5 8 5"})
            if(VideoPlacement.Read((head+bad).Split(' '),client,out bounds)!=null)throw new Exception("Invalid placement accepted");
        Console.WriteLine("Native video masks OK");
    }
    [STAThread]static void Main(){
        CheckVideoPlacement();
        if(Array.IndexOf(Environment.GetCommandLineArgs(),"--placement-only")>=0)return;
        Environment.ExitCode=1;Application.EnableVisualStyles();Application.Run(new SharedCapture());
    }
}
