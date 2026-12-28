'use strict';
// Run the enrollment policy in a plain JVM with a deterministic monotonic clock.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
function run(tool,args){
 const binary=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',binary):binary;
 const result=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true,timeout:30000});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(tool+' exited with '+result.status);
}
const tmp=path.resolve(os.tmpdir()),prefix='frameroom-push-enroll-';
const out=fs.mkdtempSync(path.join(tmp,prefix));
try{
 const policy=path.join(__dirname,'../mobile-android/firebase-src/PushEnrollment.java');
 const test=path.join(__dirname,'PushEnrollmentTest.java');
 run('javac',['-encoding','UTF-8','--release','11','-proc:none','-d',out,policy,test]);
 run('java',['-ea','-cp',out,'app.frameroom.companion.PushEnrollmentTest']);
}finally{
 if(path.dirname(out)===tmp&&path.basename(out).startsWith(prefix))fs.rmSync(out,{recursive:true,force:true});
}
