'use strict';
// Real friend admission, group invitation and authenticated media. Only the
// radio event, signalling service, local ports and microphone are synthetic.
// --legacy exercises the pre-heartbeat release with two lost roster updates.
// Add --drop-three to reproduce the old missed-roster failure on that build.
// The default requires the new health protocol to recover after all three
// initial sends fail. --size=3..6 and --phone-host vary the topology.
// --auto-sender also disconnects one sender without asking for a repair.
// --reverse blocks one desktop direction and drops the first voice
// lookup in the opposite direction. Group chat starts before the call.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {open,friends,groupTab,act,modal,show,click,ui,dock,dockSelector}=require('./VoiceContinuity.cjs');
const legacy=process.argv.includes('--legacy'),phoneHost=process.argv.includes('--phone-host');
const size=Number(process.argv.find(a=>a.startsWith('--size='))?.slice(7)||6);
assert(Number.isInteger(size)&&size>=3&&size<=6);
assert(process.env.FR_DESKTOP_WEB&&process.env.FR_FULL_WEB,'Specify Windows and full Android web roots');
const names=['Ведущий','Второй','Третий','Четвёртый','Пятый','Шестой'].slice(0,size);
const phones=[phoneHost,!phoneHost,true,false,true,false];
const row='.group-indent .channel-item:has-text("Игровая")';

async function assemble(all,reverse){
 const [host]=all;
 await Promise.all(all.map((p,i)=>open(p,names[i],phones[i])));
 for(const [i,p] of all.entries()){
  if(!i)continue;
  if(i>1)await groupTab(host,'friends');
  await friends(p,host);
 }
 await Promise.all(all.map(async p=>{
  await p.setViewportSize({width:1100,height:710});
  await groupTab(p);
 }));
 await act(host,'newgroup');await host.fill('#newName','Группа');await modal(host,'saveName');
 await act(host,'more');await act(host,'addMembers');
 for(const name of names.slice(1))await click(host,'#dialog [data-do=select]:has-text("'+name+'")');
 // Group chat discovery can precede the voice lobby. Start the network
 // fault before the first member sees their authenticated invitation.
 if(all.length===6&&process.argv.includes('--reverse')){
  const ids=await Promise.all(all.map(p=>p.evaluate(()=>network.me.id)));
  const [first,other]=[3,5].sort((a,b)=>ids[a]<ids[b]?-1:1);
  reverse.answer=all[other];
  await reverse.answer.evaluate(id=>{
   const proto=VDONinjaSDK.prototype,view=proto.view;
   let attempts=0;
   proto.view=async function(stream,...args){
    if(stream==='pf4'+id){
     if(!network.cb.pending(id))return;
     if(++attempts===1)return;
    }
    return view.call(this,stream,...args);
   };
   window.restoreAnswer=()=>{proto.view=view;return attempts;};
  },ids[first]);
  reverse.page=all[first];
  await reverse.page.evaluate(id=>{
   const proto=VDONinjaSDK.prototype,view=proto.view;
   window.blockedCalls=0;
   proto.view=async function(stream,...args){
    if(stream==='pf4'+id){blockedCalls++;return;}
    return view.call(this,stream,...args);
   };
   window.restoreDial=()=>{proto.view=view;return blockedCalls;};
  },ids[other]);
 }
 await modal(host,'saveMembers');
 await Promise.all(all.slice(1).map(p=>show(p,'.group-indent .channel-section.text')));
 if(!await ui(host,'.group-block [data-do=newchannel]').isVisible())await groupTab(host);
 await click(host,'.group-block [data-do=newchannel]');await click(host,'#dialog [data-do=kind][data-val=voice]');
 await host.fill('#newName','Игровая');await modal(host,'saveName');await show(host,'.voice-lobby');
 if(!await ui(host,row+' .jump').isVisible())await groupTab(host);
 await click(host,row+' .jump');await show(host,dockSelector);
 await Promise.all(all.slice(1).map(p=>show(p,row+' .channel-person')));
 return host.evaluate(()=>voice.scope().sid);
}

