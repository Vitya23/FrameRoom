'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../app/stream/friend-network.js'),'utf8');
const pushSource=['attachments','profile-cloud','push'].map(file=>
 fs.readFileSync(path.join(__dirname,'../app/lumo/'+file+'.js'),'utf8')).join('\n');

function build(){
 const clients=[],events=[],timeouts=new Map(),listeners=new Set();
 let serial=0;
 class SDK extends EventTarget{
  constructor(){super();clients.push(this);this.closed=0;this.views=0;}
  connect(){return new Promise((resolve,reject)=>Object.assign(this,{connectOK:resolve,connectError:reject}));}
  publish(){return new Promise((resolve,reject)=>Object.assign(this,{publishOK:resolve,publishError:reject}));}
  async view(){++this.views;}
  async disconnect(){++this.closed;}
  emit(type){this.dispatchEvent(new Event(type));}
 }
 const window=new EventTarget(),document=new EventTarget();
 window.FrameConnect={network(f){listeners.add(f);return ()=>listeners.delete(f);}};
 const ctx={window,document,Set,VDONinjaSDK:SDK,MediaStream:class{},createFrameProfiles:()=>({valid:()=>true,random:()=>String(++serial).padStart(32,'0')}),
  setTimeout(fn,ms){timeouts.set(++serial,{fn,ms});return serial;},clearTimeout:id=>timeouts.delete(id),
  setInterval(){return 1;},clearInterval(){}};
 vm.runInNewContext(src,ctx);
 const make=standalone=>new window.FrameFriendNetwork({id:'test'},{contacts:{peer:{state:'friend'}}},
  {standalone,paths:{close(){}},status:(on,stage)=>events.push([on,stage])});
 function fire(ms){
  const pending=[...timeouts].filter(([,entry])=>entry.ms===ms);
  assert.equal(pending.length,1,'one timer at '+ms+' ms');
  const [id,item]=pending[0];timeouts.delete(id);item.fn();
 }
 return {ctx,window,document,make,clients,events,fire,timeouts,listeners,move:network=>listeners.forEach(fn=>fn({network}))};
}
const flush=()=>new Promise(ok=>setImmediate(ok));
async function pushDialRecovery(){
 const {ctx,window,make,fire,timeouts}=build(),net=make(false);
 const self='a'.repeat(32),uid='b'.repeat(32),endpoint='https://frameroom.invalid';
 const route={endpoint,target:'c'.repeat(64),grant:'d'.repeat(64),key:'e'.repeat(64),checkVoice:true};
 const sent=[],probes=[],checks=[],rings=[],S={};
 let dropped=0,serial=0;
 net.book.contacts[uid]={state:'friend'};
 const link={received:0,dc:{readyState:'open'},send(p){
  if(p.op==='heartbeat'&&p.probe)probes.push(p);
  if(p.wakeCheck)checks.push(p.wakeCheck);
  return true;
 },drop(){dropped++;net.links.delete(uid);}};
 net.links.set(uid,link);
 window.FramePush={endpoint,async request(packet){sent.push(packet);return {ok:true,state:'pending'};}};
 const api={state:()=>({}),pushPeer:id=>net.links.has(id),pushWatch:id=>net.watchWake(id),
  pushRoute:(id,data)=>net.send(id,{...data,op:'pushRoute'})};
 const controller=vm.runInNewContext(pushSource+'\nbackgroundDelivery;',{
  ...ctx,api,TextEncoder,TextDecoder,crypto:require('node:crypto').webcrypto,btoa,queueMicrotask,
  meshOnly:false,SELF:0,people:[{uid:self},{uid}],friends:[1],byUid:new Map([[uid,1]]),
  rooms:{dm:{kind:'direct',dm:1}},signal:new AbortController().signal,S,voiceModel:{},
  online:()=>true,listen(){},chatOnline(){},present:d=>S.dialog=d,dismiss:()=>S.dialog='',
  threadImage(){},esc(){},act(){},icon(){},toast(){},joinWithMic(){},
  beginVoice(k,video,unused,ids,mic,sid){rings.push(sid);return true;},
  chatStore:{pushData:async()=>Buffer.from(JSON.stringify({routes:{[uid]:route},inbound:{}})),
   nonce:()=>String(++serial).padStart(32,'0')}
 });
 await controller.init();
 const dial=()=>controller.dial('dm',false,true);
 dial();const staleCheck=[...timeouts.values()].find(t=>t.ms===600).fn;controller.cancel();
 assert(![...timeouts.values()].some(t=>t.ms===1600||t.ms===600));
 dial();
 const active=controller.dialing();
 staleCheck();assert.equal(checks.length,2);
 fire(600);assert.equal(checks.length,3);assert.equal(checks[1],checks[2]);
 controller.received(uid,{wakeReply:checks[0]});assert.equal(rings.length,0);
 S.dialog='settings';controller.cancel('0'.repeat(32));controller.dial('dm',false,true);
 assert.equal(controller.dialing().sid,active.sid,'A redraw must not fork or cancel the session');
 controller.received(uid,{wakeReply:checks.at(-1)});
 assert.equal(S.dialog,'settings','Finishing a probe must not close unrelated settings');
 assert.equal(rings.length,1);assert.equal(sent.length,0);assert.equal(probes.length,0);
 // A reply can arrive after expiry of the local grace period but before
 // the async encryption step completes. No cloud send should be queued.
 dial();fire(600);link.received++;fire(1600);
 const late=controller.dialing().sid;
 controller.received(uid,{wakeReply:checks.at(-1)});
 await flush();assert.equal(rings.pop(),late);assert.equal(sent.length,0);
 dial();fire(600);fire(1600);
 assert.equal(probes.length,1,'unanswered wakeCheck must probe a silent SCTP link');
 for(let i=0;i<500&&!sent.length;i++)await new Promise(resolve=>setTimeout(resolve,2));
 assert.equal(sent.length,1);assert.equal(sent[0].kind,'call');
 assert.equal(rings.length,1,'no parallel direct ring while waiting for push');
 fire(6000);assert.equal(dropped,1);assert(!net.links.has(uid));
 const next={...link,probe:0};net.links.set(uid,next);
 const answer={wakeAnswered:sent[0].id};
 controller.received(uid,answer);controller.received(uid,answer);
 assert.equal(rings.length,2);assert.equal(rings.at(-1),answer.wakeAnswered);
 assert.equal(sent.length,1,'reconnecting must not send another wake');
 const live=net.watchWake(uid);next.received++;live();
 const stale=net.watchWake(uid);net.links.set(uid,link);stale();
 assert.equal(probes.length,1,'unrelated traffic or a replacement connection proves the old check obsolete');
 net.links.set(uid,{...link,probe:0});
 controller.dial('dm',false,false);
 assert.equal(probes.length,2,'offline presence must not hide an unresponsive channel');
 controller.cancel();
 console.log('PASS cancelled, responsive and stale push dial, one wake, one matching ring after reconnect');
}
async function groupRecovery(){
 const t=build(),net=t.make(false),sdk=t.clients[0],id='a'.repeat(32);
 let now=100000,ongoing=true,secure=false,slot=true,admitted=true;
 t.ctx.Date={now:()=>now};
 const views=[],probes=[];
 sdk.view=async code=>views.push(code);
 const healthy={peer:'peer',secondary:false,dc:{readyState:'open'},at:now,lastBeat:now,
  pc:{connectionState:'connected'},drop(){net.links.delete('peer');}};
 net.links.set('peer',healthy);
 sdk.connectOK();await flush();sdk.publishOK();await flush();
 const desktop={...healthy,peer:id,drop(){net.links.delete(id);}};
 net.links.set(id,desktop);
 net.cb.pending=uid=>uid===id&&admitted;
 net.cb.recovering=(uid,s)=>uid===id&&slot===s;
 net.cb.mediaActive=uid=>uid===id&&secure;
 const attempt=(s=true)=>net.repairLink(id,s,()=>ongoing);
 assert(!net.repairLink(id,undefined,()=>true));assert(!attempt(false));
 admitted=false;assert(!attempt());admitted=true;
 ongoing=false;assert(!attempt());ongoing=true;
 secure=true;assert(!attempt());secure=false;
 net.book.contacts[id]={state:'blocked'};assert(!attempt());
 net.book.contacts[id].state='declined';assert(!attempt());
 delete net.book.contacts[id]; // Admitted guest, no permanent profile.
 net.cb.paths.mode='udp';assert(!attempt());
 net.cb.paths.mode='turn';assert(!attempt());
 net.cb.relay=true;assert(attempt());assert(!attempt());
 assert.deepEqual(views,['pfa'+id]);
 assert.equal(net.links.get(id),desktop);
 const phone={...desktop,secondary:true,feedback:true,received:0,
  send(m){probes.push(m.challenge);return true;},
  drop(){net.standby.delete(id);}};
 net.standby.set(id,phone);
 const probe=()=>{now+=21000;assert(attempt());assert(!attempt());};
 probe();secure=true;t.fire(2000);t.fire(6000);secure=false;
 assert.equal(probes.length,1,'resumed media cancels the second challenge');
 probe();slot=false;t.fire(6000);slot=true;
 probe();ongoing=false;t.fire(6000);ongoing=true;
 probe();net.book.contacts[id]={state:'blocked'};t.fire(6000);delete net.book.contacts[id];
 assert.equal(net.standby.get(id),phone);
 probe();
 const replacement={...phone,probe:0};
 net.standby.set(id,replacement);t.fire(6000);
 assert.equal(net.standby.get(id),replacement);
 replacement.feedback=false;
 probe();replacement.received++;t.fire(6000);
 assert.equal(net.standby.get(id),replacement,'legacy passive evidence');
 replacement.feedback=true;
 now+=21000;replacement.send=()=>false;assert(!attempt());assert.equal(t.timeouts.size,0);
 replacement.send=phone.send;
 probe();replacement.received++;t.fire(2000);t.fire(6000);
 assert(probes.at(-1)&&probes.at(-1)===probes.at(-2));
 assert.deepEqual(views,['pfa'+id,'pfa'+id],'one redial for a failed directional check');
 assert(!net.standby.has(id));assert.equal(net.links.get(id),desktop);
 assert.equal(net.links.get('peer'),healthy);assert.equal(sdk.closed,0);
 assert.equal(t.clients.length,1);assert(!t.timeouts.size);
 net.close();assert(!attempt());
 console.log('PASS group recovery scoped to one admitted slot, revoked or stale callbacks ignored, live peers retained');
}
(async()=>{
 await groupRecovery();
 await pushDialRecovery();
 const {make,clients,fire,events,move,window,document,timeouts,listeners}=build();
 const isolated=make(true);
 isolated.wake(true);isolated.boot();isolated.close();
 assert.equal(clients.length,0);assert.equal(listeners.size,0);
 {
 const test=build(),recovery=test.make(false);
 const first=test.clients[0];first.connectOK();await flush();first.publishOK();await flush();
 const original={sdk:first,dc:{readyState:'open'},at:Date.now(),lastBeat:Date.now(),pc:{connectionState:'connected'},
  received:1,drop(){recovery.links.delete('peer');recovery.release(first);},send(){return true;}};
 recovery.links.set('peer',original);
 first.emit('reconnectFailed');first.emit('reconnected');
 assert(!recovery.online,'terminal SDK must not cancel replacement');test.fire(8000);
 assert.equal(test.clients.length,2);assert.equal(first.closed,0);
 const next=test.clients.at(-1);next.connectOK();await flush();next.publishOK();await flush();
 assert(recovery.online);assert.equal(recovery.links.get('peer'),original);
 first.emit('reconnectFailed');assert(recovery.online);
 assert(!recovery.retryFriend('stranger'));recovery.book.contacts.peer.state='blocked';assert(!recovery.retryFriend('peer'));
 recovery.book.contacts.peer.state='friend';original.drop();assert.equal(first.closed,1);
 assert(recovery.retryFriend('peer'));assert(!recovery.retryFriend('peer'));assert.equal(next.views,1);
 recovery.close();assert(!test.timeouts.size);
 console.log('PASS discovery replaced after terminal failure, authenticated carrier drains independently and manual recovery is bounded');
 }
 {
 const test=build(),recovery=test.make(false),first=test.clients[0];
 first.connectOK();await flush();first.publishOK();await flush();
 let cancelled=0,closed;
 const socket=first.signaling={};
 first._closeSignalingSocket=async s=>{closed=s;};
 first._reconnectGeneration=4;
 first._pendingConnectionWaits=new Set([()=>cancelled++]);
 const timer=first._reconnectTimer=test.ctx.setTimeout(()=>assert.fail('duplicate discovery'),60000);
 const carrier={sdk:first,drop(){recovery.links.delete('peer');recovery.release(first);}};
 recovery.links.set('peer',carrier);
 first.emit('reconnecting');test.fire(15000);test.fire(8000);test.fire(8000);
 assert.equal(test.clients.length,2);assert(!test.timeouts.has(timer));
 assert.equal(first._reconnectGeneration,5);assert(first._intentionalDisconnect);
 assert.equal(cancelled,1);assert.equal(closed,socket);assert.equal(first.signaling,null);
 assert.equal(first.closed,0);assert.equal(recovery.links.get('peer'),carrier);
 recovery.close();assert.equal(first.closed,1);assert(!test.timeouts.size);
 console.log('PASS watchdog cancels stale discovery without closing its active RTC channel');
 }
 {
 const test=build();let now=1000000;
 test.ctx.Date={now:()=>now};
 const net=test.make(false),first=test.clients[0];
 first.connectOK();await flush();first.publishOK();await flush();
 assert.equal(first.views,1);
 now+=4800;net.refresh();assert.equal(first.views,1);
 now+=4800;net.refresh();assert.equal(first.views,2);
 for(let i=0;i<9;i++){now+=4800;net.refresh();}
 assert.equal(first.views,2,'cold boost cannot create extra polling');
 now+=10000;net.refresh();assert.equal(first.views,3);
 net.book.contacts.invited={state:'sent'};
 net.dial('invited',true);assert.equal(first.views,5);
 now+=9600;net.refresh();assert.equal(first.views,7,'both invitation slots retried');
 net.forget('invited');delete net.book.contacts.invited;
 const passive={dc:{readyState:'open'},pc:{connectionState:'connected'},peer:'peer',received:0,at:now-29000,lastBeat:now,
  send(){return true;},drop(){net.links.delete('peer');}};
 net.links.set('peer',passive);
 net.cb.mediaActive=()=>true;net.refresh();assert(!passive.probe);
 net.cb.mediaActive=()=>false;net.refresh();assert(passive.probe);
 test.fire(6000);assert(!net.links.size);
 net.close();
 console.log('PASS cold retry on second tick, bounded discovery, stale open checked without interrupting media');
 }
 const net=make(false);
 move('mobile');move('mobile');assert.equal(timeouts.size,1);
 fire(15000);
 assert.equal(net.stage,'retry');assert.equal(clients[0].closed,1);
 fire(8000);assert.equal(clients.length,2);
 clients[0].connectOK();await flush();
 assert.equal(clients[0].publishOK,undefined);
 assert(net.connecting);clients[1].connectOK();await flush();
 fire(15000);assert.equal(clients[1].closed,1);
 document.dispatchEvent(new Event('visibilitychange'));
 window.dispatchEvent(new Event('frameroomactivity'));
 window.dispatchEvent(new Event('online'));
 fire(350);assert.equal(clients.length,3);
 clients[1].publishOK();await flush();assert.equal(net.online,false);assert(net.connecting);
 move('wifi');move('vpn');fire(350);
 assert.equal(clients.length,4);assert.equal(clients[2].closed,1);
 clients[2].connectError(Error('stale'));await flush();assert(net.connecting);
 const live=clients.at(-1);
 live.connectOK();await flush();live.publishOK();await flush();
 assert(net.online);assert.equal(live.views,1);assert.equal(timeouts.size,0);
 let drops=0,probes=0;
 const link={dc:{readyState:'open'},pc:{connectionState:'connected'},lastBeat:Date.now(),at:Date.now(),received:0,drop(){drops++;},
  send(m){if(m.op==='heartbeat'&&m.probe)probes++;return true;}};
 net.links.set('peer',link);
 // A blocked send must be retried with the latest card, independently
 // for each authenticated installation, without moving the active call.
 const oldSend=link.send,delivered=[],other=[];
 const backup={...link,secondary:true,send:m=>{other.push(m.name);return true;}};
 net.standby.set('peer',backup);
 net.cb.profile=()=>({op:'friend',name:'new'});
 link.send=()=>false;
 assert.equal(net.send('peer',{op:'friend',name:'old'}),false);
 assert.equal(link.retryProfile,true);
 link.send=m=>{delivered.push(m.name);return true;};
 net.refresh();net.refresh();
 assert.deepEqual(delivered,['new']);assert.deepEqual(other,['old']);
 assert.equal(net.links.get('peer'),link);
 link.send=()=>false;
 net.send('peer',{op:'friend',name:'last'});
 net.book.contacts.peer.state='blocked';
 link.send=m=>{delivered.push(m.name);return true;};net.refresh();
 assert.deepEqual(delivered,['new']);
 net.book.contacts.peer.state='friend';net.standby.clear();
 link.send=oldSend;delete link.retryProfile;delete net.cb.profile;
 console.log('PASS congestion retries only latest profile, respects block and preserves selected link');
 const ads=[];
 link.send=m=>{if(m.op==='pushRoute')ads.push(m);return true;};
 net.send('peer',{op:'pushRoute',target:'old'});
 net.send('peer',{op:'pushRoute',off:true});
 fire(1000);fire(3000);fire(8000);
 assert.equal(ads.length,5);
 assert(ads.slice(1).every(m=>m.off&&!m.target&&m.routeId===ads[1].routeId&&m.routeId!==ads[0].routeId));
 let refreshed=0;
 net.cb.shareRoute=id=>{assert.equal(id,'peer');refreshed++;net.send(id,{op:'pushRoute',off:true});};
 net.wake();fire(350);assert.equal(refreshed,1);
 net.book.contacts.peer.state='blocked';fire(1000);
 assert.equal(ads.length,6);assert.equal(timeouts.size,0);
 net.book.contacts.peer.state='friend';delete link.routeId;delete net.cb.shareRoute;link.send=oldSend;
 console.log('PASS revocation supersedes pending address, retries bounded, resume rechecks consent and block stops delivery');
 move('mobile');fire(350);assert.equal(live.closed,0);
 const oldTimeout=[...timeouts.values()].find(t=>t.ms===6000).fn;
 move('wifi');fire(350);oldTimeout();assert.equal(drops,0);
 link.received++;fire(6000);assert.equal(probes,2);assert.equal(drops,0);
 console.log('PASS late probe from a replaced network cannot close the current path');
 live.emit('reconnecting');fire(15000);fire(8000);
 assert.equal(drops,0);assert.equal(live.closed,0);
 live.emit('reconnected');assert(net.online);assert.equal(timeouts.size,0);
 net.probe(link);net.probe(link);fire(6000);assert.equal(probes,3);assert.equal(drops,1);
 const stuck={received:0,send:()=>false,drop(){drops++;}};
 net.probe(stuck);fire(6000);assert.equal(drops,2);
 // A silent friend must not wait for the next global discovery interval
 // while another live conversation keeps the current SDK open.
 const dials=[];live.view=async id=>dials.push(id);
 const silent={peer:'other',secondary:true,received:0,drop(){net.links.delete('other');}};
 net.book.contacts.other={state:'friend'};net.links.set('other',silent);
 net.cb.pending=id=>id==='other';
 net.probe(silent);fire(6000);
 assert.deepEqual(dials,['pfaother']);assert.equal(net.links.get('peer'),link);
 net.refresh();assert.equal(dials.length,1,'regular refresh must reuse the same dial budget');
 net.links.set('other',silent);net.nextTry.clear();net.cb.recovering=()=>true;
 net.probe(silent);fire(6000);assert.equal(dials.length,1);
 net.links.set('other',silent);net.cb.recovering=()=>false;
 net.probe(silent);net.book.contacts.other.state='blocked';fire(6000);
 assert.equal(dials.length,1);
 console.log('PASS one early redial for a silent peer, exact slot, no parallel discovery, block and media recovery respected');
 const checks=[];
 const asymmetric={peer:'other',secondary:true,feedback:true,received:0,send(m){checks.push(m.challenge);return true;},
  drop(){net.links.delete('other');}};
 net.links.set('other',asymmetric);net.book.contacts.other.state='friend';net.nextTry.clear();
 let pending=true;
 const waiting=()=>pending,stillThere=net.watchWake('other',waiting);
 asymmetric.received++;stillThere();fire(700);
 assert(checks[0]&&checks[0]===checks[1]);
 pending=false;fire(1800);
 assert.equal(net.links.get('other'),asymmetric,'late receipt cancels removal');
 pending=true;net.cb.mediaActive=()=>true;
 net.watchWake('other',waiting)();fire(700);fire(1800);
 assert.equal(net.links.get('other'),asymmetric,'live call protected');
 net.cb.mediaActive=()=>false;
 const count=checks.length;
 net.probe(asymmetric); // network changed just before the first pending send
 let first=true;
 net.watchWake('other',()=>first)();
 net.watchWake('other',waiting)();
 first=false;fire(700);
 assert.equal(checks.length,count+3);
 assert.equal(net.quality.overlap,1);assert.equal(net.quality.late,1);
 assert(checks[count+1]&&checks[count+1]===checks[count+2]);
 console.log('PASS passive check promoted once, second unresolved message survives first ACK');
 asymmetric.received++;fire(1800);
 assert(!net.links.has('other'));assert.equal(dials.length,2);
 assert.equal(net.links.get('peer'),link);
 console.log('PASS directional timeout, late receipt and healthy media preserved, bounded reconnect');
 net.links.clear();
 move('mobile');fire(350);
 assert.equal(live.closed,1);
 assert.equal(clients.length,5);assert.equal(net.online,false);assert(net.connecting);
 clients.at(-1).emit('reconnectFailed');assert.equal(net.stage,'retry');
 net.wake(true);fire(350);assert.equal(clients.length,6);
 clients.at(-1).connectError(Error('offline'));await flush();assert.equal(net.stage,'retry');
 net.close();window.dispatchEvent(new Event('online'));move('wifi');
 assert.equal(listeners.size,0);assert.equal(timeouts.size,0);
 assert(events.some(([on,stage])=>on&&stage==='online'));
 console.log('PASS discovery timeouts, late results, simultaneous wakeups, network change, established peer, close and standalone privacy');
})().catch(error=>{console.error(error);process.exitCode=1;});
