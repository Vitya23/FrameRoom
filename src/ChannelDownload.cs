// One user-selected, write-only channel download. No path crosses the bridge.
using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;
using Microsoft.Web.WebView2.Core;

internal sealed class ChannelDownload : IDisposable {
    internal const long Maximum=8L*1024*1024*1024;
    internal const int Chunk=12288;
    readonly CoreWebView2 web;
    readonly Form owner;
    readonly string home,proof=Guid.NewGuid().ToString("N");
    string active;
    int generation,sequence;
    bool closed,busy;
    internal ChannelDownload(CoreWebView2 view,Form window,string url){
        web=view;owner=window;home=url;
        web.WebMessageReceived+=Message;
        web.NavigationStarting+=Navigation;
        web.ProcessFailed+=Failed;
    }
    internal string Startup(){return Startup(home,proof);}
    internal static string Startup(string url,string nonce){
        var json=new JavaScriptSerializer();
        return @"(()=>{
        if(window.top!==window||location.href!=="+json.Serialize(url)+@")return;
        const port=window.chrome.webview,post=port.postMessage.bind(port);
        const prefix='fr-ch '+"+json.Serialize(nonce)+@" +' ';
        let current=null,gesture=false;
        window.addEventListener('click',e=>{
            gesture=e.isTrusted;
            if(gesture)setTimeout(()=>{gesture=false;},0);
        },true);
        const failure=code=>new DOMException('Не удалось сохранить файл.',code);
        function request(job,command){
            if(current!==job||job.pending)return Promise.reject(failure('InvalidStateError'));
            const id=job.id+' '+(++job.sequence);
            return new Promise((resolve,reject)=>{
                job.pending={id,resolve,reject};
                try{post(prefix+id+' '+command);}
                catch{job.pending=null;current=null;reject(failure('AbortError'));}
            });
        }
        port.addEventListener('message',e=>{
            const job=current,p=job?.pending;
            if(!p||typeof e.data!=='string')return;
            const key='fr-ch-ack '+p.id+' ';
            if(!e.data.startsWith(key))return;
            const state=e.data.slice(key.length);
            job.pending=null;
            if(state==='ok')p.resolve();
            else{current=null;p.reject(failure(state==='cancel'?'AbortError':'NotAllowedError'));}
        });
        Object.defineProperty(window,'FrameChannelDownload',{value:async(name,size)=>{
            if(!gesture||!navigator.userActivation?.isActive||current||typeof name!=='string'||
               !Number.isSafeInteger(size)||size<1||size>8589934592)throw failure('NotAllowedError');
            gesture=false;
            const job=current={id:crypto.randomUUID().replaceAll('-',''),sequence:0};
            await request(job,'open '+size+' '+name.slice(0,240));
            let ended=false,writing;
            return Object.freeze({
                async write(bytes){
                    if(ended||writing||!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>12288)
                        throw failure('InvalidStateError');
                    writing=request(job,'write '+(bytes.toBase64?bytes.toBase64():btoa(String.fromCharCode(...bytes))));
                    try{await writing;}finally{writing=null;}
                },
                async close(){
                    if(ended||writing)throw failure('InvalidStateError');
                    ended=true;
                    try{await request(job,'close');}finally{if(current===job)current=null;}
                },
                async abort(){
                    if(ended)return;
                    ended=true;
                    if(writing)await writing.catch(()=>{});
                    if(current!==job)return;
                    try{await request(job,'abort');}finally{if(current===job)current=null;}
                }
            });
        }});
        })();";
    }

    internal static string Suggest(string name){
        string safe=Regex.Replace(name??"",@"[\p{Cc}\p{Cf}<>:""/\\|?*]","_").Trim().Trim('.',' ');
        if(safe.Length>160||safe.Length==0||
           Regex.IsMatch(safe,@"^(CON|AUX|PRN|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))
            return "download.bin";
        return safe;
    }

    internal sealed class Output : IDisposable {
        readonly string destination;
        string partial;
        FileStream file;
        long remaining;
        [DllImport("kernel32.dll",EntryPoint="CreateFileW",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
        static extern SafeFileHandle Create(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
        static void Mark(string path){
            // Zone.Identifier is an NTFS alternate data stream. Fail closed
            // on volumes where an Internet zone mark cannot be attached.
            using(var handle=Create(path+":Zone.Identifier",0x40000000,0,IntPtr.Zero,1,0,IntPtr.Zero)){
                if(handle.IsInvalid)throw new IOException();
                using(var zone=new FileStream(handle,FileAccess.Write)){
                    var bytes=Encoding.ASCII.GetBytes("[ZoneTransfer]\r\nZoneId=3\r\n");
                    zone.Write(bytes,0,bytes.Length);
                    zone.Flush(true);
                }
            }
        }
        internal Output(string path,long size){
            if(size<1||size>Maximum||!Regex.IsMatch(path,@"^[A-Za-z]:\\[^:]+$")||
               Path.GetFileName(path)!=Suggest(Path.GetFileName(path))||
               File.Exists(path)||Directory.Exists(path))throw new IOException();
            destination=path;
            remaining=size;
            partial=Path.Combine(Path.GetDirectoryName(path),".fr-"+Guid.NewGuid().ToString("N")+".partial");
            file=new FileStream(partial,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,
                FileOptions.Asynchronous|FileOptions.SequentialScan);
            // Do not start a large transfer to a volume without named streams.
            // A partial download left by a process crash is already marked.
            try{Mark(partial);}catch{Dispose();throw;}
        }
        internal async Task Write(byte[] bytes){
            if(file==null||bytes.Length==0||bytes.Length>Chunk||bytes.Length>remaining)throw new IOException();
            await file.WriteAsync(bytes,0,bytes.Length);
            remaining-=bytes.Length;
        }
        internal void Complete(){
            if(file==null||remaining!=0)throw new IOException();
            file.Flush(true);file.Dispose();file=null;
            // Same directory. File.Move rejects a destination created while receiving.
            File.Move(partial,destination);
            partial=null;
        }
        public void Dispose(){
            if(file!=null){try{file.Dispose();}catch(IOException){}file=null;}
            if(partial!=null){try{File.Delete(partial);}catch(IOException){}catch(UnauthorizedAccessException){}partial=null;}
        }
    }

    Output output;
    void Reset(){
        generation++;active=null;busy=false;
        if(output!=null){output.Dispose();output=null;}
    }
    void Reply(string ticket,string status){
        if(!closed&&web.Source==home)web.PostWebMessageAsString("fr-ch-ack "+ticket+" "+status);
    }
    void Choose(int page,string ticket,string name,long size){
        if(closed||page!=generation)return;
        string status="error";
        try{
            if(owner.Visible&&owner.WindowState!=FormWindowState.Minimized&&web.Source==home){
                using(var dialog=new SaveFileDialog{
                    Title="Сохранить файл из канала",FileName=Suggest(name),
                    Filter="Все файлы (*.*)|*.*",RestoreDirectory=true,AddExtension=false,
                    CheckPathExists=true,ValidateNames=true,DereferenceLinks=false,OverwritePrompt=false
                }){
                    if(dialog.ShowDialog(owner)!=DialogResult.OK)status="cancel";
                    else if(!closed&&generation==page&&web.Source==home){
                        output=new Output(dialog.FileName,size);
                        status="ok";
                    }
                }
            }
        }catch(Exception){}
        if(closed||page!=generation)return;
        busy=false;
        if(status!="ok")Reset();
        try{Reply(ticket,status);}catch(Exception){Reset();}
    }
    async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        int page=generation;
        string ticket=null;
        try{
            if(closed||e.Source!=home||web.Source!=home)return;
            string raw=e.TryGetWebMessageAsString();
            if(raw==null||raw.Length>16500||!raw.StartsWith("fr-ch "+proof+" ",StringComparison.Ordinal))return;
            string[] args=raw.Split(new[]{' '},6);
            Guid id;int n;
            if(args.Length<5||!Guid.TryParseExact(args[2],"N",out id)||
               !Int32.TryParse(args[3],NumberStyles.None,CultureInfo.InvariantCulture,out n))return;
            ticket=args[2]+" "+args[3];
            if(busy||active!=null&&active!=args[2]){Reply(ticket,"error");return;}
            busy=true;
            if(args[4]=="open"&&n==1&&active==null&&args.Length==6){
                string[] input=args[5].Split(new[]{' '},2);
                long size;
                if(input.Length!=2||input[1].Length>240||!Int64.TryParse(input[0],NumberStyles.None,
                    CultureInfo.InvariantCulture,out size)||size<1||size>Maximum)throw new IOException();
                active=args[2];sequence=1;
                // Do not run a nested modal loop inside WebMessageReceived.
                owner.BeginInvoke(new Action(()=>Choose(page,ticket,input[1],size)));
                return;
            }
            if(output==null||active!=args[2]||n!=++sequence)throw new IOException();
            if(args[4]=="write"&&args.Length==6&&args[5].Length<=16384){
                await output.Write(Convert.FromBase64String(args[5]));
                if(closed||generation!=page)return;
                busy=false;
            }else{
                if(args[4]=="close"&&args.Length==5)output.Complete();
                else if(args[4]!="abort"||args.Length!=5)throw new IOException();
                Reset();
            }
            Reply(ticket,"ok");
        }catch(Exception){
            if(ticket==null||closed||generation!=page)return;
            Reset();
            try{Reply(ticket,"error");}catch(Exception){}
        }
    }
    void Navigation(object sender,CoreWebView2NavigationStartingEventArgs e){if(!e.Cancel)Reset();}
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){
        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
           e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)Reset();
    }
    public void Dispose(){
        if(closed)return;
        closed=true;
        web.WebMessageReceived-=Message;
        web.NavigationStarting-=Navigation;
        web.ProcessFailed-=Failed;
        Reset();
    }
}
