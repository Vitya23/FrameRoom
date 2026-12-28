using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;

// Local adapter and route metadata only. An explicit VPN route can use
// interfaces without a default gateway. No remote reachability is assumed.
internal static class Interfaces {
    internal const int ResumePort=47863;
    internal static string Kind(IPAddress ip) {
        if(ip.Equals(IPAddress.Loopback))return "loopback";
        byte[] b=ip.GetAddressBytes();
        if(ip.AddressFamily==AddressFamily.InterNetworkV6) {
            if(ip.ScopeId!=0)return null;
            if((b[0]&0xfe)==0xfc)return "lan";
            // Only native global unicast. Exclude special assignments including
            // Teredo, benchmarking, both documentation ranges, 6to4 and 6bone.
            if((b[0]&0xe0)!=0x20||
               (b[0]==0x20&&b[1]==1&&(b[2]<2||(b[2]==0x0d&&b[3]==0xb8)))||
               (b[0]==0x20&&b[1]==2)||
               (b[0]==0x3f&&(b[1]==0xfe||(b[1]==0xff&&b[2]<0x10)))||
               ((b[8]&0xfd)==0&&b[9]==0&&b[10]==0x5e&&b[11]==0xfe))return null;
            return "public";
        }
        if(b[0]==0||b[0]>=224||b[0]==127||b[3]==255||(b[0]==169&&b[1]==254))return null;
        if(b[0]==10||(b[0]==100&&b[1]>=64&&b[1]<=127)||(b[0]==172&&b[1]>=16&&b[1]<=31)||
           (b[0]==192&&b[1]==168))return "lan";
        // Protocol assignments, TEST-NET, deprecated 6to4 relay and benchmarks.
        if((b[0]==192&&((b[1]==0&&(b[2]==0||b[2]==2))||(b[1]==88&&b[2]==99)))||
           (b[0]==198&&(b[1]==18||b[1]==19||(b[1]==51&&b[2]==100)))||
           (b[0]==203&&b[1]==0&&b[2]==113))return null;
        return "public";
    }
    internal static bool Parse(string raw,out IPAddress ip) {
        ip=null;
        if(String.IsNullOrEmpty(raw)||raw.Length>39||!Regex.IsMatch(raw,@"\A[0-9A-Fa-f:.]+\z")||
           !IPAddress.TryParse(raw,out ip)||Kind(ip)==null)return false;
        return ip.AddressFamily==AddressFamily.InterNetwork?raw==ip.ToString():raw.IndexOf('.')<0;
    }
    static string Adapter(NetworkInterfaceType type) {
        if(type==NetworkInterfaceType.Wireless80211)return "wifi";
        if(type==NetworkInterfaceType.Ethernet||type==NetworkInterfaceType.GigabitEthernet||
           type==NetworkInterfaceType.FastEthernetFx||type==NetworkInterfaceType.FastEthernetT)return "ethernet";
        return "other";
    }
    static bool Gateway(IPInterfaceProperties properties,AddressFamily family) {
        foreach(var entry in properties.GatewayAddresses){
            var ip=entry.Address;
            if(ip.AddressFamily!=family||IPAddress.IsLoopback(ip))continue;
            // IPv6 routers are normally identified by a link-local next hop.
            if(family==AddressFamily.InterNetworkV6){
                if(!ip.Equals(IPAddress.IPv6Any)&&!ip.IsIPv6Multicast)return true;
            }else{
                byte first=ip.GetAddressBytes()[0];
                if(first>0&&first<224)return true;
            }
        }
        return false;
    }
    internal static bool Tunnel(NetworkInterfaceType type){
        return type==NetworkInterfaceType.Tunnel||type==NetworkInterfaceType.Ppp;
    }
    [Flags]
    internal enum Modes {None=0,Lan=1,Mobile=2,Vpn=4}
    internal static Modes Available(string kind,NetworkInterfaceType type,bool gateway){
        if(kind=="lan")return Modes.Lan|Modes.Vpn;
        if(kind!="public")return Modes.None;
        if(type!=NetworkInterfaceType.Tunnel&&gateway)return Modes.Mobile|Modes.Vpn;
        return Modes.Vpn;
    }
    // A virtual adapter can report Ethernet or IF_TYPE_PROP_VIRTUAL (53).
    // Use the driver description, never a user-editable adapter name. An
    // unrecognised virtual switch alone does not imply a VPN.
    internal static bool Tunnel(NetworkInterfaceType type,string description){
        if(Tunnel(type))return true;
        var driver=description??"";
        return Regex.IsMatch(driver,@"wintun|wireguard|tun2socks|tap[-\s]windows|vpn",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant)||
            ((int)type==53&&driver.IndexOf("tunnel",StringComparison.OrdinalIgnoreCase)>=0);
    }

