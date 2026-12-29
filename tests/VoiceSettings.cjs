'use strict';
// Local Lumo UI, synthetic devices with long Windows endpoint names.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
const {pollRtc}=require('./AndroidFull.cjs');
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const out=process.env.FR_LUMO_OUT;
 try{
  const p=await participant('Audio');
  p.setDefaultTimeout(15000);
  const root='#frameLumo ',modal=p.locator(root+'#dialog[open]');
  const action=name=>p.locator(root+'[data-do="'+name+'"]:visible').first().click();
  const open=async()=>{
   await action('settings');await action('soundSettings');
   await modal.locator('#voiceIn:enabled').waitFor();
  };
  const openCallSettings=async()=>{await action('mediaOptions');await action('voiceSettings');};
  const moveThreshold=async key=>{
   const range=modal.locator('#voiceThreshold');
   if(!await range.isVisible())await modal.locator('#voiceAutomatic30').click();
   await range.press(key);
  };
  const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('frameroom.voice.audio.v1')));
  const setupDevices=()=>p.evaluate(()=>{
   Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>[
    {kind:'audioinput',deviceId:'in',label:'Микрофон (USB Audio Device High Definition Audio Controller) '.repeat(6)},
    {kind:'audiooutput',deviceId:'out',label:'Динамики (High Definition Audio Device) '.repeat(7)}
   ]});
  });
  await action('setup');await p.fill('#nickname','Проверка');await action('saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await p.waitForSelector(root+'.my-face .status.online');
  await setupDevices();
  const keys=['noise','echo','agc','ptt'];
  const row=k=>modal.locator('[data-do="voice-'+k+'"]');
  const verify=async(k,on)=>{
   assert.equal(await row(k).getAttribute('aria-checked'),String(on),k);
   assert.equal(await row(k).locator('.toggle.on').count(),Number(on),k);
  };
  const layout=async(name,width,height)=>{
   await p.setViewportSize({width,height});
   if(out){
    fs.mkdirSync(out,{recursive:true});
    await modal.screenshot({path:out+'/'+name+'.png',animations:'disabled'});
   }
   const metrics=await modal.evaluate(d=>{
    const content=d.querySelector('.sheet-content'),grid=d.querySelector('.audio-prefs');
    const {left,right}=grid.getBoundingClientRect();
    const nodes=[...grid.querySelectorAll('select,.toggle,#voiceThreshold,#voiceLevel,#voiceMicVolume,#voiceMicLevel,#voiceMicReset,small:not([hidden])')];
    const outside=nodes.filter(n=>!n.closest('[hidden]')).filter(n=>{
     const r=n.getBoundingClientRect();
     return r.left<left-1||r.right>right+1||r.width<1||r.height<1;
    }).map(n=>n.id||n.className||n.tagName);
    return {width:content.clientWidth,scroll:content.scrollWidth,outside,count:nodes.length};
   });
   console.log(name,metrics);
   assert.ok(metrics.count>=12);assert.deepEqual(metrics.outside,[]);
   assert.ok(metrics.scroll<=metrics.width+1);
  };
  for(const name of ['night','day']){
   if(await p.locator('#frameLumo').getAttribute('data-theme')!==name)await action('theme');
   await open();await layout(name,1440,900);
   await layout(name+'-short',1280,720);
   assert.equal(await modal.locator('#voiceMicLevel').textContent(),'100%');
   assert.equal(await modal.locator('#voiceOutputLevel').textContent(),'100%');
   await modal.locator('#voiceOutputVolume').press('ArrowLeft');
   assert.equal(await modal.locator('#voiceOutputLevel').textContent(),'99%');
   await modal.locator('#voiceMicVolume').press('End');
   assert.equal(await modal.locator('#voiceMicLevel').textContent(),'200%');
   assert.equal(await modal.locator('#voiceLevel').textContent(),'−47 дБ');
   assert.equal(await modal.locator('#voiceAuto').getAttribute('aria-pressed'),'true');
   await modal.locator('#voiceIn').selectOption('in');await modal.locator('#voiceOut').selectOption('out');
   for(const w of [780,460,390,360,320,820])await layout(name+'-'+w,w,w===780?802:w===820?390:600);
   for(const k of keys){
    await verify(k,k!=='ptt');await row(k).locator('.toggle').click();await verify(k,k==='ptt');
   }
   await moveThreshold('End');
   assert.equal(await modal.locator('#voiceLevel').textContent(),'−12 дБ');
   assert.equal(await modal.locator('#voiceAuto').getAttribute('aria-pressed'),'false');
   await modal.locator('#voiceAuto').click();
   assert.equal(await modal.locator('#voiceLevel').textContent(),'−47 дБ');
   assert.equal(await modal.locator('#voiceAuto').getAttribute('aria-pressed'),'true');
   await moveThreshold('ArrowRight');
   assert.ok(+await modal.locator('#voiceThreshold').inputValue()>30,'Fine tuning starts at the automatic marker');
   await moveThreshold('End');
   await p.setViewportSize({width:1440,height:900});
   if(name==='night'){
    await p.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await saved(),null);
   }else{
    await action('voiceSave');await modal.waitFor({state:'hidden'});
    assert.deepEqual(await saved(),{input:'in',output:'out',noise:false,echo:false,agc:false,ptt:true,threshold:100,micVolume:200,outputVolume:99});
    await open();
    for(const k of keys)await verify(k,k==='ptt');
    assert.equal(await modal.locator('#voiceOut').inputValue(),'out');
    assert.equal(await modal.locator('#voiceIn').inputValue(),'in');
    assert.equal(await modal.locator('#voiceMicVolume').inputValue(),'200');
    await modal.locator('#voiceMicReset').click();
    assert.equal(await modal.locator('#voiceMicVolume').inputValue(),'100');
    assert.equal(await modal.locator('#voiceLevel').textContent(),'−12 дБ');
   }
  }
  assert.equal(await p.evaluate(()=>fixture.noise.length),0);
  console.log('Voice settings OK: long devices, four switches, mic volume, threshold, cancel, save and reopen without capture');
  // Reset to the system default and verify an error + retry through the
  // in-call dialog. ClientHarness supplies artificial Web Audio tracks.
  for(const k of keys)await row(k).click();
  for(const id of ['voiceIn','voiceOut'])await modal.locator('#'+id).selectOption('');
  await moveThreshold('Home');
  await action('voiceSave');await modal.waitFor({state:'hidden'});
  // Drive the real gate with the synthetic fixture. The input remains on
  // the same pre-gain scale even when the gate blocks the outgoing signal.
  await p.setViewportSize({width:1280,height:720});
  await open();
  const started=await saved();
  const gauge=modal.locator('#micCheckLevel');
  const heard=async()=>modal.locator('.mic-signal[data-tone=open]').waitFor();
  await action('testMic');await heard();
  const db=Number(await gauge.getAttribute('aria-valuenow'));
  assert.ok(db>-30&&db<-13,'Input in dBFS');
  await moveThreshold('End');
  await modal.locator('.mic-signal[data-tone=quiet]').waitFor();
  assert.ok(Math.abs(Number(await gauge.getAttribute('aria-valuenow'))-db)<=3,'Gate did not change the measured input');
  await modal.locator('#voiceMicVolume').press('End');
  await modal.locator('#voiceAuto').click();await heard();
  assert.deepEqual(await saved(),started,'Local check is private and does not persist settings');
  await p.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
  assert.ok(await p.evaluate(()=>fixture.noise.length===1&&fixture.noise[0].track.readyState==='ended'));
  assert.deepEqual(await saved(),started);
  console.log('PASS local dBFS meter, manual gate, automatic reset, release and cancelled edits');
  const q=await participant('Listener');
  const click=(page,selector)=>page.locator(root+selector+':visible').first().click();
  await click(q,'[data-do=setup]');await q.fill('#nickname','Слушатель');await click(q,'[data-do=saveIdentity]');
  await q.waitForFunction(()=>!!window.discovery?.name);await q.waitForSelector(root+'.my-face .status.online');
  await click(q,'.navlist [data-val=friends]');await click(q,'[data-do=addfriend]');
  await q.fill('#newName',await p.textContent('#codeText'));await click(q,'[data-do=saveName]');
  await click(p,'.navlist [data-val=friends]');await click(p,'[data-do=filter][data-val=sent]');
  await action('approveFriend');await require('./StudioRoutes.cjs').confirmFriend(p);
  await click(p,'[data-do=filter][data-val=all]');
  await p.waitForSelector(root+'.friend-row .status.online');
  await click(p,'.friend-row [data-do=dial]');await click(q,'#dialog[open] [data-do=accept]');
  for(const tab of [p,q]){
   await tab.evaluate(()=>{fixture.callPC=()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
    pc.getReceivers().some(r=>r.track.kind==='audio'));});
   await tab.waitForFunction(()=>!!fixture.callPC());
  }
  await p.waitForSelector(root+'.dock [data-do=mic]:not(.off)');
  await p.waitForFunction(()=>fixture.callPC()?.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled));
  await pollRtc(q,async()=>!!await fixture.report(fixture.callPC()));
  await p.evaluate(()=>{
   const raw=fixture.noise.at(-1).track;
   fixture.sender=fixture.callPC().getSenders().find(s=>s.track?.kind==='audio').track;
   const filters=fixture.filters={noiseSuppression:true,echoCancellation:true,autoGainControl:true};
   raw.getSettings=()=>({...filters});
   raw.applyConstraints=async values=>{
    if(!fixture.retry)throw new DOMException('Synthetic failure','NotReadableError');
    for(const k of Object.keys(filters))filters[k]=values[k].exact??values[k];
   };
  });
  const sources=await p.evaluate(()=>fixture.noise.length);
  await openCallSettings();await heard();
  assert.equal(await modal.locator('[data-do=testMic]').count(),0,'No second microphone in a call');
  assert.equal(await p.evaluate(()=>fixture.noise.length),sources);
  await moveThreshold('End');
  await p.waitForTimeout(340);
  assert.equal(await modal.locator('.mic-signal').getAttribute('data-tone'),'open','Unsaved threshold did not mute a call');
  await modal.locator('#voiceAuto').click();
  await modal.locator('#voiceMicVolume').press('Home');
  assert.equal(await modal.locator('#voiceMicLevel').textContent(),'0%');
  await action('voiceSave');await modal.waitFor({state:'hidden'});
  await p.waitForFunction(()=>!fixture.sender.enabled);
  assert.equal((await saved()).micVolume,0);
  await openCallSettings();
  await modal.locator('#voiceMicReset').click();await action('voiceSave');await modal.waitFor({state:'hidden'});
  await p.waitForFunction(()=>fixture.sender.enabled&&fixture.callPC().getSenders().some(s=>s.track===fixture.sender));
  assert.equal((await saved()).micVolume,100);
  await openCallSettings();
  for(const k of ['noise','echo'])await row(k).click();
  await action('voiceSave');
  await modal.locator('#voiceSettingsError:visible').waitFor();
  assert.match(await modal.locator('#voiceSettingsError').textContent(),/шумоподавление/i);
  assert.equal((await saved()).noise,true);assert.equal((await saved()).echo,true);
  await p.evaluate(()=>{fixture.retry=true;});
  await action('voiceSave');await modal.waitFor({state:'hidden'});
  assert.deepEqual(await p.evaluate(()=>fixture.filters),{noiseSuppression:false,echoCancellation:false,autoGainControl:true});
  await openCallSettings();await verify('noise',false);await verify('echo',false);
  for(const k of ['noise','echo'])await row(k).click();
  await action('voiceSave');await modal.waitFor({state:'hidden'});
  assert.ok(await p.evaluate(()=>fixture.callPC().getSenders().some(s=>s.track===fixture.sender)&&
    fixture.sender.enabled&&fixture.filters.noiseSuppression&&fixture.filters.echoCancellation));
  const before=await q.evaluate(async()=>(await fixture.report(fixture.callPC())).totalAudioEnergy);
  await pollRtc(q,async n=>(await fixture.report(fixture.callPC()))?.totalAudioEnergy>n,before);
  await click(p,'.dock [data-do=leave]');await action('mediaHang');
  await p.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  assert.deepEqual(errors,[]);
  console.log('Call OK: in-dialog failure, retry, same outgoing audio track and continuing Opus');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
