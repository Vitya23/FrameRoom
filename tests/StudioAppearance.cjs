'use strict';
// Isolated renderer regression. No downloads, personal profiles or release bundle.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.FR_PW||'playwright-core');
const base=path.resolve(__dirname,'../app');
const read=file=>fs.readFileSync(path.join(base,file),'utf8');
const script=name=>read('lumo/'+name+'.js');
const part=(src,start,end)=>src.slice(src.indexOf(start),src.indexOf(end));
function harness(phone){
 return [
  'window.runStudio=async function(){',
  phone?'window.frameRoomAndroid={};':'',
  'let stopUpdateView30=null;const voiceModel={},meshOnly=false,alignShortMenu30=()=>{};',
  part(read('stream/profile.js'),'const decode=','const archives='),
  'const profile={uid:"abcde01234567890abcde01234567890",name:"Проверка",face:2};',
  'let prefs=JSON.parse(sessionStorage.prefs||"{}"),photo=sessionStorage.photo||null;',
  'const api={secret:async()=>new Uint8Array(32),preferences:()=>prefs,savePreferences:p=>{if(window.noStorage)return false;prefs=p;sessionStorage.prefs=JSON.stringify(p);return true},avatars:{get:()=>photo,size:avatarSize,valid:validAvatar},rename:(name,face,data)=>{if(data&&!validAvatar(data))throw Error("avatar");profile.face=face;photo=data;sessionStorage.photo=photo||"";return true;}};',
  ...['mount','resources','fr-icons','data','app'].map(script),
  'people.push(profile);Object.assign(S,{dark:prefs.dark??true,paper:prefs.paper??false,reduce:prefs.reduce??false});',
  'const clearSoundEdit=()=>{},clearDevices=()=>{},clearBackup=()=>{},hideTip=()=>{},closePopup=()=>{},voiceDismiss=()=>{},cancelShareDialog=()=>{},backupFlow=null,toast=()=>{};',
  part(script('messages'),'function historyCipher','const chatStore'),
  part(script('session'),'function applyStyles','const appearance='),
  part(script('dialogs'),'function present','function actions'),
  ...['avatar','appearance','avatar-studio'].map(script),
  'function render(){app.innerHTML=ava(SELF,48,true)+\'<section class="conversation"><div class="history"></div></section>\';applyStyles(app);renderAppearance3();}',
  'Object.assign(window,{openAppearance3,openAvatarStudio,stopLaunch3,dismiss});',
  'await styled;initAppearance3(prefs);host.hidden=false;render();',
  '}; runStudio();'
 ].join('\n').replaceAll(' style="',' data-lumo-style="');
}
function styles(phone){
 const layers=['design30',phone?'pocket30':'studio30','looks30',...(phone?['touch30']:[]),'startup30','shell30','appearance','avatar-studio'];
 const legacy=['style','social','shell','avatar','android'];
 const css=names=>names.map(name=>fs.existsSync(path.join(base,'lumo/'+name+'.css'))?read('lumo/'+name+'.css'):'').join('\n');
 return '@layer legacy{'+css(legacy)+'}\n'+css(layers);
}
async function test(browser,phone){
 const page=await browser.newPage({isMobile:phone,hasTouch:phone,viewport:phone?{width:412,height:915}:{width:1440,height:900}});
 const errors=[];
 page.on('pageerror',err=>{errors.push(err.message);console.error(err.message,err.stack?.slice(0,500));});
 page.on('console',m=>{if(/Refused|Content Security Policy/.test(m.text()))errors.push(m.text().slice(0,160));});
 page.setDefaultTimeout(5000);
 const locate=key=>page.locator('[data-id="'+key+'"]').first(),click=key=>locate(key).click();
 const frame=page.locator('#frUI'),start=page.locator('#frIntro');
 const js=harness(phone),css=styles(phone); new (require('node:vm').Script)(js);
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='127.0.0.1')return route.abort();
  if(url.pathname==='/')return route.fulfill({contentType:'text/html;charset=utf-8',headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:"},body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><script src="/studio.js"></script></body>'});
  if(url.pathname==='/studio.js')return route.fulfill({contentType:'text/javascript;charset=utf-8',body:js});
  if(url.pathname==='/stream/lumo-v3.css')return route.fulfill({contentType:'text/css;charset=utf-8',body:css});
  if(/^[/]stream[/]assets[/][a-zA-Z0-9_.-]+$/.test(url.pathname))return route.fulfill({path:path.join(base,url.pathname)});
  if(url.pathname.includes("skin-"))errors.push("theme path "+url.pathname);return route.abort();
 });
 const snap=async name=>{
  if(process.env.STUDIO_SHOTS)await page.screenshot({animations:'disabled',path:path.join(process.env.STUDIO_SHOTS,(phone?'A':'W')+name+'.png')});
  const tooWide=await page.locator('#dialog .sheet-content').evaluate(el=>el.scrollWidth>el.clientWidth+2);
  assert.equal(tooWide,false,'horizontal overflow: '+name);
 };
 try{
  await page.goto('http://127.0.0.1/');
  await start.waitFor();await page.keyboard.press('Escape');assert.equal(await start.count(),0);
  await page.evaluate(()=>openAppearance3());await snap('themes');
  assert.equal(await page.locator('.lookTile').count(),8);
  assert.equal(await page.locator('.typeTile').count(),phone?4:6);
  if(phone){
   await page.setViewportSize({width:320,height:568});
   await frame.evaluate(el=>{el.style.webkitTextSizeAdjust='150%';});
   await snap('largeType');
   const clipped=await page.locator('.studioTab').evaluateAll(list=>list.filter(t=>t.scrollWidth>t.clientWidth+1).map(t=>t.innerText));
   assert.deepEqual(clipped,[],'large text overflows tabs');
   await frame.evaluate(el=>el.style.removeProperty('-webkit-text-size-adjust'));
   await page.setViewportSize({width:412,height:915});
  }
  for(const id of ['base','arcade','pines','dawn','orbit','coast','discord','winter']){
   await click('W06.skin.'+id);
   assert.equal(await frame.getAttribute('data-skin'),id);
   assert.equal(await frame.getAttribute('data-layout'),id==='discord'?'discord':'frame');
  }
  await click('W06.tab.chat');await snap('chat');
  for(const [id,value] of Object.entries({feed:'line',radius:'4',size:'18',weight:'700',spacing:'22'})){
   await locate('W06.style.'+id).selectOption(value);
  }
  await click('C01.dense');
  await click('W06.tab.effects');await locate('W06.style.fx').selectOption('petal');await snap('effects');
  assert.equal(await page.locator('#app .studioFlakes.petal i').count(),24);
  await click('W06.motion');assert.equal(await page.locator('.studioFlakes i').count(),0);
  await click('W06.tab.launch');assert(await locate('W06.launch.preview').isDisabled());
  await click('W06.tab.effects');await click('W06.motion');await click('W06.tab.launch');
  assert.equal(await page.locator('.frOption').count(),6);await snap('launch');
  for(const id of ['contact','voice','trace','orbit','facets','arcade']){
   await click('W06.launch.'+id);await click('W06.launch.preview');await start.waitFor();
   if(id==='voice')await page.evaluate(()=>stopLaunch3());
   else if(id==='arcade')await start.click();
   else await page.keyboard.press('Enter');
   assert.equal(await start.count(),0);
   assert(await locate('W06.launch.preview').evaluate(el=>el.getRootNode().activeElement===el));
  }
  await click('W06.launch.enabled');assert.equal(await page.locator('.frOption').count(),0);
  await click('W06.tab.saved');await locate('W06.name').fill('Проверка');await click('W06.keep');await snap('saved');
  await click('W06.tab.themes');await click('W06.skin.base');await click('W06.tab.saved');await click('W06.use');
  assert.equal(await frame.getAttribute('data-skin'),'winter');
  await page.reload();await frame.waitFor();assert.equal(await start.count(),0);
  await page.evaluate(()=>openAppearance3('launch'));await click('W06.launch.enabled');
  assert.equal(await locate('W06.launch.arcade').getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>{window.noStorage=true;});await click('W06.launch.enabled');
  assert.match(await page.locator('#lookStatus').textContent(),/хранилище/);
  await page.evaluate(()=>{window.noStorage=false;dismiss();return openAvatarStudio();});
  await locate('A01.commit').waitFor();await snap('avatar');
  await click('A01.hat.cat');await click('A01.rim.silver');await click('A01.trim.planet');
  await click('A01.cancelAvatar');assert.equal(await page.evaluate(()=>sessionStorage.photo),undefined);
  await page.evaluate(()=>openAvatarStudio());
  await click('A01.editorPhoto');await snap('crop');
  const photo=page.locator('#file-photo');
  await photo.setInputFiles({name:'invalid.gif',mimeType:'image/gif',buffer:Buffer.from('<svg></svg>')});
  await page.waitForFunction(()=>document.querySelector('#frameLumo').shadowRoot.querySelector('#avatarStatus3').textContent.includes('прочитать'));
  const examples=process.env.STUDIO_EXAMPLES;
  if(examples)await photo.setInputFiles(path.join(examples,'Fox.gif'));
  else await photo.setInputFiles(path.join(base,'stream/assets/face-0.webp'));
  await page.locator('#avatarStatus3').waitFor({state:'hidden'});
  await click('A01.apply');await click('A01.shape.soft');await click('A01.rim.laser');
  await page.locator('#file-hat').setInputFiles(examples?path.join(examples,'CrownLoop.gif'):path.join(base,'stream/assets/face-1.webp'));
  await locate('A01.applyFit').waitFor();await snap('fit');
  await click('A01.fullArt');await click('A01.snap');await click('A01.applyFit');
  await click('A01.trim.planet');
  if(examples){
   if(await page.evaluate(()=>typeof ImageDecoder==='function')){
    const layer=page.locator('.wearFocus canvas[data-avatar-frame]').first();
    await layer.waitFor();
    const startIndex=await layer.getAttribute('data-avatar-frame');
    await page.waitForFunction(i=>document.querySelector('#frameLumo').shadowRoot.querySelector('.wearFocus canvas[data-avatar-frame]')?.dataset.avatarFrame!==i,startIndex);
    assert.equal(await page.locator('.wearFocus canvas[data-avatar-frame]').count(),2);
   }
   await click('A01.motionPreview');
   assert.equal(await page.locator('canvas[data-avatar-frame]').count(),0);assert.match(await locate('A01.motionPreview').textContent(),/Запустить/);await click('A01.motionPreview');assert.match(await locate('A01.motionPreview').textContent(),/Пауза/);}
  await snap('decorated');await click('A01.commit');
  await page.locator('#dialog').waitFor({state:'hidden'});
  const result=await page.evaluate(()=>sessionStorage.photo);
  assert(result&&result.length<=8192);
  await page.reload();await page.locator('#app .identityFace').waitFor();
  await page.evaluate(()=>openAvatarStudio());
  assert.equal(await locate('A01.shape.soft').getAttribute('aria-pressed'),'true');
  await click('A01.plain');assert.equal(await page.locator('.ownLayer').count(),1);
  await click('A01.cancelAvatar');assert.equal(await page.evaluate(()=>sessionStorage.photo),result);
  assert.deepEqual(errors,[]);
  console.log('PASS',phone?'Android':'Windows','W06/A01');
 }catch(err){
  if(process.env.STUDIO_SHOTS)await page.screenshot({path:path.join(process.env.STUDIO_SHOTS,'failure.png')});
  console.error('Status:',await page.locator('#frameLumo').evaluate(el=>el.shadowRoot.querySelector('#avatarStatus3')?.textContent).catch(()=>'none'));
  throw err;
 }finally{await page.close();}
}
(async()=>{
 const browser=await chromium.launch(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'});
 try{for(const phone of [false,true])await test(browser,phone);}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
