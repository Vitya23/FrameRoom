'use strict';
// Offline profile and media fixtures only. The friend handshake, mic stream,
// local playback elements, call transport and outgoing requests are real.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');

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
 const tile=name=>'.tile[data-camera]:has(.tile-id:has-text("'+name+'"))';
 const connected=(p,n)=>p.waitForFunction(n=>fixture.calls().length===n,n);
 const member=name=>'.group-indent .channel-item:has-text("Голос") .channel-person:has-text("'+name+'")';
 const cmd='.group-indent .channel-item:has-text("Голос") [data-do=join]';
 const escape=p=>p.keyboard.press('Escape');
 async function create(name){
  const p=await participant(name);
  // Lumo reserves a second transceiver for the optional camera. The
  // original fixture.calls() is for the classic audio-only view.
  await p.evaluate(()=>{fixture.calls=()=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getTransceivers().some(t=>t.currentDirection==='sendrecv'&&t.receiver.track.kind==='audio'));});
  await action(p,'setup');await action(p,'avatar',String(({Алиса:3,Борис:1,Соня:7})[name]));
  await p.fill('#nickname',name);await action(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await nav(p,'friends');return p;
 }
 async function add(a,b){
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await action(a,'filter','all');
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
  await click(a,'.voice-lobby [data-do=join]');await show(a,'.dock');
  await click(b,member('Алиса'));await visibleMenu(b);await show(b,item('message'));
  assert.equal(await loc(b,'#participantVolume').count(),0);
  await escape(b);await click(b,cmd);await connected(b,1);
  await click(c,cmd);for(const p of [a,b,c])await connected(p,2);
  for(const p of [a,b])await show(p,tile('Соня'));
  await click(c,'.dock [data-do=mic]');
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
  const target=loc(b,tile('Соня'));
  await target.click({button:'right'});await visibleMenu(b);
  const slider=loc(b,'#participantVolume');
  await slider.fill('37');await b.waitForFunction(()=>fixture.speaker.volume===.37);
  await show(b,item('add'));
  if(process.env.FR_LUMO_OUT){
   const out=process.env.FR_LUMO_OUT;
   fs.mkdirSync(out,{recursive:true});
   await b.screenshot({path:path.join(out,'participant.png'),animations:'disabled',
    mask:[b.locator('#frameLumo .my-code,#frameLumo [data-call-code],#frameLumo [data-pair-code]')]});
  }
  await menu(b,'mute');await b.waitForFunction(()=>fixture.speaker.muted&&fixture.speaker.volume===0);
  await show(b,tile('Соня')+' .local-silence');
  assert(await a.evaluate(()=>!fixture.speaker.muted&&fixture.speaker.volume===1));
  assert(await c.evaluate(()=>fixture.calls().length===2&&fixture.calls().every(pc=>pc.getSenders().some(s=>s.track?.enabled))));
  await escape(b);await hide(b,popup);
  assert(await target.evaluate(el=>el===el.getRootNode().activeElement));
  await target.press('Shift+F10');await visibleMenu(b);
  await menu(b,'mute');await b.waitForFunction(()=>!fixture.speaker.muted&&fixture.speaker.volume===.37);
  await menu(b,'pin');await show(b,'.speaker-grid .tile.pinned');
  await click(b,'.speaker-grid .tile.pinned .tile-pin');await hide(b,'.speaker-grid');
  await target.press('Enter');await visibleMenu(b);
  assert.equal(await slider.inputValue(),'37');await escape(b);
  phase='self and member list';
  await click(b,'.tile[data-camera="0"]');await show(b,item('settings'));await show(b,item('mic'));
  assert.equal(await loc(b,item('add')).count(),0);await escape(b);
  await click(b,'.party');await click(b,'#dialog .participant-identity:has-text("Соня")');
  await visibleMenu(b);await escape(b);await show(b,'#dialog[open] .voice-person');await escape(b);
  phase='friend request over the call';
  await nav(b,'channels');await loc(b,member('Соня')).click({button:'right'});await visibleMenu(b);
  assert.equal(await slider.inputValue(),'37');
  await click(c,tile('Борис'));await show(c,item('add'));
  await menu(b,'add');await show(c,item('accept'));
  await click(b,member('Соня'));await menu(b,'cancel');await show(c,item('add'));
  await connected(b,2);await connected(c,2);
  await click(b,member('Соня'));await menu(b,'add');await show(c,item('accept'));
  await click(b,member('Соня'));await show(b,item('cancel'));
  await menu(c,'accept');await show(b,item('message'));
  await menu(b,'message');await b.fill('#compose','Из голосового канала');await b.press('#compose','Enter');
  await click(c,tile('Борис'));await menu(c,'message');
  await show(c,'.history .entry:has-text("Из голосового канала")');
  for(const p of [b,c])await click(p,'.session-strip .back-call');
  await connected(b,2);assert(await b.evaluate(()=>fixture.speaker.volume===.37&&!fixture.speaker.muted));
  phase='filmstrip';
  await click(a,'.dock [data-do=share]');await click(a,'#dialog [data-do=systemSource]');
  await show(a,'.fr-preview');await click(a,'#dialog [data-do=start]');
  await show(a,'.fr-player');
  await click(a,'.filmstrip '+tile('Борис'));await visibleMenu(a);await menu(a,'pin');
  await show(a,'.filmstrip .tile:first-child.pinned');await click(a,'.dock [data-do=stop]');await action(a,'endshare');
  await show(a,'.speaker-grid .tile.pinned');
  phase='stale menu and cleanup';
  await target.click();await visibleMenu(b);
  await click(c,'.dock [data-do=leave]');await connected(b,1);await hide(b,popup);await hide(b,tile('Соня'));
  await click(b,'.dock [data-do=leave]');await click(a,'.dock [data-do=leave]');
  await connected(a,0);
  assert.equal(errors.length,0);
  console.log('Participant menu OK — tile, roster, keyboard, local mute, restore, friendship, DM, pin, share, cleanup');
 }catch(error){
  throw Error('Participant menu: '+phase+' failed, '+error.message.slice(0,480)+' at '+error.stack.split('\n').filter(line=>line.includes('LumoParticipant.cjs:')).join(' '));
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
