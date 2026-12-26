// Compile with Framework64 csc. Run with a *test copy* of the portable release
// in an empty folder and FrameRoom closed. No real profile or display source.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;

internal class DesktopHandoff {
    static string Request(string url, bool post) {
        var req=(HttpWebRequest)WebRequest.Create(url);
        req.Timeout=2000;
        req.KeepAlive=false;
        req.Proxy=null;
        if(post){
            req.Method="POST";
            req.ContentLength=0;
            req.Headers.Add("Origin","http://127.0.0.1:57861");
            req.Headers.Add("X-Update","1");
        }
        using(var response=req.GetResponse())
        using(var reader=new StreamReader(response.GetResponseStream()))return reader.ReadToEnd();
    }
    static void Check(bool ok,string message){
        if(!ok)throw new Exception(message);
    }
    static void Trial(string path,bool valid){
        string prefix="/"+Guid.NewGuid().ToString("N")+"/";
        string home="http://127.0.0.1:57861"+prefix;
        var start=new ProcessStartInfo(path,"--resume");
        start.WorkingDirectory=Path.GetDirectoryName(path);
        start.UseShellExecute=false;
        start.RedirectStandardInput=start.RedirectStandardOutput=true;
        start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"]=Path.Combine(start.WorkingDirectory,Guid.NewGuid().ToString("N"));
        start.WindowStyle=ProcessWindowStyle.Hidden;
        using(var listener=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp)){
            listener.ExclusiveAddressUse=true;
            listener.Bind(new IPEndPoint(IPAddress.Loopback,57861));
            listener.Listen(16);
            using(var child=Process.Start(start)){
                try{
                    child.StandardInput.WriteLine(prefix+" "+Guid.NewGuid().ToString("N")+" 57861"+(valid?" desktop":""));
                    if(!valid){
                        child.StandardInput.Close();
                        Check(child.WaitForExit(5000)&&child.StandardOutput.ReadToEnd()=="","Unmarked handoff accepted");
                        Check(!Directory.Exists(start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"]),"Unexpected profile");
                        Console.WriteLine("Unmarked handoff refused before startup OK");
                        return;
                    }
                    var ready=child.StandardOutput.ReadLineAsync();
                    string v=System.Reflection.AssemblyName.GetAssemblyName(path).Version.ToString(3);
                    Check(ready.Wait(12000)&&ready.Result=="v"+v,"Runtime check failed");
                    var socket=listener.DuplicateAndClose(child.Id);
                    child.StandardInput.WriteLine(((int)socket.Options)+" "+Convert.ToBase64String(socket.ProtocolInformation));
                    child.StandardInput.Close();
                    Check(Request(home+"version",true).Contains("\"current\":\""+v+"\""),"Version handoff failed");
                    string page=Request(home,false);
                    Check(page.Contains("stream/panel.js"),"Wrong landing document");
                    bool rejected=false;
                    try{Request("http://127.0.0.1:57861/"+Guid.NewGuid().ToString("N")+"/stream/panel.js",false);}
                    catch(WebException){rejected=true;}
                    Check(rejected,"Another session path grants panel access");
                    Thread.Sleep(4100);
                    child.Refresh();
                    Check(!child.HasExited&&child.Responding,"Desktop closed or stalled");
                    Check(Directory.Exists(start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"]),"Missing isolated WebView2 storage");
                    Console.WriteLine("Desktop to "+v+" socket, version, window and path isolation OK");
                }finally{
                    if(!child.HasExited){
                        child.CloseMainWindow();
                        if(!child.WaitForExit(4500)){child.Kill();child.WaitForExit();}
                    }
                }
            }
        }
    }
    static void Main(string[] args){
        string file=Path.GetFullPath(args[0]);
        Check(Directory.GetFiles(Path.GetDirectoryName(file)).Length==1,"Use a clean test directory");
        Trial(file,false);
        Trial(file,true);
    }
}
