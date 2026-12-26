// No network, browser, display or hardware codec. Use a synthetic VP8 clock,
// real stream transforms, signatures and relay state machines on both paths.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
if(!global.CustomEvent)global.CustomEvent=class extends Event {
  constructor(name,{detail}){super(name);this.detail=detail;}
};
let now=1000;
Object.defineProperty(global,'performance',{value:{now:()=>now},configurable:true});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const clock=Uint8Array.of(1,2,3,4,5,6,7).buffer;
const sdp='v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96 97\r\na=sendonly\r\n'+
  'a=rtpmap:96 VP8/90000\r\na=rtpmap:97 rtx/90000\r\na=fmtp:97 apt=96\r\n';
class Media {
  static getCapabilities(){return {codecs:['VP8','rtx','H264'].map(name=>({mimeType:'video/'+name}))};}
  createEncodedStreams(){
    this.output=[];
    return {readable:new ReadableStream({start:c=>{this.input=c;}}),
      writable:new WritableStream({write:frame=>this.output.push(frame.data)})};
  }
}
global.RTCRtpSender=global.RTCRtpReceiver=Media;
global.RTCPeerConnection=class {
  constructor(configuration){this.configuration=configuration;}
  addTransceiver(track,options){
    assert.equal(track.kind,'video');assert.equal(options.direction,'sendonly');
    this.sender=new Media();
    return {sender:this.sender,setCodecPreferences:codecs=>
      assert.deepEqual(codecs.map(c=>c.mimeType),['video/VP8','video/rtx'])};
  }
  async createOffer(){return {type:'offer',sdp};}
  async setLocalDescription(d){this.localDescription=d;}
  close(){this.closed=true;}
};
global.MediaStreamTrackGenerator=class {
  constructor({kind}){
    this.kind=kind;this.times=[];
    this.writable={getWriter:()=>({desiredSize:1,
      write:async frame=>{this.times.push(frame.timestamp);},abort:async()=>{}})};
  }
  stop(){this.stopped=true;}
};
global.VideoFrame=class {
  constructor(bytes,settings){
    assert.equal(bytes.length,32*32*3/2);
    assert.equal(settings.format,'I420');
    this.timestamp=settings.timestamp;
  }
  close(){}
};
for(const file of ['room-media','relay-codec','relay-plan','quality','relay-wire','relay-rtp','relay-media'])
  require('../app/stream/'+file+'.js');
