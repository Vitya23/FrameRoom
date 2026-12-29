'use strict';
// Isolated Android + Windows clients. No remote discovery, real devices,
// persistent user profiles or disk downloads. Both links must stay available.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');
const full=process.env.FR_FULL_WEB;
const ui=(p,query)=>p.locator('#frameLumo '+query).first();
const act=(p,command,value='')=>ui(p,'[data-do="'+command+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
async function run(){
 assert(full,'Set FR_FULL_WEB to an isolated StageFull copy');
 const {participant,browser,server,errors}=await openClients();
 async function create(name,phone){
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:phone?full:undefined});
  await p.addInitScript(guest,phone);
  await p.reload();await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.routes);
  await act(p,'navigate','friends');return p;
 }
 const ready=p=>p.waitForFunction(()=>Object.keys(book().contacts).some(id=>routes.online(id)));
 const delivered=(p,selector)=>ui(p,'.history .entry.mine:has('+selector+') :is(.msg-state.delivered,.msg-state.read)').waitFor({timeout:18000});
 async function send(p,r,size,toPhone){
  const name='attachment-'+size+'.bin';
  await act(p,'attach');
  const [picker]=await Promise.all([p.waitForEvent('filechooser'),act(p,'attachFile')]);
  await picker.setFiles({name,mimeType:'application/octet-stream',buffer:Buffer.alloc(size,88)});
  await act(p,'send');
  const attachment='.sent-file:has-text("'+name+'")';
  const row=ui(r,'.history .entry.theirs '+attachment);
  await row.waitFor({timeout:18000});await delivered(p,attachment);
  if(toPhone){
   await row.click();
   await r.waitForFunction(size=>window.writeResult?.size===size&&writeResult.bytes===size,size);
   assert(await r.evaluate(()=>writeResult.ok),'The Android bridge received different bytes');
  }
  await Promise.all([ready(p),ready(r)]);
  console.log('PASS direct attachment',size,toPhone?'Windows → Android':'Android → Windows');
 }
 try{
  const [pc,phone]=await Promise.all([create('Вектор',false),create('Скат',true)]);
  await act(pc,'addfriend');await pc.fill('#newName',await phone.textContent('#codeText'));await act(pc,'saveName');
  await act(phone,'filter','sent');await act(phone,'approveFriend');await confirmFriend(phone);
  for(const p of [pc,phone]){await act(p,'filter','all');await act(p,'dm');await ready(p);}
  await pc.fill('#compose','Перед вложением');await act(pc,'send');
  await ui(phone,'.history .entry.theirs:has-text("Перед вложением")').waitFor();
  await send(pc,phone,22000,true);
  await send(pc,phone,1100000,true);
  await send(phone,pc,8192*129,false);
  await phone.fill('#compose','После вложения');await act(phone,'send');
  await ui(pc,'.history .entry.theirs:has-text("После вложения")').waitFor();
  // Exercise the same transfer path with media encoded by the application.
  // The long variant uses real elapsed time and a synthetic microphone.
  await act(phone,'record');await act(phone,'allowNote');
  await ui(phone,'[data-do=stopNote]:enabled').waitFor();
  const long=process.env.FR_TEST_LONG_VOICE==='1';
  if(!long){await phone.waitForTimeout(1500);await act(phone,'stopNote');}
  await ui(phone,'[data-do=sendNote]').waitFor({timeout:long?195000:8000});
  if(long)assert.equal(await ui(phone,'.audioDraft .voice-time').textContent(),'3:00');
  assert.equal(await ui(pc,'.entry.theirs .note-voice').count(),0);
  await act(phone,'sendNote');await delivered(phone,'.note-voice');
  await ui(pc,'.entry.theirs .voicePlay').click();
  await ui(pc,'.entry.theirs .voicePlay[data-state=Pause]').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS text before and after, direct playback, delivery receipts');
 }finally{await browser.close();server.close();}
}
run().catch(error=>{console.error(error.message.slice(0,360));process.exitCode=1;});
