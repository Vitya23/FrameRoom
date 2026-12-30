'use strict';
// Reopen a legacy portrait from the last shipped UI on a disposable profile.
// Real IndexedDB, WebP decoding, WebRTC delivery and phone rendering.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');
async function run(){
 const {participant,server,browser,errors}=await openClients();
 const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
 const act=(p,action,scope='#app',value='')=>q(p,scope+' [data-do="'+action+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k)=>act(p,k,'#dialog[open]');
 const filter=(p,value='all')=>act(p,'filter','#app',value);
 const friends=async p=>{await listIfNeeded(p);await act(p,'navigate','#app .navlist','friends');await filter(p);};
 const mobile=process.argv.includes('--phone-owner');
 const old=process.env.FR_LEGACY_WEB;
 assert(old&&process.env.STUDIO_EXAMPLES);
 const start=async(phone,name,legacy)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:phone?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(12000);
  if(legacy)await p.route('**/stream/lumo-v3.js*',r=>r.fulfill({path:path.join(old,'stream/lumo-v3.js'),contentType:'application/javascript'}));
  await p.addInitScript(guest,phone);
  await p.addInitScript(()=>{
   const put=IDBObjectStore.prototype.put;
   window.renditions=0;
   IDBObjectStore.prototype.put=function(value,key){
    if(typeof key==='string'&&key.endsWith('/rendition-v2')){
     window.renditions++;
     if(!value?.iv||!value?.data||value?.source)throw Error('unencrypted estimate');
    }
    return put.apply(this,arguments);
   };
  });
  await p.reload();await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  return p;
 };
 try{
  const [owner,viewer]=await Promise.all([start(mobile,'Автор',true),start(!mobile,'Гость',false)]);
  const control=k=>q(owner,'#dialog [data-id="A01.'+k+'"]');
  const edit=async()=>{
   if(mobile){await listIfNeeded(owner);await act(owner,'navigate','#app .navlist','account');await act(owner,'profile','.phProfile');}
   else await q(owner,'#app [data-do=profile][data-val="0"]:visible').click();
   await modal(owner,'avatarStudio');await control('commit').waitFor();
  };
  const save=async()=>{await control('commit').click();await q(owner,'#dialog[open]').waitFor({state:'hidden'});};
  await edit();await control('editorPhoto').click();
  await q(owner,'#file-photo').setInputFiles(path.join(process.env.STUDIO_EXAMPLES,'Fox.gif'));
  await q(owner,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await control('hat.knit').click();await control('trim.snow').click();await save();
  const size=()=>owner.evaluate(()=>{const b=book(),a=b.profileArt;return {photo:b.avatar.length,motion:a.motion.length,frames:createFrameProfiles().motionFrames(a.motion)};});
  const before=await size();assert.equal(before.frames,8);
  await owner.unroute('**/stream/lumo-v3.js*');await owner.reload();
  await q(owner,'.my-face .online').waitFor();
  await owner.waitForFunction(()=>renditions===1,null,{timeout:6000});
  assert.deepEqual(await size(),before,'must not write back or sync the account');
  const own=q(owner,'#app .av[data-fr-self][data-fit="380"]');
  assert(await own.evaluate(e=>{
   const c=e.querySelector('.faceClip').getBoundingClientRect(),r=e.getBoundingClientRect();
   return Math.abs((c.x+c.width/2)-(r.x+r.width/2))<.6&&Math.abs(c.width/r.width-250/380)<.02;
  }));
  await owner.reload();await q(owner,'.my-face .online').waitFor();
  await friends(owner);await friends(viewer);
  await act(viewer,'addfriend');await viewer.fill('#newName',await owner.textContent('#codeText'));await modal(viewer,'saveName');
  await filter(owner,'sent');await act(owner,'approveFriend');await confirmFriend(owner);
  await filter(owner);await filter(viewer);
  const film=q(viewer,'.friend-row .loop30[data-frames="32"]');
  await film.waitFor();const data=await film.locator('img').first().getAttribute('src');
  const after={photo:await viewer.evaluate(()=>Object.values(book().contacts)[0].avatar.length),motion:data.split(',')[1].length,frames:32};
  console.log('Shared WebP lengths and frames',mobile?'Android → Windows':'Windows → Android',before,after);
  assert(after.motion<=before.motion&&after.photo<=before.photo);
  assert.equal(await owner.evaluate(()=>renditions),0,'reuse encrypted rendition');
  await film.evaluate(e=>e.style.transform='translateY(5000px)');
  await q(viewer,'.friend-row .loop30.outOfView30').waitFor({state:'attached'});
  assert.equal(await film.locator('img').evaluate(e=>getComputedStyle(e).animationPlayState),'paused');
  await film.evaluate(e=>e.style.transform='');
  await q(viewer,'.friend-row .loop30.outOfView30').waitFor({state:'detached'});
  assert.equal(await film.locator('img').evaluate(e=>getComputedStyle(e).animationPlayState),'running');
  await edit();await control('broadcast').click();await save();
  await film.waitFor({state:'detached'});assert.equal(await owner.evaluate(()=>book().profileArt.motion),'');
  await owner.reload();await q(owner,'.my-face .online').waitFor();await friends(owner);
  await q(owner,'.friend-row .status.online').waitFor();await owner.waitForTimeout(800);
  assert.equal(await owner.evaluate(()=>renditions),0);
  assert.equal(await q(viewer,'.friend-row .loop30').count(),0,'must not republish private animation');
  assert.deepEqual(errors,[]);
  console.log('PASS legacy upgrade from encrypted source, same account, capped packet, offscreen pause, opt-out persists');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
