// Ephemeral signing keys, synthetic SDK and two in-memory data channels.
// No browser, sockets, disk profiles, microphone or real delivery services.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto:crypto,createHash}=require('node:crypto');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../app/stream',file+'.js'),'utf8');
const marker="  $('makeUser').onsubmit";
assert(read('circle').includes(marker));
const circle=read('circle').replace(marker,[
 '  ({me,book,surface,voice}=opts.fixture);draw=()=>{};',
 '  connectFriends();return {api:surfaceApi(),voice:setupVoice(),net,logout:()=>{signingOut=true;}};',marker
].join('\n'));
const src=new vm.Script(['profile-backup','profile','call-security','friend-network'].map(read).join('\n')+'\n'+circle);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function wait(test){
 for(let i=0;i<500;i++){if(test())return;await new Promise(resolve=>setTimeout(resolve,2));}
 assert.fail('in-memory transport timed out');
}
let now=100000;
class SDK extends EventTarget{
 connections=new Map();views=[];stopped=[];
 async connect(){}async publish(){}async disconnect(){}
 async view(code,opts){
  assert(!opts.audio&&!opts.video&&!opts.downloads);this.views.push(code);
 }
 stopViewing(code){this.stopped.push(code);}
}
const routes=()=>({mode:'auto',online:()=>false,start(){},close(){},hello(){},presence(){},announce(){}});
async function client(phone=false,successor=false){
 const events=[],messages=[],allowed=new Set(),calls=new Set(),links=routes();
 const env={crypto,TextEncoder,TextDecoder,atob,btoa,queueMicrotask,localStorage:{getItem:()=>null},
  Date:class extends Date{static now(){return now;}},
  document:Object.assign(new EventTarget(),{getElementById:()=>({})}),
  addEventListener(){},removeEventListener(){},setInterval(){},clearInterval(){},setTimeout:fn=>fn,clearTimeout(){},
  frameRoomFriends:true,frameRoomHybrid:true,frameRoomAndroid:phone,frameRoomFullMedia:true,
  FrameFriendPaths:{create:()=>links},FrameSafety:{createUI:()=>({})},
  createFrameVoice:api=>api,VDONinjaSDK:SDK,MediaStream:class{}
 };
 env.window=env;src.runInNewContext(env);
 const {EC,digest,signature,to64,encoder}=env.createFrameProfiles();
 async function pair(){
  const keys=await crypto.subtle.generateKey(EC,false,['sign','verify']);
  const bytes=await crypto.subtle.exportKey('raw',keys.publicKey);
  return {id:await digest(bytes),pub:to64(bytes),key:keys.privateKey};
 }
 const me=await pair();
 if(successor){
  const {pub,key}=await pair();
  const proof=encoder.encode(JSON.stringify(['FrameRoom/profile/recovery/v1',me.id,me.pub,pub]));
  me.trail=[{pub,sig:to64(await crypto.subtle.sign(signature,me.key,proof))}];me.key=key;
 }
 const book={name:'test',contacts:{},accountDevice:phone};
 const surface={
  groupPeer:uid=>allowed.has(uid),groupReady:uid=>events.push(['ready',uid]),
  groupReceive:(uid,body,reply)=>messages.push({uid,body,reply}),
  groupMember:(key,uid)=>key==='room'&&allowed.has(uid),
  groupCan:(key,uid,perm)=>key==='room'&&allowed.has(uid)&&perm==='voice',
  receive:()=>events.push(['dm']),pushHello:()=>events.push(['push']),
  chatReady:()=>events.push(['chat']),chatLost:dc=>events.push(['lost',dc])
 };
 const voice={pending:uid=>calls.has(uid),recovering:()=>false,mediaActive:()=>false,
  linkReady(){},busy:()=>!!calls.size,legacyBusy:()=>false,gone(){},lost(){},
  receive:(uid,p,slot)=>events.push(['voice',uid,p.type,slot])};
 const api=env.setupCircle({fixture:{me,book,surface,voice},busy:()=>false});
 await tick();
 return {id:me.id,book,events,messages,allowed,calls,links,...api};
}
class Channel extends EventTarget{
 readyState='open';bufferedAmount=0;out=[];
 send(data){
  this.out.push(JSON.parse(data).pipe['screen-friends-v4']);
  setImmediate(()=>{if(this.other.readyState==='open')this.other.dispatchEvent(new MessageEvent('message',{data}));});
 }
 close(){if(this.readyState!=='closed'){this.readyState='closed';this.dispatchEvent(new Event('close'));}}
}
const desc=cert=>({sdp:'a=fingerprint:sha-256 '+createHash('sha256').update(cert).digest('hex').match(/../g).join(':')+'\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'});
async function pair(a,b){
 const l=new Channel(),r=new Channel();l.other=r;r.other=l;
 for(const [p,q,dc,type] of [[a,b,l,'viewer'],[b,a,r,'publisher']]){
  const pc={connectionState:'connected',close(){this.connectionState='closed';},
   getConfiguration:()=>({iceTransportPolicy:p.net.cb.relay?'relay':'all'}),
   localDescription:desc(p.id),remoteDescription:desc(q.id),
   sctp:{transport:{state:'connected',getRemoteCertificates:()=>[Buffer.from(q.id)]}}};
  const s=p.net.s;
  s.connections.set(q.id,{[type]:{pc,dataChannel:dc}});
  p.net.channel(s,{type,uuid:q.id,streamID:(q.net.cb.secondary?'pfa':'pf4')+q.id});
 }
 await wait(()=>a.net.links.has(b.id)&&b.net.links.has(a.id));
 await tick();await tick();
 return [l,r];
}
async function quiet(){
 const a=await client(),b=await client(true);
 a.allowed.add(b.id);b.allowed.add(a.id);
 await pair(a,b);
 async function threeMinutes(){
  for(let i=0;i<10;i++){
   now+=19000;a.net.refresh();b.net.refresh();
   await tick();await tick(); // existing authenticated heartbeats only
  }
 }
 a.calls.add(b.id);b.calls.add(a.id);
 await threeMinutes();
 assert(a.api.groupOnline(b.id)&&b.api.groupOnline(a.id),'active call survived idle cleanup');
 a.calls.clear();b.calls.clear();a.voice.release(b.id);b.voice.release(a.id);await tick();
 await threeMinutes();
 assert(!a.api.groupOnline(b.id)&&!b.api.groupOnline(a.id));
 assert(!a.net.s.views.length&&!b.net.s.views.length,'idle channels never redial themselves');
 assert(a.api.groupDial(b.id));assert.deepEqual(a.net.s.views,['pfa'+b.id]);
 await pair(a,b);
 assert(a.api.groupSend(b.id,{op:'begin',tag:a.id,body:{a:'room'}}));
 await wait(()=>b.messages.length===1);
 assert.equal(b.messages[0].uid,a.id);
 b.allowed.clear();b.net.refresh();assert(!b.net.groupSlots.size);
 a.net.close();b.net.close();assert(!a.net.groupSlots.size);
 console.log('PASS 190s silent call retained, idle links closed without polling, new message redials the verified phone slot');
}
(async()=>{
 await quiet();
 const a=await client(true,true),b=await client();
 const body='{"op":"manifest","address":"local"}',proof=await a.api.groupSign(body);
 assert.equal(proof.trail.length,1);
 assert(await b.api.groupVerify(a.id,body,proof));
 assert(!await b.api.groupVerify(b.id,body,proof));
 assert(!await b.api.groupVerify(a.id,body+'!',proof));
 assert(!await b.api.groupVerify(a.id,body,{...proof,trail:undefined}));
 assert(!await b.api.groupVerify(a.id,body,{...proof,signature:'x'}));
 const max='é'.repeat(65536);
 assert(await b.api.groupVerify(a.id,max,await a.api.groupSign(max)));
 await assert.rejects(a.api.groupSign(max+'x'));
 console.log('PASS signed payload and recovered profile, wrong signer, tamper and UTF-8 bounds');
 assert(!a.api.groupDial(b.id));a.allowed.add(b.id);b.allowed.add(a.id);
 assert(a.voice.groupMember('room',b.id));assert(a.voice.groupCan('room',b.id));
 assert(!a.voice.groupCan('room',b.id,'owner'));
 assert(a.api.groupDial(b.id));assert(!a.api.groupDial(b.id));
 assert.deepEqual(a.net.s.views,['pf4'+b.id]);
 now+=31000;assert(a.api.groupDial(b.id));assert.deepEqual(a.net.s.views,['pf4'+b.id,'pfa'+b.id]);
 assert.deepEqual(a.net.s.stopped,['pf4'+b.id]);
 now+=65000;a.net.refresh();assert(!a.net.groupViews.size);
 assert(a.api.groupDial(b.id));
 const [l,r]=await pair(a,b);
 for(const [p,q,dc] of [[a,b,l],[b,a,r]]){
  assert(p.api.groupOnline(q.id));assert.equal(p.api.groupPath(q.id),dc);
  assert.deepEqual(p.events,[['ready',q.id]]);
  assert(!p.api.send(q.id,{op:'begin'}));assert(!p.api.pushPeer(q.id));
  assert.equal(p.api.relationship(q.id),'none');
 }
 assert(a.api.groupSend(b.id,{op:'begin',tag:a.id,body:{a:'room'}}));
 await wait(()=>b.messages.length===1);
 const {reply}=b.messages[0];assert.equal(reply.path,r);
 assert(reply({op:'ack',tag:a.id}));await wait(()=>a.messages.length===1);
 assert(!a.api.groupSend(b.id,{op:'begin',data:'é'.repeat(30720)}));
 assert(!a.api.groupSend(b.id,[]));
 l.bufferedAmount=140000;
 assert(!a.api.groupSend(b.id,{op:'part',tag:a.id,data:'a'}));l.bufferedAmount=0;
 const raw=a.net.links.get(b.id);
 raw.send({op:'chat',body:{op:'begin'}});raw.send({op:'voice',type:'joinGroup'});
 await wait(()=>b.events.some(e=>e[0]==='voice'));
 assert.deepEqual(b.events.at(-1),['voice',a.id,'joinGroup',true]);
 assert(!b.events.some(e=>e[0]==='dm'||e[0]==='push'||e[0]==='chat'));
 assert(!l.out.some(m=>['presence','friend','pushRoute'].includes(m.p?.op)));
 assert.deepEqual(a.book.contacts,{});assert.deepEqual(b.book.contacts,{});
 console.log('PASS exact slot, authenticated group-only delivery, no contact/profile/DM/voice grant');
 now+=1000;
 for(let i=0;i<130;i++)assert(a.api.groupSend(b.id,{op:'begin',tag:a.id}));
 for(let i=0;i<128;i++)assert(a.api.groupSend(b.id,{op:'part',tag:a.id,data:'x'.repeat(10924)}));
 await wait(()=>b.messages.filter(m=>m.body.op==='part').length===128);
 assert.equal(b.messages.length,1+96+128);
 for(let i=0;i<120;i++)assert(a.api.groupSend(b.id,{op:'channelFile',kind:'part',tag:a.id,data:'x'.repeat(16384)}));
 await wait(()=>b.messages.filter(m=>m.body.op==='channelFile').length===120);
 a.voice.release(b.id);await tick();assert(a.api.groupOnline(b.id));
 a.book.presence='invisible';assert(!a.api.groupSend(b.id,{op:'ack'}));
 a.book.presence='online';a.links.mode='udp';assert(!a.api.groupOnline(b.id));
 a.links.mode='turn';assert(!a.api.groupOnline(b.id));a.links.mode='auto';
 a.book.contacts[b.id]={state:'blocked'};assert(!a.api.groupOnline(b.id));delete a.book.contacts[b.id];
 b.allowed.delete(a.id);
 assert(!reply({op:'ack'}));b.net.refresh();assert.equal(r.readyState,'closed');
 a.calls.add(b.id);now+=130000;raw.at=now;a.net.refresh();assert.equal(l.readyState,'open');
 a.calls.clear();a.net.refresh();assert.equal(l.readyState,'closed');
 b.allowed.add(a.id);await pair(a,b);
 assert(!reply({op:'ack'}),'a delayed response cannot jump to a replacement installation');
 a.logout();assert(!a.api.groupOnline(b.id));await assert.rejects(a.api.groupSign(body));
 a.net.close();b.net.close();assert(!a.net.groupViews.size);
 console.log('PASS control spam bounded, file chunks continue, idle cleanup, block, privacy policy and stale replies');
})().catch(e=>{console.error(e);process.exitCode=1;});
