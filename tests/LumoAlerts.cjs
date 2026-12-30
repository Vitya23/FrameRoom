'use strict';
// Exercise actual Chromium audio nodes with synthetic contacts. The browser's
// output is muted and all microphone tracks are synthetic.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
const {wave}=require('./LumoMediaEdit.cjs');
async function run(){
 const {browser,server,participant,errors}=await openClients(),out=process.env.FR_LUMO_OUT;
 if(out)fs.mkdirSync(out,{recursive:true});
 const sel=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>sel(p,q+':visible').click();
 const act=(p,a,v='')=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const sounds=p=>p.evaluate(()=>fixture.alerts);
 const cue=(p,ms)=>p.waitForFunction(ms=>fixture.alerts.some(r=>r.ms===ms&&r.signal),ms);
 const quiet=p=>p.waitForFunction(()=>!fixture.alerts.some(r=>r.loop&&!r.done));
 const dialog=p=>sel(p,'#dialog[open]');
 async function setup(name){
  const p=await participant(name);
  await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await act(p,'navigate','friends');
  await p.evaluate(()=>{
   const original=AudioBufferSourceNode.prototype.start;
   fixture.alerts=[];
   AudioBufferSourceNode.prototype.start=function(...args){
    if(this.testMicSource)return original.apply(this,args);
    const b=this.buffer,record={ms:Math.round(b.duration*1000),loop:this.loop,done:false,
      signal:b.getChannelData(0).some(x=>Math.abs(x)>.05)};
    fixture.alerts.push(record);
    this.addEventListener('ended',()=>{record.done=true;});
    return original.apply(this,args);
   };
  });
  return p;
 }
 try{
  const [a,b]=await Promise.all(['Дима','Лиза'].map(setup));
  await Promise.all([a,b].map(p=>sel(p,'.my-face .status.online').waitFor()));
  await act(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await act(b,'saveName');
  await act(a,'filter','sent');await act(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
  for(const p of [a,b]){
   await act(p,'filter','all');await click(p,'.friend-row [data-do=dm]');
   assert.deepEqual(await sounds(p),[]);
  }
  await click(a,'.chatHead [data-do=join]');
  await Promise.all([cue(a,3180),cue(b,2650)]);
  await act(b,'accept');await Promise.all([quiet(a),quiet(b),cue(a,170)]);
  await click(b,'.dock [data-do=leave]');await click(b,'#dialog [data-do=mediaHang]');await cue(a,190);
  await a.fill('#compose','@Л');await click(a,'#mentionList [data-do=mention]');
  await a.keyboard.insertText('тест');await a.press('#compose','Enter');
  await sel(b,'.mention-self').waitFor();await cue(b,300);
  assert(!(await sounds(a)).some(r=>r.ms===300));
  assert.equal((await sounds(b)).filter(r=>r.ms===300).length,1);
  if(await b.locator('#frameLumo').getAttribute('data-theme')!=='night')await act(b,'theme');
  const open=async()=>{await act(b,'settings');await act(b,'uiSounds');await click(b,'#dialog .signalTools30[aria-controls=signalMore30]');await sel(b,'#uiSoundVolume').waitFor();};
  await open();
  const custom=async(kind,sec)=>{
   await act(b,'uiSoundEdit',kind);
   await sel(b,'#cueInput').setInputFiles(wave(24));
   const field=sel(b,'#cueTo');
   await field.waitFor();await field.fill(String(sec));await field.blur();
   await act(b,'cueSave');await sel(b,'#uiSoundVolume').waitFor();
  };
  await custom('direct',1.21);await custom('incoming',2.15);await act(b,'close');
  await act(b,'navigate','friends');
  // A direct message within 950 ms of a mention intentionally stays silent.
  await b.waitForTimeout(1050);
  await a.fill('#compose','Сигнал личного сообщения');await a.press('#compose','Enter');await cue(b,1210);
  await b.waitForTimeout(1250);
  assert.equal((await sounds(b)).filter(r=>r.ms===1210).length,1);
  await click(a,'.chatHead [data-do=join]');await cue(b,2700);
  assert((await sounds(b)).some(r=>r.ms===2700&&r.loop));
  await act(b,'accept');await quiet(b);await quiet(a);
  await click(b,'.dock [data-do=leave]');await click(b,'#dialog [data-do=mediaHang]');
  await open();
  await sel(b,'#uiSoundVolume').fill('43');await act(b,'uiSoundToggle','outgoing');
  await act(b,'uiSoundPreview','leave');await cue(b,190);
  for(const w of [1440,390]){
   await b.setViewportSize({width:w,height:790});
   assert(await dialog(b).evaluate(d=>d.querySelector('.sheet-content').scrollWidth<=d.querySelector('.sheet-content').clientWidth+1));
   if(out)await dialog(b).screenshot({path:out+'/sounds-'+w+'.png',animations:'disabled'});
  }
  await act(b,'uiSoundToggle','enabled');await b.keyboard.press('Escape');
  await b.reload();await b.waitForFunction(()=>!!window.discovery?.name);
  await open();
  assert.equal(await sel(b,'#uiSoundVolume').inputValue(),'43');
  for(const k of ['enabled','outgoing'])assert.equal(await sel(b,'[data-do=uiSoundToggle][data-val='+k+']').getAttribute('aria-checked'),'false');
  assert(await sel(b,'[data-do=uiSoundPreview]').isDisabled());
  assert.deepEqual(errors,[]);
  console.log('Lumo UI audio OK: calls, stop on answer, presence, mention, preview, settings reload and narrow layout');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack.slice(0,660));process.exitCode=1;});
