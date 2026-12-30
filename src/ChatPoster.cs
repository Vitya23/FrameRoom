// Sender only. No generic URL fetch on the chat bridge. Construct each
// public metadata endpoint from a video ID, never a sender-provided origin.
using System;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Threading.Tasks;

internal sealed class ChatPoster {
    internal readonly string Endpoint;
    readonly string[] rule;
    internal ChatPoster(string kind,string url){
        if(String.IsNullOrEmpty(url)||url.Length>512)throw new ArgumentException();
        using(var stream=typeof(ChatPoster).Assembly.GetManifestResourceStream("ChatPoster.rules"))
        using(var reader=new StreamReader(stream,Encoding.UTF8)){
            foreach(var row in reader.ReadToEnd().Split('\n')){
                var fields=row.Trim().Split(' ');
                if(fields.Length<5||fields[0]!=kind)continue;
                Match m=Regex.Match(url,@"\A(?:"+fields[1]+@")\z",RegexOptions.CultureInvariant);
                if(!m.Success)continue;
                rule=fields;Endpoint=m.Result(fields[2]);return;
            }
        }
        throw new ArgumentException();
    }
    internal bool Allowed(string image){
        Uri u;
        if(String.IsNullOrEmpty(image)||image.Length>2048||
           !Regex.IsMatch(image,@"\Ahttps://[a-z0-9.-]+/[a-zA-Z0-9_%~!$&()+,;=:@/?*.-]+\z")||
           !Uri.TryCreate(image,UriKind.Absolute,out u)||u.UserInfo.Length!=0||u.Port!=443)return false;
        for(int i=4;i<rule.Length;i++)
            if(u.Host==rule[i]||(rule[0]=="vk"&&u.Host.EndsWith("."+rule[i],StringComparison.Ordinal)))return true;
        return false;
    }
    static string Attribute(string tag,string key){
        var m=Regex.Match(tag,"\\s(?:"+key+")\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
        return m.Success?WebUtility.HtmlDecode(m.Groups[1].Success?m.Groups[1].Value:m.Groups[2].Value):"";
    }
    internal string[] Parse(string text){
        string title="",image="";
        if(rule[3]=="json"){
            var payload=new JavaScriptSerializer{MaxJsonLength=65536,RecursionLimit=8}
                .Deserialize<System.Collections.Generic.Dictionary<string,object>>(text);
            object x;
            if(payload.TryGetValue("title",out x))title=x as string;
            if(payload.TryGetValue("thumbnail_url",out x))image=x as string;
        }else{
            foreach(Match item in Regex.Matches(text,@"<meta\s[^<>]{1,4096}>",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant)){
                string name=Attribute(item.Value,"property|name");
                if(name=="og:title"&&title=="")title=Attribute(item.Value,"content");
                if(name=="og:image"&&image=="")image=Attribute(item.Value,"content");
                if(title!=""&&image!="")break;
            }
        }
        if(String.IsNullOrWhiteSpace(title)||title.Length>1024||!Allowed(image))throw new InvalidDataException();
        return new[]{title,image};
    }
    static byte[] Read(string url,string accept,int max,bool headOnly){
        var req=(HttpWebRequest)WebRequest.Create(url);
        req.AllowAutoRedirect=false;req.UseDefaultCredentials=false;req.Credentials=null;
        req.CookieContainer=null;req.PreAuthenticate=false;req.KeepAlive=false;
        req.CachePolicy=new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
        req.Timeout=4500;req.ReadWriteTimeout=3000;req.MaximumResponseHeadersLength=32;
        req.UserAgent="FrameRoom/1.0 (video link preview)";req.Accept=accept;
        req.Headers[HttpRequestHeader.AcceptEncoding]="identity";
        using(var deadline=new System.Threading.Timer(_=>req.Abort(),null,6500,-1))
        using(var response=(HttpWebResponse)req.GetResponse()){
            string mime=response.ContentType.Split(';')[0].Trim().ToLowerInvariant();
            if(response.StatusCode!=HttpStatusCode.OK||Array.IndexOf(accept.Split(','),mime)<0||
               (!headOnly&&response.ContentLength>max))throw new InvalidDataException();
            using(var body=response.GetResponseStream())
            using(var output=new MemoryStream()){
                byte[] bytes=new byte[8192];
                while(output.Length<max){
                    int n=body.Read(bytes,0,Math.Min(bytes.Length,max-(int)output.Length));
                    if(n==0)break;output.Write(bytes,0,n);
                }
                if(!headOnly&&output.Length>=max)throw new InvalidDataException();
                return output.ToArray();
            }
        }
    }
    internal string Fetch(string token){
        bool og=rule[3]=="og";
        var data=Parse(Encoding.UTF8.GetString(Read(Endpoint,og?"text/html":"application/json",og?196608:65536,og)));
        byte[] bytes=Read(data[1],"image/jpeg,image/webp,image/png",393216,false);
        return new JavaScriptSerializer().Serialize(new {token,title=data[0],image=Convert.ToBase64String(bytes)});
    }
}
internal static partial class DesktopWindow {
    sealed partial class Shell {
        bool requestingPoster;
        DateTime nextPoster;
        async void RequestPoster(ClipCommand msg){
            if(requestingPoster||DateTime.UtcNow<nextPoster||!Visible||WindowState==System.Windows.Forms.FormWindowState.Minimized)return;
            requestingPoster=true;
            try{
                var request=new ChatPoster(msg.kind,msg.url);
                string gesture=await core.ExecuteScriptAsync("Boolean(navigator.userActivation && navigator.userActivation.isActive && !document.hidden && document.hasFocus())");
                if(gesture!="true"||exiting||core.Source!=home||!Visible)return;
                nextPoster=DateTime.UtcNow.AddSeconds(2);
                string data=await Task.Run(()=>request.Fetch(msg.token));
                if(!exiting&&Visible&&core.Source==home)core.PostWebMessageAsString("frameroom:poster:"+data);
            }catch(Exception){ /* The text and local artwork always stand alone. */ }
            finally{requestingPoster=false;}
        }
    }
}
