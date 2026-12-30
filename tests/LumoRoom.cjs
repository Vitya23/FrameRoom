'use strict';
// Local end-to-end test: separate storage, real RTC, synthetic devices only.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const run=async()=>{
 const {browser,server,participant,pages,errors}=await openClients();
 let step='';
 const fs=require('node:fs'),out=process.env.FR_LUMO_OUT;
 if(out)fs.mkdirSync(out,{recursive:true});
 const sel=(action,val)=>'[data-do="'+action+'"]'+(val==null?'':'[data-val="'+val+'"]');
 const action=async(p,name,val,base='')=>{
  // Another client may have occupied the test long enough for the player
  // to hide its controls. A real pointer would enter the player first.
  if(base==='.player-controls ')await p.locator('#frameLumo .fr-player').hover();
  await p.locator('#frameLumo '+base+sel(name,val)+':visible').first().click();
  if(name==='leave')await p.locator('#frameLumo #dialog [data-do=mediaHang]').click();
 };
 const modal=(p,name,val)=>action(p,name,val,'#dialog[open] ');
 const visible=(p,q)=>p.locator('#frameLumo '+q).first().waitFor();
 const shot=async(p,name)=>{
  if(out)await p.screenshot({path:out+'/'+name+'.png',animations:'disabled',mask:[
   p.locator('#frameLumo .my-code, #frameLumo .voice-privacy, #frameLumo [data-call-code], #frameLumo [data-pair-code]')
  ]});
 };
 const nav=(p,name)=>action(p,'navigate',name,'.navlist ');
 async function create(name){
  const p=await participant(name);p.setDefaultTimeout(16500);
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
 const send=async(p,text)=>{await p.fill('#compose',text);await p.press('#compose','Enter')};
 const message=(p,txt)=>visible(p,'.history .entry:has-text("'+txt+'")');
 const checkMedia=async(p,kinds,n=1)=>{
  // Match each RTP report to its transport, rather than accepting the
  // unrelated friend link. Count distinct peers, never multiple SSRCs.
  const received=()=>p.evaluate(async({kinds,n})=>{
   let count=0;
   for(const pc of fixture.pcs)if(pc.connectionState==='connected'){
    const stats=await pc.getStats();
    const verified=new Set();
    for(const row of stats.values()){
     if(row.type!=='inbound-rtp'||!kinds.includes(row.kind)||!(row.packetsReceived>0))continue;
     const transport=stats.get(row.transportId);
     if(transport?.type!=='transport'||transport.dtlsState!=='connected'||
        typeof transport.srtpCipher!=='string'||!transport.srtpCipher.trim())continue;
     if(row.kind==='video'?row.framesDecoded>=3:row.totalAudioEnergy>0&&/^audio\/opus$/i.test(stats.get(row.codecId)?.mimeType))
      verified.add(row.kind);
    }
    if(kinds.every(k=>verified.has(k)))count++;
   }
   return count>=n;
  },{kinds:[].concat(kinds),n});
  const deadline=Date.now()+12000;
  do{
   if(await received())return;
   await p.waitForTimeout(150);
  }while(Date.now()<deadline);
  throw Error('Protected call media did not arrive');
 };
 const connected=async(p,n)=>p.waitForFunction(n=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&pc.getReceivers().some(t=>t.track.kind==='audio')).length>=n,n);
 // Compare what each participant actually sees. Keep all verification
 // values in memory and never include them in assertions, logs or images.
 async function callPrivacy(clients){
  const peers=clients.length-1;
  await Promise.all(clients.map(p=>p.locator('#frameLumo [data-do=voicePrivacy][data-privacy=secure]:visible').first().click()));
  try{
   const reports=await Promise.all(clients.map(async p=>{
    await p.waitForFunction(n=>{
     const panel=document.getElementById('frameLumo').shadowRoot.querySelector('#dialog[open] .voice-privacy[data-privacy=secure]');
     if(!panel)return false;
     const valid=node=>/^[0-9A-F]{4}( [0-9A-F]{4}){7}$/.test(node?.textContent.trim());
     const rows=[...panel.querySelectorAll('[data-privacy-peer]')];
     return rows.length===n&&valid(panel.querySelector('[data-call-code]'))&&rows.every(row=>valid(row.querySelector('[data-pair-code]')));
    },peers,{timeout:12000});
    return p.evaluate(()=>{
     const panel=document.getElementById('frameLumo').shadowRoot.querySelector('#dialog[open] .voice-privacy');
     const self=document.getElementById('codeText').textContent.replace(/-/g,'').trim().toLowerCase();
     return {self,group:panel.querySelector('[data-call-code]').textContent.trim(),
      pairs:Object.fromEntries([...panel.querySelectorAll('[data-privacy-peer]')].map(row=>
       [row.dataset.privacyPeer,row.querySelector('[data-pair-code]').textContent.trim()]))};
    });
   }));
   assert(new Set(reports.map(r=>r.self)).size===clients.length,'Participants must be distinct');
   assert(reports.every(r=>r.group===reports[0].group),'Roster codes differ');
   const pairs=new Set();
   for(const [i,r] of reports.entries())for(const other of reports.slice(i+1)){
    const code=r.pairs[other.self];
    assert(!!code&&code===other.pairs[r.self],'Pair verification differs');
    pairs.add(code);
   }
   assert(pairs.size===clients.length*peers/2,'Separate pairs must have independent codes');
   if(out&&peers===2)await clients[0].screenshot({path:out+'/protection.png',animations:'disabled',maskColor:'#8885ab',
    mask:[clients[0].locator('#frameLumo [data-call-code], #frameLumo [data-pair-code]')]});
   return {group:reports[0].group,firstPair:reports[0].pairs[reports[1].self]};
  }finally{
   await Promise.all(clients.map(p=>modal(p,'close')));
  }
 }
 try{
  step='profiles';
  const [a,b,c]=await Promise.all(['Alpha','Bravo','Charlie'].map(create));
  step='friends';await add(a,b,'Alpha');await add(a,c,'Alpha');
  await shot(a,'friends');await chat(a,'Bravo');await chat(b,'Alpha');
  if(!process.env.FR_ONLY_SHARE){
  step='emoji-only draft';
  const emoji=async()=>{await action(a,'smile','compose');await modal(a,'insert','🔥');};
  await emoji();
  await visible(a,'.composer .send-action[data-do=send]');
  assert.equal(await a.inputValue('#compose'),'🔥');
  await a.fill('#compose','а'.repeat(2999));await emoji();
  assert.equal((await a.inputValue('#compose')).length,2999,'A picker cannot exceed the editor limit or split an emoji');
  step='direct';
  await send(a,'Первое сообщение');await message(b,'Первое сообщение');await visible(a,'.entry .read');
  await send(b,'Привет от Bravo');await message(a,'Привет от Bravo');
  await a.hover('.history #m-1 .body-text');await action(a,'reply',1);await send(a,'Ответ на приветствие');
  await visible(b,'.entry .quote');
  await b.hover('.history #m-0 .body-text');await action(b,'smile',0);await modal(b,'react','0|🔥');
  await visible(a,'.entry .r-chip');await shot(a,'chats');
  step='attachment';
  await action(a,'attach');const file=a.waitForEvent('filechooser');await action(a,'attachFile');
  await (await file).setFiles({name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.alloc(34200,88)});
  await action(a,'send');await visible(b,'.entry .sent-file:has-text("fixture.txt")');
  step='photo';
  await action(a,'attach');const image=a.waitForEvent('filechooser');await action(a,'attachPhoto');
  await (await image).setFiles(require('node:path').resolve(__dirname,'../app/stream/assets/face-5.webp'));
  await action(a,'send');await visible(b,'.entry .picture img');
  step='voice note';
  await action(b,'record');await action(b,'allowNote');await visible(b,'.record-length:has-text("0:01")');await action(b,'stopNote');await action(b,'sendNote');
  await visible(a,'.note-voice');await action(a,'playNote');await visible(a,'.note-voice button[data-state=Pause]');
  await a.fill('#compose','Личный черновик');
  await nav(a,'chats');await action(a,'theme');await shot(a,'dark');await action(a,'theme');
  step='restart';
  await a.reload();await visible(a,'.note-voice');await message(a,'Привет от Bravo');
  assert.equal(await a.inputValue('#compose'),'Личный черновик');
  await visible(a,'.topbar .status.online');
  step='restart send';
  await a.bringToFront();await a.locator('#frameLumo .frStartup[open]').waitFor({state:'hidden'});
  await send(a,'После перезапуска');await message(a,'После перезапуска');
  step='restart receive';
  await b.locator('#frameLumo .history .entry:has-text("После перезапуска")').first().waitFor({timeout:25000});
  console.log('Messages OK: friends, DM, reply, read, reaction, file, voice note, draft, restart');
  step='camera permission and decline';
  await action(a,'video',null,'.topbar ');await visible(a,'[data-local-camera]');await shot(a,'camera');
  assert.equal(await b.evaluate(()=>fixture.cameras?.length||0),0);
  await modal(a,'startVideo');await visible(b,'#dialog[open] [data-do=accept]');await shot(b,'incoming');await modal(b,'decline');
  await a.waitForFunction(()=>fixture.cameras.every(t=>t.readyState==='ended'));
  await a.waitForTimeout(2700);
  step='video';
  await action(a,'video',null,'.topbar ');await modal(a,'startVideo');await visible(b,'#dialog[open] [data-do=accept]');
  assert.equal(await b.evaluate(()=>fixture.cameras?.length||0),0);
  await modal(b,'mediaRingCamera');
  if(!await b.locator('#frameLumo [data-local-camera]').count())await modal(b,'previewCam');
  await visible(b,'[data-local-camera]');await modal(b,'accept');
  for(const client of [a,b])await visible(client,'.dock [data-do=mic]:not(.off)');
  await Promise.all([a,b].map(p=>checkMedia(p,['video','audio'])));
  step='two-person verification';
  const initial=await callPrivacy([a,b]);
  await shot(a,'video');await action(a,'mediaZoom');await visible(a,'.board.focus');await action(a,'mediaLayout','grid');
  await chat(c,'Alpha');await chat(a,'Charlie');await send(a,'Привет от Alpha');await message(c,'Привет от Alpha');await shot(a,'mini');
  step='return to a live call from the journal';
  await nav(a,'calls');
  const back='[data-do=room][aria-label="Вернуться в разговор"]';
  const quick=a.locator('#frameLumo .frequent button:has-text("Bravo")');
  await quick.waitFor();await quick.click();
  await visible(a,'#popup [data-do=room]');await a.keyboard.press('Escape');
  for(const section of ['#dialog .call-choice']){
   if(section.startsWith('#dialog'))await action(a,'newCall');
   const row=a.locator('#frameLumo '+section+':has-text("Bravo")').first();
   await row.locator(back).waitFor();
   assert.equal(await row.locator('[data-do=join],[data-do=dial],[data-do=video]').count(),0);
   if(section.startsWith('#dialog'))await row.locator(back).click();
  }
  await visible(a,'.dock');await connected(a,1);
  step='third participant';
  await action(a,'voiceInvite');await modal(a,'voicePick');await modal(a,'addToVoice');await modal(c,'accept');
  await Promise.all([a,b,c].map(p=>connected(p,2)));
  await checkMedia(c,['video','audio'],2);
  step='three-person verification';
  const expanded=await callPrivacy([a,b,c]);
  assert(expanded.group!==initial.group,'Adding a participant must change the roster code');
  assert(expanded.firstPair===initial.firstPair,'The existing pair must retain its code');
  await action(a,'toggleChat',null,'.dock ');await visible(a,'.rail-chat');await shot(a,'group');await action(a,'toggleChat',null,'.dock ');
  assert.equal(await c.evaluate(()=>fixture.cameras?.length||0),0);
  step='verification after one participant leaves';
  await action(c,'leave');
  await Promise.all([a,b].map(p=>visible(p,'.call-heading .party:has-text("2")')));
  const restored=await callPrivacy([a,b]);
  assert(restored.group===initial.group&&restored.firstPair===initial.firstPair,'Original membership and pair codes were not restored');
  console.log('Call protection OK: DTLS-SRTP audio and video, matching roster and pair codes across join and leave');
  await action(a,'leave');
  await Promise.all([a,b].map(p=>p.waitForFunction(()=>fixture.cameras.every(t=>t.readyState==='ended'))));
  console.log('Calls OK: preview, decline, duplex video and Opus, mini, three participants, no camera, cleanup');
  step='group chat';
  await nav(a,'chats');await action(a,'composeChat');
  await a.locator('#dialog [data-do=select]').first().click();await a.locator('#dialog [data-do=select]').last().click();
  await a.fill('#threadName','Совместный чат');await modal(a,'makeThread');await send(a,'Одно сообщение для двух друзей');
  for(const client of [b,c]){await nav(client,'chats');await client.click('.thread-row:has-text("Совместный чат")');await message(client,'Одно сообщение для двух друзей')}
  await send(b,'Через группу');await message(c,'Через группу');
  await message(a,'Через группу');await shot(a,'thread');
  await action(a,'attach');await shot(a,'attachments');await a.keyboard.press('Escape');
  await action(a,'info');await shot(a,'info');await a.keyboard.press('Escape');
  await nav(a,'calls');await visible(a,'.past-call');await shot(a,'calls');
  step='channels';await nav(a,'channels');await action(a,'newgroup');await a.fill('#newName','Наша группа');await modal(a,'saveName');
  await action(a,'more');await action(a,'addMembers');await a.locator('#dialog [data-do=select]').first().click();
  await modal(a,'saveMembers');await action(a,'newchannel');
  await modal(a,'kind','voice');await a.fill('#newName','Игровая');await shot(a,'newchannel');await modal(a,'saveName');
  await action(a,'join');await visible(a,'.dock');
  await nav(b,'channels');await b.click('#frameLumo .channel-row:has-text("Игровая") [data-do=join]');
  await visible(b,'.dock');
  await connected(b,1);await connected(a,1);await shot(a,'audio');
  step='minimized channel conversation';
  await action(a,'minCall',null,'.call-heading ');await visible(a,'.voiceDeck');
  await visible(a,'.main-chat #compose');assert.equal(await a.locator('#frameLumo .dock').count(),0);
  await send(a,'Пишу в канале во время разговора');
  await action(b,'toggleChat',null,'.dock ');await message(b,'Пишу в канале во время разговора');
  await a.locator('#frameLumo [data-id="V07.toChannel"]').click();await visible(a,'.dock');
  await connected(a,1);await connected(b,1);

  await action(b,'leave');await action(a,'leave');
  console.log('Groups OK: membership, delivery to non-friends, channel creation and join');
  step='layout';
  await chat(a,'Bravo');
  for(const [width,height] of [[1280,720],[1440,900],[1920,1080],[820,660]]){
   await a.setViewportSize({width,height});
   for(let i=0;i<2;i++){
    await action(a,'theme');
    const bounds=await a.locator('#frameLumo .composer').boundingBox();
    assert(bounds&&bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=height+1);
    await shot(a,'size-'+width+'-'+i);
   }
  }
  await a.setViewportSize({width:1440,height:900});
  console.log('Layout OK: four sizes x two themes');
  }
  step='show in a call';await chat(b,'Alpha');await action(a,'video',null,'.topbar ');await modal(a,'startVideo');
  await modal(b,'accept');await checkMedia(b,'video');
  const hostAction=async name=>{
   await action(a,'mediaHost',null,'.player-controls ');
   await action(a,name,null,'#popup ');
  };
  const qualityDialog=async live=>{
   const gear=()=>live?hostAction('hostQuality'):modal(a,'streamSettings');
   const form=a.locator('#frameLumo #dialog[open].fr-quality-sheet');
   const field=name=>form.locator('#frVideo-'+name);
   await gear();await form.waitFor();
   assert.equal(await field('height').inputValue(),'1080');
   assert.equal(await field('fps').inputValue(),'60');
   assert.equal(await field('videoRate').inputValue(),'profile');
   assert.match(await form.locator('#frVideoSummary').textContent(),/14 Мбит\/с/);
   assert(await field('auto').isChecked());
   assert(await field('videoRate').isDisabled());
   if(live)assert(await field('videoCodec').isDisabled());
   await field('auto').click();
   await field('videoRate').selectOption('6800');
   assert.equal(await field('videoRate').inputValue(),'6800');
   assert.match(await form.locator('#frVideoSummary').textContent(),/6,8 Мбит\/с/);
   await shot(a,live?'quality-live':'quality-preview');
   // Cancel the manual draft. Reopen and submit the unchanged preset so
   // subsequent media tests still run with the original encoder settings.
   await modal(a,'close');await form.waitFor({state:'hidden'});
   await gear();await form.waitFor();
   assert(await field('auto').isChecked());
   assert.equal(await field('videoRate').inputValue(),'profile');
   await modal(a,'applyVideo');await form.waitFor({state:'hidden'});
   if(!live){
    await visible(a,'.fr-preview');
    assert.equal(await a.locator('#frameLumo #shareQuality').inputValue(),'balanced');
   }
  };
  const site=async()=>{
   await visible(a,'#dialog.siteEntry30 #url');
   await a.evaluate(()=>{window.open=(url,target,flags)=>{
    if(url!=='https://example.invalid/'||target!=='_blank'||flags!=='noopener,noreferrer')throw Error('Unexpected site');
    fixture.openedSite=true;
   };});
   await a.fill('#url','https://example.invalid/');await modal(a,'openSite');
   assert(await a.evaluate(()=>fixture.openedSite));
  };
  const source=async i=>{
   if(i!==1)await modal(a,'sourceTab',String(i));
   if(i===0)await visible(a,'#dialog [data-do=sounds][aria-checked=false]');
   if(i===2){
    await site();
    await a.evaluate(()=>fixture.tabSound=true);
    await visible(a,'#dialog [data-do=sounds][aria-checked=true]');
   }
   await shot(a,'choose'+i);await modal(a,'systemSource');await visible(a,'.fr-preview');await shot(a,'source'+i);
   if(i===2){step='quality before sharing';await qualityDialog(false);step='show in a call';}
   await modal(a,'start');await visible(a,'.fr-player');
  };
  await action(a,'share',null,'.dock ');
  // A personal broadcast remains independent of the call and excludes guests.
  await modal(a,'shareScope','private');
  await visible(a,'#dialog .destination:has-text("Bravo")');await source(2);
  await action(b,'watchShare');
  if(await Promise.race([b.waitForSelector('#relayNotice').then(()=>true),
    b.waitForFunction(()=>!!window.FrameLumoWatch.info()).then(()=>false)]))await b.click('#relayJoinAccept');
  assert.equal(await a.locator('#frameLumo .fr-request').count(),0,'No second admission prompt');
  const playing=async page=>page.waitForFunction(()=>{let v=fixture.film();return v&&v.currentTime>.4&&v.readyState>=2&&v.videoWidth>0});
  await playing(b);
  assert(await a.evaluate(()=>FrameLumoShare.state().sound&&fixture.tabTrack.readyState==='live'));
  await b.waitForFunction(async()=>{
   const v=fixture.film(),track=v?.srcObject?.getAudioTracks()[0];
   if(!track||v.muted||!v.volume||v.paused)return false;
   for(const pc of fixture.pcs)if(pc.getReceivers().some(r=>r.track===track)&&await fixture.report(pc))return true;
   return false;
  });
  await action(b,'volume',null,'.player-controls ');
  await b.waitForFunction(()=>fixture.film().muted&&!FrameLumoWatch.info().volume);
  await action(b,'volume',null,'.player-controls ');
  await b.waitForFunction(()=>!fixture.film().muted&&FrameLumoWatch.info().volume>0);
  console.log('Tab audio OK: enabled by default, incoming Opus on the actual player, mute and restore');
  await action(a,'toggleChat',null,'.dock ');await visible(a,'.rail-chat');
  await shot(a,'cowatch');await shot(b,'viewer');
  step='quality in a call';
  await hostAction('quality');await visible(a,'#popup [data-do=setquality][data-val=balanced]');
  await shot(a,'quality-quick');await a.keyboard.press('Escape');
  await qualityDialog(true);
  await b.locator('#frameLumo .fr-player').hover();
  await action(b,'mediaViewer',null,'.player-controls ');await visible(b,'#popup [data-do=shareStats]');
  assert.equal(await b.locator('#frameLumo #popup [data-do=setquality], #frameLumo #dialog[open].fr-quality-sheet').count(),0);
  await b.keyboard.press('Escape');await visible(a,'.dock');await playing(b);
  step='call guest without screen access';
  await action(a,'voiceInvite');await modal(a,'voicePick');await modal(a,'addToVoice');await modal(c,'accept');
  await connected(c,2);await checkMedia(c,'video');
  assert.equal(await c.locator('#frameLumo [data-do=watchShare], #frameLumo .fr-player').count(),0);
  await nav(c,'channels');await visible(c,'.channels-tree');
  assert.equal(await c.locator('#frameLumo .livecard, #frameLumo [data-do=watchShare]').count(),0);
  await action(c,'leave');await visible(a,'.call-heading .party:has-text("2")');
  step='mini player';await b.locator('#frameLumo .fr-player').hover();
  await action(b,'pip',null,'.player-controls ');await visible(b,'.fr-mini');await shot(b,'channels');await action(b,'room',null,'.fr-mini ');await playing(b);
  step='pause';await action(a,'mediaPauseOwn',null,'.player-controls ');await visible(b,'.fr-player.paused');
  await shot(b,'paused');await action(a,'mediaPauseOwn',null,'.player-controls ');await visible(b,'.fr-player:not(.paused)');
  step='replace source';
  await hostAction('edit');await visible(a,'#dialog.siteEntry30');await modal(a,'sourceTab','1');await source(0);
  await a.waitForFunction(()=>fixture.displays.length>=2&&fixture.displays[0].readyState==='ended'&&fixture.tabTrack.readyState==='ended');
  await visible(b,'.fr-player:not(.paused)');await playing(b);
  step='leave and keep screen';await action(a,'leave',null,'.dock ');
  await b.waitForFunction(()=>!document.getElementById('frameLumo').shadowRoot.querySelector('.dock'));
  await playing(b);await visible(b,'.fr-player');
  const time=await b.evaluate(()=>fixture.film().currentTime);
  await b.waitForFunction(time=>fixture.film()?.currentTime>time+.3,time);await shot(b,'stream');
  await action(a,'stop',null,'.capture ');
  await a.waitForFunction(()=>fixture.displays.every(t=>t.readyState==='ended'));
  await visible(b,'#compose');
  step='show without call';await chat(a,'Bravo');await action(a,'share',null,'.chatHead ');await source(1);
  await visible(b,'[data-do=watchShare]');await action(a,'stop',null,'.capture ');
  await a.waitForFunction(()=>fixture.displays.every(t=>t.readyState==='ended'));
  step='stop screen and keep call';
  await a.waitForTimeout(2700);
  await action(a,'join',null,'.topbar ');await modal(b,'accept');await connected(a,1);
  await action(a,'share',null,'.dock ');await source(1);
  await visible(b,'[data-do=watchShare]');await action(a,'stop',null,'.capture ');
  await a.waitForFunction(()=>fixture.displays.every(t=>t.readyState==='ended'));
  await visible(a,'.dock [data-do=share]');await visible(b,'.dock');await connected(b,1);
  await action(a,'leave',null,'.dock ');
  console.log('Share OK: browser, audience, pause, change to monitor, leave and continue, window without call');
  step='saved opt-out';
  await action(a,'settings');await visible(a,'#dialog [data-do=hideSound][aria-checked=false]');
  await modal(a,'hideSound');await a.keyboard.press('Escape');
  await a.reload();await a.waitForFunction(()=>!!window.discovery?.name);
  await chat(a,'Bravo');await visible(a,'.topbar .status.online');
  await action(a,'share',null,'.chatHead ');await modal(a,'sourceTab','2');await site();
  await visible(a,'#dialog [data-do=sounds][aria-checked=false]');
  await a.evaluate(()=>fixture.tabSound=true);await modal(a,'systemSource');await visible(a,'.fr-preview');
  assert(await a.evaluate(()=>!fixture.tabTrack&&!FrameLumoShare.state().hasSound));
  await a.keyboard.press('Escape');await a.waitForFunction(()=>FrameLumoShare.state().stage==='idle');
  console.log('Saved silent start OK: no source audio capture after reload');

  step='desktop panel access';await a.waitForSelector('#frameLumo .dock',{state:'hidden'});
  await action(a,'settings');await modal(a,'distribution');await visible(a,'#accessLimit');await a.keyboard.press('Escape');
  await action(a,'settings');await modal(a,'access');await visible(a,'[data-do=accessPin]');
  await modal(a,'accessHistory');await visible(a,'.access-log');await a.keyboard.press('Escape');
  assert.equal(await a.locator('#frameLumo [data-do=classic], #backToChats, #askFirst').count(),0);
  console.log('Settings OK: access and distribution in the main UI');
  assert.equal(errors.length,0);
 }catch(error){
  for(const [n,p] of pages)await shot(p,'error-'+n).catch(()=>{});
  const query=String(error.message).split('\n').find(line=>line.includes('waiting for locator'))||'';
  throw Error(step+' failed ('+error.name+', page errors: '+errors.length+') '+query.slice(0,180));
 }finally{server.close();await browser.close();}
};
run().catch(e=>{console.error(e.stack);process.exitCode=1});
