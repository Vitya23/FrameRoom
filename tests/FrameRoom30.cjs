'use strict';
// Real UI and storage in disposable Chromium contexts. The Android host is a
// local WebMessagePort fixture. No cloud, personal profiles, real PIN or calls.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
const output=process.env.FR_LUMO_OUT;
const web=process.env.FR_FULL_WEB;
async function run(){
 assert(web,'Prepare StageFull and set FR_FULL_WEB');
 const {participant,browser,errors,server}=await openClients();
 let current='',p;
 const log={},issues=[];
 const el=q=>p.locator('#frameLumo '+q).first();
 const click=(a,scope='#app',v='')=>el(scope+' [data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':'')+':visible').click();
 const sheet=(a,v)=>click(a,'#dialog[open]',v);
 const close=async()=>{await p.keyboard.press('Escape');await el('#dialog[open]').waitFor({state:'hidden'});};
 const snap=async k=>{
  current=k;
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForTimeout(165);
  const state=await p.evaluate(()=>{
   const root=document.querySelector('#frameLumo')?.shadowRoot;
   const target=document.querySelector('#pinBox[open]')||root?.querySelector('#dialog[open]')||root?.querySelector('#app');
   if(!target)return null;
   const rows=[...target.querySelectorAll('button,input,textarea,select,[data-id]')].filter(e=>e.getClientRects().length);
   const tooWide=rows.filter(e=>{const r=e.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1;});
   const tracks=[...target.querySelectorAll('.choice>.toggle')].filter(e=>e.offsetWidth);
   return {visible:rows.map(e=>e.dataset.id).filter(Boolean),outside:tooWide.map(e=>e.dataset.do||e.id||e.className),
    invalidTracks:tracks.filter(e=>e.offsetWidth<32||e.offsetWidth>52).length};
  });
  assert(state,k+' screen not rendered');
  log[k]=state;
  if(state.outside.length||state.invalidTracks)issues.push(k);
  if(!output)return;
  fs.mkdirSync(output,{recursive:true});
  await p.screenshot({path:path.join(output,k+'.png'),animations:'disabled',
   mask:[p.locator('#frameLumo .my-code,#frameLumo canvas#deviceQr,#frameLumo #deviceToken,#frameLumo #recoveryKey,#frameLumo #confirmKey')]});
  fs.writeFileSync(path.join(output,'surfaces.json'),JSON.stringify(log,null,1));
 };
 try{
  for(const phone of [false,true]){
   const name=phone?'Проверка профиля Б':'Проверка профиля А';
   current=phone?'Android':'Windows';
   p=await participant(name,{hybrid:true,friends:true,androidWeb:phone?web:undefined});
   p.setDefaultTimeout(18000);
   await p.addInitScript(guest,phone);
   // Hold back the shadow stylesheet to expose even a short flash of the old desktop.
   let release;
   const styles=new Promise(resolve=>{release=resolve;});
   const resources=phone?web:process.env.FR_DESKTOP_WEB||path.join(__dirname,'../app');
   await p.route('**/stream/lumo-v3.css',async route=>{
    await styles;
    await route.fulfill({path:path.join(resources,'stream/lumo-v3.css')});
   },{times:1});
   try{
    await p.reload({waitUntil:'domcontentloaded'});
    await p.locator('#frameLumo').waitFor({state:'attached'});
    assert(await p.isHidden('#frameLumo'));
    assert(await p.isHidden('body > #app #pageTitle'),'legacy panel visible during startup');
   }finally{release();}
   await el('[data-do=setup]').waitFor();
   assert.equal(await p.locator('body[data-fr-starting]').count(),0);
   await p.waitForTimeout(1750);
   await snap(phone?'A045':'W014');
   if(!phone){
    await click('restoreBackup');await el('#backupFile').waitFor({state:'attached'});await snap('W074');await close();
    await click('linkedDesktop');await el('#deviceBody').waitFor();await snap('W048');await close();
   }
   await click('setup');await p.fill('#nickname',name);if(!phone)await snap('W071');
   await sheet('saveIdentity');await el('.navlist').waitFor();
   await el('.my-face .status.online').waitFor();
   const account=async()=>{
    if(phone)await click('navigate','#app','account');else await click('settings');
   };
   const open=async a=>{
    await account();
    if(phone)await click(a);else await sheet(a);
    await el('#dialog[open]').waitFor();
   };
   if(!phone){
    await snap('W180');await click('navigate','#app','friends');await snap('W177');await p.fill('#filter','Поиск');await snap('W012');await p.fill('#filter','');
    await click('addfriend');await snap('W079');await close();
    await click('navigate','#app','calls');await snap('W176');
    await click('navigate','#app','channels');await click('newgroup');
    await p.fill('#newName','Локальная группа');await sheet('saveName');
    await el('#compose').waitFor();await snap('W117');
    await click('newCategory');await snap('W110');await close();
    await click('newchannel');await sheet('kind','voice');await p.fill('#newName','Разговор');await sheet('saveName');
    await click('channelAccess');await snap('W111');await close();
    await click('room','.group-indent');
    await click('channelInfo30','.chatHead');await snap('W181');await p.keyboard.press('Escape');
    await p.keyboard.press('Control+k');await el('#query').waitFor();await snap('W089');await close();
    await click('findText');await snap('W090');await close();
    await click('attach');await snap('W033');await p.keyboard.press('Escape');
   }
   for(const [action,key,check] of [
    ['devices',phone?'A044':'W057','#deviceBody'],
    ['uiSounds',phone?'A050':'W059','#uiSoundVolume'],
    ['developer',phone?'A051':'W063','#pathModes'],
    ['help30',phone?'A055':'W066','[data-do=report30]'],
    ['backupHub30',phone?'A053':'W064','[data-do=checkBackup]'],
    ['mediaVideoSettings',phone?'A052':'W061','.sheet-content'],
    ['soundSettings',phone?'A049':'W058','#voiceThreshold'],
    ['access',phone?'A048':'W062','[data-do=accessPin]']
   ]){
    current=key;await open(action);await el('#dialog '+check).waitFor({state:'attached'});await snap(key);
    if(action==='uiSounds')assert.equal(await p.locator('#frameLumo #dialog [data-do=alerts]').count(),1);
    if(action==='backupHub30'&&!phone){
     await sheet('backup');await el('#recoveryKey').waitFor({state:'attached'});assert(await el('#recoveryKey').isHidden());await snap('W073');
    }
    if(action==='help30'&&!phone){await sheet('report30');await snap('W165');}
    await close();
   }
   if(phone){await click('navigate','#app','account');await click('addfriend','.phBar');await el('#newName').waitFor();await close();}
   current='PIN';await open('access');await sheet('accessPin');
   const temporary=String(require('node:crypto').randomInt(100000,1000000));
   await p.fill('#pinNew',temporary);await p.fill('#pinRepeat',temporary);await p.click('#pinSave');
   await el('#dialog [data-do=accessLock]').waitFor();await snap(phone?'A056':'W068');
   await sheet('accessRemovePin');assert(await p.isVisible('#pinRemove')&&await p.isHidden('#pinSave'));
   if(!phone)await snap('W076');
   await p.click('#pinCancel');await sheet('accessPin');assert(await p.isHidden('#pinRemove'));if(!phone)await snap('W075');
   await p.fill('#pinOld',temporary);await p.click('#pinCancel');await sheet('accessLock');
   await p.locator('#pinBox.pinUnlock[open]').waitFor();
   assert(await p.isHidden('body > #app #pageTitle'));
   assert.equal(await p.inputValue('#pinOld'),'');
   await snap(phone?'A046':'W015');
   await p.fill('#pinOld',temporary);await p.click('#pinSave');
   await el('.my-face .status.online').waitFor();
   console.log('PASS',phone?'Android':'Windows','settings, backup navigation, lock, cancelled PIN change, unlock');
   await p.context().close();p=null;
  }
  assert.deepEqual(errors,[]);assert.deepEqual(issues,[],'Controls outside windows: '+issues.join(', '));
 }catch(error){
  console.error(current,error.message.slice(0,400),errors.map(e=>String(e).slice(0,100)).slice(0,2));process.exitCode=1;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
