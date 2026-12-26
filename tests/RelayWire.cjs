// Offline interoperability checks using public WebCrypto APIs and synthetic bytes.
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
global.window={};
if(!global.crypto)global.crypto=webcrypto;
let now=1000;
Object.defineProperty(global,'performance',{value:{now:()=>now},configurable:true});
require('../app/stream/relay-codec.js');
require('../app/stream/relay-wire.js');
const {identity,importKey,pack,Reader,Budget,send}=window.FrameRelayWire;
const data=Uint8Array.from({length:47000},(_,i)=>i%251);
const meta=(seq,key)=>({codec:'vp8',width:1280,height:720,key,ts:seq*33333});
const bytes=packets=>packets.reduce((sum,p)=>sum+p.byteLength,0);
function receiver(publicKey){
  const delivered=[],forwarded=[];
  let requests=0;
  const reader=new Reader(publicKey,(payload,info)=>{
    delivered.push({payload,info});return true;
  },()=>requests++,packet=>forwarded.push(packet));
  const submit=packets=>{for(const p of packets)reader.push(p);return reader.queue;};
  return {reader,submit,delivered,forwarded,requests:()=>requests,
    times:()=>delivered.map(d=>d.info.ts/33333)};
}
async function checkFrames(){
  const host=await identity(),other=await identity();
  const publicKey=await importKey(host.publicKey);
  const ids=window.FrameRelayCodec.codecs;
  assert.deepEqual(ids.slice(0,3),['avc1.42002a','avc1.420033','vp8']);
  const mixed=receiver(publicKey);
  for(const [i,codec] of ids.entries()){
    const message=await pack(host.privateKey,i+1,data,{...meta(i+1,true),codec});
    assert.equal(new Uint8Array(message[0])[17],i);
    await mixed.submit(message);
    assert.equal(mixed.delivered.at(-1).info.codec,codec);
  }
  await assert.rejects(pack(host.privateKey,1,data,{...meta(1,true),codec:'unknown'}));
  const frame=(seq,key=true,origin=host)=>pack(origin.privateKey,seq,data,meta(seq,key));
  const first=await frame(1);
  assert(first.length>2&&first.every(p=>p.byteLength<=16384));
  // Verify the complete access unit independently of the reader. Each SCTP
  // message contains its own 12-byte transport prefix.
  const unit=Buffer.concat(first.map(p=>Buffer.from(p,12)));
  const raw=await webcrypto.subtle.importKey('raw',Uint8Array.from(host.publicKey),
    {name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  assert(await webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},raw,
    unit.subarray(-64),unit.subarray(0,-64)));
  const r=receiver(publicKey);
  await r.submit(first);
  assert.deepEqual(r.delivered,[{payload:data,info:meta(1,true)}]);
  assert.deepEqual(r.forwarded,first);
  // Unmodified forwarding needs no new encoder, signer or private key.
  const child=receiver(publicKey);
  await child.submit(r.forwarded);
  assert.deepEqual(child.delivered,r.delivered);
  await r.submit(first);r.reader.reset();await r.submit(first);
  assert.deepEqual(r.times(),[1]);
  const second=await frame(2,false);
  // A lost delta is detected on the ordered verification queue. By then
  // reassembly may already hold the first fragment of the recovery key.
  const overlap=receiver(publicKey);
  const [thirdDelta,fourthKey,fifthDelta]=await Promise.all([frame(3,false),frame(4),frame(5,false)]);
  await overlap.submit(first);
  const discard=overlap.submit(thirdDelta);
  overlap.reader.push(fourthKey[0]);
  await discard;
  await overlap.submit(fourthKey.slice(1));
  await overlap.submit(fifthDelta);
  assert.deepEqual(overlap.times(),[1,4,5],'a late gap must preserve the next fragmented keyframe');
  const early=receiver(publicKey);
  await early.submit(first);
  early.reader.push(second[0]);early.reader.push(second[1]);early.reader.push(second[1]);
  assert.equal(early.requests(),0,'a duplicate is harmless');
  early.reader.push(second[3]);
  assert.equal(early.requests(),1,'a skipped fragment must request recovery immediately');
  await early.submit(fourthKey);
  early.reader.push(fifthDelta[0]);
  const sixthDelta=await frame(6,false);
  early.reader.push(sixthDelta[0]);
  assert.equal(early.requests(),2,'a missing final fragment must not wait for the next complete delta');
  const seventhKey=await frame(7);
  await early.submit(seventhKey);
  assert.equal(early.requests(),2,'a replacement key does not need another request');
  assert.deepEqual(early.times(),[1,4,7]);
  await r.submit(second);
  assert.deepEqual(r.times(),[1]); // reset needs a fresh keyframe
  await r.submit(await frame(3));
  const fourth=await frame(4,false);
  await r.submit([fourth[0],fourth[1],fourth[1],...fourth.slice(2)]);
  assert.deepEqual(r.times(),[1,3,4]);
  const incomplete=await frame(5,false);
  await r.submit([incomplete[0],...incomplete.slice(2)]);
  const oldRequests=r.requests();
  await r.submit(await frame(6,false));
  assert.deepEqual(r.times(),[1,3,4]);assert(r.requests()>oldRequests);
  await r.submit(await frame(7));
  const expired=await frame(8);
  await r.submit([expired[0]]);now+=600;await r.submit(expired.slice(1));
  assert.equal(r.reader.expired,1,'whole assembly deadline should distinguish slow from missing data');
  assert(r.reader.payloadBytes>r.delivered.reduce((sum,x)=>sum+x.payload.length,0));
  assert.deepEqual(r.times(),[1,3,4,7]);

  const intact=await frame(9),changed=intact.map(p=>p.slice(0));
  new Uint8Array(changed[1])[18]^=1;
  await r.submit([null,'',new ArrayBuffer(12),intact[0].slice(0,-1)]);
  await r.submit(changed);
  assert(r.reader.drops.invalid>0);
  const nextHost=await frame(10,true,other);
  await r.submit(nextHost);
  assert.deepEqual(r.times(),[1,3,4,7]);
  const next=receiver(await importKey(other.publicKey));
  await next.submit(intact);await next.submit(nextHost);
  assert.deepEqual(next.times(),[10]);

  const stale=r.submit(await frame(11));
  r.reader.reset();await stale;
  assert.deepEqual(r.times(),[1,3,4,7]);
  const batch=await Promise.all([12,13,14,15].map(n=>frame(n,n===12)));
  await r.submit([...batch[0],...batch[1],...batch[1],...batch[2],...batch[3]]);
  assert.deepEqual(r.times(),[1,3,4,7,12,13,14,15]);
  assert.equal(r.reader.pending,0);
  const burst=receiver(publicKey);
  const packed=await Promise.all(Array.from({length:11},(_,i)=>frame(i+1,i===0||i===8||i===9)));
  await burst.submit(packed.slice(0,9).flat());
  await burst.submit(await frame(10,false));
  assert.deepEqual(burst.times(),[1,2,3,4,5,6,7,8,9,10]);
  const bounded=receiver(publicKey);
  const many=await Promise.all(Array.from({length:19},(_,i)=>frame(i+1,i===0||i===16||i===17)));
  const full=bounded.submit(many.flat());
  assert.equal(bounded.reader.pending,17);
  assert(bounded.reader.pendingBytes>0);
  await full;
  assert.equal(bounded.reader.pendingBytes,0);
  assert.deepEqual(bounded.times(),Array.from({length:17},(_,i)=>i+1));
  assert.equal(bounded.reader.discarded,2);
  assert.equal(bounded.reader.drops.full,2);
  bounded.reader.reset();
  assert.equal(bounded.reader.discarded,0);
  assert.equal(bounded.reader.drops.full,0);
  const limits=receiver(publicKey);
  await limits.submit(first);
  // Simulate an already full byte budget even with spare frame slots.
  limits.reader.pendingBytes=8*(4*1024*1024+84);
  await limits.submit(second);
  assert.equal(limits.reader.drops.full,1);
  await limits.submit(fourthKey);
  assert.deepEqual(limits.times(),[1,4]);
  const loss=receiver(publicKey);
  await loss.submit(first);
  await loss.submit(await frame(3,false));
  assert.equal(loss.reader.drops.gap,1);
  for(let i=4;i<59;i++){
    await loss.submit(await frame(i,false));
    assert.equal(loss.reader.pending,0);
  }
  assert.equal(loss.reader.drops.waiting,55);
  const restore=await Promise.all([frame(59),frame(60,false),frame(61,false)]);
  await loss.submit(restore.flat());
  assert.deepEqual(loss.times(),[1,59,60,61]);
  assert.equal(loss.reader.pendingBytes,0);
  console.log('WebCrypto, fragmented forwarding, duplicates, loss, reset, ordered recovery and host change OK');
  return host;
}
async function checkBudget(host){
  const raw=new Budget(1);
  assert.equal(raw.take(43750),true);
  assert.equal(raw.take(1),false);
  now+=100;
  assert.equal(raw.take(12500),true);
  assert.equal(raw.take(1),false);
  assert.equal(new Budget(0).take(1),false);
  const fast=new Budget(26,true);
  assert(fast.take(1622505));
  assert(fast.take(48000));
  assert(!fast.take(1622505));
  now+=640;
  assert(fast.take(1622505));
  const key=await pack(host.privateKey,1,new Uint8Array(120000),meta(1,true));
  const delta=await pack(host.privateKey,2,data,meta(2,false));
  const link=()=>({waitKey:true,dc:{readyState:'open',bufferedAmount:0,sent:[],
    send(packet){this.sent.push(packet);}}});
  let requests=0;
  const transmit=(peer,packets,budget,kbits=2700)=>packets.reduce((n,p)=>
    n+send(peer,p,budget,kbits,()=>requests++),0);
  const a=link(),b=link(),shared=new Budget(4);
  assert.equal(transmit(a,key,shared),bytes(key));
  assert.equal(transmit(b,key,shared),0);
  assert.equal(b.dc.sent.length,0); // no partial send when already out of budget
  assert(b.waitKey);
  now+=400;
  assert.equal(transmit(b,delta,shared),0);
  assert.equal(transmit(b,key,shared),bytes(key));
  assert.deepEqual(b.dc.sent,key);
  const unlimited=new Budget(Infinity);
  b.dc.bufferedAmount=bytes(key);
  assert.equal(transmit(b,delta,unlimited),bytes(delta)); // transient keyframe burst
  now+=200;
  b.dc.bufferedAmount=60000;
  assert.equal(transmit(b,delta,unlimited),bytes(delta));
  now+=100;
  const before=requests;
  assert.equal(transmit(b,delta,unlimited),0); // sustained queue pressure
  assert.equal(requests,before+1);
  b.dc.bufferedAmount=0;
  assert.equal(transmit(b,delta,unlimited),0);
  assert.equal(requests,before+1);
  now+=600;
  assert.equal(transmit(b,delta,unlimited),0);
  assert.equal(requests,before+2);
  assert.equal(transmit(b,key,unlimited),bytes(key));
  assert.equal(transmit(b,delta,unlimited),bytes(delta));
  b.dc.readyState='closed';
  assert.equal(transmit(b,key,unlimited),0);

  // A 350 kB keyframe followed by a 14 Mbps scene on a 16 Mbps link.
  // The queue takes longer than the keyframe grace + 65 ms to drain, but
  // already makes progress on each delta. No further keyframe is needed.
  const big=await pack(host.privateKey,1,new Uint8Array(350000),meta(1,true));
  const part=await pack(host.privateKey,2,new Uint8Array(29166),meta(2,false));
  const c=link(),start=requests;
  c.dc.send=function(packet){this.bufferedAmount+=packet.byteLength;};
  assert.equal(transmit(c,big,unlimited,14000),bytes(big));
  for(let i=0;i<55;i++){
    now+=1000/60;
    c.dc.bufferedAmount=Math.max(0,c.dc.bufferedAmount-16000000/8/60);
    assert.equal(transmit(c,part,unlimited,14000),bytes(part),'draining queue at delta '+i);
  }
  assert.equal(requests,start);
  assert(c.dc.bufferedAmount<168000);
  // Oscillation without net progress must not bypass the congestion timer.
  for(let i=0;i<6;i++){
    now+=16;c.dc.bufferedAmount=200000+(i%2)*4000;
    assert.equal(transmit(c,part,unlimited,14000),i<5?bytes(part):0);
  }
  assert(c.waitKey);assert.equal(requests,start+1);
  c.dc.bufferedAmount=0;
  assert.equal(transmit(c,big,unlimited,14000),bytes(big));
  now+=200;c.dc.bufferedAmount=420001;
  assert.equal(transmit(c,part,unlimited,14000),0); // hard ceiling still immediate
  assert(c.waitKey);assert.equal(requests,start+2);
  console.log('Shared budget, draining and stalled queues, hard ceiling and keyframe recovery OK');
}
checkFrames().then(checkBudget).catch(e=>{console.error(e);process.exitCode=1;});
