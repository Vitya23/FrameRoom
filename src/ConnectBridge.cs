// Only the primary, per-launch document receives room events. Navigation and
// renderer exits invalidate the native host even when pagehide never arrives.
using System;
using System.Diagnostics;
using System.IO;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32.SafeHandles;
using System.Collections;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed class ConnectBridge : IDisposable {
    readonly CoreWebView2 core;
    readonly Control ui;
    readonly string home;
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=40000,RecursionLimit=5};
    ConnectHost current;
    ConnectDial dial;
    ConnectPaths paths;
    ConnectMeet meet;
    int meetPosted;
    int pathPosted,pathOverflow;
    volatile bool initialized;
    readonly System.Threading.Timer networkTimer;
    int networkPosted;
    volatile bool disposed;
    int pending,checking;

    internal ConnectBridge(CoreWebView2 web,Control owner,string url){
        core=web;ui=owner;home=url;
        core.NavigationStarting+=Navigate;
        core.ProcessFailed+=Failed;
        core.WebMessageReceived+=Message;
        networkTimer=new System.Threading.Timer(RefreshNetwork,null,Timeout.Infinite,Timeout.Infinite);
        try{NetworkChange.NetworkAddressChanged+=AddressChanged;}
        catch(NetworkInformationException){} // A manual refresh remains available.
    }
    // A rejected invitation can be waiting without an active socket. Wake
    // that controller after an interface change. Coalesce the burst of
    // notifications Windows sends while an adapter acquires its addresses.
    void AddressChanged(object sender,EventArgs args){
        if(disposed||!initialized)return;
        try{networkTimer.Change(450,Timeout.Infinite);}
        catch(ObjectDisposedException){}
    }
    void RefreshNetwork(object state){
        if(disposed||!initialized||Interlocked.Exchange(ref networkPosted,1)!=0)return;
        try{
            ui.BeginInvoke(new Action(delegate{
                Interlocked.Exchange(ref networkPosted,0);
                // The host owns its existing ticket. An active dial has a
                // separate exact-route watchdog. Never reset either here.
                if(disposed||!initialized||current!=null||dial!=null||paths!=null||meet!=null)return;
                try{
                    var snapshot=new Interfaces.Snapshot();
                    Deliver(snapshot.DesktopInfo(ConnectDial.ActiveTunnel(),true));
                }catch(NetworkInformationException){}
            }));
        }catch(InvalidOperationException){Interlocked.Exchange(ref networkPosted,0);}
    }
    internal string Startup(){
        // Route JSON as data, never execute strings supplied by either peer.
        string flags="";
#if FRAMEROOM_FRIENDS
        flags="window.frameRoomFriends=true;window.frameRoomHybrid=true;window.frameRoomFullMedia=true;";
#endif
        return @"(()=>{
            if(window.top!==window||location.href!=="+json.Serialize(home)+@")return;
            window.frameRoomConnect=true;"+flags+@"
            window.chrome.webview.addEventListener('message',({data})=>{
                if(typeof data!=='string'||!data.startsWith('fr-connect '))return;
                window.FrameConnectEvent?.(JSON.parse(data.slice(11)));
            });
        })();";
    }
    void Reset(){
        var session=meet;meet=null;
        if(session!=null)session.Dispose();
        ClearPaths();
        ClearUpdate();
        initialized=false;
        var host=current;current=null;
        if(host!=null)host.Dispose();
        var join=dial;dial=null;
        if(join!=null)join.Dispose();
    }
    void Navigate(object sender,CoreWebView2NavigationStartingEventArgs args){
        if(!args.Cancel)Reset();
    }
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs args){
        if(args.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
           args.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)Reset();
    }
    public void Dispose(){
        if(disposed)return;
        disposed=true;
        try{NetworkChange.NetworkAddressChanged-=AddressChanged;}
        catch(NetworkInformationException){}
        networkTimer.Dispose();
        Reset();
        try{
            core.NavigationStarting-=Navigate;
            core.ProcessFailed-=Failed;
            core.WebMessageReceived-=Message;
        }catch(Exception){}
    }
    static string Field(Dictionary<string,object> fields,string name){
        object value;
        return fields.TryGetValue(name,out value)?value as string:null;
    }
    void Deliver(object payload){
        if(disposed)return;
        try{
            if(core.Source!=home){Reset();return;}
            core.PostWebMessageAsString("fr-connect "+json.Serialize(payload));
        }catch(Exception){Reset();}
    }
    void PostMeet(ConnectMeet source,object value,bool final){
        if(disposed)return;
        if(Interlocked.Increment(ref meetPosted)>128&&!final){
            Interlocked.Decrement(ref meetPosted);
            source.Stop("busy");return;
        }
        try{
            ui.BeginInvoke(new Action(delegate{
                Interlocked.Decrement(ref meetPosted);
                if(disposed||meet!=source)return;
                if(final)meet=null;
                Deliver(value);
            }));
        }catch(InvalidOperationException){
            Interlocked.Decrement(ref meetPosted);source.Dispose();
        }
    }
    void EndMeet(){
        var session=meet;meet=null;
        if(session==null)return;
        session.Dispose();
        Deliver(new {type="meetClosed",sid=session.Sid,reason="closed"});
    }
    void MeetCommand(string op,string sid,Dictionary<string,object> message){
        object value;
        if(op=="roomMeetStart"){
            if(meet!=null&&sid==meet.Sid)return;
            if(meet!=null||current!=null||dial!=null||paths!=null){
                Deliver(new {type="meetClosed",sid=sid,reason="busy"});return;
            }
            if(message.TryGetValue("resume",out value)&&!(value is bool)){
                Deliver(new {type="meetClosed",sid=sid,reason="invalid"});return;
            }
            bool resume=Object.Equals(value,true);
            meet=new ConnectMeet(sid,PostMeet);
            meet.Start(message.TryGetValue("ips",out value)?value as IList:null,LanConsent(message),resume);
            return;
        }
        if(meet==null||sid!=meet.Sid)return;
        int route=message.TryGetValue("route",out value)&&value is int?(int)value:-2;
        switch(op){
            case "roomMeetPeer":meet.Peer(route,Field(message,"ticket"));break;
            case "roomMeetSend":meet.Send(route,Field(message,"data"));break;
            case "roomMeetUse":
                if(message.TryGetValue("from",out value)&&value is int)meet.Use((int)value);
                break;
            case "roomMeetConfirm":meet.Confirm();break;
            case "roomMeetStop":meet.Finish();break;
        }
    }
    void ClearPaths(bool finish=false){
        var active=paths;paths=null;
        if(active!=null)active.Stop(finish);
    }
    void PostPath(ConnectPaths source,object value,bool lossy){
        if(disposed)return;
        int queued=Interlocked.Increment(ref pathPosted);
        if(lossy&&queued>64){
            Interlocked.Decrement(ref pathPosted);
            return;
        }
        if(queued>160&&value is ConnectPaths.Record){
            Interlocked.Decrement(ref pathPosted);
            if(Interlocked.Exchange(ref pathOverflow,1)==0)
                ThreadPool.QueueUserWorkItem(delegate{source.End("io");Interlocked.Exchange(ref pathOverflow,0);});
            return;
        }
        try{
            ui.BeginInvoke(new Action(delegate{
                Interlocked.Decrement(ref pathPosted);
                if(!disposed&&paths==source)Deliver(value);
            }));
        }catch(InvalidOperationException){
            Interlocked.Decrement(ref pathPosted);
            ThreadPool.QueueUserWorkItem(delegate{source.Dispose();});
        }
    }
    static bool LanConsent(Dictionary<string,object> message){
        object consent;
        return message.TryGetValue("allowLan",out consent)&&consent is bool&&(bool)consent;
    }
    void PathCommand(string op,string sid,Dictionary<string,object> message){
        string id=Field(message,"path");
        if(id==null||!Regex.IsMatch(id,@"\A[0-9a-f]{32}\z"))return;
        if(op=="roomPathStart"){
            if(paths!=null)return;
            ConnectPaths.Pair pair=null;
            try{
                if(current!=null&&current.Sid==sid)pair=current.ClaimPaths();
                else if(dial!=null&&dial.Sid==sid)pair=dial.ClaimPaths();
            }catch(Exception){return;}
            if(pair==null)return;
            paths=new ConnectPaths(sid,id,pair,PostPath);
            paths.Start(LanConsent(message));
            return;
        }
        if(paths==null||paths.Sid!=sid||paths.Id!=id)return;
        object raw;
        int port=message.TryGetValue("port",out raw)&&raw is int?(int)raw:0;
        switch(op){
            case "roomPathPeer":paths.Peer(Field(message,"kind"),port,Field(message,"pin"),Field(message,"token"));break;
            case "roomPathUdp":paths.Udp(Field(message,"data"));break;
            case "roomPathPort":paths.Port(port);break;
            case "roomPathSend":paths.Send(Field(message,"data"));break;
            case "roomPathConfirm":paths.Confirm();break;
            case "roomPathDrop":paths.Drop(Field(message,"kind"));break;
            case "roomPathStop":ClearPaths(true);break;
        }
    }
    void PostDial(ConnectDial source,object value,bool final){
        if(disposed)return;
        if(Interlocked.Increment(ref pending)>256&&!final){
            Interlocked.Decrement(ref pending);
            source.Stop("busy");
            return;
        }
        try{
            ui.BeginInvoke(new Action(delegate{
                Interlocked.Decrement(ref pending);
                if(dial!=source||disposed)return;
                if(final){
                    dial=null;
                    if(paths!=null&&paths.Owner==source)paths.PrimaryLost();
                }
                Deliver(value);
            }));
        }catch(InvalidOperationException){
            Interlocked.Decrement(ref pending);
            source.Dispose();
        }
    }
    void Post(ConnectHost source,object value,bool final){
        Post(source,value,final,null);
    }
    void Post(ConnectHost source,object value,bool final,object recipient){
        if(disposed)return;
        if(Interlocked.Increment(ref pending)>256&&!final){
            Interlocked.Decrement(ref pending);
            source.Stop("busy");
            return;
        }
        try{
            ui.BeginInvoke(new Action(delegate{
                Interlocked.Decrement(ref pending);
                if(current!=source||disposed)return;
                object active=source.ConfirmedPeer;
                if(paths!=null&&paths.Sid==source.Sid&&paths.Owner!=active){
                    if(active==null)paths.PrimaryLost();
                    else ClearPaths();
                }
                if(final||active==null)ClearUpdate();
                if(recipient!=null&&recipient!=source.ConfirmedPeer)return;
                if(final)current=null;
                Deliver(value);
            }));
        }catch(InvalidOperationException){
            Interlocked.Decrement(ref pending);
            source.Dispose();
        }
    }
    // Only the active, rotated client may pull a package. A reconnect can keep
    // the same room sid, but it always receives a different native peer object.
    readonly object updateGate=new object();
    readonly Stopwatch updateClock=Stopwatch.StartNew();
    long nextRead;
    bool reading;
    MobilePackage transfer;
    System.Threading.Timer updateExpiry;

    void ClearUpdate(){
        lock(updateGate){
            transfer=null;
            if(updateExpiry!=null){updateExpiry.Dispose();updateExpiry=null;}
        }
    }
    void RequestUpdate(ConnectHost host,Dictionary<string,object> message){
        object peer=host.ConfirmedPeer;
        string id=Field(message,"id");
        if(peer==null||id==null||!Regex.IsMatch(id,@"\A[0-9a-f]{24}\z"))return;
        object from,installed;
        if(!message.TryGetValue("offset",out from)||!(from is int)||
           !message.TryGetValue("version",out installed)||!(installed is int))return;
        int offset=(int)from,version=(int)installed;
        object reply;
        string status="invalid";
        lock(updateGate){
            if(version>0&&offset==0){
                if(!reading&&updateClock.ElapsedMilliseconds>=nextRead){
                    ClearUpdate();
                    reading=true;
                    nextRead=updateClock.ElapsedMilliseconds+3000;
                    var request=transfer=new MobilePackage(peer,id,version);
                    ThreadPool.QueueUserWorkItem(delegate{LoadUpdate(host,request);});
                    return;
                }
                status="busy";
            }else if(!reading&&transfer!=null&&transfer.Matches(peer,id,version,offset)){
                reply=NextBlock(host);
                Post(host,reply,false,peer);
                return;
            }
        }
        Post(host,new {type="apkPart",sid=host.Sid,id=id,offset=offset,status=status},false,peer);
    }
    void LoadUpdate(ConnectHost host,MobilePackage request){
        string status;
        try{status=request.Load();}
        catch(FileNotFoundException){status="missing";}
        catch(Exception){status="invalid";}
        object reply;
        lock(updateGate){
            reading=false;
            if(transfer!=request)return;
            if(status=="data"){
                // Do not let an abandoned transfer retain the APK indefinitely.
                updateExpiry=new System.Threading.Timer(delegate{
                    lock(updateGate){
                        if(transfer!=request)return;
                        if(updateClock.ElapsedMilliseconds-request.LastRead>=30000)ClearUpdate();
                    }
                },null,30000,5000);
                reply=NextBlock(host);
            }else{
                ClearUpdate();
                reply=new {type="apkPart",sid=host.Sid,id=request.Id,offset=0,status=status};
            }
        }
        Post(host,reply,false,request.Peer);
    }
    object NextBlock(ConnectHost host){
        transfer.LastRead=updateClock.ElapsedMilliseconds;
        object response=transfer.Take(host.Sid);
        if(transfer.Complete)ClearUpdate();
        return response;
    }

    void Message(object sender,CoreWebView2WebMessageReceivedEventArgs args){
        Dictionary<string,object> message;
        try{
            if(disposed||args.Source!=home||core.Source!=home)return;
            string text=args.TryGetWebMessageAsString();
            if(String.IsNullOrEmpty(text)||text[0]!='{'||text.Length>json.MaxJsonLength)return;
            message=json.Deserialize<Dictionary<string,object>>(text);
            if(message==null)return;
        }catch(Exception){return;}
        string op=Field(message,"op"),sid=Field(message,"sid");
        if(op=="roomInit"){
#if FRAMEROOM_FRIENDS
            // Additional WebRTC friends may request the current snapshot while UDP is live.
            if(!initialized)Reset();
#else
            Reset();
#endif
            try{
                var snapshot=new Interfaces.Snapshot();
                initialized=true;
                Deliver(snapshot.DesktopInfo(ConnectDial.ActiveTunnel()));
            }catch(Exception){
                initialized=false;
                Deliver(new {type="init",platform="windows",network="offline",addresses=new object[0]});
            }
            return;
        }
        if(!initialized||sid==null||!Regex.IsMatch(sid,@"\A[0-9a-f]{8,32}\z"))return;
        if(op!=null&&op.StartsWith("roomMeet",StringComparison.Ordinal)){
            MeetCommand(op,sid,message);return;
        }
        if(meet!=null){
            if(op=="roomClose"&&meet.Sid==sid)EndMeet();
            else if(op=="roomJoin"||op=="roomListen")Deliver(new {type="closed",sid=sid,reason="busy"});
            return;
        }
        if(op!=null&&op.StartsWith("roomPath",StringComparison.Ordinal)){
            PathCommand(op,sid,message);return;
        }
        if(paths!=null&&paths.Sid==sid){
            if(op=="roomClose")ClearPaths(true);
            else if(op=="roomDrop")paths.PrimaryLost();
        }
        if(op=="roomCheck"){
            if(Interlocked.CompareExchange(ref checking,1,0)!=0)return;
            ThreadPool.QueueUserWorkItem(delegate{
                try{
                    var v4=MeshLocalProbe.Check(System.Net.IPAddress.Loopback);
                    var v6=MeshLocalProbe.Check(System.Net.IPAddress.IPv6Loopback);
                    if(disposed)return;
                    ui.BeginInvoke(new Action(delegate{
                        if(initialized)Deliver(new {type="check",sid=sid,ipv4=v4,ipv6=v6});
                    }));
                }catch(InvalidOperationException){}
                finally{Interlocked.Exchange(ref checking,0);}
            });
            return;
        }
        if(op=="roomJoin"){
            if(current!=null||dial!=null){
                if(dial==null||sid!=dial.Sid)Deliver(new {type="closed",sid=sid,reason="busy"});
                return;
            }
            ClearPaths();
            dial=new ConnectDial(sid,PostDial);
            dial.Start(Field(message,"ticket"),LanConsent(message));
            return;
        }
        if(dial!=null){
            if(op=="roomListen"){Deliver(new {type="closed",sid=sid,reason="busy"});return;}
            if(sid!=dial.Sid)return;
            if(op=="roomSend")dial.Send(Field(message,"data"));
            else if(op=="roomClose"||op=="roomDrop"){
                var join=dial;dial=null;
                join.Stop("closed",op=="roomClose");
                Deliver(new {type="closed",sid=sid,reason="closed"});
            }
            return;
        }
        if(op=="roomListen"){
            if(current!=null){
                if(current.Sid!=sid)Deliver(new {type="closed",sid=sid,reason="busy"});
                return;
            }
            object ips;
            ClearPaths();
            current=new ConnectHost(sid,Post);
            current.Start(message.TryGetValue("ips",out ips)?ips as IList:null);
            return;
        }
        if(current==null||current.Sid!=sid)return;
        switch(op){
            case "roomApk":RequestUpdate(current,message);break;
            case "roomSend":current.Send(Field(message,"data"));break;
            case "roomRotate":current.Rotate(Field(message,"token"));break;
            case "roomDrop":current.Drop();break;
            case "roomClose":{
                ClearUpdate();
                var host=current;current=null;
                host.Stop("closed",true);Deliver(new {type="closed",sid=sid,reason="closed"});
                break;
            }
        }
    }
}

