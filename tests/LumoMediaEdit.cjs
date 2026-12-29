'use strict';
// Two independent profiles. Test files and PCM stay in ephemeral browser contexts.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
function wave(seconds=62,hz=12000){
 const n=seconds*hz,buf=Buffer.alloc(44+2*n);
 buf.write('RIFF');buf.writeUInt32LE(36+n*2,4);buf.write('WAVEfmt ',8);
 buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);
 buf.writeUInt32LE(hz,24);buf.writeUInt32LE(2*hz,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);
 buf.write('data',36);buf.writeUInt32LE(2*n,40);
 for(let i=0;i<n;i++){
  const t=i/hz,level=.08+.39*Math.abs(Math.sin(t*2.6)+Math.sin(t*7.2)*.47+Math.sin(t*19)*.28);
  buf.writeInt16LE(Math.round(17000*level*Math.sin(2*Math.PI*t*460)),44+2*i);
 }
 return {name:'private-source.wav',mimeType:'audio/wav',buffer:buf};
}
function installFixture(phone){
 const original=AudioBufferSourceNode.prototype.start;
 window.previewLog=[];
 AudioBufferSourceNode.prototype.start=function(...a){
  const v=this.buffer?.getChannelData(0);
  if(v){
   const event={duration:this.buffer.duration,first:v[0],last:v.at(-1),signal:v.some(s=>Math.abs(s)>.1),loop:this.loop};
   previewLog.push(event);this.addEventListener('ended',()=>event.stopped=true);
  }
  return original.apply(this,a);
 };
 if(!phone)return;
 const c=new MessageChannel(),send=o=>c.port1.postMessage(JSON.stringify(o));
 const caps=enabled=>send({type:'callCapabilities',notifications:enabled,allowed:true,calls:true,xiaomi:false});
 window.asked=0;
 c.port1.onmessage=e=>{
  const m=JSON.parse(e.data);
  if(m.op==='roomInit')send({type:'init',network:'mobile',mobileState:'ready',canJoin:true,canListen:true,sid:m.sid});
  if(m.op==='requestAlerts'){
   asked++;caps(asked>1);send({type:'alertsPermission',ok:asked>1});
  }
  if(m.op==='callSettings'){
   window.lastPage=m.page;if(m.page==='notifications')caps(true);
  }
  if(m.op==='saveFile'){
   window.exported={bytes:0,name:m.name,size:m.size};send({type:'fileNext',id:m.id});
  }
  if(m.op==='fileChunk'){
   const x=window.exported,raw=atob(m.chunk);
   if(!m.offset)x.header=raw.slice(0,4);
   if(x.bytes!==m.offset)throw Error('Chunk ordering');
   x.bytes+=raw.length;send({type:x.size===x.bytes?'saved':'fileNext',ok:true,id:m.id});
  }
 };
 addEventListener('load',()=>{postMessage('FrameRoomCompanion/1',location.origin,[c.port2]);caps(false);});
}
async function run(){
 const {participant,browser,errors,server}=await openClients();
 const out=process.env.FR_LUMO_OUT,androidWeb=process.env.FR_FULL_WEB;
 try{
  for(const phone of androidWeb?[false,true]:[false]){
   const title=phone?'Мобильный':'Настольный';
   const p=await participant(title,phone?{hybrid:true,friends:true,androidWeb}:{});
   await p.addInitScript(installFixture,phone);await p.reload();
   const q=sel=>p.locator('#frameLumo '+sel).first();
   const act=(what,value)=>q('[data-do="'+what+'"]'+(value==null?'':'[data-val="'+value+'"]')+':visible').click();
   const shot=async label=>{
    const d=q('#dialog[open]');
    assert(await d.evaluate(d=>[d,...d.querySelectorAll('.sheet-content')].every(e=>e.scrollWidth<=e.clientWidth+1)));
    if(out)await d.screenshot({path:path.join(out,label+(phone?'-phone':'-pc')+'.png'),animations:'disabled'});
   };
   await act('setup');await p.fill('#nickname',title);
   const photo=fs.readFileSync(path.join(__dirname,'../app/stream/assets/race.webp'));
   await p.setInputFiles('#frameLumo #avatarFile',{name:'example.webp',mimeType:'image/webp',buffer:photo});
   await q('#avatarZoom').fill('135');await shot('avatar');
   await act('cropUse');await act('saveIdentity');
   await q('.my-face .online').waitFor();
   if(phone){
    await q('.call-guide[open]').waitFor();assert.equal(await p.evaluate(()=>asked),0);
    await act('guideEnable');await act('callSettings','notifications');await act('guideEnable');
    await q('[data-do=guideDone]:has-text("Готово")').waitFor();await act('guideDone');
    assert.equal(await p.evaluate(()=>asked),2);
   }
   const open=async advanced=>{
    if(phone)await act('navigate','account');else await act('settings');await act('uiSounds');
    if(advanced!==false){await q('#signalMore30 summary').click();await q('#uiSoundVolume').waitFor();}
   };
   const v11=k=>q('[data-id="V11.'+k+'"]');
   const state=t=>q('#signalStatus30:has-text("'+t+'")').waitFor();
   await open(false);await shot('event');
   if(phone){
    const notice=k=>q('[data-id="N01.'+k+'"]');
    assert.equal(await notice('disabled').getAttribute('aria-checked'),'false');
    assert.equal(await notice('screen').getAttribute('aria-checked'),'true');
    assert.equal(await notice('screen').getAttribute('aria-disabled'),'true');
    await notice('preview').click();assert.equal(await notice('preview').getAttribute('aria-checked'),'false');
    assert(await q('.lock-preview').evaluate(el=>el.hidden));
    await notice('preview').click();assert.equal(await notice('preview').getAttribute('aria-checked'),'true');
    assert(!await q('.lock-preview').evaluate(el=>el.hidden));
   }
   assert.equal(await v11('event').inputValue(),'incoming');
   assert.equal(await v11('event').locator('option').count(),7);
   await v11('sound').selectOption('custom');
   await v11('save').click();await state('Выберите аудиофайл');
   const pick=p.waitForEvent('filechooser');await v11('file').click();await (await pick).setFiles(wave(8));
   await q('#signalRange30:visible').waitFor();await shot('event-track');
   await v11('from').fill('4');await v11('to').fill('2');await v11('save').click();await state('конец позже начала');
   await v11('to').fill('6.85');await v11('play').click();
   await p.waitForFunction(()=>previewLog.some(x=>x.duration===2.85&&x.signal&&!x.loop&&x.first===0&&x.last===0));
   await v11('event').selectOption('outgoing');await p.waitForFunction(()=>previewLog.at(-1).stopped);
   await v11('sound').selectOption('custom');
   await q('#signalInput30').setInputFiles({name:'unreadable.wav',mimeType:'audio/wav',buffer:Buffer.from('invalid')});
   await state('Не удалось');await v11('sound').selectOption('0');
   await v11('save').click();await state('Сигнал сохранён');
   await v11('event').selectOption('incoming');await q('#signalRange30:visible').waitFor();
   assert.equal(await v11('from').inputValue(),'4');assert.equal(await v11('to').inputValue(),'6.85');
   await v11('play').click();await v11('play').click();await p.waitForFunction(()=>previewLog.at(-1).stopped);
   await v11('save').click();await state('Сигнал сохранён');
   await v11('event').selectOption('leave');await v11('mute').click();await v11('sound').selectOption('2');
   await v11('save').click();await state('Сигнал сохранён');
   await v11('event').selectOption('join');await v11('sound').selectOption('1');
   await p.keyboard.press('Escape');await p.reload();await q('.my-face .online').waitFor();await open(false);
   assert.equal(await v11('sound').inputValue(),'custom');assert.equal(await v11('to').inputValue(),'2.85');
   await v11('event').selectOption('leave');assert.equal(await v11('mute').getAttribute('aria-checked'),'true');
   assert.equal(await v11('sound').inputValue(),'2');
   await v11('event').selectOption('join');assert.equal(await v11('sound').inputValue(),'0');
   await v11('event').selectOption('leave');await v11('mute').click();await v11('sound').selectOption('0');
   await v11('save').click();await state('Сигнал сохранён');
   await q('#signalMore30 summary').click();await act('uiSoundEdit','direct');
   await q('#cueInput').setInputFiles({name:'wrong.wav',mimeType:'audio/wav',buffer:Buffer.from('not audio')});
   await q('#cueFeedback:has-text("Не удалось")').waitFor();
   const file=p.waitForEvent('filechooser');await act('cueFile');await (await file).setFiles(wave());
   await q('#cueTrim:visible').waitFor();assert.equal(await q('#cueTo').inputValue(),'3.00');
   await q('#cueOffset').fill('3210');
   assert.equal(await q('#cueFrom').inputValue(),'32.10');
   await q('#cueTo').fill('33.55');await q('#cueTo').blur();
   assert.equal(await q('#cueTo').inputValue(),'33.55');
   await shot('trim');await act('cuePlay');
   await p.waitForFunction(()=>previewLog.some(x=>x.duration===1.45&&x.signal&&!x.loop&&x.first===0&&x.last===0));
   await act('cuePlay');await p.waitForFunction(()=>previewLog.at(-1).stopped);
   if(phone){
    await q('.cue-system summary').click();await act('cueExport');
    await p.waitForFunction(()=>window.exported?.bytes===69644);
    const save=await p.evaluate(()=>window.exported);
    assert.equal(save.header,'RIFF');assert.equal(save.size,save.bytes);
    assert.equal(save.name,'FrameRoom-direct.wav');
    await act('callSettings','messages');await p.waitForFunction(()=>window.lastPage==='messages');
   }
   await act('cueSave');await q('.ui-sound:has-text("Свой звук")').waitFor();
   await act('uiSoundEdit','incoming');await q('#cueInput').setInputFiles(wave());
   await q('#cueTrim:visible').waitFor();assert.equal(await q('#cueTo').inputValue(),'20.00');
   await q('#cueOffset').fill('4200');assert.equal(await q('#cueTo').inputValue(),'62.00');
   await act('cueSave');await q('.ui-sound:has-text("20 с")').waitFor();
   await act('uiSoundEdit','join');await act('cueStyle',1);await act('cueSave');
   await q('.ui-sound:has-text("Стекло")').waitFor();
   await shot('sounds');
   await p.reload();await q('.my-face .online').waitFor();await open();
   await act('uiSoundPreview','direct');await p.waitForFunction(()=>previewLog.some(x=>x.duration===1.45&&x.signal));
   await act('uiSoundEdit','direct');await act('cueStyle',2);await q('.sheet-foot [data-do=uiSounds]').click();
   await q('.ui-sound:has-text("1,45 с")').waitFor();
   await act('uiSoundEdit','direct');await act('cueStyle',0);await act('cueSave');
   await q('#uiSoundVolume').waitFor();assert.equal(await p.locator('#frameLumo .ui-sound:has-text("Свой звук")').count(),1);
   await act('uiSoundEdit','join');await q('#cueInput').setInputFiles(wave());
   await q('#cueTrim:visible').waitFor();assert.equal(await q('#cueTo').inputValue(),'2.00');
   await p.setViewportSize({width:320,height:605});await shot('trim-320');
   await act('cueSave');await q('.ui-sound:has-text("2 с")').waitFor();await shot('sounds-320');
   await p.close();
   console.log('PASS '+title+' — crop, V11 events, per-event files and ranges, mute, validation, limits, fade, play/stop, save, reload, cancel and reset'+(phone?', N01, guide denial and WAV export':''));
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
module.exports={wave};
if(require.main===module)run().catch(e=>{console.error(e.stack.slice(0,1100));process.exitCode=1;});
