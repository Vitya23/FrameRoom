package app.frameroom.companion;

import android.app.job.*;
import android.content.Context;
import android.os.*;
import java.util.*;
import java.util.concurrent.*;
import java.io.IOException;

class JSONObject extends HashMap<String,Object> {
    JSONObject getJSONObject(String k){return (JSONObject)get(k);}
    String getString(String k){return (String)Objects.requireNonNull(get(k));}
    long getLong(String k){return (long)get(k);}
    String optString(String k){return optString(k,"");}
    String optString(String k,String d){return (String)getOrDefault(k,d);}
    boolean optBoolean(String k,boolean d){return (boolean)getOrDefault(k,d);}
}
class FakeTransport {
    int requests;
    String failure;
    JSONObject checked(JSONObject c,String kind,String id,String hash,long until,int connect,int read,long deadline)throws Exception{
        requests++;
        if(failure!=null){SystemClock.t+=3500;throw new IOException(failure);}
        return new JSONObject();
    }
    static String error(Throwable t){while(t.getCause()!=null)t=t.getCause();return t.getMessage();}
}
class WakeHarness {
    static final String HASH="a".repeat(64);
    static final Context app=new Context();
    static final PushRelay relay=new PushRelay();
    static final ExecutorService verification=Executors.newFixedThreadPool(2),callVerification=Executors.newSingleThreadExecutor();
    static PushBridge current;
    static PushBridge service(Context ignore){return current;}
    static JSONObject obj(Object... args){
        JSONObject row=new JSONObject();for(int i=0;i<args.length;i+=2)row.put((String)args[i],args[i+1]);return row;
    }
    static class Vault {
        Map<String,JSONObject> data=new ConcurrentHashMap<>();
        String seal(String field,JSONObject row){String sealed=UUID.randomUUID().toString();write(field+sealed,row);return sealed;}
        JSONObject open(String field,String sealed){return read(field+sealed);}
        boolean write(String field,JSONObject row){data.put(field,row);return true;}
        JSONObject read(String field){return data.get(field);}
    }
    static final Vault vault=new Vault();
    static class Notices {
        Set<String> seen=ConcurrentHashMap.newKeySet();
        int shown;
        boolean handled(String id){return seen.contains(id);}
        void cancel(String hash,String id){seen.add(id);}
        void show(JSONObject c,String kind,String id,String hash,long until,JSONObject decoded){if(seen.add(id))shown++;}
    }
    static final Notices notices=new Notices();
    static class Main {boolean interactive(){return false;}void pushEvent(JSONObject o){}}
    static class UI {void post(Runnable task){task.run();}}
    final UI ui=new UI();
    final java.lang.ref.WeakReference<Main> host=new java.lang.ref.WeakReference<>(null);
    JSONObject config=obj("target","dest","profile","profile","peers",obj(HASH,obj())),pendingOpen;
    boolean eligible(JSONObject c,String h){return config==c&&c!=null&&!c.optBoolean("silent",false)&&HASH.equals(h);}
    boolean locked(){return true;}
    String wake;
    JSONObject event(Object...args){return obj();}
    boolean matchesOpen(String hash,String id){return false;}
    void finishOpen(String stage,String why){}
}
public class PushWakeRetryTest extends WakeHarness {
    static JobScheduler jobs=Context.jobs;
    static Map<String,String> hint(String kind){
        return Map.of("id",PushCodec.random().substring(0,32),"grantHash",HASH,"kind",kind,
            "until",Long.toString(System.currentTimeMillis()+("call".equals(kind)?32000:86400000)));
    }
    static JobInfo first(Map<String,String> data){
        current=new PushBridge();jobs.pending.clear();relay.requests=notices.shown=0;
        relay.failure="dns";current.receive(data,true);
        assert relay.requests==1&&jobs.pending.size()==1;
        JobInfo job=jobs.getAllPendingJobs().get(0);
        assert job.network==JobInfo.NETWORK_TYPE_ANY&&!job.extras.toString().contains(HASH);
        assert job.extras.size()==2;
        return job;
    }
    static void execute(JobInfo job)throws Exception{
        PushWakeJob service=new PushWakeJob();
        assert service.onStartJob(new JobParameters(job));
        for(int n=0;n<300&&service.completions==0;n++)Thread.sleep(10);
        assert service.completions==1&&!service.reschedule;
    }
    public static void main(String[] args)throws Exception{
        try{
            // Move Android uptime before the first hint, never warm the
            // simulated phone with a successful message before a call.
            for(int minutes:new int[]{10,30,60})for(String first:new String[]{"pc-call","phone-call","message"}){
                SystemClock.t+=minutes*60000L;
                var hint=hint(first.endsWith("call")?"call":"message");
                current=new PushBridge();jobs.pending.clear();relay.requests=notices.shown=0;relay.failure=null;
                current.receive(hint,true);current.receive(hint,true);
                assert notices.shown==1&&relay.requests==1&&jobs.pending.isEmpty();
            }
            System.out.println("PASS synthetic idle 10/30/60 min, call or DM first, duplicate hint suppressed");
            for(String kind:new String[]{"call","message"}){
                JobInfo j=first(hint(kind));assert j.isExpedited();
                SystemClock.t+=6500;relay.failure=null;current=new PushBridge();
                execute(j);assert notices.shown==1&&relay.requests==2;
                execute(j);assert notices.shown==1&&relay.requests==2;
            }
            jobs.rejectExpedited=true;
            JobInfo j=first(hint("call"));assert !j.isExpedited();
            execute(j);execute(j);assert relay.requests==2&&notices.shown==0;
            jobs.rejectExpedited=false;Build.VERSION.SDK_INT=29;
            var call=hint("call");j=first(call);assert !j.isExpedited();
            var cancel=new HashMap<>(call);cancel.put("kind","cancel");current.receive(cancel,true);
            relay.failure=null;execute(j);assert notices.shown==0&&relay.requests==1;
            j=first(hint("call"));SystemClock.t+=33000;
            assert !new PushWakeJob().onStartJob(new JobParameters(j))&&relay.requests==1;
            j=first(hint("message"));current.config.put("profile","other");execute(j);assert relay.requests==1;
            j=first(hint("call"));current.config.put("target","replaced");execute(j);assert relay.requests==1;
            j=first(hint("call"));current.config.put("silent",true);execute(j);assert relay.requests==1;
            j=first(hint("call"));PushWakeJob stopped=new PushWakeJob();
            assert stopped.onStartJob(new JobParameters(j));assert !stopped.onStopJob(new JobParameters(j));
            Thread.sleep(550);assert stopped.completions==0&&relay.requests==1;
            jobs.pending.clear();
            for(String terminal:new String[]{"tls","relay","http403","http429","internal"}){
                relay.failure=terminal;current.receive(hint("call"),false);assert jobs.pending.isEmpty();
            }
            assert vault.read("callSignal").optBoolean("normal",false);
            assert PushWakeRetry.deadline("message",999999L,0,0)==120000L;
            assert PushWakeRetry.budget(900L,2000L,910L,10L)<=0;
            System.out.println("PASS wake after idle, two reads max, expiry, cancel, profile, stopped job, OS fallback, no retries on denial");
        }finally{verification.shutdownNow();callVerification.shutdownNow();}
    }
}
