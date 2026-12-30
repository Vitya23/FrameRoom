'use strict';
// Only short-lived browser contexts, simulated OS buttons and local WebRTC.
// Never write invitation contents, credentials or verification numbers to logs.
const assert=require('node:assert/strict');
const path=require('node:path');
const jsQR=require('../app/mobile/vendor/jsQR.js');
const {openClients}=require('./ClientHarness.cjs');
const full=process.env.FR_FULL_WEB;
const ui=(page,selector)=>page.locator('#frameLumo '+selector).first();
const act=(page,action)=>ui(page,'[data-do="'+action+'"]:visible').click();
const sheet=(page,action)=>ui(page,'#dialog[open] [data-do="'+action+'"]:visible').click();
const {settings,direct}=require('./StudioRoutes.cjs');
const close=p=>ui(p,'#dialog .close-dialog:visible').click();
const devices=async p=>{await settings(p);await sheet(p,'devices');await ui(p,'#deviceList').waitFor({state:'attached'});};
const login=p=>ui(p,':is(.frWelcome,.phWelcome) [data-do=linkedDesktop]').click();
function init(phone){
 if(location.protocol==='about:')return;
 window.frameRoomFriends=window.frameRoomFullMedia=window.frameRoomHybrid=true;
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 window.notes=[];
 addEventListener('DOMContentLoaded',()=>{
  const proto=FrameFriendNetwork.prototype,original=proto.channel;
  proto.channel=function(...args){
   window.connectedSlots=()=>[this.links.size,this.standby.size];
   return original.apply(this,args);
  };
 });
 const media=(m,reply)=>{
  if(m.op==='roomInit')reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
   meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
  if(m.op==='roomMeetStart'&&m.resume)reply({type:'meetReady',list:''});
  if(m.op==='roomMic')reply({type:'mic',ok:true});
  if(m.op==='mediaRequest')reply({type:'mediaReady',id:m.id,ok:true});
 };
 if(!phone){
  if(window.sendTest)window.FramePush={endpoint:'https://frameroom.invalid',request:v=>sendTest(v)};
  window.frameRoomConnect=true;
  window.chrome.webview={postMessage(raw){
   if(typeof raw==='string'&&raw[0]==='{'){
    const m=JSON.parse(raw);media(m,e=>setTimeout(()=>FrameConnectEvent({sid:m.sid,...e}),5));
   }
  },addEventListener(){}};
  window.Notification=class{
   static permission='granted';
   static async requestPermission(){return 'granted';}
   constructor(title){window.notes.push(title);}
   close(){}
  };
  return;
 }
 Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
 const c=new MessageChannel();
 window.scans=0;
 window.lifecycle=fg=>c.port1.postMessage(JSON.stringify({type:fg?'foreground':'background'}));
 const emit=data=>c.port1.postMessage(JSON.stringify(data));
 c.port1.onmessage=async({data})=>{
  const m=JSON.parse(data);
  media(m,e=>setTimeout(()=>emit({sid:m.sid,...e}),5));
  if(window.phoneTest&&m.op?.startsWith('push')){
   const res=await phoneTest(m);
   emit({type:'pushResult',rid:m.rid,...res});
   if(m.op==='pushEnable')emit(await phoneTest({op:'capabilities'}));
   return;
  }
  if(m.op==='switchAccount')window.linkedRequest=m.linked;
  if(m.op==='privateNotice'){
   window.notes.push(m.kind);
   if(m.kind==='message')window.latestCard=m.token;
  }
  if(m.op==='retireNotice'&&m.latest&&m.token===window.latestCard)window.closedCard=m.token;
  if(m.op==='requestAlerts'){
   window.asked=true;c.port1.postMessage(JSON.stringify({type:'alertsPermission',ok:true}));
  }
  if(m.op==='scanAccount'){
   window.scans++;
   c.port1.postMessage(JSON.stringify({type:'accountScan',ticket:window.nextTicket||''}));
   window.nextTicket='';
  }
 };
 addEventListener('load',async()=>{
  postMessage('FrameRoomCompanion/1',location.origin,[c.port2]);
  if(window.phoneTest)emit(await phoneTest({op:'capabilities'}));
 });
}
async function seed(p,name,peer){
 await p.evaluate(async ({name,peer})=>{
  const {profile,random,saveProfile}=createFrameProfiles();
  const {identity,book}=await profile(name,6,null,true);
  const friend=peer||random(16),at=Date.now()-3000;
  book.contacts[friend]={state:'friend',name:'Стенд',face:2,at};
  book.directHistory={[friend]:[{id:random(16),at,mine:false,text:'Тестовая переписка',unread:true}]};
  await saveProfile(identity,JSON.stringify(book));
 },{name,peer});
 await p.reload();
 await ui(p,'.my-face:has-text("'+name+'")').waitFor();
 await ui(p,'#frIntro').waitFor({state:'hidden'});
 if(!await p.evaluate(()=>!!window.frameRoomAndroid)){
  await p.fill('#compose','Тестовая переписка');await p.press('#compose','Enter');
  await ui(p,'.history .entry:has-text("Тестовая переписка")').waitFor();
 }
}
async function feed(p,ticket){
 await p.evaluate(v=>{window.nextTicket=v;},ticket);
}
async function typeCode(page,selector,token){
 try{await page.locator(selector).fill(token);}catch{throw Error('Could not enter test invitation');}
}
async function compare(pc,phone){
 await ui(phone,'#deviceDigits').waitFor();
 await ui(pc,'#deviceDigits').waitFor();
 const digits=await ui(pc,'#deviceDigits').textContent();
 assert(/^\d{6}$/.test(digits)&&digits===await ui(phone,'#deviceDigits').textContent(),'Digits must match');
 assert.equal(await ui(pc,'#deviceQr').count(),0);
 assert.equal(await ui(pc,'.linked-panes').count(),0);
 assert(await ui(phone,'[data-do=approveLogin]').isDisabled());
 await sheet(pc,'matchLogin');
 await ui(phone,'[data-do=approveLogin]:enabled').waitFor();
 assert.equal(await ui(pc,'.linked-panes').count(),0);
}
const shot=async(page,name)=>{
 if(process.env.FR_LOGIN_SHOTS)await page.screenshot({path:path.join(process.env.FR_LOGIN_SHOTS,name+'.png'),animations:'disabled'});
};
async function qr(p){
 const {pixels,w,h}=await ui(p,'#deviceQr').evaluate(c=>({w:c.width,h:c.height,
  pixels:[...c.getContext('2d').getImageData(0,0,c.width,c.height).data]}));
 const ticket=jsQR(Uint8ClampedArray.from(pixels),w,h)?.data;
 assert(ticket&&/^FR[34]-[\w-]{43}$/.test(ticket),'expected a temporary device QR');
 return ticket;
}
async function run(){
 assert(full,'Set FR_FULL_WEB');
 const {browser,server,participant,errors}=await openClients();
 try{
  const pc=await participant('ПК'),phone=await participant('Телефон',{androidWeb:full});
  for(const p of [pc,phone]){
   await p.addInitScript(init,p===phone);
   await p.reload();await ui(p,':is(.frWelcome,.phWelcome) [data-do=setup]').waitFor();
   await p.evaluate(()=>document.fonts.ready);
   await shot(p,p===phone?'phone':'pc');
  }
  for(const p of [phone,pc]){
   assert(await ui(p,':is(.frWelcome,.phWelcome) [data-do=linkedDesktop]').isVisible(),'Existing-account login must be visible before creating a profile');
   assert(await ui(p,':is(.frWelcome,.phWelcome) [data-do=restoreBackup]').isVisible());
   if(p===phone){
    assert.match(await ui(p,'.phWelcome [data-do=linkedDesktop]').innerText(),/Войти с помощью ПК/);
    assert(await ui(p,'.phWelcome [data-do=linkedDesktop] [data-icon=qr]').isVisible());
   }else assert.match(await ui(p,'.frWelcome').innerText(),/QR/);
   await act(p,'setup');await sheet(p,'accountHome');
   await ui(p,':is(.frWelcome,.phWelcome) [data-do=restoreBackup]').click();
   await ui(p,'#backupFile').waitFor();await close(p);
  }
  await phone.setViewportSize({width:320,height:568});
  for(const [width,height] of [[320,568],[640,360],[390,844]]){
   await phone.setViewportSize({width,height});
   assert(await ui(phone,':is(.frWelcome,.phWelcome)').evaluate(e=>e.scrollWidth<=e.clientWidth&&e.querySelector('h1').getBoundingClientRect().top>=0),'Welcome screen clipped');
  }
  await login(phone);await ui(phone,'[data-do=scanLogin]').waitFor();
  assert.equal(await phone.evaluate(()=>window.scans),0);
  assert(!await phone.evaluate(()=>!!window.linkedRequest));await close(phone);
  console.log('PASS first launch, creation, restore, scanner on demand, portrait and landscape');
  await seed(phone,'Мобильный');await devices(phone);
  await phone.setViewportSize({width:340,height:676});await shot(phone,'devices');
  await sheet(phone,'scanLogin');await ui(phone,'#deviceError:not(:empty)').waitFor();
  assert.equal(await ui(phone,'#deviceDigits').count(),0);
  await login(pc);await ui(pc,'#deviceQr').waitFor();
  await pc.evaluate(()=>{fixture.now=Date.now;Date.now=()=>fixture.now()+121000;});
  await ui(pc,'[data-do=newLogin]').waitFor();
  assert.equal(await ui(pc,'#deviceQr').count(),0);
  await pc.evaluate(()=>{Date.now=fixture.now;});await sheet(pc,'newLogin');
  const first=await qr(pc);assert(first.startsWith('FR4-'));
  await sheet(pc,'showDeviceCode');assert(await ui(pc,'#deviceToken').inputValue()===first);
  await sheet(pc,'showDeviceCode');assert(!await ui(pc,'#deviceToken').inputValue());
  await feed(phone,first);await sheet(phone,'scanLogin');await compare(pc,phone);
  await close(phone);await ui(pc,'[data-do=newLogin]').waitFor();
  assert(!await pc.evaluate(async()=>!!await createFrameProfiles().profile()));await close(pc);
  console.log('PASS QR expiry, reverse QR, both confirmations required, owner cancellation before grant');

  await settings(phone);await sheet(phone,'access');await sheet(phone,'accessPin');
  await phone.fill('#pinNew','124678');await phone.fill('#pinRepeat','124678');await phone.click('#pinSave');
  await ui(phone,'[data-do=accessLock]').waitFor();await close(phone);
  await devices(phone);await login(pc);
  const typed=await qr(pc);
  await ui(phone,'.device-manual summary').click();
  await ui(phone,'#devicePin').fill('111111');await typeCode(phone,'#loginToken',typed);
  await sheet(phone,'typeLogin');await ui(phone,'#deviceError:not(:empty)').waitFor();
  assert.equal(await ui(phone,'#deviceDigits').count(),0);
  await ui(phone,'#devicePin').fill('124678');await typeCode(phone,'#loginToken',typed);
  await sheet(phone,'typeLogin');await compare(pc,phone);await sheet(phone,'approveLogin');
  await finish(pc,phone,'Мобильный');
  await pc.reload();await pc.fill('#pinOld','839125');await pc.click('#pinSave');
  await ui(pc,'.my-face:has-text("Мобильный")').waitFor();
  assert(await pc.textContent('#codeText')===await phone.textContent('#codeText'));
  console.log('PASS same account from Android, owner PIN, manual entry, independent Windows restart and local PIN');

  const desktop=await participant('Второй ПК'),android=await participant('Второй телефон',{androidWeb:full});
  // Local implementation of the native bridge against the real relay code.
  const {handle}=await import('../push-relay/relay.mjs');
  const {createHash,randomBytes}=require('node:crypto');
  const owner=randomBytes(32).toString('hex'),target=createHash('sha256').update(owner).digest('hex');
  const token='test-'+randomBytes(32).toString('hex');
  let profile='',box=null,version=0,posted=0,queued=0,historyPuts=0,desktopReads=0,desktopAcks=0;
  let rejectAck=false,dropPut=false,corrupt=false;
  const puts=[];
  const desktopCopies=()=>box?.desktop?.events?.length||0;
  const messages=[],storage={
   async read(){return {target,value:structuredClone(box),version:box?version:null};},
   async write(id,expected,value){
    if(id!==target||expected!==(box?version:null))return false;
    box=structuredClone(value);version++;return true;
   }
  };
  const {withMedia}=await import('../push-relay/media-memory.mjs');
  withMedia(storage);
  const mediaCalls=[];
  let corruptPart=false,refuseMedia=false,losePart=false;
  const mediaRequest=async m=>{
   assert(!m.owner&&!m.key&&!m.name&&!m.file);
   mediaCalls.push({op:m.op,index:m.index,size:m.size,kind:m.kind,readers:m.readers?.length});
   if(refuseMedia&&m.op==='mediaStart')return {ok:true,state:'limited',level:4};
   const result=await relay(m);
   if(losePart&&m.op==='mediaPut'){
    losePart=false;return {ok:false,error:'timeout',retryable:true};
   }
   if(corruptPart&&m.op==='mediaGet'&&m.index===1&&result.body)
    result.body=(result.body.startsWith('a')?'b':'a')+result.body.slice(1);
   return result;
  };
  const relay=async request=>({ok:true,...await handle(request,storage,async()=>{
   queued++;return true;
  })});
  const outbound=async request=>{
   if(request.op.startsWith('media'))return mediaRequest(request);
   if(request.op==='desktopPull'||request.op==='desktopAck'){
    assert(!('owner' in request)&&request.target===target);
    if(request.op==='desktopPull')desktopReads++;
    else{
     desktopAcks++;
     if(rejectAck)return {ok:false,error:'network',retryable:true};
    }
    const result=await relay(request);
    if(corrupt&&result.items)for(const item of result.items){
     item.body=(item.body[0]==='a'?'b':'a')+item.body.slice(1);
    }
    return result;
   }
   posted++;assert.equal(request.kind,'message');assert.equal(request.op,'send');
   assert(request.until<=Date.now()+72*3600000&&request.until>Date.now()+71*3600000);
   assert(!JSON.stringify(request).includes('Телефон закрыт'));
   return relay(request);
  };
  await desktop.exposeFunction('sendTest',outbound);
  await android.exposeFunction('phoneTest',async m=>{
   switch(m.op){
    case 'capabilities':return {type:'pushCapabilities',endpoint:'https://frameroom.invalid',profile,target:profile?target:''};
    case 'pushEnable':
     profile=m.profile;await relay({op:'bind',owner,token,grants:[]});return {ok:true,target};
    case 'pushSync':
     assert(m.peers.filter(p=>p.history).length===1);
     messages.push(m.peers.find(p=>p.history));
     return relay({op:'bind',owner,token,grants:m.peers.map(p=>p.grantHash)});
    case 'pushMedia':assert.equal(m.profile,profile);return mediaRequest(m.request);
    case 'pushDesktopPut':{
     assert(profile===m.profile&&messages.at(-1)?.grantHash===m.grantHash);
     assert(!m.owner&&!m.grant&&!m.key&&typeof m.body==='string');
     const {grantHash,id,body,until}=m;
     assert(until<=Date.now()+72*3600000&&until>Date.now()+71*3600000);
     historyPuts++;puts.push({id,until,body});
     const result=await relay({op:'desktopPut',owner,grantHash,id,body,until});
     if(dropPut){dropPut=false;return {ok:false,error:'timeout',retryable:true};}
     return result;
    }
    case 'pushSeen':return {ok:true};
    case 'pushPull':return relay({op:'pull',owner});
    case 'pushAck':return relay({op:'ack',owner,grantHash:m.grantHash,id:m.id});
    default:throw Error('Unexpected test request');
   }
  });
  for(const p of [desktop,android]){
   await p.addInitScript(init,p===android);await p.reload();
  }
  const friend=await participant('Друг');
  await friend.addInitScript(init,false);await friend.reload();
  const uid=await friend.evaluate(async()=>(await createFrameProfiles().profile('Стенд',2,null,true)).identity.id);
  await seed(desktop,'Рабочий',uid);
  const me=await desktop.evaluate(async()=>(await createFrameProfiles().profile()).identity.id);
  await friend.evaluate(async id=>{
   const {profile,saveProfile}=createFrameProfiles();
   const {identity,book}=await profile();book.contacts[id]={name:'Рабочий',state:'friend',face:6};
   await saveProfile(identity,JSON.stringify(book));
  },me);
  await friend.reload();await ui(friend,'#compose').waitFor();await ui(friend,'#frIntro').waitFor({state:'hidden'});
  await settings(desktop);await sheet(desktop,'alerts');
  await devices(desktop);await sheet(desktop,'showLogin');
  const next=await qr(desktop);assert(next.startsWith('FR3-'));
  await login(android);
  await feed(android,first);await sheet(android,'scanLogin');await ui(android,'#deviceError:not(:empty)').waitFor();
  assert.equal(await ui(android,'#deviceDigits').count(),0);
  await feed(android,next);await sheet(android,'scanLogin');
  await compare(android,desktop);await sheet(desktop,'approveLogin');
  await finish(android,desktop,'Рабочий');
  assert(!await android.evaluate(()=>!!window.linkedRequest));
  console.log('PASS same account from desktop, QR direction, normal Android UI, no secondary chat panel');
  await settings(android);await sheet(android,'alerts');
  await android.waitForFunction(()=>window.asked);await settings(android);
  await sheet(android,'pushToggle');await ui(android,'[data-do=pushToggle][aria-checked=true]').waitFor();
  await close(android);await direct(android);
  await android.evaluate(()=>lifecycle(false));
  await android.waitForFunction(()=>!FrameAndroid.foreground);
  const send=async(p,m)=>{await p.fill('#compose',m);await p.press('#compose','Enter');};
  const visible=async(p,m)=>ui(p,'.history .entry:has-text("'+m+'")').waitFor({timeout:22000});
  const alerts=async p=>p.evaluate(()=>window.notes.filter(n=>n==='message'||n==='FrameRoom').length);
  await desktop.evaluate(()=>{Object.defineProperty(document,'hidden',{get:()=>true,configurable:true});});
  const both=async()=>{
   try{await friend.waitForFunction(()=>window.connectedSlots?.().join()==='1,1',null,{timeout:16000});}
   catch(e){
    for(const p of [desktop,android,friend])console.error(await p.evaluate(()=>({
     slots:window.connectedSlots?.(),peers:fixture.pcs.map(p=>p.connectionState),
     roles:[...window.discoveries.keys()].map(id=>id.slice(0,3))
    })));
    throw e;
   }
  };
  await both();
  await send(friend,'Первое сообщение');
  await visible(desktop,'Первое сообщение');await visible(android,'Первое сообщение');
  assert.equal(await alerts(desktop),1,'PC must present exactly one alert');
  assert.equal(await alerts(android),0,'Synced copy must be silent on Android');
  await desktop.evaluate(()=>{delete document.hidden;});
  await send(desktop,'Ответ с ПК');
  await visible(friend,'Ответ с ПК');await visible(android,'Ответ с ПК');
  await android.evaluate(()=>lifecycle(true));
  await send(android,'Ответ с телефона');
  await visible(friend,'Ответ с телефона');await visible(desktop,'Ответ с телефона');
  assert.equal(await friend.locator('.history .entry:has-text("Ответ с телефона")').count(),1);
  for(const [client,screen] of [[desktop,'chat-pc'],[android,'chat-android']]){
   await client.evaluate(()=>document.fonts.ready);
   if(process.env.FR_LOGIN_SHOTS){
    await client.mouse.move(220,200);
    await client.locator('#flash').waitFor({state:'hidden'});
   }
   await shot(client,screen);
  }
  console.log('PASS two active installations, desktop priority, silent history, send from either device');
  await android.evaluate(()=>lifecycle(false));
  await android.waitForFunction(()=>!FrameAndroid.foreground);
  await send(friend,'Прочитано на ПК');await visible(desktop,'Прочитано на ПК');await visible(android,'Прочитано на ПК');
  const graceEnds=Date.now()+15500;
  await friend.locator('.history .entry:has-text("Прочитано на ПК") .msg-state.read').waitFor();
  await act(desktop,'attach');
  const [chooser]=await Promise.all([desktop.waitForEvent('filechooser'),act(desktop,'attachFile')]);
  await chooser.setFiles({name:'sync.txt',mimeType:'text/plain',buffer:Buffer.alloc(49152,35)});
  await act(desktop,'send');
  await ui(android,'.history .sent-file:has-text("sync.txt")').waitFor();
  await ui(friend,'.history .sent-file:has-text("sync.txt")').waitFor();
  await ui(friend,'.chatHead [data-do=join]').click();
  await ui(desktop,'#dialog.personal-incoming[open]').waitFor();
  assert.equal(await ui(android,'#dialog.personal-incoming[open]').count(),0);
  assert(!await android.evaluate(()=>notes.includes('call')));
  await sheet(desktop,'accept');
  for(const p of [desktop,friend])await p.waitForFunction(()=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(r=>r.track.kind==='audio')));
  await ui(friend,'.dock [data-do=leave]').click();await sheet(friend,'mediaHang');
  await ui(desktop,'.dock [data-do=leave]').waitFor({state:'hidden'});
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,graceEnds-Date.now())));
  assert.equal(await alerts(android),0,'No second alert after a PC read or reply, even after the grace period');
  assert.equal(posted,0);
  assert.equal(historyPuts,0,'Direct desktop receipts must bypass the mailbox');
  assert.equal(mediaCalls.length,0,'A directly received file does not need an upload');
  console.log('PASS read and reply suppress alerts for the whole grace period, attachment and desktop-only call');
  const url=desktop.url();
  const shut=async p=>Promise.all([p.waitForURL('about:blank'),p.evaluate(()=>location.replace('about:blank'))]);
  await shut(desktop);
  await send(friend,'Компьютер выключен');
  await visible(android,'Компьютер выключен');
  await android.waitForFunction(()=>window.notes.includes('message'));
  assert.equal(await alerts(android),1);
  await desktop.goto(url);
  await visible(desktop,'Компьютер выключен');await both();
  await desktop.evaluate(()=>{Object.defineProperty(document,'hidden',{get:()=>true,configurable:true});});
  await send(friend,'ПК снова в сети');
  await visible(desktop,'ПК снова в сети');await visible(android,'ПК снова в сети');
  assert.equal(await alerts(desktop),1);assert.equal(await alerts(android),1);
  assert.equal(await desktop.locator('.history .entry:has-text("Компьютер выключен")').count(),1);
  console.log('PASS automatic switch to phone after desktop shutdown, offline catch-up and return of desktop priority');
  await android.waitForFunction(()=>notes.filter(n=>n==='message').length===2,null,{timeout:19000});
  assert.equal(await alerts(android),2,'One delayed alert when PC has not read or replied');
  assert.equal(posted,0,'Direct history acknowledgement must prevent any relay POST');
  console.log('PASS delayed unread alert and zero mailbox sends with both devices connected');
  if(process.argv.includes('--read-notice')){
   // When Windows was closed the phone was allowed to store a history copy.
   // Isolate the read itself from that earlier offline interval.
   const beforeRead=[historyPuts,desktopReads,desktopAcks,posted];
   const token=await android.evaluate(()=>window.latestCard);
   assert(token);assert.notEqual(await android.evaluate(()=>window.closedCard),token);
   await desktop.evaluate(()=>{delete document.hidden;window.dispatchEvent(new Event('focus'));});
   await desktop.focus('#compose');
   await ui(desktop,'.history').evaluate(el=>{el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll'));});
   await android.waitForFunction(id=>window.closedCard===id,token);
   await android.waitForTimeout(600);
   assert.equal(posted,0);assert.deepEqual([historyPuts,desktopReads,desktopAcks,posted],beforeRead);
   assert.deepEqual(errors,[]);
   console.log('PASS read on Windows retires only the current Android notification over the existing account link, no relay');
   return;
  }
  await shut(android);
  await desktop.evaluate(()=>{delete document.hidden;});
  await send(friend,'Телефон закрыт 1');await send(friend,'Телефон закрыт 2');
  await visible(desktop,'Телефон закрыт 2');
  await send(desktop,'Я ответил с ПК');await visible(friend,'Я ответил с ПК');
  await waitFor(()=>queued>=1);
  assert.equal(queued,1);
  const {item}=await relay({op:'check',owner,grantHash:messages.at(-1).grantHash,id:box.events[0].id});
  assert(item?.kind==='message');
  const payload=await decode(item,messages.at(-1).key);
  assert.equal(payload.op,'history-v1');assert(!payload.alert,'A PC reply must suppress the secondary alert');
  assert.equal(payload.rows.length,3,'The burst must use one encrypted envelope');
  await desktop.evaluate(()=>{Object.defineProperty(document,'hidden',{get:()=>true,configurable:true});});
  await send(friend,'Уведомить на телефоне');await visible(desktop,'Уведомить на телефоне');
  await desktop.evaluate(()=>window.FrameLumoPrepareExit());
  await desktop.waitForFunction(()=>window.FrameLumoPrepareExit(),null,{timeout:3000});
  assert.equal(queued,2,'A regular desktop exit must flush the pending notification');
  const pending=box.events.at(-1);
  const second=await decode(pending,messages.at(-1).key);
  assert(second.alert===pending.id&&second.rows[0].unread,'Only an unread delayed item can notify');
  await shut(friend);await shut(desktop);
  await android.goto(url);await android.fill('#pinOld','839125');await android.click('#pinSave');
  await ui(android,'.my-face:has-text("Рабочий")').waitFor();
  if(!await ui(android,'#compose').isVisible()){
   await ui(android,'.navlist [data-val=friends]').click();await ui(android,'[data-val=all]').click();
   await ui(android,'.friend-row [data-do=dm]').click();
  }
  for(const msg of ['Телефон закрыт 1','Телефон закрыт 2','Я ответил с ПК','Уведомить на телефоне']){
   await visible(android,msg);assert.equal(await android.locator('.history .entry:has-text("'+msg+'")').count(),1);
  }
  await waitFor(()=>box.events.length===0);assert.equal(posted,2);
  assert.equal(await alerts(android),0,'Pull must not notify a second time');
  console.log('PASS early exit, cold Android with both other clients closed, quiet/read and delayed/unread batches, no duplicates, durable ACK');
  // Restart only the correspondent. The PC stays closed during this conversation.
  await friend.exposeFunction('sendTest',async request=>{
   if(request.op.startsWith('media'))return mediaRequest(request);
   assert.equal(request.op,'send');
   assert.equal(request.kind,'message');
   assert(request.until<=Date.now()+72*3600000&&request.until>Date.now()+71*3600000);
   return relay(request);
  });
  // Register this adapter before the cold client scripts, even if the
  // Playwright binding is installed after the original init script.
  await friend.addInitScript(()=>{
   window.FramePush={endpoint:'https://frameroom.invalid',request:v=>sendTest(v)};
  });
  await friend.goto(url);
  await ui(friend,'#compose').waitFor();await ui(friend,'#frIntro').waitFor({state:'hidden'});
  assert(await friend.evaluate(()=>!!window.FramePush&&typeof window.sendTest==='function'));
  await friend.waitForFunction(()=>window.connectedSlots?.()[0]===1);
  const incoming='Сообщение на телефоне',outgoing='С телефона при закрытом ПК';
  dropPut=true;
  const before=historyPuts;
  await send(friend,incoming);await visible(android,incoming);
  await send(android,outgoing);await visible(friend,outgoing);
  await android.evaluate(()=>lifecycle(false));
  await waitFor(()=>historyPuts>before&&!dropPut&&desktopCopies()>0);
  // Kill the client before it can retry. Its frozen packet must survive.
  await shut(android);
  assert.equal(queued,2,'Phone history must not cause an FCM notification');
  await friend.waitForFunction(()=>window.connectedSlots?.()[0]===0);
  const offline='Сообщение при двух закрытых приложениях';
  await send(friend,offline);await visible(friend,offline);
  await waitFor(()=>box.events.length===1);
  await shut(friend);
  await android.goto(url);await android.fill('#pinOld','839125');await android.click('#pinSave');
  await ui(android,'.my-face:has-text("Рабочий")').waitFor();await direct(android);
  await visible(android,offline);
  await waitFor(()=>puts.slice(before+1).some(p=>p.id===puts[before].id));
  assert.deepEqual(puts.slice(before+1).find(p=>p.id===puts[before].id),puts[before]);
  await waitFor(()=>box.events.length===0&&desktopCopies()>=2);
  const copies=box.desktop.events;
  const batches=await Promise.all(copies.map(item=>decode({...item,kind:'desktop-history-v1'},messages.at(-1).key)));
  assert(batches.every(b=>b.op==='desktop-history-v1'&&!b.alert));
  assert.deepEqual(batches.flatMap(b=>b.rows.map(r=>r.text)),[incoming,outgoing,offline]);
  assert.equal(queued,3,'Only the additional ordinary delivery should use FCM');
  for(const text of [incoming,outgoing,offline])assert(!JSON.stringify(box).includes(text));
  await shut(android);
  const savedAcks=desktopAcks;
  corrupt=true;
  const seenBefore=desktopReads;
  await desktop.goto(url);
  await waitFor(()=>desktopReads>seenBefore);
  await desktop.waitForTimeout(500);
  assert.equal(desktopAcks,savedAcks,'Corrupt ciphertext must not be acknowledged');
  assert.equal(desktopCopies(),copies.length);
  await shut(desktop);
  corrupt=false;
  await desktop.addInitScript(()=>{
   if(location.protocol==='about:'||sessionStorage.getItem('failedCatalog'))return;
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,key){
    if(!String(key).endsWith('/catalog'))return put.apply(this,arguments);
    this.transaction.abort();
    sessionStorage.setItem('failedCatalog','1');
   };
  });
  const firstRead=desktopReads;
  await desktop.goto(url);
  await waitFor(()=>desktopReads>firstRead);
  await desktop.waitForFunction(()=>sessionStorage.getItem('failedCatalog'));
  await desktop.waitForTimeout(500);
  assert.equal(desktopAcks,savedAcks,'A failed catalog write must never acknowledge history');
  assert(desktopCopies()>0);
  await shut(desktop);
  rejectAck=true;
  await desktop.goto(url);
  await visible(desktop,incoming);await visible(desktop,outgoing);
  await waitFor(()=>desktopAcks>savedAcks);
  assert(desktopCopies()>0,'No successful ACK, so the encrypted copy must still exist');
  await shut(desktop);
  rejectAck=false;
  await desktop.goto(url);await visible(desktop,outgoing);
  await waitFor(()=>desktopCopies()===0);
  assert(desktopReads>1);
  await desktop.reload();
  for(const text of [incoming,outgoing,offline]){
   await visible(desktop,text);
   assert.equal(await desktop.locator('.history .entry:has-text("'+text+'")').count(),1);
  }
  assert.equal(await alerts(desktop),0);
  console.log('PASS cold Windows, both mobile and peer closed, encrypted restart retry, offline inbound, corruption, disk failure, ACK loss, cleanup and no duplicates');
  const upload=async(p,name,buffer,mimeType='application/octet-stream',photo=false)=>{
   await act(p,'attach');
   const [chooser]=await Promise.all([p.waitForEvent('filechooser'),act(p,photo?'attachPhoto':'attachFile')]);
   await chooser.setFiles({name,mimeType,buffer});
   await act(p,'send');
   if(!photo)await visible(p,name);
  };
  const openPhone=async()=>{
   await android.goto(url);await android.fill('#pinOld','839125');await android.click('#pinSave');
   await ui(android,'.my-face:has-text("Рабочий")').waitFor();await direct(android);
  };
  const starts=()=>mediaCalls.filter(p=>p.op==='mediaStart');
  const mediaAcks=()=>mediaCalls.filter(p=>p.op==='mediaAck').length;
  const pcsFile='Только для телефона.bin',mobileFile='Только для ПК.bin';
  const raw=randomBytes(590000);
  losePart=true;
  await upload(desktop,pcsFile,raw);
  await desktop.evaluate(()=>FrameLumoPrepareExit());
  await waitFor(()=>box.events.length===1);
  assert(!losePart&&storage.mediaChunks.size===2);
  assert.deepEqual(mediaCalls.filter(q=>q.op==='mediaPut').map(q=>q.index),[0,1],
   'A lost reply must resume after the part stored by the Worker');
  assert(!JSON.stringify(box).includes(pcsFile));
  assert(![...storage.mediaChunks.values()].join('').includes(raw.subarray(0,120).toString('base64url')));
  await shut(desktop);corruptPart=true;
  await openPhone();await waitFor(()=>mediaCalls.some(c=>c.op==='mediaGet'&&c.index===1));
  await android.waitForTimeout(400);
  assert.equal(mediaAcks(),0);assert.equal(storage.mediaChunks.size,2);
  assert.equal(await android.locator('.entry:has-text("'+pcsFile+'")').count(),0);
  await shut(android);corruptPart=false;
  await openPhone();await visible(android,pcsFile);
  await waitFor(()=>!storage.mediaChunks.size&&!box.events.length);
  assert.equal(mediaAcks(),1);
  assert.deepEqual(mediaCalls.filter(q=>q.op==='mediaGet').map(q=>q.index),[0,1,1],
   'An Android restart must keep the first authenticated part and retry only the corrupt one');
  await shut(android);await openPhone();await visible(android,pcsFile);
  console.log('PASS multi-part Windows to cold Android, lost upload response, corruption, atomic save, ACK and cleanup');
  const picture=Buffer.from(await android.evaluate(()=>{
   const c=document.createElement('canvas');c.width=2160;c.height=1200;
   const ctx=c.getContext('2d'),img=ctx.createImageData(c.width,c.height);
   let x=3;
   for(let i=0;i<img.data.length;i+=4){
    x=(Math.imul(1664525,x)+1013904223)>>>0;
    img.data[i]=x>>>24;img.data[i+1]=x>>>16&255;img.data[i+2]=i%233;img.data[i+3]=255;
   }
   ctx.putImageData(img,0,0);
   return c.toDataURL('image/jpeg',.99).split(',')[1];
  }),'base64');
  await upload(android,mobileFile,raw);
  await upload(android,'Снимок.jpg',picture,'image/jpeg',true);
  await ui(android,'.entry.mine img[alt^="Снимок"]').waitFor();
  await act(android,'record');await act(android,'allowNote');await ui(android,'[data-do=stopNote]:enabled').waitFor();
  await android.waitForTimeout(1400);await act(android,'stopNote');await act(android,'sendNote');
  await ui(android,'.entry.mine .note-voice').waitFor();
  await android.evaluate(()=>lifecycle(false));
  await waitFor(()=>desktopCopies()>=3);
  const photoStart=starts().find(m=>m.kind==='photo');
  assert(photoStart&&photoStart.size<picture.length&&photoStart.size<=1048576);
  assert(starts().some(m=>m.kind==='voice'));
  assert.equal(box.events.length,0);
  await shut(android);await desktop.goto(url);await visible(desktop,mobileFile);
  await ui(desktop,'.entry.mine img[alt^="Снимок"]').waitFor();
  await ui(desktop,'.entry.mine .note-voice').waitFor();
  await waitFor(()=>desktopCopies()===0&&storage.mediaChunks.size===0);
  await desktop.reload();await visible(desktop,mobileFile);
  assert.equal(await desktop.locator('.entry.mine .note-voice').count(),1);
  const photoInfo=await ui(desktop,'.entry.mine img[alt^="Снимок"]').evaluate(async img=>{
   await img.decode();return [img.naturalWidth,img.naturalHeight];
  });
  assert(photoInfo[0]<=2048&&Math.abs(photoInfo[0]/photoInfo[1]-1.8)<.01);
  console.log('PASS cold PC with Android closed, durable binary attachment, photo compression, aspect ratio, voice and cleanup');
  refuseMedia=true;
  const prev=starts().length;
  await upload(desktop,'Прямая передача.bin',Buffer.alloc(2300,10));
  await desktop.evaluate(()=>FrameLumoPrepareExit());
  await waitFor(()=>starts().length>prev);
  assert.equal(storage.mediaChunks.size,0);
  await send(desktop,'Текст при лимите');
  await waitFor(()=>box.events.length===1);
  await openPhone();await visible(android,'Текст при лимите');
  await visible(android,'Прямая передача.bin');
  assert.equal(await android.locator('.entry:has-text("Прямая передача.bin")').count(),1);
  console.log('PASS quota stops media, leaves text available and direct file delivery intact');
  // The other participant goes offline after writing one file for two readers.
  // Receiving it on the phone must not invalidate the PC's independent link.
  refuseMedia=false;
  await waitFor(()=>!box.events.length);
  await shut(desktop);await shut(android);
  const sentBefore=starts().length,receivedBefore=mediaAcks();
  await friend.goto(url);await ui(friend,'#compose').waitFor();await ui(friend,'#frIntro').waitFor({state:'hidden'});
  const shared='Получить на обоих устройствах.bin';
  await upload(friend,shared,raw);
  await waitFor(()=>starts().length>sentBefore);
  assert.equal(starts().at(-1).readers,2);
  await waitFor(()=>box.events.length===1&&storage.mediaChunks.size===2);
  await shut(friend);
  await android.addInitScript(()=>{
   if(location.protocol==='about:'||sessionStorage.getItem('failedMirror'))return;
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,key){
    if(!String(key).endsWith('/private-delivery-v1'))return put.apply(this,arguments);
    this.transaction.abort();sessionStorage.setItem('failedMirror','1');
   };
  });
  await openPhone();await visible(android,shared);
  await android.waitForFunction(()=>sessionStorage.getItem('failedMirror'));
  await android.waitForTimeout(250);
  assert.equal(mediaAcks(),receivedBefore,'Do not ACK when forwarding was not persisted');
  assert.equal(box.events.length,1);
  await shut(android);
  const readBefore=mediaCalls.filter(m=>m.op==='mediaGet').length;
  await openPhone();await visible(android,shared);
  await waitFor(()=>!box.events.length&&desktopCopies()>0);
  assert.equal(mediaCalls.filter(m=>m.op==='mediaGet').length,readBefore,'Reuse the committed file after restart');
  assert.equal(storage.mediaChunks.size,2);
  assert.equal(mediaAcks()-receivedBefore,1);
  assert.equal(starts().length-sentBefore,1,'Forwarding to PC must reuse the existing ciphertext');
  await shut(android);
  await desktop.goto(url);await visible(desktop,shared);
  await waitFor(()=>!storage.mediaChunks.size&&!desktopCopies());
  assert.equal(mediaAcks()-receivedBefore,2);
  // The inbox also renders the latest file name as an .entry. Count only
  // delivered messages, and independently check the sidebar preview.
  assert.equal(await desktop.locator('.history article.entry:has-text("'+shared+'")').count(),1);
  assert.equal(await desktop.locator('.side .thread-row:has-text("'+shared+'")').count(),1);
  console.log('PASS offline friend, one shared attachment, successive phone and PC receipts, cleanup only after both saves');
  async function waitFor(test){
   const until=Date.now()+23000;
   while(!test()&&Date.now()<until)await new Promise(r=>setTimeout(r,100));
   assert(test(),'Timed out waiting for test mailbox');
  }
  async function decode(item,key){
   const {subtle}=require('node:crypto').webcrypto;
   const bytes=Buffer.from(item.body,'base64url');
   const secret=await subtle.importKey('raw',Buffer.from(key,'hex'),'AES-GCM',false,['decrypt']);
   const additionalData=Buffer.from(['fr1',item.kind,item.id,item.grantHash,item.until].join(':'));
   return JSON.parse(Buffer.from(await subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData},secret,bytes.subarray(12))).toString());
  }
  assert.deepEqual(errors,[]);
  async function finish(fresh,owner,name){
   await ui(fresh,'#useProfilePin').waitFor();
   assert(!await ui(fresh,'#useProfilePin').isChecked());
   assert(!await ui(fresh,'#newLoginPin').isVisible());
   await ui(fresh,'#useProfilePin').check();
   await ui(fresh,'#newLoginPin').fill('839125');await ui(fresh,'#repeatLoginPin').fill('839124');
   await sheet(fresh,'installLogin');await ui(fresh,'#deviceError:not(:empty)').waitFor();
   await ui(fresh,'#repeatLoginPin').fill('839125');await sheet(fresh,'installLogin');
   await ui(fresh,'.my-face:has-text("'+name+'")').waitFor();
   if(!await ui(fresh,'#compose').isVisible()){
    await ui(fresh,'.navlist [data-val=friends]').click();await ui(fresh,'[data-val=all]').click();
    await ui(fresh,'.friend-row [data-do=dm]').click();
   }
   await ui(fresh,'.history .entry:has-text("Тестовая переписка")').waitFor();
   assert(await fresh.textContent('#codeText')===await owner.textContent('#codeText'));
   assert.equal(await ui(fresh,'.linked-panes, .linked-inbox, #dialog[open]').count(),0);
   await close(owner);
  }
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
