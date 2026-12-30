'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');

// In-memory scheduler for isolated JVM tests. Nothing leaves this process.
function jobStubs(stub){
 return [
  stub('Context',`package android.content;
   public class Context {
    public static final android.app.job.JobScheduler jobs=new android.app.job.JobScheduler();
    public Context getApplicationContext(){return this;}
    public <T>T getSystemService(Class<T> type){return type.cast(jobs);}
   }`),
  stub('ComponentName',`package android.content;
   public class ComponentName {public ComponentName(Context c,Class<?> type){}}`),
  stub('PersistableBundle',`package android.os;
   public class PersistableBundle extends java.util.HashMap<String,Object>{
    public String getString(String k){return (String)get(k);}
    public String getString(String k,String d){return (String)getOrDefault(k,d);}
    public void putString(String k,String v){put(k,v);}
    public void putLong(String k,long v){put(k,v);}
    public long getLong(String k,long d){return (Long)getOrDefault(k,d);}
    public long getLong(String k){return getLong(k,0L);}
    public void putBoolean(String k,boolean v){put(k,v);}
    public boolean getBoolean(String k){return Boolean.TRUE.equals(get(k));}
   }`),
  stub('JobInfo',`package android.app.job;
   import android.os.PersistableBundle;
   public class JobInfo {
    public static final int NETWORK_TYPE_ANY=1,BACKOFF_POLICY_EXPONENTIAL=1;
    public int id,network,policy;public long delay,backoff;public boolean expedited;
    public boolean isExpedited(){return expedited;}
    public PersistableBundle extras;
    public int getId(){return id;}
    public PersistableBundle getExtras(){return extras;}
    public static class Builder {
     final JobInfo j=new JobInfo();
     public Builder(int id,android.content.ComponentName component){j.id=id;}
     public Builder setRequiredNetworkType(int value){j.network=value;return this;}
     public Builder setExtras(PersistableBundle value){j.extras=value;return this;}
     public Builder setExpedited(boolean value){j.expedited=value;return this;}
     public Builder setMinimumLatency(long value){j.delay=value;return this;}
     public Builder setBackoffCriteria(long ms,int policy){j.backoff=ms;j.policy=policy;return this;}
     public JobInfo build(){return j;}
    }
   }`),
  stub('JobScheduler',`package android.app.job;
   public class JobScheduler {
    public static final int RESULT_SUCCESS=1,RESULT_FAILURE=0;
    public final java.util.Map<Integer,JobInfo> pending=new java.util.HashMap<>();
    public boolean reject,rejectExpedited;public int attempts;
    public int schedule(JobInfo job){attempts++;if(reject||rejectExpedited&&job.expedited)return RESULT_FAILURE;pending.put(job.id,job);return RESULT_SUCCESS;}
    public void cancel(int id){pending.remove(id);}
    public JobInfo getPendingJob(int id){return pending.get(id);}
    public java.util.List<JobInfo> getAllPendingJobs(){return new java.util.ArrayList<>(pending.values());}
   }`),
  stub('JobParameters',`package android.app.job;
   public class JobParameters {
    final JobInfo job;
    public JobParameters(JobInfo j){job=j;}
    public android.os.PersistableBundle getExtras(){return job.extras;}
    public int getJobId(){return job.id;}
   }`),
  stub('JobService',`package android.app.job;
   public abstract class JobService extends android.content.Context {
    public abstract boolean onStartJob(JobParameters p);
    public abstract boolean onStopJob(JobParameters p);
    public volatile int completions;public volatile boolean reschedule;
    public void jobFinished(JobParameters p,boolean again){reschedule=again;completions++;}
   }`)
 ];
}
module.exports={jobStubs};

function run(tool,args){
 const binary=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',binary):binary;
 const result=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true,timeout:30000});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(tool+' exited with '+result.status);
}

function test(){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-binding-'));
 const src=name=>path.resolve(__dirname,'../mobile-android/firebase-src',name+'.java');
 const stub=(name,body)=>{
  const file=path.join(tmp,name+'.java');
  fs.writeFileSync(file,body);
  return file;
 };
 // Compile the actual rotation, bind and opt-out methods against local fakes.
 function section(name,start,stop){
  const text=fs.readFileSync(src(name),'utf8'),a=text.indexOf(start),b=text.indexOf(stop,a);
  if(a<0||b<a)throw new Error('Missing production method '+start);
  return text.slice(a,b);
 }
 const bridge=(start,stop)=>section('PushBridge',start,stop);
 try{
  const files=[...jobStubs(stub),
   stub('JSONArray',`package org.json; public class JSONArray extends java.util.ArrayList<Object>{
    public JSONArray put(Object value){add(value);return this;}
    public int length(){return size();}
    public JSONObject getJSONObject(int i){return (JSONObject)get(i);}
   }`),
   stub('JSONObject',`package org.json;
    import java.util.*;
    public class JSONObject {
     static final Map<String,Map<String,Object>> snapshots=new HashMap<>();
     final Map<String,Object> data=new LinkedHashMap<>();
     public JSONObject(){}
     public JSONObject(String id){data.putAll(snapshots.get(id));}
     public String toString(){String id="snapshot-"+snapshots.size();snapshots.put(id,new LinkedHashMap<>(data));return id;}
     public JSONObject put(String k,Object v){data.put(k,v);return this;}
     public String getString(String k){return (String)Objects.requireNonNull(data.get(k));}
     public String optString(String k){return optString(k,"");}
     public String optString(String k,String d){return (String)data.getOrDefault(k,d);}
     public boolean optBoolean(String k,boolean d){return (Boolean)data.getOrDefault(k,d);}
     public boolean has(String k){return data.containsKey(k);}
     public void remove(String k){data.remove(k);}
     public JSONObject getJSONObject(String k){return (JSONObject)data.get(k);}
     public JSONArray getJSONArray(String k){return (JSONArray)data.get(k);}
     public JSONArray names(){JSONArray a=new JSONArray();a.addAll(data.keySet());return a;}
    }`),
   stub('PushBridge',`package app.frameroom.companion;
    import org.json.*;
    import java.util.concurrent.*;
    import java.util.function.Consumer;
    final class PushBridge extends Harness {
     ${bridge('private static final class Binding','private boolean retiring')}
     PushBridge(){
       ${bridge('config=vault.read("subscription")','notices=new PushNotices')}
       current=this;
     }
     ${bridge('void pauseProfile()','private void capabilities()')}
     void optOut(){disable();}
     void foreground(Consumer<String> done){bind(config,done);}
     void syncSettings(JSONObject request,Consumer<String> done)throws Exception{sync(config,request,done);}
     ${bridge('private JSONObject capabilitiesFor(','// No target is advertised')}
     ${bridge('private void disable()','private void media(')}
    }`),
   src('PushCodec'),src('PushBindingJob'),path.join(__dirname,'PushBindingTest.java')
  ];
  run('javac',['--release','11','-encoding','UTF-8','-proc:none','-d',tmp,...files]);
  run('java',['-ea','-cp',tmp,'app.frameroom.companion.PushBindingTest']);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
if(require.main===module)test();
