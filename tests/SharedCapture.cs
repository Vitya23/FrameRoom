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
sealed class SharedCapture : Form {
    const string Home="http://127.0.0.1:57864/test/";
    readonly WebView2 web=new WebView2{Dock=DockStyle.Fill};
    readonly System.Windows.Forms.Timer timeout=new System.Windows.Forms.Timer{Interval=15000};
    CaptureBridge bridge;
    static readonly bool video=Array.IndexOf(Environment.GetCommandLineArgs(),"--video")>=0;
    readonly long[] sent=new long[video?1021:271];
    readonly List<double> samples=new List<double>();
    bool started;
    volatile bool stopped;
    protected override bool ShowWithoutActivation {get{return true;}}
    SharedCapture(){
        ShowInTaskbar=false;Opacity=0;FormBorderStyle=FormBorderStyle.None;
        if(video)timeout.Interval=24000;
        ClientSize=new System.Drawing.Size(32,32);
        Controls.Add(web);
        timeout.Tick+=delegate{Console.WriteLine("timeout");Close();};
        Shown+=Initialize;
        FormClosing+=delegate{stopped=true;if(bridge!=null)bridge.Dispose();};
    }
    // 60 fps generator. Sequence number at the beginning of the Y plane.
    void Produce(){
        const int W=2560,H=1440;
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
                double delay=n*1000.0/60-clock.Elapsed.TotalMilliseconds;
                if(delay>1.5){Thread.Sleep(1);continue;}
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
        }finally{Marshal.FreeHGlobal(pixels);}
    }
    async void Initialize(object sender,EventArgs args){
        try{
            timeout.Start();
            var opt=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-component-update --disable-sync --no-first-run");
            var profile=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile-"+Guid.NewGuid().ToString("N"));
            var env=await CoreWebView2Environment.CreateAsync(null,profile,opt);
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            core.Settings.AreHostObjectsAllowed=false;
            bridge=new CaptureBridge(core,this,Home);
            core.WebMessageReceived+=(s,e)=>{
                string msg=e.TryGetWebMessageAsString();
                if(msg=="start"&&!started){
                    started=true;
                    new Thread(Produce){IsBackground=true}.Start();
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
                    if(msg.StartsWith("ok ")&&samples.Count>=(video?48:120)&&CaptureBridge.Writer(CaptureHost.Id)==null)Environment.ExitCode=0;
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
                    foreach(string name in new[]{"room-media","relay-codec","relay-plan","relay-wire","relay-rtp","relay-media"})
                        code.AppendLine(File.ReadAllText("app/stream/"+name+".js"));
                    html+=code.ToString()+File.ReadAllText("tests/SharedVideo.js")+"\nawait measureVideo(stream,meta,web);})().catch(e=>web.postMessage('error '+e.message));</script>";
                }
                e.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),200,"OK","Content-Type: text/html; charset=utf-8");
            };
            Console.WriteLine("WebView2 "+env.BrowserVersionString);
            core.Navigate(Home);
        }catch(Exception error){Console.WriteLine(error);Close();}
    }
    [STAThread]static void Main(){
        Environment.ExitCode=1;Application.EnableVisualStyles();Application.Run(new SharedCapture());
    }
}
