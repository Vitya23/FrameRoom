'use strict';
// No APK installation, network, Firebase account or user fixtures. Node uses
// the same Web Crypto API as WebView. Java runs the production receiver codec.
const assert=require('node:assert/strict');
const {webcrypto:{subtle},randomBytes}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');

function run(binary,args,input){
 const name=process.platform==='win32'?binary+'.exe':binary;
 const command=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name):name;
 const result=spawnSync(command,args,{input,encoding:'utf8',windowsHide:true});
 if(result.error)throw result.error;
 assert.equal(result.status,0,result.stderr);
 return result.stdout.trim().split(/\r?\n/);
}
const random=n=>randomBytes(n).toString('hex');
const digest=async value=>Buffer.from(await subtle.digest('SHA-256',Buffer.from(value))).toString('hex');
async function fixture(){
 const target=random(32),key=random(32),grantHash=await digest(random(32));
 const raw=await subtle.importKey('raw',Buffer.from(key,'hex'),'AES-GCM',false,['encrypt']);
 const lines=[target],expect=[await digest(target)];
 const add=(kind,id,grant,until,body,expected='REJECT')=>{
  lines.push([key,kind,id,grant,until,body].join(' '));
  expect.push(expected);
 };
 for(const kind of ['message','call']){
  const message=kind==='message';
  const text=JSON.stringify(message?{packet:{op:'begin',tag:random(16),body:{kind:'message',a:'',text:'Привет 🔔'}},preview:'Привет 🔔'}:{call:true});
  const id=random(16),until=Date.now()+(message?86400000:32000);
  const iv=randomBytes(12),aad=Buffer.from('fr1:'+kind+':'+id+':'+grantHash+':'+until);
  const cipher=await subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},raw,Buffer.from(text));
  const envelope=Buffer.concat([iv,Buffer.from(cipher)]).toString('base64url');
  add(kind,id,grantHash,until,envelope,Buffer.from(text).toString('base64'));
  add(kind,id,grantHash,until+1,envelope);
  add(kind,id,grantHash,Date.now()-1,envelope);
  add(kind,id,grantHash,Date.now()+86400000*8,envelope);
  add(kind,id,grantHash,until,envelope.slice(1));
  add(kind,id,grantHash,until,envelope+'?');
  add(kind,id,grantHash,until,'x'.repeat(24577));
  add(kind,id,random(32),until,envelope);
  add(kind,random(16),grantHash,until,envelope);
  add('channel',id,grantHash,until,envelope);
  add('cancel',id,grantHash,until,envelope);
 }
 return {input:lines.join('\n')+'\n',expect};
}
async function test(){
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-push-codec-'));
 try{
  const codec=path.join(__dirname,'../mobile-android/firebase-src/PushCodec.java');
  const probe=path.join(__dirname,'PushAndroidCodec.java');
  run('javac',['-encoding','UTF-8','--release','11','-d',work,codec,probe]);
  const {input,expect}=await fixture();
  assert.deepEqual(run('java',['-cp',work,'app.frameroom.companion.PushAndroidCodec'],input),expect);
  console.log('PASS PushAndroid Web Crypto → Java AES-GCM, routing digest, ID binding, expiration, size and non-DM rejection');
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
