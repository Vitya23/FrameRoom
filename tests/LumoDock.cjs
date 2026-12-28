'use strict';
// Offline clients with the synthetic microphone from ClientHarness.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>el(p,q+':visible').click();
 const show=(p,q)=>el(p,q).waitFor();
 const idle='.rail-profile [data-do=voiceSettings]';
 const mic='.profile-audio [data-do=mic]',ears='.profile-audio [data-do=ears]';
 async function setup(name){
  const p=await participant(name);
  await show(p,'.my-face');assert.equal(await el(p,'.profile-audio').count(),0);
  await click(p,'[data-do=setup]');await p.fill('#nickname',name);await click(p,'[data-do=saveIdentity]');
  await p.waitForFunction(()=>!!window.discovery?.name);
  await click(p,'.navlist [data-val=friends]');await show(p,idle);
  return p;
 }
 async function state(p,on,listen=true){
  await show(p,mic+'[aria-pressed="'+on+'"][aria-busy=false]');
  await show(p,ears+'[aria-pressed="'+listen+'"]');
  await show(p,'.dock [data-do=mic]'+(on?':not(.off)':'.off'));
  await show(p,'.dock [data-do=ears]'+(listen?':not(.off)':'.off'));
  await p.waitForFunction(on=>!!fixture.callPC().getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled)===on,on);
 }
 async function fit(p,wide=false){
  const layout=await el(p,'#app').evaluate(app=>{
   const rect=s=>app.querySelector(s)?.getBoundingClientRect();
   const rail=app.querySelector('.rail'),panel=rect('.rail-profile'),list=rect('.sidebar');
   const buttons=[...app.querySelectorAll('.rail-profile button')];
   const present=b=>{
    const r=b.getBoundingClientRect();
    return r.width>=24&&r.height>=24&&r.left>=panel.left-1&&r.right<=panel.right+1&&
     r.top>=panel.top-1&&r.bottom<=panel.bottom+1&&
     b.contains(app.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2));
   };
   return {
    unique:app.querySelectorAll('.rail-profile').length===1,
    bottom:Math.abs(panel.bottom-innerHeight)<1,
    usable:buttons.length===4&&buttons.every(present),
    rail:rail.scrollWidth<=rail.clientWidth+1&&rail.scrollHeight<=rail.clientHeight+1,
    wide:panel.width>200,
    aligned:panel.width>200?!!list&&Math.abs(panel.top-list.bottom)<1&&Math.abs(panel.left-list.left)<1&&
     Math.abs(panel.right-list.right)<1:panel.left===0&&panel.width===rect('.rail').width,
    status:rect('.profile-copy small').height>0
   };
  });
  assert.deepEqual(layout,{unique:true,bottom:true,usable:true,rail:true,wide,aligned:true,status:true});
 }
 async function close(p){
  await p.keyboard.press('Escape');await el(p,'#dialog').waitFor({state:'hidden'});
 }
 async function shot(p,name){
  if(!process.env.FR_LUMO_OUT)return;
  require('node:fs').mkdirSync(process.env.FR_LUMO_OUT,{recursive:true});
  await p.mouse.move(0,0);
  await el(p,'.rail-profile').screenshot({path:process.env.FR_LUMO_OUT+'/'+name+'.png',animations:'disabled'});
 }
 try{
  const [a,b]=await Promise.all(['Алина','Борис'].map(setup));
  await fit(a);
  for(const tab of ['calls','channels','chats']){
   await click(a,'.navlist [data-val='+tab+']');await fit(a,tab!=='calls');
  }
  assert.equal(await el(a,'.my-face b').textContent(),'Алина');
  await show(a,'.my-face small:has-text("В сети")');
  await shot(a,'profile-idle');
  await click(a,'.rail-profile [data-do=settings]');await show(a,'.settings-sheet[open]');await close(a);
  await a.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[
   {kind:'audioinput',deviceId:'test-in',label:'Тестовый микрофон'},
   {kind:'audiooutput',deviceId:'test-out',label:'Тестовые наушники'}
  ]}));
  for(const device of ['voiceIn','voiceOut']){
   await click(a,idle+'[data-val='+device+']');
   await show(a,'#dialog[open] .requested-device #'+device+':focus');
   await close(a);
  }
  await click(a,'.navlist [data-val=friends]');
  await a.keyboard.press('m');assert.equal(await a.evaluate(()=>fixture.noise.length),0);
  await click(b,'[data-do=addfriend]');await b.fill('#newName',await a.textContent('#codeText'));
  await click(b,'[data-do=saveName]');await click(a,'[data-do=filter][data-val=sent]');
  await click(a,'[data-do=approveFriend]');await click(a,'[data-do=filter][data-val=all]');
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
  await click(a,mic);await state(a,false);
  await click(a,mic);await state(a,true);
  await b.waitForFunction(async()=>!!await fixture.report(fixture.callPC()));
  await click(a,ears);await state(a,false,false);
  await click(a,'.dock [data-do=ears]');await state(a,true);
  await a.keyboard.press('m');await state(a,false);
  await click(a,'.dock [data-do=mic]');await state(a,true);
  await fit(a);
  await shot(a,'profile-compact');
  await click(a,'[data-do=minCall]');await show(a,'.session-strip [data-do=leave]');
  await fit(a,true);await shot(a,'profile-controls');
  await click(a,'.rail [data-do=theme]');await fit(a,true);
  await click(a,ears);await show(a,mic+'[aria-pressed=false]');await show(a,ears+'[aria-pressed=false]');
  await click(a,ears);await show(a,mic+'[aria-pressed=true]');await show(a,ears+'[aria-pressed=true]');
  await click(a,'.my-face');await click(a,'#dialog [data-do=setup]');
  const name='Александра Александровна';
  await a.fill('#nickname',name);await click(a,'#dialog [data-do=saveIdentity]');
  await show(a,'.my-face b:has-text("'+name+'")');await fit(a,true);
  await a.setViewportSize({width:1001,height:640});await fit(a,true);
  await a.setViewportSize({width:780,height:555});await fit(a);
  await a.setViewportSize({width:500,height:540});await fit(a);
  assert.equal(await el(a,'.my-face b').textContent(),name);
  assert((await el(a,'.my-face').getAttribute('aria-label')).includes(name));
  await click(a,mic);await show(a,mic+'[aria-pressed=false][aria-busy=false]');
  await a.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await click(a,'.session-strip [data-do=leave]');await show(a,idle);await show(b,idle);
  await b.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await a.setViewportSize({width:1440,height:900});
  await a.waitForTimeout(2700);
  await b.evaluate(()=>fixture.denyMic=true);
  await click(a,'.navlist [data-val=friends]');await click(a,'.friend-row [data-do=dm]');
  await click(a,'.topbar [data-do=join]');await click(b,'#dialog[open] [data-do=accept]');
  for(const p of [a,b]){await p.waitForFunction(()=>!!fixture.callPC());await state(p,false);}
  assert(await a.evaluate(()=>fixture.noise.every(n=>n.track.readyState==='ended')),'Explicit mute retained');
  await click(a,mic);await state(a,true);
  await b.waitForFunction(async()=>!!await fixture.report(fixture.callPC()));
  await b.evaluate(()=>fixture.denyMic=false);await click(b,mic);await state(b,true);
  await a.waitForFunction(async()=>!!await fixture.report(fixture.callPC()));
  await click(a,'.dock [data-do=leave]');await show(b,idle);
  console.log('Mic defaults OK: no capture while ringing, enabled after answer, manual mute, denial, listening, retry');
  assert.deepEqual(errors,[]);
  console.log('Lumo dock OK: four tabs, devices, call, hotkey, deafen, minimized call, resizing, rename, hangup');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
