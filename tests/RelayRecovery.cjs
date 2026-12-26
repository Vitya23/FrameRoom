// Offline. Real frame packing and reading, tiny synthetic payloads, fake
// encoder/decoder, transport and clock. No browser, devices or ICE.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
if(!global.CustomEvent)global.CustomEvent=class extends Event {
  constructor(name,{detail}){super(name);this.detail=detail;}
};
global.RTCPeerConnection=class {close(){}};
let now=1000,nextTimer=1;
const timers=new Map();
Object.defineProperty(global,'performance',{value:{now:()=>now},configurable:true});
global.setTimeout=(fn,delay)=>{
  const id=nextTimer++;
  timers.set(id,{fn,at:now+delay});return id;
};
global.setInterval=(fn,delay)=>{
  const id=setTimeout(fn,delay);timers.get(id).interval=delay;return id;
};
global.clearInterval=global.clearTimeout=id=>timers.delete(id);
function advance(ms){
  const end=now+ms;
  for(;;){
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>end)break;
    const [id,t]=next;now=t.at;
    if(t.interval)t.at+=t.interval;
    else timers.delete(id);
    t.fn();
  }
  now=end;
}
for(const name of ['room-media','relay-codec','relay-plan','relay-wire','relay-media'])
  require('../app/stream/'+name+'.js');
const W=FrameRelayWire;
const profile={kbits:22000,width:2560,height:1440,fps:60,constant:true};
const meta=(n,key)=>({key,ts:n*16667,codec:'avc1.420033',width:profile.width,height:profile.height});
const data=new Uint8Array(128);
function publisher(identity){
  const host=new FrameRelay.Publisher({profile});
  const sent=[];
  let requests=0;
  host.identity=identity;
  host.capture={getVideoTracks:()=>[{enabled:true}]};
  host.source={start(){},stop(){},keyframe(){requests++;}};
  const dc={readyState:'open',bufferedAmount:0,send(packet){
    const view=new DataView(packet);
    if(view.getUint32(4)===0)sent.push(view.getUint32(0));
  }};
  host.parents.set('guest',null);
  host.connections.set('guest',{publisher:{sentBytes:0,dc,waitKey:true}});
  host.gate(true);
  function frame(n,key=false){host.encode(data,meta(n,key));}
  function fill(){frame(1,true);frame(2);frame(3);assert.equal(host.queued,3);}
  return {host,sent,fill,frame,requests:()=>requests};
}
async function checkPublisher(identity){
  {
    const {host}=publisher(identity);
    host.source.inputFrames=0;
    host.stats();
    function sample(input,encoded){
      host.source.inputFrames+=input;host.encodedFrames+=encoded;
      host.bytes+=encoded*10000;advance(1000);host.stats();
    }
    sample(57,55);sample(46,17);sample(39,39);
    assert.equal(host.lowPoint.input,46);assert.equal(host.lowPoint.fps,17);
    assert.equal(host.lowPoint.mbps,1.36);
    host.gate(false);assert.equal(host.lowPoint,null);
    host.gate(true);host.stats();sample(58,57);
    assert.equal(host.lowPoint.fps,57);
  }
  {
    const {host,sent,fill,frame}=publisher(identity);
    fill();frame(4,true);
    await host.queue;
    frame(5);await host.queue;
    assert.deepEqual(sent,[1,2,3,4,5],'recovery keyframe needs one reserved slot');
    assert.equal(host.queued,0);
  }
  {
    const {host,sent,fill,frame,requests}=publisher(identity);
    fill();frame(4);
    await host.queue;
    assert(requests()>0,'overflow must request a new keyframe');
    frame(5);await host.queue;
    assert.deepEqual(sent,[1,2,3],'skip dependent deltas until a fresh keyframe');
    frame(6,true);frame(7);await host.queue;
    assert.deepEqual(sent,[1,2,3,6,7]);
  }
  {
    const {host,sent,fill,frame}=publisher(identity);
    fill();
    for(let n=4;n<=40;n++){
      frame(n,true);
      assert(host.queued<=4,'repeated keyframes must not grow the queue');
    }
    await host.queue;
    assert(sent.length<=4);
    frame(41,true);await host.queue;
    assert.equal(sent.at(-1),41);
  }
  {
    // Pause while packing is in flight, start a fresh generation and then
    // allow the old one to finish. No pre-pause payload may escape.
    const {host,sent,fill,frame}=publisher(identity);
    const pack=W.pack;
    let release,started=false;
    const blocked=new Promise(resolve=>{release=resolve;});
    W.pack=async(...args)=>{started=true;await blocked;return pack(...args);};
    try{
      fill();frame(4,true);
      const stale=host.queue;
      await Promise.resolve();assert(started);
      host.gate(false);assert.equal(host.queued,0);
      frame(5);assert.equal(host.queued,0);
      W.pack=pack;host.gate(true);
      frame(5,true);frame(6);await host.queue;
      release();await stale;
      assert.deepEqual(sent,[5,6]);
      assert.equal(host.queued,0);assert(host.running);
    }finally{W.pack=pack;release();}
  }
}
FrameRelayCodec.Sink=class {
  reset(){}
  close(){}
  push(){return true;}
};
async function checkViewer(identity){
  const key=await W.pack(identity.privateKey,1,data,meta(1,true));
  for(const action of ['repeat','reset','drop','key','rejected-key']){
    const requests=[],start=now;
    const viewer=new FrameRelay.Viewer('host',{send(m){
      if(m.mesh?.op==='key')requests.push(now-start);
      return true;
    }});
    viewer.dc={readyState:'open'};
    await viewer.init({key:identity.publicKey,kbits:profile.kbits});
    viewer.control({op:'direct'});
    assert.deepEqual(requests,[0]);
    for(let i=0;i<5;i++){advance(40);viewer.keyframe();}
    if(action==='reset')viewer.reset();
    if(action==='drop'){
      viewer.drop('host');
      assert.equal(timers.size,0,'drop must clear the timer immediately');
    }
    if(action==='key'||action==='rejected-key'){
      if(action==='rejected-key')viewer.sink.push=()=>false;
      for(const packet of key)viewer.reader.push(packet);
      await viewer.reader.queue;
      assert.equal(viewer.frames,action==='key'?1:0);
    }
    advance(159);assert.deepEqual(requests,[0]);
    advance(1);
    const expected=action==='repeat'||action==='rejected-key'?[0,360]:[0];
    assert.deepEqual(requests,expected,action);
    advance(500);assert.deepEqual(requests,expected,'no duplicate requests after '+action);
    viewer.drop('host');assert.equal(timers.size,0);
  }
}
async function run(){
  const identity=await W.identity();
  await checkPublisher(identity);
  await checkViewer(identity);
  console.log('Relay recovery OK: bounded keyframe reserve, skipped deltas, pause, request delay and cancellation.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
