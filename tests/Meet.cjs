'use strict';
// End-to-end JS transport only. Native open/close events and the byte pipe
// are synthetic. No sockets, user profiles, browser, microphone or camera.
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {setTimeout:delay}=require('node:timers/promises');

const scripts=['profile-backup.js','profile.js','mesh-routes.js','mesh-meet.js','connect.js'].map(file=>
 new vm.Script(readFileSync(path.join(__dirname,'../app/stream',file),'utf8'),{filename:file}));
const wifi={network:'wifi',mobileState:'other'};
const vpn={network:'vpn',mobileState:'vpn',vpnV4:false,vpnV6:true};
const lan='192.168.23.10';
const packet={op:'chat',body:{op:'ack',tag:'a'.repeat(32)}};

async function until(check,label){
 const limit=Date.now()+20000;
 while(!check()){
  if(Date.now()>limit)throw Error('Timed out waiting for '+label);
  await delay(3);
 }
}

async function client(platform,native,network,extra={}){
 let initialised=false;
 const commands=[],remembered=[],received=[],closed=[],trace=[],hooks={};
 const bridge={postMessage:raw=>{
  const m=JSON.parse(raw);
  if(m.op==='roomInit'&&extra.refresh&&initialised)extra.refresh();
  else if(m.op==='roomInit')commands.push(m);
  else{
   if(m.op==='roomMeetStart')side.sid=m.sid;
   assert(m.op.startsWith('roomMeet'),'Unexpected TCP or foreign command');
   assert.equal(m.sid,side.sid);
   native(m);
  }
 }};
 const events={addEventListener(){},removeEventListener(){}};
 const ctx=vm.createContext({frameRoomMeshOnly:true,crypto:webcrypto,TextEncoder,TextDecoder,atob,btoa,performance,
  queueMicrotask,setTimeout,clearTimeout,Date:extra.clock||Date,...events,document:{...events,hidden:false},
  setInterval,clearInterval,FrameConnectUI:()=>({destroy(){}}),
  ...platform==='windows'?{chrome:{webview:bridge}}:{MeshAndroid:bridge}
 });
 ctx.window=ctx;
 if(extra.adapter)Object.assign(ctx,{frameRoomMeshOnly:false,frameRoomHybrid:true,FrameMeshVdo:extra.adapter});
 for(const script of scripts)script.runInContext(ctx);
 const {EC,digest,to64,archives}=ctx.createFrameProfiles();
 const keys=await webcrypto.subtle.generateKey(EC,false,['sign','verify']);
 const raw=await webcrypto.subtle.exportKey('raw',keys.publicKey);
 const identity=extra.identity||{id:await digest(raw),pub:to64(raw),key:keys.privateKey};
 const api=ctx.FrameConnect.open({platform,identity,name:platform,face:3,
  verifier:archives.verifier,allowed:id=>id!==identity.id,
  automatic:!!extra.automatic,recovery:extra.recovery,
  remember:async (peer,entry)=>{
   await extra.remember?.(peer,entry);
   trace.push('saving');
   await hooks.beforeSave?.();
   remembered.push(peer.id);
   trace.push('saved');
  },
  onState:s=>{
   if(s.phase==='online'&&!trace.includes('online')){
    trace.push('online');
    hooks.firstOnline?.();
   }
  },
  packet:(id,p)=>{
   trace.push('packet');
   received.push({id,packet:structuredClone(p)});
  },
  onClose:reason=>closed.push(reason)
 });
 const side={api,trace,hooks,identity,
  id:identity.id,remembered,received,closed,commands,sid:'',
  event(type,fields={}){ctx.FrameConnectEvent({type,sid:side.sid,epoch:side.epoch,...fields});},
 };
 assert.equal(commands.shift().op,'roomInit');
 initialised=true;
 side.event('init',{meetVersion:1,canJoin:true,canListen:true,...network});
 return side;
}

