'use strict';
// Two clean script contexts after each shutdown. There are no socket, QR,
// microphone, persistent profile or external service dependencies in this test.
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {client,until}=require('./Meet.cjs');
const books=[{},{}],clients=[],sids=[],keys=[],relayed=[],confirmations=[0,0],active=[];
const mobile={network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:false};
const address=['MV,203.0.113.31,47863','MV,198.51.100.14,47863'];
const snapshot=i=>({canJoin:true,canListen:true,meetVersion:1,resumeVersion:1,resumeList:address[i],
 ...(i===0?{network:'ethernet',addresses:[]}:mobile)});
let hold=false,replaying=false,firstKnock,loss=new Set([7,8,9]);
const event=(i,type,body={})=>clients[i].event(type,{sid:sids[i],...body});
const emit=(i,type,body)=>setTimeout(()=>event(i,type,body),2);
function transport(i,m){
 const j=1-i;
 if(m.op==='roomMeetStart'){
  sids[i]=m.sid;active[i]=true;
  if(m.resume)assert(!m.allowLan);
  return emit(i,'meetReady',{list:m.resume?address[i]:address[i].replace('47863','47011')});
 }
 assert.equal(m.sid,sids[i]);
 if(m.op==='roomMeetStop'){active[i]=false;return;}
 if(m.op==='roomMeetPeer'){
  if(books[i].record){
   assert(m.ticket.startsWith('FRM2|'));
   assert(m.ticket.includes('|47863|'));
   assert(!m.ticket.includes(books[i].record.secret));
  }
  return emit(i,'meetRoute',{route:m.route,ok:true});
 }
 if(m.op==='roomMeetUse')return emit(i,'meetUse',{ok:true,from:m.from});
 if(m.op==='roomMeetConfirm'){confirmations[i]++;return;}
 assert.equal(m.op,'roomMeetSend');
 const wire=Buffer.from(m.data,'base64url'),kind=wire[4];
 if(kind===7&&i===0&&!firstKnock)firstKnock=m.data;
 if(!active[j]||hold||loss.delete(kind))return;
 const e={mode:'M',family:'IPv4',from:612+i,data:m.data};
 if(replaying)return;
 const bad=Buffer.from(wire);bad[bad.length-1]^=1;
 if(kind>=7)emit(j,'meetData',{...e,from:3090,data:bad.toString('base64url')});
 relayed.push(kind);
 emit(j,'meetData',e);
}
async function boot(automatic){
 for(const i of [0,1]){
  const b=books[i];
  clients[i]=await client(i?'android':'windows',m=>transport(i,m),snapshot(i),{
   identity:keys[i],automatic,
   remember:async(p,entry)=>{
    assert(!automatic&&entry);
    b.record={id:p.id,...entry};
   },
   recovery:{all:()=>b.record?[{...b.record}]:[],save:async(id,entry)=>{
    assert.equal(id,b.record.id);assert.equal(entry.secret,b.record.secret);
    b.record={id,...entry};
   }},
   refresh:()=>emit(i,'init',snapshot(i))
  });
  keys[i]=clients[i].identity;
 }
}
async function off(){
 hold=true;
 for(const c of clients)c.api.close();
 await delay(40);hold=false;
}
const online=()=>clients.every(c=>c.api.state().phase==='online');
const verified=()=>clients.every(c=>c.api.state().phase==='confirm');
const packet={op:'chat',body:{text:'Доступен прежний чат'}};
async function check(){
 await boot(false);
 clients[0].api.meet();
 await until(()=>clients[0].api.state().ticket,'first invitation');
 clients[1].api.join(clients[0].api.state().ticket);
 await until(verified,'first approval');
 clients[1].api.approve();await delay(50);
 assert(!books[0].record&&!books[1].record);
 clients[0].api.approve();
 await until(online,'first pairing');
 assert.equal(books[0].record.secret,books[1].record.secret);
 for(const i of [0,1]){
  assert.equal(books[i].record.list,address[1-i]);
  assert.match(books[i].record.secret,/^[0-9a-f]{64}$/);
 }
 console.log('PASS initial mutual friend permission over UDP, no persistence after one approval');
 await off();
 await boot(true);
 await until(online,'automatic startup');
 assert.equal(loss.size,0);
 assert.deepEqual(confirmations,[2,2]);
 for(const c of clients){
  assert.equal(c.remembered.length,0);
  const state=c.api.state();
  assert(state.automatic&&!state.ticket&&!state.code&&!state.verificationCode&&!state.apkSupported);
  const view=JSON.stringify([state,c.api.report(),c.api.diagnostics()]);
  assert(!view.includes(books[0].record.secret)&&!address.some(x=>view.includes(x)));
 }
 assert(clients[0].api.send(packet));
 await until(()=>clients[1].received.length===1,'chat after restart');
 console.log('PASS restart without QR, lost and altered discovery frames, new proofs, chat and privacy');
 event(0,'meetClosed',{reason:'changed'});
 event(1,'meetClosed',{reason:'changed'});
 await until(()=>confirmations.every(n=>n===3)&&online(),'handover');
 event(1,'background');
 assert.equal(clients[1].api.state().phase,'reconnecting');
 await delay(100);
 event(1,'foreground');
 await until(()=>confirmations.every(n=>n===4)&&online(),'foreground');
 console.log('PASS network change, foreground return and fresh authentication, no user action');
 await off();
 replaying=true;
 await boot(true);
 await delay(200);
 event(1,'meetData',{mode:'M',family:'IPv4',from:612,data:firstKnock});
 await delay(350);assert(!online()&&!verified());
 await off();replaying=false;
 const real=books[0].record;
 books[0].record={...real,id:'f'.repeat(32)};
 await boot(true);await delay(2200);
 assert(!online()&&!clients[0].api.send(packet));
 assert.deepEqual(confirmations,[4,4]);
 await off();
 books[0].record=real;
 const a=books[1].record;
 books[1].record={...a,secret:'3'.repeat(64)};
 await boot(true);await delay(850);assert(!online()&&!verified());await off();
 console.log('PASS old challenge replay, substituted identity and wrong paired key rejected');
 books[1].record={...a,at:0};
 books[0].record={...real,at:0};
 relayed.length=0;
 await boot(true);await delay(450);assert.equal(relayed.length,0);await off();
 books[1].record=a;
 await boot(true);await until(online,'outbound only');
 books[0].record=null;
 await until(()=>clients[0].closed.length===1,'revocation');
 assert(!clients[0].api.send(packet));
 console.log('PASS stale addresses ignored, one-way reachability, revocation stops activity');
}
check().catch(e=>{console.error(e.stack,clients.map(c=>[c.api.state().phase,c.api.report().note]),relayed.slice(-16));process.exitCode=1;}).finally(off);
