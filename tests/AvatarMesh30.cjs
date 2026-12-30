'use strict';
// Native UDP sockets are replaced by a TEST-NET datagram pipe. The saved
// friend grants, FRU2 handshakes, crypto, retransmissions, call and portrait
// codec are the application versions. No media devices or external services.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');

// Small deterministic eight-frame GIF. Clear the LZW dictionary before each
// literal so all codes, including the final end code, are three bits wide.
function animation(){
 const size=96,dim=[size,0,size,0];
 const bytes=[...Buffer.from('GIF89a'),...dim,129,0,0,35,41,90,255,176,58,87,222,206,244,249,253,
  33,255,11,...Buffer.from('NETSCAPE2.0'),3,1,0,0,0];
 for(let n=0;n<8;n++){
  bytes.push(33,249,4,4,12,0,0,0,44,0,0,0,0,...dim,0,2);
  const data=[];
  let bits=0,count=0;
  function put(value){
   bits|=value<<count;count+=3;
   if(count>=8){data.push(bits&255);bits>>>=8;count-=8;}
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   put(4);
   put(Math.abs(x-20-n*8)<10&&Math.abs(y-48)<14?1+n%2:y===65&&x>=12&&x<=84?3:0);
  }
  put(5);if(count)data.push(bits);
  for(let i=0;i<data.length;i+=255)bytes.push(Math.min(255,data.length-i),...data.slice(i,i+255));
  bytes.push(0);
 }
 return {name:'animated-square.gif',mimeType:'image/gif',buffer:Buffer.from([...bytes,59])};
}

function bridge(phone){
 localStorage.setItem('frameroom.friend.transport.1','udp');
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 const seen=window.observedMesh={rtc:0,gets:0,frames:0,bytes:0,played:0,wrongPath:0};
 window.deliverMesh=e=>phone?testAlerts.inject(e):FrameConnectEvent(e);
 const intercept=m=>{
  if(m.op!=='roomInit'&&!m.op?.startsWith('roomMeet'))return false;
  window.nativeMesh(m).catch(e=>{seen.error=String(e);});
  return true;
 };
 if(phone)window.testCallDevice=intercept;
 else{
  const post=chrome.webview.postMessage;
  chrome.webview.postMessage=raw=>{
   if(typeof raw==='string'&&raw.startsWith('{')&&intercept(JSON.parse(raw)))return;
   return post(raw);
  };
 }
 const send=RTCDataChannel.prototype.send;
 RTCDataChannel.prototype.send=function(raw){
  if(typeof raw==='string'&&raw.includes('"op":"portraitHD"'))seen.rtc++;
  return send.call(this,raw);
 };
 const play=AudioBufferSourceNode.prototype.start;
 AudioBufferSourceNode.prototype.start=function(...args){
  if(this.buffer?.sampleRate===16000&&this.buffer.length===512)seen.played++;
  return play.apply(this,args);
 };
 addEventListener('DOMContentLoaded',()=>{
  const create=createFrameLumo;
  window.createFrameLumo=api=>{
   window.meshApi=api;
   const port=window.meshPort=api.avatars.direct;
   window.meshPeer=()=>Object.keys(book().contacts).find(id=>book().contacts[id].state==='friend');
   window.meshState=()=>routes.current(meshPeer())?.state();
   window.unwatchMeshPort?.();
   window.unwatchMeshPort=port.subscribe((id,type,m,token)=>{
    if(type!=='message')return;
    if(!token?.mesh||id!==meshPeer()||!port.friend(id)||token!==port.session(id))seen.wrongPath++;
    if(m.op==='get')seen.gets++;
    if(m.op==='frame'){
     seen.frames++;seen.bytes+=atob(m.data).length;seen.total=m.total;
     if(meshState()?.call!=='active')seen.wrongPath++;
    }
   });
   return create(api);
  };
 });
}

