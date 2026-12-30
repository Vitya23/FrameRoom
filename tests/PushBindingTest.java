package app.frameroom.companion;

import android.app.job.*;
import android.content.Context;
import java.util.ArrayDeque;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** A new bridge represents a new process, with the original encrypted store
 * replaced by a copy-on-write memory store. HTTP can be interrupted explicitly. */
class Harness {
    static final Context app=new Context();
    static final Vault vault=new Vault();
    static final PushRelay relay=new PushRelay();
    static PushBridge current;
    static PushBridge service(Context c){return current;}
    JSONObject callback,config;
    String bound="",enabling="",phase="",lastError="";
    int attempt,registrationTry,mediaGeneration;
    boolean checkedToken;
    long retryAt;
    static boolean linkedView;
    static boolean linked(Context c){return linkedView;}
    final Queue registration=new Queue();
    final Queue ui=new Queue();
    final Notices notices=new Notices();
    void finishOpen(String a,String b){}
    void queueRemoval(String owner){}
    void capabilities(){}
    void retire(){}
    void recoverRing(){}
    static JSONObject obj(Object... fields){
        JSONObject value=new JSONObject();
        for(int i=0;i<fields.length;i+=2)value.put((String)fields[i],fields[i+1]);
        return value;
    }
    static class Vault {
        JSONObject saved;
        boolean fail;
        JSONObject read(String key){return saved==null?null:new JSONObject(saved.toString());}
        boolean write(String key,JSONObject value){
            if(fail)return false;
            if(key.equals("subscription"))saved=value==null?null:new JSONObject(value.toString());
            return true;
        }
    }
    static class Queue {
        final ArrayDeque<Runnable> tasks=new ArrayDeque<>();
        void execute(Runnable task){tasks.add(task);}
        boolean post(Runnable task){task.run();return true;}
        void flush(){while(!tasks.isEmpty())tasks.remove().run();}
    }
    static class Notices {void close(){}void reset(){}void review(JSONObject c){}}
    static class PrivateAlerts {static String clean(String value,int max){return value;}}
    static class Looper {static Object myLooper(){return null;}static Object getMainLooper(){return app;}}
    static class FirebaseMessaging {
        static FirebaseMessaging getInstance(){return new FirebaseMessaging();}
        void setAutoInitEnabled(boolean value){assert !value;}
        Object deleteToken(){return null;}
    }
    static class Tasks {static void await(Object task,int n,TimeUnit unit){}}
    static class PushRelay {
        String fail;
        int posts;
        JSONObject last;
        void post(JSONObject request)throws Exception{
            posts++;
            last=request;
            assert "bind".equals(request.getString("op"));
            assert !request.has("bindingTicket")&&!vault.saved.has("bindingTicket");
            if(fail!=null)throw new Exception(fail);
        }
        static String error(Exception e){return e.getMessage();}
    }
}

