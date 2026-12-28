// Optional WebView2 adapter. No peer or page can select a destination or
// attach HTTP headers. The only accepted payload is a private outgoing event.
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed class PushBridge : IDisposable {
    const string Prefix="fr-push ";
    const int Max=26*1024;
    // A cold send can require OAuth, a Firestore transaction and an FCM
    // dispatch. Calls must leave time to retry inside the 32 s invitation.
    const int CallMs=12000,MessageMs=20000,StatusMs=7000,CancelMs=10000;
    readonly CoreWebView2 web;
    readonly string home;
    readonly HttpClient http=new HttpClient(new HttpClientHandler {
        AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false,MaxConnectionsPerServer=8
    }) {Timeout=Timeout.InfiniteTimeSpan,MaxResponseContentBufferSize=4096};
    int generation,active;
    bool closed;

    internal PushBridge(CoreWebView2 view,string url){
        web=view;home=url;
        web.WebMessageReceived+=Message;
        web.NavigationStarting+=Navigation;
        web.ProcessFailed+=Failed;
    }
    internal static string Startup(string home){
        var json=new JavaScriptSerializer();
        var budgets=json.Serialize(new {call=CallMs,message=MessageMs,status=StatusMs,cancel=CancelMs});
        return @"(()=>{
            if(window.top!==window||location.href!=="+json.Serialize(home)+@")return;
            const endpoint="+json.Serialize(PushConfig.Endpoint)+@",pending=new Map(),port=window.chrome.webview;
            const ms="+budgets+@";
            const failure=code=>{
                const http=/^http[345][0-9]{2}$/.test(code);
                const error=http||['timeout','network','dns','tls','busy','invalid','cancelled','expired'].includes(code)?code:'relay';
                const retryable=['timeout','network','dns','busy','http408','http429'].includes(error)||error.startsWith('http5');
                return {ok:false,error,retryable};
            };
            const finish=(id,state)=>{
                const entry=pending.get(id);if(!entry)return;
                clearTimeout(entry.timer);pending.delete(id);
                entry.resolve(['pending','missing','ack'].includes(state)?{ok:true,state}:failure(state));
            };
            port.addEventListener('message',({data})=>{
                if(typeof data==='string'&&data.startsWith('fr-push ')&&data[40]===' ')
                    finish(data.slice(8,40),data.slice(41));
            });
            addEventListener('pagehide',()=>{for(const id of pending.keys())finish(id,'cancelled');});
            const request=async event=>{
                if(location.href!=="+json.Serialize(home)+@")return failure('cancelled');
                try{
                    const raw=JSON.stringify(event);
                    if(!raw||raw.length>26624)return failure('invalid');
                    const {op,kind,until}=JSON.parse(raw);
                    const send=op==='send',type=send?kind:op;
                    if(!(send?['message','call']:['cancel','status']).includes(type))return failure('invalid');
                    // Reserve two slots for call control during a burst of queued messages.
                    if(pending.size>=(type==='message'?6:8))return failure('busy');
                    if(send&&!Number.isSafeInteger(until))return failure('invalid');
                    const budget=send?Math.min(ms[type],until-Date.now()):ms[type];
                    if(budget<=0)return failure('expired');
                    const id=crypto.randomUUID().replaceAll('-','');
                    return new Promise(resolve=>{
                        const timer=setTimeout(()=>finish(id,'timeout'),budget+2000);
                        pending.set(id,{resolve,timer});
                        try{port.postMessage('fr-push '+id+' '+raw);}catch{finish(id,'network');}
                    });
                }catch{return failure('invalid');}
            };
            Object.defineProperty(window,'FramePush',{value:Object.freeze({endpoint,request})});
        })();";
    }

    static string Field(Dictionary<string,object> m,string key){
        object v;
        return m.TryGetValue(key,out v)?v as string:null;
    }
    static bool Hex(string s,int count){
        return s!=null&&s.Length==count&&Regex.IsMatch(s,@"\A[0-9a-f]+\z");
    }
    static string Payload(string raw,long now,out int budget){
        budget=0;
        var json=new JavaScriptSerializer{MaxJsonLength=Max,RecursionLimit=3};
        var m=json.Deserialize<Dictionary<string,object>>(raw);
        if(m==null)return null;
        string op=Field(m,"op"),id=Field(m,"id"),target=Field(m,"target"),grant=Field(m,"grant");
        if(!Hex(id,32)||!Hex(target,64)||!Hex(grant,64))return null;
        if((op=="cancel"||op=="status")&&m.Count==4){
            budget=op=="status"?StatusMs:CancelMs;
            return json.Serialize(new {op,id,target,grant});
        }
        if(op!="send"||m.Count!=7)return null;
        string kind=Field(m,"kind"),body=Field(m,"body");
        if(kind!="message"&&kind!="call"||body==null||body.Length<39||body.Length>24576||
           body.Length%4==1||!Regex.IsMatch(body,@"\A[A-Za-z0-9_-]+\z"))return null;
        object deadline;
        if(!m.TryGetValue("until",out deadline)||!(deadline is long))return null;
        long until=(long)deadline;
        if(until<=now){budget=-1;return null;}
        if(until>now+5000L+(kind=="call"?32000L:604800000L))return null;
        budget=(int)Math.Min(until-now,kind=="call"?CallMs:MessageMs);
        return json.Serialize(new {op,id,target,grant,kind,until,body});
    }
    static string State(string raw){
        var json=new JavaScriptSerializer{MaxJsonLength=4096,RecursionLimit=3};
        var m=json.Deserialize<Dictionary<string,object>>(raw);
        object ok;
        if(m==null||!m.TryGetValue("ok",out ok)||!true.Equals(ok))return null;
        string state=Field(m,"state");
        return state=="pending"||state=="ack"||state=="missing"?state:null;
    }
    static string TransportError(Exception error){
        for(var cause=error;cause!=null;cause=cause.InnerException){
            if(cause is OperationCanceledException||cause is TimeoutException)return "timeout";
            var failure=cause as WebException;
            if(failure==null)continue;
            switch(failure.Status){
                case WebExceptionStatus.Timeout:
                case WebExceptionStatus.RequestCanceled:return "timeout";
                case WebExceptionStatus.NameResolutionFailure:
                case WebExceptionStatus.ProxyNameResolutionFailure:return "dns";
                case WebExceptionStatus.TrustFailure:
                case WebExceptionStatus.SecureChannelFailure:return "tls";
            }
        }
        return "network";
    }
    // JS owns all retries. An ambiguous response must never produce another
    // POST here, especially after the caller has already cancelled.
    internal static async Task<string> Dispatch(HttpClient client,string raw){
        int budget;
        string payload;
        try{payload=Payload(raw,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),out budget);}
        catch(Exception){return "invalid";}
        if(payload==null)return budget<0?"expired":"invalid";
        try{
            using(var deadline=new CancellationTokenSource(budget))
            using(var request=new HttpRequestMessage(HttpMethod.Post,PushConfig.Endpoint+"/v1")){
                request.Headers.ExpectContinue=false;
                request.Content=new StringContent(payload,Encoding.UTF8,"application/json");
                using(var response=await client.SendAsync(request,deadline.Token).ConfigureAwait(false)){
                    int code=(int)response.StatusCode;
                    if(code!=200)return code>=300&&code<=599?"http"+code:"relay";
                    var type=response.Content.Headers.ContentType;
                    if(type==null||!String.Equals(type.MediaType,"application/json",StringComparison.OrdinalIgnoreCase))return "relay";
                    try{return State(await response.Content.ReadAsStringAsync().ConfigureAwait(false))??"relay";}
                    catch(Exception){return "relay";}
                }
            }
        }catch(Exception error){return TransportError(error);}
    }
    async void Message(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        string rid=null,state="busy";
        int page=generation;
        try{
            if(closed||e.Source!=home||web.Source!=home)return;
            string raw=e.TryGetWebMessageAsString();
            if(raw==null||!raw.StartsWith(Prefix,StringComparison.Ordinal)||raw.Length<43||
               raw.Length>Max+41||raw[40]!=' '||!Hex(raw.Substring(8,32),32))return;
            rid=raw.Substring(8,32);
            if(active<8){
                active++;
                try{state=await Dispatch(http,raw.Substring(41));}
                finally{active--;}
            }
        }catch(Exception){} // No error strings, grants or response bodies cross into the page.
        try{
            if(!closed&&rid!=null&&page==generation&&web.Source==home)
                web.PostWebMessageAsString(Prefix+rid+" "+state);
        }catch(Exception){}
    }
    void Navigation(object sender,CoreWebView2NavigationStartingEventArgs e){
        if(!e.Cancel){generation++;http.CancelPendingRequests();}
    }
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){
        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
           e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited){
            generation++;http.CancelPendingRequests();
        }
    }
    public void Dispose(){
        if(closed)return;
        closed=true;
        web.WebMessageReceived-=Message;
        web.NavigationStarting-=Navigation;
        web.ProcessFailed-=Failed;
        http.Dispose();
    }
}
