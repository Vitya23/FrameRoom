// Run with node tests/NativeBridge.cjs. No GPU, devices or network.
// Real Sink and native-player bridge, with both ends of the WebView2 ABI
// modelled in memory. The mapping layout matches src/PlayerBridge.cs.
'use strict';
const assert=require('node:assert/strict');
const large=4*1024*1024,small=256*1024,slots=8;
const hevc='hvc1.1.6.L123.B0',avc='avc1.42002a';
let now=0;
const timers=new Set(),handlers=new Map(),messages=[],released=[];
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
global.location={origin:'http://127.0.0.1:57861'};
global.frameRoomD3D=true;
Object.defineProperty(global,'performance',{value:{now:()=>now}});
global.setInterval=fn=>{timers.add(fn);return fn;};
global.clearInterval=fn=>timers.delete(fn);
function tick(ms){
  now+=ms;
  for(const fn of [...timers])fn();
}
global.chrome={webview:{
  postMessage:m=>messages.push(m.split(' ')),
  addEventListener:(type,fn)=>handlers.set(type,fn),
  removeEventListener:(type,fn)=>{if(handlers.get(type)===fn)handlers.delete(type);},
  releaseBuffer:b=>released.push(b)
}};
function mapping(id,bytes=large+(slots-1)*small){
  const b=new ArrayBuffer(bytes);
  handlers.get('sharedbufferreceived')({additionalData:{type:'fr-d3d',id},getBuffer:()=>b});
  return b;
}
const reply=(id,msg)=>handlers.get('message')({data:'fr-d3d '+id+' '+msg});
const sent=(id,op)=>messages.filter(m=>m[0]==='fr-d3d'&&m[1]===id&&m[2]===op);
global.MediaStreamTrackGenerator=class {
  writable={getWriter:()=>({async abort(){}})};
  stop(){}
};
global.EncodedVideoChunk=class {constructor(options){Object.assign(this,options);}};
global.VideoDecoder=class {
  constructor(){this.chunks=[];this.decodeQueueSize=0;}
  configure(cfg){this.config=cfg;this.state='configured';}
  decode(chunk){this.chunks.push(chunk);}
  close(){this.state='closed';}
};
require('../app/stream/relay-codec.js');
require('../app/stream/native-player.js');

function test(fn){
  messages.length=released.length=0;
  const failures=[],changes=[],requests=[],errors=[];
  const sink=new FrameRelayCodec.Sink({error:e=>errors.push(e),needKey:()=>requests.push(now)});
  const player=new FrameNativePlayer(sink,{
    changed:s=>{changes.push(s?.id??null);if(s?.shown)s.started=true;},
    failed:reason=>{failures.push(reason);requests.push(now);}
  });
  let ts=0;
  const push=(key=false,data=new Uint8Array(128),meta={})=>sink.push(data,{
    codec:hevc,key,width:1920,height:1080,ts:ts+=16667,...meta
  });
  try{
    fn({player,sink,push,failures,changes,requests});
    assert.deepEqual(errors,[]);
  }finally{
    player.dispose();sink.close();
    assert.equal(handlers.size,0);assert.equal(timers.size,0);
    assert.equal(new Set(released).size,released.length,'mapping released twice');
  }
}

