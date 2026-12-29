using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Reflection;
using System.Diagnostics;
using System.Threading;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Globalization;
using System.Text.RegularExpressions;

internal static class Updates {
    const string Repository = "Vitya23/FrameRoom";
    const string Asset = "FrameRoom.exe";
    const string Api = "https://api.github.com/repos/" + Repository + "/releases/latest";
    const string Downloads = "https://github.com/" + Repository + "/releases/download/";
    const int MaxSize = 32 * 1024 * 1024;
    internal static readonly string Current = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    static readonly object Gate = new object();
    static Release offered;
    // One verified download, held only for the lifetime of this host.
    // No temporary executable, restart or persistent update job during playback.
    sealed class Prepared {
        internal string Tag, Digest;
        internal byte[] Bytes, Signature;
    }
    static Prepared pending;
    // One local hand-off only. Never persist room or source details on disk.
    internal const int MaxResumeSize = 65536;
    static byte[] outgoingState, incomingState;
    static readonly Stopwatch ResumeClock = new Stopwatch();
    static string backupToken;
    static Process replacement;

    public class Release {
        public string tag_name {get;set;}
        public string body {get;set;}
        public bool? draft {get;set;}
        public bool? prerelease {get;set;}
        public Item[] assets {get;set;}
    }
    public class Item {
        public string name {get;set;}
        public string state {get;set;}
        public long size {get;set;}
        public string digest {get;set;}
    }
    static Item Find(Release release, string name) {
        Item found = null;
        foreach (var item in release.assets) {
            if (item == null || item.name != name) continue;
            if (found != null || item.state != "uploaded" || item.size < 1 || item.size > MaxSize)
                throw new InvalidDataException();
            found = item;
        }
        if (found == null) throw new InvalidDataException();
        return found;
    }

