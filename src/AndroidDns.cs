// DNS-SD browse for one Android service type on a user-selected interface.
// The same PTR question can go to a previously supplied phone on its usual
// mDNS port even when a router does not forward multicast from Ethernet to Wi-Fi.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;

internal sealed class AndroidDns : IDisposable {
    internal const string Connect="_adb-tls-connect._tcp";
    internal const string Pair="_adb-tls-pairing._tcp";
    readonly string local,service,hint;
    readonly byte[] question;
    readonly UdpClient udp;
    internal AndroidDns(string localAddress,string kind,string address){
        local=localAddress;service=kind;hint=address;
        var ip=IPAddress.Parse(local);
        var data=new List<byte>(new byte[]{0,0,0,0,0,1,0,0,0,0,0,0});
        foreach(string part in (service+".local").Split('.')){
            data.Add((byte)part.Length);
            data.AddRange(Encoding.ASCII.GetBytes(part));
        }
        data.AddRange(new byte[]{0,0,12,0,1}); // PTR, IN, one-shot query
        question=data.ToArray();
        udp=new UdpClient(new IPEndPoint(ip,0));
        try{
            udp.Client.SetSocketOption(SocketOptionLevel.IP,SocketOptionName.MulticastInterface,ip.GetAddressBytes());
            udp.Client.SetSocketOption(SocketOptionLevel.IP,SocketOptionName.MulticastTimeToLive,1);
        }catch(SocketException){ /* Direct DNS-SD may still be available. */ }
    }
    void Ask(string ip){
        try{udp.Send(question,question.Length,new IPEndPoint(IPAddress.Parse(ip),5353));}
        catch(SocketException){}
    }
    internal void Query(){
        if(!string.IsNullOrEmpty(hint))Ask(hint);
        Ask("224.0.0.251");
    }

    static int U16(byte[] b,int p){
        if(p<0||p+2>b.Length)throw new InvalidDataException();
        return b[p]*256+b[p+1];
    }
    // Follow DNS name compression with strict packet and iteration bounds.
    static string Name(byte[] b,ref int index){
        int p=index,after=-1;
        var s=new StringBuilder();
        for(int step=0;step<64&&p<b.Length;step++){
            int n=b[p++];
            if(n==0){index=after<0?p:after;return s.ToString();}
            if((n&192)==192){
                if(p==b.Length)break;
                int dst=((n&63)<<8)|b[p++];
                if(dst<12||dst>=p-2)break;
                if(after<0)after=p;
                p=dst;continue;
            }
            if(n>63||p+n>b.Length||s.Length+n>253)break;
            if(s.Length!=0)s.Append('.');
            s.Append(Encoding.ASCII.GetString(b,p,n));p+=n;
        }
        throw new InvalidDataException();
    }
    internal static void Parse(byte[] b,string kind,string sender,Action<string,string> accept){
        if(b.Length<12||b.Length>9000||(b[2]&0xf8)!=128||(b[3]&15)!=0)return;
        int questions=U16(b,4),records=U16(b,6)+U16(b,8)+U16(b,10),offset=12;
        if(questions>32||records>160)return;
        string suffix="."+kind+".local";
        try{
            for(int i=0;i<questions;i++){Name(b,ref offset);offset+=4;}
            for(int i=0;i<records;i++){
                string owner=Name(b,ref offset);
                int type=U16(b,offset),cls=U16(b,offset+2)&32767;
                bool expired=U16(b,offset+4)==0&&U16(b,offset+6)==0;
                int size=U16(b,offset+8);offset+=10;
                if(offset+size>b.Length)return;
                if(type==33&&cls==1&&!expired&&size>=7&&owner.EndsWith(suffix,StringComparison.OrdinalIgnoreCase)){
                    string id=owner.Substring(0,owner.Length-suffix.Length);
                    int port=U16(b,offset+4);
                    // Use the phone that actually answered, never a target hostname
                    // or additional address from an untrusted advertisement.
                    if(id.Length>0&&id.Length<=63&&port>=1024&&port!=5555)
                        accept(id,sender+":"+port);
                }
                offset+=size;
            }
        }catch(InvalidDataException){}
    }
    internal void Drain(Action<string,string> accept){
        try{
            for(int packet=0;packet<24&&udp.Available>0;packet++){
                var src=new IPEndPoint(IPAddress.Any,0);
                var bytes=udp.Receive(ref src);
                if(src.Port!=5353||src.Address.ToString()==local)continue;
                Parse(bytes,service,src.Address.ToString(),accept);
            }
        }catch(SocketException){}
    }
    public void Dispose(){udp.Close();}
}
