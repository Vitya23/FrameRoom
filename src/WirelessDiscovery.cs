// Resolve an existing Android wireless pairing. The discovery process is never
// used for "connect" or "pair". The panel receives addresses, not device IDs.
using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class WirelessDiscovery {
    static int searching;

    // Bounded reader for AOSP proto/adb_known_hosts.proto. Both levels use
    // length-delimited field 1. An unexpected format disables suggestions.
    static int FieldEnd(Stream data,long limit){
        if(data.Position>=limit||data.ReadByte()!=10)throw new InvalidDataException();
        int length=0;
        for(int shift=0;shift<=14;shift+=7){
            if(data.Position>=limit)throw new InvalidDataException();
            int b=data.ReadByte();
            if(b<0)throw new EndOfStreamException();
            length|=(b&127)<<shift;
            if(b<128){
                if(length<1||data.Position+length>limit)throw new InvalidDataException();
                return (int)data.Position+length;
            }
        }
        throw new InvalidDataException();
    }
    static HashSet<string> Known(){
        var ids=new HashSet<string>(StringComparer.Ordinal);
#if TEST
        string folder=Environment.GetEnvironmentVariable("FR_TEST_MEDIA");
        if(string.IsNullOrEmpty(folder))return ids;
#else
        string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".android");
#endif
        string file=Path.Combine(folder,"adb_known_hosts.pb");
        if(!File.Exists(file))return ids;
        using(var data=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read|FileShare.Delete))
        using(var reader=new BinaryReader(data)){
            if(data.Length>65536)throw new InvalidDataException();
            while(data.Position<data.Length){
                int end=FieldEnd(data,data.Length);
                if(FieldEnd(data,end)!=end||end-data.Position>255)throw new InvalidDataException();
                string id=Encoding.UTF8.GetString(reader.ReadBytes(end-(int)data.Position));
                if(data.Position!=end)throw new EndOfStreamException();
                ids.Add(id);
            }
        }
        return ids;
    }

    static string HintFile(){
#if TEST
        string folder=Environment.GetEnvironmentVariable("FR_TEST_MEDIA");
#else
        string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"FrameRoom","Android");
#endif
        return Path.Combine(folder,"last-phone.dpapi");
    }
    internal static void Remember(string ip){
        try{
            string file=HintFile();
            if(ip==null){File.Delete(file);return;}
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            byte[] data=Encoding.ASCII.GetBytes(ip);
#if !TEST
            data=ProtectedData.Protect(data,null,DataProtectionScope.CurrentUser);
#endif
            File.WriteAllBytes(file,data);
        }catch(Exception){ /* An unwritable profile must not block viewing. */ }
    }
    static string Saved(string local){
        try{
            string file=HintFile();
            if(!File.Exists(file)||new FileInfo(file).Length>4096)return null;
            byte[] data=File.ReadAllBytes(file);
#if !TEST
            data=ProtectedData.Unprotect(data,null,DataProtectionScope.CurrentUser);
#endif
            string ip=Encoding.ASCII.GetString(data);
            if(PhoneHost.Endpoint(local,ip+":5353"))return ip;
        }catch(Exception){}
        return null;
    }

    static void Services(string listing,string kind,Action<string,string> accept){
        foreach(string line in listing.Split('\n')){
            var parts=line.Split((char[])null,StringSplitOptions.RemoveEmptyEntries);
            if(parts.Length>=3&&parts[1].TrimEnd('.')==kind)accept(parts[0],parts[2]);
        }
    }

    // Both resolution paths use the same instance allowlist and LAN checks.
    // No service name is ever passed to adb as a command line argument.
    static string[] Resolve(string local,string hint,string kind,HashSet<string> allowed,Func<bool> alive,int milliseconds){
        var matches=new Dictionary<string,string>(StringComparer.Ordinal);
        Action<string,string> accept=(id,endpoint)=>{
            if(!allowed.Contains(id)||!PhoneHost.Endpoint(local,endpoint))return;
            string previous;
            if(matches.TryGetValue(id,out previous)&&previous!=endpoint)matches[id]=null;
            else matches[id]=endpoint;
        };
        AndroidDns dns=null;
        ScrcpyHost.Adb adb=null;
        var clock=Stopwatch.StartNew();
        try{
#if !TEST
            try{dns=new AndroidDns(local,kind,hint);}catch(SocketException){}
#endif
            long nextQuestion=0,nextList=350,first=-1;
            while(alive()&&clock.ElapsedMilliseconds<milliseconds){
                long now=clock.ElapsedMilliseconds;
                if(dns!=null){
                    if(now>=nextQuestion){dns.Query();nextQuestion=now+(now<2500?850:1800);}
                    dns.Drain(accept);
                }
                if(matches.Count>0){
                    if(first<0)first=now;
                    if(matches.Count==allowed.Count||now-first>=950)
                        return matches.Values.Where(s=>s!=null).Distinct().OrderBy(s=>s,StringComparer.Ordinal).ToArray();
                }
                if(now>=nextList){
                    try{
                        if(adb==null)adb=new ScrcpyHost.Adb(alive,false,true);
                        Services(adb.Run("mdns services",2000),kind,accept);
                        nextList=now+(now<2500?600:1100);
                    }catch(Exception){
                        if(dns==null)throw;
                        nextList=milliseconds;
                    }
                }
                Thread.Sleep(55);
            }
            return new string[0];
        }finally{
            if(dns!=null)dns.Dispose();
            if(adb!=null)adb.Dispose();
        }
    }
    static byte[] Reply(string status,string[] devices=null,bool saved=false,string phone=null){
        return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new {status,devices=devices??new string[0],saved,phone}));
    }
    internal static byte[] Find(string local,Func<bool> alive,string target=null){
        if(Interlocked.CompareExchange(ref searching,1,0)!=0)return Reply("busy");
        try{
            var paired=Known();
            if(paired.Count==0)return Reply("unpaired");
            string saved=Saved(local);
            var devices=Resolve(local,target??saved,AndroidDns.Connect,paired,alive,4900);
            if(!alive())return Reply("cancelled");
            if(target!=null){
                devices=devices.Where(s=>s.Split(':')[0]==target).ToArray();
                if(devices.Length==1){Remember(target);saved=Saved(local);}
            }
            return Reply(devices.Length>0?"found":"missing",devices,saved!=null);
        }catch(Exception){return Reply("failed");}
        finally{Interlocked.Exchange(ref searching,0);}
    }
    internal static byte[] PairQr(string local,string target,string name,string secret,Func<bool> alive){
        try{
            var allowed=new HashSet<string>(StringComparer.Ordinal){"studio-"+name};
            var matches=Resolve(local,target??Saved(local),AndroidDns.Pair,allowed,alive,90000);
            if(!alive())return Reply("cancelled");
            if(matches.Length!=1)return Reply("expired");
            var phone=matches[0].Split(':')[0];
            if(target!=null&&phone!=target)return Reply("failed");
            if(!ScrcpyHost.Pair(matches[0],secret,alive))return Reply("failed");
            Remember(phone);
            return Reply("paired",null,true,phone);
        }catch(Exception){return Reply("failed");}
    }
}
