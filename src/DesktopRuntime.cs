// Portable x64 desktop runtime. No browser SDK or codec files need to sit
// beside the executable. Native modules are extracted and verified on demand.
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Web.WebView2.Core;

internal static class DesktopRuntime {
    const uint System32Only=0x800;
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
    static extern IntPtr LoadLibraryExW(string path,IntPtr reserved,uint flags);
    static readonly Dictionary<string,Assembly> embedded=new Dictionary<string,Assembly>(StringComparer.Ordinal);
    static Assembly Resolve(object sender,ResolveEventArgs e){
        Assembly module;
        return embedded.TryGetValue(e.Name,out module)?module:null;
    }
    static string Digest(Stream source){
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(source)).Replace("-","");
    }
    static FileStream Verify(string path,int length,string hash){
        var held=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        try{
            if(held.Length!=length||Digest(held)!=hash)throw new InvalidDataException();
            return held;
        }catch{held.Dispose();throw;}
    }
    static void Bind(string name){
        byte[] data=Updates.Resource(name+".dll");
        string hash=Digest(new MemoryStream(data));
        Assembly sdk=Assembly.Load(data);
        if(sdk.GetName().Name!=name)throw new InvalidDataException();
        embedded.Add(sdk.FullName,sdk);
        // Framework probes adjacent assemblies before AssemblyResolve. Old
        // previews shipped loose files. Allow them only if byte-identical,
        // holding them read-only until the exact SDK reference is bound.
        var held=new List<FileStream>();
        try{
            string root=AppDomain.CurrentDomain.BaseDirectory;
            foreach(string dir in new[]{root,Path.Combine(root,name)}){
                foreach(string ext in new[]{".dll",".exe"}){
                    string path=Path.Combine(dir,name+ext);
                    if(File.Exists(path))held.Add(Verify(path,data.Length,hash));
                }
            }
            Assembly actual=Assembly.Load(sdk.FullName);
            if(actual!=sdk){
                using(Verify(actual.Location,data.Length,hash)){}
            }
        }finally{foreach(var stream in held)stream.Dispose();}
    }
    // Do not let the JIT resolve any SDK type until both embedded references
    // are registered. Check the installed runtime before acknowledging updates.
    internal static void Initialize(){
        if(!Environment.Is64BitProcess)throw new PlatformNotSupportedException();
        AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
        Bind("Microsoft.Web.WebView2.Core");
        Bind("Microsoft.Web.WebView2.WinForms");
        LoadNative("WebView2Loader.dll",CheckBrowser);
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void CheckBrowser(string folder){
        CoreWebView2Environment.SetLoaderDllFolderPath(folder);
        if(String.IsNullOrWhiteSpace(CoreWebView2Environment.GetAvailableBrowserVersionString()))
            throw new InvalidOperationException();
    }
    internal static IntPtr LoadEncoder(){return LoadNative("Hevc.dll",null);}
    internal static IntPtr LoadPlayer(){return LoadNative("Player.dll",null);}
    static IntPtr LoadNative(string name,Action<string> configure){
        byte[] data=Updates.Resource(name);
        string hash=Digest(new MemoryStream(data));
        string root=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if(!Path.IsPathRooted(root))throw new DirectoryNotFoundException();
        string dir=Path.Combine(root,"FrameRoom","runtime",hash);
        Directory.CreateDirectory(dir);
        string file=Path.Combine(dir,name);
        if(!File.Exists(file)){
            string temp=Path.Combine(dir,Guid.NewGuid().ToString("N")+".tmp");
            using(var writer=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                writer.Write(data,0,data.Length);
            try{File.Move(temp,file);}
            catch(IOException){if(!File.Exists(file))throw;File.Delete(temp);}
        }
        using(Verify(file,data.Length,hash)){
            IntPtr module=LoadLibraryExW(file,IntPtr.Zero,System32Only);
            if(module==IntPtr.Zero)throw new DllNotFoundException();
            if(configure!=null)configure(dir);
            return module;
        }
    }
}
