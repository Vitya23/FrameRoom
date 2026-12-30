// One encoder at the origin. Forwarders send the original compressed bytes.
// The decoder and generated track below are only for local playback.
(()=>{
'use strict';
// Signed wire IDs are append-only. A pre-negotiation client knows IDs 0–2.
const codecs=Object.freeze(['avc1.42002a','avc1.420033','vp8','hvc1.1.6.L123.B0',
  'hvc1.1.6.L153.B0','av01.0.09M.08','av01.0.13M.08','vp09.00.41.08','vp09.00.51.08',
  'avc1.64002a','avc1.640033']);
const formats=['h264','h264','vp8','hevc','hevc','av1','av1','vp9','vp9','h264-high','h264-high'];
const extra=name=>['hevc','av1','vp9','h264-high'].includes(name);
const format=id=>formats[codecs.indexOf(id)];
const family=id=>format(id)==='h264-high'?'h264':format(id);
const label=id=>({h264:'H.264','h264-high':'H.264 High',hevc:'H.265 / HEVC',av1:'AV1',vp9:'VP9',vp8:'VP8'})[format(id)]||'—';
function identifier(name,width,height){
  const high=Math.max(width,height)>1920||Math.min(width,height)>1080;
  const first=extra(name)?formats.indexOf(name):0;
  return codecs[first+Number(high)];
}
function encoderConfig(videoCodec,width,height,fps,kbits,constant,acceleration){
  const codec=identifier(videoCodec,width,height);
  const cfg={codec,width,height,bitrate:Math.round(kbits*1000),framerate:fps,
    latencyMode:'realtime',hardwareAcceleration:acceleration};
  if(constant)cfg.bitrateMode='constant';
  if(videoCodec==='hevc')cfg.hevc={format:'annexb'};
  if(family(codec)==='h264')cfg.avc={format:'annexb'};
  return cfg;
}
// Only probe a known format and bounded profile. The answer stays local
// except for the yes/no reply about the one codec proposed by a room.
async function canReceive(videoCodec,width,height,fps){
  if(!extra(videoCodec)||!shape(width,height)||![30,60].includes(fps))return false;
  try{
    const r=await VideoDecoder.isConfigSupported({codec:identifier(videoCodec,width,height),
      codedWidth:width,codedHeight:height,optimizeForLatency:true});
    return !!r.supported;
  }catch{return false;}
}
async function canSend(videoCodec,{width,height,fps,kbits}){
  if(!extra(videoCodec)||!shape(width,height)||![30,60].includes(fps))return false;
  for(const cbr of [true,false]){
    try{
      const r=await VideoEncoder.isConfigSupported(encoderConfig(videoCodec,width,height,fps,kbits,cbr,
        videoCodec==='vp9'?'no-preference':'prefer-hardware'));
      if(r.supported&&(videoCodec!=='hevc'||r.config?.hevc?.format==='annexb'))return true;
    }catch{}
  }
  return false;
}
const accelerations=['prefer-hardware','prefer-software','no-preference'];
const maxBytes=4*1024*1024;
const supported=()=>['VideoFrame','EncodedVideoChunk','VideoEncoder','VideoDecoder',
  'MediaStreamTrackProcessor','MediaStreamTrackGenerator'].every(k=>typeof window[k]==='function');
const closeCodec=c=>{if(c&&c.state!=='closed')c.close();};
const clean=t=>t?.readyState==='live'&&t.enabled&&!t.muted;
const shape=(w,h)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=2&&h>=2&&!(w%2)&&!(h%2)&&
  Math.max(w,h)<=2560&&Math.min(w,h)<=1440;

// This is the earliest eligible time, not a delay. A late frame followed
// by an early one should use two slots rather than start a new clock.
// Always advance by a full slot. Never carry credit through a long stall.
function nextSlot(previous,time,fps){
  const step=1000/fps;
  if(fps===30)return time>=previous+step?time+.6*step:previous+step;
  // Native captures already run on a 60 Hz timer. Scheduling two deliveries
  // close together must not halve the rate in manual or adaptive mode.
  if(previous===-Infinity)return time+.2*step;
  return time>=previous+2.2*step?time+.6*step:previous+step;
}

class Source {
  constructor({profile,output,error}){
    this.profile=profile;this.output=output;this.error=error;
    this.preferred=extra(profile.videoCodec)?profile.videoCodec:null;
    this.fallbackReason='';
    this.codec='';this.session=null;this.inputFrames=0;this.lastStamp=-Infinity;
  }
  get rateMode(){
    const s=this.session;
    if(s?.codec?.state!=='configured')return '';
    return s.constant?'constant':'variable';
  }
  // WebCodecs exposes a preference, not the GPU actually chosen by a driver.
  get acceleration(){
    const s=this.session;
    return s?.codec?.state==='configured'&&this.preferred!=='vp9'?accelerations[s.attempt]:'no-preference';
  }
  useCompatible(reason='viewer'){
    if(!this.preferred)return;
    this.preferred=null;this.fallbackReason=reason;
    const s=this.session;
    if(!s)return;
    this.retire(s);
    s.attempt=0;s.constant=this.profile.constant===true;
    if(s.cached)this.encode(s,true);
  }
  retire(s){
    clearTimeout(s.watchdog);clearTimeout(s.timer);s.timer=s.watchdog=0;
    // Invalidate callbacks before closing: a late dequeue or async error
    // belongs to the old encoder, even when the picture size is unchanged.
    const old=s.codec;s.codec=null;closeCodec(old);
    s.force=true;s.pending=false;s.waitingSince=null;
  }
  replay(s){
    s.timer=setTimeout(()=>{
      s.timer=0;
      if(s===this.session&&s.force&&s.cached)this.encode(s,true);
    },45);
  }
  switchSettings(s,{width,height,fps,kbits}){
    Object.assign(s,{width,height,fps,kbits});
    if(!clean(s.track)){this.clear(s);return;}
    this.retire(s);
    s.nextAt=s.nextStamp=-Infinity;
    // Prefer the next live picture. If the screen has stopped changing,
    // submit only this session's approved frame, after the caller commits.
    if(s.cached)this.replay(s);
  }
  // An explicit profile replaces the ceiling used by setQuality. Negotiated
  // codec and any driver/compatibility fallback survive the switch.
  setProfile(profile){
    const {width,height,fps,kbits,constant,priority60}=profile||{};
    if(!shape(width,height)||![30,60].includes(fps)||!Number.isInteger(kbits)||kbits<1||kbits>22000||
       (constant!==undefined&&typeof constant!=='boolean')||
       (priority60!==undefined&&typeof priority60!=='boolean'))return false;
    const {videoCodec,...settings}=profile;
    const previous=this.profile;
    this.profile={...previous,...settings};
    const s=this.session;
    if(s){
      if(previous.constant!==this.profile.constant)s.constant=this.profile.constant===true;
      this.switchSettings(s,this.profile);
    }
    return true;
  }
  setQuality({width,height,kbits,fps}){
    const s=this.session,p=this.profile;
    if(!s||!shape(width,height)||width>p.width||height>p.height||fps!==p.fps||
       !Number.isInteger(kbits)||kbits<2700||kbits>p.kbits)return false;
    this.switchSettings(s,{width,height,kbits,fps});
    return true;
  }
  start(track){
    this.stop();
    const {width,height,fps,kbits}=this.profile;
    if(!supported()||track?.kind!=='video'||track.readyState!=='live'||!shape(width,height)||
      ![30,60].includes(fps)||!(kbits>0&&kbits<=22000))throw Error('Invalid relay source');
    const reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
    const s=this.session={track,reader,width,height,fps,kbits,last:this.lastStamp,keyAt:-Infinity,
      nextAt:-Infinity,nextStamp:-Infinity,
      force:true,constant:this.profile.constant===true,attempt:0,codec:null,cached:null,timer:0,watchdog:0};
    s.mute=()=>this.clear(s);
    track.addEventListener('mute',s.mute);
    this.read(s).catch(e=>this.fail(s,e));
  }
  clear(s){
    this.retire(s);
    s.cached?.close();s.cached=null;s.shift=null;s.keyAt=s.nextAt=s.nextStamp=-Infinity;
  }
  stop(){
    const s=this.session;if(!s)return;
    this.session=null;this.codec='';this.lastStamp=s.last;
    s.track.removeEventListener('mute',s.mute);
    this.clear(s);s.reader.cancel().catch(()=>{});
    // The host owns the track, including the local preview and its lifetime.
  }
  fail(s,err){
    if(s!==this.session)return;
    this.stop();this.error(err);
  }
  async read(s){
    while(s===this.session){
      const {done,value:frame}=await s.reader.read();
      if(done)throw Error('Relay source ended');
      try{
        if(s!==this.session)return;
        if(!clean(s.track)){this.clear(s);continue;}
        this.inputFrames++;
        const now=performance.now();
        this.onInput?.(now);
        if(!s.force&&now<s.nextAt&&frame.timestamp/1000<s.nextStamp)continue;
        s.cached?.close();s.cached=frame.clone();s.cachedAt=now;
        this.encode(s,false);
      }finally{frame.close();}
    }
  }
  keyframe(){
    const s=this.session;
    if(!s||s.timer||s.force)return;
    // Coalesce simultaneous joins. Prefer the next live frame. For a still
    // desktop re-encode only the current session's most recent approved frame.
    const request=()=>{
      s.timer=0;
      if(s!==this.session)return;
      if(!clean(s.track)){this.clear(s);return;}
      // Coalesce recovery requests across all branches while a large
      // refresh is still being sent. Small frames keep fast recovery.
      const cooldown=this.onDemandKeys?Math.min(900,Math.max(280,(s.refreshBytes||0)*10/s.kbits)):280;
      if(performance.now()-s.keyAt<cooldown){
        s.timer=setTimeout(request,Math.max(5,cooldown+5-(performance.now()-s.keyAt)));return;
      }
      s.force=true;
      this.replay(s);
    };
    request();
  }
  configure(s,width,height){
    closeCodec(s.codec);s.codec=null;clearTimeout(s.watchdog);
    s.w=width;s.h=height;s.force=true;
    const cfg=encoderConfig(this.preferred,width,height,s.fps,s.kbits,s.constant,
      this.preferred==='vp9'?'no-preference':accelerations[s.attempt]);
    if(s.attempt===2){cfg.codec='vp8';delete cfg.avc;}
    const codec=this.codec=cfg.codec;
    const valid=()=>s===this.session&&s.codec===enc;
    const fail=e=>{if(valid())this.fallback(s,e);};
    const Encoder=this.preferred==='hevc'&&window.FrameHevc?window.FrameHevc:VideoEncoder;
    let first=true;
    const enc=s.codec=new Encoder({
      error:fail,
      output:chunk=>{
        if(!valid())return;
        if(!clean(s.track)){this.clear(s);return;}
        if(first&&chunk.type!=='key'){s.force=true;return;}
        first=false;
        clearTimeout(s.watchdog);s.watchdog=0;s.waitingSince=null;
        if(chunk.byteLength>maxBytes||!chunk.byteLength){fail(Error('Invalid relay frame size'));return;}
        try{
          const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
          if(this.preferred==='hevc'&&chunk.type==='key'&&
              !(data[0]===0&&data[1]===0&&(data[2]===1||data[2]===0&&data[3]===1))){
            fail(Error('HEVC Annex B unavailable'));return;
          }
          if(chunk.type==='key')s.refreshBytes=data.length;
          this.output(data,{codec,width,height,key:chunk.type==='key',ts:chunk.timestamp});
        }catch(e){this.fail(s,e);}
      }
    });
    // On a burst or a cold GPU encoder keep only the most recent input.
    // A desktop can become completely still before the queue drains.
    enc.ondequeue=()=>{
      if(valid()&&s.pending&&s.cached&&enc.encodeQueueSize<2)this.encode(s,false);
    };
    enc.configure(cfg);
    s.watchdog=setTimeout(()=>fail(Error('Relay encoder stalled')),3000);
  }
  fallback(s,e){
    if(this.preferred==='hevc'&&window.FrameHevc){this.useCompatible('encoder');return;}
    const old=s.codec;s.codec=null;closeCodec(old);clearTimeout(s.watchdog);
    // A driver can reject CBR either during configure() or on its first
    // frame. Retry once on the same device before changing codecs. Keep
    // the original bitrate and don't probe CBR again on every resize.
    if(s.constant)s.constant=false;
    else if(this.preferred){this.useCompatible('encoder');return;}
    else{
      if(++s.attempt>=3){this.fail(s,e);return;}
      // Rejection by a missing GPU says nothing about the software encoder.
      s.constant=this.profile.constant===true;
    }
    s.force=true;
    if(s.cached)this.encode(s,true);
  }
  encode(s,replay){
    if(!clean(s.track)){this.clear(s);return;}
    const frame=s.cached,w=frame.displayWidth,h=frame.displayHeight;
    const scale=Math.min(1,s.width/Math.max(w,h),s.height/Math.min(w,h));
    const even=n=>Math.max(2,2*Math.floor(n*scale/2));
    const width=even(w),height=even(h),now=performance.now();
    let copy;
    try{
      if(!s.codec||s.w!==width||s.h!==height)this.configure(s,width,height);
      // After startup, measure silence only across a continuous run of real
      // input frames. A still desktop, replay or dequeue cannot advance it.
      // Check before backpressure since a stuck driver may never drain.
      if(!s.watchdog&&!replay){
        if(s.waitingSince==null||s.cachedAt-s.lastInputAt>500)s.waitingSince=s.cachedAt;
        s.lastInputAt=s.cachedAt;
        if(s.cachedAt-s.waitingSince>=3000)throw Error('Relay encoder stalled');
      }
      s.pending=s.codec.encodeQueueSize>=2;
      if(s.pending)return;
      // With RTP every consumer explicitly reports missing dependencies.
      // Periodic multi-megabyte IDRs otherwise stall even an uncongested
      // 60 Hz path. Keep the old refresh cadence for legacy data channels.
      const keyFrame=s.force||(!this.onDemandKeys&&now-s.keyAt>=2000);
      // An unmuted track may restart its clock. Preserve the spacing as well
      // as increasing timestamps for the remainder of this capture.
      if(s.shift==null)s.shift=Math.max(0,s.last+1-frame.timestamp);
      let ts=Math.max(0,frame.timestamp+s.shift);
      if(replay)ts+=Math.round(1000*(now-s.cachedAt));
      if(ts<=s.last)ts=s.last+1;
      if(ts!==frame.timestamp)copy=new VideoFrame(frame,{timestamp:ts});
      s.codec.encode(copy||frame,{keyFrame});
      s.last=ts;
      // Retrying a rejected encoding must not consume a second input slot.
      if(!replay||s.nextStamp===-Infinity){
        s.nextAt=nextSlot(s.nextAt,now,s.fps);
        s.nextStamp=nextSlot(s.nextStamp,frame.timestamp/1000,s.fps);
      }
      if(keyFrame){
        s.force=false;s.keyAt=now;clearTimeout(s.timer);s.timer=0;
      }
    }catch(e){this.fallback(s,e);}finally{copy?.close();}
  }
}

class Sink {
  constructor({error,needKey,priority60,incompatible}){
    this.error=error;this.needKey=needKey;
    this.incompatible=incompatible;this.failedCodec=null;this.codec='';
    this.preferHardware=priority60===true;
    this.track=new MediaStreamTrackGenerator({kind:'video'});
    this.writer=this.track.writable.getWriter();
    this.decoded=0;this.overloads=0;
    this.closed=false;this.decoder=null;this.requested=false;this.pressureAt=null;this.stamp=0;
    this.failures=0;this.pending=null;this.writing=false;
  }
  get acceleration(){
    return this.preferHardware?'prefer-hardware':'no-preference';
  }
  clear(){
    this.nativeOutput?.clear();
    const old=this.decoder;this.decoder=null;this.pressureAt=null;closeCodec(old);
    this.pending?.close();this.pending=null;
  }
  reset(){
    if(this.closed)return;
    this.clear();this.requested=false;this.failures=0;
  }
  close(){
    if(this.closed)return;
    this.closed=true;this.clear();this.writer.abort().catch(()=>{});this.track.stop();
  }
  recover(err){
    if(this.closed)return;
    this.clear();
    const name=format(this.codec);
    if(err&&extra(name)&&this.incompatible&&this.failedCodec!==name){
      this.failedCodec=name;
      this.incompatible(name);
      return;
    }
    // A failed hardware request falls back once for the rest of this viewer
    // session. Missing packets and queue pressure are not driver failures.
    if(err)this.preferHardware=false;
    if(err&&++this.failures>3){this.close();this.error(err);return;}
    // Viewer.keyframe coalesces requests and retries inside its cooldown.
    if(!this.requested){this.requested=true;this.needKey();}
  }
  push(data,meta){
    if(this.closed)return false;
    const {codec,width,height,key,ts}=meta||{};
    if(!(data instanceof Uint8Array)||!data.length||data.length>maxBytes||!codecs.includes(codec)||
      !shape(width,height)||typeof key!=='boolean'||!Number.isSafeInteger(ts)||ts<0){
      this.recover();return false;
    }
    if(this.failedCodec&&format(codec)===this.failedCodec)return false;
    if(this.nativeOutput){
      const accepted=this.nativeOutput.offer(data,meta);
      if(accepted!==null){
        if(!accepted)this.needKey();
        return accepted;
      }
    }
    try{
      // Even a keyframe can fail during configure(). Allow a fresh request.
      if(key)this.requested=false;
      const config=codec+'/'+width+'/'+height;
      // SCTP delivery and verification can finish in bursts, especially while
      // the first keyframe is initializing the decoder. Feed it immediately.
      // Closing it on every short peak also discards all its dependent frames.
      const queued=this.decoder?.decodeQueueSize||0;
      if(queued<=5)this.pressureAt=null;
      else{
        const now=performance.now();
        this.pressureAt??=now;
        if(queued>=18||now-this.pressureAt>=145){
          this.overloads++;this.clear();
        }
      }
      if(!this.decoder||this.config!==config){
        if(!key){this.recover();return false;}
        this.clear();this.config=config;this.codec=codec;
        const next=this.decoder=new VideoDecoder({
          output:frame=>{
            if(this.closed||this.decoder!==next){frame.close();return;}
            if(frame.displayWidth!==width||frame.displayHeight!==height){
              frame.close();this.recover(Error('Unexpected relay dimensions'));return;
            }
            this.failures=0;this.decoded++;this.present(frame);
          },
          error:e=>{if(this.decoder===next)this.recover(e);}
        });
        next.ondequeue=()=>{
          if(this.decoder===next&&next.decodeQueueSize<=5)this.pressureAt=null;
        };
        next.configure({codec,codedWidth:width,codedHeight:height,optimizeForLatency:true,
          hardwareAcceleration:this.acceleration});
      }
      this.decoder.decode(new EncodedVideoChunk({type:key?'key':'delta',timestamp:ts,data}));
      return true;
    }catch(e){this.recover(e);return false;}
  }
  async present(frame){
    if(this.writing){this.pending?.close();this.pending=frame;return;}
    this.writing=true;
    try{
      while(frame&&!this.closed){
        let local;
        try{
          this.stamp=Math.max(this.stamp+1,Math.round(performance.now()*1000));
          local=new VideoFrame(frame,{timestamp:this.stamp});
          await this.writer.write(local);
        }finally{local?.close();frame.close();}
        frame=this.pending;this.pending=null;
      }
    }catch(e){if(!this.closed){this.close();this.error(e);}}
    finally{this.writing=false;}
  }
}
window.FrameRelayCodec={supported,Source,Sink,canSend,canReceive,codecs,family,format,extra,label};
})();
