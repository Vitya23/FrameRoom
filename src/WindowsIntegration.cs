using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

// This identity belongs to our Win32 host and its shortcuts. It does not
// rename the processes of the shared Microsoft WebView2 Runtime.
internal static class WindowsIntegration {
    internal const string AppId="FrameRoom.Desktop";
    internal const string Running=@"Local\FrameRoom.Desktop.Running";
    const string Uninstall=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\"+AppId+"_is1";

    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("shell32.dll")]
    static extern int SHGetPropertyStoreForWindow(IntPtr hwnd,ref Guid iid,
        [MarshalAs(UnmanagedType.Interface)]out IPropertyStore store);

    [StructLayout(LayoutKind.Sequential,Pack=4)]
    struct PropertyKey { internal Guid format; internal uint id; }
    [StructLayout(LayoutKind.Explicit,Size=24)]
    struct PropVariant {
        [FieldOffset(0)] internal ushort type;
        [FieldOffset(8)] internal IntPtr text;
    }
    [ComImport,Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        void GetCount(out uint count);
        void GetAt(uint index,out PropertyKey key);
        void GetValue(ref PropertyKey key,out PropVariant value);
        void SetValue(ref PropertyKey key,ref PropVariant value);
        void Commit();
    }

    internal static void IdentifyProcess(){
        SetCurrentProcessExplicitAppUserModelID(AppId);
    }
    // SetProp on its own is only our private activation marker. Explorer
    // reads System.AppUserModel.ID from the window's property store.
    internal static void IdentifyWindow(IntPtr hwnd,bool attach){
        var iid=typeof(IPropertyStore).GUID;
        IPropertyStore store;
        if(SHGetPropertyStoreForWindow(hwnd,ref iid,out store)<0)return;
        var key=new PropertyKey{format=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),id=5};
        var value=new PropVariant(); // VT_EMPTY clears the property at WM_DESTROY.
        try{
            if(attach){
                value.type=(ushort)VarEnum.VT_LPWSTR;
                value.text=Marshal.StringToCoTaskMemUni(AppId);
            }
            store.SetValue(ref key,ref value);
        }catch(COMException){} // The process ID still applies without a window override.
        finally{
            Marshal.FreeCoTaskMem(value.text);
            Marshal.ReleaseComObject(store);
        }
    }

    // An in-app update replaces just FrameRoom.exe. Never create registration
    // from an EXE launch or change another copy's entry from a portable run.
    internal static void RefreshInstalledVersion(){
        try{
            using(var key=Registry.CurrentUser.OpenSubKey(Uninstall,false)){
                if(key==null||!OwnsEntry(key,Application.ExecutablePath)||
                    key.GetValue("DisplayVersion") as string==Updates.Current)return;
            }
            using(var key=Registry.CurrentUser.OpenSubKey(Uninstall,true)){
                if(key!=null&&OwnsEntry(key,Application.ExecutablePath))
                    key.SetValue("DisplayVersion",Updates.Current,RegistryValueKind.String);
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}catch(System.Security.SecurityException){}
    }
    static bool OwnsEntry(RegistryKey key,string executable){
        string path=key.GetValue("InstallLocation") as string;
        return !String.IsNullOrWhiteSpace(path)&&
            String.Equals(path.TrimEnd('\\')+@"\FrameRoom.exe",executable,StringComparison.OrdinalIgnoreCase);
    }

    // The installer owns this one current-user link and the Start menu
    // template. Never create a registration for a portable or displaced copy.
    [ComImport,Guid("00021401-0000-0000-C000-000000000046")]
    class ShellLink {}
    [ComImport,Guid("000214F9-0000-0000-C000-000000000046"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLink {
        void GetPath([Out,MarshalAs(UnmanagedType.LPWStr)]StringBuilder path,int length,IntPtr data,uint flags);
        void GetIDList(out IntPtr id);void SetIDList(IntPtr id);
        void GetDescription([Out,MarshalAs(UnmanagedType.LPWStr)]StringBuilder value,int length);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)]string value);
        void GetWorkingDirectory([Out,MarshalAs(UnmanagedType.LPWStr)]StringBuilder value,int length);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)]string value);
        void GetArguments([Out,MarshalAs(UnmanagedType.LPWStr)]StringBuilder value,int length);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)]string value);
    }
    internal static string StartupMode(string requested){
        IShellLink link=null;
        try{
            string exe=Application.ExecutablePath;
            using(var registration=Registry.CurrentUser.OpenSubKey(Uninstall,false))
                if(registration==null||!OwnsEntry(registration,exe))return "portable";
            string folder=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            string programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if(!Directory.Exists(folder)||!Directory.Exists(programs))return "unavailable";
            const string name="FrameRoom.lnk";
            string path=Path.Combine(folder,name);
            bool exists=File.Exists(path);
            if(!exists&&(requested==null||requested=="manual"))return "manual";
            string source=exists?path:Path.Combine(programs,name);
            if(!File.Exists(source)||(File.GetAttributes(source)&FileAttributes.ReparsePoint)!=0)return "unavailable";
            link=(IShellLink)new ShellLink();
            var file=(System.Runtime.InteropServices.ComTypes.IPersistFile)link;
            file.Load(source,0);
            var target=new StringBuilder(32768);link.GetPath(target,target.Capacity,IntPtr.Zero,4);
            if(!String.Equals(target.ToString(),exe,StringComparison.OrdinalIgnoreCase))return "unavailable";
            var arguments=new StringBuilder(512);link.GetArguments(arguments,arguments.Capacity);
            string args=arguments.ToString();
            string mode=args=="--tray"?"tray":args=="--tray-idle"?"idle":args=="--startup"||args==""?"window":null;
            if(mode==null||!exists&&args!="")return "unavailable";
            if(requested==null)return mode;
            if(requested=="manual")File.Delete(path);
            else if(requested=="window"||requested=="tray"||requested=="idle"){
                // A copy of the installer shortcut preserves the AppUserModelID.
                link.SetArguments(requested=="window"?"--startup":requested=="tray"?"--tray":"--tray-idle");
                if(!exists&&File.Exists(path))return "unavailable";
                file.Save(path,true);
            }else return "unavailable";
            return requested;
        }catch(Exception){return "unavailable";}
        finally{if(link!=null)Marshal.ReleaseComObject(link);}
    }
}
