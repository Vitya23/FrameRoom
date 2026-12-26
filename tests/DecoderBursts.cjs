// Offline relay playback. Delivery and decoder progress have independent clocks.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
let now=1000,id=0;
const timers=new Map();
Object.defineProperty(global,'performance',{value:{now:()=>now},configurable:true});
global.setTimeout=(fn,ms)=>{timers.set(++id,{at:now+ms,fn});return id;};
global.clearTimeout=t=>timers.delete(t);
function advance(ms){
  const end=now+ms;
  for(;;){
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>end)break;
    timers.delete(next[0]);now=next[1].at;next[1].fn();
  }
  now=end;
}
const decoders=[],presented=[];
global.MediaStreamTrackGenerator=class {
  writable={getWriter:()=>({async write(frame){presented.push(frame.source);},async abort(){}})};
  stop(){}
};
global.EncodedVideoChunk=class {
  constructor(options){Object.assign(this,options);}
};
global.VideoFrame=class {
  constructor(frame,{timestamp}){this.timestamp=timestamp;this.source=frame.timestamp;}
  close(){}
};
global.VideoDecoder=class extends EventTarget {
  constructor(callbacks){super();this.callbacks=callbacks;this.queue=[];decoders.push(this);}
  configure(){this.state='configured';}
  get decodeQueueSize(){return this.queue.length;}
  decode(chunk){assert.equal(this.state,'configured');this.queue.push(chunk);}
  close(){this.state='closed';}
  emit(timestamp){
    const frame={displayWidth:2560,displayHeight:1440,timestamp,close(){this.closed=true;}};
    this.callbacks.output(frame);
    return frame;
  }
  drain(){
    const chunk=this.queue.shift();
    assert(chunk,'expected a queued chunk');
    this.ondequeue?.();this.dispatchEvent(new Event('dequeue'));
    this.emit(chunk.timestamp);
  }
};
require('../app/stream/relay-codec.js');
async function run(){
  let requests=0,stamp=0;
  const errors=[];
  const sink=new FrameRelayCodec.Sink({error:e=>errors.push(e),needKey:()=>requests++});
  const push=(key=false)=>sink.push(new Uint8Array(128),{
    codec:'avc1.420033',width:2560,height:1440,key,ts:stamp+=16667
  });
  // Frames from several capture intervals arrive together before any decoder callback.
  for(let i=0;i<16;i++)assert(push(i===0),'rejected burst frame '+(i+1));
  assert.equal(decoders.length,1);
  for(let i=0;i<16;i++){advance(2);decoders[0].drain();await Promise.resolve();}
  assert.equal(sink.decoded,16);
  assert.equal(presented.at(-1),stamp);
  assert.equal(sink.overloads,0);
  assert.equal(requests,0);

  // Actual stall. No frames leave the decoder while new ones keep arriving.
  let rejected=false;
  for(let i=0;i<60;i++){advance(17);if(!push()){rejected=true;break;}}
  assert(rejected,'decoder backlog grew without a bound');
  assert.equal(sink.overloads,1);
  assert.equal(push(),false);
  assert.equal(requests,1);
  assert(push(true));
  const replacement=decoders.at(-1);
  replacement.drain();await Promise.resolve();
  assert.equal(presented.at(-1),stamp);
  assert.equal(sink.decoded,17);

  function stale(decoder){
    const before=requests;
    assert(decoder.emit(0).closed,'late output must be released');
    decoder.callbacks.error(Error('stale decoder'));
    assert.equal(requests,before);
    assert.equal(sink.decoded,17);
  }
  sink.reset();
  assert(push(true));
  stale(replacement);
  assert(push());
  sink.close();
  stale(decoders.at(-1));
  advance(1500);
  assert.equal(requests,1);
  assert.equal(push(true),false);
  assert.deepEqual(errors,[]);
  console.log('Relay decoder burst, sustained overload, keyframe recovery and late callbacks OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
