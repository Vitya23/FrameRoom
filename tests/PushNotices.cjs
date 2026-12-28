'use strict';
// The platform jar supplies Android types only. Replace the five Android
// classes touched by the JVM probe before placing the jar on the class path.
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
  stub('SystemClock','package android.os; public class SystemClock {public static long now=100; public static long elapsedRealtime(){return now;}}'),
  stub('SharedPreferences','package android.content; public class SharedPreferences {'+
   'public java.util.Map<String,?> getAll(){return java.util.Map.of();} public boolean contains(String k){return false;}'+
   'public long getLong(String k,long n){return n;} public Editor edit(){return new Editor();} public static class Editor {'+
   'public Editor putLong(String k,long v){return this;} public Editor remove(String k){return this;}'+
   'public Editor clear(){return this;} public void apply(){}}}'),
  stub('JSONObject','package org.json; public class JSONObject {'+
   'private final java.util.Map<String,Object> data=new java.util.HashMap<>();'+
   'public JSONObject put(String k,Object v){data.put(k,v);return this;}'+
   'public String optString(String k){return optString(k,"");} public String optString(String k,String d){return (String)data.getOrDefault(k,d);}'+
   'public boolean optBoolean(String k){return Boolean.TRUE.equals(data.get(k));}'+
   'public long optLong(String k){return (Long)data.get(k);} public long getLong(String k){return optLong(k);}'+
   'public JSONObject optJSONObject(String k){return (JSONObject)data.get(k);} public JSONObject getJSONObject(String k){return optJSONObject(k);}}')
 ];
 const sources=['src/AnswerGate.java','src/PushPort.java','firebase-src/PushCodec.java','firebase-src/PushNotices.java'];
 run('javac',['--release','11','-encoding','UTF-8','-proc:none','-cp',jar,'-d',temp,...types,
  ...sources.map(file=>path.join(mobile,file)),path.join(__dirname,'PushNoticesTest.java')]);
 run('java',['-ea','-cp',temp+path.delimiter+jar,'app.frameroom.companion.PushNoticesTest']);
}finally{fs.rmSync(temp,{recursive:true,force:true});}
