package app.frameroom.companion;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.PersistableBundle;

/** Owns the single bind for a token rotation. Only an opaque ticket reaches
 * JobScheduler. The encrypted subscription is the authority to spend it. */
public final class PushBindingJob extends JobService {
    private static final int ID=0x46524231;
    private volatile JobParameters running;

    static boolean schedule(Context app,String ticket){
        try{
            JobScheduler jobs=app.getSystemService(JobScheduler.class);
            PersistableBundle extras=new PersistableBundle();
            extras.putString("ticket",ticket);
            JobInfo job=new JobInfo.Builder(ID,new ComponentName(app,PushBindingJob.class))
                .setExtras(extras).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .build();
            return jobs!=null&&jobs.schedule(job)==JobScheduler.RESULT_SUCCESS;
        }catch(RuntimeException unavailable){return false;}
    }
    static void cancel(Context app){
        try{
            JobScheduler jobs=app.getSystemService(JobScheduler.class);
            if(jobs!=null)jobs.cancel(ID);
        }catch(RuntimeException unavailable){/* The ticket must still match on delivery. */}
    }
    @Override public boolean onStartJob(JobParameters params){
        PushBridge bridge=PushBridge.service(this);
        // Both validation and dispatch run on the main looper. Never replace
        // a running job's cancellation handle with a stale delivery.
        if(bridge==null||!bridge.canContinueBinding(params.getExtras().getString("ticket")))return false;
        running=params;
        bridge.continueBinding(()->running==params,()->{
            if(running!=params)return;
            running=null;
            jobFinished(params,false);
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){
        if(running==null||running.getJobId()!=params.getJobId()||
            !java.util.Objects.equals(running.getExtras().getString("ticket"),params.getExtras().getString("ticket")))return false;
        running=null;
        return false;
    }
}
