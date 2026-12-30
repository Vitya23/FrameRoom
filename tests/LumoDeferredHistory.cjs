'use strict';
// Run with node tests/LumoDeferredHistory.cjs. No browser, network, profile or disk writes.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto,createHash,randomBytes}=require('node:crypto');
const {setImmediate:turn}=require('node:timers/promises');
const source=name=>fs.readFileSync(path.join(__dirname,'../app/lumo',name+'.js'),'utf8');
const exitHook=source('session').split('\n').find(line=>/window\.FrameLumoPrepareExit\s*=(?!=)/.test(line));
assert(exitHook,'The desktop session must install its exit hook');
const code=new vm.Script([source('attachments'),source('profile-cloud'),source('push'),exitHook,'backgroundDelivery'].join('\n'));
const hex=n=>randomBytes(n).toString('hex'),peer=hex(16),binding=hex(16),grant=hex(32);
const digest=s=>createHash('sha256').update(s).digest('hex');
const route={binding,grant,grantHash:digest(grant),key:hex(32),target:hex(32),endpoint:'https://relay.invalid',media:1};
const minute=60000,delay=15*minute,epoch=1800000000000;
const bytes=Buffer.from('synthetic attachment');
const file={name:'sample.bin',size:bytes.length,type:'application/octet-stream'};

// History starts uploads independently of its timer callback. Let actual WebCrypto
// work and its continuations finish before advancing to the next virtual instant.
function clock(){
 let now=epoch,serial=0;
 const timers=new Map(),pending=new Set(),subtle={};
 for(const name of ['digest','importKey','encrypt']){
  subtle[name]=(...args)=>{
   const task=webcrypto.subtle[name](...args);
   pending.add(task);
   return task.finally(()=>pending.delete(task));
  };
 }
 async function settle(){
  do{await Promise.all(pending);await turn();}while(pending.size);
 }
 async function advance(ms){
  const end=now+ms;
  await settle();
  for(let count=0;;count++){
   const next=[...timers.values()].sort((a,b)=>a.at-b.at)[0];
   if(!next||next.at>end)break;
   assert(count<1000,'Unexpected timer loop');
   now=next.at;timers.delete(next.id);
   await next.fn();await settle();
  }
  now=end;
 }
 return {advance,now:()=>now,reset:()=>timers.clear(),globals:{
  Date:class extends Date{static now(){return now;}},
  crypto:{subtle,getRandomValues:v=>webcrypto.getRandomValues(v)},
  setTimeout(fn,ms=0){const id=++serial;timers.set(id,{id,fn,at:now+ms});return id;},
  clearTimeout:id=>timers.delete(id)
 }};
}

async function pageTest(bytesForFile=bytes){
 const time=clock(),catalog=new Map(),calls=[],notices=[],self=hex(16);
 let stored,delivery,win,failPart=false,partnerReady=false;
 const chatStore={
  nonce:()=>hex(16),images:[],file:async()=>new Blob([bytesForFile]),
  // Same read/write boundary as private-delivery-v1. Never share queue objects between pages.
  pushData:async data=>{if(data===undefined)return stored?.slice();stored=Buffer.from(data);},
  accountHistory:{
   source:(p,id)=>p===peer&&catalog.get(id),queuedFile:()=>false,
   row(p,id,media){
    const m=catalog.get(id);
    return {peer:p,id,at:m.at,text:m.text,mine:true,notify:false,unread:false,media,
     sent:true,delivered:false,read:false};
   }
  }
 };
 async function request(q){
  if(q.op==='desktopPull')return {ok:true,items:[]};
  calls.push({...q,time:time.now()-epoch});
  if(q.op==='mediaStart')return {ok:true,state:partnerReady?'ready':'pending',level:0};
  if(q.op==='mediaPut'){
   if(failPart){failPart=false;return {ok:false,error:'timeout',retryable:true};}
   return {ok:true,state:'ready'};
  }
  if(q.op==='send')return {ok:true,state:'pending'};
  return {ok:false,error:'unexpected'};
 }
 async function reload(){
  delivery?.destroy();time.reset();
  win={FramePush:{endpoint:route.endpoint,request}};
  delivery=code.runInNewContext({...time.globals,window:win,document:{hidden:false},chatStore,$:()=>null,dialog:{},
   TextEncoder,TextDecoder,btoa,atob,Uint8Array,meshOnly:false,signal:new AbortController().signal,
   SELF:0,people:[{uid:self},{uid:peer}],friends:[1],byUid:new Map([[peer,1]]),
   api:{state:()=>({}),account:{binding:()=>binding,changed(){},online:()=>false}},
   listen(){},chatOnline(){},toast:s=>notices.push(s)});
  await delivery.init();
 }
 await reload();
 await delivery.history.setRoute(route);
 async function add(isFile){
  const id=hex(16);
  catalog.set(id,{id,at:time.now(),text:isFile?'':'text',file:isFile?{...file,size:bytesForFile.length}:undefined});
  await delivery.history.changed(peer,id,isFile);
  return id;
 }
 async function shared(){
  const id=await add(true);
  const ticket=await delivery.media.prepare(peer,id,bytesForFile,time.now());
  assert(ticket);
  await delivery.media.confirm(peer,{msg:id,id:ticket.id,reader:hex(32)});
  return {id,upload:ticket.id,announce:(ref=ticket.id)=>delivery.media.available(peer,id,ref)};
 }
 return {calls,reload,advance:time.advance,add,ops:()=>calls.map(c=>c.op),shared,
  uploaded:()=>{partnerReady=true;},
  exit:()=>win.FrameLumoPrepareExit(),receipt:()=>delivery.history.receipt(),
  loseFirstPart:()=>{failPart=true;},queue:()=>JSON.parse(stored).history.queue,
  done(){assert.deepEqual(notices,[]);assert.deepEqual(this.queue(),[]);delivery.destroy();}};
}

