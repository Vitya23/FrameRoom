'use strict';
// Run the production receiver against a local simulation of Android system
// services. The actual APK is compiled separately against the platform jar.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const mobile=path.resolve(__dirname,'../mobile-android');
const manifest=fs.readFileSync(path.join(mobile,'AndroidManifest.xml'),'utf8');
for(const name of ['.QuickReply','.QuickReply$Open']){
 const declaration=manifest.split('android:name="'+name+'"')[1]?.split('>')[0];
 assert(declaration?.includes('android:exported="false"'));
}
const work=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-remote-input-'));
const files=[];
function mock(qualified,body){
 const name=qualified.split('.').pop(),file=path.join(work,name+'.java');
 fs.writeFileSync(file,'package '+qualified.slice(0,-name.length-1)+';\n'+body);
 files.push(file);
}
function run(bin,args){
 const exe=process.platform==='win32'?bin+'.exe':bin;
 execFileSync(process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',exe):exe,args,{stdio:'inherit',windowsHide:true});
}
try{
 mock('android.content.Context',`public class Context {
  public static final android.app.KeyguardManager guard=new android.app.KeyguardManager();
  public static final android.app.NotificationManager notes=new android.app.NotificationManager();
  public <T>T getSystemService(Class<T> type){return type.cast(type.isInstance(guard)?guard:notes);}
  public String getPackageName(){return "app.frameroom.companion";}
  public Context getApplicationContext(){return this;}
 }`);
 mock('android.content.Intent',`public class Intent {
  public static final int FLAG_ACTIVITY_NEW_TASK=1,FLAG_ACTIVITY_SINGLE_TOP=2,FLAG_ACTIVITY_CLEAR_TOP=4;
  public Class<?> target;public String pkg,id,action;public android.os.Bundle results;
  public Intent(){} public Intent(Context c,Class<?> t){target=t;}
  public Intent setPackage(String s){pkg=s;return this;} public Intent setFlags(int f){return this;}
  public Intent setAction(String a){action=a;return this;} public String getAction(){return action;}
  public Intent setIdentifier(String h){id=h;return this;} public String getIdentifier(){return id;}
 }`);
 mock('android.content.BroadcastReceiver',`public abstract class BroadcastReceiver {
  public abstract void onReceive(Context c,Intent i);
  public static class PendingResult {public boolean done;public void finish(){assert !done;done=true;}}
  public PendingResult result; public PendingResult goAsync(){return result=new PendingResult();}
 }`);
 mock('android.os.Bundle',`public class Bundle extends java.util.HashMap<String,String>{
  public void putString(String key,String v){put(key,v);}
  public String getString(String key){return get(key);}
  public CharSequence getCharSequence(String key){return get(key);}
 }`);
 mock('android.os.Handler',`public class Handler {
  public static Runnable timer; public Handler(Looper looper){}
  public void postDelayed(Runnable r,long ms){assert timer==null;timer=r;}
  public void removeCallbacks(Runnable r){assert timer==r;timer=null;}
 }`);
 mock('android.os.Looper','public class Looper {public static Looper getMainLooper(){return null;}}');
 mock('android.os.SystemClock','public class SystemClock {public static long now;public static long elapsedRealtime(){return now;}}');
 mock('android.os.Build','public class Build {public static class VERSION {public static int SDK_INT;}}');
 mock('android.view.WindowManager','public class WindowManager {public static class LayoutParams {public static final int FLAG_SECURE=1;}}');
 mock('android.graphics.drawable.Icon','public class Icon {public static Icon createWithResource(android.content.Context c,int id){return new Icon();}}');
 mock('android.app.KeyguardManager','public class KeyguardManager {public boolean locked;public boolean isDeviceLocked(){return locked;}public boolean isKeyguardLocked(){return locked;}}');
 mock('android.app.Activity',`import android.content.*;public class Activity extends Context {
  public Intent intent,launched;public void finish(){} protected void onCreate(android.os.Bundle state){}
  public Activity getWindow(){return this;} public void addFlags(int n){}
  public void setIntent(Intent i){intent=i;} public Intent getIntent(){return intent;}
  public void startActivity(Intent i){launched=i;}
 }`);
 mock('android.app.RemoteInput',`public class RemoteInput {
  public String key;public static android.os.Bundle getResultsFromIntent(android.content.Intent i){return i.results;}
  public static class Builder {RemoteInput input=new RemoteInput(); public Builder(String k){input.key=k;}
   public Builder setLabel(String s){return this;} public RemoteInput build(){return input;}}
 }`);
 mock('android.app.PendingIntent',`import android.content.*; public class PendingIntent {
  public static final int FLAG_ONE_SHOT=1,FLAG_MUTABLE=2,FLAG_IMMUTABLE=4;
  public Intent intent;public boolean activity;public int flags;
  public static PendingIntent getActivity(Context c,int n,Intent i,int f){PendingIntent p=getBroadcast(c,n,i,f);p.activity=true;return p;}
  public static PendingIntent getBroadcast(Context c,int n,Intent i,int f){PendingIntent p=new PendingIntent();p.intent=i;p.flags=f;return p;}
 }`);
 mock('android.app.Notification',`public class Notification {
  public static final int VISIBILITY_PRIVATE=0;
  public android.os.Bundle extras;public PendingIntent contentIntent;public Action button;public String text;
  public java.util.Map<String,Action> choices=new java.util.HashMap<>();
  public String getChannelId(){return "direct";}
  public static class Action {
   public static final int SEMANTIC_ACTION_REPLY=1;
   public String label;public boolean auth;public PendingIntent callback;public RemoteInput input;
   public static class Builder {
    Action a=new Action();
    public Builder(android.graphics.drawable.Icon icon,String s,PendingIntent p){a.label=s;a.callback=p;}
    public Builder addRemoteInput(RemoteInput i){a.input=i;return this;}
    public Builder setSemanticAction(int i){assert i==1;return this;}
    public Builder setAllowGeneratedReplies(boolean b){assert !b;return this;}
    public Builder setAuthenticationRequired(boolean b){a.auth=b;return this;}
    public Action build(){return a;}
   }
  }
  public static class Builder {
   Notification n=new Notification();public Builder(android.content.Context c,String channel){}
   public Builder addAction(Action a){if(n.button==null)n.button=a;n.choices.put(a.label,a);return this;} public Builder addExtras(android.os.Bundle b){n.extras=b;return this;}
   public Builder setContentTitle(String s){return this;} public Builder setContentText(String s){n.text=s;return this;}
   public Builder setContentIntent(PendingIntent p){n.contentIntent=p;return this;} public Builder setLocalOnly(boolean b){return this;}
   public Builder setTimeoutAfter(long ms){return this;} public Builder setVisibility(int i){return this;}
   public Builder setOnlyAlertOnce(boolean b){assert b;return this;} public Builder setSmallIcon(int n){return this;}
   public Builder setAutoCancel(boolean b){return this;} public Notification build(){return n;}
  }
 }`);
 mock('android.service.notification.StatusBarNotification',`public class StatusBarNotification {
  public android.app.Notification getNotification(){return android.content.Context.notes.active;}
  public String getTag(){return null;} public int getId(){return 77;}
 }`);
 mock('android.app.NotificationManager',`import android.service.notification.StatusBarNotification;
 public class NotificationManager {
  public Notification active;
  public void cancel(String tag,int id){assert id==77;active=null;}
  public StatusBarNotification[] getActiveNotifications(){return new StatusBarNotification[]{new StatusBarNotification()};}
  public void notify(String tag,int id,Notification n){assert id==77;active=n;}
 }`);
 mock('org.json.JSONObject',`public class JSONObject extends java.util.HashMap<String,Object>{
  public JSONObject put(String k,Object v){super.put(k,v);return this;}
  public Object opt(String k){return get(k);}public String optString(String k){return (String)get(k);}
 }`);
 run('javac',['--release','11','-encoding','UTF-8','-proc:none','-cp',work,'-d',work,...files,
  path.join(mobile,'src/QuickReply.java'),path.join(__dirname,'QuickReplyTest.java')]);
 run('java',['-ea','-cp',work,'app.frameroom.companion.QuickReplyTest']);
}finally{
 if(path.dirname(work)===path.resolve(os.tmpdir())&&path.basename(work).startsWith('frameroom-remote-input-'))
  fs.rmSync(work,{recursive:true,force:true});
}
