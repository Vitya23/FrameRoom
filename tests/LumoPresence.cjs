'use strict';
// Isolated browser storage, local discovery and muted synthetic media.
// Read the real presence UI and observe the start of Web Audio sources.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');

async function run(){
 const {browser,server,participant,errors}=await openClients(),out=process.env.FR_LUMO_OUT;
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const show=(p,q)=>el(p,q).waitFor();
 const hide=(p,q)=>el(p,q).waitFor({state:'hidden'});
 const click=(p,q)=>el(p,q+':visible').click();
 const button=(a,v)=>'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':'');
 const act=(p,a,v)=>click(p,button(a,v));
 const friends=p=>click(p,'.navlist '+button('navigate','friends'));
 const dialog='#dialog[open] ',quick='#popup ',row='.friend-row:has-text("Борис") ';
 const option=(base,v)=>base+'.presence-options '+button('setPresence',v);
 const selected=(p,base,v)=>show(p,option(base,v)+'[aria-checked=true]');
 const profile=async p=>{
  await click(p,'#app .my-face');await click(p,dialog+'[aria-controls=presencePanel30]');
 };
 async function ownLabel(p,label){
  const visible=el(p,'#app .my-face small:visible');
  if(await visible.isVisible()){
   assert.equal((await visible.textContent()).trim(),label);
   return visible;
  }
  if(!await el(p,'#app .my-face:visible').isVisible())await click(p,'#app [data-do=list30]');
  await click(p,'#app .my-face');
  const status=el(p,dialog+'[data-profile-status]:has-text("'+label+'")');
  await status.waitFor();return status;
 }
 async function verifyLabel(p,label){
  await ownLabel(p,label);
  if(await el(p,'#dialog[open]').isVisible())await close(p);
 }
 const close=async p=>{
  if(await el(p,dialog+'.close-dialog:visible').isVisible())await click(p,dialog+'.close-dialog');
  else await p.keyboard.press('Escape');
  await hide(p,'#dialog[open]');
 };
 const labels={online:'В сети',away:'Отошёл',dnd:'Не беспокоить',offline:'Не в сети'};
 async function setup(name,face){
  const p=await participant(name);
  await act(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await act(p,'avatar',face);await p.fill('#nickname',name);
  await act(p,'saveIdentity');await p.waitForFunction(()=>!!window.discovery?.name);await friends(p);
  return p;
 }
 async function change(p,v){
  await profile(p);await show(p,dialog+'[data-do=setup]');
  await click(p,option(dialog,v));await selected(p,dialog,v);await close(p);
 }
 async function popup(p,v){
  await el(p,'.my-face').click({button:'right'});
  await selected(p,quick,v);
 }
 async function observed(p,v){
  await el(p,row+'.status[data-presence="'+v+'"]').waitFor({state:v==='offline'?'attached':'visible'});
  assert.equal((await el(p,row+'.identity small').textContent()).trim(),labels[v]);
 }
 async function send(p,q,text){
  await p.fill('#compose',text);await p.press('#compose','Enter');
  await show(q,'.history .entry:has-text("'+text+'")');
 }
 async function observeRings(p){
  await p.evaluate(()=>{
   const start=AudioBufferSourceNode.prototype.start;
   fixture.rings=[];
   AudioBufferSourceNode.prototype.start=function(...args){
    const result=start.apply(this,args);
    if(this.loop&&this.buffer&&!this.testMicSource){
     const r={ms:Math.round(this.buffer.duration*1000),signal:this.buffer.getChannelData(0).some(x=>Math.abs(x)>.05),ended:false};
     fixture.rings.push(r);
     this.addEventListener('ended',()=>{r.ended=true;},{once:true});
    }
    return result;
   };
  });
 }
 let phase='profiles';
 try{
  const [a,b]=await Promise.all([setup('Борис','1'),setup('Алиса','3')]);
  await act(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await act(b,'saveName');
  await act(a,'filter','sent');await el(a,'[data-do=approveFriend]').waitFor({timeout:20000});await act(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
  for(const p of [a,b])await act(p,'filter','all');
  await observed(b,'online');
  phase='away and friend profile';
  await click(b,row+'.identity');await show(b,dialog+'[data-profile-status]:has-text("В сети")');
  await change(a,'away');await show(b,dialog+'[data-profile-status]:has-text("Отошёл")');
  await close(b);await observed(b,'away');await verifyLabel(a,'Отошёл');
  phase='invisible and private messages';
  await popup(a,'away');await click(a,option(quick,'invisible'));await hide(a,'#popup');
  await show(a,'.my-face .status[data-presence=invisible]');
  await verifyLabel(a,'Невидимый');
  await observed(b,'offline');
  await act(b,'filter','online');await hide(b,row+'.identity');
  await act(b,'filter','all');await observed(b,'offline');
  await click(a,'.friend-row [data-do=dm]');await click(b,row+'[data-do=dm]');
  await verifyLabel(a,'Невидимый');
  await send(b,a,'Сообщение для Бориса');await send(a,b,'Алиса, сообщение получил');
  await friends(b);await observed(b,'offline');
  phase='do not disturb and restart';
  await change(a,'dnd');await observed(b,'dnd');
  const original=a.viewportSize();
  for(const width of [1001,500]){
   await a.setViewportSize({width,height:540});
   const label=await ownLabel(a,'Не беспокоить');
   await label.waitFor();
   assert(await label.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.getBoundingClientRect().width>0),'Profile status clipped at '+width);
   if(await el(a,'#dialog[open]').isVisible())await close(a);
  }
  await a.setViewportSize(original);
  await a.reload();await a.waitForFunction(()=>!!window.discovery?.name);await friends(a);
  await show(a,'.friend-row:has-text("Алиса") .status[data-presence=online]');
  await verifyLabel(a,'Не беспокоить');
  await profile(a);await selected(a,dialog,'dnd');await close(a);
  await observed(b,'dnd');
  if(out){
   fs.mkdirSync(out,{recursive:true});
   if(await a.locator('#frameLumo').getAttribute('data-theme')!=='night')await act(a,'theme');
   await popup(a,'dnd');
   await a.screenshot({path:path.join(out,'presence.png'),animations:'disabled',mask:[
    a.locator('#codeText, #frameLumo .my-code, #frameLumo [data-do=copyCode], #frameLumo [data-call-code], #frameLumo [data-pair-code]')
   ]});
   await a.keyboard.press('Escape');await hide(a,'#popup');
  }
  phase='silent incoming call can be answered';
  await observeRings(a);
  await click(b,row+'[data-do=dm]');await click(b,'.chatHead [data-do=join]');
  await show(a,dialog+'[data-do=accept]');
  // Give the incoming tone one full cycle and respect the invite cooldown.
  await a.waitForTimeout(2750);
  assert(await el(a,dialog+'[data-do=accept]').isVisible());
  assert.deepEqual(await a.evaluate(()=>fixture.rings),[]);
  await click(a,dialog+'[data-do=accept]');
  for(const p of [a,b])await p.waitForFunction(()=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(r=>r.track.kind==='audio')));
  await click(a,'.dock [data-do=leave]');await click(a,dialog+'[data-do=mediaHang]');await hide(b,'.dock');
  assert.deepEqual(await a.evaluate(()=>fixture.rings),[]);
  phase='ringtone restored';
  await change(a,'online');await friends(b);await observed(b,'online');
  await click(b,row+'[data-do=dm]');await click(b,'.chatHead [data-do=join]');
  await show(a,dialog+'[data-do=accept]');
  await a.waitForFunction(()=>fixture.rings.some(r=>r.ms===2650&&r.signal&&!r.ended));
  await click(a,dialog+'[data-do=decline]');
  await a.waitForFunction(()=>fixture.rings.every(r=>r.ended));
  for(const p of [a,b])await p.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  assert.equal(await a.evaluate(()=>fixture.noise.length),1,'Only the answered call opened the mic');
  assert.deepEqual(errors,[]);
  console.log('Lumo presence OK: four statuses, invisible DM, profile reload, silent answer, ringtone restored');
 }catch(e){console.error('Lumo presence failed during '+phase);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,680));process.exitCode=1;});
