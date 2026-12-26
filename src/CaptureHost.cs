// Local picker. Never accept HWNDs or process names from HTTP clients.
// A fresh opaque offer is bound to one item of a short-lived enumeration.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class CaptureHost {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct Monitor {
        public int size; public Rect rect,work; public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)]public string device;
    }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct DisplayDevice {
        public int size;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)]public string name;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string description;
        public uint flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string deviceId;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)]public string registryKey;
    }
    delegate bool WindowCallback(IntPtr hwnd,IntPtr param);
    delegate bool MonitorCallback(IntPtr h,IntPtr dc,IntPtr rc,IntPtr param);
    [DllImport("user32.dll")]static extern bool EnumWindows(WindowCallback cb,IntPtr param);
    [DllImport("user32.dll")]static extern bool EnumDisplayMonitors(IntPtr dc,IntPtr clip,MonitorCallback cb,IntPtr param);
    [DllImport("user32.dll")]static extern bool GetMonitorInfoW(IntPtr h,ref Monitor info);
    [DllImport("user32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern bool EnumDisplayDevicesW(string device,uint index,ref DisplayDevice child,uint flags);
    [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out Rect bounds);
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")]static extern int GetWindowLongW(IntPtr h,int slot);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")]static extern bool GetWindowDisplayAffinity(IntPtr h,out uint flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowTextW(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll")]static extern int GetWindowTextLengthW(IntPtr h);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassNameW(IntPtr h,StringBuilder text,int max);
    [DllImport("user32.dll")]static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
    [DllImport("user32.dll")]static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int code,out int value,int size);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr LoadLibraryExW(string file,IntPtr unused,uint flags);
    [DllImport("kernel32.dll",ExactSpelling=true)]static extern IntPtr GetProcAddress(IntPtr dll,string name);
    delegate int Consume(IntPtr pixels,int w,int h,ref int width,ref int height,ref int fps);
    delegate int Capture(IntPtr handle,int isWindow,Consume consume);
    delegate int Projection(int launch);
    static readonly Lazy<IntPtr> Module=new Lazy<IntPtr>(Load);
    static readonly Lazy<Capture> Native=new Lazy<Capture>(()=>(Capture)Marshal.GetDelegateForFunctionPointer(GetProcAddress(Module.Value,"Capture"),typeof(Capture)));
#if DESKTOP
    delegate int Preview(IntPtr hwnd);
    static readonly Lazy<Preview> Target=new Lazy<Preview>(()=>Marshal.GetDelegateForFunctionPointer<Preview>(GetProcAddress(Module.Value,"PreviewTarget")));
    internal static int PreviewTarget(IntPtr hwnd){return Target.Value(hwnd);}
#endif
    internal static int WirelessDisplay(bool launch){
        var projection=(Projection)Marshal.GetDelegateForFunctionPointer(GetProcAddress(Module.Value,"WirelessDisplay"),typeof(Projection));
        return projection(launch?1:0);
    }
    static IntPtr Load(){
        var bytes=Updates.Resource("Capture.dll");
        string digest;
        using(var sha=SHA256.Create())digest=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","");
        string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FrameRoom","graphics");
        Directory.CreateDirectory(folder);
        string file=Path.Combine(folder,digest+".dll");
        if(!File.Exists(file)){
            string temp=Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp");
            using(var writer=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                writer.Write(bytes,0,bytes.Length);
            try { File.Move(temp,file); }
            catch(IOException){if(!File.Exists(file))throw;File.Delete(temp);}
        }
        // Lock against writes/replacement while verifying the embedded bytes and loading.
        using(var held=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read)){
            if(held.Length!=bytes.Length)throw new InvalidDataException();
            using(var sha=SHA256.Create())
                if(BitConverter.ToString(sha.ComputeHash(held)).Replace("-","")!=digest)throw new InvalidDataException();
            IntPtr dll=LoadLibraryExW(file,IntPtr.Zero,0x800); // system dependencies only
            if(dll==IntPtr.Zero)throw new DllNotFoundException();
            return dll;
        }
    }
    // The display number alone may be reused after unplugging a monitor.
    // Require one active monitor interface, excluding mirrored/ambiguous outputs.
    static string MonitorIdentity(string device) {
        if(String.IsNullOrEmpty(device))return null;
        string identity=null;
        for(uint n=0;n<32;n++){
            var child=new DisplayDevice{size=Marshal.SizeOf(typeof(DisplayDevice))};
            // EDD_GET_DEVICE_INTERFACE_NAME returns the monitor interface in deviceId.
            if(!EnumDisplayDevicesW(device,n,ref child,1))return identity;
            if((child.flags&1)==0)continue;
            if(identity!=null||String.IsNullOrWhiteSpace(child.deviceId)||child.deviceId.Length>=127)return null;
            identity=child.deviceId;
        }
        return null;
    }
    sealed class Item {
        public IntPtr handle;
        public bool window;
        public int pid;
        public uint thread;
        public string app,title,continuity,key=Guid.NewGuid().ToString("N");
        public Rect bounds;
        public long expires;
        public int Width { get{return bounds.right-bounds.left;} }
        public int Height { get{return bounds.bottom-bounds.top;} }
        public bool SameWindow(){
            int owner;
            uint tid=GetWindowThreadProcessId(handle,out owner);
            return tid!=0&&owner==pid&&(thread==0||tid==thread);
        }
        public bool Valid(){
            if(window) {
                int cloak;uint flags;
                return SameWindow()&&IsWindowVisible(handle)&&
                    !IsIconic(handle)&&(!GetWindowDisplayAffinity(handle,out flags)||flags==0)&&
                    (DwmGetWindowAttribute(handle,14,out cloak,4)!=0||cloak==0);
            }
            var mon=new Monitor{size=Marshal.SizeOf(typeof(Monitor))};
            return GetMonitorInfoW(handle,ref mon)&&mon.device==app&&mon.rect.Equals(bounds);
        }
        // A comparison hint for the local panel, never an offer or an input
        // handle. Use length-prefixed strings and fixed-width numeric fields.
        public string Identity(){
            try{
                using(var bytes=new MemoryStream())
                using(var fields=new BinaryWriter(bytes,new UTF8Encoding(false,true)))
                using(var sha=SHA256.Create()){
                    fields.Write("FrameRoom capture 1");
                    fields.Write(window);fields.Write(handle.ToInt64());fields.Write(app);
                    if(window){
                        int owner;
                        uint thread=GetWindowThreadProcessId(handle,out owner);
                        if(thread==0||owner!=pid)return null;
                        var name=new StringBuilder(300);
                        int count=GetWindowTextW(handle,name,name.Capacity);
                        if(count<=0||count>=name.Capacity-1||GetWindowTextLengthW(handle)!=count||
                           name.ToString().Trim()!=title)return null;
                        var cls=new StringBuilder(257);
                        if(GetClassNameW(handle,cls,cls.Capacity)<=0)return null;
                        fields.Write(pid);fields.Write(thread);
                        using(var p=Process.GetProcessById(pid)){
                            if(p.ProcessName!=app)return null;
                            fields.Write(p.StartTime.ToUniversalTime().Ticks);
                        }
                        fields.Write(cls.ToString());fields.Write(name.ToString());
                    }else{
                        string display=MonitorIdentity(app);
                        if(display==null)return null;
                        fields.Write(display);fields.Write(bounds.left);fields.Write(bounds.top);
                        fields.Write(bounds.right);fields.Write(bounds.bottom);
                    }
                    fields.Flush();
                    return BitConverter.ToString(sha.ComputeHash(bytes.ToArray())).Replace("-","").ToLowerInvariant();
                }
            }catch(Exception){return null;} // A manual pick may still be possible.
        }
        public bool CanStart(bool restoring){
            return Valid()&&(!restoring||(continuity!=null&&Identity()==continuity));
        }
    }
    static readonly Stopwatch clock=Stopwatch.StartNew();
    static readonly Dictionary<string,Item> offers=new Dictionary<string,Item>();
    sealed class Settings {
        public volatile int preset;
        public volatile bool border,strict;
        public volatile int actual=-1;
        // DuplicateOutput permits a single duplicator per process and
        // monitor. Hand it to the replacement while the old share is on
        // hold for review. Cancel releases it back to the previous share.
        public Item item;
        public Settings previous;
        public volatile Settings next;
        public bool duplicating;
        public bool Paused {
            get{var other=next;return other!=null&&!other.border;}
        }
        public void Link(Settings older){
            if(item.window||older.item.window||item.handle!=older.item.handle||
                item.continuity==null||item.continuity!=older.item.continuity)return;
            previous=older;older.next=this;
        }
        public void Unlink(){
            if(previous!=null)previous.next=null;
            if(next!=null)next.previous=null;
        }
        public bool Reserve(){
            return duplicating=!Paused&&(previous==null||!previous.duplicating);
        }
        public bool CanRestoreWgc(bool first,bool previousBorder){
            // Auto prefers an image over no image. With an explicit no-border
            // choice only restore WGC if it was already serving this source.
            return !strict||(!first&&previousBorder);
        }
    }
    static readonly Dictionary<string,Settings> live=new Dictionary<string,Settings>();
#if DESKTOP
    internal static bool Offered(string id){
        Item item;
        lock(offers)return offers.TryGetValue(id,out item)&&item.expires>clock.ElapsedMilliseconds;
    }
#endif
    static readonly Semaphore previews=new Semaphore(2,2);
    static byte[] Json(object value){return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(value));}
    static byte[] List(string mode){
        var items=new List<Item>();
        if(!Environment.Is64BitProcess)return Json(new {supported=false});
#if DESKTOP
        int ownPid;
        using(var self=Process.GetCurrentProcess())ownPid=self.Id;
#endif
#if TEST
        int only;
        if(!int.TryParse(Environment.GetEnvironmentVariable("FR_GALLERY_TEST_PID"),out only)||only<=0)return Json(new {supported=false});
#endif
        if(mode=="window")EnumWindows(delegate(IntPtr h,IntPtr param){
            try{
                int pid;
                uint thread=GetWindowThreadProcessId(h,out pid);
                if(thread==0||pid<=0)return true;
#if DESKTOP
                if(pid==ownPid)return true;
#endif
#if TEST
                if(pid!=only)return true;
#endif
                var i=new Item{handle=h,window=true,pid=pid,thread=thread};
                if((GetWindowLongW(h,-20)&0x80)!=0||!i.Valid()||!GetWindowRect(h,out i.bounds)||i.Width<60||i.Height<40)return true;
                var title=new StringBuilder(300);
                if(GetWindowTextW(h,title,title.Capacity)<=0)return true;
                i.title=title.ToString().Trim();
                if(i.title.Length==0||i.title.StartsWith("FrameRoom · Комнаты",StringComparison.Ordinal))return true;
                using(var p=Process.GetProcessById(pid))i.app=p.ProcessName;
                items.Add(i);
            }catch(Exception){}
            return items.Count<80;
        },IntPtr.Zero);
#if !TEST
        else if(mode=="monitor")EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,delegate(IntPtr h,IntPtr dc,IntPtr rect,IntPtr param){
            var mon=new Monitor{size=Marshal.SizeOf(typeof(Monitor))};
            if(GetMonitorInfoW(h,ref mon)){
                var i=new Item{handle=h,app=mon.device,bounds=mon.rect};
                if((mon.flags&1)!=0)items.Insert(0,i);else items.Add(i);
            }
            return true;
        },IntPtr.Zero);
