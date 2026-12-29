// Compiled in a disposable directory by PushDesktop.cjs. Never creates a
// WebView, opens a socket, contacts a provider or reads a FrameRoom profile.
using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal static class PushConfig {
    internal const string Endpoint="https://frameroom.invalid";
#if FR_DIRECT_MEDIA
    internal const string MediaProject="frameroom-offline-test";
#endif
}
internal static class PushDesktop {
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly string target=new string('1',64),grant=new string('2',64),id=new string('3',32);
    static long Now {get{return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}}
    static string Request(string kind,long until){
        return Json.Serialize(new {op="send",kind,target,grant,id,until,body=new string('_',40)});
    }
    static void Check(bool value,string step){if(!value)throw new Exception(step);}
    static string Digest(string value){
        using(var hash=SHA256.Create()){
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
        }
    }

    sealed class Relay : HttpMessageHandler {
        internal int calls,delay,code=200;
        internal string state="pending";
        internal string responseBody,expected;
        internal Exception error;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage m,CancellationToken token){
            Interlocked.Increment(ref calls);
            Check(m.Method==HttpMethod.Post&&m.RequestUri.AbsoluteUri==PushConfig.Endpoint+"/v1","HTTP request target");
            Check(m.Headers.ConnectionClose==true,"close each relay connection after one POST");
            Check(!m.Headers.Contains("Cookie")&&!m.Headers.Contains("Origin")&&!m.Headers.Contains("Sec-Fetch-Site")
                &&m.Headers.ExpectContinue==false&&m.Content.Headers.ContentType.MediaType=="application/json","HTTP headers");
            var body=await m.Content.ReadAsStringAsync();
            Check(expected!=null?body==expected:body.Contains(id),"request format");
            if(error!=null)throw error;
            if(delay>0)await Task.Delay(delay,token);
            var response=new HttpResponseMessage((HttpStatusCode)code);
            response.Content=new StringContent(responseBody??Json.Serialize(new {ok=true,state,ignored="private"}),Encoding.UTF8,"application/json");
            return response;
        }
    }
    static async Task Test(){
        var f=new Relay();
        using(var client=new HttpClient(f){Timeout=Timeout.InfiniteTimeSpan,MaxResponseContentBufferSize=4096}){
            Func<string,Task<string>> post=body=>PushBridge.Dispatch(client,body);
            Check(await post(Request("channel",Now+10000))=="invalid","channel rejected");
            Check(await post(Request("call",Now+60000))=="invalid","call above TTL");
            Check(await post(Request("message",Now+73L*3600000))=="invalid","message above 72 hours");
            Check(await post(Request("call",Now-1))=="expired","expired call");
            Check(await post(Json.Serialize(new {op="cancel",id,target,grant,extra=true}))=="invalid","extra fields");
            Check(await post("{")== "invalid"&&f.calls==0,"invalid body");
            // Delay beyond both former cutoffs, 6 s in HttpClient and 7.5 s in the shim.
            f.delay=8100;
            var call=post(Request("call",Now+32000));
            var message=post(Request("message",Now+72L*3600000));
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
    static async Task History(){
        var f=new Relay();
        using(var client=new HttpClient(f){MaxResponseContentBufferSize=400*1024}){
            Func<string,Task<string>> post=request=>PushBridge.Dispatch(client,request);
            const string pull="desktopPull",ack="desktopAck";
            var ids=new[]{id,new string('4',32)};
            var fetch=Json.Serialize(new {op=pull,target,grant});
            var commit=Json.Serialize(new {op=ack,target,grant,ids});
            foreach(var bad in new object[]{
                new {op=pull,target,grant,owner=grant},
                new {op=pull,target,grant,id},new {op=pull,target,grant="bad"},
                new {op=pull,target=new string('A',64),grant},
                new {op=ack,target,grant},new {op=ack,target,grant,ids=new string[0]},
                new {op=ack,target,grant,ids=new[]{id,id}},new {op=ack,target,grant,ids=new[]{id,"1"}},
                new {op=ack,target,grant,ids=id},new {op=ack,target,grant,ids,extra=true}
            })Check(await post(Json.Serialize(bad))=="invalid","reject invalid history payload");
            Check(f.calls==0,"no request for invalid history payload");
            string card=new string('A',65536);
            long revision=Now*2;
            foreach(string action in new[]{"profileHead","profileGet","profilePut"}){
                f.expected=action=="profilePut"?Json.Serialize(new {op=action,target,grant,revision,body=card}):
                    Json.Serialize(new {op=action,target,grant});
                f.responseBody=action=="profileGet"?Json.Serialize(new {ok=true,revision,body=card}):
                    Json.Serialize(new {ok=true,revision});
                Check(await post(f.expected)==f.responseBody,"profile packet");
                f.responseBody=Json.Serialize(new {ok=true,revision,owner=grant});
                Check(await post(f.expected)=="relay","profile unexpected field");
            }
            Check(await post(Json.Serialize(new {op="profilePut",target,grant,revision,body=card+"AAAA"}))=="invalid","card size");
            f.expected=fetch;
            f.responseBody=Json.Serialize(new {ok=true,items=new object[0]});
            Check(await post(fetch)==f.responseBody,"empty history");
            string grantHash=Digest(grant),kind="message",body=new string('A',24576);
            long until=Now+72L*3600000;
            var page=new object[17];
            var allIds=new string[17];
            for(int i=0;i<page.Length;i++){
                allIds[i]=i.ToString("x32");page[i]=new {id=allIds[i],grantHash,kind,body,until};
            }
            page[16]=new {id=allIds[16],grantHash,kind,body=new string('A',40),until};
            f.responseBody=Json.Serialize(new {ok=true,items=page});
            Check(await post(fetch)=="relay","page size");
            Check(await post(Json.Serialize(new {op=ack,target,grant,ids=allIds}))=="invalid","ack size");
            Array.Resize(ref page,16);Array.Resize(ref allIds,16);
            f.responseBody=Json.Serialize(new {ok=true,items=page});
            Check(await post(fetch)==f.responseBody,"full encrypted page");
            foreach(var bad in new object[]{
                new {id,grantHash,kind,body,until,owner=grant},new {id,grantHash,kind="call",body,until},
                new {id,grantHash=grant,kind,body,until},new {id,grantHash,kind,body,until=Now-1},
                new {id,grantHash,kind,body,until=Now+73L*3600000},new {id,grantHash,kind,body=body+"A",until},
                new {id,grantHash,kind,body=new string('!',40),until},new {id,grantHash,kind,body="short",until},
                new {id="bad",grantHash,kind,body,until}
            }){
                f.responseBody=Json.Serialize(new {ok=true,items=new[]{bad}});
                Check(await post(fetch)=="relay","invalid history record");
            }
            f.responseBody=Json.Serialize(new {ok=true,items=new[]{page[0],page[0]}});
            Check(await post(fetch)=="relay","duplicate");
            f.responseBody=Json.Serialize(new {ok=true,state="ack"});
            Check(await post(fetch)=="relay","wrong pull response");
            f.expected=commit;
            Check(await post(commit)=="ack","batch ack");
            f.expected=Json.Serialize(new {op=ack,target,grant,ids=allIds});
            Check(await post(f.expected)=="ack","full batch ack");
            f.expected=commit;f.responseBody=Json.Serialize(new {ok=true,state="pending"});
            Check(await post(commit)=="relay","ack must be final");
            f.code=403;Check(await post(commit)=="http403","revoked history");
        }
    }
    static async Task Media(){
        var f=new Relay();
        using(var client=new HttpClient(new Relay()){MaxResponseContentBufferSize=4096})
        using(var files=new HttpClient(f){MaxResponseContentBufferSize=704*1024}){
            Func<string,Task<string>> post=request=>PushBridge.Dispatch(client,request,null,files);
            string secret=new string('f',64),body=new string('A',699088);
            long until=Now+72L*3600000;
            var readers=new[]{Digest(grant),Digest(target),Digest(secret)};
            const string start="mediaStart",put="mediaPut",get="mediaGet",ack="mediaAck";
            var begin=Json.Serialize(new {op=start,target,grant,id,secret,readers,size=8388608,until,kind="file"});
            var resume=Json.Serialize(new {op=start,target,grant,id,secret,readers,size=8388608,until,kind="file",resume=true});
            var upload=Json.Serialize(new {op=put,id,secret,index=15,body});
            var download=Json.Serialize(new {op=get,id,secret,index=0});
            var commit=Json.Serialize(new {op=ack,id,secret});
            foreach(var bad in new object[]{
                new {op=start,target,grant,id,secret,readers,size=8388609,until,kind="file"},
                new {op=start,target,grant,id,secret,readers,size=0,until,kind="photo"},
                new {op=start,target,grant,id,secret,readers,size=1.5,until,kind="photo"},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="stream"},
                new {op=start,target,grant,id,secret,readers,size=1,until=Now+73L*3600000,kind="voice"},
                new {op=start,target,grant,id,secret,readers=new string[0],size=1,until,kind="photo"},
                new {op=start,target,grant,id,secret,readers=new[]{readers[0],readers[0]},size=1,until,kind="photo"},
                new {op=start,target,grant,id,secret,readers=new[]{readers[0],readers[1],readers[2],grant},size=1,until,kind="file"},
                new {op=start,target,grant,id,secret,readers=new[]{"invalid"},size=1,until,kind="voice"},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="file",extra=true},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="file",resume=false},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="file",resume=1},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="file",resume="true"},
                new {op=start,target,grant,id,secret,readers,size=1,until,kind="file",resume=true,extra=true},
                new {op=get,id,secret,index=0,resume=true},
                new {op=put,id,secret,index=-1,body},new {op=put,id,secret,index=16,body},
                new {op=put,id,secret,index=0,body=new string('A',38)},
                new {op=put,id,secret,index=0,body=new string('A',41)},
                new {op=put,id,secret,index=0,body=new string('A',38)+"B"},
                new {op=put,id,secret,index=0,body=new string('A',41)+"C"},
                new {op=put,id,secret,index=0,body=new string('A',39)+"="},
                new {op=put,id,secret,index=0,body=body+"AAAA"},
                new {op=get,id,secret,index=1.25},new {op=get,id,secret,index=16},
                new {op=get,id,secret="private",index=0},new {op=get,id,secret,index=0,target},
                new {op=ack,id="bad",secret},new {op=ack,id,secret,owner=secret},
                new {op="send",target,grant,id,kind="message",body,until}
            })Check(await post(Json.Serialize(bad))=="invalid","malformed media request");
            Check(await post(Json.Serialize(new {op=start,target,grant,id,secret,readers,size=1,until=Now-5,kind="photo"}))=="expired","expired media");
            Check(await post(upload+new string(' ',22000))=="invalid","wire size");
            Check(await post(Request("message",until)+new string(' ',26624))=="invalid","original message cap");
            Check(await PushBridge.Dispatch(client,download,null,files,false)=="busy","reserved slots for calls");
            Check(f.calls==0,"invalid media rejected before transport");
            f.expected=begin;
            foreach(var state in new[]{"pending","ready","ack","limited"}){
                f.responseBody=Json.Serialize(new {ok=true,state,level=4});
                Check(await post(begin)==f.responseBody,"media start");
            }
            f.expected=resume;
            foreach(var reply in new object[]{new {ok=true,state="pending",level=0},
                new {ok=true,state="pending",level=0,next=0},new {ok=true,state="pending",level=2,next=15}}){
                f.responseBody=Json.Serialize(reply);
                Check(await post(resume)==f.responseBody,"media resume and legacy response");
            }
            foreach(var bad in new object[]{new {ok=true,state="pending",next=0},
                new {ok=true,state="pending",level=1,next=-1},new {ok=true,state="pending",level=1,next=16},
                new {ok=true,state="pending",level=1,next=1.5},new {ok=true,state="pending",level=1,next="1"},
                new {ok=true,state="ready",level=1,next=1},new {ok=true,state="ack",level=1,next=0},
                new {ok=true,state="limited",level=4,next=0},new {ok=true,state="pending",level=1,next=0,extra=true}}){
                f.responseBody=Json.Serialize(bad);
                Check(await post(resume)=="relay","invalid media resume reply");
            }
            foreach(var kind in new[]{"photo","voice"}){
                f.expected=Json.Serialize(new {op=start,target,grant,id,secret,readers=new[]{readers[0]},size=1,until,kind});
                f.responseBody=Json.Serialize(new {ok=true,state="pending",level=0});
                Check(await post(f.expected)==f.responseBody,"single byte media");
            }
            f.expected=begin;
            foreach(var bad in new object[]{new {ok=true,state="pending"},new {ok=true,state="ready",level=5},
                new {ok=true,state="bad",level=1},new {ok=true,state="limited",level=-1},
                new {ok=true,state="pending",level=0,extra=true}}){
                f.responseBody=Json.Serialize(bad);Check(await post(begin)=="relay","invalid media start reply");
            }
            f.expected=upload;
            foreach(var result in new object[]{new {ok=true,state="pending"},new {ok=true,state="ready"},
                new {ok=true,state="ack"},new {ok=true,state="limited",level=4}}){
                f.responseBody=Json.Serialize(result);Check(await post(upload)==f.responseBody,"encrypted chunk");
            }
            f.responseBody=Json.Serialize(new {ok=true,state="ready",level=3});
            Check(await post(upload)=="relay","unexpected upload level");
            f.responseBody=Json.Serialize(new {ok=true,state="pending",level=0,next=1});
            Check(await post(upload)=="relay","next only belongs to mediaStart");
            f.expected=download;
            foreach(var result in new object[]{new {ok=true,body},new {ok=true,body=new string('A',39)},new {ok=true,state="limited",level=4}}){
                f.responseBody=Json.Serialize(result);Check(await post(download)==f.responseBody,"media download");
            }
            foreach(var bad in new object[]{new {ok=true,body=new string('A',38)},new {ok=true,body=body+"AAAA"},
                new {ok=true,body=new string('!',40)},new {ok=true,state="ack"},
                new {ok=true,state="limited",level=2},new {ok=true,body,secret},new {ok=false,body}}){
                f.responseBody=Json.Serialize(bad);Check(await post(download)=="relay","invalid download response");
            }
            f.expected=commit;
            f.responseBody=Json.Serialize(new {ok=true,state="ack"});
            Check(await post(commit)==f.responseBody,"attachment ack");
            f.responseBody=Json.Serialize(new {ok=true,state="pending"});
            Check(await post(commit)=="relay","invalid ack state");
            f.code=403;Check(await post(commit)=="http403","revoked attachment");
        }
    }
