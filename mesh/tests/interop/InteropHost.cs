using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;

internal sealed class InteropHost {
    const int Count=80;
    readonly BlockingCollection<Func<object>> events=new BlockingCollection<Func<object>>();
    Mesh host;
    string sid;
    string stage="startup";

    static void Check(bool result){
        if(!result)throw new InvalidOperationException();
    }
    static string Field(object value,string name){
        return (string)value.GetType().GetProperty(name).GetValue(value,null);
    }
    object Next(string expected){
        var elapsed=Stopwatch.StartNew();
        while(elapsed.ElapsedMilliseconds<12000){
            Func<object> deliver;
            if(!events.TryTake(out deliver,200))continue;
            object message=deliver();
            if(message==null)continue;
            Check(Field(message,"sid")==sid&&Field(message,"type")==expected);
            return message;
        }
        throw new TimeoutException();
    }
    static string Packet(string source,int number){
        byte[] bytes;
        if(number==Count-1){
            bytes=new byte[24576];
            for(int i=0;i<bytes.Length;i++)bytes[i]=0xff;
            bytes[0]=0xfb;
        }else{
            string value="Пакет "+source+" "+number.ToString(CultureInfo.InvariantCulture)+" 🟣";
            bytes=Encoding.UTF8.GetBytes(value);
        }
        string encoded=Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
        if(number==Count-1)Check(encoded.Length==32768);
        return encoded;
    }
    void Send(string value){
        host.Command(new Dictionary<string,object>{{"op","send"},{"sid",sid},{"data",value}});
    }
    void Round(int index,Stream pipe){
        stage="creating loopback listener";
        sid="facc524"+index.ToString(CultureInfo.InvariantCulture);
        bool vpn=index==5||index==6,cell=index==3||index==4;
        host.Command(new Dictionary<string,object>{{"op","listen"},{"sid",sid},{"ip",index==4||index==6?"::1":"127.0.0.1"},{"mobile",cell},{"vpn",vpn}});
        string ticket=Field(Next("ticket"),"ticket");
        var parsed=Protocol.Invitation.Parse(ticket);
        Check(parsed!=null&&IPAddress.IsLoopback(parsed.Address)&&parsed.Mobile==cell&&parsed.Vpn==vpn);
        var bytes=Encoding.ASCII.GetBytes(ticket+"\n");
        try{pipe.Write(bytes,0,bytes.Length);pipe.Flush();}
        finally{Array.Clear(bytes,0,bytes.Length);}

        if(index>=3){
            stage=vpn?"VPN incoming connection":"mobile incoming connection";
            Next("incoming");
            stage=vpn?"VPN handshake":"mobile handshake";
            Next("secure");
        }
        stage="waiting for an authenticated connection";
        Check(Field(Next("open"),"peerIp")==parsed.Address.ToString());
        stage="ordered bidirectional records";
        for(int i=0;i<Count;i++)Send(Packet("windows",i));
        for(int i=0;i<Count;i++)Check(Field(Next("data"),"data")==Packet("android",i));
        Check(Field(Next("data"),"data")=="b2s");
        Send("b2s");
        stage="invalid record and shutdown";
        if(index==1){
            string end=Field(Next("closed"),"reason");
            Check(end=="closed"||end=="io");
        }else{
            Check(Field(Next("data"),"data")=="ZG9uZQ");
            Send("invalid=");
            Check(Field(Next("closed"),"reason")=="invalid");
        }
    }

    // Check the OS loopback separately so a blocked ::1 can never look like
    // a successful FRM2 connection or be confused with a transport regression.
    static bool LocalIPv6(){
        var listener=new TcpListener(IPAddress.IPv6Loopback,0);
        try{
            listener.Server.DualMode=false;
            listener.Start(1);
            using(var client=new TcpClient(AddressFamily.InterNetworkV6)){
                client.Connect(IPAddress.IPv6Loopback,((IPEndPoint)listener.LocalEndpoint).Port);
                using(var peer=listener.AcceptTcpClient())return true;
            }
        }catch(SocketException failure){
            if(failure.SocketErrorCode!=SocketError.AccessDenied)throw;
            Console.WriteLine("SKIP  IPv6 loopback TCP denied by OS (10013). No IPv6 connection verified.");
            return false;
        }finally{listener.Stop();}
    }
    int Run(string java){
        bool ipv6=LocalIPv6();
        var config=new ProcessStartInfo(java,"-cp . app.frameroom.mesh.InteropClient"){
            WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,
            UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
        };
        foreach(string variable in new[]{"JAVA_TOOL_OPTIONS","JDK_JAVA_OPTIONS","_JAVA_OPTIONS"})
            config.EnvironmentVariables.Remove(variable);
        using(host=new Mesh(callback=>events.Add(callback)))
        using(Process child=Process.Start(config)){
            // Neither diagnostic stream is forwarded. Only the child's stage code can escape.
            child.OutputDataReceived+=delegate{};
            child.ErrorDataReceived+=delegate{};
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            try{
                Round(1,child.StandardInput.BaseStream);
                Round(2,child.StandardInput.BaseStream);
                Round(3,child.StandardInput.BaseStream);
                Round(5,child.StandardInput.BaseStream);
                if(ipv6){
                    Round(4,child.StandardInput.BaseStream);
                    Round(6,child.StandardInput.BaseStream);
                }
                else child.StandardInput.Close();
                stage="client exit";
                Check(child.WaitForExit(6000)&&child.ExitCode==0);
            }catch(Exception){
                Console.Error.WriteLine("Mesh interop failed during "+stage+".");
                if(child.HasExited)Console.Error.WriteLine("JVM stage or exit status: "+child.ExitCode);
                return 1;
            }finally{
                if(!child.HasExited){child.Kill();child.WaitForExit(3000);}
            }
        }
        Console.WriteLine("PASS  TLS 1.2 on IPv4 loopback, wrong pin and wrong invitation token rejected.");
        Console.WriteLine("PASS  LAN, FRM2 and FRM3 on IPv4, 80 ordered records per direction, 32768-byte boundary.");
        if(ipv6)Console.WriteLine("PASS  FRM2 and FRM3 TLS on IPv6 loopback, 80 ordered records per direction.");
        Console.WriteLine("PASS  Java rejects oversized output, Windows rejects invalid alphabet.");
        return 0;
    }
    static int Main(string[] args){
        try{
            Check(args.Length==1);
            return new InteropHost().Run(args[0]);
        }catch(Exception){
            Console.Error.WriteLine("Mesh interop test could not start or finish.");
            return 1;
        }
    }
}
