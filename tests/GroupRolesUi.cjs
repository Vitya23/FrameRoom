'use strict';
// Offline accounts, private browser storage, synthetic native ports.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');
const output=process.env.FR_LUMO_OUT;
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const click=(p,s)=>q(p,s).click();
const act=(p,key)=>click(p,'[data-do="'+key+'"]:visible');
const nav=(p,tab)=>click(p,'.navlist [data-do=navigate][data-val='+tab+']:visible');
const role=(p,key)=>click(p,'#dialog [data-role-action='+key+']:visible');
const flag=(p,key)=>q(p,'#dialog [data-grant='+key+']');
async function snap(p,label){
 const sheet=q(p,'#dialog[open]');
 await sheet.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))));
 await p.evaluate(()=>document.fonts.ready);
 assert(await sheet.evaluate(el=>[el,...el.querySelectorAll('.sheet-content,.roleList30,.roleArea30,.sheet-foot')].every(b=>{
  if(!b.getClientRects().length)return true;
  const r=b.getBoundingClientRect();
  return r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&b.scrollWidth<=b.clientWidth+1;
 })),label+' fits screen');
 if(!output)return;
 fs.mkdirSync(output,{recursive:true});
 await p.screenshot({animations:'disabled',path:path.join(output,'roles-'+label+'.png'),mask:[p.locator('#frameLumo .my-code,#frameLumo #deviceToken,#frameLumo #deviceQr')]});
}
async function checkMember(p,host){
 await nav(p,'channels');
 await q(p,'.group-head [data-do=newCategory]').waitFor({timeout:25000});
 await act(p,'groupMenu30');
 assert.equal(await p.locator('#frameLumo #dialog [data-id="G01.rename"],#frameLumo #dialog [data-exclude]').count(),0);
 await click(p,'#dialog [data-id="G07.open"]');
 await click(p,'#dialog [data-role-id]:has-text("Организатор")');
 assert.equal(await p.locator('#frameLumo #dialog [data-role-action=create]').count(),0);
 assert(await flag(p,'channels').isDisabled());
 assert.equal(await flag(p,'channels').getAttribute('aria-checked'),'true');
 await snap(p,'member-rights');await act(p,'close');
 await click(p,'.group-indent [data-do=room]');
 await q(p,'#compose').fill('Проверка роли в чате');await act(p,'send');
 await q(host,'.history .author30 .roleBadge30:has-text("Организатор")').waitFor({state:'attached',timeout:25000});
 await listIfNeeded(p);
}
async function verify(p,phone,peer){
 const label=phone?'android':'desktop';
 await listIfNeeded(p);await nav(p,'channels');await act(p,'newgroup');
 await p.fill('#newName',phone?'Клуб на телефоне':'Вечерняя смена');
 await click(p,'#dialog [data-person]');await act(p,'saveName');await q(p,'#compose').waitFor();
 await listIfNeeded(p);
 await act(p,'groupMenu30');await snap(p,label+'-group');
 await click(p,'[data-id="G07.open"]');
 await role(p,'create');
 await q(p,'#roleName30').fill('Владелец');await role(p,'save');
 await q(p,'.roleFeedback30:has-text("название уже занято")').waitFor();
 await q(p,'#roleName30').fill('Модератор');
 await q(p,'#roleHex30').fill('#123');await role(p,'save');
 await q(p,'.roleFeedback30:has-text("#AABBCC")').waitFor();
 await click(p,'[data-tint="#35be97"]');
 await flag(p,'channels').click();await flag(p,'remove').click();
 await role(p,'save');
 await q(p,'.roleFeedback30:has-text("Роль сохранена")').waitFor();
 await snap(p,label+'-edit');
 assert.equal(await flag(p,'remove').getAttribute('aria-checked'),'true');
 await flag(p,'remove').scrollIntoViewIfNeeded();await snap(p,label+'-rights');
 await q(p,'#roleName30').fill('Организатор');await role(p,'save');
 await q(p,'.rolePreview30:has-text("Организатор")').waitFor();
 await role(p,'people');
 const selected=q(p,'select[data-assign]');
 await selected.selectOption({label:'Организатор'});
 await q(p,'.roleFeedback30:has-text("Роль назначена")').waitFor();
 await snap(p,label+'-people');
 assert.equal(await selected.evaluate(el=>el.selectedOptions[0].textContent),'Организатор');
 if(peer)await checkMember(peer,p);
 if(phone){
  await role(p,'back');await snap(p,label+'-list');
  await p.setViewportSize({width:320,height:630});await click(p,'[data-role-id]:has-text("Организатор")');
  await snap(p,label+'-narrow');
 }else await role(p,'edit');
 await role(p,'delete');await snap(p,label+'-delete');
 await role(p,'confirm');await q(p,'.roleFeedback30:has-text("Роль удалена")').waitFor();
 assert.equal(await p.locator('#frameLumo #dialog [data-role-id]').count(),1);
 if(phone)await click(p,'#dialog [data-role-id=member]');
 assert.equal(await p.locator('#frameLumo #dialog [data-role-action=delete]').count(),0);
 await role(p,'people');assert.equal(await selected.inputValue(),'member');
 await act(p,'close');
 if(peer)await q(peer,'.group-head [data-do=newCategory]').waitFor({state:'hidden',timeout:25000});
}
async function main(){
 assert(process.env.FR_FULL_WEB&&process.env.FR_TEST_INTERNET!=='1');
 const {participant,browser,server,errors}=await openClients();
 const create=async(name,phone=false)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:phone?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(12000);await p.addInitScript(guest,phone);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await q(p,'.my-face .online').waitFor();await nav(p,'friends');return p;
 };
 try{
  const [desk,phone]=await Promise.all([create('Виктор'),create('Андрей',true)]);
  await act(phone,'addfriend');await phone.fill('#newName',await desk.textContent('#codeText'));await act(phone,'saveName');
  await click(desk,'[data-do=filter][data-val=sent]');await act(desk,'approveFriend');await confirmFriend(desk);
  for(const p of [phone,desk]){await click(p,'[data-do=filter][data-val=all]');await q(p,'.friend-row .status.online').waitFor();}
  await verify(desk,false,phone);await verify(phone,true);
  assert.deepEqual(errors,[]);
  console.log('PASS role creation, colour, rights, rename, assignment, read-only member access, chat badge and safe removal on desktop and Android including 320px');
 }finally{await browser.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
