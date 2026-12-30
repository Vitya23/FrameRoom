// A room never publishes a shared video ID. Signalling travels only over the
// already authenticated profile channel. Each admission gets a new DTLS session.
(()=>{
'use strict';
const preset=mode=>mode==='games'||mode==='movies';
// Prefer HEVC only if BOTH WebRTC implementations report a smooth,
// power-efficient path at the requested size. A generic WebCodecs decoder
// or the native encoder used by distributed rooms isn't an RTP capability.
async function hardwareHevc(mode,sending){
  if(!preset(mode))return false;
  let timer;
  try{
    const caps=sending?RTCRtpSender:RTCRtpReceiver;
    if(!caps.getCapabilities('video')?.codecs.some(c=>c.mimeType.toLowerCase()==='video/h265'))return false;
    const query={type:'webrtc',video:{contentType:'video/H265',width:2560,height:1440,
      framerate:mode==='games'?60:30,bitrate:mode==='games'?22000000:14000000}};
    const info=await Promise.race([
      navigator.mediaCapabilities[sending?'encodingInfo':'decodingInfo'](query),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(null),450);})
    ]);
    return !!(info?.supported&&info.smooth&&info.powerEfficient);
  }catch{return false;}finally{clearTimeout(timer);}
}
function preferVideo(tx,hevc=false){
  if(tx.receiver.track.kind!=='video'||!tx.setCodecPreferences)return;
  try{
    // Packetized AVC is the first fallback on both ends, including with a
    // legacy host. Keep the whole original list, including RTX and FEC.
    const codecs=RTCRtpReceiver.getCapabilities('video').codecs;
    const avc=c=>c.mimeType.toLowerCase()==='video/h264'&&
      /(?:^|;)\s*packetization-mode=1(?:;|$)/i.test(c.sdpFmtpLine);
    const preferred=c=>hevc&&c.mimeType.toLowerCase()==='video/h265';
    const first=[...codecs.filter(preferred),...codecs.filter(avc)];
    if(first.length)tx.setCodecPreferences([...first,...codecs.filter(c=>!first.includes(c))]);
    return first.some(preferred);
  }catch{} // Browser default when codec ordering isn't supported.
}
const videoHint=(auto,fps,mode)=>mode==='movies'?'detail':auto||fps>30?'motion':'detail';
// An initial estimate for Chromium's pacer, not a permanent minimum.
// Constrain it to this guest's share. Never change audio or repair codecs.
function initialRate(sdp,cap){
  if(!Number.isFinite(cap)||cap<1000000)return sdp;
  const kbps=Math.min(12000,Math.floor(cap/1000));
  return sdp.split(/(?=^m=)/m).map(section=>{
    if(!section.startsWith('m=video '))return section;
    const ids=new Set(Array.from(section.matchAll(/^a=rtpmap:(\d+) H26[45]\/90000\r?$/gmi),m=>m[1]));
    return section.replace(/^a=fmtp:(\d+) [^\r\n]+/gm,(line,id)=>
      ids.has(id)&&!/x-google-start-bitrate/i.test(line)?line+';x-google-start-bitrate='+kbps:line);
  }).join('');
}

function videoProfile({height,fps,kbits,mode},level,share=Infinity){
  if(preset(mode)){
    // First reduce the bitrate cap at full size. At the bottom keep the
    // original cadence. No synthetic/duplicated frames for slow sources.
    const step=Math.max(0,Math.min(4,level));
    const target=Math.min(height,[height,height,1080,900,720][step]);
    const weight=(mode==='games'?[1,.76,.56,.38,.24]:[1,.8,.54,.36,.22])[step];
    // If an explicit upload budget is below the nominal ladder, retain a
    // real first step without multiplying every later cut into that budget.
    const limit=step>0?Math.floor(share*.85):share;
    return {maxBitrate:Math.min(limit,Math.round(kbits*1000*weight)),
      maxFramerate:fps,scaleResolutionDownBy:height/target};
  }
  const high=fps===60;
  const sizes=high?[height,height===1080?900:1080,720,720,540]:[height,1080,720,540];
  const weights=high?[1,.63,.37,.27,.19]:[1,.63,.37,.19];
  const target=Math.min(height,sizes[level]);
  return {maxBitrate:Math.min(share,Math.round(kbits*1000*weights[level])),
    maxFramerate:Math.min(fps,level===sizes.length-1?24:level===3?30:fps),
    scaleResolutionDownBy:height/target};
}

