// Three isolated JS clients. Exercise the real circle/voice boundary, with
// synthetic, independently controlled personal paths and authenticated slots.
// node tests/MixedGroupRoutes.cjs --baseline reproduces the 2.4.16 failure.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),baseline=process.argv.includes('--baseline');
function script(name){
 const file='app/stream/'+name+'.js';
 const source=baseline?require('node:child_process').execFileSync('git',['show','e062514:'+file],{cwd:root,encoding:'utf8'}):
  fs.readFileSync(path.join(root,file),'utf8');
 if(name!=='circle')return source;
 // Stop before UI bootstrap. Keep the real online(), slot, send and ICE policy.
 const marker="  $('makeUser').onsubmit";
 assert(source.includes(marker));
 return source.replace(marker,"  ({me,book,net,routes,prefs,surface}=opts.fixture);return voice=setupVoice();\n"+marker);
}
const app=new vm.Script(['call-security',...(baseline?[]:['voice-health']),'voice','circle'].map(script).join('\n'));
const hash=bytes=>createHash('sha256').update(bytes).digest(),leaf=Buffer.from('test certificate');
const print=hash(leaf).toString('hex').match(/../g).join(':');
const sdp='a=fingerprint:sha-256 '+print+'\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=sendrecv\r\n';
const video=sdp+'m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\na=sendrecv\r\n';
const ids=['a','b','c'].map(v=>v.repeat(32));
let serial=0;
const token=()=>(++serial).toString(16).padStart(32,'0');

