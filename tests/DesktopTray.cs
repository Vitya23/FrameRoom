// Compile with Framework64 csc /r:System.Management.dll. Test copies only.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Threading;

internal static class DesktopTray {
    static void Check(bool ok,string reason){
        if(!ok)throw new Exception(reason);
    }
    static Process Start(string path,string profile,string args){
        var start=new ProcessStartInfo(path,args){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(path)};
        start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"]=profile;
        return Process.Start(start);
    }
    static int Measure(Process app,string stage){
        var ids=new HashSet<int>{app.Id};
        var parents=new Dictionary<int,int>();
        using(var query=new ManagementObjectSearcher(
            "SELECT ProcessId,ParentProcessId FROM Win32_Process WHERE Name='msedgewebview2.exe'"))
        using(var results=query.Get()){
            foreach(ManagementBaseObject row in results)
                parents[Convert.ToInt32(row["ProcessId"])]=Convert.ToInt32(row["ParentProcessId"]);
        }
        bool more;
        do{
            more=false;
            foreach(var p in parents)if(ids.Contains(p.Value)&&ids.Add(p.Key))more=true;
        }while(more);
        long bytes=0;
        foreach(int id in ids){
            try{using(var p=Process.GetProcessById(id))bytes+=p.PrivateMemorySize64;}
            catch(ArgumentException){} // A transient helper has already exited.
        }
        app.Refresh();
        Console.WriteLine("{0}: host PID {1}, {2} WebView2 descendants, private bytes (MiB) host {3:F1}, total {4:F1}",
            stage,app.Id,ids.Count-1,app.PrivateMemorySize64/1048576.0,bytes/1048576.0);
        return ids.Count-1;
    }
    static void Trial(string exe,bool lazy,bool inspect){
        var profile=Path.Combine(Path.GetDirectoryName(exe),"tray-"+Guid.NewGuid().ToString("N"));
        string mode=lazy?"--tray-idle":"--tray";
        using(var app=Start(exe,profile,mode)){
            try{
                Thread.Sleep(5000);
                Check(!app.HasExited&&app.MainWindowHandle==IntPtr.Zero,"Tray startup showed a window or exited");
                Check(Directory.Exists(profile)!=lazy,"Wrong WebView2 startup mode");
                Check((Measure(app,mode)==0)==lazy,"Unexpected WebView2 process tree");
                using(var repeat=Start(exe,profile,"--startup"))
                    Check(repeat.WaitForExit(4000),"Duplicate startup stayed open");
                app.Refresh();
                Check(app.MainWindowHandle==IntPtr.Zero,"Duplicate startup stole focus");
                using(var open=Start(exe,profile,""))
                    Check(open.WaitForExit(4000),"Duplicate manual launch stayed open");
                Thread.Sleep(4500);
                app.Refresh();
                Check(!app.HasExited&&app.Responding&&app.MainWindowTitle=="FrameRoom","Manual launch did not restore FrameRoom");
                Check(Directory.Exists(profile)&&Measure(app,"restored")>0,"No isolated WebView2 after restore");
                if(inspect)app.WaitForExit(240000);
            }finally{
                if(!app.HasExited){
                    app.CloseMainWindow();
                    if(!app.WaitForExit(5000)){
                        app.Kill();app.WaitForExit();
                        throw new Exception("Test copy did not exit cleanly");
                    }
                }
            }
        }
    }
    static void Main(string[] args){
        string exe=Path.GetFullPath(args[0]);
        Check(Directory.GetFiles(Path.GetDirectoryName(exe)).Length==1,"Use a copy in a clean directory");
        using(var probe=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp)){
            probe.ExclusiveAddressUse=true;
            probe.Bind(new IPEndPoint(IPAddress.Loopback,57861));
        }
        Trial(exe,false,false);
        Trial(exe,true,args.Length>1&&args[1]=="--inspect");
        Console.WriteLine("Tray startup, background and manual relaunch, host and runtime separation OK");
    }
}
