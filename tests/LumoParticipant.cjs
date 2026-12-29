'use strict';
// Offline profile and media fixtures only. The friend handshake, mic stream,
// local playback elements, call transport and outgoing requests are real.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const loc=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>loc(p,q+':visible').click();
 const show=(p,q)=>loc(p,q).waitFor();
 const hide=(p,q)=>loc(p,q).waitFor({state:'hidden'});
 const action=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const item=a=>'#popup [data-person-action="'+a+'"]';
 const menu=(p,a)=>click(p,item(a));
 const nav=(p,v)=>click(p,'.navlist [data-val="'+v+'"]');
 const tile=name=>'.board .tile[data-camera]:has(.tile-id:has-text("'+name+'"))';
 const person=name=>tile(name)+' button[data-participant=tile]';
 const leave=async p=>{
  await click(p,'.dock [data-do=leave]');
  await click(p,'#dialog[open] [data-do=mediaHang]');
 };
 const connected=(p,n)=>p.waitForFunction(n=>fixture.calls().length===n,n);
 const member=name=>'.group-indent .channel-item:has-text("Голос") .channel-person:has-text("'+name+'")';
 const cmd='.group-indent .channel-item:has-text("Голос") [data-do=join]';
 const escape=p=>p.keyboard.press('Escape');
 async function watchCalls(p){
  // Lumo reserves a second transceiver for the optional camera. The
  // original fixture.calls() is for the classic audio-only view.
  await p.evaluate(()=>{fixture.calls=()=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getTransceivers().some(t=>t.currentDirection==='sendrecv'&&t.receiver.track.kind==='audio'));});
 }
 async function create(name){
  const p=await participant(name);await watchCalls(p);
  await action(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await action(p,'avatar',String(({Алиса:3,Борис:1,Соня:7})[name]));
  await p.fill('#nickname',name);await action(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await nav(p,'friends');return p;
 }
 async function add(a,b){
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await confirmFriend(a);await action(a,'filter','all');
  await action(b,'filter','all');await show(b,'.friend-row .status.online');
 }
 const popup='#popup .participant-menu';
 const visibleMenu=async p=>{
  await show(p,popup);
  assert(await loc(p,'#popup').evaluate(el=>{
   const r=el.getBoundingClientRect();
   return r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
  }),'menu outside the viewport');
 };
 let phase='profiles';
 try{
  const [a,b,c]=await Promise.all(['Алиса','Борис','Соня'].map(create));
  await add(a,b);await add(a,c);
  if(await b.locator('#frameLumo').getAttribute('data-theme')!=='night')await action(b,'theme');
  phase='voice channel';
  for(const p of [a,b,c])await nav(p,'channels');
  await action(a,'newgroup');await a.fill('#newName','Свои');await action(a,'saveName');
  await action(a,'more');await action(a,'addMembers');
  for(const name of ['Борис','Соня'])await click(a,'#dialog [data-do=select]:has-text("'+name+'")');
  await action(a,'saveMembers');await click(a,'.group-block [data-do=newchannel]');
  await action(a,'kind','voice');await a.fill('#newName','Голос');await action(a,'saveName');
  await click(a,'.voice-lobby [data-do=join]');await show(a,'.dock [data-do=mic]:not(.off)');
  await click(a,'.dock [data-do=mic]');await show(a,'.dock [data-do=mic].off');
  await click(b,member('Алиса'));await visibleMenu(b);await show(b,item('message'));
  phase='sidebar before entering';
  const preset=loc(b,'#participantVolume');
  await preset.fill('42');await menu(b,'mute');assert.equal(await preset.inputValue(),'0');
  assert.equal(await loc(b,item('kick')).count(),0);
  await show(b,member('Алиса')+' .local-silence');
  await escape(b);await connected(b,0);await hide(b,'.dock');
  await click(b,cmd);await connected(b,1);
  await show(b,'.dock [data-do=mic]:not(.off)');await click(b,'.dock [data-do=mic]');
  await show(b,'.dock [data-do=mic].off');
  await click(b,member('Алиса'));await visibleMenu(b);
  assert.equal(await preset.inputValue(),'0');await menu(b,'mute');
  assert.equal(await preset.inputValue(),'42');await menu(b,'resetLevel');await escape(b);
  // Directory entries must stay visible between joining and the activation
  // of each media path. Hold C's verification, never bypass it.
  await show(c,member('Борис'));
  await c.evaluate(()=>{
   const security=window.FrameCallSecurity;
   const pending=new Promise(ok=>fixture.allowMedia=ok);
   window.FrameCallSecurity={...security,verifyMedia:async(...args)=>{await pending;return security.verifyMedia(...args);}};
   const app=document.querySelector('#frameLumo').shadowRoot.querySelector('#app');
   fixture.rosterDrops=0;
   fixture.rosterObserver=new MutationObserver(()=>{
    if(!app.querySelector('.call-heading'))return;
    const people=[...app.querySelectorAll('.group-indent .channel-person .truncate')].map(el=>el.textContent);
    // Pending connections have a non-interactive placeholder until media
    // authentication completes. Count each pending or seated participant once.
    if(!['Алиса','Борис'].every(name=>people.includes(name))||app.querySelectorAll('.board .tile,.board .frConnecting').length!==3)
     fixture.rosterDrops++;
   });
   fixture.rosterObserver.observe(app,{childList:true,subtree:true});
  });
  for(const p of [a,b])await p.evaluate(()=>{fixture.existingCall=fixture.calls()[0];});
  await click(c,cmd);for(const p of [a,b,c])await connected(p,2);
  await show(c,'.call-heading .party:has-text("3")');
  await show(c,'.channel-person.connecting:has-text("Борис")');
  assert.equal(await loc(c,'.channel-person.connecting[data-do]').count(),0);
  await c.evaluate(()=>fixture.allowMedia());
  await show(c,'button.channel-person[data-seated]:has-text("Борис")');
  await show(c,'button.channel-person[data-seated]:has-text("Алиса")');
  assert.equal(await c.evaluate(()=>{fixture.rosterObserver.disconnect();return fixture.rosterDrops;}),0);
  for(const p of [a,b])assert(await p.evaluate(()=>fixture.calls().includes(fixture.existingCall)));
  console.log('Channel roster OK: pending media, passive rows, stable tiles and existing transport');
  for(const p of [a,b])await show(p,tile('Соня'));
  await show(c,'.dock [data-do=mic]:not(.off)');
  // Only C sends non-silent audio. Match her track to its HTMLAudioElement
  // independently on A and B. Muting on B must not change the sound on A.
  for(const p of [a,b])await p.evaluate(async()=>{
   for(let n=0;n<100;n++){
    for(const pc of fixture.calls()){
     if(!await fixture.report(pc))continue;
     const t=pc.getReceivers().find(r=>r.track.kind==='audio').track;
     const el=[...fixture.audio].find(a=>a.srcObject?.getAudioTracks().includes(t));
     if(el&&!el.muted&&el.volume===1){fixture.speaker=el;return;}
    }
    await new Promise(resolve=>setTimeout(resolve,75));
   }
   throw Error('No audible sender. Audio elements: '+fixture.audio.size+', connected calls: '+fixture.calls().length);
  });
  phase='right click and local audio';
  if(await b.isVisible('#dismissFlash'))await b.click('#dismissFlash',{timeout:700}).catch(async err=>{if(await b.isVisible('#dismissFlash'))throw err;});
  const target=loc(b,person('Соня'));
  await loc(b,tile('Соня')).click({button:'right'});await visibleMenu(b);
  const slider=loc(b,'#participantVolume');
  await b.evaluate(()=>{fixture.original=fixture.speaker.srcObject;});
  await slider.fill('180');await b.waitForFunction(()=>fixture.speaker.srcObject!==fixture.original&&!fixture.speaker.paused&&!fixture.speaker.muted);
  const ratio=await b.evaluate(async()=>{
   const ctx=new AudioContext({sampleRate:48000});await ctx.resume();
   const meters=[fixture.original,fixture.speaker.srcObject].map(stream=>{
    const m=ctx.createAnalyser();m.fftSize=4096;ctx.createMediaStreamSource(stream).connect(m);return m;
   });
   const sums=[0,0],samples=new Float32Array(4096);
   await new Promise(resolve=>setTimeout(resolve,250));
   for(let k=0;k<9;k++){
    await new Promise(resolve=>setTimeout(resolve,90));
    for(const [i,m] of meters.entries()){m.getFloatTimeDomainData(samples);for(const n of samples)sums[i]+=n*n;}
   }
   await ctx.close();
   return Math.sqrt(sums[1]/sums[0]);
  });
  assert(ratio>1.55&&ratio<2.05,'180% incoming signal ratio '+ratio);
  console.log('Incoming gain at 180%, measured RMS ratio',ratio.toFixed(2));
  await show(b,item('add'));
  if(process.env.FR_LUMO_OUT){
   const out=process.env.FR_LUMO_OUT;
   fs.mkdirSync(out,{recursive:true});
   await b.screenshot({path:path.join(out,'participant.png'),animations:'disabled',
    mask:[b.locator('#frameLumo .my-code,#frameLumo [data-call-code],#frameLumo [data-pair-code]')]});
  }
  await menu(b,'mute');await b.waitForFunction(()=>fixture.speaker.muted);
  await menu(b,'mute');assert.equal(await slider.inputValue(),'180');
  await menu(b,'resetLevel');await b.waitForFunction(()=>fixture.speaker.srcObject===fixture.original&&fixture.speaker.volume===1);
  assert.equal(await slider.inputValue(),'100');
  await slider.fill('37');await b.waitForFunction(()=>fixture.speaker.volume===.37);
  await menu(b,'mute');await b.waitForFunction(()=>fixture.speaker.muted&&fixture.speaker.volume===0);
  await show(b,tile('Соня')+' .local-silence');
  assert(await a.evaluate(()=>!fixture.speaker.muted&&fixture.speaker.volume===1));
  assert(await c.evaluate(()=>fixture.calls().length===2&&fixture.calls().every(pc=>pc.getSenders().some(s=>s.track?.enabled))));
  await escape(b);await hide(b,popup);
  assert(await target.evaluate(el=>el===el.getRootNode().activeElement));
  await target.press('Shift+F10');await visibleMenu(b);
  await menu(b,'mute');await b.waitForFunction(()=>!fixture.speaker.muted&&fixture.speaker.volume===.37);
  await menu(b,'pin');await show(b,'.board.focus .topPeers .tile.pinned:has-text("Соня")');
  await click(b,'.board.focus .tile.pinned [data-do=mediaZoom]');await hide(b,'.board.focus');
  await target.press('Enter');await visibleMenu(b);
  assert.equal(await slider.inputValue(),'37');await escape(b);
  phase='self and member list';
  await click(b,'.tile[data-camera="0"] [data-participant=tile]');await show(b,item('settings'));await show(b,item('mic'));
  assert.equal(await loc(b,item('add')).count(),0);await escape(b);
  await click(b,'.party');await click(b,'#dialog .participant-identity:has-text("Соня")');
  await visibleMenu(b);await escape(b);await show(b,'#dialog[open] .voice-person');await escape(b);
  phase='friend request over the call';
  await nav(b,'channels');await loc(b,member('Соня')).click({button:'right'});await visibleMenu(b);
  assert.equal(await slider.inputValue(),'37');
  await click(c,person('Борис'));await show(c,item('add'));
  await menu(b,'add');await show(c,item('accept'));
  await click(b,member('Соня'));await menu(b,'cancel');await show(c,item('add'));
  await connected(b,2);await connected(c,2);
  await click(b,member('Соня'));await menu(b,'add');await show(c,item('accept'));
  await click(b,member('Соня'));await show(b,item('cancel'));
  await menu(c,'accept');await show(b,item('message'));
  await menu(b,'message');await b.fill('#compose','Из голосового канала');await b.press('#compose','Enter');
  await click(c,person('Борис'));await menu(c,'message');
  await show(c,'.history .entry:has-text("Из голосового канала")');
  for(const p of [b,c])await click(p,'.voiceDeck [data-do=room]');
  await connected(b,2);assert(await b.evaluate(()=>fixture.speaker.volume===.37&&!fixture.speaker.muted));
  phase='filmstrip';
  await click(a,'.dock [data-do=share]');await click(a,'#dialog [data-do=systemSource]');
  await show(a,'.fr-preview');await click(a,'#dialog [data-do=start]');
  await show(a,'.fr-player');
  await click(a,person('Борис'));await visibleMenu(a);await menu(a,'pin');
  await show(a,'.board.focus .topPeers .tile:first-child.pinned:has-text("Борис")');
  await click(a,'.capture [data-do=stop]');await hide(a,'.capture [data-do=stop]');
  assert.equal(await loc(a,'#dialog[open]').count(),0);
  await show(a,'.board.focus .topPeers .tile.pinned:has-text("Борис")');
  phase='channel coordinator controls';
  await click(b,member('Соня'));await visibleMenu(b);
  assert.equal(await loc(b,item('kick')).count(),0);await escape(b);
  if(await a.locator('#frameLumo').getAttribute('data-theme')!=='night')await action(a,'theme');
  await click(a,member('Соня'));await visibleMenu(a);await show(a,item('kick'));
  if(process.env.FR_LUMO_OUT){
   await hide(a,'#toast.visible');
   await a.screenshot({path:path.join(process.env.FR_LUMO_OUT,'channel-member.png'),animations:'disabled'});
  }
  await menu(a,'kick');await show(a,item('cancelKick'));await connected(c,2);
  assert(await loc(a,item('cancelKick')).evaluate(el=>el===el.getRootNode().activeElement));
  await menu(a,'cancelKick');await show(a,item('kick'));await connected(c,2);
  await b.evaluate(()=>{fixture.beforeKick=fixture.calls();});
  await menu(a,'kick');await menu(a,'confirmKick');
  await connected(c,0);await hide(c,'.dock');await connected(a,1);await connected(b,1);await hide(a,popup);
  assert(await b.evaluate(()=>fixture.beforeKick.includes(fixture.calls()[0])),'other peer was disconnected');
  await hide(b,tile('Соня'));await click(c,cmd);for(const p of [a,b,c])await connected(p,2);
  await click(a,member('Соня'));await menu(a,'kick');await show(a,item('confirmKick'));
  phase='stale menu and cleanup';
  await target.click();await visibleMenu(b);
  await leave(c);await connected(b,1);await hide(b,popup);await hide(a,popup);await hide(b,tile('Соня'));
  console.log('Channel sidebar OK: preset, local mute, coordinator confirmation, kick, rejoin, stale dialog');
  await leave(b);await leave(a);
  await connected(a,0);
  phase='restart, new call and stored playback level';
  await b.reload();await watchCalls(b);
  await b.waitForFunction(()=>!!window.discovery?.name);await nav(b,'friends');
  await show(b,'.friend-row:has-text("Соня") .status.online');
  await click(b,'.friend-row:has-text("Соня") [data-do=dm]');
  await click(b,'.topbar [data-do=join]');await click(c,'#dialog [data-do=accept]');await connected(b,1);
  await show(b,tile('Соня'));await click(b,person('Соня'));await visibleMenu(b);
  assert.equal(await slider.inputValue(),'37');
  await b.waitForFunction(()=>fixture.playing().some(el=>el.volume===.37&&!el.muted));
  await slider.fill('200');await menu(b,'mute');await escape(b);
  await leave(b);await connected(c,0);
  // Respect the invite cooldown used in production.
  await b.waitForTimeout(2700);
  await click(b,'.topbar [data-do=join]');await click(c,'#dialog [data-do=accept]');await connected(b,1);
  await show(b,tile('Соня'));await click(b,person('Соня'));await visibleMenu(b);
  assert.equal(await slider.inputValue(),'0');await menu(b,'mute');
  assert.equal(await slider.inputValue(),'200');await menu(b,'resetLevel');await escape(b);
  await leave(b);await connected(c,0);
  console.log('Playback level OK: 37% after restart, local mute + restore 200% on next call');
  assert.equal(errors.length,0);
  console.log('Participant menu OK — tile, roster, keyboard, local mute, restore, friendship, DM, pin, share, cleanup');
 }catch(error){
  throw Error('Participant menu: '+phase+' failed, '+error.message.slice(0,480)+' at '+error.stack.split('\n').filter(line=>line.includes('LumoParticipant.cjs:')).join(' '));
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