test(({player,sink,push,failures,requests})=>{
  assert(!push());assert.equal(requests.length,1);assert.equal(messages.length,0);
  const key=new Uint8Array(small+1).fill(22);
  assert(push(true,key));
  const id=player.active.id;
  assert.deepEqual(sent(id,'open'),[['fr-d3d',id,'open','2','1920','1080']]);
  assert.equal(sent(id,'push').length,0);
  const map=mapping(id);
  assert.deepEqual(sent(id,'push')[0].slice(3),['0',String(key.length),'33334','1']);
  assert.deepEqual(new Uint8Array(map,0,key.length),key);
  // Exhaust the native slots. Nothing may overwrite a picture still owned
  // by the GPU worker, including a large keyframe blocking later deltas.
  for(let i=1;i<slots;++i)assert(push(false,Uint8Array.of(i)));
  const packets=sent(id,'push');
  assert.equal(packets.length,slots);
  assert.equal(new Set(packets.map(p=>p[3])).size,slots);
  for(let i=1;i<slots;++i){
    const slot=Number(packets[i][3]);
    assert.equal(new Uint8Array(map,large+(slot-1)*small,1)[0],i);
  }
  assert(push(true,new Uint8Array(small+1).fill(99)));
  assert(push(false,Uint8Array.of(42)));
  reply(id,'free 1 0 0 0');
  assert.equal(sent(id,'push').length,slots);
  assert.equal(new Uint8Array(map)[0],22);
  reply(id,'free 0 0 0 0');
  assert.equal(sent(id,'push').length,slots+2);
  assert.equal(new Uint8Array(map)[0],99);
  assert.equal(new Uint8Array(map)[large],42);
  assert.equal(player.active.pending.length,0);assert.equal(player.active.bytes,0);
  assert.equal(sink.decoder,null);
  reply(id,'present 3 2 1 33 26');
  reply(id,'free 0 4 3 1');
  reply(id,'free 0 999 999 0');
  reply(id,'present 2 2 0 99 400');
  assert.equal(sink.decoded,4);assert.equal(player.active.shown,3);
  assert.equal(player.active.delay,33);assert.equal(player.active.maxGap,26);
  player.place([0,10,640,360,20,25]);player.place([0,10,640,360,20,25]);
  player.place(null);player.place(null);
  assert.equal(sent(id,'place').length,1);assert.equal(sent(id,'hide').length,1);
  sink.reset();sink.reset();
  assert.equal(sent(id,'close').length,1);assert.equal(released[0],map);
  assert.equal(player.active,null);assert(!push());
  assert(push(true));const next=player.active.id;assert.notEqual(next,id);
  const stale=mapping(id);
  assert(released.includes(stale));
  handlers.get('sharedbufferreceived')({additionalData:{type:'fr-d3d',id},
    getBuffer(){throw Error('old shared buffer was already released');}});
  assert.equal(player.active?.id,next,'a stale mapping error disabled a new session');
  for(const msg of ['present 50 50 0 30 7','free 0 99 99 0','error device'])reply(id,msg);
  assert.equal(player.active.id,next);assert.equal(sink.decoded,4);
  assert.equal(sent(next,'push').length,0);
  mapping(next);assert.equal(sent(next,'push').length,1);
  assert.deepEqual(failures,[]);
});

test(({player,sink,push,failures,changes})=>{
  assert(push(true));const first=player.active.id;
  assert(!push(false,undefined,{width:1280,height:720}));
  assert.equal(player.active,null);assert.equal(changes.at(-1),null);
  assert(push(true,undefined,{codec:avc,ts:0}));
  const id=player.active.id;
  assert.notEqual(id,first);assert.equal(sent(id,'open')[0][3],'1');
  const b=mapping(id);
  reply(id,'error 887A0005');
  assert(!player.enabled);assert.equal(player.active,null);
  assert.deepEqual(failures,['887A0005']);assert.equal(released.at(-1),b);
  assert(!push());assert.equal(sink.decoder,null);
  assert(push(true));assert(push());
  const decoder=sink.decoder;
  assert.equal(decoder.config.codec,hevc);
  assert.deepEqual(decoder.chunks.map(c=>c.type),['key','delta']);
  reply(id,'error stale');assert.equal(failures.length,1);
  // The explicit retry switch resets the Sink and requests a new IDR.
  player.enabled=true;sink.reset();assert(push(true));
  assert.equal(decoder.state,'closed');assert.equal(sink.decoder,null);
  assert(push(true,undefined,{codec:'vp8'}));
  assert.equal(player.active,null);assert.equal(sink.decoder.config.codec,'vp8');
});

