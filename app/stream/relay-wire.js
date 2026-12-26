// One signed access unit is shared by every route. DTLS protects each hop.
// Only the approved host can originate a frame for this particular broadcast.
(()=>{
'use strict';
const algorithm={name:'ECDSA',namedCurve:'P-256'};
const signature={name:'ECDSA',hash:'SHA-256'};
const codecs=window.FrameRelayCodec.codecs;
const header=20,sigSize=64,prefix=12,fragment=15*1024,max=4*1024*1024+header+sigSize;
async function identity(){
  const keys=await crypto.subtle.generateKey(algorithm,false,['sign','verify']);
  return {privateKey:keys.privateKey,publicKey:Array.from(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)))};
}
function importKey(bytes){
  if(!Array.isArray(bytes)||bytes.length!==65||bytes.some(v=>!Number.isInteger(v)||v<0||v>255))throw Error('Invalid stream identity');
  return crypto.subtle.importKey('raw',new Uint8Array(bytes),algorithm,false,['verify']);
}
async function sign(privateKey,seq,data,meta){
  const codec=codecs.indexOf(meta.codec);
  if(codec<0||!data.length||data.length+header+sigSize>max)throw Error('Unsupported relay frame');
  const frame=new Uint8Array(header+data.length+sigSize),view=new DataView(frame.buffer);
  view.setUint32(0,seq);
  view.setUint8(4,meta.key?1:0);view.setUint8(5,codec);
  view.setUint16(6,meta.width);view.setUint16(8,meta.height);view.setFloat64(12,meta.ts);
  frame.set(data,header);
  const signed=await crypto.subtle.sign(signature,privateKey,frame.subarray(0,-sigSize));
  frame.set(new Uint8Array(signed),frame.length-sigSize);
  return frame;
}
async function pack(...args){return split(await sign(...args));}
function split(frame){
  const seq=new DataView(frame.buffer,frame.byteOffset).getUint32(0);
  const packets=[];
  for(let pos=0;pos<frame.length;pos+=fragment){
    const chunk=frame.subarray(pos,pos+fragment);
    const packet=new Uint8Array(prefix+chunk.length),info=new DataView(packet.buffer);
    info.setUint32(0,seq);info.setUint32(4,pos);info.setUint32(8,frame.length);
    packet.set(chunk,prefix);packets.push(packet.buffer);
  }
  return packets;
}
// Bound payload rate for the whole machine. Admit a complete frame at once,
// allowing short keyframe bursts but never holding media in a JS send queue.
class Budget {
  constructor(mbps,rtp=false){
    this.rate=mbps*125000;
    // The first 1440p IDR can exceed 1.5 MiB. A 350 ms bucket at 26
    // Mbps then rejects its very next delta and forces another IDR.
    // Reserve burst credit only. This is not a queue or a rate increase.
    this.burst=this.rate*(rtp ? .65 : .35);this.available=this.burst;this.last=performance.now();
  }
  take(size){
    if(this.rate===Infinity)return true;
    if(!(this.rate>0))return false;
    const now=performance.now();
    this.available=Math.min(this.burst,this.available+(now-this.last)*this.rate/1000);
    this.last=now;
    if(this.available<Math.min(this.burst,size))return false;
    this.available-=size;return true;
  }
}
function channel(pc){
  return pc.createDataChannel('fr-video-v1',{ordered:true,maxPacketLifeTime:220});
}
function send(link,packet,budget,kbits,needKey){
  const dc=link.dc;
  if(dc?.readyState!=='open')return 0;
  const info=new DataView(packet),seq=info.getUint32(0),offset=info.getUint32(4);
  if(!offset){
    const key=info.getUint8(prefix+4)===1,size=info.getUint32(8);
    link.accept=0;
    if(link.waitKey&&!key){
      if(performance.now()-(link.requested??-Infinity)>550){link.requested=performance.now();needKey();}
      return 0;
    }
    // A single large IDR may still be draining on the very next delta.
    // Do not discard that delta and trigger a perpetual IDR/recovery loop.
    // The burst allowance expires quickly and never queues a frame in JS.
    const now=performance.now(),allowance=now<link.burstUntil?link.keyBytes:0;
    const backlog=dc.bufferedAmount-allowance;
    if(backlog>Math.max(49152,kbits*12)){
      // A large keyframe can still be draining after its burst allowance.
      // Count only net progress so an oscillating queue cannot reset the timer.
      if(link.busySince===undefined||(!key&&link.busyLow-backlog>512)){
        link.busySince=now;link.busyLow=backlog;
      }
    }else link.busySince=undefined;
    // Forwarders often receive a batch of deltas in the same event loop
    // turn. Shed load on persistent congestion, not on that microburst.
    if(backlog>Math.max(98304,kbits*30)||(link.busySince!==undefined&&now-link.busySince>65)||
        !budget.take(size+prefix*Math.ceil(size/fragment))){
      link.waitKey=true;link.requested=now;needKey();return 0;
    }
    if(key){link.burstUntil=now+145;link.keyBytes=size;}
    link.waitKey=false;link.accept=seq;
  }
  if(link.accept!==seq)return 0;
  try{dc.send(packet);return packet.byteLength;}
  catch{link.accept=0;link.waitKey=true;link.requested=performance.now();needKey();return 0;}
}
// Direct RTP only. The existing ordered video channel is idle on this route.
// One uint32 per missing picture. A pair needs explicit support at both
// ends. Keep each reply below 64 KiB, with the usual zero prefix and
// signed bytes, or just the first number if the set is unavailable.
const retrySize=48*1024,pairSize=60*1024;
class RepairLimit {
  constructor(){this.history=[];}
  take(now,count,pair,bytes=0){
    const h=this.history;
    while(h.length&&now-h[0].at>=1000)h.shift();
    // Allow nearby losses while keeping the old ceiling of four pictures
    // and 192 KiB of payload per second. The upload budget still applies.
    if(h.length&&now-h[h.length-1].at<(pair?80:250))return false;
    if(h.reduce((n,x)=>n+x.count,count)>4||h.reduce((n,x)=>n+x.bytes,bytes)>4*retrySize)return false;
    h.push({at:now,count,bytes});return true;
  }
}
class RepairCache {
  constructor(pair=false){this.recent=new Map();this.pair=pair;this.limit=new RepairLimit();}
  remember(frame,at){
    if(frame[4]||frame.length>(this.pair?pairSize:retrySize))return;
    const seq=new DataView(frame.buffer,frame.byteOffset).getUint32(0);
    this.recent.set(seq,{frame,at});
    if(this.recent.size>10)this.recent.delete(this.recent.keys().next().value);
  }
  resend(dc,request,budget){
    if(!(request instanceof ArrayBuffer)||dc.readyState!=='open'||dc.bufferedAmount>0)return 0;
    const count=request.byteLength/4;
    if(count!==1&&!(this.pair&&count===2))return 0;
    const view=new DataView(request),seq=view.getUint32(0),now=performance.now();
    if(!seq||count===2&&view.getUint32(4)!==seq+1)return 0;
    const frames=[];
    for(let i=0;i<count;i++){
      const hit=this.recent.get(seq+i);
      if(!hit||now-hit.at>220){frames.length=0;break;}
      frames.push(hit.frame);
    }
    const size=frames.reduce((n,x)=>n+x.length,0);
    if(!this.limit.take(now,count,this.pair,size))return 0;
    if(!frames.length)frames.push(new Uint8Array(request,0,4));
    if(!budget.take(size?size+4*count:8))return 0;
    let sent=0;
    for(const bytes of frames){
      const reply=new Uint8Array(4+bytes.length);
      reply.set(bytes,4);
      try{dc.send(reply.buffer);sent+=reply.length;}catch{break;}
    }
    return sent;
  }
}
class Reader {
  constructor(publicKey,deliver,needKey,forward,forwardFrame){
    this.publicKey=publicKey;this.deliver=deliver;this.needKey=needKey;this.forward=forward;
    this.forwardFrame=forwardFrame;
    this.seq=0;this.generation=0;this.reset();
  }
  reset(){
    this.retry?.finish(null);
    this.limit=new RepairLimit();this.recovered=0;this.attempts=0;this.keyPending=0;this.releasedAt=0;
    this.repairs={multiGap:0,tooWide:0,rateLimited:0,noRepair:0,cacheMiss:0,timedOut:0,keyQueued:0};
    this.generation++;this.partial=null;this.ready=false;
    this.pending=0;this.pendingBytes=0;this.queue=Promise.resolve();
    this.payloadBytes=0;this.expired=0;
    this.discarded=0;
    this.drops={incomplete:0,full:0,gap:0,waiting:0,invalid:0};
  }
  discard(reason,request=true){
    this.drops[reason]++;this.discarded++;
    if(request)this.needKey();
  }
  miss(reason,request=true){
    // This callback runs on the verification queue. The ordered channel
    // may already be assembling a newer frame, including our recovery IDR.
    this.ready=false;this.discard(reason,request);
  }
  // Ordered, expiring SCTP messages. A missing fragment invalidates its
  // frame. One partial frame, bounded parallel verification, ordered output.
  push(packet){
    if(!(packet instanceof ArrayBuffer)||packet.byteLength<=prefix||packet.byteLength>prefix+fragment)return;
    const h=new DataView(packet),seq=h.getUint32(0),pos=h.getUint32(4),size=h.getUint32(8);
    if(!seq||size>max||size<=header+sigSize||pos>=size||
        packet.byteLength!==prefix+Math.min(fragment,size-pos))return;
    // Count the incoming payload before assembly and verification.
    this.payloadBytes+=packet.byteLength-prefix;
    if(pos===0){
      if(seq<=this.seq)return;
      if(h.getUint32(prefix)!==seq||h.getUint8(prefix+4)>1)return;
      // A newer delta cannot complete the unfinished frame. Request a
      // refresh now, without waiting for that delta to finish verification.
      if(this.partial&&seq>this.partial.seq){
        this.discard('incomplete',!h.getUint8(prefix+4));
      }
      this.partial={seq,frame:new Uint8Array(size),start:performance.now(),at:0};
    }
    const part=this.partial;
    if(!part||part.seq!==seq||size!==part.frame.length||pos<part.at)return;
    // Ordered delivery means skipped bytes cannot arrive later. Duplicates
    // behind the cursor are harmless and must not cause a request.
    const assembledAt=performance.now();
    if(pos>part.at||assembledAt-part.start>550){
      if(pos===part.at)this.expired++;
      this.partial=null;this.discard('incomplete');return;
    }
    // Start the second hop before decoding. Only the signed origin channel
    // may have outgoing children and all recipients verify independently.
    this.forward(packet);
    part.frame.set(new Uint8Array(packet,prefix),pos);part.at+=packet.byteLength-prefix;
    if(part.at!==size)return;
    this.partial=null;
    this.complete(part.frame,seq,assembledAt);
  }
  // RTP has already reassembled the frame and performed packet repair.
  // It must still pass exactly the same signature and sequence checks.
  whole(frame){
    if(!(frame instanceof Uint8Array)||frame.length<=header+sigSize||frame.length>max||frame[4]>1)return;
    const seq=new DataView(frame.buffer,frame.byteOffset).getUint32(0);
    if(seq<=this.seq)return;
    this.payloadBytes+=frame.length;
    if(this.retry?.add(seq,frame))return;
    this.complete(frame,seq,performance.now(),true);
  }
  reply(packet){
    if(!this.retry||!(packet instanceof ArrayBuffer)||packet.byteLength<8||
        packet.byteLength>(this.repairPair?pairSize:retrySize)+4)return;
    const view=new DataView(packet);
    const seq=view.getUint32(4);
    if(view.getUint32(0)!==0)return;
    if(packet.byteLength===8){
      if(seq===this.retry.seq){this.repairs.cacheMiss++;this.retry.finish(null);}
      return;
    }
    if(packet.byteLength<=4+header+sigSize||view.getUint8(8)!==0)return;
    if(this.retry.add(seq,new Uint8Array(packet,4)))this.payloadBytes+=packet.byteLength-4;
  }
  request(seq,count){
    const dc=this.repair;
    if(count>1)this.repairs.multiGap++;
    if(this.keyPending>=seq+count){this.repairs.keyQueued++;return null;}
    if(dc?.readyState!=='open'||dc.bufferedAmount){this.repairs.noRepair++;return null;}
    if(count>(this.repairPair?2:1)){this.repairs.tooWide++;return null;}
    if(!this.limit.take(performance.now(),count,this.repairPair)){this.repairs.rateLimited++;return null;}
    this.attempts+=count;
    return new Promise(resolve=>{
      const frames=new Array(count).fill(null);
      const finish=result=>{clearTimeout(timer);this.retry=null;resolve(result);};
      const timer=setTimeout(()=>{this.repairs.timedOut++;finish(null);},65);
      this.retry={seq,finish,add:(n,frame)=>{
        if(n<seq||n>=seq+count)return false;
        frames[n-seq]??=frame;
        if(frames.every(Boolean))finish(frames);
        return true;
      }};
      const packet=new DataView(new ArrayBuffer(4*count));
      for(let i=0;i<count;i++)packet.setUint32(4*i,seq+i);
      try{dc.send(packet.buffer);}catch{this.repairs.noRepair++;finish(null);}
    });
  }
  verify(frame){
    return crypto.subtle.verify(signature,this.publicKey,frame.subarray(-sigSize),frame.subarray(0,-sigSize)).catch(()=>false);
  }
  accept(frame,seq,assembledAt,rtp){
    const view=new DataView(frame.buffer,frame.byteOffset,frame.byteLength);
    this.seq=seq;
    this.forwardFrame?.(frame,seq,rtp);
    this.ready=this.deliver(frame.subarray(header,-sigSize),{
      key:frame[4]===1,codec:codecs[view.getUint8(5)],width:view.getUint16(6),height:view.getUint16(8),ts:view.getFloat64(12)
    },seq,Math.max(assembledAt,this.releasedAt));
  }
  complete(frame,seq,assembledAt,rtp=false){
    const size=frame.byteLength;
    // After losing a reference, don't spend verification slots on deltas
    // that cannot be decoded. A pending IDR may still restore the chain.
    const key=frame[4]===1;
    if(!key&&!this.ready&&!this.pending){this.discard('waiting');return;}
    // Allow a short batch of small frames within the original byte ceiling.
    // Reserve one additional slot and one frame's worth of bytes for an IDR.
    // Every delivered frame still passes ordered signature verification.
    if(this.pending>=(key?17:16)||this.pendingBytes+size>(key?9:8)*max){
      this.discard('full');return;
    }
    const version=this.generation;
    if(key){
      this.keyPending=seq;
      if(this.retry){this.repairs.keyQueued++;this.retry.finish(null);}
    }
    const checked=this.verify(frame);
    this.pending++;this.pendingBytes+=size;
    this.queue=this.queue.then(async()=>{
      if(this.generation!==version||seq<=this.seq)return;
      if(!key&&!this.ready){this.miss('waiting',this.keyPending<seq);return;}
      const valid=await checked;
      if(this.generation!==version)return;
      if(!valid){this.miss('invalid');return;}
      // One deadline for both pictures. Verify the entire set before
      // forwarding or decoding either of them. An IDR supersedes the wait.
      if(!key&&rtp&&seq>this.seq+1){
        const missing=await this.request(this.seq+1,seq-this.seq-1);
        if(this.generation!==version)return;
        if(missing){
          const ok=await Promise.all(missing.map(f=>this.verify(f)));
          if(this.generation!==version)return;
          if(!ok.every(Boolean)){this.miss('invalid');return;}
          this.releasedAt=performance.now();
          for(const part of missing){
            this.accept(part,this.seq+1,this.releasedAt,true);
            if(!this.ready){this.miss('waiting');return;}
            this.recovered++;
          }
        }
      }
      if(!key&&seq!==this.seq+1){this.miss('gap',this.keyPending<seq);return;}
      this.accept(frame,seq,assembledAt,rtp);
    }).catch(()=>{if(this.generation===version)this.miss('invalid');}).finally(()=>{
      if(this.generation===version){this.pending--;this.pendingBytes-=size;}
    });
  }
}
window.FrameRelayWire={identity,importKey,sign,split,pack,Budget,channel,send,Reader,RepairCache};
})();
