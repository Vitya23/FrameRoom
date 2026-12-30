// Calls have their own audio path. Never attach a microphone to a broadcast.
(()=>{
'use strict';
const processor='frameroom-voice';
// Two real transforms packed into one 512-point FFT. Estimate attenuation from
// the neural signal, but resynthesise from the original phase and magnitude.
// Adjacent sine windows overlap by 240 samples (5 ms) and sum to unity squared.
class VoiceMask {
  constructor(){
    this.re=new Float32Array(512);this.im=new Float32Array(512);
    this.cos=new Float32Array(256);this.sin=new Float32Array(256);
    this.rev=new Uint16Array(512);this.win=new Float32Array(480);
    this.prev=new Float32Array(240);this.ref=new Float32Array(240);this.tail=new Float32Array(240);
    this.ratio=new Float32Array(257);this.bed=new Float32Array(257);
    for(let i=0;i<512;i++){
      this.rev[i]=(this.rev[i>>1]>>1)|((i&1)<<8);
      if(i<480)this.win[i]=Math.sin(Math.PI*(i+.5)/480);
      if(i<256){
        this.cos[i]=Math.cos(Math.PI*i/256);
        this.sin[i]=Math.sin(Math.PI*i/256);
      }
    }
  }
  clear(){this.prev.fill(0);this.ref.fill(0);this.tail.fill(0);this.bed.fill(0);}
  fft(inverse){
    const {re,im,rev,cos,sin}=this;
    for(let i=0;i<512;i++){
      const j=rev[i];
      if(i<j){
        const r=re[i],v=im[i];re[i]=re[j];im[i]=im[j];re[j]=r;im[j]=v;
      }
    }
    for(let step=1;step<512;step*=2){
      const stride=256/step;
      for(let start=0;start<512;start+=2*step){
        for(let i=start,k=0;i<start+step;i++,k+=stride){
          const j=i+step,c=cos[k],s=inverse?sin[k]:-sin[k];
          const a=re[j]*c-im[j]*s,b=im[j]*c+re[j]*s;
          re[j]=re[i]-a;im[j]=im[i]-b;re[i]+=a;im[i]+=b;
        }
      }
    }
  }
  apply(dry,offset,wet,out,mix,floor,talking,strong){
    const {re,im,win,prev,ref,tail,ratio}=this;
    for(let base=0;base<480;base+=240){
      for(let i=0;i<240;i++){
        re[i]=prev[i]*win[i];im[i]=ref[i]*win[i];
        prev[i]=dry[offset+base+i];ref[i]=wet[base+i]/32768;
        re[i+240]=prev[i]*win[i+240];im[i+240]=ref[i]*win[i+240];
      }
      re.fill(0,480);im.fill(0,480);
      this.fft(false);
      for(let i=0;i<=256;i++){
        const j=(512-i)&511;
        const a=(re[i]+re[j])*.5,b=(im[i]-im[j])*.5;
        const c=(im[i]+im[j])*.5,d=(re[j]-re[i])*.5;
        // A correction near unity avoids dulling formants on clean speech.
        const power=a*a+b*b+1e-12;
        if(!talking)this.bed[i]+=(power-this.bed[i])*.045;
        const estimate=Math.min(1,1.14*Math.sqrt((c*c+d*d)/power));
        // A reliable voice harmonic well above the local noise floor should
        // not be erased merely because the network colour differs.
        const bed=this.bed[i]+240*Math.max(.0008,floor)**2;
        const keep=talking?1-(strong?14:5)*bed/power:0;
        ratio[i]=Math.max(estimate,keep);
        re[i]=a;im[i]=b;
      }
      for(let i=0;i<=256;i++){
        const j=(512-i)&511;
        const mask=.76*ratio[i]+.12*(ratio[i?i-1:0]+ratio[i===256?256:i+1]);
        const gain=1-mix*(1-mask);
        re[i]*=gain;im[i]*=gain;
        re[j]=re[i];im[j]=-im[i];
      }
      this.fft(true);
      for(let i=0;i<240;i++){
        out[base+i]=tail[i]+re[i]*win[i]/512;
        tail[i]=re[i+240]*win[i+240]/512;
      }
    }
  }
}
// RNNoise estimates the clean signal two 10 ms frames behind the input.
// One more frame bridges 128-sample render quanta and the model's 480 samples.
// Mix against that *same* input frame. Mixing with live input would add comb filtering.
class VoiceClean {
  constructor(module){
    const x=this.x=new WebAssembly.Instance(module,{a:{a:()=>0,b:(d,s,n)=>{
      this.heap.copyWithin(d,s,s+n);return d;
    }}}).exports;
    x.d();this.heap=new Uint8Array(x.c.buffer);
    this.state=x.h(0);this.ptr=x.e(480*4);
    if(!this.ptr||!this.state)throw Error();
    this.frame=new Float32Array(x.c.buffer,this.ptr,480);
    this.dry=new Float32Array(1440);this.result=new Float32Array(480);
    this.mask=new VoiceMask();this.reset();
  }
  reset(){
    this.x.g(this.state,0);this.mask.clear();
    this.dry.fill(0);this.frame.fill(0);this.result.fill(0);
    this.index=this.cursor=this.speech=this.floor=this.mix=this.age=0;
  }
  push(value,strong){
    const i=this.index,y=this.result[i];
    this.dry[this.cursor]=value;
    if(++this.cursor===1440)this.cursor=0;
    this.frame[i]=value*32768;
    if(++this.index===480){
      this.index=0;this.enhance(strong);
    }
    return y;
  }
  enhance(strong){
    const probability=this.x.j(this.state,this.ptr,this.ptr);
    if(!Number.isFinite(probability))throw Error();
    const offset=this.cursor;
    let raw=0,clean=0;
    for(let i=0;i<480;i++){
      raw+=this.dry[offset+i]**2;
      clean+=(this.frame[i]/32768)**2;
    }
    if(!Number.isFinite(clean))throw Error();
    const rms=Math.sqrt(raw/480),kept=Math.sqrt(clean/(raw+1e-10));
    // Use confidence as a hint, never as a binary switch for quiet consonants.
    this.speech=Math.max(probability,this.speech*.92);
    if(this.age++>=2&&probability<.32&&kept<.55){
      const ambient=Math.min(.035,rms);
      this.floor+=(ambient-this.floor)*(ambient<this.floor?.09:.04);
    }
    const noisy=Math.min(1,Math.max(0,(this.floor-.00045)/.0035));
    // In a quiet room leave clear speech virtually untouched. Blend in a
    // time-aligned dry floor during speech, even if the model misses a syllable.
    const talking=this.speech>.36||kept>.58;
    const wet=strong?(talking?.93:.985):talking?.16+.71*noisy:.94;
    const target=talking&&kept<.38&&rms>this.floor*1.35?Math.min(wet,strong?.78:.57):wet;
    const end=this.mix+(target-this.mix)*(target>this.mix?.48:.78);
    this.mask.apply(this.dry,offset,this.frame,this.result,end,this.floor,talking,strong);
    this.mix=end;
  }
}
// Only level aggregates and speech transitions leave the processor port.
// Local monitoring branches from the same output without storing PCM.
function voiceGate(Base,sampleRate){
  return class extends Base {
    constructor(){
      super();
      this.live=true;this.sound=false;this.noise=.0015;this.remaining=0;
      this.frames=0;this.peak=0;this.db=-100;this.hold=0;
      this.delay=new Float32Array(Math.round(sampleRate*.01067));
      this.block=new Float32Array(128);this.clear();
      this.port.onmessage=({data})=>{
        if(data==='close'){
          this.live=false;this.clear();this.dsp=null;return;
        }
        if(!this.live)return;
        if(data.model&&sampleRate===48000){
          try{this.dsp=new VoiceClean(data.model);}
          catch{this.failed();}
          return;
        }
        this.target=(data.micVolume??100)/100;
        if(!this.active||!data.active)this.gain=this.target;
        this.active=data.active&&this.target>0;this.ptt=data.ptt;
        this.measure=data.measure;this.revision=data.revision;
        this.threshold=data.threshold?10**((-66+.54*data.threshold)/20):0;
        const filter=data.noise===true&&!this.ptt;
        const enhance=!!(data.local&&this.dsp);
        if(!this.active||filter!==this.filter||enhance!==this.enhance||data.reset)this.clear();
        this.filter=filter;this.enhance=enhance;this.strong=data.strong;
        this.hang=Math.round(sampleRate*(data.holdMs||220)/1000);
        this.rumble=data.rumble;this.limiter=data.limiter!==false;
        this.continuous=data.continuous;
        if(!this.measure){this.frames=this.peak=this.hold=0;this.db=-100;}
      };
    }
    clear(){
      this.delay.fill(0);this.block.fill(0);this.attack=this.cursor=this.remaining=0;
      this.x=this.y=0;this.sound=false;this.noise=.0015;
      if(this.dsp)try{this.dsp.reset();}catch{this.failed();}
    }
    failed(){
      this.dsp=null;this.enhance=false;this.port.postMessage({fallback:true});
    }
    meter(rms,limit,n){
      this.peak=Math.max(this.peak,rms);this.frames+=n;
      if(this.frames<sampleRate*.04)return;
      const db=Math.min(0,20*Math.log10(Math.max(.00001,this.peak)));
      if(db>=this.db){this.db=db;this.hold=sampleRate*.08;}
      else if(this.hold>0)this.hold-=this.frames;
      else this.db=Math.max(db,this.db-72*this.frames/sampleRate);
      this.peak=this.frames=0;
      this.port.postMessage({revision:this.revision,db:this.db,thresholdDb:20*Math.log10(limit)});
    }
    process(inputs,outputs){
      if(!this.live)return false;
      if(!this.active&&!this.measure)return true;
      const src=inputs[0][0],out=outputs[0][0],start=this.gain,end=this.target;
      this.gain=end;
      const step=(end-start)/out.length;
      for(let offset=0;offset<out.length;offset+=128){
        const stop=Math.min(offset+128,out.length),n=stop-offset;
        let power=0,rawPower=0;
        for(let i=offset;i<stop;i++){
          let sample=src?src[i]:0;
          rawPower+=sample*sample;
          if(this.active&&this.rumble){
            // First-order DC / desk rumble rejection, ~68 Hz at 48 kHz.
            this.y=.9911*(this.y+sample-this.x);this.x=sample;sample=this.y;
          }
          if(this.active&&this.enhance){
            try{sample=this.dsp.push(sample,this.strong);}catch{this.failed();}
          }
          this.block[i-offset]=sample;power+=sample*sample;
        }
        const rms=Math.sqrt(power/n);
        const confident=this.enhance&&this.dsp.speech>.45;
        const limit=this.threshold||(confident?Math.max(.001,this.noise*1.4):Math.max(.003,this.noise*2.8));
        if(this.measure)this.meter(Math.sqrt(rawPower/n),limit,n);
        if(!this.active)continue;
        if(rms>=limit*(this.sound?.65:1)){
          this.attack+=n;
          if(this.sound||!this.filter||this.attack>this.delay.length||confident)this.remaining=this.hang;
        }else{
          this.attack=0;
          this.remaining=Math.max(0,this.remaining-n);
          if(!this.sound&&!this.threshold&&!confident)this.noise+=(rms-this.noise)*.005;
        }
        const speaking=this.remaining>0;
        if(this.sound!==speaking){this.sound=speaking;this.port.postMessage(speaking);}
        for(let i=offset;i<stop;++i){
          let sample=this.block[i-offset];
          if(this.filter){
            const delayed=this.delay[this.cursor];this.delay[this.cursor]=sample;
            if(++this.cursor===this.delay.length)this.cursor=0;
            sample=delayed;
          }
          const gain=start+(i+1)*step;
          // Fade only the last 6 ms of an idle gate. PTT bypasses this gate,
          // never the explicit mute. Voice notes keep a continuous waveform.
          const tail=this.ptt||this.continuous?1:Math.min(1,this.remaining/(sampleRate*.006));
          const x=sample*gain*tail;
          out[i]=this.limiter&&gain>1&&Math.abs(x)>.9?Math.sign(x)*(1-.01/(Math.abs(x)-.8)):Math.max(-1,Math.min(1,x));
        }
      }
      return true;
    }
  };
}
if(typeof AudioWorkletProcessor!=='undefined'){
  registerProcessor(processor,voiceGate(AudioWorkletProcessor,sampleRate));
  return;
}

// A local WebView can load our document but fail to load a second copy
// of the module into an AudioWorklet. Only reuse an already granted stream.
// The fallback has the same mute, level, threshold and push-to-talk gate.
function webViewGate(ctx){
  const node=ctx.createScriptProcessor(1024,1,1);
  const port={onmessage:null,postMessage(data){gate.port.onmessage({data});},close(){node.onaudioprocess=null;}};
  class LocalProcessor{
    constructor(){this.port={postMessage:data=>port.onmessage?.({data})};}
  }
  const Gate=voiceGate(LocalProcessor,ctx.sampleRate),gate=new Gate();
  node.port=port;
  node.onaudioprocess=e=>{
    const output=e.outputBuffer.getChannelData(0);
    output.fill(0);
    gate.process([[e.inputBuffer.getChannelData(0)]],[[output]]);
  };
  return node;
}
const storage='frameroom.voice.audio.v1';
const defaults={input:'',output:'',noise:true,echo:true,agc:true,threshold:0,ptt:false,micVolume:100,outputVolume:100,
  strong:false,system:false,rumble:false,limiter:true,holdMs:220};
const profileKeys=['micVolume','threshold','noise','strong','system','echo','agc','rumble','limiter','holdMs'];
function settings(values,current=defaults){
  const next={...current};
  for(const key of Object.keys(defaults)){
    const value=values?.[key];
    if(typeof value!==typeof defaults[key])continue;
    if(typeof value==='string'&&value.length>512)continue;
    if(key==='threshold'&&(!Number.isInteger(value)||value<0||value>100))continue;
    if(key==='micVolume'&&(!Number.isInteger(value)||value<0||value>200))continue;
    if(key==='outputVolume'&&(!Number.isInteger(value)||value<0||value>100))continue;
    if(key==='holdMs'&&(!Number.isInteger(value)||value<120||value>600))continue;
    next[key]=value;
  }
  return Object.freeze(next);
}
function load(){
  try{return settings(JSON.parse(localStorage.getItem(storage)));}catch{return settings();}
}
function profiles(){
  try{
    const entries=JSON.parse(localStorage.getItem(storage+'.inputs'));
    if(Array.isArray(entries))return entries.slice(-12).filter(v=>typeof v?.input==='string'&&v.input.length<=512);
  }catch{}
  return [];
}
function profileFor(device){
  const p=profiles().find(v=>v.input===device);
  return p?Object.fromEntries(profileKeys.map(k=>[k,settings(p)[k]])):null;
}
function save(next){
  // Keep the original v1 format when new controls are at their defaults.
  const compact={...next};
  for(const k of ['strong','system','rumble','limiter','holdMs'])if(next[k]===defaults[k])delete compact[k];
  try{
    const others=profiles().filter(v=>v.input!==next.input).slice(-11);
    const entry={input:next.input};
    for(const key of profileKeys)entry[key]=next[key];
    localStorage.setItem(storage+'.inputs',JSON.stringify([...others,entry]));
  }catch{}
  try{localStorage.setItem(storage,JSON.stringify(compact));}catch{}
}
// Only the installed page opts in. No remote loader, data URL or policy exception
// in the document or audio worklet. A slow/unavailable engine keeps WebRTC DSP.
const ownScript=globalThis.document?.currentScript;
const root=ownScript?.getAttribute('src')==='voice-audio.js'?'':'stream/';
const bundled=ownScript?.dataset.voiceModel==='local';
let compiled,retryAfter=0;
function engine(newCapture=false){
  // A cold worker can time out under load. Retry only on a later explicit
  // capture, never from a timer, while tuning controls or mid-stream.
  if(newCapture&&retryAfter&&performance.now()>=retryAfter){
    compiled=null;retryAfter=0;
  }
  if(!compiled)compiled=new Promise(resolve=>{
    let worker,timer;
    const finish=value=>{
      clearTimeout(timer);worker?.terminate();
      if(!value)retryAfter=performance.now()+60000;
      resolve(value);
    };
    try{
      worker=new Worker(root+'voice-model.js');
      worker.onmessage=e=>finish(e.data instanceof WebAssembly.Module?e.data:null);
      worker.onerror=()=>finish(null);
      timer=setTimeout(()=>finish(null),900);
    }catch{finish(null);}
  });
  return compiled;
}
function eligible(ctx,choice){
  return bundled&&ctx.sampleRate===48000&&choice.noise&&!choice.system&&
    navigator.mediaDevices.getSupportedConstraints?.().noiseSuppression;
}
const filters={noise:'noiseSuppression',echo:'echoCancellation',agc:'autoGainControl'};
const filterKeys=Object.keys(filters);
const filterNames={noise:'шумоподавление',echo:'эхоподавление',agc:'автоусиление'};
function constraints(values,input=values.input,prefer=false){
  const options={...(input?{deviceId:{exact:input}}:{}),channelCount:{ideal:1}};
  const supported=navigator.mediaDevices.getSupportedConstraints?.();
  for(const key of filterKeys){
    const field=filters[key];
    options[field]=supported?.[field]?(prefer?{ideal:values[key]}:{exact:values[key]}):values[key];
  }
  return options;
}
function read(raw){
  try{return raw?.getSettings?.()||{};}catch{return {};}
}
function processing(info){
  const result={};
  for(const key of filterKeys){
    const value=info[filters[key]];
    // Engines may report a named echo-cancellation mode instead of true.
    result[key]=typeof value==='boolean'?value:
      key==='echo'&&(value==='all'||value==='remote-only')?true:null;
  }
  return result;
}
function mismatch(info,wanted,required=[]){
  const actual=processing(info);
  return filterKeys.filter(k=>actual[k]!==wanted[k]&&(actual[k]!==null||required.includes(k)));
}
function reported(info){
  const actual=processing(info);
  return filterKeys.filter(k=>actual[k]!==null);
}
const alias=input=>input==='default'||input==='communications';
function filterError(keys,live=false){
  const what=keys.map(k=>filterNames[k]).join(', ');
  return 'Микрофон не применил настройки ('+what+'). '+(live?
    'Попробуйте выключить микрофон в звонке, сохранить настройки и включить его снова.':
    'Проверьте выбранное устройство и повторите попытку.');
}
function releaseRaw(raw){
  if(raw)raw.onended=raw.onmute=raw.onunmute=null;
}
function stop(stream){for(const track of stream?.getTracks()||[])track.stop();}
const noop=()=>{};
// WaveShaper clamps its input to +/-1. Halve the boosted signal first,
// then restore its scale with a smooth knee only on peaks above 0.9.
// One table is shared by all boosted receivers. No compressor lookahead.
let receiverCurve;
function boostCurve(){
  if(!receiverCurve){
    receiverCurve=new Float32Array(4097);
    for(let i=0;i<receiverCurve.length;i++){
      const x=i/1024-2,a=Math.abs(x);
      receiverCurve[i]=a<=.9?x:Math.sign(x)*(1-.01/(a-.8));
    }
  }
  return receiverCurve;
}
function dropBoost(p){
  const b=p.boost;
  if(!b)return;
  p.boost=null;
  // Only the output of the analyser feeds the boost. Its input remains
  // connected for metering, independent of the listener's chosen level.
  b.input?.disconnect();b.gain?.disconnect();b.trim?.disconnect();b.limiter?.disconnect();
  stop(b.out?.stream);
}
window.FrameVoiceAudio=class FrameVoiceAudio {
  constructor({changed=noop,speaking=noop,error=noop,track=noop,initial=null,purpose="call"}={}){
    this.changed=changed;this.speaking=speaking;this.error=error;this.track=track;
    this.purpose=purpose;
    this.previewOnly=!!initial;
    this.settings=initial?settings(initial,load()):load();this.mic=null;this.local=null;this.context=null;
    this.deaf=false;this.held=false;this.closed=false;
    this.peers=new Map();this.volumes=new Map();this.meter=0;
    // A global shortcut remains held when focus moves back to a game.
    this.release=()=>{if(!(window.frameRoomVoice&&window.chrome?.webview))this.hold(false);};
    window.addEventListener('blur',this.release);
  }
  static profile(input){return profileFor(input);}
  static defaults(){return {...defaults};}
  static current(){return load();}
  static calibrate(phases,agc){
    if(!Array.isArray(phases)||phases.length!==3||phases.some(arr=>!Array.isArray(arr)||arr.length<9||!arr.every(Number.isFinite)))return null;
    const q=(a,f)=>a.slice().sort((a,b)=>a-b)[Math.floor((a.length-1)*f)];
    const background=q(phases[0],.7),speech=q(phases[1],.8),soft=q(phases[2],.72);
    if(speech<-53||speech<background+9||soft<background+5||soft<-60)return null;
    const target=Math.max(-62,Math.min(-28,soft-6,speech-11,background+8));
    const threshold=Math.max(1,Math.min(100,Math.round((target+66)/.54)));
    const desired=Math.min(-18-speech,-4-q(phases[1],.98));
    const micVolume=Math.max(55,Math.min(agc?115:155,Math.round(100*10**(desired/20))));
    return {threshold,micVolume,background,strong:background>-39&&speech>background+12};
  }
  static thresholdDb(value){
    return Number.isInteger(value)&&value>0&&value<=100?-66+.54*value:null;
  }
  level(){
    const s=this.local;
    if(this.closed||!this.mic||this.deaf||s?.raw?.readyState!=='live'||s.raw.muted)return null;
    const sample=s.level;
    const thresholdDb=FrameVoiceAudio.thresholdDb(this.settings.threshold)??sample?.thresholdDb??20*Math.log10(.0045);
    const running=this.context?.state==='running'&&sample&&Date.now()-sample.at<450;
    return {db:running?sample.db:-100,thresholdDb,open:!!running&&!this.muted&&(this.settings.ptt||!!s.speaking)};
  }
  // Only the local check may preview slider values. No device switch,
  // permissions, storage writes, or changes to another call's settings.
  preview({threshold,micVolume,ptt}={}){
    if(this.closed||!this.previewOnly)return false;
    this.settings=settings({threshold,micVolume,ptt},this.settings);
    if(!this.settings.ptt||this.settings.micVolume===0)this.held=false;
    this.gate();return true;
  }
  get muted(){return !this.mic?.enabled;}
  get processing(){
    const actual=processing(read(this.local?.raw));
    const local=!!(this.local?.usingModel&&actual.noise===false);
    return {...actual,noise:local||actual.noise,local};
  }
  async listenLocal(volume=60){
    const s=this.local,ctx=this.context;
    if(this.purpose!=='listen'||!this.previewOnly||!s?.node||s.monitor||this.muted)return false;
    // Connect only on the explicit listen gesture. Never substitute another
    // speaker if a selected headset cannot be used.
    if(this.settings.output)await ctx.setSinkId(this.settings.output);
    if(ctx.state==='suspended')await ctx.resume();
    if(this.local!==s||this.closed||this.muted||ctx.state!=='running')return false;
    const tap=s.monitor=ctx.createGain();
    tap.gain.value=0;
    s.node.connect(tap);tap.connect(ctx.destination);
    this.monitorVolume(volume);
    return true;
  }
  monitorVolume(value){
    // Monitor level belongs only to the local sink. It cannot change a
    // sender's gain, the saved profile or another person's playback level.
    const s=this.local;
    if(!s?.monitor)return;
    if(Number.isFinite(value))s.listenGain=Math.min(100,Math.max(0,value))/100;
    s.monitor.gain.setTargetAtTime(this.muted?0:s.listenGain??0,this.context.currentTime,.012);
  }
  get output(){return (this.config?.next||this.settings).output;}
  get needsResume(){
    if(this.context&&this.context.state!=='running')return true;
    for(const p of this.peers.values())if(p.blocked&&!this.deaf&&p.audio.volume>0)return true;
    return false;
  }
  async devices(){
    const list={inputs:[],outputs:[]};
    if(this.closed)return list;
    try{
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(this.closed)return list;
      for(const {kind,deviceId,label} of devices){
        // Empty IDs are placeholders until permission is granted. The UI
        // always offers the system default separately.
        if(!deviceId)continue;
        if(kind==='audioinput')list.inputs.push({deviceId,label:label||'Микрофон '+(list.inputs.length+1)});
        if(kind==='audiooutput'&&typeof window.HTMLMediaElement?.prototype.setSinkId==='function')
          list.outputs.push({deviceId,label:label||'Динамики '+(list.outputs.length+1)});
      }
    }catch{if(!this.closed)this.error('Не удалось получить список звуковых устройств.');}
    return list;
  }
  ensure(){
    if(this.context)return this.context;
    const ctx=this.context=new AudioContext({latencyHint:'interactive',sampleRate:48000});
    ctx.onstatechange=()=>{if(!this.closed)this.changed();};
    if(ctx.state==='suspended')ctx.resume().catch(noop);
    return ctx;
  }
  async resume(){
    if(this.closed)return false;
    const pending=[];
    try{
      const ctx=this.ensure();
      if(ctx.state!=='running')pending.push(ctx.resume());
    }catch{this.error('Не удалось запустить обработку звука.');return false;}
    for(const p of this.peers.values())if(p.blocked||p.audio.paused)pending.push(this.play(p));
    await Promise.allSettled(pending);
    if(!this.closed)this.changed();
    return !this.closed&&!this.needsResume;
  }
  async configure(values){
    if(this.closed)return false;
    const old=this.settings,next=settings(values,old);
    if(this.previewOnly&&(this.purpose!=='listen'||next.input!==old.input||next.output!==old.output||next.ptt))return false;
    const request=this.config={next};
    if(old.ptt!==next.ptt||next.micVolume===0)this.held=false;
    const switching=this.local&&this.local.choice.input!==next.input;
    if(switching){
      // Only an explicit device change may replace the selected input.
      this.drop();
      this.start(next);
    }
    const s=this.local,current=()=>!this.closed&&this.config===request&&this.local===s;
    this.gate();this.changed();
    let ok=false;
    try{
      const routes=[];
      for(const p of this.peers.values())if(!p.ready||(p.audio.sinkId||'')!==next.output)routes.push(this.route(p));
      if(routes.length&&!(await Promise.all(routes)).every(Boolean))return false;
      if(!current())return false;
      if(s){
        // Older constraints can complete out of order. Serialize operations
        // on this source, and re-check the latest request on both sides.
        const apply=async()=>{
          if(!await s.opening||!current())return false;
          const wants=eligible(this.context,next)&&s.supportsModel&&!s.failed&&typeof read(s.raw).noiseSuppression==='boolean';
          const model=wants&&(s.model||await engine());
          if(!current())return false;
          const hw=model?{...next,noise:false}:next;
          if(!await this.applyFilters(s,hw,current)||!current())return false;
          if(model&&!s.model)this.install(s,model);
          return true;
        };
        const task=s.filters?s.filters.then(apply):apply();
        s.filters=task;
        const applied=await task;
        if(s.filters===task)s.filters=null;
        if(!applied||!current())return false;
      }
      this.settings=next;
      if(old.outputVolume!==next.outputVolume)for(const p of this.peers.values()){
        this.applyVolume(p);this.listen(p);
      }
      if(!this.previewOnly)save(next);
      ok=true;return true;
    }finally{
      if(this.config===request){
        this.config=null;
        if(!ok&&s&&s===this.local&&s.choice.input!==old.input)this.drop();
        if(!ok&&old.output!==next.output)for(const p of this.peers.values()){
          if(p.ready&&(p.audio.sinkId||'')!==old.output)this.route(p);
        }
        if(!this.closed){this.gate();this.changed();}
      }
    }
  }
  async applyFilters(s,next,current){
    const raw=s.raw,before=read(raw),old=s.choice;
    const changed=filterKeys.filter(k=>old[k]!==next[k]);
    // A fixed hardware filter must not block local gain, gate or EQ.
    if(!s.dirty&&!changed.length&&(this.purpose==='listen'||!mismatch(before,next).length))return true;
    const known=reported(before);
    let required=known;
    let failed=changed;
    s.dirty=true;
    try{
      try{
        await raw.applyConstraints(constraints(next));
      }catch(e){
        // Chromium may reject a processing change on a live source even
        // though a new source on this same device accepts the exact set.
        if(e?.name!=='OverconstrainedError'||e.constraint&&!Object.values(filters).includes(e.constraint))throw e;
        required=filterKeys.filter(k=>known.includes(k)||changed.includes(k)||filters[k]===e.constraint);
      }
      if(!current())return false;
      failed=mismatch(read(raw),next,required);
      if(!failed.length||await this.retryFilters(s,next,before,[...new Set([...required,...failed])],current)){
        s.choice=next;s.dirty=false;return true;
      }
    }catch{} // Preserve the existing input on denial or a device error.
    if(!current())return false;
    // Some engines apply only part of a set despite resolving the promise.
    if(mismatch(read(s.raw),old,known).length){
      try{await s.raw.applyConstraints(constraints(old));}catch{}
    }
    if(!current())return false;
    const unrestored=mismatch(read(s.raw),old,known);
    s.dirty=!!unrestored.length;
    if(this.purpose==='listen'&&!s.dirty)return false;
    this.error(filterError(failed.length?failed:filterKeys,true));
    return false;
  }
  async retryFilters(s,next,before,known,current){
    // A live Chromium source can ignore applyConstraints. Ask only for
    // that same device, never for whatever happens to be the new default.
    const device=before.deviceId||next.input;
    const revision=s.revision;
    const allowed=()=>current()&&this.mic&&(this.mic.enabled||this.settings.ptt||next.ptt||
      this.settings.micVolume===0||next.micVolume===0)&&!this.deaf&&!s.raw.muted&&
      s.raw.readyState==='live'&&revision===s.revision;
    if(this.previewOnly||!device||alias(device)&&!before.groupId||!allowed())return false;
    // Only reuse an existing microphone grant. Do not prompt from a settings
    // change. The user can explicitly turn the microphone off and on again.
    const grant=await navigator.permissions?.query({name:'microphone'});
    if(grant?.state!=='granted'||!allowed())return false;
    const consent=()=>this.local===s&&!this.closed&&!this.deaf&&grant.state==='granted';
    const open=choice=>navigator.mediaDevices.getUserMedia({video:false,audio:constraints(choice,device)});
    let candidate,released=false,denied=false;
    try{
      let conflict=false;
      try{
        candidate=await open(next);
        // Chromium may silently reuse the old processing chain when both
        // tracks are live. Retry only a verified clone of the same input.
        const raw=candidate.getAudioTracks()[0],info=read(raw);
        conflict=!window.frameRoomAndroid&&raw!==s.raw&&raw?.readyState==='live'&&!raw.muted&&info.deviceId===device&&
          before.groupId&&info.groupId===before.groupId&&mismatch(info,next).length>0&&
          !mismatch(info,processing(before),known).length;
      }catch(e){
        if(e?.name!=='OverconstrainedError'||e.constraint!=='deviceId')return false;
        conflict=true;
      }
      if(conflict){
        if(!allowed()||!consent())return false;
        stop(candidate);candidate=null;
        released=true;
        this.releaseInput(s);this.gate();
        if(!current()||!consent())return false;
        candidate=await open(next);
      }
      if(!consent()||!(released?current():allowed()))return false;
      if(!this.attachInput(s,candidate,device,before,next,known))return false;
      candidate=null;this.gate();return true;
    }catch(e){
      denied=e?.name==='NotAllowedError'||e?.name==='SecurityError';
      return false;
    }finally{
      stop(candidate);
      // A superseding settings request waits on s.filters. Restore the last
      // working source first, unless the user has closed or muted the mic.
      if(released&&!s.raw&&this.local===s){
        if(!denied&&consent()){
          let restore;
          try{
            restore=await open(s.choice);
            if(consent()&&this.attachInput(s,restore,device,before,s.choice,reported(before)))restore=null;
          }catch{}finally{stop(restore);}
        }
        if(this.local===s){
          if(s.raw)this.gate();
          else this.lost(s);
        }
      }
    }
  }
  releaseInput(s){
    s.source?.disconnect();releaseRaw(s.raw);stop(s.input);
    s.input=s.source=s.raw=null;
  }
  attachInput(s,stream,device,before,wanted,known){
    const raw=stream.getAudioTracks()[0],info=read(raw);
    if(raw?.readyState!=='live'||raw.muted||mismatch(info,wanted,known).length||
      info.deviceId!==device||before.groupId&&info.groupId!==before.groupId)return false;
    // Keep the worklet and its outgoing track. No sender renegotiation.
    const source=this.context.createMediaStreamSource(stream);
    source.connect(s.node);
    this.releaseInput(s);
    s.input=stream;s.source=source;
    this.bindRaw(s,raw);s.reset=true;return true;
  }
  bindRaw(s,raw){
    s.raw=raw;
    const current=()=>this.local===s&&s.raw===raw;
    raw.onended=()=>{if(current())this.lost(s);};
    raw.onmute=raw.onunmute=()=>{if(current()){this.gate();this.changed();}};
  }
  async enable(on){
    if(this.closed)return false;
    if(!on){this.drop();this.changed();return true;}
    if(this.local)return this.local.opening;
    return this.start(this.settings);
  }
  start(choice){
    const s=this.local={id:'self',choice,revision:0};
    s.opening=this.open(s);
    return s.opening;
  }
  install(s,model){
    s.model=model;
    try{s.node.port.postMessage({model});}catch{this.systemFallback(s);}
  }
  systemFallback(s){
    if(this.local!==s||s.failed)return;
    s.model=null;s.failed=true;s.usingModel=false;
    const raw=s.raw;
    const recover=async()=>{
      if(this.local!==s||s.raw!==raw||!this.settings.noise)return;
      const choice={...s.choice,noise:true};
      try{await raw.applyConstraints(constraints(choice,choice.input,true));}catch{}
      if(this.local!==s||s.raw!==raw)return;
      s.choice=choice;s.dirty=true;this.gate();this.changed();
    };
    s.filters=Promise.resolve(s.filters).then(recover);
  }
  async open(s){
    let unsupported;
    try{
      const ctx=this.ensure();
      // The linked and compact Android panels expose only the native Mesh bridge.
      const android=window.frameRoomAndroid===true||!!window.MeshAndroid;
      if(!navigator.mediaDevices?.getUserMedia||(!ctx.audioWorklet&&!android&&!['mesh','note'].includes(this.purpose)))throw Error();
      // Android may do signal processing in hardware. Keep the selected input
      // strict but allow the system to negotiate individual DSP capabilities.
      const pending=eligible(ctx,s.choice)?engine(true):null;
      const audio=constraints(s.choice,s.choice.input,android);
      // Preserve Android's one-shot foreground permission. A late model must
      // never initiate another capture or substitute another device.
      if(pending)audio.noiseSuppression={ideal:false};
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio});
      // A permission prompt can outlive a call, a mute or a device change.
      if(this.local!==s){stop(stream);return false;}
      s.input=stream;
      const raw=s.raw=stream.getAudioTracks()[0];
      if(raw?.readyState!=='live')throw Error();
      this.bindRaw(s,raw);
      const model=pending&&await pending;
      if(this.local!==s)return false;
      let first=read(raw);
      s.supportsModel=typeof first.noiseSuppression==='boolean'&&(!pending||first.noiseSuppression===false);
      const local=model&&first.noiseSuppression===false;
      if(local)s.choice={...s.choice,noise:false};
      else if(pending&&first.noiseSuppression!==true){
        try{await raw.applyConstraints(constraints(s.choice,s.choice.input,true));}catch{}
        if(this.local!==s)return false;
        first=read(raw);
      }
      const mismatched=mismatch(first,s.choice);
      if(first.deviceId&&s.choice.input&&!alias(s.choice.input)&&first.deviceId!==s.choice.input){
        throw new DOMException('','NotFoundError');
      }
      if(mismatched.length&&!android){
        unsupported=mismatched;
        await raw.applyConstraints(constraints(s.choice));
        if(this.local!==s)return false;
        const failed=mismatch(read(raw),s.choice,reported(first));
        if(failed.length){unsupported=failed;throw Error();}
        unsupported=null;
      }
      try{
        this.module??=ctx.audioWorklet.addModule(root+'voice-audio.js').catch(e=>{this.module=null;throw e;});
        await this.module;
        if(this.local!==s)return false;
        s.node=new AudioWorkletNode(ctx,processor,{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      }catch(error){
        if(this.local!==s)return false;
        if(!(android||this.purpose==='mesh'||this.purpose==='note')||!ctx.createScriptProcessor)throw error;
        s.node=webViewGate(ctx);
      }
      if(raw.readyState!=='live')throw Error();
      s.source=ctx.createMediaStreamSource(stream);
      s.node.onprocessorerror=()=>this.lost(s);
      s.node.port.onmessage=({data})=>{
        if(this.local!==s)return;
        if(data?.fallback){this.systemFallback(s);return;}
        if(typeof data==='boolean'){
          if(!this.muted)this.indicate(s,data);
        }else if(data?.revision===s.revision&&Number.isFinite(data.db)&&Number.isFinite(data.thresholdDb)){
          s.level={db:data.db,thresholdDb:data.thresholdDb,at:Date.now()};
        }
      };
      if(local)this.install(s,model);
      s.out=ctx.createMediaStreamDestination();s.out.channelCount=1;
      s.source.connect(s.node);s.node.connect(s.out);
      this.mic=s.out.stream.getAudioTracks()[0];
      this.gate();this.track(this.mic);this.changed();
      return true;
    }catch(e){
      if(this.local!==s)return false;
      this.drop();this.changed();
      const constraint=filterKeys.find(k=>filters[k]===e?.constraint);
      this.error(unsupported?filterError(unsupported):constraint?filterError([constraint]):
        e?.frameAudio==='busy'?'Идёт другой запрос к устройству. Дождитесь его окончания.':
        e?.frameAudio==='focus'?'Откройте FrameRoom на экране и нажмите микрофон ещё раз.':
        e?.frameAudio==='timeout'?'Истекло время ожидания разрешения на микрофон. Попробуйте ещё раз.':
        e?.frameAudio==='permission'?'В Android откройте «FrameRoom Mobile» → «Разрешения» → «Микрофон».':
        window.frameRoomAndroid&&e?.name==='NotAllowedError'?'WebView не открыл микрофон. Проверьте доступ к микрофону в Android и запустите проверку в «Голос и устройства».':
        window.frameRoomAndroid&&e?.name==='NotReadableError'?'Устройство записи недоступно. Проверьте, не занят ли микрофон другим приложением.':
        e?.name==='NotAllowedError'?'Нет разрешения на микрофон. Проверьте разрешения приложения или браузера.':
        e?.name==='NotFoundError'||e?.name==='OverconstrainedError'?'Микрофон не найден. Выберите другое устройство.':
        'Не удалось включить микрофон. Проверьте подключение и настройки звука.');
      return false;
    }
  }
  lost(s){
    if(this.local!==s)return;
    this.drop();this.changed();this.error('Микрофон отключился. Проверьте устройство и включите его снова.','inputLost');
  }
  drop(){
    const s=this.local;
    this.local=null;this.held=false;
    if(!s)return;
    s.monitor?.disconnect();s.monitor=null;
    this.releaseInput(s);
    if(s.node){
      s.node.onprocessorerror=s.node.port.onmessage=null;
      s.node.port.postMessage('close');s.node.port.close();s.node.disconnect();
    }
    stop(s.out?.stream);
    if(this.mic){this.mic=null;this.track(null);}
    this.indicate(s,false);
  }
  gate(){
    if(!this.mic)return;
    const {threshold,micVolume}=this.settings,s=this.local;
    const ptt=this.settings.ptt||!!this.config?.next.ptt;
    const active=micVolume>0&&this.config?.next.micVolume!==0&&!!s.raw&&!this.deaf&&!s.raw.muted&&(!ptt||this.held);
    if(!active&&this.mic.enabled)s.revision++;
    this.mic.enabled=active;this.monitorVolume();
    const measure=!!s.raw&&!this.deaf&&!s.raw.muted;
    if(!measure)s.level=null;
    const {noise,strong,system,rumble,limiter,holdMs}=this.settings;
    const local=s.usingModel=!!(s.model&&noise&&!system&&read(s.raw).noiseSuppression===false);
    s.node.port.postMessage({threshold,ptt,active,micVolume,noise,measure,revision:s.revision,
      local,strong,rumble,limiter,holdMs,reset:s.reset,continuous:this.purpose==='note'});
    s.reset=false;
    if(!active)this.indicate(s,false);
  }
  hold(on){
    const held=!!on&&this.settings.ptt&&this.settings.micVolume>0&&this.config?.next.micVolume!==0&&!!this.mic&&!this.deaf;
    if(this.held===held)return;
    this.held=held;this.gate();this.changed();
  }
  deafen(on){
    if(this.closed||this.deaf===!!on)return;
    this.deaf=!!on;this.held=false;this.gate();
    for(const p of this.peers.values())this.listen(p);
    this.changed();
  }
  indicate(p,on){
    if(!!p.speaking===on)return;
    p.speaking=on;this.speaking(p.id,on);
  }
  // Keep one HTML sink (including its selected output device) per peer.
  // Through 100% it plays the received MediaStream directly as before.
  add(id,track){
    if(this.closed||id==='self'||track?.kind!=='audio'||track.readyState!=='live')return false;
    this.remove(id);
    const stream=new MediaStream([track]),audio=new Audio();
    audio.muted=true;
    const p={id,track,audio,stream,ready:false};
    this.peers.set(id,p);
    p.ended=()=>{if(this.peers.get(id)===p)this.remove(id);};
    track.addEventListener('ended',p.ended);
    try{
      const ctx=this.ensure();
      p.source=ctx.createMediaStreamSource(stream);
      p.analyser=ctx.createAnalyser();p.analyser.fftSize=1024;
      p.source.connect(p.analyser);
    }catch{p.analyser=null;}
    this.applyVolume(p);this.route(p);return true;
  }
  async route(p){
    const {audio,id}=p,output=this.output;
    const current=()=>this.peers.get(id)===p&&this.output===output;
    p.ready=false;this.listen(p);
    // Serialize device changes on the element. Keep it silent until the
    // most recent selection succeeds, including a return to default.
    const apply=async()=>{
      if(!current())return false;
      try{
        if((audio.sinkId||'')!==output)await audio.setSinkId(output);
        if(!current())return false;
        p.ready=true;this.listen(p);return true;
      }catch{
        if(current())this.error('Устройство вывода недоступно. Выберите другие динамики или наушники.');
        return false;
      }
    };
    return p.routing=p.routing?p.routing.then(apply):apply();
  }
  async play(p){
    if(p.audio.muted)return;
    const request=p.playRequest={};
    let blocked=false;
    try{await p.audio.play();}catch{blocked=true;}
    // An old play() can reject after a source swap has already succeeded.
    if(this.peers.get(p.id)!==p||p.playRequest!==request)return;
    p.blocked=blocked;this.changed();
  }
  listen(p){
    p.audio.muted=this.deaf||!p.ready||p.audio.volume===0;
    if(p.boost)p.boost.track.enabled=!p.audio.muted;
    if(p.audio.muted){p.tail=0;this.indicate(p,false);}
    else if(p.audio.paused||p.blocked)this.play(p);
    this.monitor();
  }
  setVolume(id,value){
    if(this.closed||!Number.isFinite(value))return;
    const volume=Math.max(0,Math.min(2,value));
    this.volumes.set(id,volume);
    const p=this.peers.get(id);
    if(!p)return;
    this.applyVolume(p);
    // A sink reset during a source swap must never expose the voice on
    // the default device while the selected headset is being restored.
    if(p.ready&&(p.audio.sinkId||'')!==this.output)this.route(p);
    else this.listen(p);
  }
  applyVolume(p){
    const {audio,stream}=p,requested=this.volumes.get(p.id);
    const level=Number.isFinite(requested)?Math.max(0,Math.min(2,requested)):1;
    let next=stream;
    if(level>1){
      try{
        const ctx=this.context;
        if(!p.boost){
          const b=p.boost={input:p.analyser||p.source};
          b.gain=ctx.createGain();b.gain.gain.value=level;
          b.trim=ctx.createGain();b.trim.gain.value=.5;
          b.limiter=ctx.createWaveShaper();b.limiter.curve=boostCurve();
          b.out=ctx.createMediaStreamDestination();
          b.track=b.out.stream.getAudioTracks()[0];b.track.enabled=false;
          b.input.connect(b.gain);b.gain.connect(b.trim);b.trim.connect(b.limiter);
          b.limiter.connect(b.out);
        }else p.boost.gain.gain.setTargetAtTime(level,ctx.currentTime,.008);
        next=p.boost.out.stream;
      }catch{
        dropBoost(p);
        this.error('Не удалось усилить голос. Громкость ограничена до 100%.');
      }
    }
    if(audio.srcObject!==next){
      audio.muted=true;p.playRequest=null;p.blocked=false;
      if(audio.srcObject)audio.pause();
      audio.srcObject=next;
    }
    // The local master attenuates the per-person sink after its optional boost.
    // Do not alter the peer gain, the OS device, or any shared screen audio.
    audio.volume=Math.min(1,level)*(this.settings.outputVolume/100);
    if(level<=1)dropBoost(p);
  }
  monitor(){
    for(const p of this.peers.values()){
      if(!p.analyser||p.audio.muted)continue;
      if(!this.meter){
        const bins=new Float32Array(1024);
        this.meter=setInterval(()=>{
          for(const peer of this.peers.values()){
            if(!peer.analyser||peer.audio.muted)continue;
            peer.analyser.getFloatTimeDomainData(bins);
            let sum=0;
            for(let i=0;i<bins.length;i++)sum+=bins[i]*bins[i];
            peer.tail=!peer.track.muted&&sum>bins.length*.000064?3:Math.max(0,(peer.tail||0)-1);
            this.indicate(peer,peer.tail>0);
          }
        },100);
      }
      return;
    }
    clearInterval(this.meter);this.meter=0;
  }
  remove(id){
    const p=this.peers.get(id);
    if(!p)return;
    this.peers.delete(id);p.track.removeEventListener('ended',p.ended);
    p.audio.muted=true;p.audio.pause();p.audio.srcObject=null;
    dropBoost(p);p.source?.disconnect();p.analyser?.disconnect();
    this.indicate(p,false);this.monitor();
  }
  close(){
    if(this.closed)return;
    this.closed=true;window.removeEventListener('blur',this.release);
    this.drop();
    for(const id of this.peers.keys())this.remove(id);
    this.volumes.clear();
    const ctx=this.context;
    if(ctx){this.context=null;ctx.onstatechange=null;ctx.close().catch(noop);}
  }
};
})();