// Each fresh checkpoint requires *new* audible Opus, not a nonzero total
// left over from an earlier connection. Unverified PCs never count.
async function live({ids,sid,host,stage}){
 const n=ids.length,me=network.me.id,others=ids.filter(id=>id!==me);
 const scope=voice.scope(),peers=scope?.ids||[];
 const pcs=fixture.pcs.filter(pc=>pc.connectionState==='connected'&&pc.getReceivers().some(r=>r.track.kind==='audio'));
 const report=window.checkpoint={stage,seats:peers.length,media:pcs.length,ready:0,advancing:0};
 if(scope?.sid!==sid||voice.state().host!==host||peers.length!==n-1||pcs.length!==n-1||
    !others.every(id=>peers.includes(id)&&voice.member(sid,id)&&voice.mediaActive(id)&&!voice.recovering(id)))return false;
 const root=document.getElementById('frameLumo').shadowRoot;
 const tiles=[...root.querySelectorAll('.peerTile,.phTile')].filter(t=>t.getClientRects().length);
 const channel=[...root.querySelectorAll('.channel-item')].find(el=>el.innerText.includes('Игровая'));
 const count=channel?.querySelector('.seat-count');
 report.tiles=tiles.length;report.count=count?.textContent.trim();
 if(tiles.length!==n||new Set(tiles.map(t=>t.dataset.peer)).size!==n||
    tiles.some(t=>!t.hasAttribute('data-peer')||t.querySelector('.reconnecting')||/Подключение|Восстановление/.test(t.innerText))||
    channel?.querySelector('.channel-person.connecting')||count&&report.count!==n+'/6')return false;
 if(window.measureStage!==stage){window.measureStage=stage;window.initialStats=new WeakMap();}
 const unseen=new Set(others);
 await Promise.all(pcs.map(async pc=>{
  const target=window.verifiedCallPeers?.get(pc);
  if(target?.sid!==sid||!unseen.delete(target.id))return;
  const tx=pc.getSenders().find(s=>s.track?.kind==='audio')?.track;
  const rx=pc.getReceivers().find(r=>r.track.kind==='audio')?.track;
  if(!tx?.enabled||tx.readyState!=='live'||rx?.readyState!=='live'||rx.muted)return;
  const stats=await pc.getStats(),rows=[...stats.values()];
  const opus=r=>r.kind==='audio'&&/^audio\/opus$/i.test(stats.get(r.codecId)?.mimeType);
  const incoming=rows.find(r=>r.type==='inbound-rtp'&&opus(r)),outgoing=rows.find(r=>r.type==='outbound-rtp'&&opus(r));
  const path=stats.get(incoming?.transportId);
  if(!incoming||!outgoing||path?.dtlsState!=='connected'||!path.srtpCipher||!path.selectedCandidatePairId)return;
  report.ready++;
  const first=initialStats.get(pc);
  if(!first){initialStats.set(pc,{incoming,outgoing});return;}
  if(incoming.packetsReceived>first.incoming.packetsReceived&&incoming.totalAudioEnergy>first.incoming.totalAudioEnergy&&
     outgoing.packetsSent>first.outgoing.packetsSent)report.advancing++;
 }));
 return !unseen.size&&report.advancing===n-1;
}

