package app.frameroom.companion;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.function.Predicate;
import org.json.JSONObject;
import static app.frameroom.mesh.RoomTransport.event;

/** Receiver for one explicitly requested update. No network sockets or peer paths. */
final class ApkTransfer {
    private static final int BLOCK=12288, LIMIT=16*1024*1024;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final ExecutorService writer=Executors.newSingleThreadExecutor();
    private final Activity owner;
    private final ApkUpdate installer;
    private final Predicate<String> active;
    private final Consumer<JSONObject> emit;
    private Job job;
    private final Runnable timeout=()->stop("timeout");

    private static final class Job {
        final String sid,id;
        final int version;
        final long deadline=SystemClock.elapsedRealtime()+300000;
        int offset,size,target;
        String hash;
        boolean waiting;
        File file; // writer thread until the final completion callback
        Job(String sid,String id,int version){this.sid=sid;this.id=id;this.version=version;}
        boolean matches(JSONObject m){return sid.equals(m.opt("sid"))&&id.equals(m.opt("id"));}
    }

    ApkTransfer(Activity owner,ApkUpdate installer,Predicate<String> active,Consumer<JSONObject> emit){
        this.owner=owner;this.installer=installer;this.active=active;this.emit=emit;
        // Recover incomplete downloads from a killed process. Only touch our own
        // stale, application-private files, never a caller-provided filename.
        writer.execute(()->{
            File[] files=owner.getCacheDir().listFiles();
            if(files!=null)for(File f:files){
                if(f.getName().matches("fr-update-[a-zA-Z0-9_-]{1,120}\\.apk")&&
                    f.lastModified()<System.currentTimeMillis()-86400000L)f.delete();
            }
        });
    }
    void start(JSONObject m,boolean gesture){
        String sid=m.optString("sid",""),id=m.optString("id","");
        if(!sid.matches("[0-9a-f]{24}")||!id.matches("[0-9a-f]{24}"))return;
        String error="busy";
        if(!gesture||!active.test(sid))error="cancelled";
        else if(job==null&&!installer.busy()){
            try{
                long v=owner.getPackageManager().getPackageInfo(owner.getPackageName(),0).getLongVersionCode();
                if(v<1||v>Integer.MAX_VALUE)throw new IllegalStateException();
                job=new Job(sid,id,(int)v);
                request(job);
                return;
            }catch(Exception unavailable){error="unavailable";}
        }
        emit.accept(event("apkDone","sid",sid,"id",id,"status",error));
    }
    private void request(Job j){
        if(job!=j)return;
        if(!active.test(j.sid)){stop("cancelled");return;}
        if(SystemClock.elapsedRealtime()>=j.deadline){stop("timeout");return;}
        j.waiting=true;
        ui.removeCallbacks(timeout);
        ui.postDelayed(timeout,15000);
        emit.accept(event("apkNext","sid",j.sid,"id",j.id,"offset",j.offset,"version",j.version));
    }
    private static int number(JSONObject m,String name){
        Object value=m.opt(name);
        return value instanceof Integer?(Integer)value:-1;
    }
    void part(JSONObject m){
        Job j=job;
        if(j==null||!j.waiting||!j.matches(m))return;
        if(!active.test(j.sid)){stop("cancelled");return;}
        if(number(m,"offset")!=j.offset){stop("invalid");return;}
        String status=m.optString("status","");
        if(!"data".equals(status)){
            stop(status.matches("current|missing|busy")?status:"invalid");
            return;
        }
        int size=number(m,"size"),target=number(m,"version");
        String hash=m.optString("hash",""),data=m.optString("data","");
        if(size<=j.offset||size>LIMIT||target<=j.version||!hash.matches("[0-9a-f]{64}")||
            j.offset!=0&&(j.size!=size||j.target!=target||!hash.equals(j.hash))){
            stop("invalid");return;
        }
        int count=Math.min(size-j.offset,BLOCK);
        if(data.length()!=4*((count+2)/3)||!data.matches("[A-Za-z0-9+/]+={0,2}")){stop("invalid");return;}
        j.waiting=false;j.hash=hash;j.size=size;j.target=target;
        writer.execute(()->{
            try{
                byte[] bytes=Base64.decode(data,Base64.NO_WRAP);
                if(bytes.length!=count||!data.equals(Base64.encodeToString(bytes,Base64.NO_WRAP))){
                    failed(j,"invalid");return;
                }
                if(j.file==null)j.file=File.createTempFile("fr-update-",".apk",owner.getCacheDir());
                try(FileOutputStream output=new FileOutputStream(j.file,true)){
                    output.write(bytes);
                }
                ui.post(()->written(j,count));
            }catch(Exception failed){failed(j,"unavailable");}
        });
    }
    private void written(Job j,int count){
        if(job!=j)return;
        if(!active.test(j.sid)){stop("cancelled");return;}
        j.offset+=count;
        if(j.offset<j.size){
            // Bound packet rate even on a fast LAN. Leave room for chat and pings.
            ui.postDelayed(()->request(j),15);
            return;
        }
        ui.removeCallbacks(timeout);job=null;
        emit.accept(event("apkVerifying","sid",j.sid,"id",j.id));
        installer.offer(j.file,j.size,j.hash,j.target,null,status->
            emit.accept(event("apkDone","sid",j.sid,"id",j.id,"status",status)));
    }
    private void failed(Job j,String reason){ui.post(()->{if(job==j)stop(reason);});}
    void cancel(JSONObject m){if(job!=null&&job.matches(m))stop(null);}
    void stop(String reason){
        Job j=job;
        if(j==null)return;
        job=null;
        ui.removeCallbacks(timeout);
        writer.execute(()->{if(j.file!=null)j.file.delete();});
        if(reason!=null)emit.accept(event("apkDone","sid",j.sid,"id",j.id,"status",reason));
    }
    void destroy(){stop(null);writer.shutdown();}
}
