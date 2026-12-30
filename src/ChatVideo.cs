// One transient, unprivileged WebView2, entirely separate from the chat's
// page, session URL, profile, permissions and application message handlers.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class ChatVideoSource {
    internal readonly string Url;
    internal readonly bool File;
    readonly string[] rule;
    static string Asset(string name){
        using(var reader=new StreamReader(typeof(ChatVideoSource).Assembly.GetManifestResourceStream(name),Encoding.UTF8))
            return reader.ReadToEnd();
    }
    internal ChatVideoSource(string kind,string url){
        Uri uri;
        if(String.IsNullOrEmpty(url)||url.Length>2048||!Uri.TryCreate(url,UriKind.Absolute,out uri)||
           uri.Scheme!="https"||uri.Port!=443||uri.UserInfo.Length!=0)throw new ArgumentException();
        File=kind=="file";
        foreach(string row in Asset("ChatVideo.rules").Split('\n')){
            var fields=row.Trim().Split(' ');
            if(fields.Length<3||fields[0]!=kind||!Regex.IsMatch(url,@"\A(?:"+fields[1]+@")\z",RegexOptions.CultureInvariant))continue;
            if(File?Array.IndexOf(fields,uri.Host,2)<0:!InProvider(uri.Host,fields))continue;
            rule=fields;Url=url;return;
        }
        throw new ArgumentException();
    }
    static bool InProvider(string host,string[] fields){
        for(int i=2;i<fields.Length;++i)
            if(host==fields[i]||host.EndsWith("."+fields[i],StringComparison.Ordinal))return true;
        return false;
    }
    internal bool Allows(string url){
        if(File)return url==Url;
        Uri uri;
        return Uri.TryCreate(url,UriKind.Absolute,out uri)&&uri.Scheme=="https"&&uri.Port==443&&
            uri.UserInfo.Length==0&&InProvider(uri.Host,rule);
    }
    internal string Html(){
        string origin=new Uri(Url).GetLeftPart(UriPartial.Authority),src=Url.Replace("&","&amp;");
        string player=File?"<video controls autoplay playsinline controlslist=\"nodownload\" disablepictureinpicture src=\""+src+"\"></video>":
            "<iframe title=\"Видео\" sandbox=\"allow-scripts allow-same-origin\" referrerpolicy=\"origin\" allow=\"autoplay; encrypted-media\" src=\""+src+"\"></iframe>";
        string nonce=Guid.NewGuid().ToString("N");
        if(File)player+=Asset("ChatVideoControls.html").Replace("@NONCE@",nonce);
        return Asset("ChatVideo.html").Replace("@SCRIPT@",File?"'nonce-"+nonce+"'":"'none'").Replace("@FRAME@",File?"'none'":origin).Replace("@MEDIA@",File?origin:"'none'").Replace("@PLAYER@",player);
    }
}

