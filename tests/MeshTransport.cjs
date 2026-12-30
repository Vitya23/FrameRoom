'use strict';
// End-to-end JS transport only. Native open/close events and the byte pipe
// are synthetic. No sockets, user profiles, browser, microphone or camera.
const assert=require('node:assert/strict');
const {webcrypto,randomBytes,createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {setTimeout:delay}=require('node:timers/promises');

const scripts=['profile-backup.js','profile.js','mesh-routes.js','connect.js'].map(file=>
 new vm.Script(readFileSync(path.join(__dirname,'../app/stream',file),'utf8'),{filename:file}));
const secret=()=>randomBytes(32).toString('hex');
const wifi={network:'wifi',mobileState:'other'};
const vpn={network:'vpn',mobileState:'vpn',vpnV4:false,vpnV6:true};
const lan='192.168.23.10',public6='2001:db8::12';
const packet={op:'chat',body:{op:'ack',tag:'a'.repeat(32)}};
const encode=m=>Buffer.from(JSON.stringify(m)).toString('base64url');

async function until(check,label){
 const limit=Date.now()+4000;
 while(!check()){
  if(Date.now()>limit)throw Error('Timed out waiting for '+label);
  await delay(3);
 }
}

async function client(platform,meshOnly=true,advanced=false){
 const commands=[],remembered=[],received=[],closed=[],trace=[],hooks={};
 const bridge={postMessage:raw=>commands.push(JSON.parse(raw))};
 const events={addEventListener(){},removeEventListener(){}};
 const ctx=vm.createContext({frameRoomMeshOnly:meshOnly,crypto:webcrypto,TextEncoder,TextDecoder,atob,btoa,performance,
  setTimeout,clearTimeout,...events,document:{...events,hidden:false},
  // Drive the handshake explicitly without interleaving heartbeat packets.
  setInterval(fn){hooks.tick=fn;},clearInterval(){},FrameConnectUI:()=>({destroy(){}}),
  ...platform==='windows'?{chrome:{webview:bridge}}:{MeshAndroid:bridge}
 });
 ctx.window=ctx;
 for(const script of scripts)script.runInContext(ctx);
 const {EC,digest,to64,archives}=ctx.createFrameProfiles();
 const keys=await webcrypto.subtle.generateKey(EC,false,['sign','verify']);
 const raw=await webcrypto.subtle.exportKey('raw',keys.publicKey);
 const identity={id:await digest(raw),pub:to64(raw),key:keys.privateKey};
 const api=ctx.FrameConnect.open({platform,identity,name:platform,face:3,
  verifier:archives.verifier,allowed:id=>id!==identity.id,
  remember:async peer=>{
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
 const side={api,trace,hooks,
  fakeAudio(){
   ctx.FrameConnectAudio=({send})=>{
    hooks.frame=send;
    return {async start(){},mute(){},volume(){},enable(){},stop(){},play:bytes=>bytes==='pcm'};
   };
  },
  later(ms){ctx.Date=class extends Date{static now(){return Date.now()+ms;}};},
  async tickAfter(ms){
   // The main TLS heartbeat remains healthy while all UDP packets time out.
   ctx.Date=class extends Date{static now(){return Date.now()+ms-250;}};
   side.event('data',{data:encode({t:'pong',id:'123456789abc'})});
   await delay(2);
   ctx.Date=class extends Date{static now(){return Date.now()+ms;}};
   try{hooks.tick();}finally{ctx.Date=Date;}
  },id:identity.id,remembered,received,closed,commands,sid:'',
  event(type,fields={}){ctx.FrameConnectEvent({type,sid:side.sid,epoch:side.epoch,...fields});},
  async take(op){
   await until(()=>commands.length,platform+' '+op);
   const item=commands.shift();
   assert.equal(item.op,op,platform+' command order');
   if(op==='roomListen'||op==='roomJoin')side.sid=item.sid;
   else if(op!=='roomInit')assert.equal(item.sid,side.sid);
   if(side.epoch&&['roomSend','roomRotate','roomConfirm','roomDrop'].includes(op))
    assert.equal(item.epoch,side.epoch,'host command for the current Android socket only');
   return item;
  },
  async frame(type){
   const {data}=await side.take('roomSend');
   const message=JSON.parse(Buffer.from(data,'base64url'));
   assert.equal(message.t,type,platform+' frame order');
   return message;
  },
  async deliver(target,type){
   const message=await side.frame(type);
   target.event('data',{data:encode(message)});
   return message;
  }
 };
 await side.take('roomInit');
 side.event('init',platform==='android'?{...wifi,pathVersion:advanced?1:0}:{pathVersion:advanced?1:0,network:'ethernet',addresses:[
  {ip:lan,kind:'lan',network:'ethernet',family:'ipv4',preferred:true},
  {ip:public6,kind:'public',network:'ethernet',family:'ipv6',mobile:true}
 ]});
 return side;
}

async function pair(updateCapable=true,advanced=false,peerAdvanced=false){
 const [pc,phone]=await Promise.all([client('windows',updateCapable,advanced),client('android',true,peerAdvanced)]);
 const pin=secret(),original=secret();
 const ticket=['FRC1',pin,original,'LV,'+lan+',45432;MV,'+public6+',45433'].join('|');
 const both=()=>[pc,phone];
 async function phase(want){
  await until(()=>both().every(c=>c.api.state().phase===want),'both '+want);
 }
 function blocked(){
  assert.equal(phone.api.checkUpdate(),false,'no update before mutual admission');
  for(const c of both())assert.equal(c.api.send(packet),false);
 }
 async function start(){
  pc.api.listen();
  assert.deepEqual((await pc.take('roomListen')).ips,[lan,public6]);
  pc.event('ticket',{ticket});
  phone.api.scan();
  await phone.take('roomScan');
  phone.event('scan',{ticket:pc.api.state().ticket});
  const join=await phone.take('roomJoin');
  assert.equal(join.ticket,['FRM1',lan,'45432',pin,original].join('|'));
  blocked();
 }
 async function prove(mode,bad=false){
  pc.event('open',{mode,family:mode==='L'?'IPv4':'IPv6'});
  phone.event('open',{vpnBound:mode==='V',cellularBound:mode==='M'});
  blocked();
  const hello=await pc.deliver(phone,'hello');
  assert.equal(hello.apk===1,updateCapable,'announce APK support only for eligible desktops');
  await phone.deliver(pc,'hello');
  const proof=await phone.frame('proof');
  if(bad)proof.signature='A'.repeat(86);
  pc.event('data',{data:encode(proof)});
  await pc.deliver(phone,'proof');
  return hello.n;
 }
 async function approve(){
  await phase('confirm');
  const code=pc.api.state().code;
  assert.match(code,/^[0-9]{6}$/);
  assert.equal(phone.api.state().code,code);
  blocked();
  phone.api.approve();
  await phone.deliver(pc,'approve');
  blocked();
  for(const c of both()){
   assert.equal(c.commands.length,0);
   assert.deepEqual(c.remembered,[]);
  }
  pc.api.approve();
  await pc.deliver(phone,'approve');
  const {token}=await pc.take('roomRotate');
  assert.match(token,/^[a-f0-9]{64}$/);
  assert.notEqual(token,original);
  pc.event('rotated');
  assert.equal((await pc.deliver(phone,'ready')).token,token);
  blocked();
  await phone.deliver(pc,'readyAck');
  return token;
 }
 async function confirm(){
  const token=await approve();
  await pc.deliver(phone,'resume');
  await phase('online');
  assert.deepEqual(pc.remembered,[phone.id]);
  assert.deepEqual(phone.remembered,[pc.id]);
  return token;
 }
 async function switchToVpn(token){
  const stale=phone.sid;
  phone.event('network',vpn);
  await phone.take('roomClose');
  pc.event('lost',{reason:'closed'});
  await phase('reconnecting');
  blocked();
  const join=await phone.take('roomJoin');
  assert.notEqual(join.sid,stale);
  assert.equal(join.ticket,['FRM3',public6,'45433',pin,token].join('|'));
  // A late callback for the old network cannot cancel the new attempt.
  phone.event('closed',{sid:stale,reason:'invalid'});
  assert.equal(phone.api.state().phase,'reconnecting');
 }
 return {pc,phone,start,prove,approve,confirm,switchToVpn,phase,blocked,
  close(){for(const c of both())c.api.close();}
 };
}

async function audioStats(){
 const s=await pair(),{phone,pc}=s;
 try{
  pc.fakeAudio();phone.fakeAudio();
  await s.start();await s.prove('L');await s.confirm();
  const call=async()=>{
   await phone.api.call();
   const {id}=await phone.deliver(pc,'invite');
   await until(()=>pc.api.state().call==='incoming','Mesh ring');
   assert.equal(pc.api.audioStats(id),null);
   await pc.api.accept();
   await pc.deliver(phone,'answer');
   await pc.deliver(phone,'micState');
   await phone.deliver(pc,'micState');
   for(const side of [phone,pc]){
    assert.equal(side.api.audioStats('other'),null);
    assert.deepEqual(structuredClone(side.api.audioStats(id)),{sent:0,received:0,rttMs:null});
   }
   return id;
  };
  const id=await call();
  phone.hooks.frame('rejected');await phone.deliver(pc,'audio');
  phone.hooks.frame('pcm');await phone.deliver(pc,'audio');
  await until(()=>pc.api.audioStats(id).received===1,'accepted PCM');
  assert.deepEqual(structuredClone(pc.api.audioStats(id)),{sent:0,received:1,rttMs:null});
  assert.deepEqual(structuredClone(phone.api.audioStats(id)),{sent:2,received:0,rttMs:null});
  assert(!phone.commands.length&&!pc.commands.length,'reading counters sends nothing');
  phone.hooks.tick();await phone.deliver(pc,'ping');await pc.deliver(phone,'pong');
  await until(()=>phone.api.audioStats(id).rttMs>0,'recent control RTT');
  phone.later(11000);assert.equal(phone.api.audioStats(id).rttMs,null);
  phone.hooks.tick();await phone.deliver(pc,'ping');
  const late=await pc.frame('pong');
  phone.api.hangup();await phone.deliver(pc,'hangup');
  await until(()=>pc.api.state().call==='idle','Mesh ended');
  assert.equal(phone.api.audioStats(id),null);assert.equal(pc.api.audioStats(id),null);
  const next=await call();assert.notEqual(next,id);
  phone.event('data',{data:encode(late)});
  pc.hooks.tick();await pc.deliver(phone,'ping');await phone.deliver(pc,'pong');
  assert.equal(phone.api.audioStats(next).rttMs,null,'late pong from the previous call');
  assert.equal(phone.api.audioStats(id),null);assert.equal(pc.api.audioStats(id),null);
  assert.equal(phone.api.stats().sent,2,'link totals remain unchanged between calls');
 }finally{s.close();}
 console.log('PASS  Mesh call counters isolated, no stale control RTT, transport addresses, or additional commands');
}

// The same proof protocol also works when Android holds the invitation.
// The old wire role names describe the listener and the dialler, not the OS.
async function incomingPair(platform){
 const [host,guest]=await Promise.all([client('android'),client(platform)]);
 const both=[host,guest],pin=secret(),initial=secret();
 const invitation=['FRC1',pin,initial,'LV,'+lan+',45432'].join('|');
 const destination=token=>['FRM1',lan,'45432',pin,token].join('|');
 const phase=value=>until(()=>both.every(side=>side.api.state().phase===value),platform+' incoming '+value);
 function blocked(){
  for(const side of both){
   assert.equal(side.api.checkUpdate(),false);
   assert.equal(side.api.send(packet),false);
   assert.deepEqual(side.received,[]);
  }
 }
 async function start(){
  host.event('network',{...wifi,canListen:true,listenIssue:'lan'});
  host.api.listen();
  assert.deepEqual(host.commands,[],'no listening without an eligible address');
  host.event('network',{...wifi,canListen:true});
  if(platform==='windows')guest.event('init',{network:'ethernet',addresses:[],canJoin:true,dialVpn:false});
  else guest.event('network',{...wifi,canListen:true});
  host.api.listen();
  const request=await host.take('roomListen');
  assert.deepEqual(request,{op:'roomListen',sid:host.sid},'only native Android selects its listener addresses');
  host.event('ticket',{ticket:invitation});
  assert.equal(host.api.state().hosting,true);
  host.api.copyTicket();
  assert.deepEqual(await host.take('roomCopy'),{op:'roomCopy',sid:host.sid});
  if(platform==='android'){
   guest.api.scan();await guest.take('roomScan');
   guest.event('scan',{ticket:host.api.state().ticket});
  }else guest.api.join(host.api.state().ticket);
  assert.equal((await guest.take('roomJoin')).ticket,destination(initial));
  assert.equal(guest.api.state().hosting,false);
  blocked();
 }
 async function open(epoch){
  host.epoch=epoch;
  host.event('open',{mode:'L',family:'IPv4'});
  guest.event('open',platform==='windows'?{mode:'L',family:'IPv4'}:{});
  const listener=await host.frame('hello'),dialler=await guest.frame('hello');
  assert.equal(listener.role,'pc');assert.equal(dialler.role,'phone');
  for(const hello of [listener,dialler])assert(!('apk' in hello));
  return {listener,dialler};
 }
 async function prove(epoch){
  const {listener,dialler}=await open(epoch);
  host.event('data',{data:encode(dialler)});
  guest.event('data',{data:encode(listener)});
  const proofs=await Promise.all([host.deliver(guest,'proof'),guest.deliver(host,'proof')]);
  for(const proof of proofs)assert.match(proof.signature,/^[\w-]{86}$/);
  return [listener.n,dialler.n];
 }
 async function resume(){
  const confirmed=await host.take('roomConfirm');
  assert.deepEqual(confirmed,{op:'roomConfirm',sid:host.sid,epoch:host.epoch});
  assert.deepEqual(host.remembered,[guest.id],'contact saved before native confirmation');
  await host.deliver(guest,'resume');
  await phase('online');
  assert.deepEqual(guest.remembered,[host.id]);
  for(const side of both){
   assert.equal(side.api.state().apkSupported,false);
   assert.equal(side.api.checkUpdate(),false);
   assert.deepEqual(side.commands,[]);
  }
 }
 return {host,guest,both,phase,start,blocked,open,prove,resume,destination,initial,
  close(){for(const side of both)side.api.close();}
 };
}

async function incoming(platform){
 const p=await incomingPair(platform),{host,guest,both}=p;
 const stalePacket={t:'friend',packet:{op:'stale'}};
 async function exchange(n){
  // A synthetic APK read/part must not reach a native update operation.
  // Ordered friend packets act as barriers for both inbound queues.
  for(const side of both){
   side.event('data',{data:encode({t:'apk',op:'read',id:'a'.repeat(24),version:6,offset:0})});
   side.event('data',{data:encode({t:'apk',op:'part',id:'b'.repeat(24),status:'current',offset:0})});
   assert.equal(side.api.send(packet),true);
  }
  await host.deliver(guest,'friend');await guest.deliver(host,'friend');
  await until(()=>both.every(side=>side.received.length>=n),'two-way friend data');
  for(const [side,remote] of [[host,guest],[guest,host]]){
   assert.deepEqual(side.received,Array.from({length:n},()=>({id:remote.id,packet})));
   assert.deepEqual(side.commands,[]);
   assert.equal(side.api.state().phase,'online');
   assert.equal(side.api.checkUpdate(),false);
   assert.deepEqual(side.closed,[]);
  }
 }
 try{
  await p.start();
  const before=await p.prove(1);
  await p.phase('confirm');
  assert.match(host.api.state().code,/^\d{6}$/);
  assert.equal(host.api.state().code,guest.api.state().code);
  host.api.approve();
  await host.deliver(guest,'approve');
  p.blocked();
  assert.deepEqual(host.commands,[]);
  guest.api.approve();
  await guest.deliver(host,'approve');
  const {token}=await host.take('roomRotate');
  assert.match(token,/^[a-f0-9]{64}$/);assert.notEqual(token,p.initial);
  for(const epoch of [undefined,0,2]){
   host.event('rotated',{epoch});
   host.event('lost',{epoch,reason:'closed'});
   host.event('data',{epoch,data:encode(stalePacket)});
  }
  assert.deepEqual(host.commands,[]);
  host.event('rotated');
  assert.equal((await host.deliver(guest,'ready')).token,token);
  p.blocked();
  await guest.deliver(host,'readyAck');
  await p.resume();
  await exchange(1);
  const oldSid=guest.sid;
  guest.event('closed',{reason:'changed'});
  host.event('lost',{reason:'closed'});
  await guest.take('roomClose');
  await p.phase('reconnecting');
  for(const side of both)assert.equal(side.api.send(packet),false);
  const join=await guest.take('roomJoin');
  assert.equal(join.ticket,p.destination(token),'reconnect must use the rotated token');
  assert.notEqual(join.sid,oldSid);
  guest.event('closed',{sid:oldSid,reason:'invalid'});
  const after=await p.prove(2);
  assert.notEqual(before[0],after[0]);assert.notEqual(before[1],after[1]);
  await p.resume();
  // Even a duplicate native open cannot replace an established session.
  for(const epoch of [1,2])host.event('open',{epoch,mode:'L',family:'IPv4'});
  host.event('lost',{epoch:1,reason:'closed'});
  host.event('rotated',{epoch:1});
  host.event('data',{epoch:1,data:encode(stalePacket)});
  await exchange(2);
  for(const side of both){
   assert.equal(side.api.stats().restores,1);
   const report=JSON.stringify(side.api.diagnostics());
   for(const value of [token,p.initial,lan])assert(!report.includes(value));
  }
 }finally{p.close();}
}

async function rejectIncoming(platform,tamperProof){
 const p=await incomingPair(platform),{host,guest,both}=p;
 try{
  await p.start();
  const {listener,dialler}=await p.open(1);
  if(tamperProof){
   host.event('data',{data:encode(dialler)});
   guest.event('data',{data:encode(listener)});
   const proof=await guest.frame('proof');
   await host.frame('proof');
   host.event('data',{data:encode({...proof,signature:'A'.repeat(86)})});
  }else{
   host.event('data',{data:encode({...dialler,role:listener.role,apk:1})});
   guest.event('data',{data:encode({...listener,role:dialler.role,apk:1})});
  }
  const rejected=tamperProof?[host]:both;
  await until(()=>rejected.every(side=>side.api.state().phase==='closed'),'reject forged role or signature');
  for(const side of rejected){
   await side.take('roomClose');
   assert.deepEqual(side.commands,[]);
   assert.deepEqual(side.remembered,[]);
  }
  p.blocked();
 }finally{p.close();}
}

async function trusted(){
 const p=await pair(),{pc,phone}=p;
 try{
  await p.start();
  const nonce=await p.prove('L');
  const token=await p.confirm();
  assert.equal(phone.api.send(packet),true);
  await phone.deliver(pc,'friend');
  await until(()=>pc.received.length,'first packet');
  assert.deepEqual(pc.received,[{id:phone.id,packet}]);

  await p.switchToVpn(token);
  assert.notEqual(await p.prove('V'),nonce);
  await pc.deliver(phone,'resume');
  await p.phase('online');
  for(const c of [pc,phone]){
   assert.equal(c.remembered.length,1);
   assert.equal(c.api.stats().restores,1);
   assert.match(c.api.state().route,/VPN.*IPv6/);
   assert.deepEqual(c.closed,[]);
  }
  assert.equal(pc.api.send(packet),true);
  await pc.deliver(phone,'friend');
  await until(()=>phone.received.length,'packet after reconnect');
  assert.deepEqual(phone.received,[{id:pc.id,packet}]);
 }finally{p.close();}
}

// A desktop save may be slow or fail. Do not release the phone until the
// contact is durable. onState(online) can synchronously send the first packet.
async function firstSave(fail){
 const p=await pair(),{pc,phone}=p;
 let release,firstSend;
 const gate=new Promise(resolve=>{release=resolve;});
 pc.hooks.beforeSave=async()=>{
  await gate;
  if(fail)throw Error('Synthetic storage failure');
 };
 pc.hooks.firstOnline=()=>{firstSend=pc.api.send(packet);};
 try{
  await p.start();
  await p.prove('L');
  await p.approve();
  await until(()=>pc.trace.length,'desktop save started');
  assert.deepEqual(pc.trace,['saving']);
  assert.deepEqual(phone.trace,[]);
  assert.deepEqual(pc.commands,[],'no resume while desktop save is pending');
  p.blocked();
  release();
  if(fail){
   await until(()=>pc.api.state().phase==='closed','desktop save failure');
   assert.ok(pc.api.state().error);
   await pc.take('roomClose');
   assert.deepEqual(pc.commands,[]);
   assert.deepEqual(pc.trace,['saving']);
   assert.deepEqual(phone.trace,[]);
   assert.deepEqual(pc.remembered,[]);
   assert.deepEqual(phone.remembered,[]);
   assert.equal(firstSend,undefined);
   p.blocked();
   return;
  }
  await pc.deliver(phone,'resume');
  await pc.deliver(phone,'friend');
  await until(()=>phone.received.length,'first packet from desktop online callback');
  assert.equal(firstSend,true);
  assert.deepEqual(pc.trace,['saving','saved','online']);
  assert.deepEqual(phone.trace,['saving','saved','online','packet']);
  assert.deepEqual(phone.received,[{id:pc.id,packet}]);
 }finally{release();p.close();}
}

async function networkCycle(){
 const p=await pair(),{pc,phone}=p;
 try{
  await p.start();
  const nonces=new Set([await p.prove('L')]);
  const token=await p.confirm();
  const cellular={network:'mobile',mobileState:'ready',mobileV4:false,mobileV6:true};
  // Native Android closes the obsolete handle before reporting the new one.
  // A change of handle may also have the same network and family labels.
  for(const [mode,snapshot] of [['M',cellular],['V',vpn],['V',vpn],['L',wifi]]){
   const old=phone.sid;
   phone.event('closed',{reason:'changed'});
   phone.event('network',snapshot);
   pc.event('lost',{reason:'closed'});
   await phone.take('roomClose');
   await p.phase('reconnecting');
   p.blocked();
   const cmd=await phone.take('roomJoin');
   assert.notEqual(cmd.sid,old);
   assert.equal(cmd.ticket.split('|')[0],({M:'FRM2',V:'FRM3',L:'FRM1'})[mode]);
   assert.equal(cmd.ticket.split('|')[4],token);
   phone.event('open',{sid:old});
   nonces.add(await p.prove(mode));
   await pc.deliver(phone,'resume');
   await p.phase('online');
   assert.equal(phone.api.send(packet),true);
   await phone.deliver(pc,'friend');
   await until(()=>pc.received.length===nonces.size-1,'packet after route change');
  }
  assert.equal(nonces.size,5);
  for(const side of [pc,phone]){
   assert.equal(side.api.stats().restores,4);
   assert.equal(side.remembered.length,1);
   assert.equal(side.api.diagnostics().filter(e=>e.stage==='online').length,5);
   assert.match(side.api.state().route,/Локальная сеть.*IPv4/);
  }
 }finally{p.close();}
}

async function rejectedReconnection(){
 const p=await pair(),{pc,phone}=p;
 try{
  await p.start();
  await p.prove('L');
  const token=await p.confirm();
  await p.switchToVpn(token);
  await p.prove('V',true);
  await until(()=>pc.closed.length,'invalid proof rejected on resume');
  assert.ok(pc.closed[0]);
  assert.equal(phone.api.state().phase,'reconnecting');
  p.blocked();
  for(const c of [pc,phone]){
   assert.equal(c.remembered.length,1);
   assert.deepEqual(c.received,[]);
  }
 }finally{p.close();}
}

async function rejected(earlyPacket){
 const p=await pair(),{pc,phone}=p;
 try{
  await p.start();
  await p.prove('L',!earlyPacket);
  if(earlyPacket){
   await p.phase('confirm');
   pc.event('data',{data:encode({t:'friend',packet})});
  }
  await until(()=>pc.api.state().phase==='closed','invalid session rejected');
  assert.ok(pc.api.state().error);
  p.blocked();
  for(const c of [pc,phone]){
   assert.deepEqual(c.remembered,[]);
   assert.deepEqual(c.received,[]);
   assert.equal(c.api.stats().paths.length,0);
  }
 }finally{p.close();}
}

// No real APK or Android installation here. Drive the private native callbacks
// by hand and require a distinct read request for every block, including the tail.
async function beginUpdate(phone){
 assert.equal(phone.api.checkUpdate(),true);
 const {id}=await phone.take('roomApkStart');
 assert.match(id,/^[0-9a-f]{24}$/);
 assert.equal(phone.api.checkUpdate(),false,'one update at a time');
 assert.deepEqual(phone.commands,[],'do not send a request until native has authorised it');
 return id;
}
async function askBlock(pc,phone,id,offset){
 const query={id,offset,version:5};
 phone.event('apkNext',query);
 const frame=await phone.deliver(pc,'apk');
 assert.deepEqual(frame,{t:'apk',op:'read',...query});
 assert.deepEqual(await pc.take('roomApk'),{op:'roomApk',sid:pc.sid,...query});
}
async function returnBlock(pc,phone,part){
 pc.event('apkPart',part);
 const frame=await pc.deliver(phone,'apk');
 assert.deepEqual(frame,{t:'apk',op:'part',...part});
 assert.deepEqual(await phone.take('roomApkPart'),{op:'roomApkPart',sid:phone.sid,...part});
 assert.deepEqual(phone.commands,[],'only a native acknowledgement may advance the transfer');
 return frame;
}
async function updateTransfer(){
 const p=await pair(),{pc,phone}=p;
 try{
  assert.equal(phone.api.checkUpdate(),false);
  await p.start();
  await p.prove('L');
  await p.confirm();
  const payload=randomBytes(2*12288+29);
  const info={status:'data',version:6,size:payload.length,hash:createHash('sha256').update(payload).digest('hex')};
  const id=await beginUpdate(phone);
  const received=[];
  let last;
  for(let offset=0;offset<payload.length;offset+=12288){
   await askBlock(pc,phone,id,offset);
   const data=payload.subarray(offset,offset+12288).toString('base64');
   last=await returnBlock(pc,phone,{id,offset,...info,data});
   received.push(Buffer.from(last.data,'base64'));
  }
  assert.deepEqual(Buffer.concat(received),payload);
  phone.event('apkDone',{id,status:'cancelled'});
  assert.deepEqual(phone.commands,[]);

  // A late part cannot start an installation or interfere with ordinary chat.
  phone.event('data',{data:encode(last)});
  phone.event('apkNext',{id,offset:0,version:5});
  assert.equal(pc.api.send(packet),true);
  await pc.deliver(phone,'friend');
  await until(()=>phone.received.length,'chat after unsolicited part');
  assert.deepEqual(phone.received,[{id:pc.id,packet}]);
  assert.deepEqual(phone.commands,[]);
  assert.deepEqual(pc.received,[]);
  for(const side of [pc,phone]){
   const log=JSON.stringify(side.api.diagnostics());
   for(const secret of [id,info.hash,last.data])assert(!log.includes(secret));
  }

  const next=await beginUpdate(phone);
  assert.notEqual(next,id);
  await askBlock(pc,phone,next,0);
  // Valid transfer, wrong request or offset: ignore it, then accept the
  // matching current-version result without leaking either unsolicited part.
  phone.event('data',{data:encode({...last,id:next})});
  phone.event('data',{data:encode({...last,offset:0})});
  await returnBlock(pc,phone,{id:next,offset:0,status:'current'});
  phone.event('apkDone',{id:next,status:'current'});
  assert.deepEqual(phone.commands,[]);

  // Untrusted packet bytes cannot pass through under an oversized, malformed,
  // or incomplete file description. Only a bounded error reaches Android.
  const base={t:'apk',op:'part',offset:0,...info,size:1,data:'AA=='};
  for(const invalid of [{size:16*1024*1024+1},{size:12288},{data:'@!=='},{hash:'x'.repeat(64)},{version:0}]){
   const attempt=await beginUpdate(phone);
   phone.event('apkNext',{id:attempt,offset:0,version:5});
   await phone.frame('apk');
   phone.event('data',{data:encode({...base,...invalid,id:attempt})});
   assert.deepEqual(await phone.take('roomApkPart'),
    {op:'roomApkPart',sid:phone.sid,id:attempt,offset:0,status:'invalid'});
   phone.event('apkDone',{id:attempt,status:'invalid'});
  }
  assert.deepEqual(phone.commands,[]);
  assert.equal(phone.api.state().phase,'online');
 }finally{p.close();}
}

async function updateInterrupted(){
 const p=await pair(),{pc,phone}=p;
 try{
  await p.start();
  await p.prove('L');
  const token=await p.confirm();
  const callId='1'.repeat(32);
  phone.event('data',{data:encode({t:'invite',id:callId})});
  await until(()=>phone.api.state().call==='incoming','synthetic incoming call');
  assert.equal(phone.api.checkUpdate(),false,'protect the call');
  phone.event('data',{data:encode({t:'hangup',id:callId})});
  await until(()=>phone.api.state().call==='idle','end of synthetic call');
  const id=await beginUpdate(phone);
  await askBlock(pc,phone,id,0);
  const old=phone.sid;
  phone.event('network',vpn);
  assert.deepEqual(await phone.take('roomApkCancel'),{op:'roomApkCancel',sid:old,id});
  await phone.take('roomClose');
  pc.event('lost',{reason:'closed'});
  await p.phase('reconnecting');
  assert.equal(phone.api.checkUpdate(),false);
  const join=await phone.take('roomJoin');
  assert.notEqual(join.sid,old);
  assert.equal(join.ticket.split('|')[4],token);
  await p.prove('V');
  await pc.deliver(phone,'resume');
  await p.phase('online');
  // The PC's session ID is retained across net changes. Drop stale native
  // callbacks on both ends even if the old request still names a valid peer.
  pc.event('apkPart',{id,offset:0,status:'current'});
  phone.event('apkNext',{id,sid:old,offset:0,version:5});
  assert.equal(phone.api.send(packet),true);
  await phone.deliver(pc,'friend');
  await until(()=>pc.received.length,'chat after cancelled update');
  assert.deepEqual(pc.commands,[]);
  assert.deepEqual(phone.commands,[]);
 }finally{p.close();}
}

async function noUpdateAccess(){
 const p=await pair(false),{phone}=p;
 try{
  await p.start();
  await p.prove('L');
  await p.confirm();
  assert.equal(phone.api.checkUpdate(),false,'PC without the update capability');
  assert.deepEqual(phone.commands,[]);
 }finally{p.close();}
 const q=await pair();
 try{
  await q.start();
  await q.prove('L');
  await q.phase('confirm');
  const request={t:'apk',op:'read',id:'b'.repeat(24),offset:0,version:5};
  q.pc.event('data',{data:encode(request)});
  // Wait for the packet queue to drain even if the PC just ignored the read.
  q.pc.event('data',{data:encode({t:'ping',id:'c'.repeat(12)})});
  await until(()=>q.pc.commands.length,'pre-approval message handling');
  assert(!q.pc.commands.some(c=>c.op==='roomApk'));
  assert.deepEqual(q.pc.remembered,[]);
 }finally{q.close();}
}


// Both native endpoints are simulated. The signed handshake, key derivation,
// encrypted UDP packets and bidirectional return-stream proof are real.
async function enhanced(badProof=false,legacy=false,nat='remap'){
 let dropped=0;
 const drops=[[],[]];
 const s=await pair(true,true,!legacy),sides=[s.pc,s.phone];
 const paths=[],seenPort=[0,0],confirmed=[0,0],promotions=[0,0],wire=[],proofs=[];
 const relay=(i,type,props={})=>sides[i].event(type,{path:paths[i],...props});
 const move=(item,i)=>{
  const j=1-i,other=sides[j];
  if(item.op==='roomSend'){other.event('data',{data:item.data});return;}
  if(item.op==='roomClose'||item.op==='roomPathStop'||item.op==='roomDrop')return;
  assert.equal(item.path,paths[i]);
  if(item.op==='roomPathDrop'){
   assert(['udp','reverse'].includes(item.kind));
   assert(!drops[i].includes(item.kind));drops[i].push(item.kind);
   relay(i,'pathDown',{kind:item.kind,reason:'closed'});
   return;
  }
  if(item.op==='roomPathPeer'){
   assert(!('ip' in item));assert(!('address' in item));
   if(item.kind==='reverse'){
    assert.equal(i,0);
    assert.equal(item.port,39011);
    relay(1,'pathOpen');relay(0,'pathOpen');
   }else assert.equal(item.port,39000+j);
   return;
  }
  if(item.op==='roomPathConfirm'){confirmed[i]++;return;}
  if(item.op==='roomPathPort'){
   assert.equal(item.port,49000+j,'only the authenticated observed port can replace the candidate');
   seenPort[i]++;return;
  }
  if(item.op==='roomPathUdp'){
   const frame=Buffer.from(item.data,'base64url');
   assert.equal(frame.length,44);assert.equal(frame.subarray(0,4).toString(),'FRU1');
   assert([1,2].includes(frame[5]));assert(!wire.includes(item.data));wire.push(item.data);
   if(nat==='blocked'||(nat==='single'&&((!i&&!seenPort[i])||(i&&dropped<2)))){
    dropped++;return;
   }
   const broken=Buffer.from(frame);broken[broken.length-1]^=1;
   const high=Buffer.from(frame);high.writeUInt32BE(0xffffffff,8);
   for(const b of [broken,high])relay(j,'pathData',{port:49996,data:b.toString('base64url')});
   relay(j,'pathData',{port:nat==='single'&&i===0?39000:49000+i,data:item.data});
   relay(j,'pathData',{port:49997,data:item.data}); // same valid bytes replayed from another port
   return;
  }
  assert.equal(item.op,'roomPathSend');
  const m=JSON.parse(Buffer.from(item.data,'base64url'));
  if(m.op==='proof'){
   proofs.push(m.mac);
   if(badProof&&i===1)m.mac='A'.repeat(43);
  }
  if(m.op==='switch')promotions[i]++;
  relay(j,'pathPacket',{data:encode(m)});
 };
 const drain=async(goal,label)=>{
  const end=Date.now()+4000;
  for(;;){
   for(let i=0;i<2;i++){
    const item=sides[i].commands.shift();
    if(item)move(item,i);
   }
   if(goal()&&sides.every(c=>c.commands.length===0))return;
   if(Date.now()>end)throw Error(label+' ('+sides.map(c=>[c.api.state().phase,c.api.state().udp,c.api.state().reverse]).join(';')+')');
   await delay(4);
  }
 };
 try{
  await s.start();await s.prove('L');
  // A forged early event cannot start either transport.
  s.phone.event('pathOpen',{path:secret().slice(0,32)});
  await s.confirm();
  if(legacy){
   assert(sides.every(x=>!x.commands.length&&x.api.state().udp==='off'&&x.api.state().reverse==='off'));
   return;
  }
  for(const c of sides){
   const start=await c.take('roomPathStart');
   assert.equal(start.allowLan,false);assert.match(start.path,/^[a-f0-9]{32}$/);
   paths.push(start.path);
  }
  assert.notEqual(paths[0],paths[1]);
  for(let i=0;i<2;i++){
   relay(i,'pathUdp',{port:39000+i});
   relay(i,'pathDown',{path:secret().slice(0,32),kind:'udp'});
  }
  const pin=secret(),token=secret();
  relay(1,'pathOffer',{port:39011,pin,token});
  if(nat==='blocked'){
   await drain(()=>dropped>=2&&sides.every(c=>c.api.state().reverse==='ready'),'both UDP ports blocked');
   for(const c of sides)assert(c.api.state().udp==='checking');
   await s.pc.tickAfter(17000);
   await drain(()=>sides.every(c=>c.api.state().udp==='unavailable'),'UDP probe timeout');
   assert.deepEqual(drops,[['udp'],['udp']]);
   assert(s.pc.api.send(packet));
   await drain(()=>s.phone.received.length===1,'TLS survives UDP timeout');
   return;
  }
  await drain(()=>sides.every(c=>c.api.state().udp==='ready')&&
   (badProof?s.pc.api.state().reverse==='unavailable':sides.every(c=>c.api.state().reverse==='ready')),'enhanced negotiation');
  assert.deepEqual(seenPort,nat==='single'?[1,0]:[1,1]);
  if(nat==='single')assert(dropped>=2);
  assert(wire.length>=4);
  assert(proofs.length===2&&proofs[0]!==proofs[1]);
  const diagnostics=sides.map(c=>JSON.stringify(c.api.report())).join('');
  for(const item of [...paths,pin,token,...proofs,...wire,lan,'39011','49001'])assert(!diagnostics.includes(item));
  if(badProof){
   assert.equal(confirmed[0],0);
   assert(s.pc.api.send(packet));
   await drain(()=>s.phone.received.length===1,'healthy primary after reverse authentication failure');
   return;
  }
  assert.deepEqual(confirmed,[1,1]);
  relay(0,'pathDown',{kind:'udp',reason:'io'});
  assert.equal(s.pc.api.state().udp,'lost');
  await drain(()=>sides.every(c=>c.api.state().udp==='lost'),'one-sided UDP failure');
  assert.deepEqual(drops,[['udp'],['udp']]);
  s.pc.event('lost',{reason:'closed'});
  await drain(()=>sides.every(c=>c.api.state().reverse==='active'),'promote once');
  assert.deepEqual(promotions,[1,1]);
  assert.equal(s.phone.api.checkUpdate(),false);
  for(const c of sides){assert.equal(c.api.state().phase,'online');assert(c.api.send(packet));}
  await drain(()=>sides.every(c=>c.received.length===1),'one receipt per side');
  s.phone.event('closed',{reason:'io'});
  s.pc.event('data',{data:encode({t:'bye'})});
  for(const c of sides){
   assert.equal(c.received.length,1);
   assert.equal(c.remembered.length,1);
   assert.equal(c.api.state().phase,'online');
   assert.equal(c.api.stats().restores,1);
  }
  relay(0,'pathDown',{kind:'reverse',reason:'closed'});
  relay(1,'pathDown',{kind:'reverse',reason:'closed'});
  await s.phase('reconnecting');
  for(const c of sides)assert(c.commands.some(m=>m.op==='roomPathStop'));
 }finally{s.close();}
}

(async()=>{
 await audioStats();
 await enhanced(false,true);
 await enhanced(true);
 await enhanced();
 await enhanced(false,false,'single');
 await enhanced(false,false,'blocked');
 console.log('PASS  encrypted UDP, port remapping, tamper and replay rejection, reverse HMAC, promotion, one chat, rollback, legacy');
 await firstSave(true);
 await firstSave(false);
 await trusted();
 await networkCycle();
 await rejectedReconnection();
 await rejected(false);
 await rejected(true);
 await updateTransfer();
 await updateInterrupted();
 await noUpdateAccess();
 for(const platform of ['windows','android']){
  await incoming(platform);
  await rejectIncoming(platform,false);
  await rejectIncoming(platform,true);
  console.log('PASS  Android host + '+platform+' dialler, approval, rotation, epoch, reconnect, no APK or forged roles');
 }
 console.log('PASS  APK update approval, pull-only blocks, current version, stale callbacks, cancellation, older desktop, calls and chat');
 console.log('PASS  Mesh WebCrypto proof, both approvals, persistence barrier, rotation, Wi-Fi to cellular to VPN to Wi-Fi reauthentication, stale callbacks and rejected untrusted packets');
})().catch(e=>{console.error(e);process.exitCode=1;});
