'use strict';
// Deterministic authentication slots, clock, RTC and control delivery. No
// browser or discovery service. The real voice protocol handles every grant.
const assert=require('node:assert/strict');
const {participant,flush,last,active,sending,token,queue,sent,timers,clients}=require('./VoiceProtocol.cjs');

function fixture(n=4){
 const users=Array.from({length:n},()=>participant(token()));
 const owner=token(),room=owner+':'+token()+':'+token();
 const group=new Set([owner,...users.map(u=>u.id)]);
 const denied=new Set(),restricted=new Set(),moderators=new Set();
 const can=(key,id,right='voice')=>key===room&&group.has(id)&&
  (right==='owner'?id===owner:right==='member'?id!==owner&&!moderators.has(id):
   right==='remove'?moderators.has(id):right==='inviteVoice'?!restricted.has(id):right==='voice'&&!denied.has(id));
 const links=new Map();
 const path=(a,b)=>[a,b].sort().join('/');
 for(const [i,p] of users.entries()){
  p.video=true;p.contacts.clear();p.deliverySlot=!!(i%2);
  const slot=id=>users.find(u=>id===u.id)?.deliverySlot;
  Object.assign(p.api,{
   slot,ownSlot:()=>p.deliverySlot,groupCan:can,groupMember:(a,id)=>a===room&&group.has(id),
   control:(id,s)=>s===undefined||s===slot(id)?links.get(path(id,p.id)):null,
   groupOnline:id=>links.has(path(id,p.id))
  });
  p.voice.surface((model,actions)=>{p.view=model;p.ui=actions;});
 }
 function link(...subset){
  for(const p of subset)for(const q of subset)if(q!==p&&!links.has(path(p.id,q.id)))
   links.set(path(p.id,q.id),{readyState:'open'});
 }
 function advertise(){
  for(const p of users)for(const q of users)if(p!==q)p.voice.advertise(q.id);
 }
 function start(p,isPublic=false){
  assert(p.voice.channel(room,'Одинаковое имя',[...group],isPublic));
  p.ui.mic(true);return p.voice.scope().sid;
 }
 async function enter(p,host){
  const sid=host.voice.scope().sid;
  assert(p.voice.state().channels.some(c=>c.sid===sid&&c.id===host.id));
  assert(p.voice.join(host.id,sid));
  p.ui.mic(true);await flush();
 }
 function complete(expected,sid,host){
  for(const p of expected){
   assert.equal(p.voice.scope()?.sid,sid);
   assert.equal(p.voice.state().host,host.id);
   assert.equal(p.view.call.owner,p===host);
   assert.equal(p.view.call.privacy.secure,expected.length>1);
   active(p,expected.length-1);
   for(const q of expected)if(p!==q){
    assert(p.voice.member(sid,q.id));assert(p.voice.mediaActive(q.id));
    const local=p.view.call.peers.find(x=>x.id===q.id);
    const remote=q.view.call.peers.find(x=>x.id===p.id);
    assert(local.verificationCode);assert.equal(local.verificationCode,remote.verificationCode);
   }
  }
 }
 async function close(){
  for(const p of users)if(p.voice.busy()){p.ui.hangup();await flush();}
  for(const p of users){assert(!p.mic);assert(!p.voice.busy());p.voice.destroy();clients.delete(p.id);}
  sent.length=0;
 }
 return {users,owner,room,group,denied,restricted,moderators,link,advertise,start,enter,complete,close};
}

