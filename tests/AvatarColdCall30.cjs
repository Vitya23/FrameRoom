'use strict';
// Real friend link and Opus on isolated Windows / Android web clients.
// Only visibility, initial portrait timeouts and frame backpressure are synthetic.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
const {open,act,modal,click,ui,show,dock}=require('./VoiceContinuity.cjs');
const {received}=require('./AndroidFull.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');

function probe(sender){
 const test=window.cold={gets:0,hidden:0,cancels:0,changed:false};
 if(!sender){
  const delay=window.setTimeout;
  let misses=0;
  window.setTimeout=function(fn,ms,...args){
   if(ms===10000&&misses<3&&typeof fn==='function'&&/\bmiss\(job,\s*true\)/.test(fn.toString())){
    ms=400;misses++;
   }
   return delay.call(window,fn,ms,...args);
  };
 }
 addEventListener('DOMContentLoaded',()=>{
  const create=window.createFrameLumo;
  window.createFrameLumo=api=>{
   const port=window.hdPort=api.avatars.direct;
   if(!sender)return create(api);
   test.unwatch?.();
   test.unwatch=port.subscribe((id,type,m,session)=>{
    if(type==='close'&&session===test.first)test.changed=true;
    if(type!=='message')return;
    if(m.op==='get'){
     test.first??=session;
     if(session!==test.first)test.changed=true;
     test.gets++;
     if(document.hidden)test.hidden++;
    }
    if(m.op==='cancel')test.cancels++;
   });
   // Let the normal sender retry while we inspect the pre-HD call tile.
   const direct={...port,send:(id,m,s)=>m.op==='frame'&&!test.release?false:port.send(id,m,s)};
   api.avatars=Object.assign(Object.create(api.avatars),{direct});
   return create(api);
  };
 });
}
function watchTile(){
 const root=document.getElementById('frameLumo').shadowRoot;
 const shown=el=>!!el&&!!el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&getComputedStyle(el).opacity!=='0';
 function sample(){
  const strip=root.querySelector(':is(.phVideo,.peerBody) .loop30[data-portrait]');
  if(shown(strip)){
   const still=strip.querySelector('.portraitStill30'),hd=strip.querySelector('.portraitHD30');
   if([...strip.querySelectorAll('img:not(.portraitStill30),.portraitDetail30')].some(shown))cold.pixelated=true;
   if(shown(still)&&still.naturalWidth===128&&still.naturalHeight===128&&!shown(hd))cold.sawStill=true;
   if(shown(hd)&&hd.width>=256&&!shown(still)){cold.loaded=true;return;}
  }
  requestAnimationFrame(sample);
 }
 sample();
}
async function run(){
 assert(process.env.FR_FULL_WEB&&process.env.STUDIO_EXAMPLES&&process.env.FR_TEST_INTERNET!=='1');
 const {participant,browser,server,errors}=await openClients();
 try{
  const pc=await participant('PC',{hybrid:true,friends:true});
  const phone=await participant('Phone',{hybrid:true,friends:true,androidWeb:process.env.FR_FULL_WEB});
  const reverse=process.argv.includes('--phone-owner');
  const sender=reverse?phone:pc,viewer=reverse?pc:phone;
  await Promise.all([sender.addInitScript(probe,true),viewer.addInitScript(probe,false)]);
  await Promise.all([open(pc,'Мира',false),open(phone,'Саша',true)]);
  // Keep the receiving friend in the small friends list until the actual call.
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await click(pc,'[data-val=sent]');await act(pc,'approveFriend');await confirmFriend(pc);
  for(const p of [phone,pc]){
   await click(p,'[data-val=all]');await show(p,'.friend-row .status.online');
   await p.waitForFunction(()=>hdPort.peers().length===1);
  }
  const control=id=>ui(sender,'#dialog [data-id="A01.'+id+'"]');
  if(reverse){
   await click(sender,'.navlist [data-val=account]');await act(sender,'profile','.phProfile ');await control('avatar').click();
  }else{
   await click(sender,'#app [data-do=profile][data-val="0"]:visible');await modal(sender,'avatarStudio');
  }
  await control('commit').waitFor();await control('editorPhoto').click();
  await ui(sender,'#file-photo').setInputFiles(path.join(process.env.STUDIO_EXAMPLES,'Fox.gif'));
  await ui(sender,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  if(reverse){await control('hat.knit').click();await control('trim.snow').click();}
  await control('rim.stars').click();await show(sender,'#dialog .friendMessage .loop30 img');
  await sender.evaluate(()=>{
   Object.defineProperty(document,'hidden',{configurable:true,value:true});
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await control('commit').click();await ui(sender,'#dialog[open]').waitFor({state:'hidden'});
  await show(viewer,'.friend-row .loop30[data-portrait]');
  await sender.waitForFunction(()=>cold.cancels>=3,null,{timeout:50000});
  assert.deepEqual(await sender.evaluate(()=>[cold.gets,cold.hidden,cold.changed]),[3,3,false]);
  assert.equal(await ui(viewer,'.friend-row .portraitHD30').count(),0);
  await sender.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  if(reverse){await click(sender,'.navlist [data-val=friends]');await click(sender,'[data-val=all]');}
  await click(sender,'.friend-row [data-do=dm]');await viewer.evaluate(watchTile);
  await act(sender,'join','.topbar ');await modal(viewer,'accept');
  const shot=async name=>{
   if(!process.env.FR_LUMO_OUT)return;
   fs.mkdirSync(process.env.FR_LUMO_OUT,{recursive:true});
   // The ringing tile is replaced by the live media tile on admission.
   await viewer.waitForTimeout(650);
   const clip=await ui(viewer,':is(.phVideo,.peerBody):has(.loop30[data-portrait])').boundingBox();
   assert(clip);
   await viewer.screenshot({clip,path:path.join(process.env.FR_LUMO_OUT,(reverse?'windows-':'android-')+name+'.png')});
  };
  if(process.argv.includes('--baseline')){
   await sender.evaluate(()=>{cold.release=true;});
   await Promise.all([sender,viewer].map(p=>received(p,1,0)));
   await viewer.waitForTimeout(3500);
   const result=await ui(viewer,':is(.phVideo,.peerBody) .loop30').evaluate(el=>({
    side:el.querySelector('img').naturalHeight,display:el.clientWidth,hd:!!el.querySelector('.portraitHD30'),
    stretched:!!cold.pixelated
   }));
   assert(!result.hd&&result.stretched&&result.side<result.display);
   assert.equal(await sender.evaluate(()=>cold.gets),3);
   await shot('before');
   console.log('Reproduced stale call tile on release',result);
   return;
  }
  await viewer.waitForFunction(()=>cold.sawStill,null,{timeout:7000});
  await shot('waiting');
  const sid=await viewer.evaluate(()=>voice.scope().sid);
  assert(sid);await sender.evaluate(()=>{cold.release=true;});
  await Promise.all([sender,viewer].map(p=>received(p,1,0)));
  await viewer.waitForFunction(()=>cold.loaded);
  assert.equal(await viewer.evaluate(()=>voice.scope().sid),sid);
  assert.equal(await viewer.evaluate(()=>!!cold.pixelated),false,'Visible low-resolution animation in call tile');
  const result=await ui(viewer,':is(.phVideo,.peerBody) .loop30 .portraitHD30').evaluate(async el=>{
   const frames=new Set();
   for(let i=0;i<15;i++){
    frames.add(el.toDataURL());
    await new Promise(resolve=>setTimeout(resolve,70));
   }
   return {side:el.width,distinct:frames.size,corner:el.getContext('2d').getImageData(0,0,1,1).data[3]};
  });
  assert(result.side>=256&&result.distinct>=3&&result.corner===0,JSON.stringify(result));
  await shot('after');
  assert.deepEqual(await sender.evaluate(()=>[cold.gets,cold.hidden,cold.cancels,cold.changed,
   hdPort.session(hdPort.peers()[0])===cold.first]),[4,3,3,false,true]);
  await dock(sender,'leave');assert.deepEqual(errors,[]);
  console.log('PASS',reverse?'Android → Windows':'Windows → Android','3 hidden misses, poster → decorated HD on same link',result);
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
