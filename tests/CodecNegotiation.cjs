// Local capability negotiation with synthetic tracks and an in-memory transport.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
if(!global.crypto)global.crypto=require('node:crypto').webcrypto;
if(!global.CustomEvent)global.CustomEvent=class extends Event{
  constructor(name,{detail}){super(name);this.detail=detail;}
};
global.RTCPeerConnection=class{
  createDataChannel(){return {readyState:'open',bufferedAmount:0,sent:[],send(packet){this.sent.push(packet);}};}
  getSenders(){return [];}
  close(){}
};
for(const name of ['room-media','relay-codec','relay-plan','relay-wire','relay-media'])
  require('../app/stream/'+name+'.js');
const W=FrameRelayWire,C=FrameRelayCodec;
C.Sink=class{
  constructor({incompatible}){this.incompatible=incompatible;}
  close(){}
  reset(){}
};
const profile={width:1920,height:1080,kbits:14000,fps:60};
async function room(videoCodec='hevc',limit=Infinity){
  const host=new FrameRelay.Publisher({profile:{...profile,videoCodec},limit});
  host.identity=await W.identity();
  host.capture={getVideoTracks:()=>[{enabled:true}]};
  host.source={start(){},stop(){},keyframe(){},switches:0,useCompatible(){this.switches++;}};
  return host;
}
function member(host,id,upload=0){
  const messages=[];
  const e=host.create(id,'publisher',{upload,send({mesh}){messages.push(mesh);return true;}});
  const reply=mesh=>e.signal({mesh});
  return {e,messages,reply,ready:videoCodec=>reply({op:'ready',videoCodec})};
}
async function receiver(m,support){
  const messages=[];
  const v=new FrameRelay.Viewer('host',{send({mesh}){messages.push(mesh);return true;}},100);
  v.dc={readyState:'open'};
  C.canReceive=support;
  await v.init(m);
  assert.equal(messages[0].op,'ready');
  return {v,messages};
}
const key=(host,name)=>host.encode(new Uint8Array(198),{...profile,
  key:true,ts:1000,codec:C.codecs.find(code=>C.format(code)===name)});

async function run(){
  for(const name of ['hevc','vp9','av1','h264-high']){
    const host=await room(name),first=member(host,'first');
    const {v,messages}=await receiver(first.messages[0],(...args)=>{
      assert.deepEqual(args,[name,1920,1080,60]);return true;
    });
    assert.deepEqual(messages[0],{op:'ready',videoCodec:name});
    first.reply(messages[0]);await Promise.resolve();
    assert.equal(host.source.switches,0);
    key(host,name);await host.queue;
    assert.equal(first.e.dc.sent.length,1);
    const sequence=first.e.dc.sent[0];
    first.reply({op:'incompatible',videoCodec:'other'});
    assert.equal(host.source.switches,0);
    v.change('host');v.sink.incompatible(name);
    assert.deepEqual(messages.at(-1),{op:'incompatible',videoCodec:name});
    first.reply(messages.at(-1));first.reply(messages.at(-1));
    assert.equal(host.source.switches,1);
    const next=member(host,'second');next.ready();await Promise.resolve();
    assert.equal(next.messages[0].videoCodec,undefined);
    key(host,name);key(host,'h264');await host.queue;
    assert.equal(next.e.dc.sent.length,1);
    assert.equal(new Uint8Array(next.e.dc.sent[0])[17],0);
    // A newly added relay edge cannot forward pre-switch fragments.
    const branch={out:true,after:host.compatibleAfter,waitKey:true,dc:new RTCPeerConnection().createDataChannel()};
    v.edges.set('branch',branch);
    v.forward(sequence);v.forward(next.e.dc.sent[0]);
    assert.deepEqual(branch.dc.sent,next.e.dc.sent);
    v.edges.clear();v.drop('host');await host.disconnect();
  }
  {
    const host=await room(),first=member(host,'first',100);
    first.ready('hevc');await Promise.resolve();
    const sign=W.sign;
    let release;
    const blocked=new Promise(resolve=>{release=resolve;});
    W.sign=async(...args)=>{await blocked;return sign(...args);};
    key(host,'hevc');await Promise.resolve();
    const stale=host.queue;
    W.sign=sign;
    const legacy=member(host,'legacy');
    legacy.ready();legacy.ready('hevc');await Promise.resolve();
    assert.equal(host.codecFallback,'viewer');
    assert.equal(host.parents.get('legacy'),'first');
    assert.equal(first.messages.find(m=>m.op==='edge'&&m.out).after,1);
    release();await stale;
    assert.equal(first.e.dc.sent.length,0);
    host.drop('legacy');await Promise.resolve();
    assert.equal(host.codecFallback,'viewer');
    key(host,'h264');await host.queue;
    assert.equal(first.e.dc.sent.length,1);
    await host.disconnect();
  }
  for(const name of ['auto','h264']){
    global.FrameNativePlayer=class{};
    const host=await room(name),a=member(host,'modern');
    delete global.FrameNativePlayer;
    assert.equal(a.messages[0].videoCodec,'h264-high');
    a.ready('h264-high');await Promise.resolve();
    key(host,'h264-high');await host.queue;
    assert.equal(new Uint8Array(a.e.dc.sent[0])[17],9);
    const legacy=member(host,'legacy');
    legacy.ready();await Promise.resolve();
    assert.equal(host.source.switches,1);
    key(host,'h264-high');key(host,'h264');await host.queue;
    assert.equal(legacy.e.dc.sent.length,1);
    assert.equal(new Uint8Array(legacy.e.dc.sent[0])[17],0);
    await host.disconnect();
  }
  for(const name of ['auto','h264','hevc']){
    const host=await room(name),a=member(host,'a');
    let probes=0;
    const {v,messages}=await receiver(a.messages[0],()=>{probes++;throw Error('Unsupported');});
    assert.equal(probes,name==='hevc'?1:0);
    assert.deepEqual(messages[0],{op:'ready'});
    a.reply(messages[0]);await Promise.resolve();
    assert.equal(host.source.switches,probes);
    v.drop('host');await host.disconnect();
  }
  console.log('Common codec, legacy join, decoder fallback, stale signatures and relay fragments OK');
}
run().catch(err=>{console.error(err);process.exit(1);});