function datagrams(pages,errors){
 const ips=['203.0.113.31','198.51.100.14'],lists=ips.map(ip=>'MV,'+ip+',47863');
 const paths=[{},{}],audio=[0,0],counts=[0,0];
 let admitted=false,lose=false,dropped='',retried=false,closed=false;
 const emit=(i,type,fields={})=>{
  if(closed)return;
  const event={type,sid:paths[i].sid||'',...fields};
  return pages[i].evaluate(e=>deliverMesh(e),event);
 };
 async function route(i,m){
  if(closed)return;
  const j=1-i,own=paths[i],peer=paths[j];
  if(m.op==='roomInit')return emit(i,'init',{sid:m.sid,canJoin:true,canListen:true,
   meetVersion:1,resumeVersion:1,resumeList:lists[i],addresses:[],dialVpn:false,
   ...i?{network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:false}:{network:'ethernet'}});
  assert(admitted,'Native route before friendship approval');
  if(m.op==='roomMeetStart'){
   assert(!own.sid&&m.resume===true&&!m.relayOnly&&!m.allowLan,'Expected one existing-grant UDP session');
   own.sid=m.sid;
   return emit(i,'meetReady',{list:lists[i]});
  }
  assert(own.sid&&own.sid===m.sid&&!own.stopped,'Unexpected UDP session');
  if(m.op==='roomMeetStop'){own.stopped=true;return;}
  if(m.op==='roomMeetPeer'){
   assert(!own.registered&&m.route===0&&m.ticket.startsWith('FRM2|'+ips[j]+'|47863|'));
   own.registered=true;
   return emit(i,'meetRoute',{route:0,ok:true});
  }
  if(m.op==='roomMeetUse'){
   assert.equal(m.from,612+j);own.bound=true;
   return emit(i,'meetUse',{from:m.from,ok:true});
  }
  if(m.op==='roomMeetConfirm'){
   assert(own.bound&&!own.confirmed&&!m.webRTC);own.confirmed=true;return;
  }
  assert.equal(m.op,'roomMeetSend');
  assert(m.route===-1?own.bound:m.route===0&&own.registered);
  const wire=Buffer.from(m.data,'base64url'),kind=wire[4];
  assert(wire.length>=33&&wire.length<=1200&&wire.toString('ascii',0,4)==='FRU2');
  assert(!wire.includes('portraitHD')&&!wire.includes('friends-v1')&&!wire.includes('GIF89a'));
  if(kind===5){assert(own.confirmed&&wire.length===1073);audio[i]++;}
  if(kind===3)counts[i]++;
  // Drop a large encrypted record fragment during the cold transfer. The
  // ongoing audio must not be torn down to retry this fragment.
  if(lose&&!i&&kind===3&&wire.length>1000){
   if(!dropped){dropped=m.data;return;}
   if(m.data===dropped)retried=true;
  }
  if(peer.sid&&!peer.stopped)return emit(j,'meetData',{from:612+i,mode:'M',family:'IPv4',data:m.data});
 }
 return {
  async native(i,m){
   try{await route(i,m);}catch(e){if(!closed)errors.push(e.message);}
  },
  approve(){admitted=true;},loseNext(){lose=true;},close(){closed=true;},
  report:()=>({confirmed:paths.map(s=>!!s.confirmed&&!s.stopped),audio,counts,dropped:!!dropped,retried})
 };
}

