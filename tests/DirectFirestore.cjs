'use strict';
// Real Firestore Rules and atomic commits, exclusively on a demo emulator.
// Fake Auth/Google boundaries are in-process, never forwarded externally.
const assert=require('node:assert/strict'),path=require('node:path'),net=require('node:net');
const {randomBytes,createHash,generateKeyPairSync,webcrypto}=require('node:crypto');
const {spawn}=require('node:child_process'),{setTimeout:delay}=require('node:timers/promises');
const {FR_EMU_JAR:jar,FR_EMU_JAVA:java}=process.env;
const project='demo-frameroom',root='projects/'+project+'/databases/(default)/documents';
const random=(n=32)=>randomBytes(n).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const mockToken=p=>b64({alg:'none',typ:'JWT'})+'.'+b64(p)+'.';
const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url'));
async function start(){
 assert(jar,'Set FR_EMU_JAR to the local Firestore emulator .jar');
 const server=net.createServer();
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 const home='http://127.0.0.1:'+port;
 const p=spawn(java||'java',['-Xmx768m','-jar',jar,'--host','127.0.0.1','--port',String(port),
  '--rules',path.resolve(__dirname,'../push-relay/firestore-direct.rules'),
  '--single_project_mode','--single_project_mode_error','--project_id',project],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 let out='';
 for(const s of [p.stdout,p.stderr])s.on('data',b=>{out=(out+b).slice(-3000)});
 try{
  for(let i=0;i<160&&p.exitCode===null;i++){
   if(await fetch(home).then(r=>r.ok).catch(()=>false))return {p,home,log:()=>out};
   await delay(150);
  }
  throw Error(out);
 }catch(e){p.kill();throw e;}
}
async function test(home){
 const {handle}=await import('../push-relay/relay.mjs');
 const {google}=await import('../push-relay/google.mjs');
 const {route}=await import('../push-relay/worker.mjs');
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const account={type:'service_account',project_id:project,client_email:'emu@example.invalid',
  private_key:privateKey.export({format:'pem',type:'pkcs8'})};
 const limit={limit:async()=>({success:true})};
 const env={IP_LIMIT:limit,PUSH_LIMIT:limit,BIND_LIMIT:limit,TARGET_ALLOWLIST:'*',
  GOOGLE_SERVICE_ACCOUNT:JSON.stringify(account),DIRECT_MEDIA_PROJECT:project,FIREBASE_AUTH_API_KEY:'test-only'};
 const owner=random(),target=hash(owner),grant=random(),binding={op:'bind',owner,grants:[hash(grant)],token:'mock-'+random()};
 let authCalls=0,bytesViaWorker=0;
 async function localGoogle(url,options){
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'owner',expires_in:3600});
  if(url==='https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=test-only'){
   const {uid,claims:c}=claims(JSON.parse(options.body).token);
   const iat=Math.floor(Date.now()/1000);
   const fake={...c,aud:project,iss:'https://securetoken.google.com/'+project,iat,exp:iat+3600,
    sub:uid,user_id:uid,auth_time:iat,firebase:{identities:{},sign_in_provider:'custom'}};
   authCalls++;
   return Response.json({idToken:b64({alg:'RS256'})+'.'+b64(fake)+'.'+b64('fake'),refreshToken:'never-return'});
  }
  const u=new URL(url);
  assert.equal(u.origin,'https://firestore.googleapis.com');
  assert(u.pathname.startsWith('/v1/'+root));
  if(u.pathname.includes('/frMediaPartsV1/')||options.body?.includes('ciphertext'))bytesViaWorker++;
  return fetch(home+u.pathname+u.search,{...options,redirect:'error'});
 }
 const adapter=google(env,localGoogle);
 const handleLocal=m=>handle(m,adapter.store,adapter.notify);
 const exchange=async(m,status=200)=>{
  const request=new Request('https://test.invalid/v1',{method:'POST',body:JSON.stringify(m),headers:{'Content-Type':'application/json'}});
  const result=await route(request,env,()=>adapter);
  const reply=await result.json();
  assert.equal(result.status,status,m.op+' returned '+result.status+' '+reply.error);
  assert(!JSON.stringify(reply).includes('never-return'));
  return reply;
 };
 const call=(doc,token,body,method=body?'POST':'GET')=>fetch(home+'/v1/'+doc,{
  method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},
  redirect:'error',body:body?JSON.stringify(body):undefined
 });
 const client=(doc,t,body,method)=>call(doc,t&&mockToken(claims(t)),body,method);
 const denied=async task=>{
  const r=await task;await r.body?.cancel();assert([401,403].includes(r.status),'Expected denial, got '+r.status);
 };
 const ok=async task=>{
  const res=await task;
  if(!res.ok)throw Error('Emulator HTTP '+res.status+' '+(await res.text()).slice(0,750));
  return res.json();
 };
 const part=t=>root+'/frMediaPartsV1/'+t.part;
 const upload=(id,t,b)=>({writes:[
   {update:{name:part(t),fields:{ciphertext:{bytesValue:b.toString('base64')}}},currentDocument:{exists:false}},
   {update:{name:root+'/frMediaV1/'+id,fields:{cursor:{integerValue:String(claims(t.token).frIndex+1)}}},updateMask:{fieldPaths:['cursor']},currentDocument:{exists:true}}
 ]});
 await handleLocal(binding);
 const block=524288;
 for(const size of [4096,8*1024*1024]){
  const id=random(16),secret=random(),readers=[random(),random()],original=randomBytes(size);
  const start={op:'mediaStart',id,secret,readers:readers.map(hash),size,target,grant,kind:'file',resume:true,until:Date.now()+180000};
  const write=i=>({op:'mediaPut',id,index:i,secret,direct:true});
  const read=(i,n)=>({op:'mediaGet',id,index:i,secret:readers[n],direct:true});
  const manifest=root+'/frMediaV1/'+id;
  const cipher=await webcrypto.subtle.importKey('raw',randomBytes(32),'AES-GCM',false,['encrypt','decrypt']);
  const aad=i=>Buffer.from('fr-test:'+id+':'+i);
  const count=size/block<1?1:Math.ceil(size/block),paths=[];
  const begun=await exchange(start);
  assert.equal(begun.next,0);
  const before=authCalls;
  await exchange({...write(0),secret:readers[0]},403);
  await exchange({...write(0),direct:false},400);
  await exchange({...write(0),body:'unexpected'},400);
  await exchange({...write(0),index:16},400);
  await exchange(read(0,0),409);
  assert.equal(authCalls,before);
  for(let i=0;i<count;i++){
   const iv=randomBytes(12),data=original.subarray(i*block,(i+1)*block);
   const bytes=Buffer.concat([iv,Buffer.from(await webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(i)},cipher,data))]);
   const t=(await exchange(write(i))).firestore;
   assert.equal(t.bytes,bytes.length);assert.equal(t.last,i===count-1);
   paths.push(part(t));
   const batch=upload(id,t,bytes),commit=body=>client(root+':commit',t.token,body);
   if(!i&&count===1){
    await denied(commit({writes:batch.writes.slice(0,1)}));
    await denied(commit({writes:batch.writes.slice(1)}));
    await denied(commit(upload(id,t,bytes.subarray(1))));
    const extra=structuredClone(batch);extra.writes[0].update.fields.extra={integerValue:'3'};await denied(commit(extra));
    const skip=structuredClone(batch);skip.writes[1].update.fields.cursor.integerValue='2';await denied(commit(skip));
    const replace=structuredClone(batch);delete replace.writes[1].updateMask;await denied(commit(replace));
    assert.equal((await exchange(start)).next,0);
   }
   const result=await ok(commit(batch));assert.equal(result.writeResults.length,2);
   if(!i){
    const resume=await exchange(start);
    if(count===1)assert.equal(resume.state,'ready');else assert.equal(resume.next,1);
    const duplicate=await exchange(write(0));assert(!duplicate.firestore);
    const replay=await commit(batch);assert(!replay.ok);await replay.body?.cancel();
   }
   await denied(client(part(t),t.token));
  }
  assert.equal((await exchange(start)).state,'ready');
  for(let n=0;n<2;n++){
   const recovered=[];
   let last;
   for(let i=0;i<count;i++){
    const t=(await exchange(read(i,n))).firestore;
    assert.equal(paths[i],part(t));last=t;
    if(!i&&!n){
     await denied(client(part(t)));
     await denied(client(manifest,t.token));
     await denied(client(root+'/frAndroidV1/'+target,t.token));
     await denied(client(root+'/frMediaV1/budget',t.token));
     await denied(client(root+'/frMediaPartsV1',t.token));
     await denied(client(part(t),t.token,null,'DELETE'));
     await denied(client(part(t),mockToken({...claims(t.token),sub:'other',user_id:'other'})));
     await denied(client(part(t),mockToken({...claims(t.token),frUntil:Date.now()-1})));
     if(count>1)await denied(client(paths[1],t.token));
     await handleLocal({...binding,grants:[]});
     await denied(client(part(t),t.token));await exchange(read(i,n),403);
     await handleLocal(binding);
    }
    const doc=await ok(client(part(t),t.token));
    const b=Buffer.from(doc.fields.ciphertext.bytesValue,'base64');
    recovered.push(Buffer.from(await webcrypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12),additionalData:aad(i)},cipher,b.subarray(12))));
   }
   assert.equal(hash(Buffer.concat(recovered)),hash(original));
   assert.equal((await exchange({op:'mediaAck',id,secret:readers[n]})).state,'ack');
   await denied(client(part(last),last.token));
   await exchange(read(0,n),403);
  }
  for(const name of paths){
   const result=await call(name,'owner');assert.equal(result.status,404);await result.body?.cancel();
  }
  assert.equal(bytesViaWorker,0);
  console.log('PASS',size,'bytes,',count,'encrypted parts, two exact downloads, resume, revocation, isolation and final deletion');
 }
 console.log('PASS direct token grants',authCalls,'and zero attachment bodies through Worker');
}
(async()=>{
 const {p,home,log}=await start();
 try{await test(home);}catch(e){console.error(log().slice(-1100));throw e;}finally{p.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
