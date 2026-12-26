// No browser or OS devices. Both the page and the worklet run in VMs with
// synthetic audio, local storage and controllable permission responses.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const script=require('node:fs').readFileSync(require.resolve('../app/stream/voice-audio.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
let VoiceGate;
vm.runInNewContext(script,{
  sampleRate:48000,AudioWorkletProcessor:class{port={};},
  registerProcessor:(name,cls)=>{assert.equal(name,'frameroom-voice');VoiceGate=cls;}
});
class Track extends EventTarget {
  kind='audio';enabled=true;muted=false;readyState='live';stops=0;
  async applyConstraints(options){this.applied=options;}
  stop(){this.stops++;this.readyState='ended';}
}
class Stream {
  constructor(tracks=[new Track()]){this.tracks=tracks;}
  getAudioTracks(){return this.tracks;}
  getTracks(){return this.tracks;}
}
class Node {
  connect(node){this.link=node;return node;}
  disconnect(){this.link=null;}
}
function setup(){
  const f={requests:[],contexts:[],playback:[],gates:[],timers:new Set(),errors:[],
    speaking:[],published:[],changes:0,devices:[],stored:null};
  class Context {
    state='running';
    constructor(){f.contexts.push(this);}
    audioWorklet={addModule:async url=>{
      assert.equal(url,'stream/voice-audio.js');
      await f.module?.promise;
    }};
    createMediaStreamSource(stream){
      const node=new Node();stream.getTracks()[0].source=node;return node;
    }
    createMediaStreamDestination(){return Object.assign(new Node(),{stream:new Stream()});}
    createAnalyser(){return Object.assign(new Node(),{getFloatTimeDomainData:b=>b.fill(f.level||0)});}
    async resume(){this.state='running';}
    async close(){this.state='closed';}
  }
  class Worklet extends Node {
    constructor(ctx,name){
      super();assert.equal(name,'frameroom-voice');
      const gate=this.gate=new VoiceGate();
      this.port={postMessage:data=>gate.port.onmessage({data}),close:()=>{this.closed=true;}};
      gate.port.postMessage=data=>this.port.onmessage?.({data});
      f.gates.push(this);
    }
    process(level){
      const out=new Float32Array(128);
      assert(this.gate.process([[new Float32Array(128).fill(level)]],[[out]]));
      return out[0];
    }
  }
  class Audio {
    paused=true;sinkId='';
    constructor(){f.playback.push(this);}
    async play(){if(f.block)throw Error();this.paused=false;}
    pause(){this.paused=true;}
    async setSinkId(id){
      if(id==='bad')throw Error('private device name');
      if(id==='slow')await f.sink.promise;
      this.sinkId=id;
    }
  }
  const page=new EventTarget();
  Object.assign(page,{window:page,AudioContext:Context,AudioWorkletNode:Worklet,
    MediaStream:Stream,Audio,HTMLMediaElement:Audio,
    localStorage:{getItem:()=>f.stored,setItem:(k,v)=>{f.stored=v;}},
    navigator:{mediaDevices:{
      enumerateDevices:async()=>f.devices,
      getUserMedia:options=>{
        const request={...deferred(),options};f.requests.push(request);return request.promise;
      }
    }},
    setInterval(fn,ms){assert(ms>=80);f.timers.add(fn);return fn;},
    clearInterval:fn=>f.timers.delete(fn)
  });
  vm.runInNewContext(script,page);
  f.create=()=>new page.FrameVoiceAudio({
    changed:()=>f.changes++,speaking:(id,on)=>f.speaking.push([id,on]),
    track:t=>f.published.push(t),error:msg=>f.errors.push(msg)
  });
  f.engine=f.create();
  f.grant=(n=f.requests.length-1)=>{
    const raw=new Track();f.requests[n].resolve(new Stream([raw]));return raw;
  };
  f.blur=()=>page.dispatchEvent(new Event('blur'));
  f.sample=level=>{f.level=level;for(const fn of f.timers)fn();};
  f.finish=()=>{
    f.engine.close();f.engine.close();
    assert.equal(f.timers.size,0);
    assert(f.contexts.every(ctx=>ctx.state==='closed'));
    assert(f.gates.every(g=>g.closed&&!g.link));
    assert(f.playback.every(a=>a.paused&&!a.srcObject));
  };
  return f;
}
async function microphone(){
  const f=setup(),e=f.engine;
  assert.equal(e.mic,null);assert(e.muted);assert.equal(f.contexts.length,0);
  f.devices=[{kind:'videoinput',deviceId:'camera'},{kind:'audioinput',deviceId:'xyz',label:'Private name'},
    {kind:'audioinput',deviceId:''},{kind:'audiooutput',deviceId:'abc',label:'Speaker'}];
  const devices=await e.devices();
  assert.equal(devices.inputs.length,1);assert.equal(devices.outputs.length,1);
  await e.configure({input:'xyz',output:'abc',noise:false,echo:true,agc:false,threshold:50,ptt:true,enabled:true});
  assert(!f.stored.includes('Private name')&&!f.stored.includes('enabled'));
  const other=f.create();assert(other.settings.ptt);assert(other.muted);other.close();
  e.hold(true);e.deafen(true);e.deafen(false);assert.equal(f.requests.length,0);
  const opened=e.enable(true),again=e.enable(true);
  assert.equal(f.requests.length,1);
  const {audio,video}=f.requests[0].options;
  assert(!video&&!audio.noiseSuppression&&audio.echoCancellation&&!audio.autoGainControl);
  assert.equal(audio.deviceId.exact,'xyz');
  const raw=f.grant();assert(await opened);assert(await again);
  assert.notEqual(e.mic,raw);assert.equal(f.published[0],e.mic);
  const gate=f.gates[0];
  assert.equal(raw.source.link,gate);assert.equal(gate.link.stream.getTracks()[0],e.mic);
  assert(e.muted);assert.equal(gate.process(.8),0);
  e.hold(true);assert(!e.muted);assert(gate.process(.8)>0);
  assert.deepEqual(f.speaking,[['self',true]]);
  f.blur();assert(e.muted);assert.equal(gate.process(.8),0);
  assert.deepEqual(f.speaking.at(-1),['self',false]);
  e.hold(true);e.deafen(true);assert(e.deaf&&e.muted);
  e.deafen(false);assert(e.muted);
  await e.configure({ptt:false});assert(!e.muted);
  assert.equal(gate.process(.001),0);assert(gate.process(.1)>0);
  assert(gate.process(.001)>0);
  for(let i=0;i<90;i++)gate.process(.001);
  assert.equal(gate.process(.001),0);assert.deepEqual(f.speaking.at(-1),['self',false]);
  await e.configure({threshold:0});assert(gate.process(.05)>0);
  assert(await e.configure({noise:true,echo:false,agc:true}));
  assert(raw.applied.noiseSuppression&&!raw.applied.echoCancellation&&raw.applied.autoGainControl);
  assert.equal(f.published.length,1);assert.equal(f.requests.length,1);
  raw.muted=true;raw.onmute();assert(e.muted);
  raw.muted=false;raw.onunmute();assert(!e.muted);
  const outgoing=e.mic;
  assert(await e.enable(false));assert.equal(e.mic,null);
  assert.equal(raw.stops,1);assert.equal(outgoing.stops,1);assert.equal(f.published.at(-1),null);
  e.hold(true);await e.configure({input:'new'});assert.equal(f.requests.length,1);
  assert.deepEqual(f.errors,[]);f.finish();
}
async function races(){
  const f=setup(),e=f.engine;
  const first=e.enable(true);
  await e.enable(false);
  const second=e.enable(true);
  const raw=f.grant(1);assert(await second);
  const late=f.grant(0);assert(!await first);assert.equal(late.stops,1);
  assert.equal(f.published.length,1);
  const next=e.configure({input:'new'});
  assert.equal(raw.stops,1);assert.equal(e.mic,null);
  const newer=e.configure({input:'another'});
  const stale=f.grant(2),winner=f.grant(3);
  assert(!await next);assert(await newer);
  assert.equal(stale.stops,1);assert.equal(winner.stops,0);
  winner.onended();assert.equal(e.mic,null);assert.equal(f.errors.length,1);
  const denied=e.enable(true);
  f.requests.at(-1).reject({name:'NotAllowedError',message:'private device name'});
  assert(!await denied);assert.equal(f.errors.length,2);assert(!f.errors.join('').includes('private'));
  const exit=e.enable(true);f.finish();
  const after=f.grant();assert(!await exit);assert.equal(after.stops,1);
  assert(!await e.enable(true));assert.equal(f.requests.length,6);
  const g=setup();g.module=deferred();
  const loading=g.engine.enable(true),pending=g.grant();
  await tick();g.finish();assert.equal(pending.stops,1);
  g.module.resolve();assert(!await loading);assert.deepEqual(g.published,[]);
  const h=setup(),opening=h.engine.enable(true),updated=h.engine.configure({agc:false});
  const live=h.grant();assert(await opening);assert(await updated);
  assert.equal(live.applied.autoGainControl,false);assert.equal(h.requests.length,1);h.finish();
}
async function peers(){
  const f=setup(),e=f.engine,a=new Track(),b=new Track();
  f.block=true;e.setVolume('a',.4);e.add('a',a);e.add('b',b);await tick();
  assert(e.needsResume);assert.equal(f.timers.size,1);assert.equal(f.contexts.length,1);
  f.block=false;assert(await e.resume());assert(!e.needsResume);
  const [first,second]=f.playback;
  assert.equal(first.volume,.4);assert.equal(second.volume,1);
  e.setVolume('b',0);f.sample(.1);f.sample(.1);
  assert.deepEqual(f.speaking,[['a',true]]);
  e.deafen(true);assert(first.muted&&second.muted);assert.equal(f.timers.size,0);
  assert.deepEqual(f.speaking.at(-1),['a',false]);
  e.deafen(false);assert(!first.muted&&second.muted);
  f.sink=deferred();const slow=e.configure({output:'slow'});
  await tick();assert(first.muted);
  const fast=e.configure({output:'new'});
  f.sink.resolve();assert(!await slow);assert(await fast);
  assert.equal(first.sinkId,'new');assert(!first.muted);
  assert(!await e.configure({output:'bad'}));
  assert(first.muted);assert(!f.errors.join('').includes('private'));
  assert(await e.configure({output:''}));assert.equal(first.sinkId,'');
  const replacement=new Track();e.add('a',replacement);
  a.dispatchEvent(new Event('ended'));assert(!first.srcObject&&f.playback.at(-1).srcObject);
  replacement.dispatchEvent(new Event('ended'));assert.equal(f.timers.size,0);
  assert.equal(f.requests.length,0);
  f.finish();assert.equal(a.stops+b.stops+replacement.stops,0);
}
(async()=>{
  await microphone();await races();await peers();
  console.log('Voice audio OK: consent, PTT, speech gate, deafen, output routing, stale permissions and teardown');
})().catch(e=>{console.error(e);process.exitCode=1;});