// Hold actual references to the first pair, then to the surviving pairs
// before handoff. A fast reconnect cannot masquerade as continuity.
async function pin(pages,allowed,except=[]){
 await Promise.all(pages.map(p=>p.evaluate(({allowed,except})=>{
  const me=network.me.id;
  const protect=allowed.filter(id=>allowed.includes(me)&&id!==me&&(!except.includes(me)||!except.includes(id)));
  const input=fixture.noise.at(-1).track;
  window.protectedInput=input;
  window.protectedPairs=fixture.pcs.filter(pc=>pc.connectionState==='connected'&&verifiedCallPeers.has(pc)).flatMap(pc=>{
   const id=verifiedCallPeers.get(pc).id;
   if(!protect.includes(id))return [];
   const link=network.links.get(id),tx=pc.getSenders().find(s=>s.track?.kind==='audio').track;
   const marker={id,pc,link,tx,input,losses:0};
   pc.addEventListener('connectionstatechange',()=>{if(pc.connectionState!=='connected')marker.losses++;});
   link.dc.addEventListener('close',()=>marker.losses++);
   return [marker];
  });
  if(protectedPairs.length!==protect.length)throw Error('Missing protected pair');
 },{allowed,except})));
}

async function intact(pages){
 for(const p of pages)assert(await p.evaluate(()=>!window.protectedPairs||protectedInput===fixture.noise.at(-1).track&&
  protectedInput.readyState==='live'&&protectedPairs.every(({id,pc,link,tx,input,losses})=>
  !losses&&pc.connectionState==='connected'&&network.links.get(id)===link&&link.dc.readyState==='open'&&
  pc.getSenders().some(s=>s.track===tx&&tx.enabled&&tx.readyState==='live')&&
  input===fixture.noise.at(-1).track&&input.readyState==='live')),'A healthy pair or its microphone was replaced');
}

async function verifyHealth(pages,ids,sid,label){
 const pairs=ids.length*(ids.length-1)/2;
 await Promise.all(pages.map(p=>p.waitForFunction(({ids,sid,pairs})=>{
  const h=voice.health(sid),self=network.me.id;
  if(!h)return false;
  window.healthReport={members:h.members,connected:h.connected,pairs:h.pairs,sync:h.sync,unknown:h.unknown,
   rx:h.peers.map(p=>p.rx),tx:h.peers.map(p=>p.tx)};
  const actual=new Set();
  for(const {a,b} of h.links){
   if(!ids.includes(a)||!ids.includes(b)||a===b)return false;
   actual.add([a,b].sort().join('/'));
  }
  return h.sid===sid&&h.members===ids.length&&h.pairs===pairs&&h.connected===pairs&&h.unknown===0&&
   h.sync==='ok'&&h.links.length===pairs&&actual.size===pairs&&h.peers.length===ids.length-1&&
   ids.every(id=>id===self||h.peers.some(q=>q.id===id&&q.route==='P2P'&&q.rx==='ok'&&q.tx==='ok'));
 },{ids,sid,pairs},{timeout:18000,polling:220})));
 for(const p of pages){
  assert(await p.evaluate(({ids,sid,names})=>{
   const text=voice.healthText(sid);
   return typeof text==='string'&&text.length>0&&!names.concat(ids,sid).some(s=>text.includes(s))&&
    !/\b(?:\d{1,3}\.){3}\d{1,3}\b|candidate:|a=fingerprint:|a=ice-/i.test(text);
  },{ids,sid,names}),'Diagnostic text exposed identifying data');
 }
 console.log('PASS',label,'all screens agree on',pairs,'pairs and bidirectional local traffic');
}

async function settledPanel(p,members){
 const n=members*(members-1)/2;
 // Model changes may land between the two UI timer ticks.
 await p.waitForFunction(({n,members})=>{
  const root=document.getElementById('frameLumo').shadowRoot;
  const b=root.querySelectorAll('.healthNumbers30 b');
  return b[0]?.textContent===String(members)&&b[1]?.textContent===n+' из '+n&&
   root.querySelector('.healthSummary30 small')?.textContent.includes('Состав совпадает')&&
   root.querySelectorAll('.healthPeer30 [data-flow=ok]').length===2*(members-1);
 },{n,members},{timeout:4500});
}

