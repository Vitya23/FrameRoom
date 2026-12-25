// A room never publishes a shared video ID. Signalling travels only over the
// already authenticated profile channel. Each admission gets a new DTLS session.
(()=>{
'use strict';
class Endpoint extends EventTarget {
  constructor(){
    super();this.connections=new Map();this.closed=false;
  }
  emit(name,detail){this.dispatchEvent(new CustomEvent(name,{detail}));}
  create(id,role,transport){
    if(this.closed||this.connections.has(id))throw new Error('Closed or duplicate session');
    const pc=new RTCPeerConnection(transport.configuration);
    const entry={pc,transport,remote:false,ice:[],pending:[],sent:false};
    this.connections.set(id,{[role]:entry});
    const signal=payload=>{if(!this.closed&&!entry.closed&&!transport.send(payload))this.drop(id,'lost');};
    entry.describe=()=>{
      signal({description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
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
        await pc.setRemoteDescription({type,sdp});
        entry.remote=true;
        if(role==='viewer'){
          await pc.setLocalDescription(await pc.createAnswer());
          entry.describe();
        }
        for(const candidate of entry.ice)await pc.addIceCandidate(candidate);
        entry.ice=[];
      }else if(m.candidate && typeof m.candidate.candidate==='string'){
        if(entry.remote)await pc.addIceCandidate(m.candidate);
        else if(entry.ice.length<128)entry.ice.push(m.candidate);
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
const jobs=new WeakMap(),applied=new WeakMap();
const fixed='maintain-framerate-and-resolution';
function matchesVideo(sender,profile,auto){
  const pref=applied.get(sender);
  if(!pref||pref.auto!==auto)return false;
  const actual=sender.getParameters(),enc=actual.encodings?.[0];
  return !!enc&&(!pref.choice||actual.degradationPreference===pref.choice)&&
    enc.maxFramerate===profile.maxFramerate&&enc.maxBitrate===profile.maxBitrate&&
    Math.abs((enc.scaleResolutionDownBy??1)-profile.scaleResolutionDownBy)<.00001;
}
function setVideo(sender,profile,auto){
  const run=async()=>{
    if(!sender.track||sender.track.readyState!=='live')return;
    const hint=auto?'motion':'detail';
    if(sender.track.contentHint!==hint)sender.track.contentHint=hint;
    const prior=applied.get(sender);
    if(matchesVideo(sender,profile,auto))return prior.choice;
    let choices=auto?['maintain-framerate',null]:[fixed,'maintain-resolution',null];
    if(prior&&prior.auto===auto&&choices.includes(prior.choice))choices=choices.slice(choices.indexOf(prior.choice));
    for(const choice of choices){
      const params=sender.getParameters();
      if(!params.encodings?.length)return;
      if(choice)params.degradationPreference=choice;
      Object.assign(params.encodings[0],profile);
      try{
        await sender.setParameters(params);
      }catch(e){
        if(!choice||!['TypeError','NotSupportedError','InvalidModificationError','OperationError'].includes(e.name))throw e;
        continue;
      }
      if(choice&&sender.getParameters().degradationPreference!==choice)continue;
      applied.set(sender,{auto,choice});return choice;
    }
  };
  const next=(jobs.get(sender)||Promise.resolve()).then(run,run);
  jobs.set(sender,next);return next;
}
class Publisher extends Endpoint {
  async connect(){}
  async publish(stream,{media,adaptive=true}){this.stream=stream;this.media=media;this.adaptive=adaptive;}
  async admit(id,transport){
    const entry=this.create(id,'publisher',transport),pc=entry.pc;
    for(const track of this.stream.getTracks()){
      const {sender}=pc.addTransceiver(track,{direction:'sendonly',streams:[this.stream],
        sendEncodings:[{...this.media[track.kind]}]});
      if(track.kind==='video')await setVideo(sender,this.media.video,this.adaptive).catch(()=>{});
      if(entry.closed)return;
    }
    await pc.setLocalDescription(await pc.createOffer());
    if(!entry.closed)entry.describe();
  }
  async replaceTrack(prev,next){
    this.stream.removeTrack(prev);this.stream.addTrack(next);
    await Promise.all([...this.connections.values()].map(({publisher:p})=>
      Promise.all(p.pc.getSenders().filter(s=>s.track===prev).map(s=>s.replaceTrack(next)
          .catch(e=>{if(!p.closed)throw e;})))));
  }
  async updatePublisherMedia({media,adaptive=this.adaptive}){
    this.media=media;this.adaptive=adaptive;
    const work=[];
    for(const {publisher} of this.connections.values())for(const sender of publisher.pc.getSenders()){
      if(!sender.track)continue;
      if(sender.track.kind==='video'){work.push(setVideo(sender,media.video,adaptive));continue;}
      const params=sender.getParameters();
      if(!params.encodings?.length)continue;
      Object.assign(params.encodings[0],media[sender.track.kind]);
      work.push(sender.setParameters(params));
    }
    await Promise.all(work);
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
  constructor(id,transport){
    super();
    this.relay=transport.relay;
    const entry=this.create(id,'viewer',transport);
    entry.pc.ontrack=e=>this.emit('track',{track:e.track});
    this.signal=entry.signal;
  }
}
window.FrameMedia={Publisher,Viewer,setVideo,matchesVideo,fixed};
})();
