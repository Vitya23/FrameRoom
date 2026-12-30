'use strict';
// Five isolated users. The group creator goes offline before any call.
// Delay only authentic directory packets, never create a socket, roster,
// invitation, peer grant, consent or a media verification result in JS.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {open,friends,groupTab,act,modal,show,click,ui,dock,dockSelector}=require('./VoiceContinuity.cjs');
const {live,pin,intact,verifyHealth}=require('./GroupContinuity.cjs');
const names=['Ведущий','Второй','Третий','Четвёртый','Пятый'];
const phoneHost=process.argv.includes('--phone-host');
const mobile=[phoneHost,!phoneHost,phoneHost,phoneHost,!phoneHost];
const row='.group-indent .channel-item:has-text("Игровая")';
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
assert(process.env.FR_DESKTOP_WEB&&process.env.FR_FULL_WEB);

async function prepare(all){
 const [owner,...rest]=all;
 await Promise.all(all.map((p,i)=>open(p,names[i],mobile[i])));
 for(const [i,p] of rest.entries()){
  if(i)await groupTab(owner,'friends');
  await friends(p,owner);
 }
 await Promise.all(all.map(async p=>{
  await p.setViewportSize({width:1100,height:710});await groupTab(p);
 }));
 await act(owner,'newgroup');await owner.fill('#newName','Группа');await modal(owner,'saveName');
 await act(owner,'more');await act(owner,'addMembers');
 for(const name of names.slice(1))await click(owner,'#dialog [data-do=select]:has-text("'+name+'")');
 await modal(owner,'saveMembers');
 await Promise.all(rest.map(p=>show(p,'.group-indent .channel-section.text')));
 if(!await ui(owner,'.group-block [data-do=newchannel]').isVisible())await groupTab(owner);
 await click(owner,'.group-block [data-do=newchannel]');await click(owner,'#dialog [data-do=kind][data-val=voice]');
 await owner.fill('#newName','Игровая');await modal(owner,'saveName');await show(owner,'.voice-lobby');
 await Promise.all(rest.map(p=>show(p,row+' [data-do=join]')));
 const [creator,...ids]=await Promise.all(all.map(p=>p.evaluate(()=>network.me.id)));
 await owner.close();
 await Promise.all(rest.map(p=>p.waitForFunction(({creator,ids})=>
  !network.link(creator)&&ids.every(id=>id===network.me.id||
   network.book.contacts[id]?.state!=='friend'&&network.groupLink(id)?.dc.readyState==='open'),
  {creator,ids},{timeout:30000,polling:250})));
 console.log('PASS offline creator, 4 confirmed members, 6 authenticated control links, no mutual friendship');
 return ids;
}

async function join(p){
 await click(p,row+' [data-do=join]');await show(p,dockSelector);
 return p.evaluate(()=>{
  window.firstInput=fixture.noise.at(-1)?.track;
  return voice.scope().sid;
 });
}
async function hear(pages,ids,host,sid,stage){
 const until=Date.now()+16000;
 do{
  if((await Promise.all(pages.map(p=>p.evaluate(live,{ids,host,sid,stage})))).every(Boolean)){
   for(const p of pages)assert(await p.evaluate(()=>!firstInput||firstInput===fixture.noise.at(-1).track));
   console.log('PASS',stage,ids.length*(ids.length-1),'live Opus directions with verified DTLS, unique seats and matching SID');
   return;
  }
  await sleep(160);
 }while(Date.now()<until);
 throw Error('Missing verified directions or membership during '+stage);
}