async function direct(){
 const f=fixture(4),[a,b,c,d]=f.users;
 f.denied.add(c.id);f.restricted.add(b.id);f.link(...f.users);
 const sid=f.start(a);await flush();
 assert(!c.voice.channel(f.room,'Канал',[a.id]));
 assert(!c.voice.state().channels.length);
 const info=last(a.id,b.id,'channel');
 c.voice.receive(a.id,info,a.deliverySlot);assert(!c.voice.state().channels.length);
 b.voice.receive(d.id,{...info,roomKey:f.owner+':'+token()},d.deliverySlot);
 assert(!b.voice.state().channels.some(r=>r.id===d.id),'wrong address');
 await f.enter(b,a);f.complete([a,b],sid,a);
 assert(!b.view.call.canInvite);
 const key=last(b.id,a.id,'ready').key;
 a.voice.receive(b.id,{type:'reserve',sid,key,nonce:token(),target:d.id},b.deliverySlot);
 a.voice.receive(c.id,{type:'joinGroup',sid,key:token(),roomKey:f.room},c.deliverySlot);
 assert(!a.voice.pending(d.id)&&!a.voice.pending(c.id));
 a.contacts.add(c.id);c.contacts.add(a.id);
 assert(!a.ui.invite([c.id]),'friendship bypassed voice ACL');
 f.moderators.add(d.id);await f.enter(d,a);f.complete([a,b,d],sid,a);
 const handle=d.view.call.peers.find(p=>p.id===b.id).kickToken;
 assert(handle&&d.ui.kick(b.id,sid,handle));
 const replay=last(d.id,a.id,'moderate');
 f.moderators.delete(d.id);await flush();f.complete([a,b,d],sid,a);
 f.moderators.add(d.id);assert(d.ui.kick(b.id,sid,handle));await flush();
 assert(!b.voice.busy());f.complete([a,d],sid,a);
 await f.enter(b,a);a.voice.receive(d.id,replay,d.deliverySlot);await flush();
 f.complete([a,b,d],sid,a);
 const survivor=d.pcs.filter(pc=>!pc.closed).find(pc=>pc!==d.pcs.at(-1));
 f.denied.add(b.id);
 for(const p of [a,b,d])p.voice.groupChanged();
 await flush();f.complete([a,d],sid,a);assert(!b.voice.busy());assert(!survivor.closed);
 a.ui.hangup();await flush();
 assert.equal(d.voice.state().host,d.id);assert.equal(d.voice.scope().sid,sid);
 await f.close();
 console.log('PASS direct non-friend entry without group owner, denied permissions, moderation replay, revocation and succession');
}

async function publicRecovery(){
 const f=fixture(),[a,b,c,d]=f.users;
 f.group.delete(d.id);f.link(a,b,c,d);
 for(const p of [b,c,d]){a.contacts.add(p.id);p.contacts.add(a.id);}
 d.contacts.add(b.id);b.contacts.add(d.id);
 const sid=f.start(a,true);await flush();
 await f.enter(b,a);await f.enter(d,a);f.complete([a,b,d],sid,a);
 assert(!d.view.call.roomKey&&!d.view.call.canInvite);
 const guestKey=last(d.id,a.id,'ready').key;
 const oldJoin=last(b.id,a.id,'joinGroup'),oldMembers=last(a.id,b.id,'members');
 a.voice.gone(b.id,true);
 assert(a.voice.recovering(b.id));
 const stale=last(a.id,b.id,'ready');
 f.denied.add(b.id);
 for(const p of [a,b,c])p.voice.groupChanged();
 await flush();f.complete([a,d],sid,a);
 assert(!b.voice.busy()&&!b.voice.state().channels.length);
 for(const m of [oldJoin,{type:'join',sid},{type:'joinGroup',sid,key:token(),roomKey:f.room}])
  a.voice.receive(b.id,m,b.deliverySlot);
 a.voice.receive(d.id,{type:'reserve',sid,key:guestKey,target:b.id,nonce:token()},d.deliverySlot);
 b.voice.receive(a.id,oldMembers,a.deliverySlot);b.voice.receive(a.id,stale,a.deliverySlot);
 assert(!a.ui.invite([b.id])&&!d.ui.invite([b.id]));
 assert(!a.voice.pending(b.id)&&!b.voice.busy());
 // Even removing a restricted member from the group must not immediately
 // turn them into an external friend with public or guest access.
 f.group.delete(b.id);a.voice.groupChanged();
 a.voice.receive(b.id,{type:'join',sid},b.deliverySlot);
 assert(!a.voice.pending(b.id));
 await flush();f.complete([a,d],sid,a);
 await f.close();
 console.log('PASS revoke during recovery, no public or sponsored guest bypass, no admission from stale grants');
}