    // IP Helper, Windows SDK netioapi.h (x86/x64). These blittable structures
    // retain the full native size but only expose fields used below. No MAC,
    // GUID, gateway address, driver or route table is sent to the WebView.
    [StructLayout(LayoutKind.Explicit,Size=1352)]
    struct IfRow {
        [FieldOffset(8)] public uint Index;
        [FieldOffset(1152)] public byte Flags;
    }
    [StructLayout(LayoutKind.Explicit,Size=168)]
    struct IpRow {
        [FieldOffset(0)] public ushort Family;
        [FieldOffset(16)] public uint Index;
        [FieldOffset(148)] public uint Metric;
        [FieldOffset(156)] public byte Connected;
        [FieldOffset(166)] public byte DisableDefault;
    }
    [StructLayout(LayoutKind.Explicit,Size=104)]
    internal struct RouteRow {
        [FieldOffset(8)] public uint Index;
        [FieldOffset(12)] public ushort Family;
        [FieldOffset(40)] public byte Prefix;
        [FieldOffset(44)] public ushort NextFamily;
        [FieldOffset(48)] public uint Next4;
        [FieldOffset(52)] public ulong Next6High;
        [FieldOffset(60)] public ulong Next6Low;
        [FieldOffset(68)] public uint NextScope;
        [FieldOffset(76)] public uint Lifetime;
        [FieldOffset(84)] public uint Metric;
        [FieldOffset(92)] public byte Loopback;
    }
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] static extern uint GetIfEntry2(ref IfRow row);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] static extern uint GetIpInterfaceEntry(ref IpRow row);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] static extern uint GetIpForwardTable2(ushort family,out IntPtr table);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("iphlpapi.dll")] static extern void FreeMibTable(IntPtr table);
    // Verify the Windows-selected interface for an opt-in local dial. The
    // hardware flag alone is not enough on guest and emulated adapters.
    internal static bool LanDriver(NetworkInterfaceType type,string description,byte flags){
        // HardwareInterface is required. Only ConnectorPresent is optional.
        return (flags==1||flags==5)&&Adapter(type)!="other"&&!String.IsNullOrWhiteSpace(description)&&
            !Tunnel(type,description)&&!Regex.IsMatch(description,
                @"virtual|hyper[\s-]?v|vmware|vmxnet|vbox|virtio|qemu|xen|parallels|loopback|wi-?fi direct|tunnel|^(tap|tun)\b|tailscale|zerotier|hamachi",
                RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    }
    internal static bool PhysicalLan(NetworkInterface adapter,uint index){
        var row=new IfRow{Index=index};
        return GetIfEntry2(ref row)==0&&row.Index==index&&
            LanDriver(adapter.NetworkInterfaceType,adapter.Description,row.Flags);
    }
    static long RouteKey(ushort family,uint index){return ((long)family<<32)|index;}
    static Dictionary<long,uint> DefaultRoutes(){
        IntPtr table;
        if(GetIpForwardTable2(0,out table)!=0)return null;
        try{
            var result=new Dictionary<long,uint>();
            int count=Marshal.ReadInt32(table),size=Marshal.SizeOf(typeof(RouteRow));
            // Table[0] follows the aligned NumEntries field of MIB_IPFORWARD_TABLE2.
            for(int i=0;i<count;i++){
                var row=(RouteRow)Marshal.PtrToStructure(IntPtr.Add(table,checked(8+i*size)),typeof(RouteRow));
                if(row.Prefix!=0||row.Loopback!=0||row.Lifetime==0||row.NextFamily!=row.Family)continue;
                if(row.Family==(ushort)AddressFamily.InterNetwork?row.Next4==0:
                    row.Family!=(ushort)AddressFamily.InterNetworkV6||(row.Next6High|row.Next6Low)==0)continue;
                long key=RouteKey(row.Family,row.Index);
                uint previous;
                if(!result.TryGetValue(key,out previous)||previous>row.Metric)result[key]=row.Metric;
            }
            return result;
        }finally{FreeMibTable(table);}
    }
    sealed class PathInfo {
        internal bool Physical,HasGateway;
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
        internal byte Flags;
#endif
        internal long Metric=Int64.MaxValue;
        internal PathInfo(IPInterfaceProperties p,AddressFamily family,Dictionary<long,uint> routes){
            HasGateway=Gateway(p,family);
            try{
                int index=family==AddressFamily.InterNetwork?p.GetIPv4Properties().Index:p.GetIPv6Properties().Index;
                if(index<=0)return;
                if(routes==null)return;
                var hardware=new IfRow{Index=(uint)index};
                // HardwareInterface set, FilterInterface clear.
                Physical=GetIfEntry2(ref hardware)==0&&(hardware.Flags&3)==1;
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
                if(Physical)Flags=hardware.Flags;
#endif
                var row=new IpRow{Family=(ushort)family,Index=(uint)index};
                uint metric;
                HasGateway=routes.TryGetValue(RouteKey(row.Family,row.Index),out metric);
                if(!HasGateway||GetIpInterfaceEntry(ref row)!=0)return;
                HasGateway=row.Connected!=0&&row.DisableDefault==0;
                if(HasGateway)Metric=(long)metric+row.Metric;
            }catch(NetworkInformationException){}
            catch(EntryPointNotFoundException){}
        }
    }
    sealed class Candidate {
        internal IPAddress Ip;
        internal string Label,Kind,Network;
        internal int Adapter;
        internal bool IsTunnel,Temporary,Lan,Mobile;
        internal PathInfo Path;
        internal bool Physical {get{return Path.Physical&&Network!="other"&&!IsTunnel;}}
        internal bool V6 {get{return Ip.AddressFamily==AddressFamily.InterNetworkV6;}}
        internal bool BetterThan(Candidate current){
            if(!Physical||!Path.HasGateway||Path.Metric==Int64.MaxValue)return false;
            if(current==null||Path.Metric!=current.Path.Metric)return current==null||Path.Metric<current.Path.Metric;
            if(Mobile!=current.Mobile)return V6?Mobile:Lan;
            return !Temporary&&current.Temporary;
        }
        internal object Info(bool primary){
            return new {ip=Ip.ToString(),label=Label,kind=Kind,network=Network,
                lan=Lan,mobile=Mobile,vpn=true,tunnel=IsTunnel,
                preferred=Lan&&primary,family=V6?"ipv6":"ipv4",temporary=Temporary,
                adapter=Adapter,physical=Physical,gateway=Path.HasGateway,primary=primary};
        }
    }
    internal sealed class Snapshot {
        readonly HashSet<IPAddress> local=new HashSet<IPAddress>(), lanSet=new HashSet<IPAddress>(), mobileSet=new HashSet<IPAddress>(), broadcast=new HashSet<IPAddress>();
        readonly List<object> rows=new List<object>();
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
        // Local interface metadata only. This never opens a socket, tests
        // public reachability, or advertises a private physical address.
        readonly HashSet<IPAddress> resumePhysical=new HashSet<IPAddress>();
        readonly List<IPAddress> publicOffers=new List<IPAddress>(),tunnelOffers=new List<IPAddress>();
        string ResumeList(bool vpn){
            var result=new List<string>();
            var addresses=vpn?tunnelOffers:publicOffers;
            foreach(var ip in addresses){
                result.Add((vpn?"V,":"MV,")+ip+","+ResumePort);
                if(result.Count==5)break;
            }
            return String.Join(";",result);
        }
#endif
        string network="offline";
        internal Snapshot(){
            var candidates=new List<Candidate>();
            var ambiguous=new HashSet<IPAddress>();
            int ordinal=0;
            Dictionary<long,uint> routes=null;
            try{routes=DefaultRoutes();}
            catch(DllNotFoundException){}
            catch(EntryPointNotFoundException){}
            try{
                foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces()){
                    var type=adapter.NetworkInterfaceType;
                    if(adapter.OperationalStatus!=OperationalStatus.Up||type==NetworkInterfaceType.Loopback)continue;
                    try{
                        var properties=adapter.GetIPProperties();
                        bool tunnel=Tunnel(type,adapter.Description);
                        PathInfo v4Path=null,v6Path=null;
                        ordinal++;
                        foreach(var entry in properties.UnicastAddresses){
                            var ip=entry.Address;
                            string kind=Kind(ip);
                            if(kind==null||kind=="loopback"||
                               entry.DuplicateAddressDetectionState!=DuplicateAddressDetectionState.Preferred||
                               entry.AddressPreferredLifetime<=0||entry.AddressValidLifetime<=0)continue;
                            bool v6=ip.AddressFamily==AddressFamily.InterNetworkV6;
                            if(!v6&&entry.IPv4Mask!=null){
                                byte[] mask=entry.IPv4Mask.GetAddressBytes(),v=ip.GetAddressBytes();
                                if(mask[3]<254){
                                    for(int i=0;i<4;i++)v[i]=(byte)(v[i]|~mask[i]);
                                    var end=new IPAddress(v);
                                    broadcast.Add(end);
                                    if(ip.Equals(end))continue;
                                }
                            }
                            var path=v6?(v6Path??(v6Path=new PathInfo(properties,ip.AddressFamily,routes))):
                                (v4Path??(v4Path=new PathInfo(properties,ip.AddressFamily,routes)));
                            var modes=tunnel?Modes.Vpn:Available(kind,type,path.HasGateway);
                            if(modes==Modes.None)continue;
                            // Binding by address cannot choose which adapter owns
                            // an alias seen on two interfaces. Do not advertise it.
                            if(!local.Add(ip)){ambiguous.Add(ip);continue;}
                            if((modes&Modes.Mobile)!=0)mobileSet.Add(ip);
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
                            if(!tunnel&&(modes&Modes.Mobile)!=0&&LanDriver(type,adapter.Description,path.Flags))
                                resumePhysical.Add(ip);
#endif
                            if((modes&Modes.Lan)!=0)lanSet.Add(ip);
                            // Windows can mark privacy addresses as random, non-DNS suffixes.
                            bool temporary=v6&&(entry.IsTransient||(entry.SuffixOrigin==SuffixOrigin.Random&&!entry.IsDnsEligible));
                            candidates.Add(new Candidate{Ip=ip,Label=adapter.Name,Kind=kind,Network=Adapter(type),
                                Lan=lanSet.Contains(ip),Mobile=mobileSet.Contains(ip),IsTunnel=tunnel,Temporary=temporary,
                                Adapter=ordinal,Path=path});
                            if(network=="offline"||network=="other")network=Adapter(type);
                        }
                    }catch(NetworkInformationException){}
                }
            }catch(NetworkInformationException){}
            // Family-specific defaults only rank eligible candidates. Neither a
            // default route nor a global address proves inbound reachability.
            local.ExceptWith(ambiguous);
            mobileSet.ExceptWith(ambiguous);
            lanSet.ExceptWith(ambiguous);
            candidates.RemoveAll(c=>broadcast.Contains(c.Ip)||ambiguous.Contains(c.Ip));
            Candidate best4=null,best6=null;
            foreach(var c in candidates){
                if(c.V6){if(c.BetterThan(best6))best6=c;}
                else if(c.BetterThan(best4))best4=c;
            }
            if(best4!=null||best6!=null)network=(best4??best6).Network;
            candidates.Sort((a,b)=>Order(a).CompareTo(Order(b)));
            foreach(var c in candidates){
                rows.Add(c.Info(c==best4||c==best6));
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
                if(c.IsTunnel)tunnelOffers.Add(c.Ip);
                else if(resumePhysical.Contains(c.Ip))publicOffers.Add(c.Ip);
#endif
            }
            rows.Add(new {ip="127.0.0.1",label="Этот компьютер",kind="loopback",lan=true,mobile=false,vpn=false,
                tunnel=false,family="ipv4",temporary=false,adapter=0,physical=false,gateway=false,preferred=false,primary=false});
        }
        static int Order(Candidate c){return c.Lan?0:!c.Mobile?4:!c.V6?3:c.Temporary?2:1;}
        internal bool Lan(IPAddress ip){return lanSet.Contains(ip)&&!broadcast.Contains(ip);}
        internal bool Allows(IPAddress ip,bool listening){
            return !broadcast.Contains(ip)&&(!listening||local.Contains(ip));
        }
        internal bool Mobile(IPAddress ip){return mobileSet.Contains(ip)&&!broadcast.Contains(ip);}
        internal bool Vpn(IPAddress ip){return local.Contains(ip)&&!broadcast.Contains(ip);}
        internal object Info(){return new {type="init",platform="windows",addresses=rows,network=network};}
        internal object DesktopInfo(bool dialVpn,bool changed=false){
            return new {type=changed?"network":"init",platform="windows",addresses=rows,network=network,
#if FRAMEROOM_MESH_ONLY || FRAMEROOM_HYBRID
                resumeVersion=1,resumeList=ResumeList(dialVpn),
#endif
                canJoin=true,dialVpn=dialVpn,lanWithVpn=true,pathVersion=1,meetVersion=1};
        }
    }
    internal static bool AllowsMobile(IPAddress ip){
        return Kind(ip)=="public"&&new Snapshot().Mobile(ip);
    }
    internal static bool AllowsVpn(IPAddress ip){
        return !IPAddress.IsLoopback(ip)&&new Snapshot().Vpn(ip);
    }
    internal static bool Allows(IPAddress ip,bool listening){
        return ip.Equals(IPAddress.Loopback)||(Kind(ip)=="lan"&&new Snapshot().Allows(ip,listening));
    }
}

