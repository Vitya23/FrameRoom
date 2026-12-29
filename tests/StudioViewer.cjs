'use strict';
// Local end-to-end test: separate storage, real RTC, synthetic devices only.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const run=async()=>{
 const {browser,server,participant,errors}=await openClients();
 let step='';
 const sel=(action,val)=>'[data-do="'+action+'"]'+(val==null?'':'[data-val="'+val+'"]');
 const action=async(p,name,val,base='')=>{
  await p.locator('#frameLumo '+base+sel(name,val)+':visible').first().click();
 };
 const modal=(p,name,val)=>action(p,name,val,'#dialog[open] ');
 const visible=(p,q)=>p.locator('#frameLumo '+q).first().waitFor();
 const nav=(p,name)=>action(p,'navigate',name,'.navlist ');
 async function create(name){
  const p=await participant(name);p.setDefaultTimeout(23000);
  await action(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await modal(p,'avatar',({Alpha:3,Bravo:1,Charlie:7})[name]);await p.fill('#nickname',name);await modal(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);
  await nav(p,'friends');await visible(p,'.friends #friendList');
  return p;
 }
 async function add(a,b,name){
  const code=await a.textContent('#codeText');
  assert.equal(code.length,35);
  await nav(b,'friends');await action(b,'addfriend');
  await visible(b,'#dialog .my-code');await b.fill('#newName',code);await modal(b,'saveName');
  await nav(a,'friends');await action(a,'filter','sent');
  await action(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);await action(a,'filter','all');await action(b,'filter','all');
  await visible(b,'.friend-row:has-text("'+name+'") .status.online');
 }
 const chat=async(p,name)=>{
  await nav(p,'friends');await action(p,'dm',null,'.friend-row:has-text("'+name+'") ');await visible(p,'#compose');
 };

 try{
   const [a,b]=await Promise.all([create('Alpha'),create('Bravo')]);
   for(const p of [a,b])p.setDefaultTimeout(30000);
   step='connect';await add(a,b,'Alpha');await chat(b,'Alpha');
   step='share';await action(a,'profile',null,'.friend-row ');await modal(a,'share');
   await modal(a,'systemSource');await visible(a,'.fr-preview');await modal(a,'start');await visible(a,'.fr-player');
   step='watch';await action(b,'watchShare');
   if(await Promise.race([b.waitForSelector('#relayNotice').then(()=>true),
     b.waitForFunction(()=>!!window.FrameLumoWatch.info()).then(()=>false)]))await b.click('#relayJoinAccept');
   await b.waitForFunction(()=>{let v=fixture.film();return v&&v.currentTime>.4&&v.readyState>=2&&v.videoWidth>0});
   await b.evaluate(()=>{fixture.videoTracks=fixture.film().srcObject.getTracks();});
   await a.waitForFunction(()=>FrameLumoShare.state().viewers===1);
   const remove=async(p,name)=>{
    if(p===b){await action(p,'pip',null,'.viewControls ');await visible(p,'.fr-mini');}
    await nav(p,'friends');await action(p,'profile',null,'.friend-row:has-text("'+name+'") ');await modal(p,'removeFriend');
   };
   step='host guard';await remove(a,'Bravo');assert(!await a.locator('#confirmYes').isVisible());
   assert(await a.evaluate(()=>FrameLumoShare.state().viewers===1));assert(await b.evaluate(()=>!!FrameLumoWatch.info()));
   await chat(a,'Bravo');await visible(a,'.fr-player');
   await action(a,'mediaHost',null,'.capture ');await action(a,'viewers',null,'#popup ');await visible(a,'#frViewers .fr-viewer');
   step='viewer removes';await remove(b,'Alpha');await b.click('#confirmYes');
   await b.waitForFunction(()=>!FrameLumoWatch.info()&&fixture.videoTracks.length&&fixture.videoTracks.every(t=>t.readyState==='ended'));
   await a.waitForFunction(()=>FrameLumoShare.state().viewers===0&&FrameLumoShare.state().active);
   for(const p of [a,b]){
    await p.locator('#frameLumo .friend-row').first().waitFor({state:'detached'});
    assert.equal(await p.locator('#frameLumo [data-do=watchShare]').count(),0);
   }
   step='access revoked';await visible(a,'#dialog #frViewers .hint');
   assert.equal(await a.locator('#frameLumo #frViewers .fr-viewer').count(),0);
   await a.keyboard.press('Escape');await action(a,'stop',null,'.capture ');if(await a.locator('#frameLumo #dialog[open] [data-do=endshare]').isVisible())await modal(a,'endshare');
   await a.waitForFunction(()=>fixture.displays.every(t=>t.readyState==='ended'));
   assert.deepEqual(errors,[]);
   console.log('PASS F02: host guard, viewer removal stops receiver tracks, revokes active viewer and permission, host ends independently');
 }catch(e){console.error('Phase',step,e.message.slice(0,400),errors);process.exitCode=1;}
 finally{await browser.close();server.close();}
};
run().catch(e=>{console.error(e.message);process.exitCode=1;});
