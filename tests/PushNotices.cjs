'use strict';
// The platform jar supplies Android types. Stand in for the OS notification
// surface, process-local clock and encrypted storage, never a real phone.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const mobile=path.resolve(__dirname,'../mobile-android');
const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;
const jar=process.env.ANDROID_JAR||(sdk&&path.join(sdk,'platforms/android-35/android.jar'))||
 path.resolve(__dirname,'../../work/mobile-sdk/platform/android-35/android.jar');
if(!fs.existsSync(jar))throw Error('Set ANDROID_JAR to a local Android 35 android.jar');
function run(tool,args){
 const bin=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',bin):bin;
 const r=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(tool+' failed with status '+r.status);
}
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-notice-'));
function stub(name,body){
 const file=path.join(temp,name+'.java');
 fs.writeFileSync(file,body);
 return file;
}
try{
 const types=[
  stub('Context','package android.content; public class Context {'+
   'public static final int MODE_PRIVATE=0; public Context getApplicationContext(){return this;}'+
   'public <T>T getSystemService(Class<T> c){return null;}'+
   'public SharedPreferences getSharedPreferences(String s,int mode){return new SharedPreferences();}}'),
  stub('Activity','package android.app; public class Activity extends android.content.Context {}'),
  stub('Build','package android.os; public class Build {public static class VERSION {public static int SDK_INT=30;}}'),
  stub('Intent','package android.content; public class Intent {'+
   'public static final int FLAG_ACTIVITY_NEW_TASK=1,FLAG_ACTIVITY_SINGLE_TOP=2; public final Class<?> target;public String action,id;'+
   'public Intent(Context c,Class<?> target){this.target=target;} public Intent setAction(String a){action=a;return this;}'+
   'public Intent setIdentifier(String i){id=i;return this;} public Intent addFlags(int flags){return this;}}'),
  stub('PendingIntent','package android.app; import android.content.*; public class PendingIntent {'+
   'public static final int FLAG_IMMUTABLE=1; public final Intent intent; PendingIntent(Intent i){intent=i;}'+
   'public static PendingIntent getActivity(Context c,int n,Intent i,int flags){assert flags==1;return new PendingIntent(i);}'+
   'public static PendingIntent getBroadcast(Context c,int n,Intent i,int flags){return getActivity(c,n,i,flags);}}'),
  stub('NotificationManager','package android.app; public class NotificationManager {'+
   'public static final int IMPORTANCE_DEFAULT=3,IMPORTANCE_HIGH=4,IMPORTANCE_NONE=0;'+
   'public int posts;public boolean enabled=true,denied,noFull,rejectFull; public boolean areNotificationsEnabled(){return enabled;}'+
   'public final java.util.Map<Integer,Notification> active=new java.util.HashMap<>();'+
   'public final java.util.Map<String,NotificationChannel> channels=new java.util.HashMap<>();'+
   'public NotificationChannel getNotificationChannel(String id){return channels.get(id);}'+
   'public void createNotificationChannel(NotificationChannel c){channels.putIfAbsent(c.id,c);}'+
   'public void notify(int i,Notification n){if(denied||rejectFull&&n.full!=null)throw new SecurityException();if(noFull)n.full=null;posts++;active.put(i,n);}'+
   'public boolean canUseFullScreenIntent(){return !noFull;}public void cancel(int id){active.remove(id);}}'),
  stub('Person','package android.app; public class Person {public static class Builder {public Builder setName(String s){return this;} public Builder setImportant(boolean b){return this;}public Person build(){return new Person();}}}'),
  stub('NotificationChannel','package android.app; public class NotificationChannel {'+
   'public String id;public int level;public NotificationChannel(String i,String n,int l){id=i;level=l;}'+
   'public int getImportance(){return level;} public void setLockscreenVisibility(int value){}}'),
  stub('Notification','package android.app; public class Notification {'+
   'public static final int VISIBILITY_PRIVATE=0; public static final String CATEGORY_CALL="call",CATEGORY_MESSAGE="message",CATEGORY_MISSED_CALL="missed_call";'+
   'public String title,text,category;public Notification redacted;public PendingIntent tap,full;public Action button,first;public boolean ongoing,styled;public long timeout;'+
   'public static class Action {public String label; public PendingIntent tap; public static class Builder {'+
   'Action a=new Action(); public Builder(int icon,String name,PendingIntent t){a.label=name;a.tap=t;}public Action build(){return a;}}}'+
   'public static class CallStyle {public static CallStyle forIncomingCall(Person p,PendingIntent a,PendingIntent b){return new CallStyle();}}'+
   'public static class BigTextStyle {public BigTextStyle bigText(String text){return this;}}'+
   'public static class Builder {Notification n=new Notification();public Builder(android.content.Context c,String channel){}public Builder setStyle(Object style){n.styled=style instanceof CallStyle;return this;}'+
   'public Builder setContentTitle(String s){n.title=s;return this;} public Builder setContentText(String s){n.text=s;return this;}'+
   'public Builder setContentIntent(PendingIntent t){n.tap=t;return this;}public Builder addAction(Action a){if(n.first==null)n.first=a;n.button=a;return this;}'+
   'public Builder setPublicVersion(Notification p){n.redacted=p;return this;} public Builder setFullScreenIntent(PendingIntent p,boolean a){n.full=p;return this;}'+
   'public Builder setCategory(String s){n.category=s;return this;} public Builder setVisibility(int i){return this;} public Builder setSmallIcon(int i){return this;}'+
   'public Builder setOngoing(boolean v){n.ongoing=v;return this;}public Builder setTimeoutAfter(long t){n.timeout=t;return this;}public Builder setLocalOnly(boolean t){return this;} public Builder setAutoCancel(boolean b){return this;}'+
   'public Builder setWhen(long t){return this;}public Builder setOnlyAlertOnce(boolean t){return this;}public Notification build(){return n;}}}'),
  stub('SystemClock','package android.os; public class SystemClock {public static long now=100; public static long elapsedRealtime(){return now;}}'),
  stub('SharedPreferences','package android.content; public class SharedPreferences {'+
   'final java.util.Map<String,Long> map=new java.util.HashMap<>();public java.util.Map<String,?> getAll(){return new java.util.HashMap<>(map);}'+
   'public boolean contains(String k){return map.containsKey(k);} public long getLong(String k,long n){return map.getOrDefault(k,n);}'+
   'public Editor edit(){return new Editor();} public class Editor {public Editor putLong(String k,long v){map.put(k,v);return this;}'+
   'public Editor remove(String k){map.remove(k);return this;} public Editor clear(){map.clear();return this;} public void apply(){}}}'),
  stub('JSONArray','package org.json; public class JSONArray {private final java.util.List<JSONObject> rows=new java.util.ArrayList<>();'+
   'public JSONArray put(Object m){rows.add((JSONObject)m);return this;} public int length(){return rows.size();}'+
   'public JSONObject optJSONObject(int i){return i<0||i>=rows.size()?null:rows.get(i);}}'),
  stub('JSONObject','package org.json; public class JSONObject {'+
   'private final java.util.Map<String,Object> data=new java.util.HashMap<>();'+
   'public java.util.Iterator<String> keys(){return data.keySet().iterator();} public Object remove(String k){return data.remove(k);}'+
   'public JSONObject copy(){JSONObject o=new JSONObject();o.data.putAll(data);return o;}'+
   'public JSONObject put(String k,Object v){data.put(k,v);return this;}'+
   'public String optString(String k){return optString(k,"");} public String optString(String k,String d){return (String)data.getOrDefault(k,d);}'+
   'public boolean optBoolean(String k){return Boolean.TRUE.equals(data.get(k));}'+
   'public Object opt(String k){return data.get(k);}public boolean has(String k){return data.containsKey(k);}public int length(){return data.size();}'+
   'public JSONArray optJSONArray(String k){return (JSONArray)data.get(k);}public long optLong(String k){return ((Number)data.getOrDefault(k,0L)).longValue();}public long getLong(String k){return optLong(k);}'+
   'public JSONObject optJSONObject(String k){return (JSONObject)data.get(k);} public JSONObject getJSONObject(String k){return optJSONObject(k);}}')
 ];
 types.push(stub('QuickReply','package app.frameroom.companion; final class QuickReply {'+
  'static void add(android.content.Context app,android.app.Notification.Builder note,String token,boolean push,boolean reply){assert push&&token.length()==64;}}'));
 types.push(stub('NoticeStyle',`package app.frameroom.companion;
  import android.app.*;final class NoticeStyle{
   static void caller(Notification.Builder n,Person.Builder p,String avatar){}
   static String channel(android.content.Context c,NotificationManager m,String base,int tone){return base;}
   void render(Notification.Builder n,String title,String line,String avatar,String thumb,boolean show){}
  }`));
 const sources=['src/AnswerGate.java','src/PushPort.java','src/IncomingNotice.java','firebase-src/PushCodec.java','firebase-src/PushNotices.java'];
 if(fs.existsSync(path.join(mobile,'firebase-src/PushMissed.java')))sources.push('firebase-src/PushMissed.java');
 // Keep the existing local regression suite intact and enrich only its
 // synthetic bridge in this disposable copy.
 const harness=stub('PushNoticesTest',fs.readFileSync(path.join(__dirname,'PushNoticesTest.java'),'utf8')
  .replace('class PushBridge {','class PushBridge {boolean projecting;boolean canPreview(){return !projecting;}long alarm;int changes;void missedReady(){changes++;}void ringAlarm(long at){alarm=at;}')
  .replace('throw new AssertionError("notification UI unavailable");','JSONObject o=new JSONObject();for(int i=0;i<fields.length;i+=2)o.put((String)fields[i],fields[i+1]);return o;'));
 run('javac',['--release','11','-encoding','UTF-8','-proc:none','-cp',jar,'-d',temp,...types,
  ...sources.map(file=>path.join(mobile,file)),harness,path.join(__dirname,'PushMissedTest.java'),path.join(__dirname,'PushReplyTest.java')]);
 run('java',['-ea','-cp',temp+path.delimiter+jar,'app.frameroom.companion.PushNoticesTest']);
 run('java',['-ea','-cp',temp+path.delimiter+jar,'app.frameroom.companion.PushMissedTest']);
 run('java',['-ea','-cp',temp+path.delimiter+jar,'app.frameroom.companion.PushReplyTest']);
}finally{fs.rmSync(temp,{recursive:true,force:true});}
