'use strict';
// Run with FR_FULL_WEB pointing to the actual StageFull.ps1 output. Android's
// WebMessagePort, Firebase transport and Firestore are simulated. The WebView,
// both profiles, encrypted queues, relay policy, signatures and WebRTC are real.
const assert=require('node:assert/strict');
const {createHash,randomBytes,webcrypto:{subtle}}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {openClients}=require('./ClientHarness.cjs');
const {settings,direct,listIfNeeded}=require('./StudioRoutes.cjs');
const site=process.env.FR_FULL_WEB;
const random=()=>randomBytes(32).toString('hex');
const hash=x=>createHash('sha256').update(x).digest('hex');
const endpoint='https://frameroom.invalid';
const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
const click=(p,sel)=>q(p,sel).click();
const act=(p,a)=>click(p,'[data-do="'+a+'"]:visible');
const modal=(p,a)=>click(p,'#dialog[open] [data-do="'+a+'"]:visible');
async function verifyAudio(pages){
 const pending=new Set(pages);
 const until=Date.now()+28000;
 while(pending.size&&Date.now()<until){
  // A private call can reserve a second transceiver for a camera. Inspect
  // actual inbound media on both clients, including the negotiated transport.
  for(const p of pending)if(await p.evaluate(async()=>{
   for(const pc of fixture.pcs){
    if(pc.connectionState!=='connected')continue;
    const audio=await fixture.report(pc);
    if(!audio)continue;
    const transport=(await pc.getStats()).get(audio.transportId);
    if(transport?.dtlsState==='connected'&&transport.srtpCipher)return true;
   }
   return false;
  })===true)pending.delete(p);
  if(pending.size)await delay(200);
 }
 assert.equal(pending.size,0,'No active two-way Opus audio');
}
const wait=async(reason,fn,ms=11000)=>{
 const end=Date.now()+ms;
 while(!fn()&&Date.now()<end)await delay(60);
 assert(fn(),reason);
};

