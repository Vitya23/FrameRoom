// Offline WebCodecs stand-ins. No GPU, browser, network or capture devices.
const assert=require('node:assert/strict');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
global.window=global;
global.EncodedVideoChunk=global.VideoDecoder=global.MediaStreamTrackGenerator=class {};
global.MediaStreamTrackProcessor=class {
  constructor({track}){this.readable=track.readable;}
};
global.VideoFrame=class {
  constructor(frame,{timestamp=frame.timestamp}={}){
    this.timestamp=timestamp;
    this.displayWidth=frame.displayWidth;
    this.displayHeight=frame.displayHeight;
  }
  clone(){return new VideoFrame(this);}
  close(){this.closed=true;}
};
let instances=[],failures=[];
global.VideoEncoder=class {
  constructor(callbacks){
    this.callbacks=callbacks;this.state='unconfigured';this.encodeQueueSize=0;
    this.failure=failures.shift();instances.push(this);
  }
  configure(cfg){
    this.cfg=cfg;
    if(this.failure==='configure')throw new TypeError('Unsupported configuration');
    this.state='configured';
  }
  encode(frame,{keyFrame}){
    if(this.failure==='encode')throw Error('Unsupported rate control');
    if(this.failure==='async'){
      queueMicrotask(()=>{this.close();this.callbacks.error(Error('Driver rejected CBR'));});
      return;
    }
    if(this.failure==='pending')return;
    const timestamp=frame.timestamp;
    queueMicrotask(()=>this.callbacks.output({
      type:keyFrame?'key':'delta',byteLength:1,timestamp,copyTo:out=>{out[0]=1;}
    }));
  }
  close(){this.state='closed';}
};
require('../app/stream/relay-codec.js');
function scenario(constant,...reject){
  return capture(60,constant,...reject);
}
function capture(fps,constant,...reject){
  instances=[];failures=reject;
  const track=Object.assign(new EventTarget(),{kind:'video',readyState:'live',enabled:true,muted:false});
  track.readable=new ReadableStream({start:c=>{track.controller=c;}});
  const frames=[],errors=[];
  const profile={width:2560,height:1440,fps,kbits:14000,constant};
  const source=new FrameRelayCodec.Source({
    profile,output:(_,meta)=>frames.push(meta),error:e=>errors.push(e)
  });
  source.start(track);
  assert.equal(source.rateMode,'');
  let timestamp=0;
  async function push(displayWidth=1920,displayHeight=1080,ts=timestamp+20000){
    timestamp=ts;
    track.controller.enqueue(new VideoFrame({displayWidth,displayHeight,timestamp}));
    await tick();
  }
  return {source,track,frames,errors,push};
}
async function pacing(){
  const original=Object.getOwnPropertyDescriptor(global,'performance');
  let now=0;
  Object.defineProperty(global,'performance',{configurable:true,value:{now:()=>now}});
  try{
    for(const fps of [60,30]){
      // 60 Hz alternating 21/12.33 ms, then 30 Hz alternating 42/24.67 ms.
      // Check both phases and sources faster than the selected rate.
      for(const [hz,offset] of [[fps,0],[fps,260/fps],[fps,-260/fps],[fps*1.2,0],[90,0],[120,0]]){
        const {source,push,frames,errors}=capture(fps,true);
        const input=new Set();
        try{
          for(let i=0;i<hz*4;i++){
            now=i*1000/hz+(i%2?offset:0);
            const ts=Math.round(now*1000);input.add(ts);
            await push(2560,1440,ts);
          }
          const label='target '+fps+' fps, input '+hz+' Hz, odd frames shifted '+offset+' ms';
          // A frame just before the interval ends may be admitted early.
          assert(Math.abs(frames.length-fps*4)<=(hz===fps?0:1),label);
          assert.equal(frames.filter(f=>f.ts>=1000000).length,fps*3,label);
          assert(frames.every(({ts},i)=>input.has(ts)&&(!i||ts>frames[i-1].ts)));
          assert.deepEqual(errors,[]);
        }finally{source.stop();}
      }
    }
    const {source,push,frames,errors,track}=capture(60,true);
    const submit=(ms,ts=ms*1000)=>{now=ms;return push(1920,1080,ts);};
    try{
      await submit(0);await submit(17);await submit(4000);
      for(let ms=4001;ms<=4008;ms++)await submit(ms);
      assert.deepEqual(frames.map(f=>f.ts),[0,17000,4000000],'no catch-up burst after a gap');
      const encoder=instances[0];
      encoder.encodeQueueSize=2;
      await submit(4017);await submit(4034);await submit(4051);
      assert.equal(frames.length,3);
      encoder.encodeQueueSize=1;encoder.ondequeue();encoder.ondequeue();await tick();
      assert.deepEqual(frames.map(f=>f.ts),[0,17000,4000000,4051000]);
      encoder.encodeQueueSize=2;await submit(4068);
      track.muted=true;track.dispatchEvent(new Event('mute'));
      encoder.encodeQueueSize=0;encoder.ondequeue();await submit(4085);
      assert.equal(frames.length,4,'no pending frame leaks across mute');
      track.muted=false;
      await submit(4100,0);await submit(4117,17000);
      assert.equal(frames.length,6);assert(frames[4].key);
      assert(frames.every(({ts},i)=>!i||ts>frames[i-1].ts));
      assert.equal(frames[5].ts-frames[4].ts,17000);
      assert.deepEqual(errors,[]);
    }finally{source.stop();}
  }finally{Object.defineProperty(global,'performance',original);}
  console.log('Pacing OK: 30/60, uneven intervals, fast inputs, gap, limited queue, mute and monotonic timestamps.');
}
async function run(){
  await pacing();
  for(const constant of [true,false,undefined,'true']){
    const {source,track,push,frames,errors}=scenario(constant);
    await push();
    assert.equal(instances.length,1);
    const cfg=instances[0].cfg;
    assert.equal(cfg.bitrate,14000000);assert.equal(cfg.latencyMode,'realtime');
    if(constant===true)assert.equal(cfg.bitrateMode,'constant');
    else assert(!('bitrateMode' in cfg));
    assert.equal(source.rateMode,constant===true?'constant':'variable');
    assert.equal(frames.length,1);assert(frames[0].key);assert.deepEqual(errors,[]);
    track.muted=true;track.dispatchEvent(new Event('mute'));
    assert.equal(source.rateMode,'');
    source.stop();
    assert.equal(source.rateMode,'');assert.equal(track.readyState,'live');
  }
  for(const failure of ['configure','encode','async']){
    const {source,push,frames,errors}=scenario(true,failure);
    await push();
    assert.equal(instances.length,2);assert.equal(instances[0].state,'closed');
    const [first,retry]=instances;
    assert.equal(first.cfg.bitrateMode,'constant');
    assert(!('bitrateMode' in retry.cfg));
    assert.deepEqual(first.cfg,{...retry.cfg,bitrateMode:'constant'});
    assert.equal(retry.cfg.hardwareAcceleration,'prefer-hardware');
    assert.equal(source.rateMode,'variable');
    assert.equal(frames.length,1);assert(frames[0].key);
    // Late callbacks must not affect the working replacement.
    first.callbacks.error(Error('Late error'));
    first.callbacks.output({byteLength:0});
    await push(1280,720);
    assert.equal(instances.length,3);assert(!('bitrateMode' in instances[2].cfg));
    assert.equal(frames.length,2);assert(frames[1].key);assert.deepEqual(errors,[]);
    source.stop();assert.equal(source.rateMode,'');
    assert(instances.every(e=>e.state==='closed'));
  }
  {
    const {source,push,errors,frames}=scenario(true,'pending');
    await push();assert.equal(source.rateMode,'constant');
    source.stop();
    instances[0].callbacks.error(Error('Late error'));
    instances[0].callbacks.output({byteLength:0});
    await tick();
    assert.equal(source.rateMode,'');assert.equal(instances.length,1);
    assert.deepEqual(errors,[]);assert.deepEqual(frames,[]);
  }
  {
    const {source,push,errors}=scenario(true,'async','configure');
    await push();
    assert.equal(instances[2].cfg.hardwareAcceleration,'prefer-software');
    assert.equal(source.rateMode,'constant');assert.deepEqual(errors,[]);
    source.stop();
  }
  {
    const {source,push,errors}=scenario(true,'async','configure','async','encode','async','configure');
    await push();
    assert.deepEqual(instances.map(e=>e.cfg.hardwareAcceleration),
      ['prefer-hardware','prefer-hardware','prefer-software','prefer-software','no-preference','no-preference']);
    assert.equal(instances[5].cfg.codec,'vp8');
    assert.equal(errors.length,1);assert.equal(source.rateMode,'');
    assert(instances.every(e=>e.state==='closed'));
  }
  console.log('Rate control OK: opt-in CBR, sync/async fallback, resize, stop and bounded retries.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
