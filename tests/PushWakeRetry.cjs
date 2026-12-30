'use strict';
// Compile the actual FCM callback, single-read relay path and job. Replace
// Android's scheduler, storage and the HTTP boundary with local test doubles.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const src=name=>path.resolve(__dirname,'../mobile-android/firebase-src',name+'.java');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-wake-'));
function stub(name,body){
 const file=path.join(tmp,name+'.java');fs.writeFileSync(file,body);return file;
}
function run(tool,args){
 const exe=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',tool):tool;
 const r=spawnSync(exe,args,{stdio:'inherit',windowsHide:true,timeout:30000});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(tool+' exited with '+r.status);
}
try{
 const bridge=fs.readFileSync(src('PushBridge'),'utf8'),relay=fs.readFileSync(src('PushRelay'),'utf8');
 const receive=bridge.slice(bridge.indexOf('void receive(Map'));
 const verify=relay.slice(relay.indexOf('JSONObject verifyWake('),relay.indexOf('JSONObject checked('));
 const files=[...require('./PushBinding.cjs').jobStubs(stub),
  stub('Build','package android.os; public class Build{public static class VERSION{public static int SDK_INT=35;}}'),
  stub('SystemClock','package android.os; public class SystemClock{public static volatile long t=12345;public static long elapsedRealtime(){return t;}}'),
  stub('PushBridge','package app.frameroom.companion; import java.util.*; import java.util.concurrent.*; import java.util.function.*; import android.os.SystemClock; class PushBridge extends WakeHarness {'+receive),
  stub('PushRelay','package app.frameroom.companion; import android.os.SystemClock; import java.util.concurrent.*; class PushRelay extends FakeTransport {'+verify+'}'),
  src('PushWakeJob'),src('PushWakeRetry'),src('PushCodec'),path.join(__dirname,'PushWakeRetryTest.java')];
 run('javac',['--release','11','-encoding','UTF-8','-proc:none','-d',tmp,...files]);
 run('java',['-ea','-cp',tmp,'app.frameroom.companion.PushWakeRetryTest']);
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
