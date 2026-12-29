package app.frameroom.companion;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;
import static app.frameroom.companion.PushRelay.*;

public final class PushMediaAndroidTest {
    private static final long NOW=1800000000000L, END=NOW+259205000L;
    private static final String ID="1".repeat(32), SECRET="a".repeat(64), HASH="b".repeat(64);
    private static JSONObject request(String op){
        return obj("op",op,"id",ID,"secret",SECRET);
    }
    private static JSONObject start(){
        return obj("op","mediaStart","id",ID,"secret",SECRET,"target",HASH,"grant",SECRET,"kind","voice",
            "size",8388608,"until",END,"readers",new JSONArray().put(HASH).put(SECRET).put("c".repeat(64)));
    }
    private static JSONObject field(JSONObject source,String key,Object value)throws Exception{
        return source.put(key,value);
    }
    private static JSONObject put(Object body){
        return obj("op","mediaPut","id",ID,"secret",SECRET,"index",15,"body",body);
    }
    private static void reject(JSONObject request){
        try{mediaRequest(request,NOW);throw new AssertionError("accepted invalid request");}
        catch(IllegalArgumentException expected){}
    }
    private static void rejectReply(String op,JSONObject reply){
        try{mediaResponse(op,reply);throw new AssertionError("accepted invalid reply");}
        catch(IOException expected){assert error(expected).equals("relay");}
    }
    private static final String ORIGIN="https://upload.invalid";
    private static final String PROJECT="synthetic-tests",TOKEN="e30.e30.AAAA";
    private static final String ROOT="projects/"+PROJECT+"/databases/(default)/documents";
    private static final String BASE="https://firestore.googleapis.com/v1/",COMMIT=BASE+ROOT+":commit";
    private static final String PART="12345678-1234-4abc-b123-123456789abc_15",NAME=ROOT+"/frMediaPartsV1/"+PART;
    private static final ArrayDeque<Exchange> exchanges=new ArrayDeque<>();
    private static final class Exchange extends HttpsURLConnection {
        boolean stall;
        int pause;
        String mime="application/json; charset=UTF-8";
        final byte[] response;
        final AtomicInteger closes=new AtomicInteger();
        final CountDownLatch closed=new CountDownLatch(1);
        final ByteArrayOutputStream received=new ByteArrayOutputStream();
        boolean opened;
        Exchange(String address,int status,JSONObject reply)throws Exception{
            super(new URL(address));responseCode=status;
            response=reply.toString().getBytes(StandardCharsets.UTF_8);
            exchanges.add(this);
        }
        Exchange(boolean stall)throws Exception{
            this(ORIGIN+"/v1",200,obj("ok",true,"state","ready"));this.stall=stall;
        }
        public void connect(){}
        public void disconnect(){closes.incrementAndGet();closed.countDown();}
        public boolean usingProxy(){return false;}
        public String getCipherSuite(){return "";}
        public Certificate[] getLocalCertificates(){return null;}
        public Certificate[] getServerCertificates(){return null;}
        public OutputStream getOutputStream(){
            assert !opened&&getDoOutput()&&"POST".equals(getRequestMethod());
            assert "close".equals(getRequestProperty("Connection"));
            assert !getUseCaches()&&!getInstanceFollowRedirects()&&fixedContentLength>0;
            opened=true;
            if(!stall)return received;
            return new OutputStream(){
                public void write(int b)throws IOException{
                    try{
                        if(!closed.await(3,TimeUnit.SECONDS))throw new AssertionError("Write was never cancelled");
                    }catch(InterruptedException e){throw new AssertionError(e);}
                    throw new IOException("Connection closed during upload");
                }
            };
        }
        public int getResponseCode(){
            assert !stall&&!getUseCaches()&&!getInstanceFollowRedirects();
            assert "close".equals(getRequestProperty("Connection"));
            if(getURL().getHost().equals("firestore.googleapis.com")){
                assert ("Bearer "+TOKEN).equals(getRequestProperty("Authorization"));
                assert !received.toString().contains(TOKEN)&&!received.toString().contains(SECRET);
            }else{
                assert getRequestProperty("Authorization")==null;
                assert !received.toString().contains(TOKEN);
            }
            if("GET".equals(getRequestMethod()))assert !getDoOutput()&&!opened&&received.size()==0;
            else assert opened&&received.size()==fixedContentLength;
            if(pause>0)try{Thread.sleep(pause);}catch(InterruptedException e){throw new AssertionError();}
            return responseCode;
        }
        public int getContentLength(){return response.length;}
        public String getContentType(){return mime;}
        public InputStream getInputStream(){return new ByteArrayInputStream(response);}
    }
    private static void transport()throws Exception{
        URL.setURLStreamHandlerFactory(protocol->new URLStreamHandler(){
            protected URLConnection openConnection(URL url){
                Exchange expected=exchanges.remove();
                assert url.toString().equals(expected.getURL().toString()):"Unexpected destination";
                return expected;
            }
        });
        PushRelay relay=new PushRelay(ORIGIN,200);
        Exchange first=new Exchange(false),blocked=new Exchange(true),last=new Exchange(false),ordinary=new Exchange(false);
        JSONObject request=put("A".repeat(5499)); // 4096 bytes plus nonce and tag
        assert "ready".equals(relay.media(request).opt("state"));
        assert first.received.toString("UTF-8").equals(request.toString());
        try{relay.media(request);throw new AssertionError("Stalled write accepted");}
        catch(IOException failed){assert error(failed).equals("timeout")&&retryable(error(failed));}
        assert blocked.opened&&blocked.closes.get()==1;
        assert first.closes.get()==1&&!last.opened:"Stale timer or unexpected retry";
        assert "ready".equals(relay.media(put("A".repeat(699088))).opt("state"));
        assert last.closes.get()==1;
        relay.post(obj("op","pull","owner",SECRET));
        assert ordinary.closes.get()==1&&exchanges.isEmpty();
        System.out.println("PASS Android fresh POSTs, exact body, cancelled stalled write, no retry and subsequent upload");
    }
    private static JSONObject permit(int size,boolean last){
        return obj("ok",true,"firestore",obj("project",PROJECT,"part",PART,"token",TOKEN,"bytes",size,"last",last));
    }
    private static Exchange worker(JSONObject response)throws Exception{
        return new Exchange(ORIGIN+"/v1",200,response);
    }
    private static JSONObject document(String name,String data){
        return obj("name",name,"fields",obj("ciphertext",obj("bytesValue",data)));
    }
    private static JSONObject committed(){
        return obj("writeResults",new JSONArray().put(obj()).put(obj()),"commitTime","2026-01-01T00:00:00Z");
    }
    private static void fails(PushRelay relay,JSONObject request,String expected)throws Exception{
        try{relay.media(request);throw new AssertionError("Unexpected direct transfer success");}
        catch(IOException failed){
            assert expected.equals(error(failed))&&!failed.toString().contains(TOKEN);
            if("network".equals(expected))assert retryable(error(failed));
        }
        assert exchanges.isEmpty();
    }
    private static void direct()throws Exception{
        PushRelay relay=new PushRelay(ORIGIN,PROJECT);
        JSONObject get=field(request("mediaGet"),"index",15);
        for(int size:new int[]{29,30,31,524316}){
            boolean last=size!=524316;
            byte[] raw=new byte[size];Arrays.fill(raw,size==31?(byte)251:(byte)255);
            String standard=Base64.getEncoder().encodeToString(raw);
            String url=Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
            Exchange ask=worker(permit(size,last)),commit=new Exchange(COMMIT,200,committed());
            JSONObject result=relay.media(put(url));
            assert result.length()==1&&(last?"ready":"pending").equals(result.opt("state"));
            assert ask.received.toString("UTF-8").equals(obj("op","mediaPut","id",ID,"secret",SECRET,"index",15,"direct",true).toString());
            JSONObject expected=obj("writes",new JSONArray()
                .put(obj("update",document(NAME,standard),"currentDocument",obj("exists",false)))
                .put(obj("update",obj("name",ROOT+"/frMediaV1/"+ID,"fields",obj("cursor",obj("integerValue","16"))),
                    "updateMask",obj("fieldPaths",new JSONArray().put("cursor")),"currentDocument",obj("exists",true))));
            assert commit.received.toString("UTF-8").equals(expected.toString().replace("\\/","/"));
            assert commit.received.size()<704*1024;
            ask=worker(permit(size,last));
            Exchange read=new Exchange(BASE+NAME,200,document(NAME,standard));
            if(!last)assert read.response.length>704*1024:"Expected escaped slash expansion";
            JSONObject downloaded=relay.media(get);
            assert ask.received.toString("UTF-8").equals(obj("op","mediaGet","id",ID,"secret",SECRET,"index",15,"direct",true).toString());
            assert "GET".equals(read.getRequestMethod())&&downloaded.length()==1&&url.equals(downloaded.opt("body"));
            assert exchanges.isEmpty();
        }
        JSONObject upload=put("A".repeat(39));
        reject(field(put("A".repeat(39)),"direct",true));
        reject(field(field(request("mediaGet"),"index",0),"direct",true));
        fails(new PushRelay(ORIGIN,"bad/project"),upload,"config");
        JSONObject zero=permit(29,true);
        field(zero.optJSONObject("firestore"),"part",PART.replace("_15","_0"));
        worker(zero);
        Exchange initial=new Exchange(COMMIT,200,committed());
        assert relay.media(field(put("A".repeat(39)),"index",0)).length()==1;
        assert initial.received.toString("UTF-8").contains("\"integerValue\":\"1\"");
        for(String state:new String[]{"pending","ready","ack"}){
            worker(obj("ok",true,"state",state));assert state.equals(relay.media(upload).opt("state"));
        }
        worker(obj("ok",true,"state","limited","level",4));
        assert "limited".equals(relay.media(get).opt("state"));
        worker(obj("ok",true,"body","A".repeat(39)));fails(relay,get,"relay");
        worker(permit(29,true));fails(new PushRelay(ORIGIN),get,"relay");
        worker(permit(30,true));fails(relay,upload,"relay");
        worker(permit(29,false));fails(relay,get,"relay");
        worker(field(permit(29,true),"extra",1));fails(relay,get,"relay");
        for(Object[] bad:new Object[][]{
            {"project","another-project"},{"project",PROJECT+"/more"},{"extra",true},{"part",PART+"/x"},
            {"part",PART.replace("_15","_1")},{"part",PART.replace("_15","_015")},{"part",PART.toUpperCase()},
            {"part",PART.replace("-4abc","-1abc")},{"part",PART.replace("-b123","-f123")},
            {"last","true"},{"bytes",28},{"bytes",524317},{"bytes","29"},{"bytes",29.1},
            {"token","x.y"},{"token","x..z"},{"token",TOKEN+"="},{"token",TOKEN+"\r\n"},{"token","X".repeat(4096)+".a.a"}}){
            JSONObject p=permit(29,true);
            field(p.optJSONObject("firestore"),(String)bad[0],bad[1]);
            worker(p);fails(relay,get,"relay");
        }
        for(String data:new String[]{"A".repeat(39),"A".repeat(40),"A".repeat(38)+"B=","_".repeat(39)+"="}){
            worker(permit(29,true));new Exchange(BASE+NAME,200,document(NAME,data));fails(relay,get,"relay");
        }
        worker(permit(29,true));new Exchange(BASE+NAME,200,document(NAME+"x","A".repeat(39)+"="));fails(relay,get,"relay");
        worker(permit(29,true));new Exchange(COMMIT,200,committed()).mime="text/html";fails(relay,upload,"relay");
        worker(permit(29,true));new Exchange(BASE+NAME,200,document(NAME,"A".repeat(39)+"=")).mime=null;fails(relay,get,"relay");
        for(JSONObject response:new JSONObject[]{obj("writeResults",new JSONArray().put(obj()).put(obj())),
                obj("commitTime","  ","writeResults",new JSONArray().put(obj()).put(obj())),
                obj("commitTime","2026-01-01T00:00:00Z","writeResults",new JSONArray().put(obj()))}){
            worker(permit(29,true));new Exchange(COMMIT,200,response);fails(relay,upload,"relay");
        }
        for(int status:new int[]{401,403,409,302}){
            String error=status==302?"http302":"network";
            worker(permit(29,true));new Exchange(COMMIT,status,obj());fails(relay,upload,error);
            worker(permit(29,true));new Exchange(BASE+NAME,status,obj());fails(relay,get,error);
        }
        new Exchange(ORIGIN+"/v1",403,obj());fails(relay,get,"http403");
        Exchange slow=worker(permit(29,true)),blocked=new Exchange(COMMIT,200,committed());
        slow.pause=120;blocked.stall=true;
        fails(new PushRelay(ORIGIN,PROJECT,500),upload,"timeout");
        assert blocked.getConnectTimeout()<=400&&blocked.closes.get()==1:"Deadline was reset between services";
        System.out.println("PASS direct Firestore, pinned routes, one-shot authorization, exact commit, escaped base64, failure isolation and shared deadline");
    }
    public static void main(String[] args)throws Exception{
        String card="A".repeat(65536);
        long revision=System.currentTimeMillis()*2;
        JSONObject getCard=obj("op","profileGet","target",HASH,"grant",SECRET);
        assert profileRequest(getCard).length()==3;
        assert profileRequest(obj("op","profilePut","target",HASH,"grant",SECRET,"revision",revision,"body",card)).length()==5;
        assert profileResponse("profileGet",obj("ok",true,"revision",revision,"body",card)).length()==2;
        try{profileRequest(getCard.put("owner",SECRET));throw new AssertionError("card extra field");}
        catch(IllegalArgumentException expected){}
        try{profileResponse("profileGet",obj("ok",true,"revision",revision,"body",card+"AAAA"));throw new AssertionError("card too large");}
        catch(IllegalArgumentException expected){}
        String max="A".repeat(699088);
        assert mediaRequest(start(),NOW).length()==9;
        JSONObject resumed=mediaRequest(field(start(),"resume",true),NOW);
        assert resumed.length()==10&&Boolean.TRUE.equals(resumed.opt("resume"));
        for(Object value:new Object[]{false,1,"true",new JSONObject()})reject(field(start(),"resume",value));
        reject(field(field(start(),"resume",true),"extra",true));
        reject(field(put(max),"resume",true));
        reject(field(field(request("mediaGet"),"index",0),"resume",true));
        reject(field(request("mediaAck"),"resume",true));
        for(String kind:new String[]{"photo","file","voice"})mediaRequest(field(start(),"kind",kind),NOW);
        mediaRequest(field(start(),"size",1),NOW);
        mediaRequest(put(max),NOW);
        mediaRequest(put("A".repeat(39)),NOW);
        mediaRequest(field(request("mediaGet"),"index",0),NOW);
        mediaRequest(request("mediaAck"),NOW);
        reject(request("send"));
        reject(field(start(),"owner",SECRET));
        reject(field(start(),"secret",123));
        reject(field(start(),"id",HASH));
        reject(field(start(),"target","x".repeat(64)));
        reject(field(start(),"grant",""));
        reject(field(start(),"kind","channel"));
        reject(field(start(),"readers",new JSONArray()));
        reject(field(start(),"readers",new JSONArray().put(HASH).put(HASH)));
        reject(field(start(),"readers",new JSONArray().put(ID)));
        reject(field(start(),"readers",new JSONArray().put(HASH).put(SECRET).put(ID+ID).put("d".repeat(64))));
        for(Object size:new Object[]{0,-1,8388609,"1",1.5,true})reject(field(start(),"size",size));
        for(Object until:new Object[]{NOW,END+1,Double.MAX_VALUE})reject(field(start(),"until",until));
        for(Object index:new Object[]{-1,16,"0",0.25,false})reject(field(put(max),"index",index));
        for(Object body:new Object[]{"A".repeat(38),"A".repeat(41),"A".repeat(38)+"B","A".repeat(41)+"B",
                max+"AAAA",max.substring(1)+"=",HASH+" /",true}){
            reject(put(body));rejectReply("mediaGet",obj("ok",true,"body",body));
        }
        assert mediaResponse("mediaGet",obj("ok",true,"body",max)).length()==1;
        rejectReply("mediaGet",obj("ok",true,"body",max,"extra",SECRET));
        assert mediaResponse("mediaAck",obj("ok",true,"state","ack")).length()==1;
        assert mediaResponse("mediaStart",obj("ok",true,"state","pending","level",0)).length()==2;
        for(int next=0;next<=15;next++){
            JSONObject response=mediaResponse("mediaStart",obj("ok",true,"state","pending","level",1,"next",next));
            assert response.length()==3&&((Number)response.opt("next")).intValue()==next;
        }
        for(Object next:new Object[]{-1,16,0.5,true,"0"})
            rejectReply("mediaStart",obj("ok",true,"state","pending","level",1,"next",next));
        for(String state:new String[]{"ready","ack","limited"})
            rejectReply("mediaStart",obj("ok",true,"state",state,"level",1,"next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","level",5,"next",0));
        rejectReply("mediaStart",obj("ok",true,"state","pending","level",1,"next",0,"extra",1));
        rejectReply("mediaPut",obj("ok",true,"state","pending","level",1,"next",0));
        rejectReply("mediaPut",obj("ok",true,"state","pending","next",0));
        rejectReply("mediaGet",obj("ok",true,"body",max,"next",0));
        rejectReply("mediaAck",obj("ok",true,"state","ack","next",0));
        assert mediaResponse("mediaPut",obj("ok",true,"state","ready")).length()==1;
        for(String op:new String[]{"mediaGet","mediaPut","mediaStart"})
            assert mediaResponse(op,obj("ok",true,"state","limited","level",4)).length()==2;
        rejectReply("mediaGet",obj("ok",true,"state","limited","level",3));
        rejectReply("mediaGet",obj("ok",false,"body",max));
        rejectReply("mediaAck",obj("ok",true,"state","ready"));
        rejectReply("mediaPut",obj("ok",true,"state","missing"));
        rejectReply("mediaStart",obj("ok",true,"state","ack","level",5));
        transport();
        direct();
        System.out.println("PASS Android attachment request and response validation, size, TTL, readers and field isolation");
    }
}