async function manualCheck(p,all,ids,sid){
 await act(p,'voiceHealth');
 await show(p,'.voiceHealth30 .healthNumbers30');
 await modal(p,'voiceCheck');
 await show(p,'.healthNotice30:has-text("Проверка запущена")');
 await verifyHealth(all,ids,sid,'manual check');
 await settledPanel(p,all.length);
 await modal(p,'voiceDetails');
 assert.equal(await p.locator('#frameLumo .healthPair30').count(),all.length*(all.length-1)/2);
 await modal(p,'close');
}

async function screenshots(all){
 const out=process.env.FR_GROUP_SHOTS;
 if(!out)return;
 const path=require('node:path');
 require('node:fs').mkdirSync(out,{recursive:true});
 await Promise.all(all.slice(0,2).map(async(p,i)=>{
  const platform=phones[i]?'Android':'Windows';
  const capture=async name=>{
   await p.mouse.move(2,2);
   await p.evaluate(()=>document.fonts.ready);
   await p.waitForTimeout(700);
   await p.screenshot({path:path.join(out,'Group-'+platform+'-'+name+'.png')});
  };
  if(!phones[i])await p.setViewportSize({width:1440,height:900});
  await p.waitForFunction(n=>{
   const r=document.getElementById('frameLumo').shadowRoot;
   const tiles=[...r.querySelectorAll('.tile[data-peer]')].filter(t=>t.getClientRects().length);
   return !r.querySelector('#dialog[open]')&&tiles.length===n&&tiles.every(t=>
    t.querySelector('[data-signal=good],[data-signal=poor]')&&!t.querySelector('.reconnecting'));
  },all.length,{timeout:6000});
  await capture('Call');
  await act(p,'voiceHealth');
  await settledPanel(p,all.length);
  await capture('Health');
  await modal(p,'close');
 }));
}

async function manualRecovery(all,ids,sid,check){
 const [,sender,receiver]=all;
 await pin(all,ids,[ids[1],ids[2]]);
 await act(receiver,'voiceHealth');
 const repair='.healthPeer30:has-text("Второй") [data-do=voiceRepair]:enabled';
 await show(receiver,repair);
 const before=await receiver.evaluate(({id,sid})=>{
  window.previousPair=fixture.pcs.find(pc=>pc.connectionState==='connected'&&verifiedCallPeers.get(pc)?.id===id);
  if(!previousPair)throw Error('No verified receiver');
  return voice.health(sid).restored;
 },{id:ids[1],sid});
 // Stop a single real outbound sender. All other links keep carrying
 // synthetic speech. Do not stub the receiver, energy or RTCP statistics.
 await sender.evaluate(async id=>{
  const pc=fixture.pcs.find(pc=>pc.connectionState==='connected'&&verifiedCallPeers.get(pc)?.id===id);
  const tx=pc.getSenders().find(t=>t.track?.kind==='audio');
  await tx.replaceTrack(null);
  if(tx.track)throw Error('Could not stop selected sender');
 },ids[2]);
 await click(receiver,repair);
 await show(receiver,'.healthNotice30:has-text("Восстанавливаем соединение")');
 await modal(receiver,'close');
 await receiver.waitForFunction(({sid,before})=>previousPair.connectionState==='closed'&&voice.health(sid)?.restored>before,
  {sid,before},{timeout:16000});
 await check(all,'single pair repair');
 await verifyHealth(all,ids,sid,'after single pair repair');
}

