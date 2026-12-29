package app.frameroom.companion;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.net.MalformedURLException;
import java.util.Base64;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.SSLException;
import android.os.SystemClock;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

/** Requests never follow redirects, accept an endpoint from a peer, or
 * return relay-controlled objects to the WebView without selecting fields. */
final class PushRelay {
    // A deadline for each of the two attachment workers, never an upload retry.
    private static final ScheduledThreadPoolExecutor deadlines=new ScheduledThreadPoolExecutor(2,task->{
        Thread t=new Thread(task,"FrameRoom-UploadTimeout");t.setDaemon(true);return t;
    });
    static {deadlines.setRemoveOnCancelPolicy(true);}
    private final int putMillis;
    private final String mediaProject;
    final String endpoint;
    PushRelay(String base){this(base,"",39000);}
    PushRelay(String base,String project){this(base,project,39000);}
    PushRelay(String base,int putMillis){this(base,"",putMillis);}
    PushRelay(String base,String project,int putMillis){
        if(putMillis<1||putMillis>39000)throw new IllegalArgumentException();
        this.endpoint=base;this.putMillis=putMillis;this.mediaProject=project==null?"":project;
    }
    static JSONObject obj(Object... fields){
        JSONObject o=new JSONObject();
        try{
            for(int i=0;i<fields.length;i+=2)o.put((String)fields[i],fields[i+1]);
        }catch(JSONException invalid){throw new IllegalArgumentException();}
        return o;
    }
    private static final class Failure extends IOException {
        final String code;
        Failure(String code){this.code=code;}
    }
    // Never pass arbitrary server responses, exception messages, headers, URLs
    // or credentials to WebView / dumpsys. Only fixed, non-identifying codes.
    static String error(Throwable error){
        String fallback="internal";
        Throwable cause=error;
        for(int depth=0;depth<8&&cause!=null;depth++,cause=cause.getCause()){
            if(cause instanceof Failure)return ((Failure)cause).code;
            if(cause instanceof UnknownHostException)return "dns";
            if(cause instanceof SocketTimeoutException||cause instanceof TimeoutException)return "timeout";
            if(cause instanceof SSLException)return "tls";
            if(cause instanceof MalformedURLException)return "config";
            if(cause instanceof JSONException)return "relay";
            if(cause instanceof IOException)fallback="network";
        }
        return fallback;
    }
    static boolean retryable(String code){
        return code.matches("timeout|network|dns|http(408|425|429|500|502|503|504)");
    }
    JSONObject post(JSONObject request) throws IOException,JSONException {
        // Initial registration can include a cold token exchange at the
        // relay. It runs outside the short FCM callback and can wait longer.
        if("bind".equals(request.optString("op")))return post(request,4000,7000);
        return post(request,2300,3100);
    }
    private JSONObject post(JSONObject request,int connect,int read) throws IOException,JSONException {
        String op=request.optString("op");
        int limit="pull".equals(op)?900000:"mediaGet".equals(op)?704*1024:"profileGet".equals(op)?66*1024:45000;
        long until="mediaPut".equals(op)?SystemClock.elapsedRealtime()+putMillis:0;
        return exchange(endpoint+"/v1",request,null,limit,connect,read,until);
    }
    // Only directPart() supplies a token, and only to a fixed Google host.
    private JSONObject exchange(String address,JSONObject request,String token,int limit,int connect,int read,long until)
            throws IOException,JSONException {
        byte[] bytes=null;
        if(request!=null){
            String json=request.toString();
            // Android's JSONObject escapes '/' even inside standard base64.
            // The commit contains only fixed keys, safe names and base64.
            if(token!=null)json=json.replace("\\/","/");
            bytes=json.getBytes(StandardCharsets.UTF_8);
        }
        long left=until==0?0:until-SystemClock.elapsedRealtime();
        if(until!=0&&left<=0)throw new Failure("timeout");
        HttpsURLConnection h=(HttpsURLConnection)new URL(address).openConnection();
        AtomicBoolean expired=new AtomicBoolean();
        ScheduledFuture<?> deadline=null;
        try{
            h.setConnectTimeout(until==0?connect:(int)Math.min(left,connect));
            h.setReadTimeout(until==0?read:(int)Math.min(left,read));
            h.setInstanceFollowRedirects(false);h.setUseCaches(false);
            h.setRequestMethod(bytes==null?"GET":"POST");
            h.setRequestProperty("Connection","close");
            h.setRequestProperty("Accept","application/json");
            if(token!=null)h.setRequestProperty("Authorization","Bearer "+token);
            // Connect/read timeouts alone do not bound a blocked HTTP write.
            if(until!=0)deadline=deadlines.schedule(()->{
                expired.set(true);h.disconnect();
            },left,TimeUnit.MILLISECONDS);
            if(bytes!=null){
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type","application/json; charset=utf-8");
                h.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream stream=h.getOutputStream()){stream.write(bytes);}
            }
            if(expired.get())throw new Failure("timeout");
            int status=h.getResponseCode();
            // An expired grant or a racing commit must resume through the
            // Worker with a fresh cursor. Never replay the same credential.
            if(token!=null&&(status==401||status==403||status==409))throw new Failure("network");
            if(status!=200)throw new Failure(status>=100&&status<=599?"http"+status:"relay");
            if(token!=null){
                String type=h.getContentType();
                if(type==null||!"application/json".equalsIgnoreCase(type.split(";",2)[0].trim()))throw new Failure("relay");
            }
            if(h.getContentLength()>limit)throw new Failure("relay");
            try(InputStream stream=h.getInputStream()){
                ByteArrayOutputStream all=new ByteArrayOutputStream();
                byte[] data=new byte[8192];
                for(int n;(n=stream.read(data))!=-1;){
                    if(n+all.size()>limit)throw new Failure("relay");
                    all.write(data,0,n);
                }
                JSONObject response=new JSONObject(all.toString("UTF-8"));
                if(token==null&&!Boolean.TRUE.equals(response.opt("ok")))throw new Failure("relay");
                if(expired.get()||until!=0&&SystemClock.elapsedRealtime()>=until)throw new Failure("timeout");
                return response;
            }
        }catch(IOException|JSONException failed){
            if(expired.get())throw new Failure("timeout");
            throw failed;
        }finally{
            if(deadline!=null)deadline.cancel(false);
            if(!expired.get())h.disconnect();
        }
    }
    String outgoing(JSONObject request) throws Exception {
        String op=request.getString("op"),target=request.getString("target"),grant=request.getString("grant"),id=request.getString("id");
        if(!op.matches("send|status|cancel")||!PushCodec.identity(target)||!PushCodec.identity(grant)||!PushCodec.id(id))
            throw new IllegalArgumentException();
        JSONObject clean=obj("op",op,"target",target,"grant",grant,"id",id);
        if("send".equals(op)){
            String kind=request.getString("kind"),body=request.getString("body");
            long until=request.getLong("until");
            if(!PushCodec.validForSend(kind,id,grant,until,System.currentTimeMillis())||body.length()>24576||
                !body.matches("[a-zA-Z0-9_-]{39,}"))throw new IllegalArgumentException();
            clean.put("kind",kind).put("until",until).put("body",body);
        }
        String state=post(clean).optString("state","");
        return state.matches("pending|ack|missing")?state:"";
    }
    // The attachment channel accepts only ciphertext and the capabilities for
    // this object. Never pass arbitrary JS fields or a peer-supplied URL along.
    private static String string(Object value){
        if(!(value instanceof String))throw new IllegalArgumentException();
        return (String)value;
    }
    private static long integer(Object value,long min,long max){
        if(!(value instanceof Integer||value instanceof Long))throw new IllegalArgumentException();
        long n=((Number)value).longValue();
        if(n<min||n>max)throw new IllegalArgumentException();
        return n;
    }
    private static String chunk(Object value){
        String body=string(value);
        // 1 byte to 512 KiB plus a 12-byte nonce and a 16-byte tag.
        int n=body.length();
        if(n<39||n>699088||n%4==1||!body.matches("[A-Za-z0-9_-]+"))throw new IllegalArgumentException();
        char last=body.charAt(n-1);
        if(n%4==2&&"AQgw".indexOf(last)<0||n%4==3&&"AEIMQUYcgkosw048".indexOf(last)<0)
            throw new IllegalArgumentException();
        return body;
    }
    private static String cardBody(Object value){
        if(string(value).length()>65536)throw new IllegalArgumentException();
        return chunk(value);
    }
    static JSONObject profileRequest(JSONObject request){
        String op=string(request.opt("op")),target=string(request.opt("target")),grant=string(request.opt("grant"));
        boolean put="profilePut".equals(op);
        if(!put&&!"profileGet".equals(op)&&!"profileHead".equals(op)||
            !PushCodec.identity(target)||!PushCodec.identity(grant)||request.length()!=(put?5:3))
            throw new IllegalArgumentException();
        return put?obj("op",op,"target",target,"grant",grant,"revision",
            integer(request.opt("revision"),1,9007199254740991L),"body",cardBody(request.opt("body"))):
            obj("op",op,"target",target,"grant",grant);
    }
    static JSONObject profileResponse(String op,JSONObject value){
        long revision=integer(value.opt("revision"),0,9007199254740991L);
        boolean body="profileGet".equals(op)&&revision!=0;
        if(!Boolean.TRUE.equals(value.opt("ok"))||value.length()!=(body?3:2))throw new IllegalArgumentException();
        return body?obj("revision",revision,"body",cardBody(value.opt("body"))):obj("revision",revision);
    }
    JSONObject profile(JSONObject request) throws IOException,JSONException {
        JSONObject clean=profileRequest(request);
        return profileResponse(clean.optString("op"),post(clean,5000,14000));
    }
    static JSONObject mediaRequest(JSONObject request,long now){
        String op=string(request.opt("op")),id=string(request.opt("id")),secret=string(request.opt("secret"));
        if(!PushCodec.id(id)||!PushCodec.identity(secret))throw new IllegalArgumentException();
        switch(op){
            case "mediaStart":{
                String target=string(request.opt("target")),grant=string(request.opt("grant")),kind=string(request.opt("kind"));
                long size=integer(request.opt("size"),1,8*1024*1024),until=integer(request.opt("until"),now+1,now+3L*86400000+5000);
                JSONArray readers=request.optJSONArray("readers");
                boolean resume=Boolean.TRUE.equals(request.opt("resume"));
                if(request.length()!=(resume?10:9)||!PushCodec.identity(target)||!PushCodec.identity(grant)||
                    !kind.matches("photo|voice|file")||readers==null||readers.length()<1||readers.length()>3)
                    throw new IllegalArgumentException();
                for(int i=0;i<readers.length();i++){
                    String reader=string(readers.opt(i));
                    if(!PushCodec.identity(reader))throw new IllegalArgumentException();
                    for(int j=0;j<i;j++)if(reader.equals(readers.opt(j)))throw new IllegalArgumentException();
                }
                // Keep the original nine fields for callers that did not opt in.
                if(resume)return obj("op",op,"id",id,"secret",secret,"target",target,"grant",grant,
                    "size",size,"until",until,"kind",kind,"readers",readers,"resume",true);
                return obj("op",op,"id",id,"secret",secret,"target",target,"grant",grant,
                    "size",size,"until",until,"kind",kind,"readers",readers);
            }
            case "mediaGet":
            case "mediaPut":{
                boolean put="mediaPut".equals(op);
                if(request.length()!=(put?5:4))throw new IllegalArgumentException();
                long index=integer(request.opt("index"),0,15);
                return put?obj("op",op,"id",id,"secret",secret,"index",index,"body",chunk(request.opt("body"))):
                    obj("op",op,"id",id,"secret",secret,"index",index);
            }
            case "mediaAck":
                if(request.length()==3)return obj("op",op,"id",id,"secret",secret);
                break;
        }
        throw new IllegalArgumentException();
    }
    static JSONObject mediaResponse(String op,JSONObject response) throws IOException {
        try{
            if(!Boolean.TRUE.equals(response.opt("ok")))throw new IllegalArgumentException();
            int fields=response.length();
            if("mediaGet".equals(op)&&fields==2&&response.has("body")){
                return obj("body",chunk(response.opt("body")));
            }
            String state=string(response.opt("state"));
            switch(op){
                case "mediaStart":
                case "mediaPut":
                    if(!state.matches("pending|ready|ack|limited"))throw new IllegalArgumentException();
                    if("mediaStart".equals(op)&&"pending".equals(state)&&fields==4)
                        return obj("state",state,"level",integer(response.opt("level"),0,4),
                            "next",integer(response.opt("next"),0,15));
                    if("mediaPut".equals(op)&&!"limited".equals(state)){
                        if(fields==2)return obj("state",state);
                    }else if(fields==3)return obj("state",state,"level",integer(response.opt("level"),0,4));
                    break;
                case "mediaGet":
                    if(fields==3&&"limited".equals(state))return obj("state",state,"level",integer(response.opt("level"),4,4));
                    break;
                case "mediaAck":
                    if(fields==2&&"ack".equals(state))return obj("state",state);
                    break;
            }
        }catch(IllegalArgumentException invalid){/* Reject invalid fields without exposing the relay reply. */}
        throw new Failure("relay");
    }
    JSONObject media(JSONObject request) throws IOException,JSONException {
        long deadline=SystemClock.elapsedRealtime()+putMillis;
        JSONObject clean=mediaRequest(request,System.currentTimeMillis());
        String op=clean.optString("op");
        if(mediaProject.isEmpty()||!("mediaPut".equals(op)||"mediaGet".equals(op)))
            return mediaResponse(op,post(clean,6000,33000));
        if(!mediaProject.matches("[a-z][a-z0-9-]{4,28}[a-z0-9]"))throw new Failure("config");
        try{
            return directPart(clean,deadline);
        }catch(IllegalArgumentException|JSONException invalid){
            // Neither service may supply fields, tokens or exception text to JS.
            throw new Failure("relay");
        }
    }
    private JSONObject directPart(JSONObject request,long deadline) throws IOException,JSONException {
        String op=request.optString("op"),id=request.optString("id");
        boolean put="mediaPut".equals(op);
        int index=(int)integer(request.opt("index"),0,15);
        JSONObject ask=obj("op",op,"id",id,"secret",request.opt("secret"),"index",index,"direct",true);
        JSONObject permit=exchange(endpoint+"/v1",ask,null,8192,6000,33000,deadline);
        if(!permit.has("firestore")){
            // A completed write needs no second transfer. A GET may be limited,
            // but a relay body must never silently switch the transport.
            String state=string(permit.opt("state"));
            if(put?!state.matches("pending|ready|ack"):!"limited".equals(state))throw new Failure("relay");
            return mediaResponse(op,permit);
        }
        JSONObject ticket=permit.optJSONObject("firestore");
        if(permit.length()!=2||ticket==null||ticket.length()!=5||!mediaProject.equals(ticket.opt("project")))
            throw new Failure("relay");
        String part=string(ticket.opt("part")),token=string(ticket.opt("token"));
        int size=(int)integer(ticket.opt("bytes"),29,524316);
        if(!part.matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}_"+index)||
           token.length()>4096||!token.matches("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+")||
           !(ticket.opt("last") instanceof Boolean))throw new Failure("relay");
        boolean last=Boolean.TRUE.equals(ticket.opt("last"));
        if(!last&&size!=524316)throw new Failure("relay");
        String root="projects/"+mediaProject+"/databases/(default)/documents";
        String host="https://firestore.googleapis.com/v1/",name=root+"/frMediaPartsV1/"+part;
        if(put){
            String body=string(request.opt("body")); // already validated canonical base64url
            if(body.length()!=(size*4+2)/3)throw new Failure("relay");
            String data=body.replace('-','+').replace('_','/')+"==".substring(0,(3-size%3)%3);
            JSONObject write=obj("update",obj("name",name,"fields",obj("ciphertext",obj("bytesValue",data))),
                "currentDocument",obj("exists",false));
            JSONObject advance=obj("update",obj("name",root+"/frMediaV1/"+id,
                "fields",obj("cursor",obj("integerValue",String.valueOf(index+1)))),
                "updateMask",obj("fieldPaths",new JSONArray().put("cursor")),"currentDocument",obj("exists",true));
            JSONObject batch=obj("writes",new JSONArray().put(write).put(advance));
            JSONObject result=exchange(host+root+":commit",batch,token,8192,6000,33000,deadline);
            JSONArray writes=result.optJSONArray("writeResults");
            if(string(result.opt("commitTime")).trim().isEmpty()||writes==null||writes.length()!=2||
               !(writes.opt(0) instanceof JSONObject)||!(writes.opt(1) instanceof JSONObject))throw new Failure("relay");
            return obj("state",last?"ready":"pending");
        }
        // Bound even the worst case where a JSON encoder escaped every slash.
        JSONObject doc=exchange(host+name,null,token,2*704*1024,6000,33000,deadline);
        JSONObject fields=doc.optJSONObject("fields"),cipher=fields==null?null:fields.optJSONObject("ciphertext");
        if(!name.equals(doc.opt("name"))||cipher==null||fields.length()!=1||cipher.length()!=1)throw new Failure("relay");
        String data=string(cipher.opt("bytesValue"));
        if(data.length()!=4*((size+2)/3))throw new Failure("relay");
        byte[] bytes=Base64.getDecoder().decode(data);
        if(bytes.length!=size||!Base64.getEncoder().encodeToString(bytes).equals(data))throw new Failure("relay");
        return obj("body",Base64.getUrlEncoder().withoutPadding().encodeToString(bytes));
    }
    // One read-only retry within the initial FCM wake. Never retry a
    // revocation, an invalid payload, a permanent HTTP failure or a POST
    // changing state. The caller also enforces a hard deadline including DNS.
    JSONObject verifyWake(JSONObject config,String kind,String id,String hash,long until,long deadline) throws Exception {
        for(int attempt=0;;attempt++){
            long left=Math.min(until-System.currentTimeMillis(),deadline-SystemClock.elapsedRealtime());
            if(left<250)throw new TimeoutException();
            int connect=(int)Math.min(1800,left*2/5);
            int read=(int)Math.min(2300,left-connect);
            try{return checked(config,kind,id,hash,until,connect,read);}
            catch(IOException failed){
                if(attempt!=0||!error(failed).matches("timeout|network|dns|http(408|500|502|503|504)")||
                   Math.min(until-System.currentTimeMillis(),deadline-SystemClock.elapsedRealtime())<800)throw failed;
                Thread.sleep(140);
            }
        }
    }
    JSONObject checked(JSONObject config,String kind,String id,String hash,long until) throws Exception {
        return checked(config,kind,id,hash,until,2300,3100);
    }
    private JSONObject checked(JSONObject config,String kind,String id,String hash,long until,int connect,int read) throws Exception {
        JSONObject peer=config.getJSONObject("peers").getJSONObject(hash);
        JSONObject item=post(obj("op","check","owner",config.getString("owner"),"grantHash",hash,"id",id),connect,read)
            .optJSONObject("item");
        if(item==null||!id.equals(item.get("id"))||!kind.equals(item.get("kind"))||
            !hash.equals(item.get("grantHash"))||until!=item.getLong("until"))throw new Failure("relay");
        JSONObject decoded=new JSONObject(PushCodec.open(peer.getString("key"),kind,id,hash,until,item.getString("body")));
        if(peer.optBoolean("history",false)){
            if(!"message".equals(kind)||!"history-v1".equals(decoded.optString("op")))throw new IllegalArgumentException();
            JSONArray rows=decoded.getJSONArray("rows");
            if(rows.length()<1||rows.length()>64)throw new IllegalArgumentException();
            String alert=decoded.optString("alert","");
            boolean found=alert.isEmpty();
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                if(!PushCodec.id(row.getString("peer"))||!PushCodec.id(row.getString("id"))||
                    !row.isNull("file")||!row.isNull("a")||row.getString("text").length()>3000)
                    throw new IllegalArgumentException();
                if(id.equals(alert)&&id.equals(row.getString("id"))&&!row.getBoolean("mine")&&row.getBoolean("unread"))
                    found=true;
            }
            if(!found)throw new IllegalArgumentException();
        }else if("call".equals(kind)){
            if(!Boolean.TRUE.equals(decoded.opt("call")))throw new IllegalArgumentException();
        }else{
            JSONObject packet=decoded.getJSONObject("packet"),body=packet.getJSONObject("body");
            if(!"begin".equals(packet.get("op"))||!"message".equals(body.get("kind"))||
                !"".equals(body.get("a"))||!body.isNull("file"))throw new IllegalArgumentException();
        }
        return decoded;
    }
    JSONArray pull(JSONObject config) throws Exception {
        JSONObject peers=config.getJSONObject("peers");
        JSONArray raw=post(obj("op","pull","owner",config.getString("owner"))).getJSONArray("items"),items=new JSONArray();
        if(raw.length()>32)throw new IllegalArgumentException();
        for(int i=0;i<raw.length();i++){
            JSONObject item=raw.getJSONObject(i);
            String kind=item.getString("kind"),id=item.getString("id"),hash=item.getString("grantHash"),body=item.getString("body");
            long until=item.getLong("until");
            if(!"message".equals(kind)||!peers.has(hash)||!PushCodec.valid(kind,id,hash,until,System.currentTimeMillis())||
                body.length()>24576||!body.matches("[a-zA-Z0-9_-]{39,}"))continue;
            items.put(obj("kind",kind,"id",id,"grantHash",hash,"body",body,"until",until));
        }
        return items;
    }
}
