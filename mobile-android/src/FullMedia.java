package app.frameroom.companion;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.util.Base64;
import java.io.OutputStream;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;
import static app.frameroom.mesh.RoomTransport.event;

/** Per-document capture and document picker. All device requests require a foreground action. */
final class FullMedia {
    private static final int INPUT=85,DISPLAY=86,READ=87,WRITE=88,PLAYBACK=89;
    private final Main host;
    private final Consumer<JSONObject> send;
    private int ask,mediaId,displayId,fileId,offset,size;
    private long until;
    private boolean video,audio,allowed,writing;
    private DisplayShare.Session session;
    private int shareHeight,shareFps,pendingDisplay;
    private boolean playback,wholeScreen;
    private ValueCallback<Uri[]> picker;
    private OutputStream output;
    private Channel channel;
    private int channelCode=0x4000,document;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    FullMedia(Main host,Consumer<JSONObject> send){this.host=host;this.send=send;}
    boolean prompting(){return ask==INPUT||ask==DISPLAY||ask==PLAYBACK||mediaId!=0;}
    boolean projecting(){return session!=null&&!session.closed;}
    boolean keepAudio(){return projecting()&&session.audio&&audio;}
    boolean busy(){return ask!=0||projecting()||mediaId!=0||fileId!=0||channel!=null;}
    private boolean canAsk(){return host.interactive()&&ask==0&&mediaId==0;}
    private String permission(){return video?Manifest.permission.CAMERA:Manifest.permission.RECORD_AUDIO;}
    private boolean granted(){return host.checkSelfPermission(permission())==PackageManager.PERMISSION_GRANTED;}
    void callbackInput(int id){input(id,false);}
    private void input(int id,boolean camera){
        if(!canAsk()){send.accept(event("mediaReady","id",id,"ok",false,"reason","busy"));return;}
        mediaId=id;video=camera;allowed=false;until=0;
        if(granted()){allowed=true;resume();return;}
        ask=INPUT;
        try{host.requestPermissions(new String[]{permission()},INPUT);}
        catch(RuntimeException failed){ask=0;resume();}
    }
    void resume(){
        if(ask==INPUT||mediaId==0||!host.interactive())return;
        boolean ok=allowed&&granted();
        until=ok?SystemClock.elapsedRealtime()+12000:0;
        send.accept(event("mediaReady","id",mediaId,"ok",ok,"reason",ok?"":"permission"));
        mediaId=0;
    }
    boolean permissions(int code,int[] result){
        if(code==PLAYBACK){
            if(ask==PLAYBACK){
                ask=0;
                if(displayId!=0&&result.length==1&&result[0]==PackageManager.PERMISSION_GRANTED)confirmDisplay();
                else stopDisplay();
            }
            return true;
        }
        if(code!=INPUT)return false;
        if(ask==INPUT){ask=0;allowed=result.length==1&&result[0]==PackageManager.PERMISSION_GRANTED;resume();}
        return true;
    }
    boolean allow(PermissionRequest request){
        String[] r=request.getResources();
        if(!host.interactive()||r==null||r.length!=1||until<=SystemClock.elapsedRealtime()||!granted())return false;
        String resource=video?PermissionRequest.RESOURCE_VIDEO_CAPTURE:PermissionRequest.RESOURCE_AUDIO_CAPTURE;
        if(!resource.equals(r[0]))return false;
        until=0;
        request.grant(new String[]{resource});return true;
    }
    void pause(){
        until=0;
        if(!keepAudio())audio=false;
    }
    private void display(int id,JSONObject data){
        if(!canAsk()||displayId!=0){send.accept(event("displayEnd","id",id));return;}
        int h=data.optInt("height"),fps=data.optInt("fps");
        shareHeight=h==480||h==1080?h:720;
        shareFps=fps==30||fps==60?fps:15;
        playback=Boolean.TRUE.equals(data.opt("playback"));
        wholeScreen=Boolean.TRUE.equals(data.opt("wholeScreen"));
        displayId=id;
        if(playback&&host.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            ask=PLAYBACK;
            try{host.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},PLAYBACK);}
            catch(RuntimeException failed){ask=0;stopDisplay();}
        }else confirmDisplay();
    }
    private void confirmDisplay(){
        ask=DISPLAY;
        try{
            MediaProjectionManager manager=host.getSystemService(MediaProjectionManager.class);
            Intent intent=wholeScreen&&android.os.Build.VERSION.SDK_INT>=34?
                manager.createScreenCaptureIntent(android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay()):
                manager.createScreenCaptureIntent();
            host.startActivityForResult(intent,DISPLAY);
        }catch(RuntimeException failed){ask=0;stopDisplay();}
    }
    private void stopDisplay(){
        if(session!=null){session.end();return;}
        if(displayId!=0)send.accept(event("displayEnd","id",displayId));
        displayId=0;
    }
    private void startDisplay(Intent consent){
        final int id=displayId;
        if(id==0)return;
        boolean withMic=audio&&host.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED;
        session=new DisplayShare.Session(new DisplayShare.Frames(){
            public void pcm(String value,int epoch){
                if(displayId==id)send.accept(event("displayAudio","id",id,"pcm",value,"epoch",epoch));
            }
            public void image(String value){
                if(displayId==id)send.accept(event("displayFrame","id",id,"image",value));
            }
            public void stopped(){
                if(displayId!=id)return;
                displayId=0;session=null;
                send.accept(event("displayEnd","id",id));
                if(!host.interactive()){
                    audio=false;
                    send.accept(event("stopInputs"));
                }
            }
        },withMic,playback,shareHeight,shareFps);
        DisplayShare.start(host,consent,session);
    }
    boolean choose(ValueCallback<Uri[]> callback,WebChromeClient.FileChooserParams params){
        if(!canAsk()||picker!=null)return false;
        Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        String[] types=params.getAcceptTypes();
        intent.setType(types.length>0&&types[0].startsWith("image/")?"image/*":types.length>0&&types[0].startsWith("audio/")?"audio/*":"*/*");
        try{
            picker=callback;ask=READ;host.startActivityForResult(intent,READ);
        }catch(RuntimeException failed){picker=null;ask=0;callback.onReceiveValue(null);}
        return true;
    }
    private void save(int id,String name,int bytes){
        if(!canAsk()||channel!=null||fileId!=0||bytes<=0||bytes>268435456){
            send.accept(event("saved","id",id,"ok",false));return;
        }
        String safe=name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]","_").trim();
        if(safe.isEmpty()||safe.length()>200||safe.startsWith("."))safe="FrameRoom.bin";
        fileId=id;size=bytes;offset=0;ask=WRITE;
        try{
            host.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType(safe.endsWith(".wav")?"audio/wav":"application/octet-stream").putExtra(Intent.EXTRA_TITLE,safe),WRITE);
        }catch(RuntimeException failed){ask=0;finishFile(false);}
    }
    private void finishFile(boolean ok){
        OutputStream file=output;output=null;
        if(file!=null)io.execute(()->{try{file.close();}catch(IOException ignored){}});
        int id=fileId;fileId=0;writing=false;
        if(id!=0)send.accept(event("saved","id",id,"ok",ok));
    }
    private void chunk(JSONObject m){
        if(writing||output==null||m.optInt("offset",-1)!=offset){finishFile(false);return;}
        byte[] bytes;
        try{bytes=Base64.decode(m.optString("chunk"),Base64.NO_WRAP);}
        catch(IllegalArgumentException bad){finishFile(false);return;}
        if(bytes.length!=Math.min(24576,size-offset)||bytes.length==0){finishFile(false);return;}
        OutputStream file=output;
        int id=fileId;boolean last=offset+bytes.length==size;
        writing=true;
        io.execute(()->{
            try{
                file.write(bytes);
                if(last)file.close();
                host.runOnUiThread(()->{
                    if(fileId!=id||file!=output)return;
                    writing=false;offset+=bytes.length;
                    if(last){output=null;finishFile(true);}
                    else send.accept(event("fileNext","id",id));
                });
            }catch(Exception e){host.runOnUiThread(()->{if(file==output)finishFile(false);});}
        });
    }
    // Channel files are streamed directly into the user-created document.
    // Keep the ordinary Blob export's size cap and protocol independent.
    private static long number(JSONObject m,String key){
        Object n=m.opt(key);
        return n instanceof Integer||n instanceof Long?((Number)n).longValue():-1;
    }
    private final class Channel {
        final int id,page=document;
        final long length;
        long position;
        boolean pending;
        OutputStream stream;
        Channel(int id,long length){this.id=id;this.length=length;}
        void reply(String state){
            if(page!=document)return;
            send.accept(event("channelSaved","id",id,"state",state,"offset",position));
        }
        void finish(String state){
            if(channel!=this)return;
            channel=null;
            OutputStream file=stream;stream=null;
            if(file==null){reply(state);return;}
            io.execute(()->{
                try{file.close();host.runOnUiThread(()->reply(state));}
                catch(Exception failure){host.runOnUiThread(()->reply("failed"));}
            });
        }
        void open(Uri uri){
            if(uri==null||!"content".equals(uri.getScheme())||uri.getAuthority()==null){finish("failed");return;}
            io.execute(()->{
                try{
                    // No truncate, append, delete, installer or viewer. Refuse
                    // existing data and providers that cannot prove emptiness.
                    ParcelFileDescriptor fd=host.getContentResolver().openFileDescriptor(uri,"rw");
                    if(fd==null)throw new IOException();
                    OutputStream file=new ParcelFileDescriptor.AutoCloseOutputStream(fd);
                    if(fd.getStatSize()!=0){file.close();throw new IOException();}
                    host.runOnUiThread(()->{
                        if(channel!=this){try{file.close();}catch(IOException ignored){}return;}
                        stream=file;reply("opened");
                    });
                }catch(Exception failure){host.runOnUiThread(()->finish("failed"));}
            });
        }
        void accept(String op,JSONObject m){
            if("channelAbort".equals(op)){finish("aborted");return;}
            if(stream==null||pending||number(m,"offset")!=position){finish("failed");return;}
            if("channelClose".equals(op)){
                finish(m.length()==3&&position==length?"closed":"failed");return;
            }
            int count=(int)Math.min(12288L,length-position);
            String part=m.optString("chunk");
            if(count<=0||m.length()!=4||!(m.opt("chunk") instanceof String)||part.length()!=4*((count+2)/3)){
                finish("failed");return;
            }
            final byte[] data;
            try{data=Base64.decode(part,Base64.NO_WRAP);}
            catch(IllegalArgumentException bad){finish("failed");return;}
            if(data.length!=count||!part.equals(Base64.encodeToString(data,Base64.NO_WRAP))){finish("failed");return;}
            pending=true;
            OutputStream file=stream;
            io.execute(()->{
                try{
                    file.write(data);
                    host.runOnUiThread(()->{
                        if(channel!=this)return;
                        pending=false;position+=data.length;reply("written");
                    });
                }catch(Exception failure){host.runOnUiThread(()->finish("failed"));}
            });
        }
    }
    private void startChannel(int id,JSONObject m,boolean gesture){
        Channel next=new Channel(id,number(m,"size"));
        String name=m.optString("name").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}\u202a-\u202e\u2066-\u2069]","_").trim();
        if(!gesture||!canAsk()||fileId!=0||channel!=null||next.length<1||next.length>8L*1024*1024*1024||
           m.length()!=4||!(m.opt("name") instanceof String)||name.isEmpty()||name.length()>200){
            next.reply("failed");return;
        }
        if(name.startsWith("."))name="FrameRoom.bin";
        channel=next;
        // A late picker result from a previous page cannot supply a new URI.
        channelCode=0x4000+((channelCode+1)&0x3fff);ask=channelCode;
        try{
            host.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE,name),channelCode);
        }catch(RuntimeException failure){ask=0;next.finish("failed");}
    }
    boolean result(int code,int status,Intent data){
        if(code>=0x4000&&code<0x8000){
            if(ask==code){
                ask=0;
                if(channel!=null)channel.open(status==Activity.RESULT_OK&&data!=null?data.getData():null);
            }
            return true;
        }
        if(code!=DISPLAY&&code!=READ&&code!=WRITE)return false;
        if(ask!=code)return true;
        ask=0;
        boolean ok=status==Activity.RESULT_OK&&data!=null;
        if(code==DISPLAY){if(ok)startDisplay(data);else stopDisplay();return true;}
        Uri uri=ok?data.getData():null;
        if(uri!=null&&!"content".equals(uri.getScheme()))uri=null;
        if(code==READ){
            ValueCallback<Uri[]> cb=picker;picker=null;
            if(cb!=null)cb.onReceiveValue(uri==null?null:new Uri[]{uri});
        }else if(fileId!=0){
            if(uri==null){finishFile(false);return true;}
            final Uri chosen=uri;int id=fileId;
            io.execute(()->{
                try{
                    OutputStream file=host.getContentResolver().openOutputStream(chosen,"wt");
                    host.runOnUiThread(()->{
                        if(id!=fileId){if(file!=null)try{file.close();}catch(IOException ignored){}return;}
                        output=file;
                        if(file==null)finishFile(false);else send.accept(event("fileNext","id",id));
                    });
                }catch(Exception failed){host.runOnUiThread(()->{if(id==fileId)finishFile(false);});}
            });
        }
        return true;
    }
    boolean handle(String op,JSONObject m){
        int id=m.optInt("id",0);
        switch(op){
            case "channelOpen":
                if(id>0&&number(m,"id")==id)host.gesture(ok->startChannel(id,m,ok));
                return true;
            case "channelWrite":case "channelClose":case "channelAbort":
                if(channel!=null&&channel.id==id&&number(m,"id")==id)channel.accept(op,m);
                return true;
            case "audioLive":
                audio=true;
                if(session!=null&&host.interactive()&&host.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                    try{session.audioChanged(true);}catch(RuntimeException unavailable){/* Drop on background. */}
                return true;
            case "audioReleased":
                audio=false;
                if(session!=null)try{session.audioChanged(false);}catch(RuntimeException failed){stopDisplay();}
                return true;
            case "endDisplay":
                if(id==pendingDisplay)pendingDisplay=0;
                if(id==displayId)stopDisplay();
                return true;
            case "displaySound":
                if(id==displayId&&session!=null)session.gate(Boolean.TRUE.equals(m.opt("on")),m.optInt("epoch"));
                return true;
            case "displayAudioConsumed":if(id==displayId&&session!=null)session.soundWaiting.set(false);return true;
            case "displayConsumed":if(id==displayId&&session!=null)session.waiting.set(false);return true;
            case "fileChunk":if(id>0&&id==fileId)chunk(m);return true;
            case "cancelFile":if(id>0&&id==fileId)finishFile(false);return true;
            case "mediaRequest":case "requestDisplay":case "saveFile":
                if(id<=0)return true;
                final boolean projection="requestDisplay".equals(op);
                if(projection){
                    if(pendingDisplay!=0||displayId!=0){send.accept(event("displayEnd","id",id));return true;}
                    pendingDisplay=id;
                }
                int page=document;
                host.gesture(ok->{
                    if(document!=page)return;
                    if(projection){
                        if(pendingDisplay!=id)return;
                        pendingDisplay=0;
                    }
                    if(!ok){
                        String type="mediaRequest".equals(op)?"mediaReady":"saveFile".equals(op)?"saved":"displayEnd";
                        send.accept(event(type,"id",id,"ok",false,"reason","focus"));return;
                    }
                    if("mediaRequest".equals(op))input(id,"video".equals(m.optString("kind")));
                    else if("requestDisplay".equals(op))display(id,m);
                    else save(id,m.optString("name"),m.optInt("size"));
                });
                return true;
            default:return false;
        }
    }
    void reset(){
        ++document;pendingDisplay=0;
        if(channel!=null)channel.finish("aborted");
        ask=0;mediaId=0;until=0;audio=false;
        if(picker!=null){picker.onReceiveValue(null);picker=null;}
        stopDisplay();finishFile(false);
    }
    void destroy(){io.shutdown();}
}
