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
  return start({fps,constant},...reject);
}
function start({fps,constant,priority60,videoCodec},...reject){
  instances=[];failures=reject;
  const track=Object.assign(new EventTarget(),{kind:'video',readyState:'live',enabled:true,muted:false});
  track.readable=new ReadableStream({start:c=>{track.controller=c;}});
  const frames=[],errors=[];
  const profile={width:2560,height:1440,fps,kbits:14000,constant,priority60,videoCodec};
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
    // A 60 Hz native source can arrive in pairs only 4.67 ms apart.
    // Include fast monitors and films to check that no frames are invented.
    for(const priority60 of [false,true])for(const [hz,offset] of [[60,10],[60,-10],[60,12],[60,-12],[100,0],[120,0],[200,0],[240,0],[24,0]]){
      const {source,push,frames,errors}=start({fps:60,constant:true,priority60});
      const input=new Set();
      try{
        for(let i=0;i<hz*6;i++){
          now=i*1000/hz+(i%2?offset:0);
          const ts=Math.round(now*1000);input.add(ts);
          await push(2560,1440,ts);
        }
        const expected=Math.min(60,hz),label=hz+' Hz, offset '+offset+', priority '+priority60;
        assert(Math.abs(frames.length-expected*6)<=(hz>60?1:0),label);
        assert.equal(frames.filter(f=>f.ts>=1000000).length,expected*5,label);
        assert(frames.every(({ts},i)=>input.has(ts)&&(!i||ts>frames[i-1].ts)));
        assert.equal(source.acceleration,'prefer-hardware');
        assert.equal(instances[0].cfg.latencyMode,'realtime');
        assert.equal(instances[0].cfg.bitrate,14000000);
        assert.deepEqual(errors,[]);
      }finally{source.stop();}
    }
    for(const priority60 of [false,true]){
      const {source,push,frames,errors,track}=start({fps:60,constant:true,priority60});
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
    }
  }finally{Object.defineProperty(global,'performance',original);}
  console.log('Pacing OK: 30/60, uneven intervals, fast inputs, gap, limited queue, mute and monotonic timestamps.');
}
async function stallRecovery(){
  const original=Object.getOwnPropertyDescriptor(global,'performance');
  let now=0;
  Object.defineProperty(global,'performance',{configurable:true,value:{now:()=>now}});
  try{
    for(const full of [false,true]){
      const {source,push,frames,errors}=scenario(true);
      const submit=ms=>{now=ms;return push(1920,1080,ms*1000);};
      try{
        await submit(0);
        const first=instances[0];
        assert.equal(frames.length,1);
        if(full)first.encodeQueueSize=2;
        else first.failure='pending';
        for(let t=20;t<3020;t+=20)await submit(t);
        assert.equal(instances.length,1);
        await submit(3020);
        assert.equal(instances.length,2);
        assert.equal(first.state,'closed');
        assert.equal(frames.length,2);
        assert(frames[1].key);
        assert.equal(frames[1].ts,3020000,'recover with the latest input');
        await submit(3040);
        assert.equal(frames.length,3);
        assert.deepEqual(errors,[]);
      }finally{source.stop();}
    }
    const {source,push,frames,errors}=scenario(true);
    const submit=ms=>{now=ms;return push(1920,1080,ms*1000);};
    try{
      await submit(0);
      const first=instances[0];
      first.failure='pending';
      for(let t=20;t<=2000;t+=20)await submit(t);
      // A long gap in capture must restart the observation window.
      for(let t=20000;t<=22000;t+=20)await submit(t);
      first.failure=null;
      await submit(22020);
      // Output, including just one successful chunk, also resets the window.
      first.failure='pending';
      for(let t=22040;t<=24000;t+=20)await submit(t);
      first.failure=null;
      await submit(24020);
      assert.equal(instances.length,1);
      assert.deepEqual(frames.map(f=>f.ts),[0,22020000,24020000]);
      assert.deepEqual(errors,[]);
    }finally{source.stop();}
  }finally{Object.defineProperty(global,'performance',original);}
  console.log('Post-start stalls recover with active input, including a full queue. Idle gaps and successful outputs reset detection.');
}
async function run(){
  await pacing();
  await stallRecovery();
  for(const videoCodec of ['av1','vp9']){
    const {source,push,frames,errors}=start({fps:60,constant:true,videoCodec});
    await push();
    assert.equal(FrameRelayCodec.family(frames[0].codec),videoCodec);
    assert(!instances[0].cfg.avc);
    source.useCompatible();await tick();
    assert.equal(instances.length,2);
    assert.equal(instances[0].state,'closed');
    assert.equal(FrameRelayCodec.family(frames.at(-1).codec),'h264');
    assert.equal(frames.at(-1).key,true);
    assert.equal(source.fallbackReason,'viewer');
    assert.deepEqual(errors,[]);source.stop();
  }
  for(const videoCodec of ['av1','hevc','vp9','h264-high']){
    const {source,push,frames,errors}=start({fps:60,constant:true,videoCodec},'configure','async');
    await push();
    assert.equal(source.fallbackReason,'encoder');
    assert.equal(FrameRelayCodec.family(frames.at(-1).codec),'h264');
    assert.deepEqual(errors,[]);source.stop();
  }
  console.log('Compatible single-encoder fallback for missing viewer and sender support OK');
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
    assert.equal(source.acceleration,'prefer-software');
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
  {
    const {source,push,errors,frames}=start({fps:60,constant:true,priority60:true},
      'configure','encode','configure','async');
    await push();
    assert.equal(source.acceleration,'no-preference');
    assert.equal(instances.at(-1).cfg.codec,'vp8');
    assert.equal(frames.length,1);assert(frames[0].key);
    assert.deepEqual(errors,[]);
    source.stop();
  }
  console.log('Rate control OK: opt-in CBR, sync/async fallback, resize, stop and bounded retries.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