// Compare input and output for the same sender. A stationary document or a
// 24 fps film is not a 60 fps capture falling behind. Some browsers omit
// framesPerSecond exactly when the encoder is down to zero or one frame.
function videoLoad(video,last,source,limit){
  if(!video||!last||video.id!==last.id||video.timestamp<=last.timestamp||
     !(video.framesEncoded>=last.framesEncoded))return null;
  const elapsed=(video.timestamp-last.timestamp)/1000;
  const encoded=(video.framesEncoded-last.framesEncoded)/elapsed;
  const input=source?.framesPerSecond;
  const expected=Math.min(limit,Number.isFinite(input)?input:limit);
  const slow=expected>=12&&encoded<expected*.62;
  const stalled=Number.isFinite(input)&&expected>=15&&encoded<Math.min(12,expected*.4);
  const struggling=expected>=45&&Number.isFinite(input)&&slow;
  return {encoded,slow,stalled,struggling,expected,input};
}

// One decision per publisher statistics sample, per viewer. WebRTC owns
// transport pacing, congestion control, NACK/RTX and decoder recovery.
// The application only changes the maximum rate and the scale, never
// buffers media or forces a minimum bitrate through a congested link.
function adaptVideo({profile,peer:p,video:v,last,load,remote:r,report=[]}){
  const sent=v.packetsSent-last.packetsSent;
  const wait=sent>0&&v.totalPacketSendDelay>=last.totalPacketSendDelay?
    (v.totalPacketSendDelay-last.totalPacketSendDelay)/sent:0;
  const loss=r?.fractionLost||0;
  if(!preset(profile.mode)){
    const pressure=load.stalled||load.struggling||loss>.045||wait>.065||v.qualityLimitationReason==='cpu'||
      (v.qualityLimitationReason==='bandwidth'&&(loss>.01||wait>.022||r?.roundTripTime>.18||load.slow));
    p.bad=pressure?p.bad+1:0;
    p.good=!pressure&&loss<.015&&wait<=.03&&v.qualityLimitationReason!=='bandwidth'?p.good+1:0;
    const high=profile.fps===60;
    const lower=Math.max(p.level+1,load.stalled?(high?3:2):0);
    return p.bad>=2?Math.min(high?4:3,lower):p.good>=9?Math.max(0,p.level-1):p.level;
  }
  // A stable long-distance route isn't a growing network queue. Track a
  // slowly rising baseline on the selected candidate pair, reset on ICE
  // migration, and require corroboration before reacting to an RTT spike.
  const transport=report.find(s=>s.type==='transport'&&s.id===v.transportId);
  const pair=report.find(s=>s.type==='candidate-pair'&&(transport?.selectedCandidatePairId?
    s.id===transport.selectedCandidatePairId:s.nominated&&s.state==='succeeded'));
  const rtt=pair?.currentRoundTripTime??r?.roundTripTime;
  if(!p.feedback||p.feedback.route!==pair?.id){
    p.feedback={route:pair?.id};p.bad=p.good=0;
  }
  const f=p.feedback;
  let swelling=false;
  if(Number.isFinite(rtt)&&rtt>=0){
    f.floor=Math.min(rtt,(f.floor??rtt)+.002);
    swelling=rtt-f.floor>Math.max(.035,f.floor*.5);
  }
  const busy=Number.isFinite(load.input)&&load.expected>=profile.fps*.75;
  const late=busy&&load.encoded<load.expected*(profile.mode==='games' ? .9 : .82);
  const cpu=v.qualityLimitationReason==='cpu';
  const severe=load.stalled||loss>.1||wait>.16;
  const pressure=severe||late||load.struggling||loss>.035||wait>.055||
    (swelling&&(wait>.018||loss>.01))||(busy&&cpu);
  p.bad=pressure?p.bad+1:0;
  p.good=!pressure&&!swelling&&loss<.01&&wait<.025&&!cpu&&
    v.qualityLimitationReason!=='bandwidth'&&busy?p.good+1:0;
  if(severe||p.bad>=2)return Math.min(4,p.level+1);
  return p.good>=8?Math.max(0,p.level-1):p.level;
}

// Keep matching counters from one sample, not unrelated minima. Discard
// suspended tabs and old readings without storing any stream or address.
function recentLow(history,at,sample){
  while(history.length&&(history[0].at<=at-30000||history.length>=60))history.shift();
  if(Number.isFinite(sample.fps))history.push({...sample,at});
  return history.reduce((low,x)=>!low||x.fps<=low.fps?x:low,null);
}

