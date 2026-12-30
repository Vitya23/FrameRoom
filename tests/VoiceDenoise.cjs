'use strict';
// No device, browser or network. Exercise the shipped worker, including
// integrity/slow-device fallback, and the real processor on generated PCM.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,'..','app','stream',name+'.js'),'utf8');
const audio=read('voice-audio'),worker=read('voice-model');
const compile=(ms,src=worker)=>new Promise(postMessage=>{
 let tick=0,reads=0;
 vm.runInNewContext(src,{WebAssembly,atob,crypto:webcrypto,postMessage,performance:{now:()=>tick+=typeof ms==='function'?ms(reads++):ms}});
});
let Gate;
vm.runInNewContext(audio,{WebAssembly,sampleRate:48000,
 AudioWorkletProcessor:class{port={postMessage(msg){assert(!msg?.fallback,'model failure');}}},
 registerProcessor:(name,ctor)=>{assert.equal(name,'frameroom-voice');Gate=ctor;}});
const energy=buffer=>buffer.reduce((s,v)=>s+v*v,0);
const config={active:true,noise:true,local:true,threshold:0,micVolume:100,measure:true,continuous:true};
function capture(model,data,block,strong=false){
 const gate=new Gate(),send=data=>gate.port.onmessage({data});
 send({model});send({...config,strong});
 const samples=new Float32Array(data.length);
 for(let i=0;i<samples.length;i+=block){
  assert(gate.process([[data.subarray(i,i+block)]],[[samples.subarray(i,i+block)]]));
 }
 assert(samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1));
 // A mute destroys the lookahead and recurrent state, including any pending
 // speech. Neither the mute itself nor unmute can replay the previous input.
 send({...config,active:false});
 const silent=()=>{
  const out=new Float32Array(block);
  gate.process([[new Float32Array(block)]],[[out]]);
  assert.equal(energy(out),0);
 };
 silent();send(config);
 for(let i=0;i<32;i++)silent();
 send('close');assert.equal(gate.process([],[]),false);
 return samples;
}
async function run(){
 const model=await compile(.65);assert(model instanceof WebAssembly.Module);
 assert.equal(await compile(3),null,'slow synthetic device');
 const spikes=t=>t%10===1?4:.7;
 assert.equal(await compile(spikes),null,'persistent stalls');
 assert(await compile(t=>t<68?spikes(t):.7) instanceof WebAssembly.Module,'transient scheduling stalls');
 let now=0,workers=0;
 const source=audio.slice(audio.indexOf('let compiled,'),audio.indexOf('function eligible('));
 const request=vm.runInNewContext(source+'\nengine',{
  root:'',performance:{now:()=>now},setTimeout,clearTimeout,WebAssembly,
  Worker:class{
   constructor(){workers++;queueMicrotask(()=>this.onmessage({data:workers===1?null:model}));}
   terminate(){}
  }
 });
 assert.equal(await request(true),null);
 now=59999;assert.equal(await request(true),null);
 now=61000;assert.equal(await request(),null);assert.equal(workers,1);
 assert.equal(await request(true),model);assert.equal(workers,2);
 now*=3;assert.equal(await request(true),model);assert.equal(workers,2);
 assert.equal(await compile(.5,worker.replace("return 'AGFzbQ","return 'BGFzbQ")),null);
 const fan=new Float32Array(1024*100);
 let seed=123,low=0;
 for(let i=0;i<fan.length;i++){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0;
  low+=.09*(seed/4294967296-.5-low);
  fan[i]=.12*low+.007*Math.sin(.015*i)+.005*Math.cos(.023*i);
 }
 const a=capture(model,fan,128),b=capture(model,fan,1024),strong=capture(model,fan,128,true);
 assert.deepEqual(a,b);
 const reduction=x=>10*Math.log10(energy(fan.subarray(48000))/energy(x.subarray(48000)));
 assert(reduction(a)>8&&reduction(strong)>8);
 console.log('PASS continuous fan, no speech gate, attenuation in dB Auto / Strong',reduction(a).toFixed(2),reduction(strong).toFixed(2));
 console.log('PASS 128 and 1024 samples identical, silent reset, integrity and CPU fallback');
 const window=new EventTarget(),store=new Map();
 vm.runInNewContext(audio,{window,localStorage:{getItem:key=>store.get(key),setItem:(k,v)=>store.set(k,v)}});
 const Audio=window.FrameVoiceAudio,levels=n=>Array(30).fill(n);
 assert.equal(Audio.calibrate([levels(-30),levels(-29),levels(-31)],true),null);
 assert.equal(Audio.calibrate([levels(-60),levels(-17),[NaN]],false),null);
 const val=Audio.calibrate([levels(-58),levels(-20),levels(-42)],true);
 assert(Audio.thresholdDb(val.threshold)<-42&&val.micVolume<=115);
 const session=new Audio({});
 for(let i=0;i<15;i++)assert(await session.configure({input:'test'+i,holdMs:170+i,strong:i%2===0}));
 assert.equal(Audio.profile('test0'),null);
 assert.equal(Audio.profile('test14').holdMs,184);
 assert.equal(Audio.profile('test13').strong,false);
 session.close();
 console.log('PASS room calibration, ambiguous input rejected, bounded local profiles');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