async function automaticSender(all,ids,check){
 const sender=all[1];
 // Pin every single connection this time, including the affected pair.
 // Only the binding on one RTCRtpSender goes away. Its microphone and
 // every other sender remain live and no code puts it back here.
 await pin(all,ids);
 await sender.evaluate(async id=>{
  const path=protectedPairs.find(p=>p.id===id);
  const tx=path.pc.getSenders().find(s=>s.track===path.tx);
  if(!tx||!protectedPairs.every(p=>p.tx===path.tx))throw Error('Missing shared microphone');
  await tx.replaceTrack(null);
  if(tx.track||path.tx.readyState!=='live'||!path.tx.enabled)throw Error('Sender did not detach cleanly');
  window.detachedSender={tx,path,start:performance.now()};
 },ids[2]);
 await sender.waitForFunction(()=>{
  const {tx,path}=detachedSender;
  return tx.track===path.tx&&path.pc.connectionState==='connected'&&path.tx.readyState==='live'&&path.tx.enabled;
 },null,{timeout:6000,polling:70});
 const elapsed=await sender.evaluate(()=>Math.round(performance.now()-detachedSender.start));
 // Start new receiver counters only after sender recovery. Old audio
 // buffered before the disruption cannot satisfy the progress test.
 await check(all,'automatic sender recovery',6000);
 console.log('PASS sender rebound in',elapsed,'ms on the original sender, verified PC and microphone');
}

