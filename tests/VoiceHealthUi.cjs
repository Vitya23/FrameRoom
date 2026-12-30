'use strict';
// Isolated clients and synthetic media. Project a six-person roster into the
// presentation layer only, so all health states are deterministic on both UIs.
const assert=require('node:assert/strict');
const path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {open,friends,act,modal,show,click,ui,dock}=require('./VoiceContinuity.cjs');
const {received}=require('./AndroidFull.cjs');

function install(){
 const test=window.healthTest={checks:0,repairs:[],mode:'group',quality:'poor',copy:'',canRepair:true};
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{test.copy=value;}}});
 addEventListener('DOMContentLoaded',()=>{
  const create=window.createFrameVoice;
  window.createFrameVoice=api=>{
   const v=create(api),surface=v.surface;
   v.surface=listener=>surface(!listener?listener:(model,control,cmd)=>{
    const call=model?.call;
    if(!call?.startedAt||!call.peers.length)return listener(model,control,cmd);
    const group=test.mode==='group',mesh=test.mode==='mesh',peers=[...call.peers];
    if(group)for(let i=0;i<4;i++)peers.push({...peers[0],id:String(i+1).repeat(32),
     name:['Стас','Длинное имя участника с пробелами','Мария','<b>Гость</b>'][i]});
    const known=sid=>sid===call.sid&&!test.expired;
    const actions={...control,health:sid=>{
     if(!known(sid))return null;
     const list=peers.map(({id},i)=>({id,quality:i===1?'recovering':i?'good':test.quality,
      stage:i===1?'Повторно подключаем голос':'Звук передаётся',rtt:mesh?19:22+i,
      loss:mesh?null:.4,jitter:mesh?null:2,route:mesh?'Mesh':i?'TURN':'P2P',
      rx:mesh?'unknown':'ok',tx:mesh?'ok':i===1?'lost':'idle',canRepair:test.canRepair&&!mesh}));
     const ids=[model.self.id,...list.slice(1).map(p=>p.id),peers[0].id];
     const links=ids.flatMap((a,j)=>ids.slice(j+1).map(b=>({a,b,quality:'good'})));
     return {sid,mesh,channel:false,group,members:list.length+1,pairs:links.length,
      connected:links.length,unknown:0,sync:'ok',age:3,restored:2,quality:test.quality,
      peers:list,links:mesh?[]:links,events:['Проверка завершена'],canCheck:true};
    },healthText:sid=>known(sid)?'Анонимный отчёт':'',checkHealth:sid=>known(sid)&&!!++test.checks,
    repairHealth:(sid,id)=>known(sid)&&!!test.repairs.push(id)};
    return listener({...model,call:{...call,peers,mesh}},actions,cmd);
   });
   return v;
  };
 });
}
async function shot(p,label){
 if(!process.env.FR_LUMO_OUT)return;
 await ui(p,'#dialog').evaluate(d=>Promise.all(d.getAnimations().map(a=>a.finished.catch(()=>{}))));
 await p.screenshot({animations:'disabled',path:path.join(process.env.FR_LUMO_OUT,'voice-health-'+label+'.png')});
}
async function fits(p){
 assert(await ui(p,'#dialog[open]').evaluate(async el=>{
  // The Android sheet enters from below the viewport. Wait for its real
  // layout even when optional screenshots (which wait too) are disabled.
  await document.fonts.ready;
  await Promise.allSettled(el.getAnimations().map(a=>a.finished));
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const box=el.getBoundingClientRect(),body=el.querySelector('.sheet-content');
  return box.left>=-1&&box.right<=innerWidth+1&&box.bottom<=innerHeight+1&&body.scrollWidth<=body.clientWidth+1&&
   [...el.querySelectorAll('footer button')].every(b=>b.scrollWidth<=b.clientWidth+1);
 }),'diagnostics should fit the viewport');
}
async function verify(p,phone){
 const name=phone?'android':'desktop',q='.voiceHealth30[open] ';
 if(phone)await p.setViewportSize({width:320,height:650});
 await show(p,'.call-heading [data-do=voiceHealth]');
 assert.equal(await p.locator('#frameLumo .tile [data-signal]').count(),6);
 await shot(p,name+'-tiles');
 await act(p,'voiceHealth','.call-heading ');
 await show(p,q+'.healthPeer30');
 assert.equal(await p.locator('#frameLumo '+q+'.healthPeer30').count(),5);
 assert.equal(await p.locator('#frameLumo '+q+'.healthPeer30 [data-flow=lost]').count(),1);
 assert.match(await ui(p,q+'.healthStats30').innerText(),/P2P.*22\u00a0мс.*0,4\u00a0%.*2\u00a0мс/);
 await shot(p,name);await fits(p);
 await p.setViewportSize(phone?{width:390,height:844}:{width:880,height:582});
 await fits(p);await shot(p,name+'-resized');
 await p.setViewportSize(phone?{width:320,height:650}:{width:1440,height:900});
 await p.evaluate(()=>{healthTest.quality='good';healthTest.canRepair=false;});
 await show(p,q+'.healthSummary30 [data-signal=good]');
 assert(await ui(p,q+'[data-do=voiceRepair]').isDisabled());
 assert.equal(await p.evaluate(()=>healthTest.checks),0);
 await modal(p,'voiceCheck');
 assert.equal(await p.evaluate(()=>healthTest.checks),1);
 await modal(p,'voiceDetails');
 await show(p,q+'.healthPair30');await fits(p);
 assert.equal(await p.locator('#frameLumo '+q+'.healthPair30').count(),15);
 await modal(p,'voiceCopy');
 assert.equal(await p.evaluate(()=>healthTest.copy),'Анонимный отчёт');
 await shot(p,name+'-details');
 await modal(p,'voiceDetails');await modal(p,'close');
 await p.evaluate(()=>{healthTest.canRepair=true;});
 await show(p,'.call-heading [data-do=voiceHealth]');
 await act(p,'voiceHealth','.call-heading ');
 await modal(p,'voiceRepair');
 await modal(p,'close');
 await click(p,'.tile:not([data-peer="0"]) [data-participant=tile]');
 await show(p,'#popup [data-person-action=repair]');await shot(p,name+'-menu');
 await click(p,'#popup [data-person-action=repair]');
 await show(p,q+'[data-do=voiceCheck]');
 const repairs=await p.evaluate(()=>healthTest.repairs);
 assert.equal(repairs.length,2);assert.equal(repairs[0],repairs[1]);
 await ui(p,q+'[data-do=voiceCheck]').evaluate(button=>{healthTest.expired=true;button.click();});
 assert.equal(await p.evaluate(()=>healthTest.checks),1,'expired call rejected');
 await ui(p,q+'.healthSummary30').waitFor({state:'hidden'});
 await p.evaluate(()=>{healthTest.expired=false;healthTest.mode='mesh';voice.refresh();});
 await act(p,'voiceHealth','.call-heading ');
 await show(p,q+'.healthSummary30');
 assert.equal(await p.locator('#frameLumo '+q+'[data-do=voiceRepair]').count(),0);
 assert.match(await ui(p,q+'.healthStats30').innerText(),/Задержка управления\s19\sмс/);
 assert.equal(await ui(p,q+'.healthMedia30').innerText(),'↑ На отправку · есть');
 await shot(p,name+'-mesh');await fits(p);
 await modal(p,'close');
 await p.evaluate(()=>{healthTest.mode='direct';voice.refresh();});
 await act(p,'voiceHealth','.call-heading ');
 await show(p,q+'.healthSummary30:has-text("Личный звонок")');
 await modal(p,'close');
}
async function main(){
 assert(process.env.FR_FULL_WEB,'Set FR_FULL_WEB to staged Android assets');
 const {participant,browser,server,errors}=await openClients();
 try{
  const desk=await participant('Desktop',{hybrid:true,friends:true});
  const phone=await participant('Android',{hybrid:true,friends:true,androidWeb:process.env.FR_FULL_WEB});
  const pages=[desk,phone];
  await Promise.all(pages.map(p=>p.addInitScript(install)));
  await Promise.all([open(desk,'Виктор',false),open(phone,'Андрей',true)]);
  await friends(desk,phone);
  await act(desk,'join','.topbar ');await modal(phone,'accept');
  await Promise.all(pages.map(p=>received(p,1,0)));
  await Promise.all([verify(desk,false),verify(phone,true)]);
  await dock(desk,'leave');
  assert.deepEqual(errors,[]);
  console.log('PASS call health on Windows and Android at 320px, six tiles, details, guard, repair, local copy, Mesh');
 }finally{await browser.close();server.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
