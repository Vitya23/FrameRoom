// Offline publisher/receiver control. No GUI, media device, user data or RTC network.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
if(!global.CustomEvent)global.CustomEvent=class extends Event {
  constructor(name,{detail}){super(name);this.detail=detail;}
};
global.RTCPeerConnection=class {close(){}};
for(const file of ['room-media','relay-codec','relay-plan','quality','relay-wire','relay-rtp','relay-media'])
  require('../app/stream/'+file+'.js');
FrameRelayCodec.Sink=class {reset(){}close(){}};
const W=FrameRelayWire;
const manual=(height=1080,fps=60,kbits=14000)=>({mode:'manual',width:height*16/9,height,
  fps,kbits,constant:true,priority60:fps===60,videoCodec:'auto'});
const preset=name=>({...FrameQuality.choose(name),adaptiveQuality:true,videoCodec:'auto'});
async function initialRate(){
  // Exercise the real transceiver options and hot update on the same sender.
  global.MediaStreamTrackGenerator=class {writable={getWriter:()=>({})};};
  global.RTCRtpSender={getCapabilities:()=>({codecs:[]})};
  const link=Object.assign(Object.create(FrameRelayRtp.Link.prototype),{
    directOnly:true,out:true,ready:true,kbits:4300,pipe(){},entry:{describe(){}}
  });
  let initial,applied;
  const sender={getParameters:()=>structuredClone(initial),setParameters:async params=>{applied=params;}};
  await link.offer({
    addTransceiver(track,options){
      initial={encodings:options.sendEncodings};
      return {sender,setCodecPreferences(){}};
    },
    async createOffer(){return {};},async setLocalDescription(){}
  });
  assert.equal(initial.encodings[0].maxBitrate,4300*1350);
  assert(await link.setBitrate(22000));
  assert.equal(applied.encodings[0].maxBitrate,22000*1350);
  assert.equal(link.sender,sender);
}
function publisher(identity,directOnly=true){
  const profile={...manual(),videoCodec:'hevc'};
  const p=new FrameRelay.Publisher({profile,directOnly,limit:33});
  p.identity=identity;p.running=true;
  p.source=new FrameRelayCodec.Source({profile:p.profile});
  const track={enabled:true};
  p.capture={getVideoTracks:()=>[track]};
  p.source.start=t=>assert.equal(t,track);
  return p;
}
function add(p,id,liveProfile=true){
  const sent=[],audio=Object.freeze({kind:'audio'});
  const sender={
    rate:p.profile.kbits*1350,
    getParameters(){return {encodings:[{maxBitrate:this.rate,maxFramerate:120,active:true}]};},
    async setParameters({encodings:[enc]}){
      if(this.block)await this.block;
      if(this.fail)throw Error('setParameters failed');
      assert.equal(enc.maxFramerate,120);assert.equal(enc.active,true);
      this.rate=enc.maxBitrate;
    }
  };
  const link=Object.assign(Object.create(FrameRelayRtp.Link.prototype),{
    directOnly:p.directOnly,ready:true,out:true,kbits:p.profile.kbits,queue:[],sender,
    repair:{recent:new Map([[1,'old frame']])}
  });
  const e={pc:{audio},video:link,ready:true,liveProfile,videoCodec:'hevc',paused:false,
    send:({mesh})=>sent.push(mesh)};
  p.connections.set(id,{publisher:e});p.parents.set(id,null);
  return {e,link,sender,sent,audio};
}
async function switching(identity){
  const p=publisher(identity),a=add(p,'A'),b=add(p,'B',false);
  const {source,parents,capture}=p;
  const messages=[];
  const view=new FrameRelay.Viewer('host',{send:({mesh})=>{messages.push(mesh);return true;}},0,true);
  try{
    view.dc={readyState:'open'};
    await view.init({key:identity.publicKey,kbits:14000,profileVersion:1});
    assert.equal(messages.at(-1).profileVersion,1);
    const fixed=manual(1440,60,22000);
    b.e.paused=true;
    assert(!p.canSetProfile(fixed,50));assert(!await p.setProfile(fixed,50));
    assert.equal(p.profileVersion,1);assert.equal(a.sender.rate,14000*1350);
    assert(p.canSetProfile(fixed,52));assert(await p.setProfile(fixed,52));
    assert(b.e.paused);assert.equal(a.sender.rate,22000*1350);
    assert.equal(a.e.video,a.link);assert.equal(a.e.pc.audio,a.audio);
    assert.equal(p.source,source);assert.equal(p.parents,parents);assert.equal(p.capture,capture);
    assert.equal(p.identity,identity);assert.equal(p.source.preferred,'hevc');
    assert.equal(p.profile.videoCodec,'hevc');assert.equal(p.source.profile.kbits,22000);
    assert.equal(a.link.repair.recent.size,0);assert(a.link.waitKey);
    assert.deepEqual(b.sent.at(-1),{op:'target',kbits:22000});
    const previous=a.sent.at(-1);
    view.control(previous);assert.equal(view.kbits,22000);assert(!view.adaptive);
    b.e.paused=false;
    const rates=[['economy',4300,11],['cinema',6800,17],['balanced',14000,33]];
    for(const [id,kbits,limit] of rates){
      assert(await p.setProfile(preset(id),limit));
      assert.equal(p.budget.rate,limit*125000);assert.equal(a.sender.rate,kbits*1350);
      assert(p.automatic&&p.controller);assert.equal(p.currentQuality.kbits,kbits);
      view.control(a.sent.at(-1));assert.equal(view.kbits,kbits);assert(view.adaptive);
    }
    const controller=p.controller,version=p.profileVersion,sourceProfile=p.source.profile;
    const effective=p.currentQuality=FrameQuality.choose('balanced',10);
    a.link.queue.push('unchanged');
    assert(await p.setProfile(preset('balanced'),55));
    assert.equal(p.budget.rate,55*125000);assert.equal(p.profileVersion,version);
    assert.equal(p.currentQuality,effective);assert.equal(p.controller,controller);
    assert.equal(p.source.profile,sourceProfile);assert.deepEqual(a.link.queue,['unchanged']);
    view.control(previous);assert.equal(view.kbits,14000);
    for(const fields of [{maxKbits:22000},{kbits:22000},{adaptive:'1'},{kbits:-1},{profileVersion:NaN}]){
      view.control({...a.sent.at(-1),...fields});assert.equal(view.kbits,14000);
    }
    view.frames=20;view.last-=1000;view.report();
    const row=messages.at(-1);
    assert.equal(row.profileVersion,p.profileVersion);assert.equal(row.op,'report');
    for(const fields of [{profileVersion:1},{fps:Infinity},{mbps:-1}]){
      p.control('A',a.e,{...row,...fields});assert.equal(a.e.report,null);
    }
    p.control('A',a.e,row);assert(a.e.report);
    const stale=p.controller;
    let released;
    a.link.pressure=()=>new Promise(resolve=>{released=resolve;});
    const pending=p.adjustQuality('A',a.e,{generation:p.generation,at:a.e.report.at-1500,frames:0});
    stale.update=()=>assert.fail('late report reached old controller');
    assert(await p.setProfile(manual(720,30,2700),Infinity));
    released({waitMs:160});await pending;
    assert(!p.automatic&&!p.controller);
    view.control(a.sent.at(-1));assert.equal(view.kbits,2700);assert(!view.adaptive);
    p.gate(false);assert(!p.running);
    assert(await p.setProfile(preset('balanced'),33));assert(!p.running&&!p.controller);
    p.gate(true);assert(p.controller&&p.running);
    for(const changes of [{fps:24},{width:20},{kbits:12345},{videoCodec:'av1'},{adaptiveQuality:'yes'}])
      assert(!p.canSetProfile({...fixed,...changes},Infinity));
    for(const limit of [0,-1,NaN,'50'])assert(!p.canSetProfile(fixed,limit));
  }finally{await view.disconnect();}
}
async function races(identity){
  const p=publisher(identity),a=add(p,'A'),b=add(p,'B');
  const old=p.profile,change=manual(720,30,4300);
  b.sender.fail=true;
  assert(!await p.setProfile(change));assert.equal(a.sender.rate,14000*1350);
  b.sender.fail=false;
  let release;
  b.sender.block=new Promise(resolve=>{release=resolve;});
  const pending=p.setProfile(change);
  assert(!await p.setProfile(change));
  add(p,'joined');release();assert(!await pending);
  assert.equal(a.sender.rate,14000*1350);assert.equal(b.sender.rate,14000*1350);
  assert.equal(p.profile,old);assert.equal(a.sent.length,0);
  p.source.setProfile=()=>false;assert(!await p.setProfile(change));
  assert.equal(a.sender.rate,14000*1350);assert.equal(b.sender.rate,14000*1350);
  assert.equal(p.profile,old);assert.equal(p.profileVersion,1);
}
async function signing(identity){
  const p=publisher(identity),a=add(p,'A');
  const sign=W.sign,seen=[];let release;
  const blocked=new Promise(resolve=>{release=resolve;});
  a.link.push=frame=>{seen.push(new DataView(frame.buffer).getUint32(0));return frame.length;};
  const codec=FrameRelayCodec.codecs.find(name=>FrameRelayCodec.format(name)==='hevc');
  const send=(key,ts)=>p.encode(Uint8Array.of(1,2),{key,ts,width:1280,height:720,codec});
  try{
    W.sign=async(...args)=>{await blocked;return sign(...args);};
    send(true,1000);const stale=p.queue;await Promise.resolve();
    assert(await p.setProfile(manual(720,30,4300)));
    W.sign=sign;send(false,2000);send(true,3000);await p.queue;
    release();await stale;assert.deepEqual(seen,[3]);assert.equal(p.queued,0);
  }finally{W.sign=sign;release();}
}
async function distributed(identity){
  const p=publisher(identity,false);
  add(p,'root');add(p,'child');p.parents.set('child','root');
  const edges=p.edges,parents=p.parents;
  assert(!p.canSetProfile(manual(720,30,4300)));assert(!p.canSetProfile(manual(),Infinity));
  assert(!p.canSetProfile(preset('balanced')));
  assert(await p.setProfile(manual(720,30,14000)));
  assert.equal(p.edges,edges);assert.equal(p.parents,parents);
  assert.equal(p.parents.get('child'),'root');
}
(async()=>{
  await initialRate();
  const identity=await W.identity();
  await switching(identity);await races(identity);await signing(identity);await distributed(identity);
  console.log('Live profile OK: limits, direct RTP, feedback, pause, rollback, stale frames and unchanged forwarding tree.');
})().catch(error=>{console.error(error);process.exitCode=1;});