async function row(packet){
 const {id,kind,until,body}=packet,raw=Buffer.from(body,'base64url');
 const additionalData=Buffer.from(['fr1',kind,id,route.grantHash,until].join(':'));
 const key=await webcrypto.subtle.importKey('raw',Buffer.from(route.key,'hex'),'AES-GCM',false,['decrypt']);
 const data=await webcrypto.subtle.decrypt({name:'AES-GCM',iv:raw.subarray(0,12),additionalData},key,raw.subarray(12));
 const result=JSON.parse(Buffer.from(data));
 assert.equal(result.op,'history-v1');assert.equal(result.rows.length,1);
 return result.rows[0];
}

async function run(){
 const p=await pageTest(),attachment=await p.add(true);
 await p.advance(5000);
 const text=await p.add(false);
 await p.advance(15000);
 assert.deepEqual(p.ops(),['send'],'Text must not wait behind a file');
 assert.equal((await row(p.calls[0])).id,text);
 await p.advance(delay-20001);
 assert.deepEqual(p.ops(),['send'],'No early attachment upload');
 await p.advance(1);
 assert.deepEqual(p.ops(),['send','mediaStart','mediaPut']);
 assert.equal(p.calls[1].time,delay);
 await p.advance(500);
 assert.deepEqual(p.ops(),['send','mediaStart','mediaPut','send']);
 const received=await row(p.calls[3]);
 assert.equal(received.id,attachment);assert.equal(received.media.id,p.calls[1].id);
 assert.equal(received.media.digest,digest(bytes));
 p.done();
 console.log('PASS text bypasses a deferred file, encrypted upload starts at exactly 15 min');

 const r=await pageTest(),original=await r.add(true);
 await r.advance(7*minute);await r.reload();
 assert.equal(r.queue()[0].time,epoch);
 await r.advance(8*minute-1);assert.deepEqual(r.ops(),[]);
 await r.advance(1);assert.equal(r.calls[0]?.time,delay);
 await r.advance(delay);
 assert.deepEqual(r.ops(),['mediaStart','mediaPut','send']);
 assert.equal((await row(r.calls[2])).id,original);
 r.done();
 console.log('PASS new page restores the original deadline and sends once');

 const direct=await pageTest();await direct.add(true);
 await direct.advance(delay-1);
 const ack=direct.receipt();assert.equal(typeof ack,'function');await ack();
 await direct.advance(1);await direct.reload();await direct.advance(delay);
 assert.deepEqual(direct.ops(),[]);direct.done();
 console.log('PASS linked-device receipt cancels upload durably');

 const exit=await pageTest(),id=await exit.add(true);
 await exit.advance(1000);exit.loseFirstPart();
 assert.equal(exit.exit(),false);await exit.advance(0);
 assert.equal(exit.calls[0]?.op,'mediaStart');
 assert.equal(exit.exit(),false,'A failed part cannot mark the queue drained');
 // Poll like DesktopWindow.Request(true), without leaving the page open for
 // an arbitrary amount of time to let the normal upload timer fire.
 let drained=false;
 for(let ms=80;ms<2500&&!drained;ms+=80){
  await exit.advance(80);drained=exit.exit();
 }
 assert.equal(drained,true,'Desktop quit deadline exceeded');
 const parts=exit.calls.filter(c=>c.op==='mediaPut');
 assert.equal(parts.length,2);assert.equal(parts[0].id,parts[1].id);assert.equal(parts[0].body,parts[1].body);
 const sent=exit.calls.filter(c=>c.op==='send');
 assert.equal(sent.length,1);assert.equal((await row(sent[0])).id,id);
 exit.done();
 console.log('PASS desktop exit starts early and retries a lost part before reporting completion');

 // The sender can exchange small envelopes, but cannot upload a 4 KiB file.
 // The partner has already received the same bytes over the direct channel.
 const shared=await pageTest(randomBytes(4096)),job=await shared.shared();
 shared.loseFirstPart();
 await shared.advance(delay+5100);
 assert.deepEqual(shared.ops(),['mediaStart','mediaPut'],'Allow the paired uploader its five-second stagger before retry');
 assert.equal(Buffer.from(shared.calls[1].body,'base64url').length,4096+28);
 await job.announce(hex(16));await shared.advance(100);
 assert.equal(shared.calls.length,2,'Wrong upload ID must not wake the queue');
 shared.uploaded();
 await job.announce();await job.announce();await shared.advance(500);
 assert.deepEqual(shared.ops(),['mediaStart','mediaPut','mediaStart','send']);
 assert.equal(shared.calls[0].id,shared.calls[2].id);
 assert.equal((await row(shared.calls[3])).media.id,job.upload);
 await shared.advance(delay);assert.equal(shared.calls.length,4);
 shared.done();
 console.log('PASS failed 4 KiB part handed to peer, only one failed attempt, verified shared reference and no retry');

 const leaving=await pageTest(randomBytes(4096));
 await leaving.shared();leaving.loseFirstPart();
 await leaving.advance(delay+1000);
 assert.equal(leaving.exit(),false,'A shared upload waiting for a peer is not drained');
 await leaving.advance(1200);
 assert.equal(leaving.exit(),true);
 assert.deepEqual(leaving.ops(),['mediaStart','mediaPut','mediaStart','mediaPut','send']);
 leaving.done();
 console.log('PASS desktop quit during peer wait preserves the original bounded retry');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
