'use strict';
// Offline clients with the synthetic microphone from ClientHarness.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {pollRtc}=require('./AndroidFull.cjs');

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>el(p,q+':visible').click();
 const show=(p,q)=>el(p,q).waitFor();
 const profile='#app .rail-profile:visible';
 const settings=profile+' [data-do=settings]';
 const mic='.profileLine [data-do=mic]',ears='.profileLine [data-do=ears]';
 const sound=p=>pollRtc(p,async()=>!!await fixture.report(fixture.callPC()));
 async function idle(p){
  await show(p,settings);
  await el(p,'#app :is(.voiceDeck,.stageDock,.session-strip,[data-do=mic]):visible').waitFor({state:'hidden'});
 }
 async function setup(name){
  const p=await participant(name);
  p.setDefaultTimeout(18000);
  await show(p,'.welcome [data-do=setup]');
  assert.equal(await el(p,'#app :is(.rail-profile,[data-do=mic])').count(),0);
  assert.equal(await p.evaluate(()=>fixture.noise.length),0);
  await click(p,'[data-do=setup]');await p.fill('#nickname',name);await click(p,'[data-do=saveIdentity]');
  await p.waitForFunction(()=>!!window.discovery?.name);await show(p,'.my-face .status.online');
  await click(p,'.navlist [data-val=friends]');await idle(p);
  return p;
 }
 async function state(p,on,listen=true,stage=true){
  await show(p,mic+(on?'.ready':'.muted')+':enabled');
  await show(p,ears+(listen?'.ready':'.muted')+':enabled');
  if(stage){
   await show(p,'.mainDock [data-do=mic]'+(on?':not(.off)':'.off'));
   await show(p,'.mainDock [data-do=ears]'+(listen?':not(.off)':'.off'));
  }
  await p.waitForFunction(on=>!!fixture.callPC()&&fixture.callPC().getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled)===on,on);
 }
 async function fit(p,wide=false,active=false){
  await show(p,wide?'.profileLine':'.rail.navlist.rail-profile');
  const layout=await el(p,'#app').evaluate((app,active)=>{
   const visible=s=>[...app.querySelectorAll(s)].filter(e=>e.getBoundingClientRect().width>0);
   const panels=visible('.rail-profile'),box=panels[0],panel=box.getBoundingClientRect();
   const rail=app.querySelector('.rail'),list=app.querySelector('.sidebar')?.getBoundingClientRect();
   const full=box.matches('.profileDeck');
   const buttons=['.my-face','[data-do=settings]'];
   if(active&&full)buttons.push('[data-do=mic]','[data-do=ears]','[data-do=mediaQuick][data-val=voiceIn]',
    '[data-do=mediaQuick][data-val=voiceOut]','[data-do=leave]');
   const present=(b,bounds)=>{
    if(!b)return false;
    const r=b.getBoundingClientRect();
    return r.width>=(b.classList.contains('levelArrow')?14:24)&&r.height>=24&&
     r.left>=bounds.left-1&&r.right<=bounds.right+1&&r.top>=bounds.top-1&&r.bottom<=bounds.bottom+1&&
     b.contains(app.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2));
   };
   const broken=buttons.filter(q=>!present(box.querySelector(q),panel));
   if(active&&!full){
    const strip=app.querySelector('.session-strip');
    for(const act of ['mic','leave'])if(!strip||!present(strip.querySelector('[data-do='+act+']'),strip.getBoundingClientRect()))broken.push(act);
   }
   return {
    unique:panels.length===1,
    bottom:Math.abs(panel.bottom-innerHeight)<1,
    broken,
    rail:rail.scrollWidth<=rail.clientWidth+1&&rail.scrollHeight<=rail.clientHeight+1,
    wide:panel.width>200,
    aligned:full?!!list&&Math.abs(panel.bottom-list.bottom)<2&&Math.abs(panel.left-list.left)<2&&
     Math.abs(panel.right-list.right)<2:panel.left===0&&panel.width===rail.getBoundingClientRect().width,
    status:!!box.querySelector(full?'.my-face small':'.my-face .status.online')?.getBoundingClientRect().height
   };
  },active);
  assert.deepEqual(layout,{unique:true,bottom:true,broken:[],rail:true,wide,aligned:true,status:true});
 }
 async function close(p){
  await p.keyboard.press('Escape');await el(p,'#dialog').waitFor({state:'hidden'});
 }
 async function shot(p,name){
  if(!process.env.FR_LUMO_OUT)return;
  require('node:fs').mkdirSync(process.env.FR_LUMO_OUT,{recursive:true});
  await p.mouse.move(0,0);
  await el(p,profile).screenshot({path:process.env.FR_LUMO_OUT+'/'+name+'.png',animations:'disabled'});
 }
 try{
  const a=await setup('Алина'),b=await setup('Борис');
  await fit(a);
  for(const tab of ['calls','channels','chats']){
   await click(a,'.navlist [data-val='+tab+']');await fit(a,tab!=='calls');
  }
  assert.equal(await el(a,'.my-face b').textContent(),'Алина');
  await show(a,'.my-face small:has-text("В сети")');
  await shot(a,'profile-idle');
  await a.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[
   {kind:'audioinput',deviceId:'test-in',label:'Тестовый микрофон'},
   {kind:'audiooutput',deviceId:'test-out',label:'Тестовые наушники'}
  ]}));
  await click(a,settings);await show(a,'#dialog.frSettings30[open]');
  await click(a,'#dialog [data-do=soundSettings]');
  for(const [device,id] of [['voiceIn','test-in'],['voiceOut','test-out']]){
   await show(a,'#dialog[open] #'+device+':enabled');
   assert.equal(await el(a,'#'+device+' option[value='+id+']').count(),1);
  }
  await close(a);
  await click(a,'.navlist [data-val=friends]');
  await a.keyboard.press('m');assert.equal(await a.evaluate(()=>fixture.noise.length),0);
  await click(b,'[data-do=addfriend]');await b.fill('#newName',await a.textContent('#codeText'));
  await click(b,'[data-do=saveName]');await click(a,'[data-do=filter][data-val=sent]');
  await click(a,'[data-do=approveFriend]');await require('./StudioRoutes.cjs').confirmFriend(a);await click(a,'[data-do=filter][data-val=all]');
  await show(a,'.friend-row .status.online');await click(a,'.friend-row [data-do=dm]');await click(a,'.topbar [data-do=join]');
  await show(b,'#dialog[open] [data-do=accept]');
  assert.equal(await b.evaluate(()=>fixture.noise.length),0,'No capture while ringing');
  await click(b,'#dialog[open] [data-do=accept]');
  for(const p of [a,b]){
   await p.evaluate(()=>{fixture.callPC=()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
    pc.getReceivers().some(r=>r.track.kind==='audio'));});
   await p.waitForFunction(()=>!!fixture.callPC());
   await state(p,true);assert.equal(await p.evaluate(()=>fixture.noise.length),1);
  }
  for(const device of ['voiceIn','voiceOut']){
   await click(a,'.profileLine [data-do=mediaQuick][data-val='+device+']');
   await click(a,'#popup [data-do=voiceSettings][data-val='+device+']');
   await show(a,'#dialog[open] .requested-device #'+device+':focus');
   await close(a);
  }
  await click(a,mic);await state(a,false);
  await click(a,mic);await state(a,true);
  await sound(b);
  await click(a,ears);await state(a,false,false);
  await click(a,'.mainDock [data-do=ears]');await state(a,true);
  await a.keyboard.press('m');await state(a,false);
  await click(a,'.mainDock [data-do=mic]');await state(a,true);
  await fit(a,true,true);
  await shot(a,'profile-stage');
  await click(a,'[data-do=minCall]');await show(a,'.voiceExtras [data-do=mediaOptions]');
  await fit(a,true,true);await shot(a,'profile-controls');
  await click(a,'[data-do=theme]');await fit(a,true,true);
  await click(a,ears);await state(a,false,false,false);
  await click(a,ears);await state(a,true,true,false);
  await click(a,'.my-face');await click(a,'#dialog [data-do=setup]');
  const name='Александра Александровна';
  await a.fill('#nickname',name);await click(a,'#dialog [data-do=saveIdentity]');
  await show(a,'.my-face b:has-text("'+name+'")');await fit(a,true,true);
  await a.setViewportSize({width:1001,height:640});await fit(a,true,true);
  assert.equal(await el(a,'.my-face b').textContent(),name);
  assert((await el(a,'.my-face').getAttribute('aria-label')).includes(name));
  await a.setViewportSize({width:780,height:555});await fit(a,false,true);
  await a.setViewportSize({width:500,height:540});await fit(a,false,true);
  await shot(a,'profile-compact');
  await click(a,'.session-strip [data-do=mic]');
  await a.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await click(a,'.session-strip [data-do=leave]');await click(a,'#dialog [data-do=mediaHang]');
  await idle(a);await idle(b);
  await b.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await a.setViewportSize({width:1440,height:900});
  await a.waitForTimeout(2700);
  await b.evaluate(()=>fixture.denyMic=true);
  await click(a,'.navlist [data-val=friends]');await click(a,'.friend-row [data-do=dm]');
  await click(a,'.topbar [data-do=join]');await click(b,'#dialog[open] [data-do=accept]');
  for(const p of [a,b]){await p.waitForFunction(()=>!!fixture.callPC());await state(p,false);}
  assert(await a.evaluate(()=>fixture.noise.every(n=>n.track.readyState==='ended')),'Explicit mute retained');
  await click(a,mic);await state(a,true);
  await sound(b);
  await b.evaluate(()=>fixture.denyMic=false);await click(b,mic);await state(b,true);
  await sound(a);
  await click(a,'.mainDock [data-do=leave]');await click(a,'#dialog [data-do=mediaHang]');await idle(b);
  console.log('Mic defaults OK: no capture while ringing, enabled after answer, manual mute, denial, listening, retry');
  assert.deepEqual(errors,[]);
  console.log('Lumo dock OK: four tabs, devices, call, hotkey, deafen, minimized call, resizing, rename, hangup');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
