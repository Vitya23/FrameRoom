package app.frameroom.companion;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import app.frameroom.mesh.RoomTransport;
import app.frameroom.mobile.LocalMirror;
import static app.frameroom.mesh.RoomTransport.event;
import org.json.JSONException;
import org.json.JSONObject;
import android.content.Intent;
import android.net.Uri;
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
    private static final int SCAN=81,ROOM_SCAN=83,MIC=84;
    private RoomTransport rooms;
    private FullMedia media;
    private CallAudioRoutes callRoutes;
    private CallControls callControls;
    private PrivateAlerts privateAlerts;
    private PushPort push;
    private String pushGate="none";
    private String discovery="idle",micCheck="idle";
    private volatile boolean full,linkedView;
    private String pendingListen;
    private String pendingMeet;
    private String pendingResume;
    private boolean pendingRelayOnly;
    private long scannedMeetUntil;
    private final UsbReport usb=new UsbReport();

    // Respond to a narrow, read-only Activity dump request over an already
    // authorized debugging connection. Do not emit view or WebView state.
    @Override public void dump(String prefix,java.io.FileDescriptor fd,java.io.PrintWriter out,String[] args){
        if(args!=null)for(String arg:args){
            if("--frameroom-alerts".equals(arg)){
                out.println("FRM_ALERTS "+(full&&!linkedView&&interactive()?privateAlerts.status():"inactive"));
                return;
            }
            if("--frameroom-push".equals(arg)){
                out.println("FRM_PUSH "+(full&&!linkedView&&interactive()&&push!=null?push.status()+" gate="+pushGate:"inactive"));
                return;
            }
            if("--frameroom-microphone".equals(arg)){
                out.println("FRM_MIC "+(full&&!linkedView&&interactive()?micCheck:"inactive"));
                return;
            }
            if("--frameroom-connection".equals(arg)){
                out.println("FRM_DISCOVERY "+(full&&!linkedView&&interactive()?discovery:"inactive"));
                return;
            }
            if("--frameroom-mesh".equals(arg)){
                if(interactive())usb.dump(out);else out.println("FRM_USB inactive");
                return;
            }
        }
        super.dump(prefix,fd,out,args);
    }
    private ApkUpdate installer;
    private ApkTransfer download;
    private GithubUpdate updates;
    private int updateRequest;
    private boolean updateStarting;
    private WebMessagePort port;
    private WebView web;
    private ChatVideo clips;
    private int page, scanning=-1, scanResult;
    private String scanTicket, scanPrefix;
    private boolean loaded,external;

    // This marker is inserted by the Mesh build into the signed asset before
    // loading the page. A bridge message cannot enable it in another build.
    private boolean marker(String flag){
        try(InputStream asset=getAssets().open("web/companion-port.js")){
            for(byte b:("window."+flag+"=true;\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII))
                if(asset.read()!=b)return false;
            return true;
        }catch(IOException unavailable){return false;}
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(0xff19192b);
        fitWindow(this,root);
        try(InputStream ignored=getAssets().open("web/android-port.js")){full=true;}
        catch(IOException compact){full=false;}
        if(full){
            media=new FullMedia(this,this::signal);
            callRoutes=new CallAudioRoutes(this,this::signal);
            callControls=new CallControls(this,(token,verb)->{
                if(full&&!linkedView&&trusted())signal(event("conversationCommand","token",token,"action",verb));
            });
            privateAlerts=new PrivateAlerts(this);
            push=PushPort.get(this);
            linkedView=getSharedPreferences("client",MODE_PRIVATE).getBoolean("linkedView",false);
        }
        boolean hybrid=marker("frameRoomHybrid");
        external=!marker("frameRoomMeshOnly");
        rooms=new RoomTransport(this,this::deliver,!external||hybrid,hybrid);
        installer=new ApkUpdate(this,this::interactive,()->privateAlerts!=null&&privateAlerts.fullScreen());
        download=new ApkTransfer(this,installer,sid->interactive()&&rooms.connected(sid)&&!micSession&&
            scanning<0&&!micPending&&prompt<0,this::signal);
        if(full)updates=new GithubUpdate(this,installer,this::updateReady,
            status->signal(event("appUpdate","status",status)));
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
        settings.setUserAgentString(settings.getUserAgentString()+" FrameRoomCompanion/1");
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){allowAudio(request);}
            @Override public boolean onShowFileChooser(WebView source,ValueCallback<Uri[]> result,FileChooserParams params){
                return full&&!linkedView&&interactive()&&media.choose(result,params);
            }
            @Override public boolean onConsoleMessage(ConsoleMessage message){return true;}
        });
        web.setDownloadListener((url,agent,disposition,mime,length)->{});
        root.addView(web, -1,-1);
        if(full)clips=new ChatVideo(this,web,root,(token,status)->signal(event("chatVideoState","token",token,"state",status)));
        setContentView(root);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::handleBack);
        web.loadUrl(HOME);
    }

    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        if(full&&!linkedView&&trusted()){
            callControls.tapped(intent);
            privateAlerts.tapped(intent);
        }
    }
    @Override public void onBackPressed(){handleBack();}
    private void handleBack(){
        if(!trusted()||!full){super.onBackPressed();return;}
        if(linkedView){switchAccount(false);return;}
        web.evaluateJavascript("Boolean(window.FrameRoomBack?.())",v->{
            if(!"true".equals(v)&&trusted())moveTaskToBack(true);
        });
    }
    private void switchAccount(boolean linked){
        if(!full||linked==linkedView||!interactive()||media.busy()||micSession||micPending)return;
        reset();
        if(linked&&push!=null)push.pauseProfile();
        linkedView=linked;
        getSharedPreferences("client",MODE_PRIVATE).edit().putBoolean("linkedView",linked).apply();
        web.loadUrl(HOME);
    }
    static void fitWindow(Activity activity,View root){
        if(Build.VERSION.SDK_INT>=30){
            activity.getWindow().setDecorFitsSystemWindows(false);
            new KeyboardInsets(root);
        }
    }

    // Android delivers the final insets before the first animation frame.
    // Defer that jump and use the system IME fraction, including interruptions.
    @android.annotation.TargetApi(30)
    private static final class KeyboardInsets extends android.view.WindowInsetsAnimation.Callback {
        private final View root;
        private WindowInsets target;
        private android.view.WindowInsetsAnimation ime;
        KeyboardInsets(View root){
            super(DISPATCH_MODE_STOP);
            this.root=root;
            root.setWindowInsetsAnimationCallback(this);
            root.setOnApplyWindowInsetsListener((view,insets)->{
                target=insets;
                if(ime==null)fit(insets);
                return WindowInsets.CONSUMED;
            });
        }
        private void fit(WindowInsets insets){
            android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|
                WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            root.setPadding(bars.left,bars.top,bars.right,bars.bottom);
        }
        @Override public void onPrepare(android.view.WindowInsetsAnimation animation){
            if((animation.getTypeMask()&WindowInsets.Type.ime())!=0)ime=animation;
        }
        @Override public WindowInsets onProgress(WindowInsets insets,java.util.List<android.view.WindowInsetsAnimation> running){
            if(ime!=null)fit(insets);
            return insets;
        }
        @Override public void onEnd(android.view.WindowInsetsAnimation animation){
            if(ime==animation){
                ime=null;
                if(target!=null)fit(target);
            }
        }
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
            String destination=request.getUrl().toString();
            if(request.isForMainFrame()&&request.hasGesture()&&!request.isRedirect()&&
                !full&&"frameroom://scan".equals(destination)&&HOME.equals(view.getUrl())&&
                loaded&&scanning<0&&hasWindowFocus()){
                scan(false);
            }
            return true;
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
                    Toast.makeText(Main.this,"Для привязки обновите Android System WebView.",Toast.LENGTH_LONG).show();
            });
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){
            Uri uri=request.getUrl();
            if(!"https".equals(uri.getScheme())||!"GET".equals(request.getMethod()))return denied();
            // Only the SDK's TURN configuration is fetched over HTTPS. Its
            // signaling socket is restricted separately by the document CSP.
            if(external&&!request.isForMainFrame()&&"turnservers.vdo.ninja".equals(uri.getEncodedAuthority())
                    &&"/".equals(uri.getEncodedPath()))return null;
            if(!HOST.equals(uri.getEncodedAuthority()))return denied();
            if(request.isForMainFrame()!=HOME.equals(uri.toString()))return denied();
            String path=uri.getEncodedPath();
            if("/".equals(path))path=full&&linkedView?"/linked.html":"/index.html";
            else if("/index.html".equals(path)||"/linked.html".equals(path))return denied();
            if(path==null||!path.matches("/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*"))return denied();
            String type=mime(path);
            if(type==null)return denied();
            try{
                InputStream data=getAssets().open("web"+path);
                Map<String,String> headers=new HashMap<>();
                headers.put("Cache-Control","no-store");
                headers.put("Referrer-Policy","no-referrer");
                headers.put("X-Content-Type-Options","nosniff");
                headers.put("Permissions-Policy",full&&!linkedView?"camera=(self), microphone=(self), geolocation=()":"camera=(), microphone=(self), geolocation=()");
                headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
                    "font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'"+(external?" wss://wss.vdo.ninja https://turnservers.vdo.ninja":"")+"; "+
                    "base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
                // Only this fixed, input-free compiler worker can compile the packaged model.
                // The document, audio worklet and all other scripts retain the original policy.
                if("/stream/voice-model.js".equals(path)||"/voice-model.js".equals(path))
                    headers.put("Content-Security-Policy","default-src 'none'; script-src 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'");
                return new WebResourceResponse(type,type.startsWith("text/")?"UTF-8":null,200,"OK",headers,data);
            }catch(IOException unavailable){return denied();}
        }
    }

    private static WebResourceResponse denied(){
        return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String path){
        if(path.equals("/index.html")||path.equals("/linked.html"))return "text/html";
        if(path.endsWith(".js"))return "text/javascript";
        if(path.endsWith(".css"))return "text/css";
        if(path.endsWith(".svg"))return "image/svg+xml";
        if(path.endsWith(".webp"))return "image/webp";
        if(path.endsWith(".png"))return "image/png";
        if(path.endsWith(".woff2"))return "font/woff2";
        if(path.endsWith(".ttf"))return "font/ttf";
        if(path.endsWith(".txt"))return "text/plain";
        if(path.endsWith(".webmanifest"))return "application/manifest+json";
        return null;
    }

    private boolean trusted(){
        return loaded&&!isFinishing()&&!isDestroyed()&&HOME.equals(web.getUrl());
    }
    boolean interactive(){return trusted()&&resumed&&!background&&hasWindowFocus();}
    public boolean interactiveForMirror(){return interactive()&&mayMirror();}
    public boolean mayMirror(){
        return full&&!linkedView&&trusted()&&!web.getKeepScreenOn()&&!media.busy()&&!media.prompting()&&
            scanning<0&&prompt<0&&!micSession&&!micPending&&!updateStarting&&!updates.busy();
    }
    private void pauseUpdate(){
        if(updates==null)return;
        ++updateRequest;
        if(updateStarting){
            updateStarting=false;
            signal(event("appUpdate","status",event("status","state","cancelled")));
        }
        updates.pause();
    }
    private boolean updateReady(){
        return full&&!linkedView&&interactive()&&!web.getKeepScreenOn()&&!media.busy()&&
            !micPending&&!micSession&&scanning<0&&prompt<0;
    }
    void openNotice(String token,String kind){
        if(full&&!linkedView&&interactive())signal(event("openNotice","token",token,"kind",kind));
    }
    void directCallShown(String id){
        if(push!=null)push.directCallShown(id);
    }
    void callAction(String token,String action){
        if(full&&!linkedView&&trusted())signal(event("callAction","token",token,"action",action));
    }
    // The optional native implementation can only reach the current local
    // document. Exported launch intents cannot inject events into this port.
    // An Activity can own window focus while its newly created WebView is
    // still unfocused in touch mode. Request focus only for an explicit,
    // verified notification tap. The page still checks visibility and focus.
    boolean focusPushAction(){
        if(!full||linkedView||port==null||!interactive()||!web.isShown()||!web.hasWindowFocus())return false;
        if(!web.hasFocus()){
            if(web.isInTouchMode()&&!web.isFocusableInTouchMode())web.setFocusableInTouchMode(true);
            web.requestFocus();
        }
        return web.hasFocus();
    }
    boolean allowQuickReply(){
        return full&&!linkedView&&port!=null&&trusted()&&!LocalMirror.running()&&
            (media==null||!media.projecting())&&privateAlerts!=null&&privateAlerts.notifications();
    }
    boolean claimAction(String token,String verb){return allowQuickReply()&&privateAlerts.claimAction(token,verb);}
    boolean pushEvent(JSONObject value){
        if(!full||linkedView||port==null||!trusted())return false;
        signal(value);return true;
    }
    private void reportCallSettings(){
        if(push!=null&&!linkedView&&port!=null&&trusted())push.attach(this);
        if(privateAlerts!=null&&!linkedView)signal(event("callCapabilities","allowed",privateAlerts.fullScreen(),
            "displayApi",Build.VERSION.SDK_INT,"notifications",privateAlerts.notifications(),"calls",privateAlerts.callPriority(),"messages",privateAlerts.directEnabled(),
            "channels",privateAlerts.channelsEnabled(),"xiaomi",privateAlerts.xiaomi()));
    }
    private void attach(){
        if(!trusted()||port!=null)return;
        WebMessagePort[] channel=web.createWebMessageChannel();
        WebMessagePort attached=port=channel[0];
        attached.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort source,WebMessage message){
                if(attached==port&&trusted())handle(message.getData());
            }
        });
        web.postWebMessage(new WebMessage("FrameRoomCompanion/1",new WebMessagePort[]{channel[1]}),Uri.parse(HOME));
        reportCallSettings();
    }
    private void reset(){
        if(clips!=null)clips.close(null);
        discovery=micCheck="idle";
        QuickReply.detach(this);
        if(push!=null)push.detach(this);
        if(privateAlerts!=null)privateAlerts.reset();
        if(callRoutes!=null)callRoutes.reset();
        if(callControls!=null)callControls.reset();
        if(media!=null){media.reset();web.setKeepScreenOn(false);}
        clearMic();
        pendingListen=null;
        pendingMeet=pendingResume=null;scannedMeetUntil=0;
        loaded=false;++page;scanning=-1;scanResult=0;scanTicket=null;scanPrefix=null;
        if(port!=null){port.close();port=null;}
        download.stop(null);
        usb.clear();
        updateStarting=false;
        if(updates!=null)updates.reset();
        installer.reset();
        rooms.reset();
    }

    // Use the private port for capture and lifecycle events. Data events are
    // acknowledged only when JS has consumed them, bounding pending callbacks.
    private void signal(JSONObject message){
        if(port!=null&&trusted())port.postMessage(new WebMessage(message.toString()));
    }
    private void deliver(JSONObject message,Runnable consumed){
        if(!trusted()){if(consumed!=null)consumed.run();return;}
        if(("closed".equals(message.optString("type"))||"lost".equals(message.optString("type"))||
                "pathDown".equals(message.optString("type"))||"meetClosed".equals(message.optString("type")))&&!rooms.connected()){
            download.stop("cancelled");
            clearMic();
        }
        web.evaluateJavascript("if(location.href==='"+HOME+"' && typeof window.FrameConnectEvent==='function')"+
            "{window.FrameConnectEvent("+message.toString()+");}",consumed==null?null:result->consumed.run());
    }
    void videoPoster(String id,String[] data){
        if(interactive()&&!linkedView)signal(event("chatVideoPoster","token",id,"title",data[0],"image",data[1]));
    }
    private void handle(String raw){
        if(raw==null||raw.length()>704*1024)return;
        JSONObject message;
        try{message=new JSONObject(raw);}catch(JSONException invalid){return;}
        String op=message.optString("op","");
        if(raw.length()>40000){
            JSONObject request=message.optJSONObject("request");
            boolean chunk=full&&!linkedView&&"pushMedia".equals(op)&&request!=null&&"mediaPut".equals(request.opt("op"));
            boolean card=full&&!linkedView&&"pushProfile".equals(op)&&request!=null&&
                "profilePut".equals(request.opt("op"))&&raw.length()<=66*1024;
            if(!chunk&&!card&&(!"pushSync".equals(op)||raw.length()>131072))return;
        }
        if(full){
            if("switchAccount".equals(op)){
                gesture(ok->{if(ok)switchAccount(message.optBoolean("linked"));});
                return;
            }
            if(linkedView)return;
            if("chatVideo".equals(op)){
                if(raw.length()<=4096&&clips!=null)clips.command(message);
                return;
            }
            if("localMirror".equals(op)){
                gesture(ok->{
                    if(ok&&mayMirror()){
                        try{LocalMirror.open(this);return;}
                        catch(RuntimeException unavailable){}
                    }
                    if(trusted())Toast.makeText(this,"Сначала завершите разговор, показ или обновление.",Toast.LENGTH_SHORT).show();
                });
                return;
            }
            if("requestDisplay".equals(op)&&LocalMirror.running()){
                signal(event("displayEnd","id",message.optInt("id",0)));
                Toast.makeText(this,"Сначала остановите вывод на ПК.",Toast.LENGTH_SHORT).show();
                return;
            }
            if("scanAccount".equals(op)){
                gesture(ok->{
                    if(ok&&!media.busy()&&!web.getKeepScreenOn())scan(false,message.optBoolean("computer")?"FR4-":"FR3-");
                    else signal(event("accountScan","ticket",""));
                });
                return;
            }
            if("appUpdate".equals(op)){
                String command=message.optString("command","");
                if("cancel".equals(command)){pauseUpdate();return;}
                if(!"check".equals(command)&&!"download".equals(command))return;
                if(updateStarting||updates.busy())return;
                int request=++updateRequest;
                updateStarting=true;
                gesture(ok->{
                    if(request!=updateRequest)return;
                    updateStarting=false;
                    if(!ok||!updateReady()){
                        signal(event("appUpdate","status",event("status","state","error","reason","busy")));
                    }else if("check".equals(command))updates.check();
                    else updates.install();
                });
                return;
            }
            if(op.startsWith("push")){
                String rid=message.optString("rid","");
                if(push==null||!rid.matches("[0-9a-f]{32}"))return;
                final int source=page;
                java.util.function.Consumer<JSONObject> reply=result->runOnUiThread(()->{
                    if(page==source)pushEvent(result);
                });
                if("pushEnable".equals(op)){
                    gesture(ok->{
                        boolean allowed=ok&&source==page&&!linkedView;
                        java.util.function.Consumer<Boolean> enroll=granted->{
                            if(source!=page||linkedView||!trusted())return;
                            pushGate=!allowed?"gesture":!granted||!privateAlerts.notifications()?"permission":"ok";
                            if("ok".equals(pushGate))push.request(this,message,reply);
                            else reply.accept(event("pushResult","rid",rid,"ok",false,"error",pushGate));
                        };
                        if(allowed&&message.optBoolean("requestAlerts")&&!privateAlerts.notifications()&&
                            prompt<0&&!media.prompting()){
                            privateAlerts.request(granted->{
                                if(source!=page||linkedView||!trusted())return;
                                reportCallSettings();enroll.accept(granted);
                            });
                        }else enroll.accept(privateAlerts.notifications());
                    });
                }else push.request(this,message,reply);
                return;
            }
            if("requestAlerts".equals(op)){
                int source=page;
                gesture(ok->{
                    if(!ok||linkedView||prompt>=0||media.prompting()){
                        signal(event("alertsPermission","ok",false));return;
                    }
                    privateAlerts.request(allowed->{
                        if(page==source&&trusted()&&!linkedView){
                            reportCallSettings();
                            signal(event("alertsPermission","ok",allowed));
                        }
                    });
                });
                return;
            }
            if("testNotice".equals(op)){
                gesture(ok->signal(event("noticeResult","ok",ok&&!linkedView&&privateAlerts.test())));
                return;
            }
            if("micStatus".equals(op)){
                String stage=message.optString("stage","");
                if(stage.matches("opening|listening|signal|silent|stopped|failed"))micCheck=stage;
                return;
            }
            if("connectionStatus".equals(op)){
                String stage=message.optString("stage","");
                if("connecting".equals(stage)||"online".equals(stage)||"retry".equals(stage))discovery=stage;
                return;
            }
            if("callSettings".equals(op)){
                gesture(ok->{if(ok&&!linkedView)privateAlerts.settings(message.optString("page","full"));});
                return;
            }
            if("retireNotice".equals(op)){privateAlerts.retire(message.optString("token"),message.optBoolean("latest"));return;}
            if("noticeStyle".equals(op)){if(push!=null)push.noticeStyle(this,message);return;}
            if("retirePush".equals(op)){if(push!=null)push.retire(this,message);return;}
            if("quickReady".equals(op)){QuickReply.ready(this);return;}
            if("quickEnd".equals(op)){QuickReply.detach(this);return;}
            if("quickResult".equals(op)){QuickReply.result(this,message);return;}
            if("privateNotice".equals(op)){
                if(LocalMirror.running()||media!=null&&media.projecting()){message.remove("name");message.remove("conversation");message.remove("text");message.remove("lock");message.remove("avatar");message.remove("thumb");}
                if(push==null||!push.duplicate(message))privateAlerts.show(message,background&&!resumed);
                return;
            }
            if("callRoutes".equals(op)){
                if(message.has("watch")){
                    callRoutes.watch(interactive()&&message.optBoolean("watch",false));return;
                }
                Object id=message.opt("id");
                if(id instanceof String&&((String)id).length()<=40)
                    gesture(ok->{if(ok&&!linkedView)callRoutes.choose((String)id,message.optBoolean("save",false));});
                return;
            }
            if("conversationBar".equals(op)){
                callControls.update(message.optString("token",""),message.optBoolean("mic",false));
                return;
            }
            if("callActive".equals(op)){
                boolean active=message.optBoolean("active",false);
                boolean changed=callRoutes.active()!=active;
                callRoutes.call(active,Boolean.TRUE.equals(message.opt("proximity")));
                if(!changed)return;
                callControls.active(active);
                web.setKeepScreenOn(active);
                if(active){
                    pauseUpdate();
                    installer.interruptForCall();
                }
                return;
            }
            if("mediaRequest".equals(op)&&"audio".equals(message.opt("kind"))&&message.optInt("id",0)>0&&
               callbackMic(message)){
                media.callbackInput(message.optInt("id"));return;
            }
            if(media.handle(op,message))return;
            if("roomScan".equals(op)||"roomListen".equals(op)||"roomJoin".equals(op)||op.startsWith("roomApk")||
                "roomMeetStart".equals(op)&&!Boolean.TRUE.equals(message.opt("resume")))return;
        }
        switch(op){
            case "roomMeetStart":{
                String sid=message.optString("sid","");
                if(!sid.matches("[0-9a-f]{8,32}"))return;
                if(pendingMeet!=null||pendingResume!=null){
                    if(!sid.equals(pendingMeet)&&!sid.equals(pendingResume))
                        signal(event("meetClosed","sid",sid,"reason","busy"));
                    return;
                }
                boolean relayOnly=Boolean.TRUE.equals(message.opt("relayOnly"));
                if(Boolean.TRUE.equals(message.opt("resume"))){
                    scannedMeetUntil=0;
                    if(!resumed||background||scanning>=0||scanResult!=0||prompt>=0)
                        signal(event("meetClosed","sid",sid,"reason","background"));
                    else if(interactive())rooms.resumeMeet(sid,relayOnly);
                    else {pendingResume=sid;pendingRelayOnly=relayOnly;} // onResume precedes window focus
                    return;
                }
                boolean scanned=interactive()&&SystemClock.elapsedRealtime()<scannedMeetUntil;
                scannedMeetUntil=0;
                boolean lan=Boolean.TRUE.equals(message.opt("allowLan"));
                if(scanned){rooms.meet(sid,lan,relayOnly);return;}
                pendingMeet=sid;
                gesture(allowed->{
                    if(!sid.equals(pendingMeet))return;
                    pendingMeet=null;
                    if(allowed)rooms.meet(sid,lan,relayOnly);
                    else signal(event("meetClosed","sid",sid,"reason","listen"));
                });
                return;
            }
            case "roomListen":{
                String sid=message.optString("sid","");
                if(!sid.matches("[0-9a-f]{8,32}"))return;
                pendingListen=sid;
                gesture(allowed->{
                    if(!sid.equals(pendingListen))return;
                    pendingListen=null;
                    if(allowed)rooms.listen(sid,Boolean.TRUE.equals(message.opt("allowLan")));
                    else signal(event("closed","sid",sid,"reason","listen"));
                });
                return;
            }
            case "roomMeetCopy": case "roomCopy":{
                String sid=message.optString("sid","");
                if(!sid.matches("[0-9a-f]{8,32}"))return;
                gesture(allowed->{
                    String value=!allowed?null:"roomMeetCopy".equals(op)?
                        rooms.meetForCopy(sid,message.optString("ticket","")):rooms.invitationForCopy(sid);
                    boolean copied=false;
                    if(value!=null)try{
                        android.content.ClipData clip=android.content.ClipData.newPlainText("FrameRoom",value);
                        android.os.PersistableBundle privacy=new android.os.PersistableBundle();
                        privacy.putBoolean("android.content.extra.IS_SENSITIVE",true);
                        clip.getDescription().setExtras(privacy);
                        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(clip);
                        copied=true;
                    }catch(RuntimeException denied){/* Leave QR available on screen. */}
                    signal(event("copied","sid",sid,"ok",copied));
                });
                return;
            }
            case "roomUsb":
                if(interactive())usb.update(message);else usb.clear();
                return;
            case "roomApkStart":
                gesture(allowed->download.start(message,allowed));
                return;
            case "roomApkPart": download.part(message);return;
            case "roomApkCancel": download.cancel(message);return;
            case "roomMic": requestMic(callbackMic(message));return;
            case "roomMicStop": clearMic();return;
            case "roomScan":
                gesture(allowed->{
                    if(allowed)scan(true);
                    else signal(event("scan","ticket",""));
                });
                return;
            case "roomInit": case "roomJoin": case "roomSend": case "roomClose":
            case "roomMeetPeer": case "roomMeetSend": case "roomMeetUse": case "roomMeetConfirm": case "roomMeetStop":
            case "roomRotate": case "roomConfirm": case "roomDrop":
            case "roomPathStart": case "roomPathPeer": case "roomPathUdp": case "roomPathPort":
            case "roomPathSend": case "roomPathConfirm": case "roomPathDrop": case "roomPathStop":
                if("roomInit".equals(op)||"roomJoin".equals(op)||
                        "roomClose".equals(op)&&message.optString("sid","").equals(pendingListen))pendingListen=null;
                if(("roomMeetStop".equals(op)||"roomClose".equals(op))&&message.optString("sid","").equals(pendingMeet))
                    pendingMeet=null;
                if(("roomMeetStop".equals(op)||"roomClose".equals(op))&&message.optString("sid","").equals(pendingResume))
                    pendingResume=null;
                rooms.command(op,message);
        }
    }
    void gesture(java.util.function.Consumer<Boolean> callback){
        if(!interactive()){callback.accept(false);return;}
        int document=page;
        web.evaluateJavascript("Boolean(navigator.userActivation && navigator.userActivation.isActive)",value->{
            if(document==page&&trusted())callback.accept(interactive()&&"true".equals(value));
        });
    }

    private void scanCancelled(boolean room){
        if(room)signal(event("scan","ticket",""));
        else if(full)signal(event("accountScan","ticket",""));
    }
    private void scan(boolean room){scan(room,"FR1-");}
    private void scan(boolean room,String prefix){
        if(!interactive()||scanning>=0||scanResult!=0||micPending||micSession||prompt>=0){
            scanCancelled(room);
            return;
        }
        scanning=page;scanPrefix=prefix;
        try{
            startActivityForResult(new Intent(this,Scan.class).putExtra("room",room)
                .putExtra("prefix",prefix),room?ROOM_SCAN:SCAN);
        }catch(RuntimeException unavailable){
            scanning=-1;
            scanCancelled(room);
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(media!=null&&media.result(code,result,data))return;
        if(installer!=null&&installer.result(code))return;
        if(code!=SCAN&&code!=ROOM_SCAN)return;
        int source=scanning;scanning=-1;
        if(source!=page||!trusted())return;
        String value=result==RESULT_OK&&data!=null?data.getStringExtra("ticket"):null;
        scanResult=code;
        scanTicket=(code==ROOM_SCAN?RoomTransport.invitation(value):Scan.valid(value,scanPrefix))?value:"";
        resumeResults();
    }

    // Android delivers results before resuming the parent activity. The conversation
    // starts dialing immediately after a scan, so wait for this foreground document.
    private void resumeResults(){
        if(!interactive())return;
        if(media!=null)media.resume();
        if(pendingResume!=null){
            String sid=pendingResume;pendingResume=null;
            rooms.resumeMeet(sid,pendingRelayOnly);
        }
        if(installer!=null)installer.resume();
        if(micReady)completeMic(true);
        if(scanResult==0)return;
        int code=scanResult;String value=scanTicket;
        scanResult=0;scanTicket=null;
        if(code==ROOM_SCAN){
            scannedMeetUntil=RoomTransport.meetInvitation(value)?SystemClock.elapsedRealtime()+3000:0;
            signal(event("scan","ticket",value));
        }else if(full&&!linkedView){
            signal(event("accountScan","ticket",value));
        }else if(Scan.valid(value,"FR1-")){
            // This alphabet cannot contain quotes or escape sequences.
            web.evaluateJavascript("if(location.href==='"+HOME+"' && typeof window.FrameRoomScan==='function')"+
                "{window.FrameRoomScan('"+value+"');}",null);
        }
    }

    private boolean resumed,background,micPending,micSession,micReady;
    private int prompt=-1,attempt;
    private long micUntil;
    private boolean granted(){
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED;
    }
    private boolean callbackMic(JSONObject message){
        String delivery=message.optString("callback","");
        return full&&!linkedView&&push!=null&&!delivery.isEmpty()&&push.callbackMic(this,delivery);
    }
    private void requestMic(boolean callback){
        if(micPending||prompt>=0||scanning>=0||scanResult!=0||!rooms.connected()){
            signal(event("mic","ok",false));return;
        }
        clearMic();
        micPending=true;
        int request=attempt;
        java.util.function.Consumer<Boolean> begin=allowed->{
            if(request!=attempt)return;
            if(!allowed||!rooms.connected()){completeMic(false);return;}
            if(granted()){completeMic(true);return;}
            prompt=request;
            try{requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);}
            catch(RuntimeException failed){prompt=-1;completeMic(false);}
        };
        if(callback)begin.accept(interactive());else gesture(begin);
    }
    private void clearMic(){
        ++attempt;micUntil=0;micReady=false;
        if(micSession||micPending)signal(event("stopCapture"));
        micPending=false;micSession=false;
    }
    private void completeMic(boolean ok){
        micPending=false;micReady=false;
        micSession=ok&&interactive()&&granted()&&rooms.connected();
        micUntil=micSession?SystemClock.elapsedRealtime()+12000:0;
        signal(event("mic","ok",micSession));
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] result){
        super.onRequestPermissionsResult(code,names,result);
        if(code==PrivateAlerts.REQUEST&&privateAlerts!=null){privateAlerts.result();return;}
        if(media!=null&&media.permissions(code,result))return;
        if(code!=MIC)return;
        int request=prompt;prompt=-1;
        if(request!=attempt||!micPending)return;
        if(result.length!=1||result[0]!=PackageManager.PERMISSION_GRANTED||!granted()){
            completeMic(false);return;
        }
        // The system dialog can return before the activity regains focus.
        micReady=true;
        resumeResults();
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(focused){
            resumeResults();
            if(privateAlerts!=null)privateAlerts.focused();
            if(callControls!=null)callControls.focused();
            if(push!=null&&interactive()&&!linkedView&&port!=null)push.attach(this);
        }
    }
    private void allowAudio(PermissionRequest request){
        String[] resources=request.getResources();
        String origin=String.valueOf(request.getOrigin());
        if(full&&!linkedView&&(HOME.equals(origin)||("https://"+HOST).equals(origin))&&media.allow(request))return;
        boolean ok=resources!=null&&resources.length==1&&PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])&&
            (HOME.equals(origin)||("https://"+HOST).equals(origin))&&interactive()&&granted()&&
            micSession&&micUntil>SystemClock.elapsedRealtime()&&rooms.connected();
        if(!ok){request.deny();return;}
        micUntil=0;
        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
    }

    @Override protected void onResume(){
        super.onResume();resumed=true;web.onResume();
        rooms.refreshNetwork();
        if(background){background=false;signal(event("foreground"));}
        if(privateAlerts!=null){privateAlerts.foreground();reportCallSettings();}
        if(callControls!=null)callControls.focused();
        resumeResults();
    }
    @Override protected void onPause(){
        if(clips!=null)clips.close("closed");
        resumed=false;
        pauseUpdate();
        String pending=pendingListen;pendingListen=null;
        if(pending!=null)signal(event("closed","sid",pending,"reason","background"));
        String opening=pendingMeet;pendingMeet=null;scannedMeetUntil=0;
        if(opening!=null)signal(event("meetClosed","sid",opening,"reason","background"));
        String auto=pendingResume;pendingResume=null;
        if(auto!=null)signal(event("meetClosed","sid",auto,"reason","background"));
        if(scanning>=0)rooms.pauseResume();
        rooms.pauseInvitations();
        usb.clear();
        // Our QR activity and the runtime permission sheet temporarily cover the UI.
        if(scanning<0&&prompt<0&&!background&&(privateAlerts==null||!privateAlerts.prompting())&&(media==null||!media.prompting())){
            background=true;
            rooms.pauseMeet();
            download.stop("cancelled");
            clearMic();
            if(media!=null)media.pause();
            signal(event("background","keepAudio",media!=null&&media.keepAudio()));
        }
        if(media==null||!media.projecting()&&!media.prompting())web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy(){
        reset();if(media!=null)media.destroy();download.destroy();rooms.destroy();
        web.stopLoading();
        ((FrameLayout)web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
