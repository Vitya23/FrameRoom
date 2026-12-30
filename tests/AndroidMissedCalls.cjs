'use strict';
// Run with --baseline on the previous assets. Only the trusted native port,
// relay and WebRTC discovery are simulated. Profiles are separate and temporary.
const assert=require('node:assert/strict');
const {createHash,randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {openClients}=require('./ClientHarness.cjs');
const baseline=process.argv.includes('--baseline'),site=process.env.FR_FULL_WEB;
const endpoint='https://frameroom.invalid',pin='124678';
const random=(n=16)=>randomBytes(n).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const ui=(p,s)=>p.locator('#frameLumo '+s).first();
const click=(p,s)=>ui(p,s).click();
const action=(p,a)=>click(p,'[data-do='+a+']:visible');
const modal=(p,a)=>click(p,'#dialog[open] [data-do='+a+']:visible');
const nav=(p,key)=>click(p,'.navlist [data-val='+key+']');
const shut=p=>Promise.all([p.waitForURL('about:blank'),p.evaluate(()=>location.replace('about:blank'))]);
const incoming=p=>ui(p,'#dialog.personal-incoming[open]');
async function wait(reason,test,ms=13000){
 const until=Date.now()+ms;
 while(!await test()&&Date.now()<until)await delay(60);
 assert(await test(),reason);
}
function guest({phone,endpoint}){
 if(location.protocol==='about:')return;
 window.frameRoomFriends=window.frameRoomFullMedia=true;
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 const port=new MessageChannel(),send=m=>port.port1.postMessage(JSON.stringify(m));
 window.trace={rings:[],routes:0,media:0,callbackAudio:[]};
 const original=RTCDataChannel.prototype.send;
 RTCDataChannel.prototype.send=function(data){
  if(typeof data==='string'&&data.startsWith('{')){
   const p=JSON.parse(data).pipe?.['screen-friends-v4']?.p;
   if(p?.op==='voice'&&p.type==='ring')trace.rings.push(p.sid);
   if(p?.op==='pushRoute'&&p.target)trace.routes++;
  }
  return original.call(this,data);
 };
 const receive=async raw=>{
  if(typeof raw!=='string'||!raw.startsWith('{'))return;
  const m=JSON.parse(raw),reply=e=>setTimeout(()=>phone?send(e):FrameConnectEvent({sid:m.sid,...e}),5);
  if(m.op==='mediaRequest'||m.op==='roomMic'){
   trace.media++;if(m.callback)trace.callbackAudio.push(m.callback);
  }
  switch(m.op){
   case 'roomInit':return reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
    meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
   case 'roomMeetStart':if(m.resume)reply({type:'meetReady',list:''});return;
   case 'mediaRequest':return reply({type:'mediaReady',id:m.id,ok:true});
   case 'roomMic':return reply({type:'mic',ok:true});
   case 'requestAlerts':return reply({type:'alertsPermission',ok:true});
  }
  if(phone&&m.op?.startsWith('push')){
   const result=await nativeRequest(m);
   send({type:'pushResult',rid:m.rid,...result});
   if(m.op==='pushEnable')send(await nativeRequest({op:'caps'}));
  }
 };
 if(phone){
  window.notify=send;port.port1.onmessage=e=>receive(e.data);
  addEventListener('load',async()=>{
   postMessage('FrameRoomCompanion/1',location.origin,[port.port2]);
   send({type:'callCapabilities',allowed:true,calls:true,notifications:true,xiaomi:false});
   send(await nativeRequest({op:'caps'}));
   const pending=await nativeRequest({op:'open'});
   if(pending){send(pending);send(pending);}
  });
 }else{
  window.frameRoomConnect=true;
  window.chrome.webview={postMessage:receive,addEventListener(){}};
  window.FramePush={endpoint,request:m=>nativeRequest(m)};
 }
}
async function run(){
 assert(site,'FR_FULL_WEB is required');
 const {participant,browser,server,errors}=await openClients(true,false);
 let stage='launch',phone,pc,other,url,profile='',pending=null,grantHash='',call;
 const target=random(32),events=[],failures=[],inbox=new Map();
 const count=(op,id)=>events.filter(e=>e.op===op&&(!id||e.id===id)).length;
 const android=m=>{
  if(m.op==='caps')return {type:'pushCapabilities',endpoint,profile,target:profile?target:'',
   missed:true,claim:true,openAck:true,openTrace:true};
  if(m.op==='open')return pending;
  events.push({op:m.op,id:m.id,rid:m.rid});
  if(m.op==='pushEnable'){profile=m.profile;assert.match(profile,/^[a-f0-9]{32}$/);return {ok:true,target};}
  if(m.op==='pushOpenStage')return {ok:true};
  if(m.op==='pushOpenAck'){
   if(m.rid===pending?.delivery){assert.equal(m.id,pending.id);assert.equal(m.grantHash,pending.grantHash);pending=null;}
   return {ok:true};
  }
  assert.equal(m.profile,profile);
  switch(m.op){
   case 'pushSync':{
    const caller=m.peers.find(p=>p.name==='Борис');
    if(caller)grantHash=caller.grantHash;
    if(grantHash)assert(m.peers.some(p=>p.grantHash===grantHash));
    return {ok:true};
   }
   case 'pushPull':return {ok:true,items:[]};
   case 'pushMissed':return {ok:true,items:[...inbox.values()]};
   case 'pushMissedStored':
    assert.equal(m.grantHash,grantHash);inbox.delete(m.id);return {ok:true};
   case 'pushMissedRead':case 'pushCallHandled':
    assert.equal(m.grantHash,grantHash);return {ok:true};
   case 'pushClaim':return {ok:false};
   case 'pushSeen':return {ok:true};
   default:throw Error('Unexpected phone operation '+m.op);
  }
 };
 const desktop=m=>{
  assert.equal(m.target,target);assert.equal(hash(m.grant),grantHash);
  if(m.op==='send'){
   assert.equal(m.kind,'call');assert.match(m.id,/^[a-f0-9]{32}$/);
   assert(m.until>Date.now());call={id:m.id,grantHash,video:false,at:Date.now()};
  }else{
   assert.equal(m.id,call.id);assert(['cancel','status'].includes(m.op));
   // This is the native journal's input after a PC cancel while JS is gone.
   if(m.op==='cancel')inbox.set(call.id,call);
  }
  return {ok:true,state:m.op==='cancel'?'cancelled':'pending'};
 };
 async function start(mobile,name){
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?site:undefined});
  p.setDefaultTimeout(13000);
  await p.exposeFunction('nativeRequest',m=>{
   try{return (mobile?android:desktop)(m);}
   catch(e){failures.push(m.op+' '+e.message);return {ok:false,retryable:false};}
  });
  await p.addInitScript(guest,{phone:mobile,endpoint});await p.reload();
  await action(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
  await ui(p,'.my-face .online').waitFor();await nav(p,'friends');
  return p;
 }
 async function quiet(){
  const info=await phone.evaluate(()=>({rings:trace.rings.length,media:trace.media,inputs:fixture.noise.length}));
  assert.deepEqual(info,{rings:0,media:0,inputs:0},'Unexpected call or media capture');
 }
 const journal=baseline?'.phonebook .call-paper':'.logHistory',missed=()=>phone.locator('#frameLumo '+journal+' .past-call:has-text("Пропущенный")');
 const badge=()=>ui(phone,'.navlist [data-val=calls] .missed-badge');
 const open=(kind,item)=>({type:'pushOpen',kind,id:item.id,grantHash:item.grantHash,delivery:random(),profile,until:Date.now()+30000});
 const ready=()=>phone.evaluate(()=>{notify({type:'pushMissedReady'});notify({type:'pushMissedReady'});});
 const sendOpen=event=>phone.evaluate(e=>{notify(e);notify(e);},event);
 const rings=()=>phone.evaluate(()=>[...new Set(trace.rings)]);
 async function replay(item){
  const requests=count('pushMissed');
  inbox.set(item.id,item);await ready();
  await wait('pushMissedReady did not refresh the journal',()=>count('pushMissed')>requests);
  await wait('Missing durable receipt for missed call',()=>!inbox.has(item.id));
 }
 async function audio(){
  await Promise.all([pc,phone].map(p=>wait('Missing two-way Opus after answer',()=>p.evaluate(async()=>{
   for(const connection of fixture.pcs){
    if(connection.connectionState!=='connected')continue;
    const row=await fixture.report(connection);
    if(row&&row.packetsReceived>=10&&row.totalAudioEnergy>0)return true;
   }
   return false;
  }),28000)));
 }
 async function hangup(){
  await click(phone,baseline?'.dock [data-do=leave]':'.phActions [data-do=leave]');if(!baseline)await modal(phone,'mediaHang');
  for(const p of [pc,phone])await ui(p,p===phone&&!baseline?'.phActions':'.dock').waitFor({state:'hidden'});
  if(!baseline&&!await ui(phone,'.navlist').isVisible())await click(phone,'[data-do=list30]:visible');
  await ui(phone,'.navlist').waitFor();
 }
 async function directIncoming(answer){
  stage='direct call, '+answer;
  await delay(2700);
  const total=await pc.evaluate(()=>trace.rings.length);
  await click(pc,baseline?'.dial-tools [data-do=join]':'.chatHead [data-do=join]');await incoming(phone).waitFor();
  const sid=await pc.evaluate(n=>trace.rings[n],total);
  assert.match(sid,/^[a-f0-9]{32}$/);
  await modal(phone,answer);
  await wait('No native handled receipt for '+answer,()=>count('pushCallHandled',sid)>0);
  if(answer==='accept'){await audio();await hangup();}
  else await incoming(phone).waitFor({state:'hidden'});
 }
 async function phoneOfflineCall(){
  const previous=call?.id;
  await shut(phone);assert.equal(await phone.locator('#frameLumo').count(),0);
  await ui(pc,'.friend-row .status.online').waitFor({state:'hidden',timeout:24000});
  await click(pc,'.friend-row [data-do=dm]');await click(pc,baseline?'.dial-tools [data-do=join]':'.chatHead [data-do=join]');
  await wait('PC did not send a new offline call',()=>!!call&&call.id!==previous);
  await modal(pc,'close');
  if(!baseline){
   const cancel='.frRinging30 [data-do=cancelDial30][data-val="'+call.id+'"]';
   await ui(pc,cancel).waitFor();assert(!inbox.has(call.id),'Closing the sheet must keep this call alive');
   await click(pc,cancel);
  }
  await wait('No matching cancel from PC',()=>inbox.has(call.id));
 }
 async function restore(){
  const sync=count('pushSync'),stored=count('pushMissedStored'),ack=count('pushOpenAck');
  await phone.goto(url);await phone.bringToFront();await phone.locator('#pinOld').waitFor();
  await ready();await delay(300);
  assert.equal(count('pushMissedStored'),stored);assert.equal(count('pushOpenAck'),ack);
  await quiet();
  await phone.fill('#pinOld',pin);await phone.click('#pinSave');
  await ui(phone,'.my-face .online').waitFor();await wait('Missing sync after unlock',()=>count('pushSync')>sync);
 }
 try{
  phone=await start(true,'Мобильный');url=phone.url();
  other=await start(false,'Алиса');pc=await start(false,'Борис');
  stage='add two real contacts';
  for(const p of [other,pc]){
   await action(phone,'addfriend');await phone.fill('#newName',await p.textContent('#codeText'));await modal(phone,'saveName');
   await click(p,'[data-val=sent]');await action(p,'approveFriend');if(!baseline)await require('./StudioRoutes.cjs').confirmFriend(p);
   await click(p,'[data-val=all]');await ui(p,'.friend-row .status.online').waitFor();
  }
  await click(phone,'[data-val=all]');await wait('Two contacts not online',()=>phone.locator('#frameLumo .friend-row .status.online').count().then(n=>n===2));
  stage='push opt-in';
  if(!baseline)await nav(phone,'account');await action(phone,'settings');await modal(phone,'alerts');
  await ui(phone,'#dialog[open]').waitFor({state:'hidden'});if(!baseline)await nav(phone,'account');await action(phone,'settings');await modal(phone,'pushToggle');
  await wait('Missing caller grant',()=>!!grantHash);await phone.waitForFunction(()=>trace.routes>=2);
  await modal(phone,'close');
  stage='enable local PIN';
  if(!baseline)await nav(phone,'account');await action(phone,'settings');await modal(phone,'access');await modal(phone,'accessPin');
  await phone.fill('#pinNew',pin);await phone.fill('#pinRepeat',pin);await phone.click('#pinSave');
  await ui(phone,'[data-do=accessLock]').waitFor();await modal(phone,'close');
  stage='phone unloaded, caller cancels';
  await phoneOfflineCall();
  console.log('PASS offline call and cancellation from the correct PC while Android WebView is unloaded');
  stage='cold PIN unlock';
  await restore();
  if(baseline){
   await ready();await delay(750);await nav(phone,'calls');await ui(phone,journal).waitFor();
   assert.equal(count('pushMissed'),0);assert.equal(await missed().count(),0);assert.equal(await badge().count(),0);
   await quiet();console.log('REPRODUCED previous Android misses the cancelled call, no journal entry or badge after unlock');
  }else{
   await wait('No journal storage receipt',()=>count('pushMissedStored',call.id)>0);
   await badge().waitFor();assert.equal(await badge().getAttribute('data-count'),'1');
   await replay(call);
   assert.equal(await badge().getAttribute('data-count'),'1');await quiet();
   console.log('PASS PIN unlock and duplicate wake store one missed call, no automatic dial');
   stage='cold notification tap';
   await shut(phone);pending=open('missed',call);await restore();
   await ui(phone,journal).waitFor();await wait('Missed tap not acknowledged',()=>!pending);
   assert.equal(await missed().count(),1);
   assert.match(await missed().first().innerText(),/Борис/);
   assert.match(await missed().first().innerText(),/Аудио/i);
   await wait('No read receipt after journal opened',()=>count('pushMissedRead',call.id)>0);
   await badge().waitFor({state:'detached'});await quiet();
   assert.equal(await incoming(pc).count(),0);assert.equal(await incoming(other).count(),0);
   stage='duplicate after reading';
   await nav(phone,'friends');await click(phone,'[data-val=all]');
   await replay(call);await delay(350);assert.equal(await badge().count(),0);
   await quiet();console.log('PASS cold notification opens the right journal only, read badge stays cleared after replay');
   stage='next two missed offers';
   const video={id:random(),grantHash,at:Date.now(),video:true};
   const second={id:random(),grantHash,at:Date.now(),video:false};
   inbox.set(video.id,video);await replay(second);
   await wait('Wrong missed count for two new calls',async()=>await badge().getAttribute('data-count')==='2');
   await wait('Two contacts not back online',async()=>await phone.locator('#frameLumo .friend-row .status.online').count()===2);
   stage='background callback waits for foreground';
   // No recent WebView gesture should accidentally grant microphone access.
   await phone.waitForFunction(()=>!navigator.userActivation.isActive);
   await sendOpen({...open('callback',second),profile:random()});
   await sendOpen({...open('callback',second),until:Date.now()-1});
   await delay(200);await quiet();
   const callback=open('callback',second);pending=callback;
   await phone.evaluate(()=>notify({type:'background'}));await sendOpen(callback);await delay(450);
   await quiet();assert(pending,'Background callback was consumed without foreground');
   await phone.bringToFront();await phone.evaluate(()=>notify({type:'foreground'}));
   stage='callback rings only the original caller';
   await incoming(pc).waitFor();assert.equal(await incoming(other).count(),0);
   await wait('Callback action not acknowledged',()=>!pending);
   await sendOpen(callback);
   const ids=await rings();assert.equal(ids.length,1);assert.notEqual(ids[0],second.id);
   await modal(pc,'accept');await audio();await hangup();
   assert.deepEqual(await phone.evaluate(()=>trace.callbackAudio),[callback.delivery]);
   await wait('Callback did not mark its own missed call read',()=>count('pushMissedRead',second.id)>0);
   await wait('Callback must leave the unrelated video call unread',async()=>await badge().getAttribute('data-count')==='1');
   assert.equal(count('pushMissedRead',video.id),0);
   await delay(2700);await sendOpen(callback);await delay(750);
   assert.deepEqual(await rings(),ids);assert.equal(await incoming(pc).count(),0);
   assert.equal(await incoming(other).count(),0);
   console.log('PASS callback rings the correct contact once, two-way Opus, count 2 to 1, no redial after replay');
   await directIncoming('decline');await directIncoming('accept');
   stage='journal survives another restart';
   await shut(phone);await restore();await nav(phone,'calls');await ui(phone,journal).waitFor();
   assert.equal(await missed().count(),3);
   assert.equal(await missed().filter({hasText:/Видео/i}).count(),1);
   assert.equal(await phone.locator('#frameLumo .past-call:has-text("Отклонённый")').count(),1);
   assert.equal(await phone.locator('#frameLumo .past-call:has-text("Входящий")').count(),1);
   await badge().waitFor({state:'detached'});await quiet();
   console.log('PASS answered and declined SIDs handled, persistent journal keeps three unique missed calls');
   stage='another PC cancellation for a cold callback';
   await nav(pc,'friends');await click(pc,'[data-val=all]');
   await Promise.all([pc,other].map(p=>ui(p,'.friend-row .status.online').waitFor()));
   await phoneOfflineCall();
   stage='cold callback after PIN';
   const cold=open('callback',call);pending=cold;
   await restore();await incoming(pc).waitFor();
   await wait('Cold callback was not acknowledged',()=>!pending&&count('pushMissedStored',call.id)>0);
   await sendOpen(cold);
   assert.equal(await incoming(other).count(),0);
   const coldIds=await rings();assert.equal(coldIds.length,1);assert.notEqual(coldIds[0],call.id);
   await modal(pc,'accept');await audio();await hangup();
   assert.deepEqual(await phone.evaluate(()=>trace.callbackAudio),[cold.delivery]);
   assert.deepEqual(await rings(),coldIds);
   await wait('Cold callback did not acknowledge the missed call',()=>count('pushMissedRead',call.id)>0);
   await badge().waitFor({state:'detached'});
   await nav(phone,'calls');await ui(phone,journal).waitFor();
   assert.equal(await missed().count(),4);
   assert.equal(await phone.locator('#frameLumo .past-call.is-new').count(),0);
   console.log('PASS cold callback after PIN rings the correct PC once, single missed record and zero unread');
  }
  assert.deepEqual(failures,[]);assert.deepEqual(errors,[]);
 }catch(e){
  console.error('Failed at',stage,'native operations:',events.slice(-15).map(e=>e.op),failures);
  for(const p of [pc,phone])if(p)console.error(p===phone?'phone':'PC',await p.evaluate(()=>{
   const root=document.querySelector('#frameLumo')?.shadowRoot;
   return {rings:window.trace?.rings.length,media:window.trace?.media,callbackAudio:window.trace?.callbackAudio.length,
    tracks:fixture.noise.map(x=>x.track.readyState),voice:fixture.pcs.filter(pc=>pc.getTransceivers().length).map(pc=>pc.connectionState),
    dock:!!root?.querySelector('.dock,.phActions'),dialog:root?.querySelector('#dialog[open]')?.className};
  }).catch(()=>null));
  throw e;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