#endif
        foreach(var i in items)i.continuity=i.Identity();
        var result=new List<object>();
        lock(offers){
            var now=clock.ElapsedMilliseconds;
            foreach(var pair in new List<KeyValuePair<string,Item>>(offers))
                if(pair.Value.expires<=now)offers.Remove(pair.Key);
            if(offers.Count+items.Count>640)offers.Clear();
            foreach(var i in items){
                i.expires=now+120000;offers[i.key]=i;
                result.Add(new {id=i.key,continuity=i.continuity,title=i.window?i.title:"Экран "+(result.Count+1),
                    app=i.window?i.app:result.Count==0?"Основной":"Дополнительный",width=i.Width,height=i.Height,
                    window=i.window?unchecked((uint)i.handle.ToInt64()).ToString():null});
            }
        }
        return Json(new {supported=true,items=result});
    }
    static byte[] Still(Item i){
        if(!previews.WaitOne(450))return null;
        try{
            if(!i.Valid()||i.Width<1||i.Height<1||(long)i.Width*i.Height>17000000)return null;
            using(var bmp=new Bitmap(i.Width,i.Height,PixelFormat.Format32bppRgb)){
                using(var g=Graphics.FromImage(bmp)){
                    if(i.window){
                        var dc=g.GetHdc();
                        try{if(!PrintWindow(i.handle,dc,2))return null;}
                        finally{g.ReleaseHdc(dc);}
                    }else g.CopyFromScreen(i.bounds.left,i.bounds.top,0,0,bmp.Size);
                }
                if(!i.Valid())return null;
                var k=Math.Min(360.0/i.Width,210.0/i.Height);
                using(var scaled=new Bitmap(bmp,Math.Max(1,(int)(i.Width*k)),Math.Max(1,(int)(i.Height*k))))
                using(var bytes=new MemoryStream()){
                    scaled.Save(bytes,ImageFormat.Jpeg);
                    return bytes.ToArray();
                }
            }
        }finally{previews.Release();}
    }

    static bool Compatibility(){
#if TEST
        if(Environment.GetEnvironmentVariable("FR_TEST_WIN10")=="1")return true;
#endif
        uint build=ProcessAudio.WindowsBuild();
        return build>=19045&&build<20348;
    }
    static bool Refused(int hr){
        return hr==unchecked((int)0x80070005)||hr==unchecked((int)0x887A002B)||hr==unchecked((int)0x887A0028);
    }
    static bool Retryable(int hr,bool window){
        // A repaint, display mode change or release of a previous duplicate
        // can race the next capture. Never retry access or session refusals.
        return hr==unchecked((int)0x80004005)||(!window&&(hr==unchecked((int)0x80070057)||
            hr==unchecked((int)0x887A0026)||hr==unchecked((int)0x887A0022)));
    }
    static void Send(Socket socket,NetworkStream stream,Item item,int preset,bool requestedBorder,bool strict,bool restoring,Func<bool> alive,
                     Func<IntPtr,int,int,bool,bool> shared){
        bool win10=Compatibility();
        var settings=new Settings{item=item,preset=preset,border=requestedBorder,strict=strict};
        lock(offers){
            if(live.Count>=2||live.ContainsKey(item.key)||item.expires<=clock.ElapsedMilliseconds||!offers.Remove(item.key))return;
            if(win10&&!item.window)foreach(var older in live.Values)settings.Link(older);
            live[item.key]=settings;
        }
        try {
            byte[] buffer=null;
            bool first=true,border=true;
            bool compat=false,switching=false;
            int failures=0;
#if DESKTOP
            // The authenticated capture owns the texture regardless of how
            // its NV12 frames reach the publisher (shared memory or HTTP).
            using(var preview=PreviewBridge.Attach(item.key)){
#endif
            Consume write=delegate(IntPtr pixels,int w,int h,ref int width,ref int height,ref int fps){
                try {
                    if(!alive()||socket.Poll(0,SelectMode.SelectRead))return 0;
                    int value=settings.preset;
                    height=value/100; width=height*16/9; fps=value%100;
                    if(pixels==IntPtr.Zero){
                        if(w==-1){border=h!=0;settings.actual=h;}
                        if(item.window?!item.SameWindow():!item.Valid())return 0;
                        if(win10&&(compat==settings.border||compat&&settings.Paused)){switching=true;return 0;}
#if DESKTOP
                        if(w==-2&&preview!=null)preview.CheckStatus();
#endif
                        return settings.border?1:2;
                    }
                    failures=0;
                    if(first){
                        if(!item.CanStart(restoring))return 0;
                        var headers=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nX-Frame-Border: "+(border?"required":"off")+"\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
                        stream.Write(headers,0,headers.Length);
                        first=false;
                    }
                    // In the desktop shell the authenticated request remains the
                    // lifetime/consent check. Only the pixels take a shorter path.
                    if(shared!=null){
                        if(!shared(pixels,w,h,border))return 0;
                    }else{
                        int count=w*h*3/2;
                        if(buffer==null||buffer.Length!=count+4)buffer=new byte[count+4];
                        buffer[0]=(byte)w;buffer[1]=(byte)(w>>8);
                        buffer[2]=(byte)h;buffer[3]=(byte)(h>>8);
                        Marshal.Copy(pixels,buffer,4,count);
                        stream.Write(buffer,0,buffer.Length);
                    }
#if DESKTOP
                    if(preview!=null)preview.Offer();
#endif
                    return 1;
                }catch(Exception){return 0;}
            };
            // Reopen only the same validated item when Windows 10 must change
            // backend. Keep the transport, sender, audio, and viewer session.
            do{
                switching=false;
                if(!alive()||socket.Poll(0,SelectMode.SelectRead))break;
                compat=win10&&!settings.border;
                if(compat&&!item.window){
                    lock(offers)switching=!settings.Reserve();
                    if(switching){Thread.Sleep(40);continue;}
                }
                int result;
                try{
                    if(!item.CanStart(first&&restoring||!item.window&&item.continuity!=null))break;
                    result=Native.Value(item.handle,(item.window?1:0)+(compat?2:0),write);
                }finally{
                    if(compat&&!item.window)lock(offers)settings.duplicating=false;
                }
                if(result<0&&compat&&alive()){
                    if(Refused(result))break;
                    if(settings.border||settings.Paused){switching=true;continue;}
                    if(Retryable(result,item.window)&&failures++<2){Thread.Sleep(75);switching=true;continue;}
                    if(!settings.CanRestoreWgc(first,border))break;
                    settings.border=true;
                    switching=true;
                }
            }while(switching);
            GC.KeepAlive(write);
#if DESKTOP
            }
#endif
        }finally{lock(offers){settings.Unlink();live.Remove(item.key);}}
    }
    internal static byte[] Request(Socket socket,NetworkStream stream,string path,string key,Func<bool> alive){
        var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
        try{
            if(path=="video-list"&&(key=="window"||key=="monitor"))return List(key);
            Func<IntPtr,int,int,bool,bool> shared=null;
#if DESKTOP
            if(path=="video-stream"&&key.EndsWith(".shared",StringComparison.Ordinal)){
                key=key.Substring(0,key.Length-7);
                shared=CaptureBridge.Writer(key.Split('.')[0]);
                if(shared==null)return null;
            }
#endif
            var fields=key.Split('.');
            bool restoring=path=="video-stream"&&fields.Length==4&&fields[3]=="resume";
            int value=0;
            if(path=="video-border"){
                if(key=="support")return Json(new {supported=Environment.Is64BitProcess&&ProcessAudio.WindowsBuild()>=19045,compatibility=Compatibility()});
                if(fields.Length!=2||(fields[1]!="on"&&fields[1]!="off"&&fields[1]!="strict"))return null;
                Settings settings;
                lock(offers)if(!live.TryGetValue(fields[0],out settings))return null;
                bool show=fields[1]=="on";
                settings.strict=fields[1]=="strict";
                if(show!=settings.border){
                    settings.actual=-1;
                    settings.border=show;
                    for(int i=0;i<65&&settings.actual<0&&alive();i++)Thread.Sleep(15);
                }
                return Json(new {actual=settings.actual});
            }
            if(path=="video-stream"||path=="video-quality"){
                bool withBorder=path=="video-stream"&&(fields.Length==3||restoring)&&(fields[2]=="on"||fields[2]=="off"||fields[2]=="strict");
                if((!withBorder&&fields.Length!=2)||!int.TryParse(fields[1],out value)||
                   !(value==72030||value==72060||value==108030||value==108060||value==144030||value==144060))return null;
                if(path=="video-quality"){
                    lock(offers){
                        if(!live.ContainsKey(fields[0]))return null;
                        live[fields[0]].preset=value;
                    }
                    return Json(true);
                }
            }
            Item item;
            lock(offers)if(!offers.TryGetValue(fields[0],out item)||item.expires<=clock.ElapsedMilliseconds)return null;
            if(path=="video-still")return Still(item);
            if(path=="video-stream")Send(socket,stream,item,value,fields.Length<3||fields[2]=="on",fields.Length>=3&&fields[2]=="strict",restoring,alive,shared);
            return null;
        }finally{if(old!=IntPtr.Zero)SetThreadDpiAwarenessContext(old);}
    }
}