// The WebView supplies neither path nor file name. File checks and hashing
// run once on a worker. Send only bytes from that exact in-memory snapshot.
internal sealed class MobilePackage {
    const int MaxSize=16*1024*1024,BlockSize=12288;
    internal readonly object Peer;
    internal readonly string Id;
    internal long LastRead;
    readonly int installed;
    int version,next;
    string hash;
    byte[] bytes;

    internal MobilePackage(object peer,string id,int number){Peer=peer;Id=id;installed=number;}
    internal bool Matches(object peer,string id,int number,int offset){
        return peer==Peer&&Id==id&&installed==number&&next==offset&&offset>0&&!Complete;
    }
    internal bool Complete{get{return bytes==null||next>=bytes.Length;}}
    internal object Take(string sid){
        int offset=next,count=Math.Min(bytes.Length-next,BlockSize);
        next+=count;
        return new {type="apkPart",sid=sid,id=Id,offset=offset,status="data",
            version=version,size=bytes.Length,hash=hash,data=Convert.ToBase64String(bytes,offset,count)};
    }
    internal string Load(){
        string folder=Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
        if(!Regex.IsMatch(folder,@"\A[a-zA-Z]:\\"))return "invalid";
        var drive=new DriveInfo(Path.GetPathRoot(folder));
        if(drive.DriveType!=DriveType.Fixed&&drive.DriveType!=DriveType.Removable)return "invalid";
        for(var dir=new DirectoryInfo(folder);dir!=null;dir=dir.Parent)
            if((dir.Attributes&FileAttributes.ReparsePoint)!=0)return "invalid";
        string json=new UTF8Encoding(false,true).GetString(Read(folder,"FrameRoom-Mobile.json",512,0)).Trim();
        if(!json.StartsWith("{",StringComparison.Ordinal)||!json.EndsWith("}",StringComparison.Ordinal))return "invalid";
        // Accept exactly three simple scalar fields, in any order. Reject
        // duplicate keys, escapes, signed numbers and implicit coercions.
        string[] fields=json.Substring(1,json.Length-2).Split(',');
        if(fields.Length!=3)return "invalid";
        int size=0;
        foreach(string field in fields){
            var match=Regex.Match(field,@"\A\s*""(version|size|hash)""\s*:\s*([1-9][0-9]{0,9}|""[0-9a-f]{64}"")\s*\z");
            if(!match.Success)return "invalid";
            string value=match.Groups[2].Value;
            switch(match.Groups[1].Value){
                case "version":if(!Int32.TryParse(value,out version))return "invalid";break;
                case "size":if(!Int32.TryParse(value,out size))return "invalid";break;
                case "hash":if(value.Length!=66)return "invalid";hash=value.Substring(1,64);break;
            }
        }
        if(hash==null||version<1||size<1||size>MaxSize)return "invalid";
        byte[] file=Read(folder,"FrameRoom-Mobile.apk",MaxSize,size);
        using(var sha=SHA256.Create()){
            string actual=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
            if(actual!=hash)return "invalid";
        }
        if(version<=installed)return "current";
        bytes=file;
        return "data";
    }

