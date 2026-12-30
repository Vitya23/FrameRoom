'use strict';
// A temporary group never creates a chat or exposes the previous conversation.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
async function test(){
 const {participant,server,browser,errors}=await openClients();
 const output=process.env.FR_LUMO_OUT;
 const q=(p,s)=>p.locator('#frameLumo '+s).first();
 const act=(p,key,scope='',value='')=>q(p,(scope?scope+' ':'')+'[data-do="'+key+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k,v)=>act(p,k,'#dialog[open]',v);
 const nav=(p,v)=>act(p,'navigate','.navlist',v);
 const snap=async(p,k)=>{
  if(!output)return;
  fs.mkdirSync(output,{recursive:true});
  await p.evaluate(()=>document.fonts.ready);
  await p.screenshot({path:path.join(output,k+'.png'),animations:'disabled',
   mask:[p.locator('#frameLumo .my-code,#frameLumo [data-call-code],#frameLumo [data-pair-code]')]});
 };
 const setup=async(name,mobile=false)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(16000);await p.addInitScript(guest,mobile);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  await nav(p,'friends');return p;
 };
 let step='profiles';
 try{
  assert(process.env.FR_FULL_WEB);
  const a=await setup('Собеседник'),b=await setup('Второй участник',true),c=await setup('Третий участник');
  step='friends';
  for(const p of [b,c]){
   await act(p,'addfriend');await p.fill('#newName',await a.textContent('#codeText'));await modal(p,'saveName');
   await act(a,'filter','','sent');await act(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
   for(const client of [a,p]){await act(client,'filter','','all');await q(client,'.friend-row .status.online').waitFor();}
  }
  step='new call';
  await nav(a,'calls');await act(a,'newCall');await modal(a,'oneTimeCall');
  assert(await q(a,'#submit').isDisabled());
  await modal(a,'voicePick');await modal(a,'close');await act(a,'newCall');await modal(a,'oneTimeCall');
  assert(await q(a,'#submit').isDisabled());
  const list=a.locator('#frameLumo #dialog [data-do=voicePick]');
  await list.nth(1).waitFor();await list.nth(0).click();await list.nth(1).click();await modal(a,'addToVoice');
  step='connect two';await act(b,'accept');
  // Android shows guest and IP disclosure before admitting a group caller.
  await q(b,'#dialog .before-call .notice').waitFor();await modal(b,'accept');
  const ready=async n=>a.waitForFunction(n=>{
   const root=document.querySelector('#frameLumo').shadowRoot;
   const btn=root.querySelector('[data-do=voicePrivacy][data-privacy=secure]');
   return btn&&[...fixture.pcs].filter(pc=>pc.connectionState==='connected'&&pc.getReceivers().some(t=>t.track.kind==='audio')).length>=n;
  },n);
  await ready(1);
  const open=async()=>{await act(a,'voicePrivacy');await q(a,'#dialog [data-comparison]:visible').waitFor();};
  await open();await modal(a,'verify30');await open();await q(a,'[data-comparison=checked]').waitFor();
  step='third person joins';await act(c,'accept');await ready(2);
  await q(a,'[data-comparison=ready]').waitFor();
  await q(a,'[data-privacy-peer]:nth-child(2)').waitFor();await snap(a,'W124');
  assert.equal(await a.locator('#frameLumo [data-do=toggleChat]:visible').count(),0);
  await modal(a,'mismatch30');await q(a,'[data-comparison=warning]').waitFor();await snap(a,'W125');
  await modal(a,'mismatchLeave30');await modal(a,'close');
  await ready(2);
  step='finish';await act(a,'leave');await modal(a,'mediaHang');await q(a,'[data-zone=V01]').waitFor();
  assert.equal(await a.locator('#frameLumo [data-call-code]').count(),0);
  await nav(a,'chats');
  assert.equal(await a.locator('#frameLumo [data-do=room][data-val^=adhoc]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS single-use group, cancel, roster change, comparison, mismatch, leave and no transient chat');
 }catch(e){console.error('FAIL',step,e.message.slice(0,390),errors.slice(0,2));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
test().catch(e=>{console.error(e.message);process.exitCode=1;});
