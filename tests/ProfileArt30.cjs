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

 try{
  const [pc,phone]=await Promise.all([setup(false,'Мира'),setup(true,'Саша')]);
  pc.setDefaultTimeout(10000);phone.setDefaultTimeout(10000);
  await request(phone,pc);await verify(pc,phone);await confirmFriend(pc);
  await filter(pc);await filter(phone);await q(pc,'.friend-row .status.online').waitFor();
  const owner=()=>q(pc,'#app [data-do=profile][data-val="0"]:visible').click();
  const control=id=>q(pc,'#dialog [data-id="A01.'+id+'"]');
  const commit=async()=>{await control('commit').click();await q(pc,'#dialog[open]').waitFor({state:'hidden'});};
  const open=async()=>{await owner();await modal(pc,'avatarStudio');await control('commit').waitFor();};
  const examples=process.env.STUDIO_EXAMPLES;
  assert(examples,'Specify the design kit GIF folder with STUDIO_EXAMPLES');
  phase='animated composition';
  await open();
  await control('editorPhoto').click();
  await q(pc,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await q(pc,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await q(pc,'#file-hat').setInputFiles(path.join(examples,'CrownLoop.gif'));
  await control('applyFit').waitFor();await control('applyFit').click();await control('rim.laser').click();
  assert.equal(await control('broadcast').getAttribute('aria-pressed'),'false');
  await control('broadcast').click();await commit();
  phase='friend playback';
  const movie=q(phone,'.friend-row .loop30 img');
  await movie.waitFor();
  const check=await movie.evaluate(async img=>{
   await img.decode();
   const c=document.createElement('canvas');c.width=c.height=96;const g=c.getContext('2d');
   const frames=new Set();
   for(let i=0;i<8;i++){g.drawImage(img,i*96,0,96,96,0,0,96,96);frames.add(c.toDataURL());}
   return [img.naturalWidth,img.naturalHeight,frames.size,getComputedStyle(img).animationName,img.src.startsWith('data:image/webp;base64,')];
  });
  assert.deepEqual(check.slice(0,2),[768,96]);assert(check[2]>1);assert.match(check[3],/friendFrames/);assert(check[4]);
  console.log('PASS explicit animated avatar and GIF layer, locally composited frames on Android',check.slice(0,4));
  phase='friend banner';
  await owner();await control('banner').click();
  await q(pc,'.cardEditor30 input[type=file]').setInputFiles(path.join(examples,'Fox.png'));
  await q(pc,'.cardEditor30 .cover30 img').waitFor();await q(pc,'[data-effect-choice=orbit]').click();
  await shot(pc,'BannerWindows');await q(pc,'[data-commit]').click();await close(pc);
  await phone.waitForTimeout(420);
  await act(phone,'profile','.friend-row');
  const art=q(phone,'#dialog .cover30[data-effect=orbit] img');
  await art.waitFor();
  assert.deepEqual(await art.evaluate(async e=>{await e.decode();return [e.naturalWidth,e.naturalHeight]}),[384,128]);
  await shot(phone,'FriendAndroid');await close(phone);
  await phone.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await movie.evaluate(el=>getComputedStyle(el).animationName),'none');
  await phone.emulateMedia({reducedMotion:'no-preference'});
  phase='revoke';
  await open();await control('broadcast').click();await commit();
  await movie.waitFor({state:'detached'});
  await act(phone,'profile','.friend-row');await art.waitFor();
  assert.equal(await q(phone,'#dialog .loop30').count(),0);
  console.log('PASS cropped banner, effect, reduced motion and revocation while retaining banner');
  assert.deepEqual(errors,[]);
 }catch(e){console.error('Phase',phase,e.message.slice(0,380),errors.map(e=>String(e).slice(0,120)));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
