'use strict';
// Only a simulated native endpoint. Playwright serves the app origin entirely
// from memory and exercises the actual private port, settings UI and buttons.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.FR_PW||'playwright-core');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const modules=(names,ext)=>names.split(' ').map(n=>read('app/lumo/'+n+'.'+ext)).join('\n');
const styles=modules('style social android','css');
const settings=modules('resources data app rooms dialogs events','js');
const origin='https://appassets.androidplatform.net/';
async function fixture(browser,android,errors){
 const p=await browser.newPage({viewport:{width:320,height:640},serviceWorkers:'block'});
 p.setDefaultTimeout(3500);
 p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>r.request().url()===origin?r.fulfill({contentType:'text/html',
  body:'<!doctype html><meta charset="utf-8"><button id="updatesButton">Desktop</button><div id="showPhone" hidden></div><div id="desktopTray" hidden></div>'}):r.abort());
 await p.goto(origin);
 if(android){
  await p.addScriptTag({content:read('mobile-android/android-port.js')});
  await p.evaluate(()=>{
   window.frameRoomAndroid=true;window.frameRoomApkVersion='0.4.15';
   const pair=new MessageChannel();
   window.commands=[];
   pair.port1.onmessage=e=>commands.push(JSON.parse(e.data));
   window.report=status=>new Promise(resolve=>{
    addEventListener('frameroomupdate',()=>resolve(true),{once:true});
    pair.port1.postMessage(JSON.stringify({type:'appUpdate',status}));
   });
   postMessage('FrameRoomCompanion/1',location.origin,[pair.port2]);
  });
 }
 await p.evaluate(css=>{
  const host=document.body.appendChild(document.createElement('section'));
  host.id='frameLumo';
  if(window.frameRoomAndroid)host.setAttribute('data-android','');
  const root=host.attachShadow({mode:'open'});
  root.innerHTML='<div id="app"></div><dialog id="dialog"></dialog><div id="popup" hidden></div>';
  root.appendChild(document.createElement('style')).textContent=css;
 },styles);
 await p.addScriptTag({content:`(()=>{
  const host=document.getElementById('frameLumo'),root=host.shadowRoot,signal=new AbortController().signal;
  const listen=(node,type,fn,capture=false)=>node.addEventListener(type,fn,{signal,capture});
  const noop=()=>false,clearAvatarCrop=noop,clearSoundEdit=noop,clearDevices=noop,clearBackup=noop,
   hideTip=noop,closePopup=noop,applyStyles=noop,deviceAction=noop,backupAction=noop,soundAction=noop,
   channelAction=noop,voiceAction=noop,shareAction=noop,conversationAction=noop,extraAction=noop,
   lockMessageChoice=()=>'',meshAvailable=noop,meshOnly=false,recording=false,voiceModel={},
   qualities=['','HD'],backgroundDelivery={settingsRow:()=>''};
  const current={phase:'idle'},api={state:()=>current,voice:()=>({busy:()=>!!current.call})};
  let hoverButton,hintTimer,lastPopup;const desktop30=!window.frameRoomAndroid,backupFlow=null,avatarCrop=null;
  ${settings}
  people.push({uid:''});
  window.busy=patch=>{Object.assign(current,patch);mobileUpdates.refresh();};
  settings();
 })();`});
 return p;
}
async function run(){
 const browser=await chromium.launch({
  ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
  headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']
 });
 const errors=[];
 try{
  const p=await fixture(browser,true,errors);
  const btn=p.locator('[data-do=mobileUpdate]'),tap=cmd=>p.locator('[data-do=mobileUpdate][data-val='+cmd+']').click();
  const report=status=>p.evaluate(status=>report(status),status);
  const commands=()=>p.evaluate(()=>window.commands);
  await p.locator('[data-do=mobileUpdates]').click();
  assert.match(await p.locator('#mobileVersion').textContent(),/0\.4\.15/);
  assert.deepEqual(await commands(),[],'opening settings contacted the bridge');
  for(const key of ['call','watching','grant','phase']){
   await p.evaluate(k=>busy({[k]:k==='phase'?'live':true}),key);
   assert(await btn.isDisabled()&&await p.locator('#mobileUpdateBusy').isVisible(),key);
   await p.evaluate(k=>busy({[k]:k==='phase'?'idle':false}),key);
   assert(await btn.isEnabled());
  }
  await tap('check');
  assert(await btn.isDisabled(),'cancel must wait for native gesture approval');
  await report({state:'checking'});
  assert(await btn.isEnabled());
  await report({state:'available',version:'0.4.16'});
  assert.match(await p.locator('#mobileUpdateTitle').textContent(),/0\.4\.16/);
  await tap('download');
  assert(await btn.isDisabled());
  await report({state:'downloading',progress:48});
  assert.equal(await p.locator('progress').getAttribute('value'),'48');
  assert.match(await p.locator('#mobilePercent').textContent(),/48/);
  assert(await p.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(process.env.FR_ANDROID_SHOTS)await p.screenshot({path:path.join(process.env.FR_ANDROID_SHOTS,'mobile-updates.png')});
  await tap('cancel');assert(await btn.isDisabled());
  await report({state:'cancelled'});
  assert(await p.locator('progress').isHidden());
  await p.waitForFunction(()=>commands.length===3);
  assert.deepEqual(await commands(),['check','download','cancel'].map(command=>({op:'appUpdate',command})));
  console.log('PASS manual check, call and show locks, version, download progress and cancellation');

  await tap('check');await report({state:'current'});
  assert.match(await p.locator('#mobileUpdateTitle').textContent(),/последняя версия/);
  for(const reason of ['network','timeout','missing','invalid','busy','unavailable','permission','blocked','stopped','storage','<unexpected>']){
   await report({state:'error',reason,version:'0.4.16'});
   const info=await p.locator('#mobileUpdateInfo').textContent();
   assert(info&&!info.includes(reason),'unexpected error output for '+reason);
   if(reason==='blocked'){
    assert.match(info,/заблокировал установку/);
    assert.match(info,/Не отключайте защиту/);
    assert.match(info,/больше не предложит/);
    assert.match(await p.locator('#mobileUpdateTitle').textContent(),/0\.4\.16.*заблокирована/);
    assert.equal(await btn.textContent(),'Проверить обновления');
    assert(await p.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.doesNotMatch(info,/подтвердите разрешение|повторите попытку/i);
   }
   if(reason==='stopped'){
    assert.match(info,/не завершил/);
    assert.doesNotMatch(info,/Попробуйте позже|Повторите попытку/i);
   }
   if(reason==='storage')assert.match(info,/места/);
   assert.equal(await btn.getAttribute('data-val'),'check');
  }
  await tap('check');await report({state:'available',version:'0.4.16'});
  await tap('download');await report({state:'verifying'});
  assert(await btn.isDisabled());
  await report({state:'installed',version:'0.4.16'});
  assert.match(await p.locator('#mobileVersion').textContent(),/0\.4\.16/);
  await p.locator('.sheet-heading [data-do=settings]').click();
  assert(await p.locator('[data-do=mobileUpdates]').isVisible());
  const win=await fixture(browser,false,errors);
  assert.equal(await win.locator('[data-do=mobileUpdates]').count(),0);
  assert(await win.locator('[data-do=legacy][data-val=updatesButton]').isVisible());
  assert.deepEqual(errors,[]);
  console.log('PASS current, safe error messages, verification lock, installed and unchanged desktop settings');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
