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
function setup(linkedAndroid=false){
  const f={requests:[],contexts:[],playback:[],gates:[],timers:new Set(),errors:[],
    speaking:[],published:[],changes:0,devices:[],stored:null,gains:[],outputs:[]};
  class Context {
    state='running';currentTime=3;
    constructor(){f.contexts.push(this);}
    audioWorklet={addModule:async url=>{
      assert.equal(url,'stream/voice-audio.js');
      await f.module?.promise;
    }};
    createMediaStreamSource(stream){
      const node=new Node();stream.getTracks()[0].source=node;return node;
    }
    createMediaStreamDestination(){
      const output=Object.assign(new Node(),{stream:new Stream()});
      f.outputs.push(output);return output;
    }
    createGain(){
      const node=Object.assign(new Node(),{gain:{value:1,setTargetAtTime(value,at,smoothing){
        assert.equal(at,3);assert(smoothing>0);this.value=value;
      }}});
      f.gains.push(node);return node;
    }
    createWaveShaper(){
      if(f.failLimiter)throw Error('unavailable');
      return new Node();
    }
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
    process(level){return this.block(level)[0];}
    block(level){
      const out=new Float32Array(128);
      assert(this.gate.process([[new Float32Array(128).fill(level)]],[[out]]));
      return out;
    }
  }
  class Audio {
    paused=true;sinkId='';
    constructor(){f.playback.push(this);}
    set srcObject(v){this.stream=v;if(f.resetSink)this.sinkId='';}
    get srcObject(){return this.stream;}
    set volume(v){assert(v>=0&&v<=1);this.level=v;}
    get volume(){return this.level;}
    async play(){
      if(f.block)throw Error();
      this.paused=false;
      if(f.pendingPlay)await f.pendingPlay.promise;
    }
    pause(){this.paused=true;}
    async setSinkId(id){
      if(id==='bad')throw Error('private device name');
      if(id==='slow')await f.sink.promise;
      this.sinkId=id;
    }
  }
  const page=new EventTarget();
  if(linkedAndroid)page.MeshAndroid={};
  Object.assign(page,{window:page,AudioContext:Context,AudioWorkletNode:Worklet,
    MediaStream:Stream,Audio,HTMLMediaElement:Audio,
    localStorage:{getItem:()=>f.stored,setItem:(k,v)=>{f.stored=v;}},
    navigator:{permissions:{query:async({name})=>{
      assert.equal(name,'microphone');return {state:f.permission||'granted'};
    }},mediaDevices:{
      getSupportedConstraints:()=>f.supported,
      enumerateDevices:async()=>f.devices,
      getUserMedia:options=>{
        const request={...deferred(),options};f.requests.push(request);return request.promise;
      }
    }},
    setInterval(fn,ms){assert(ms>=80);f.timers.add(fn);return fn;},
    clearInterval:fn=>f.timers.delete(fn)
  });
  vm.runInNewContext(script,page);
  f.create=initial=>new page.FrameVoiceAudio({initial,
    changed:()=>f.changes++,speaking:(id,on)=>f.speaking.push([id,on]),
    track:t=>f.published.push(t),error:msg=>f.errors.push(msg)
  });
  f.engine=f.create();
  f.grant=(n=f.requests.length-1,raw=new Track())=>{
    f.requests[n].resolve(new Stream([raw]));return raw;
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
const dsp={noiseSuppression:true,autoGainControl:true,echoCancellation:true};
function microphoneTrack(values={},mode='ok'){
  const raw=new Track();
  raw.values={deviceId:'usb',groupId:'group',...dsp,...values};
  raw.mode=mode;raw.count=0;
  raw.getSettings=()=>({...raw.values});
  raw.applyConstraints=async c=>{
    ++raw.count;
    if(raw.mode==='reject')throw Error('Private device description');
    if(raw.mode==='exact')throw {name:'OverconstrainedError',constraint:'noiseSuppression'};
    if(raw.mode==='ignore')return;
    if(raw.wait)await raw.wait.promise;
    for(const key of Object.keys(dsp)){
      if(raw.mode==='partial'&&key==='echoCancellation')continue;
      raw.values[key]=c[key].exact??c[key];
    }
  };
  return raw;
}
async function micVolume(){
  const f=setup(),e=f.engine;
  assert.equal(e.settings.micVolume,100);
  for(const value of [-1,201,12.5,NaN,'0',null]){
    assert(await e.configure({micVolume:value}));
    assert.equal(e.settings.micVolume,100);
  }
  assert(await e.configure({micVolume:200,threshold:50}));
  assert.equal(f.requests.length,0);
  const reloaded=f.create();assert.equal(reloaded.settings.micVolume,200);reloaded.close();
  const opening=e.enable(true),raw=f.grant(0,microphoneTrack());
  assert(await opening);
  const gate=f.gates[0],sender=e.mic;
  assert.equal(gate.process(.008),0,'Boost must not change the speech threshold');
  // Allow the four-block lookahead to advance before checking the
  // steady-state output. The onset and delay are checked separately.
  const through=level=>{for(let i=0;i<4;i++)gate.process(level);return gate.process(level);};
  assert.equal(through(.125),.25);
  const peak=through(1);
  assert(peak>.95&&peak<1);assert.equal(through(-1),-peak);
  through(.125);
  assert(await e.configure({micVolume:50}));
  const ramp=gate.block(.125);
  assert(ramp[0]>.24&&ramp[0]<.25);assert.equal(ramp.at(-1),.0625);
  assert.equal(gate.process(.125),.0625);
  assert(await e.configure({micVolume:100}));
  gate.process(.125);
  assert.equal(through(1),1);assert.equal(through(-1),-1);
  assert.equal(through(.999),Math.fround(.999));
  const silent=e.configure({micVolume:0});
  assert(e.muted);assert(await silent);
  assert.deepEqual(f.speaking.at(-1),['self',false]);
  assert.equal(gate.process(.9),0);
  e.deafen(true);e.deafen(false);e.hold(true);assert(e.muted);
  assert(await e.configure({micVolume:170,ptt:true}));assert(e.muted);
  e.hold(true);assert(!e.muted);assert.equal(gate.process(.25),Math.fround(.425));
  assert(await e.configure({micVolume:0}));e.hold(true);assert(e.muted);
  assert(await e.configure({micVolume:100}));assert(e.muted);
  e.hold(true);assert.equal(gate.process(.25),.25);
  raw.muted=true;raw.onmute();assert(await e.configure({micVolume:125}));assert(e.muted);
  assert.equal(gate.process(.25),0);
  assert.equal(e.settings.threshold,50);assert.equal(e.settings.agc,true);
  assert.equal(raw.count,0);assert.equal(f.requests.length,1);
  assert.equal(e.mic,sender);assert.equal(f.published.length,1);
  await e.enable(false);await e.configure({micVolume:200});assert.equal(e.mic,null);
  assert.equal(f.requests.length,1);f.finish();
}
async function meterAndClicks(){
  const f=setup(),e=f.engine;
  assert.equal(e.level(),null);
  assert(!e.preview({threshold:95}),'A test slider cannot modify the real call');
  const probe=f.create({threshold:50,noise:true,micVolume:100,echo:false,agc:false});
  const opened=probe.enable(true);f.grant();assert(await opened);
  const node=f.gates[0],feed=(level,n)=>{for(let i=0;i<n;++i)node.process(level);};
  const news=[],handler=node.port.onmessage;
  node.port.onmessage=event=>{if(typeof event.data!=='boolean')news.push(event.data);handler(event);};
  assert.equal(probe.level().thresholdDb,-39);
  assert.equal(probe.constructor.thresholdDb(0),null);assert.equal(probe.constructor.thresholdDb(100),-12);
  feed(.01,15);assert(Math.abs(probe.level().db+40)<.01);assert(!probe.level().open);
  feed(0,15);assert(Math.abs(probe.level().db+40)<.01,'Short level hold');
  feed(0,480);assert.equal(probe.level().db,-100);
  const count=news.length;feed(.01,375);
  assert.equal(news.length-count,25,'One second produces 25 aggregate reports');
  assert(news.every(x=>Object.keys(x).sort().join(',')==='db,revision,thresholdDb'));
  assert(probe.preview({threshold:25,micVolume:43,ptt:false}));
  assert.equal(probe.settings.echo,false);assert.equal(probe.settings.agc,false);assert.equal(probe.settings.noise,true);
  feed(.01,30);
  assert(probe.level().open);assert(Math.abs(probe.level().db+40)<.01,'Meter is pre-gain');
  assert.equal(probe.level().thresholdDb,-52.5);assert.equal(f.stored,null);
  probe.preview({threshold:0,micVolume:0,ptt:false});feed(.3,30);
  assert(!probe.level().open);assert(probe.level().db>-12,'Zero gain does not erase the input meter');
  assert(Number.isFinite(probe.level().thresholdDb));assert.equal(f.requests.length,1);
  probe.deafen(true);assert.equal(probe.level(),null);
  probe.close();assert.equal(probe.level(),null);f.finish();
  // Both AudioWorklet and the larger Android fallback callback must suppress
  // isolated clicks and retain the very first sample of a sustained tone.
  for(const frames of [128,1024]){
    const gate=new VoiceGate(),reports=[];
    gate.port.postMessage=m=>reports.push(m);
    const config={active:true,measure:true,noise:true,threshold:50,ptt:false,micVolume:100};
    gate.port.onmessage({data:config});
    const input=new Float32Array(8192),output=new Float32Array(input.length);
    input[8]=.9;input.fill(.46,1550,1780);
    for(let i=4096;i<input.length;i++)input[i]=.2*Math.cos((i-4096)*Math.PI/64);
    for(let i=0;i<input.length;i+=frames)gate.process([[input.subarray(i,i+frames)]],[[output.subarray(i,i+frames)]]);
    assert(output.subarray(0,4608).every(x=>x===0),'Clicks must not open the idle gate');
    assert.deepEqual(output.subarray(4608),input.subarray(4096,input.length-512),'No clipped speech onset');
    assert.deepEqual(reports.filter(x=>typeof x==='boolean'),[true]);
    gate.port.onmessage({data:{...config,active:false}});
    gate.port.onmessage({data:config});
    const clean=new Float32Array(1024);
    gate.process([[new Float32Array(1024).fill(.3)]],[[clean]]);
    assert(clean.subarray(0,512).every(x=>x===0),'No retained samples across a mute');
  }
}
async function linkedFilters(){
  const f=setup(true),e=f.engine;
  f.supported=dsp;
  assert(await e.configure({input:'usb',noise:false,agc:false}));
  const opening=e.enable(true);
  const {audio}=f.requests[0].options;
  assert.equal(audio.deviceId.exact,'usb');
  assert.equal(audio.noiseSuppression.ideal,false);
  assert.equal(audio.autoGainControl.ideal,false);
  assert.equal(audio.echoCancellation.ideal,true);
  const raw=f.grant(0,microphoneTrack({},'reject'));
  assert(await opening);
  assert.equal(raw.count,0);assert.equal(e.processing.noise,true);
  assert.equal(f.requests.length,1);f.finish();
}
async function filters(){
  const f=setup(),e=f.engine;
  f.supported=dsp;
  assert.equal(e.processing.echo,null);
  assert(await e.configure({noise:false,agc:false}));
  assert.equal(f.requests.length,0);
  // Failure before the first frame must not publish a misleading stream.
  const initial=e.enable(true);
  assert.equal(f.requests[0].options.audio.noiseSuppression.exact,false);
  const missing=f.grant(0,microphoneTrack({},'ignore'));
  assert(!await initial);assert.equal(missing.stops,1);
  assert.equal(f.published.length,0);assert.equal(f.requests.length,1);
  assert.match(f.errors.at(-1),/шумоподавление/);
  const again=e.enable(true),raw=f.grant(1,microphoneTrack());
  assert(await again);assert.equal(raw.count,1);
  assert.equal(e.processing.noise,false);assert.equal(e.processing.agc,false);
  raw.values.echoCancellation='remote-only';assert.equal(e.processing.echo,true);
  const sender=e.mic,previous=e.settings,stored=f.stored;
  raw.mode='reject';
  assert(!await e.configure({echo:false,noise:true}));
  assert.equal(e.settings,previous);assert.equal(f.stored,stored);
  assert.equal(f.requests.length,2);assert.equal(e.mic,sender);assert.equal(raw.stops,0);
  assert(!f.errors.join('').includes('Private'));
  raw.mode='exact';f.permission='prompt';
  assert(!await e.configure({noise:true}));assert.equal(f.requests.length,2);
  raw.mode='partial';f.permission='granted';
  const ignored=e.configure({echo:false,noise:true});
  await tick();
  assert.equal(f.requests.length,3);
  assert.equal(f.requests[2].options.audio.deviceId.exact,'usb');
  assert.equal(f.requests[2].options.audio.echoCancellation.exact,false);
  assert(!f.requests[2].options.video);assert.equal(raw.stops,0);
  assert.equal(e.settings,previous);assert.equal(f.stored,stored);
  const wrong=f.grant(2,microphoneTrack({deviceId:'other',echoCancellation:false,autoGainControl:false}));
  assert(!await ignored);assert.equal(wrong.stops,1);assert.equal(raw.stops,0);
  assert.equal(e.processing.noise,false);assert.equal(e.processing.echo,true);
  assert.equal(e.settings,previous);assert.equal(f.stored,stored);
  raw.mode='ignore';
  const noInfo=e.configure({echo:false,noise:true});
  await tick();
  const unknown=f.grant(3,microphoneTrack({echoCancellation:undefined,autoGainControl:false}));
  assert(!await noInfo);assert.equal(unknown.stops,1);assert.equal(raw.stops,0);
  const denied=e.configure({echo:false,noise:true});
  await tick();f.requests[4].reject({name:'NotAllowedError'});
  assert(!await denied);assert.equal(raw.stops,0);assert.equal(e.mic,sender);
  raw.mode='exact';
  const retry=e.configure({echo:false,noise:true});
  await tick();
  const oldDisconnect=raw.onended;
  const swapped=f.grant(5,microphoneTrack({echoCancellation:false,autoGainControl:false}));
  assert(await retry);assert.equal(e.mic,sender);assert.equal(f.published.length,1);
  assert.equal(raw.stops,1);assert.equal(raw.source.link,null);assert.equal(swapped.source.link,f.gates[0]);
  oldDisconnect();assert.equal(swapped.stops,0);assert.equal(e.mic,sender);
  assert.equal(e.processing.echo,false);assert.equal(e.processing.noise,true);
  assert.equal(JSON.parse(f.stored).echo,false);assert.equal(JSON.parse(f.stored).noise,true);
  const change=e.configure({input:'second'});
  f.requests[6].reject({name:'NotFoundError'});assert(!await change);
  assert.equal(swapped.stops,1);assert.equal(sender.stops,1);
  assert.equal(e.settings.input,'');assert.equal(JSON.parse(f.stored).input,'');assert(!e.mic);
  f.finish();
}
async function filterRaces(){
  const f=setup(),e=f.engine,opening=e.enable(true);
  const raw=f.grant(0,microphoneTrack({},'ignore'));
  assert(await opening);
  const output=e.mic;
  assert(await e.configure({ptt:true}));assert(e.muted);
  f.permission='prompt';
  assert(!await e.configure({noise:false}));assert(e.muted);
  f.permission='granted';
  assert.equal(f.requests.length,1);e.hold(true);assert(!e.muted);
  const holding=e.configure({noise:false});await tick();
  e.hold(false);
  const muted=f.grant(1,microphoneTrack({noiseSuppression:false}));
  assert(!await holding);assert.equal(muted.stops,1);assert(e.muted);
  assert.equal(e.settings.ptt,true);assert.equal(e.settings.noise,true);
  assert(await e.configure({ptt:false}));assert(!e.muted);
  const speaking=e.configure({agc:false});await tick();
  e.deafen(true);e.deafen(false);
  const rejected=f.grant(2,microphoneTrack({autoGainControl:false}));
  assert(!await speaking);assert.equal(rejected.stops,1);
  assert.equal(raw.stops,0);assert.equal(output,e.mic);
  // A newer change supersedes the first even when the source finishes
  // applying the abandoned configuration after the second request.
  raw.mode='ok';raw.wait=deferred();
  const slow=e.configure({noise:false});await tick();
  const latest=e.configure({agc:false,threshold:31});raw.wait.resolve();
  assert(!await slow);assert(await latest);
  assert(e.processing.noise);assert.equal(e.processing.agc,false);
  assert.equal(JSON.parse(f.stored).threshold,31);
  raw.mode='ignore';
  const beforeMute=e.configure({echo:false});await tick();
  await e.enable(false);
  const late=f.grant(3,microphoneTrack({echoCancellation:false,autoGainControl:false}));
  assert(!await beforeMute);assert.equal(late.stops,1);assert.equal(raw.stops,1);
  assert.equal(e.mic,null);assert(e.settings.echo);
  const restart=e.enable(true),next=f.grant(4,microphoneTrack({autoGainControl:false},'ignore'));
  assert(await restart);
  const closed=e.configure({echo:false});await tick();f.finish();
  const last=f.grant(5,microphoneTrack({echoCancellation:false,autoGainControl:false}));
  assert(!await closed);assert.equal(last.stops,1);assert.equal(next.stops,1);
  assert.equal(f.requests.length,6);
}
async function exclusiveFilters(){
  const f=setup(),e=f.engine;
  f.supported=dsp;
  const input=values=>microphoneTrack({deviceId:'default',...values},'exact');
  const opening=e.enable(true),first=f.grant(0,input());assert(await opening);
  const output=e.mic,gate=f.gates[0];
  const conflict=async patch=>{
    const n=f.requests.length,change=e.configure(patch);
    await tick();
    assert.equal(f.requests.length,n+1);
    assert.equal(f.requests[n].options.audio.deviceId.exact,'default');
    f.requests[n].reject({name:'OverconstrainedError',constraint:'deviceId'});
    await tick();
    assert.equal(f.requests.length,n+2);
    assert.equal(f.requests[n+1].options.audio.deviceId.exact,'default');
    assert.equal(e.mic,output);assert(e.muted);assert.equal(gate.process(.8),0);
    return {change};
  };
  // Idle PTT keeps the input open but cannot send anything during or
  // after a restart. The same outgoing track remains bound to the gate.
  assert(await e.configure({ptt:true}));assert(e.muted);
  const off=await conflict({noise:false});
  assert.equal(first.stops,1);assert.equal(first.source.link,null);
  assert.equal(f.requests[2].options.audio.noiseSuppression.exact,false);
  const live=f.grant(2,input({noiseSuppression:false}));
  assert(await off.change);assert(e.muted);assert.equal(gate.process(.8),0);
  assert.equal(e.processing.noise,false);assert.equal(e.mic,output);
  assert.equal(live.source.link,gate);assert.equal(f.published.length,1);
  e.hold(true);assert(gate.process(.8)>0);
  // 'default' can move to another microphone. Reject that source, restore
  // the last working configuration and respect key-up while reopening.
  const stored=f.stored;
  const bad=await conflict({agc:false});e.hold(false);
  assert.equal(live.stops,1);
  const wrong=f.grant(4,input({groupId:'other',noiseSuppression:false,autoGainControl:false}));
  await tick();
  assert.equal(wrong.stops,1);assert(!wrong.source);assert(e.muted);
  assert.equal(f.requests.length,6);
  assert.equal(f.requests[5].options.audio.deviceId.exact,'default');
  assert.equal(f.requests[5].options.audio.autoGainControl.exact,true);
  const restored=f.grant(5,input({noiseSuppression:false}));
  assert(!await bad.change);assert.equal(f.stored,stored);assert(e.settings.agc);
  assert(e.muted);assert.equal(gate.process(.8),0);assert.equal(e.mic,output);
  assert.equal(restored.source.link,gate);
  e.hold(true);assert(gate.process(.8)>0);
  const muted=await conflict({noise:true});
  await e.enable(false);
  const late=f.grant(7,input());
  assert(!await muted.change);assert.equal(f.requests.length,8);
  assert.equal(late.stops,1);assert.equal(restored.stops,1);assert.equal(output.stops,1);
  assert.equal(e.mic,null);assert.equal(f.published.at(-1),null);f.finish();
}
async function sharedProcessing(){
  const f=setup(),e=f.engine;
  f.supported=dsp;
  const opening=e.enable(true),old=f.grant(0,microphoneTrack({},'ignore'));
  assert(await opening);const sender=e.mic;
  // Never stop a working microphone when the candidate belongs to another
  // group or lacks information to verify the old processing chain.
  for(const values of [{groupId:'other'},{echoCancellation:undefined}]){
    const change=e.configure({agc:false});await tick();
    const trial=f.grant(f.requests.length-1,microphoneTrack(values));await tick();
    assert.equal(old.stops,0);assert.equal(trial.stops,1);
    assert(!await change);assert.equal(f.stored,null);assert.equal(e.mic,sender);
  }
  const change=e.configure({agc:false});await tick();
  const clone=f.grant(3,microphoneTrack());await tick();
  assert.equal(old.stops,1);assert.equal(clone.stops,1);assert(!clone.source);
  assert.equal(f.requests.length,5);assert.equal(f.stored,null);
  assert.equal(f.requests[4].options.audio.deviceId.exact,'usb');
  assert.equal(f.requests[4].options.audio.autoGainControl.exact,false);
  assert(!sender.enabled);assert.equal(e.mic,sender);
  const live=f.grant(4,microphoneTrack({autoGainControl:false}));
  assert(await change);assert.equal(e.processing.agc,false);assert.equal(JSON.parse(f.stored).agc,false);
  assert.equal(e.mic,sender);assert.equal(f.published.length,1);assert(sender.enabled);
  assert.equal(live.source.link,f.gates[0]);f.finish();assert.equal(live.stops,1);
}
async function exclusiveFailures(){
  for(const denied of [true,false]){
    const f=setup(),e=f.engine,opening=e.enable(true),raw=f.grant(0,microphoneTrack({},'exact'));
    assert(await opening);const sender=e.mic;
    const update=e.configure({noise:false});await tick();
    f.requests[1].reject({name:'OverconstrainedError',constraint:'deviceId'});await tick();
    assert.equal(raw.stops,1);assert(!sender.enabled);
    f.requests[2].reject({name:denied?'NotAllowedError':'NotReadableError'});await tick();
    if(!denied)f.requests[3].reject({name:'NotFoundError'});
    assert(!await update);assert.equal(f.requests.length,denied?3:4);
    assert.equal(sender.stops,1);assert.equal(e.mic,null);assert(e.muted);
    assert(e.settings.noise);assert.equal(f.stored,null);assert.equal(f.errors.length,1);f.finish();
  }
}
async function exclusiveRace(){
  const f=setup(),e=f.engine,opening=e.enable(true),first=f.grant(0,microphoneTrack({},'exact'));
  assert(await opening);
  const sender=e.mic,earlier=e.configure({noise:false});await tick();
  f.requests[1].reject({name:'OverconstrainedError',constraint:'deviceId'});await tick();
  assert.equal(first.stops,1);assert(!sender.enabled);
  const latest=e.configure({echo:false});
  const late=f.grant(2,microphoneTrack({noiseSuppression:false}));await tick();
  assert.equal(late.stops,1);assert(!late.source);assert(!sender.enabled);
  assert.equal(f.requests.length,4);
  const restored=f.grant(3,microphoneTrack());
  assert(!await earlier);assert(await latest);
  assert(e.processing.noise);assert.equal(e.processing.echo,false);
  assert.equal(e.mic,sender);assert(sender.enabled);assert.equal(f.published.length,1);
  assert.equal(f.requests.length,4);assert.deepEqual(f.errors,[]);
  f.finish();assert.equal(restored.stops,1);
}
async function peers(){
  const f=setup(),e=f.engine,a=new Track(),b=new Track();
  f.block=true;e.setVolume('a',.4);e.add('a',a);e.add('b',b);await tick();
  assert(e.needsResume);assert.equal(f.timers.size,1);assert.equal(f.contexts.length,1);
  f.block=false;assert(await e.resume());assert(!e.needsResume);
  const [first,second]=f.playback;
  assert.equal(first.volume,.4);assert.equal(second.volume,1);
  assert(await e.configure({outputVolume:50}));
  assert.equal(first.volume,.2);assert.equal(second.volume,.5);
  assert(await e.configure({outputVolume:0}));assert(first.muted&&second.muted);
  assert(await e.configure({outputVolume:101}));assert(first.muted&&second.muted);
  assert(await e.configure({outputVolume:100}));assert(!first.muted&&!second.muted);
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
// Evaluate the generated graph on synthetic samples, including the actual
// interpolation and input clamping of its WaveShaper transfer function.
function boostedSample(track,input){
  const meter=track.source.link,gain=meter.link,trim=gain.link,limiter=trim.link;
  assert.equal(meter.fftSize,1024);
  const wave=limiter.curve,x=input*gain.gain.value*trim.gain.value;
  const index=Math.max(0,Math.min(1,(x+1)/2))*(wave.length-1);
  const left=Math.floor(index),fraction=index-left;
  return wave[left]*(1-fraction)+wave[Math.ceil(index)]*fraction;
}
async function peerBoost(){
  const f=setup(),e=f.engine,track=new Track();
  await e.configure({output:'headphones'});
  e.add('a',track);await tick();
  const audio=f.playback[0],direct=audio.srcObject,meter=track.source.link;
  assert.equal(direct.getTracks()[0],track);
  for(const v of [-1,0,.5,1]){
    e.setVolume('a',v);assert.equal(audio.volume,Math.max(0,v));
    assert.equal(audio.srcObject,direct);assert.equal(audio.muted,v<=0);
  }
  assert.equal(f.gains.length+f.outputs.length,0);
  e.setVolume('a',1.5);await tick();
  const out=f.outputs[0],created=out.stream.getTracks()[0];
  assert.equal(audio.srcObject,out.stream);assert.equal(audio.volume,1);
  assert.equal(audio.sinkId,'headphones');assert(!audio.muted&&!audio.paused);
  assert.equal(meter.link.link.link.link,out);
  assert(Math.abs(boostedSample(track,.2)-.3)<1e-6);
  e.setVolume('a',2.5);e.setVolume('a',NaN);e.setVolume('a',Infinity);
  assert.equal(e.volumes.get('a'),2);
  assert.equal(f.outputs.length,1);assert.equal(f.playback.length,1);
  assert.equal(audio.srcObject,out.stream);assert.equal(boostedSample(track,-.25),-.5);
  for(const sign of [-1,1]){
    const peak=boostedSample(track,sign)*sign;
    assert(peak<1&&peak>.98);
    assert(peak>boostedSample(track,.7*sign)*sign);
  }
  f.sample(.005);assert.deepEqual(f.speaking,[]);
  f.sample(.1);assert.deepEqual(f.speaking,[['a',true]]);
  e.deafen(true);assert(audio.muted&&!created.enabled);
  assert.equal(f.timers.size,0);assert.deepEqual(f.speaking.at(-1),['a',false]);
  e.setVolume('a',1.7);assert(audio.muted&&!created.enabled);
  e.deafen(false);assert(!audio.muted&&created.enabled);
  f.sink=deferred();const routing=e.configure({output:'slow'});
  assert(audio.muted&&!created.enabled);
  e.setVolume('a',1);
  assert.equal(audio.srcObject,direct);assert(audio.muted);
  assert.equal(created.stops,1);assert(!meter.link&&track.source.link===meter);
  assert(f.gains.every(node=>!node.link));
  e.setVolume('a',1.75);const rerouted=f.outputs.at(-1).stream.getTracks()[0];
  assert(audio.muted&&!rerouted.enabled);
  f.sink.resolve();assert(await routing);
  assert.equal(audio.sinkId,'slow');assert(!audio.muted&&rerouted.enabled);
  e.setVolume('a',0);assert(audio.muted&&audio.srcObject===direct);
  assert.equal(rerouted.stops,1);assert.equal(f.timers.size,0);
  e.setVolume('a',.6);assert.equal(audio.volume,.6);assert(!audio.muted&&!audio.paused);
  f.resetSink=true;f.sink=deferred();
  e.setVolume('a',1.25);await tick();
  assert(audio.muted&&audio.sinkId==='');
  f.sink.resolve();await tick();
  assert(!audio.muted&&audio.sinkId==='slow');
  f.finish();assert.equal(track.stops,0);assert(!track.source.link);
  assert.equal(f.requests.length+f.published.length,0);
}
async function peerBoostRaces(){
  const f=setup(),e=f.engine,a=new Track(),b=new Track();
  e.setVolume('a',1.8);e.add('a',a);
  assert.equal(f.playback[0].srcObject,f.outputs[0].stream);
  f.pendingPlay=deferred();e.add('b',b);
  const previous=f.pendingPlay;f.pendingPlay=null;
  e.setVolume('b',1.4);previous.reject(Error('old source'));await tick();
  assert(!e.needsResume);assert.equal(f.contexts.length,1);
  assert.equal(f.playback.length,2);
  assert.notEqual(f.playback[0].srcObject,f.playback[1].srcObject);
  assert(Math.abs(boostedSample(a,.25)-.45)<1e-6&&Math.abs(boostedSample(b,.25)-.35)<1e-6);
  assert(!await e.configure({output:'bad'}));assert(f.playback.every(p=>p.muted));
  e.setVolume('b',1.9);assert(f.playback[1].muted);
  assert(await e.configure({output:'speakers'}));
  const next=new Track();e.add('b',next);await tick();
  assert.equal(f.outputs[1].stream.getTracks()[0].stops,1);
  assert.equal(f.playback.at(-1).sinkId,'speakers');
  assert(Math.abs(boostedSample(next,.25)-.475)<1e-6);
  next.dispatchEvent(new Event('ended'));
  assert.equal(f.outputs[2].stream.getTracks()[0].stops,1);
  f.finish();
  assert.equal(a.stops+b.stops+next.stops,0);
  assert(f.outputs.every(out=>out.stream.getTracks()[0].stops===1));
  assert(f.gains.every(g=>!g.link));
  assert.equal(f.requests.length+f.published.length,0);
  const unavailable=setup(),peer=new Track();
  unavailable.failLimiter=true;
  unavailable.engine.setVolume('a',2);unavailable.engine.add('a',peer);
  assert.equal(unavailable.playback[0].srcObject.getTracks()[0],peer);
  assert.equal(unavailable.playback[0].volume,1);
  assert.match(unavailable.errors[0],/100%/);
  unavailable.finish();
}
(async()=>{
  await microphone();await micVolume();await meterAndClicks();await races();await linkedFilters();await filters();await filterRaces();
  await exclusiveFilters();await sharedProcessing();await exclusiveFailures();await exclusiveRace();await peers();
  await peerBoost();await peerBoostRaces();
  console.log('Voice audio OK: peer boost, mic volume, peak limiting, consent, verified processing, same-input retries, rollback, PTT, speech gate, routing and stale permission cleanup');
})().catch(e=>{console.error(e);process.exitCode=1;});
