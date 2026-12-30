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
 const shot=async(p,k,animations='disabled')=>{
  if(!out)return;
  fs.mkdirSync(out,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(210);
  await p.screenshot({path:path.join(out,k+'.png'),animations});
 };
 let phase='setup';
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(36000);await p.addInitScript(guest,mobile);
  // Exercise the existing compact renderer with a peer that does not
  // advertise the optional HD extension. AvatarDirect30 tests HD itself.
  await p.addInitScript(()=>{
   const send=RTCDataChannel.prototype.send;
   RTCDataChannel.prototype.send=function(raw){
    if(typeof raw==='string'&&raw.includes('"op":"hello"'))raw=raw.replace(',"hd":1','');
    return send.call(this,raw);
   };
  });
  await p.addInitScript(()=>localStorage.setItem('frameroom.calls.setup.1.done','1'));await p.reload();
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
  phase='resume with a missed greeting';
  await act(phone,'profile','.friend-row');
  const portrait=q(phone,'#dialog .profile-view .av img');
  await portrait.waitFor();
  assert.match(await portrait.getAttribute('src'),/face-\d+.webp/);
  // The sender believed the old channel was still open while the phone slept.
  await pc.evaluate(()=>{
   const proto=RTCDataChannel.prototype,send=proto.send;
   window.skippedCards=0;
   proto.send=function(data){
    if(typeof data==='string'&&data.includes('"op":"friend"')){skippedCards++;return;}
    return send.call(this,data);
   };
   window.resumeCards=()=>{proto.send=send;return skippedCards;};
  });
  await open();await control('hat.santa').click();await control('rim.lights').click();await commit();
  assert(await pc.evaluate(()=>resumeCards()>0));
  assert.match(await portrait.getAttribute('src'),/face-\d+.webp/);
  await phone.evaluate(()=>window.dispatchEvent(new Event('online')));
  await q(phone,'#dialog .profile-view .av img[src^="data:image/webp"]').waitFor({timeout:6000});
  const decorated=await portrait.getAttribute('src');
  assert.equal(decorated,await pc.evaluate(()=>'data:image/webp;base64,'+book().avatar));
  await close(phone);
  assert.equal(await q(phone,'.friend-row .av img').getAttribute('src'),decorated);
  console.log('PASS Android resumed a stale channel and updated the open card and friend list');
  phase='animated composition';
  await open();
  await control('editorPhoto').click();
  await q(pc,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await q(pc,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await q(pc,'#file-hat').setInputFiles(path.join(examples,'CrownLoop.gif'));
  await control('applyFit').waitFor();await control('applyFit').click();await control('rim.laser').click();
  assert.equal(await control('broadcast').getAttribute('aria-pressed'),'true');
  const preview=q(pc,'#dialog .friendMessage .loop30 img');
  await preview.waitFor();
  const expected=await preview.getAttribute('src');
  assert.equal(await q(phone,'.friend-row .loop30').count(),0);
  await shot(pc,'EditorWindows','allow');
  await commit();
  phase='friend playback';
  const movie=q(phone,'.friend-row .loop30 img');
  await movie.waitFor();
  assert.equal(await movie.getAttribute('src'),expected,'friend preview did not match the actual animation');
  const inspectMovie=async(img,owner)=>{
   const check=await img.evaluate(async node=>{
    await node.decode();
    const side=node.naturalHeight,count=node.naturalWidth/side;
    const c=document.createElement('canvas');c.width=c.height=side;const g=c.getContext('2d');
    const frames=new Set();
    for(let i=0;i<count;i++){
     g.drawImage(node,i*side,0,side,side,0,0,side,side);frames.add(c.toDataURL());
    }
    const style=getComputedStyle(node);
    return {count,side,frames:frames.size,animation:style.animationName,timing:style.animationTimingFunction,
     width:node.getBoundingClientRect().width/node.parentElement.getBoundingClientRect().width,
     webp:node.src.startsWith('data:image/webp;base64,')};
   });
   const sizes=await owner.evaluate(()=>{const {avatar,profileArt:a}=book();return {still:avatar.length,motion:a.motion.length,ms:a.ms};});
   console.log('ART_METRICS '+JSON.stringify({...check,...sizes}));
   assert(check.count*check.side*check.side<=768*96&&sizes.motion<=23552&&sizes.still<=8192);
   assert.equal(check.count,32);assert.equal(sizes.ms,2560);
   assert(check.frames>=28,'Expected the actual GIF frames in the friend copy');
   assert.match(check.animation,/friendFrames/);assert.match(check.timing,/steps\(32/);
   assert(Math.abs(check.width-check.count)<.02);assert(check.webp);
   const progress=await img.evaluate(async node=>{
    const samples=new Set(),start=performance.now();
    while(performance.now()-start<1150){
     await new Promise(resolve=>requestAnimationFrame(resolve));
     const frame=new DOMMatrixReadOnly(getComputedStyle(node).transform);
     samples.add(Math.round(-frame.m41/node.parentElement.getBoundingClientRect().width));
    }
    return samples.size;
   });
   console.log('Visible positions over 1150 ms',progress);
   assert(progress>=7,'Avatar remained at the old playback rate');
  };
  await inspectMovie(movie,pc);
  console.log('PASS new animated avatar and GIF layer by default, preview matches Android');
  phase='Android chat motion';
  const look=k=>q(phone,'#dialog [data-id="W06.'+k+'"]');
  const effects=async()=>{
   await listIfNeeded(phone);await act(phone,'navigate','#app .navlist','account');
   await act(phone,'appearance3');await look('tab.effects').click();
  };
  await effects();
  await look('style.art').selectOption('arcade');
  await look('style.fx').selectOption('petal');
  await look('style.amount').selectOption('44');
  assert.equal(await look('motion').getAttribute('aria-checked'),'false');
  await look('motion').click();
  assert.equal(await q(phone,'.miniFeed .studioFlakes').count(),0);
  await look('motion').click();
  await q(phone,'.miniFeed .studioFlakes.petal').waitFor();
  await close(phone);await friends(phone);
  for(const p of [pc,phone])await act(p,'dm','.friend-row');
  await pc.fill('#compose','Проверка анимации');await pc.press('#compose','Enter');
  await q(phone,'.msg.theirs').waitFor();
  assert.equal(await q(phone,'.msg.theirs .avatarBtn,.msg.theirs .loop30').count(),0);
  const author=q(phone,'.topbar .av .loop30');
  await author.waitFor();await phone.evaluate(()=>document.fonts.ready);
  await q(phone,'.conversation .studioFlakes.petal i').waitFor({state:'attached'});
  await phone.waitForTimeout(350);
  // Measure rendered pixels, not just the presence of CSS or the source
  // sprite. The empty strip above the one message contains no text or UI.
  const {x,y,width,height}=await q(phone,'.history').boundingBox();
  const empty={x:x+24,y:y+Math.round(height*.55),width:width-48,height:Math.round(height*.32)};
  const capture=async clip=>phone.screenshot({clip,animations:'allow'});
  const changes=async(clip,delay)=>{
   const first=await capture(clip);
   for(let n=0;n<5;n++){
    await phone.waitForTimeout(delay);
    if(!(await capture(clip)).equals(first))return true;
   }
   return false;
  };
  await shot(phone,'ChatAndroid','allow');
  const face=await author.boundingBox();
  assert(await changes({x:face.x+6,y:face.y+6,width:face.width-12,height:face.height-12},195),'received avatar pixels never changed in chat');
  assert(await changes(empty,125),'particles exist but are not visible over the Android chat background');
  await phone.emulateMedia({reducedMotion:'reduce'});
  await q(phone,'.conversation .studioFlakes').waitFor({state:'detached'});
  assert.equal(await author.locator('img').evaluate(el=>getComputedStyle(el).animationName),'none');
  await phone.emulateMedia({reducedMotion:'no-preference'});
  await q(phone,'.conversation .studioFlakes.petal').waitFor();
  assert.match(await author.locator('img').evaluate(el=>getComputedStyle(el).animationName),/friendFrames/);
  console.log('PASS visible Android chat particles and moving friend avatar only in the direct chat header');
  await friends(pc);await friends(phone);
  phase='friend banner';
  await act(phone,'profile','.friend-row');
  await owner();await control('banner').click();
  await q(pc,'.cardEditor30 input[type=file]').setInputFiles(path.join(examples,'Fox.png'));
  await q(pc,'.cardEditor30 .cover30 img').waitFor();await q(pc,'[data-effect-choice=orbit]').click();
  await shot(pc,'BannerWindows');await q(pc,'[data-commit]').click();await close(pc);
  const art=q(phone,'#dialog .cover30[data-effect=orbit] img');
  await art.waitFor();
  assert.deepEqual(await art.evaluate(async e=>{await e.decode();return [e.naturalWidth,e.naturalHeight]}),[384,128]);
  const detail=q(phone,'#dialog .av .portraitDetail30');
  await detail.waitFor();
  const sharp=await detail.evaluate(c=>{
   const original=c.parentElement.querySelector('img');
   const n=Number(c.parentElement.dataset.frames);
   const contrast=node=>{
    const canvas=document.createElement('canvas');
    const side=canvas.width=canvas.height=c.height,g=canvas.getContext('2d');
    g.imageSmoothingQuality='high';
    g.drawImage(node,0,0,node===c?side:original.naturalHeight,node===c?side:original.naturalHeight,0,0,side,side);
    const data=g.getImageData(0,0,side,side).data;
    let edges=0;
    for(let i=0;i<data.length-4;i+=4)if((i/4+1)%side)edges+=(data[i]-data[i+4])**2;
    return edges;
   };
   return {edgeGain:contrast(c)/contrast(original),side:c.height,raw:original.naturalHeight,frames:c.width/c.height,n,
    timing:getComputedStyle(c).animationTimingFunction};
  });
  assert(sharp.side>sharp.raw&&sharp.n===sharp.frames&&sharp.timing.startsWith('steps('+sharp.n));
  console.log('PASS large portrait uses full local detail sheet with unchanged cadence',sharp);
  await shot(phone,'FriendAndroid','allow');await close(phone);
  await phone.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await movie.evaluate(el=>getComputedStyle(el).animationName),'none');
  await phone.emulateMedia({reducedMotion:'no-preference'});
  phase='offline friend returning over Mesh before discovery';
  const before=await phone.evaluate(()=>Object.values(book().contacts)[0].avatar);
  // Stop the phone's transports with the same lifecycle event used on exit.
  await phone.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await q(pc,'.friend-row .status:not(.online)').waitFor({state:'attached'});
  await open();await control('rim.stars').click();await commit();
  const changed=await pc.evaluate(()=>book().avatar);
  assert.notEqual(changed,before);
  await phone.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{
   FrameFriendNetwork.prototype.boot=async()=>{};
  }));
  await phone.reload();await q(phone,'.my-face').waitFor({state:'attached'});
  await friends(phone);
  await phone.waitForFunction(()=>routes.online(Object.keys(book().contacts)[0]),null,{timeout:30000});
  await phone.waitForFunction(value=>Object.values(book().contacts)[0].avatar===value,changed,{timeout:4000});
  await movie.waitFor({timeout:4000});
  assert.equal(await phone.evaluate(()=>!!window.discovery),false);
  await act(phone,'profile','.friend-row');await art.waitFor();await close(phone);
  console.log('PASS offline change, restored Mesh only, new photo, animation and banner');
  phase='revoke';
  await open();await control('broadcast').click();await commit();
  await movie.waitFor({state:'detached'});
  await act(phone,'profile','.friend-row');await art.waitFor();
  assert.equal(await q(phone,'#dialog .loop30').count(),0);
  await close(phone);
  console.log('PASS cropped banner, effect, reduced motion and revocation while retaining banner');
  phase='previously private GIF';
  await owner();
  assert.match(await control('avatar').innerText(),/стоп-кадр/);
  await modal(pc,'avatarStudio');
  assert.equal(await control('broadcast').getAttribute('aria-pressed'),'false');
  await control('broadcast').click();await preview.waitFor();await commit();
  await movie.waitFor();
  console.log('PASS existing private GIF stays private until enabled without a re-upload');
  phase='Android sender';
  await act(phone,'navigate','#app .navlist','account');await act(phone,'profile','.phProfile');
  const mobile=id=>q(phone,'#dialog [data-id="A01.'+id+'"]');
  await mobile('avatar').click();await mobile('editorPhoto').click();
  await q(phone,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await q(phone,'#avatarStatus3').waitFor({state:'hidden'});await mobile('apply').click();
  assert.equal(await mobile('broadcast').getAttribute('aria-pressed'),'true');
  await q(phone,'#dialog .friendMessage .loop30 img').waitFor();
  assert(await mobile('broadcast').locator('small').isVisible());
  await shot(phone,'EditorAndroid','allow');
  await mobile('commit').click();await q(phone,'#dialog[open]').waitFor({state:'hidden'});
  await q(pc,'.friend-row .loop30 img').waitFor();
  await inspectMovie(q(pc,'.friend-row .loop30 img'),phone);
  console.log('PASS Android GIF appears on Windows without an extra toggle');
  phase='call tiles';
  await friends(phone);
  for(const p of [pc,phone])await act(p,'dm','.friend-row');
  await act(phone,'join','.topbar');await modal(pc,'accept');
  // The answer transition replaces the ringing poster with the active tile.
  await phone.waitForTimeout(1800);
  for(const p of [phone,pc]){
   const tile=q(p,':is(.peerBody,.phVideo) .portraitDetail30');
   await tile.waitFor();
   const outcome=await tile.evaluate(async c=>{
    const seen=new Set(),start=performance.now(),root=c.getRootNode();
    let gaps=0,swaps=0;
    while(performance.now()-start<1100){
     await new Promise(resolve=>requestAnimationFrame(resolve));
     if(!c?.isConnected){
      c=root.querySelector(':is(.peerBody,.phVideo) .portraitDetail30');
      if(!c){gaps++;continue;}
      swaps++;
     }
     const tx=new DOMMatrixReadOnly(getComputedStyle(c).transform);
     seen.add(Math.round(-tx.m41/c.parentElement.clientWidth));
    }
    const css=getComputedStyle(c);
    return {side:c.height,moved:seen.size,gaps,swaps,width:c.getBoundingClientRect().width/c.parentElement.getBoundingClientRect().width,
      timing:css.animationTimingFunction,source:getComputedStyle(c.parentElement.querySelector('img')).visibility};
   });
   assert(outcome.side>48&&outcome.moved>=7&&Math.abs(outcome.width-32)<.02&&outcome.source==='hidden',JSON.stringify(outcome));
   console.log('PASS call tile',p===pc?'Windows':'Android',JSON.stringify(outcome));
   await shot(p,p===pc?'TileWindows':'TileAndroid','allow');
  }
  await act(phone,'leave','.phActions');await modal(phone,'mediaHang');
  assert.deepEqual(errors,[]);
 }catch(e){console.error('Phase',phase,e.message.slice(0,380),errors.map(e=>String(e).slice(0,120)));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
