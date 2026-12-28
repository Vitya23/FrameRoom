package app.frameroom.companion;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.JsonReader;
import android.util.JsonToken;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringReader;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Only explicit foreground actions can start a check or fetch a package. */
final class GithubUpdate {
    private static final String RELEASES="/Vitya23/FrameRoom/releases/";
    private static final String LATEST="https://github.com"+RELEASES+"latest/download/FrameRoom-Mobile.";
    private static final int MAX_INFO=1024, MAX_APK=16*1024*1024;
    private final Activity owner;
    private final ApkUpdate installer;
    private final BooleanSupplier interactive;
    private final Consumer<JSONObject> emit;
    private final Handler ui=new Handler(Looper.getMainLooper());
    // UI thread owns these references. Each background result must match its original job.
    private Release available;
    private Job active,verifying;
    private final Runnable timeout=()->stop("timeout");

    GithubUpdate(Activity owner,ApkUpdate installer,BooleanSupplier interactive,Consumer<JSONObject> emit){
        this.owner=owner;this.installer=installer;this.interactive=interactive;this.emit=emit;
    }
    private static final class Failure extends IOException {
        final String reason;
        Failure(String reason){this.reason=reason;}
    }
    private static final class Release {
        int code,size;
        String version,sha;
        private static String read(JsonReader input,JsonToken type,String pattern)throws IOException {
            if(input.peek()!=type)throw new Failure("invalid");
            String value=input.nextString();
            if(!value.matches(pattern))throw new Failure("invalid");
            return value;
        }
        static Release parse(String json)throws Failure {
            Release info=new Release();
            try(JsonReader input=new JsonReader(new StringReader(json))){
                input.beginObject();
                while(input.hasNext()){
                    String key=input.nextName();
                    if(key.equals("versionCode")&&info.code==0)
                        info.code=Integer.parseInt(read(input,JsonToken.NUMBER,"[1-9][0-9]{0,9}"));
                    else if(key.equals("size")&&info.size==0)
                        info.size=Integer.parseInt(read(input,JsonToken.NUMBER,"[1-9][0-9]{0,7}"));
                    else if(key.equals("versionName")&&info.version==null)
                        info.version=read(input,JsonToken.STRING,"[0-9]{1,5}(?:\\.[0-9]{1,5}){2}");
                    else if(key.equals("sha256")&&info.sha==null)
                        info.sha=read(input,JsonToken.STRING,"[a-fA-F0-9]{64}");
                    else throw new Failure("invalid");
                }
                input.endObject();
                if(input.peek()!=JsonToken.END_DOCUMENT||info.code<1||info.version==null||
                        info.size<1||info.size>MAX_APK||info.sha==null)throw new Failure("invalid");
                return info;
            }catch(IOException|RuntimeException invalid){throw new Failure("invalid");}
        }
    }
    private static final class Job {
        final Release target;
        final long deadline;
        volatile boolean stopped;
        volatile HttpsURLConnection connection;
        Job(Release target,long duration){
            this.target=target;deadline=SystemClock.elapsedRealtime()+duration;
        }
        void guard()throws Failure {
            if(stopped)throw new Failure("cancelled");
            if(SystemClock.elapsedRealtime()>=deadline)throw new Failure("timeout");
        }
    }

