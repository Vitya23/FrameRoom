'use strict';
// Isolated PC, friend and handset. The SDK fixture replaces discovery only.
// Decode the actual desktop canvas without opening the camera or logging secrets.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const jsQR=require('../app/mobile/vendor/jsQR.js');
const {openClients}=require('./ClientHarness.cjs');

async function run(){
 const mobileWeb=process.env.FR_MOBILE_WEB,out=process.env.FR_LUMO_OUT;
 assert(mobileWeb&&fs.existsSync(path.join(mobileWeb,'index.html')),'Set FR_MOBILE_WEB to the built mobile client');
 const {browser,server,participant,errors}=await openClients();
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const show=(p,q)=>el(p,q).waitFor();
 const click=(p,q)=>el(p,q+':visible').click();
 const act=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const friends=p=>click(p,'.navlist [data-val=friends]');
 const dm=p=>click(p,'.friend-row [data-do=dm]');
 const close=p=>click(p,'#dialog .close-dialog');
 const seen=(p,text)=>show(p,'.history .entry:has-text("'+text+'")');
 const name='Pixel 8',earlier='Договорились на восемь?',chat='#friends button:has-text("Борис")';
 async function settings(p){
  await click(p,'.rail-profile [data-do=settings]');
  await click(p,'#dialog [data-do=devices]');
  await show(p,'#deviceList');
 }
 async function desktop(nick,face){
  const p=await participant(nick);
  await act(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await act(p,'avatar',face);await p.fill('#nickname',nick);
  await act(p,'saveIdentity');await p.waitForFunction(()=>!!window.discovery?.name);
  await friends(p);return p;
 }
 async function send(p,text){
  await p.fill('#compose',text);await p.press('#compose','Enter');
 }
 async function scan(pc,phone){
  const qr=el(pc,'#deviceQr');
  await qr.waitFor();
  const {pixels,w,h}=await qr.evaluate(c=>({w:c.width,h:c.height,
   pixels:Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data)}));
  const token=jsQR(Uint8ClampedArray.from(pixels),w,h)?.data;
  assert(/^FR1-[\w-]{43}$/.test(token),'Canvas must contain a valid invitation');
  const manual=el(pc,'#deviceToken');
  assert(await manual.isHidden()&&!await manual.inputValue());
  await act(pc,'showDeviceCode');
  assert(await manual.inputValue()===token,'Manual and scanned invitations must match');
  await act(pc,'showDeviceCode');
  assert(await manual.isHidden()&&!await manual.inputValue());
  await phone.evaluate(code=>window.FrameRoomScan(code),token);
  await phone.locator('#scanned').waitFor();
 }
 let phase='profiles';
 try{
  const [pc,friend,phone]=await Promise.all([desktop('Алиса','3'),desktop('Борис','1'),participant('Телефон',{mobileWeb})]);
  await act(friend,'addfriend');await friend.fill('#newName',await pc.textContent('#codeText'));await act(friend,'saveName');
  await act(pc,'filter','sent');await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);
  for(const p of [pc,friend]){
   await act(p,'filter','all');await show(p,'.friend-row .status.online');await dm(p);
  }
  await send(friend,earlier);await seen(pc,earlier);
  await phone.locator('#deviceName').fill(name);
  await phone.emulateMedia({colorScheme:await pc.locator('#frameLumo').getAttribute('data-theme')==='night'?'dark':'light'});
  // Track only whether a profile or private marker appears before approval.
  await phone.evaluate(markers=>{
   fixture.earlyData=false;fixture.recording=true;
   fixture.deviceChannel=channel=>{
    channel.addEventListener('message',({data})=>{
     if(fixture.recording&&typeof data==='string'&&markers.some(m=>data.includes(m)))fixture.earlyData=true;
    });
   };
  },['Алиса','Борис',earlier]);
  phase='independent streams and QR';
  await settings(pc);await act(pc,'pairDevice');await scan(pc,phone);
  await pc.waitForFunction(()=>window.discoveries?.get(window.discovery.name)===window.discovery&&
   [...window.discoveries].some(([id,sdk])=>/^frd[0-9a-f]{32}$/.test(id)&&sdk!==window.discovery));
  assert.equal(await phone.locator('#home').isVisible(),false);
  await phone.click('#pair');
  phase='two matching screens and no private data before approval';
  await show(pc,'#deviceDigits');await show(pc,'.device-request:has-text("'+name+'")');
  await phone.locator('#compareCode:not(:empty)').waitFor();
  const digits=await el(pc,'#deviceDigits').textContent();
  assert(/^\d{6}$/.test(digits)&&digits===await phone.textContent('#compareCode'),'Verification codes do not match');
  assert(await phone.evaluate(()=>{
   fixture.recording=false;
   return !fixture.earlyData&&!window.discoveries.size&&document.getElementById('home').hidden&&
    !document.getElementById('ownName').textContent&&!document.querySelector('#friends button,#messages .message');
  }),'Unapproved phone received account data or published a stream');
  phase='approval';
  await act(pc,'approveDevice');
  await show(pc,'.device-row:has-text("'+name+'") .device-online');
  await phone.locator('#ownName:has-text("Алиса")').waitFor();await phone.locator(chat).waitFor();
  assert.equal(await pc.locator('#frameLumo #deviceQr, #frameLumo #deviceDigits, #frameLumo #deviceToken').count(),0);
  if(out){
   fs.mkdirSync(out,{recursive:true});
   await pc.screenshot({path:path.join(out,'devices-pc.png'),animations:'disabled',mask:[
    pc.locator('#codeText, #frameLumo .my-code, #frameLumo [data-do=copyCode], #frameLumo [data-call-code], #frameLumo [data-pair-code]')
   ]});
  }
  await close(pc);await phone.click(chat);
  const mobileSeen=text=>phone.locator('#messages .message').filter({hasText:text}).first().waitFor();
  await mobileSeen(earlier);
  phase='simultaneous desktop, mobile and friend messages';
  const first='Да, я дома. Можно и пораньше.',second='Тогда я через пять минут буду.',third='Отлично! Напиши, когда будешь готов.';
  await send(pc,first);await seen(friend,first);await mobileSeen(first);
  await send(friend,second);await seen(pc,second);await mobileSeen(second);
  await phone.fill('#compose',third);await phone.click('#send');
  await seen(pc,third);await seen(friend,third);await mobileSeen(third);
  if(out)await phone.screenshot({path:path.join(out,'devices-mobile.png'),animations:'disabled'});
  phase='two phones, two desktop profiles';
  const secondPhone=await participant('Телефон Бориса',{mobileWeb});
  await settings(friend);await act(friend,'pairDevice');await scan(friend,secondPhone);
  await secondPhone.click('#pair');await show(friend,'#deviceDigits');
  await secondPhone.locator('#compareCode:not(:empty)').waitFor();
  assert(await secondPhone.textContent('#compareCode')===await el(friend,'#deviceDigits').textContent());
  await act(friend,'approveDevice');
  await secondPhone.locator('#friends button:has-text("Алиса")').click();
  await close(friend);
  const reply='Я уже на связи с телефона.',answer='И я тоже!';
  await secondPhone.fill('#compose',reply);await secondPhone.click('#send');
  await seen(pc,reply);await mobileSeen(reply);
  await pc.fill('#compose','Несохранённый черновик на ПК');
  await phone.fill('#compose',answer);await phone.click('#send');
  await secondPhone.locator('#messages .message').filter({hasText:answer}).waitFor();
  await seen(friend,answer);
  assert.equal(await pc.inputValue('#compose'),'Несохранённый черновик на ПК');
  await pc.fill('#compose','');
  phase='invisible';
  await phone.click('#back');await phone.click('#profile');await phone.click('#statuses [data-presence=invisible]');
  await show(pc,'.my-face .status[data-presence=invisible]');
  await phone.locator('#ownPresence:has-text("Невидимый")').waitFor();
  await friends(friend);
  await el(friend,'.friend-row:has-text("Алиса") .status[data-presence=offline]').waitFor({state:'attached'});
  phase='phone reconnect without scanning';
  await phone.reload();await phone.locator(chat).waitFor();
  await phone.locator('#ownPresence:has-text("Невидимый")').waitFor();
  await phone.click(chat);await mobileSeen(third);
  assert(await phone.evaluate(()=>!window.discoveries.size));
  phase='revoke on PC';
  await settings(pc);await show(pc,'.device-row .device-online');
  await act(pc,'unlinkDevice');await act(pc,'cancelDevice');await show(pc,'.device-row .device-online');
  await act(pc,'unlinkDevice');await act(pc,'confirmUnlink');
  await el(pc,'.device-row').waitFor({state:'detached'});await phone.locator('#revoked').waitFor();
  assert(await phone.locator('#home').isHidden());
  assert.equal(await phone.locator('#friends button,#messages .message').count(),0);
  await phone.reload();await phone.locator('#scan').waitFor();
  await close(pc);await dm(friend);
  const last='Связь с компьютером работает.';
  await send(pc,last);await seen(friend,last);
  assert.deepEqual(errors,[]);
  console.log('Lumo devices OK: isolated discovery, QR, consent, two phones via two PCs, drafts, invisible, reconnect and revocation');
 }catch(e){console.error('Lumo devices failed during '+phase);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,650));process.exitCode=1;});