internal static partial class DesktopWindow {
    sealed partial class Shell {
        const string ClipHome="https://frameroom.desktop/";
        const string ClipPrefix="frameroom:clip:";
        sealed class ClipCommand {
            public string op{get;set;}
            public string command{get;set;}
            public string token{get;set;}
            public string kind{get;set;}
            public string url{get;set;}
            public int[] rect{get;set;}
        }
        string clipToken;
        Panel clipFrame;
        WebView2 clipView;
        void ClipVisibility(object sender,EventArgs args){
            if(!Visible||WindowState==FormWindowState.Minimized)CloseClip("closed");
        }
        void ClipState(string token,string state){
            try{
                if(!exiting&&core!=null&&core.Source==home)
                    core.PostWebMessageAsString(ClipPrefix+token+":"+state);
            }catch(Exception){}
        }
        void CloseClip(string state=null){
            string token=clipToken;
            clipToken=null;
            var panel=clipFrame;clipView=null;clipFrame=null;
            if(panel!=null){Controls.Remove(panel);panel.Dispose();}
            if(state!=null&&token!=null)ClipState(token,state);
        }
        void ClipFailed(WebView2 page){
            if(page==clipView&&!exiting&&IsHandleCreated)
                BeginInvoke(new Action(()=>{if(page==clipView)CloseClip("error");}));
        }
        bool PositionClip(int[] r){
            // First rectangle is the full stage. Only expose the second,
            // clipped to the scrollport, without resizing the movie.
            if(r==null||r.Length!=8||r[4]<0||r[5]<0||r[6]>10000||r[7]>10000||
               r[0]<-10000||r[1]<-10000||r[2]>20000||r[3]>20000||
               r[0]>r[4]||r[1]>r[5]||r[2]<r[6]||r[3]<r[7]||r[4]>=r[6]||r[5]>=r[7])return false;
            int w=view.ClientSize.Width,h=view.ClientSize.Height;
            for(int i=0;i<8;i++)r[i]=(int)Math.Round((double)r[i]*(i%2==0?w:h)/10000);
            if(r[6]-r[4]<40||r[7]-r[5]<40)return false;
            clipFrame.SetBounds(view.Left+r[4],view.Top+r[5],r[6]-r[4],r[7]-r[5]);
            clipView.SetBounds(r[0]-r[4],r[1]-r[5],r[2]-r[0],r[3]-r[1]);
            return true;
        }
        async void ClipMessage(string raw){
            ClipCommand msg;
            try{
                msg=new JavaScriptSerializer{MaxJsonLength=4096,RecursionLimit=4}.Deserialize<ClipCommand>(raw);
            }catch(Exception){return;}
            Guid id;
            if(msg==null||msg.op!="chatVideo"||!Guid.TryParseExact(msg.token,"D",out id))return;
            if(msg.command=="poster"){RequestPoster(msg);return;}
            if(msg.command=="close"){if(msg.token==clipToken)CloseClip();return;}
            if(msg.command=="place"){
                if(msg.token==clipToken&&!PositionClip(msg.rect))CloseClip("closed");
                return;
            }
            if(msg.command!="open"||msg.token==clipToken)return;
            CloseClip("closed");
            clipToken=msg.token;
            try{
                if(!Visible||WindowState==FormWindowState.Minimized){CloseClip("closed");return;}
                var source=new ChatVideoSource(msg.kind,msg.url);
                var page=clipView=new WebView2{DefaultBackgroundColor=Color.Black,AllowExternalDrop=false};
                clipFrame=new Panel{BackColor=Color.Black,Visible=false};
                clipFrame.Controls.Add(page);Controls.Add(clipFrame);
                if(!PositionClip(msg.rect)){CloseClip("closed");return;}
                string active=await core.ExecuteScriptAsync("Boolean(navigator.userActivation && navigator.userActivation.isActive && !document.hidden)");
                if(clipView!=page)return;
                if(active!="true"||exiting||core.Source!=home){CloseClip("closed");return;}
                clipFrame.Show();clipFrame.BringToFront();
                var environment=runtime;
                var options=environment.CreateCoreWebView2ControllerOptions();
                options.ProfileName="FrameRoomVideo";
                options.IsInPrivateModeEnabled=true;
                await page.EnsureCoreWebView2Async(environment,options);
                if(clipView!=page)return;
                var player=page.CoreWebView2;
                var settings=player.Settings;
                settings.AreHostObjectsAllowed=settings.IsWebMessageEnabled=settings.AreDevToolsEnabled=false;
                settings.AreDefaultContextMenusEnabled=settings.AreDefaultScriptDialogsEnabled=false;
                settings.IsGeneralAutofillEnabled=settings.IsPasswordAutosaveEnabled=settings.IsStatusBarEnabled=false;
                settings.AreBrowserAcceleratorKeysEnabled=settings.IsBuiltInErrorPageEnabled=false;
                settings.IsScriptEnabled=true; // File controls have a per-document CSP nonce.
                settings.IsZoomControlEnabled=false;
                player.NewWindowRequested+=(s,a)=>a.Handled=true;
                player.DownloadStarting+=(s,a)=>a.Cancel=true;
                player.PermissionRequested+=(s,a)=>a.State=CoreWebView2PermissionState.Deny;
                player.BasicAuthenticationRequested+=(s,a)=>a.Cancel=true;
                player.ClientCertificateRequested+=(s,a)=>{a.Cancel=true;a.Handled=true;};
                player.LaunchingExternalUriScheme+=(s,a)=>a.Cancel=true;
                player.NavigationStarting+=(s,a)=>a.Cancel=a.Uri!=ClipHome;
                player.FrameNavigationStarting+=(s,a)=>a.Cancel=source.File||a.Uri!=source.Url;
                byte[] html=Encoding.UTF8.GetBytes(source.Html());
                player.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
                player.WebResourceRequested+=(s,a)=>{
                    string url=a.Request.Uri;
                    if(page==clipView&&url==ClipHome&&a.ResourceContext==CoreWebView2WebResourceContext.Document){
                        a.Response=environment.CreateWebResourceResponse(new MemoryStream(html),200,"OK",
                            "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nPermissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=()");
                    }else if(page!=clipView||!source.Allows(url)){
                        a.Response=environment.CreateWebResourceResponse(new MemoryStream(),403,"Forbidden","Cache-Control: no-store");
                    }else if(!source.File&&url==source.Url)a.Request.Headers.SetHeader("Referer",ClipHome);
                };
                player.ProcessFailed+=(s,a)=>ClipFailed(page);
                player.NavigationCompleted+=(s,a)=>{
                    if(!a.IsSuccess)ClipFailed(page);
                    else if(page==clipView)ClipState(msg.token,"ready");
                };
                player.FrameNavigationCompleted+=(s,a)=>{
                    if(!a.IsSuccess&&a.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)ClipFailed(page);
                };
                player.Navigate(ClipHome);
            }catch(Exception){if(clipToken==msg.token)CloseClip("error");}
        }
    }
}