public final class PushBindingTest extends Harness {
    static PushBridge enrolled()throws Exception{
        Context.jobs.pending.clear();Context.jobs.reject=false;linkedView=false;relay.fail=null;relay.posts=0;
        String owner="a".repeat(64);
        vault.saved=obj("owner",owner,"target",PushCodec.target(owner),"profile","b".repeat(32),
            "token","old","bound","prev","peers",obj("c".repeat(64),new JSONObject()),"cardHash","d".repeat(64));
        return new PushBridge();
    }
    static JSONObject settings(){
        JSONObject grant=obj("grantHash","c".repeat(64),"key","e".repeat(64),"history",true);
        return obj("peers",new JSONArray().put(grant),"cardHash","d".repeat(64),"mode","sender");
    }
    static JobParameters rotation(PushBridge bridge){
        bridge.refreshed("new");
        assert Context.jobs.pending.size()==1;
        JobInfo info=Context.jobs.getAllPendingJobs().get(0);
        assert info.network==JobInfo.NETWORK_TYPE_ANY&&info.delay==0&&info.backoff==0;
        assert info.extras.size()==1&&PushCodec.identity(info.extras.getString("ticket"));
        assert vault.saved.getString("bindingTicket").equals(info.extras.getString("ticket"));
        assert vault.saved.getString("token").equals("new")&&!vault.saved.has("bound");
        return new JobParameters(info);
    }
    public static void main(String[] args)throws Exception{
        PushBindingJob job=new PushBindingJob();
        PushBridge b=enrolled();
        b.refreshed("old");
        assert Context.jobs.pending.isEmpty()&&b.registration.tasks.isEmpty();
        JobParameters p=rotation(b);
        assert b.registration.tasks.isEmpty()&&relay.posts==0;
        b=new PushBridge(); // process died after FCM returned
        assert job.onStartJob(p);
        assert !vault.saved.has("bindingTicket");
        b.registration.flush();
        assert relay.posts==1&&!job.reschedule&&job.completions==1;
        assert vault.saved.has("bound")&&!job.onStartJob(p);
        assert relay.last.getString("token").equals("new")&&relay.last.getString("cardHash").equals("d".repeat(64));
        assert relay.last.getString("owner").equals("a".repeat(64));

        // Either the app or Android may dispatch first. A local privacy
        // change replaces the config object without changing the grants.
        for(boolean jobFirst:new boolean[]{true,false}){
            b=enrolled();p=rotation(b);
            if(jobFirst)assert job.onStartJob(p);
            int[] replied={0};
            b.foreground(error->{assert error==null;replied[0]++;});
            b.syncSettings(settings(),error->{assert error==null;replied[0]++;});
            assert !job.onStartJob(p)&&b.registration.tasks.size()==1;
            if(!jobFirst)assert Context.jobs.pending.isEmpty();
            b.registration.flush();
            assert replied[0]==2&&relay.posts==1&&vault.saved.getString("mode").equals("sender");
            b.foreground(error->{assert error==null;});
            assert b.registration.tasks.isEmpty();
        }
        for(String failure:new String[]{"dns","timeout","http503","http403","tls","config"}){
            b=enrolled();p=rotation(b);relay.fail=failure;
            assert job.onStartJob(p);b.registration.flush();
            assert !job.reschedule&&relay.posts==1;
            b=new PushBridge();assert !job.onStartJob(p);
            b.refreshed("new");assert b.registration.tasks.isEmpty();
            // The existing foreground recovery remains available.
            relay.fail=null;b.foreground(error->{assert error==null;});b.registration.flush();
            assert relay.posts==2&&vault.saved.has("bound");
        }
        b=enrolled();p=rotation(b);
        assert job.onStartJob(p);b.refreshed("newer");
        JobParameters newer=new JobParameters(Context.jobs.getAllPendingJobs().get(0));
        assert !job.onStartJob(p)&&job.onStartJob(newer);
        assert !job.onStopJob(p);b.registration.flush();
        assert relay.posts==1&&relay.last.getString("token").equals("newer");
        b=enrolled();p=rotation(b);
        JobParameters stopped=new JobParameters(Context.jobs.getAllPendingJobs().get(0));
        int completed=job.completions;
        assert job.onStartJob(p)&&!job.onStopJob(stopped);b.registration.flush();
        assert job.completions==completed&&relay.posts==0;
        b=new PushBridge();assert !job.onStartJob(p);
        b=enrolled();p=rotation(b);vault.fail=true;
        assert job.onStartJob(p);b.registration.flush();vault.fail=false;
        assert relay.posts==0&&vault.saved.has("bindingTicket");
        b=enrolled();p=rotation(b);b=new PushBridge();assert job.onStartJob(p);
        b.optOut();b.registration.flush();
        assert relay.posts==0&&vault.saved==null&&!job.reschedule&&Context.jobs.pending.isEmpty();
        b=new PushBridge();b.refreshed("after-disable");assert !job.onStartJob(p);
        assert b.registration.tasks.isEmpty()&&Context.jobs.pending.isEmpty();
        b=enrolled();p=rotation(b);b.pauseProfile();linkedView=true;b.registration.flush();
        assert relay.posts==0&&!job.onStartJob(p)&&Context.jobs.pending.isEmpty();
        b=enrolled();Context.jobs.reject=true;b.refreshed("new");b.registration.flush();
        assert relay.posts==1&&vault.saved.has("bound");
        System.out.println("PASS Android FCM one-shot rotation, process death, attach/sync coalescing, no background retries, foreground recovery, opt-out");
    }
}
