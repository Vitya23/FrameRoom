package app.frameroom.mesh;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import org.json.*;
import java.nio.charset.StandardCharsets;
import java.io.OutputStream;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** Single trusted page. Its HTTPS origin is served only from the signed APK. */
@SuppressWarnings("deprecation")
public final class Main extends Activity {
    private static final String HOST="appassets.androidplatform.net", HOME="https://"+HOST+"/";
    private static final int SCAN=81, SAVE=82;
    private WebView web;
    private int page;
    private boolean loaded;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(0xff171825);
        fitWindow(this,root);
        web=new WebView(this);
        web.setBackgroundColor(0xff171825);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        web.setSaveEnabled(false);
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setUserAgentString(settings.getUserAgentString()+" FrameRoomMesh/1");
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public boolean onConsoleMessage(ConsoleMessage message){return true;}
        });
        web.setDownloadListener((url,agent,disposition,mime,length)->{});
        root.addView(web, -1,-1);
        setContentView(root);
        connectivity=getSystemService(ConnectivityManager.class);
        try{connectivity.registerDefaultNetworkCallback(monitor,ui);monitoring=true;}catch(RuntimeException unavailable){}
        web.loadUrl(HOME);
    }

    static void fitWindow(Activity activity,View root){
        if(Build.VERSION.SDK_INT>=30){
            activity.getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view,insets)->{
                android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|
                    WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                view.setPadding(bars.left,bars.top,bars.right,bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
            return true; // Only the initial app-controlled load may replace this document.
        }
        @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){
            reset();
        }
        @Override public void onPageFinished(WebView v,String url){
            loaded=HOME.equals(url)&&HOME.equals(v.getUrl());
            attach();
            if(loaded)v.evaluateJavascript("Boolean(window.isSecureContext && window.crypto && crypto.subtle"+
                " && window.indexedDB && window.RTCPeerConnection && RTCPeerConnection.prototype.createDataChannel)",result->{
                if(!"true".equals(result)&&!isFinishing()&&!isDestroyed())
                    Toast.makeText(Main.this,"Для подключения обновите Android System WebView.",Toast.LENGTH_LONG).show();
            });
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){
            Uri uri=request.getUrl();
            if(!"https".equals(uri.getScheme())||!"GET".equals(request.getMethod()))return denied();
            if(!HOST.equals(uri.getEncodedAuthority()))return denied();
            if(request.isForMainFrame()!=HOME.equals(uri.toString()))return denied();
            String path=uri.getEncodedPath();
            if("/".equals(path))path="/index.html";
            else if("/index.html".equals(path))return denied();
            if(path==null||!path.matches("/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*"))return denied();
            String type=mime(path);
            if(type==null)return denied();
            try{
                InputStream data=getAssets().open("web"+path);
                Map<String,String> headers=new HashMap<>();
                headers.put("Cache-Control","no-store");
                headers.put("Referrer-Policy","no-referrer");
                headers.put("X-Content-Type-Options","nosniff");
                headers.put("Permissions-Policy","camera=(), microphone=(), geolocation=()");
                headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; "+
                    "font-src 'self'; img-src 'self' data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; "+
                    "base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
                return new WebResourceResponse(type,type.startsWith("text/")?"UTF-8":null,200,"OK",headers,data);
            }catch(IOException unavailable){return denied();}
        }
    }

    private static WebResourceResponse denied(){
        return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String path){
        if(path.equals("/index.html"))return "text/html";
        if(path.endsWith(".js"))return "text/javascript";
        if(path.endsWith(".css"))return "text/css";
        if(path.endsWith(".svg"))return "image/svg+xml";
        if(path.endsWith(".webp"))return "image/webp";
        if(path.endsWith(".png"))return "image/png";
        if(path.endsWith(".woff2"))return "font/woff2";
        if(path.endsWith(".txt"))return "text/plain";
        if(path.endsWith(".webmanifest"))return "application/manifest+json";
        return null;
    }

    private final Handler ui=new Handler(Looper.getMainLooper());
    private WebMessagePort port;
    private MeshLink active;
    private int requestPage=-1;
    private byte[] report;
    private CellularRoute.State lastNetwork;
    private ConnectivityManager connectivity;
    private Network selected;
    private boolean monitoring;
    private final ConnectivityManager.NetworkCallback monitor=new ConnectivityManager.NetworkCallback(){
        // Registered on the UI handler, alongside web commands and link ownership.
        @Override public void onAvailable(Network network){networkChange(null);}
        @Override public void onLost(Network network){networkChange(network);}
        @Override public void onCapabilitiesChanged(Network network,NetworkCapabilities caps){
            boolean invalid=active!=null&&((active.cellular&&!CellularRoute.cellular(caps))||
                    (active.vpn&&!VpnRoute.tunnel(caps)));
            networkChange(invalid?network:null);
        }
        @Override public void onLinkPropertiesChanged(Network network,android.net.LinkProperties properties){
            networkChange(null);
        }
        @Override public void onBlockedStatusChanged(Network network,boolean blocked){
            networkChange(blocked?network:null);
        }
    };

    private JSONObject networkEvent(String type){
        lastNetwork=CellularRoute.inspect(connectivity);
        return event(type,"platform","android","addresses",new JSONArray(),"network",lastNetwork.type,
            "mobileState",lastNetwork.mobile,"mobileV6",lastNetwork.v6,"mobileV4",lastNetwork.v4,
            "vpnV6",lastNetwork.vpnV6,"vpnV4",lastNetwork.vpnV4);
    }
    private String networkFailure(MeshLink link){
        if(!link.cellular&&!link.vpn&&"offline".equals(CellularRoute.inspect(connectivity).type))return "offline";
        return link.changed();
    }
    private void networkChange(Network unavailable){
        if(active!=null&&((selected!=null&&selected.equals(unavailable))||!active.current())){
            MeshLink old=active;active=null;selected=null;
            String reason=networkFailure(old);
            old.stop(reason);
            closed(old.sid,reason);
        }
        if(lastNetwork!=null&&trusted()&&!lastNetwork.same(CellularRoute.inspect(connectivity)))
            emit(networkEvent("network"));
    }

    private boolean trusted(){
        return loaded&&!isFinishing()&&!isDestroyed()&&HOME.equals(web.getUrl());
    }
    private void reset(){
        loaded=false;
        ++page;
        lastNetwork=null;
        if(active!=null){active.stop("closed");active=null;}
        selected=null;
        if(port!=null){port.close();port=null;}
        requestPage=-1;
        report=null;
    }
    private void attach(){
        if(!trusted()||port!=null)return;
        WebMessagePort[] channel=web.createWebMessageChannel();
        WebMessagePort attached=port=channel[0];
        attached.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort source,WebMessage value){
                // Framework callbacks may wrap the original port in a new Java object.
                if(attached==port&&trusted())handle(value.getData());
            }
        });
        web.postWebMessage(new WebMessage("FrameRoomMesh/1",new WebMessagePort[]{channel[1]}),Uri.parse(HOME));
    }
    private static JSONObject event(String type,Object... fields){
        try{
            JSONObject result=new JSONObject().put("type",type);
            for(int i=0;i<fields.length;i+=2)result.put((String)fields[i],fields[i+1]);
            return result;
        }catch(JSONException invalid){throw new IllegalArgumentException();}
    }
    private static String field(JSONObject data,String key){
        Object value=data.opt(key);
        return value instanceof String?(String)value:"";
    }
    private void emit(JSONObject event){emit(event,null);}
    private void emit(JSONObject event,Runnable done){
        if(!trusted()){if(done!=null)done.run();return;}
        web.evaluateJavascript("if (location.href==='"+HOME+"' && typeof window.FrameMeshEvent==='function') "+
                "{window.FrameMeshEvent("+event.toString()+");}",done==null?null:value->done.run());
    }
    private void fromSocket(MeshLink link,String type,String value,Runnable done){
        ui.post(()->{
            if(link!=active||!trusted()){if(done!=null)done.run();return;}
            if("open".equals(type)){
                if(!link.current()){
                    String reason=networkFailure(link);
                    active=null;selected=null;link.stop(reason);closed(link.sid,reason);return;
                }
                if(link.vpn)emit(event("open","sid",link.sid,"peerIp",value,"vpnBound",true));
                else if(link.cellular)emit(event("open","sid",link.sid,"peerIp",value,"cellularBound",true));
                else emit(event("open","sid",link.sid,"peerIp",value));
            }
            else if("data".equals(type))emit(event("data","sid",link.sid,"data",value),done);
            else{
                active=null;selected=null;
                if(!link.current())closed(link.sid,networkFailure(link));
                else if("io".equals(value)&&"offline".equals(CellularRoute.inspect(connectivity).type))closed(link.sid,"offline");
                else closed(link.sid,value);
            }
        });
    }
    private void closed(String sid,String reason){
        emit(event("closed","sid",sid,"reason",reason));
    }

    private void handle(String raw){
        if(raw==null||raw.length()>270000)return;
        JSONObject message;
        try{message=new JSONObject(raw);}catch(JSONException invalid){return;}
        String op=field(message,"op");
        switch(op){
            case "init":
                emit(networkEvent("init"));
                return;
            case "scan": dialog(SCAN,null);return;
            case "save":
                String text=field(message,"text");
                byte[] bytes=text.getBytes(StandardCharsets.UTF_8);
                if(bytes.length==0||bytes.length>131072||text.contains("FRM1|")||text.contains("FRM2|")||text.contains("FRM3|")||text.indexOf('\0')>=0){
                    emit(event("saved","ok",false));return;
                }
                dialog(SAVE,bytes);return;
        }
        String sid=field(message,"sid");
        if(!sid.matches("[0-9a-f]{8,32}"))return;
        if("join".equals(op)){
            Ticket ticket=Ticket.parse(field(message,"ticket"));
            if(active!=null){active.stop("closed");active=null;}
            selected=null;
            if(ticket==null){closed(sid,"invalid");return;}
            CellularRoute.State state=CellularRoute.inspect(connectivity);
            MeshLink.Route route;
            if(!monitoring){closed(sid,"io");return;}
            if(ticket.vpn){
                if(!"vpn".equals(state.type)){closed(sid,"novpn");return;}
                route=VpnRoute.select(connectivity,state.network,ticket.peer);
                if(route==null){closed(sid,"vpnroute");return;}
                selected=state.network;
            }else if(ticket.cellular){
                boolean ipv6=ticket.peer instanceof java.net.Inet6Address;
                String error=state.error(ipv6);
                if(error!=null){closed(sid,error);return;}
                route=CellularRoute.select(connectivity,state.network,ticket.peer).route;
                if(route==null){closed(sid,"cellroute");return;}
                selected=state.network;
            }else{
                if("offline".equals(state.type)){closed(sid,"offline");return;}
                if("vpn".equals(state.mobile)){closed(sid,"vpn");return;}
                route=VpnRoute.lan(connectivity);
            }
            active=new MeshLink(sid,ticket,this::fromSocket,route);
            active.start();
        }else if(active!=null&&sid.equals(active.sid)){
            if("send".equals(op))active.send(field(message,"data"));
            else if("close".equals(op)){
                active.stop("closed");active=null;selected=null;
                closed(sid,"closed");
            }
        }
    }

    private void cancelled(int code){
        if(code==SCAN)emit(event("scan","ticket",""));
        else emit(event("saved","ok",false));
    }
    private void dialog(int code,byte[] bytes){
        if(requestPage!=-1){cancelled(code);return;}
        int source=requestPage=page;
        web.evaluateJavascript("Boolean(navigator.userActivation && navigator.userActivation.isActive)",result->{
            if(source!=page||!trusted())return;
            if(!hasWindowFocus()||!"true".equals(result)){requestPage=-1;cancelled(code);return;}
            report=bytes;
            Intent intent=code==SCAN?new Intent(Main.this,Scan.class):
                new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("text/plain").putExtra(Intent.EXTRA_TITLE,"FrameRoom-Mesh.txt");
            try{startActivityForResult(intent,code);}
            catch(RuntimeException unavailable){requestPage=-1;report=null;cancelled(code);}
        });
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=SCAN&&code!=SAVE)return;
        int source=requestPage;requestPage=-1;
        byte[] bytes=report;report=null;
        if(source!=page||!trusted())return;
        if(result!=RESULT_OK||data==null){cancelled(code);return;}
        if(code==SCAN){
            String value=data.getStringExtra("ticket");
            if(Scan.valid(value))emit(event("scan","ticket",value));
            else cancelled(SCAN);
            return;
        }
        Uri target=data.getData();
        if(bytes==null||target==null||!"content".equals(target.getScheme())){cancelled(SAVE);return;}
        new Thread(()->{
            boolean success=false;
            try(OutputStream output=getContentResolver().openOutputStream(target,"wt")){
                if(output!=null){output.write(bytes);output.flush();success=true;}
            }catch(IOException|RuntimeException failed){success=false;}
            boolean ok=success;
            ui.post(()->{if(source==page)emit(event("saved","ok",ok));});
        },"Mesh report").start();
    }
    @Override protected void onResume(){super.onResume();web.onResume();}
    @Override protected void onPause(){web.onPause();super.onPause();}
    @Override protected void onDestroy(){
        reset();
        try{connectivity.unregisterNetworkCallback(monitor);}catch(RuntimeException ignored){}
        web.stopLoading();
        ((FrameLayout)web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
