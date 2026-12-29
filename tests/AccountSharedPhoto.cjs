'use strict';
// Two owners, two installations each. Only native APIs, discovery and storage
// are simulated. The four applications use separate ephemeral browser profiles.
// Run --baseline against the 2.4.5 / 0.4.19 bundles to reproduce two uploads.
const assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {openClients}=require('./ClientHarness.cjs');
const baseline=process.argv.includes('--baseline');
const endpoint='https://frameroom.invalid',full=process.env.FR_FULL_WEB;
const random=()=>randomBytes(32).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const ui=(p,sel)=>p.locator('#frameLumo '+sel).first();
const act=(p,action)=>ui(p,'[data-do="'+action+'"]:visible').click();
const sheet=(p,action)=>ui(p,'#dialog[open] [data-do="'+action+'"]:visible').click();
const {settings,listIfNeeded,direct}=require('./StudioRoutes.cjs');
const close=p=>ui(p,'#dialog .close-dialog:visible').click();
const shut=p=>Promise.all([p.waitForURL('about:blank'),p.evaluate(()=>location.replace('about:blank'))]);
async function wait(reason,test,ms=16000){
 const until=Date.now()+ms;
 while(!test()&&Date.now()<until)await delay(70);
 assert(test(),reason);
}
function native({phone,endpoint,channels}){
 if(location.protocol==='about:')return;
 window.frameRoomFriends=window.frameRoomFullMedia=window.frameRoomHybrid=true;
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 // Observe the scheduled grace period without changing wall time, heartbeats,
 // encryption deadlines or the real exit/background handlers.
 const timer=window.setTimeout;
 window.mediaTimers=[];
 window.setTimeout=function(fn,ms,...args){
  if(ms>840000&&ms<=960000)window.mediaTimers.push(ms);
  return timer(fn,ms,...args);
 };
 addEventListener('DOMContentLoaded',()=>{
  const proto=FrameFriendNetwork.prototype,open=proto.channel;
  proto.channel=function(...args){
   window.directPeer=()=>this.links.size===1;
   return open.apply(this,args);
  };
 });
 if(channels){
  window.savedFiles=[];window.receivedParts=0;
  const open=window.testOpen=(name,size)=>{
   const f={name,size,bytes:0};savedFiles.push(f);return f;
  };
  if(!phone)window.FrameChannelDownload=async(name,size)=>{
   const f=open(name,size);
   return {async write(x){f.bytes+=x.length;},async close(){f.done=true;},async abort(){f.failed=true;}};
  };
  const deliver=RTCDataChannel.prototype.addEventListener;
  const tracked=new WeakSet();
  RTCDataChannel.prototype.addEventListener=function(kind,...args){
   if(kind==='message'&&!tracked.has(this)){
    tracked.add(this);
    deliver.call(this,'message',e=>{
     if(typeof e.data!=='string'||!e.data.startsWith('{'))return;
     const b=JSON.parse(e.data).pipe?.['screen-friends-v4']?.p?.body;
     if(b?.op==='channelFile'&&b.kind==='part')receivedParts++;
    });
   }
   return deliver.call(this,kind,...args);
  };
 }
 const chan=new MessageChannel(),emit=m=>chan.port1.postMessage(JSON.stringify(m));
 const receive=async raw=>{
  if(typeof raw!=='string'||raw[0]!=='{')return;
  const m=JSON.parse(raw),reply=e=>setTimeout(()=>phone?emit(e):FrameConnectEvent({sid:m.sid,...e}),5);
  if(channels&&phone&&m.op.startsWith('channel')){
   const f=m.op==='channelOpen'?testOpen(m.name,m.size):savedFiles.at(-1);
   if(m.op==='channelWrite')f.bytes+=atob(m.chunk).length;
   if(m.op==='channelClose')f.done=true;
   return reply({type:'channelSaved',id:m.id,offset:f.bytes,
     state:({channelOpen:'opened',channelWrite:'written',channelClose:'closed'})[m.op]||'failed'});
  }
  switch(m.op){
   case 'roomInit':return reply({type:'init',network:phone?'mobile':'ethernet',dialVpn:!phone,mobileState:'ready',
    meetVersion:1,resumeVersion:1,resumeList:'',addresses:[],canJoin:true,canListen:true});
   case 'roomMeetStart':if(m.resume)reply({type:'meetReady',list:''});return;
   case 'requestAlerts':window.asked=true;return reply({type:'alertsPermission',ok:true});
   case 'scanAccount':return reply({type:'accountScan',ticket:window.ticket});
  }
  if(phone&&m.op?.startsWith('push')){
   emit({type:'pushResult',rid:m.rid,...await deviceRequest(m)});
   if(m.op==='pushEnable')emit(await deviceRequest({op:'capabilities'}));
  }
 };
 if(phone){
  Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
  window.backgroundPhone=()=>emit({type:'background'});
  chan.port1.onmessage=e=>receive(e.data);
  addEventListener('load',async()=>{
   postMessage('FrameRoomCompanion/1',location.origin,[chan.port2]);
   emit(await deviceRequest({op:'capabilities'}));
  });
 }else{
  window.frameRoomConnect=true;
  window.FramePush={endpoint,request:m=>deviceRequest(m)};
  window.chrome.webview={postMessage:receive,addEventListener(){}};
  window.Notification=class{static permission='granted';static async requestPermission(){return 'granted';}close(){}};
 }
}
async function chat(page,name){
 await ui(page,'.my-face:has-text("'+name+'")').waitFor();
 if(!await ui(page,'#compose').isVisible()){
  await ui(page,'.navlist [data-val=friends]').click();await ui(page,'[data-val=all]').click();
  await ui(page,'.friend-row [data-do=dm]').click();
 }
 await ui(page,'#compose').waitFor();
}
async function pair({pc,phone,name}){
 await settings(pc);await sheet(pc,'devices');await sheet(pc,'showLogin');
 await ui(pc,'#deviceQr').waitFor();await sheet(pc,'showDeviceCode');
 const ticket=await ui(pc,'#deviceToken').inputValue();
 assert(/^FR3-[\w-]{43}$/.test(ticket));
 await phone.evaluate(ticket=>{window.ticket=ticket;},ticket);
 await ui(phone,':is(.welcome,.phWelcome,.frWelcome) [data-do=linkedDesktop]').click();await sheet(phone,'scanLogin');
 for(const p of [pc,phone])await ui(p,'#deviceDigits').waitFor();
 assert(await ui(pc,'#deviceDigits').textContent()===await ui(phone,'#deviceDigits').textContent());
 await sheet(phone,'matchLogin');await sheet(pc,'approveLogin');
 await ui(phone,'#useProfilePin').check();
 for(const field of ['#newLoginPin','#repeatLoginPin'])await ui(phone,field).fill('839125');
 await sheet(phone,'installLogin');await chat(phone,name);await close(pc);
 await settings(phone);await sheet(phone,'alerts');await phone.waitForFunction(()=>window.asked);
 await settings(phone);await sheet(phone,'pushToggle');
 await ui(phone,'[data-do=pushToggle][aria-checked=true]').waitFor();await close(phone);await direct(phone);
}
async function photo(p,name,color){
 const data=await p.evaluate(color=>{
  const canvas=document.createElement('canvas');canvas.width=72;canvas.height=40;
  const g=canvas.getContext('2d');g.fillStyle=color;g.fillRect(0,0,72,40);g.fillStyle='#ffffff';g.fillRect(5,8,11,23);
  return canvas.toDataURL().split(',')[1];
 },color);
 await act(p,'attach');
 const [chooser]=await Promise.all([p.waitForEvent('filechooser'),act(p,'attachPhoto')]);
 await chooser.setFiles({name,mimeType:'image/png',buffer:Buffer.from(data,'base64')});
 await act(p,'send');
 return data;
}
async function saved(p,name,mine,data){
 const images=p.locator('#frameLumo .history .entry .picture img[alt="'+name+'"]');
 await images.first().waitFor({timeout:18000});
 assert.equal(await images.count(),1,'Duplicate image after synchronization');
 const seen=await images.first().evaluate(async img=>{
  await img.decode();
  const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
  c.getContext('2d').drawImage(img,0,0);
  return {mine:img.closest('.entry').classList.contains('mine'),data:c.toDataURL().split(',')[1]};
 });
 assert.equal(seen.mine,mine);assert(seen.data===data,'Photo pixels changed');
}
async function channelAccounts(a,b){
 const all=[a.pc,a.phone,b.pc,b.phone];
 await Promise.all(all.map(async p=>{
  await p.setViewportSize({width:1100,height:710});await listIfNeeded(p);
  await ui(p,'.navlist [data-val=channels]').click();
 }));
 const p=a.pc;
 await act(p,'newgroup');await p.fill('#newName','Снимки');await sheet(p,'saveName');
 await act(p,'more');await act(p,'addMembers');
 await ui(p,'#dialog [data-do=select]:has-text("Борис")').click();await sheet(p,'saveMembers');
 await Promise.all(all.map(async s=>{
  const channel=ui(s,':is(.channels-tree,.phTree) .channel-row[data-channel-key]:has-text("Общий") .jump');
  await channel.waitFor({timeout:25000});await channel.click();
  await ui(s,'#compose').waitFor();
 }));
 const activity=()=>Promise.all(all.map(s=>s.evaluate(()=>[receivedParts,savedFiles.length])));
 for(const [from,to,name] of [[a.pc,b.phone,'PC.png'],[b.phone,a.pc,'Android.png']]){
  const before=await activity();
  const encoded=await photo(from,name,'#3857af');
  const row=s=>ui(s,'.entry .channel-file:has-text("'+name+'")');
  await Promise.all(all.map(s=>row(s).waitFor({timeout:25000})));
  await delay(600);
  assert.deepEqual(await activity(),before,'Offer unexpectedly transferred bytes');
  await to.bringToFront();await row(to).locator('[data-do=channelDownload]').click();
  await to.locator('#frameLumo #dialog [data-id="C07.begin"]').click();
  await to.waitForFunction(name=>savedFiles.some(f=>f.name===name&&f.done),name,{timeout:16000});
  const bytes=Buffer.from(encoded,'base64').length;
  assert.deepEqual(await to.evaluate(()=>savedFiles.at(-1)),{name,size:bytes,bytes,done:true});
  const expected=before.map(([parts,saves],i)=>all[i]===to?[parts+Math.ceil(bytes/12288),saves+1]:[parts,saves]);
  assert.deepEqual(await activity(),expected,'Only the requesting installation may receive file parts');
 }
 for(const u of [a,b])await u.phone.evaluate(()=>window.backgroundPhone());
 await delay(1300);
 await Promise.all([shut(a.phone),shut(b.phone)]);
 const name='Desktop-only.png';
 const encoded=await photo(a.pc,name,'#3256ef');
 const download=ui(b.pc,'.entry .channel-file:has-text("'+name+'") [data-do=channelDownload]');
 await download.waitFor();await b.pc.bringToFront();await download.click();
 await b.pc.locator('#frameLumo #dialog [data-id="C07.begin"]').click();
 await b.pc.waitForFunction(name=>savedFiles.some(f=>f.name===name&&f.done),name);
 const bytes=Buffer.from(encoded,'base64').length;
 assert.deepEqual(await b.pc.evaluate(()=>savedFiles.at(-1)),{name,bytes,size:bytes,done:true});
 for(const u of [a,b]){
  assert.deepEqual(await u.pc.evaluate(()=>window.mediaTimers),[],'Unexpected private file upload timer');
  await u.pc.waitForFunction(()=>window.FrameLumoPrepareExit(),null,{timeout:20000});
 }
 await delay(650);
 console.log('PASS desktop channel transfer with both phones closed and desktop exit flush');
}
async function run(){
 assert(full,'Set FR_FULL_WEB to a full Android build');
 const {handle}=await import('../push-relay/relay.mjs');
 const {withMedia}=await import('../push-relay/media-memory.mjs');
 const boxes=new Map(),calls=[],cloud=[],channels=process.argv.includes('--channels');
 let version=0,blocked;
 const store=withMedia({
  async read(target){return structuredClone(boxes.get(target)??{target,value:null,version:null});},
  async write(target,expected,value){
   if(expected!==(boxes.get(target)?.version??null))return false;
   if(value)boxes.set(target,{target,value:structuredClone(value),version:++version});
   else boxes.delete(target);
   return true;
  }
 });
 const box=u=>boxes.get(u.target)?.value;
 const {browser,participant,server,errors}=await openClients();
 try{
  async function owner(name){
   const owner=random(),token='mock-'+random(),target=hash(owner);
   const pc=await participant('PC '+name),phone=await participant('Android '+name,{androidWeb:full});
   let profile='';
   for(const p of [pc,phone]){
    const relay=async m=>{
     if(channels&&['send','desktopPut'].includes(m.op))cloud.push(m.op);
     let record;
     if(m.op.startsWith('media')){
      assert(!m.key&&!m.file&&!m.name);
      record={p,op:m.op,id:m.id,kind:m.kind,readers:m.readers?.length,
       reader:m.op==='mediaAck'||m.op==='mediaGet'?hash(m.secret):null};
      calls.push(record);
      if(m.op==='mediaPut'&&p===blocked){
       assert.equal(Buffer.from(m.body,'base64url').length,4096+28);
       return {ok:false,error:'timeout',retryable:true};
      }
     }
     const response=await handle(m,store,async()=>true);
     if(record)record.state=response.state;
     return {ok:true,...response};
    };
    await p.exposeFunction('deviceRequest',async m=>{
     if(p===pc){assert(!m.owner);return relay(m);}
     if(m.op==='capabilities')return {type:'pushCapabilities',profile,endpoint,target:profile?target:''};
     if(m.op==='pushEnable'){
      profile=m.profile;await relay({op:'bind',owner,token,grants:[]});return {ok:true,target};
     }
     assert(m.profile===profile);
     const {grantHash,id,body,until}=m;
     switch(m.op){
      case 'pushSync':return relay({op:'bind',owner,token,grants:m.peers.map(v=>v.grantHash)});
      case 'pushMedia':case 'pushOut':return relay(m.request);
      case 'pushDesktopPut':return relay({op:'desktopPut',owner,id,grantHash,body,until});
      case 'pushPull':return relay({op:'pull',owner});
      case 'pushAck':return relay({op:'ack',owner,grantHash,id});
      case 'pushSeen':return {ok:true};
      default:throw Error('Unexpected mobile operation '+m.op);
     }
    });
    await p.addInitScript(native,{phone:p===phone,endpoint,channels});await p.reload();
    await ui(p,':is(.welcome,.phWelcome,.frWelcome) [data-do=setup]').waitFor();
   }
   const id=await pc.evaluate(async name=>(await createFrameProfiles().profile(name,2,null,true)).identity.id,name);
   return {pc,phone,name,id,target};
  }
  const a=await owner('Аня'),b=await owner('Борис'),users=[a,b],url=a.pc.url();
  for(const [u,v] of [[a,b],[b,a]]){
   await u.pc.evaluate(async({id,name})=>{
    const {profile,saveProfile}=createFrameProfiles(),{identity,book}=await profile();
    book.contacts[id]={name,state:'friend',face:2};await saveProfile(identity,JSON.stringify(book));
   },{id:v.id,name:v.name});
   await u.pc.reload();await chat(u.pc,u.name);
  }
  for(const u of users)await pair(u);
  await wait('Both Android installations must bind the friend and history grants',()=>users.every(u=>box(u)?.grants.length===2));
  if(channels){
   await channelAccounts(a,b);
   assert.deepEqual(calls,[]);assert.deepEqual(cloud,[]);assert.deepEqual(errors,[]);
   assert.equal(store.mediaChunks.size,0);
   console.log('PASS two PCs and phones, four cards, PC to phone and phone to PC, only requester receives parts, zero mailbox or media sends');
   return;
  }
  await a.pc.fill('#compose','Проверка связи');await a.pc.press('#compose','Enter');
  for(const p of [a.phone,b.pc,b.phone])await ui(p,'.entry:has-text("Проверка связи")').waitFor({timeout:20000});
  await delay(250);
  await Promise.all(users.map(u=>shut(u.phone)));
  console.log('PASS two paired accounts, four isolated installations and direct text delivery');
  const open=async(u,device)=>{
   const p=u[device];await p.goto(url);
   if(device==='phone'){await p.fill('#pinOld','839125');await p.click('#pinSave');}
   await chat(p,u.name);
  };
  async function round(sender,receiver,device,first,label,color){
   const other=device==='pc'?'phone':'pc',order=first==='sender'?[sender,receiver]:[receiver,sender];
   const queued=u=>other==='phone'?box(u).events.length:box(u).desktop?.events.length||0;
   const requests=op=>calls.filter(m=>m.op===op);
   await Promise.all(users.map(u=>u[device].waitForFunction(()=>window.directPeer?.(),null,{timeout:20000})));
   await Promise.all(users.map(u=>u[device].evaluate(()=>{window.mediaTimers.length=0;})));
   calls.length=0;
   const data=await photo(sender[device],label,color);
   await saved(sender[device],label,true,data);await saved(receiver[device],label,false,data);
   await delay(1900);
   if(!baseline){
    assert.equal(requests('mediaStart').length,0,'Cloud upload ran during direct transfer grace period');
    const [outgoing,incoming]=await Promise.all([sender,receiver].map(u=>u[device].evaluate(()=>window.mediaTimers)));
    assert(outgoing.some(ms=>ms>=897000&&ms<=900000),'Missing 15 minute grace timer on sender');
    assert(incoming.some(ms=>ms>=902000&&ms<=905000),'Missing five-second stagger on receiver');
   }
   for(const u of order){
    if(device==='pc')await u.pc.waitForFunction(()=>window.FrameLumoPrepareExit(),null,{timeout:20000});
    else await u.phone.evaluate(()=>window.backgroundPhone());
    await wait('Missing '+device+' history envelope for '+u.name,()=>queued(u)>0);
    await shut(u[device]);
   }
   const starts=requests('mediaStart'),puts=requests('mediaPut');
   console.log(device,first+' first',starts.length,'starts',puts.length,'uploads',store.mediaChunks.size,'stored chunks');
   const copies=baseline?2:1;
   assert.equal(starts.length,2,'Each installation must check its own upload permission');
   assert.equal(new Set(starts.map(m=>m.p)).size,2);
   assert.equal(new Set(starts.map(m=>m.id)).size,copies);
   assert.deepEqual(starts.map(m=>m.state),baseline?['pending','pending']:['pending','ready']);
   if(!baseline)assert(starts[0].p===order[0][device]&&puts[0]?.p===starts[0].p);
   assert.equal(puts.length,copies);
   assert.equal(store.mediaChunks.size,copies);
   assert(starts.every(m=>m.kind==='photo'&&m.readers===(baseline?1:2)));
   assert.equal(new Set(puts.map(m=>m.id)).size,copies);
   for(const [i,u] of order.entries()){
    await open(u,other);await saved(u[other],label,u===sender,data);
    await wait('Missing receipt after local save',()=>requests('mediaAck').length===i+1&&!queued(u));
    assert.equal(store.mediaChunks.size,i?0:1,'Delete only after both durable receipts');
    await shut(u[other]);
   }
   const reads=requests('mediaGet'),acks=requests('mediaAck');
   assert.equal(reads.length,2);assert.equal(new Set(reads.map(m=>m.reader)).size,2);
   assert(reads.every(m=>puts.some(v=>v.id===m.id)));
   assert.equal(new Set(reads.map(m=>m.id)).size,copies);
   for(const u of order)assert(reads.some(m=>m.p===u[other]&&acks.some(v=>v.p===m.p&&v.reader===m.reader&&v.id===m.id)));
   for(const u of order){await open(u,other);await saved(u[other],label,u===sender,data);}
   assert.equal(requests('mediaGet').length,2,'Restart must reuse local bytes');
   console.log('PASS '+device+' to '+other+', independent readers, exact pixels, cleanup and cold restarts');
  }
  await round(a,b,'pc','sender','Пейзаж.png','#324eb0');
  await round(b,a,'phone','receiver','Зима.png','#bd426a');
  await round(a,b,'pc','receiver','Вечер.png','#0e786d');
  if(!baseline){
   // The first phone can send small envelopes only. Its friend, who already
   // owns this file, has a working network. Both PCs are offline at upload.
   await Promise.all(users.map(u=>u.phone.waitForFunction(()=>window.directPeer?.(),null,{timeout:20000})));
   calls.length=0;blocked=a.phone;
   const name='handoff-4096.bin',raw=randomBytes(4096);
   const file=p=>ui(p,'.history .sent-file:has-text("'+name+'")');
   await act(a.phone,'attach');
   const [picker]=await Promise.all([a.phone.waitForEvent('filechooser'),act(a.phone,'attachFile')]);
   await picker.setFiles({name,mimeType:'application/octet-stream',buffer:raw});
   await act(a.phone,'send');
   await file(b.phone).waitFor({timeout:20000});await delay(600);
   const count=op=>calls.filter(m=>m.op===op);
   await a.phone.evaluate(()=>window.backgroundPhone());
   await wait('Simulated 4 KiB failure',()=>count('mediaPut').length===1);
   await b.phone.evaluate(()=>window.backgroundPhone());
   await wait('Shared upload should wake the first phone',()=>users.every(u=>box(u).desktop?.events.length===1),6000);
   assert.deepEqual(count('mediaPut').map(m=>m.p===blocked),[true,false]);
   assert.deepEqual(count('mediaStart').map(m=>m.state),['pending','pending','ready']);
   assert.equal(new Set(calls.map(m=>m.id)).size,1);
   assert.equal(store.mediaChunks.size,1);
   blocked=null;
   await Promise.all(users.map(u=>shut(u.phone)));
   for(const u of users){
    await open(u,'pc');
    await u.pc.evaluate(()=>{
     window.showSaveFilePicker=async()=>({createWritable:async()=>({
      write:async b=>{window.exported=Array.from(new Uint8Array(await b.arrayBuffer()));},close:async()=>{}
     })});
    });
    await file(u.pc).click({timeout:18000});
    await u.pc.waitForFunction(()=>window.exported);
    assert(Buffer.from(await u.pc.evaluate(()=>window.exported)).equals(raw));
    await wait('Durable receipt',()=>!box(u).desktop?.events.length);
   }
   assert.equal(count('mediaGet').length,2);assert.equal(count('mediaAck').length,2);
   assert.equal(store.mediaChunks.size,0);
   console.log('PASS one network stalls at 4 KiB, one shared upload, two exact PC downloads and cleanup');
   await Promise.all(users.map(u=>shut(u.pc)));
   await Promise.all(users.map(u=>open(u,'phone')));

   // One PC connects in time. Only the other PC should download the file.
   await Promise.all(users.map(u=>u.phone.waitForFunction(()=>window.directPeer?.(),null,{timeout:20000})));
   calls.length=0;
   const mixed='По очереди.png',original=await photo(a.phone,mixed,'#1479ab');
   await saved(b.phone,mixed,false,original);await delay(500);
   await open(a,'pc');await saved(a.pc,mixed,true,original);await delay(900);
   assert.equal(calls.length,0);
   await b.phone.evaluate(()=>window.backgroundPhone());
   await wait('Early direct save must release only its reader',()=>calls.some(c=>c.op==='mediaAck')&&box(b).desktop?.events.length===1);
   assert.equal(store.mediaChunks.size,1);
   await shut(b.phone);await open(b,'pc');await saved(b.pc,mixed,false,original);
   await wait('Mixed delivery cleanup',()=>store.mediaChunks.size===0&&!box(b).desktop?.events.length);
   assert.equal(calls.filter(c=>c.op==='mediaGet').length,1);
   assert.equal(calls.filter(c=>c.op==='mediaPut').length,1);
   assert.equal(new Set(calls.filter(c=>c.op==='mediaAck').map(c=>c.reader)).size,2);
   await Promise.all(users.map(u=>shut(u.pc)));
   await open(b,'phone');
   console.log('PASS one early direct receipt, one cloud download, cleanup after both saves');

   // The uploader may close before the second account's direct save.
   await Promise.all(users.map(u=>u.phone.waitForFunction(()=>window.directPeer?.(),null,{timeout:20000})));
   calls.length=0;
   const late='Позже.png',pixels=await photo(a.phone,late,'#895331');
   await saved(b.phone,late,false,pixels);await delay(500);
   await a.phone.evaluate(()=>window.backgroundPhone());
   await wait('First participant went offline',()=>box(a).desktop?.events.length===1);
   await delay(150);await shut(a.phone);
   await open(b,'pc');await saved(b.pc,late,false,pixels);
   await wait('Late direct save must acknowledge an existing upload',()=>calls.some(c=>c.op==='mediaAck'),4500);
   assert.equal(store.mediaChunks.size,1);
   await open(a,'pc');await saved(a.pc,late,true,pixels);
   await wait('Later direct save cleanup',()=>store.mediaChunks.size===0&&!box(a).desktop?.events.length);
   assert.equal(calls.filter(c=>c.op==='mediaGet').length,1);
   assert.equal(calls.filter(c=>c.op==='mediaPut').length,1);
   await Promise.all(users.map(u=>shut(u.pc)));
   await open(a,'phone');
   console.log('PASS existing upload acknowledged after uploader went offline and peer synchronized directly');

   // Returning during the grace period should bypass cloud media entirely.
   await Promise.all(users.map(u=>u.phone.waitForFunction(()=>window.directPeer?.(),null,{timeout:20000})));
   calls.length=0;
   const label='На связи.png',data=await photo(a.phone,label,'#795416');
   await saved(b.phone,label,false,data);await delay(1900);
   await Promise.all(users.map(u=>open(u,'pc')));
   for(const u of users)await saved(u.pc,label,u===a,data);
   await delay(400);
   for(const u of users)await u.phone.evaluate(()=>window.backgroundPhone());
   await delay(1200);
   assert.equal(calls.length,0,'The second installations returned before the grace period ended');
   assert.equal(store.mediaChunks.size,0);
   assert(users.every(u=>!box(u).desktop?.events.length&&!box(u).events.length));
   console.log('PASS both PCs returned in time, no cloud upload or download');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
module.exports={native,shut,chat,pair};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1;});
