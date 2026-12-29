'use strict';
// A and C are not friends. B invites C to A's active call over real local
// WebRTC, then the clients publish independent synthetic video streams.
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
 let phase='profiles';
 try{
  const [a,b,c]=await Promise.all(['Алиса','Борис','Соня'].map(create));
  await add(b,a);await add(b,c);
  await dm(a,'Борис');await dm(c,'Борис');await call(a);await accept(b);
  for(const p of [a,b]){await connected(p,1);await p.evaluate(()=>{fixture.original=fixture.calls();});}
  phase='cancelled and declined second call';
  await call(c);await show(b,'.call-waiting');await shot(b,'waiting','.call-waiting');
  await click(c,'[data-do=cancelDial30]:has-text("Отменить")');await hide(b,'.call-waiting');
  await verify(b,1);await c.waitForTimeout(2600);
  await call(c);await action(b,'declineCaller');await hide(c,'[data-do=cancelDial30]');await verify(b,1);
  phase='direct call via participant';
  await c.waitForTimeout(2600);await call(c);
  await click(b,'[data-do=connectCaller]:has-text("Подключить к разговору")');
  await show(c,'#dialog:has-text("Вас приглашают в разговор")');await connected(c,0);await verify(b,1);
  await accept(c);await connected(c,2);await verify(b,2);await verify(a,2);
  await leave(c);await verify(b,1);await leave(a);await connected(b,0);
  console.log('Waiting direct call OK: cancel, decline, second consent, existing transports retained');
  phase='closed channel via participant';
  for(const p of [a,b,c])if(await p.isVisible('#dismissFlash'))await p.click('#dismissFlash');
  await nav(a,'channels');await nav(b,'channels');
  await action(a,'newgroup');await a.fill('#newName','Свои');await action(a,'saveName');
  await action(a,'more');await action(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("Борис")');
  await action(a,'saveMembers');await click(a,'.group-block [data-do=newchannel]');
  await action(a,'kind','voice');await a.fill('#newName','Игровая');await action(a,'saveName');
  await click(a,'.voice-lobby [data-do=join]');await show(a,'.dock');
  await click(b,'.group-indent .channel-item:has-text("Игровая") [data-do=join]');
  for(const p of [a,b]){await connected(p,1);await p.evaluate(()=>{fixture.original=fixture.calls();});}
  await show(b,'.dock [data-do=voiceInvite]:enabled');await c.waitForTimeout(2600);
  await dm(c,'Борис');await call(c);await show(b,'.call-waiting');
  await shot(b,'channel-call');await click(b,'[data-do=connectCaller]:has-text("Пригласить в канал")');
  await show(c,'#dialog:has-text("Вас приглашают в канал"):has-text("Игровая")');
  await shot(c,'confirm','#dialog');await connected(c,0);await accept(c);
  await connected(c,2);await verify(a,2);await verify(b,2);
  await show(c,'.call-heading:has-text("Игровая")');
  assert.equal(await loc(c,'.dock [data-do=toggleChat],#compose').count(),0);
  await c.evaluate(()=>{fixture.original=fixture.calls();});
  console.log('Waiting channel call OK: guest admitted to voice only after confirmation, no group chat');
  const publish=async p=>{
   await click(p,'.dock [data-do=share]');await show(p,'#dialog .destination:has-text("Всем участникам")');
   await click(p,'#dialog [data-do=systemSource]');await show(p,'.fr-preview');
   await click(p,'#dialog [data-do=start]');await show(p,'.capture [data-do=stop]');
  };
  const viewing=async(p,name)=>{
   await show(p,'.fr-player[aria-label*="'+name+'"]');
   await p.waitForFunction(()=>{const v=fixture.film();return v&&v.currentTime>.3&&v.readyState>=2&&v.videoWidth>0;});
   await verify(p,2);
  };
  const pick=async(p,name)=>{
   await click(p,'.board .call-offer:has-text("'+name+'") [data-do=watchShare]');
   if(await loc(p,'#dialog [data-do=confirmWatch]').isVisible())await action(p,'confirmWatch');
   await viewing(p,name);
  };
  phase='A broadcasts and guest watches';
  await publish(a);await click(c,'.call-offer [data-do=watchShare]');await viewing(c,'Алиса');
  phase='C starts a second screen while watching A';
  await publish(c);await viewing(c,'Алиса');
  await show(b,'.board .call-offer:has-text("Соня")');await show(b,'.board .call-offer:has-text("Алиса")');
  await shot(b,'choices','.board');
  phase='B switches from A to C';
  await pick(b,'Алиса');
  await b.evaluate(()=>{fixture.firstFilm=fixture.film().srcObject;});
  await pick(b,'Соня');await b.waitForFunction(()=>fixture.film().srcObject!==fixture.firstFilm);
  for(const [width,height] of [[820,660],[1280,720],[1440,900]]){
   await b.setViewportSize({width,height});
   await b.waitForFunction(()=>{
    const root=document.getElementById('frameLumo').shadowRoot;
    const rect=sel=>root.querySelector(sel)?.getBoundingClientRect();
    const panel=rect('.fr-player');
    const board=rect('.board'),bar=rect('.viewControls'),dock=rect('.stageDock');
    return panel?.height>100&&board&&panel.top>=board.top-1&&panel.bottom<=bar?.top+1&&bar.bottom<=dock?.top+1;
   });
  }
  await shot(b,'switcher','.workspace');
  await shot(b,'streams','.board');
  phase='full screen switching';
  await loc(b,'.fr-player').hover();
  await click(b,'.viewControls [data-do=focus]');await b.waitForFunction(()=>!!document.fullscreenElement);
  await click(b,'.viewControls [data-do=mediaViewer]');await click(b,'#popup [data-do=watchShare]:has-text("Алиса")');
  await viewing(b,'Алиса');assert(await b.evaluate(()=>!!document.fullscreenElement));
  await b.keyboard.press('Escape');await b.waitForFunction(()=>!document.fullscreenElement);
  phase='both publishers watch each other';
  await pick(a,'Соня');await viewing(c,'Алиса');
  await click(c,'.viewControls [data-do=mediaViewer]');await click(c,'#popup [data-do=myScreen]');await show(c,'.fr-player[aria-label="Ваш показ"]');
  await viewing(a,'Соня');await viewing(b,'Алиса');
  phase='one screen stops, other stays';
  await click(c,'.capture [data-do=stop]');
  await hide(b,'.board .call-offer:has-text("Соня")');await viewing(b,'Алиса');await show(a,'.fr-player[aria-label="Ваш показ"]');
  await verify(c,2);
  phase='publisher leaves';
  await leave(a);await hide(b,'.fr-player');await connected(b,1);await connected(c,1);
  await a.waitForFunction(()=>fixture.displays.every(t=>t.readyState==='ended'));
  await leave(c);await leave(b);
  console.log('Parallel video OK: guest publishing, simultaneous watch, switching, fullscreen, independent stop and cleanup');
  assert.deepEqual(errors,[]);
 }catch(error){
  throw Error(phase+' failed, '+error.message.slice(0,640)+' at '+error.stack.split('\n').filter(line=>line.includes('LumoTogether.cjs:')).join(' '));
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
