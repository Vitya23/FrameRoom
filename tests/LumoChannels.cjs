'use strict';
// Three isolated local profiles. Discovery and the clipboard are synthetic.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
// Optional integration with Fixtures.ps1. The version numbers are fixture
// labels, never the user's installed copy. One session stream plus update POSTs.
async function signedFixture(){
 const path=require('node:path'),root=path.resolve(__dirname,'../test-output');
 const dir=fs.mkdtempSync(path.join(root,'call-update-')),feed=path.join(dir,'feed');
 fs.mkdirSync(feed);
 for(const name of ['latest.json','FrameRoom.exe','FrameRoom.exe.sig'])
  fs.copyFileSync(path.join(root,'2.2.0',name),path.join(feed,name));
 const exe=path.join(dir,'FrameRoom.exe'),old=fs.readFileSync(path.join(root,'2.1.0/FrameRoom.exe'));
 const expected=fs.readFileSync(path.join(feed,'FrameRoom.exe'));
 fs.writeFileSync(exe,old);
 const host=require('node:child_process').spawn(exe,[],{windowsHide:true,env:{...process.env,FR_TEST_FEED:feed}});
 host.stderr.on('data',chunk=>console.error('Test host:',chunk.toString().split('\n')[0].slice(0,130)));
 const base=await new Promise((resolve,reject)=>{
  host.once('error',reject);host.once('exit',()=>reject(Error('TEST host exited')));
  host.stdout.once('data',data=>resolve(new URL(data.toString().trim())));
 });
 assert.equal(base.hostname,'127.0.0.1');assert.equal(base.protocol,'http:');
 // Match the single live desktop window required by PanelHost.Idle().
 // Do not open /hotkeys or ask the native host to start any device.
 const session=new AbortController();
 const events=await fetch(new URL('session',base),{signal:session.signal,redirect:'error'});
 assert.match(events.headers.get('content-type'),/event-stream/);
 const consume=events.body.pipeTo(new WritableStream({write(){}})).catch(()=>{});
 return {
  verify:changed=>assert(fs.readFileSync(exe).equals(changed?expected:old)),
  close:()=>{session.abort();if(host.exitCode===null)host.kill();return consume;},
  async forward(route,op,version){
   const headers={'X-Update':'1',Origin:base.origin};
   if(version)headers['X-Version']=version;
   try{
    const res=await fetch(new URL(op,base),{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(15000)});
    const json=await res.json();
    console.log('TEST',op,json.error||json.restarting||json.prepared||json.current);
    await route.fulfill({json});
   }catch(e){console.error('TEST',op,e.cause?.code||e.name,host.exitCode);await route.abort();}
  }
 };
}
async function run(){
 const {browser,server,participant,errors}=await openClients(),out=process.env.FR_LUMO_OUT;
 if(out)fs.mkdirSync(out,{recursive:true});
 let phase='profiles',native;
 const loc=(p,q)=>p.locator('#frameLumo '+q);
 const click=(p,q)=>loc(p,q+':visible').first().click();
 const action=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const visible=(p,q)=>loc(p,q).first().waitFor();
 const hidden=(p,q)=>loc(p,q).first().waitFor({state:'hidden'});
 const nav=(p,name)=>click(p,'.navlist [data-val="'+name+'"]');
 const connected=(p,n)=>p.waitForFunction(n=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio')).length===n,n);
 const shot=async(p,name,sel='.workspace')=>{
  if(out)await loc(p,sel).first().screenshot({path:out+'/'+name+'.png',animations:'disabled'});
 };
 async function create(name){
  const p=await participant(name);p.setDefaultTimeout(18000);await action(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await action(p,'avatar',String(({Алиса:3,Борис:1,Соня:7})[name]));
  await p.fill('#nickname',name);await action(p,'saveIdentity');
  await visible(p,'.my-face .status.online');await p.waitForFunction(()=>!!window.discovery?.name);
  await nav(p,'friends');return p;
 }
 async function add(a,b){
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
  await action(a,'filter','all');await action(b,'filter','all');
  await visible(b,'.friend-row .status.online');
 }
 async function groupMember(a,name){
  await action(a,'more');await action(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("'+name+'")');
  await action(a,'saveMembers');
 }
 async function toggle(a){
  await click(a,'.group-indent [data-do=channelAccess]');await action(a,'toggleAccess');await action(a,'saveAccess');
 }
 const leave=async p=>{await click(p,'.dock [data-do=leave]');await click(p,'#dialog [data-do=mediaHang]');};
 const channel='.group-indent .channel-item:has-text("Игровая")';
 const text='.group-indent .channel-section.text', cinema='.group-indent .channel-section.stream';
 try{
  const [a,b,c]=await Promise.all(['Алиса','Борис','Соня'].map(create));
  await add(a,b);await add(a,c);
  phase='paste image';
  await click(a,'.friend-row:has-text("Борис") [data-do=dm]');await click(b,'.friend-row [data-do=dm]');
  await action(a,'attach');
  assert.deepEqual(await loc(a,'#dialog.attach30 .sheet-content button').evaluateAll(nodes=>nodes.map(b=>b.dataset.do)),['attachPhoto','attachFile','pasteShot']);
  await a.keyboard.press('Escape');await a.fill('#compose','Снимок в сообщении');
  await a.evaluate(async()=>{
   const canvas=document.createElement('canvas');canvas.width=600;canvas.height=300;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#6b4cf6';ctx.fillRect(0,0,600,300);
   const png=await new Promise(resolve=>canvas.toBlob(resolve));
   Object.defineProperty(navigator,'clipboard',{value:{read:async()=>[{types:['image/png'],getType:async()=>png}]}});
   const data=new DataTransfer();data.items.add(new File([png],'example.png',{type:'image/png'}));
   const el=document.getElementById('frameLumo').shadowRoot.getElementById('compose');
   if(el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true})))throw Error('paste not handled');
  });
  await visible(a,'.composer .reply-preview img');assert.equal(await loc(b,'.history article').count(),0);
  assert.equal(await a.evaluate(()=>window.FrameLumoCanRestart()),false);
  await action(a,'removeFile');await action(a,'attach');await action(a,'pasteShot');
  await visible(a,'.composer .reply-preview img');await shot(a,'screenshot-draft','.composer');
  await a.press('#compose','Enter');await visible(b,'.entry:has-text("Снимок в сообщении") .picture img');
  await b.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelector('.picture img')?.naturalWidth===600);
  console.log('Clipboard OK: paste, menu, preview, cancel, caption and remote image');
  phase='closed';
  for(const tab of [a,b,c])await nav(tab,'channels');
  await action(a,'newgroup');await a.fill('#newName','Друзья');await action(a,'saveName');
  await groupMember(a,'Борис');
  phase='text and broadcast are separate';
  await visible(a,'.main-chat');await visible(b,text);
  assert.equal(await loc(a,'.topbar .dial-tools,.topbar [data-do=join],.topbar [data-do=video]').count(),0);
  await action(a,'more');
  assert.equal(await loc(a,'#popup [data-do=share],#popup [data-do=site]').count(),0);
  await click(a,'#popup [data-do=info]');await visible(a,'.info-pane');
  assert.equal(await loc(a,'.info-pane [data-do=share],.info-pane [data-do=site]').count(),0);
  await click(a,'.info-pane [data-do=info]');
  await click(a,'.group-block [data-do=newchannel]');await action(a,'kind','stream');
  await a.fill('#newName','Кинозал');await action(a,'saveName');
  await visible(a,'.no-broadcast [data-do=share]');await visible(a,cinema);
  assert.equal(await loc(a,'.workspace [data-do=join],.workspace [data-do=video],.dock').count(),0);
  await click(a,'.group-block [data-do=newchannel]');
  await action(a,'kind','voice');await a.fill('#newName','Игровая');
  assert.equal(await loc(a,'#dialog [data-do=toggleAccess]').getAttribute('aria-checked'),'false');
  await action(a,'saveName');await visible(a,'.voice-lobby');
  await click(a,channel+' .jump');await visible(a,'.dock');await hidden(a,'.rail-chat');
  await visible(a,'.sidebar .channel-section.voice');
  await click(a,text+' .jump');await visible(a,'.voiceDeck');await visible(a,'.main-chat');
  await visible(a,'.rail-profile [data-do=mic]');
  assert(await loc(a,'.voiceDeck').evaluate(strip=>{
   const root=strip.getRootNode(),panel=root.querySelector('.profileLine').getBoundingClientRect();
   const row=strip.getBoundingClientRect(),list=root.querySelector('.channels-tree').getBoundingClientRect();
   return row.top>=list.bottom-1&&row.bottom<=panel.top+1&&panel.top-row.bottom<18&&Math.abs(row.left-panel.left)<14;
  }),'The return-to-channel row must sit between the scrollable list and profile');
  assert.equal(await loc(a,'.dial-tools').count(),0);
  await a.fill('#compose','@Бо');await visible(a,'#mentionList [aria-selected=true]');
  await shot(a,'mention-picker','#app');
  await a.press('#compose','Enter');assert.match(await a.inputValue('#compose'),/^@Борис /);
  await a.keyboard.insertText('заходи в «Игровую»');await a.press('#compose','Enter');
  await visible(b,text+' .mention-badge');
  await click(b,text+' .jump');await visible(b,'.mention-self');await hidden(b,text+' .mention-badge');
  await visible(a,'.entry:has-text("заходи")');
  await action(a,'theme');await shot(a,'text-channel','#app');
  await click(a,channel+' .jump');await visible(a,'.dock');
  await click(a,channel+' [data-do=channelChat]');await visible(a,'.rail-chat');
  await click(a,'.dock [data-do=toggleChat]');await hidden(a,'.rail-chat');
  await click(b,channel+' [data-do=channelChat]');await visible(b,'.history');await visible(b,'#compose');await visible(b,'.voice-lobby');
  assert.equal(await loc(b,'.dock,.voiceDeck,.voice-lobby [data-do=share]').count(),0);
  console.log('Channels OK: text only, stream only, voice in one click, optional chat, tagged recipient, background voice');
  await visible(b,channel+' .channel-person:has-text("Алиса")');assert.equal(await loc(c,'[data-do=joinFriend]').count(),0);
  phase='public';
  await nav(a,'channels');await toggle(a);
  await visible(c,'.channels-tree [data-do=joinFriend]');await shot(c,'open','.channels-tree');
  await click(b,channel+' [data-do=join]');await connected(b,1);
  await visible(c,'.channels-tree .channel-person:has-text("Борис")');
  await click(c,'.channels-tree [data-do=joinFriend]');await connected(c,2);await connected(a,2);
  assert.equal(await loc(c,'#compose,.dock [data-do=toggleChat]').count(),0);
  phase='current channel for guests and folded groups';
  const current='.channels-tree .current-channel',alice=current+' .channel-person:has-text("Алиса")';
  await click(c,alice);await visible(c,'#popup #participantVolume');
  await c.keyboard.press('Escape');await hidden(c,'#popup .participant-menu');
  assert(await loc(c,alice).evaluate(el=>el.getRootNode().activeElement===el));
  const peers=await c.evaluateHandle(()=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio')));
  await click(c,'.call-heading [data-do=minCall]');await visible(c,'.voiceDeck');
  await click(c,current+' .jump[data-do=room]');await visible(c,'.dock');
  assert(await peers.evaluate(list=>list.length===2&&list.every(pc=>pc.connectionState==='connected')));
  await peers.dispose();
  assert.equal(await loc(c,'#compose,.dock [data-do=toggleChat]').count(),0);
  const group='.groupCover .group-title';
  await hidden(b,current);
  await click(b,group);await visible(b,alice);await hidden(b,channel);
  await click(b,group);await hidden(b,current);await visible(b,channel+' .channel-person:has-text("Алиса")');
  await visible(a,channel+' .channel-person:has-text("Соня")');await shot(a,'roster','.sidebar');
  await leave(c);await connected(a,1);await visible(c,'.channels-tree [data-do=joinFriend]');
  await toggle(a);await hidden(c,'[data-do=joinFriend]');
  phase='watch window in voice channel';
  await click(a,channel+' .jump');await visible(a,'.dock');await visible(b,'.dock');await connected(b,1);
  // Keep the exact original voice transport, not a count that can include
  // a new audio receiver created by screen sharing.
  const voice=await b.evaluateHandle(()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio')));
  const sameVoice=async()=>assert(await voice.evaluate(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio'&&t.track.readyState==='live')));
  await click(a,'.dock [data-do=share]');await visible(a,'#dialog:has-text("Борис")');
  await click(a,'#dialog [data-do=systemSource]');await visible(a,'.fr-preview');
  await click(a,'#dialog [data-do=start]');await visible(a,'.fr-player');
  await visible(b,'.board .call-offer [data-do=watchShare]');
  await b.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelector('.call-offer img[data-screen]')?.naturalWidth>0);
  assert(await loc(b,'.call-offer img[data-screen]').first().evaluate(img=>img.naturalWidth<=320&&img.naturalHeight<=180));
  assert(!await b.evaluate(()=>!!fixture.film()?.srcObject),'Poster must not open the player');
  await click(b,'.call-offer [data-do=watchShare]');
  await visible(b,'.player-controls [data-do=leaveShare]');
  // 3.0 places the only player strip inside the enlarged tile. In grid
  // mode it stays outside the tile. Neither mode should duplicate the action.
  assert.equal(await loc(b,'[data-do=leaveShare]').count(),1);
  assert.equal(await loc(b,'.fr-player [data-do=leaveShare]').count(),
   await loc(b,'.fr-player .pinnedControls30').count());
  // In-call screens are available to verified participants with no separate
  // friend invite or relay prompt. The viewer still opts in explicitly.
  assert.equal(await loc(a,'.fr-request').count(),0);
  const playing=()=>b.waitForFunction(()=>{const v=fixture.film();return v&&v.currentTime>.4&&v.readyState>=2&&v.videoWidth>0;});
  await playing();await sameVoice();await b.bringToFront();
  if(!await loc(b,'.rail-chat').isVisible())await click(b,'.dock [data-do=toggleChat]');
  await visible(b,'.rail-chat');
  const full=async()=>{
   await b.waitForFunction(()=>{
    const r=document.getElementById('frameLumo').shadowRoot.querySelector('.fr-player')?.getBoundingClientRect();
    return document.fullscreenElement===document.documentElement&&r&&Math.abs(r.x)<1&&Math.abs(r.y)<1&&
     Math.abs(r.width-innerWidth)<1&&Math.abs(r.height-innerHeight)<1;
   });
   await sameVoice();
   const at=await b.evaluate(()=>fixture.film().currentTime);
   await b.waitForFunction(t=>fixture.film()?.currentTime>t+.12,at);
  };
  const normal=async()=>{
   await b.waitForFunction(()=>!document.fullscreenElement);
   await visible(b,'.rail-chat');await visible(b,'.dock');await sameVoice();
  };
  phase='voice channel fullscreen button and Escape';
  await loc(b,'.fr-player').hover();await click(b,'.player-controls [data-do=focus]');await full();
  // Cursor parked over the controls must not leave permanent black bars.
  await loc(b,'.player-controls [data-do=focus]').hover();
  await visible(b,'.fr-player.fr-quiet');
  await b.waitForFunction(()=>getComputedStyle(document.querySelector('#frameLumo').shadowRoot.querySelector('.player-controls')).opacity==='0');
  const quiet=await b.evaluate(()=>fixture.videoProjection.viewport('watch'));
  assert.deepEqual(quiet.slice(4),[0,0]);
  assert(Math.abs(quiet[2]/quiet[3]-16/9)<.01&&Math.abs(quiet[2]-1440)<1);
  assert(Math.abs(quiet[1]*2+quiet[3]-900)<1,'Center the whole 16:9 frame in a 16:10 window');
  await shot(b,'channel-fullscreen','.fr-player');
  await b.mouse.move(612,410);await visible(b,'.fr-player:not(.fr-quiet)');
  const overlay=await b.evaluate(()=>fixture.videoProjection.viewport('watch'));
  assert.deepEqual(overlay.slice(0,6),quiet,'Controls must not crop or resize the picture');
  assert(overlay.length>=12&&(overlay.length-7)%5===0,'Only cut out individual controls from the native surface');
  await b.keyboard.press('Escape');await normal();await playing();
  phase='voice channel fullscreen shortcuts';
  await b.keyboard.press('f');await full();await b.keyboard.press('f');await normal();
  await b.keyboard.press('F11');await full();await b.keyboard.press('F11');await normal();
  await loc(b,'.fr-player').dblclick();await full();
  await b.evaluate(()=>document.exitFullscreen());await normal();
  phase='end viewing in fullscreen, keep voice and the broadcast';
  await b.keyboard.press('f');await full();
  await click(b,'.player-controls [data-do=leaveShare]');await normal();await hidden(b,'.fr-player');
  await visible(a,'.capture [data-do=stop]');await sameVoice();
  await click(b,'.call-offer [data-do=watchShare]');await playing();
  phase='stop screen while voice channel is fullscreen';
  await b.keyboard.press('f');await full();
  await click(a,'.capture [data-do=stop]');
  await hidden(b,'.fr-player');await normal();await visible(b,'.call-body:not(.on-air)');
  await connected(a,1);await connected(b,1);await voice.dispose();
  await nav(a,'channels');await visible(a,'.voiceDeck');
  console.log('Voice channel OK: live frames, fullscreen bounds, Escape, F, chat and uninterrupted voice after stop');
  phase='leave private voice channel';
  await visible(b,'.dock');await leave(b);await click(a,'.voiceDeck [data-do=leave]');await action(a,'mediaHang');await connected(b,0);
  console.log('Directory OK: group-only, friends of starter, 3 seats, restricted chat, live closing');
  phase='group peers without mutual friendship';
  await nav(b,'channels');await click(b,channel+' .jump');await visible(b,'.dock');
  await visible(a,channel+' .channel-person:has-text("Борис")');
  await click(a,text+' .jump');await groupMember(a,'Соня');
  await visible(c,channel+' .access-badge:has-text("Закрытый")');
  await visible(c,channel+' .channel-person:has-text("Борис")');await click(c,channel+' [data-do=join]');
  await connected(b,1);await connected(c,1);
  await visible(c,'.dock [data-do=mic]:not(.off)');await require('./AndroidFull.cjs').pollRtc(b,async()=>{
   for(const pc of fixture.pcs)if(pc.connectionState==='connected'&&await fixture.report(pc))return true;
   return false;
  });
  await leave(b);await visible(c,'.dock');await visible(a,channel+' .channel-person:has-text("Соня")');
  console.log('Group OK: non-friends joined, real Opus, host handoff');
  phase='update while in a channel';
  if(process.env.FR_CALL_HANDOFF==='1')native=await signedFixture();
  const actions=[],version=native?'2.2.0':'2.3.3';
  await c.route(/\/(check|prepare|apply|install|version|discard)$/,async route=>{
   const req=route.request(),op=new URL(req.url()).pathname.slice(1);
   actions.push([op,req.headers()['x-version'],req.postData()]);
   if(native)return native.forward(route,op,req.headers()['x-version']);
   await route.fulfill({json:op==='check'?{current:'2.3.2',available:true,latest:version}:
     op==='prepare'?{version,prepared:true}:{error:'busy'}});
  });
  await action(c,'settings');await action(c,'legacy','updatesButton');
  await c.waitForSelector('#updateDialog[open]');
  await c.waitForSelector('#installButton:enabled:visible');
  assert.match(await c.textContent('#installButton'),/^Установить после разговора$/);
  await c.click('#installButton');await c.waitForSelector('#updateDialog[data-state=ready]');
  if(out)await c.locator('#updateDialog').screenshot({path:out+'/after-call.png'});
  await c.click('#updateClose');await visible(c,'.dock');
  if(native){await c.waitForTimeout(4250);native.verify(false);await visible(c,'.dock');}
  assert.deepEqual(actions.map(a=>a[0]),['check','prepare']);
  await leave(c);await hidden(a,channel+' .channel-person');
  await c.waitForFunction(()=>window.FrameLumoCanRestart());
  for(let i=0;i<55&&actions.length<3;i++)await c.waitForTimeout(100);
  assert.deepEqual(actions[2],['apply',version,null]);
  if(native){
   await c.waitForSelector('#updatesText:has-text("Обновлено")',{state:'attached',timeout:22000});
   native.verify(true);
   await c.waitForFunction(()=>!!window.discovery?.name);
   console.log('Signed TEST handoff OK: executable untouched during call, verified replacement and reload');
  }
  assert.deepEqual(errors,[]);console.log('Call update UI OK: settings, prepare, leave naturally, idle apply');
 }catch(error){console.error('Phase:',phase);throw error;}
 finally{await browser.close();server.close();native?.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,850));process.exitCode=1;});