function fixture(phoneGuest=true){
 let time=0;
 const packets=[],key=ids[0]+':'+token()+':'+token();
 function client(mode,index){
  const id=ids[index],phone=phoneGuest&&index===2,turn=mode==='turn';
  const pending=new Set(),links=new Map(),dials=[],pcs=[];
  const timers=new Map(),p={id,mode,phone,pending,links,dials,pcs,turn,timers};
  const net={links,quality:{},cb:{secondary:phone,relay:turn},
   dial:(uid,immediate,slot)=>dials.push({uid,slot}),
   groupLink:uid=>links.get(uid),groupDial:()=>false,
   link(uid,slot){const l=links.get(uid);if(slot===undefined||l?.secondary===slot)return l;}
  };
  const routes={mode,known:uid=>ids.includes(uid),presence:()=>undefined,
   online:uid=>!pending.has(uid),current:uid=>({state:()=>({phase:pending.has(uid)?'connecting':'online',call:'idle'})})};
  const book={name:id[0],contacts:Object.fromEntries(ids.filter(uid=>uid!==id).map(uid=>[uid,{name:uid[0],state:'friend'}]))};
  const member=(address,uid)=>address===key&&ids.includes(uid);
  const surface={groupPeer:uid=>ids.includes(uid)&&uid!==id,groupMember:member,
   groupCan:(address,uid,perm)=>member(address,uid)&&(perm==='voice'||uid===ids[0])};
  const fixture={net,book,routes,me:{id},prefs:{relayOnly:false},surface};
  Object.assign(p,fixture);
  class RTC{
   constructor(config){
    this.config=config;pcs.push(this);this.tx=[];
    this.transport={state:'connected',getRemoteCertificates:()=>[leaf]};
   }
   addTransceiver(kind){
    const transport=this.transport;
    const tx={currentDirection:'sendrecv',receiver:{transport,track:{kind,stop(){}}},
     sender:{transport,async replaceTrack(t){this.track=t;},getParameters:()=>({})}};
    this.tx.push(tx);return tx;
   }
   getTransceivers(){return this.tx;}
   async createOffer(){return {type:'offer',sdp:this.tx.length===2?video:sdp};}
   async createAnswer(){return {type:'answer',sdp:this.remoteDescription.sdp};}
   async setRemoteDescription(d){
    if(!this.tx.length){this.addTransceiver('audio');if(d.sdp===video)this.addTransceiver('video');}
    this.remoteDescription=d;this.check();
   }
   async setLocalDescription(d){this.localDescription=d;this.check();}
   check(){
    if(!this.localDescription||!this.remoteDescription)return;
    this.connectionState='connected';this.onconnectionstatechange();
   }
   close(){this.closed=true;}
  }
  const env={frameRoomHybrid:true,frameRoomFriends:true,frameRoomFullMedia:true,frameRoomAndroid:phone,
   createFrameProfiles:()=>({valid:v=>ids.includes(v)}),FrameSafety:{createUI:()=>({})},
   document:{getElementById:()=>({}),body:{hasAttribute:()=>false}},
   FrameVoiceAudio:class{settings={};mic=null;muted=true;deaf=false;resume(){}remove(){}close(){}},
   createVoiceUI:()=>({draw(){},open(){},destroy(){}}),RTCPeerConnection:RTC,RTCRtpReceiver:{getCapabilities:()=>null},
   TextEncoder,AbortController,addEventListener(){},queueMicrotask,
   crypto:{randomUUID:token,subtle:{digest:async(_,bytes)=>hash(bytes)}},
   Date:class extends Date{static now(){return 100000+time;}},
   setTimeout(fn,ms=0){timers.set(fn,time+ms);return fn;},clearTimeout:fn=>timers.delete(fn),setInterval:fn=>fn,clearInterval(){}
  };
  env.window=env;app.runInNewContext(env);
  const create=env.createFrameVoice;
  env.createFrameVoice=api=>{
   p.api=api;api.draw=()=>p.voice?.refresh();api.flash=msg=>{p.warning=msg;};
   return create(api);
  };
  p.voice=env.setupCircle({fixture,busy:()=>false});
  p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  return p;
 }
 const all=['auto','rtc','turn'].map(client),[a,b,c]=all;
 function connect(p,q){
  for(const [from,to] of [[p,q],[q,p]]){
   const link={secondary:to.phone,presence:'online',dc:{readyState:'open'},
    pc:{getConfiguration:()=>({iceServers:[],iceTransportPolicy:from.turn?'relay':'all'})},
    send(m){packets.push({from,to,m});return true;},
    drop(){assert.fail('unexpected teardown');}};
   from.links.set(to.id,link);
  }
 }
 connect(a,b);connect(a,c);connect(b,c);
 async function flush(){
  for(let pass=0;pass<32;pass++){
   await new Promise(resolve=>setImmediate(resolve));
   if(!packets.length)return;
   for(const {from,to,m} of packets.splice(0))to.voice.receive(from.id,m,from.phone);
  }
  assert.fail('signaling did not settle');
 }
 async function advance(ms){
  const until=time+ms;
  for(let i=0;i<100;i++){
   let timer;
   for(const p of all)for(const [fn,at] of p.timers){
    if(at<=until&&(!timer||timer.at>at))timer={p,fn,at};
   }
   if(!timer){time=until;return;}
   time=timer.at;timer.p.timers.delete(timer.fn);timer.fn();await flush();
  }
  assert.fail('retry timers did not settle');
 }
 async function start(){
  assert(a.voice.channel(key,'Group',[b.id,c.id]));await flush();
  const sid=a.view.call.sid;
  assert(b.voice.joinGroup(a.id,sid,key,'Group'));await flush();
  assert(a.voice.mediaActive(b.id)&&b.voice.mediaActive(a.id),'first pair');
  return sid;
 }
 const joined=(p,q,sid)=>p.voice.member(sid,q.id)&&p.voice.mediaActive(q.id);
 function check(sid){
  for(const p of all){
   assert.equal(p.view.call.sid,sid);
   for(const q of all)if(q!==p&&(!baseline||p===a||q===a))assert(joined(p,q,sid),p.mode+' to '+q.mode);
   for(const pc of p.pcs)assert.equal(pc.config.iceTransportPolicy,p.turn?'relay':'all');
  }
  return joined(b,c,sid)&&joined(c,b,sid);
 }
 return {a,b,c,key,connect,flush,start,check,advance};
}
async function group(initial){
 const {a,b,c,key,start,flush,connect,check}=fixture(),sid=await start();
 const stable=[a.pcs[0],b.pcs[0]];
 if(initial)b.pending.add(c.id);
 assert(c.voice.joinGroup(a.id,sid,key,'Group'));await flush();
 if(!initial){
  assert(check(sid));
  for(const [p,q] of [[b,c],[c,b]]){
   const link=p.links.get(q.id);p.links.delete(q.id);link.dc.readyState='closed';
   p.voice.lost(q.id,q.phone,link.dc);
  }
  await flush();
  assert(b.voice.recovering(c.id)&&c.voice.recovering(b.id));
  c.pending.add(b.id);
  connect(b,c);b.voice.linkReady(c.id);c.voice.linkReady(b.id);await flush();
 }
 assert(!stable.some(pc=>pc.closed),'host pair was disturbed');
 assert.equal(check(sid),!baseline,initial?'initial guest pair':'recovered guest pair');
 console.log(baseline?'REPRODUCED stalled':'PASS',initial?'guest join with pending RTC personal path':'guest reconnect with pending TURN personal path');
}
async function missingControl(){
 const {a,c,key,start,flush,connect,check,advance}=fixture(),sid=await start();
 c.links.delete(a.id);a.links.delete(c.id);
 assert(c.voice.joinGroup(a.id,sid,key,'Group'));await flush();
 await advance(3500);
 assert.equal(c.dials.filter(d=>d.uid===a.id).length,baseline?0:2,'personal path cannot replace group control');
 if(!baseline){
  assert(!c.pcs.length,'personal path alone cannot establish group media');
  connect(a,c);a.voice.linkReady(c.id);c.voice.linkReady(a.id);await flush();
  assert(check(sid),'pending join resumes on an authenticated group control channel');
 }
 console.log(baseline?'REPRODUCED no dial':'PASS dial','if personal path is up but group control is missing');
}
async function reverseDial(){
 const {a,b,c,key,connect,flush,start,check,advance}=fixture(false),sid=await start();
 const stable=[a.pcs[0],b.pcs[0]];
 b.links.delete(c.id);c.links.delete(b.id);
 assert(c.voice.joinGroup(a.id,sid,key,'Group'));await flush();
 assert.deepEqual(b.dials,[{uid:c.id,slot:false}],'the designated desktop dials first');
 await advance(4999);assert.deepEqual(c.dials,[],'do not compete with the first offer');
 await advance(1001);
 const reverse=baseline?[]:[{uid:b.id,slot:false}];
 assert.deepEqual(c.dials,reverse,'staggered dial to the exact desktop slot');
 await advance(2499);
 assert.deepEqual(c.dials,reverse,'keep the retry staggered after a lost reverse dial');
 await advance(1501);
 assert.deepEqual(c.dials,[...reverse,...reverse],'the next budgeted retry moves to the answering peer');
 if(!baseline){
  assert.deepEqual(b.dials,Array(2).fill({uid:c.id,slot:false}));
  assert.equal(b.dials.length+c.dials.length,4,'no additional lookups across the pair');
 }
 assert(!stable.some(pc=>pc.closed));
 connect(b,c);b.voice.linkReady(c.id);c.voice.linkReady(b.id);await flush();
 assert(check(sid));assert(!stable.some(pc=>pc.closed));
 console.log(baseline?'REPRODUCED no reverse dial':'PASS staggered reverse retry with unchanged pair budget','after an unanswered desktop offer');
}
async function restrictions(){
 const {a,c,key}=fixture();
 const attempt=()=>c.voice.joinGroup(a.id,token(),key,'Group');
 const contact=c.book.contacts[a.id];
 for(const state of ['blocked','declined']){
  contact.state=state;assert(!attempt());
 }
 contact.state='friend';contact.handset=true;assert(!attempt());contact.handset=false;
 c.routes.mode='udp';assert(!attempt());
 c.routes.mode='turn';c.net.cb.relay=false;assert(!attempt());
 c.net.cb.relay=true;
 c.links.get(a.id).pc.getConfiguration=()=>({iceTransportPolicy:'all'});
 assert.throws(()=>c.api.config(a.id,a.phone),/TURN required/);
 assert(!c.pcs.length&&!c.dials.length&&!c.voice.busy());
 console.log('PASS group policy keeps block, compact clients, UDP-only and TURN restrictions');
}
async function directory(){
 const {a,c,key,flush}=fixture();
 c.pending.add(a.id);
 assert(c.voice.channel(key,'Group',[a.id]));await flush();
 const listed=()=>a.voice.state().channels.some(item=>item.id===c.id);
 assert(listed(),'visible via authenticated control even if personal TURN is pending');
 c.actions.hangup();await flush();
 assert(!listed(),'withdrawn despite a pending personal TURN route');
 console.log('PASS directory announcement and withdrawal while personal TURN is pending');
}
(async()=>{
 await group(true);await group(false);await missingControl();await reverseDial();
 if(!baseline){await restrictions();await directory();}
})()
 .catch(e=>{console.error(e);process.exitCode=1;});