async function exercise(mode){
 const pending=[];
 const hybrid=mode==='hybrid'?{adapter:{open(opts){
  const path={opts,closed:false};pending.push(path);
  return {close(){path.closed=true;},send(){throw Error('Inactive WebRTC path used');}};
 }}}:{};
 const codes=[],sides=[],armed=[false,false],confirmed=[0,0],bound=[0,0],sent=[0,0],dropped=new Set();
 const offer=['LV,'+lan+',39000','LV,192.168.23.11,39001'];
 const dual=mode==='dual'||mode==='late';
 let recovered=false,opened=false;
 const fixed=Date.now();
 class FrozenClock extends Date{static now(){return opened?Date.now():fixed;}}
 if(dual)for(const i of [0,1])offer[i]+=';LV,fd00::'+(1+i)+','+(39010+i);
 if(mode==='outbound')offer[1]='';
 // The first advertised phone port goes stale before the probes. The only
 // working pair uses the source of the phone's outgoing packet. All transport
 // and address translation are synthetic, including both documentation IPs.
 const nat=mode==='nat'||mode==='internet';
 if(nat){
  offer[0]='MV,203.0.113.10,39000';
  offer[1]='MV,198.51.100.2,39001';
 }
 const source=i=>nat&&i===1?53127:406+i;
 if(mode==='blocked')offer[0]='V,10.90.11.8,39000';
 const emit=(i,type,fields)=>sides[i].event(type,fields);
 const handle=(i,m)=>{
  const j=1-i;
  switch(m.op){
   case 'roomMeetStart':queueMicrotask(()=>emit(i,'meetReady',{list:offer[i]}));return;
   case 'roomMeetPeer':
    assert(m.route===0||dual&&m.route===1);
    assert(m.ticket.startsWith(mode==='blocked'?'FRM3|':nat?'FRM2|':'FRM1|'));
    armed[i]=true;
    if(mode==='late'&&i===0&&m.route===1)return emit(i,'meetRoute',{route:1,ok:false,reason:'noroute'});
    return emit(i,'meetRoute',{route:m.route,ok:mode!=='blocked',reason:'vpnroute'});
   case 'roomMeetUse':
    assert(m.from===source(j)||dual&&m.from===506+j);
    bound[i]=m.from;
    return emit(i,'meetUse',{ok:true,from:m.from});
   case 'roomMeetConfirm':confirmed[i]++;return;
   case 'roomMeetStop':return;
   case 'roomMeetSend':break;
   default:assert.fail('Unexpected command');
  }
  const lane=m.route===-1?(bound[i]-source(j))/100:m.route;
  if(m.route===-1)assert(lane===0||dual&&lane===1);
  else assert(armed[i]);
  const data=Buffer.from(m.data,'base64url'),kind=data[4];
  assert(data.length>=33&&data.length<=1200);
  assert.equal(data.subarray(0,4).toString(),'FRU2');
  assert(!data.includes(Buffer.from('private message'))&&!data.includes(Buffer.from('friends-v1')));
  sent[i]++;
  if(mode==='late'&&m.route!==-1){
   if(i===1)return;
   if(m.route===0){assert.equal(sent[0],1,'an old route was retried early');return;}
   assert(recovered);opened=true;
  }
  if(mode==='blocked')assert.fail('excluded VPN must not send');
  if(nat&&m.route!==-1){
   if(i===0)return; // no answer at the advertised phone port
   if(!sent[0])return; // PC filter has not opened yet
  }
  if(mode==='both'&&!armed[j])return; // simulated filter, only works once both initiate
  if(mode==='loss'&&[0,1,2,3,4].includes(kind)&&!dropped.has(kind)){dropped.add(kind);return;}
  const bad=Buffer.from(data);bad[bad.length-1]^=1;
  if(mode==='dual'&&kind===2&&data.length===50&&!dropped.has('choice')){
   dropped.add('choice');return; // lose the first reply to the winning path
  }
  const e={mode:nat?'M':'L',family:lane?'IPv6':'IPv4',from:source(i)+100*lane,data:m.data};
  setTimeout(()=>{
   emit(j,'meetData',{...e,from:4000,data:bad.toString('base64url')});
   emit(j,'meetData',e);
   if(mode==='loss')emit(j,'meetData',e);
  },mode==='loss'?Math.floor(Math.random()*17):mode==='dual'&&i!==lane?42:1);
 };
 const state=i=>sides[i].api.state();
 try{
  sides.push(await client('windows',m=>handle(0,m),{network:'ethernet',addresses:[]},mode==='late'?{clock:FrozenClock}:hybrid));
  sides.push(await client('android',m=>handle(1,m),mode==='blocked'?{...vpn,vpnV4:true}:mode==='internet'?{...wifi,meetInternet:true}:nat?{network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:false}:wifi,hybrid));
  const [a,b]=sides;
  a.api.meet();
  await until(()=>state(0).phase==='ticket','first invitation');
  codes[0]=state(0).ticket;
  assert.match(codes[0],/^FRU2\|/);
  a.api.join(codes[0]);await delay(10);
  assert(!state(0).meetPaired);
  b.api.join(codes[0].replace(/\|[0-9]{10}\|/,'|1000000000|'));
  assert.equal(state(1).phase,'setup');
  b.api.join(codes[0].replace('39000','81'));
  assert.equal(state(1).phase,'setup');
  b.event('scan',{ticket:codes[0]});
  await until(()=>state(1).meetPaired,'scanned');
  codes[1]=state(1).ticket;
  if(dual)a.api.join(codes[1]);
  if(mode==='late'){
   await until(()=>sent[0]>0,'first Windows attempt');
   assert.equal(sent[0],1);
   recovered=true;
   a.event('meetRoute',{route:0,ok:true}); // no reset of other routes or duplicate events
   a.event('meetRoute',{route:1,ok:true});
   a.event('meetRoute',{route:1,ok:true});
  }
  if(mode==='both'||nat){
   await delay(280);
   assert(sent[1]>0&&sent[0]===0);
   a.api.join(codes[1]);
  }
  if(mode==='blocked'){
   await delay(300);
   assert.deepEqual(sent,[0,0]);assert(!confirmed.some(Boolean));
   assert.match(b.api.report().note,/VPN/);
   b.event('meetClosed',{reason:'changed'});
   assert.equal(state(1).phase,'closed');
   b.event('meetReady',{list:offer[1]});assert.equal(state(1).phase,'closed');
   return;
  }
  await until(()=>sides.every(c=>c.api.state().phase==='confirm'),'mutual proof');
  assert(state(0).code===state(1).code&&state(0).code.length===6);
  assert(!a.api.send(packet));assert(!b.api.send(packet));assert(!confirmed.some(Boolean));
  a.api.approve();await delay(80);
  assert(sides.every(c=>c.remembered.length===0));
  b.api.approve();
  await until(()=>sides.every(c=>c.api.state().phase==='online'),'consent');
  assert.deepEqual(confirmed,[1,1]);
  if(mode==='hybrid'){
   assert.equal(pending.length,2);
   for(const {closed,opts} of pending){
    assert(closed&&!opts.allowed());
    opts.ready({route:'stale'});opts.lost();
   }
   for(const c of sides)assert(!c.api.state().webRTC&&c.api.state().phase==='online');
  }
  if(nat)assert.deepEqual(bound,[53127,406]);
  if(mode==='dual'){
   assert.equal(bound[0]-1,bound[1]);
   assert(dropped.has('choice'));
  }
  for(const c of sides){
   assert.equal(c.api.checkUpdate(),false);
   assert.equal(c.remembered.length,1);
   const report=JSON.stringify(c.api.report());
   for(const code of codes)for(const field of code.split('|').filter(Boolean))assert(!report.includes(field));
  }
  const large={op:'chat',body:{text:'private message '+'abc'.repeat(7900)}};
  assert(a.api.send(large));assert(a.api.send(packet));assert(b.api.send(packet));
  await until(()=>a.received.length===1&&b.received.length===2,'ordered delivery');
  await delay(80);
  assert.deepEqual(b.received.map(r=>r.packet),[large,packet]);
  assert.deepEqual(a.received.map(r=>r.packet),[packet]);
  if(mode==='loss')assert.equal(dropped.size,5);
  a.api.close();
  await until(()=>b.closed.length===1,'explicit end');
 }finally{for(const s of sides)s.api.close();}
}
if(require.main===module)(async()=>{
 for(const mode of ['single','hybrid','both','dual','late','nat','internet','outbound','blocked','loss']){
  await exercise(mode);
  console.log('PASS direct UDP '+mode+' (profile, approval, ordered data, privacy and shutdown)');
 }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={client,until};