function guest({phone,endpoint,guided,profileOnly}){
 if(location.protocol==='about:')return;
 window.frameRoomFriends=window.frameRoomFullMedia=true;
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 const channel=new MessageChannel(),send=m=>channel.port1.postMessage(JSON.stringify(m));
 const recv=async raw=>{
  if(typeof raw!=='string'||raw[0]!=='{')return;
  const m=JSON.parse(raw);
  const reply=e=>setTimeout(()=>phone?send({sid:m.sid,...e}):FrameConnectEvent({sid:m.sid,...e}),5);
  switch(m.op){
   case 'roomInit':return reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
      meetVersion:profileOnly?0:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
   case 'roomMeetStart':if(m.resume)reply({type:'meetReady',list:''});return;
   case 'mediaRequest':return reply({type:'mediaReady',id:m.id,ok:true});
   case 'roomMic':return reply({type:'mic',ok:true});
   case 'requestAlerts':return reply({type:'alertsPermission',ok:true});
  }
  if(phone&&m.op==='quickResult'){window.quickResults?.push(m);return;}
  if(phone&&m.op?.startsWith('push')){
   if(guided&&m.op==='pushEnable'&&m.requestAlerts)send({type:'callCapabilities',allowed:true,calls:true,notifications:true,xiaomi:false});
   const result=await nativePhone(m);
   send({type:'pushResult',rid:m.rid,...result});
   if(m.op==='pushEnable'||m.op==='pushDisable')send(await nativePhone({op:'capabilities'}));
  }
 };
 // Observe consent on the authenticated peer channel, without bypassing the
 // actual friend handshake or injecting credentials into application state.
 window.observed={routes:0,off:0,voice:[],probes:0,swallowProbe:false,dropFirstRoute:false,dropFirstAck:false,acks:0};
 const original=RTCDataChannel.prototype.send;
 RTCDataChannel.prototype.send=function(data){
  if(typeof data==='string'&&data[0]==='{'){
   const payload=Object.values(JSON.parse(data).pipe||{})[0]?.p;
   if(observed.batch&&payload?.op==='chat'){
    const b=payload.body;
    if(b.op==='ack')observed.seen[b.tag]??=Date.now();
    let drop=false;
    if(b.op==='batch')observed.batches=(observed.batches||0)+1;
    for(const row of b.op==='batch'?b.items:b.op==='begin'?[b]:[]){
     const item=observed.batch[row.body?.text];
     if(!item)continue;
     if(item.tag&&item.tag!==row.tag)throw Error('new tag on retry');
     if(!item.tag){
      item.tag=row.tag;
      if(Number(row.body.text.split('-').at(-1))%97===7){observed.lost++;drop=true;}
     }
    }
    if(drop)return;
   }
   if(observed.loss&&payload){
    const b=payload.op==='chat'&&payload.body;
    const chat=(b?.op==='batch'?b.items:b?.op==='begin'?[b]:[]).find(row=>row.body?.text==='Первая строка');
    const type=chat?'message':payload.op==='voice'?payload.type:payload.op==='pushRoute'&&payload.wakeCheck?'wakeCheck':'';
    if(Object.hasOwn(observed.loss,type)){
     const media=type==='offer'||type==='answer';
     if(media)observed.media[type]??=payload.sdp;
     const proof=media?payload.sdp===observed.media[type]:chat?chat.tag:payload.nonce||payload.wakeCheck||payload.list?.[0]?.key;
     observed.trace.push({type,id:chat?chat.body.id:payload.sid,proof});
     if(observed.loss[type]>0){observed.loss[type]--;return;}
    }
   }
   if(payload?.op==='pushRoute'){
    if(payload.wakeCheck){
     observed.probes++;
     if(observed.swallowProbe)return;
    }else if(payload.target){
     observed.routes++;
     if(observed.dropFirstRoute){observed.dropFirstRoute=false;return;}
    }else if(payload.off)observed.off++;
   }
   if(payload?.op==='routeSaved'){
    if(observed.dropFirstAck){observed.dropFirstAck=false;return;}
    observed.acks++;
   }
   if(payload?.op==='voice')observed.voice.push([payload.type,payload.sid]);
  }
  return original.call(this,data);
 };
 if(phone){
  window.deliverTestAction=send;
  channel.port1.onmessage=e=>recv(e.data);
  addEventListener('load',async()=>{
   postMessage('FrameRoomCompanion/1',location.origin,[channel.port2]);
   send({type:'callCapabilities',allowed:false,calls:true,notifications:!guided,xiaomi:false});
   send(await nativePhone({op:'capabilities'}));
   const open=await nativePhone({op:'action'});
   if(open)send(open);
  });
 }else{
  window.frameRoomConnect=true;
  window.chrome.webview={postMessage:recv,addEventListener(){}};
  window.FramePush={endpoint,request:r=>desktopRelay(r)};
 }
}
async function run(){
 assert(site,'Set FR_FULL_WEB to the staged Android client');
 const firstPhone=process.argv.includes('--phone-first');
 const soak=process.argv.includes('--soak');
 const active=process.argv.includes('--active-link')||soak,desktopPair=active&&process.argv.includes('--desktop-pair');
 // A hybrid peer may switch to its separate encrypted Mesh channel between
 // packets. Exercise that mode too, but only inject text loss on a fixed path.
 const profileOnly=active&&!process.argv.includes('--auto-route');
 const {handle}=await import('../push-relay/relay.mjs');
 const {participant,browser,server,errors}=await openClients(true,false);
 let stage='initialize',pc,phone,profile='',peers=[],nextOpen=null,box=null,version=0;
 const owner=random(),target=hash(owner),token='synthetic-push:'+random();
 const notices=[],outgoing=[],events=[],failures=[];
 // Local comparison only. Count relay operations and simulated mailbox I/O
 // without recording requests, identifiers or encrypted payloads.
 // UTF-8 JSON at the fixture boundaries, excluding TLS/headers and provider metadata.
 const bytes=value=>value==null?0:Buffer.byteLength(JSON.stringify(value));
 const counters=()=>({attempts:0,requests:0,reads:0,writes:0,deletes:0,notifications:0,
  requestBytes:0,responseBytes:0,readBytes:0,writeBytes:0,peakBytes:0,notificationBytes:0,byOp:{}});
 const usage=counters(),scenarios={};
 let current=scenarios.enroll=counters();
 function scenario(name){current=scenarios[name]=counters();}
 function add(field,n=1){usage[field]+=n;current[field]+=n;}
 const storage={
  async read(id){
   add('reads');add('readBytes',bytes(box));
   assert.equal(id,target);
   return {target,value:structuredClone(box),version:box?version:null};
  },
  async write(id,expected,value){
   assert.equal(id,target);
   if(expected!==(box?version:null))return false;
   add(value===null?'deletes':'writes');add('writeBytes',bytes(value));
   for(const counts of [usage,current])counts.peakBytes=Math.max(counts.peakBytes,bytes(value));
   box=structuredClone(value);version++;return true;
  }
 };
 const notify=async(dest,data)=>{
  assert.equal(dest,token);assert.deepEqual(Object.keys(data).sort(),['grantHash','id','kind','until']);
  add('notifications');add('notificationBytes',bytes({message:{token:dest,data,
   android:{priority:'HIGH',restricted_package_name:'app.frameroom.companion'}}}));
  notices.push(data);return true;
 };
 const relay=async r=>{
  add('attempts');add('requests');add('requestBytes',bytes(r));
  for(const counts of [usage,current])counts.byOp[r.op]=(counts.byOp[r.op]||0)+1;
  const result={ok:true,...await handle(r,storage,notify)};
  add('responseBytes',bytes(result));return result;
 };
 let failMessage=true,loseCallReply=true,pendingClaim=null,claimed=0;
 const send=async r=>{
  assert(['send','status','cancel'].includes(r.op));outgoing.push(r);
  if(r.op==='send'&&r.kind==='message'&&failMessage){
   add('attempts');failMessage=false;return {ok:false,error:'network',retryable:true};
  }
  const response=await relay(r);
  if(r.op==='send'&&r.kind==='call'&&loseCallReply){
   loseCallReply=false;return {ok:false,error:'timeout',retryable:true};
  }
  return response;
 };
 async function android(m){
  if(m.op==='capabilities')return {type:'pushCapabilities',profile,target:profile?target:'',endpoint,openAck:true,openTrace:true,claim:true};
  if(m.op==='action'){const open=nextOpen;nextOpen=null;return open;}
  assert.match(m.rid,/^[a-f0-9]{32}$/);events.push(m.op);
  if(m.op==='pushOut')return send(m.request);
  if(m.op==='pushEnable'){
   if(process.argv.includes('--guide'))assert.equal(m.requestAlerts,true);
   else if(events.filter(e=>e==='pushEnable').length===1)return {ok:false,error:'http429'};
   assert.match(m.profile,/^[a-f0-9]{32}$/);profile=m.profile;
   await relay({op:'bind',owner,token,grants:[]});return {ok:true,target};
  }
  if(m.op==='pushOpenStage')return {ok:true};
  if(m.op==='pushClaim'){
   const ok=pendingClaim&&pendingClaim.id===m.id&&m.profile===profile&&pendingClaim.grantHash===m.grantHash&&pendingClaim.until>Date.now()+500;
   if(ok){pendingClaim=null;claimed++;}
   return {ok:!!ok};
  }
  if(m.op==='pushOpenAck'){
   assert.match(m.id,/^[a-f0-9]{32}$/);assert.match(m.grantHash,/^[a-f0-9]{64}$/);return {ok:true};
  }
  assert.equal(m.profile,profile);
  switch(m.op){
   case 'pushSync':
    for(const p of m.peers){
     assert.match(p.grantHash,/^[a-f0-9]{64}$/);assert.match(p.key,/^[a-f0-9]{64}$/);
    }
    peers=m.peers;return relay({op:'bind',owner,token,grants:peers.map(p=>p.grantHash)});
   case 'pushPull':return relay({op:'pull',owner});

   case 'pushSeen':return {ok:true};
   case 'pushAck':return relay({op:'ack',owner,id:m.id,grantHash:m.grantHash});
   case 'pushDisable':profile='';peers=[];return relay({op:'unbind',owner});
   default:throw Error('Unexpected native operation '+m.op);
  }
 }
 const safe=fn=>async m=>{
  try{return await fn(m);}
  catch(e){failures.push([m.op,e.name,e.code||e.reason||'error']);return {ok:false};}
 };
 const open=async note=>{
  const {grantHash,id,kind}=note,until=Number(note.until);
  const {item}=await relay({op:'check',owner,grantHash,id});
  assert(item&&item.kind===kind&&item.until===until);
  const peer=peers.find(p=>p.grantHash===grantHash);
  const key=await subtle.importKey('raw',Buffer.from(peer.key,'hex'),'AES-GCM',false,['decrypt']);
  const raw=Buffer.from(item.body,'base64url');
  const aad=Buffer.from(['fr1',kind,id,grantHash,until].join(':'));
  const payload=JSON.parse(Buffer.from(await subtle.decrypt({name:'AES-GCM',iv:raw.subarray(0,12),
    additionalData:aad},key,raw.subarray(12))).toString('utf8'));
  nextOpen={type:'pushOpen',kind,id,grantHash,until,delivery:random().slice(0,32),profile};
  return payload;
 };
 const start=async (mobile,name)=>{
  const androidClient=mobile||firstPhone;
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:androidClient?site:undefined});
  p.setDefaultTimeout(11000);
  const second=m=>{
   if(m.op==='capabilities')return {type:'pushCapabilities',profile:'',target:'',endpoint};
   if(m.op==='action')return null;
   assert.equal(m.op,'pushOut');return send(m.request);
  };
  await p.exposeFunction(androidClient?'nativePhone':'desktopRelay',safe(mobile?android:firstPhone?second:send));
  const guided=mobile&&process.argv.includes('--guide');
  if(process.argv.includes('--one-way'))await p.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{
   const proto=FrameFriendNetwork.prototype,attach=proto.channel;
   proto.channel=function(...args){window.netTest=this;return attach.apply(this,args);};
  }));
  if(soak)await p.addInitScript(require('./DeliveryLoad.cjs').inspectLoad);
  await p.addInitScript(guest,{phone:androidClient,endpoint,guided,profileOnly});await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
  await q(p,'.my-face .online').waitFor();
  if(guided){
   await q(p,'#dialog.call-guide [data-do=guideAll]').waitFor();
   assert.equal(box,null);assert.equal(events.filter(v=>v==='pushEnable').length,0);
   await modal(p,'guideAll');
   await wait('combined permission and registration',()=>box!==null);
   await p.waitForFunction(()=>FrameAndroid.pushCapabilities.target&&FrameAndroid.capabilities.notifications);
   assert.equal(events.filter(v=>v==='pushEnable').length,1);
   await modal(p,'guideDone');
  }
  await click(p,'.navlist [data-val=friends]');
  return p;
 };
 // A document-initiated blank navigation inherits its local secure origin.
 // Browser-initiated navigation strips MediaDevices from the shared fixture.
 const shut=async p=>{
  await Promise.all([p.waitForURL('about:blank'),p.evaluate(()=>location.replace('about:blank'))]);
  assert.equal(await p.locator('#frameLumo').count(),0);
 };
 const restore=async(p,url)=>{await p.goto(url);await q(p,'.my-face .online').waitFor();};
 const dm=async p=>{
  await click(p,'.navlist [data-val=friends]');await click(p,'[data-val=all]');await click(p,'.friend-row [data-do=dm]');
 };
 const text=async(p,m)=>{await p.fill('#compose',m);await p.press('#compose','Enter');};
 // Drop an individual application packet while encrypted RTC and the reverse
 // direction remain usable. Do not simulate delivery by calling either client.
 async function activeChat(sender,recipient){
  stage='active conversation, message queue';
  const startUsage=structuredClone(usage);
  await text(sender,'Уже общаемся');await q(recipient,'.entry:has-text("Уже общаемся")').waitFor();
  await q(sender,'.msg-state.read').waitFor();
  const healthy=process.argv.includes('--healthy'),mediaLoss=process.argv.includes('--media-loss');
  for(const page of [sender,recipient])await page.evaluate(({fixed,mediaLoss,healthy})=>{
   observed.loss={ring:1,accept:1,check:1,confirm:1,members:1,wakeCheck:1};
   if(fixed)observed.loss.message=1;
   if(mediaLoss||healthy)Object.assign(observed.loss,{offer:1,answer:1});
   if(healthy)for(const name in observed.loss)observed.loss[name]=0;
   observed.trace=[];observed.media={};
  },{fixed:profileOnly,mediaLoss,healthy});
  const time=Date.now();
  if(process.argv.includes('--rapid')){
   await sender.evaluate(()=>{
    const root=document.getElementById('frameLumo').shadowRoot;
    for(const data of ['Первая строка','Первая строка','Вторая строка']){
     const input=root.querySelector('#compose');
     input.value=data;
     input.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,data}));
     input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,composed:true}));
    }
   });
  }else{
   await text(sender,'Первая строка');
   await text(sender,'Вторая строка');
  }
  await text(recipient,'Встречное сообщение');
  await q(sender,'.entry:has-text("Встречное сообщение")').waitFor();
  await q(recipient,'.entry.msg:has-text("Вторая строка")').waitFor({timeout:8000});
  const delivery=Date.now()-time;
  const rows=await recipient.locator('#frameLumo .entry.msg').allTextContents();
  assert(rows.findIndex(s=>s.includes('Первая строка'))>=0);
  assert(rows.findIndex(s=>s.includes('Первая строка'))<rows.findIndex(s=>s.includes('Вторая строка')));
  console.log('Active chat: first message + queued message in',delivery,'ms');
  for(const p of [sender,recipient]){
   assert.equal(await p.locator('#frameLumo .entry.msg:has-text("Первая строка")').count(),1);
   assert.equal(await p.locator('#frameLumo .entry.msg:has-text("Вторая строка")').count(),1);
   assert.equal(await q(p,'#compose').inputValue(),'');
  }
  stage='active conversation, call handshake';
  if(process.argv.includes('--busy-link')){
   // Simulate file traffic occupying the ordinary send budget. The browser
   // still delivers control records over its actual authenticated channel.
   for(const page of [sender,recipient])await page.evaluate(()=>{
    const proto=RTCDataChannel.prototype,get=Object.getOwnPropertyDescriptor(proto,'bufferedAmount').get;
    Object.defineProperty(proto,'bufferedAmount',{get(){return Math.max(139264,get.call(this));}});
   });
  }
  const called=Date.now();
  await click(sender,'.topbar [data-do=join]');
  await q(recipient,'#dialog[open] [data-do=accept]').waitFor({timeout:6400});
  const ring=Date.now()-called,accepted=Date.now();
  await modal(recipient,'accept');await verifyAudio([sender,recipient]);
  const audio=Date.now()-accepted;
  const [a,b]=await Promise.all([sender,recipient].map(p=>p.evaluate(()=>observed.trace)));
  const packets=[...a,...b];
  const tracked=['ring','accept','check','confirm','members'];
  if(mediaLoss||healthy)tracked.push('offer','answer');
  if(profileOnly)tracked.push('message');
  if(process.argv.includes('--subscribed'))tracked.push('wakeCheck');
  for(const type of tracked){
   const hits=packets.filter(p=>p.type===type);
   assert.equal(hits.length,healthy?1:2,type+' send count');
   assert.equal(hits[0].id,hits.at(-1).id,type+' must retain the message or call ID');
   assert(hits[0].proof&&hits[0].proof===hits.at(-1).proof,type+' must retain its original parameters');
  }
  const phases=packets.filter(p=>!['message','wakeCheck'].includes(p.type));
  assert(phases[0].id&&new Set(phases.map(p=>p.id)).size===1);
  assert.deepEqual(usage,startUsage,'no cloud operations for live repair');
  assert.equal(notices.length,0);
  assert(delivery<3400&&ring<4200);
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  console.log('PASS active conversation, ring in',ring,'ms, two-way Opus after',audio,'ms, one SID and no relay');
 }
 try{
  phone=await start(!desktopPair,'Мобильный');
  if(process.argv.includes('--guide')){
   assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
   console.log('PASS first-run setup, native permission and single explicit opt-in without silent registration');return;
  }
  pc=await start(false,'Компьютер');
  const url=pc.url();
  stage='friend handshake';
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await click(pc,'[data-val=sent]');await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);
  for(const p of [phone,pc]){
   await click(p,'[data-val=all]');await q(p,'.friend-row .status.online').waitFor();
   await click(p,'.friend-row [data-do=dm]');
  }
  assert.equal(box,null);assert.equal(notices.length,0);
  if(process.argv.includes('--one-way')){
   assert(profileOnly);
   stage='asymmetric outage';
   const before=structuredClone(usage);
   await bothReady();
   async function bothReady(){
    for(const p of [phone,pc])await p.waitForFunction(()=>[...netTest.links.values()][0]?.feedback);
   }
   await text(pc,'Начало');await q(phone,'.entry.msg:has-text("Начало")').waitFor();
   await q(pc,'.msg-state.read').waitFor();
   await pc.evaluate(()=>{
    const l=window.stuck=[...netTest.links.values()][0];
    window.failedChecks=0;
    l.send=m=>{if(m.challenge)failedChecks++;return true;};
   });
   const start=Date.now();
   await text(pc,'До замены');await text(pc,'После замены');
   await text(phone,'Встречный трафик');await q(pc,'.entry.msg:has-text("Встречный трафик")').waitFor();
   await q(phone,'.entry.msg:has-text("После замены")').waitFor({timeout:16000});
   assert(await pc.evaluate(()=>failedChecks===2&&stuck.dc.readyState==='closed'&&[...netTest.links.values()][0]!==stuck));
   assert.equal(await phone.locator('#frameLumo .entry.msg:has-text("До замены")').count(),1);
   assert.deepEqual(usage,before);assert.deepEqual(errors,[]);
   console.log('PASS one-way silence during active chat, both messages automatically recovered in',Date.now()-start,'ms');return;
  }
  if(soak){
   stage='offline load';const original=structuredClone(usage);
   const pages=process.argv.includes('--reverse')?[phone,pc]:[pc,phone];
   const results=await require('./DeliveryLoad.cjs')(pages,{q,click,modal,verifyAudio});
   assert.deepEqual(usage,original);assert.equal(notices.length,0);assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
   console.log('PASS DELIVERY_LOAD',JSON.stringify(results));return;
  }
  if(active&&!process.argv.includes('--subscribed'))return await activeChat(...(process.argv.includes('--reverse')?[phone,pc]:[pc,phone]));
  stage='enable';
  await settings(phone);
  assert.equal(await q(phone,'#dialog [data-do=alerts]').getAttribute('aria-checked'),'true');
  await modal(phone,'pushToggle');
  await q(phone,'#pushStatus:has-text("Подождите минуту")').waitFor();
  const toggle=q(phone,'[data-do=pushToggle]');
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  assert(await toggle.isEnabled());assert.equal(box,null);
  await phone.evaluate(()=>{observed.dropFirstRoute=true;});
  await modal(phone,'pushToggle');
  await wait('native registration did not receive a confirmed friend',()=>box?.grants?.length===1);
  await phone.waitForFunction(()=>!observed.dropFirstRoute);
  const received=await pc.evaluate(()=>{observed.dropFirstAck=true;return observed.acks;});
  await phone.waitForFunction(()=>observed.routes>=3);
  await pc.waitForFunction(last=>observed.acks>last,received);
  assert.equal(events.filter(op=>op==='pushSync').length,1,'address recovery must stay on the friend channel');
  console.log('PASS dropped phone route and lost save confirmation repair over authenticated WebRTC');
  assert.equal(await toggle.getAttribute('aria-checked'),'true');
  assert.equal(await q(phone,'#pushStatus').textContent(),'');
  await modal(phone,'close');
  await direct(phone);
  assert.equal(peers[0].name,'Компьютер');
  if(active)return await activeChat(pc,phone);
  if(firstPhone){
   scenario('phoneFirstCall');stage='phone-to-phone, first incoming event is the call';
   await shut(phone);await shut(pc);await restore(pc,url);await direct(pc);
   await click(pc,'.topbar [data-do=join]');
   await wait('no wake from second phone',()=>notices.length>0,15000);
   assert.equal(notices[0].kind,'call');assert.deepEqual(await open(notices[0]),{call:true});
   await wait('lost reply',()=>outgoing.filter(r=>r.kind==='call').length===2);
   await restore(phone,url);await verifyAudio([pc,phone]);
   assert(await phone.evaluate(s=>observed.voice.filter(([type,id])=>type==='accept'&&id===s).length===1,notices[0].id));
   await wait('expected one cancel',()=>notices.length===2);assert.equal(notices[1].kind,'cancel');
   await click(phone,'.phActions [data-do=leave]');await modal(phone,'mediaHang');
   assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
   console.log('PASS call first, Android sender without own subscription, cold Android recipient, exact answer and two-way Opus');
   if(process.env.FR_PUSH_USAGE==='1')console.log('LOCAL_RELAY_USAGE',JSON.stringify({...usage,scenarios}));
   return;
  }
  scenario('onlineDM');
  await text(pc,'Проверка прямого соединения');
  await q(phone,'.entry:has-text("Проверка прямого соединения")').waitFor();
  await q(pc,'.msg-state.read').waitFor();
  assert(!outgoing.length&&!notices.length);
  console.log('PASS opt-in, verified friend capability, direct message bypasses relay');
  assert.equal(current.attempts,0);
  if(process.argv.includes('--quick-reply')){
   const msg={type:'quickReply',token:'1'.repeat(64),profile,grantHash:peers[0].grantHash,
    id:'5'.repeat(32),text:'Из уведомления',until:Date.now()+24000};
   await phone.evaluate(msg=>{
    window.quickResults=[];
    deliverTestAction({type:'background'});
    deliverTestAction({...msg,token:'2'.repeat(64),profile:'a'.repeat(32)});
    deliverTestAction({...msg,token:'3'.repeat(64),grantHash:'1'.repeat(64)});
    deliverTestAction(msg);deliverTestAction(msg);
   },msg);
   await phone.waitForFunction(()=>quickResults.length===3);
   assert.deepEqual(await phone.evaluate(()=>quickResults.map(r=>r.ok).sort()),[false,false,true]);
   await q(pc,'.entry:has-text("Из уведомления")').waitFor();
   assert.equal(await pc.locator('#frameLumo .history .entry:has-text("Из уведомления")').count(),1);
   assert.equal(current.attempts,0);assert.deepEqual(errors,[]);
   console.log('PASS Android reply by exact profile and grant, replay blocked, no relay traffic on a direct route');
   return;
  }
  scenario('coldDM');stage='offline private message';
  await shut(phone);
  const sample='Синтетическая проверка 🔔';
  await text(pc,sample);
  await wait('no FCM wake for the offline phone',()=>notices.some(n=>n.kind==='message'));
  const dmNotice=notices.find(n=>n.kind==='message');
  const packets=outgoing.filter(r=>r.kind==='message');
  assert.equal(packets.length,2);assert.deepEqual(packets[0],packets[1],'Retry changed the sealed text');
  const packet=packets[0];
  const pendingText='#frameLumo .entry:has-text("'+sample+'")';
  await pc.locator(pendingText+' .msg-state.sent').waitFor();
  assert.equal(await pc.locator(pendingText+' .retry-message').count(),0);
  assert.equal(await pc.locator(pendingText+' .msg-state.delivered').count(),0);
  assert(packet&&hash(packet.grant)===peers[0].grantHash);
  for(const v of [notices,box,outgoing])for(const secret of [sample,peers[0].key,'Компьютер','Мобильный'])
   assert(!JSON.stringify(v).includes(secret),'Plaintext or key escaped the clients');
  assert(!JSON.stringify(box).includes(packet.grant));
  assert.equal(box.events.length,1);
  const body=await open(dmNotice);
  assert.equal(body.preview,sample);assert.equal(body.packet.body.text,sample);
  assert.equal(body.packet.body.a,'');assert.equal(body.packet.body.id,packet.id);
  await shut(pc);
  stage='cold start without sender';
  await restore(phone,url);
  const entry='#frameLumo .entry:has-text("'+sample+'")';
  await phone.locator(entry).first().waitFor();
  await wait('queue not acknowledged after commit',()=>box.ack[dmNotice.grantHash]?.[packet.id]>0);
  assert.equal(box.events.length,0);
  assert.equal(await phone.locator(entry).count(),1);
  await shut(phone);await restore(phone,url);await dm(phone);
  assert.equal(await phone.locator(entry).count(),1,'Message not durable after second launch');
  await restore(pc,url);
  await dm(pc);
  await pc.locator(entry+' .msg-state.read').waitFor();
  assert.equal(await pc.locator(entry+' .retry-message').count(),0);
  await phone.waitForTimeout(1200);
  assert.equal(await phone.locator(entry).count(),1,'Direct replay duplicated queued message');
  assert.equal(notices.filter(n=>n.kind==='message').length,1);
  console.log('PASS cold encrypted DM after network failure, native preview, sender offline, durable ACK, restart and no duplicate');
  scenario('coldCall');stage='offline call';
  await shut(phone);
  await shut(pc);await restore(pc,url);
  await click(pc,'.navlist [data-val=friends]');await click(pc,'[data-val=all]');
  await q(pc,'.friend-row .status.online').waitFor({state:'hidden',timeout:24000});
  await click(pc,'.friend-row [data-do=dm]');await click(pc,'.topbar [data-do=join]');
  await wait('offline call missing',()=>notices.some(n=>n.kind==='call'));
  const call=notices.find(n=>n.kind==='call');
  assert(Number(call.until)>Date.now()&&Number(call.until)<=Date.now()+32000);
  assert.deepEqual(await open(call),{call:true});
  stage='lost HTTP response and delayed answer from Android';
  await wait('Call did not recover from lost HTTP reply',()=>outgoing.filter(r=>r.kind==='call').length===2);
  const attempts=outgoing.filter(r=>r.kind==='call');
  assert.deepEqual(attempts[0],attempts[1]);assert.equal(notices.filter(n=>n.kind==='call').length,1);
  const delayedAnswer=nextOpen;nextOpen=null;
  await restore(phone,url);
  await q(phone,'#dialog.personal-incoming[open]').waitFor();
  // The real phone can receive a direct ring before focus and pushOpen.
  // Premature FCM cancellation would revoke the existing native answer.
  await phone.waitForTimeout(400);
  assert(!outgoing.some(r=>r.op==='cancel'&&r.id===call.id),'Caller revoked the native answer before accept');
  const consumed=events.filter(op=>op==='pushOpenAck').length;
  await phone.evaluate(action=>{deliverTestAction(action);deliverTestAction(action);},delayedAnswer);
  await wait('Native answer not acknowledged',()=>events.filter(op=>op==='pushOpenAck').length>consumed);
  await verifyAudio([pc,phone]);
  await wait('call did not leave relay',()=>notices.some(n=>n.kind==='cancel'&&n.id===call.id));
  assert(await pc.evaluate(id=>observed.voice.some(([type,sid])=>type==='ring'&&sid===id),call.id));
  assert(await phone.evaluate(id=>observed.voice.some(([type,sid])=>type==='accept'&&sid===id),call.id));
  await click(phone,'.phActions [data-do=leave]');await modal(phone,'mediaHang');
  await q(pc,'.dock').waitFor({state:'hidden'});
  console.log('PASS lost HTTP reply, delayed native answer, exact ring/accept ID, live two-way Opus and cancellation');
  scenario('directCall');stage='nonmatching call action';
  // Even a valid grant cannot authorize answering an unrelated call.
  await pc.waitForTimeout(2650);
  await phone.evaluate(({grantHash,profile})=>deliverTestAction({type:'pushOpen',kind:'call',id:crypto.randomUUID().replaceAll('-',''),
   delivery:crypto.randomUUID().replaceAll('-',''),profile,grantHash,until:Date.now()+25000}),{grantHash:call.grantHash,profile});
  await phone.setViewportSize({width:320,height:568});
  await click(pc,'.topbar [data-do=join]');
  await q(phone,'#dialog.personal-incoming[open]').waitFor();
  await phone.waitForTimeout(450);
  assert(await q(phone,'#dialog.personal-incoming[open]').isVisible());
  for(const size of [{width:320,height:568},{width:568,height:320}]){
   await phone.setViewportSize(size);
   await phone.waitForFunction(()=>{
    const box=document.querySelector('#frameLumo').shadowRoot.querySelector('#dialog.personal-incoming:modal');
    if(!box)return false;
    const r=box.getBoundingClientRect();
    return r.x===0&&r.y===0&&r.width===innerWidth&&r.height===innerHeight&&
     ['accept','decline'].every(a=>{
      const b=box.querySelector('[data-do='+a+']').getBoundingClientRect();
      return b.height>=48&&b.top>=0&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth;
     });
   });
  }
  await modal(phone,'mediaRingMic');
  assert(await phone.evaluate(()=>fixture.noise.every(n=>n.track.readyState==='ended')));
  await modal(phone,'decline');
  await phone.setViewportSize({width:1100,height:690});
  console.log('PASS full-screen in-app ring with OS full-screen permission denied in portrait and landscape');
  console.log('PASS mismatched wake ID leaves the direct call unanswered and microphone closed');
  // Preserve an authenticated but stale "online" route. Only the liveness
  // probe is lost; any accidental ring on this route remains observable.
  stage='stale presence and cancellation';
  const ringCount=()=>pc.evaluate(()=>observed.voice.filter(([type])=>type==='ring').length);
  const probeCount=()=>pc.evaluate(()=>observed.probes);
  const sentCalls=()=>[...new Map(outgoing.filter(r=>r.op==='send'&&r.kind==='call').map(r=>[r.id,r])).values()];
  assert.equal(sentCalls().length,1,'A responsive peer must not receive a push');
  assert(await probeCount()>0,'Expected a successful live peer check before direct dial');
  const originalRings=await ringCount(),previousChecks=await probeCount(),beforeCancel=outgoing.length;
  await pc.waitForTimeout(2650);
  await pc.evaluate(()=>observed.swallowProbe=true);
  await click(pc,'.topbar [data-do=join]');
  await pc.waitForFunction(n=>observed.probes>n,previousChecks);
  await click(pc,'#dialog .outgoing .halt');
  await pc.waitForTimeout(1850);
  assert.equal(outgoing.length,beforeCancel,'Cancel during a probe must not contact the relay');
  assert.equal(await ringCount(),originalRings);
  assert.equal(current.attempts,0);
  scenario('staleCall');stage='stale presence fallback';
  await click(pc,'.topbar [data-do=join]');
  await wait('stale online friend did not get a push',()=>notices.filter(n=>n.kind==='call').length===2);
  const stale=notices.filter(n=>n.kind==='call')[1];
  assert.equal(sentCalls().length,2);
  assert.equal(stale.id,sentCalls()[1].id);
  await pc.waitForTimeout(300);
  assert.equal(await ringCount(),originalRings,'A stale online state must not trigger a parallel ring');
  assert(await pc.evaluate(()=>fixture.noise.every(n=>n.track.readyState==='ended')));
  await shut(phone);
  assert.deepEqual(await open(stale),{call:true});
  // Cold Android launch with a verified answer still held by native code.
  // No JS open event is delivered before the real matching direct ring.
  pendingClaim=nextOpen;nextOpen=null;
  await pc.evaluate(()=>observed.swallowProbe=false);
  await restore(phone,url);
  await wait('Active direct ring was not claimed by Android',()=>claimed>0,22000);
  await verifyAudio([pc,phone]);
  assert.equal(claimed,1,'Expected exactly one native claim for the matching call');
  await wait('stale wake was not retired',()=>notices.some(n=>n.kind==='cancel'&&n.id===stale.id));
  assert.equal(await ringCount(),originalRings+1);
  assert.equal(await pc.evaluate(id=>observed.voice.filter(([type,sid])=>type==='ring'&&sid===id).length,stale.id),1);
  assert.equal(await phone.evaluate(id=>observed.voice.filter(([type,sid])=>type==='accept'&&sid===id).length,stale.id),1);
  assert.equal(sentCalls().length,2,'A lost probe must not enqueue a second wake');
  await click(phone,'.phActions [data-do=leave]');await modal(phone,'mediaHang');
  await q(pc,'.dock').waitFor({state:'hidden'});
  console.log('PASS stale presence, early cancellation, one FCM wake, native claim, matching direct ring and two-way audio');
  scenario('channel');stage='channel without cloud';
  await phone.setViewportSize({width:1100,height:690});
  await listIfNeeded(phone);
  const channel='.channels-tree .channel-row[data-channel-key]:has-text("Общий")';
  for(const p of [pc,phone])await click(p,'.navlist [data-val=channels]');
  await act(pc,'newgroup');await pc.fill('#newName','Без облака');await modal(pc,'saveName');
  await act(pc,'more');await act(pc,'addMembers');await click(pc,'#dialog [data-do=select]:has-text("Мобильный")');
  await modal(pc,'saveMembers');await q(phone,channel).waitFor();
  await click(pc,'.group-block [data-do=newchannel]');await click(pc,'#dialog [data-do=kind][data-val=voice]');
  await pc.fill('#newName','Игровая');await modal(pc,'saveName');await q(pc,'.voice-lobby').waitFor();
  const row='.group-indent .channel-item:has-text("Игровая")';
  await click(pc,row+' .jump');await q(phone,row+' .channel-person').waitFor();
  await click(phone,row+' [data-do=join]');await verifyAudio([pc,phone]);
  await click(phone,'.phActions [data-do=leave]');await modal(phone,'mediaHang');
  await click(pc,'.dock [data-do=leave]');await modal(pc,'mediaHang');await q(pc,'.dock').waitFor({state:'hidden'});
  await click(pc,channel+' .jump');
  const sends=()=>outgoing.filter(r=>r.op==='send').length,before=sends(),beforeFCM=notices.length;
  await shut(phone);
  await text(pc,'Канал остаётся локальным');
  await q(pc,'.entry:has-text("Канал остаётся локальным")').waitFor();
  // Include the longest fallback delay even if peer disconnect is delayed.
  await pc.waitForTimeout(5700);
  assert.equal(sends(),before,'Channel caused a queue write');
  assert.equal(notices.length,beforeFCM,'Channel caused a push');
  assert(!box.events.some(e=>e.kind==='message'));
  assert.deepEqual(current,counters(),'Channel chat and voice must use no relay operations');
  scenario('restart');await restore(phone,url);await click(phone,'.navlist [data-val=channels]');
  await click(phone,channel+' .jump');
  await q(phone,'.entry:has-text("Канал остаётся локальным")').waitFor({timeout:26000});
  assert.equal(sends(),before);
  console.log('PASS channel remains direct-only, including messages sent with the phone closed');
  scenario('revoke');stage='revoke';
  await settings(phone);await modal(phone,'pushToggle');
  await wait('Unbind missing',()=>events.includes('pushDisable')&&box===null);
  await phone.waitForFunction(()=>observed.off>0);
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  if(process.env.FR_PUSH_USAGE==='1')console.log('LOCAL_RELAY_USAGE',JSON.stringify({...usage,scenarios}));
  console.log('PASS local opt-out removes the mailbox and revokes the friend capability');
 }catch(e){
  console.error('PushFull failed at',stage,'native operations',events.slice(-16),'signals',notices.map(n=>n.kind),'failures',failures);
  for(const p of [pc,phone])if(p)console.error(await p.evaluate(()=>{
   const root=document.querySelector('#frameLumo')?.shadowRoot;
   return {online:!!root?.querySelector('.friend-row .status.online'),dialog:root?.querySelector('dialog[open]')?.className,
    routes:window.observed?.routes,acks:window.observed?.acks,off:window.observed?.off,discovery:!!window.discovery,calls:window.fixture?.calls().length,
    phases:window.observed?.voice?.map(v=>v[0]).slice(-12),media:window.fixture?.pcs?.filter(pc=>pc.getTransceivers().length).slice(-3).map(pc=>[pc.connectionState,pc.getTransceivers().map(t=>[t.receiver.track.kind,t.currentDirection])])};
  }).catch(()=>null));
  throw e;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
