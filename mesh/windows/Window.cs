using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class MeshWindow : Form {
    const string Home="https://frameroom-mesh.invalid/";
    const int MaxReport=262144;
    const string Headers="Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"+
        "Permissions-Policy: camera=(), microphone=(), display-capture=(), geolocation=()\r\n"+
        "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; "+
        "font-src 'self'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\n";
    static readonly Dictionary<string,string> Types=new Dictionary<string,string>{
        {".html","text/html; charset=utf-8"},{".js","text/javascript; charset=utf-8"},{".css","text/css; charset=utf-8"},
        {".txt","text/plain; charset=utf-8"},{".svg","image/svg+xml"},{".png","image/png"},{".webp","image/webp"},{".woff2","font/woff2"}
    };
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=MaxReport*2,RecursionLimit=4};
    readonly ConcurrentQueue<Func<object>> events=new ConcurrentQueue<Func<object>>();
    readonly WebView2 view;
    readonly string folder;
    Mesh hub;
    CoreWebView2 core;
    int scheduled;
    volatile bool exiting;
    bool saving;

    internal MeshWindow(string profile){
        folder=profile;
        Text="FrameRoom Mesh";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode=AutoScaleMode.Dpi;
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=new Size(1160,780);
        MinimumSize=new Size(440,480);
        BackColor=Color.FromArgb(24,24,38);
        view=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=BackColor};
        Controls.Add(view);
        Shown+=Initialize;
        FormClosing+=delegate{
            exiting=true;
            if(hub!=null)hub.Dispose();
            view.Dispose();
        };
    }
    async void Initialize(object sender,EventArgs e){
        try{
            var env=await CoreWebView2Environment.CreateAsync(null,folder);
            if(exiting)return;
            var options=env.CreateCoreWebView2ControllerOptions();
            options.IsInPrivateModeEnabled=true;
            await view.EnsureCoreWebView2Async(env,options);
            if(exiting)return;
            view.AllowExternalDrop=false;
            core=view.CoreWebView2;
            var settings=core.Settings;
            settings.AreHostObjectsAllowed=false;
            settings.IsWebMessageEnabled=true;
            settings.AreDevToolsEnabled=false;
            settings.AreBrowserAcceleratorKeysEnabled=false;
            settings.AreDefaultContextMenusEnabled=false;
            settings.IsStatusBarEnabled=false;
            settings.IsBuiltInErrorPageEnabled=false;
            settings.IsSwipeNavigationEnabled=false;
            settings.IsGeneralAutofillEnabled=false;
            settings.IsPasswordAutosaveEnabled=false;
            core.PermissionRequested+=(s,a)=>a.State=CoreWebView2PermissionState.Deny;
            core.NewWindowRequested+=(s,a)=>a.Handled=true;
            core.DownloadStarting+=(s,a)=>a.Cancel=true;
            core.FrameNavigationStarting+=(s,a)=>a.Cancel=true;
            core.LaunchingExternalUriScheme+=(s,a)=>a.Cancel=true;
            core.NavigationStarting+=(s,a)=>{
                // Only this one navigation can own an active bridge.
                a.Cancel=a.Uri!=Home||hub!=null;
                if(!a.Cancel)hub=new Mesh(Enqueue);
            };
            core.ProcessFailed+=(s,a)=>{
                if(!exiting&&(a.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
                              a.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited))Close();
            };
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested+=(s,a)=>{
                string url=a.Request.Uri;
                byte[] bytes=null;
                string type="text/plain";
                if(a.Request.Method=="GET"&&url.StartsWith(Home,StringComparison.Ordinal)){
                    string path=url.Substring(Home.Length);
                    if(path.Length==0)path="index.html";
                    if(path.Length<256&&Regex.IsMatch(path,@"\A(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\z")&&
                       Types.TryGetValue(Path.GetExtension(path),out type))bytes=Runtime.Read("web/"+path);
                }
                a.Response=bytes==null?env.CreateWebResourceResponse(null,404,"Not Found",Headers):
                    env.CreateWebResourceResponse(new MemoryStream(bytes,false),200,"OK","Content-Type: "+type+"\r\n"+Headers);
            };
            core.WebMessageReceived+=Command;
            core.Navigate(Home);
        }catch(Exception){
            if(!exiting){
                MessageBox.Show(this,"Не удалось запустить изолированное окно. Проверьте Microsoft Edge WebView2 Runtime.",
                    Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                Close();
            }
        }
    }
    void Command(object sender,CoreWebView2WebMessageReceivedEventArgs args){
        if(exiting||args.Source!=Home||core.Source!=Home||hub==null)return;
        Dictionary<string,object> msg;
        try{
            string raw=args.TryGetWebMessageAsString();
            if(raw==null||raw.Length>json.MaxJsonLength)return;
            msg=json.Deserialize<Dictionary<string,object>>(raw);
            if(msg==null)return;
        }catch(Exception){return;}
        string op=Mesh.Field(msg,"op"),text=Mesh.Field(msg,"text");
        if(op=="copy"){
            bool ok=false;
            if(Protocol.Invitation.Parse(text)!=null){
                try{Clipboard.SetText(text);ok=true;}catch(Exception){}
            }
            Enqueue(()=>new {type="copied",ok=ok});
        }else if(op=="save"){
            // Run the modal file picker outside the WebView2 event callback.
            if(saving)return;
            saving=true;
            BeginInvoke(new Action(delegate{
                if(exiting)return;
                bool ok=Save(text);
                saving=false;
                Enqueue(()=>new {type="saved",ok=ok});
            }));
        }else hub.Command(msg);
    }
    bool Save(string text){
        if(String.IsNullOrEmpty(text)||text.Length>MaxReport||text.IndexOf('\0')>=0)return false;
        try{
            using(var dialog=new SaveFileDialog{Filter="Текстовый отчёт (*.txt)|*.txt",DefaultExt="txt",AddExtension=true,
                FileName="FrameRoom-Mesh-"+DateTime.Now.ToString("yyyy-MM-dd-HHmmss")+".txt",OverwritePrompt=true,RestoreDirectory=true}){
                if(dialog.ShowDialog(this)!=DialogResult.OK)return false;
                string path=dialog.FileName;
                if(!String.Equals(Path.GetExtension(path),".txt",StringComparison.OrdinalIgnoreCase)||
                   path.StartsWith(@"\\",StringComparison.Ordinal)||path.IndexOf(':',2)>=0)return false;
                File.WriteAllText(path,text,new UTF8Encoding(false,true));
                return true;
            }
        }catch(Exception){return false;}
    }
    void Enqueue(Func<object> next){
        if(exiting)return;
        events.Enqueue(next);Schedule();
    }
    void Schedule(){
        if(exiting||Interlocked.Exchange(ref scheduled,1)!=0)return;
        try{BeginInvoke(new Action(Deliver));}catch(InvalidOperationException){}
    }
    async void Deliver(){
        try{
            while(!exiting&&core.Source==Home){
                var script=new StringBuilder();
                Func<object> get;
                for(int i=0;i<16&&events.TryDequeue(out get);i++){
                    var value=get();
                    if(value==null)continue;
                    script.Append("window.FrameMeshEvent(").Append(json.Serialize(value)).Append(");");
                }
                if(script.Length==0){if(events.IsEmpty)break;continue;}
                await core.ExecuteScriptAsync(script.ToString());
            }
        }catch(Exception){if(!exiting)Close();}
        finally{
            Interlocked.Exchange(ref scheduled,0);
            if(!exiting&&!events.IsEmpty)Schedule();
        }
    }
}
