// Synthetic time, frames and WebView2 endpoints. Exercise the real Source,
// Sink, HEVC and D3D11 bridges without a device, browser or live stream.
'use strict';
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
global.location={origin:'http://127.0.0.1:57861'};
global.frameRoomHevc=global.frameRoomD3D=true;
let now=0;
const timers=new Map();
Object.defineProperty(global,'performance',{value:{now:()=>now}});
global.setTimeout=(fn,ms)=>{timers.set(fn,now+ms);return fn;};
global.clearTimeout=fn=>timers.delete(fn);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function advance(ms){
  now+=ms;
  for(const [fn,at] of [...timers])if(at<=now&&timers.delete(fn))fn();
  await tick();
}
const handlers=new EventEmitter();
const opened=[],players=[],pushes=[],buffers=new Map();
function share(type,id,bytes,stride){
  const buffer=new ArrayBuffer(bytes);
  buffers.set(buffer,id);
  handlers.emit('sharedbufferreceived',{additionalData:{type,id,stride},getBuffer:()=>buffer});
  return buffer;
}
let input,stride,draws=0;
global.chrome={webview:{
  addEventListener:(type,fn)=>handlers.on(type,fn),
  removeEventListener:(type,fn)=>handlers.off(type,fn),
  releaseBuffer:b=>assert(buffers.delete(b)),
  postMessage(text){
    const [tag,a,b,...args]=text.split(' ');
    const reply=data=>handlers.emit('message',{data});
    if(tag==='fr-hevc'){
      if(a==='open'){
        const [width,height,fps,kbits]=args.map(Number);
        opened.push({width,height,fps,kbits});
        stride=Math.max(4194304,width*height*4);
        input=share(tag,b,stride*6,stride);
      }else if(a==='push'){
        const [slot,ts,key]=args;
        new Uint8Array(input,stride*(3+Number(slot)),5).set([0,0,0,1,key==='1'?38:2]);
        reply('fr-hevc free '+b+' '+slot);
        reply(['fr-hevc','chunk',b,slot,ts,key,5].join(' '));
      }
    }else if(tag==='fr-d3d'){
      if(b==='open'){
        players.push(args.map(Number));
        queueMicrotask(()=>share(tag,a,4194304+7*262144));
      }else if(b==='push'){
        pushes.push(args[3]);
        reply('fr-d3d '+a+' free '+args[0]+' 0 0 0');
      }
    }
  }
}};
global.OffscreenCanvas=class {
  constructor(width,height){Object.assign(this,{width,height,format:'RGBA'});}
  getContext(){return {canvas:this,drawImage:()=>draws++};}
};
global.VideoFrame=class {
  constructor({width,height,format='NV12',timestamp},{timestamp:ts=timestamp}={}){
    Object.assign(this,{width,height,format,timestamp:ts,visibleRect:{width,height},displayWidth:width,displayHeight:height});
  }
  allocationSize(){return this.width*this.height*(this.format==='RGBA'?4:1.5);}
  async copyTo(dst){
    assert.equal(dst.byteLength,this.allocationSize());
    return this.format==='RGBA'?[{offset:0,stride:4*this.width}]:
      [{offset:0,stride:this.width},{offset:this.width*this.height,stride:this.width}];
  }
  clone(){assert(!this.closed);return new VideoFrame(this);}
  close(){this.closed=true;}
};
global.MediaStreamTrackProcessor=class {
  constructor({track}){this.readable=new ReadableStream({start:c=>{track.input=c;}});}
};
global.MediaStreamTrackGenerator=class {
  writable={getWriter:()=>({async write(){},async abort(){}})};
  stop(){this.stopped=true;}
};
global.VideoEncoder=class {
  constructor(callbacks){this.callbacks=callbacks;this.encodeQueueSize=0;}
  configure({width,height,framerate,bitrate}){
    this.state='configured';opened.push({width,height,fps:framerate,kbits:bitrate/1000});
  }
  encode({timestamp},{keyFrame}){
    queueMicrotask(()=>this.callbacks.output({timestamp,type:keyFrame?'key':'delta',byteLength:5,
      copyTo:dst=>dst.set([0,0,0,1,keyFrame?101:65])}));
  }
  close(){this.state='closed';}
};
global.EncodedVideoChunk=class {constructor(args){Object.assign(this,args);}};
global.VideoDecoder=class {
  constructor({output}){this.output=output;this.decodeQueueSize=0;}
  configure(config){this.config=config;this.state='configured';}
  decode({type,timestamp}){
    if(!this.started)assert.equal(type,'key');
    this.started=true;
    this.output(new VideoFrame({width:this.config.codedWidth,height:this.config.codedHeight,timestamp}));
  }
  close(){this.state='closed';}
};
require('../app/stream/relay-codec.js');
require('../app/stream/hevc.js');
require('../app/stream/native-player.js');
const makeTrack=()=>Object.assign(new EventTarget(),{kind:'video',readyState:'live',enabled:true,muted:false});
const fast={width:1920,height:1080,fps:60,kbits:14000};
const slow={...fast,fps:30,kbits:6800};
const small={...slow,width:1280,height:720,kbits:4300};
async function run(videoCodec){
  const errors=[],frames=[],fail=e=>errors.push(e);
  const sink=new FrameRelayCodec.Sink({error:fail,needKey:()=>fail('missing IDR')});
  const native=new FrameRelayCodec.Sink({error:fail,needKey:()=>fail('native missing IDR')});
  const player=new FrameNativePlayer(native,{changed(){},failed:fail});
  const outputTrack=sink.track;
  const initial=Object.freeze({...fast,videoCodec,constant:true,mode:'games',priority60:true});
  const source=new FrameRelayCodec.Source({profile:initial,error:fail,output:(data,meta)=>{
    frames.push(meta);assert(sink.push(data,meta));assert(native.push(data,meta));
  }});
  let track=makeTrack();
  const push=async ts=>{track.input.enqueue(new VideoFrame({...fast,timestamp:ts}));await tick();};
  const check=(expected,key=true)=>{
    assert.deepEqual(errors,[]);
    assert.deepEqual(opened.at(-1),expected);
    assert.deepEqual(players.at(-1),[videoCodec==='hevc'?2:1,expected.width,expected.height]);
    assert.equal(pushes.at(-1),key?'1':'0');
    assert.equal(frames.at(-1).key,key);
    assert.equal(FrameRelayCodec.format(frames.at(-1).codec),videoCodec);
    assert.equal(sink.track,outputTrack);assert(!outputTrack.stopped);
    assert.equal(sink.decoded,frames.length);
    assert(frames.every((f,i)=>!i||frames[i-1].ts<f.ts));
  };
  try{
    assert(source.setProfile({...fast,videoCodec:'vp9'}));
    assert.equal(source.profile.videoCodec,videoCodec);
    source.start(track);await push(100000);check(fast);
    await advance(17);await push(117000);check(fast,false);
    const old=source.session.codec;
    for(const bad of [{fps:24},{height:719},{width:2562},{kbits:0},{kbits:22001},{constant:1}])
      assert.equal(source.setProfile({...fast,...bad}),false);
    assert.equal(source.session.codec,old);
    source.keyframe();
    assert(source.setProfile({...slow,priority60:false,mode:'movies',constant:false}));
    assert.equal(source.profile.mode,'movies');assert.equal(source.profile.priority60,false);
    assert.equal(old.state,'closed');assert.equal(frames.length,2);
    old.callbacks?.error(Error('late'));old.callbacks?.output({byteLength:0});
    await advance(15);await push(132000);check(slow);
    const decoder=sink.decoder;
    assert(source.setProfile(small));
    await advance(45);check(small);
    assert.equal(decoder.state,'closed');assert.notEqual(sink.decoder,decoder);
    assert.equal(draws,videoCodec==='hevc'?1:0);
    assert(!source.setQuality(fast));
    const reduced={width:960,height:540,fps:30,kbits:2700};
    assert(source.setQuality(reduced));await advance(45);check(reduced);
    assert.equal(frames.at(-1).ts-frames.at(-2).ts,45000);
    assert(source.setQuality(small));await advance(45);check(small);
    const n=frames.length;
    assert(source.setProfile(fast));
    track.muted=true;track.dispatchEvent(new Event('mute'));
    await advance(100);assert.equal(frames.length,n);
    track.muted=false;await push(0);check(fast);
    source.stop();assert(source.setProfile(small));
    await advance(100);assert.equal(frames.length,n+1);
    track=makeTrack();source.start(track);await push(0);check(small);
    await advance(34);await push(34000);check(small,false);
    assert.equal(frames.at(-1).ts-frames.at(-2).ts,34000);
  }finally{source.stop();player.dispose();native.close();sink.close();await tick();}
  assert.equal(buffers.size,0);assert.equal(timers.size,0);
}
(async()=>{
  for(const codec of ['h264','h264-high','hevc'])await run(codec);
  console.log('Live profiles OK: H.264, H.264 High and HEVC, rate, resize, IDR, both sink paths, idle, mute and resume');
})().catch(e=>{console.error(e);process.exitCode=1;});
