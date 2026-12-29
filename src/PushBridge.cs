// Optional WebView2 adapter. No peer or page can select a destination or
// attach HTTP headers. A paired desktop may also pull and acknowledge
// encrypted history for its own grant. The Android owner stays on Android.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Threading;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed class PushBridge : IDisposable {
    const string Prefix="fr-push ";
    const int Max=26*1024,MaxPage=400*1024,PageSize=16,MaxMedia=704*1024;
    // 512 KiB of ciphertext plus a 12-byte nonce and 16-byte tag, base64url.
    const int MaxChunk=699088,MaxFile=8*1024*1024,TransferMs=35000;
#if FR_DIRECT_MEDIA
    static readonly string MediaProject=PushConfig.MediaProject??String.Empty;
#else
    static readonly string MediaProject=null;
#endif
    const long MessageLife=3L*86400000,ClockSkew=5000L;
    // A cold send can require OAuth, a Firestore transaction and an FCM
    // dispatch. Calls must leave time to retry inside the 32 s invitation.
    const int CallMs=12000,MessageMs=20000,StatusMs=7000,CancelMs=10000,PullMs=15000,AckMs=10000;
    readonly CoreWebView2 web;
    readonly string home;
    // Keep larger buffers confined to the operations that need them.
    static HttpClient Client(int limit){
        return new HttpClient(new HttpClientHandler {
            AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false,MaxConnectionsPerServer=8
        }) {Timeout=Timeout.InfiniteTimeSpan,MaxResponseContentBufferSize=limit};
    }
    readonly HttpClient http=Client(4096),reader=Client(MaxPage),files=Client(MaxMedia);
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
        var budgets=json.Serialize(new {call=CallMs,message=MessageMs,status=StatusMs,cancel=CancelMs,
            profileHead=PullMs,profileGet=PullMs,profilePut=MessageMs,desktopPull=PullMs,desktopAck=AckMs,mediaStart=MessageMs,mediaPut=TransferMs,mediaGet=TransferMs,mediaAck=AckMs});
        return @"(()=>{
            if(window.top!==window||location.href!=="+json.Serialize(home)+@")return;
            const endpoint="+json.Serialize(PushConfig.Endpoint)+@",pending=new Map(),port=window.chrome.webview;
            const ms="+budgets+@";
            const maxPage="+MaxPage+@",pageSize="+PageSize+@";
            const maxMedia="+MaxMedia+@",maxChunk="+MaxChunk+@",maxFile="+MaxFile+@",maxLife="+(MessageLife+ClockSkew)+@";
            const id32=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
            const id64=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
            const cardOp=op=>['profileHead','profileGet','profilePut'].includes(op);
            const mediaOp=op=>cardOp(op)||['mediaStart','mediaPut','mediaGet','mediaAck'].includes(op);
            const chunk=v=>{
                if(typeof v!=='string'||v.length<39||v.length>maxChunk||/[^A-Za-z0-9_-]/.test(v))return false;
                const rem=v.length%4,last=v[v.length-1];
                return !rem||rem===2&&'AQgw'.includes(last)||rem===3&&'AEIMQUYcgkosw048'.includes(last);
            };
            const mediaRequest=v=>{
                const {op,id,secret,index,body,target,grant,kind,size,until,readers}=v,n=Object.keys(v).length;
                if(cardOp(op))return id64(target)&&id64(grant)&&(op==='profilePut'?
                    n===5&&Number.isSafeInteger(v.revision)&&v.revision>0&&chunk(body)&&body.length<=65536:n===3);
                if(!id32(id)||!id64(secret))return false;
                if(op==='mediaAck')return n===3;
                if(op==='mediaStart')return (n===9||n===10&&v.resume===true)&&
                    id64(target)&&id64(grant)&&['photo','voice','file'].includes(kind)&&
                    Number.isInteger(size)&&size>=1&&size<=maxFile&&Number.isSafeInteger(until)&&until<=Date.now()+maxLife&&
                    Array.isArray(readers)&&readers.length>=1&&readers.length<=3&&readers.every(id64)&&new Set(readers).size===readers.length;
                return Number.isInteger(index)&&index>=0&&index<=15&&(op==='mediaGet'?n===4:n===5&&chunk(body));
            };
            const mediaResponse=(op,v)=>{
                if(v.ok!==true)return false;
                const {state,level}=v,n=Object.keys(v).length;
                if(cardOp(op))return Number.isSafeInteger(v.revision)&&v.revision>=0&&
                    (op==='profileGet'&&v.revision?n===3&&chunk(v.body)&&v.body.length<=65536:n===2);
                if(op==='mediaAck')return n===2&&state==='ack';
                if(op==='mediaGet')return n===2&&chunk(v.body)||n===3&&state==='limited'&&level===4;
                const success=['pending','ready','ack'].includes(state);
                if(op==='mediaPut'&&success)return n===2;
                const progress=op==='mediaStart'&&state==='pending'&&n===4&&Number.isInteger(v.next)&&v.next>=0&&v.next<=15;
                return (n===3||progress)&&(success||state==='limited')&&Number.isInteger(level)&&level>=0&&level<=4;
            };
            const failure=code=>{
                const http=/^http[345][0-9]{2}$/.test(code);
                const error=http||['timeout','network','dns','tls','busy','invalid','cancelled','expired'].includes(code)?code:'relay';
                const retryable=['timeout','network','dns','busy','http408','http429'].includes(error)||error.startsWith('http5');
                return {ok:false,error,retryable};
            };
            const finish=(id,state)=>{
                const entry=pending.get(id);if(!entry)return;
                clearTimeout(entry.timer);pending.delete(id);
                if(mediaOp(entry.type)){
                    if(state[0]==='{'&&state.length<=maxMedia){
                        try{
                            const result=JSON.parse(state);
                            if(mediaResponse(entry.type,result))return entry.resolve(result);
                        }catch{}
                    }
                    return entry.resolve(failure(state));
                }
                if(entry.type==='desktopPull'){
                    if(state[0]==='{'&&state.length<=maxPage){
                        try{
                            const result=JSON.parse(state);
                            if(result.ok===true&&Object.keys(result).length===2&&Array.isArray(result.items)&&
                               result.items.length<=pageSize)return entry.resolve(result);
                        }catch{}
                    }
                    return entry.resolve(failure(state));
                }
                if(entry.type==='desktopAck'&&state!=='ack')return entry.resolve(failure(state));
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
                    if(!raw||raw.length>maxMedia)return failure('invalid');
                    const value=JSON.parse(raw),{op,kind,until,target,grant,ids}=value;
                    const send=op==='send',type=send?kind:op;
                    const history=op==='desktopPull'||op==='desktopAck';
                    const media=mediaOp(op);
                    if(!media&&raw.length>"+Max+@")return failure('invalid');
                    if(media){
                        if(!mediaRequest(value))return failure('invalid');
                    }else if(history){
                        const ack=op==='desktopAck';
                        if(!id64(target)||!id64(grant)||Object.keys(value).length!==(ack?4:3))return failure('invalid');
                        if(ack&&(!Array.isArray(ids)||!ids.length||ids.length>pageSize||
                           !ids.every(id32)||new Set(ids).size!==ids.length))return failure('invalid');
                        if([...pending.values()].some(entry=>entry.type===type))return failure('busy');
                    }else if(!(send?['message','call']:['cancel','status']).includes(type))return failure('invalid');
                    // Leave two slots available for call control even during catch-up.
                    if(pending.size>=(type==='message'||history||media?6:8))return failure('busy');
                    if(send&&!Number.isSafeInteger(until))return failure('invalid');
                    const budget=send||op==='mediaStart'?Math.min(ms[type],until-Date.now()):ms[type];
                    if(budget<=0)return failure('expired');
                    const id=crypto.randomUUID().replaceAll('-','');
                    return new Promise(resolve=>{
                        const timer=setTimeout(()=>finish(id,'timeout'),budget+2000);
                        pending.set(id,{resolve,timer,type});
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
    static bool Sealed(string body){
        return body!=null&&body.Length>=39&&body.Length<=24576&&body.Length%4!=1&&
            Regex.IsMatch(body,@"\A[A-Za-z0-9_-]+\z");
    }
    static bool IsProfile(string op){
        return op=="profileHead"||op=="profilePut"||op=="profileGet";
    }
    static long Revision(Dictionary<string,object> m){
        object v;
        if(!m.TryGetValue("revision",out v)||!(v is int||v is long))return -1;
        long n=Convert.ToInt64(v);
        return n>=0&&n<=9007199254740991L?n:-1;
    }
    static bool IsMedia(string op){
        return IsProfile(op)||op=="mediaStart"||op=="mediaPut"||op=="mediaGet"||op=="mediaAck";
    }
    static bool Chunk(string body){
        if(body==null||body.Length<39||body.Length>MaxChunk)return false;
        foreach(char c in body){
            if(!(c>='A'&&c<='Z'||c>='a'&&c<='z'||c>='0'&&c<='9'||c=='_'||c=='-'))return false;
        }
        // Unused bits in an unpadded final sextet must be zero.
        int rem=body.Length%4;
        char last=body[body.Length-1];
        return rem==0||rem==2&&"AQgw".IndexOf(last)>=0||rem==3&&"AEIMQUYcgkosw048".IndexOf(last)>=0;
    }
    static bool InRange(Dictionary<string,object> m,string key,int min,int max){
        object v;
        return m.TryGetValue(key,out v)&&v is int&&(int)v>=min&&(int)v<=max;
    }
    static bool MediaRequest(Dictionary<string,object> m,string op,long now,out int budget){
        budget=0;
        if(!Hex(Field(m,"id"),32)||!Hex(Field(m,"secret"),64))return false;
        if(op=="mediaAck"){budget=AckMs;return m.Count==3;}
        if(op=="mediaPut"||op=="mediaGet"){
            budget=TransferMs;
            return InRange(m,"index",0,15)&&(op=="mediaGet"?m.Count==4:m.Count==5&&Chunk(Field(m,"body")));
        }
        string kind=Field(m,"kind");
        object value;
        bool resume=m.Count==10&&m.TryGetValue("resume",out value)&&true.Equals(value);
        if((m.Count!=9&&!resume)||!Hex(Field(m,"target"),64)||!Hex(Field(m,"grant"),64)||
           !InRange(m,"size",1,MaxFile)||(kind!="photo"&&kind!="voice"&&kind!="file"))return false;
        var readers=m.TryGetValue("readers",out value)?value as IList:null;
        if(readers==null||readers.Count<1||readers.Count>3)return false;
        var seen=new HashSet<string>();
        foreach(var reader in readers)if(!Hex(reader as string,64)||!seen.Add((string)reader))return false;
        if(!m.TryGetValue("until",out value)||!(value is long))return false;
        long until=(long)value;
        if(until<=now){budget=-1;return false;}
        if(until>now+MessageLife+ClockSkew)return false;
        budget=(int)Math.Min(until-now,MessageMs);
        return true;
    }
    static bool MediaResponse(Dictionary<string,object> m,string op){
        string state=Field(m,"state");
        if(op=="mediaAck")return m.Count==2&&state=="ack";
        if(op=="mediaGet")return m.Count==2&&Chunk(Field(m,"body"))||
            m.Count==3&&state=="limited"&&InRange(m,"level",4,4);
        bool success=state=="pending"||state=="ready"||state=="ack";
        if(op=="mediaPut"&&success)return m.Count==2;
        bool progress=op=="mediaStart"&&state=="pending"&&m.Count==4&&InRange(m,"next",0,15);
        return (m.Count==3||progress)&&(success||state=="limited")&&InRange(m,"level",0,4);
    }
    static string Payload(string raw,long now,out int budget,out string op,out string grant,out Dictionary<string,object> direct){
        budget=0;op=grant=null;direct=null;
        if(raw.Length>MaxMedia)return null;
        var json=new JavaScriptSerializer{MaxJsonLength=MaxMedia,RecursionLimit=3};
        var m=json.Deserialize<Dictionary<string,object>>(raw);
        if(m==null)return null;
        op=Field(m,"op");grant=Field(m,"grant");
        bool media=IsMedia(op);
        if(Encoding.UTF8.GetByteCount(raw)>(media?MaxMedia:Max))return null;
        if(IsProfile(op)){
            if(raw.Length>66*1024||!Hex(Field(m,"target"),64)||!Hex(grant,64))return null;
            bool put=op=="profilePut";
            if(m.Count!=(put?5:3)||put&&(Revision(m)<1||!Chunk(Field(m,"body"))||Field(m,"body").Length>65536))return null;
            budget=put?MessageMs:PullMs;
            return json.Serialize(m);
        }
        if(media){
            if(!MediaRequest(m,op,now,out budget))return null;
            if(MediaProject!=null&&(op=="mediaPut"||op=="mediaGet")){
                if(!Regex.IsMatch(MediaProject,@"\A[a-z][a-z0-9-]{4,28}[a-z0-9]\z"))return null;
                direct=m;
                return json.Serialize(new {op,id=m["id"],secret=m["secret"],index=m["index"],direct=true});
            }
            return json.Serialize(m);
        }
        string id=Field(m,"id"),target=Field(m,"target");
        if(!Hex(target,64)||!Hex(grant,64))return null;
        if(op=="desktopPull"&&m.Count==3){
            budget=PullMs;
            return json.Serialize(new {op,target,grant});
        }
        if(op=="desktopAck"&&m.Count==4){
            object v;
            var ids=m.TryGetValue("ids",out v)?v as IList:null;
            if(ids==null||ids.Count<1||ids.Count>PageSize)return null;
            var seen=new HashSet<string>();
            foreach(var item in ids)if(!Hex(item as string,32)||!seen.Add((string)item))return null;
            budget=AckMs;
            return json.Serialize(new {op,target,grant,ids});
        }
        if(!Hex(id,32))return null;
        if((op=="cancel"||op=="status")&&m.Count==4){
            budget=op=="status"?StatusMs:CancelMs;
            return json.Serialize(new {op,id,target,grant});
        }
        if(op!="send"||m.Count!=7)return null;
        string kind=Field(m,"kind"),body=Field(m,"body");
        if(kind!="message"&&kind!="call"||!Sealed(body))return null;
        object deadline;
        if(!m.TryGetValue("until",out deadline)||!(deadline is long))return null;
        long until=(long)deadline;
        if(until<=now){budget=-1;return null;}
        if(until>now+ClockSkew+(kind=="call"?32000L:MessageLife))return null;
        budget=(int)Math.Min(until-now,kind=="call"?CallMs:MessageMs);
        return json.Serialize(new {op,id,target,grant,kind,until,body});
    }
    static string State(string raw,string op,string grant){
        bool pull=op=="desktopPull";
        var json=new JavaScriptSerializer{MaxJsonLength=pull?MaxPage:IsMedia(op)?MaxMedia:4096,RecursionLimit=pull?5:3};
        var m=json.Deserialize<Dictionary<string,object>>(raw);
        object ok;
        if(m==null||!m.TryGetValue("ok",out ok)||!true.Equals(ok))return null;
        if(IsProfile(op)){
            long revision=Revision(m);
            bool get=op=="profileGet"&&revision>0;
            if(revision<0||m.Count!=(get?3:2)||get&&(!Chunk(Field(m,"body"))||Field(m,"body").Length>65536))return null;
            return json.Serialize(m);
        }
        if(IsMedia(op))return MediaResponse(m,op)?json.Serialize(m):null;
        if(pull){
            object v;
            var items=m.TryGetValue("items",out v)?v as IList:null;
            if(m.Count!=2||items==null||items.Count>PageSize)return null;
            string expected;
            using(var sha=SHA256.Create()){
                expected=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(grant))).Replace("-","").ToLowerInvariant();
            }
            var seen=new HashSet<string>();
            long now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            foreach(var item in items){
                var row=item as Dictionary<string,object>;
                if(row==null||row.Count!=5||Field(row,"kind")!="message"||Field(row,"grantHash")!=expected||
                   !Sealed(Field(row,"body"))||!row.TryGetValue("until",out v)||!(v is long))return null;
                string id=Field(row,"id");
                if(!Hex(id,32)||!seen.Add(id)||(long)v<=now||(long)v>now+MessageLife+ClockSkew)return null;
            }
            return json.Serialize(new {ok=true,items});
        }
        string state=Field(m,"state");
        if(op=="desktopAck")return m.Count==2&&state=="ack"?"ack":null;
        return state=="pending"||state=="ack"||state=="missing"?state:null;
    }
    static Dictionary<string,object> Child(Dictionary<string,object> parent,string key){
        object value;
        return parent!=null&&parent.TryGetValue(key,out value)?value as Dictionary<string,object>:null;
    }
    static bool JsonContent(HttpResponseMessage response){
        var type=response.Content.Headers.ContentType;
        return type!=null&&String.Equals(type.MediaType,"application/json",StringComparison.OrdinalIgnoreCase);
    }
    // Only the pinned project and the validated, operation-specific part can
    // select a document. A Firebase credential never enters the JS response.
    static async Task<string> Firestore(HttpClient client,Dictionary<string,object> partRequest,string reply,CancellationToken deadline){
        bool put=Field(partRequest,"op")=="mediaPut";
        int index=(int)partRequest["index"],size;
        string root="projects/"+MediaProject+"/databases/(default)/documents";
        string name,token,commit=null;
        bool last;
        var json=new JavaScriptSerializer{MaxJsonLength=MaxMedia,RecursionLimit=9};
        try{
            if(reply.Length>8192)return "relay";
            var answer=json.Deserialize<Dictionary<string,object>>(reply);
            object value;
            if(answer==null||!answer.TryGetValue("ok",out value)||!true.Equals(value))return "relay";
            if(!answer.ContainsKey("firestore")){
                string state=Field(answer,"state");
                bool complete=put?answer.Count==2&&(state=="pending"||state=="ready"||state=="ack"):
                    answer.Count==3&&state=="limited"&&InRange(answer,"level",4,4);
                return complete?json.Serialize(answer):"relay";
            }
            var ticket=Child(answer,"firestore");
            if(answer.Count!=2||ticket==null||ticket.Count!=5||Field(ticket,"project")!=MediaProject||
               !InRange(ticket,"bytes",29,524316)||!ticket.TryGetValue("last",out value)||!(value is bool))return "relay";
            last=(bool)value;size=(int)ticket["bytes"];
            if(!last&&size!=524316)return "relay";
            string part=Field(ticket,"part");
            string suffix=index.ToString(CultureInfo.InvariantCulture);
            if(part==null||part.Length!=37+suffix.Length||
               !Regex.IsMatch(part,@"\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}_"+suffix+@"\z"))return "relay";
            token=Field(ticket,"token");
            if(token==null||token.Length>4096||!Regex.IsMatch(token,@"\A[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z"))return "relay";
            name=root+"/frMediaPartsV1/"+part;
            if(put){
                string body=Field(partRequest,"body");
                if(body.Length!=(size*4+2)/3)return "relay";
                var bytesValue=body.Replace('-','+').Replace('_','/').PadRight((size+2)/3*4,'=');
                var cursor=new {integerValue=(index+1).ToString(CultureInfo.InvariantCulture)};
                // Create the immutable part and advance its cursor atomically.
                commit=json.Serialize(new {writes=new object[]{
                    new {update=new {name,fields=new {ciphertext=new {bytesValue}}},currentDocument=new {exists=false}},
                    new {update=new {name=root+"/frMediaV1/"+Field(partRequest,"id"),fields=new {cursor}},
                         updateMask=new {fieldPaths=new[]{"cursor"}},currentDocument=new {exists=true}}
                }});
            }
        }catch(Exception){return "relay";}
        deadline.ThrowIfCancellationRequested();
        string url="https://firestore.googleapis.com/v1/"+(put?root+":commit":name);
        using(var request=new HttpRequestMessage(put?HttpMethod.Post:HttpMethod.Get,url)){
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            request.Headers.ExpectContinue=false;
            request.Headers.ConnectionClose=true;
            if(put)request.Content=new StringContent(commit,Encoding.UTF8,"application/json");
            using(var response=await client.SendAsync(request,deadline).ConfigureAwait(false)){
                int code=(int)response.StatusCode;
                // The caller resumes with a fresh grant and a server cursor.
                if(code==401||code==403||code==409)return "network";
                if(code!=200)return code>=300&&code<=599?"http"+code:"relay";
                if(!JsonContent(response))return "relay";
                try{
                    var bytes=await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                    if(bytes.Length>MaxMedia)return "relay";
                    var result=json.Deserialize<Dictionary<string,object>>(new UTF8Encoding(false,true).GetString(bytes));
                    if(result==null)return "relay";
                    if(put){
                        object writes;
                        var results=result.TryGetValue("writeResults",out writes)?writes as IList:null;
                        if(String.IsNullOrWhiteSpace(Field(result,"commitTime"))||results==null||results.Count!=2||
                           !(results[0] is Dictionary<string,object>)||!(results[1] is Dictionary<string,object>))return "relay";
                        return json.Serialize(new {ok=true,state=last?"ready":"pending"});
                    }
                    var fields=Child(result,"fields");
                    var field=Child(fields,"ciphertext");
                    if(Field(result,"name")!=name||fields==null||fields.Count!=1||field==null||field.Count!=1)return "relay";
                    string encoded=Field(field,"bytesValue");
                    if(encoded==null||encoded.Length!=(size+2)/3*4)return "relay";
                    var cipher=Convert.FromBase64String(encoded);
                    if(cipher.Length!=size||Convert.ToBase64String(cipher)!=encoded)return "relay";
                    return json.Serialize(new {ok=true,body=encoded.TrimEnd('=').Replace('+','-').Replace('/','_')});
                }catch(Exception){return "relay";}
            }
        }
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
    internal static async Task<string> Dispatch(HttpClient client,string raw,HttpClient reader=null,HttpClient files=null,bool allowMedia=true){
        int budget;
        string payload,op,grant;
        Dictionary<string,object> direct;
        try{payload=Payload(raw,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),out budget,out op,out grant,out direct);}
        catch(Exception){return "invalid";}
        if(payload==null)return budget<0?"expired":"invalid";
        if(op=="desktopPull"&&reader!=null)client=reader;
        if(IsMedia(op)){
            if(!allowMedia)return "busy";
            if(files!=null)client=files;
        }
        try{
            using(var deadline=new CancellationTokenSource(budget))
            using(var request=new HttpRequestMessage(HttpMethod.Post,PushConfig.Endpoint+"/v1")){
                request.Headers.ExpectContinue=false;
                // A reused HTTP/1.1 connection can stall on the next relay POST.
                request.Headers.ConnectionClose=true;
                request.Content=new StringContent(payload,Encoding.UTF8,"application/json");
                using(var response=await client.SendAsync(request,deadline.Token).ConfigureAwait(false)){
                    int code=(int)response.StatusCode;
                    if(code!=200)return code>=300&&code<=599?"http"+code:"relay";
                    if(!JsonContent(response))return "relay";
                    string reply;
                    try{
                        reply=await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                        if(direct==null)return State(reply,op,grant)??"relay";
                    }catch(Exception){return "relay";}
                    return await Firestore(client,direct,reply,deadline.Token).ConfigureAwait(false);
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
               raw.Length>MaxMedia+41||raw[40]!=' '||!Hex(raw.Substring(8,32),32))return;
            rid=raw.Substring(8,32);
            if(active<8){
                active++;
                try{state=await Dispatch(http,raw.Substring(41),reader,files,active<=6);}
                finally{active--;}
            }
        }catch(Exception){} // Only fixed status codes and validated encrypted payloads cross into the page.
        try{
            if(!closed&&rid!=null&&page==generation&&web.Source==home)
                web.PostWebMessageAsString(Prefix+rid+" "+state);
        }catch(Exception){}
    }
    void CancelPending(){
        generation++;http.CancelPendingRequests();reader.CancelPendingRequests();files.CancelPendingRequests();
    }
    void Navigation(object sender,CoreWebView2NavigationStartingEventArgs e){
        if(!e.Cancel)CancelPending();
    }
    void Failed(object sender,CoreWebView2ProcessFailedEventArgs e){
        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited||
           e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited){
            CancelPending();
        }
    }
    public void Dispose(){
        if(closed)return;
        closed=true;
        web.WebMessageReceived-=Message;
        web.NavigationStarting-=Navigation;
        web.ProcessFailed-=Failed;
        http.Dispose();reader.Dispose();files.Dispose();
    }
}
