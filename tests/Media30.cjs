
'use strict';
// Offline Windows + full Android WebView, isolated profiles, synthetic media.
// FR_FULL_WEB is an unpacked Android web bundle prepared from the same sources.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const android=process.env.FR_FULL_WEB,output=process.env.FR_LUMO_OUT;
const {guest,pollRtc}=require('./AndroidFull.cjs');
const elem=(p,q)=>p.locator('#frameLumo '+q).first();
const act=(p,a,base='',v)=>elem(p,base+'[data-do="'+a+'"]'+(v==null?'':'[data-val="'+v+'"]')+':visible').click();
const shown=(p,q)=>elem(p,q).waitFor();
const snap=async(p,key)=>{
 if(!output)return;
 await p.evaluate(()=>document.fonts.ready);
 fs.mkdirSync(output,{recursive:true});
 await p.screenshot({path:path.join(output,key+'.png'),animations:'disabled',mask:[p.locator('#frameLumo .my-code,#frameLumo .voice-privacy,#frameLumo [data-pair-code]')]});
};
async function inBounds(p,selector){
 const bad=await p.locator('#frameLumo '+selector).evaluateAll(nodes=>nodes.filter(node=>{
  let r=node.getBoundingClientRect();
  return r.width>0&&r.height>0&&(r.left<-.5||r.right>innerWidth+.5||r.top<-.5||r.bottom>innerHeight+.5);
 }).map(node=>node.dataset.do||node.className));
 assert.deepEqual(bad,[]);
}
async function checkInput(p,phone){
 const bar=phone?'.phActions ':'.mainDock ';
 const settings=async()=>{
  await act(p,'mediaOptions',phone?bar:'');
  await act(p,'voiceSettings','#popup ');await shown(p,'#voiceMicVolume');
 };
 const save=async()=>{await act(p,'voiceSave','#dialog ');await elem(p,'#dialog[open]').waitFor({state:'hidden'});};
 const live=()=>p.evaluate(()=>fixture.noise.filter(n=>n.track.readyState==='live').length);
 const enabled=v=>p.waitForFunction(expected=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled===expected)),v);
 await settings();await elem(p,'#voiceMicVolume').press('Home');await save();
 await enabled(false);await shown(p,bar+'[data-do=mic]:has-text("0%")');
 await shown(p,'.tile[data-camera="0"]:not(.talk) .frPeerMic[data-state=mute]');
 await settings();await elem(p,'#voiceMicReset').click();await save();await enabled(true);
 await p.evaluate(()=>{
  Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>[
   {kind:'audioinput',deviceId:'new-mic',label:'Другой вход'}
  ]});
  const t=fixture.noise.at(-1).track;t.stop();t.dispatchEvent(new Event('ended'));
 });
 await shown(p,'#lostInput30:enabled');
 await elem(p,'#lostInput30').selectOption('new-mic');await snap(p,phone?'A035':'W126');
 await act(p,'mediaInputSave','#dialog ');await elem(p,'#dialog[open]').waitFor({state:'hidden'});
 const read=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('frameroom.voice.audio.v1')).input);
 assert.equal(await read(),'new-mic');assert.equal(await live(),0,'No replacement opened automatically');
 await settings();assert.equal(await elem(p,'#voiceIn:enabled').inputValue(),'new-mic');
 await elem(p,'#voiceIn').selectOption('');await save();
 assert.equal(await live(),0);assert.equal(await read(),'');
 await act(p,'mic',bar);await enabled(true);
 await p.evaluate(()=>{delete navigator.mediaDevices.enumerateDevices;});
 console.log('PASS',phone?'Android':'Windows','V08 saved replacement with no capture, V08-2 muted at 0%');
}
async function run(){
 assert.ok(android,'FR_FULL_WEB is required');
 const {participant,browser,server,errors}=await openClients();
 let pc,phone,step='setup';
 try{
  for(const handheld of [false,true]){
   const name=handheld?'Мобильная проверка':'Настольная проверка';
   const p=await participant(name,{hybrid:true,friends:true,androidWeb:handheld?android:undefined});
   if(handheld)phone=p;else pc=p;
   await p.addInitScript(guest,handheld);await p.reload();
   await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
   await p.waitForFunction(()=>!!window.routes);
   step='video settings';
   if(handheld)await act(p,'navigate','','account');else await act(p,'settings');
   await act(p,'mediaVideoSettings');await shown(p,'#dialog.frSettings30 [data-zone=quality]');
   if(handheld){
    await shown(p,'#dialog:has-text("720p")');await act(p,'close','#dialog ');
   }else{
    const choose=elem(p,'#frVideoPreset');
    for(const mode of ['economy','games','cinema','movies','manual','balanced']){
     await choose.selectOption(mode);assert.equal(await choose.inputValue(),mode);
    }
    await elem(p,'#frVideo-videoBudget').selectOption('20');await act(p,'applyVideo','#dialog ');
    await elem(p,'#dialog[open]').waitFor({state:'hidden'});await p.reload();
    await act(p,'settings');await act(p,'mediaVideoSettings');
    assert.equal(await elem(p,'#frVideo-videoBudget').inputValue(),'20');
    await act(p,'close','#dialog ');
   }
   await act(p,'navigate','','friends');step='contacts';
  }
  console.log('PASS desktop quality presets, restart and mobile source limits');
  await act(pc,'addfriend');await pc.fill('#newName',await phone.textContent('#codeText'));await act(pc,'saveName');
  await act(phone,'filter','','sent');await act(phone,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(phone);
  for(const p of [pc,phone]){
   await act(p,'filter','','all');await shown(p,'.friend-row .status.online');await act(p,'dm');
   if(await p.locator('#dismissFlash').isVisible())await p.locator('#dismissFlash').click();
  }
  step='answer without losing focus';
  await phone.fill('#compose','Черновик');await act(pc,'join','.topbar ');
  await shown(phone,'#dialog.personal-incoming[open] [data-do="accept"]');
  assert.equal(await phone.evaluate(()=>document.querySelector('#frameLumo').shadowRoot.activeElement?.id),'compose');
  await snap(phone,'A-ring');await act(phone,'accept','#dialog ');
  for(const p of [pc,phone]){
   await shown(p,'.tile[data-camera="0"]');await pollRtc(p,async()=>{
    for(const pc of fixture.pcs)if(pc.connectionState==='connected'&&await fixture.report(pc))return true;
   });
   assert.equal(await p.locator('#frameLumo .tile[data-camera]').count(),2);
  }
  console.log('PASS offline call, focus, two participants and Opus');
  step='V08 microphone recovery';
  await checkInput(pc,false);await checkInput(phone,true);
  step='stage layout';
  await snap(pc,'W016');await snap(phone,'A-call');
  await act(pc,'mediaLayout','','pair');await shown(pc,'.board.pair .topPeers');
  await snap(pc,'W004');await act(pc,'mediaLayout','','focus');
  await shown(pc,'.board.focus .others');await act(pc,'mediaLayout','','grid');
  await act(phone,'mediaLayout','','focus');await shown(phone,'.zoomPh .phStrip');
  await act(phone,'mediaLayout','','grid');
  for(const [width,height] of [[320,568],[360,800],[412,915],[568,320],[844,390],[768,1024],[360,440],[390,844]]){
   await phone.setViewportSize({width,height});await snap(phone,'A-stage-'+width+'x'+height);
   await inBounds(phone,'.phActions button');await inBounds(phone,'.call-heading button');
  }
  for(const [width,height] of [[780,560],[1920,1080],[1440,900]]){
   await pc.setViewportSize({width,height});await snap(pc,'W-stage-'+width+'x'+height);
   await inBounds(pc,'.stageDock button');await inBounds(pc,'.call-heading button');
  }
  step='participant';
  await act(pc,'participant','.tile:not([data-camera="0"]) ');
  await shown(pc,'#participantVolume');await actOrPerson(pc,'mute');
  await actOrPerson(pc,'mute');await actOrPerson(pc,'pin');await shown(pc,'.board.focus');
  await act(pc,'mediaLayout','','grid');
  step='camera consent';
  await act(pc,'cam','.mainDock ');await shown(pc,'[data-camera-confirm]:enabled');
  assert.equal(await phone.locator('#frameLumo .tile video').count(),0);
  await act(pc,'startVideo');await shown(phone,'.tile video');await act(pc,'cam','.mainDock ');
  await phone.locator('#frameLumo .tile video').waitFor({state:'hidden'});
  console.log('PASS layouts, participant settings and opt-in camera');
  step='Android hold-to-talk';
  const ptt=async()=>{
   await act(phone,'mediaOptions','.phActions ');await act(phone,'voiceSettings','#popup ');
   await act(phone,'voice-ptt','#dialog ');await act(phone,'voiceSave','#dialog ');
   await elem(phone,'#dialog[open]').waitFor({state:'hidden'});
  };
  await ptt();await shown(phone,'[data-talk]');
  const hot=await elem(phone,'[data-talk]').boundingBox();
  const enabled=v=>phone.waitForFunction(expected=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled===expected)),v);
  const audible=()=>pollRtc(phone,async()=>{for(const pc of fixture.pcs)if(pc.connectionState==='connected'&&await fixture.report(pc))return true;});
  await enabled(false);await phone.mouse.move(hot.x+hot.width/2,hot.y+hot.height/2);await phone.mouse.down();
  await enabled(true);await phone.evaluate(()=>window.dispatchEvent(new Event('blur')));await enabled(false);
  await phone.mouse.up();await ptt();await enabled(true);
  console.log('PASS Android push-to-talk and release on focus loss');
  step='share setup';
  await act(phone,'share','.phActions ');await shown(phone,'.share-sheet');await snap(phone,'A012');await act(phone,'close','#dialog ');
  await act(pc,'share','.mainDock ');await shown(pc,'.share-sheet');await snap(pc,'W031');
  await act(pc,'sourceTab','#dialog ',2);await shown(pc,'#dialog.siteEntry30 #url');
  const web=elem(pc,'#dialog #url'),launch=elem(pc,'#dialog [data-id="S03.launch"]');
  await web.fill('http://example.invalid');assert(await launch.isDisabled());
  await web.fill('https://example.invalid');assert(await launch.isEnabled());await snap(pc,'W143');
  await act(pc,'sourceTab','#dialog ',1);await shown(pc,'#shareQuality');
  await act(pc,'streamSettings','#dialog ');await shown(pc,'.qualityForm');await snap(pc,'W-quality');
  await act(pc,'close','#dialog ');await shown(pc,'.share-sheet');
  await act(pc,'systemSource','#dialog ');await shown(pc,'#dialog [data-do="start"]:enabled');await snap(pc,'W-preview');
  assert.equal(await phone.locator('#frameLumo [data-do="watchShare"]').count(),0);
  await act(pc,'start','#dialog ');await shown(pc,'.fr-player');await shown(phone,'[data-do="watchShare"]');
  step='live quality editor';
  await act(pc,'mediaHost','.capture ');await act(pc,'hostQuality','#popup ');
  const liveProfile=elem(pc,'#dialog.fr-quality-sheet #frVideoPreset');
  await liveProfile.waitFor();const activeMode=await pc.evaluate(()=>FrameLumoShare.state().quality);
  const originalSize=pc.viewportSize();
  if(output){
   for(const [width,height,key] of [[780,560,'W244'],[1920,1080,'W259']]){
    await pc.setViewportSize({width,height});await snap(pc,key);
   }
   await pc.setViewportSize(originalSize);
  }
  await liveProfile.selectOption(activeMode==='economy'?'cinema':'economy');
  await act(pc,'close','#dialog ');await shown(pc,'.capture [data-do=stop]');
  assert.equal(await pc.evaluate(()=>FrameLumoShare.state().quality),activeMode);
  step='viewer audio mixer';
  await act(pc,'mediaMixer','.capture ');await pc.locator('#mixBox[open][data-zone=Q05]').waitFor();
  await snap(pc,'W029');await pc.locator('#mixDismiss').click();await pc.locator('#mixBox[open]').waitFor({state:'hidden'});
  await shown(pc,'.capture [data-do="stop"]');console.log('PASS Windows mixer and return to the running capture');
  step='screen viewer';
  await snap(phone,'A010');await act(phone,'watchShare');await shown(phone,'.phPlayer [data-do="leaveShare"]');
  await phone.waitForFunction(()=>fixture.film()?.videoWidth>0);await snap(phone,'A011');
  const filmTime=await phone.evaluate(()=>fixture.film().currentTime);
  await act(pc,'mediaHost','.capture ');await act(pc,'revealShare','#popup ');
  await shown(pc,'.paused-overlay [data-do=revealShare]');
  await phone.waitForFunction(t=>fixture.film().currentTime>t+.1,filmTime);
  assert(await pc.evaluate(()=>FrameLumoShare.state().active&&!FrameLumoShare.state().paused));
  await act(pc,'revealShare','.paused-overlay ');await shown(pc,'.fr-player:not(.paused)');
  console.log('PASS S08 local hide keeps the remote screen playing');
  await act(pc,'mediaPauseOwn');await shown(phone,'.fr-player.paused');
  step='S08-P paused desktop replacement';
  await act(pc,'mediaHost','.capture ');await act(pc,'edit','#popup ');
  await act(pc,'systemSource','#dialog ');await shown(pc,'#dialog [data-do="start"]:enabled');await act(pc,'start','#dialog ');
  await elem(pc,'#dialog[open]').waitFor({state:'hidden'});
  assert(await pc.evaluate(()=>FrameLumoShare.state().paused));await shown(phone,'.fr-player.paused');
  await act(pc,'mediaPauseOwn');
  await shown(phone,'.fr-player:not(.paused)');
  console.log('PASS S08-P paused desktop replacement stays paused until the host resumes');
  step='two simultaneous screens';
  await phone.evaluate(()=>testAlerts.caps({displayApi:35,allowed:false,notifications:true}));
  await act(phone,'share','.phActions ');
  await elem(phone,'#mobileSurface30:enabled').selectOption('all');
  assert.equal(await elem(phone,'#gameSound30').isChecked(),false);
  await elem(phone,'#gameSound30').check();await shown(phone,'#gameNotice30:not([hidden])');
  await elem(phone,'.phoneQuality61 summary').click();
  for(const [k,v] of [['height','1080'],['fps','60'],['rate','14000']])
   await elem(phone,'[data-mobile-field="'+k+'"]').selectOption(v);
  await act(phone,'systemSource','#dialog ');
  await shown(phone,'#dialog [data-do="start"]:enabled');
  assert.deepEqual(await phone.evaluate(()=>[screenRequest.height,screenRequest.fps,screenRequest.playback,screenRequest.wholeScreen,screenGate,FrameLumoShare.state().hasSound]),[1080,60,true,true,false,true]);
  await shown(phone,'#dialog [data-do="start"]:enabled');await act(phone,'start','#dialog ');
  await phone.waitForFunction(()=>window.screenGate&&window.receivedPcm);
  await shown(pc,'[data-do="watchShare"]');await act(pc,'watchShare');
  if(await elem(pc,'#dialog [data-do="confirmWatch"]').isVisible())await act(pc,'confirmWatch','#dialog ');
  await pc.waitForFunction(()=>fixture.film()?.videoWidth>0);
  for(const p of [pc,phone]){
   assert.equal(await p.locator('#frameLumo .tile[data-camera]').count(),2);
   assert.equal(await p.locator('#frameLumo .fr-player').count(),2);
   await inBounds(p,'.capture button');await inBounds(p,'[data-do=leaveShare]');
  }
  await snap(phone,'A057');await snap(pc,'W053');
  step='S08-P paused Android replacement';
  const prior=await phone.evaluate(()=>window.displayID);
  await act(phone,'mediaHost','.capture ');await act(phone,'mediaPauseOwn','#popup ');
  await shown(pc,'.fr-player.paused');
  await phone.waitForFunction(()=>!window.screenGate);
  console.log('PASS Android capture target 1080p60, opt-in media PCM opens after publish and stops on pause');
  await act(phone,'mediaHost','.capture ');await act(phone,'edit','#popup ');
  await shown(phone,'#dialog:has-text("Android завершит текущий захват")');
  assert.equal(await elem(phone,'#gameSound30').isChecked(),false);
  assert(await phone.evaluate(before=>displayID===before,prior));
  await act(phone,'systemSource','#dialog ');await shown(phone,'#dialog [data-do=start]:enabled');
  assert(await phone.evaluate(before=>displayID!==before&&displayID&&FrameLumoShare.state().paused,prior));
  await act(phone,'start','#dialog ');await elem(phone,'#dialog[open]').waitFor({state:'hidden'});
  assert(await phone.evaluate(()=>FrameLumoShare.state().paused));await shown(pc,'.fr-player.paused');
  await act(phone,'mediaHost','.capture ');await act(phone,'mediaPauseOwn','#popup ');
  await elem(pc,'.fr-player.paused').waitFor({state:'hidden'});
  console.log('PASS S08-P Android uses fresh OS consent and keeps the new source paused');
  await act(phone,'stop','.capture ');
  await shown(phone,'.phPlayer [data-do="leaveShare"]');
  await shown(pc,'.capture [data-do="stop"]');await audible();
  console.log('PASS two simultaneous screens and independent host stop');
  step='S08-2 exclude only for this show';
  await act(pc,'mediaHost','.capture ');await act(pc,'viewers','#popup ');
  await act(pc,'excludeShare','#dialog ');await act(pc,'cancelViewer','#dialog ');
  await shown(phone,'[data-do=leaveShare]');
  await act(pc,'excludeShare','#dialog ');await act(pc,'confirmViewer','#dialog ');
  await elem(phone,'.fr-player').waitFor({state:'hidden'});await act(pc,'close','#dialog ');
  await audible();assert.equal(await phone.locator('#frameLumo [data-do=watchShare]').count(),0);
  await act(pc,'stop','.capture ');
  await act(pc,'share','.mainDock ');await act(pc,'systemSource','#dialog ');
  await shown(pc,'#dialog [data-do=start]:enabled');await act(pc,'start','#dialog ');
  await act(phone,'watchShare');await phone.waitForFunction(()=>fixture.film()?.videoWidth>0);
  console.log('PASS S08-2 exclude is scoped to one broadcast, voice and next show still work');
  step='S10 Windows stop with Android playback';
  await act(phone,'share','.phActions ');await act(phone,'systemSource','#dialog ');
  await shown(phone,'#dialog [data-do=start]:enabled');await act(phone,'start','#dialog ');
  await act(pc,'watchShare');await pc.waitForFunction(()=>fixture.film()?.videoWidth>0);
  await act(pc,'stop','.capture ');await shown(pc,'[data-do=leaveShare]');
  await shown(phone,'.capture [data-do=stop]');await audible();
  const now=await pc.evaluate(()=>fixture.film().currentTime);
  await pc.waitForFunction(t=>fixture.film().currentTime>t+.15,now);
  if(output){
   await phone.locator('#flash:visible').first().waitFor({state:'hidden',timeout:5200}).catch(()=>{});
   await snap(phone,'A013');
  }
  console.log('PASS S10 Windows stops its own broadcast with one click, phone playback and voice continue');
  step='S08-2 Android exclusion';
  await act(phone,'mediaHost','.capture ');await act(phone,'viewers','#popup ');
  await act(phone,'excludeShare','#dialog ');await act(phone,'confirmViewer','#dialog ');
  await elem(pc,'.fr-player').waitFor({state:'hidden'});await act(phone,'close','#dialog ');
  assert.equal(await pc.locator('#frameLumo [data-do=watchShare]').count(),0);
  await act(phone,'stop','.capture ');await act(phone,'share','.phActions ');
  await act(phone,'systemSource','#dialog ');await shown(phone,'#dialog [data-do=start]:enabled');await act(phone,'start','#dialog ');
  await act(pc,'watchShare');await pc.waitForFunction(()=>fixture.film()?.videoWidth>0);
  await act(pc,'leaveShare');await shown(pc,'[data-do=watchShare]');
  console.log('PASS S08-2 Android excludes only on this broadcast, same Windows peer can watch next time');
  step='S08-P Android decline after release';
  await act(phone,'mediaHost','.capture ');await act(phone,'edit','#popup ');
  await phone.evaluate(()=>window.deny=true);
  await act(phone,'systemSource','#dialog ');
  await phone.waitForFunction(()=>!FrameLumoShare.state().active&&!window.displayID);
  await phone.evaluate(()=>window.deny=false);await audible();
  console.log('PASS S08-P declined Android replacement releases both captures and leaves voice active');
  console.log('PASS quality setup, preview isolation, viewing, pause and independent leave');
  step='V06 private show';
  await act(pc,'share','.mainDock ');await act(pc,'shareScope','#dialog ','private');
  await shown(pc,'[data-do=shareScope][data-val=private][aria-pressed=true]');
  await act(pc,'systemSource','#dialog ');await shown(pc,'#dialog [data-do="start"]:enabled');await act(pc,'start','#dialog ');
  await shown(pc,'.capture [data-do=stop]');
  step='hangup';
  await audible();await act(phone,'leave','.phActions ');await act(phone,'close','#dialog ');
  await shown(phone,'.phActions');await act(pc,'leave','.mainDock ');await act(pc,'mediaHang','#dialog ');
  await phone.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await shown(phone,'[data-do=watchShare]');
  assert.equal(await pc.evaluate(()=>FrameLumoShare.state().active),true);
  await act(pc,'stop','.capture ');
  await pc.waitForFunction(()=>!FrameLumoShare.state().active);
  await shown(phone,'#compose');assert.equal(await elem(phone,'#compose').inputValue(),'Черновик');console.log('PASS V06 separate show survives hangup');
  assert.deepEqual(errors,[]);console.log('PASS exit confirmation, capture release and preserved draft');
 }catch(e){
  console.error('Media step',step);if(pc)await snap(pc,'W-error');if(phone)await snap(phone,'A-error');throw e;
 }finally{await browser.close();server.close();}
}
const actOrPerson=(p,action)=>elem(p,'[data-person-action='+action+']').click();
run().catch(error=>{console.error(error);process.exitCode=1;});
