'use strict';
// An authorized pair. No always-on client, profile server or notification delivery.
const assert=require('node:assert/strict'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {start,seed,install,signed,message}=require('./AccountReplacement.cjs');
const {listIfNeeded}=require('./StudioRoutes.cjs');
const ui=(p,sel)=>p.locator('#frameLumo '+sel).first();
const stop=p=>Promise.all([p.waitForURL('about:blank'),p.evaluate(()=>location.replace('about:blank'))]);
const read=p=>p.evaluate(async()=>{
 const {book}=await createFrameProfiles().profile();
 const a=book.profileArt;
 return JSON.stringify({avatar:book.avatar,art:a&&{motion:a.motion,ms:a.ms,banner:a.banner,effect:a.effect},v:book.accountVersions?.profile});
});
async function ready(p,effect='orbit'){
 const until=Date.now()+30000;
 do{
  const a=JSON.parse(await read(p)).art;
  if(a?.motion&&a.banner&&a.effect===effect)return;
  await p.waitForTimeout(250);
 }while(Date.now()<until);
 throw Error('Timed out waiting for the saved profile on '+effect);
}
async function run(){
 const examples=process.env.STUDIO_EXAMPLES;
 assert(examples&&process.env.FR_FULL_WEB);
 const {participant,browser,server,errors}=await openClients(true,false);
 let phase='pair';
 try{
  const pc=await participant('ПК'),phone=await participant('Телефон',{androidWeb:process.env.FR_FULL_WEB});
  await Promise.all([start(pc,false),start(phone,true)]);
  await seed(pc);await install(pc,phone,true,false);
  await message(pc,phone,'До отключения');
  const pcUrl=pc.url(),phoneUrl=phone.url();
  await stop(pc);
  phase='edit offline avatar';
  await listIfNeeded(phone);await ui(phone,'#app .phNav [data-val=account]').click();
  const owner=()=>ui(phone,'#app [data-do=profile][data-val="0"]:visible').click();
  const field=id=>ui(phone,'#dialog [data-id="A01.'+id+'"]');
  await owner();await ui(phone,'#dialog [data-do=avatarStudio]').click();
  await field('editorPhoto').click();await ui(phone,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await ui(phone,'#avatarStatus3').waitFor({state:'hidden'});await field('apply').click();
  assert.equal(await field('broadcast').getAttribute('aria-pressed'),'true','A new GIF starts with animation enabled');
  await ui(phone,'#dialog .friendMessage .loop30 img').waitFor();
  await field('commit').click();
  await ui(phone,'#dialog[open]').waitFor({state:'hidden'});
  phase='save offline banner';
  await owner();await field('banner').click();
  await ui(phone,'.cardEditor30 input[type=file]').setInputFiles(path.join(examples,'Fox.png'));
  await ui(phone,'.cardEditor30 .cover30 img').waitFor();await ui(phone,'[data-effect-choice=orbit]').click();
  await ui(phone,'[data-commit]').click();
  await ready(phone);
  const expected=await read(phone);
  assert(JSON.parse(expected).v>0);
  await stop(phone);
  phase='restart PC alone';
  await pc.goto(pcUrl);await signed(pc).waitFor();
  assert(!JSON.parse(await read(pc)).art,'PC should have the previous profile while the phone is offline');
  phase='restart phone and sync';
  await phone.goto(phoneUrl);await signed(phone).waitFor();
  await ready(pc);
  for(const client of [pc,phone]){
   const after=JSON.parse(await read(client)),saved=JSON.parse(expected);
   for(const key of ['avatar','art','v'])assert(JSON.stringify(after[key])===JSON.stringify(saved[key]),(client===pc?'PC ':'phone ')+'mismatch on '+key);
  }
  await ui(pc,'#app [data-do=profile][data-val="0"]:visible').click();
  await ui(pc,'#dialog .cover30[data-effect=orbit] img').waitFor();
  await ui(pc,'#dialog .loop30 img').waitFor();
  await pc.keyboard.press('Escape');
  console.log('PASS separate cold starts, automatic phone to PC sync, matching avatar frames, banner, effect and version');
  phase='reverse sync';
  await stop(phone);
  await ui(pc,'#app [data-do=profile][data-val="0"]:visible').click();
  await ui(pc,'#dialog [data-id="A01.banner"]').click();
  await ui(pc,'[data-effect-choice=glow]').click();await ui(pc,'[data-commit]').click();
  const changed=p=>ready(p,'glow');
  await changed(pc);await phone.goto(phoneUrl);await signed(phone).waitFor();await changed(phone);
  assert((await read(pc))===(await read(phone)),'Reverse update failed');
  assert(JSON.parse(await read(phone)).art.motion===JSON.parse(expected).art.motion);
  await message(phone,pc,'После подключения');
  assert.deepEqual(errors,[]);
  console.log('PASS reverse sync from PC, animation preserved and chat works after reconnect');
 }catch(e){console.error(phase);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message.slice(0,650),e.stack?.split('\n').filter(x=>x.includes('Offline30')).join('\n'));process.exitCode=1;});
