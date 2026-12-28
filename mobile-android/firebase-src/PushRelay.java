package app.frameroom.companion;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.net.MalformedURLException;
import java.util.concurrent.TimeoutException;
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
    final String endpoint;
    PushRelay(String base){this.endpoint=base;}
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
        int limit="pull".equals(request.optString("op"))?900000:45000;
        HttpsURLConnection h=(HttpsURLConnection)new URL(endpoint+"/v1").openConnection();
        try{
            h.setConnectTimeout(connect);h.setReadTimeout(read);
            h.setInstanceFollowRedirects(false);h.setUseCaches(false);
            h.setRequestMethod("POST");h.setDoOutput(true);
            h.setRequestProperty("Content-Type","application/json; charset=utf-8");
            h.setRequestProperty("Accept","application/json");
            byte[] bytes=request.toString().getBytes(StandardCharsets.UTF_8);
            h.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream stream=h.getOutputStream()){stream.write(bytes);}
            int status=h.getResponseCode();
            if(status!=200)throw new Failure(status>=100&&status<=599?"http"+status:"relay");
            if(h.getContentLength()>limit)throw new Failure("relay");
            try(InputStream stream=h.getInputStream()){
                ByteArrayOutputStream all=new ByteArrayOutputStream();
                byte[] data=new byte[8192];
                for(int n;(n=stream.read(data))!=-1;){
                    if(n+all.size()>limit)throw new Failure("relay");
                    all.write(data,0,n);
                }
                JSONObject response=new JSONObject(all.toString("UTF-8"));
                if(!Boolean.TRUE.equals(response.opt("ok")))throw new Failure("relay");
                return response;
            }
        }finally{h.disconnect();}
    }
    String outgoing(JSONObject request) throws Exception {
        String op=request.getString("op"),target=request.getString("target"),grant=request.getString("grant"),id=request.getString("id");
        if(!op.matches("send|status|cancel")||!PushCodec.identity(target)||!PushCodec.identity(grant)||!PushCodec.id(id))
            throw new IllegalArgumentException();
        JSONObject clean=obj("op",op,"target",target,"grant",grant,"id",id);
        if("send".equals(op)){
            String kind=request.getString("kind"),body=request.getString("body");
            long until=request.getLong("until");
            if(!PushCodec.valid(kind,id,grant,until,System.currentTimeMillis())||body.length()>24576||
                !body.matches("[a-zA-Z0-9_-]{39,}"))throw new IllegalArgumentException();
            clean.put("kind",kind).put("until",until).put("body",body);
        }
        String state=post(clean).optString("state","");
        return state.matches("pending|ack|missing")?state:"";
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
        if("call".equals(kind)){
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
