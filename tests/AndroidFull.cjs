'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const site=process.env.FR_FULL_WEB,live=process.env.FR_TEST_INTERNET==='1';
const phonePhotos=process.env.FR_PHONE_CHANNEL_PHOTOS==='1';
const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
const click=(p,sel)=>q(p,sel).click();
const action=(p,a,scope='')=>click(p,scope+'[data-do='+a+']:visible');
const show=(p,sel)=>q(p,sel).waitFor();
const modal=(p,a)=>action(p,a,'#dialog[open] ');
const controls=':is(.phActions,.stageDock)';
const dock=async(p,a)=>{
 await action(p,a,a==='stop'?'.capture ':controls+' ');
 if(a==='leave')await modal(p,'mediaHang');
};
async function navigatePage(p,page){
 const target='.navlist [data-val='+page+']';
 if(!await q(p,target).isVisible()&&await p.evaluate(()=>!!window.FrameRoomBack))await p.evaluate(()=>FrameRoomBack());
 await click(p,target);
}
async function phoneSettings(p){
 await navigatePage(p,'account');await action(p,'settings');
}
const shot=async(p,file)=>{
 if(process.env.FR_ANDROID_SHOTS)await p.screenshot({path:path.join(process.env.FR_ANDROID_SHOTS,file+'.png'),animations:'disabled'});
};
// Only the Android OS endpoints and private WebMessagePort are simulated.
// A moving test card goes through the production frame decoder, capture track,
// authenticated show, peer connection, RTP decoder and the regular player.
function guest(phone){
 window.frameRoomFriends=true;window.frameRoomFullMedia=true;
 const c=new MessageChannel(),send=m=>c.port1.postMessage(JSON.stringify(m));
 const handle=raw=>{
  if(typeof raw!=='string'||!raw.startsWith('{'))return;
  const m=JSON.parse(raw);
  if(phone&&m.op?.startsWith('push'))window.testPushOps.push(m.op);
  const reply=e=>setTimeout(()=>phone?send({sid:m.sid,...e}):FrameConnectEvent({sid:m.sid,...e}),4);
  if(phone&&window.testChannel?.port(m,reply))return;
  if(phone&&m.op==='appUpdate'){
   const cmds=window.testUpdates.commands;
   cmds.push(m.command);
   const version='1.2.3';
   reply({type:'appUpdate',status:cmds.length===1?{state:'available',version}:
    {state:'error',version,reason:'blocked'}});
   return;
  }
  if(phone&&window.testCallDevice?.(m,reply))return;
  if(phone&&m.op==='callSettings'){
   window.testAlerts.page=m.page;return;
  }
  if(phone&&m.op==='requestAlerts'){
   window.testAlerts.requests++;reply({type:'alertsPermission',ok:window.testAlerts.grant});return;
  }
  if(phone&&m.op==='retireNotice'){(testAlerts.retired??=[]).push(m);return;}
  if(phone&&m.op==='quickResult'){testAlerts.results.push(m);return;}
  if(phone&&m.op==='privateNotice'){
   const keys={share:'kind,name,op,text,token',clearShare:'kind,op',call:'kind,name,op,remaining,token',message:'kind,name,op,text,token',channel:'kind,name,op,text,token',clearChannel:'kind,op',endCall:'kind,op,token',clear:'kind,op'};
   const art=['avatar','thumb'].filter(k=>Object.hasOwn(m,k));
   if(m.kind==='call')keys.call=['kind','name','op','remaining','token',...art].sort().join(',');
   if(['message','channel'].includes(m.kind))keys[m.kind]=['kind','name','op','text','token','actions','reply','slot','tone',...art,...(m.kind==='channel'&&m.name?['conversation']:[]),...(['sender','text'].includes(m.lock)?['lock']:[])].sort().join(',');
   const ok=Object.keys(m).sort().join(',')===keys[m.kind]&&art.every(k=>/^data:image\/webp;base64,/.test(m[k])&&m[k].length<=4200)&&
    (!['message','channel'].includes(m.kind)||/^[0-9a-f-]{36}$/.test(m.slot)&&typeof m.actions==='boolean'&&typeof m.reply==='boolean')&&
    (!['message','channel'].includes(m.kind)||/^[0-9a-f-]{36}$/.test(m.token)&&Array.from(m.text).length<=160&&!/[\r\n\u202e]/.test(m.text))&&
    (m.kind!=='call'||m.remaining>0&&m.remaining<=32000&&/^[0-9a-f-]{36}$/.test(m.token));
   window.testAlerts.notes.push(ok?m.kind:'unexpected payload');
   window.testAlerts.events.push(m);return;
  }
  if(m.op==='roomInit')reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
   meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
  if(m.op==='roomMeetStart'&&m.resume)reply({type:'meetReady',list:''});
  if(m.op==='roomMic')reply({type:'mic',ok:true});
  if(phone&&m.op==='testNotice'){reply({type:'noticeResult',ok:true});return;}
  if(phone&&m.op==='micStatus'){window.testAlerts.mic=m.stage;return;}
  if(m.op==='mediaRequest')reply({type:'mediaReady',id:m.id,ok:!window.deny,reason:window.deny?'permission':''});
  if(m.op==='saveFile'){
   window.writeResult={bytes:0,ok:true,size:m.size};reply({type:'fileNext',id:m.id});
  }
  if(m.op==='fileChunk'){
   const r=window.writeResult,v=atob(m.chunk);
   r.ok&&=r.bytes===m.offset&&v.length<=24576&&/^X+$/.test(v);
   r.bytes+=v.length;
   reply({type:r.bytes>=r.size?'saved':'fileNext',id:m.id,ok:r.ok});
  }
  if(m.op==='displaySound'&&window.displayID===m.id){
   window.screenGate=m.on;window.audioEpoch=m.epoch;
   if(m.on){
    const data=new Int16Array(3840);
    for(let i=0;i<data.length;i++)data[i]=i%32<16?1536:-1536;
    reply({type:'displayAudio',id:m.id,epoch:m.epoch,pcm:btoa(String.fromCharCode(...new Uint8Array(data.buffer)))});
   }
  }
  if(m.op==='displayAudioConsumed')window.receivedPcm=true;
  if(m.op==='requestDisplay'){
   window.screenRequest=m;window.screenGate=false;
   if(window.deny)return reply({type:'displayEnd',id:m.id});
   window.displayID=m.id;
   window.osStop=()=>{window.displayID=0;reply({type:'displayEnd',id:m.id});};
  }
  if(m.op==='endDisplay')window.displayID=0;
  if(['displayConsumed','requestDisplay'].includes(m.op))setTimeout(()=>{
   if(!window.displayID||m.id!==window.displayID)return;
   const cv=document.createElement('canvas');cv.width=360;cv.height=640;
   const g=cv.getContext('2d');g.fillStyle='#16408d';g.fillRect(0,0,360,640);
   g.fillStyle='#64ffc4';g.fillRect(Date.now()/6%322,68,39,505);
   send({type:'displayFrame',id:m.id,image:cv.toDataURL('image/jpeg',.8).split(',')[1]});
  },63);
 };
 if(phone){
  window.testUpdates={commands:[]};
  window.testPushOps=[];
  window.testAlerts={inject:send,results:[],caps:state=>send({type:'callCapabilities',...state}),grant:false,requests:0,notes:[],events:[],open:(token,kind)=>send({type:'openNotice',token,kind}),respond:(token,action)=>send({type:'callAction',token,action}),lifecycle:fg=>send({type:fg?'foreground':'background'})};
  c.port1.onmessage=e=>handle(e.data);
  addEventListener('load',()=>postMessage('FrameRoomCompanion/1',location.origin,[c.port2]));
 }else{
  window.frameRoomConnect=true;
  window.chrome.webview={postMessage:handle,addEventListener(){}};
 }
 addEventListener('DOMContentLoaded',()=>{
  const routes=FrameFriendPaths;
  window.FrameFriendPaths={...routes,create(o){
   const r=routes.create(o);window.routes=r;window.book=o.book;return r;
  }};
 });
}
async function received(p,audio,video){
 return pollRtc(p,async({audio,video,live})=>{
  const rows=[];
  for(const pc of fixture.pcs){
   if(pc.connectionState!=='connected')continue;
   const s=await pc.getStats();
   for(const row of s.values()){
    if(row.type!=='inbound-rtp')continue;
    const t=s.get(row.transportId);
    if(t?.dtlsState!=='connected'||!t.srtpCipher)continue;
    if(live&&s.get(s.get(t.selectedCandidatePairId)?.localCandidateId)?.candidateType!=='relay')continue;
    if(row.kind==='video'&&row.framesDecoded>=3)rows.push('video');
    if(row.kind==='audio'&&row.totalAudioEnergy>0&&/^audio\/opus$/i.test(s.get(row.codecId)?.mimeType))rows.push('audio');
   }
  }
  return rows.filter(v=>v==='audio').length>=audio&&rows.filter(v=>v==='video').length>=video;
 },{audio,video,live});
}
// Poll the resolved RTC statistics. Some headless WebView fixtures hand
// waitForFunction a truthy Promise whose first resolved value is false.
async function pollRtc(p,check,arg){
 const until=Date.now()+(live?46000:20000);
 do{
  const value=await p.evaluate(check,arg);
  if(value)return value;
  await p.waitForTimeout(90);
 }while(Date.now()<until);
 throw Error('No matching decoded RTC media '+JSON.stringify(arg||{}));
}
// Exercise the full Android WebView code with a simulated lifecycle and a
// private OS port. No profiles, OS permissions or real contacts are used.
async function quickReplies(phone,pc){
 await phone.evaluate(()=>{
  localStorage.setItem('frameroom.calls.setup.1.done','1');
  testAlerts.caps({allowed:true,calls:true,notifications:true});
 });
 await phone.waitForFunction(()=>FrameAndroid.capabilities?.notifications);
 await phoneSettings(phone);await modal(phone,'uiSounds');
 for(const action of ['alerts','phonePreview','phoneQuick','phoneShares'])
  assert.equal(await q(phone,'#dialog [data-do='+action+']').getAttribute('aria-checked'),'true',action);
 await shot(phone,'quick-settings');
 await modal(phone,'close');
 await navigatePage(phone,'friends');await click(phone,'[data-val=all]');await click(phone,'.friend-row [data-do=dm]');
 await phone.fill('#compose','Не трогать черновик');
 await phone.evaluate(()=>testAlerts.lifecycle(false));
 await phone.waitForFunction(()=>!FrameAndroid.visible);
 const send=async text=>{
  await pc.fill('#compose',text);await pc.press('#compose','Enter');
  await phone.waitForFunction(text=>testAlerts.events.at(-1)?.text===text,text);
  return phone.evaluate(()=>testAlerts.events.at(-1));
 };
 const reply=async(token,text,ok)=>{
  const n=await phone.evaluate(({token,text})=>{
   const msg={type:'quickReply',token,text,until:Date.now()+7500};
   testAlerts.inject(msg);testAlerts.inject(msg);return testAlerts.results.length;
  },{token,text});
  await phone.waitForFunction(n=>testAlerts.results.length===n+1,n);
  assert.deepEqual(await phone.evaluate(()=>testAlerts.results.at(-1)),{op:'quickResult',token,ok});
 };
 const one=await send('Вопрос один');
 assert.equal(one.name,'Компьютер');assert(one.actions&&one.reply&&one.avatar);
 const two=await send('Вопрос два');
 assert.equal(one.slot,two.slot);assert.notEqual(one.token,two.token);
 await reply(one.token,'Старое действие',false);
 await reply(two.token,'Буду через пять минут',true);
 await show(pc,'.entry:has-text("Буду через пять минут")');
 assert.equal(await q(phone,'#compose').inputValue(),'Не трогать черновик');
 assert.equal(await pc.locator('#frameLumo .history .entry:has-text("Старое действие")').count(),0);
 assert.equal(await pc.locator('#frameLumo .history .entry:has-text("Буду через пять минут")').count(),1);
 assert.equal(await phone.evaluate(()=>testPushOps.length),0);
 const third=await send('Длина');
 await reply(third.token,'Я'.repeat(501),false);
 await phone.evaluate(()=>testAlerts.lifecycle(true));await phone.waitForFunction(()=>FrameAndroid.visible);
 await action(pc,'join','.topbar ');await modal(phone,'accept');
 await Promise.all([phone,pc].map(p=>received(p,1,0)));
 await phone.evaluate(()=>testAlerts.lifecycle(false));await phone.waitForFunction(()=>!FrameAndroid.visible);
 await dock(pc,'share');await modal(pc,'systemSource');await show(pc,'.fr-preview');await modal(pc,'start');
 await phone.waitForFunction(()=>testAlerts.notes.includes('share'),null,{timeout:8000});
 await show(phone,'.call-offer img[data-screen]:visible');
 const offers=await phone.evaluate(()=>testAlerts.events.filter(m=>m.kind==='share'));
 assert.equal(offers.length,1);
 assert.equal(offers[0].name,'Компьютер');
 assert.equal(await phone.evaluate(()=>testPushOps.length),0);
 await dock(pc,'stop');await dock(pc,'leave');
 await q(phone,controls+' [data-do=mic]').waitFor({state:'hidden'});
 console.log('PASS one named sharing notice per direct show, no cloud operation');
 await phone.evaluate(()=>testAlerts.lifecycle(true));await phone.waitForFunction(()=>FrameAndroid.visible);
 await phoneSettings(phone);await modal(phone,'uiSounds');
 await modal(phone,'phoneQuick');await phone.waitForFunction(()=>book().phoneQuick===false);
 await modal(phone,'phoneShares');await phone.waitForFunction(()=>book().phoneShares===false);
 await modal(phone,'close');
 await phone.evaluate(()=>testAlerts.lifecycle(false));await phone.waitForFunction(()=>!FrameAndroid.visible);
 const four=await send('После отключения');assert.equal(four.reply,false);
 await reply(four.token,'Не отправлять',false);
 assert.equal(await phone.evaluate(()=>testAlerts.requests),0);
 console.log('PASS automatic Android notifications after grant, name, direct reply once, stale token and length, draft, opt-out, no push');
}
async function noticeThreads(phone,pc,other){
 await phone.evaluate(()=>{
  localStorage.setItem('frameroom.calls.setup.1.done','1');
  testAlerts.caps({allowed:true,calls:true,notifications:true,channels:true,messages:true});
 });
 await navigatePage(phone,'friends');
 await action(phone,'addfriend');await phone.fill('#newName',await other.textContent('#codeText'));await modal(phone,'saveName');
 await click(other,'[data-val=sent]');await action(other,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(other);
 await click(other,'[data-val=all]');await show(other,'.friend-row .status.online');await click(other,'.friend-row [data-do=dm]');
 await phoneSettings(phone);await modal(phone,'uiSounds');
 await click(phone,'.noticeTools30:not(.noticeHealth30)>summary');
 const tones=phone.locator('#frameLumo .noticeTone30 select');
 await tones.first().waitFor();assert.equal(await tones.count(),2);
 const tone=q(phone,'.noticeTone30:has-text("Компьютер") select');
 await tone.press('End');await tone.press('ArrowUp');await tone.press('Tab');
 assert.equal(await tone.inputValue(),'2');
 await tone.evaluate(t=>t.scrollIntoView({block:'center'}));await shot(phone,'tone-rules');
 await click(phone,'.noticeHealth30>summary');await show(phone,'.noticeCheck30:has-text("Разрешение Android")');
 await phone.evaluate(()=>testAlerts.caps({allowed:true,calls:true,notifications:true,channels:true,messages:false}));
 await show(phone,'.noticeCheck30.warn:has-text("Личные сообщения")');
 await q(phone,'.noticeButtons30').scrollIntoViewIfNeeded();await shot(phone,'health');
 await phone.evaluate(()=>testAlerts.caps({allowed:true,calls:true,notifications:true,channels:true,messages:true}));
 await modal(phone,'close');
 const focus=async visible=>{
  await phone.evaluate(v=>testAlerts.lifecycle(v),visible);await phone.waitForFunction(v=>FrameAndroid.visible===v,visible);
 };
 const send=async(p,text)=>{
  await p.fill('#compose',text);await p.press('#compose','Enter');
  await phone.waitForFunction(t=>testAlerts.events.some(x=>x.text===t),text);
  return phone.evaluate(t=>testAlerts.events.find(x=>x.text===t),text);
 };
 const use=async(item,verb,text='',ok=true)=>{
  const n=await phone.evaluate(({token,verb,text})=>{
   const m={type:'quickReply',action:verb,token,text,until:Date.now()+7500};
   testAlerts.inject(m);testAlerts.inject(m);return testAlerts.results.length;
  },{token:item.token,verb,text});
  await phone.waitForFunction(n=>testAlerts.results.length===n+1,n);
  assert.deepEqual(await phone.evaluate(()=>testAlerts.results.at(-1)),{op:'quickResult',token:item.token,ok});
 };
 await focus(false);
 const first=await send(pc,'Один диалог'),second=await send(other,'Другой диалог');
 assert.notEqual(first.slot,second.slot);assert.equal(first.tone,2);assert.equal(second.tone,0);
 await use(first,'read');await show(pc,'.entry:has-text("Один диалог") .msg-state.read');
 await phone.waitForFunction(token=>testAlerts.retired?.some(m=>m.token===token&&m.latest),first.token);
 await use(second,'reply','Только второму');
 await show(other,'.entry:has-text("Только второму")');assert.equal(await pc.locator('.entry:has-text("Только второму")').count(),0);
 await action(pc,'attach');
 const [pick]=await Promise.all([pc.waitForEvent('filechooser'),action(pc,'attachPhoto')]);
 const data=await pc.evaluate(()=>{const c=document.createElement('canvas');c.width=90;c.height=90;
  const ctx=c.getContext('2d');ctx.fillStyle='orange';ctx.fillRect(0,0,90,90);return c.toDataURL().split(',')[1];});
 await pick.setFiles({name:'Фото.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});await action(pc,'send');
 await phone.waitForFunction(()=>testAlerts.events.some(m=>m.thumb?.startsWith('data:image/webp;base64,')));
 const photo=await phone.evaluate(()=>testAlerts.events.find(m=>m.thumb));
 assert(photo.avatar&&photo.tone===2);
 await use(photo,'snooze');await pc.fill('#compose','Тихо');await pc.press('#compose','Enter');
 await pc.waitForTimeout(800);assert(!await phone.evaluate(()=>testAlerts.events.some(m=>m.text==='Тихо')));
 console.log('PASS two independent conversations, sender-specific sound, thumbnail, read boundary and one-hour mute');
 await focus(true);await phone.setViewportSize({width:1100,height:690});
 for(const p of [pc,phone])await navigatePage(p,'channels');
 await action(pc,'newgroup');await pc.fill('#newName','Наши');await modal(pc,'saveName');
 await action(pc,'more');await action(pc,'addMembers');await click(pc,'#dialog [data-do=select]:has-text("Мобильный")');
 await modal(pc,'saveMembers');
 const channel='.channels-tree .channel-row[data-channel-key]:has-text("Общий") .jump';
 await show(phone,channel);await click(pc,channel);
 await phoneSettings(phone);await modal(phone,'uiSounds');
 await click(phone,'.noticeTools30:not(.noticeHealth30)>summary');
 const groupTone=q(phone,'.noticeTone30:has-text("Наши") select');
 await groupTone.press('End');await groupTone.press('Tab');
 await modal(phone,'close');await navigatePage(phone,'channels');await show(phone,channel);await focus(false);
 const group=await send(pc,'Сообщение группы');
 assert.equal(group.kind,'channel');assert(group.actions&&group.reply);assert.equal(group.tone,3);
 assert.equal(group.name,'Компьютер');assert.equal(group.conversation,'Наши · Общий');
 await use(group,'reply','Вижу в группе');await show(pc,'.entry:has-text("Вижу в группе")');
 assert.equal(await pc.locator('.entry:has-text("Вижу в группе")').count(),1);
 const stale=await send(pc,'Изменение группы');
 await click(pc,'.channels-tree [data-do=newchannel]');await pc.fill('#newName','Другой канал');await modal(pc,'saveName');
 await show(phone,'.channels-tree .channel-row:has-text("Другой канал")');
 await use(stale,'reply','Не в новую версию',false);
 await click(pc,channel);
 const again=await send(pc,'Правило канала');await use(again,'snooze');
 await pc.fill('#compose','Без оповещения');await pc.press('#compose','Enter');await pc.waitForTimeout(700);
 assert(!await phone.evaluate(()=>testAlerts.events.some(m=>m.text==='Без оповещения')));
 assert.deepEqual(await phone.evaluate(()=>testPushOps),[]);
 console.log('PASS group reply once via the normal peer queue, group tone, scoped pause, no relay operations');
}
async function checkAlerts(phone,pc){
 const direct=async()=>{
  if(await q(phone,'#compose').isVisible())return;
  await navigatePage(phone,'friends');await click(phone,'[data-val=all]');
  await click(phone,'.friend-row [data-do=dm]');await show(phone,'#compose');
 };
 const notes=()=>phone.evaluate(()=>window.testAlerts.notes);
 const focus=async fg=>{
  await phone.evaluate(fg=>window.testAlerts.lifecycle(fg),fg);
  await phone.waitForFunction(fg=>FrameAndroid.foreground===fg,fg);
 };
 const toggle=async ok=>{
  const requests=await phone.evaluate(ok=>{
   testAlerts.grant=ok;return testAlerts.requests;
  },ok);
  await phoneSettings(phone);await modal(phone,'alerts');
  if(ok!=null)await phone.waitForFunction(n=>testAlerts.requests===n+1,requests);
  await phone.waitForFunction(value=>!!book().phoneAlerts===value,!!ok);
  await phone.evaluate(()=>{document.getElementById('flash').hidden=true;});
 };
 const message=async text=>{
  await pc.fill('#compose',text);await pc.press('#compose','Enter');
  await show(phone,'.entry:has-text("'+text+'")');
 };
 await phoneSettings(phone);await modal(phone,'soundSettings');
 await show(phone,'#voiceMicVolume');
 assert.equal(await q(phone,'#dialog [data-do=voice-ptt]:has-text("Ctrl")').count(),0,'No desktop keyboard-only audio mode');
 await show(phone,'#dialog [data-do=voice-ptt]:has-text("Говорить по нажатию")');
 const micStage=stage=>phone.waitForFunction(stage=>testAlerts.mic===stage,stage);
 const mics=()=>phone.evaluate(()=>fixture.noise.filter(t=>t.track.readyState==='live').length);
 assert.equal(await mics(),0);
 await phone.evaluate(()=>window.deny=true);await modal(phone,'testMic');await micStage('failed');
 assert.match(await q(phone,'#micCheckHint').textContent(),/Разрешения/);
 assert.equal(await mics(),0,'No microphone on denial');
 await phone.evaluate(()=>window.deny=false);
 await modal(phone,'testMic');await micStage('listening');
 await shot(phone,'mic-check');
 await micStage('signal');assert.equal(await mics(),0,'Stops after signal');
 await phone.evaluate(()=>{window.originalNode=window.AudioWorkletNode;
  window.AudioWorkletNode=class{constructor(){throw Error('WebView worklet unavailable');}};
 });
 await modal(phone,'testMic');await micStage('listening');await micStage('signal');
 await phone.evaluate(()=>window.AudioWorkletNode=window.originalNode);
 assert.equal(await mics(),0,'WebView fallback releases synthetic input');
 await modal(phone,'testMic');await micStage('listening');await focus(false);
 await micStage('stopped');assert.equal(await mics(),0,'Background releases input');await focus(true);
 console.log('PASS microphone denial, retry, synthetic signal, WebView fallback, timeout and background cleanup');
 await modal(phone,'close');await direct();
 await action(phone,'more','.topbar ');
 await show(phone,'[data-do=share]:visible');
 assert.equal(await q(phone,'[data-do=site]:visible').count(),0,'No desktop site capture on phone');
 await phone.keyboard.press('Escape');
 await toggle(false);await direct();
 await focus(false);await message('Без разрешения');
 await phone.waitForTimeout(360);assert.deepEqual(await notes(),[]);
 await focus(true);await toggle(true);
 const cap=state=>phone.evaluate(state=>testAlerts.caps({notifications:true,calls:true,xiaomi:true,allowed:false,...state}),state);
 await cap({});
 await show(phone,'#dialog.call-guide[open]');
 await shot(phone,'call-setup');
 assert.equal(await phone.evaluate(()=>testAlerts.page),undefined,'No settings navigation without tap');
 await click(phone,'#dialog [data-do=callSettings][data-val=device]');
 await phone.waitForFunction(()=>testAlerts.page==='device');
 await modal(phone,'guideXiaomi');await cap({calls:false});
 await click(phone,'#dialog [data-do=callSettings][data-val=calls]');
 await phone.waitForFunction(()=>testAlerts.page==='calls');
 await cap({});await click(phone,'#dialog [data-do=callSettings][data-val=full]');
 await phone.waitForFunction(()=>testAlerts.page==='full');
 await cap({allowed:true});await show(phone,'[data-do=guideDone]:has-text("Готово")');
 await modal(phone,'guideDone');await cap({allowed:true});
 await phoneSettings(phone);await modal(phone,'callGuide');
 await show(phone,'[data-do=guideDone]:has-text("Готово")');
 await modal(phone,'close');
 // Simulate an upgrade from the first Xiaomi guide. No grant was stored.
 await phone.evaluate(()=>{localStorage.removeItem('frameroom.calls.setup.1.full');testAlerts.page=null;});
 await cap({allowed:false});
 await show(phone,'#dialog.call-guide[open] .call-intro:has-text("Открыть доступ")');
 assert.equal(await phone.evaluate(()=>testAlerts.page),null,'Settings never open automatically');
 await shot(phone,'restore-calls');
 await modal(phone,'guideDone');await cap({allowed:false});
 await phone.waitForTimeout(160);
 assert.equal(await q(phone,'#dialog.call-guide[open]').count(),0,'Do not nag after deferral');
 await cap({allowed:true});await focus(false);
 await cap({allowed:false});await phone.waitForTimeout(160);
 assert.equal(await q(phone,'#dialog.call-guide[open]').count(),0,'Background stays undisturbed');
 await focus(true);await phone.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await show(phone,'#dialog.call-guide[open] .call-intro:has-text("Открыть доступ")');
 await cap({allowed:true});await show(phone,'[data-do=guideDone]:has-text("Готово")');
 await modal(phone,'guideDone');
 console.log('PASS Android guide, Xiaomi manual check, channel priority, recheck on return and grant loss');
 await phoneSettings(phone);await modal(phone,'developer');await modal(phone,'testNotice');
 await show(phone,'#noticeResult:has-text("шторку")');await modal(phone,'close');await direct();
 await message('В открытом приложении');
 await phone.waitForTimeout(360);assert.deepEqual(await notes(),[]);
 await focus(false);await message('Только адресату');
 await phone.waitForFunction(()=>testAlerts.notes.includes('message'));
 assert.deepEqual(await notes(),['message']);
 const packet=()=>phone.evaluate(()=>testAlerts.events.at(-1));
 const first=await packet();
 assert.deepEqual(first,{op:'privateNotice',kind:'message',name:'Компьютер',text:'Только адресату',token:first.token,
  slot:first.slot,avatar:first.avatar,actions:true,reply:true,tone:0});assert(first.avatar);
 await focus(true);
 await navigatePage(phone,'friends');
 await phone.evaluate(()=>testAlerts.open(crypto.randomUUID(),'message'));
 await show(phone,'.friend-row');
 await phone.evaluate(key=>testAlerts.open(key,'message'),first.token);
 await show(phone,'.entry:has-text("Только адресату")');
 await pc.waitForTimeout(750);
 await focus(false);await action(pc,'video','.topbar ');await modal(pc,'startVideo');
 await phone.waitForFunction(()=>testAlerts.notes.includes('call'));
 const current=await packet();
 assert.equal(current.name,'Компьютер');assert(current.avatar);
 const wrong=()=>phone.evaluate(()=>testAlerts.respond(crypto.randomUUID(),'decline'));
 await wrong();await phone.waitForTimeout(120);
 assert.deepEqual(await notes(),['message','call']);
 await focus(true);
 const area=await q(phone,'#dialog.personal-incoming[open]').boundingBox();
 assert.deepEqual(area,{x:0,y:0,...phone.viewportSize()},'Full-screen in-app call after returning from the lock screen');
 for(const a of ['accept','decline'])await show(phone,'#dialog.personal-incoming[open] [data-do='+a+']');
 await shot(phone,'incoming');
 assert.equal(await q(phone,'#dialog .close-dialog:visible').count(),0,'Only explicit call actions');
 assert.equal(await phone.evaluate(()=>FrameRoomBack()),true);
 await show(phone,'#dialog.personal-incoming[open]');
 await phone.evaluate(key=>testAlerts.respond(key,'answer'),current.token);
 await phone.waitForFunction(()=>testAlerts.notes.includes('endCall'));
 await dock(phone,'leave');
 await pc.waitForFunction(()=>!document.querySelector('#frameLumo').shadowRoot.querySelector('.dock'));
 assert.deepEqual(await notes(),['message','call','endCall']);
 // Use a landscape tablet layout so the channel tree and its unread counter stay visible.
 await phone.setViewportSize({width:1100,height:690});
 const channel='.channels-tree .channel-row[data-channel-key]:has-text("Общий")';
 for(const p of [phone,pc])await navigatePage(p,'channels');
 await action(pc,'newgroup');await pc.fill('#newName','Без облака');await modal(pc,'saveName');
 await action(pc,'more');await action(pc,'addMembers');await click(pc,'#dialog [data-do=select]:has-text("Мобильный")');
 await modal(pc,'saveMembers');await show(phone,channel);
 await click(pc,channel+' .jump');
 await show(phone,channel+' [data-alert=all]');
 await phone.evaluate(()=>{
  const start=AudioBufferSourceNode.prototype.start;
  window.testAlerts.cues=[];
  AudioBufferSourceNode.prototype.start=function(...args){
   if(this.buffer&&!this.testMicSource)testAlerts.cues.push(Math.round(this.buffer.duration*1000));
   return start.apply(this,args);
  };
 });
 await focus(false);
 await pc.fill('#compose','Прямая доставка');await pc.press('#compose','Enter');
 await show(phone,channel+' .channel-unread');
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='channel');
 const post=await packet();assert.equal(post.text,'Прямая доставка');
 assert.equal(post.name,'Компьютер');assert.match(post.conversation,/Общий/);
 await pc.fill('#compose','@Мо');await click(pc,'#mentionList [data-do=mention]:has-text("Мобильный")');
 await pc.keyboard.insertText('ты тут?');await pc.press('#compose','Enter');
 await show(phone,channel+' .mention-badge');
 await phone.waitForFunction(()=>testAlerts.notes.filter(k=>k==='channel').length===2);
 const mention=await packet();
 await focus(true);await phone.waitForTimeout(1250);
 assert.deepEqual(await phone.evaluate(()=>testAlerts.cues),[],'No background or catch-up channel cue');
 const expected=['message','call','endCall','channel','channel'];
 assert.deepEqual(await notes(),expected,'One Android alert per fresh channel event');
 await pc.fill('#compose','Снова на связи');await pc.press('#compose','Enter');
 await phone.waitForFunction(()=>testAlerts.cues.includes(82));
 await phone.evaluate(key=>testAlerts.open(key,'channel'),mention.token);
 await show(phone,'.entry:has-text("Прямая доставка")');
 await show(phone,'.entry:has-text("Снова на связи")');
 assert.deepEqual(await notes(),expected);
 await click(phone,'.roomUtility [data-do=channelAlerts]');
 await phone.locator('#frameLumo #dialog [data-id="G06.mode"]').selectOption('mentions');
 await click(phone,'#dialog [data-id="G06.done"]');
 await focus(false);await message('Без упоминания');
 await phone.waitForTimeout(400);assert.deepEqual(await notes(),expected);
 await focus(true);await click(phone,'.roomUtility [data-do=channelAlerts]');
 await phone.locator('#frameLumo #dialog [data-id="G06.mode"]').selectOption('all');
 await click(phone,'#dialog [data-id="G06.done"]');
 await pc.evaluate(()=>{
  const p=FrameFriendNetwork.prototype,send=p.send;
  p.send=function(id,envelope){
   if(envelope.op==='chat'&&envelope.body?.body?.text==='Из очереди')
    envelope={...envelope,body:{...envelope.body,body:{...envelope.body.body,quiet:true}}};
   return send.call(this,id,envelope);
  };
 });
 await focus(false);await message('Из очереди');
 await phone.waitForTimeout(480);assert.deepEqual(await notes(),expected,'No alert for a replay');
 await focus(true);await phoneSettings(phone);await modal(phone,'phoneChannels');await modal(phone,'close');
 await navigatePage(phone,'channels');await click(phone,channel+' .jump');
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='clearChannel');
 await focus(false);await message('Каналы выключены');
 await phone.waitForTimeout(420);assert.deepEqual(await notes(),[...expected,'clearChannel']);
 await focus(true);
 // Rejected and cancelled calls must not answer later rings.
 await pc.waitForTimeout(2700);
 for(const p of [phone,pc])await navigatePage(p,'friends');
 for(const p of [phone,pc]){await click(p,'[data-val=all]');await click(p,'.friend-row [data-do=dm]');}
 for(const mode of ['sender','text']){
  await phoneSettings(phone);await q(phone,'#lockPreview').selectOption(mode);
  if(mode==='sender'){
   await phone.setViewportSize({width:390,height:844});
   await q(phone,'#lockPreview').evaluate(node=>node.scrollIntoView({block:'center'}));
   await shot(phone,'lock-options');
  }
  await modal(phone,'close');await direct();
  await phone.setViewportSize({width:1100,height:690});await focus(false);await message(mode==='sender'?'Проверка имени':'Проверка текста');
  await phone.waitForFunction(mode=>testAlerts.events.at(-1)?.lock===mode,mode);
  assert.equal((await packet()).name,'Компьютер');
  await focus(true);
 }
 await phoneSettings(phone);await modal(phone,'phonePreview');
 assert(await q(phone,'#lockPreview').isHidden());
 assert.equal(await phone.evaluate(()=>book().phoneLock),'hidden');
 assert.equal(await q(phone,'#dialog [data-do=phoneCaller]').getAttribute('aria-checked'),'true');
 await modal(phone,'phoneCaller');await modal(phone,'close');await direct();
 await focus(false);
 await message('Скрытый текст');
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='message');
 const hidden=await packet();
 assert.deepEqual(hidden,{op:'privateNotice',kind:'message',name:'',text:'',token:hidden.token,slot:hidden.slot,actions:false,reply:false,tone:0});
 await action(pc,'video','.topbar ');await modal(pc,'startVideo');
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='call');
 const next=await packet();assert.equal(next.name,'');assert.notEqual(next.token,current.token);
 await phone.evaluate(key=>testAlerts.respond(key,'answer'),current.token);
 await phone.waitForTimeout(100);assert.equal((await packet()).kind,'call');
 await phone.evaluate(key=>testAlerts.respond(key,'decline'),next.token);
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='endCall');
 assert.equal((await packet()).token,next.token);
 await focus(true);
 await phone.waitForFunction(()=>!document.querySelector('#frameLumo').shadowRoot.querySelector('#dialog.personal-incoming[open],.phActions,.stageDock'));
 await phoneSettings(phone);await pc.waitForTimeout(2700);
 await action(pc,'join','.topbar ');
 const overlay=q(phone,'dialog.frIncoming:modal');
 await overlay.waitFor();
 assert.deepEqual(await overlay.boundingBox(),{x:0,y:0,...phone.viewportSize()});
 await phone.evaluate(()=>FrameRoomBack());
 await overlay.locator('[data-do=decline]').click();
 await overlay.waitFor({state:'hidden'});
 await show(phone,'#dialog[open] [data-do=alerts]');
 await modal(phone,'close');
 await toggle(null);
 await phone.waitForFunction(()=>testAlerts.notes.at(-1)==='clear');
 assert.equal(await phone.evaluate(()=>testAlerts.requests),2);
 console.log('PASS Android permission, personal previews and redaction, incoming card, scoped accept/decline, direct channel, quiet replays, tap navigation, online cues, disable');
}
// Observe the real friend data channel. The only replacement for the download
// path is the Android document picker and output stream on the native side.
function channelSink(){
 const log=window.testChannel={parts:0,legacy:0,saves:[],failure:'',blobs:new Map()},images=new Set();
 const originalURL=URL.createObjectURL.bind(URL);
 URL.createObjectURL=blob=>{
  const url=originalURL(blob);
  if(blob.type==='image/jpeg')log.blobs.set(url,blob);
  return url;
 };
 const send=RTCDataChannel.prototype.send;
 RTCDataChannel.prototype.send=function(data){
  if(typeof data==='string'&&data.startsWith('{')){
   const p=JSON.parse(data).pipe?.['screen-friends-v4']?.p;
   const packet=p?.op==='chat'?p.body:p;
   if(packet?.op==='channelFile'&&packet.kind==='part')log.parts++;
   if(packet?.op==='begin'&&packet.body?.a&&packet.body.file?.type==='image/jpeg')images.add(packet.tag);
   if((packet?.op==='part'||packet?.op==='begin'&&packet.body?.file)&&!images.has(packet.tag))log.legacy++;
  }
  return send.call(this,data);
 };
 log.port=(m,reply)=>{
  if(m.op==='saveFile'||m.op==='fileChunk'){log.legacy++;return true;}
  if(!['channelOpen','channelWrite','channelClose','channelAbort'].includes(m.op))return false;
  let file=log.saves.at(-1);
  const result=state=>reply({type:'channelSaved',state,id:m.id,offset:file?.offset||0});
  if(m.op==='channelOpen'&&(!file||file.closed)){
   file={name:m.name,id:m.id,size:m.size,offset:0,chunks:[],closed:false};
   log.saves.push(file);result('opened');return true;
  }
  if(file&&!file.closed&&file.id===m.id&&file.offset===m.offset){
   if(m.op==='channelWrite'){
    const raw=atob(m.chunk);
    if(raw.length&&raw.length<=12288&&file.offset+raw.length<=file.size){
     file.chunks.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));
     file.offset+=raw.length;result('written');return true;
    }
   }
   if(m.op==='channelClose'&&file.offset===file.size){
    file.closed=true;result('closed');return true;
   }
  }
  log.failure='Unexpected '+m.op+' at offset '+m.offset;
  result(m.op==='channelAbort'?'aborted':'failed');return true;
 };
}
async function phoneChannelPhotos(a,b,stage){
 const phones=[a,b],both=fn=>Promise.all(phones.map(fn));
 const external=[];
 for(const p of phones)p.on('request',r=>{
  const u=new URL(r.url());
  if(/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1')external.push(u.hostname);
 });
 stage('two Androids, private call');
 await action(a,'join','.topbar ');await modal(b,'accept');
 await both(p=>received(p,1,0));await dock(a,'leave');
 await both(p=>q(p,controls).waitFor({state:'hidden'}));
 console.log('PASS Android to Android private Opus call and hangup');
 stage('create group and voice channel');
 await both(async p=>{
  await p.setViewportSize({width:1100,height:690});
  await navigatePage(p,'channels');
 });
 await action(a,'newgroup');await a.fill('#newName','Друзья');await modal(a,'saveName');
 await action(a,'more');await action(a,'addMembers');
 await click(a,'#dialog [data-do=select]:has-text("Второй")');await modal(a,'saveMembers');
 await show(b,'.group-indent .channel-section.text');
 await navigatePage(a,'channels');
 await click(a,'.group-block [data-do=newchannel]');await click(a,'#dialog [data-do=kind][data-val=voice]');
 await a.fill('#newName','Игровая');await modal(a,'saveName');await show(a,'.voice-lobby');
 const channel='.group-indent .channel-item:has-text("Игровая")';
 stage('join voice channel');
 await navigatePage(a,'channels');
 await click(a,channel+' .jump');await show(a,controls);
 await show(b,channel+' .channel-person:has-text("Мобильный")');await click(b,channel+' [data-do=join]');
 await both(p=>received(p,1,0));
 console.log('PASS Android owner and guest, channel Opus in both directions');
 stage('open channel chat');
 await both(async p=>{
  await p.setViewportSize({width:390,height:844});
  await dock(p,'toggleChat');await show(p,'.rail-chat #compose');
 });
 const snapshot=()=>both(p=>pollRtc(p,async()=>{
  for(const [id,pc] of fixture.pcs.entries()){
   if(pc.connectionState!=='connected')continue;
   const r=await fixture.report(pc);
   if(r)return {id,packets:r.packetsReceived,energy:r.totalAudioEnergy};
  }
  return false;
 }));
 const activity=()=>both(p=>p.evaluate(()=>{
  const {parts,legacy,saves,failure}=testChannel;
  return {parts,legacy,saves:saves.length,failure};
 }));
 let before=await snapshot(),previous=await activity();
 for(const [from,to,label,color] of [[a,b,'Owner.jpg','red'],[b,a,'Guest.jpg','blue'],[a,b,'Blocks.bin','']]){
  stage('offer '+label);
  const buffer=color?Buffer.from(await from.evaluate(color=>{
   const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
   const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,640,360);
   ctx.fillStyle='white';for(let i=80;i<640;i+=9)ctx.fillRect(i,0,3,360);
   return canvas.toDataURL('image/jpeg',.9).split(',')[1];
  },color),'base64'):require('node:crypto').randomBytes(8*1024*1024+1);
  await action(from,'attach','.rail-chat ');
  const [chooser]=await Promise.all([from.waitForEvent('filechooser'),action(from,color?'attachPhoto':'attachFile')]);
  await chooser.setFiles({name:label,mimeType:color?'image/jpeg':'application/octet-stream',buffer});
  await action(from,'send','.rail-chat ');
  if(color){
   const photo=q(to,'.rail-chat .entry:not(.mine) .picture img[alt="'+label+'"]');
   await photo.waitFor();
   const decoded=await photo.evaluate(async img=>{
    await img.decode();
    const ctx=document.createElement('canvas').getContext('2d');ctx.drawImage(img,0,0);
    const [red,,blue]=ctx.getImageData(20,20,1,1).data;
    const blob=testChannel.blobs.get(img.src);
    return {width:img.naturalWidth,height:img.naturalHeight,red,blue,bytes:blob.size,
     hash:btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))))};
   });
   assert.deepEqual([decoded.width,decoded.height],[640,360]);
   assert(color==='red'?decoded.red>decoded.blue+150:decoded.blue>decoded.red+150);
   assert.equal(decoded.bytes,buffer.length);
   assert.equal(decoded.hash,require('node:crypto').createHash('sha256').update(buffer).digest('base64'));
   assert.equal(await q(to,'.rail-chat .channel-file').count(),0);
   await photo.click();await show(to,'#dialog img.lightbox');await to.keyboard.press('Escape');
   assert.deepEqual(await activity(),previous,'Viewing an image must not save a file');
   const after=await snapshot();
   after.forEach((r,i)=>{assert.equal(r.id,before[i].id);assert(r.packets>before[i].packets&&r.energy>before[i].energy);});
   before=after;
   console.log('PASS '+label+' inline, original pixels, zoom, no automatic file download and two Opus streams');
   continue;
  }
  const row=q(to,'.rail-chat .entry:not(.mine):has(.channel-file:has-text("'+label+'"))');
  const download=row.locator('[data-do=channelDownload]');
  await download.waitFor();assert.equal((await download.innerText()).trim(),'Скачать');
  const size=(await row.locator('.channel-file').innerText()).match(/(\d+(?:[.,]\d+)?)\s*(КиБ|МиБ)/);
  const unit=buffer.length>=1024**2?['МиБ',1024**2]:['КиБ',1024];
  assert(size&&size[2]===unit[0]&&Math.abs(Number(size[1].replace(',','.'))-buffer.length/unit[1])<.01,'Incorrect file size');
  // Leave the card untouched for several transport ticks to catch eager downloads.
  await to.waitForTimeout(350);
  assert.equal(await row.locator('.picture img').count(),0);
  assert.deepEqual(await activity(),previous,'File data or save request before download click');
  if(!color)await shot(to,'channel-offer');
  stage('download '+label);
  await to.bringToFront();await download.click();
  assert.deepEqual(await activity(),previous,'No bytes before confirming download');
  await to.locator('#frameLumo #dialog [data-id="C07.begin"]').click();
  await to.waitForFunction(name=>testChannel.failure||testChannel.saves.some(f=>f.name===name&&f.closed),label,{timeout:45000});
  const current=await activity(),tx=phones.indexOf(from),rx=phones.indexOf(to);
  assert.equal(current[tx].parts-previous[tx].parts,Math.ceil(buffer.length/12288),'Incorrect number of direct channelFile parts');
  for(const [i,record] of current.entries()){
   assert.equal(record.failure,'');assert.equal(record.legacy,0);
   assert.equal(record.saves,previous[i].saves+Number(i===rx));
  }
  previous=current;
  if(!color)await shot(to,'channel-saved');
  const saved=await to.evaluate(async()=>{
   const file=testChannel.saves.at(-1),blob=new Blob(file.chunks);
   const result={name:file.name,size:file.size,bytes:blob.size,
    hash:btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))))};
   return result;
  });
  assert.equal(saved.name,label);assert.equal(saved.size,buffer.length);assert.equal(saved.bytes,buffer.length);
  assert.equal(saved.hash,require('node:crypto').createHash('sha256').update(buffer).digest('base64'));
  const after=await snapshot();
  after.forEach((r,i)=>{
   assert.equal(r.id,before[i].id);assert(r.packets>before[i].packets&&r.energy>before[i].energy);
  });
  before=after;
  console.log('PASS '+label+' offer only, exact bytes saved after click, same two Opus streams still receiving audio');
 }
 for(const p of phones)assert.deepEqual(await p.evaluate(()=>testPushOps),[]);
 assert.deepEqual(external,[]);
 console.log('PASS zero native push operations and zero external HTTP requests');
}
async function run(){
 if(phonePhotos)assert(!live,'Phone channel photo test is offline only');
 assert(site,'Set FR_FULL_WEB to the staged mobile-android/StageFull.ps1 directory');
 const {participant,browser,server,errors}=await openClients(true,live);
 let step='launch',a,b;
 try{
  async function start(phone,name){
   const p=await participant(name,{hybrid:true,friends:true,androidWeb:phone?site:undefined});
   if(phone&&(!phonePhotos||!a))a=p;else b=p;
   p.setDefaultTimeout(live?46000:20000);
   if(phonePhotos)await p.addInitScript(channelSink);
   await p.addInitScript(guest,phone);await p.reload();
   await show(p,'[data-do=setup]');
   if(phone)await shot(p,'start');
   await action(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
   await show(p,'.my-face .online');await click(p,'.navlist [data-val=friends]');
   assert.equal(await q(p,'[data-do=meshTalk]:visible').count(),0);
   await p.waitForFunction(()=>!!window.routes);
   if(phone)assert(await p.evaluate(()=>!!window.FrameAndroid&&!!window.frameRoomAndroid));
   return p;
  }
  if(!live&&!phonePhotos){
   step='legacy profile and chat';
   const p=await participant('Upgrade',{hybrid:true,friends:true,androidWeb:site});
   await show(p,'[data-do=setup]');
   const id=await p.evaluate(async()=>{
    const {profile,random,saveProfile}=createFrameProfiles();
    const {identity,book}=await profile('Профиль телефона',6,null,true);
    const friend=random(16),at=Date.now()-10000;
    book.contacts[friend]={state:'friend',name:'Архив',face:2,at};
    book.directHistory={[friend]:[
      {id:random(16),at,mine:true,text:'Перенесённое сообщение',status:'read'},
      {id:random(16),at:at+1,mine:false,text:'Ответ друга',unread:true}
    ]};
    book.mobileOutbox=[];
    await saveProfile(identity,JSON.stringify(book));
    return identity.id;
   });
   await p.addInitScript(guest,true);
   for(let pass=0;pass<2;pass++){
    await p.reload();await show(p,'.my-face .online');
    await click(p,'.navlist [data-val=friends]');
    await click(p,'.friend-row [data-do=dm]');
    await show(p,'.history article:has-text("Перенесённое сообщение")');await show(p,'.history article:has-text("Ответ друга")');
    assert.equal(await p.locator('#frameLumo .history article:has-text("Ответ друга")').count(),1);
    await p.waitForFunction(()=>window.book?.().mobileImported===true);
    assert(await p.evaluate(async id=>(await createFrameProfiles().profile()).identity.id===id,id));
    await phoneSettings(p);await show(p,'#dialog [data-do=developer]');await shot(p,'settings');
    if(!pass){
     await modal(p,'mobileUpdates');
     const commands=()=>p.evaluate(()=>window.testUpdates.commands);
     assert.deepEqual(await commands(),[]);
     await modal(p,'mobileUpdate');
     await show(p,'[data-do=mobileUpdate][data-val=download]');
     assert.deepEqual(await commands(),['check']);
     await modal(p,'mobileUpdate');
     await show(p,'#mobileUpdateInfo:has-text("больше не предложит")');
     assert.deepEqual(await commands(),['check','download']);
     assert.equal(await q(p,'[data-do=mobileUpdate]').getAttribute('data-val'),'check');
     assert(await q(p,'#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
     await shot(p,'update-blocked');
     await modal(p,'mobileUpdate');
     await p.waitForFunction(()=>testUpdates.commands.length===3);
     await show(p,'#mobileUpdateInfo:has-text("больше не предложит")');
     assert.deepEqual(await commands(),['check','download','check']);
     await click(p,'#dialog .sheet-heading [data-do=settings]');
     await show(p,'#dialog [data-do=developer]');
     console.log('PASS Android settings in packaged client, signed-page port, block notice, recheck without download');
    }
    assert.deepEqual(await p.evaluate(()=>[FrameRoomBack(),FrameRoomBack(),FrameRoomBack()]),[true,true,false],
     'Back dismisses settings, opens chat list, then hands control to Android');
   }
   await p.close();console.log('PASS compact profile and history imported once, same identity after reload');
  }
  await start(true,'Мобильный');await start(phonePhotos,phonePhotos?'Второй':'Компьютер');
  step='friends';await shot(a,'friends');
  await action(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await modal(a,'saveName');
  await click(b,'[data-val=sent]');await action(b,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(b);
  for(const p of [a,b]){
   await click(p,'[data-val=all]');await show(p,'.friend-row .status.online');
   await click(p,'.friend-row [data-do=dm]');
  }
  step='chat';await a.fill('#compose','Проверка двух профилей');await a.press('#compose','Enter');
  await show(b,'.entry:has-text("Проверка двух профилей")');await show(a,'.msg-state.read');await shot(a,'message');
  console.log('PASS ordinary friends, Android chat and read receipt');
  if(phonePhotos){
   await phoneChannelPhotos(a,b,s=>{step=s;});assert.deepEqual(errors,[]);return;
  }
  if(!live&&process.argv.includes('--notice-threads')){
   step='per conversation notifications';const pc=b,other=await start(false,'Сосед');
   await noticeThreads(a,pc,other);assert.deepEqual(errors,[]);return;
  }
  if(!live&&process.argv.includes('--quick-reply')){
   step='quick replies';await quickReplies(a,b);assert.deepEqual(errors,[]);return;
  }
  if(!live&&process.env.FR_PRIVATE_ALERTS==='1'){
   step='personal notification policy';
   await checkAlerts(a,b);assert.deepEqual(errors,[]);return;
  }
  if(!live){
   step='file';
   for(const [from,to] of [[a,b],[b,a]]){
    await action(from,'attach');
    const select=from.waitForEvent('filechooser');await action(from,'attachFile');
    await (await select).setFiles({name:'attachment.txt',mimeType:'text/plain',buffer:Buffer.alloc(34200,88)});
    await action(from,'send');await show(to,'.entry:not(.mine) .sent-file:has-text("attachment.txt")');
   }
   await click(a,'.entry:not(.mine) .sent-file:has-text("attachment.txt")');
   await a.waitForFunction(()=>window.writeResult?.bytes===34200&&writeResult.ok);
   step='note';await action(a,'record');await action(a,'allowNote');await show(a,'.record-length:has-text("0:01")');
   await action(a,'stopNote');await action(a,'sendNote');await show(b,'.entry .note-voice');
   console.log('PASS file in both directions, chunked Android save and voice message');
  }
  step='voice';await action(a,'join','.topbar ');await modal(b,'accept');
  // The two deliberate call actions start voice, without a second mic tap.
  await Promise.all([a,b].map(p=>show(p,controls+' [data-do=mic]:not(.off,.offPh)')));
  await Promise.all([a,b].map(p=>received(p,1,0)));
  console.log('PASS Android initiated, two-way Opus over DTLS-SRTP');
  step='camera';await dock(a,'cam');await show(a,'[data-local-camera]');await shot(a,'camera');await modal(a,'startVideo');
  await received(b,1,1);await shot(a,'call');
  for(const [width,height] of [[320,650],[820,390],[390,844]]){
   await a.setViewportSize({width,height});
   await a.waitForTimeout(120);
   assert(await q(a,controls).evaluate(el=>[...el.querySelectorAll('button')].every(b=>{
    const r=b.getBoundingClientRect();return r.width>0&&r.x>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;
   })),'Hidden call controls');
  }console.log('PASS camera preview then decoded video added to voice');
  step='share';await dock(a,'share');await shot(a,'picker');
  await a.evaluate(()=>window.deny=true);await modal(a,'systemSource');await show(a,'#shareWarning:not([hidden])');
  assert.equal(await q(b,'[data-do=watchShare]:visible').count(),0);
  await a.evaluate(()=>window.deny=false);await modal(a,'systemSource');await show(a,'.fr-preview');await shot(a,'preview');
  assert.equal(await q(b,'[data-do=watchShare]:visible').count(),0);
  await modal(a,'start');await show(a,controls+' [data-do=stop]');
  step='play';
  await show(b,'.call-offer img[data-screen]:visible');await shot(b,'pc-poster');
  await action(b,'watchShare','.call-body ');await b.waitForFunction(()=>fixture.film()?.videoWidth>0&&fixture.film().currentTime>.25);
  await received(b,1,2);await received(a,1,0);await shot(a,'sharing');
  console.log('PASS system cancel, retry, private preview, camera + screen + audio, remote playback');
  step='system stop';await a.evaluate(()=>window.osStop());await show(a,controls+' [data-do=share]');
  await b.waitForFunction(()=>!fixture.film()?.srcObject);
  await received(b,1,1);
  // The source-loss sheet keeps the conversation alive behind it.
  await show(a,'#dialog[open] [data-do=pickAgain30]');await modal(a,'close');
  await dock(a,'leave');
  await a.waitForFunction(()=>fixture.cameras.every(t=>t.readyState==='ended')&&!window.displayID);
  console.log('PASS system stop keeps call, hangup releases phone camera');
  step='return';await b.waitForTimeout(2850);
  await action(b,'video','.topbar ');await modal(b,'startVideo');await modal(a,'accept');
  await Promise.all([received(a,1,1),received(b,1,0)]);await shot(a,'inbound');
  await dock(b,'share');await modal(b,'systemSource');await show(b,'.fr-preview');await modal(b,'start');
  await show(a,'.call-offer img[data-screen]:visible');await shot(a,'phone-poster');
  await action(a,'watchShare','.call-body ');await a.waitForFunction(()=>fixture.film()?.videoWidth>0&&fixture.film().currentTime>.25);
  await shot(a,'watch');await dock(b,'stop');await dock(b,'leave');
  console.log('PASS Windows calls Android, phone decodes camera and watches desktop');
  assert.deepEqual(errors,[]);
 }catch(err){
  console.error('FAILED at',step,err.message.slice(0,260),err.stack?.split('\n').find(l=>l.includes('AndroidFull.cjs:')));
  for(const [p,label] of [[a,'phone'],[b,'pc']])if(p){
   await shot(p,'error-'+label).catch(()=>{});
   console.error(label,await p.evaluate(()=>[...document.getElementById('frameLumo')?.shadowRoot.querySelectorAll('#dialog[open] [data-do],.dock [data-do],.topbar [data-do]')||[]].map(x=>x.dataset.do).join(' ')).catch(()=>'-'));
  }
  process.exitCode=1;
 }finally{await browser.close();server.close();}
}
module.exports={guest,received,pollRtc};
if(require.main===module)run().catch(()=>{console.error('Unable to run mobile fixture');process.exitCode=1;});
