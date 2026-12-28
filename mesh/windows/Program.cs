using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("FrameRoom Mesh")]
[assembly: AssemblyProduct("FrameRoom Mesh")]
[assembly: AssemblyDescription("Изолированная проверка прямого соединения")]
[assembly: AssemblyVersion("0.3.0.0")]

internal static class Program {
    [STAThread]
    static int Main(string[] args){
        if(args.Length==1&&args[0]=="--self-test")return Loopback.Test();
        if(args.Length!=0)return 2;
        var folder=Path.Combine(Path.GetTempPath(),"FrameRoom-Mesh-"+Guid.NewGuid().ToString("N"));
        try{
            Runtime.Bind();
            Directory.CreateDirectory(folder);
            Start(folder);
            return 0;
        }catch(Exception){
            MessageBox.Show("Не удалось открыть тест. Проверьте установку Microsoft Edge WebView2 Runtime x64.",
                "FrameRoom Mesh",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }finally{
            // The browser may still be releasing file handles after the form closes.
            for(int i=0;i<30&&Directory.Exists(folder);i++){
                try{Directory.Delete(folder,true);break;}
                catch(IOException){}
                catch(UnauthorizedAccessException){}
                Thread.Sleep(100);
            }
        }
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Start(string folder){
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using(var window=new MeshWindow(folder))Application.Run(window);
    }
}

internal static class Runtime {
    static readonly Dictionary<string,Assembly> managed=new Dictionary<string,Assembly>(StringComparer.Ordinal);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
    static extern IntPtr LoadLibraryExW(string file,IntPtr reserved,uint flags);
    static string Hash(Stream input){
        using(var sha=SHA256.Create())return Protocol.Hex(sha.ComputeHash(input));
    }
    internal static byte[] Read(string name){
        using(var source=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)){
            if(source==null)return null;
            using(var output=new MemoryStream()){
                source.CopyTo(output);
                return output.ToArray();
            }
        }
    }
    static void Load(string name){
        byte[] data=Read(name+".dll");
        var module=Assembly.Load(data);
        if(module.GetName().Name!=name)throw new InvalidDataException();
        managed.Add(module.FullName,module);
        // Avoid .NET Framework's implicit fallback to a loose SDK beside the EXE.
        var folder=AppDomain.CurrentDomain.BaseDirectory;
        foreach(var dir in new[]{folder,Path.Combine(folder,name)}){
            foreach(var ext in new[]{".dll",".exe"}){
                if(File.Exists(Path.Combine(dir,name+ext)))throw new InvalidDataException();
            }
        }
        if(Assembly.Load(module.FullName)!=module)throw new InvalidDataException();
    }
    internal static void Bind(){
        if(!Environment.Is64BitProcess)throw new PlatformNotSupportedException();
        AppDomain.CurrentDomain.AssemblyResolve+=delegate(object sender,ResolveEventArgs args){
            Assembly result;
            return managed.TryGetValue(args.Name,out result)?result:null;
        };
        Load("Microsoft.Web.WebView2.Core");
        Load("Microsoft.Web.WebView2.WinForms");
        // Only the pinned native loader is reusable between runs. No web data
        // or identity is placed here. Keep the verified file locked while loading.
        const string name="WebView2Loader.dll";
        byte[] bytes=Read(name);
        string digest=Hash(new MemoryStream(bytes));
        string folder=Path.Combine(Path.GetTempPath(),"FrameRoom-Mesh-runtime",digest);
        Directory.CreateDirectory(folder);
        string file=Path.Combine(folder,name);
        if(!File.Exists(file)){
            string tmp=Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp");
            using(var writer=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))writer.Write(bytes,0,bytes.Length);
            try{File.Move(tmp,file);}
            catch(IOException){if(!File.Exists(file))throw;File.Delete(tmp);}
        }
        using(var verify=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read)){
            if(verify.Length!=bytes.Length||Hash(verify)!=digest)throw new InvalidDataException();
            if(LoadLibraryExW(file,IntPtr.Zero,0x800)==IntPtr.Zero)throw new DllNotFoundException();
            ConfigureLoader(folder);
        }
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void ConfigureLoader(string folder){
        CoreWebView2Environment.SetLoaderDllFolderPath(folder);
        if(String.IsNullOrWhiteSpace(CoreWebView2Environment.GetAvailableBrowserVersionString()))throw new InvalidOperationException();
    }
}