    // Reject reparse points and hard links. Check the final, opened handle
    // as well, in case a directory was replaced between checks.
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoNative {
        internal uint Attributes;
        internal System.Runtime.InteropServices.ComTypes.FILETIME Created,Accessed,Written;
        internal uint Volume,High,Low,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string path,uint access,FileShare share,IntPtr security,
        FileMode mode,uint flags,IntPtr template);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle file,StringBuilder path,uint length,uint flags);
    [DllImport("kernel32.dll")]
    static extern bool GetFileInformationByHandle(SafeFileHandle file,out FileInfoNative info);

    static byte[] Read(string folder,string name,int maximum,int expected){
        string path=Path.Combine(folder,name);
        const uint GenericRead=0x80000000,OpenReparsePoint=0x00200000;
        using(var file=CreateFileW(path,GenericRead,FileShare.Read,IntPtr.Zero,FileMode.Open,OpenReparsePoint,IntPtr.Zero)){
            if(file.IsInvalid){
                if(Marshal.GetLastWin32Error()==2)throw new FileNotFoundException();
                throw new IOException();
            }
            FileInfoNative info;
            var real=new StringBuilder(1024);
            uint count=GetFinalPathNameByHandleW(file,real,(uint)real.Capacity,0);
            if(count==0||count>=real.Capacity||!String.Equals(real.ToString(),@"\\?\"+path,StringComparison.OrdinalIgnoreCase)
               ||!GetFileInformationByHandle(file,out info)||info.Links!=1||
               ((FileAttributes)info.Attributes&(FileAttributes.ReparsePoint|FileAttributes.Directory))!=0)
                throw new IOException();
            using(var stream=new FileStream(file,FileAccess.Read)){
                long length=stream.Length;
                if(length<1||length>maximum||expected!=0&&length!=expected)throw new InvalidDataException();
                byte[] data=new byte[(int)length];
                for(int i=0;i<data.Length;){
                    int read=stream.Read(data,i,data.Length-i);
                    if(read==0)throw new EndOfStreamException();
                    i+=read;
                }
                return data;
            }
        }
    }
}