const R=FrameRelayRtp,W=FrameRelayWire;
const configuration={iceServers:[],iceTransportPolicy:'relay'};
function checkSignal(){
  assert(R.supported());
  const signal=(sdp,type='offer')=>R.signal({description:{type,sdp},mesh:{op:'direct'}});
  assert.deepEqual(signal(sdp),{description:{type:'offer',sdp}});
  assert(signal(sdp.replace('sendonly','recvonly'),'answer'));
  assert.equal(signal(sdp,'answer'),null);
  assert.equal(signal(sdp,'pranswer'),null);
  for(const bad of [sdp+'m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',
    sdp+'a=recvonly\r\n',sdp.replace('sendonly','sendrecv'),sdp.replace('sendonly','inactive'),
    sdp.replace('video','application'),sdp.replace('VP8','H264'),
    sdp.replace('SAVPF 96 97','SAVPF 99'),sdp.replace('rtx','H264'),sdp+'a=x:'+'X'.repeat(48000)])
    assert.equal(signal(bad),null,bad.slice(0,150));
  const candidate='candidate:1 1 UDP 1234 192.0.2.1 5000 typ relay';
  const clean=R.signal({candidate:{candidate,sdpMLineIndex:4,sdpMid:'0',other:2},viewerPaused:true});
  assert.deepEqual(clean,{candidate:{candidate,sdpMLineIndex:0,sdpMid:'0'}});
  assert.equal(R.signal({candidate:{candidate:candidate+'\r\na=inactive'}}),null);
}
const data=Uint8Array.from({length:31999},(_,i)=>i%251);
const metadata=(seq,key)=>({key,ts:9000000000+seq*16667,width:2560,height:1440,codec:'avc1.420033'});
const sign=(host,seq,key=true)=>W.sign(host.privateKey,seq,data,metadata(seq,key));
async function checkReader(host){
  const delivered=[],forwarded=[],key=await W.importKey(host.publicKey);
  const target=new W.Reader(key,(payload,meta,seq)=>{
    assert.deepEqual(payload,data);assert.deepEqual(meta,metadata(seq,seq!==2));
    delivered.push(seq);return true;
  },()=>{},()=>{},(frame,seq,rtp)=>forwarded.push({frame,seq,rtp}));
  const first=await sign(host,1),second=await sign(host,2,false);
  const box=R.wrap(clock,first);
  const payload=R.unwrap(box);
  assert.deepEqual(payload.clock,clock);assert.deepEqual(payload.frame,first);
  assert.equal(payload.frame.byteOffset,clock.byteLength);
  assert.equal(R.unwrap(box.slice(0,-1)),null);
  assert.equal(R.unwrap(R.wrap(clock,new Uint8Array(84))),null);
  assert.equal(R.unwrap(R.wrap(new ArrayBuffer(4097),first)),null);
  assert.equal(R.unwrap(new ArrayBuffer(7)),null);
  target.whole(payload.frame);target.whole(R.unwrap(R.wrap(clock,second)).frame);
  await target.queue;
  assert.deepEqual(delivered,[1,2]);
  assert.deepEqual(forwarded.map(f=>f.rtp),[true,true]);
  assert.deepEqual(forwarded[0].frame,first);
  // RTP -> legacy and back, including a nonzero offset in the RTP envelope.
  const other=[],legacy=new W.Reader(key,(_d,m,s)=>{other.push(s);return true;},()=>{},()=>{});
  for(const packet of W.split(payload.frame))legacy.push(packet);
  await legacy.queue;assert.deepEqual(other,[1]);
  target.whole(first);target.whole(await sign(host,4,false));await target.queue;
  assert.equal(target.drops.gap,1);
  const altered=await sign(host,5);altered[12]^=1;
  target.whole(altered);target.whole(await sign(await W.identity(),6));
  await target.queue;assert.equal(target.drops.invalid,2);
  assert.deepEqual(forwarded.map(f=>f.seq),[1,2]);
  const old=await sign(host,7);
  target.whole(old);const pending=target.queue;target.reset();await pending;
  assert.deepEqual(delivered,[1,2]);
  for(const packet of W.split(await sign(host,8)))target.push(packet);
  await target.queue;
  assert.deepEqual(delivered,[1,2,8]);assert.equal(forwarded[2].rtp,false);
}
async function checkLink(host){
  let active=true,failures=0,requests=0,ready=0;
  const sent=[],budget=new W.Budget(Infinity),idr=await sign(host,1),delta=await sign(host,2,false);
  const link=new R.Link({transport:{configuration,relay:true},out:true,kbits:22000,
    active:()=>active,needKey:()=>requests++,onReady:()=>ready++,onFail:()=>failures++,
    send:m=>{sent.push(m);return true;}});
  try{
    await flush();
    const pc=link.entry.pc;
    assert.equal(pc.configuration.iceTransportPolicy,'relay');
    assert.equal(pc.configuration.encodedInsertableStreams,true);
    assert(R.signal(sent[0]));
    let exported=0;
    pc.onicecandidate({candidate:{type:'host',toJSON:()=>exported++}});
    assert.equal(exported,0);
    pc.connectionState='connected';pc.onconnectionstatechange();
    const tick=async()=>{pc.sender.input.enqueue({data:clock.slice(0)});await flush();return pc.sender.output.at(-1);};
    assert.equal(link.push(idr,budget),0);
    assert.deepEqual(await tick(),clock);assert.equal(ready,1);
    assert.equal(link.push(delta,budget),0);
    assert.equal(link.push(idr,budget),idr.length);
    assert.deepEqual(R.unwrap(await tick()).frame,idr);
    for(let n=0;n<4;n++)assert.equal(link.push(delta,budget),delta.length);
    const batch=await tick();
    assert.deepEqual(R.unwrap(batch).frames,[delta,delta,delta,delta]);
    new DataView(batch).setUint32(clock.byteLength,0xffffffff);
    assert.equal(R.unwrap(batch),null);
    assert.equal(link.push(delta,budget),delta.length);
    active=false;assert.deepEqual(await tick(),clock);assert.equal(link.bytes,0);
    active=true;assert.equal(link.push(delta,budget),0);
    link.push(idr,budget);now+=300;
    assert.deepEqual(await tick(),clock);assert.equal(link.bytes,0);
    assert.equal(requests,1);assert(link.recovery);
    assert.equal(link.push(idr,new W.Budget(0)),0);
    link.push(idr,budget);
    for(let i=0;i<16;i++)link.push(delta,budget);
    assert.equal(link.queue.length,0);assert.equal(link.bytes,0);assert(link.waitKey);
    const t=link.clock.times;
    assert(t.length>5&&t.every((v,i)=>i===0||v>t[i-1]));
    link.fail();link.fail();assert.equal(failures,1);
    assert(pc.closed&&link.clock.stopped);assert.equal(link.push(idr,budget),0);
  }finally{link.close();}
}
FrameRelayCodec.Sink=class {
  reset(){}
  push(){return true;}
  close(){}
};
function checkPublisher(){
  for(const mode of ['request','stall']){
    const p=new FrameRelay.Publisher({profile:{kbits:22000}});
    const token=crypto.randomUUID(),messages=[];
    let closed=0,keys=0;
    const e={tag:token,stalls:0,canRtp:true,video:{ready:true,close(){closed++;}},
      send:m=>messages.push(m.mesh)};
    p.connections.set('guest',{publisher:e});p.parents.set('guest',null);
    p.running=true;p.capture={getVideoTracks:()=>[{enabled:true}]};
    p.source={onDemandKeys:true,keyframe(){keys++;}};
    const send=m=>p.control('guest',e,m);
    send({op:'fallback',token:crypto.randomUUID()});
    assert.equal(closed,0);
    if(mode==='request')send({op:'fallback',token});
    else{
      const report=frames=>{
        now+=1600;p.encodedFrames+=frames;send({op:'report',fps:0,mbps:0});
      };
      for(let i=0;i<5;i++)report(0); // Static source
      p.running=false;for(let i=0;i<5;i++)report(25); // Paused host
      p.running=true;report(60);report(60);
      assert.equal(closed,0);
      report(60);
    }
    send({op:'fallback',token});
    assert.equal(closed,1);assert(keys>0);assert.equal(e.video,null);
    assert.equal(e.canRtp,false);assert.equal(e.waitKey,true);
    assert.deepEqual(messages,[{op:'direct'}]);
  }
}
async function checkRepair(host){
  const key=await W.importKey(host.publicKey);
  const [first,missing,delta,more,refresh]=await Promise.all([sign(host,1),sign(host,2,false),
    sign(host,3,false),sign(host,4,false),sign(host,5)]);
  for(const action of ['recover','invalid','timeout','unavailable','late','reset','refresh','largeGap','legacy']){
    now+=1000;
    const frames=[],forwarded=[],requests=[],keys=[],cache=new W.RepairCache();
    const reader=new W.Reader(key,(_d,_m,n,t)=>{frames.push([n,t]);return true;},()=>keys.push(now),
      ()=>assert.fail(),(_f,n)=>forwarded.push(n));
    const budget=new W.Budget(20);
    cache.remember(missing,action==='unavailable'?now-221:now);
    let response;
    const sender={readyState:'open',bufferedAmount:0,send:packet=>{response=packet;}};
    if(action!=='legacy')reader.repair={readyState:'open',send:request=>{
      requests.push(new DataView(request).getUint32(0));
      const sent=cache.resend(sender,request,budget);
      assert.equal(sent,action==='unavailable'?8:missing.length+4);
      assert.equal(cache.resend(sender,request,budget),0);
      queueMicrotask(()=>{
        now+=24;
        if(action==='reset'){reader.reset();reader.reply(response);return;}
        if(action==='refresh'){reader.whole(refresh);return;}
        if(action==='late'){reader.whole(missing);return;}
        if(action==='invalid')new Uint8Array(response)[100]^=1;
        if(action!=='timeout')reader.reply(response);
      });
    }};
    reader.whole(first);await reader.queue;
    now+=33;
    if(action!=='largeGap')reader.whole(delta);
    reader.whole(more);await reader.queue;await reader.queue;
    if(response)reader.reply(response); // stale or duplicated answer
    const repaired=action==='recover'||action==='late';
    const expected=repaired?[1,2,3,4]:action==='refresh'?[1,5]:[1];
    assert.deepEqual(frames.map(f=>f[0]),expected,action);
    assert.deepEqual(forwarded,expected,action);
    assert.deepEqual(requests,['largeGap','legacy'].includes(action)?[]:[2],action);
    assert.equal(reader.recovered,repaired?1:0);
    assert(!reader.retry);
    if(repaired){
      assert.equal(keys.length,0);
      assert(frames.slice(1).every(f=>f[1]===now));
    }else if(!['reset','refresh'].includes(action))assert(keys.length>0);
    if(action==='invalid')assert.equal(reader.drops.invalid,1);
    if(action==='timeout')assert.equal(reader.repairs.timedOut,1);
    if(action==='unavailable')assert.equal(reader.repairs.cacheMiss,1);
    if(action==='largeGap')assert.equal(reader.repairs.tooWide,1);
    if(action==='legacy')assert.equal(reader.repairs.noRepair,1);
    if(action==='refresh'){assert.equal(reader.repairs.keyQueued,1);assert.equal(keys.length,0);}
  }
  const cache=new W.RepairCache();
  cache.remember(first,now);cache.remember(new Uint8Array(48*1024+1),now);
  assert.equal(cache.recent.size,0);
  for(let i=0;i<20;i++)cache.remember(await sign(host,i+1,false),now);
  assert.equal(cache.recent.size,10);assert(!cache.recent.has(10));
  const noSend={readyState:'open',bufferedAmount:1,send:()=>assert.fail()};
  const request=new ArrayBuffer(4);new DataView(request).setUint32(0,19);
  assert.equal(cache.resend(noSend,request,new W.Budget(20)),0);
  noSend.bufferedAmount=0;
  assert.equal(cache.resend(noSend,request,new W.Budget(0)),0);
}
async function checkPair(host){
  const key=await W.importKey(host.publicKey);
  const large=n=>W.sign(host.privateKey,n,new Uint8Array(54*1024),metadata(n,false));
  const [first,a,b,c,d,e,f]=await Promise.all([sign(host,1),large(2),large(3),sign(host,4,false),
    sign(host,5,false),sign(host,6,false),sign(host,7,false)]);
  const awaitedKey=await sign(host,8);
  const legacy=new W.RepairCache();
  legacy.remember(a,now);assert.equal(legacy.recent.size,0);
  const budget=new W.Budget(Infinity);
  for(const action of ['pair','late','invalid','miss','partial','queued','wide','cooldown','reset']){
    now+=1500;
    const cache=new W.RepairCache(true),replies=[],received=[],forwarded=[];
    let keys=0;
    const reader=new W.Reader(key,(_d,_m,n)=>{received.push(n);return true;},()=>keys++,
      ()=>assert.fail(),(_f,n)=>forwarded.push(n));
    const sender={readyState:'open',bufferedAmount:0,send:p=>replies.push(p)};
    cache.remember(a,now);if(action!=='miss')cache.remember(b,now);
    reader.repairPair=true;
    reader.repair={readyState:'open',send:req=>{
      cache.resend(sender,req,budget);
      queueMicrotask(()=>{
        now+=20;
        if(action==='reset'){reader.reset();return;}
        if(action==='miss'){reader.reply(replies[0]);return;}
        if(action==='invalid')new Uint8Array(replies[1])[120]^=1;
        reader.reply(replies[1]);reader.reply(replies[1]);
        if(action==='late')reader.whole(a);
        else if(action!=='partial')reader.reply(replies[0]);
      });
    }};
    reader.whole(first);await reader.queue;
    reader.whole(action==='wide'?d:c);
    if(action==='queued')reader.whole(awaitedKey);
    await reader.queue;
    const ok=['pair','late','cooldown'].includes(action);
    if(action==='cooldown'){
      reader.whole(e);await reader.queue;
      assert.equal(reader.repairs.rateLimited,1);
    }
    const expected=ok?[1,2,3,4]:action==='queued'?[1,8]:[1];
    assert.deepEqual(received,expected,action);assert.deepEqual(forwarded,expected);
    assert.equal(reader.recovered,ok?2:0);assert.equal(reader.retry??null,null);
    if(action==='pair'||action==='late')assert.equal(keys,0);
    if(action==='partial')assert.equal(reader.repairs.timedOut,1);
    if(action==='invalid')assert.equal(reader.drops.invalid,1);
    if(action==='miss')assert.equal(reader.repairs.cacheMiss,1);
    if(action==='wide')assert.equal(reader.repairs.tooWide,1);
    if(action==='queued'){assert.equal(keys,0);assert.equal(reader.repairs.keyQueued,1);}
  }
  const request=(...seqs)=>{
    const v=new DataView(new ArrayBuffer(4*seqs.length));
    seqs.forEach((n,i)=>v.setUint32(4*i,n));return v.buffer;
  };
  const sender={readyState:'open',bufferedAmount:0,send:()=>{}};
  {
    const cache=new W.RepairCache(true);
    for(const x of [a,b,c,d,e,f])cache.remember(x,now);
    const send=(...ns)=>cache.resend(sender,request(...ns),budget);
    assert.equal(send(3,5),0);assert.equal(send(3,4,5),0);
    assert(send(3,4)>8);now+=90;assert(send(5,6)>8);now+=90;assert.equal(send(7),0);
    now+=1000;cache.remember(f,now);assert(send(7)>8);
    const third=await large(9),fourth=await large(10);
    now+=1000;
    for(const frame of [a,b,third,fourth])cache.remember(frame,now);
    assert(send(2,3)>8);now+=90;assert.equal(send(9,10),0); // bytes before count
  }
}
async function checkFeedback(host){
  const messages=[];
  const viewer=new FrameRelay.Viewer('host',{configuration,send:m=>{messages.push(m.mesh);return true;}},0,true);
  try{
    viewer.entry.pc.ondatachannel({channel:{label:'fr-video-v1',readyState:'open'}});
    await viewer.init({key:host.publicKey,rtp:1,kbits:14000,adaptive:1});
    viewer.control({op:'direct'});
    const p=new FrameRelay.Publisher({directOnly:true,profile:{...FrameQuality.choose('balanced'),adaptiveQuality:true}});
    const changes=[],e={send:()=>{}};
    p.connections.set('guest',{publisher:e});p.parents.set('guest',null);
    p.running=true;p.controller=new FrameQuality.Controller(p.profile);
    p.source={setQuality:quality=>changes.push(quality.kbits)};
    // A burst catch-up masks the gaps in both average FPS and consecutive
    // timestamps. The next two reports must still lower the common rate.
    const report=async(breaks,waiting)=>{
      now+=1600;p.encodedFrames+=80;viewer.frames=80;
      viewer.reader.drops.gap+=breaks;viewer.reader.drops.waiting+=waiting;
      viewer.report();
      const row=messages.at(-1);
      assert.equal(row.breaks,breaks);assert.equal(row.waiting,waiting);
      assert.equal(row.gapMs,0);assert.equal(row.fps,50);
      p.control('guest',e,row);await flush();
    };
    await report(0,0);await report(2,23);assert.deepEqual(changes,[]);
    await report(3,24);assert.deepEqual(changes,[6800]);
    await report(0,0);viewer.reset();await report(0,0);
    assert.deepEqual(changes,[6800]);
  }finally{await viewer.disconnect();}
}
async function checkReceiveProbe(){
  const epoch={};
  let values={nackCount:13,retransmittedPacketsReceived:4,jitterBufferDelay:1,jitterBufferEmittedCount:120};
  const receiver={async getStats(){
    return [{type:'candidate-pair',address:'private'}, {type:'inbound-rtp',kind:'audio',jitter:999},
      {type:'inbound-rtp',kind:'video',id:'private',jitter:.003,...values}];
  }};
  const probe=new R.ReceiveProbe(receiver);
  const initial=probe.sample(epoch);await flush();
  assert.equal(initial.nack,undefined);
  probe.frame({getMetadata(){throw Error('unsupported');}});
  for(const receiveTime of [500,516,566,588])probe.frame({getMetadata:()=>({receiveTime})});
  values={nackCount:17,retransmittedPacketsReceived:7,jitterBufferDelay:1.25,jitterBufferEmittedCount:130};
  const row=probe.sample(epoch);await flush();
  assert.deepEqual(row,{maxReceiveMs:50,jitterMs:3,nack:4,rtx:3,meanBufferMs:25});
  assert(!JSON.stringify(probe.previous).includes('private'));
  values={nackCount:1};
  const reset=probe.sample(epoch);await flush();
  assert.equal(reset.nack,undefined);assert.equal(reset.rtx,undefined);assert.equal(reset.meanBufferMs,undefined);
  const fresh=probe.sample({});await flush();
  assert.equal(fresh.nack,undefined);assert.equal(fresh.maxReceiveMs,undefined);
  let complete;
  receiver.getStats=()=>new Promise(resolve=>{complete=resolve;});
  const late=probe.sample(epoch);
  probe.sample({});complete([{type:'inbound-rtp',kind:'video',jitter:1}]);await flush();
  assert.equal(late.jitterMs,undefined);
  receiver.getStats=()=>Promise.reject(Error('closed'));
  probe.sample(epoch);await flush();assert(!probe.busy);
}
async function checkViewer(host){
  const frames=await sign(host,1),messages=[];
  const transport={configuration,relay:true,send:m=>{messages.push(m.mesh);return true;}};
  const viewer=new FrameRelay.Viewer('host',transport,50);
  try{
    const dc={label:'fr-video-v1',readyState:'open'};
    viewer.entry.pc.ondatachannel({channel:dc});
    await viewer.init({key:host.publicKey,rtp:1,kbits:22000});
    assert.equal(messages[0].rtp,1);
    assert.equal(messages[0].repair,1);
    assert.equal(messages[0].repairPair,1);
    const token=crypto.randomUUID();
    viewer.control({op:'direct',rtp:1,token});
    assert(!viewer.reader.repair);
    const legacy=()=>{for(const packet of W.split(frames))dc.onmessage({data:packet});return viewer.reader.queue;};
    await legacy();assert.equal(viewer.rxFrames,0);
    viewer.video.fail();assert.deepEqual(messages.at(-1),{op:'fallback',token});
    viewer.control({op:'direct'});assert.equal(viewer.video,null);
    const output=[],child=crypto.randomUUID();
    viewer.edges.set(child,{out:true,dc:{readyState:'open',bufferedAmount:0,send:p=>output.push(p)}});
    viewer.held=true;await legacy();assert.equal(output.length,0);
    viewer.held=false;viewer.setPaused(true);await legacy();assert.equal(output.length,0);
    viewer.setPaused(false);await legacy();
    assert.equal(viewer.rxFrames,1);assert.deepEqual(output,W.split(frames));
    viewer.stopHelping();assert.equal(viewer.upload,0);assert.equal(viewer.edges.size,0);
    viewer.control({op:'edge',token:child,out:true,rtp:1});
    assert.equal(viewer.edges.size,0);assert.deepEqual(messages.at(-1),{op:'failed',token:child});
  }finally{await viewer.disconnect();}
}
(async()=>{
  checkSignal();checkPublisher();await checkReceiveProbe();
  const host=await W.identity();
  await checkReader(host);await checkLink(host);await checkViewer(host);await checkRepair(host);
  await checkPair(host);await checkFeedback(host);
  console.log('Relay RTP framing, signatures, sequence, pause, TURN, congestion, fallback and opt-out OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
