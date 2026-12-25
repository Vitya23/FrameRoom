// A single inbound TLS connection on the user's selected LAN interface.
// Only the local panel sees the invitation. No file server or remote desktop input.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;

internal static class AndroidHost {
    static X509Certificate2 Certificate(){
        using(var rsa=RSA.Create()){
            rsa.KeySize=2048;
            var request=new CertificateRequest("CN=FrameRoom",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature|X509KeyUsageFlags.KeyEncipherment,true));
            request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection{new Oid("1.3.6.1.5.5.7.3.1")},false));
            var now=DateTimeOffset.UtcNow;
            using(var temp=request.CreateSelfSigned(now.AddMinutes(-5),now.AddDays(1))){
                // Schannel on .NET Framework needs a key container. Don't install
                // the certificate or set PersistKeySet. Dispose after this session.
                var bytes=temp.Export(X509ContentType.Pfx);
                try{return new X509Certificate2(bytes,(string)null,X509KeyStorageFlags.UserKeySet);}
                finally{Array.Clear(bytes,0,bytes.Length);}
            }
        }
    }
    static void Read(Stream stream,byte[] buffer,int count){
        for(int pos=0;pos<count;){
            int n=stream.Read(buffer,pos,count-pos);
            if(n<=0)throw new EndOfStreamException();
            pos+=n;
        }
    }
    static bool Accept(Stream stream,byte[] secret){
        byte[] hello=new byte[20];
        Read(stream,hello,hello.Length);
        if(Encoding.ASCII.GetString(hello,0,4)!="FRD1")return false;
        int diff=0;
        for(int i=0;i<secret.Length;i++)diff|=hello[4+i]^secret[i];
        return diff==0;
    }
    static void Relay(SslStream tls,BinaryWriter panel,Func<bool> connected){
        var head=new byte[5];
        var data=new byte[65536];
        bool key=false;
        while(connected()){
            Read(tls,head,5);
            int count=(head[1]<<24)|(head[2]<<16)|(head[3]<<8)|head[4];
            byte tag=head[0];
            if(tag=='E'&&count==0)break;
            if(tag=='.'&&count==0){tls.WriteByte((byte)'.');panel.Write(tag);panel.Write(0);continue;}
            if(tag=='A'){
                if(count<=0||count>65536||(count&3)!=0)break;
            }else if(tag=='K'||tag=='V'){
                if(count<5||count>8388608||(!key&&tag=='V'))break;
                key=true;
            }else if(tag!='M'||count!=0)break;
            if(data.Length<count)data=new byte[count];
            Read(tls,data,count);
            panel.Write(tag);panel.Write(count);panel.Write(data,0,count);
        }
    }
    internal static void Receive(Stream output,string address,int height,int fps,Func<bool> connected){
        var listener=new TcpListener(IPAddress.Parse(address),0);
        var token=new byte[16];
        using(var random=RandomNumberGenerator.Create())random.GetBytes(token);
        using(var cert=Certificate())
        using(var hash=SHA256.Create())
        using(var panel=new BinaryWriter(output,Encoding.ASCII,true)){
            try{
                listener.ExclusiveAddressUse=true;
                listener.Start(2);
                string qr="FR1|"+address+"|"+((IPEndPoint)listener.LocalEndpoint).Port+"|"+
                    Convert.ToBase64String(hash.ComputeHash(cert.RawData))+"|"+Convert.ToBase64String(token);
                var payload=Encoding.ASCII.GetBytes(qr);
                panel.Write(Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n"+
                    "Cache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\n"+
                    "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"));
                panel.Write((byte)'Q');panel.Write(payload.Length);panel.Write(payload);
                var wait=Stopwatch.StartNew();
                int attempts=0;
                while(connected()&&wait.Elapsed.TotalSeconds<180&&attempts<12){
                    if(!listener.Pending()){Thread.Sleep(80);continue;}
                    attempts++;
                    using(var client=listener.AcceptTcpClient()){
                        var remote=((IPEndPoint)client.Client.RemoteEndPoint).Address.GetAddressBytes();
                        if(remote[0]!=10&&!(remote[0]==192&&remote[1]==168)&&!(remote[0]==172&&remote[1]>=16&&remote[1]<32))continue;
                        client.NoDelay=true;
                        client.ReceiveTimeout=client.SendTimeout=3500;
                        bool valid=false;
                        using(var watchdog=new Timer(delegate(object _){
                            try{if(!connected())client.Close();}catch{client.Close();}
                        },null,250,250))
                        using(var tls=new SslStream(client.GetStream(),false)){
                            try{
                                tls.AuthenticateAsServer(cert,false,SslProtocols.Tls12,false);
                                if(!Accept(tls,token)||!connected()||wait.Elapsed.TotalSeconds>=180)continue;
                                valid=true;listener.Stop();
                                tls.ReadTimeout=6500;
                                tls.Write(new byte[]{(byte)(height>>8),(byte)height,(byte)fps},0,3);
                                panel.Write((byte)'S');panel.Write(0);
                                Relay(tls,panel,connected);
                            }catch(AuthenticationException){}catch(IOException){}catch(SocketException){}
                            if(valid){panel.Write((byte)'E');panel.Write(0);return;}
                        }
                    }
                }
                if(connected()){panel.Write((byte)'T');panel.Write(0);}
            }finally{listener.Stop();Array.Clear(token,0,token.Length);}
        }
    }
}
