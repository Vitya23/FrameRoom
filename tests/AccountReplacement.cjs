'use strict';
// Four disposable contexts with local discovery, synthetic native bridges and
// real account/QR/WebRTC code. No cloud, genuine devices, or real profiles.
const assert=require('node:assert/strict');
const jsQR=require('../app/mobile/vendor/jsQR.js');
const {openClients}=require('./ClientHarness.cjs');
const full=process.env.FR_FULL_WEB;
const ui=(p,selector)=>p.locator('#frameLumo '+selector).first();
const sheet=(p,action)=>ui(p,'#dialog[open] [data-do="'+action+'"]:visible').click();
const {settings,listIfNeeded}=require('./StudioRoutes.cjs');
const home=p=>ui(p,':is(.phWelcome,.frWelcome) [data-do=linkedDesktop]');
const signed=p=>ui(p,'.my-face:has-text("Проверка замены")');
const dialog=p=>ui(p,'#dialog[open]');
const pin='839125';

function init(phone){
 if(location.protocol==='about:')return;
 window.frameRoomFriends=window.frameRoomFullMedia=window.frameRoomHybrid=true;
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 function native(m,emit){
  if(m.op==='roomInit')emit({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
   meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
  if(m.op==='roomMeetStart'&&m.resume)emit({type:'meetReady',list:''});
  if(m.op==='scanAccount'){
   emit({type:'accountScan',ticket:window.testQR||''});window.testQR='';
  }
 }
 if(phone){
  Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
  const channel=new MessageChannel();
  channel.port1.onmessage=({data})=>native(JSON.parse(data),m=>channel.port1.postMessage(JSON.stringify(m)));
  addEventListener('load',()=>postMessage('FrameRoomCompanion/1',location.origin,[channel.port2]));
 }else{
  window.frameRoomConnect=true;
  window.chrome.webview={addEventListener(){},postMessage(raw){
   if(typeof raw!=='string'||raw[0]!=='{')return;
   const packet=JSON.parse(raw);
   native(packet,e=>setTimeout(()=>FrameConnectEvent({sid:packet.sid,...e}),5));
  }};
 }
}

async function start(p,phone){
 await p.addInitScript(init,phone);
 await p.reload();await home(p).waitFor();
}
async function seed(pc){
 // A synthetic offline contact gives both installations a chat in which to
 // verify a *new* message after cancellation, not just the imported snapshot.
 await pc.evaluate(async()=>{
  const {profile,random,saveProfile}=createFrameProfiles();
  const {identity,book}=await profile('Проверка замены',6,null,true);
  book.contacts[random(16)]={state:'friend',name:'Локальный стенд',face:2,at:Date.now()};
  await saveProfile(identity,JSON.stringify(book));
 });
 await pc.reload();await signed(pc).waitFor();
}
async function openChat(p){
 await listIfNeeded(p);await signed(p).waitFor();
 if(!await ui(p,'#compose').isVisible()){
  await ui(p,'.navlist [data-val=friends]').click();
  await ui(p,'[data-val=all]').click();
  await ui(p,'.friend-row [data-do=dm]').click();
 }
 await ui(p,'#compose').waitFor();
}
async function message(from,to,text){
 await openChat(from);await openChat(to);
 await ui(from,'#compose').fill(text);await ui(from,'#compose').press('Enter');
 const entry='.history .entry:has-text("'+text+'")';
 await ui(from,entry).waitFor();
 try{await ui(to,entry).waitFor({timeout:14000});}
 catch{throw Error('Live account sync failed: '+text);}
}
async function captureAccount30(p,id){
 const out=process.env.FR_ACCOUNT_SHOTS;if(!out)return;
 require('node:fs').mkdirSync(out,{recursive:true});
 await p.waitForTimeout(300);
 await p.screenshot({path:require('node:path').join(out,id+'.png'),animations:'disabled',
  mask:[p.locator('#frameLumo #deviceQr,#frameLumo #deviceToken,#frameLumo .my-code,#frameLumo #devicePin:not([type=password]),#frameLumo #deviceCountdown')]});
}
async function scan(pc,phone){
 const ticket=await ui(pc,'#deviceQr').evaluate(c=>({w:c.width,h:c.height,
  data:[...c.getContext('2d').getImageData(0,0,c.width,c.height).data]}));
 const text=jsQR(Uint8ClampedArray.from(ticket.data),ticket.w,ticket.h)?.data;
 assert(text&&/^FR[34]-[\w-]{43}$/.test(text),'Expected a temporary account QR');
 await phone.evaluate(v=>{window.testQR=v;},text);
 await sheet(phone,'scanLogin');
 if(await ui(phone,'.replaceDialog30[open]').isVisible())await ui(phone,'[data-id="A04.continue"]').click();
}
// Only scan input is simulated. Both users confirm the displayed digits.
async function toPin(owner,fresh,newPhone){
 await settings(owner);
 await sheet(owner,'devices');await ui(owner,'#deviceList').waitFor({state:'attached'});
 const currentPin=ui(owner,'#devicePin');
 if(await currentPin.isVisible())await currentPin.fill(pin);
 if(newPhone){
  await sheet(owner,'showLogin');
  if(await ui(owner,'.replaceDialog30[open]').isVisible()){
   const cards=ui(owner,'.devicePanel30'),before=await cards.innerText();
   await captureAccount30(owner,'W049');
   await ui(owner,'[data-id="A04.cancel"]').click();
   assert.equal(await cards.innerText(),before);
   await sheet(owner,'showLogin');await ui(owner,'[data-id="A04.continue"]').click();
  }
 }
 await home(fresh).click();
 if(!newPhone){await ui(fresh,'#deviceQr').waitFor();await captureAccount30(fresh,'W042');}
 await scan(newPhone?owner:fresh,newPhone?fresh:owner);
 for(const p of [owner,fresh])await ui(p,'#deviceDigits').waitFor();
 const digits=await ui(owner,'#deviceDigits').textContent();
 assert(/^\d{6}$/.test(digits)&&digits===await ui(fresh,'#deviceDigits').textContent(),'Pairing digits disagree');
 assert(await ui(owner,'[data-do=approveLogin]').isDisabled());
 await sheet(fresh,'matchLogin');await sheet(owner,'approveLogin');
 await ui(fresh,'#useProfilePin').waitFor({timeout:18000});
 assert(!await ui(fresh,'#useProfilePin').isChecked());
 assert(!await ui(fresh,'#newLoginPin').isVisible());
}
async function dismiss(p){
 if(await dialog(p).isVisible())await ui(p,'#dialog[open] .close-dialog:visible').click();
 await dialog(p).waitFor({state:'hidden'});
}
async function cancel(owner,fresh,newPhone){
 await toPin(owner,fresh,newPhone);
 await ui(fresh,'#useProfilePin').check();
 await ui(fresh,'#newLoginPin').fill(pin);
 await ui(fresh,'#dialog .sheet-foot [data-do=close]').click();
 await dismiss(owner);await home(fresh).waitFor();
 await fresh.reload();await home(fresh).waitFor();
}
async function install(owner,fresh,newPhone,protect=true){
 await toPin(owner,fresh,newPhone);
 if(protect){
  await ui(fresh,'#useProfilePin').check();
  await ui(fresh,'#newLoginPin').fill(pin);await ui(fresh,'#repeatLoginPin').fill(pin);
 }
 await sheet(fresh,'installLogin');await signed(fresh).waitFor({timeout:18000});
 await dismiss(owner);await signed(owner).waitFor();
 const expected=await owner.textContent('#codeText');
 assert(expected?.trim()&&expected===await fresh.textContent('#codeText'),'Account identity changed');
}
const signedOut=p=>ui(p,':is(.phWelcome,.frWelcome) :is([data-do=linkedDesktop],[data-do=returnLogin30])');
async function loggedOut(old,role){
 // Revocation may navigate the page. Wait for the new document, then check
 // a second cold start with no scan or PIN entry to detect silent re-login.
 try{await signedOut(old).waitFor({timeout:14000});}
 catch{await old.reload();}
 for(let attempt=0;attempt<2;attempt++){
  if(attempt)await old.reload();
  try{await signedOut(old).waitFor();}
  catch{throw Error('Displaced '+role+' did not return to account login');}
  assert(!await signed(old).isVisible()&&!await old.locator('#pinOld').isVisible(),'Old account remains accessible');
 }
 const confirm=ui(old,'[data-do=returnLogin30]');
 await confirm.waitFor();
 assert(!await home(old).isVisible(),'Login actions must be separate from the replacement notice');
 await confirm.click();await home(old).waitFor();
}
async function unlock(p){
 await p.locator('#pinOld').fill(pin);
 await p.locator('#pinSave').click();
}

async function checkLocalPin(p){
 const next='792431',code=await p.textContent('#codeText');
 // Save a real appearance and a flattened portrait alongside the encrypted
 // local layers. Re-opening after each PIN transition must restore both.
 await settings(p);await sheet(p,'appearance3');
 await ui(p,'#dialog [data-id="W06.skin.orbit"]').click();await dismiss(p);
 await ui(p,'#app [data-do=profile][data-val="0"]:visible').click();await sheet(p,'avatarStudio');
 await ui(p,'#dialog [data-id="A01.hat.crown"]').click();
 await ui(p,'#dialog [data-id="A01.trim.planet"]').click();
 await ui(p,'#dialog [data-id="A01.commit"]').click();
 await dialog(p).waitFor({state:'hidden'});
 const studio=async()=>{
  await ui(p,'#frUI[data-skin=orbit]').waitFor();
  const portrait=ui(p,'#app .my-face .identityFace');
  await portrait.locator('[data-wear=crown]').waitFor();
  await portrait.locator('[data-wear=planet]').waitFor();
 };
 await studio();
 const edit=async(remove=false)=>{
  await settings(p);
  await sheet(p,'access');await sheet(p,remove?'accessRemovePin':'accessPin');
 };
 const save=async value=>{
  await p.fill('#pinNew',value);await p.fill('#pinRepeat',value);
  await p.click('#pinSave');await p.locator('#pinBox').waitFor({state:'hidden'});
 };
 await edit();await save(pin);await p.reload();await unlock(p);await signed(p).waitFor();await studio();
 await edit();await p.fill('#pinOld',pin);await save(next);await p.reload();
 await unlock(p);await p.waitForSelector('#pinError:not(:empty)');
 await p.fill('#pinOld',next);await p.click('#pinSave');await signed(p).waitFor();await studio();
 await edit(true);await p.fill('#pinOld',pin);await p.click('#pinRemove');await p.waitForSelector('#pinError:not(:empty)');
 await p.fill('#pinOld',next);await p.click('#pinRemove');await p.locator('#pinBox').waitFor({state:'hidden'});
 await p.reload();await signed(p).waitFor();await studio();
 assert(!await p.locator('#pinOld').isVisible());assert.equal(await p.textContent('#codeText'),code);
 console.log('PASS optional local PIN enable, change, wrong PIN rejection, removal, identity, theme and avatar layers after restart');
}
async function run(){
 assert(full,'Set FR_FULL_WEB to the staged Android WebView assets');
 const {participant,browser,server,errors}=await openClients(true,false);
 try{
  const pc=await participant('ПК 1'),phone=await participant('Телефон 1',{androidWeb:full});
  const nextPhone=await participant('Телефон 2',{androidWeb:full}),nextPC=await participant('ПК 2');
  await Promise.all([start(pc,false),start(phone,true),start(nextPhone,true),start(nextPC,false)]);
  await seed(pc);
  await install(pc,phone,true,false);
  await phone.reload();await signed(phone).waitFor();
  assert(!await phone.locator('#pinOld').isVisible());
  await checkLocalPin(phone);
  await message(pc,phone,'Первая пара');
  console.log('PASS initial PC and phone share a live account');

  await cancel(pc,nextPhone,true);
  await message(phone,pc,'Отмена замены телефона');
  console.log('PASS cancelled phone PIN leaves the original pair connected');
  await install(pc,nextPhone,true);
  await loggedOut(phone,'phone');
  await message(pc,nextPhone,'Второй телефон');
  console.log('PASS replacement phone takes over, previous phone stays logged out after reload');

  await cancel(nextPhone,nextPC,false);
  await message(pc,nextPhone,'Отмена замены ПК');
  console.log('PASS cancelled PC PIN leaves the current phone and PC connected');
  await install(nextPhone,nextPC,false);
  await loggedOut(pc,'PC');
  await message(nextPhone,nextPC,'Второй компьютер');
  await message(nextPC,nextPhone,'Ответ с нового ПК');
  assert(await home(phone).isVisible(),'First phone must stay signed out');
  console.log('PASS replacement PC takes over, previous PC stays logged out and new pair syncs both ways');

  // The displaced phone can return only with a fresh invitation. Keep the
  // current phone entirely offline until the authorizing PC has restarted.
  const url=nextPhone.url();
  await Promise.all([nextPhone.waitForURL('about:blank'),nextPhone.evaluate(()=>location.replace('about:blank'))]);
  await install(nextPC,phone,true);
  await message(phone,nextPC,'Возврат по новому QR');
  await nextPC.reload();await unlock(nextPC);await signed(nextPC).waitFor();
  await nextPhone.goto(url);await unlock(nextPhone);
  await signedOut(nextPhone).waitFor({timeout:30000});
  await loggedOut(nextPhone,'offline phone');
  await message(nextPC,phone,'Связь после отзыва старого телефона');
  assert(await home(pc).isVisible(),'Old PC unexpectedly signed in again');
  assert.deepEqual(errors,[]);
  console.log('PASS fresh QR restores the first phone, offline phone is revoked after PC restart and unlock');
 }finally{await browser.close();server.close();}
}
module.exports={toPin,dismiss,start,seed,install,signed,message};
if(require.main===module)run().catch(e=>{console.error(e.message.split('\n')[0]);process.exitCode=1;});
