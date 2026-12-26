// Calls have their own audio path. Never attach a microphone to a broadcast.
(()=>{
'use strict';
const processor='frameroom-voice';
// Loaded again in the audio worklet. Gate at audio cadence even when the
// document is backgrounded. Only changes in speech activity cross the port.
if(typeof AudioWorkletProcessor!=='undefined'){
  registerProcessor(processor,class extends AudioWorkletProcessor {
    constructor(){
      super();
      this.live=true;this.sound=false;this.noise=.0015;this.remaining=0;
      this.port.onmessage=({data})=>{
        if(data==='close'){this.live=false;return;}
        this.active=data.active;this.ptt=data.ptt;
        this.threshold=data.threshold?10**((-66+.54*data.threshold)/20):0;
        if(!this.active){this.remaining=0;this.sound=false;}
      };
    }
    process(inputs,outputs){
      if(!this.live)return false;
      if(!this.active)return true;
      const src=inputs[0][0],out=outputs[0][0];
      let power=0;
      if(src)for(let i=0;i<src.length;++i)power+=src[i]*src[i];
      const rms=Math.sqrt(power/out.length);
      // Learn quiet background slowly. Keep a short tail across syllables.
      const limit=this.threshold||Math.max(.004,this.noise*3);
      if(rms>=limit*(this.sound ? .65 : 1))this.remaining=sampleRate*.22;
      else{
        this.remaining=Math.max(0,this.remaining-out.length);
        if(!this.sound&&!this.threshold)this.noise+=(rms-this.noise)*.005;
      }
      const speaking=this.remaining>0;
      if(this.sound!==speaking){this.sound=speaking;this.port.postMessage(speaking);}
      if(src&&(speaking||this.ptt))out.set(src);
      return true;
    }
  });
  return;
}

const storage='frameroom.voice.audio.v1';
const defaults={input:'',output:'',noise:true,echo:true,agc:true,threshold:0,ptt:false};
function settings(values,current=defaults){
  const next={...current};
  for(const key of Object.keys(defaults)){
    const value=values?.[key];
    if(typeof value!==typeof defaults[key])continue;
    if(typeof value==='string'&&value.length>512)continue;
    if(key==='threshold'&&(!Number.isInteger(value)||value<0||value>100))continue;
    next[key]=value;
  }
  return Object.freeze(next);
}
function load(){
  try{return settings(JSON.parse(localStorage.getItem(storage)));}catch{return settings();}
}
function constraints({input,echo,noise,agc}){
  return {...(input?{deviceId:{exact:input}}:{}),channelCount:{ideal:1},
    echoCancellation:echo,noiseSuppression:noise,autoGainControl:agc};
}
function stop(stream){for(const track of stream?.getTracks()||[])track.stop();}
const noop=()=>{};
window.FrameVoiceAudio=class FrameVoiceAudio {
  constructor({changed=noop,speaking=noop,error=noop,track=noop}={}){
    this.changed=changed;this.speaking=speaking;this.error=error;this.track=track;
    this.settings=load();this.mic=null;this.local=null;this.context=null;
    this.deaf=false;this.held=false;this.closed=false;
    this.peers=new Map();this.volumes=new Map();this.meter=0;
    // A global shortcut remains held when focus moves back to a game.
    this.release=()=>{if(!(window.frameRoomVoice&&window.chrome?.webview))this.hold(false);};
    window.addEventListener('blur',this.release);
  }
  get muted(){return !this.mic?.enabled;}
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
    const old=this.settings,next=this.settings=settings(values,old);
    try{localStorage.setItem(storage,JSON.stringify(next));}catch{}
    if(old.ptt!==next.ptt)this.held=false;
    const updates=[];
    if(this.local&&old.input!==next.input){
      // A new input is an explicit switch. Stop the old device first and
      // never silently substitute the system default for a missing device.
      this.drop();
      updates.push(this.enable(true));
    }else{
      this.gate();
      const s=this.local;
      const filters=['echo','noise','agc'];
      if(s&&filters.some(k=>old[k]!==next[k])){
        // Keep the same device and sender track. Serialize changes even
        // while the original permission prompt is still outstanding.
        const current=()=>this.local===s&&filters.every(k=>next[k]===this.settings[k]);
        const apply=async()=>{
          if(!await s.opening||!current())return false;
          try{await s.raw.applyConstraints(constraints(next));return current();}
          catch{
            if(current())this.error('Не удалось изменить обработку микрофона. Выключите и снова включите его.');
            return false;
          }
        };
        updates.push(s.filters=s.filters?s.filters.then(apply):apply());
      }
    }
    for(const p of this.peers.values())if(old.output!==next.output||!p.ready)updates.push(this.route(p));
    this.changed();
    return (await Promise.all(updates)).every(Boolean)&&!this.closed;
  }
  async enable(on){
    if(this.closed)return false;
    if(!on){this.drop();this.changed();return true;}
    if(this.local)return this.local.opening;
    const s=this.local={id:'self'};
    s.opening=this.open(s);
    return s.opening;
  }
  async open(s){
    try{
      const ctx=this.ensure();
      if(!ctx.audioWorklet||!navigator.mediaDevices?.getUserMedia)throw Error();
      const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:constraints(this.settings)});
      // A permission prompt can outlive a call, a mute or a device change.
      if(this.local!==s){stop(stream);return false;}
      s.input=stream;
      const raw=s.raw=stream.getAudioTracks()[0];
      if(raw?.readyState!=='live')throw Error();
      raw.onended=()=>this.lost(s);
      raw.onmute=raw.onunmute=()=>{if(this.local===s){this.gate();this.changed();}};
      this.module??=ctx.audioWorklet.addModule('stream/voice-audio.js').catch(e=>{this.module=null;throw e;});
      await this.module;
      if(this.local!==s)return false;
      s.source=ctx.createMediaStreamSource(stream);
      s.node=new AudioWorkletNode(ctx,processor,{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
      s.node.onprocessorerror=()=>this.lost(s);
      s.node.port.onmessage=({data})=>{if(this.local===s&&!this.muted)this.indicate(s,data===true);};
      s.out=ctx.createMediaStreamDestination();s.out.channelCount=1;
      s.source.connect(s.node);s.node.connect(s.out);
      this.mic=s.out.stream.getAudioTracks()[0];
      this.gate();this.track(this.mic);this.changed();
      return true;
    }catch(e){
      if(this.local!==s)return false;
      this.drop();this.changed();
      this.error(e.name==='NotAllowedError'?'Нет разрешения на микрофон. Проверьте доступ в настройках Windows или браузера.':
        e.name==='NotFoundError'||e.name==='OverconstrainedError'?'Микрофон не найден. Выберите другое устройство.':
        'Не удалось включить микрофон. Проверьте подключение и настройки звука.');
      return false;
    }
  }
  lost(s){
    if(this.local!==s)return;
    this.drop();this.changed();this.error('Микрофон отключился. Проверьте устройство и включите его снова.');
  }
  drop(){
    const s=this.local;
    this.local=null;this.held=false;
    if(!s)return;
    if(s.raw)s.raw.onended=s.raw.onmute=s.raw.onunmute=null;
    stop(s.input);
    if(s.node){
      s.node.onprocessorerror=s.node.port.onmessage=null;
      s.node.port.postMessage('close');s.node.port.close();s.node.disconnect();
    }
    s.source?.disconnect();stop(s.out?.stream);
    if(this.mic){this.mic=null;this.track(null);}
    this.indicate(s,false);
  }
  gate(){
    if(!this.mic)return;
    const {threshold,ptt}=this.settings,s=this.local;
    const active=!this.deaf&&!s.raw.muted&&(!ptt||this.held);
    this.mic.enabled=active;
    s.node.port.postMessage({threshold,ptt,active});
    if(!active)this.indicate(s,false);
  }
  hold(on){
    const held=!!on&&this.settings.ptt&&!!this.mic&&!this.deaf;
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
  // Let WebRTC play each incoming stream through its audio element. The
  // shared context only taps it for speech detection, with no second output.
  add(id,track){
    if(this.closed||id==='self'||track?.kind!=='audio'||track.readyState!=='live')return false;
    this.remove(id);
    const stream=new MediaStream([track]),audio=new Audio();
    audio.muted=true;audio.volume=this.volumes.get(id)??1;audio.srcObject=stream;
    const p={id,track,audio,ready:false};
    this.peers.set(id,p);
    p.ended=()=>{if(this.peers.get(id)===p)this.remove(id);};
    track.addEventListener('ended',p.ended);
    try{
      const ctx=this.ensure();
      p.source=ctx.createMediaStreamSource(stream);
      p.analyser=ctx.createAnalyser();p.analyser.fftSize=1024;
      p.source.connect(p.analyser);
    }catch{p.analyser=null;}
    this.route(p);return true;
  }
  async route(p){
    const {audio,id}=p,output=this.settings.output;
    const current=()=>this.peers.get(id)===p&&this.settings.output===output;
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
    try{await p.audio.play();p.blocked=false;}
    catch{p.blocked=true;}
    if(this.peers.get(p.id)===p)this.changed();
  }
  listen(p){
    p.audio.muted=this.deaf||!p.ready||p.audio.volume===0;
    if(p.audio.muted){p.tail=0;this.indicate(p,false);}
    else if(p.audio.paused||p.blocked)this.play(p);
    this.monitor();
  }
  setVolume(id,value){
    if(this.closed||!Number.isFinite(value))return;
    const volume=Math.max(0,Math.min(1,value));
    this.volumes.set(id,volume);
    const p=this.peers.get(id);
    if(p){p.audio.volume=volume;this.listen(p);}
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
    p.audio.pause();p.audio.srcObject=null;p.source?.disconnect();p.analyser?.disconnect();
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
