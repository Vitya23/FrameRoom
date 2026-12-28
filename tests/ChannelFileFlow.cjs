'use strict';
// The actual channel protocol runs on both sides. Only the picker, file and
// authenticated link are synthetic. No real files, credentials or sockets.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app/lumo/channel-files.js'),'utf8');
const build=Function('window','toast','setTimeout','clearTimeout',source+'\nreturn createChannelFiles;');
const part=12288,range=24*part,GiB=1024**3;
const id=i=>i.toString(16).padStart(32,'0'),author=id(1),guest=id(2),host=id(3),other=id(4);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Recreate any packet independently, including its absolute sequence number.
// This detects swaps, skipped bytes and duplicated data across range boundaries.
function fill(buf,offset){
 const n=offset/part;
 buf.fill((n*31+17)&255);
 if(buf.length>=4)buf.writeUInt32LE(n);
 return buf;
}
function fixture(size,relay=false){
 let serial=10;
 const members=new Set([author,guest,host]),queue=[],timers=new Map();
 const stats={opens:0,reads:0,bytes:0,writes:0,closes:0,aborts:0,requests:0,parts:0,forwarded:0};
 const file={name:'Проверка.bin',size,slice(start,end){
  assert.equal(start%range,0);assert.equal(end,Math.min(start+range,size));
  stats.reads++;
  return {async arrayBuffer(){
   const bytes=new ArrayBuffer(end-start);
   for(let pos=start;pos<end;pos+=part)fill(Buffer.from(bytes,pos-start,Math.min(part,end-pos)),pos);
   return bytes;
  }};
 }};
 const room={messages:[]},controls={};
 const sink={
  async write(bytes){
   await controls.beforeWrite?.();
   const count=Math.min(part,size-stats.bytes);
   assert.equal(bytes.length,count);
   assert(fill(Buffer.allocUnsafe(count),stats.bytes).equals(bytes),'Received different bytes');
   stats.bytes+=count;stats.writes++;
  },
  async close(){assert.equal(stats.bytes,size);stats.closes++;},
  async abort(){stats.aborts++;}
 };
 const create=build({FrameAndroid:{async channelDownload(name,n){
  stats.opens++;assert.equal(name,file.name);assert.equal(n,size);
  await controls.choose?.();return sink;
 }}},()=>{},(fn,ms)=>{timers.set(fn,ms);return fn;},fn=>timers.delete(fn));
 const peers=new Map();
 for(const me of [author,guest,...relay?[host]:[]]){
  peers.set(me,create({
   self:()=>me,uid:x=>x,valid:x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x),
   nonce:()=>id(serial++),safeName:s=>s,channel:k=>k==='voice'?room:null,writable:()=>true,
   members:()=>[...members],owner:()=>relay?host:author,friend:x=>!relay||x===host,
   address:k=>k,lookup:a=>a,renderSoon(){},
   emit(to,p){
    assert.equal(p.op,'channelFile');assert(peers.has(to));
    if(p.kind==='get'&&me===guest){
     assert.equal(p.offset,stats.bytes,'Next range requested before previous range was written');
     stats.requests++;
    }
    if(p.kind==='part'){
     assert(p.data.length<=4*part/3);
     if(me===author)stats.parts++;else stats.forwarded++;
    }
    queue.push({from:me,to,p});assert(queue.length<=24,'Unbounded transfer queue');
    return true;
   }
  }));
 }
 const tx=peers.get(author),rx=peers.get(guest);
 const m={id:id(5),user:author,offer:tx.describe(file),targets:[guest]};
 assert(m.offer);room.messages.push(m);tx.share(m,file);
 async function next(){
  const {from,to,p}=queue.shift();await peers.get(to).receive(from,p);
 }
 async function drain(){
  do{
   while(queue.length)await next();
   await flush();
  }while(queue.length);
 }
 function expire(){
  for(const [fn,ms] of [...timers])if(ms===45000){timers.delete(fn);fn();}
 }
 function done(){
  for(const peer of peers.values()){assert(!peer.busy());peer.destroy();}
  assert.equal(timers.size,0);
 }
 return {tx,rx,m,file,members,stats,controls,queue,next,drain,expire,done,start:()=>rx.download('voice',m)};
}
async function transfer(size,relay){
 const f=fixture(size,relay);
 assert.equal(f.queue.length,0);assert.equal(f.stats.opens,0);assert.equal(f.stats.reads,0);
 await f.start();await f.drain();
 const packets=Math.ceil(size/part),ranges=Math.ceil(size/range);
 assert.deepEqual(f.stats,{opens:1,reads:ranges,bytes:size,writes:packets,closes:1,aborts:0,
  requests:ranges,parts:packets,forwarded:relay?packets:0});
 assert.equal(f.rx.status(f.m),'Сохранён');f.done();
 console.log('PASS',size,'bytes,',ranges,'ranges,',packets,'verified parts',relay?'via owner':'direct');
}
async function checks(){
 const f=fixture(part+1),{tx,rx,m,file,controls,stats,queue}=f;
 assert.equal(tx.limit,8*GiB);
 assert(tx.describe({...file,size:8*GiB}));
 for(const size of [0,-1,1.5,8*GiB+1,NaN,Infinity,'1'])assert.equal(tx.describe({...file,size}),null);
 assert(!tx.validOffer({...m.offer,data:'unexpected'}));
 assert(!tx.validOffer({...m.offer,name:'bad\u202ename.jpg'}));
 const get={op:'channelFile',kind:'get',id:m.id,tag:id(6),author,to:guest,source:m.offer.source,a:'voice',offset:0};
 const first={...get,kind:'part',data:'A'.repeat(part*4/3)};
 rx.receive(author,first);
 assert.equal(stats.opens,0);assert.equal(stats.writes,0);assert(!rx.busy());
 // A new member is not in the original audience. A former member lost live access.
 f.members.add(other);await tx.receive(other,{...get,to:other});
 f.members.delete(guest);await tx.receive(guest,get);await f.start();f.members.add(guest);
 await tx.receive(other,get);
 for(const patch of [{offset:part},{offset:-range},{source:id(9)},{a:'elsewhere'}])await tx.receive(guest,{...get,...patch});
 assert.equal(stats.reads,0);assert.equal(stats.opens,0);assert.equal(queue.length,0);
 let reject;
 controls.choose=()=>new Promise((_,no)=>{reject=no;});
 const choosing=f.start();await flush();
 assert.equal(queue.length,0);assert.equal(stats.reads,0);
 reject(Object.assign(Error('Picker cancelled'),{name:'AbortError'}));await choosing;
 assert(!rx.busy());assert.equal(queue.length,0);
 delete controls.choose;
 await f.start();await f.next();
 const stale=queue[0].p;rx.cancel(m);await f.drain();
 assert.equal(stats.aborts,1);assert.equal(stats.writes,0);
 await f.start();await f.next();
 rx.receive(author,stale);rx.receive(other,queue[0].p);
 rx.receive(author,queue[1].p);await flush();assert.equal(stats.writes,0);
 await f.next();await flush();assert.equal(stats.writes,1);
 f.members.delete(guest);await f.drain();
 assert.equal(stats.writes,1);assert.equal(stats.closes,0);
 f.expire();assert.equal(stats.aborts,2);f.done();
 console.log('PASS consent, size limit, membership, cancellation, stale and out-of-order packets');

 const stalled=fixture(range+1);
 let release;
 stalled.controls.beforeWrite=()=>new Promise(resolve=>{release=resolve;});
 await stalled.start();await stalled.drain();
 assert.equal(stalled.stats.requests,1);assert.equal(stalled.stats.parts,24);
 assert.equal(stalled.stats.writes,0);
 delete stalled.controls.beforeWrite;release();await stalled.drain();
 assert.equal(stalled.stats.requests,2);assert.equal(stalled.stats.closes,1);stalled.done();
 const lost=fixture(part+1);
 await lost.start();await lost.next();await lost.next();await flush();
 assert.equal(lost.stats.bytes,part);
 lost.expire();await lost.drain();
 assert.equal(lost.stats.aborts,1);assert.equal(lost.stats.closes,0);lost.done();
 console.log('PASS bounded writes, disconnect timeout and late data ignored');
 await transfer(range+1,true);
 await transfer(GiB+1,false);
}
checks().catch(e=>{console.error(e);process.exitCode=1;});