async function run(){
 const {browser,server,participant,errors}=await openClients();
 const all=[];let external=0,stage='prepare';
 try{
  for(const [i,name] of names.entries()){
   const p=await participant('User'+i,{hybrid:true,friends:true,androidWeb:mobile[i]?process.env.FR_FULL_WEB:undefined});
   p.on('request',request=>{
    const url=new URL(request.url());
    if(/^https?:$/.test(url.protocol)&&url.hostname!=='127.0.0.1')external++;
   });
   all.push(p);
  }
  const initial=await prepare(all),peers=all.slice(1);
  // Force the first pair to initiate the merge. Release the withdrawn
  // coordinator's stale directory before its successor in every run.
  const ids=initial.slice().sort();
  if(process.argv.includes('--reverse'))ids.reverse();
  else [ids[2],ids[3]]=[ids[3],ids[2]];
  peers.splice(0,peers.length,...ids.map(id=>all[initial.indexOf(id)+1]));
  const [a,b,c,d]=peers;
  const left=ids.slice(0,2),right=ids.slice(2);
  stage='start isolated pairs';
  await Promise.all(peers.map(p=>p.evaluate(left=>{
   const receive=voice.receive;
   window.heldPresence=new Map();
   window.hold=new Set([...network.links.keys()].filter(id=>!left.includes(network.me.id)||!left.includes(id)));
   voice.receive=(id,m,slot)=>{
    if(m.type==='channel'&&hold.has(id)){
     heldPresence.set(id,[id,m,slot,network.link(id,slot)?.dc]);return;
    }
    return receive(id,m,slot);
   };
   window.restoreDirectory=ids=>{
    for(const id of ids){
     hold.delete(id);
     const held=heldPresence.get(id);
     if(!held)continue;
     if(!held[3]||held[3]!==network.link(id,held[2])?.dc)throw Error('Original identity slot changed');
     heldPresence.delete(id);receive(id,held[1],held[2]);
    }
   };
  },left)));
  const first=await join(a);
  await show(b,row+' .channel-person');
  assert.equal(await join(b),first);
  await hear([a,b],left,left[0],first,'direct member entry');
  await pin([a,b],left);
  stage='simultaneous starts';
  const starts=await Promise.all([join(c),join(d)]);
  assert.notEqual(starts[0],starts[1]);
  await Promise.all([c,d].map((p,i)=>p.waitForFunction(id=>heldPresence.has(id),right[1-i],{timeout:6000})));
  await Promise.all([c,d].map(p=>p.evaluate(ids=>restoreDirectory(ids),right)));
  const winner=right[0]<right[1]?0:1,second=starts[winner];
  await hear([c,d],right,right[winner],second,'simultaneous starts');
  await pin([c,d],right);
  stage='two calls rejoin';
  await Promise.all(peers.map(p=>p.evaluate(ids=>restoreDirectory(ids),ids)));
  const sid=left[0]<right[winner]?first:second,host=left[0]<right[winner]?left[0]:right[winner];
  await hear(peers,ids,host,sid,'2 + 2 merged without owner');
  await intact(peers);await verifyHealth(peers,ids,sid,'merged');
  stage='handoff';
  const survivors=peers.filter((p,i)=>ids[i]!==host),remaining=ids.filter(id=>id!==host);
  await pin(survivors,remaining);
  await dock(peers[ids.indexOf(host)],'leave');
  const next=remaining.slice().sort()[0];
  await hear(survivors,remaining,next,sid,'handoff without owner');await intact(survivors);
  stage='cleanup';
  for(const p of survivors.slice().sort((a,b)=>Number(ids[peers.indexOf(a)]===next)-Number(ids[peers.indexOf(b)]===next))){
   await dock(p,'leave');
  }
  for(const [i,p] of peers.entries()){
   await p.waitForFunction(()=>!voice.scope()&&fixture.noise.every(n=>n.track.readyState==='ended'));
   if(mobile[all.indexOf(p)])assert.deepEqual(await p.evaluate(()=>testPushOps),[]);
  }
  assert.equal(external,0);assert.deepEqual(errors,[]);
  console.log('PASS original healthy pairs preserved, capture released, no external traffic or mobile push');
 }catch(err){
  console.error('Failed during',stage,errors.slice(-3));
  for(const [i,p] of all.entries())if(!p.isClosed())console.error('Client',i,await p.evaluate(()=>({
   stage:window.checkpoint,health:window.healthReport,links:window.network?.links.size,
   groups:[...(window.network?.links.keys()||[])].filter(id=>network.groupLink?.(id)).length,
   held:window.heldPresence?.size,channels:window.voice?.state().channels.map(c=>c.count),
   events:window.events?.filter(e=>!e.includes('pulse')).slice(-25)
  })).catch(()=>null));
  throw err;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