    private void state(String name,String version,int progress,String reason){
        JSONObject message=new JSONObject();
        try{
            message.put("state",name);
            if(version!=null)message.put("version",version);
            if(progress>=0)message.put("progress",progress);
            if(reason!=null)message.put("reason",reason);
        }catch(JSONException impossible){throw new IllegalStateException(impossible);}
        emit.accept(message);
    }
    boolean busy(){return active!=null||verifying!=null||installer.busy();}
    void check(){start(false);}
    void install(){start(true);}
    private void start(boolean install){
        if(active!=null||verifying!=null)return;
        if(!interactive.getAsBoolean()){state("cancelled",null,-1,null);return;}
        if(installer.busy()){state("error",null,-1,"busy");return;}
        Release target=install?available:null;
        if(install&&target==null){state("error",null,-1,"missing");return;}
        available=null;
        if(target!=null&&installer.blocked(target.sha)){state("error",target.version,-1,"blocked");return;}
        long duration=install?300000:40000;
        Job job=active=new Job(target,duration);
        ui.postDelayed(timeout,duration);
        if(install)state("downloading",target.version,0,null);
        else state("checking",null,-1,null);
        new Thread(()->run(job),"FrameRoom-Update").start();
    }
    void pause(){stop("cancelled");}
    void reset(){
        stop(null);available=null;verifying=null;
        // The Activity also resets the shared installer on document changes.
    }
    private void stop(String reason){
        Job job=active;
        if(job==null)return;
        job.stopped=true;active=null;
        ui.removeCallbacks(timeout);
        HttpsURLConnection connection=job.connection;
        if(connection!=null)new Thread(connection::disconnect,"FrameRoom-Cancel").start();
        if("cancelled".equals(reason))state("cancelled",null,-1,null);
        else if(reason!=null)state("error",null,-1,reason);
    }
    private boolean ready(Job job){
        if(active!=job)return false;
        if(!interactive.getAsBoolean()){pause();return false;}
        if(SystemClock.elapsedRealtime()>=job.deadline){stop("timeout");return false;}
        return true;
    }
    private void run(Job job){
        File temp=null;
        try{
            job.guard();
            if(job.target==null){
                ByteArrayOutputStream data=new ByteArrayOutputStream();
                download(job,data);
                Release info=Release.parse(data.toString("UTF-8"));
                long current=owner.getPackageManager().getPackageInfo(owner.getPackageName(),0).getLongVersionCode();
                if(current<=0)throw new Failure("unavailable");
                ui.post(()->{
                    if(!ready(job))return;
                    stop(null);
                    if(info.code<=current)state("current",null,-1,null);
                    else if(installer.blocked(info.sha))state("error",info.version,-1,"blocked");
                    else{available=info;state("available",info.version,-1,null);}
                });
                return;
            }
            temp=File.createTempFile("fr-update-",".apk",owner.getCacheDir());
            try(OutputStream out=new FileOutputStream(temp)){download(job,out);}
            File file=temp;
            if(ui.post(()->offer(job,file)))temp=null;
        }catch(Exception error){
            String reason=error instanceof Failure?((Failure)error).reason:
                error instanceof SocketTimeoutException?"timeout":error instanceof IOException?"network":"unavailable";
            ui.post(()->{if(ready(job))stop(reason);});
        }finally{if(temp!=null)temp.delete();}
    }
    private void offer(Job job,File file){
        if(!ready(job)){file.delete();return;}
        stop(null);verifying=job;
        Release info=job.target;
        state("verifying",info.version,-1,null);
        // ApkUpdate verifies exact length, SHA-256, versionCode, package and current signer
        // before its native confirmation and rechecks the bytes while writing the session.
        installer.offer(file,info.size,info.sha,info.code,info.version,status->{
            if(verifying!=job)return;
            verifying=null;
            if("installed".equals(status)||"current".equals(status)||"cancelled".equals(status))
                state(status,info.version,-1,null);
            else state("error",info.version,-1,status);
        });
    }

    // The first hop is fixed. GitHub can resolve "latest" only to the same asset
    // in this repository and can issue a short-lived URL for its HTTPS asset CDN.
    private static URI redirect(URI source,String location,String suffix)throws Failure {
        if(location==null||location.length()>8192||!"github.com".equals(source.getHost()))
            throw new Failure("invalid");
        URI next;
        try{next=source.resolve(URI.create(location));}
        catch(IllegalArgumentException invalid){throw new Failure("invalid");}
        if(!"https".equals(next.getScheme())||next.getRawUserInfo()!=null||next.getRawFragment()!=null||
                next.getPort()!=-1&&next.getPort()!=443)throw new Failure("invalid");
        String host=next.getHost();
        if("release-assets.githubusercontent.com".equals(host)||"objects.githubusercontent.com".equals(host))return next;
        if("github.com".equals(host)&&next.getRawQuery()==null&&next.getRawPath().matches(
                RELEASES+"download/v[0-9]{1,5}(?:\\.[0-9]{1,5}){2}/FrameRoom-Mobile\\."+suffix))return next;
        throw new Failure("invalid");
    }
    private void download(Job job,OutputStream output)throws IOException {
        String suffix=job.target==null?"json":"apk";
        int limit=job.target==null?MAX_INFO:job.target.size;
        URI address=URI.create(LATEST+suffix);
        for(int hop=0;hop<5;hop++){
            job.guard();
            HttpsURLConnection c=(HttpsURLConnection)address.toURL().openConnection();
            job.connection=c;
            try{
                c.setInstanceFollowRedirects(false);c.setUseCaches(false);
                c.setConnectTimeout(12000);c.setReadTimeout(20000);
                c.setRequestProperty("User-Agent","FrameRoom-Mobile");
                c.setRequestProperty("Accept-Encoding","identity");
                job.guard();
                int status=c.getResponseCode();
                if(status==301||status==302||status==303||status==307||status==308){
                    address=redirect(address,c.getHeaderField("Location"),suffix);
                    continue;
                }
                if(status!=200)throw new Failure(status==404?"missing":"network");
                long length=c.getContentLengthLong();
                if(length>limit||job.target!=null&&length>=0&&length!=limit)throw new Failure("invalid");
                try(InputStream in=c.getInputStream()){
                    byte[] chunk=new byte[32768];
                    int total=0,last=0;
                    for(;;){
                        job.guard();
                        int count=in.read(chunk);
                        if(count<0)break;
                        if(count==0||count>limit-total)throw new Failure("invalid");
                        output.write(chunk,0,count);
                        total+=count;
                        if(job.target!=null){
                            int progress=total*100/limit;
                            if(progress!=last){
                                last=progress;
                                ui.post(()->{if(ready(job))state("downloading",job.target.version,progress,null);});
                            }
                        }
                    }
                    if(total==0||length>=0&&length!=total||job.target!=null&&total!=limit)throw new Failure("invalid");
                    return;
                }
            }finally{job.connection=null;c.disconnect();}
        }
        throw new Failure("invalid");
    }
}
