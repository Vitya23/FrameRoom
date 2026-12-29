// Calls have their own audio path. Never attach a microphone to a broadcast.
(()=>{
'use strict';
const processor='frameroom-voice';
// Audio cadence is independent of UI timers. Only speech transitions and
// aggregate pre-gate levels leave the processor, never microphone samples.
function voiceGate(Base,sampleRate){
  return class extends Base {
    constructor(){
      super();
      this.live=true;this.sound=false;this.noise=.0015;this.remaining=0;
      this.frames=0;this.peak=0;this.db=-100;this.hold=0;
      this.attack=0;this.cursor=0;
      // The default context runs at 48 kHz. Four 128-frame blocks retain
      // the onset while we distinguish brief isolated clicks from speech.
      this.delay=new Float32Array(Math.round(sampleRate*.01067));
      this.port.onmessage=({data})=>{
        if(data==='close'){this.live=false;this.delay.fill(0);return;}
        this.target=(data.micVolume??100)/100;
        if(!this.active||!data.active)this.gain=this.target;
        this.active=data.active&&this.target>0;this.ptt=data.ptt;
        this.measure=data.measure;this.revision=data.revision;
        this.threshold=data.threshold?10**((-66+.54*data.threshold)/20):0;
        const filter=data.noise===true&&!this.ptt;
        if(!this.active||filter!==this.filter){
          this.delay.fill(0);this.attack=this.cursor=0;
        }
        this.filter=filter;
        if(!this.active){this.remaining=0;this.sound=false;}
        if(!this.measure){this.frames=this.peak=this.hold=0;this.db=-100;}
      };
    }
    meter(rms,limit,n){
      this.peak=Math.max(this.peak,rms);this.frames+=n;
      if(this.frames<sampleRate*.04)return;
      const db=Math.min(0,20*Math.log10(Math.max(.00001,this.peak)));
      if(db>=this.db){this.db=db;this.hold=sampleRate*.08;}
      else if(this.hold>0)this.hold-=this.frames;
      else this.db=Math.max(db,this.db-72*this.frames/sampleRate);
      this.port.postMessage({revision:this.revision,db:this.db,thresholdDb:20*Math.log10(limit)});
      this.peak=this.frames=0;
    }
    process(inputs,outputs){
      if(!this.live)return false;
      if(!this.active&&!this.measure)return true;
      const src=inputs[0][0],out=outputs[0][0],start=this.gain,end=this.target;
      this.gain=end;
      const step=(end-start)/out.length;
      // ScriptProcessor fallback supplies 1024 frames. Apply the exact
      // same decision cadence to the WebView and the desktop worklet.
      for(let offset=0;offset<out.length;offset+=128){
        const stop=Math.min(offset+128,out.length),n=stop-offset;
        let power=0;
        if(src)for(let i=offset;i<stop;++i)power+=src[i]*src[i];
        const rms=Math.sqrt(power/n);
        const limit=this.threshold||Math.max(.004,this.noise*3);
        if(this.measure)this.meter(rms,limit,n);
        if(!this.active)continue;
        if(rms>=limit*(this.sound ? .65 : 1)){
          this.attack+=n;
          if(this.sound||!this.filter||this.attack>this.delay.length)this.remaining=sampleRate*.22;
        }else{
          this.attack=0;
          this.remaining=Math.max(0,this.remaining-n);
          if(!this.sound&&!this.threshold)this.noise+=(rms-this.noise)*.005;
        }
        const speaking=this.remaining>0;
        if(this.sound!==speaking){this.sound=speaking;this.port.postMessage(speaking);}
        for(let i=offset;i<stop;++i){
          let sample=src?src[i]:0;
          if(this.filter){
            const delayed=this.delay[this.cursor];this.delay[this.cursor]=sample;
            if(++this.cursor===this.delay.length)this.cursor=0;
            sample=delayed;
          }
          if(!speaking&&!this.ptt)continue;
          const gain=start+(i+1)*step,x=sample*gain;
          // Soft knee for boosted peaks only. Preserve exact unity samples.
          out[i]=gain>1&&Math.abs(x)>.9?Math.sign(x)*(1-.01/(Math.abs(x)-.8)):x;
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
const defaults={input:'',output:'',noise:true,echo:true,agc:true,threshold:0,ptt:false,micVolume:100,outputVolume:100};
function settings(values,current=defaults){
  const next={...current};
  for(const key of Object.keys(defaults)){
    const value=values?.[key];
    if(typeof value!==typeof defaults[key])continue;
    if(typeof value==='string'&&value.length>512)continue;
    if(key==='threshold'&&(!Number.isInteger(value)||value<0||value>100))continue;
    if(key==='micVolume'&&(!Number.isInteger(value)||value<0||value>200))continue;
    if(key==='outputVolume'&&(!Number.isInteger(value)||value<0||value>100))continue;
    next[key]=value;
  }
  return Object.freeze(next);
}
function load(){
  try{return settings(JSON.parse(localStorage.getItem(storage)));}catch{return settings();}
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
  constructor({changed=noop,speaking=noop,error=noop,track=noop,initial=null}={}){
    this.changed=changed;this.speaking=speaking;this.error=error;this.track=track;
    this.previewOnly=!!initial;
    this.settings=initial?settings(initial,load()):load();this.mic=null;this.local=null;this.context=null;
    this.deaf=false;this.held=false;this.closed=false;
    this.peers=new Map();this.volumes=new Map();this.meter=0;
    // A global shortcut remains held when focus moves back to a game.
    this.release=()=>{if(!(window.frameRoomVoice&&window.chrome?.webview))this.hold(false);};
    window.addEventListener('blur',this.release);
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
  get processing(){return processing(read(this.local?.raw));}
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
        const apply=async()=>await s.opening&&current()&&this.applyFilters(s,next,current);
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
      try{localStorage.setItem(storage,JSON.stringify(next));}catch{}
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
    if(!s.dirty&&!changed.length&&!mismatch(before,next).length)return true;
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
    if(!device||alias(device)&&!before.groupId||!allowed())return false;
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
    this.bindRaw(s,raw);return true;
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
  async open(s){
    let unsupported;
    try{
      const ctx=this.ensure();
      const android=window.frameRoomAndroid===true;
      if(!ctx.audioWorklet&&!android||!navigator.mediaDevices?.getUserMedia)throw Error();
      // Android may do signal processing in hardware. Keep the selected input
      // strict but allow the system to negotiate individual DSP capabilities.
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:constraints(s.choice,s.choice.input,android)});
      // A permission prompt can outlive a call, a mute or a device change.
      if(this.local!==s){stop(stream);return false;}
      s.input=stream;
      const raw=s.raw=stream.getAudioTracks()[0];
      if(raw?.readyState!=='live')throw Error();
      this.bindRaw(s,raw);
      const first=read(raw),mismatched=mismatch(first,s.choice);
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
        this.module??=ctx.audioWorklet.addModule('stream/voice-audio.js').catch(e=>{this.module=null;throw e;});
        await this.module;
        if(this.local!==s)return false;
        s.node=new AudioWorkletNode(ctx,processor,{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      }catch(error){
        if(this.local!==s)return false;
        if(!android||!ctx.createScriptProcessor)throw error;
        s.node=webViewGate(ctx);
      }
      if(raw.readyState!=='live')throw Error();
      s.source=ctx.createMediaStreamSource(stream);
      s.node.onprocessorerror=()=>this.lost(s);
      s.node.port.onmessage=({data})=>{
        if(this.local!==s)return;
        if(typeof data==='boolean'){
          if(!this.muted)this.indicate(s,data);
        }else if(data?.revision===s.revision&&Number.isFinite(data.db)&&Number.isFinite(data.thresholdDb)){
          s.level={db:data.db,thresholdDb:data.thresholdDb,at:Date.now()};
        }
      };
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
    this.mic.enabled=active;
    const measure=!!s.raw&&!this.deaf&&!s.raw.muted;
    if(!measure)s.level=null;
    s.node.port.postMessage({threshold,ptt,active,micVolume,noise:this.settings.noise,measure,revision:s.revision});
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
