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
 const starts=[],acks=[],reads=[],puts=[],cache=new Map();
 let loseRead=false,stall=false;
 let drop=true,saved;
 async function request(q){
  if(q.op==='mediaStart')starts.push(q);
  if(q.op==='mediaGet')reads.push(q);
  if(q.op==='mediaPut')puts.push(q);
  if(q.op==='mediaAck')acks.push(q);
  if(stall&&q.op==='mediaPut')return {ok:false,error:'network'};
  const reply=await handle(q,store,()=>assert.fail('No FCM while moving encrypted parts'));
  if(q.op==='mediaPut'&&drop){drop=false;return {ok:false,error:'network'};}
  if(q.op==='mediaGet'&&q.index===1&&loseRead){loseRead=false;return {ok:false,error:'timeout'};}
  return {ok:true,...reply};
 }
 function client(sender,history=routes.history,fileBytes=raw,pairedOnly=false){
  const chat={nonce,images:[],asFile:f=>f,accountHistory:{source:()=>sender?m:null},file:async()=>new Blob([fileBytes])};
  chat.partialMedia=async(i,bytes)=>{
   if(bytes===undefined)return cache.get(i);
   if(!bytes)cache.delete(i);else cache.set(i,bytes.slice());
  };
  const factory=create(chat,webcrypto,new AbortController().signal,()=>{});
  const instance=factory({secret,request,hash,life:lifetime,enc:new TextEncoder(),
   key:k=>webcrypto.subtle.importKey('raw',Buffer.from(k,'hex'),'AES-GCM',false,['encrypt','decrypt']),
   toHex:b=>Buffer.from(b).toString('hex'),short:s=>/^[a-f0-9]{32}$/.test(s),long:s=>/^[a-f0-9]{64}$/.test(s),
   queued:(_,__,role)=>!pairedOnly||role==='history',routeFor:(_,role)=>role==='history'?history:routes[role],save:async()=>{saved=structuredClone(instance.data());}});
  return instance;
 }
 const first=client(true);
 await assert.rejects(first.upload(peer,msg,'friend',routes.friend,until),/unavailable/);
 assert.equal(store.mediaChunks.size,1);
 const sender=client(true);
 sender.load(saved);
 // Restart through a different queue and a slightly later local deadline.
 const personal=await sender.upload(peer,msg,'history',routes.history,until+300);
 assert.deepEqual(puts.map(q=>q.index),[0,1],'Resume after first response lost must not replay committed data');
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

 // Opposite accounts use distinct grants. Drop a response to the first
 // uploader, close it, finish from the other, then restart the first.
 for(const route of Object.values(routes))route.grantHash=hash(route.grant);
 const author=client(true),guest=client(true,routes.friend),own=nonce(),shared=nonce(),at=until-lifetime;
 const ticket=await author.prepare(peer,shared,raw,at);
 assert(ticket?.id);
 for(const r of Object.values(routes))for(const secret of [r.grant,r.grantHash,r.target])
  assert(!JSON.stringify(ticket).includes(secret));
 for(const bad of [{digest:secret()},{iv:[]},{iv:[ticket.iv[0],ticket.iv[0]]},{until:until+1}]){
  await guest.join(own,shared,{...ticket,...bad},raw,at);
  assert(!guest.joined(own,shared));
 }
 await guest.join(own,shared,ticket,raw,at);
 const reply=guest.joined(own,shared);
 assert(reply?.reader);
 await author.confirm(nonce(),reply);
 assert(!author.data().records[0].partner);
 await author.confirm(peer,reply);
 await author.confirm(peer,{...reply,reader:secret()});
 assert.equal(author.data().records[0].partner,reply.reader);
 assert(!JSON.stringify(ticket).includes(author.data().records[0].slots.history));
 assert(!JSON.stringify(reply).includes(guest.data().records[0].slots.history));
 drop=true;
 await assert.rejects(author.upload(peer,shared,'history',routes.history,until),/unavailable/);
 const privateState=structuredClone(saved);
 assert.equal(store.mediaChunks.size,1);
 const otherRef=await guest.upload(own,shared,'history',routes.friend,until);
 const restart=client(true);
 restart.load(privateState);
 const mineRef=await restart.upload(peer,shared,'history',routes.history,until);
 assert.equal(otherRef.id,mineRef.id);
 assert.notEqual(mineRef.reader,otherRef.reader);
 assert.equal(store.mediaChunks.size,2);
 assert.equal(new Set(starts.slice(-3).map(v=>v.id)).size,1);
 assert.equal(new Set(starts.slice(-3).map(v=>v.grant)).size,2);
 for(const start of starts.slice(-3))assert.deepEqual(start.readers,[hash(mineRef.reader),hash(otherRef.reader)]);
 assert.deepEqual(puts.filter(p=>p.id===mineRef.id).map(p=>p.index),[0,1]);
 loseRead=true;
 await assert.rejects(receiver.download(peer,shared,otherRef,()=>true),/unavailable/);
 assert.equal(cache.size,1);
 assert(!Buffer.from(cache.get(0)).includes(raw.subarray(0,80)));
 for(const [i,ref] of [otherRef,mineRef].entries()){
  const cold=client(false);
  assert(Buffer.from(await cold.download(peer,shared,ref,()=>true)).equals(raw));
  assert(await cold.ack(ref));
  assert.equal(cache.size,0);
  assert.equal(store.mediaChunks.size,i?0:2);
 }
 assert.deepEqual(reads.filter(q=>q.secret===otherRef.reader).map(q=>q.index),[0,1,1]);
 console.log('PASS cold download resumes at first missing part and clears encrypted slots after ACK');
 console.log('PASS two accounts resume one interrupted upload, independent readers, exact bytes and final cleanup');

 // Exercise the advertised maximum with a lost first response and a
 // restart before the remaining 15 authenticated blocks.
 const big=randomBytes(8*1024*1024),id=nonce(),owner=client(true,routes.history,big,true),target=client(false);
 m.file.size=big.length;
 drop=true;
 await assert.rejects(owner.upload(peer,id,'history',routes.history,until),/unavailable/);
 const fresh=client(true,routes.history,big,true);
 fresh.load(saved);
 const ref=await fresh.upload(peer,id,'history',routes.history,until);
 assert.equal(store.mediaChunks.size,16);
 assert.deepEqual(puts.filter(p=>p.id===ref.id).map(p=>p.index),Array.from({length:16},(_,i)=>i));
 assert(Buffer.from(await target.download(peer,id,ref,()=>true)).equals(big));
 assert(await target.ack(ref));
 assert.equal(store.mediaChunks.size,0);
 assert.equal(cache.size,0);
 console.log('PASS 8 MiB, 16 unique encrypted parts across a cold restart and exact download');
 const flaky=client(true,routes.history,raw,true),retry=nonce();
 m.file.size=raw.length;
 const send=()=>flaky.upload(peer,retry,'history',routes.history,until);
 stall=true;
 await assert.rejects(send(),/unavailable/);
 await assert.rejects(send(),e=>e.resumeAt>Date.now());
 const before=starts.length;
 await assert.rejects(send(),e=>e.resumeAt>Date.now());
 assert.equal(starts.length,before,'No new reservation while the transport is stalled');
 stall=false;flaky.resetTransport();
 const resumed=await send();
 assert.equal(starts.at(-1).id,starts[before-1].id);
 assert(Buffer.from(await target.download(peer,retry,resumed,()=>true)).equals(raw));
 assert(await target.ack(resumed));
 assert.equal(store.mediaChunks.size,0);
 console.log('PASS repeated body resets pause cloud reservations and reconnect resumes the original file');

 // A peer hint can only expedite a scheduled check. A stale hint while
 // the manifest is still pending must not override the upload cooldown.
 const one=client(true,routes.history,raw,true),two=client(true,routes.friend,raw,true);
 const key=nonce(),invite=await one.prepare(peer,key,raw,at);
 await two.join(own,key,invite,raw,at);
 await one.confirm(peer,two.joined(own,key));
 const again=()=>one.upload(peer,key,'history',routes.history,until);
 stall=true;
 await assert.rejects(again(),e=>e.waitForPeer===true);
 await assert.rejects(again(),e=>e.resumeAt>Date.now());
 const checks=starts.length,attempts=puts.length;
 await one.available(peer,key,invite.id);
 await assert.rejects(again(),e=>e.resumeAt>Date.now());
 await one.available(peer,key,invite.id);
 await assert.rejects(again(),e=>e.resumeAt>Date.now());
 assert.equal(starts.length,checks+1);assert.equal(puts.length,attempts);
 assert.equal(one.ready(peer,key),false);
 stall=false;
 const finished=await two.upload(own,key,'history',routes.friend,until);
 one.resetTransport();
 const verified=await again();
 assert.equal(finished.id,verified.id);
 assert(await target.ack(verified));assert(await target.ack(finished));
 assert.equal(store.mediaChunks.size,0);
 console.log('PASS false and repeated readiness hints cannot publish or resume a paused body');
}
test().catch(e=>{console.error(e.message);process.exitCode=1;});
