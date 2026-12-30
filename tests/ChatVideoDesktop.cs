// Stand-alone WebView2 integration fixture. All page and media requests are
// synthetic and the disposable profile lives inside the test output directory.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static partial class DesktopWindow {
    [STAThread]
    static void Main(){
        Environment.ExitCode=1;
        Application.EnableVisualStyles();
        using(var form=new Shell())Application.Run(form);
    }
    sealed partial class Shell : Form {
        const string home="https://private.invalid/test-synthetic-path/";
        const string movie="https://cdn.discordapp.com/movie.webm?x=1&y=2";
        const string embed="https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83";
        readonly WebView2 view=new WebView2{Dock=DockStyle.Fill};
        readonly Bridge core=new Bridge();
        CoreWebView2Environment runtime;
        bool exiting=false,intercepted;
        readonly Timer limit=new Timer{Interval=36000};
        protected override bool ShowWithoutActivation{get{return true;}}
        sealed class Bridge {
            public string Source=home,State="";
            public async Task<string> ExecuteScriptAsync(string script){
                await Task.Yield();
                return script.Contains("navigator.userActivation")?"true":"false";
            }
            public void PostWebMessageAsString(string message){State=message;}
        }
        internal Shell(){
            ShowInTaskbar=false;Opacity=0;ClientSize=new Size(840,520);Controls.Add(view);
            limit.Tick+=(s,e)=>{Console.Error.WriteLine("FAIL native WebView2 timeout");Close();};
            Shown+=Test;
        }
        void Check(bool ok,string reason){if(!ok)throw new Exception(reason);}
        void Fixture(object sender,CoreWebView2InitializationCompletedEventArgs args){
            if(!args.IsSuccess)return;
            var browser=((WebView2)sender).CoreWebView2;
            browser.WebResourceRequested+=(s,a)=>{
                var url=a.Request.Uri;
                if(url==movie){
                    byte[] data=File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"movie.webm"));
                    a.Response=runtime.CreateWebResourceResponse(new MemoryStream(data),200,"OK",
                        "Content-Type: video/webm\r\nContent-Length: "+data.Length+"\r\nCache-Control: no-store");
                    intercepted=true;
                }
                if(url==embed){
                    intercepted=a.Request.Headers.Contains("Referer")&&a.Request.Headers.GetHeader("Referer")==ClipHome;
                    a.Response=runtime.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes("<p>offline</p>")),200,"OK","Content-Type: text/html");
                }
            };
        }
        async Task Run(string kind,string url){
            string id=Guid.NewGuid().ToString("D");
            var json=new JavaScriptSerializer();
            intercepted=false;core.State="";
            ClipMessage(json.Serialize(new {op="chatVideo",command="open",kind,url,token=id,rect=new[]{500,500,8000,7500,500,500,8000,7500}}));
            Check(clipView!=null,"no view");
            clipView.CoreWebView2InitializationCompleted+=Fixture;
            for(int i=0;i<120&&core.State=="";i++)await Task.Delay(100);
            Check(core.State.EndsWith(":ready"),"not ready: "+core.State);
            var web=clipView.CoreWebView2;
            Check(intercepted,"expected media or frame not intercepted");
            Check(web.Profile.IsInPrivateModeEnabled&&!web.Settings.IsWebMessageEnabled&&!web.Settings.AreHostObjectsAllowed,"isolated player");
            Check(clipFrame.Width==630&&clipFrame.Height==364,"full bounds");
            ClipMessage(json.Serialize(new {op="chatVideo",command="place",token=id,rect=new[]{500,-500,8000,6500,500,500,8000,6500}}));
            Check(clipView.Top==-52&&clipFrame.Height==312,"clipped bounds");
            if(kind=="file"){
                string result=await web.ExecuteScriptAsync("document.querySelector('video').play().catch(()=>{});document.querySelector('video').readyState");
                for(int i=0;i<60;i++){
                    await Task.Delay(100);
                    result=await web.ExecuteScriptAsync("Boolean(document.querySelector('video').currentTime>0 && getComputedStyle(document.getElementById('status')).display==='none')");
                    if(result=="true")break;
                }
                Check(result=="true","file did not play");
            }
            ClipMessage(json.Serialize(new {op="chatVideo",command="close",token=id}));
            Check(clipView==null&&clipFrame==null&&Controls.Count==1,"surface leaked");
            Console.WriteLine("PASS WebView2 "+kind+", isolated profile, resource filter, clipping and teardown");
        }
        async void Test(object sender,EventArgs args){
            limit.Start();
            try{
                var options=new CoreWebView2EnvironmentOptions("--disable-background-networking --disable-component-update --disable-sync --no-first-run --host-resolver-rules=\"MAP * ~NOTFOUND\" --proxy-server=127.0.0.1:0 --mute-audio");
                string profile=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile-"+Guid.NewGuid().ToString("N"));
                runtime=await CoreWebView2Environment.CreateAsync(null,profile,options);
                await Run("file",movie);
                await Run("youtube",embed);
                Environment.ExitCode=0;
            }catch(Exception e){Console.Error.WriteLine(e);}
            finally{exiting=true;CloseClip();limit.Stop();Close();}
        }
    }
}
