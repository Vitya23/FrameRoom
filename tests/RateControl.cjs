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
  instances=[];failures=reject;
  const track=Object.assign(new EventTarget(),{kind:'video',readyState:'live',enabled:true,muted:false});
  track.readable=new ReadableStream({start:c=>{track.controller=c;}});
  const frames=[],errors=[];
  const profile={width:1920,height:1080,fps:60,kbits:14000,constant};
  const source=new FrameRelayCodec.Source({
    profile,output:(_,meta)=>frames.push(meta),error:e=>errors.push(e)
  });
  source.start(track);
  assert.equal(source.rateMode,'');
  let timestamp=0;
  async function push(displayWidth=1920,displayHeight=1080){
    track.controller.enqueue(new VideoFrame({displayWidth,displayHeight,timestamp:timestamp+=20000}));
    await tick();
  }
  return {source,track,frames,errors,push};
}
async function run(){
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
