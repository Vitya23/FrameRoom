// Prototype duplex voice. The session owns the transport. These callbacks
// handle PCM samples only after microphone consent.
(()=>{
 'use strict';
 const rate=16000, block=512;
 window.FrameConnectAudio=({permit,release,send,ended})=>{
  let ctx,stream,source,processor,inputAudio,output,level=1,deadline=0,closed=false,enabled=false,muted=false;
  let pending=new Int16Array(block),used=0,revision=0;
  // Local meter only. Inspect blocks already being sent or played. A short
  // tail covers syllable gaps and expires even when packets stop arriving.
  let speech;
  const local={own:true},remote={own:false};
  function quiet(side){
   if(!side.timer)return;
   clearTimeout(side.timer);side.timer=0;
   if(!closed)speech(side.own,false);
  }
  function measure(side,pcm){
   if(!speech)return;
   let sum=0;
   for(let i=0;i<block;i++)sum+=pcm[i]*pcm[i];
   if(sum<=block*32768*32768*.000064)return;
   side.until=performance.now()+300;
   if(side.timer)return;
   function decay(){
    const left=side.until-performance.now();
    if(left>0)side.timer=setTimeout(decay,left);
    else quiet(side);
   }
   side.timer=setTimeout(decay,300);
   speech(side.own,true);
  }
  function capture(event){
   event.outputBuffer.getChannelData(0).fill(0);
   if(!enabled||muted||closed)return;
   const input=event.inputBuffer.getChannelData(0);
   // Some WebViews ignore the requested sample rate.
   const step=ctx.sampleRate/rate;
   for(let i=0;i<input.length;i+=step){
    const a=Math.floor(i),b=Math.min(input.length,Math.max(a+1,Math.floor(i+step)));
    let v=0;
    for(let j=a;j<b;j++)v+=input[j];
    pending[used++]=Math.max(-32768,Math.min(32767,Math.round(v*32768/(b-a))));
    if(used===block){
     used=0;
     send(btoa(String.fromCharCode(...new Uint8Array(pending.buffer))));
     measure(local,pending);
    }
   }
  }
  async function start(withInput=true){
   ctx=new AudioContext({sampleRate:rate,latencyHint:'interactive'});
   output=ctx.createGain();
   output.gain.value=level;
   output.connect(ctx.destination);
   const running=ctx.resume().then(()=>true,()=>false);
   if(withInput)await input();
   if(!await running||closed)throw Error('interrupted');
  }
  async function input(){
   if(closed||!ctx)throw Error('closed');
   if(stream?.getAudioTracks()[0]?.readyState==='live')return;
   const token=++revision;
   const permission=permit();
   // Preserve the original click on WebView2. Android first needs the
   // one-shot grant from its foreground activity.
   if(permission!==true&&!await permission||closed||token!==revision)throw Error('permission');
   // Mesh owns its grant, mute and 16 kHz transport. Share only the
   // capture processing. A closed/replaced session cannot publish late audio.
   const prefs=FrameVoiceAudio.current();
   if(inputAudio)inputAudio.close();
   const mic=inputAudio=new FrameVoiceAudio({purpose:'mesh',initial:{...prefs,ptt:false},
    error:(_,reason)=>{if(!closed&&token===revision&&reason==='inputLost')ended();}});
   mic.deafen(muted||!enabled);
   const opened=await mic.enable(true);
   if(closed||token!==revision){mic.close();return;}
   if(!opened){mic.close();inputAudio=null;throw Error('microphone');}
   stream=mic.local.out.stream;
   const track=stream.getAudioTracks()[0];
   if(!track||track.readyState!=='live')throw Error('no input');
   mic.local.raw.enabled=!muted;
   track.onended=()=>{if(!closed&&revision===token)ended();};
   source=ctx.createMediaStreamSource(stream);
   // ScriptProcessor is still available in both target WebViews. Keep the
   // render graph silent locally. The remote side alone plays these samples.
   processor=ctx.createScriptProcessor(ctx.sampleRate===rate?block:1024,1,1);
   processor.onaudioprocess=capture;
   source.connect(processor);
   processor.connect(ctx.destination);
  }
  function play(bytes){
   if(!enabled||closed||typeof bytes!=='string'||bytes.length!==1368||deadline>ctx.currentTime+.26)return;
   const raw=atob(bytes);
   if(raw.length!==block*2)return;
   const input=new Int16Array(Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer);
   const buffer=ctx.createBuffer(1,block,rate),samples=buffer.getChannelData(0);
   for(let i=0;i<block;i++)samples[i]=input[i]/32768;
   const node=ctx.createBufferSource();
   node.buffer=buffer;
   node.connect(output);
   node.onended=()=>node.disconnect();
   if(deadline<ctx.currentTime+.006)deadline=ctx.currentTime+.065;
   node.start(deadline);
   deadline+=buffer.duration;
   if(level>0)measure(remote,input);
   return true;
  }
  function dropInput(){
   revision++;used=0;pending.fill(0);
   inputAudio?.close();inputAudio=null;
   stream?.getTracks().forEach(track=>{track.onended=null;track.stop();});
   if(processor){processor.onaudioprocess=null;processor.disconnect();}
   source?.disconnect();
   stream=processor=source=null;
   release();
   quiet(local);
  }
  function stop(){
   if(closed)return;
   closed=true;dropInput();quiet(remote);speech=null;
   ctx?.close().catch(()=>{});
  }
  function mute(value){
   used=0;muted=value;pending.fill(0);inputAudio?.deafen(muted||!enabled);
   if(inputAudio?.local?.raw)inputAudio.local.raw.enabled=!muted;
   if(muted)quiet(local);
  }
  function volume(value){
   level=value;
   if(!level)quiet(remote);
   if(output&&!closed)output.gain.value=value;
  }
  return {start,input,dropInput,stop,play,mute,volume,enable(){enabled=true;inputAudio?.deafen(muted);},
   onSpeech(fn){if(!closed)speech=fn;}
  };
 };
})();
