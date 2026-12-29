'use strict';
// Loopback only. Actual phone worker, codec, PCM and room peers. The
// synthetic receiver replaces the HTTP stream before any network request.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const feed=require('./PhoneFeed.cjs');
const decoder=fs.readFileSync(path.join(__dirname,'../app/stream/airplay.js'),'utf8');

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const loc=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>loc(p,q+':visible').click();
 const show=(p,q)=>loc(p,q).waitFor();
 const hide=(p,q)=>loc(p,q).waitFor({state:'hidden'});
 const action=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const nav=(p,v)=>click(p,'.navlist [data-val="'+v+'"]');
 const connected=(p,n)=>p.waitForFunction(n=>fixture.calls().length===n,n);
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
  await action(a,'filter','sent');await action(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);await action(a,'filter','all');
  await action(b,'filter','all');await show(b,'.friend-row .status.online');
 }
 const shot=async(p,name,sel='#app')=>{
  const out=process.env.FR_LUMO_OUT;
  if(out){fs.mkdirSync(out,{recursive:true});await loc(p,sel).screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
 };
 const dm=async(p,name)=>{await nav(p,'friends');await click(p,'.friend-row:has-text("'+name+'") [data-do=dm]');};
 const call=p=>click(p,'.topbar [data-do=join]');
 const accept=p=>click(p,'#dialog [data-do=accept]');
 const leave=async p=>{
  await click(p,'.dock [data-do=leave]');
  await click(p,'#dialog [data-do=mediaHang]');
 };
 const verify=async(p,n)=>{
  await connected(p,n);
  assert(await p.evaluate(()=>fixture.original.every(pc=>fixture.calls().includes(pc))));
 };
 let phase='profiles',a,b;
 const emit=data=>a.evaluate(value=>{const port=new BroadcastChannel('fr-air-test');port.postMessage(value);port.close();},data);
 const modal=key=>click(a,'#dialog [data-do='+key+']');
 const ready=async(android=false)=>{
  if(await a.locator('#frameLumo #method30').isVisible()){
   await a.locator('#frameLumo #method30').selectOption(android?'qr':'air');
   await click(a,'[data-open-receiver]');
  }
  const displays=await a.evaluate(()=>fixture.displays.length);
  await a.waitForSelector('#phoneBox[open]');
  await a.click(android?'#phoneDroid':'#phoneApple');
  await a.click('#phoneAction:enabled');
  if(android)await a.waitForSelector('#phoneBox[data-phase=qr]');
  else{
   await a.waitForSelector('#phoneBox[data-phase=ready]');await emit('select');
   await a.waitForSelector('#phoneBox[data-phase=pair]');assert.equal(await a.textContent('#phoneCode'),'0381');
   await emit('paired');await a.waitForSelector('#phoneBox[data-phase=paired]');
  }
  await emit('play');
  await a.waitForSelector('#phoneBox[data-phase=play]');
  await a.waitForFunction(()=>document.getElementById('phoneVideo').videoHeight>0);
  assert.equal(await a.textContent('#phoneCode'),'');
  assert.equal(await a.locator('#phoneQR').getAttribute('width'),'0');
  assert.equal(await a.evaluate(()=>fixture.displays.length),displays);
 };
 const viewing=async(vertical=true)=>{
  await show(b,'.fr-player');
  await b.waitForFunction(portrait=>{const v=fixture.film();return v&&v.currentTime>.3&&v.readyState>=2&&
   v.videoWidth>0&&(v.videoHeight>v.videoWidth)===portrait;},vertical);
 };
 const phoneTab=async()=>{
  await action(a,'sourceTab','3');await show(a,'.phone-picker');await modal('connectPhone');
 };
 const phonePreview=async()=>{
  await a.click('#phoneAction');await show(a,'#dialog .fr-preview');
  await show(a,'#dialog [data-do=start]:enabled');
  assert.equal(await a.isVisible('#who'),false);
  assert.equal(await a.isVisible('#shareSheet'),false);
  assert.equal(await a.isVisible('#phoneBox'),false);
  assert.equal(await a.evaluate(()=>document.getElementById('video').videoHeight>document.getElementById('video').videoWidth),true);
 };
 try{
  [a,b]=await Promise.all(['Алиса','Борис'].map(create));
  await a.route('**/stream/airplay.js',r=>r.fulfill({contentType:'text/javascript',body:feed+'\n'+decoder}));
  await a.route('**/video-phone-options',r=>r.fulfill({json:[{address:'192.168.0.10',label:'Тестовая сеть'}]}));
  await add(a,b);await dm(b,'Алиса');
  phase='iPhone from settings';
  await action(a,'settings');await action(a,'legacy','showPhone');await ready();
  await a.click('#phoneListen');await a.click('#phoneAction');
  await show(a,'#dialog [data-do=selectedFriends]');await modal('select');await modal('selectedFriends');
  await show(a,'#dialog [data-do=start]:enabled');await show(a,'.fr-preview-caption:has-text("iPhone")');
  await show(a,'#dialog [data-do=phoneMonitor][aria-label="Включить звук на ПК"]');
  await show(a,'#dialog [data-do=sounds][aria-checked=true]');
  await modal('sounds');await show(a,'#dialog [data-do=sounds][aria-checked=false]');
  assert.equal(await loc(b,'[data-do=watchShare],.fr-player').count(),0);
  await modal('sounds');await show(a,'#dialog [data-do=sounds][aria-checked=true]');
  await shot(a,'iphone','#dialog');await modal('start');await show(a,'.fr-player');
  await action(b,'watchShare');
  if(await Promise.race([b.waitForSelector('#relayNotice').then(()=>true),
    b.waitForFunction(()=>!!window.FrameLumoWatch.info()).then(()=>false)]))await b.click('#relayJoinAccept');
  assert.equal(await a.locator('#frameLumo .fr-request').count(),0,'No second admission prompt');
  await viewing();assert(await a.evaluate(()=>FrameLumoShare.state().sound&&!FrameLumoShare.state().phoneListening));
  await emit('bye');await hide(a,'.fr-player');await hide(b,'.fr-player');
  console.log('Phone settings OK: private portrait preview, choice of friends, independent audio, live video, disconnect');
  phase='Android in call';
  for(const p of [a,b])if(await p.locator('#frameLumo').getAttribute('data-theme')!=='night')await action(p,'theme');
  await call(a);await accept(b);
  for(const p of [a,b]){await connected(p,1);await p.evaluate(()=>{fixture.original=fixture.calls();});}
  await click(a,'.dock [data-do=share]');await action(a,'sourceTab','3');
  await show(a,'.phone-picker');
  const fit=()=>a.locator('#frameLumo .share-audience button,#frameLumo .source-tabs').evaluateAll(nodes=>
   nodes.length===3&&nodes.every(n=>n.scrollWidth<=n.clientWidth+1&&n.clientHeight<=45));
  assert(await fit(),'Source and audience tabs should fit on one line');
  await shot(a,'phone-source','#dialog');
  await modal('connectPhone');await click(a,'[data-open-receiver]');await a.click('#phoneCancel');await show(a,'.phone-picker');
  await modal('connectPhone');await ready(true);await phonePreview();
  await show(a,'.fr-preview-caption:has-text("Android")');
  await modal('phoneMonitor');await show(a,'#dialog [data-do=sounds][aria-checked=true]');await shot(a,'android','#dialog');
  assert.equal(await loc(b,'[data-do=watchShare],.fr-player').count(),0);
  await modal('start');await show(a,'.fr-player');await action(b,'watchShare');await viewing();await verify(b,1);
  await shot(b,'phone-viewer','.workspace');
  await click(a,'.capture [data-do=mediaPauseOwn]');await show(b,'.fr-player.paused');
  await click(a,'.capture [data-do=mediaPauseOwn]');await viewing();await verify(b,1);
  console.log('Android OK: phone tab, QR, cancel, audio, pause, verified voice and portrait playback');
  phase='phone to window';
  await click(a,'.capture [data-do=mediaHost]');await click(a,'#popup [data-do=edit]');await modal('systemSource');await show(a,'.fr-preview');await modal('start');
  await viewing(false);await verify(b,1);
  phase='swap window to iPhone';
  await click(a,'.capture [data-do=mediaHost]');await click(a,'#popup [data-do=edit]');await phoneTab();await ready();
  await show(b,'.fr-player.paused');await phonePreview();await show(b,'.fr-player.paused');
  await modal('start');await viewing(true);await verify(b,1);
  await emit('bye');await hide(a,'.fr-player');await hide(b,'.fr-player');await verify(a,1);await verify(b,1);
  assert(await a.evaluate(()=>fixture.displays.every(t=>t.readyState==='ended')));
  phase='Android without sound';
  await click(a,'.dock [data-do=share]');await phoneTab();await ready(true);
  await emit('silent');await a.waitForSelector('#phoneListen:disabled');
  await phonePreview();await show(a,'#dialog [data-do=sounds]:disabled');
  assert.equal(await loc(b,'[data-do=watchShare],.fr-player').count(),0);
  await modal('close');await a.waitForFunction(()=>FrameLumoShare.state().stage==='idle');
  await verify(b,1);
  console.log('Silent phone OK: no audio or publication on preview cancel');
  await leave(b);await connected(a,0);
  console.log('Source change OK: phone to window and back, pause during pairing, disconnect preserves voice');
  phase='iPhone in voice channel';
  for(const p of [a,b])if(await p.isVisible('#dismissFlash'))await p.click('#dismissFlash');
  await nav(a,'channels');await nav(b,'channels');
  await action(a,'newgroup');await a.fill('#newName','Свои');await action(a,'saveName');
  await action(a,'more');await action(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("Борис")');
  await action(a,'saveMembers');await click(a,'.group-block [data-do=newchannel]');
  await action(a,'kind','voice');await a.fill('#newName','Игровая');await action(a,'saveName');
  await click(a,'.voice-lobby [data-do=join]');await show(a,'.dock');
  await click(b,'.group-indent .channel-item:has-text("Игровая") [data-do=join]');
  for(const p of [a,b]){await connected(p,1);await p.evaluate(()=>{fixture.original=fixture.calls();});}
  await action(a,'settings');await action(a,'legacy','showPhone');await ready();await phonePreview();
  await show(a,'#dialog .destination:has-text("Игровая")');
  await click(a,'.reviewOptions30:not([open]) > summary');await action(a,'shareScope','private');await show(a,'#dialog [data-do=recipients]:enabled');
  await click(a,'.reviewOptions30:not([open]) > summary');await action(a,'shareScope','call');await show(a,'#dialog .destination:has-text("Всем участникам")');
  assert.equal(await loc(b,'[data-do=watchShare],.fr-player').count(),0);
  await modal('start');await show(a,'.fr-player');await action(b,'watchShare');await viewing();await verify(b,1);
  await shot(b,'phone-channel','.workspace');
  await emit('bye');await hide(b,'.fr-player');await verify(a,1);await verify(b,1);
  await leave(b);await connected(a,0);
  assert.deepEqual(errors,[]);
  console.log('Voice channel OK: iPhone from Settings, audience change, confirmed portrait stream and original voice peers');
 }catch(error){
  if(a)console.error(await a.evaluate(()=>({phase:document.getElementById('phoneBox').dataset.phase,
    dialog:document.getElementById('frameLumo')?.shadowRoot?.getElementById('dialogTitle')?.textContent,
    media:window.FrameLumoShare?.state().stage,hint:document.getElementById('phoneHint').textContent})).catch(()=>''));
  throw Error(phase+' failed: '+error.message.slice(0,410)+' at '+error.stack.split('\n').filter(line=>line.includes('LumoPhone.cjs:')).join(' '));
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
