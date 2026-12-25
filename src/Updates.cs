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
                using (var buf = new MemoryStream()) {
                    byte[] temp = new byte[32768];
                    int n;
                    while ((n = stream.Read(temp, 0, temp.Length)) > 0) {
                        if (buf.Length + n > limit) throw new InvalidDataException();
                        buf.Write(temp, 0, n);
                    }
                    return buf.ToArray();
                }
            }
        }
        throw new InvalidDataException();
#endif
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
        string notes = r.body ?? "";
        return new {current = Current, latest = r.tag_name.Substring(1), available = newer,
            notes = notes.Substring(0, Math.Min(notes.Length, 1400))};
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

    // The host is a single portable EXE. Nothing in the profile or the enclosing
    // directory (including other applications) is part of the update.
    static void Replace(byte[] bytes, string tag, string prefix, int port) {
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
                    replacement.StandardInput.WriteLine(prefix + " " + token + " " + port);
                    var ready = replacement.StandardOutput.ReadLineAsync();
                    if (!ready.Wait(12000) || ready.Result != tag)
                        throw new IOException("New host failed startup check");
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
        if (parts.Length != 3 || !Regex.IsMatch(parts[0], @"\A/[0-9a-f]{32}/\z") ||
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
            replacement.StandardInput.Close();
        } finally { replacement.Dispose(); }
    }

    internal static string Request(string action, string target, string prefix, int port, Func<bool> idle, out bool restart) {
        var json = new JavaScriptSerializer();
        restart = false;
        if (action == "version") return json.Serialize(new {current = Current});
        if (!Monitor.TryEnter(Gate)) return json.Serialize(new {error = "busy", current = Current});
        try {
            if (replacement != null) return json.Serialize(new {error = "busy"});
            if (action == "check") return json.Serialize(Check());
            if (action != "install" || offered == null || offered.tag_name != "v" + target || !idle())
                return json.Serialize(new {error = "busy"});
            var asset = Find(offered, Asset);
            string uri = Downloads + offered.tag_name + "/" + Asset;
            var signature = Download(uri + ".sig", 384);
            var bytes = Download(uri, (int)asset.size);
            Verify(offered.tag_name, asset, bytes, signature);
            if (!idle()) return json.Serialize(new {error = "busy"});
            Replace(bytes, offered.tag_name, prefix, port);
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
                ? "verification" : action == "install" ? "storage" : "network";
            return json.Serialize(new {current = Current, error = error});
        } finally { Monitor.Exit(Gate); }
    }
}
