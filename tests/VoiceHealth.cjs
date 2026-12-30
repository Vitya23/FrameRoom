'use strict';
// No WebRTC, devices or network. Advance the call observer's monotonic clock
// independently from wall time, with synthetic browser statistics.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const [A,B,C,D,S,E]='abcdef'.split('').map(n=>n.repeat(32));
function setup(){
 let at=0,serial=0,current,repairs=0,repeat=0,resumes=0,paths=0;
 const packets=[],timers=new Map();
 const context={TextEncoder,crypto:{subtle:{digest:async(alg,data)=>{
   assert.equal(alg,'SHA-256');return createHash('sha256').update(data).digest();
  }}},
  setTimeout(fn,ms){timers.set(++serial,{fn,at:at+ms});return serial;},clearTimeout(id){timers.delete(id);}};
 context.window=context;
 for(const name of ['call-security','voice-health'])
  vm.runInNewContext(fs.readFileSync(require.resolve('../app/stream/'+name+'.js'),'utf8'),context);
 const step=()=>new Promise(resolve=>setImmediate(resolve));
 async function advance(ms){
  const target=at+ms;
  while(true){
   const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0];
   if(!next||next[1].at>target)break;
   at=next[1].at;timers.delete(next[0]);next[1].fn();await step();await step();
  }
  at=target;await step();await step();
 }
 const make=id=>{
  const p={id,key:'never-export-this-secret',name:'PRIVATE',phase:'active',joined:true,ready:true,diagnostics:true,
   secure:true,permitted:true,track:{readyState:'live'},sender:{track:{}},rx:0,tx:0,loss:0,remote:0.032,route:'host',open:true};
  p.pc={connectionState:'connected',getStats:async()=>{
   if(!p.pause)p.rx+=98;
   if(p.open)p.tx+=100;
   p.loss+=2;
   return new Map([['tr',{type:'transport',selectedCandidatePairId:'pair'}],
    ['pair',{type:'candidate-pair',localCandidateId:'local',remoteCandidateId:'peer',currentRoundTripTime:.022}],
    ['local',{candidateType:'host',address:'192.168.1.34'}],['peer',{candidateType:p.route,address:'192.168.1.35'}],
    ['in',{id:'in',type:'inbound-rtp',kind:'audio',packetsReceived:p.rx,packetsLost:p.loss,jitter:.004}],
    ['out',{id:'out',type:'outbound-rtp',kind:'audio',packetsSent:p.tx}],
    ['remote',{type:'remote-inbound-rtp',kind:'audio',roundTripTime:p.remote}]]);
  }};
  return p;
 };
 const b=make(B),c=make(C);
 const h=context.createFrameVoiceHealth({self:A,clock:()=>at,
  send(id,type,detail){packets.push({id,type,...detail});return true;},
  permitted:p=>p.permitted&&p.secure&&current.peers.get(p.id)===p,canRepair:p=>p.secure&&p.permitted,
  repeat(){repeat++;},repair(){repairs++;return true;},tryLink(){paths++;return true;},mic:p=>p.open,
  resumeSender(){resumes++;return true;},meshStats:()=>({sent:at,received:0,rttMs:at>20000?12:null})});
 current={sid:S,edition:E,channel:true,host:A,peers:new Map([[B,b],[C,c]])};
 h.start(current);
 return {h,b,c,current,make,advance,packets,timers,count:()=>({repairs,repeat,resumes,paths})};
}
async function run(){
 {
  const {h,b,c,current,make,advance,packets,timers,count}=setup();
  await advance(6500);
  assert.equal(packets.length,2);
  const pulse=packets[0];
  assert(pulse.stamp&&pulse.bits.length===3&&pulse.type==='pulse');
  const {id,...wire}=pulse;
  for(const token of [A,B,C,D,S,E,'PRIVATE','192.168.','never-export'])assert(!JSON.stringify(wire).includes(token));
  const message={...wire,bits:'111',rx:1,tx:1};
  for(const bad of [{stamp:C+'0'},{seq:NaN},{bits:'1111111'},{tx:'1'},{rx:7},{bits:'200X'}])h.receive(b,{...message,...bad});
  assert.equal(h.snapshot(S).age,null);
  b.permitted=false;h.receive(b,message);b.permitted=true;
  h.receive(c,message);assert.notEqual(h.snapshot(S).sync,'ok');
  h.receive(b,message);
  const health=h.snapshot(S),peer=health.peers[0];
  assert.equal(health.connected,3);assert.equal(health.sync,'ok');
  assert.deepEqual([peer.route,peer.rtt,peer.jitter,peer.loss,peer.rx,peer.tx],['P2P',32,4,2,'ok','ok']);
  b.route='relay';b.remote=.26;
  await advance(2500);
  assert.equal(h.snapshot(S).peers[0].quality,'poor');assert.equal(h.snapshot(S).peers[0].route,'TURN');
  assert(h.text(S).includes('P2P → TURN'));
  assert.equal(h.snapshot(S).peers[1].route,'P2P','other audio routes do not follow the relay');
  for(const token of [A,B,C,D,S,E,'PRIVATE','192.168.','never-export'])assert(!h.text(S).includes(token));
  assert(!h.manual(E,B));assert(!h.manual(S,D));assert(h.manual(S,B));assert(!h.manual(S,B));
  assert(h.check(S));assert(!h.check(S));
  const bad={...message,seq:4,stamp:D};
  h.receive(b,bad);h.receive(b,bad);assert.equal(count().repeat,1);
  assert.equal(h.snapshot(S).sync,'different');
  await advance(1500);h.receive(b,{...bad,seq:5});assert.equal(count().repeat,1);
  await advance(13000);assert.equal(h.snapshot(S).sync,'unknown');assert(h.snapshot(S).unknown>=1);
  // Equal counts but a different guest cannot confirm the old membership.
  current.peers.delete(C);current.peers.set(D,make(D));
  await advance(12000);
  assert.notEqual(packets.at(-1).stamp,pulse.stamp);
  assert.equal(h.snapshot(S).members,3);assert.equal(h.snapshot(S).age,null);
  const last=packets.at(-1).stamp;
  current.host=B;await advance(12000);assert.notEqual(packets.at(-1).stamp,last);
  await advance(610000);assert(!h.text(S).includes('Начало сеанса'));
  assert(h.snapshot(S).events.length<=128);
  h.stop();assert.equal(timers.size,0);assert(!h.snapshot(S));assert.equal(h.text(S),'');
  console.log('PASS scoped membership, admission-independent comparison, replay limits, loss/RTT/jitter, redaction, TTL and cleanup');
 }
 {
  const {h,b,advance,packets,count}=setup();
  await advance(6500);
  b.rosterOrder=8;b.ackOrder=6;
  const report={...packets[0],seen:6};
  h.receive(b,report);assert.equal(count().repeat,1,'missing updated grant, same set of participants');
  await advance(6000);
  b.ackOrder=8;h.receive(b,{...report,seq:2});
  assert.equal(count().repeat,1,'acknowledged grant is current');
  b.pause=true;
  await advance(3500);h.receive(b,{...report,seq:3,tx:1});
  await advance(14500);h.receive(b,{...report,seq:4,tx:1});await advance(2500);
  assert.equal(count().repairs,0,'stale evidence must not be combined with fresh evidence');
  h.stop();
  console.log('PASS grant receipt replay, independent paths, route history and stale evidence');
 }
 {
  const {h,b,advance,packets,count}=setup();
  await advance(6500);
  const report=packets[0];
  b.muted=true;b.pause=true;
  for(let i=1;i<=4;i++){h.receive(b,{...report,seq:i,tx:1});await advance(5000);}
  assert.equal(count().repairs,0);assert.equal(h.snapshot(S).peers[0].rx,'idle');
  b.muted=false;
  await advance(18000);assert.equal(count().repairs,0,'silence alone cannot trigger a restart');
  for(let i=5;i<=7;i++){h.receive(b,{...report,seq:i,tx:1});await advance(5000);}
  assert.equal(count().repairs,1,'one repair after corroborated one-way loss');
  b.pause=false;await advance(3000);
  assert.equal(h.snapshot(S).peers[0].rx,'ok');
  b.open=false;b.sender.track=null;await advance(10000);assert.equal(count().resumes,0);
  b.open=true;await advance(6500);assert.equal(count().resumes,1);
  b.secure=false;b.phase='connecting';h.changed(b,'lost');
  await advance(23000);assert.equal(count().paths,1);assert.equal(h.snapshot(S).peers[0].quality,'lost');
  assert.equal(h.snapshot(S).members,3);
  b.secure=true;b.phase='active';h.changed(b);assert.equal(h.snapshot(S).restored,1);
  h.stop();
  console.log('PASS no audio repair on mute, silence, DTX or late proof; one-way loss and route recovery are bounded');
 }
 {
  const {h,b,c,advance,packets,timers}=setup();
  let release;
  b.pc.getStats=()=>new Promise(r=>release=r);c.diagnostics=false;b.diagnostics=false;
  await advance(9000);assert.equal(packets.length,0,'no probes to legacy clients');
  h.stop();release(new Map());await advance(3000);
  h.start({peer:{id:B,muted:false},sid:E,secure:true,phase:'active'});
  await advance(6000);const p=h.snapshot(E).peers[0];
  assert.equal(p.route,'Mesh');assert.equal(p.loss,null);assert.equal(p.jitter,null);assert.equal(p.quality,'unknown');
  assert(!p.canRepair);await advance(4500);assert.equal(h.snapshot(E).peers[0].rtt,12);
  assert(!h.snapshot(S));assert.equal(packets.length,0);h.stop();assert.equal(timers.size,0);
  console.log('PASS interrupted stats, unsupported peers, direct Mesh transport and no fictitious metrics');
 }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