function* orders(list){
 if(!list.length)yield [];
 for(const item of list)for(const rest of orders(list.filter(x=>x!==item)))yield [item,...rest];
}
async function delayedDirectory(){
 const f=fixture(2),[a,b]=f.users;
 f.link(a,b);const first=f.start(a);
 const old=queue.splice(0);assert(old.some(p=>p.m.type==='channel'&&p.m.sid===first));
 a.ui.hangup();await flush();
 queue.push(...old);await flush();
 assert(!b.voice.state().channels.some(c=>c.sid===first),'a late announcement revived an empty channel');
 const second=f.start(a);await flush();
 assert(b.voice.state().channels.some(c=>c.sid===second));
 await f.close();
 console.log('PASS authentic withdrawal precedes an older announcement, fresh channel still visible');
}
async function simultaneous(){
 // In the second ordering B asks C to join just before B joins A itself.
 // C must be free to answer A before the last retry, not only after 9 s.
 const cases=process.argv.includes('--orders')?orders([0,1,2,3,4,5]):[[5,4,3,2,1,0],[1,2,3,4,5,0]];
 let count=0;
 for(const order of cases){
  const f=fixture(3),[a,b,c]=f.users;
  f.link(a,b,c);
  const sid=f.start(a);f.start(b);f.start(c);
  const packets=queue.splice(0);assert.equal(packets.length,6);
  queue.push(...order.map(i=>packets[i]));await flush();
  for(const delay of [700,1650,3000])for(const [fn,ms] of [...timers])if(ms===delay&&timers.delete(fn)){
   fn();await flush();
  }
  f.complete(f.users,sid,a);
  for(const p of f.users){assert.equal(p.enabled,1);sending(p,p.mic,2);}
  await f.close();count++;
 }
 console.log('PASS three simultaneous starts in',count,'delivery orders, one coordinator and one microphone per seat');
}

async function islands(){
 const f=fixture(),[a,b,c,d]=f.users;
 f.link(a,b);f.link(c,d);
 const sid=f.start(a),other=f.start(c);await flush();
 await f.enter(b,a);await f.enter(d,c);
 f.complete([a,b],sid,a);f.complete([c,d],other,c);
 const saved=f.users.map(p=>({p,pc:p.pcs.at(-1),mic:p.mic}));
 const original=d.api.send;let consent,vote;
 d.api.send=(to,m,...args)=>{
  if(m.type==='combineVote'){vote={to,from:d.id,m};return true;}
  if(m.type==='combineAck'){consent=m;return true;}
  return original(to,m,...args);
 };
 f.link(...f.users);f.advertise();await flush();
 assert(consent&&vote);
 assert(!sent.some(e=>e.from===c.id&&e.m.type==='combineAck'&&e.m.sid===sid),
  'a selective migration request bypassed the established pair');
 queue.push(vote);await flush();
 for(const [id,m,slot] of [[d.id,consent,!d.deliverySlot],[d.id,{...consent,nonce:token()},d.deliverySlot],
    [b.id,consent,b.deliverySlot],[d.id,{...consent,roomKey:f.owner+':'+token()},d.deliverySlot]])
  a.voice.receive(id,m,slot);
 await flush();f.complete([a,b],sid,a);f.complete([c,d],other,c);
 assert(!a.voice.pending(d.id)&&!a.voice.pending(c.id),'advertisement granted media');
 const stamp=sent.length;
 a.voice.receive(d.id,consent,d.deliverySlot);
 const transfer=queue.find(x=>x.to===d.id&&x.m.type==='members');
 assert(transfer);
 d.voice.receive(a.id,{...transfer.m,merge:token()},a.deliverySlot);
 assert.equal(d.voice.scope().sid,other,'unconfirmed migration');
 await flush();f.complete(f.users,sid,a);
 for(const {p,pc,mic} of saved){
  assert(!pc.closed);assert.equal(p.mic,mic);assert.equal(p.enabled,1);sending(p,mic,3);
 }
 assert(!sent.slice(stamp).some(({from,to,m})=>m.type==='offer'&&
  (from===a.id&&to===b.id||from===c.id&&to===d.id)),'internal pair unnecessarily restarted');
 a.voice.receive(d.id,consent,d.deliverySlot);await flush();f.complete(f.users,sid,a);
 a.ui.hangup();await flush();f.complete([b,c,d],sid,b);
 for(const {pc} of saved.slice(2))assert(!pc.closed);
 await f.close();
 console.log('PASS two isolated calls merge only with four verified seats, original media, codes, stale packet rejection and handoff');
}
(async()=>{await direct();await publicRecovery();await delayedDirectory();await simultaneous();await islands();})().catch(e=>{console.error(e);process.exitCode=1;});
