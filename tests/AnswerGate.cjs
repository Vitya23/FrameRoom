'use strict';
// Compile the same state machine used by IncomingCall. No Android SDK, device,
// relay, credentials or real-time waits are needed.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');

function run(tool,args){
 const binary=process.platform==='win32'?tool+'.exe':tool;
 const cmd=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',binary):binary;
 const result=spawnSync(cmd,args,{stdio:'inherit',windowsHide:true});
 if(result.error)throw result.error;
 if(result.status!==0)throw new Error(tool+' failed with status '+result.status);
}

const out=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-answer-gate-'));
try{
 const gate=path.join(__dirname,'../mobile-android/src/AnswerGate.java');
 const test=path.join(__dirname,'AnswerGateTest.java');
 run('javac',['-encoding','UTF-8','--release','11','-proc:none','-d',out,gate,test]);
 run('java',['-ea','-cp',out,'app.frameroom.companion.AnswerGateTest']);
}finally{
 fs.rmSync(out,{recursive:true,force:true});
}
