// Only in-process storage, synthetic profiles and random bytes. No network.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,createHash,webcrypto}=require('node:crypto');
const lifetime=72*3600000,until=Date.now()+lifetime;
const secret=()=>randomBytes(32).toString('hex'),nonce=()=>secret().slice(0,32);
const hash=s=>createHash('sha256').update(s).digest('hex');
const peer=nonce(),msg=nonce(),raw=randomBytes(530000);
const m={file:{name:'Три получателя.bin',size:raw.length,type:'application/octet-stream'}};
const routes={friend:{target:secret(),grant:secret(),media:1,mirror:true},
 history:{target:secret(),grant:secret(),media:1}};
const create=new Function('chatStore','crypto','signal','toast',
 fs.readFileSync(path.join(__dirname,'../app/lumo/attachments.js'),'utf8')+'\nreturn createMediaDelivery;');
async function test(){
 const {handle}=await import('../push-relay/relay.mjs');
 const {withMedia}=await import('../push-relay/media-memory.mjs');
 const store=withMedia({async read(id){
  const r=Object.values(routes).find(r=>r.target===id);
  return {value:r?{grants:[hash(r.grant)]}:null};
 }});
 const starts=[],acks=[],reads=[];
 let drop=true,saved;
 async function request(q){
  if(q.op==='mediaStart')starts.push(q);
  if(q.op==='mediaGet')reads.push(q);
  if(q.op==='mediaAck')acks.push(q);
  const reply=await handle(q,store,()=>assert.fail('No FCM while moving encrypted parts'));
  if(q.op==='mediaPut'&&drop){drop=false;return {ok:false,error:'network'};}
  return {ok:true,...reply};
 }
 function client(sender){
  const chat={nonce,images:[],asFile:f=>f,accountHistory:{source:()=>sender?m:null},file:async()=>new Blob([raw])};
  const factory=create(chat,webcrypto,new AbortController().signal,()=>{});
  const instance=factory({secret,request,hash,life:lifetime,enc:new TextEncoder(),
   key:k=>webcrypto.subtle.importKey('raw',Buffer.from(k,'hex'),'AES-GCM',false,['encrypt','decrypt']),
   toHex:b=>Buffer.from(b).toString('hex'),short:s=>/^[a-f0-9]{32}$/.test(s),long:s=>/^[a-f0-9]{64}$/.test(s),
   queued:()=>true,routeFor:(_,role)=>routes[role],save:async()=>{saved=structuredClone(instance.data());}});
  return instance;
 }
 const first=client(true);
 await assert.rejects(first.upload(peer,msg,'friend',routes.friend,until),/unavailable/);
 assert.equal(store.mediaChunks.size,1);
 const sender=client(true);
 sender.load(saved);
 // Restart through a different queue and a slightly later local deadline.
 const personal=await sender.upload(peer,msg,'history',routes.history,until+300);
 assert.equal(starts.length,2);
 assert.deepEqual(starts[0],starts[1]);
 assert.equal(starts[0].readers.length,3);
 const friend=await sender.upload(peer,msg,'friend',routes.friend,until);
 assert.equal(personal.id,friend.id);
 assert.equal(store.mediaChunks.size,2);
 await sender.publishing(peer,msg,friend.id);
 sender.direct(peer,msg,'friend');
 assert.equal(acks.length,0,'A direct receipt must not retire published readers');
 const receiver=client(false);
 for(const [i,ref] of [personal,friend,{...friend,reader:friend.mirror,mirror:undefined}].entries()){
  const bytes=await receiver.download(peer,msg,ref,()=>true);
  assert(Buffer.from(bytes).equals(raw));
  assert(await receiver.ack(ref));
  assert.equal(store.mediaChunks.size,i===2?0:2);
 }
 assert.equal(reads.length,6);
 assert.equal(new Set(acks.map(q=>q.secret)).size,3);
 console.log('PASS restart through another queue, one upload, three independent readers, late direct receipt and deletion');
}
test().catch(e=>{console.error(e.message);process.exitCode=1;});
