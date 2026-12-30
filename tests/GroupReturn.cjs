'use strict';
// The creator invites exactly one friend, leaves and joins through the same
// named channel. --guest keeps the invitee outside the text group. --join
// tests ordinary member entry without the invitation. No fake admissions.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {open,friends,groupTab,act,modal,show,click,ui,dock,dockSelector}=require('./VoiceContinuity.cjs');
const guest=process.argv.includes('--guest'),join=process.argv.includes('--join');
const phoneHost=process.argv.includes('--phone-host');
assert(!guest||!join,'A guest needs an invitation');
assert(process.env.FR_FULL_WEB&&process.env.FR_DESKTOP_WEB);
const row='.group-indent .channel-item:has-text("Игровая")';
const sleep=ms=>new Promise(done=>setTimeout(done,ms));

async function enter(host,friend){
 await Promise.all([open(host,'Ведущий',phoneHost),open(friend,'Собеседник',!phoneHost)]);
 await friends(friend,host);
 for(const p of [host,friend]){
  await p.setViewportSize({width:1100,height:710});await groupTab(p);
 }
 await act(host,'newgroup');await host.fill('#newName','Группа');await modal(host,'saveName');
 if(!guest){
  await act(host,'more');await act(host,'addMembers');
  await click(host,'#dialog [data-do=select]:has-text("Собеседник")');
  await modal(host,'saveMembers');await show(friend,'.group-indent .channel-section.text');
 }
 if(!await ui(host,'.group-block [data-do=newchannel]').isVisible())await groupTab(host);
 await click(host,'.group-block [data-do=newchannel]');await click(host,'#dialog [data-do=kind][data-val=voice]');
 await host.fill('#newName','Игровая');await modal(host,'saveName');await show(host,'.voice-lobby');
 if(!await ui(host,row+' .jump').isVisible())await groupTab(host);
 await click(host,row+' .jump');await show(host,dockSelector);
 const sid=await host.evaluate(()=>voice.scope().sid);
 if(!guest)await show(friend,row+' .channel-person');
 if(join)await click(friend,row+' [data-do=join]');
 else{
  if(!await ui(host,'[data-do=voiceInvite]:visible').isVisible()){
   await dock(host,'mediaOptions');await act(host,'voiceInvite','#popup ');
  }else await act(host,'voiceInvite');
  await modal(host,'voicePick');await modal(host,'addToVoice');
  // Group calls require the separate camera/microphone confirmation.
  await show(friend,'#dialog[open] [data-do=accept]');
  if(await ui(friend,'#dialog[open].frIncoming').isVisible())await modal(friend,'accept');
  await click(friend,'#dialog[open] [data-camera-confirm][data-do=accept]');
 }
 await show(friend,dockSelector);
 return sid;
}

// Check advancing energy on real Opus audio from the verified remote id.
// No room title, cached avatar or advertised seat is sufficient evidence.
async function audible({sid,peer}){
 const scope=voice.scope();
 if(scope?.sid!==sid||scope.ids.length!==1||scope.ids[0]!==peer||
    !voice.member(sid,peer)||!voice.mediaActive(peer))return false;
 const root=document.getElementById('frameLumo').shadowRoot;
 const tiles=[...root.querySelectorAll('.tile[data-peer]')].filter(t=>t.getClientRects().length);
 if(tiles.length!==2||tiles.some(t=>t.querySelector('.reconnecting')))return false;
 const pcs=fixture.pcs.filter(pc=>pc.connectionState==='connected'&&pc.getReceivers().some(r=>r.track.kind==='audio'));
 if(pcs.length!==1)return false;
 const pc=pcs[0],identity=window.verifiedCallPeers?.get(pc);
 if(identity?.sid!==sid||identity.id!==peer||!pc.getSenders().some(s=>s.track?.kind==='audio'&&s.track.enabled))return false;
 const report=await fixture.report(pc);
 if(!report)return false;
 const previous=window.lastSample;
 if(previous?.pc!==pc){window.lastSample={pc,report};return false;}
 return report.packetsReceived>previous.report.packetsReceived&&report.totalAudioEnergy>previous.report.totalAudioEnergy;
}