test(({player,push,sink})=>{
  assert(push(true,undefined,{codec:'avc1.64002a'}));
  assert.equal(sent(player.active.id,'open')[0][3],'1');
  assert.equal(FrameRelayCodec.family(sink.codec),'h264');
  assert.equal(FrameRelayCodec.format(sink.codec),'h264-high');
  const fallback=[];
  sink.incompatible=name=>fallback.push(name);
  player.fail('driver');
  assert(push(true,undefined,{codec:'avc1.64002a'}));
  sink.recover(Error('High profile decoder failed'));
  assert.deepEqual(fallback,['h264-high']);
  assert(!push(true,undefined,{codec:'avc1.64002a'}));
  assert(push(true,undefined,{codec:avc}));
  assert.equal(sink.decoder.config.codec,avc);
});

for(const phase of ['startup','playing','bytes'])test(({player,sink,push,failures})=>{
  const payload=new Uint8Array(phase==='bytes'?large:128);
  assert(push(true,payload));const s=player.active;
  if(phase==='playing'){mapping(s.id);reply(s.id,'present 1 1 0 17 0');}
  // Sanity ceilings only. The queue policy can change independently of
  // this test. A large access unit must hit the byte ceiling much earlier.
  const ceiling=phase==='bytes'?8:512;
  for(let i=0;i<ceiling&&player.enabled;++i)push(false,payload);
  assert.deepEqual(failures,['congestion'],phase);
  assert.equal(s.pending.length,0);assert.equal(sent(s.id,'close').length,1);
  assert.equal(sink.decoder,null);assert(push(true));assert(sink.decoder);
});

test(({player,push,failures,sink})=>{
  let resumes=0;
  player.events.resume=()=>++resumes;
  const visibility=op=>handlers.get('message')({data:'fr-d3d '+op});
  visibility('minimized');
  assert(push(true));tick(35000);
  assert(player.sleeping&&!player.active&&!sink.decoder&&!messages.length);
  visibility('restored');assert.equal(resumes,1);
  assert(!push());assert(push(true));
  const id=player.active.id,b=mapping(id);
  visibility('minimized');assert.equal(sent(id,'close').length,1);
  assert.equal(released[0],b);assert(push());tick(35000);
  assert(!player.active&&!sink.decoder);assert.deepEqual(failures,[]);
  visibility('restored');assert.equal(resumes,2);
  assert(push(true));assert.notEqual(player.active.id,id);
});
test(({player,push,failures})=>{
  assert(push(true));
  const bad=mapping(player.active.id,1);
  assert(released.includes(bad));assert.deepEqual(failures,['mapping']);
});
test(({player,push,failures})=>{
  assert(push(true));
  handlers.get('sharedbufferreceived')({additionalData:{type:'fr-d3d',id:player.active.id},
    getBuffer(){throw Error('active mapping unavailable');}});
  assert.deepEqual(failures,['mapping']);
});
test(({player,sink,push,failures})=>{
  const saved=chrome.webview.postMessage;
  chrome.webview.postMessage=()=>{throw Error('WebView unavailable');};
  try{
    // An opening IDR is still available to WebCodecs when postMessage fails.
    assert(push(true));assert.equal(sink.decoder.chunks[0].type,'key');
    assert.deepEqual(failures,['bridge']);assert(!player.enabled);
  }finally{chrome.webview.postMessage=saved;}
});
test(({push,failures})=>{
  assert(push(true));tick(5000);assert.deepEqual(failures,['startup']);
});
test(({player,push,failures})=>{
  assert(push(true));const id=player.active.id;
  mapping(id);reply(id,'present 1 1 0 17 0');
  tick(5000);assert.deepEqual(failures,[]); // still image
  for(let i=0;i<8&&player.enabled;++i){assert(push());tick(500);}
  assert.deepEqual(failures,['stall']);
});
console.log('Native bridge slots, stale replies, reset, decoder fallback, queue bounds and watchdogs OK');