#if FR_DIRECT_MEDIA
    const string root="projects/"+PushConfig.MediaProject+"/databases/(default)/documents";
    const string host="https://firestore.googleapis.com/v1/";
    const string part="63ba7a37-f861-45c1-8eb0-e2b404badb75_15";
    const string name=root+"/frMediaPartsV1/"+part;
    const string bearer="eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJmaXh0dXJlIn0.YWJj";
    const string stamp="2026-12-28T12:00:00Z";
    sealed class DirectServer : HttpMessageHandler {
        internal string workerBody,workerReply,googleBody,googleReply;
        internal int worker,google,code=200;
        internal bool invalid;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage m,CancellationToken token){
            bool relay=m.RequestUri.AbsoluteUri==PushConfig.Endpoint+"/v1",put=googleBody!=null;
            string body=m.Content==null?null:await m.Content.ReadAsStringAsync();
            invalid|=m.Headers.ConnectionClose!=true||m.Headers.ExpectContinue!=false||!token.CanBeCanceled||
                m.Headers.Contains("Cookie")||m.Headers.Contains("Origin")||m.Headers.Contains("Sec-Fetch-Site")||
                body!=null&&m.Content.Headers.ContentType.MediaType!="application/json";
            if(relay){
                worker++;
                invalid|=m.Method!=HttpMethod.Post||m.Headers.Authorization!=null||body!=workerBody;
            }else{
                google++;
                invalid|=m.RequestUri.AbsoluteUri!=host+(put?root+":commit":name)||
                    m.Method!=(put?HttpMethod.Post:HttpMethod.Get)||body!=googleBody||
                    m.Headers.Authorization==null||m.Headers.Authorization.ToString()!="Bearer "+bearer;
            }
            return new HttpResponseMessage((HttpStatusCode)(relay?200:code)){
                Content=new StringContent(relay?workerReply:googleReply,Encoding.UTF8,"application/json")
            };
        }
    }
    static string Ticket(int bytes,bool last){
        return Json.Serialize(new {ok=true,firestore=new {project=PushConfig.MediaProject,part,token=bearer,bytes,last}});
    }
    static string Document(string encoded){
        return Json.Serialize(new {name,fields=new {ciphertext=new {bytesValue=encoded}},createTime=stamp,updateTime=stamp});
    }
    static string Commit(string encoded){
        return Json.Serialize(new {writes=new object[]{
            new {update=new {name,fields=new {ciphertext=new {bytesValue=encoded}}},currentDocument=new {exists=false}},
            new {update=new {name=root+"/frMediaV1/"+id,fields=new {cursor=new {integerValue="16"}}},
                 updateMask=new {fieldPaths=new[]{"cursor"}},currentDocument=new {exists=true}}
        }});
    }
    static async Task DirectMedia(){
        var f=new DirectServer();
        const string put="mediaPut",get="mediaGet";
        string secret=new string('d',64);
        const int index=15;
        string download=Json.Serialize(new {op=get,id,secret,index});
        string read=Json.Serialize(new {op=get,id,secret,index,direct=true});
        string write=Json.Serialize(new {op=put,id,secret,index,direct=true});
        string committed=Json.Serialize(new {commitTime=stamp,writeResults=new[]{new {updateTime=stamp},new {updateTime=stamp}}});
        using(var files=new HttpClient(f){MaxResponseContentBufferSize=704*1024}){
            Func<string,Task<string>> post=request=>PushBridge.Dispatch(files,request,null,files);
            Check(await post(read)=="invalid"&&await post(write)=="invalid"&&f.worker==0,"page cannot request credentials");
            foreach(int bytes in new[]{29,31,524316}){
                var raw=new byte[bytes];
                for(int i=0;i<raw.Length;i++)raw[i]=(byte)(255-i%8);
                string encoded=Convert.ToBase64String(raw),body=encoded.TrimEnd('=').Replace('+','-').Replace('/','_');
                bool last=bytes!=524316;
                int before=f.google,submitted=f.worker;
                f.workerBody=write;f.workerReply=Ticket(bytes,last);
                f.googleBody=Commit(encoded);f.googleReply=committed;
                var upload=Json.Serialize(new {op=put,id,secret,index,body});
                Check(await post(upload)==Json.Serialize(new {ok=true,state=last?"ready":"pending"}),"atomic upload");
                f.workerBody=read;f.googleBody=null;f.googleReply=Document(encoded);
                Check(await post(download)==Json.Serialize(new {ok=true,body}),"exact download");
                Check(!f.invalid&&f.worker==submitted+2&&f.google==before+2,"one relay and one Firestore request per part");
            }
            string small=new string('A',39),standard=small+"=";
            string send=Json.Serialize(new {op=put,id,secret,index,body=small});
            int prior=f.google;
            f.workerBody=write;
            foreach(string state in new[]{"pending","ready","ack"}){
                f.workerReply=Json.Serialize(new {ok=true,state});
                Check(await post(send)==f.workerReply,"already committed part");
            }
            f.workerReply=Ticket(30,true);
            Check(await post(send)=="relay","wrong upload length");
            f.workerBody=read;
            f.workerReply=Json.Serialize(new {ok=true,state="limited",level=4});
            Check(await post(download)==f.workerReply,"limited download");
            string ticket=Ticket(29,true);
            foreach(var bad in new[]{
                ticket.Replace(PushConfig.MediaProject,"other-project"),ticket.Replace(part,part.Replace("_15","_14")),
                ticket.Replace(part,part.ToUpperInvariant()),ticket.Replace("-45c1-","-35c1-"),
                ticket.Replace("-8eb0-","-7eb0-"),ticket.Replace(part,"../"+part),
                ticket.Replace(bearer,"a.b"),ticket.Replace(bearer,"a.b.c.d"),ticket.Replace(bearer,"a.b.c="),
                ticket.Replace(bearer,"a.b."+new string('x',4093)),ticket.Replace("29","29.5"),
                Ticket(28,true),Ticket(524317,true),Ticket(29,false),
                ticket.Replace("\"last\":true","\"last\":1"),ticket.Replace("\"ok\":true","\"ok\":false"),
                ticket.Replace("\"last\":true","\"last\":true,\"extra\":0"),
                ticket.Replace("\"ok\":true","\"ok\":true,\"extra\":0"),
                Json.Serialize(new {ok=true,body=small}),Json.Serialize(new {ok=true,state="pending"})
            }){
                f.workerReply=bad;Check(await post(download)=="relay","invalid grant must stay native");
            }
            Check(f.google==prior&&!f.invalid,"untrusted grant cannot contact Firestore");
            f.workerReply=ticket;
            foreach(var bad in new[]{Document(standard).Replace(part,part+"_other"),Document(small),
                Document(small+"A"),Document(new string('A',38)+"B="),Document(small+"!"),
                Document(standard).Replace("bytesValue","stringValue"),Document(standard).Replace("ciphertext","other")}){
                f.googleReply=bad;Check(await post(download)=="relay","malformed document");
            }
            f.googleReply=Document(standard)+new string(' ',704*1024);
            var oversized=await post(download);
            Check(oversized=="network"||oversized=="relay","enforce 704 KiB response cap");
            f.workerBody=write;f.googleBody=Commit(standard);
            foreach(var bad in new[]{"{}",Json.Serialize(new {commitTime=stamp,writeResults=new[]{new {updateTime=stamp}}}),
                Json.Serialize(new {writeResults=new object[]{new {},new {}}}),
                Json.Serialize(new {commitTime=stamp,writeResults=new[]{1,2}})}){
                f.googleReply=bad;Check(await post(send)=="relay","unconfirmed writes cannot advance cursor");
            }
            f.googleReply=committed;
            foreach(int code in new[]{401,403,409,307,503}){
                prior=f.google;int issued=f.worker;
                f.code=code;
                Check(await post(send)==(code==307||code==503?"http"+code:"network"),"Firestore response status");
                Check(!f.invalid&&f.google==prior+1&&f.worker==issued+1,"no retries or fallback");
            }
        }
    }
#endif
    public static void Main(string[] args){
#if FR_DIRECT_MEDIA
        DirectMedia().GetAwaiter().GetResult();
        Console.WriteLine("PASS direct Firestore uploads and downloads, pinned target, private credentials, limits and no fallback");
#else
        Media().GetAwaiter().GetResult();
        Test().GetAwaiter().GetResult();
        History().GetAwaiter().GetResult();
        Console.WriteLine("PASS Windows push transport, Connection: close, delayed reply, expiry, one request per attempt, error codes and privacy");
        Console.WriteLine("PASS desktop history, bounded page, grant binding, strict response and batched acknowledgements");
        Console.WriteLine("PASS media operations, 8 MiB attachment cap, 72 hour expiry, chunk limits and strict replies");
#endif
        File.WriteAllText(args[0],PushBridge.Startup("http://127.0.0.1:57861/test/"));
    }
}