async function run(){
 assert(process.env.FR_FULL_WEB,'FR_FULL_WEB must point to the isolated Android web assets');
 const {participant,browser,server,errors}=await openClients(true,false);
 const pages=[],pipe=datagrams(pages,errors);
 const q=(p,s)=>p.locator('#frameLumo '+s).first();
 const act=(p,k,scope='#app',v='')=>q(p,scope+' [data-do="'+k+'"]'+(v?'[data-val="'+v+'"]':'')+':visible').click();
 const modal=(p,k)=>act(p,k,'#dialog[open]');
 const friends=async p=>{
  await listIfNeeded(p);await act(p,'navigate','#app .navlist','friends');await act(p,'filter','#app','all');
 };
 async function setup(i){
  const mobile=i===1,name=mobile?'Ася':'Мир';
  const p=pages[i]=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(30000);
  await p.exposeFunction('nativeMesh',m=>pipe.native(i,m));
  await p.addInitScript('('+guest.toString()+')('+mobile+');('+bridge.toString()+')('+mobile+');');
  await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');
  await q(p,'.my-face .online').waitFor();await friends(p);return p;
 }
 const both=fn=>Promise.all(pages.map(fn));
 let phase='friendship';
 try{
  const [pc,phone]=await Promise.all([setup(0),setup(1)]);
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await act(pc,'filter','#app','sent');await act(pc,'approveFriend');
  for(const p of pages)assert(await p.evaluate(()=>!meshPeer()&&!meshPort.peers().length));
  pipe.approve();await confirmFriend(pc);await both(friends);
  phase='authenticated UDP';
  await both(p=>p.waitForFunction(()=>meshPort.session(meshPeer())?.mesh===true));
  for(const p of pages)assert(await p.evaluate(()=>{
   const s=meshState(),id=meshPeer();
   window.priorMesh=meshPort.session(id);
   return routes.mode==='udp'&&routes.known(id)&&s.automatic&&s.phase==='online'&&s.peer.id===id&&
    s.meeting&&!s.webRTC&&s.udp==='active'&&!meshPort.send(id,{op:'get'},{mesh:true})&&
    !meshPort.send(id,{op:'frame',data:'x'.repeat(4100)},priorMesh);
  }));
  assert.deepEqual(pipe.report().confirmed,[true,true]);
  // Leave the personal transport connected, but make the receiver invisible.
  // This also prevents the friend list from pre-warming the HD cache.
  phase='hidden recipient';
  await phone.evaluate(()=>meshApi.setPresence('invisible'));
  await both(p=>p.waitForFunction(()=>!meshPort.session(meshPeer())&&meshState()?.phase==='online'));
  await q(pc,'#app [data-do=profile][data-val="0"]:visible').click();await modal(pc,'avatarStudio');
  const control=k=>q(pc,'#dialog [data-id="A01.'+k+'"]');
  await control('editorPhoto').click();await q(pc,'#file-photo').setInputFiles(animation());
  await q(pc,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await control('rim.stars').click();await q(pc,'#dialog .friendMessage .loop30 img').waitFor({state:'attached'});
  await control('commit').click();await q(pc,'#dialog[open]').waitFor({state:'hidden'});
  await q(phone,'.friend-row .loop30 img').waitFor({state:'attached'});
  assert.equal(await q(phone,'.friend-row .portraitHD30').count(),0);
  phase='Mesh voice';
  await both(p=>act(p,'dm','.friend-row'));
  await act(phone,'join','.topbar');await modal(pc,'accept');
  await both(p=>p.waitForFunction(()=>meshState()?.call==='active'&&!meshState().micBusy));
  for(const p of pages)if(await p.evaluate(()=>meshState().muted))await act(p,'mic',':is(.phActions,.stageDock)');
  await both(p=>p.waitForFunction(()=>observedMesh.played>=5&&meshState().call==='active'));
  assert.equal(await pc.evaluate(()=>observedMesh.gets),0);
  const played=await both(p=>p.evaluate(()=>observedMesh.played));
  console.log('PASS verified UDP friends, no HD before visibility, simultaneous synthetic voice');
  phase='cold HD during Mesh call';
  pipe.loseNext();await phone.evaluate(()=>meshApi.setPresence('online'));
  await both(p=>p.waitForFunction(()=>meshPort.session(meshPeer())?.mesh===true));
  for(const p of pages)assert(await p.evaluate(()=>meshPort.session(meshPeer())!==priorMesh&&
   !meshPort.send(meshPeer(),{op:'get'},priorMesh)));
  const tile=q(phone,'.phVideo .loop30 .portraitHD30');
  await tile.waitFor({state:'visible',timeout:60000});
  const visual=await tile.evaluate(async canvas=>{
   const distinct=new Set(),small=document.createElement('canvas');
   small.width=small.height=32;
   const g=small.getContext('2d');
   for(let i=0;i<24;i++){
    g.clearRect(0,0,32,32);g.drawImage(canvas,0,0,32,32);distinct.add(small.toDataURL());
    await new Promise(done=>setTimeout(done,55));
   }
   return {side:canvas.width,distinct:distinct.size,visible:canvas.isConnected&&getComputedStyle(canvas).visibility==='visible'};
  });
  assert(visual.visible&&visual.side>=256&&visual.distinct>=4,JSON.stringify(visual));
  const stats=await both(p=>p.evaluate(()=>({...observedMesh,active:meshState()?.call==='active'})));
  for(const [i,r] of stats.entries())assert(!r.error&&!r.rtc&&!r.wrongPath&&r.active&&r.played>played[i]+5,JSON.stringify(r));
  assert(stats[0].gets>=1&&stats[1].frames>1&&stats[1].bytes===stats[1].total);
  const report=pipe.report();
  assert(report.dropped&&report.retried&&report.audio.every(n=>n>5)&&report.confirmed.every(Boolean),JSON.stringify(report));
  console.log('PASS cold HD on Android call tile over native UDP with retransmission',visual,stats[1].bytes);
  phase='profile';
  await act(phone,'leave','.phActions');await modal(phone,'mediaHang');
  await both(p=>p.waitForFunction(()=>meshState()?.call==='idle'));
  await friends(phone);await act(phone,'profile','.friend-row');
  const profile=q(phone,'#dialog .av .portraitHD30');
  await profile.waitFor({state:'visible'});
  assert.equal(await profile.evaluate(c=>c.width),visual.side);
  assert.equal(await pc.evaluate(()=>observedMesh.gets),stats[0].gets);
  assert.deepEqual(errors,[]);
  console.log('PASS cached full profile, no second download or RTC portrait packets');
 }catch(e){
  console.error('Phase',phase,pipe.report(),errors.slice(0,3));
  for(const p of pages)if(p)console.error(await p.evaluate(()=>({
   ...window.observedMesh,phase:window.meshState?.()?.phase,call:window.meshState?.()?.call,
   udp:window.meshState?.()?.udp,hd:window.meshPort?.peers().length
  })).catch(()=>null));
  throw e;
 }finally{pipe.close();await browser.close();server.close();}
}
if(require.main===module)run().catch(e=>{console.error(e.stack);process.exitCode=1;});
