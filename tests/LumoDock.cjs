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
 async function fit(p){
  assert(await el(p,'.rail').evaluate(rail=>{
   const buttons=rail.querySelectorAll('.rail-tools button,.rail-profile button');
   return rail.scrollWidth<=rail.clientWidth+1&&rail.scrollHeight<=rail.clientHeight+1&&
    [...buttons].every(b=>{
     const r=b.getBoundingClientRect();
     return r.width>=24&&r.height>=24&&r.left>=0&&r.right<=rail.clientWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;
    });
  }),'Profile, settings and audio controls must fit the rail');
 }
 try{
  const [a,b]=await Promise.all(['Алина','Борис'].map(setup));
  await click(a,idle);await show(a,'#dialog[open] #voiceIn');
  await a.keyboard.press('Escape');await el(a,'#dialog').waitFor({state:'hidden'});
  await a.keyboard.press('m');assert.equal(await a.evaluate(()=>fixture.noise.length),0);
  await click(b,'[data-do=addfriend]');await b.fill('#newName',await a.textContent('#codeText'));
  await click(b,'[data-do=saveName]');await click(a,'[data-do=filter][data-val=sent]');
  await click(a,'[data-do=approveFriend]');await click(a,'[data-do=filter][data-val=all]');
  await show(a,'.friend-row .status.online');await click(a,'.friend-row [data-do=dm]');await click(a,'.topbar [data-do=join]');
  await click(b,'#dialog[open] [data-do=accept]');
  for(const p of [a,b]){
   await p.evaluate(()=>{fixture.callPC=()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
    pc.getReceivers().some(r=>r.track.kind==='audio'));});
   await p.waitForFunction(()=>!!fixture.callPC());
   await state(p,false);assert.equal(await p.evaluate(()=>fixture.noise.length),0);
  }
  await click(a,mic);await state(a,true);
  await b.waitForFunction(async()=>!!await fixture.report(fixture.callPC()));
  await click(a,ears);await state(a,false,false);
  await click(a,'.dock [data-do=ears]');await state(a,true);
  await a.keyboard.press('m');await state(a,false);
  await click(a,'.dock [data-do=mic]');await state(a,true);
  await fit(a);
  if(process.env.FR_LUMO_OUT){
   require('node:fs').mkdirSync(process.env.FR_LUMO_OUT,{recursive:true});
   await el(a,'.rail-profile').screenshot({path:process.env.FR_LUMO_OUT+'/profile-controls.png',animations:'disabled'});
  }
  await click(a,'[data-do=minCall]');await show(a,'.session-strip [data-do=leave]');
  await a.setViewportSize({width:500,height:540});await fit(a);
  await click(a,mic);await show(a,mic+'[aria-pressed=false][aria-busy=false]');
  await a.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  await click(a,'.session-strip [data-do=leave]');await show(a,idle);await show(b,idle);
  assert.equal(await b.evaluate(()=>fixture.noise.length),0);
  assert.deepEqual(errors,[]);
  console.log('Lumo dock OK: idle, call, hotkey, deafen, narrow rail, minimized call, hangup');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