class Endpoint extends EventTarget {
  constructor(){
    super();this.connections=new Map();this.closed=false;
  }
  emit(name,detail){this.dispatchEvent(new CustomEvent(name,{detail}));}
  create(id,role,transport){
    if(this.closed||this.connections.has(id))throw new Error('Closed or duplicate session');
    const pc=new RTCPeerConnection(transport.configuration);
    const entry={pc,transport,remote:false,ice:[],pending:[],sent:false,paused:false};
    this.connections.set(id,{[role]:entry});
    const signal=payload=>{if(!this.closed&&!entry.closed&&!transport.send(payload))this.drop(id,'lost');};
    entry.send=signal;
    entry.describe=()=>{
      const payload={description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}};
      if(entry.hevcMode)payload.hevcMode=entry.hevcMode;
      signal(payload);
      entry.sent=true;
      for(const candidate of entry.pending)signal({candidate});
      entry.pending=[];
    };
    pc.onicecandidate=({candidate})=>{
      if(!candidate || (transport.relay && candidate.type!=='relay'))return;
      if(entry.sent)signal({candidate:candidate.toJSON()});
      else entry.pending.push(candidate.toJSON());
    };
    entry.apply=async m=>{
      if(entry.closed)return;
      if(m.description){
        const {type,sdp}=m.description;
        if(entry.remote||type!==(role==='publisher'?'answer':'offer')||
           typeof sdp!=='string'||sdp.length>48000)throw new Error('Invalid session');
        const adjusted=type==='answer'?initialRate(sdp,entry.startRate):sdp;
        try{await pc.setRemoteDescription({type,sdp:adjusted});}
        catch(error){
          if(entry.closed||sdp===adjusted)throw error;
          await pc.setRemoteDescription({type,sdp});
        }
        entry.remote=true;
        if(role==='viewer'){
          const hevc=await hardwareHevc(m.hevcMode,false);
          if(entry.closed)return;
          for(const tx of pc.getTransceivers())preferVideo(tx,hevc);
          await pc.setLocalDescription(await pc.createAnswer());
          entry.describe();
        }
        for(const candidate of entry.ice)await pc.addIceCandidate(candidate);
        entry.ice=[];
      }else if(m.candidate && typeof m.candidate.candidate==='string'){
        if(entry.remote)await pc.addIceCandidate(m.candidate);
        else if(entry.ice.length<128)entry.ice.push(m.candidate);
      }else if(entry.remote&&typeof m.viewerPaused==='boolean'){
        entry.requestPause?.(m.viewerPaused);
      }
    };
    entry.queue=Promise.resolve();
    entry.signal=m=>{entry.queue=entry.queue.then(()=>entry.apply(m)).catch(()=>{
      if(!entry.closed)this.drop(id,'lost');
    });};
    entry.timer=setTimeout(()=>this.drop(id,'lost'),28000);
    pc.onconnectionstatechange=()=>{
      if(entry.closed)return;
      const state=pc.connectionState;
      if(state==='connected'){
        clearTimeout(entry.timer);
        if(entry.connected)entry.requestPause?.(entry.pauseTarget??entry.paused,true);
        this.emit(entry.connected?'connectionRecovered':'peerConnected',{uuid:id});
        entry.connected=true;
      }else if(state==='failed'||state==='closed')this.drop(id,'lost');
      else if(state==='disconnected'){
        this.emit('connectionRecovering',{uuid:id});
        clearTimeout(entry.timer);
        entry.timer=setTimeout(()=>this.drop(id,'lost'),8500);
      }
    };
    return entry;
  }
  drop(id,reason='left'){
    const group=this.connections.get(id);
    if(!group)return;
    const entry=group.publisher||group.viewer;
    entry.closed=true;
    this.connections.delete(id);
    clearTimeout(entry.timer);
    clearTimeout(entry.pauseTimer);
    entry.pc.onicecandidate=entry.pc.onconnectionstatechange=entry.pc.ontrack=null;
    entry.pc.close();
    if(!this.closed)this.emit('peerDisconnected',{uuid:id,reason});
  }
  async disconnect(){
    this.closed=true;
    for(const id of this.connections.keys())this.drop(id);
  }
}
// Serialize parameter changes per sender so an in-flight automatic reduction
// cannot overwrite a later manual selection. Start each write with a fresh
// transactionId. Some engines only implement the resolution preference.
const jobs=new WeakMap(),applied=new WeakMap(),owners=new WeakMap();
const fixed='maintain-framerate-and-resolution';
function enqueue(sender,run){
  const work=()=>{if(!owners.get(sender)?.closed)return run();};
  const next=(jobs.get(sender)||Promise.resolve()).then(work,work);
  jobs.set(sender,next);return next;
}
// Resolve active when a write actually runs. A queued quality change must
// never undo a viewer's more recent pause, even during a track replacement.
function effective(sender,profile){
  const entry=owners.get(sender);
  return entry?{...profile,active:!entry.waiting&&!(entry.pauseTarget??entry.paused)}:profile;
}
function setEncoding(sender,profile){
  return enqueue(sender,async()=>{
    const params=sender.getParameters(),enc=params.encodings?.[0];
    if(!enc)throw new Error('Missing RTP encoding');
    const target=effective(sender,profile);
    if(Object.keys(target).every(k=>enc[k]===target[k]))return;
    Object.assign(enc,target);
    await sender.setParameters(params);
    if(typeof target.active==='boolean'&&sender.getParameters().encodings?.[0]?.active!==target.active)
      throw new Error('RTP state not applied');
  });
}
function matchesVideo(sender,profile,auto,mode){
  const pref=applied.get(sender);
  if(!pref||pref.auto!==auto||pref.mode!==(preset(mode)?mode:undefined))return false;
  const actual=sender.getParameters(),enc=actual.encodings?.[0];
  return !!enc&&(!pref.choice||actual.degradationPreference===pref.choice)&&
    (profile.active===undefined||enc.active===profile.active)&&
    enc.maxFramerate===profile.maxFramerate&&enc.maxBitrate===profile.maxBitrate&&
    Math.abs((enc.scaleResolutionDownBy??1)-profile.scaleResolutionDownBy)<.00001;
}
function setVideo(sender,profile,auto,mode){
  if(!preset(mode))mode=undefined;
  return enqueue(sender,async()=>{
    if(!sender.track||sender.track.readyState!=='live')return;
    const hint=videoHint(auto,profile.maxFramerate,mode);
    if(sender.track.contentHint!==hint)sender.track.contentHint=hint;
    const prior=applied.get(sender);
    if(matchesVideo(sender,effective(sender,profile),auto,mode))return prior.choice;
    // Don't stack a second resolution controller on top of adaptVideo.
    // In particular, "maintain-framerate" can cut to 720p during probing
    // even on an uncongested 1440p60 connection.
    let choices=auto&&!preset(mode)?['maintain-framerate',null]:[fixed,'maintain-resolution',null];
    if(prior&&prior.auto===auto&&prior.mode===mode&&choices.includes(prior.choice))choices=choices.slice(choices.indexOf(prior.choice));
    for(const choice of choices){
      const params=sender.getParameters();
      if(!params.encodings?.length)return;
      if(choice)params.degradationPreference=choice;
      Object.assign(params.encodings[0],effective(sender,profile));
      try{
        await sender.setParameters(params);
      }catch(e){
        if(!choice||!['TypeError','NotSupportedError','InvalidModificationError','OperationError'].includes(e.name))throw e;
        continue;
      }
      if(choice&&sender.getParameters().degradationPreference!==choice)continue;
      applied.set(sender,{auto,choice,mode});return choice;
    }
  });
}
class Publisher extends Endpoint {
  constructor({profile}={}){
    super();this.rtpMode=profile?.mode;
  }
  async connect(){}
  async publish(stream,{media,adaptive=true,initialVideo,profile}){
    if(profile)this.rtpMode=profile.mode;
    this.stream=stream;this.media=media;this.adaptive=adaptive;this.initialVideo=initialVideo;
  }
  watchPause(id,entry){
    // Coalesce bursts and commit only once both senders agree. The shared
    // source tracks and the host's own pause/mute controls are untouched.
    let writing=false,retries=0,revision=0;
    const schedule=ms=>{
      if(!writing&&!entry.closed&&!entry.pauseTimer)entry.pauseTimer=setTimeout(apply,ms);
    };
    const apply=async()=>{
      entry.pauseTimer=null;
      if(entry.closed)return;
      writing=true;
      const paused=entry.pauseTarget,version=revision;
      const results=await Promise.allSettled(entry.pc.getSenders().map(s=>setEncoding(s,{})));
      writing=false;
      if(entry.closed)return;
      if(version!==revision){schedule(60);return;}
      if(results.some(r=>r.status==='rejected')){
        // Roll back a partial pause. Retry transient resume failures rather
        // than leaving a viewer with a permanently silent or frozen player.
        if(paused){entry.pauseTarget=false;retries=0;}
        else if(++retries>3){this.drop(id,'lost');return;}
        schedule(120*(retries+1));return;
      }
      entry.pauseTarget=undefined;
      if(paused===entry.paused)return;
      entry.paused=paused;
      this.emit('peerPauseChanged',{uuid:id,paused});
    };
    entry.requestPause=(paused,refresh=false)=>{
      if(entry.closed||(!refresh&&paused===(entry.pauseTarget??entry.paused)))return;
      entry.pauseTarget=paused;revision++;retries=0;schedule(60);
    };
  }
  async admit(id,transport){
    const entry=this.create(id,'publisher',transport),pc=entry.pc;
    this.watchPause(id,entry);
    const mode=this.rtpMode,hevc=await hardwareHevc(mode,true);
    if(entry.closed)return;
    const video=this.initialVideo?.()??this.media.video;
    if(mode==='games')entry.startRate=video?.maxBitrate;
    for(const track of this.stream.getTracks()){
      const profile=track.kind==='video'?video:this.media[track.kind];
      const tx=pc.addTransceiver(track,{direction:'sendonly',streams:[this.stream],
        sendEncodings:[{...profile,active:true}]});
      if(track.kind==='video'&&preferVideo(tx,hevc))entry.hevcMode=mode;
      const {sender}=tx;
      owners.set(sender,entry);
      if(track.kind==='video')await setVideo(sender,video,this.adaptive,mode).catch(()=>{});
      if(entry.closed)return;
    }
    await pc.setLocalDescription(await pc.createOffer());
    if(!entry.closed)entry.describe();
  }
  async replaceTrack(prev,next){
    this.stream.removeTrack(prev);this.stream.addTrack(next);
    await Promise.all([...this.connections.values()].map(({publisher:p})=>
      Promise.all(p.pc.getSenders().filter(s=>s.track===prev).map(s=>enqueue(s,()=>s.replaceTrack(next))
          .catch(e=>{if(!p.closed)throw e;})))));
  }
  async updatePublisherMedia({media,adaptive=this.adaptive,profile,videoOnly=false}){
    if(profile)this.rtpMode=profile.mode;
    this.media=media;this.adaptive=adaptive;
    const work=[];
    for(const {publisher} of this.connections.values())for(const sender of publisher.pc.getSenders()){
      if(!sender.track)continue;
      if(sender.track.kind==='video'){work.push(setVideo(sender,media.video,adaptive,this.rtpMode));continue;}
      if(!videoOnly)work.push(setEncoding(sender,media[sender.track.kind]));
    }
    await Promise.all(work);
  }
  setWaiting(id,waiting){
    const entry=this.connections.get(id)?.publisher;
    if(!entry||!!entry.waiting===waiting)return;
    entry.waiting=waiting;
    Promise.all(entry.pc.getSenders().map(s=>setEncoding(s,{}))).catch(()=>{
      if(!entry.closed&&entry.waiting===waiting)this.drop(id,'lost');
    });
  }
  async getStats(){
    const stats={};
    await Promise.all([...this.connections].map(async ([id,{publisher}])=>{
      const report=await publisher.pc.getStats();
      stats[id]=Array.from(report.values(),v=>({...v,connectionType:'publisher'}));
    }));
    return stats;
  }
}
class Viewer extends Endpoint {
  constructor(id,transport,{fast=false}={}){
    super();
    this.relay=transport.relay;
    const entry=this.create(id,'viewer',transport);
    this.setPaused=paused=>{
      if(entry.closed||typeof paused!=='boolean'||paused===entry.paused)return;
      entry.paused=paused;
      entry.send({viewerPaused:paused});
    };
    const tune=receiver=>{
      try{
        if('jitterBufferTarget' in receiver)receiver.jitterBufferTarget=0;
        else if('playoutDelayHint' in receiver)receiver.playoutDelayHint=0;
      }catch{}
    };
    if(fast)this.addEventListener('peerConnected',()=>{
      for(const receiver of entry.pc.getReceivers())tune(receiver);
    });
    entry.pc.ontrack=e=>{
      if(fast)tune(e.receiver);
      this.emit('track',{track:e.track});
    };
    this.signal=entry.signal;
  }
}
window.FrameMedia={Endpoint,Publisher,Viewer,setVideo,matchesVideo,fixed,videoHint,videoLoad,videoProfile,adaptVideo,recentLow};
})();
