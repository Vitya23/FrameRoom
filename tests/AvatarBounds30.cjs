'use strict';
// Test wire bounds before any decoder or persistent write. Integration
// tests separately use actual VP8 frames, WebRTC and encrypted IndexedDB.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context={crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,Uint8Array,DataView,atob,btoa};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/lumo/portrait-hd.js'),'utf8'),context);
const codec=context.portraitCodec30();
function structural(side){
 const bytes=new Uint8Array(64),v=new DataView(bytes.buffer);
 v.setUint32(0,0x52494646);v.setUint32(4,56,true);v.setUint32(8,0x57454250);
 v.setUint32(12,0x56503820);v.setUint32(16,44,true);
 bytes.set([0x9d,1,0x2a],23);v.setUint16(26,side,true);v.setUint16(28,side,true);
 return {bytes,ms:80};
}
async function check(){
 const data=(side,n)=>({side,frames:Array.from({length:n},()=>structural(side))});
 const packed=codec.pack(data(256,32));
 assert.equal(codec.unpack(packed).ms,2560);
 assert.equal(codec.unpack(codec.pack(data(512,30))).side,512);
 assert.throws(()=>codec.pack(data(512,31)));
 assert.throws(()=>codec.pack(data(256,121)));
 assert.throws(()=>codec.pack(data(128,2)));
 assert.throws(()=>codec.unpack(packed.slice(0,-1)));
 assert.throws(()=>codec.unpack(new Uint8Array([...packed,0])));
 assert.throws(()=>codec.unpack(new Uint8Array(codec.limit+1)));
 for(const offset of [0,4,6,8,10,14,18,22,26,30,34,37,40,42]){
  const changed=packed.slice();changed[offset]^=1;
  if(offset===8)changed[9]=0;
  if(offset===8)changed[8]=0;
  assert.throws(()=>codec.unpack(changed),'corrupt offset '+offset);
 }
 const msg={n:0,total:packed.length,hash:await codec.hash(packed),data:Buffer.from(packed).toString('base64')};
 const tx={next:0};
 assert(codec.append(tx,msg));assert.equal(await codec.hash(tx.bytes),msg.hash);
 assert.throws(()=>codec.append(tx,msg));
 for(const item of [{n:1},{total:codec.limit+1},{hash:'x'},{total:-100},{data:msg.data+'='},{data:'blob:payload'}]){
  const next={next:0};
  assert.throws(()=>codec.append(next,{...msg,...item}));
  assert.equal(next.bytes,undefined);
 }
 const first={photo:'test',motion:'clip',ms:800};
 for(const item of [{motion:'other'},{ms:805},{photo:'changed'}])
  assert.notEqual(await codec.version(first),await codec.version({...first,...item}));
 console.log('PASS format, pixel, duration, metadata, truncation, order, digest and allocation checks');
 const records=new Map(),cache=context.portraitCache30({
  current:()=>true,read:async key=>records.get(key),seal:async(k,v)=>[k,v],
  write:async(writes,removed)=>{for(const k of removed)records.delete(k);for(const [k,v] of writes)records.set(k,v);}
 });
 const id=i=>String(i).padStart(32,'0'),large=new Uint8Array(3*1024*1024);
 for(let i=0;i<10;i++)await cache.put(id(i),'one',large,()=>true);
 assert.equal(records.size,9);
 assert.equal(await cache.get(id(0),'one'),undefined);
 assert(await cache.get(id(2),'one'));
 await cache.put(id(10),'one',large,()=>true);
 assert.equal(await cache.get(id(3),'one'),undefined);
 await cache.put(id(2),'new',packed,()=>false);
 assert.equal(await cache.get(id(2),'new'),undefined);
 await cache.drop(r=>r.id!==id(2));
 assert.equal(await cache.get(id(2),'one'),undefined);
 await cache.drop(()=>false);assert.equal(records.size,1);
 for(let i=0;i<55;i++)await cache.put(id(i),'one',packed,()=>true);
 assert.equal(records.size,49);
 console.log('PASS 24 MiB / 48 slot bounds, replacement, cancellation and withdrawal');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
