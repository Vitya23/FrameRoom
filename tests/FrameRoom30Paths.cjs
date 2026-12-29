'use strict';
// Offline fixtures. A direct-only choice must not be treated like automatic
// path selection. The live UI test never asks for microphone or camera.
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
function actions(){
 const source=name=>fs.readFileSync(require.resolve('../app/lumo/'+name+'.js'),'utf8');
 const share=source('share');
 const item={id:'host',session:'first'};
 let mode='udp',joined=0,picker=0,notices=0,issued=0;
 const context=vm.createContext({
  signal:{aborted:false},window:{},document:{},dialog:{},listen(){},meshOnly:false,
  S:{room:'chat',selected:new Set()},offersByRoom:new Map([['chat',[item]]]),watchedRoom:null,
  api:{transportSettings:()=>({mode}),state:()=>({offers:[item]}),join:()=>joined++},
  toast(){notices++},present(){picker++}
 });
 const run=s=>vm.runInContext(s,context);
 run(source('voice')+'\n'+share.slice(share.indexOf('function selectScreen('),share.indexOf('function audience(')));
 run('voiceModel={call:{canInvite:true,phase:"active",free:3}}');
 const pick=()=>run('selectScreen("host","first")');
 pick();assert.equal(joined,0);assert.equal(notices,1);
 run('showVoicePicker()');assert.equal(notices,2);assert.equal(picker,0);
 assert.equal(run('voiceSeats()'),0);
 context.S.dialog='voiceInvite';context.S.selected.add(2);
 context.issue=()=>issued++;
 run('voiceActions={invite:issue};voiceAction("addToVoice","",{})');
 assert.equal(issued,0);
 mode='auto';
 run('voiceModel.call.mesh=true');pick();assert.equal(joined,0);assert.equal(run('voiceSeats()'),0);
 run('voiceModel.call.mesh=false');assert.equal(run('voiceSeats()'),3);
 run('selectScreen("host","expired")');assert.equal(joined,0);
 pick();assert.equal(joined,1);
 console.log('PASS P03-2 P03-3 common handlers, direct mode, Mesh call, stale selection, auto selection');
}
// Recheck the media gate when the selected source is ready. A stale or
// disconnected link must not supply a direct transport in a relay-only mode.
function relayGate(){
 const src=fs.readFileSync(require.resolve('../app/stream/circle.js'),'utf8');
 const start=src.indexOf('function transport(id,session,token,sid,slot)');
 const end=src.indexOf('function canEnter(',start);
 assert(start>0&&end>start);
 for(const privacy of [false,true]){
  let sent=0,link=null;
  const gate=vm.runInNewContext(src.slice(start,end)+'\ntransport',{
   prefs:{relayOnly:privacy},routes:{mode:privacy?'auto':'turn'},net:{link:()=>link},sendMedia:()=>sent++
  });
  const request=()=>gate('viewer','session','token');
  assert.throws(request,/Offline/);
  link={pc:{getConfiguration:()=>({iceServers:[],iceTransportPolicy:'all'})}};
  assert.throws(request,/TURN required/);
  link={pc:{getConfiguration:()=>({iceServers:[],iceTransportPolicy:'relay'})}};
  assert.equal(request().configuration.iceTransportPolicy,'relay');
  link=null;assert.throws(request,/Offline/);
  assert.equal(sent,0);
 }
 console.log('PASS P03-4 shared transport guard, disconnected and stale links, relay required, no direct fallback');
}
async function screens(){
 const {participant,browser,server,errors}=await openClients();
 try{
  for(const mobile of [false,true]){
   const name=mobile?'Телефон':'Компьютер';
   const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
   await p.addInitScript(guest,mobile);await p.reload();p.setDefaultTimeout(8000);
   const q=s=>p.locator('#frameLumo '+s).first();
   const click=(key,v='',root='')=>q((root?root+' ':'')+'[data-do="'+key+'"]'+(v?'[data-val="'+v+'"]':'')+':visible').click();
   const nav=v=>click('navigate',v,'.navlist');
   const modal=(a,v)=>click(a,v,'#dialog[open]');
   await click('setup');await p.fill('#nickname',name);await modal('saveIdentity');await q('.my-face .online').waitFor();
   await nav('channels');
   const make=async title=>{
    await click('newgroup');await p.fill('#newName',title);await modal('saveName');await q('#compose').waitFor();
    if(mobile)await click('list30');
   };
   await make('Клуб');await click('newchannel');await modal('kind','voice');await p.fill('#newName','Лекция');await modal('saveName');
   if(mobile){
    if(await q('[data-do=list30]:visible').count())await click('list30');
    await make('Другая группа');await nav('chats');await click('search');await p.fill('#query','Лекция');await modal('room');
    await q('#compose').waitFor();await q('[data-id="G03.join"]').waitFor();
    assert.equal(await q('.dock,.voiceDeck').count(),0);
    console.log('PASS C01 Android search across groups opens only the channel chat');
    await click('list30');await nav('account');await click('developer');
   }else{await click('settings');await modal('developer');}
   const direct=q('#pathModes [data-mode=udp]');
   await direct.click();assert.equal(await direct.getAttribute('aria-pressed'),'true');
   await p.keyboard.press('Escape');await q('#dialog[open]').waitFor({state:'hidden'});
   if(mobile)await nav('channels');
   await click('join','','.channel-section.voice');
   await q('#toast:has-text("прямом Mesh")').waitFor();
   assert.equal(await q('.dock,.voiceDeck,#dialog[open]').count(),0);
   console.log('PASS P03 '+(mobile?'Android':'Windows')+' channel blocked in direct Mesh');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
Promise.resolve().then(relayGate).then(actions).then(screens).catch(e=>{console.error(e.stack);process.exitCode=1;});
