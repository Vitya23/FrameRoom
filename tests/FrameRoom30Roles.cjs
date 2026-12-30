'use strict';
// Temporary local accounts. No server-side changes or access to user data.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');
const output=process.env.FR_LUMO_OUT;
async function run(){
 assert(process.env.FR_FULL_WEB&&process.env.FR_TEST_INTERNET!=='1');
 const {participant,server,browser,errors,profiles}=await openClients();
 const find=(p,s)=>p.locator('#frameLumo '+s).first();
 const act=(p,key,scope='',value='')=>find(p,(scope?scope+' ':'')+'[data-do="'+key+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k)=>act(p,k,'#dialog[open]');
 const nav=(p,v)=>act(p,'navigate','.navlist',v);
 async function snap(p,id){
  if(!output)return;
  await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
  fs.mkdirSync(output,{recursive:true});
  await p.screenshot({animations:'disabled',path:path.join(output,id+'.png'),mask:[p.locator('#frameLumo .my-code,#frameLumo #deviceToken,#frameLumo #deviceQr')]});
 }
 const create=async(name,mobile=false)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(13000);await p.addInitScript(guest,mobile);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await find(p,'.my-face .online').waitFor();
  await nav(p,'friends');return p;
 };
 try{
  const owner=await create('Владелец группы'),pc=await create('Первый участник'),phone=await create('Второй участник',true);
  const removed=await create('Третий участник');
  for(const p of [pc,phone,removed]){
   await act(p,'addfriend');await p.fill('#newName',await owner.textContent('#codeText'));await modal(p,'saveName');
   await act(owner,'filter','','sent');await act(owner,'approveFriend');await confirmFriend(owner);
   await act(p,'filter','','all');await find(p,'.friend-row .status.online').waitFor();
  }
  await nav(owner,'channels');await act(owner,'newgroup');await owner.fill('#newName','По вечерам');await modal(owner,'saveName');
  await find(owner,'#compose').waitFor();
  await act(owner,'more','.chatHead');await act(owner,'addMembers','#popup');
  const rows=owner.locator('#frameLumo #dialog [data-do=select]');
  await rows.nth(2).click();await rows.nth(1).click();await rows.first().click();await modal(owner,'saveMembers');
  for(const p of [pc,phone,removed]){
   await nav(p,'channels');await act(p,'room','.group-indent');await find(p,'#compose').waitFor();
  }
  await act(pc,'groupMenu30');await find(pc,'#dialog [data-id="G06.group"]').waitFor();
  assert.equal(await find(pc,'#dialog [data-id="G01.exclude"],#dialog [data-id="G01.save"]').count(),0);
  await snap(pc,'W037');await pc.keyboard.press('Escape');
  await owner.fill('#compose','Проверка доставки');await act(owner,'send','.composer');
  for(const p of [pc,phone]){
   await find(p,'.history article').waitFor();await p.fill('#compose','Черновик');
   assert(!await find(p,'[data-network-hint]').isVisible());
  }
  await find(removed,'.history article').waitFor();
  await act(owner,'delivery30','.history .mine');
  for(const name of ['Первый участник','Второй участник','Третий участник']){
   await find(owner,'[data-recipients] .row:has-text("'+name+'") :is(small:has-text("Доставлено"),small:has-text("Прочитано"))').waitFor();
  }
  await owner.keyboard.press('Escape');
  console.log('PASS group delivery details for three individual recipients including Android');
  await act(owner,'groupMenu30');
  await find(owner,'#dialog .row:has-text("Третий участник") [data-id="G01.exclude"]').click();
  await find(owner,'#dialog [data-id="G01.confirm"]').click();
  await find(removed,'.chat-readonly').waitFor();
  await find(removed,'[data-network-hint]:has-text("Нет доступа")').waitFor();
  assert.equal(await find(removed,'#compose').count(),0);
  await snap(removed,'W038');
  console.log('PASS W038. Removed member retains earlier local messages and loses the editor');
  // Stop the source of discovery and all of its live local connections.
  for(const [k,p] of profiles)if(p===owner)profiles.delete(k);
  await owner.close();
  for(const p of [pc,phone]){
   assert.equal(await p.inputValue('#compose'),'Черновик');
   assert(!await find(p,'[data-network-hint]:has-text("Владелец вне сети")').isVisible());
  }
  await pc.fill('#compose','Без создателя группы');await act(pc,'send','.composer');
  await find(phone,'.history article:has-text("Без создателя группы")').waitFor({timeout:30000});
  await find(phone,'[data-network-hint]').waitFor({state:'hidden'});
  assert.equal(await phone.inputValue('#compose'),'Черновик');
  await snap(phone,'A029');
  await pc.fill('#compose','Новый черновик');
  for(const [k,p] of profiles)if(p===phone)profiles.delete(k);
  await phone.close();
  await find(pc,'[data-network-hint]:has-text("Участники не в сети")').waitFor({timeout:30000});
  assert.equal(await pc.inputValue('#compose'),'Новый черновик');
  await snap(pc,'W116');
  assert.deepEqual(errors,[]);
  console.log('PASS W037 W116 A029. Owner offline, peer delivery, last member disconnect and drafts intact');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,680));process.exitCode=1;});