async function run(){
 const {browser,participant,server,errors}=await openClients();
 const all=[];
 let stage='setup',external=0;
 try{
  for(const [i,name] of names.entries())all.push(await participant(name,{hybrid:true,friends:true,
   androidWeb:phones[i]?process.env.FR_FULL_WEB:undefined}));
  for(const p of all)p.on('request',request=>{
   const url=new URL(request.url());
   if(/^https?:$/.test(url.protocol)&&url.hostname!=='127.0.0.1')external++;
  });
  const reverse={};
  const sid=await assemble(all,reverse);
  const ids=await Promise.all(all.map(p=>p.evaluate(()=>network.me.id)));
  const [host,second,third]=all;
  let coordinator=ids[0];
  const check=async(pages,label,timeout=20000)=>{
   stage=label;
   const expected=pages.map(p=>ids[all.indexOf(p)]);
   const deadline=Date.now()+timeout;
   // Await the resolved boolean from getStats, never a truthy Promise.
   for(;;){
    const values=await Promise.all(pages.map(p=>p.evaluate(live,{ids:expected,sid,host:coordinator,stage})));
    if(values.every(Boolean))break;
    assert(Date.now()<deadline,'Not all participants converged in '+label);
    await new Promise(resolve=>setTimeout(resolve,160));
   }
   await intact(pages);
   console.log('PASS',label,pages.length+' participants,',pages.length*(pages.length-1),'authenticated advancing Opus directions');
  };
  const join=async i=>{
   stage='join '+(i+1);
   const p=all[i];
   await click(p,row+' [data-do=join]');
   if(phones[i])await p.setViewportSize({width:390,height:844});
   if(i===1&&phoneHost)await host.setViewportSize({width:390,height:844});
  };
  await join(1);
  await check([host,second],'original pair');
  await pin([host,second],ids.slice(0,2));
  const losses=legacy&&!process.argv.includes('--drop-three')?2:3;
  await host.evaluate(({to,losses})=>{
   const link=network.links.get(to),send=link.send;
   window.droppedRosters=0;
   link.send=m=>{
    if(m.op==='voice'&&m.type==='members'&&m.list.length===2&&droppedRosters<losses){
     if(!droppedRosters)window.firstLoss=performance.now();
     if(++window.droppedRosters===losses)link.send=send;
     return true;
    }
    return send(m);
   };
  },{to:ids[1],losses});
  await join(2);
  await check(all.slice(0,3),'missing roster',15000);
  const recovery=await host.evaluate(()=>({count:droppedRosters,ms:Math.ceil(performance.now()-firstLoss)}));
  assert.equal(recovery.count,losses);assert(recovery.ms<=15000);
  console.log('PASS',recovery.count,'dropped rosters, full convergence in',recovery.ms,'ms');
  for(let i=3;i<size;i++){
   await join(i);
   await check(all.slice(0,i+1),'admit '+(i+1));
   if(i===5&&reverse.page){
    const count=await reverse.page.evaluate(()=>restoreDial());
    assert(count>0,'first discovery direction must actually be blocked');
    const answers=await reverse.answer.evaluate(()=>restoreAnswer());
    assert(answers>=2,'the answering peer must retry on the same slot');
    console.log('PASS reverse desktop lookup with',count,'outgoing attempts and the first return attempt suppressed');
   }
  }
  if(!legacy){
   stage='manual check';
   await manualCheck(host,all,ids,sid);
   await screenshots(all);
   await intact(all);
   stage='manual repair';
   await manualRecovery(all,ids,sid,check);
   if(process.argv.includes('--auto-sender')){
    stage='detached sender';
    await automaticSender(all,ids,check);
   }
  }
  // Two independent guest path failures. Never disturb the original pair,
  // re-open a microphone or replace a healthy neighbouring connection.
  await pin(all,ids,[ids[1],ids[2]]);
  for(const [round,p] of [third,second].entries()){
   const target=ids[round?2:1];
   stage='guest control loss '+(round+1);
   await p.evaluate(id=>{
    window.lostControl=network.links.get(id);
    lostControl.dc.close();
   },target);
   await p.waitForFunction(id=>{
    const next=network.links.get(id);
    return next&&next!==lostControl&&next.dc.readyState==='open';
   },target,{timeout:18000});
   await check(all,stage);
  }
  // The third client's Android native route changes while its P2P controls
  // close. Other participants must retain their own healthy connections.
  await pin(all,ids.filter(id=>id!==ids[2]));
  for(const type of ['wifi','mobile']){
   stage='Android switch '+type;
   await third.evaluate(type=>{
    window.lostPaths=new Map(voice.scope().ids.map(id=>[id,network.links.get(id)]));
    FrameConnectEvent({type:'network',network:type,sid:'',mobileState:'ready',meetVersion:1,resumeVersion:1,
     resumeList:'',addresses:[],canJoin:true,canListen:true});
    for(const link of lostPaths.values())link.dc.close();
   },type);
   await third.waitForFunction(()=>[...lostPaths].every(([id,old])=>{
    const next=network.links.get(id);
    return next&&next!==old&&next.dc.readyState==='open';
   }),null,{timeout:20000});
   await check(all,stage);
  }
  if(!legacy)await verifyHealth(all,ids,sid,'Android reconnected');
  // Coordinator succession must preserve every call between survivors.
  const remaining=all.slice(1);
  await pin(remaining,ids.slice(1));
  stage='host leaves';
  await dock(host,'leave');
  await host.waitForFunction(()=>!voice.scope()&&fixture.noise.every(n=>n.track.readyState==='ended'));
  coordinator=ids.slice(1).sort()[0];
  await check(remaining,'handoff');
  if(!legacy)await verifyHealth(remaining,ids.slice(1),sid,'handoff');
  const successor=all[ids.indexOf(coordinator)];
  for(const p of [...remaining.filter(p=>p!==successor),successor]){
   await dock(p,'leave');
   await p.waitForFunction(()=>!voice.scope()&&fixture.noise.every(t=>t.track.readyState==='ended'));
  }
  for(const [i,p] of all.entries())if(phones[i])assert.deepEqual(await p.evaluate(()=>testPushOps),[]);
  assert.equal(external,0,'Unexpected external HTTP request');
  console.log('PASS all microphones released, no native push or external HTTP requests');
  assert.deepEqual(errors,[]);
 }catch(err){
  console.error('Failed at',stage);
  for(const [i,p] of all.entries())console.error('Client',i,await p.evaluate(()=>({
   checkpoint:window.checkpoint,health:window.healthReport,links:window.network?.links.size,
   losses:window.droppedRosters,events:window.events?.filter(e=>!e.includes('pulse')).slice(-32),
   failures:window.events?.filter(e=>/reject|failed|finish|Error|Timeout|[<>]leave|[<>]end/.test(e)).slice(-15),
   healthEvents:voice.health?.(voice.scope()?.sid)?.events.slice(-8)
  })).catch(()=>null));
  throw err;
 }finally{await browser.close();server.close();}
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1;});
else module.exports={live,pin,intact,verifyHealth};
