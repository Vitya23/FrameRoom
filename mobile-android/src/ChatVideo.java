package app.frameroom.companion;

import android.graphics.Color;
import android.net.Uri;
import android.os.Message;
import android.view.Gravity;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.function.BiConsumer;
import org.json.JSONArray;
import org.json.JSONObject;

// Deliberately separate from the signed app page. No app port, JS interface,
// filesystem, cookies, chooser, external intents or media capture in this view.
@SuppressWarnings("deprecation")
final class ChatVideo {
    private final Main activity;
    private final WebView chat;
    private final FrameLayout parent;
    private final BiConsumer<String,String> reply;
    private String token;
    private WebView player;
    private FrameLayout clip;
    private int[] bounds;

    ChatVideo(Main activity,WebView chat,FrameLayout parent,BiConsumer<String,String> reply){
        this.activity=activity;this.chat=chat;this.parent=parent;this.reply=reply;
        chat.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if(player!=null&&!place())close("closed");
        });
    }
    private String asset(String name)throws IOException{
        try(InputStream input=activity.getAssets().open(name)){
            byte[] buf=new byte[16384];int used=0;
            while(used<buf.length){
                int n=input.read(buf,used,buf.length-used);
                if(n<0)return new String(buf,0,used,StandardCharsets.UTF_8);
                used+=n;
            }
            throw new IOException();
        }
    }
    void close(String state){
        String current=token;token=null;
        WebView old=player;player=null;
        if(clip!=null){parent.removeView(clip);clip.removeAllViews();clip=null;}
        if(old!=null)old.destroy();
        if(current!=null&&state!=null)reply.accept(current,state);
    }
    private static int[] rect(JSONArray a){
        if(a==null||a.length()!=8)return null;
        int[] r=new int[8];
        for(int i=0;i<r.length;i++){
            int n=a.optInt(i,Integer.MIN_VALUE);
            if(n<(i<4?-10000:0)||n>(i<4?20000:10000))return null;
            r[i]=n;
        }
        if(r[0]>r[4]||r[1]>r[5]||r[2]<r[6]||r[3]<r[7]||r[4]>=r[6]||r[5]>=r[7])return null;
        return r;
    }
    private static FrameLayout.LayoutParams box(int x,int y,int w,int h){
        FrameLayout.LayoutParams params=new FrameLayout.LayoutParams(w,h,Gravity.TOP|Gravity.LEFT);
        params.leftMargin=x;params.topMargin=y;return params;
    }
    private boolean place(){
        if(bounds==null)return false;
        if(player==null)return true; // Still awaiting the gesture check.
        int[] r=bounds.clone();
        for(int i=0;i<8;i++)r[i]=Math.round(r[i]*(i%2==0?chat.getWidth():chat.getHeight())/10000f);
        if(r[6]-r[4]<40||r[7]-r[5]<40)return false;
        // Both views share the same padded parent. FrameLayout adds the
        // system bar / cutout insets to each child exactly once.
        clip.setLayoutParams(box(r[4],r[5],r[6]-r[4],r[7]-r[5]));
        player.setLayoutParams(box(r[0]-r[4],r[1]-r[5],r[2]-r[0],r[3]-r[1]));
        return true;
    }
    private boolean requestingPoster;
    private long nextPoster;
    private void poster(JSONObject m,String id){
        if(requestingPoster||android.os.SystemClock.elapsedRealtime()<nextPoster)return;
        activity.gesture(ok->{
            if(!ok||requestingPoster||android.os.SystemClock.elapsedRealtime()<nextPoster)return;
            requestingPoster=true;nextPoster=android.os.SystemClock.elapsedRealtime()+2000;
            new Thread(()->{
                try{
                    ChatPoster request=new ChatPoster(m.optString("kind"),m.optString("url"),asset("ChatPoster.rules"));
                    String[] data=request.fetch();
                    chat.post(()->activity.videoPoster(id,data));
                }catch(Exception unavailable){ /* Keep the local artwork. */ }
                finally{chat.post(()->requestingPoster=false);}
            },"FrameRoom-video-preview").start();
        });
    }
    void command(JSONObject m){
        String id=m.optString("token",""),action=m.optString("command","");
        if(!id.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"))return;
        if("poster".equals(action)){poster(m,id);return;}
        if("close".equals(action)){if(id.equals(token))close(null);return;}
        if("place".equals(action)){
            if(id.equals(token)){
                bounds=rect(m.optJSONArray("rect"));
                if(!place())close("closed");
            }
            return;
        }
        if(!"open".equals(action)||id.equals(token))return;
        close("closed");token=id;bounds=rect(m.optJSONArray("rect"));
        if(bounds==null){close("closed");return;}
        activity.gesture(ok->{
            if(!id.equals(token))return;
            if(!ok){close("closed");return;}
            try{
                ChatVideoSource source=new ChatVideoSource(m.optString("kind"),m.optString("url"),asset("ChatVideo.rules"));
                show(source,source.html(asset("ChatVideo.html"),source.file?asset("ChatVideoControls.html"):""));
            }catch(IOException|RuntimeException failure){close("error");}
        });
    }
    private void failed(WebView view){chat.post(()->{if(view==player)close("error");});}
    private void show(ChatVideoSource source,String html){
        String origin="https://"+activity.getPackageName()+"/";
        WebView view=player=new WebView(activity);
        view.setBackgroundColor(Color.BLACK);
        WebSettings s=view.getSettings();
        s.setAllowContentAccess(false);s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);
        s.setGeolocationEnabled(false);s.setDomStorageEnabled(false);s.setSaveFormData(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportMultipleWindows(true);s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMediaPlaybackRequiresUserGesture(false);s.setJavaScriptEnabled(true); // The local file controls require a per-document CSP nonce.
        CookieManager.getInstance().setAcceptThirdPartyCookies(view,false);
        view.setImportantForAutofill(WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        view.setOnLongClickListener(v->true);
        view.setDownloadListener((url,agent,disposition,mime,length)->{});
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public void onGeolocationPermissionsShowPrompt(String site,GeolocationPermissions.Callback cb){cb.invoke(site,false,false);}
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> result,FileChooserParams params){result.onReceiveValue(null);return true;}
            @Override public boolean onCreateWindow(WebView v,boolean dialog,boolean user,Message result){return false;}
            @Override public boolean onJsAlert(WebView v,String u,String m,JsResult r){r.cancel();return true;}
            @Override public boolean onJsConfirm(WebView v,String u,String m,JsResult r){r.cancel();return true;}
            @Override public boolean onJsPrompt(WebView v,String u,String m,String d,JsPromptResult r){r.cancel();return true;}
            @Override public boolean onJsBeforeUnload(WebView v,String u,String m,JsResult r){r.cancel();return true;}
            @Override public boolean onConsoleMessage(ConsoleMessage message){return true;}
        });
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                return req.isForMainFrame()||source.file||!source.url.equals(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                if(!req.isForMainFrame()&&source.allows(req.getUrl().toString()))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedHttpAuthRequest(WebView v,HttpAuthHandler handler,String site,String realm){handler.cancel();}
            @Override public void onReceivedClientCertRequest(WebView v,ClientCertRequest request){request.cancel();}
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(req.isForMainFrame()||source.url.equals(req.getUrl().toString()))failed(v);
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest req,WebResourceResponse response){
                if(source.url.equals(req.getUrl().toString()))failed(v);
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){failed(v);return true;}
            @Override public void onPageFinished(WebView v,String url){if(v==player)reply.accept(token,"ready");}
        });
        clip=new FrameLayout(activity);
        clip.setClipChildren(true);clip.addView(view);parent.addView(clip);
        if(!place()){close("closed");return;}
        view.loadDataWithBaseURL(origin,html,"text/html","UTF-8",null);
    }
}
