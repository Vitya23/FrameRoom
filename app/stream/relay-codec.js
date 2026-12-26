// One encoder at the origin. Forwarders send the original compressed bytes.
// The decoder and generated track below are only for local playback.
(()=>{
'use strict';
const codecs=['avc1.42002a','avc1.420033','vp8'];
const maxBytes=4*1024*1024;
const supported=()=>['VideoFrame','EncodedVideoChunk','VideoEncoder','VideoDecoder',
  'MediaStreamTrackProcessor','MediaStreamTrackGenerator'].every(k=>typeof window[k]==='function');
const closeCodec=c=>{if(c&&c.state!=='closed')c.close();};
const clean=t=>t?.readyState==='live'&&t.enabled&&!t.muted;
const shape=(w,h)=>Number.isInteger(w)&&Number.isInteger(h)&&w>=2&&h>=2&&!(w%2)&&!(h%2)&&
  Math.max(w,h)<=2560&&Math.min(w,h)<=1440;

class Source {
  constructor({profile,output,error}){
    this.profile=profile;this.output=output;this.error=error;
    this.codec='';this.session=null;this.inputFrames=0;
  }
  get rateMode(){
    const s=this.session;
    if(s?.codec?.state!=='configured')return '';
    return s.constant?'constant':'variable';
  }
  start(track){
    this.stop();
    const {width,height,fps,kbits}=this.profile;
    if(!supported()||track?.kind!=='video'||track.readyState!=='live'||!shape(width,height)||
      ![30,60].includes(fps)||!(kbits>0&&kbits<=22000))throw Error('Invalid relay source');
    const reader=new MediaStreamTrackProcessor({track,maxBufferSize:1}).readable.getReader();
    const s=this.session={track,reader,width,height,fps,kbits,last:-Infinity,keyAt:-Infinity,
      nextAt:-Infinity,nextStamp:-Infinity,
      force:true,constant:this.profile.constant===true,attempt:0,codec:null,cached:null,timer:0,watchdog:0};
    s.mute=()=>this.clear(s);
    track.addEventListener('mute',s.mute);
    this.read(s).catch(e=>this.fail(s,e));
  }
  clear(s){
    clearTimeout(s.timer);clearTimeout(s.watchdog);s.timer=s.watchdog=0;
    const old=s.codec;s.codec=null;closeCodec(old);
    s.cached?.close();s.cached=null;s.force=true;s.pending=false;s.keyAt=s.nextAt=s.nextStamp=-Infinity;
  }
  stop(){
    const s=this.session;if(!s)return;
    this.session=null;this.codec='';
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
      if(performance.now()-s.keyAt<280){
        s.timer=setTimeout(request,Math.max(5,285-(performance.now()-s.keyAt)));return;
      }
      s.force=true;
      s.timer=setTimeout(()=>{
        s.timer=0;
        if(s===this.session&&s.force&&s.cached)this.encode(s,true);
      },45);
    };
    request();
  }
  configure(s,width,height){
    closeCodec(s.codec);s.codec=null;clearTimeout(s.watchdog);
    s.w=width;s.h=height;s.force=true;
    const codec=this.codec=s.attempt===2?'vp8':Math.max(width,height)>1920||Math.min(width,height)>1080?codecs[1]:codecs[0];
    const cfg={codec,width,height,bitrate:Math.round(s.kbits*1000),framerate:s.fps,
      latencyMode:'realtime',hardwareAcceleration:['prefer-hardware','prefer-software','no-preference'][s.attempt]};
    if(s.constant)cfg.bitrateMode='constant';
    if(codec!=='vp8')cfg.avc={format:'annexb'};
    const valid=()=>s===this.session&&s.codec===enc;
    const fail=e=>{if(valid())this.fallback(s,e);};
    const enc=s.codec=new VideoEncoder({
      error:fail,
      output:chunk=>{
        if(!valid())return;
        if(!clean(s.track)){this.clear(s);return;}
        clearTimeout(s.watchdog);s.watchdog=0;
        if(chunk.byteLength>maxBytes||!chunk.byteLength){fail(Error('Invalid relay frame size'));return;}
        try{
          const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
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
    const old=s.codec;s.codec=null;closeCodec(old);clearTimeout(s.watchdog);
    // A driver can reject CBR either during configure() or on its first
    // frame. Retry once on the same device before changing codecs. Keep
    // the original bitrate and don't probe CBR again on every resize.
    if(s.constant)s.constant=false;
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
      s.pending=s.codec.encodeQueueSize>=2;
      if(s.pending)return;
      const keyFrame=s.force||now-s.keyAt>=2000;
      // An unmuted track may restart its clock. Preserve the spacing as well
      // as increasing timestamps for the remainder of this capture.
      if(s.nextStamp===-Infinity)s.shift=Math.max(0,s.last+1-frame.timestamp);
      let ts=Math.max(0,frame.timestamp+s.shift);
      if(replay)ts+=Math.round(1000*(now-s.cachedAt));
      if(ts<=s.last)ts=s.last+1;
      if(ts!==frame.timestamp)copy=new VideoFrame(frame,{timestamp:ts});
      s.codec.encode(copy||frame,{keyFrame});
      s.last=ts;
      // Keep the original cadence across early/late pairs. Start with 40%
      // jitter tolerance and rebase after a missed slot instead of catching up.
      // Retrying a rejected encoding must not consume a second input slot.
      if(!replay||s.nextStamp===-Infinity){
        const step=1000/s.fps,stamp=frame.timestamp/1000;
        s.nextAt=now>=s.nextAt+step?now+.6*step:s.nextAt+step;
        s.nextStamp=stamp>=s.nextStamp+step?stamp+.6*step:s.nextStamp+step;
      }
      if(keyFrame){
        s.force=false;s.keyAt=now;clearTimeout(s.timer);s.timer=0;
      }
    }catch(e){this.fallback(s,e);}finally{copy?.close();}
  }
}

class Sink {
  constructor({error,needKey}){
    this.error=error;this.needKey=needKey;
    this.track=new MediaStreamTrackGenerator({kind:'video'});
    this.writer=this.track.writable.getWriter();
    this.decoded=0;this.overloads=0;
    this.closed=false;this.decoder=null;this.requested=false;this.pressureAt=null;this.stamp=0;
    this.failures=0;this.pending=null;this.writing=false;
  }
  clear(){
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
    try{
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
        this.clear();this.config=config;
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
        next.configure({codec,codedWidth:width,codedHeight:height,optimizeForLatency:true});
      }
      if(key)this.requested=false;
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
window.FrameRelayCodec={supported,Source,Sink};
})();
