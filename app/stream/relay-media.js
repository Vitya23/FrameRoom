// Distributed rooms. The original authenticated host connection retains
// admission, control and direct audio. Only signed compressed video can branch.
(()=>{
'use strict';
const W=FrameRelayWire,codec=FrameRelayCodec,plan=FrameRelayPlan;
const R=window.FrameRelayRtp;
const token=()=>crypto.randomUUID();
const optionalCodec=codec.extra;
async function acceptCodec({videoCodec,width,height,fps}){
  // Only probe the host's one requested format after admission. A missing
  // capability or an unresponsive decoder takes the normal H.264 path.
  if(!optionalCodec(videoCodec)||![30,60].includes(fps)||
     ![width,height].every(n=>Number.isInteger(n)&&n>=2&&!(n%2))||
     Math.max(width,height)>2560||Math.min(width,height)>1440)return null;
  let timer;
  try{
    const supported=await Promise.race([
      codec.canReceive(videoCodec,width,height,fps),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1200);})
    ]);
    if(supported===true)return videoCodec;
  }catch{}finally{clearTimeout(timer);}
  return null;
}
const budgetOf=n=>Number.isFinite(n)&&n>0&&n<=500?n:0;
const keyFor=(a,b)=>JSON.stringify([a,b]);
function mediaSignal(data){
  // Only relay a description for a single SCTP association or its ICE.
  const d=data?.description,c=data?.candidate;
  if(d&&['offer','answer'].includes(d.type)&&typeof d.sdp==='string'&&d.sdp.length<48000&&
      /^m=application /m.test(d.sdp)&&d.sdp.match(/^m=/gm)?.length===1){
    return {description:{type:d.type,sdp:d.sdp}};
  }
  if(c&&typeof c.candidate==='string'&&c.candidate.length<2048){
    return {candidate:{candidate:c.candidate,sdpMid:String(c.sdpMid??'0').slice(0,32),sdpMLineIndex:0}};
  }
  return null;
}
function wireControl(entry,handle){
  const original=entry.signal;
  entry.signal=m=>{
    if(entry.closed||!m)return;
    if(!m.mesh)return original(m);
    if(typeof m.mesh.op==='string')handle(m.mesh);
  };
}
function open(dc,receive,end){
  dc.binaryType='arraybuffer';
  dc.onmessage=e=>receive(e.data);
  dc.onclose=end;
  dc.onerror=()=>{}; // a closed reliable transport is handled by onclose
}
class Publisher extends FrameMedia.Publisher {
  constructor({profile,limit=Infinity,directOnly=false}){
    super();
    this.directOnly=directOnly;
    this.distributed=true;this.profile={...profile};this.limit=limit;
    this.budget=new W.Budget(limit,!!R?.supported());
    // Some Windows decoders silently use the CPU for Baseline. Negotiate
    // a real High bitstream, and keep IDs 0/1 for older peers and fallback.
    if(window.FrameNativePlayer&&['h264','auto'].includes(profile.videoCodec))
      this.profile.videoCodec='h264-high';
    this.requestedCodec=optionalCodec(this.profile.videoCodec)?this.profile.videoCodec:null;
    this.codecFallback='';this.compatibleAfter=0;
    this.parents=new Map();this.edges=new Map();this.blocked=new Set();
    this.generation=0;this.sentBytes=0;this.encodedFrames=0;this.queue=Promise.resolve();this.queued=0;
    this.running=false;this.allowed=true;this.bytes=0;this.prev=null;this.history=[];
    this.addEventListener('peerPauseChanged',()=>this.route());
  }
  async publish(stream,options){
    if(!codec.supported()||this.limit<plan.required(this.profile.kbits/1000))throw Error('Unsupported profile');
    this.identity=await W.identity();
    if(this.closed)return;
    this.capture=stream;
    this.source=new codec.Source({profile:this.profile,output:(bytes,meta)=>this.encode(bytes,meta),
      error:()=>this.fatal()});
    await super.publish(new MediaStream(stream.getAudioTracks()),options);
  }
  fatal(){
    if(this.closed||this.failed)return;
    this.failed=true;this.gate(false);this.emit('relayError',{});
  }
  gate(allow){
    this.allowed=!!allow;
    const track=this.capture?.getVideoTracks()[0];
    const route=[...this.parents].some(([id,p])=>p===null&&(!this.member(id)?.video||this.member(id).video.ready));
    const run=!this.closed&&!this.failed&&!!this.allowed&&route&&track?.enabled;
    if(!!run===this.running)return;
    this.generation++;this.running=!!run;this.queued=0;this.queue=Promise.resolve();
    for(const {publisher:e} of this.connections.values())e.video?.reset();
    this.waitKey=false;this.prev=null;this.encodedRate=null;
    this.history.length=0;this.lowPoint=null;this.inputFps=null;
    if(!run)this.source?.stop();
    else try{this.source.start(track);}catch{this.fatal();}
  }
  async replaceTrack(old,next){
    if(old.kind!=='video')return super.replaceTrack(old,next);
    const prior=this.allowed;
    this.gate(false);this.capture.removeTrack(old);this.capture.addTrack(next);
    this.gate(prior);
  }
  useCompatible(){
    if(!this.requestedCodec||this.codecFallback||this.closed)return;
    this.codecFallback='viewer';
    // One shared stream for the rest of the broadcast. Invalidate pending
    // signatures before the legacy viewer can be added to a direct route.
    this.compatibleAfter=this.encodedFrames;
    for(const {publisher:e} of this.connections.values())e.video?.reset();
    this.generation++;this.queued=0;this.queue=Promise.resolve();
    this.waitKey=true;
    try{this.source.useCompatible();}catch{this.fatal();}
  }
  encode(data,meta){
    if(!this.running)return;
    const format=codec.format(meta.codec),extended=optionalCodec(format);
    if(extended&&(this.codecFallback||format!==this.requestedCodec))return;
    const seq=++this.encodedFrames,version=this.generation;
    this.lastMeta=meta;this.bytes+=data.length;
    // A dropped prediction invalidates its followers. Do not spend upload
    // on them. Allow a single recovery frame through a full signing queue.
    if(this.waitKey&&!meta.key)return;
    if(this.queued>=(meta.key?4:3)){
      this.waitKey=true;this.source.keyframe();return;
    }
    this.waitKey=false;
    this.queued++;
    const current=()=>!this.closed&&version===this.generation&&this.running;
    this.queue=this.queue.then(async()=>{
      if(!current())return;
      const frame=await W.sign(this.identity.privateKey,seq,data,meta);
      let packets;
      if(!current()||!this.capture.getVideoTracks()[0]?.enabled)return;
      for(const [id,parent] of this.parents){
        if(parent!==null)continue;
        const entry=this.member(id);
        if(!entry||entry.paused||entry.closed)continue;
        if(extended&&entry.videoCodec!==format)continue;
        if(entry.video){
          const sent=entry.video.push(frame,this.budget);
          this.sentBytes+=sent;entry.sentBytes+=sent;
          continue;
        }
        packets??=W.split(frame);
        for(const packet of packets){
          const sent=W.send(entry,packet,this.budget,this.profile.kbits,()=>this.source.keyframe());
          if(!sent)break;
          this.sentBytes+=sent;entry.sentBytes+=sent;
        }
      }
    }).catch(()=>{if(current())this.fatal();}).finally(()=>{if(current())this.queued--;});
  }
  member(id){return this.connections.get(id)?.publisher;}
  message(id,mesh){this.member(id)?.send({mesh});}
  async admit(id,transport,upload=0){
    await super.admit(id,{...transport,upload:this.directOnly?0:budgetOf(upload)});
  }
  create(id,role,transport){
    const e=super.create(id,role,transport);
    e.canRtp=!!R?.supported();
    e.upload=transport.upload;e.sentBytes=0;e.waitKey=true;
    const dc=e.dc=W.channel(e.pc);
    const ready=()=>{
      if(e.ready||!e.receiving||dc.readyState!=='open'||e.closed)return;
      e.ready=true;clearTimeout(e.readyTimer);this.route();
    };
    dc.onopen=ready;
    open(dc,packet=>{
      const link=e.video;
      if(!link?.repair||!link.ready||link.closed||link.waitKey||e.waiting||!link.active())return;
      const sent=link.repair.resend(dc,packet,this.budget);
      this.sentBytes+=sent;e.sentBytes+=sent;
    },()=>{if(!e.closed)this.drop(id,'lost');});
    e.readyTimer=setTimeout(()=>{if(!e.closed&&!e.ready)this.drop(id,'lost');},24000);
    const request=this.codecFallback?null:this.requestedCodec;
    wireControl(e,m=>{
      if(m.op==='ready'){
        if(e.receiving)return;
        e.canRtp=e.canRtp&&m.rtp===1;
        e.canRepair=e.canRtp&&m.repair===1;
        e.videoCodec=request&&m.videoCodec===request?request:null;
        e.receiving=true;ready();return;
      }
      if(e.ready)this.control(id,e,m);
    });
    const {kbits,width,height,fps}=this.profile;
    this.message(id,{op:'init',key:this.identity.publicKey,kbits,
      ...(e.canRtp?{rtp:1}:{}),
      ...(request?{videoCodec:request,width,height,fps}:{})});
    return e;
  }
  startVideo(id,e){
    const tag=e.tag=token();
    this.message(id,{op:'direct',rtp:1,token:tag,...(e.canRepair?{repair:1}:{})});
    const current=()=>!this.closed&&!e.closed&&e.tag===tag&&this.parents.get(id)===null;
    try{
      e.video=new R.Link({out:true,kbits:this.profile.kbits,transport:e.transport,
        active:()=>current()&&this.running&&!e.paused&&this.capture.getVideoTracks()[0]?.enabled,
        send:data=>{if(!current())return false;this.message(id,{op:'video',token:tag,data});return true;},
        needKey:()=>this.source.keyframe(),onReady:()=>{if(current()){
          this.gate(this.allowed);this.source.keyframe();
        }},
        onFail:()=>{if(current())this.fallback(id,e);}});
      if(e.canRepair)e.video.repair=new W.RepairCache();
    }catch{this.fallback(id,e);}
  }
  fallback(id,e){
    e.video?.close();e.video=null;e.tag=null;e.canRtp=false;e.waitKey=true;
    this.source.onDemandKeys=false;
    this.message(id,{op:'direct'});this.gate(this.allowed);this.source.keyframe();
  }
  control(id,e,m){
    if(m.op==='video'||m.op==='fallback'){
      if(e.video&&e.tag===m.token){
        if(m.op==='fallback')this.fallback(id,e);
        else e.video.signal(m.data);
      }
      return;
    }
    if(m.op==='incompatible'){
      if(e.videoCodec&&m.videoCodec===e.videoCodec&&!e.paused&&!e.waiting&&this.parents.has(id))
        this.useCompatible();
      return;
    }
    if(m.op==='key'){if(!e.paused)this.source.keyframe();return;}
    if(m.op==='decline'){
      if(e.upload){e.upload=0;this.route();}
      return;
    }
    if(m.op==='report'){
      if(!Number.isFinite(m.mbps)||m.mbps<0||m.mbps>200||!Number.isFinite(m.fps)||m.fps<0||m.fps>240)return;
      const prev=e.report,now=performance.now();
      if(prev&&now-prev.at<500)return;
      e.report={mbps:m.mbps,fps:m.fps,at:now,frames:this.encodedFrames};
      const parent=this.parents.get(id);
      // The SCTP association can stay open after its video has stalled.
      // Do not interpret a static source or the host's pause as a loss.
      if(!m.fps&&this.running&&prev&&this.encodedFrames-prev.frames>=3&&e.video?.ready){
        if(++e.stalls>=3)this.fallback(id,e);
        else this.source.keyframe();
      }else if(!m.fps&&this.running&&parent&&prev&&this.encodedFrames-prev.frames>=3){
        if(++e.stalls>=3){
          this.blocked.add(keyFor(parent,id));this.route();
        }else this.source.keyframe();
      }else e.stalls=0;
      return;
    }
    const edge=this.edges.get(m.token);
    if(!edge||(edge.from!==id&&edge.to!==id))return;
    if(m.op==='failed'){
      this.blocked.add(keyFor(edge.from,edge.to));this.route();
    }else if(m.op==='ice'&&edge.count++<256){
      const data=edge.rtp?R.signal(m.data):mediaSignal(m.data);
      if(data)this.message(edge.from===id?edge.to:edge.from,{op:'ice',token:m.token,data});
    }
  }
  route(){
    if(this.closed||this.scheduled)return;
    this.scheduled=true;
    queueMicrotask(()=>{
      this.scheduled=false;
      if(!this.closed)this.replan();
    });
  }
  replan(){
    const members=[];
    for(const [id,{publisher:e}] of this.connections){
      if(e.ready&&!e.paused)members.push({id,upload:e.upload});
    }
    const {parents,deferred}=plan.plan(members,this.profile.kbits/1000,this.limit,this.parents,this.blocked);
    if(this.requestedCodec&&!this.codecFallback){
      for(const id of parents.keys()){
        if(this.member(id)?.videoCodec!==this.requestedCodec){this.useCompatible();break;}
      }
    }
    const old=this.parents;this.parents=parents;
    for(const [edgeId,{from,to}] of this.edges){
      if(parents.get(to)===from)continue;
      this.edges.delete(edgeId);
      for(const id of [from,to])this.message(id,{op:'cut',token:edgeId});
    }
    for(const [id,parent] of old){
      if(parent===null&&parents.get(id)!==null){
        const e=this.member(id);
        if(e){e.video?.close();e.video=null;e.tag=null;}
        this.message(id,{op:'stop'});
      }
    }
    // Configure direct recipients before asking them to help someone else.
    for(const [id,parent] of parents){
      if(parent!==null||old.get(id)===null)continue;
      const member=this.member(id);if(!member)continue;
      member.waitKey=true;member.stalls=0;
      if(member.canRtp)this.startVideo(id,member);
      else this.message(id,{op:'direct'});
    }
    for(const [id,parent] of parents){
      if(parent===null||old.get(id)===parent)continue;
      const member=this.member(id);if(!member)continue;
      member.stalls=0;
      const edgeId=token();
      const rtp=member.canRtp&&this.member(parent)?.canRtp?1:0;
      this.edges.set(edgeId,{from:parent,to:id,count:0,rtp});
      this.message(id,{op:'edge',token:edgeId,out:false,rtp});
      this.message(parent,{op:'edge',token:edgeId,out:true,rtp,
        ...(this.compatibleAfter?{after:this.compatibleAfter}:{})});
    }
    // A simultaneous join or short pause by a volunteer should not eject
    // others. Give them a bounded time to get a free slot, with audio gated.
    const pending=new Set(deferred);
    for(const [id,{publisher:e}] of this.connections){
      if(!e.ready)continue;
      const waiting=pending.has(id);
      if(waiting===!!e.waiting)continue;
      this.setWaiting(id,waiting);this.message(id,{op:'capacity',waiting});
      clearTimeout(e.capacityTimer);
      if(waiting)e.capacityTimer=setTimeout(()=>{
        if(!e.closed&&e.waiting)this.drop(id,'capacity');
      },18000);
    }
    this.source.onDemandKeys=[...parents.keys()].every(id=>this.member(id)?.canRtp);
    this.gate(this.allowed);
    if(this.running&&!this.source.onDemandKeys)this.source.keyframe();
    this.emit('routesChanged',{});
  }
  drop(id,reason){
    const e=this.member(id);
    if(!e)return;
    clearTimeout(e.readyTimer);clearTimeout(e.capacityTimer);
    e.video?.close();
    for(const key of this.blocked)if(JSON.parse(key).includes(id))this.blocked.delete(key);
    super.drop(id,reason);
    this.route();
  }
  async disconnect(){
    this.gate(false);this.edges.clear();this.parents.clear();this.identity=null;
    await super.disconnect();
  }
  stats(){
    const now=performance.now(),last=this.prev;
    const input=this.source?.inputFrames??0;
    this.prev={now,frames:this.encodedFrames,bytes:this.sentBytes,encoded:this.bytes,input};
    const elapsed=last?(now-last.now)/1000:0;
    this.encodedRate=elapsed>0?(this.bytes-last.encoded)*8/elapsed/1e6:null;
    const fps=elapsed>0?Math.round((this.encodedFrames-last.frames)/elapsed):0;
    if(this.running&&elapsed>0&&elapsed<=2.5){
      this.inputFps=Math.round((input-last.input)/elapsed);
      this.lowPoint=FrameMedia.recentLow(this.history,now,{fps,input:this.inputFps,mbps:this.encodedRate});
    }else{
      this.history.length=0;this.lowPoint=null;this.inputFps=null;
    }
    const rate=elapsed>0?(this.sentBytes-last.bytes)*8/elapsed/1e6:0;
    const roots=[...this.parents.values()].filter(p=>p===null).length;
    return {roots,via:this.parents.size-roots,rate,fps,meta:this.lastMeta};
  }
}