internal static class Protocol {
    internal const int Limit=32768;
    internal static bool Packet(string value) {
        if(String.IsNullOrEmpty(value)||value.Length>Limit)return false;
        foreach(char c in value)if(!(c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='-'||c=='_'))return false;
        return true;
    }
    internal static bool Equal(string a,string b) {
        if(a.Length!=b.Length)return false;
        int difference=0;
        for(int i=0;i<a.Length;i++)difference|=a[i]^b[i];
        return difference==0;
    }
    internal static string Hex(byte[] b){return BitConverter.ToString(b).Replace("-","").ToLowerInvariant();}
    internal static string Pin(X509Certificate cert) {
        using(var hash=SHA256.Create())return Hex(hash.ComputeHash(cert.GetRawCertData()));
    }
    internal static string Secret() {
        var b=new byte[32];
        using(var rng=RandomNumberGenerator.Create())rng.GetBytes(b);
        try{return Hex(b);}finally{Array.Clear(b,0,b.Length);}
    }
    internal static X509Certificate2 Certificate(){return Certificate(TimeSpan.FromDays(1));}
    internal static X509Certificate2 Certificate(TimeSpan lifetime) {
        using(var rsa=RSA.Create()){
            rsa.KeySize=2048;
            var req=new CertificateRequest("CN=FrameRoom-Mesh",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature|X509KeyUsageFlags.KeyEncipherment,true));
            req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection{new Oid("1.3.6.1.5.5.7.3.1")},false));
            var now=DateTimeOffset.UtcNow;
            using(var cert=req.CreateSelfSigned(now.AddMinutes(-5),now.Add(lifetime))){
                // .NET Framework Schannel needs a temporary user key container.
                // No certificate store installation and no PersistKeySet.
                var pfx=cert.Export(X509ContentType.Pfx);
                try{return new X509Certificate2(pfx,(string)null,X509KeyStorageFlags.UserKeySet);}
                finally{Array.Clear(pfx,0,pfx.Length);}
            }
        }
    }
    internal sealed class Invitation {
        internal IPAddress Address;
        internal int Port;
        internal string Pin,Secret;
        internal bool Mobile,Vpn;
        internal static Invitation Parse(string ticket) {
            var result=Decode(ticket);
            if(result==null)return null;
            if(result.Mobile&&!Interfaces.AllowsMobile(result.Address))return null;
            if(result.Vpn&&!Interfaces.AllowsVpn(result.Address))return null;
            if(!result.Mobile&&!result.Vpn&&Interfaces.Kind(result.Address)=="public")return null;
            return result;
        }
        // This ticket identifies a remote Android endpoint. The local listener
        // parser above must still require ownership of its mobile/VPN addresses.
        internal static Invitation ParseRemote(string ticket) {
            var result=Decode(ticket);
            if(result==null)return null;
#if FRAMEROOM_DIAL_TEST
            return result.Address.Equals(IPAddress.Loopback)?result:null;
#else
            string kind=Interfaces.Kind(result.Address);
            if(kind!="lan"&&kind!="public")return null;
            if(!result.Vpn&&(result.Mobile?"public":"lan")!=kind)return null;
            return result;
#endif
        }
        static Invitation Decode(string ticket){
            if(String.IsNullOrEmpty(ticket)||ticket.Length>190)return null;
            var f=ticket.Split('|');
            var result=new Invitation();
            if(f.Length!=5||(f[0]!="FRM1"&&f[0]!="FRM2"&&f[0]!="FRM3")||!Interfaces.Parse(f[1],out result.Address)||
               !Regex.IsMatch(f[2],@"\A[1-9][0-9]{0,4}\z")||
               !Int32.TryParse(f[2],NumberStyles.None,CultureInfo.InvariantCulture,out result.Port)||
               result.Port<1||result.Port>65535||!Regex.IsMatch(f[3],@"\A[0-9a-f]{64}\z")||
               !Regex.IsMatch(f[4],@"\A[0-9a-f]{64}\z"))return null;
            result.Mobile=f[0]=="FRM2";
            result.Vpn=f[0]=="FRM3";
            result.Pin=f[3];result.Secret=f[4];
            return result;
        }
    }
    // Every permitted record is an ASCII subset of UTF-8, terminated by one LF.
    // Keep unread bytes across records even when TLS combines OK and first data.
    internal sealed class Lines {
        readonly Stream input;
        readonly byte[] chunk=new byte[4096],line=new byte[Limit];
        int start,end;
        internal Lines(Stream stream){input=stream;}
        internal string Read(int limit){
            int n=0;
            for(;;){
                if(start==end){
                    start=0;end=input.Read(chunk,0,chunk.Length);
                    if(end==0)throw new EndOfStreamException();
                }
                byte b=chunk[start++];
                if(b==10)return Encoding.ASCII.GetString(line,0,n);
                if(b<33||b>126||n>=limit)throw new InvalidDataException();
                line[n++]=b;
            }
        }
    }
    internal static void Write(Stream stream,string record) {
        byte[] data=Encoding.ASCII.GetBytes(record+"\n");
        stream.Write(data,0,data.Length);
    }
}
