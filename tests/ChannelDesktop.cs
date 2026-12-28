using System;
using System.IO;

internal static class ChannelDesktop {
    static void Check(bool value){
        if(!value)throw new Exception("Unexpected channel download result.");
    }
    static void Reject(Action action){
        try{action();}catch(IOException){return;}
        throw new Exception("Unexpectedly accepted operation.");
    }
    static void Main(string[] args){
        string dir=Path.GetDirectoryName(args[0]),file=Path.Combine(dir,"проверка.bin");
        File.WriteAllText(args[0],ChannelDownload.Startup("http://127.0.0.1:57861/test/","test"));
        Check(ChannelDownload.Suggest("CON.ini")=="download.bin");
        Check(ChannelDownload.Suggest("NUL .txt")=="download.bin");
        Check(ChannelDownload.Suggest(@"..\..\foo:bar").IndexOfAny(new[]{'\\',':'})<0);
        Check(ChannelDownload.Suggest("кино\u202egpj.exe")=="кино_gpj.exe");
        Reject(()=>new ChannelDownload.Output(file,0));
        Reject(()=>new ChannelDownload.Output(file,8589934593L));
        Reject(()=>new ChannelDownload.Output(file+":stream",1));
        using(var sink=new ChannelDownload.Output(file,8589934592L)){
            Reject(()=>sink.Write(new byte[12289]).GetAwaiter().GetResult());
            sink.Write(new byte[12288]).GetAwaiter().GetResult();
            Reject(()=>sink.Complete());
        }
        Check(!File.Exists(file)&&Directory.GetFiles(dir,"*.partial").Length==0);
        using(var sink=new ChannelDownload.Output(file,1)){
            Reject(()=>sink.Write(new byte[2]).GetAwaiter().GetResult());
            sink.Write(new byte[]{1}).GetAwaiter().GetResult();
            File.WriteAllText(file,"preserve");
            Reject(()=>sink.Complete());
        }
        Reject(()=>new ChannelDownload.Output(file,1));
        Check(File.ReadAllText(file)=="preserve");
        File.Delete(file);
        using(var sink=new ChannelDownload.Output(file,12289)){
            sink.Write(new byte[12288]).GetAwaiter().GetResult();
            sink.Write(new byte[]{42}).GetAwaiter().GetResult();
            Check(!File.Exists(file));
            sink.Complete();
        }
        var bytes=File.ReadAllBytes(file);
        Check(bytes.Length==12289&&bytes[12288]==42&&Directory.GetFiles(dir,"*.partial").Length==0);
        Console.WriteLine("PASS native channel sink, size limits, cancellation, race and existing destination");
    }
}
