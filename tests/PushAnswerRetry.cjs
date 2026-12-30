'use strict';
// A single native answer, no later "online", focus, hello or UI refresh.
// The fake clock advances all due callbacks in order, including nested timers.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=['attachments','profile-cloud','push'].map(s=>fs.readFileSync(path.join(__dirname,'../app/lumo/'+s+'.js'),'utf8')).join('\n');
const profile='a'.repeat(32),uid='b'.repeat(32),id='c'.repeat(32),grantHash='d'.repeat(64);
const start=1_800_000_000_000,ttl=15_000;
const settle=()=>new Promise(resolve=>setImmediate(resolve));

async function fixture(){
 let now=0,next=0,network=false,linked=false,offset=0;
 const voiceModel={},actions=[],me={presence:'online'};
 const timers=new Map(),dials=[],signals=[];
 function schedule(fn,ms,interval=0){
  timers.set(++next,{fn,at:now+ms,interval});return next;
 }
 async function advance(to){
  assert(to>=now);
  for(let n=0;;n++){
   const [key,t]=[...timers].sort((a,b)=>a[1].at-b[1].at)[0]||[];
   if(!t||t.at>to)break;
   assert(n<500,'retry loop did not stop');
   now=t.at;
   if(t.interval)t.at+=t.interval;else timers.delete(key);
   t.fn();await settle();
  }
  now=to;
 }
 const window=new EventTarget(),document=new EventTarget();
 let tap={kind:'call',id,grantHash,until:start+ttl};
 window.FrameAndroid={
  foreground:true,visible:true,pushCapabilities:{profile,target:'e'.repeat(64),endpoint:'https://frameroom.invalid'},
  takePushOpen(){const value=tap;tap=null;return value;},
  push:async()=>({ok:true,items:[]})
 };
 const api={
  backup:{pin:()=>false},state:()=>({alerts:true,me}),
  pushPeer:peer=>peer===uid&&linked,
  pushConnect(peer){dials.push({peer,at:now,ok:network});return network;},
  // Pretend the transport accepted the first packet, but deliver no reply.
  pushRoute(peer,packet){if(packet.wakeAnswered)signals.push({peer,sid:packet.wakeAnswered,at:now});return true;}
 };
 const data={routes:{},inbound:{[uid]:{grantHash,key:'1'.repeat(64),grant:'2'.repeat(64)}}};
 const controller=vm.runInNewContext(source+'\nbackgroundDelivery;',{
  window,document,api,TextEncoder,TextDecoder,queueMicrotask,meshOnly:false,SELF:0,
  people:[{uid:profile},{uid}],friends:[1],byUid:new Map([[uid,1]]),
  chatStore:{pushData:async()=>Buffer.from(JSON.stringify(data))},
  signal:new AbortController().signal,listen:(target,type,fn)=>target.addEventListener(type,fn),
  Date:{now:()=>start+now+offset},performance:{now:()=>now},
  setTimeout:(fn,ms)=>schedule(fn,ms),setInterval:(fn,ms)=>schedule(fn,ms,ms),
  clearTimeout:key=>timers.delete(key),clearInterval:key=>timers.delete(key),
  chatOnline(){},toast(){},voiceModel,S:{},dialog:{open:false},$:()=>null,
  phoneCallAction(sid,action){actions.push([sid,action]);return true;}
 });
 await controller.init();await settle();
 assert.equal(tap,null,'the native answer was not consumed');
 assert.equal(dials[0]?.ok,false,'the network should initially be unavailable');
 network=true;
 return {advance,dials,signals,actions,me,connect(){linked=true;},controller,
  shiftClock(ms){offset+=ms;},
  foreground(on){window.FrameAndroid.foreground=window.FrameAndroid.visible=on;},
  ring(sid=id){voiceModel.incoming={personal:true,id:uid,sid};controller.onRing(voiceModel.incoming);},
  cancel(){window.dispatchEvent(new CustomEvent('frameroompushcancel',{detail:{id,grantHash}}));}};
}

async function test(){
 const cold=await fixture();
 await cold.advance(1500);
 const first=cold.dials.find(d=>d.ok);
 assert(first&&first.at>0,'network startup must retry within 1.5 s without any new event');
 await cold.advance(first.at+4999);
 assert.equal(cold.dials.filter(d=>d.ok).length,1,'successful dials must be spaced by at least 5 s');
 cold.connect();
 await cold.advance(ttl+10000);
 const [a,b]=cold.signals;
 assert(a&&b&&b.at>a.at&&b.at-a.at<=2000,'lost wakeAnswered was not retried within 2 s');
 assert(cold.dials.every(d=>d.peer===uid&&d.at<ttl));
 assert(cold.signals.every(s=>s.peer===uid&&s.sid===id&&s.at<ttl),'wrong invitation or post-expiry retry');
 assert.equal(cold.controller.approved({personal:true,id:uid,sid:id}),false);
 console.log('PASS cold start, dial cooldown, lost answer, exact peer/SID and expiration');

 const active=await fixture();
 active.foreground(false);
 await active.advance(2500);
 assert.equal(active.dials.length,1,'dialled from background');
 active.connect();active.ring();await active.advance(5000);
 assert.equal(active.signals.length,0);assert.equal(active.actions.length,0);
 active.foreground(true);await active.advance(6500);
 assert(active.signals.length>0,'retry did not resume in foreground');
 active.ring('f'.repeat(32));await settle();assert.equal(active.actions.length,0);
 active.ring();active.ring();await settle();
 assert.deepEqual(active.actions,[[id,'answer']],'the same invitation must be accepted once');
 const sent=active.signals.length;
 await active.advance(ttl+1000);
 assert.equal(active.signals.length,sent,'retried after successful acceptance');
 console.log('PASS no background signalling or acceptance, resume, wrong SID and one acceptance');

 const rollback=await fixture();rollback.shiftClock(-60000);rollback.connect();
 await rollback.advance(ttl+10000);rollback.ring();await settle();
 assert(rollback.signals.length>0&&rollback.signals.every(s=>s.at<ttl),'clock rollback extended the invitation');
 assert.equal(rollback.actions.length,0,'accepted after monotonic expiry');

 for(const stop of ['cancel','destroy','dnd','invisible']){
  const f=await fixture();f.connect();await f.advance(2400);
  assert(f.signals.length>0,'expected an active answer retry');
  if(stop==='cancel')f.cancel();else if(stop==='destroy')f.controller.destroy();else f.me.presence=stop;
  const count=f.signals.length;
  // The ring races the presence update before the next scheduled retry.
  await f.advance(2401);f.ring();await settle();
  assert.equal(f.actions.length,0,'accepted after '+stop);
  await f.advance(ttl+10000);
  assert.equal(f.signals.length,count,'answer repeated after '+stop);
  assert.equal(f.controller.approved({personal:true,id:uid,sid:id}),false);
 }
 console.log('PASS monotonic expiry, cancel, destroy, dnd and invisible stop answer retries');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
