'use strict';
const {openClients}=require('./ClientHarness.cjs');
const assert=require('node:assert/strict');
const live=process.env.FR_HYBRID_LIVE==='1',mobileWeb=process.env.FR_CONN_WEB;
const reverse=process.env.FR_PHONE_REQUEST==='1',desktop=process.env.FR_SECOND_PC==='1';
const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
const act=(p,a,v='')=>q(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':'')+':visible').click();
async function run(){
 const {participant,browser,server,errors}=await openClients(true,live);
 let step='load',pages=[];
 try{
  async function start(phone,name){
   const p=await participant(name,{hybrid:true,friends:true,mobileWeb:phone?mobileWeb:null});
   pages.push(p);p.setDefaultTimeout(live?55000:35000);
   await p.addInitScript(({phone,live})=>{
    window.frameRoomFriends=true;window.played=0;window.invalid=0;window.inits=0;
    if(live&&phone)localStorage.setItem('frameroom.mesh.relayOnly','yes');
    const postMessage=msg=>{
     if(!msg.startsWith('{'))return;
     const m=JSON.parse(msg);
     const reply=e=>setTimeout(()=>FrameConnectEvent({sid:m.sid,...e}),6);
     if(m.op==='roomInit'){
      inits++;
      reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
       meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
     }else if(m.op==='roomMeetStart'&&m.resume)reply({type:'meetReady',list:''});
     else if(m.op==='roomMic')reply({type:'mic',ok:true});
     else if(!['roomMeetStop','roomMeetConfirm','roomMicStop'].includes(m.op))invalid++;
    };
    if(phone){
     Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
     window.MeshAndroid={postMessage};window.frameRoomApkVersion='0.3.12';
    }else{window.frameRoomConnect=true;window.chrome.webview={postMessage,addEventListener(){}};}
    const playback=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
     if(this.buffer?.length===512&&this.buffer.sampleRate===16000&&this.buffer.getChannelData(0).some(v=>v))played++;
     return playback.apply(this,args);
    };
    addEventListener('DOMContentLoaded',()=>{
     if(sessionStorage.getItem('resumeWithoutDiscovery'))FrameFriendNetwork.prototype.boot=async()=>{};
     const routes=FrameFriendPaths;
     window.FrameFriendPaths={...routes,create(o){
      const path=routes.create(o);window.path=path;window.book=o.book;
      window.peer=()=>Object.keys(o.book().contacts).find(id=>o.book().contacts[id].state==='friend');
      window.link=()=>path.current(peer())?.state();
      return path;
     }};
     window.FrameConnectUI=()=>{invalid++;throw Error('Unexpected pairing screen');};
    });
   },{phone,live});
   await p.reload();
   if(phone){
    await p.click('#createProfile');await p.fill('#profileName',name);await p.click('#saveProfile');
    await p.locator('#openConversation').waitFor();
    assert(!/QR/i.test(await p.locator('#openConversation').innerText()));
   }else{
    await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
    await act(p,'navigate','friends');
   }
   await p.waitForFunction(()=>window.path&&inits&&(window.discovery||!window.discoveries));
   return p;
  }
  const pc=await start(false,'Первый'),b=await start(!desktop,'Второй');
  step='friend request';
  if(reverse&&!desktop){
   await b.click('#openConversation');
   await b.fill('#friendCode',await pc.textContent('#codeText'));await b.click('#sendRequest');
   await act(pc,'filter','sent');await q(pc,'[data-do=approveFriend]').waitFor();
  }else{
   await act(pc,'addfriend');
   await pc.fill('#newName',await b.textContent(desktop?'#codeText':'#localCode'));await act(pc,'saveName');
   if(desktop){await act(b,'filter','sent');await q(b,'[data-do=approveFriend]').waitFor();}
   else await b.locator('#friendRequests .approve').waitFor();
  }
  for(const p of pages)assert(await p.evaluate(()=>!peer()&&path.report().length===0));
  step='friend approval';
  if(reverse&&!desktop){await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);}
  else if(desktop){await act(b,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(b);}
  else await b.click('#friendRequests .approve');
  async function ready(){
   for(const p of pages){
    // The desktop's SVG symbol named "link" exists before the profile opens.
    await p.waitForFunction(()=>typeof window.link==='function'&&window.link()?.phase==='online');
    assert(await p.evaluate(live=>link().webRTC&&link().automatic&&(!live||link().route.includes('TURN'))&&
     !link().ticket&&!link().code&&!link().apkSupported&&!invalid&&Object.keys(book().contacts).length===1&&
     !document.getElementById('frame-connect'),live));
   }
  }
  await ready();
  console.log('PASS accepted friendship only, automatic authenticated session, no invitation or QR');
  step='chat';
  async function enter(p){
   await act(p,'filter','all');await q(p,'.friend-row [data-do=dm]').click();
  }
  await enter(pc);
  if(desktop)await enter(b);else await b.locator('#contacts [data-contact]').first().click();
  const entry=(p,t)=>p.locator(p===pc||desktop?'#frameLumo .history .entry':'#messages .message').filter({hasText:t});
  await q(pc,'#compose').fill('Контрольное сообщение');await q(pc,'#compose').press('Enter');
  await entry(b,'Контрольное сообщение').waitFor();await entry(pc,'Контрольное сообщение').locator('.msg-state:is(.delivered,.read)').waitFor();
  if(desktop){await q(b,'#compose').fill('Ответ друга');await q(b,'#compose').press('Enter');}
  else{await b.fill('#thread #compose','Ответ друга');await b.click('#thread #send');}
  await entry(pc,'Ответ друга').waitFor();
  await entry(b,'Ответ друга').locator((desktop?'.msg-state':'time')+':is(.delivered,.read)').waitFor();
  console.log('PASS chat and receipts');
  step='voice';
  await q(pc,'.topbar [data-do=join]').click();
  if(desktop){
   await q(b,'#dialog[open] [data-do=accept]').waitFor();
   assert.equal(await b.evaluate(()=>fixture.noise.length),0,'Ringing cannot touch the microphone');
   await act(b,'accept');await q(b,'.dock [data-do=mic]:not(.off)').waitFor();
  }
  else await b.click('#incomingCall[open] #accept');
  await q(pc,'.dock [data-do=mic]:not(.off)').waitFor();
  for(const p of pages)await p.waitForFunction(()=>played>=12&&link().call==='active');
  if(desktop&&!live){
   step='mesh microphone denial and retry';
   const button='.dock [data-do=mic]';
   await q(pc,button).click();
   await pc.waitForFunction(()=>link().muted&&fixture.noise.every(n=>n.track.readyState==='ended'));
   await pc.evaluate(()=>{fixture.denyMic=true;window.played=0;});
   await q(pc,button).click();
   await pc.waitForFunction(()=>link().muted&&!!link().micError&&link().call==='active'&&played>=6);
   await pc.evaluate(()=>{fixture.denyMic=false;});await b.evaluate(()=>{window.played=0;});
   await q(pc,button).click();await q(pc,button+':not(.off)').waitFor();
   await b.waitForFunction(()=>link().call==='active'&&played>=6);
   assert.equal(await pc.evaluate(()=>fixture.noise.filter(n=>n.track.readyState==='live').length),1);
   console.log('PASS Mesh listening after denial, live retry on the same call');
  }
  await q(pc,'.call-heading [data-do=voicePrivacy]').click();
  assert(await q(pc,'#pathMode').isDisabled());
  await act(pc,'refreshPaths');await q(pc,'#pathResults').getByText(/Ответ за/).waitFor();
  assert(await pc.evaluate(()=>link().call==='active'));
  await q(pc,'#dialog .close-dialog').click();
  if(desktop)await b.evaluate(()=>path.current(peer()).hangup());else await b.click('#hangup');
  for(const p of pages)await p.waitForFunction(()=>link().call==='idle');
  console.log('PASS call, response, both synthetic tones, hangup');
  step='restart';
  if(!live&&!desktop)for(const p of pages)await p.evaluate(()=>sessionStorage.setItem('resumeWithoutDiscovery','1'));
  await Promise.all(pages.map(p=>p.reload()));await ready();
  for(const p of pages)await p.waitForFunction(()=>path.presence(peer())==='online');
  if(!live&&!desktop){
   await q(pc,'.topbar [data-do=join]').click();await b.click('#incomingCall[open] #decline');
   for(const p of pages)await p.waitForFunction(()=>link().call==='idle');
   console.log('PASS PC can call over an authenticated path even before profile discovery');
  }
  console.log('PASS reconnect after closing both clients');
  if(!desktop){
   step='incoming outside chat';
   await b.locator('#contacts [data-contact]').first().click();
   await b.click('#call');await act(pc,'accept');await q(pc,'.dock [data-do=mic]:not(.off)').waitFor();
   for(const p of pages)await p.waitForFunction(()=>played>=10&&link().call==='active');
   await b.click('#hangup');
   for(const p of pages)await p.waitForFunction(()=>link().call==='idle');
   console.log('PASS incoming outside chat, reverse call');
   await b.click('#back');
  }
  step='developer settings';
  await q(pc,'.rail-profile [data-do=settings]').click();
  assert.equal(await q(pc,'[data-do=meshTalk]').count(),0);await act(pc,'developer');
  assert(/WebRTC/.test(await q(pc,'#pathResults').innerText()));
  const health=await q(pc,'#deliveryHealth').innerText();
  assert.match(health,/сообщений в очереди \d+.*проверок связи \d+.*восстановлений звонка \d+/);
  assert(!/[0-9a-f]{32}|https?:|undefined|NaN/i.test(health));
  console.log('PASS session-only delivery counters without addresses or identifiers');
  await act(pc,'refreshPaths');await q(pc,'#pathResults').getByText(/Ответ за/).waitFor();
  if(!desktop){
   await b.click('#localProfile');await b.click('#developer summary');
   await b.click('#pingFriends');await b.locator('#pathResults').getByText(/Ответ за/).waitFor();
   assert.equal(await b.locator('#pathMode').isDisabled(),live);
   if(!live){
    await b.selectOption('#pathMode','rtc');await b.waitForFunction(()=>path.mode==='rtc');await ready();
    await b.selectOption('#pathMode','auto');await b.waitForFunction(()=>path.mode==='auto');await ready();
   }
   await b.click('#localSettings .close');
  }
  if(!live){
   await q(pc,'#pathModes [data-mode=rtc]').click();
   await pc.waitForFunction(()=>path.mode==='rtc');
   await ready();
   await q(pc,'#pathModes [data-mode=udp]').click();await pc.waitForFunction(()=>path.mode==='udp');
   await pc.waitForTimeout(1100);
   assert(await pc.evaluate(()=>!link()?.webRTC&&link()?.phase!=='online'));
   step='return to auto';await q(pc,'#pathModes [data-mode=auto]').click();await ready();
  }
  assert.equal(errors.length,0);console.log('PASS actual route shown and mode policy');
 }catch(e){
  console.error('FAIL',step,e.name,e.message.split('\n')[0].slice(0,110));
  for(const p of pages)console.error(await p.evaluate(()=>({
   phase:window.link?.()?.phase,call:window.link?.()?.call,played,invalid,inits,
   statuses:window.book?Object.values(book().contacts).map(r=>[r.state,!!r.meshResume,r.handset]):[],
   mode:window.path?.mode,count:path?.report().length,published:!!window.discovery,
   rtc:fixture.pcs.map(pc=>[pc.iceConnectionState,pc.connectionState]).slice(-5)
  })).catch(()=>null));
  process.exitCode=1;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.name);process.exitCode=1;});
