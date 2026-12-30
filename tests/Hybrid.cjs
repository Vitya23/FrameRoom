'use strict';
// Explicit opt-in for testing the real VDO.Ninja service. By default the
// harness exchanges SDP locally and blocks all external names and sockets.
const {openClients}=require('./ClientHarness.cjs');
const assert=require('node:assert/strict');
const jsQR=require('../app/mobile/vendor/jsQR.js');
const live=process.env.FR_HYBRID_LIVE==='1';
const mobileWeb=process.env.FR_CONN_WEB;
const q=(p,id)=>p.locator('#frame-connect #'+id).first();
async function run(){
 assert(mobileWeb);
 const {participant,browser,server,errors}=await openClients(true,live);
 let step='load',parties=[];
 try{
  const pc=await participant('PC',{hybrid:true}),phone=await participant('Android',{mobileWeb,hybrid:true});
  parties=[pc,phone];
  for(const [i,p] of parties.entries()){
   p.setDefaultTimeout(live?50000:20000);
   await p.addInitScript(({phone,live})=>{
    window.violations=0;window.played=0;window.signatures=0;
    if(live)localStorage.setItem('frameroom.mesh.relayOnly','yes');
    const postMessage=value=>{
     const {op,sid,webRTC}=JSON.parse(value);
     const reply=e=>setTimeout(()=>window.FrameConnectEvent({sid,...e}),5);
     if(op==='roomInit')reply({type:'init',dialVpn:!phone,network:phone?(live?'mobile':'wifi'):'ethernet',mobileState:'ready',
      meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
     else if(op==='roomMeetStart')reply({type:'meetReady',list:''});
     else if(op==='roomMeetConfirm'&&webRTC)window.confirmed=true;
     else if(op==='roomMic')reply({type:'mic',ok:true});
     else if(!['roomMeetStop','roomMicStop','roomUsb'].includes(op))violations++;
    };
    if(phone){
     Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
     window.MeshAndroid={postMessage};window.frameRoomApkVersion='0.3.11';
    }else{window.frameRoomConnect=true;window.chrome.webview={postMessage,addEventListener(){}};}
    const verify=SubtleCrypto.prototype.verify;
    SubtleCrypto.prototype.verify=async function(...args){
     const result=await verify.apply(this,args);
     if(result&&args[0].name==='ECDSA')signatures++;
     return result;
    };
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
     if(this.buffer?.sampleRate===16000&&this.buffer.length===512&&this.buffer.getChannelData(0).some(v=>v))played++;
     return start.apply(this,args);
    };
    addEventListener('DOMContentLoaded',()=>{
     const ui=window.FrameConnectUI;
     window.FrameConnectUI=opts=>{
      window.session=opts.api;
      opts.api.observe(s=>{
       if(s.automatic&&(s.code||s.ticket||s.phase==='confirm')||s.apkSupported)violations++;
       window.summary={phase:s.phase,route:s.route,call:s.call,automatic:s.automatic,webRTC:s.webRTC};
      });
      return ui(opts);
     };
    });
   },{phone:!!i,live});
   await p.reload();
  }
  const lumo=sel=>pc.locator('#frameLumo '+sel).first();
  const act=name=>lumo('[data-do="'+name+'"]:visible').click();
  step='separate profiles';
  await act('setup');await pc.fill('#nickname','Тест ПК');await act('saveIdentity');
  await lumo('.rail-profile [data-do=settings]').click();
  await lumo('#dialog [data-do=meshTalk]').click();
  await phone.click('#createProfile');await phone.fill('#profileName','Тест Android');await phone.click('#saveProfile');
  await phone.click('#openConversation');
  step='one invitation, no native address';
  await q(pc,'listen').click();
  await q(pc,'qr').waitFor();
  const [pixels,width]=await q(pc,'qr').evaluate(c=>[Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data),c.width]);
  const code=jsQR(new Uint8ClampedArray(pixels),width,width)?.data;
  assert(code?.startsWith('FRU2|')&&code.endsWith('|'));
  await q(phone,'ticket').fill(code);await q(phone,'join').click();
  step='mutual profile check';
  await Promise.all(parties.map(p=>q(p,'approve').waitFor()));
  const [a,b]=await Promise.all(parties.map(p=>q(p,'digits').textContent()));
  assert(a===b&&/^\d{6}$/.test(a));
  await q(pc,'approve').click();
  assert.equal(await phone.evaluate(async()=>(await FrameLocalProfile.read()).contacts.length),0);
  await q(phone,'approve').click();
  async function ready(again){
   for(const p of parties){
    await p.waitForFunction(()=>window.summary?.phase==='online');
    const good=await p.evaluate(({again,live})=>summary.webRTC&&summary.automatic===again&&signatures>0&&
      !violations&&!session.checkUpdate()&&(!live||summary.route.includes('TURN'))&&
      !/FRU2\||[0-9a-f]{32}/i.test(session.report().text),{again,live});
    assert(good);
   }
   assert(await phone.evaluate(()=>window.confirmed));
  }
  await ready(false);
  const entry=(p,t)=>p.locator(p===pc?'#frameLumo .history .entry':'#messages .message').filter({hasText:t});
  async function chat(n){
   step='chat '+n;
   const one='Сообщение '+n,two='Ответ '+n;
   await pc.bringToFront();
   await lumo('#compose').click();
   await pc.keyboard.insertText(one);
   assert.equal(await lumo('#compose').inputValue(),one,'PC editor did not receive input');
   await lumo('#compose').press('Enter');
   step='PC posts '+n;await entry(pc,one).waitFor();
   step='phone receives '+n;await entry(phone,one).waitFor();
   step='PC sees receipt '+n;await entry(pc,one).locator('.msg-state:is(.delivered,.read)').waitFor();
   await phone.bringToFront();
   await phone.fill('#thread #compose',two);await phone.click('#thread #send');
   step='PC receives '+n;await entry(pc,two).waitFor();
   step='phone sees receipt '+n;await entry(phone,two).locator('time:is(.delivered,.read)').waitFor();
   for(const p of parties)for(const t of [one,two])assert.equal(await entry(p,t).count(),1);
  }
  await chat(1);
  console.log('PASS one QR without direct addresses, two signatures and approvals, bidirectional chat and receipts, no APK');
  step='reopen';
  await Promise.all(parties.map(p=>p.reload()));
  await ready(true);
  assert.equal(await phone.evaluate(async()=>(await FrameLocalProfile.read()).contacts.length),1);
  await phone.locator('#contacts [data-contact]').first().click();
  step='restored chat';
  await Promise.all([lumo('#compose').waitFor(),phone.locator('#thread #compose').waitFor(),
   ...parties.map(p=>entry(p,'Ответ 1').waitFor())]);
  await chat(2);
  console.log('PASS new proofs after reload, one friend and chat without repeat QR');
  step='audio';
  await lumo('.topbar [data-do=join]').click();
  await phone.locator('#incomingCall[open] #accept').click();
  await lumo('.dock [data-do=mic]:not(.off)').waitFor();
  for(const p of parties)await p.waitForFunction(()=>played>=15&&summary.call==='active');
  await phone.click('#hangup');
  for(const p of parties){
   await p.waitForFunction(()=>summary.call==='idle'&&fixture.noise.every(n=>n.track.readyState==='ended'));
   assert.equal(await p.evaluate(()=>violations),0);
  }
  assert.equal(errors.length,0);
  console.log('PASS ring, answer, bidirectional synthetic playback, hangup and capture release via '+(live?'VDO.Ninja TURN':'isolated WebRTC'));
 }catch(e){
  console.error('FAIL',step,e.name,e.message.split('\n')[0].slice(0,89));
  for(const p of parties)console.error(await p.evaluate(()=>({summary:window.summary,violations,signatures,played,
   ice:fixture.pcs.map(pc=>pc.iceConnectionState),detail:window.session?.report().note,
   focus:document.activeElement?.id})).catch(()=>null),
   await p.locator('#frameLumo .history .entry,#messages .message,#compose').evaluateAll(nodes=>
    nodes.map(el=>[el.className,el.value?.length,!!el.offsetWidth,el.querySelector('time,.msg-state')?.className])).catch(()=>null));
  process.exitCode=1;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.name);process.exitCode=1;});