    internal static byte[] Resource(string key) {
        using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream(key))
        using (var data = new MemoryStream()) {
            if (file == null) throw new FileNotFoundException(key);
            file.CopyTo(data);
            return data.ToArray();
        }
    }

    static byte[] Download(string address, int limit) {
        return ReadDownload(address, limit, false);
    }
    sealed class Transfer {
        internal string Version;
        internal int Total;
        internal volatile int Received;
    }
    static volatile Transfer activeDownload;
    static byte[] ReadDownload(string address, int limit, bool background, Transfer transfer=null) {
#if TEST
        return TestFeed.Read(address, limit);
#else
        // Only the fixed GitHub endpoint and its HTTPS asset CDN are allowed.
        var url = new Uri(address);
        for (int i = 0; i < 5; ++i) {
            if (url.Scheme != "https" || !url.IsDefaultPort || url.UserInfo.Length != 0 ||
                (url.Host != "api.github.com" && url.Host != "github.com" &&
                 url.Host != "release-assets.githubusercontent.com" && url.Host != "objects.githubusercontent.com"))
                throw new InvalidDataException();
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.UserAgent = "FrameRoom/" + Current;
            req.AllowAutoRedirect = false;
            req.Accept = address == Api ? "application/vnd.github+json" : "application/octet-stream";
            req.Timeout = 15000;
            req.ReadWriteTimeout = 20000;
            using (var res = (HttpWebResponse)req.GetResponse()) {
                if ((int)res.StatusCode >= 300 && (int)res.StatusCode < 400) {
                    url = new Uri(url, res.Headers["Location"]);
                    continue;
                }
                if (res.StatusCode != HttpStatusCode.OK || res.ContentLength > limit) throw new InvalidDataException();
                using (var stream = res.GetResponseStream())
                using (var buf = new MemoryStream(background ? limit : 0)) {
                    var pace = background ? Stopwatch.StartNew() : null;
                    byte[] temp = new byte[32768];
                    int n;
                    while ((n = stream.Read(temp, 0, temp.Length)) > 0) {
                        if (buf.Length + n > limit) throw new InvalidDataException();
                        buf.Write(temp, 0, n);
                    if(transfer!=null)transfer.Received=(int)buf.Length;
                        // Pace only the background EXE request at ~4 Mbit/s.
                        // Its worker is independent of the media connections.
                        if (background) {
                            int delay = (int)(buf.Length / 500 - pace.ElapsedMilliseconds);
                            if (delay > 0) Thread.Sleep(delay);
                        }
                    }
                    if (background && buf.Length == limit) return buf.GetBuffer();
                    return buf.ToArray();
                }
            }
        }
        throw new InvalidDataException();
#endif
    }

    // Display the PC changelog as plain text, without the download links
    // or the Android setup guide. The installed copy also works offline.
    static string Notes(string text) {
        text = (text ?? "").Replace("\r", "");
        int end = text.IndexOf("\n## Загрузка и установка", StringComparison.Ordinal);
        if (end >= 0) text = text.Substring(0, end);
        text = Regex.Replace(text, @"(?m)^#{1,3} ", "").Replace("**", "").Trim();
        return text.Length <= 12000 ? text : text.Substring(0, 11999) + "…";
    }
    static string InstalledNotes() {
        using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("release.md")) {
            if (file == null) return "";
            using (var reader = new StreamReader(file, Encoding.UTF8))
                return Notes(reader.ReadToEnd());
        }
    }

    static object Check() {
        var data = Encoding.UTF8.GetString(Download(Api, 1024 * 1024));
        var r = new JavaScriptSerializer().Deserialize<Release>(data);
        if (r == null || r.draft != false || r.prerelease != false || r.tag_name == null ||
            !Regex.IsMatch(r.tag_name, @"\Av(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}\z"))
            throw new InvalidDataException();
        var newer = new Version(r.tag_name.Substring(1)) > new Version(Current);
        if (newer) {
            if (r.assets == null || Find(r, Asset + ".sig").size != 384) throw new InvalidDataException();
            var asset = Find(r, Asset);
            if (asset.digest == null || !Regex.IsMatch(asset.digest, @"\Asha256:[0-9a-f]{64}\z"))
                throw new InvalidDataException();
        }
        offered = newer ? r : null;
        if (pending != null && (offered == null || pending.Tag != offered.tag_name ||
            pending.Digest != Find(offered, Asset).digest)) pending = null;
        return new {current = Current, latest = r.tag_name.Substring(1), available = newer,
            notes = Notes(r.body)};
    }

    internal static void Verify(string tag, Item asset, byte[] bytes, byte[] signature) {
        string digest;
        using (var hash = SHA256.Create())
            digest = BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        if (bytes.Length != asset.size || "sha256:" + digest != asset.digest) throw new InvalidDataException();
        var payload = Encoding.UTF8.GetBytes(Repository + "\n" + tag + "\n" + Asset + "\n" + digest + "\n");
        using (var rsa = new RSACryptoServiceProvider(new CspParameters(24))) {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(Encoding.UTF8.GetString(Resource("public.xml")));
            if (!rsa.VerifyData(payload, "SHA256", signature)) throw new InvalidDataException();
        }
    }

    static string Self { get { return Assembly.GetExecutingAssembly().Location; } }
    static string Backup(string token) { return Self + "." + token + ".previous"; }

    // Both editions use the same single EXE. Nothing in the profile or the enclosing
    // directory (including other applications) is part of the update.
    static bool Replace(byte[] bytes, string tag, string prefix, int port, Func<bool> idle) {
        string token = Guid.NewGuid().ToString("N");
        string staged = Self + "." + token + ".new";
        string backup = Backup(token);
        using (var f = new FileStream(staged, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            f.Write(bytes, 0, bytes.Length);
            f.Flush(true);
        }
        try {
            using (var held = new FileStream(staged, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete)) {
                var disk = new byte[bytes.Length];
                int offset = 0;
                while (offset < disk.Length) {
                    int n = held.Read(disk, offset, disk.Length - offset);
                    if (n == 0) throw new EndOfStreamException();
                    offset += n;
                }
                if (held.Length != disk.Length || !StructuralEquals(bytes, disk) ||
                    "v" + AssemblyName.GetAssemblyName(staged).Version.ToString(3) != tag) throw new InvalidDataException();
                // Disk I/O may take time. Check again before the first rename.
                if (!idle()) return false;
                File.Move(Self, backup);
                try {
                    File.Move(staged, Self);
                    var start = new ProcessStartInfo(Self, "--resume");
                    start.WorkingDirectory = Path.GetDirectoryName(Self);
                    start.UseShellExecute = false;
                    start.CreateNoWindow = true;
                    start.RedirectStandardInput = true;
                    start.RedirectStandardOutput = true;
                    replacement = Process.Start(start);
                    replacement.StandardInput.WriteLine(prefix+" "+token+" "+port+" desktop");
                    var ready = replacement.StandardOutput.ReadLineAsync();
                    if (!ready.Wait(12000) || ready.Result != tag)
                        throw new IOException("New host failed startup check");
                    return true;
                } catch {
                    if (replacement != null) {
                        try { replacement.StandardInput.Close(); replacement.WaitForExit(2500); } catch {}
                        replacement.Dispose();
                        replacement = null;
                    }
                    if (File.Exists(Self) && !File.Exists(staged)) File.Move(Self, staged);
                    File.Move(backup, Self);
                    throw;
                }
            }
        } finally {
            try { if (File.Exists(staged)) File.Delete(staged); } catch (IOException) {}
        }
    }
    static bool StructuralEquals(byte[] a, byte[] b) {
        if (a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
        return true;
    }
    internal static Socket Resume(ref string prefix, ref int port) {
        if (!Console.IsInputRedirected) return null;
        string[] parts = (Console.ReadLine() ?? "").Split(' ');
        // Only a desktop host may transfer a private panel path and session.
        if (parts.Length != 4 || parts[3] != "desktop" || !Regex.IsMatch(parts[0], @"\A/[0-9a-f]{32}/\z") ||
            !Regex.IsMatch(parts[1], @"\A[0-9a-f]{32}\z")) return null;
#if TEST
        port = int.Parse(parts[2], CultureInfo.InvariantCulture);
#else
        if (parts[2] != port.ToString(CultureInfo.InvariantCulture)) return null;
#endif
        prefix = parts[0];
        backupToken = parts[1];
        Console.WriteLine("v" + Current);
        Console.Out.Flush();
        // The listening socket remains exclusive during the hand-off. No port reuse.
        string[] transfer = (Console.ReadLine() ?? "").Split(' ');
        if (transfer.Length != 2) return null;
        var info = new SocketInformation {
            Options = (SocketInformationOptions)int.Parse(transfer[0], CultureInfo.InvariantCulture),
            ProtocolInformation = Convert.FromBase64String(transfer[1])
        };
        var socket = new Socket(info);
        if (!new IPEndPoint(IPAddress.Loopback, port).Equals(socket.LocalEndPoint)) {
            socket.Dispose();
            return null;
        }
        string snapshot = Console.ReadLine();
        if (!String.IsNullOrEmpty(snapshot) && snapshot.Length <= ((MaxResumeSize+2)/3)*4) {
            byte[] data=Convert.FromBase64String(snapshot);
            if (data.Length<=MaxResumeSize) {
                incomingState=data;
                ResumeClock.Start();
                System.Threading.Tasks.Task.Delay(75000).ContinueWith(delegate(System.Threading.Tasks.Task _) {
                    Interlocked.Exchange(ref incomingState,null);
                });
            }
        }
        return socket;
    }
    internal static void Cleanup() {
        if (backupToken == null) return;
        ThreadPool.QueueUserWorkItem(delegate {
            for (int i = 0; i < 20; ++i) {
                Thread.Sleep(500);
                try { File.Delete(Backup(backupToken)); return; }
                catch (IOException) {} catch (UnauthorizedAccessException) {}
            }
        });
    }
    internal static void Handoff(Socket listener) {
        if (replacement == null) return;
        try {
            SocketInformation info = listener.DuplicateAndClose(replacement.Id);
            replacement.StandardInput.WriteLine(((int)info.Options).ToString(CultureInfo.InvariantCulture)
                + " " + Convert.ToBase64String(info.ProtocolInformation));
            if(outgoingState!=null) replacement.StandardInput.WriteLine(Convert.ToBase64String(outgoingState));
            replacement.StandardInput.Close();
        } finally { replacement.Dispose(); }
    }

    internal static string Request(string action, string target, string prefix, int port, Func<bool> idle, byte[] resumeState, out bool restart) {
        var json = new JavaScriptSerializer();
        restart = false;
        if (action == "progress") {
            var transfer=activeDownload;
            if (transfer==null||transfer.Version!=target)return "{}";
            return json.Serialize(new {received=transfer.Received,total=transfer.Total});
        }
        if (action == "version") return json.Serialize(new {current = Current, recoverable = incomingState != null, notes = InstalledNotes()});
        if (action == "recover") {
            var state = target == Current ? Interlocked.Exchange(ref incomingState,null) : null;
            if (state == null || ResumeClock.ElapsedMilliseconds>75000) return json.Serialize(new {error="stale"});
            return json.Serialize(new {state=Encoding.UTF8.GetString(state)});
        }
        if (!Monitor.TryEnter(Gate)) return json.Serialize(new {error = "busy", current = Current});
        try {
            if (replacement != null) return json.Serialize(new {error = "busy"});
            if (action == "check") return json.Serialize(Check());
            if (action == "discard") {
                if (pending == null || pending.Tag != "v" + target) return json.Serialize(new {error = "stale"});
                pending = null;
                return json.Serialize(new {discarded = true});
            }
            if (action != "install" && action != "prepare" && action != "apply")
                return json.Serialize(new {error = "busy"});
            if (offered == null || offered.tag_name != "v" + target)
                return json.Serialize(new {error = action == "install" ? "busy" : "stale"});
            var asset = Find(offered, Asset);
            bool prepare = action == "prepare";
            if (!prepare && !idle()) return json.Serialize(new {error = "busy"});
            // Applying a deferred update is strictly offline. The browser can
            // identify an offered version but cannot supply paths or bytes.
            var package = pending;
            if (action == "install" || package == null) {
                if (action == "apply") return json.Serialize(new {error = "stale"});
                string uri = Downloads + offered.tag_name + "/" + Asset;
                var transfer=new Transfer {Version=target,Total=(int)asset.size};
                activeDownload=transfer;
                package = new Prepared {
                    Tag = offered.tag_name, Digest = asset.digest,
                    Signature = Download(uri + ".sig", 384),
                    Bytes = ReadDownload(uri, (int)asset.size, prepare, transfer)
                };
            }
            if (package.Tag != offered.tag_name || package.Digest != asset.digest)
                return json.Serialize(new {error = "stale"});
            Verify(package.Tag, asset, package.Bytes, package.Signature);
            if (prepare) {
                pending = package;
                return json.Serialize(new {prepared = true, version = target});
            }
            if (!idle() || !Replace(package.Bytes, package.Tag, prefix, port, idle))
                return json.Serialize(new {error = "busy"});
            outgoingState = action=="apply" ? resumeState : null;
            pending = null;
            restart = true;
            return json.Serialize(new {restarting = true});
        } catch (WebException ex) {
            var response = ex.Response as HttpWebResponse;
            int code = response == null ? 0 : (int)response.StatusCode;
            if (response != null) response.Dispose();
            return json.Serialize(new {current = Current, error = code == 403 || code == 429 ? "limit" : "network"});
        } catch (Exception ex) {
#if TEST
            Console.Error.WriteLine(ex);
#endif
            string error = ex is InvalidDataException || ex is CryptographicException || ex is BadImageFormatException
                ? "verification" : action == "install" || action == "apply" ? "storage" : "network";
            if (error == "verification" && (action == "apply" || action == "prepare")) pending = null;
            return json.Serialize(new {current = Current, error = error});
        } finally { activeDownload=null; Monitor.Exit(Gate); }
    }
}