class Viewer extends FrameMedia.Viewer {
  constructor(id,transport,upload=0,directOnly=false,priority60=false){
    super(id,transport);
    this.distributed=true;this.transport=transport;this.host=id;
    this.directOnly=directOnly;
    this.upload=directOnly?0:budgetOf(upload);this.budget=new W.Budget(this.upload,!!R?.supported());
    this.edges=new Map();this.input=null;this.forwardedBytes=0;
    this.frames=0;this.bytes=0;this.last=performance.now();this.keyTime=-Infinity;
    this.rxFrames=0;this.rxBytes=0;this.keyRequests=0;
    this.timing=window.FrameRelayTiming?new FrameRelayTiming():null;
    this.priority60=priority60;
    this.sink=new codec.Sink({priority60,error:()=>this.drop(id,'lost'),needKey:()=>this.keyframe(),
      incompatible:name=>{
        if(!this.videoCodec||name!==this.videoCodec||this.entry.closed||this.entry.paused||!this.input)return;
        this.videoCodec=null;
        this.send({op:'incompatible',videoCodec:name});
      }});
    const entry=this.entry=this.connections.get(id).viewer;
    entry.pc.ontrack=e=>{if(e.track.kind==='audio')this.emit('track',{track:e.track});};
    entry.pc.ondatachannel=({channel:dc})=>{
      if(this.dc||dc.label!=='fr-video-v1'){dc.close();return;}
      this.dc=dc;
      open(dc,p=>{
        if(this.input!=='host'||entry.closed||entry.paused||this.holding)return;
        if(!this.video)this.reader?.push(p);
        else if(this.reader?.repair===dc)this.reader.reply(p);
      },()=>this.drop(id,'lost'));
      dc.onopen=()=>this.ready();
      this.ready();
    };
    wireControl(entry,m=>this.control(m));
    this.signal=entry.signal;
    const pause=this.setPaused;
    this.setPaused=paused=>{
      if(paused===entry.paused||typeof paused!=='boolean')return;
      pause(paused);this.reset();this.armStartup();this.info();
      if(!paused)this.keyframe();
    };
    this.reportTimer=setInterval(()=>this.report(),1600);
    queueMicrotask(()=>{if(!entry.closed)this.emit('track',{track:this.sink.track});});
  }
  send(mesh){if(!this.entry.closed)this.entry.send({mesh});}
  ready(){
    if(this.readySent||!this.reader||this.dc?.readyState!=='open')return;
    this.readySent=true;this.send({op:'ready',...(this.canRtp?{rtp:1,repair:1}:{}),...(this.videoCodec?{videoCodec:this.videoCodec}:{})});
  }
  report(){
    if(!this.readySent||this.entry.paused)return;
    const now=performance.now(),dt=(now-this.last)/1000;
    if(dt>0){
      this.send({op:'report',mbps:this.bytes*8/dt/1e6,fps:this.frames/dt});
    }
    this.last=now;this.frames=this.bytes=0;
  }
  keyframe(){
    if(this.entry.paused||this.entry.closed||this.holding||this.keyTimer)return;
    const now=performance.now(),wait=360-(now-this.keyTime);
    // Keep one deferred request when the only indication of loss occurs
    // inside the cooldown, even if a static screen sends no further deltas.
    if(wait>0){
      this.keyTimer=setTimeout(()=>{this.keyTimer=null;this.keyframe();},Math.ceil(wait));
      return;
    }
    this.keyTime=now;this.keyRequests++;this.send({op:'key'});
  }
  cancelKey(){
    clearTimeout(this.keyTimer);this.keyTimer=null;
  }
  reset(){
    for(const link of this.edges.values())link.video?.reset();
    this.cancelKey();this.reader?.reset();this.timing?.reset();this.sink.reset();
    this.last=performance.now();this.frames=this.bytes=0;
  }
  videoCounters(){
    return {generation:this.reader?.generation,frames:this.rxFrames,bytes:this.rxBytes,
      attempts:this.reader?.attempts??0,recovered:this.reader?.recovered??0,
      transport:(this.input==='host'?this.video:this.edges.get(this.input)?.video)?'RTP':'SCTP',
      payloadBytes:this.reader?.payloadBytes??0,expired:this.reader?.expired??0,
      discarded:this.reader?.discarded??0,...this.reader?.drops,decoded:this.sink.decoded,overloads:this.sink.overloads,
      requests:this.keyRequests};
  }
  change(input,request=true){
    this.video?.close();this.video=null;this.tag=null;
    if(this.reader)this.reader.repair=null;
    clearTimeout(this.startup);this.input=input;this.reset();this.info();
    if(input==='host'){if(request)this.keyframe();this.armStartup();}
  }
  set held(value){
    if(!!value===!!this.holding)return;
    this.holding=!!value;this.reset();
    if(!this.holding)this.keyframe();
    this.armStartup();
  }
  armStartup(){
    clearTimeout(this.startup);
    if(!this.input||this.entry.paused||this.holding||this.entry.closed)return;
    this.startup=setTimeout(()=>{
      if(this.input==='host')this.drop(this.host,'lost');
      else if(this.input)this.failed(this.input);
    },14000);
  }
  info(){
    const n=[...this.edges.values()].filter(e=>e.out&&(e.video?.ready||e.dc?.readyState==='open')).length;
    this.emit('route',{direct:this.input==='host',receiving:!!this.input,children:n,help:this.upload});
  }
  stopHelping(){
    if(!this.upload)return;
    this.upload=0;
    for(const [id,edge] of this.edges)if(edge.out)this.cut(id);
    this.send({op:'decline'});this.info();
  }
  forward(packet){
    if(!this.upload||this.input!=='host'||this.entry.paused||this.holding||this.entry.closed)return;
    for(const link of this.edges.values()){
      if(!link.out||link.video)continue;
      // A relay can still be receiving old fragments on its ordered input
      // when a new viewer joins. Each fragment starts with its frame number.
      if(link.after&&new DataView(packet).getUint32(0)<=link.after)continue;
      this.forwardedBytes+=W.send(link,packet,this.budget,this.kbits,()=>this.keyframe());
    }
  }
  forwardFrame(frame,seq,rtp){
    if(!this.upload||this.input!=='host'||this.entry.paused||this.holding||this.entry.closed)return;
    let packets;
    for(const link of this.edges.values()){
      if(!link.out||seq<=link.after)continue;
      if(link.video)this.forwardedBytes+=link.video.push(frame,this.budget);
      else if(rtp){
        packets??=W.split(frame);
        for(const packet of packets)this.forwardedBytes+=W.send(link,packet,this.budget,this.kbits,()=>this.keyframe());
      }
    }
  }
  async init(m){
    if(this.initialized||![2700,4300,6800,14000,22000].includes(m.kbits))throw Error('Invalid stream');
    this.initialized=true;this.kbits=m.kbits;
    this.canRtp=m.rtp===1&&!!R?.supported();
    const key=await W.importKey(m.key);
    if(!this.entry.closed&&optionalCodec(m.videoCodec))this.videoCodec=await acceptCodec(m);
    if(this.entry.closed)return;
    this.reader=new W.Reader(key,(data,meta,seq,assembledAt)=>{
      if(this.entry.closed||this.entry.paused||this.holding||!this.input)return false;
      this.timing?.frame(seq,meta.ts,assembledAt,meta.codec,meta.width,meta.height);
      this.rxFrames++;this.rxBytes+=data.length;
      if(!this.sink.push(data,meta))return false;
      if(meta.key)this.cancelKey();
      this.frames++;this.bytes+=data.length;
      clearTimeout(this.startup);
      return true;
    },()=>this.keyframe(),packet=>this.forward(packet),(...args)=>this.forwardFrame(...args));
    this.ready();
  }
  control(m){
    if(m.op==='init'){this.init(m).catch(()=>this.drop(this.host,'lost'));return;}
    if(!this.readySent)return;
    if(m.op==='capacity'){this.waiting=!!m.waiting;this.emit('waiting',{waiting:this.waiting});return;}
    if(m.op==='direct'){
      const rtp=this.canRtp&&m.rtp===1&&typeof m.token==='string'&&/^[0-9a-f-]{36}$/.test(m.token);
      this.change('host',!rtp);
      if(rtp){
        const tag=this.tag=m.token;
        const live=()=>!this.entry.closed&&this.input==='host'&&this.tag===tag;
        const fallback=()=>{if(live())this.send({op:'fallback',token:tag});};
        try{
          this.video=new R.Link({transport:this.transport,out:false,kbits:this.kbits,
            send:data=>{if(!live())return false;this.send({op:'video',token:tag,data});return true;},
            onFail:fallback,onReady:()=>{if(live())this.armStartup();},
            receive:frame=>{if(live()&&!this.entry.paused&&!this.holding)this.reader?.whole(frame);}});
          if(m.repair===1)this.reader.repair=this.dc;
        }catch{fallback();}
      }
      return;
    }
    if(m.op==='video'){if(this.tag===m.token)this.video?.signal(m.data);return;}
    if(m.op==='stop'){if(this.input==='host')this.change(null);return;}
    const id=m.token;
    if(typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))return;
    if(m.op==='cut'){this.cut(id);return;}
    if(m.op==='ice'){
      const edge=this.edges.get(id);
      if(edge?.video){edge.video.signal(m.data);return;}
      const data=mediaSignal(m.data);
      if(data)this.edges.get(id)?.entry.signal(data);
      return;
    }
    if(this.directOnly||m.op!=='edge'||this.edges.has(id)||typeof m.out!=='boolean')return;
    const slots=Math.floor(this.upload/plan.required(this.kbits/1000)+1e-9);
    if(m.out?(!slots||this.edges.size>=slots||this.input!=='host'||this.entry.paused):!!this.input){
      this.send({op:'failed',token:id});return;
    }
    const after=m.out&&Number.isInteger(m.after)&&m.after>0&&m.after<=0xffffffff?m.after:0;
    if(m.rtp===1&&this.canRtp){
      const link={out:m.out,after};
      this.edges.set(id,link);
      if(!link.out)this.change(id);
      const current=()=>this.edges.get(id)===link&&!this.entry.closed;
      try{
        link.video=new R.Link({transport:this.transport,out:link.out,kbits:this.kbits,
          active:()=>current()&&this.upload&&this.input==='host'&&!this.entry.paused&&!this.holding,
          send:data=>{if(!current())return false;this.send({op:'ice',token:id,data});return true;},
          onReady:()=>{if(current()){if(!link.out)this.armStartup();else this.keyframe();this.info();}},
          onFail:()=>this.failed(id),needKey:()=>this.keyframe(),
          receive:frame=>{if(current()&&this.input===id&&!this.entry.paused&&!this.holding)this.reader?.whole(frame);}});
      }catch{this.failed(id);}
    }else this.attach(id,m.out,after).catch(()=>this.failed(id));
  }
  async attach(id,out,after){
    const link={out,endpoint:new FrameMedia.Endpoint(),waitKey:true,after};
    this.edges.set(id,link);
    if(!out)this.change(id);
    const transport={configuration:this.transport.configuration,relay:this.transport.relay,
      send:data=>{
        if(this.edges.get(id)!==link)return false;
        this.send({op:'ice',token:id,data});return true;
      }};
    link.endpoint.addEventListener('peerDisconnected',()=>this.failed(id));
    const entry=link.entry=link.endpoint.create(id,out?'publisher':'viewer',transport);
    const attachDC=dc=>{
      if(dc.label!=='fr-video-v1'||link.dc||this.edges.get(id)!==link){dc.close();return;}
      link.dc=dc;
      open(dc,packet=>{
        if(!link.out&&this.input===id&&!this.entry.closed&&!this.entry.paused&&!this.holding)this.reader?.push(packet);
      },()=>this.failed(id));
      const start=()=>{
        if(this.edges.get(id)!==link)return;
        clearTimeout(link.timer);if(!out)this.armStartup();this.keyframe();this.info();
      };
      dc.onopen=start;
      if(dc.readyState==='open')start();
    };
    link.timer=setTimeout(()=>this.failed(id),8500);
    if(out){
      attachDC(W.channel(entry.pc));
      await entry.pc.setLocalDescription(await entry.pc.createOffer());
      if(!entry.closed)entry.describe();
    }else{
      entry.pc.ondatachannel=({channel})=>attachDC(channel);
    }
  }
  failed(id){
    if(!this.edges.has(id))return;
    this.cut(id);this.send({op:'failed',token:id});
  }
  cut(id){
    const link=this.edges.get(id);if(!link)return;
    this.edges.delete(id);clearTimeout(link.timer);
    link.video?.close();link.endpoint?.disconnect();
    if(this.input===id)this.change(null);else this.info();
  }
  drop(id,reason){
    if(!this.connections.has(id))return;
    this.cancelKey();clearInterval(this.reportTimer);clearTimeout(this.startup);
    this.video?.close();this.video=null;
    for(const key of this.edges.keys())this.cut(key);
    this.reader?.reset();this.sink?.close();
    super.drop(id,reason);
  }
}
window.FrameRelay={Publisher,Viewer,supported:()=>codec.supported()&&!!crypto.subtle&&typeof crypto.randomUUID==='function'};
})();
