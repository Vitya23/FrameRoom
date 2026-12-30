'use strict';
// Real application clients, QR confirmation, PIN and the real Worker routes.
// Native platform callbacks and the Firestore REST transport are local doubles.
const assert=require('node:assert/strict'),path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {openClients}=require('./ClientHarness.cjs');
const {native,shut,chat,pair}=require('./AccountSharedPhoto.cjs');
const {listIfNeeded,settings}=require('./StudioRoutes.cjs');
const ui=(p,selector)=>p.locator('#frameLumo '+selector).first();
const wait=async(f,msg,ms=23000)=>{
 const end=Date.now()+ms;
 while(!await f()){if(Date.now()>end)throw Error(msg);await delay(125);}
};
async function run(){
 const {fixture}=await import('./ProfileStoreFixture.mjs');
 const {ops,card,send,fcm}=fixture();
 const owner=randomBytes(32).toString('hex'),token='mock-token-for-card',name='Профиль проверка';
 const endpoint='https://frameroom.invalid',target=createHash('sha256').update(owner).digest('hex');
 const {participant,browser,server,errors}=await openClients();
 let profile='',phase='start',drop=false,corrupt=false;
 const seen=[],examples=process.env.STUDIO_EXAMPLES;
 try{
  const pc=await participant('ПК'),phone=await participant('Android',{androidWeb:process.env.FR_FULL_WEB});
  for(const p of [pc,phone]){
   p.setDefaultTimeout(18000);
   await p.exposeFunction('deviceRequest',async m=>{
    if(p===phone){
     if(m.op==='capabilities')return {type:'pushCapabilities',profile,endpoint,target:profile?target:''};
     if(m.op==='pushEnable'){profile=m.profile;await send({op:'bind',owner,token,grants:[]});return {ok:true,target};}
     assert.equal(m.profile,profile);
     if(m.op==='pushSync'){
      if(drop)return {ok:false,error:'network'};
      return send({op:'bind',owner,token,grants:m.peers.map(p=>p.grantHash),...m.cardHash&&{cardHash:m.cardHash}});
     }
     if(m.op==='pushPull')return send({op:'pull',owner});
     if(m.op==='pushSeen')return {ok:true};
     if(m.op!=='pushProfile')throw Error('Unexpected operation '+m.op);
     m=m.request;
    }
    assert(!m.owner&&!m.key&&!m.name);
    if(m.op.startsWith('profile')){
     assert(!JSON.stringify(m).includes(name));
     seen.push([p===pc?'pc':'phone',m.op]);
    }
    const result=await send(m);
    if(corrupt&&m.op==='profileGet'&&result.body)
     result.body=(result.body[0]==='A'?'B':'A')+result.body.slice(1);
    return result;
   });
   await p.addInitScript(native,{phone:p===phone,endpoint,channels:false});await p.reload();
   await ui(p,':is(.welcome,.phWelcome,.frWelcome) [data-do=setup]').waitFor();
  }
  await pc.evaluate(async name=>{
   const {profile,random,saveProfile}=createFrameProfiles(),{identity,book}=await profile(name,2,null,true);
   book.contacts[random(16)]={name:'Контакт',state:'friend',face:4};
   await saveProfile(identity,JSON.stringify(book));
  },name);
  await pc.reload();await chat(pc,name);
  const pcUrl=pc.url(),phoneUrl=phone.url();
  const close=async p=>{await p.keyboard.press('Escape');await ui(p,'#dialog[open]').waitFor({state:'hidden'});};
  async function devices(){
   await settings(phone);await ui(phone,'#dialog [data-do=devices]').click();
   await ui(phone,'#cloudProfile30:enabled').waitFor();
   return ui(phone,'#cloudProfile30');
  }
  async function edit(p){
   await listIfNeeded(p);
   if(p===phone)await ui(p,'#app .phNav [data-val=account]').click();
   await ui(p,'#app [data-do=profile][data-val="0"]:visible').click();
  }
  const ctl=(p,id)=>ui(p,'#dialog [data-id="A01.'+id+'"]');
  const stored=()=>card(target)?.body?.stringValue;
  const read=()=>pc.evaluate(async()=>{
   const {book}=await createFrameProfiles().profile();
   return {avatar:book.avatar?.length,motion:book.profileArt?.motion.length,banner:book.profileArt?.banner.length,effect:book.profileArt?.effect};
  });
  phase='paired';
  await pair({pc,phone,name});
  const toggle=await devices();assert(!await toggle.isChecked());assert(!card(target));
  assert.equal(seen.length,0);
  phase='opt in';
  await toggle.check();await wait(()=>stored(),'No initial encrypted card');
  await wait(()=>seen.some(([p,k])=>p==='pc'&&k==='profileHead'),'No direct sharing of new profile capability');
  if(process.env.FR_LUMO_OUT){
   require('node:fs').mkdirSync(process.env.FR_LUMO_OUT,{recursive:true});
   await phone.screenshot({path:path.join(process.env.FR_LUMO_OUT,'profile-sync.png'),animations:'disabled'});
  }
  await close(phone);
  const original=stored();
  await shut(pc);
  phase='edit while PC off';
  await edit(phone);await ui(phone,'#dialog [data-do=avatarStudio]').click();
  await ctl(phone,'editorPhoto').click();await ui(phone,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await ui(phone,'#avatarStatus3').waitFor({state:'hidden'});await ctl(phone,'apply').click();
  await ui(phone,'#file-hat').setInputFiles(path.join(examples,'CrownLoop.gif'));
  await ctl(phone,'applyFit').click();await ctl(phone,'rim.laser').click();
  // New GIFs can already have animation enabled. Keep it on so the test
  // exercises the public animated card and its original size ceiling.
  const publish=ctl(phone,'broadcast');
  if(await publish.getAttribute('aria-pressed')!=='true')await publish.click();
  assert.equal(await publish.getAttribute('aria-pressed'),'true');
  await ctl(phone,'commit').click();
  await ui(phone,'#dialog[open]').waitFor({state:'hidden'});
  await wait(()=>stored()&&stored()!==original,'Avatar upload missing');
  const avatar=stored();
  await edit(phone);await ctl(phone,'banner').click();
  await ui(phone,'.cardEditor30 input[type=file]').setInputFiles(path.join(examples,'Fox.png'));
  await ui(phone,'.cardEditor30 .cover30 img').waitFor();
  await ui(phone,'[data-effect-choice=orbit]').click();await ui(phone,'[data-commit]').click();
  await wait(()=>stored()&&stored()!==avatar,'Banner upload missing');
  const full=stored();
  assert(full.length>24576&&full.length<=65536);
  console.log('Encrypted card characters',full.length);
  assert.deepEqual(Object.keys(card(target)).sort(),['body','permit','revision']);
  assert(!Buffer.from(full,'base64url').toString('utf8').includes(name));
  await shut(phone);
  console.log('PASS opt-in only, encrypted avatar with animated layer and decoration plus banner, one snapshot, no phone online');
  phase='tampered response';
  corrupt=true;await pc.goto(pcUrl);await chat(pc,name);
  await wait(()=>seen.some(([p,k])=>p==='pc'&&k==='profileGet'),'PC has not fetched');
  await delay(650);assert.equal((await read()).effect,undefined);assert(stored()===full);
  phase='receive genuine snapshot';
  corrupt=false;await pc.reload();await chat(pc,name);
  await wait(async()=>(await read()).effect==='orbit','PC did not restore the profile');
  const photo=await read();assert(photo.avatar&&photo.motion&&photo.banner);
  await edit(pc);await ui(pc,'#dialog .cover30[data-effect=orbit] img').waitFor();await ui(pc,'#dialog .loop30 img').waitFor();
  await close(pc);
  console.log('PASS rejects changed ciphertext, restores genuine snapshot on desktop with phone closed');
  phase='reverse';
  await edit(pc);await ctl(pc,'banner').click();
  await ui(pc,'[data-effect-choice=glow]').click();await ui(pc,'[data-commit]').click();
  await wait(()=>stored()!==full,'No desktop upload');
  await shut(pc);
  const n=seen.length;
  await phone.goto(phoneUrl);await phone.locator('#pinOld').waitFor();await delay(450);
  assert.equal(seen.length,n,'Cloud accessed before PIN');
  await phone.fill('#pinOld','839125');await phone.click('#pinSave');await chat(phone,name);
  await wait(()=>seen.slice(n).some(([p,k])=>p==='phone'&&k==='profileGet'),'No phone fetch');
  await delay(550);await edit(phone);await ui(phone,'#dialog .cover30[data-effect=glow] img').waitFor();
  await close(phone);
  console.log('PASS reverse update reaches locked phone only after correct PIN and without desktop');
  phase='revoke';
  const button=await devices();assert(await button.isChecked());
  drop=true;await button.uncheck();await delay(450);
  assert(!await button.isChecked());assert(card(target),'offline disable must wait for server');
  drop=false;await phone.evaluate(()=>dispatchEvent(new Event('online')));
  await wait(()=>!card(target),'No deferred deletion on reconnect');
  assert(!fcm.length&&!ops.includes('send')&&!ops.includes('desktopPut')&&!ops.includes('mediaStart'));
  assert.deepEqual(errors,[]);
  console.log('PASS deferred revocation after temporary network failure, no FCM, chat queue or attachment traffic');
 }catch(e){console.error(phase);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message.slice(0,500),e.stack?.split('\n').filter(x=>x.includes('ProfileFirebase30')).join('\n'));process.exitCode=1;});
