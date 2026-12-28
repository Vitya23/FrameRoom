// Compiled in a disposable directory by PushDesktop.cjs. Never creates a
// WebView, opens a socket, contacts a provider or reads a FrameRoom profile.
using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal static class PushConfig {
    internal const string Endpoint="https://frameroom.invalid";
}
internal static class PushDesktop {
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly string target=new string('1',64),grant=new string('2',64),id=new string('3',32);
    static long Now {get{return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}}
    static string Request(string kind,long until){
        return Json.Serialize(new {op="send",kind,target,grant,id,until,body=new string('_',40)});
    }
    static void Check(bool value,string step){if(!value)throw new Exception(step);}

    sealed class Relay : HttpMessageHandler {
        internal int calls,delay,code=200;
        internal string state="pending";
        internal Exception error;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage m,CancellationToken token){
            Interlocked.Increment(ref calls);
            Check(m.Method==HttpMethod.Post&&m.RequestUri.AbsoluteUri==PushConfig.Endpoint+"/v1","HTTP request target");
            Check(!m.Headers.Contains("Cookie")&&!m.Headers.Contains("Origin")&&!m.Headers.Contains("Sec-Fetch-Site")
                &&m.Headers.ExpectContinue==false&&m.Content.Headers.ContentType.MediaType=="application/json","HTTP headers");
            Check((await m.Content.ReadAsStringAsync()).Contains(id),"request id");
            if(error!=null)throw error;
            if(delay>0)await Task.Delay(delay,token);
            var response=new HttpResponseMessage((HttpStatusCode)code);
            response.Content=new StringContent(Json.Serialize(new {ok=true,state,ignored="private"}),Encoding.UTF8,"application/json");
            return response;
        }
    }
    static async Task Test(){
        var f=new Relay();
        using(var client=new HttpClient(f){Timeout=Timeout.InfiniteTimeSpan,MaxResponseContentBufferSize=4096}){
            Func<string,Task<string>> post=body=>PushBridge.Dispatch(client,body);
            Check(await post(Request("channel",Now+10000))=="invalid","channel rejected");
            Check(await post(Request("call",Now+60000))=="invalid","call above TTL");
            Check(await post(Request("call",Now-1))=="expired","expired call");
            Check(await post(Json.Serialize(new {op="cancel",id,target,grant,extra=true}))=="invalid","extra fields");
            Check(await post("{")== "invalid"&&f.calls==0,"invalid body");
            // Delay beyond both former cutoffs, 6 s in HttpClient and 7.5 s in the shim.
            f.delay=8100;
            var call=post(Request("call",Now+32000));
            var message=post(Request("message",Now+86400000));
            var expiring=post(Request("call",Now+500));
            Check(await Task.WhenAny(expiring,Task.Delay(3000))==expiring&&await expiring=="timeout","cap HTTP work at until");
            Check(await call=="pending"&&await message=="pending"&&f.calls==3,"cold start and single attempts");
            f.delay=0;
            var status=Json.Serialize(new {op="status",id,target,grant});
            var cancel=Json.Serialize(new {op="cancel",id,target,grant});
            foreach(var code in new[]{307,400,401,403,408,409,429,500,503}){
                f.code=code;
                int sent=f.calls;
                Check(await post(status)=="http"+code&&f.calls==sent+1,"HTTP status without local retry");
            }
            f.code=200;f.state="ack";Check(await post(status)=="ack","delivery");
            f.state="missing";Check(await post(cancel)=="missing","cancellation");
            f.state="private";Check(await post(status)=="relay","redacted response");
            f.error=new HttpRequestException("private",new WebException("private",WebExceptionStatus.NameResolutionFailure));
            Check(await post(status)=="dns","DNS classification");
            f.error=new HttpRequestException("private",new WebException("private",WebExceptionStatus.TrustFailure));
            Check(await post(status)=="tls","TLS classification");
            f.error=new HttpRequestException("private");
            Check(await post(status)=="network","transport classification");
        }
    }
    public static void Main(string[] args){
        Test().GetAwaiter().GetResult();
        File.WriteAllText(args[0],PushBridge.Startup("http://127.0.0.1:57861/test/"));
        Console.WriteLine("PASS Windows push transport, delayed reply, expiry, one request per attempt, error codes and privacy");
    }
}
