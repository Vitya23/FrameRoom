// Local WebCodecs stand-ins. No hardware, screen, network or browser required.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
global.MediaStreamTrackGenerator=class {
  writable={getWriter:()=>({async write(){},async abort(){}})};
  stop(){}
};
global.EncodedVideoChunk=class {};
global.VideoFrame=class {close(){}};
const decoders=[];
let failure;
global.VideoDecoder=class {
  constructor(events){this.events=events;this.state='unconfigured';decoders.push(this);}
  configure(config){
    this.config=config;
    if(failure==='configure')throw Error('Unsupported configuration');
    this.state='configured';
  }
  decode(){
    if(failure==='decode')throw Error('Cannot decode');
    if(failure==='async'){
      queueMicrotask(()=>this.events.error(Error('Driver rejected frame')));
      return;
    }
    this.events.output({displayWidth:2560,displayHeight:1440,close(){}});
  }
  close(){this.state='closed';}
};
require('../app/stream/relay-codec.js');
function playback(priority60){
  let requests=0,ts=0;
  decoders.length=0;
  const errors=[];
  const sink=new FrameRelayCodec.Sink({priority60,error:e=>errors.push(e),needKey:()=>requests++});
  const push=key=>sink.push(new Uint8Array(30),{
    codec:'avc1.420033',width:2560,height:1440,key,ts:ts+=16667
  });
  return {sink,push,errors,requests:()=>requests};
}
async function run(){
  for(const priority60 of [true,false,undefined,'true']){
    const {sink,push}=playback(priority60);
    assert(push(true));
    assert.equal(decoders[0].config.hardwareAcceleration,priority60===true?'prefer-hardware':'no-preference');
    assert.equal(sink.acceleration,decoders[0].config.hardwareAcceleration);
    assert.equal(decoders[0].config.optimizeForLatency,true);
    sink.close();
  }
  for(failure of ['configure','decode','async']){
    const {sink,push,errors,requests}=playback(true);
    assert(!push(false));
    assert.equal(requests(),1);
    assert.equal(sink.acceleration,'prefer-hardware');
    assert.equal(push(true),failure==='async');
    await Promise.resolve();
    assert.equal(requests(),2,'failed keyframe must trigger a fresh request');
    assert.equal(decoders[0].state,'closed');
    assert.equal(sink.acceleration,'no-preference');
    failure=null;
    assert(!push(false));assert.equal(requests(),2);
    assert(push(true));assert.equal(sink.decoded,1);
    assert.equal(decoders[1].config.hardwareAcceleration,'no-preference');
    decoders[0].events.error(Error('Stale callback'));
    assert(push(false));
    assert.equal(sink.decoded,2);
    sink.reset();
    assert(push(true));assert.equal(decoders[2].config.hardwareAcceleration,'no-preference');
    sink.close();
    assert.equal(requests(),2);assert.deepEqual(errors,[]);
  }
  const {sink,push,errors}=playback(true);
  failure='configure';
  for(let i=0;i<10;i++)assert(!push(true));
  assert.equal(decoders.length,4);
  assert.equal(errors.length,1);assert(sink.closed);
  console.log('Hardware preference, keyframe retry, automatic decoder fallback and bounded failure OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