async function hearBoth(pages,ids,sid){
 await Promise.all(pages.map(p=>p.evaluate(()=>{window.lastSample=null;})));
 const until=Date.now()+13000;
 do{
  if((await Promise.all(pages.map((p,i)=>p.evaluate(audible,{sid,peer:ids[1-i]})))).every(Boolean))return;
  await sleep(180);
 }while(Date.now()<until);
 throw Error('No two-way Opus or missing verified membership on the original call');
}

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const all=[];
 let phase='enter',sid,external=0;
 try{
  for(const [name,mobile] of [['Creator',phoneHost],['Friend',!phoneHost]]){
   all.push(await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined}));
  }
  const [host,friend]=all;
  for(const p of all)p.on('request',r=>{
   const u=new URL(r.url());if(/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1')external++;
  });
  sid=await enter(host,friend);
  const ids=await Promise.all(all.map(p=>p.evaluate(()=>network.me.id)));
  await hearBoth(all,ids,sid);
  console.log('PASS',guest?'invited non-member':join?'member via channel':'invited member','two authenticated directions');
  await friend.evaluate(()=>{window.originalInput=fixture.noise.at(-1).track;});
  for(let round=1;round<=(process.argv.includes('--repeat')?2:1);round++){
   phase='creator leaves';
   await dock(host,'leave');
   await host.waitForFunction(()=>!voice.scope()&&fixture.noise.every(n=>n.track.readyState==='ended'));
   await friend.waitForFunction(s=>voice.scope()?.sid===s&&voice.scope().ids.length===0&&
    voice.state().host===network.me.id,sid,{timeout:6000});
   phase='single remaining participant';
   if(!await ui(host,row+' [data-do=join]').isVisible())await groupTab(host);
   const single=row+' .channel-person:has-text("Собеседник")';
   const visible=await ui(host,single).waitFor({timeout:5000}).then(()=>true,()=>false);
   const count=await host.locator('#frameLumo '+row+' .seat-count').allTextContents();
   console.log('After creator leaves',JSON.stringify({round,visible,count,advertised:await host.evaluate(s=>
    voice.state().channels.some(c=>c.sid===s&&c.count===1),sid)}));
   assert(await friend.evaluate(s=>voice.scope()?.sid===s&&originalInput===fixture.noise.at(-1).track&&
    originalInput.readyState==='live',sid),'The remaining friend lost the call or microphone');
   phase='return via group';
   await click(host,row+' [data-do=join]');
   await host.waitForFunction(()=>!!voice.scope(),null,{timeout:7000});
   assert(await host.evaluate(s=>voice.scope()?.sid===s,sid),'The channel opened a second call instead of rejoining');
   await hearBoth(all,ids,sid);
   for(const p of all)assert(await p.evaluate(id=>voice.state().host===id,ids[1]),'Both screens must agree on a single successor');
   assert(visible&&count.includes('1/6'),'The creator could not see the remaining participant');
   assert(await friend.evaluate(()=>originalInput===fixture.noise.at(-1).track&&originalInput.readyState==='live'));
   if(guest)assert.equal(await friend.locator('#frameLumo .group-indent .channel-section.text').count(),0);
   console.log('PASS same SID, original remote microphone, two active participant tiles and advancing Opus in both directions');
  }
  phase='cleanup';
  await dock(host,'leave');
  await friend.waitForFunction(()=>voice.scope()?.ids.length===0);
  await host.waitForFunction(s=>voice.state().channels.some(c=>c.sid===s&&c.count===1),sid,{timeout:5000});
  await dock(friend,'leave');
  await host.waitForFunction(s=>!voice.state().channels.some(c=>c.sid===s),sid,{timeout:5000});
  for(const p of all)await p.waitForFunction(()=>!voice.scope()&&fixture.noise.every(n=>n.track.readyState==='ended'));
  assert.deepEqual(await all[phoneHost?0:1].evaluate(()=>testPushOps),[]);
  assert.equal(external,0,'External request during group return');
  assert.deepEqual(errors,[]);
  console.log('PASS final seat cleared, both clients released capture, no native push or external HTTP');
 }catch(e){
  console.error('Failed at',phase);
  for(const p of all)console.error(await p.evaluate(s=>({
   active:!!window.voice?.scope(),same:!!s&&voice.scope()?.sid===s,
   peers:window.voice?.scope()?.ids.length,owner:window.voice?.state()?.host===window.network?.me.id,
   events:window.events?.slice(-10)
  }),sid).catch(()=>null));
  throw e;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
