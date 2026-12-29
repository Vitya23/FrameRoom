'use strict';
// Four isolated profiles, in-memory discovery and synthetic files. No account
// tokens, chat logs, real devices or system calls leave the test fixture.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');
const out=process.env.FR_LUMO_OUT;
async function run(){
 const {participant,server,browser,errors}=await openClients();
 const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
 const act=(p,action,scope='#app',value='')=>q(p,scope+' [data-do="'+action+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k)=>act(p,k,'#dialog[open]');
 const close=async p=>{await p.keyboard.press('Escape');await q(p,'#dialog[open]').waitFor({state:'hidden'});};
 const filter=(p,value='all')=>act(p,'filter','#app',value);
 const friends=async p=>{await listIfNeeded(p);await act(p,'navigate','#app .navlist','friends');await filter(p);};
 const row=name=>'.friend-row:has-text("'+name+'")';
 const shot=async(p,k)=>{
  if(!out)return;
  fs.mkdirSync(out,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(210);
  await p.screenshot({path:path.join(out,k+'.png'),animations:'disabled'});
 };
 let phase='setup';
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(36000);await p.addInitScript(guest,mobile);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  await friends(p);return p;
 };
 const request=async(p,to)=>{
  await act(p,'addfriend');await p.fill('#newName',await to.textContent('#codeText'));await modal(p,'saveName');
 };
 const verify=async(p,sender)=>{
  await filter(p,'sent');await act(p,'approveFriend');
  const code=(await sender.textContent('#codeText')).replace(/[\s-]/g,'').slice(-8).toUpperCase();
  assert((await q(p,'#dialog .verifyFriend30').innerText()).includes(code),'Wrong code suffix');
 };
 const message=async(a,b,text)=>{
  await a.fill('#compose',text);await act(a,'send','.composer');
  await q(b,'.history article:has-text("'+text+'")').waitFor();
 };
 try{
  const [pc,phone]=await Promise.all([setup(false,'Участник один'),setup(true,'Участник два')]);
  phase='self code';
  await act(pc,'addfriend');await pc.fill('#newName',await pc.textContent('#codeText'));
  await q(pc,'#validation:not(:empty)').waitFor();assert(await q(pc,'#dialog #submit').isDisabled());await shot(pc,'W194');await close(pc);
  phase='request cancellation';
  await request(phone,pc);await verify(pc,phone);await shot(pc,'W080');await close(pc);await verify(pc,phone);
  await act(phone,'rejectFriend');await q(pc,'.request30.pending30').waitFor({state:'detached'});
  if(await q(pc,'#dialog [data-id="F02.confirm"]').isVisible())await q(pc,'#dialog [data-id="F02.confirm"]').click();
  await filter(pc);assert.equal(await q(pc,row('Участник два')).count(),0);
  await request(phone,pc);await verify(pc,phone);await confirmFriend(pc);
  await filter(pc);await filter(phone);await q(pc,'.friend-row .status.online').waitFor();
  await q(pc,'#app .my-face:visible').click({button:'right'});await q(pc,'#popup .presence-picker').waitFor();await shot(pc,'W077');await pc.keyboard.press('Escape');
  await act(pc,'profile','.friend-row');await shot(pc,'W078');await modal(pc,'dm');await act(phone,'dm','.friend-row');
  await message(pc,phone,'Сообщение до принятия другой заявки');
  console.log('PASS code suffix, cancel, revoked request cannot be accepted, first friendship');
  phase='C09';
  const drag=async p=>q(p,'.conversation').evaluate(node=>{
   const d=new DataTransfer();d.items.add(new File(['local'],'Файл для проверки.txt',{type:'text/plain'}));
   for(const type of ['dragenter','dragover','drop'])node.dispatchEvent(new DragEvent(type,{dataTransfer:d,bubbles:true,cancelable:true}));
  });
  const dropOption=async expected=>{
   await act(pc,'settings');await modal(pc,'appearance3');
   const option=q(pc,'#dialog [data-id="C09.enable"]');assert.equal(await option.getAttribute('aria-checked'),String(expected));
   await option.click();assert.equal(await option.getAttribute('aria-checked'),String(!expected));await close(pc);
  };
  await dropOption(true);await drag(pc);assert.equal(await q(pc,'.composer .reply-preview').count(),0);
  await dropOption(false);await drag(pc);await q(pc,'.composer .reply-preview').waitFor();
  assert.equal(await q(phone,'.history .sent-file').count(),0);await act(pc,'removeFile');
  console.log('PASS C09 disabled suppresses drop and enabled creates an unsent draft');
  phase='second friend';
  const [third,other]=await Promise.all([setup(false,'Участник три'),setup(false,'Участник четыре')]);
  await friends(pc);await friends(phone);await request(phone,other);
  await request(third,phone);await request(third,pc);
  await act(phone,'navigate','#app .navlist','account');await act(phone,'appearance3');await q(phone,'#dialog [data-id="W06.theme.0"]').click();await close(phone);
  await friends(phone);await filter(phone,'sent');await q(phone,'.pending30').waitFor();await shot(phone,'A140');
  for(const p of [pc,phone]){
   phase='second friend '+(p===pc?'pc':'phone');await verify(p,third);await confirmFriend(p);await filter(p);await q(p,row('Участник три')).waitFor();
   assert.equal(await p.locator('#frameLumo #friendList .friend-row').count(),2);
   const previous=p===pc?'Участник два':'Участник один';await act(p,'dm',row(previous));
   await q(p,'.history article:has-text("Сообщение до принятия другой заявки")').waitFor();
   assert.equal(await q(p,'.history .sent-file').count(),0);
   await friends(p);
  }
  console.log('PASS F02-3 both platforms preserve the existing friend and history');
  phase='block';
  for(const p of [pc,phone]){
   phase='block '+(p===pc?'pc':'phone');
   const previous=p===pc?'Участник два':'Участник один';
   await act(p,'profile',row('Участник три'));await modal(p,'removeFriend');await p.click('#confirmYes');
   await q(p,row('Участник три')).waitFor({state:'detached'});
   await act(p,'profile',row(previous));await modal(p,'share');
   if(p===phone)await q(p,'#dialog #mediaRecipients').selectOption('friends');else await modal(p,'recipients');
   await q(p,'#results:has-text("'+previous+'")').waitFor();
   assert(!((await q(p,'#results').innerText()).includes('Участник три')));
   await modal(p,'backshare');await close(p);await friends(p);
   assert.equal(await q(p,'#dialog[open] [data-do=accept]').count(),0);
  }
  await friends(third);await third.waitForTimeout(450);
  assert.equal(await third.locator('#frameLumo #friendList [data-do=dial]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS F02 and F02-2 removed contacts lose the call action and are absent from viewer choices');
 }catch(e){console.error('Phase',phase,e.message.slice(0,380),errors.map(e=>String(e).slice(0,120)));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
