package app.frameroom.companion;

import android.os.Handler;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class GithubUpdateTest {
    private static final String ROOT="https://github.com/Vitya23/FrameRoom/releases/";
    private static final String LATEST=ROOT+"latest/download/FrameRoom-Mobile.";
    private static final String TAG=ROOT+"download/v2.4.3/FrameRoom-Mobile.";
    private static final String CDN="https://release-assets.githubusercontent.com/example?asset=1";
    private static final String META="{\"versionCode\":31,\"versionName\":\"0.4.14\",\"size\":4,\"sha256\":\""+
        "a".repeat(64)+"\"}";
    private static final Thread UI=Thread.currentThread();
    private static final LinkedBlockingQueue<Response> replies=new LinkedBlockingQueue<>();
    private static final ApkUpdate installer=new ApkUpdate();
    private static JSONObject last;
    private static boolean foreground=true;
    private static final GithubUpdate updater=new GithubUpdate(new android.app.Activity(),installer,
        ()->{assert Thread.currentThread()==UI;return foreground;},m->{assert Thread.currentThread()==UI;last=m;});

    private static final class Response extends HttpsURLConnection {
        final byte[] bytes;
        final String location;
        Response(String address,int status,String content)throws Exception {
            super(new URL(address));responseCode=status;
            bytes=content.getBytes(StandardCharsets.UTF_8);
            location=status==302?content:null;
            replies.add(this);
        }
        public void connect(){}
        public void disconnect(){}
        public boolean usingProxy(){return false;}
        public String getCipherSuite(){return "";}
        public Certificate[] getLocalCertificates(){return null;}
        public Certificate[] getServerCertificates(){return null;}
        public long getContentLengthLong(){return -1;}
        public int getResponseCode(){
            assert !getInstanceFollowRedirects()&&!getUseCaches();
            assert getConnectTimeout()>0&&getReadTimeout()>0;
            assert "identity".equals(getRequestProperty("Accept-Encoding"));
            return responseCode;
        }
        public String getHeaderField(String key){assert "Location".equals(key);return location;}
        public InputStream getInputStream(){return new ByteArrayInputStream(bytes);}
    }
    private static Runnable pending()throws Exception {
        Runnable result=Handler.ui.poll(3,TimeUnit.SECONDS);
        if(result==null)throw new AssertionError("No response");
        return result;
    }
    private static void expect(String state,String reason)throws Exception {
        while(updater.busy())pending().run();
        assert state.equals(last.opt("state")):last.opt("state");
        assert java.util.Objects.equals(reason,last.opt("reason")):last.opt("reason");
        assert replies.isEmpty()&&Handler.timeout==null;
    }
    private static void check(String data,String state,String reason)throws Exception {
        new Response(LATEST+"json",200,data);
        updater.check();expect(state,reason);
    }
    public static void main(String[] args)throws Exception {
        URL.setURLStreamHandlerFactory(protocol->new URLStreamHandler(){
            protected URLConnection openConnection(URL url){
                Response next=replies.poll();
                assert next!=null&&next.getURL().toString().equals(url.toString()):"Unexpected request";
                return next;
            }
        });
        foreground=false;
        updater.check();expect("cancelled",null);
        foreground=true;
        updater.install();expect("error","missing");
        new Response(LATEST+"json",404,"");
        updater.check();expect("error","missing");
        for(String bad:new String[]{"http://github.com/x","https://other.invalid/test",
                "https://github.com:8443/x","https://user@release-assets.githubusercontent.com/x",
                TAG.replace("Vitya23","other")+"json",TAG+"apk",CDN+"#fragment"}){
            new Response(LATEST+"json",302,bad);
            updater.check();expect("error","invalid");
        }
        for(String bad:new String[]{META.replace(":31",":\"31\""),META.replace(":31",":-1"),
                META.replace(":4,",":16777217,"),META.replace(":4,",":1.5,"),
                META.replace("{","{\"size\":4,"),META.replace("0.4.14","0.4.14-beta"),
                META.replace("aaa","xx"),META+"{}",META+" ".repeat(1024)}){
            check(bad,"error","invalid");
        }
        check(META.replace(":31",":30"),"current",null);
        check(META.replace(":31",":29"),"current",null);
        installer.deny=true;
        check(META,"error","blocked");
        assert "0.4.14".equals(last.opt("version"));
        updater.install();expect("error","missing");
        installer.deny=false;
        check(META,"available",null);
        installer.deny=true;
        updater.install();expect("error","blocked");
        assert installer.offers==0;
        installer.deny=false;
        System.out.println("PASS blocked receipt stops before APK request, including stale release offers");
        new Response(LATEST+"json",302,TAG+"json");
        new Response(TAG+"json",302,CDN);
        new Response(CDN,200,META);
        updater.check();updater.check();updater.install();
        expect("available",null);
        assert "0.4.14".equals(last.opt("version"))&&installer.offers==0;
        new Response(LATEST+"apk",302,TAG+"apk");
        new Response(TAG+"apk",302,CDN);
        new Response(CDN,200,"data");
        updater.install();updater.install();
        pending().run();assert Integer.valueOf(100).equals(last.opt("progress"));
        expect("cancelled",null);assert installer.offers==1;
        for(String invalid:new String[]{"abc","abcde"}){
            check(META,"available",null);
            new Response(LATEST+"apk",200,invalid);
            updater.install();expect("error","invalid");
        }
        check(META,"available",null);
        new Response(LATEST+"apk",200,"data");
        updater.install();
        Runnable progress=pending(),finish=pending();
        updater.pause();expect("cancelled",null);
        check(META,"available",null);
        progress.run();finish.run();expect("available",null);
        assert installer.offers==1&&new android.app.Activity().getCacheDir().listFiles(
            (dir,name)->name.startsWith("fr-update-")).length==0;
        new Response(LATEST+"json",200,META);
        updater.check();Runnable late=pending();updater.reset();late.run();expect("checking",null);
        updater.install();expect("error","missing");
        new Response(LATEST+"json",200,META);
        updater.check();Runnable stale=pending();Handler.timeout.run();stale.run();expect("error","timeout");
        System.out.println("PASS GithubUpdate: fixed GitHub paths, CDN, metadata, explicit download, limits, cancellation, stale callbacks, timeout");
    }
}
