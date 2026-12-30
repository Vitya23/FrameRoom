'use strict';
// Headless and muted. ClientHarness replaces both capture entry points before
// application code. Only vary what the artificial source reports about DSP.
const assert=require('node:assert/strict'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const act=(p,k,scope='',val='')=>q(p,scope+' [data-do="'+k+'"]'+(val?'[data-val="'+val+'"]':'')+':visible').click();
async function check(){
 const {browser,server,participant,errors}=await openClients();
 try{
  for(const mobile of [false,true]){
   const p=await participant(mobile?'Телефон':'Компьютер',{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
   p.setDefaultTimeout(12500);
   if(mobile)await p.route('**/stream/voice-model.js',route=>route.fulfill({
    path:path.join(process.env.FR_FULL_WEB,'stream','voice-model.js'),contentType:'text/javascript',
    headers:{'Content-Security-Policy':"default-src 'none'; script-src 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'"}
   }));
   await p.addInitScript(guest,mobile);await p.reload();
   await act(p,'setup');await p.fill('#nickname','Голос');await act(p,'saveIdentity','#dialog[open]');
   await q(p,'.my-face .online').waitFor();
   if(mobile)await act(p,'navigate','.navlist','account');
   await act(p,'settings');await act(p,'soundSettings','#dialog[open]');
   const modal=(k,v)=>act(p,k,'#dialog[open]',v);
   await p.evaluate(fallback=>{
    if(fallback)window.Worker=class{constructor(){throw Error('Local compilation unavailable');}};
    const Audio=window.FrameVoiceAudio;
    window.FrameVoiceAudio=class extends Audio{
     constructor(options){
      super(options);
      if(this.purpose==='listen')window.monitor=this;
     }
     level(){
      if(this.purpose!=='room')return super.level();
      // Only this guided-test fixture simulates silence, speech and a soft
      // ending, driving the real UI timers and the calibration algorithm.
      this.roomStart??=performance.now();
      const second=(performance.now()-this.roomStart)/1000;
      return {db:second<3?-58:second<8?-20:-42,open:second>=3,thresholdDb:-48};
     }
     bindRaw(s,raw){
      if(!fixture.noise.some(n=>n.track===raw))throw Error('Expected fake microphone');
      const dsp={noiseSuppression:false,echoCancellation:true,autoGainControl:true};
      raw.getSettings=()=>({...dsp});
      raw.applyConstraints=async c=>{
       if(window.fixedDSP)throw new DOMException('Fixed hardware','NotSupportedError');
       for(const k in dsp)if(k in c)dsp[k]=c[k].ideal??c[k].exact??c[k];
      };
      super.bindRaw(s,raw);
     }
    };
    window.MediaRecorder=class{constructor(){throw Error('Unexpected recording');}};
   },process.argv.includes('--fallback'));
   const saved=()=>p.evaluate(()=>localStorage.getItem('frameroom.voice.audio.v1'));
   const before=await saved();
   if(process.env.FR_LUMO_OUT&&!process.argv.includes('--fallback')){
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:path.join(process.env.FR_LUMO_OUT,mobile?'settings-phone.png':'settings-desktop.png')});
   }
   const listen=async()=>{
    await modal('micListen');
    await p.waitForFunction(()=>window.monitor?.local?.monitor&&monitor.context.state==='running');
    await p.waitForTimeout(360);
    const result=await p.evaluate(()=>({processing:monitor.processing,failed:monitor.local?.failed,peers:monitor.peers.size,
     mic:monitor.mic?.enabled,settings:monitor.local?.raw.getSettings(),frames:monitor.level()?.db}));
    console.log('Live',mobile?'Android':'Windows',JSON.stringify(result));
    assert.equal(result.peers,0);assert(result.mic&&result.frames>-90);
    if(process.argv.includes('--fallback'))assert(result.processing.noise&&!result.processing.local,'system fallback');
    else assert(result.processing.local&&!result.settings.noiseSuppression,'RNNoise failed to activate');
   };
   await listen();
   const input=q(p,'#voiceMicVolume');
   await input.press('End');await p.waitForFunction(()=>monitor.settings.micVolume===200);
   await modal('micMode','strong');await p.waitForFunction(()=>monitor.settings.strong);
   await modal('voice-echo');await p.waitForFunction(()=>!monitor.processing.echo);
   await modal('micMode','system');await p.waitForFunction(()=>monitor.processing.noise&&!monitor.processing.local);
   const power=async()=>{
    await p.waitForTimeout(230);
    return p.evaluate(()=>{
     const buf=new Float32Array(tap.fftSize);tap.getFloatTimeDomainData(buf);
     return Math.sqrt(buf.reduce((s,x)=>s+x*x,0)/buf.length);
    });
   };
   await p.evaluate(()=>{
    window.tap=monitor.context.createAnalyser();tap.fftSize=4096;
    monitor.local.monitor.connect(tap);
   });
   const loud=await power();
   await q(p,'#voiceMicReset').click();await p.waitForFunction(()=>monitor.settings.micVolume===100);
   const regular=await power();
   assert(regular>.025&&loud/regular>1.75&&loud/regular<2.25,'gain at local output '+loud+' / '+regular);
   const volume=q(p,'#voiceListenLevel');
   await volume.press('Home');assert(await power()<.00001);
   assert(await p.evaluate(()=>monitor.mic.enabled&&monitor.settings.outputVolume===100&&monitor.settings.micVolume===100));
   await volume.press('End');assert(await power()>regular*1.4);
   await volume.evaluate(el=>{el.value=60;el.dispatchEvent(new Event('input',{bubbles:true}));});
   await q(p,'.micAdvanced summary').click();
   await q(p,'#voiceHold').press('End');
   await p.waitForFunction(()=>monitor.settings.holdMs===600);
   await q(p,'#voiceHold').press('Home');
   await p.waitForFunction(()=>monitor.settings.holdMs===120);
   await q(p,'.micAdvanced summary').click();
   await p.evaluate(()=>{window.fixedDSP=true;});
   await modal('voice-echo');
   await p.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelector('#micCheckHint').textContent.includes('отклонило'));
   assert(await p.evaluate(()=>!monitor.closed&&!monitor.processing.echo));
   assert(await power()>.025);
   await p.evaluate(()=>{window.fixedDSP=false;});
   await modal('micMode','auto');await p.waitForFunction(()=>!monitor.settings.system&&!monitor.settings.strong);
   await q(p,'#voiceAutomatic30').click();
   await q(p,'#voiceThreshold').press('End');
   await p.waitForFunction(()=>monitor.settings.threshold===100);
   await q(p,'#voiceAutomatic30').click();
   await p.waitForFunction(()=>monitor.settings.threshold===0);
   await input.press('Home');await p.waitForFunction(()=>monitor.muted&&monitor.settings.micVolume===0);
   assert(await power()<.00001);
   await q(p,'#voiceMicReset').click();await p.waitForFunction(()=>monitor.mic?.enabled&&monitor.settings.micVolume===100);
   assert.equal(await p.evaluate(()=>fixture.noise.length),1);
   assert.equal(await saved(),before);
   await q(p,'.micAdvanced summary').scrollIntoViewIfNeeded();
   const stop=q(p,'[data-do=micListen]');
   const visible=await stop.evaluate(b=>{
    const box=b.getBoundingClientRect();
    return b.getRootNode().elementFromPoint(box.x+box.width/2,box.top+6)===b;
   });
   if(process.env.FR_LUMO_OUT&&!process.argv.includes('--fallback')){
    await q(p,'.audioPage30').evaluate(panel=>panel.closest('.doc').scrollTop=0);
    await p.mouse.move(3,3);
    await p.waitForTimeout(250);
    await p.screenshot({path:path.join(process.env.FR_LUMO_OUT,mobile?'monitor-phone.png':'monitor-desktop.png')});
   }
   assert(visible,'stop monitoring while scrolling');
   if(!process.argv.includes('--fallback')){
    await p.evaluate(()=>monitor.local.node.port.onmessage({data:{fallback:true}}));
    await p.waitForFunction(()=>!monitor.processing.local&&monitor.processing.noise&&
     document.getElementById('frameLumo').shadowRoot.querySelector('#micCheckHint').textContent.includes('Системное'));
    assert(await p.evaluate(()=>!monitor.closed&&fixture.noise.length===1));
    console.log('PASS late worklet fallback updates the live indicator without reopening');
   }
   await modal('micListen');
   await p.waitForFunction(()=>monitor.closed&&!monitor.context&&fixture.noise.every(m=>m.track.readyState==='ended'));
   if(!process.argv.includes('--fallback')){
    await modal('micRoom');
    await q(p,'#micCheckHint[data-result="signal"]').waitFor({timeout:16000});
    assert.equal(await q(p,'#voiceMicVolume').inputValue(),'115');
    assert(Number(await q(p,'#voiceThreshold').inputValue())>0);
    assert.equal(await saved(),before);
    assert(await p.evaluate(()=>fixture.noise.every(m=>m.track.readyState==='ended')));
    console.log('PASS local room check, 3/5/3 s, draft only');
   }
   if(mobile){
    await p.evaluate(()=>{
     window.reportOutput=current=>testAlerts.inject({type:'callRoutes',current,
      devices:[{id:'wired',type:'wired'},{id:'speaker',type:'speaker'}]});
     window.FrameVoiceAudio.prototype.listenLocal=async function(...args){
      if(window.holdListen)await new Promise(resolve=>{window.releaseListen=resolve;});
      return Object.getPrototypeOf(window.FrameVoiceAudio.prototype).listenLocal.call(this,...args);
     };
     window.holdListen=true;
    });
    await modal('micListen');
    await p.waitForFunction(()=>!!window.releaseListen);
    await p.evaluate(()=>reportOutput('wired'));
    await p.waitForFunction(()=>FrameAndroid.routes?.current==='wired');
    assert(await p.evaluate(()=>!monitor.closed&&!monitor.local.monitor));
    await p.evaluate(()=>reportOutput('speaker'));
    await p.waitForFunction(()=>monitor.closed&&fixture.noise.every(m=>m.track.readyState==='ended'));
    await p.evaluate(()=>{window.holdListen=false;releaseListen();window.AudioWorkletNode=class{constructor(){throw Error('unavailable');}};});
    console.log('PASS first route report accepted, headset change cancels pending playback');
   }
   await listen();
   if(mobile)await p.evaluate(()=>testAlerts.lifecycle(false));
   else await p.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
   await p.waitForFunction(()=>monitor.closed&&fixture.noise.every(m=>m.track.readyState==='ended'));
   assert.equal(await saved(),before);
   console.log('PASS local real-time playback, new gains/modes, no persistence, mute, stop, route/background release');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
check().catch(e=>{console.error(e);process.exitCode=1;});
