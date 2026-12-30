package app.frameroom.companion;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.PersistableBundle;
import android.os.SystemClock;
import java.util.HashMap;
import java.util.Map;

/** Continue a failed FCM check with an OS-managed lifetime. No persisted jobs,
 * periodic wakeups or plaintext delivery handles. Calls have their own slots. */
public final class PushWakeJob extends JobService {
    private static final int BASE=0x46525700;
    // JobParameters may be reconstructed by Binder on stop. Match both the
    // slot and the sealed ticket. Only the main looper touches this map.
    private final Map<Integer,Check> running=new HashMap<>();
    private final class Check extends Thread {
        final PushBridge bridge;
        final JobParameters params;
        final String ticket;
        volatile boolean active=true;
        Check(PushBridge bridge,JobParameters params,String ticket){
            super("FrameRoom-push-check");
            this.bridge=bridge;this.params=params;this.ticket=ticket;
        }
        void stopCheck(){active=false;interrupt();}
        @Override public void run(){
            try{bridge.retryWake(params.getJobId(),ticket,()->active);}
            finally{
                bridge.ui.post(()->{
                    if(running.remove(params.getJobId(),this))jobFinished(params,false);
                });
            }
        }
    }

    static synchronized boolean schedule(Context app,boolean call,String ticket,long deadline){
        if(ticket==null)return false;
        try{
            JobScheduler jobs=app.getSystemService(JobScheduler.class);
            long now=SystemClock.elapsedRealtime();
            if(jobs==null||deadline<=now)return false;
            for(int i=call?0:2;i<(call?2:8);i++){
                int slot=BASE+i;
                JobInfo pending=jobs.getPendingJob(slot);
                if(pending!=null&&pending.getExtras().getLong("deadline")>now)continue;
                PersistableBundle data=new PersistableBundle();
                data.putString("ticket",ticket);
                data.putLong("deadline",deadline);
                JobInfo.Builder job=new JobInfo.Builder(slot,new ComponentName(app,PushWakeJob.class))
                    .setExtras(data).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
                if(Build.VERSION.SDK_INT>=31){
                    try{
                        if(jobs.schedule(job.setExpedited(true).build())==JobScheduler.RESULT_SUCCESS)return true;
                    }catch(RuntimeException unavailable){/* Retry as a regular job. */}
                    job.setExpedited(false);
                }
                return jobs.schedule(job.build())==JobScheduler.RESULT_SUCCESS;
            }
        }catch(RuntimeException unavailable){return false;}
        return false;
    }

    @Override public boolean onStartJob(JobParameters params){
        if(params.getExtras().getLong("deadline")<=SystemClock.elapsedRealtime())return false;
        PushBridge bridge=PushBridge.service(this);
        if(bridge==null)return false;
        String ticket=params.getExtras().getString("ticket");
        if(ticket==null)return false;
        Check task=new Check(bridge,params,ticket);
        Check old=running.put(params.getJobId(),task);
        if(old!=null)old.stopCheck();
        task.start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params){
        Check task=running.get(params.getJobId());
        if(task==null||!task.ticket.equals(params.getExtras().getString("ticket")))return false;
        running.remove(params.getJobId());
        task.stopCheck();
        return false;
    }
}
