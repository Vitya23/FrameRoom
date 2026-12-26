// Signed access units on a WebRTC video track. A tiny, locally generated
// VP8 timing track supplies the WebRTC packetizer, congestion controller,
// retransmissions and ICE/DTLS-SRTP. Its frames contain no desktop pixels.
// Both transforms are required. Only the original signed bytes are ever
// shown or forwarded. This is a FrameRoom envelope, not a generic VP8 feed.
(()=>{
'use strict';
const MAX=4*1024*1024+84,MARK=0x46525231,BATCH=0x46525232;
const batchLimit=224*1024;
function supported(){
  try{return typeof MediaStreamTrackGenerator==='function'&&typeof TransformStream==='function'&&
    [RTCRtpSender,RTCRtpReceiver].every(r=>!!r.prototype.createEncodedStreams&&
      r.getCapabilities('video').codecs.some(c=>c.mimeType.toLowerCase()==='video/vp8'));}
  catch{return false;}
}
// Never turn relay signalling into an arbitrary peer connection. Only a
// single unidirectional video section and its ICE candidates are allowed.
function signal(m){
  const d=m?.description,c=m?.candidate;
  if(d&&['offer','answer'].includes(d.type)&&typeof d.sdp==='string'&&d.sdp.length<48000&&
     d.sdp.match(/^m=/gmi)?.length===1&&
     d.sdp.match(/^a=(?:sendonly|recvonly|sendrecv|inactive)\b/gmi)?.length===1&&
     (d.type==='offer'?/^a=sendonly\r?$/m:/^a=recvonly\r?$/m).test(d.sdp)){
    const payloads=d.sdp.match(/^m=video \d+ UDP\/TLS\/RTP\/SAVPF ((?:\d+ )*\d+)\r?$/m)?.[1].split(' ');
    const codecs=[...d.sdp.matchAll(/^a=rtpmap:(\d+) (vp8|rtx)\/90000\r?$/gim)];
    if(!payloads||codecs.length!==payloads.length||codecs.length!==d.sdp.match(/^a=rtpmap:/gmi)?.length||
        !codecs.some(m=>m[2].toLowerCase()==='vp8')||
        payloads.some(pt=>!codecs.some(m=>m[1]===pt))||new Set(payloads).size!==payloads.length)return null;
    return {description:{type:d.type,sdp:d.sdp}};
  }
  if(c&&typeof c.candidate==='string'&&c.candidate.length<2048&&!/[\r\n\0]/.test(c.candidate))
    return {candidate:{candidate:c.candidate,sdpMid:String(c.sdpMid??'0').slice(0,32),sdpMLineIndex:0}};
  return null;
}
function wrap(clock,frame){
  const bytes=new Uint8Array(clock.byteLength+frame.length+8);
  bytes.set(new Uint8Array(clock));bytes.set(frame,clock.byteLength);
  const tail=new DataView(bytes.buffer,bytes.length-8);
  tail.setUint32(0,MARK);tail.setUint32(4,clock.byteLength);
  return bytes.buffer;
}
// Forward short bursts immediately, without waiting for additional pictures.
// A stalled UI or packet repair can release a few deltas on the same turn.
// Matching one clock tick to each of those can put a helper permanently
// behind. Bound both the number of independently signed frames and the bytes.
function wrapBatch(clock,frames){
  const size=frames.reduce((n,f)=>n+4+f.length,0);
  const bytes=new Uint8Array(clock.byteLength+size+8),view=new DataView(bytes.buffer);
  let at=clock.byteLength;
  bytes.set(new Uint8Array(clock));
  for(const frame of frames){
    view.setUint32(at,frame.length);bytes.set(frame,at+4);at+=4+frame.length;
  }
  view.setUint32(at,BATCH);view.setUint32(at+4,clock.byteLength);
  return bytes.buffer;
}
function unwrap(buffer){
  if(buffer.byteLength<8+3+85||buffer.byteLength>MAX+4104)return null;
  const tail=new DataView(buffer,buffer.byteLength-8);
  const kind=tail.getUint32(0);
  const pos=tail.getUint32(4),len=buffer.byteLength-8-pos;
  if(pos<3||pos>4096||len<=84||len>MAX)return null;
  if(kind===MARK)return {clock:buffer.slice(0,pos),frame:new Uint8Array(buffer,pos,len)};
  if(kind!==BATCH||len>batchLimit)return null;
  const frames=[],view=new DataView(buffer),end=buffer.byteLength-8;
  for(let at=pos;at<end;){
    if(frames.length>=4||at+4>end)return null;
    const n=view.getUint32(at);at+=4;
    if(n<=84||n>end-at)return null;
    frames.push(new Uint8Array(buffer,at,n));at+=n;
  }
  if(frames.length<2)return null;
  return {clock:buffer.slice(0,pos),frames};
}
class Link {
  constructor({transport,out,kbits,send,onReady,onFail,receive,needKey,active}){
    this.out=out;this.onFail=onFail;this.onReady=onReady;this.receive=receive;
    this.active=active;this.needKey=needKey;this.kbits=kbits;
    this.queue=[];this.bytes=0;this.waitKey=true;this.count=0;
    this.endpoint=new FrameMedia.Endpoint();
    this.endpoint.addEventListener('peerDisconnected',()=>this.fail());
    this.endpoint.addEventListener('peerConnected',()=>{
      if(this.out){this.warming=true;this.tick();}
      else{clearTimeout(this.timer);this.ready=true;this.onReady();}
    });
    // Match the initial path estimate to the room's reserved bandwidth,
    // including overhead. Let the RTP pacer drain a large refresh while
    // deltas arrive. Source bitrate and per-machine Budget still apply.
    const start=Math.ceil((kbits+160)*1.15);
    this.entry=this.endpoint.create('video',out?'publisher':'viewer',{
      configuration:{...transport.configuration,encodedInsertableStreams:true},relay:transport.relay,
      send:data=>{
        if(this.closed)return false;
        // A start estimate, never a mandatory bitrate floor. Chromium can
        // otherwise take seconds to ramp up from the 32x32 clock's rate.
        if(data.description){
          const d=data.description;
          data={description:{type:d.type,sdp:d.sdp.replace(/^a=rtpmap:(\d+) VP8\/90000\r\n/im,
            '$&a=fmtp:$1 x-google-start-bitrate='+start+';x-google-max-bitrate='+Math.ceil(kbits*1.35)+'\r\n')}};
        }
        return send(data);
      }
    });
    const pc=this.entry.pc;
    this.timer=setTimeout(()=>this.fail(),7000);
    if(out)this.offer(pc).catch(()=>this.fail());
    else pc.ontrack=e=>{
      if(e.track.kind!=='video'||this.attached){this.fail();return;}
      this.attached=true;
      try{
        e.receiver.jitterBufferTarget=0;e.receiver.playoutDelayHint=0;
        this.pipe(e.receiver,f=>{
          const msg=unwrap(f.data);
          if(msg){
            f.data=msg.clock;
            if(msg.frames)for(const frame of msg.frames)this.receive(frame);
            else this.receive(msg.frame);
          }
          // Empty ticks prime the encoder and keep VP8 references intact.
          else if(f.data.byteLength>4096)throw Error('Unexpected video envelope');
        });
      }catch{this.fail();}
    };
  }
  pipe(rtp,transform){
    const {readable,writable}=rtp.createEncodedStreams();
    readable.pipeThrough(new TransformStream({transform:(frame,control)=>{
      if(this.closed)return;
      transform(frame);control.enqueue(frame);
    }})).pipeTo(writable).then(()=>this.fail(),()=>this.fail());
  }
  async offer(pc){
    this.clock=new MediaStreamTrackGenerator({kind:'video'});
    this.writer=this.clock.writable.getWriter();
    this.pixels=new Uint8Array(32*32*3/2);
    const tx=pc.addTransceiver(this.clock,{direction:'sendonly',
      sendEncodings:[{maxBitrate:Math.ceil(this.kbits*1350),maxFramerate:120}]});
    tx.setCodecPreferences(RTCRtpSender.getCapabilities('video').codecs.filter(c=>/^video\/(vp8|rtx)$/i.test(c.mimeType)));
    this.pipe(tx.sender,f=>{
      if(this.warming){
        this.warming=false;this.ready=true;clearTimeout(this.timer);this.onReady();return;
      }
      if(!this.queue.length||!this.ready)return;
      if(!this.active()){this.reset();return;}
      if(performance.now()-this.queue[0].at>110){this.recover();return;}
      const {frame}=this.queue.shift();this.bytes-=frame.length;
      if(!this.queue.length||frame[4]){f.data=wrap(f.data,frame);return;}
      const frames=[frame];let bytes=frame.length+4;
      while(frames.length<4&&this.queue.length&&bytes+4+this.queue[0].frame.length<=batchLimit){
        const next=this.queue.shift().frame;frames.push(next);this.bytes-=next.length;bytes+=4+next.length;
      }
      f.data=frames.length>1?wrapBatch(f.data,frames):wrap(f.data,frame);
    });
    await pc.setLocalDescription(await pc.createOffer());
    if(!this.closed)this.entry.describe();
  }
  signal(data){
    const clean=signal(data);
    if(!this.closed&&clean&&this.count++<256)this.entry.signal(clean);
  }
  reset(){
    this.repair?.recent.clear();
    this.queue.length=0;this.bytes=0;this.waitKey=true;
    if(!this.warming){clearTimeout(this.retry);this.retry=0;}
    clearTimeout(this.recovery);this.recovery=0;
  }
  recover(){
    this.reset();
    const now=performance.now();
    const remaining=850-(now-(this.requested??-Infinity));
    if(remaining<=0){this.requested=now;this.needKey();}
    else this.recovery=setTimeout(()=>{
      this.recovery=0;
      if(this.waitKey&&!this.closed&&this.active())this.recover();
    },Math.ceil(remaining));
  }
  tick(){
    if(this.closed||!this.warming&&!this.queue.length)return;
    if(!this.warming){
      if(!this.active()){this.reset();return;}
      if(performance.now()-this.queue[0].at>110){this.recover();return;}
    }
    if(this.writer.desiredSize>0){
      const now=Math.max(Math.round(performance.now()*1000),(this.stamp||0)+1);
      this.stamp=now;this.pixels.fill((this.pixels[0]+13)&255);
      const frame=new VideoFrame(this.pixels,{format:'I420',codedWidth:32,codedHeight:32,timestamp:now});
      this.writer.write(frame).catch(()=>this.fail());frame.close();
    }
    // The browser may coalesce simultaneous writes. Retry only when the
    // transform still needs a tick, including the last frame of a still.
    if(!this.retry)this.retry=setTimeout(()=>{this.retry=0;this.tick();},13);
  }
  push(frame,budget){
    if(!this.ready||this.closed||!this.out||!this.active())return 0;
    const key=frame[4]===1;
    if(key)this.reset();
    if(!key&&this.waitKey){if(!this.recovery)this.recover();return 0;}
    if(this.queue.length>=12||this.bytes+frame.length>2*MAX||!budget.take(frame.length+128)){
      this.recover();return 0;
    }
    this.waitKey=false;
    const at=performance.now();
    this.queue.push({frame,at});this.bytes+=frame.length;
    this.repair?.remember(frame,at);
    try{this.tick();}catch{this.fail();return 0;}
    return frame.length;
  }
  fail(){if(!this.closed){this.close();this.onFail();}}
  close(){
    if(this.closed)return;
    this.closed=true;this.ready=this.warming=false;this.reset();clearTimeout(this.timer);
    this.writer?.abort().catch(()=>{});this.clock?.stop();this.endpoint.disconnect();
  }
}
window.FrameRelayRtp={supported,signal,Link,wrap,unwrap};
})();
