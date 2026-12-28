'use strict';
// Offline checks at the SDK boundary. No sockets, profiles or native bridge.
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {webcrypto,createHash}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const scripts=['call-security.js','mesh-vdo.js'].map(file=>
 new vm.Script(readFileSync(join(__dirname,'../app/stream',file),'utf8'),{filename:file}));
function load(flags,SDK){
 const env=vm.createContext({...flags,VDONinjaSDK:SDK,crypto:webcrypto,TextEncoder,setTimeout,clearTimeout,atob,btoa});
 env.window=env;
 for(const s of scripts)s.runInContext(env);
 return env.FrameMeshVdo;
}
const description=leaf=>({sdp:'m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 '+
 createHash('sha256').update(leaf).digest('hex').match(/../g).join(':')+'\r\n'});
async function exercise(mode){
 let delivered=0,opened=0,signaling=0,attempt,revoked=false,result;
 const sent=[],events={};
 const dc={readyState:'open',bufferedAmount:0,addEventListener:(k,fn)=>events[k]=fn,send:v=>sent.push(v)};
 const pc={
  localDescription:description('mine'),remoteDescription:description(mode==='mirror'?'mine':'peer'),
  sctp:{transport:{state:'connected',getRemoteCertificates:()=>[Buffer.from(mode==='mismatch'?'wrong':'peer')]}},
  getConfiguration:()=>({iceTransportPolicy:mode==='policy'?'all':'relay'}),
  getStats:async()=>new Map([
   ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
   ['pair',{localCandidateId:'local',remoteCandidateId:'remote'}],
   ['local',{candidateType:mode==='host'?'host':'relay'}],['remote',{candidateType:'host'}]]),
  createDataChannel(){return {close(){}};}
 };
 class SDK{
  constructor(options){this.opts=options;this.events={};this.forceTURN=options.forceTURN;
   this.connections=new Map([['test',{viewer:{pc,dataChannel:dc}}]]);attempt=this;}
  addEventListener(name,fn){this.events[name]=fn;}
  async connect(){}
  async view(id){this.stream=id;this.events.dataChannelOpen({detail:{uuid:'test',type:'viewer'}});}
  async disconnect(){this.closed=true;}
  sendData(){signaling++;}
 }
 const vdo=load({frameRoomHybrid:true},SDK);
 const material='fake-invite-generated-in-memory';
 const port=vdo.open({material,relay:true,viewer:true,allowed:()=>!revoked,delay:0,
  ready:info=>{result=info;opened++;},progress:k=>{if(k==='retry')result=k;},receive:()=>delivered++,lost:()=>{}});
 try{
  for(let i=0;!result&&i<100;i++)await wait(10);
  assert.equal(attempt?.opts.forceTURN,true);
  assert(attempt.stream&&!attempt.stream.includes(material)&&!attempt.stream.includes(attempt.opts.password));
  assert.equal(opened,mode==='valid'?1:0);
  const payload='A'.repeat(48);
  if(mode==='valid'){
   assert(result.localRelay&&result.route.includes('TURN'));
   assert(port.send(payload));
   dc.bufferedAmount=100000;
   assert(!port.send(payload));
   assert.equal(signaling,0);
   dc.bufferedAmount=0;
   events.message({data:'bad'});events.message({data:'x'.repeat(1900)});
   events.message({data:sent[0]});assert.equal(delivered,1);
   revoked=true;
   events.message({data:sent[0]});assert.equal(delivered,1);assert(!port.send(payload));
   port.close();revoked=false;
   events.message({data:sent[0]});assert.equal(delivered,1);
   assert(!port.send(payload));
  }else{
   assert.equal(result,'retry');assert(!port.send(payload));assert(!events.message);
  }
  assert.equal(signaling,0);
 }finally{port.close();}
 assert(attempt.closed);
}
(async()=>{
 assert(!load({}));assert(!load({frameRoomHybrid:true,frameRoomMeshOnly:true}));
 for(const mode of ['policy','host','mirror','mismatch','valid'])await exercise(mode);
 console.log('PASS hybrid opt-in, relay checks, DTLS identity, revocation, congestion and channel shutdown');
})().catch(e=>{console.error(e);process.exitCode=1;});
