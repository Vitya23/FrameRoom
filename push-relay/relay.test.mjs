// Node 22+. Isolated, deterministic tests. No network, SDK, credentials or devices.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,verify} from 'node:crypto';
import {cleanup,Failure,handle,nextExpiry} from './relay.mjs';
import {google} from './google.mjs';
import {route} from './worker.mjs';

const owner='1'.repeat(64),grant='7'.repeat(64),token='fr-test:sample-token';
const hash=x=>createHash('sha256').update(x).digest('hex');
const target=hash(owner),grantHash=hash(grant),id='b'.repeat(32),body='a'.repeat(128);
const bind={op:'bind',owner,token,grants:[grantHash]};
const send=(kind='message')=>({op:'send',target,grant,id,kind,body,until:Date.now()+(kind==='call'?30000:60000)});
const cancel={op:'cancel',target,grant,id},status={...cancel,op:'status'};
const ack={op:'ack',owner,grantHash,id},check={...ack,op:'check'},pull={op:'pull',owner};
const desktopPut=()=>({op:'desktopPut',owner,grantHash,id,body,until:Date.now()+60000});
const desktopPull={op:'desktopPull',target,grant};
const desktopAck={op:'desktopAck',target,grant,ids:[id]};
const item=m=>({id:m.id,grantHash,kind:m.kind,body:m.body,until:m.until});
const memory=()=>{
  let current=null,version=0;
  const pushes=[];
  const store={
    async read(key){
      if(key!==target)return {target:key,value:null,version:null};
      return {target,value:structuredClone(current),version:current?version:null};
    },
    async write(key,expected,value){
      assert.equal(key,target);
      if((current?version:null)!==expected)return false;
      current=structuredClone(value);version++;return true;
    },
    async due(now){return current&&nextExpiry(current)<=now?[await store.read(target)]:[];}
  };
  const notify=async(token,data,expires)=>{pushes.push({token,data,expires});return true;};
  const call=(m,fn=notify,allowlist)=>handle(m,store,fn,allowlist);
  return {call,store,notify,pushes,snapshot:()=>structuredClone(current)};
};

test('bind, send, check, pull, ack, duplicate, unbind',async()=>{
  const {call,pushes,snapshot}=memory(),m=send();
  await call(bind);await call(bind);
  assert.deepEqual(await call(m),{state:'pending'});
  assert.deepEqual(await call(status),{state:'pending'});
  assert.deepEqual(await call(check),{item:item(m)});
  assert.deepEqual(await call(pull),{items:[item(m)]});
  await call({...m,body:'z'.repeat(124)});
  assert.deepEqual(pushes,[{token,data:{kind:m.kind,id,grantHash,until:String(m.until)},expires:m.until}]);
  assert(!JSON.stringify(snapshot()).includes(grant));
  assert(!JSON.stringify(snapshot()).includes(owner));
  await call(ack);await call(ack);
  assert.deepEqual(await call(status),{state:'ack'});
  assert.deepEqual(await call(m),{state:'ack'});
  assert.equal(pushes.length,1);
  assert.deepEqual(await call(check),{item:null});
  assert.deepEqual(await call(pull),{items:[]});
  assert(!JSON.stringify(snapshot()).includes(body));
  await call({op:'unbind',owner});await call({op:'unbind',owner});
  assert.equal(snapshot(),null);
  await assert.rejects(call(m),/denied/);
});

test('only the owner can enqueue desktop history; a PC can read and commit only its grant',async()=>{
  const {call,store,snapshot,pushes}=memory(),m=desktopPut(),other='2'.repeat(64),otherHash=hash(other);
  const expected={id,grantHash,kind:'message',body,until:m.until};
  await assert.rejects(call(m),/denied/);
  await call({...bind,grants:[grantHash,otherHash]});
  await assert.rejects(call({...m,owner:target}),/denied/);
  await assert.rejects(call({...m,grantHash:hash('3'.repeat(64))}),/denied/);
  await assert.rejects(call({...desktopPull,grant:grantHash}),/denied/);
  await assert.rejects(call({...desktopAck,grant:grantHash}),/denied/);
  for(const msg of [m,desktopPull,desktopAck])await assert.rejects(call(msg,undefined,'0'.repeat(64)),/denied/);
  assert.deepEqual(await call(m),{state:'pending'});
  const version=(await store.read(target)).version;
  assert.deepEqual(await call({...m,body:'k'.repeat(128),until:m.until+800}),{state:'pending'});
  assert.deepEqual(await call(desktopPull),{items:[expected]});
  assert.deepEqual(await call({...desktopPull,grant:other}),{items:[]});
  assert.deepEqual(await call({...desktopAck,grant:other}),{state:'ack'});
  assert.deepEqual(await call(pull),{items:[]});
  assert.deepEqual(await call(check),{item:null});
  await call(ack);await call({...ack,op:'discard'});
  assert.deepEqual(await call(status),{state:'missing'});
  assert.equal((await store.read(target)).version,version);
  assert.deepEqual(await call(desktopPull),{items:[expected]});
  assert(!JSON.stringify(snapshot()).includes(owner));
  assert(!JSON.stringify(snapshot()).includes(grant));
  assert.deepEqual(await call(desktopAck),{state:'ack'});
  assert(!JSON.stringify(snapshot()).includes(body));
  assert.deepEqual(await call(desktopAck),{state:'ack'});
  assert.deepEqual(await call(m),{state:'ack'});
  assert.equal((await store.read(target)).version,version+1);
  assert.deepEqual(await call(desktopPull),{items:[]});
  assert.equal(pushes.length,0);
});

test('identical IDs in two grants and both directions stay independent, including cancellation',async()=>{
  const {call,pushes}=memory(),m=desktopPut(),other='2'.repeat(64),otherHash=hash(other);
  await call({...bind,grants:[grantHash,otherHash]});
  const ring=send('call');
  await call(ring);await call(m);await call({...m,grantHash:otherHash});
  assert.deepEqual(await call(check),{item:item(ring)});
  await call(cancel);
  assert.equal((await call(desktopPull)).items.length,1);
  await call(desktopAck);
  assert.equal((await call(desktopPull)).items.length,0);
  assert.equal((await call({...desktopPull,grant:other})).items.length,1);
  assert.deepEqual(await call(status),{state:'missing'});
  const ordinary={...send(),grant:other};
  await call(ordinary);await call({...ack,grantHash:otherHash});
  assert.equal((await call({...desktopPull,grant:other})).items.length,1);
  assert.deepEqual(pushes.map(x=>x.data.kind),['call','cancel','message']);
});

test('desktop page boundaries, strict request validation, bounded capacity and batched removal',async()=>{
  const {call,store,snapshot,pushes}=memory();
  await call(bind);
  for(const ids of [[],null,id,[id,id],['invalid'],[id,2],Array.from({length:17},(_,n)=>n.toString(16).padStart(32,'0'))])
    await assert.rejects(call({...desktopAck,ids}),/invalid/);
  const m=desktopPut();
  for(const request of [{...m,kind:'message'},{...m,grant},{...desktopPull,owner},{...desktopAck,grantHash},
    {...m,body:'x'.repeat(24577)},{...m,body:'plaintext'},{...m,until:Date.now()+8*86400000}])
    await assert.rejects(call(request),/invalid/);
  await assert.rejects(call({...m,until:Date.now()}),/expired/);
  const large={...m,body:'z'.repeat(24576)};
  await call({...send(),body:large.body});
  for(let i=0;i<36;i++)await call({...large,id:i.toString(16).padStart(32,'0')});
  const first=(await call(desktopPull)).items;
  assert.equal(first.length,16);
  const before=snapshot();
  await assert.rejects(call(large),/full/);
  assert.deepEqual(snapshot(),before);
  const version=(await store.read(target)).version;
  await call({...desktopAck,ids:first.map(e=>e.id)});
  assert.equal((await store.read(target)).version,version+1);
  const second=(await call(desktopPull)).items;
  assert.equal(second.length,16);
  await call({...desktopAck,ids:second.map(e=>e.id)});
  assert.equal((await call(desktopPull)).items.length,4);
  assert.equal((await call(pull)).items.length,1);
  assert.equal(pushes.length,1);
});

test('desktop grant removal and atomic CAS races, with no resurrection after an ACK',async()=>{
  const {call,store,snapshot}=memory(),m=desktopPut();
  await call(bind);await call(m);
  const write=store.write;
  store.write=async(key,version,value)=>{
    store.write=write;
    await call({...m,id:'3'.repeat(32)});
    return write(key,version,value);
  };
  await call(desktopAck);
  assert.equal((await call(desktopPull)).items.length,1);
  assert.equal((await call(m)).state,'ack');
  store.write=async(key,version,value)=>{
    store.write=write;
    await call({...bind,grants:[]});
    return write(key,version,value);
  };
  await assert.rejects(call({...m,id:'5'.repeat(32)}),/denied/);
  assert(!JSON.stringify(snapshot()).includes(body));
  await assert.rejects(call(desktopPull),/denied/);
  await call(bind);
  assert.deepEqual(await call(desktopPull),{items:[]});
  assert.equal((await call(m)).state,'pending');
  await call({op:'unbind',owner});
  assert.equal(snapshot(),null);
});

test('failed desktop commits retain ciphertext and retries recheck the grant',async()=>{
  const {call,store,snapshot}=memory(),m=desktopPut();
  await call(bind);await call(m);
  const write=store.write;
  store.write=async()=>false;
  await assert.rejects(call(desktopAck),/retry/);
  assert.equal((await call(desktopPull)).items[0].body,m.body);
  store.write=async(key,version,value)=>{
    store.write=write;
    await call({...bind,grants:[]});
    return write(key,version,value);
  };
  await assert.rejects(call(desktopAck),/denied/);
  assert.equal(snapshot().desktop,undefined);
});

test('shared pending and deduplication limits do not evict data in the other direction',async()=>{
  const {call,store,snapshot}=memory();
  await call(bind);
  const m=desktopPut();
  const numbered=i=>i.toString(16).padStart(32,'0');
  // Seed a valid inbox near its limit to avoid hundreds of sequential writes.
  const {value,version}=await store.read(target);
  value.events=Array.from({length:255},(_,i)=>({
    kind:'message',id:numbered(i),grantHash,body,until:m.until,expires:m.until,sent:true
  }));
  assert(await store.write(target,version,value));
  await call(m);
  await assert.rejects(call({...m,id:numbered(301)}),/full/);
  await assert.rejects(call(send()),/full/);
  await call(desktopAck);
  await call(send());
  assert.equal(snapshot().events.length,256);

  const doc=await store.read(target);
  doc.value.events=[];
  doc.value.ack[grantHash]=Object.fromEntries(Array.from({length:4095},(_,i)=>[numbered(i),m.until]));
  assert(await store.write(target,doc.version,doc.value));
  await assert.rejects(call({...m,id:numbered(4100)}),/full/);
  await assert.rejects(call(send()),/full/);
  assert.equal((await call(m)).state,'ack');
});

test('personal copies in both directions expire at 72 hours, never later on retry or clock skew',async t=>{
  const start=1893456000000,life=72*3600000;
  t.mock.timers.enable({apis:['Date'],now:start});
  const {call,store,pushes,snapshot}=memory();
  await call(bind);
  const mobile={...send(),until:start+life+5000},pc={...desktopPut(),until:start+life+5000};
  await assert.rejects(call({...pc,until:start+life+5001}),/invalid/);
  await call(mobile);await call(pc);
  assert.equal(pushes.length,1);
  assert.equal(pushes[0].expires,start+life);
  assert.equal(nextExpiry(snapshot()),start+life);
  t.mock.timers.tick(life-1);
  assert.equal((await call(pull)).items.length,1);
  assert.equal((await call(desktopPull)).items.length,1);
  await call(mobile);await call(pc);
  assert.equal(nextExpiry(snapshot()),start+life);
  t.mock.timers.tick(1);
  for(const request of [pull,desktopPull])assert.deepEqual(await call(request),{items:[]});
  assert.equal((await call(check)).item,null);
  await cleanup(store);
  assert(!JSON.stringify(snapshot()).includes(body));
  assert.equal(snapshot().token,token);
});

test('released clients keep authenticated until but cannot extend delivery or resurrect expired bodies',async t=>{
  const day=86400000,start=1893456000000;
  t.mock.timers.enable({apis:['Date'],now:start});
  const {call,store,pushes,snapshot}=memory();
  await call(bind);
  const legacy={...send(),until:start+7*day};
  const saved={...legacy,id:'8'.repeat(32)};
  await call(legacy);await call(saved);
  assert.equal(pushes[0].data.until,String(legacy.until));
  assert.equal(pushes[0].expires,start+3*day);
  assert.equal((await call(check)).item.until,legacy.until);
  await call({...ack,id:saved.id});
  t.mock.timers.tick(3*day);
  await cleanup(store);
  assert.deepEqual(await call(pull),{items:[]});
  assert.equal((await call(check)).item,null);
  assert.equal((await call(legacy)).state,'missing');
  assert.equal((await call(saved)).state,'ack');
  await call(ack);
  assert.equal((await call(status)).state,'missing');
  assert(!JSON.stringify(snapshot()).includes(body));
  assert.equal(pushes.length,2);
  t.mock.timers.tick(4*day);
  await cleanup(store);
  assert.equal(nextExpiry(snapshot()),Number.MAX_SAFE_INTEGER);
});

test('the first read caps outstanding legacy storage once and updates the cleanup index',async t=>{
  const day=86400000,start=1893456000000;
  t.mock.timers.enable({apis:['Date'],now:start});
  const {call,store,snapshot}=memory();
  await call(bind);
  const {value,version}=await store.read(target);
  const until=start+6*day;
  value.events.push({kind:'message',id,grantHash,body,until,expires:until,sent:true});
  assert(await store.write(target,version,value));
  assert.equal((await call(pull)).items[0].until,until);
  assert.equal(nextExpiry(snapshot()),start+3*day);
  t.mock.timers.tick(day);
  await call(pull);
  assert.equal(nextExpiry(snapshot()),start+3*day);
  t.mock.timers.tick(2*day);
  assert.deepEqual(await call(pull),{items:[]});
  assert(!JSON.stringify(snapshot()).includes(body));
});

test('desktop rows and ACKs share cleanup scheduling even without a working Android token',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1893456000000});
  const {call,store,snapshot}=memory(),start=Date.now(),life=72*3600000;
  await call(bind);
  await assert.rejects(call({...send('call'),id:'3'.repeat(32)},async()=>'unregistered'),/retry/);
  const m={...desktopPut(),until:start+life+5000};
  await call(m);
  await call({...m,id:'c'.repeat(32),until:start+40000});
  await call({...desktopAck,ids:['c'.repeat(32)]});
  t.mock.timers.tick(32000);await cleanup(store);
  assert.equal(nextExpiry(snapshot()),start+40000);
  assert.equal((await call(desktopPull)).items[0].until,m.until);
  t.mock.timers.tick(8000);await cleanup(store);
  assert.equal(nextExpiry(snapshot()),start+life);
  t.mock.timers.tick(life-40000);
  assert.deepEqual(await call(desktopPull),{items:[]});
  await cleanup(store);
  assert.equal(snapshot(),null);
});

test('only two friend operations, no plaintext, extra fields, sender forged by another grant or public owner digest',async()=>{
  const {call,pushes}=memory();
  await assert.rejects(call(bind,undefined,'0'.repeat(64)),/denied/);
  await call(bind,undefined,target);
  for(const bad of [
    null,[],false,{op:'constructor'},{op:'channel',owner},{...send(),kind:'channel'},
    {...send(),kind:'mention'},{...send(),channel:1},{...send(),message:'hello'},
    {...send(),body:'hello world'},{...send(),body:'0'.repeat(24577)},{...send(),body:'x'.repeat(41)},
    {...send(),id:'__proto__'},{...send(),grant:grant.toUpperCase().slice(2)},
    {...bind,grants:[grantHash,grantHash]},{...bind,grants:Array(257).fill(grantHash)},
    {...bind,token:'token\nwith whitespace'},{...send(),until:'1234'}
  ])await assert.rejects(call(bad),/invalid/);
  await assert.rejects(call({...send(),grant:grantHash}),/denied/);
  await assert.rejects(call({...status,grant:'2'.repeat(64)}),/denied/);
  await assert.rejects(call({...cancel,grant:'2'.repeat(64)}),/denied/);
  assert.deepEqual(await call({...check,owner:target}),{item:null});
  assert.equal(pushes.length,0);
});

test('call never appears in message pull; cancelled and rejected calls stay closed',async()=>{
  const {call,pushes,snapshot}=memory(),m=send('call');
  await call(bind);await call(m);
  assert.deepEqual(await call(pull),{items:[]});
  assert.deepEqual(await call(check),{item:item(m)});
  await call(cancel);await call(cancel);
  assert.deepEqual(await call(check),{item:null});
  assert.equal((await call(status)).state,'missing');
  assert.equal((await call(m)).state,'missing');
  assert(!JSON.stringify(snapshot()).includes(body));
  assert.deepEqual(pushes.map(x=>x.data.kind),['call','cancel']);
  const another='a'.repeat(32);
  await call({...m,id:another});await call({...ack,id:another});
  assert.equal((await call({...status,id:another})).state,'ack');
  assert.equal((await call({...cancel,id:another})).state,'ack');
  assert.equal(pushes.length,3);
});

test('cancel can win before send and during blocked FCM send',async()=>{
  const {call,pushes}=memory(),m=send('call');
  await call(bind);
  await call(cancel);
  assert.equal((await call(m)).state,'missing');
  assert.equal(pushes.length,0);
  const other='c'.repeat(32);
  const result=await call({...m,id:other},async()=>{
    await call({...cancel,id:other});
    return true;
  });
  assert.equal(result.state,'missing');
  assert.deepEqual(await call({...check,id:other}),{item:null});
  assert.deepEqual(pushes.map(x=>x.data.kind),['cancel']);
});

test('grant rotation revokes queued content, old registration cannot receive new push',async()=>{
  const {call,pushes,snapshot}=memory(),m=send();
  await call(bind);await call(m);
  await call({...bind,grants:[]});
  assert.deepEqual(await call(check),{item:null});
  assert(!JSON.stringify(snapshot()).includes(body));
  await assert.rejects(call(m),/denied/);
  const second='fr-test:replacement-token';
  await call({...bind,token:second});
  assert.deepEqual(await call(pull),{items:[]});
  await call(send());
  assert.deepEqual(pushes.map(x=>x.token),[token,second]);
});

test('lost FCM reply keeps ciphertext and first deadline; concurrent retry cannot dispatch twice',async()=>{
  const {call,pushes}=memory(),m=send();
  await call(bind);
  await assert.rejects(call(m,async()=>{throw Error('network');}),/retry/);
  const duplicate={...m,body:'b'.repeat(128),until:m.until+1000};
  let during;
  await call(duplicate,async(...v)=>{
    during=await call(m).catch(e=>e.message);
    pushes.push(v);return true;
  });
  assert.equal(during,'retry');
  assert.deepEqual(await call(check),{item:item(m)});
  assert.equal(pushes.length,1);assert.equal(pushes[0][1].until,String(m.until));
  await assert.rejects(call(cancel),/conflict/);
});

test('server expiry, clock skew, AAD unchanged, cleanup skips active records',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1893456000000});
  const {call,store,pushes,snapshot}=memory();
  await call(bind);
  await assert.rejects(call({...send(),until:Date.now()}),/expired/);
  await assert.rejects(call({...send('call'),until:Date.now()+38000}),/invalid/);
  await assert.rejects(call({...send(),until:Date.now()+8*86400000}),/invalid/);
  const m={...send('call'),until:Date.now()+36000};
  await call(m);
  assert.equal(pushes[0].expires,Date.now()+32000);
  assert.equal((await call(check)).item.until,m.until);
  await call({...send(),id:'0'.repeat(32)});
  t.mock.timers.tick(32000);
  assert.deepEqual(await call(check),{item:null});
  assert.equal((await call(status)).state,'missing');
  await cleanup(store);
  assert.equal(snapshot().events.length,1);
  assert.equal((await call(pull)).items.length,1);
  t.mock.timers.tick(90000);await cleanup(store);
  assert.equal(snapshot().events.length,0);
  assert.equal(snapshot().token,token);
});

test('bounded pages, ACK on first page releases the next, hard cap never evicts pending messages',async()=>{
  const {call,pushes}=memory();await call(bind);
  const large={...send(),body:'x'.repeat(24576)};
  for(let i=0;i<37;i++)await call({...large,id:i.toString(16).padStart(32,'0')});
  assert.equal((await call(pull)).items.length,32);
  await assert.rejects(call(large),/full/);
  const first=(await call(pull)).items;
  for(const e of first)await call({...ack,id:e.id});
  assert.equal((await call(pull)).items.length,5);
  assert.equal(pushes.length,37);
});

test('failed CAS retries re-read registration before sending anything',async()=>{
  const {call,store,pushes}=memory();await call(bind);
  const write=store.write;
  store.write=async(key,version,value)=>{
    store.write=write;
    await call({...bind,grants:[]});return write(key,version,value);
  };
  await assert.rejects(call(send()),/denied/);
  assert.equal(pushes.length,0);
  assert.deepEqual(await call(check),{item:null});
});

const yes={limit:async()=>({success:true})};
const envFor=()=>({IP_LIMIT:yes,PUSH_LIMIT:yes,BIND_LIMIT:yes,TARGET_ALLOWLIST:'*'});
const request=(value,options={})=>new Request('https://relay.example/v1',{
  method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8',...options.headers},
  body:JSON.stringify(value)
});

test('desktop writes finish after client exit without push, extra writes or bypassing enrollment',async()=>{
  const box=memory(),env={...envFor(),BIND_UNTIL:'0'},held=[];
  const post=m=>route(request(m),env,()=>box,{waitUntil:p=>held.push(p)});
  const m=desktopPut();
  assert.equal((await post(bind)).status,403);
  assert.equal((await post(m)).status,403);
  assert.equal(box.snapshot(),null);
  held.length=0;
  await box.call(bind);
  const before=(await box.store.read(target)).version;
  const response=await post(m);
  assert.equal(await held.shift(),response);
  assert.deepEqual(await response.json(),{ok:true,state:'pending'});
  assert.equal((await (await post(desktopPull)).json()).items.length,1);
  assert.equal(held.length,0);
  const committed=await post(desktopAck);
  assert.equal(await held.shift(),committed);
  assert.deepEqual(await committed.json(),{ok:true,state:'ack'});
  assert.equal((await box.store.read(target)).version,before+2);
  assert.equal(box.pushes.length,0);
});

test('HTTP contract, unsupported clients, request size, rate and upstream failure handling',async()=>{
  const env=envFor(),adapter=memory();
  const post=(m,h,opts=env)=>route(request(m,{headers:h}),opts,()=>adapter);
  assert.equal((await post(bind,{Origin:'https://client.example'})).status,403);
  assert.equal((await post(bind,{'Sec-Fetch-Site':'cross-site'})).status,403);
  assert.equal((await post(bind,{'content-type':'text/plain'})).status,415);
  assert.equal((await post({...bind,x:'x'.repeat(30000)})).status,413);
  assert.equal((await post(bind,{}, {...env,BIND_LIMIT:{limit:async()=>({success:false})}})).status,429);
  assert.equal((await route(new Request('https://relay.example/v1'),env,()=>adapter)).status,405);
  const denied=await post(send());
  assert.equal(denied.status,403);
  assert.deepEqual(await denied.json(),{ok:false,error:'denied'});
  const result=await post(bind);
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.equal(result.headers.has('Access-Control-Allow-Origin'),false);
  assert.deepEqual(await result.json(),{ok:true});
  assert.deepEqual(await (await post(send())).json(),{ok:true,state:'pending'});
  const fail=await route(request(status),env,()=>{throw Error('private error');});
  assert.equal(fail.status,503);
  assert.deepEqual(await fail.json(),{ok:false,error:'retry'});
});

test('OAuth, Firestore CAS conflict, HIGH data-only FCM with TTL and bounded scheduled query',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const project='fr-local-fixture';
  const email='relay@'+project+'.iam.gserviceaccount.com';
  const credentials={type:'service_account',project_id:project,client_email:email,private_key_id:'demo',
    private_key:privateKey.export({format:'pem',type:'pkcs8'})};
  const env={...envFor(),GOOGLE_SERVICE_ACCOUNT:JSON.stringify(credentials)};
  const root='projects/'+project+'/databases/(default)/documents',name=root+'/frAndroidV1/'+target;
  const firestore='https://firestore.googleapis.com/v1/';
  let current=null,seq=0,oauth=0,query=0,conflict=true,failFinal=true;
  const fcm=[];
  const fetcher=async(url,init)=>{
    assert.equal(init.redirect,'manual');
    if(url==='https://oauth2.googleapis.com/token'){
      assert.equal(init.body.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const [header,claims,sig]=init.body.get('assertion').split('.');
      assert(verify('RSA-SHA256',Buffer.from(header+'.'+claims),publicKey,Buffer.from(sig,'base64url')));
      const decoded=JSON.parse(Buffer.from(claims,'base64url').toString());
      assert.equal(decoded.iss,email);assert.equal(decoded.aud,url);
      assert.equal(decoded.exp-decoded.iat,3600);
      assert.match(decoded.scope,/datastore/);assert.match(decoded.scope,/firebase\.messaging/);
      oauth++;
      return Response.json({access_token:'test-only',expires_in:3600});
    }
    assert.equal(init.headers.Authorization,'Bearer test-only');
    const packet=init.body&&JSON.parse(init.body);
    if(url===firestore+name){
      return current?Response.json(current):Response.json({error:{status:'NOT_FOUND'}},{status:404});
    }
    if(url===firestore+root+':commit'){
      const [w]=packet.writes;
      assert.deepEqual(w.currentDocument,current?{updateTime:current.updateTime}:{exists:false});
      if(conflict){
        conflict=false;
        return Response.json({error:{status:'ABORTED'}},{status:409});
      }
      if(failFinal&&fcm.length===1){
        failFinal=false;
        return Response.json({error:{message:'private upstream details'}},{status:503});
      }
      if(w.update){
        assert.equal(w.update.name,name);
        current={...w.update,updateTime:'2025-01-01T00:00:00.'+String(++seq).padStart(6,'0')+'Z'};
      }else{
        assert.equal(w.delete,name);current=null;
      }
      return Response.json({writeResults:[{}]});
    }
    if(url===firestore+root+':runQuery'){
      const q=packet.structuredQuery;
      assert.equal(q.limit,query?8:3);
      assert.equal(q.from[0].collectionId,query?'frMediaV1':'frAndroidV1');
      assert.equal(q.where.fieldFilter.op,'LESS_THAN_OR_EQUAL');
      assert.equal(q.where.fieldFilter.field.fieldPath,'gcAt');
      query++;return Response.json([{readTime:'2025-01-01T00:01:00Z'}]);
    }
    if(url==='https://fcm.googleapis.com/v1/projects/'+project+'/messages:send'){
      fcm.push(packet.message);
      return Response.json({name:'projects/'+project+'/messages/123'});
    }
    throw Error('unexpected network request');
  };
  const adapter=e=>google(e,fetcher);
  const post=async m=>{
    const response=await route(request(m),env,adapter);
    assert.equal(response.status,200);
    return response.json();
  };
  assert.deepEqual(await post(bind),{ok:true});
  assert.equal(conflict,false);
  const batch=desktopPut();
  assert.deepEqual(await post(batch),{ok:true,state:'pending'});
  assert.equal(current.fields.gcAt.integerValue,String(batch.until));
  assert.equal((await post(desktopPull)).items[0].id,id);
  await post(desktopAck);
  assert.equal(current.fields.gcAt.integerValue,String(batch.until));
  assert(!current.fields.mailbox.stringValue.includes(batch.body));
  assert.equal(fcm.length,0);
  const m=send('call');
  assert.deepEqual(await post(m),{ok:true,state:'pending'});
  assert.equal(failFinal,false);
  assert.equal(JSON.parse(current.fields.mailbox.stringValue).events[0].sent,true);
  assert.deepEqual(await post(check),{ok:true,item:item(m)});
  assert.deepEqual(await post(cancel),{ok:true,state:'missing'});
  assert.deepEqual(fcm.map(x=>x.data.kind),['call','cancel']);
  for(const sent of fcm){
    assert.deepEqual(Object.keys(sent).sort(),['android','data','token']);
    assert.deepEqual(sent.data,{kind:sent.data.kind,id,grantHash,until:String(m.until)});
    assert.equal(sent.token,token);
    assert.equal(sent.android.priority,'HIGH');
    assert.equal(sent.android.restricted_package_name,'app.frameroom.companion');
    assert.match(sent.android.ttl,/^\d+s$/);
    assert(parseInt(sent.android.ttl,10)<=30);
  }
  assert.deepEqual(await post({op:'unbind',owner}),{ok:true});
  assert.equal(current,null);
  await cleanup(adapter(env).store);
  assert.equal(query,2);assert.equal(oauth,1);
});
test('explicit FCM UNREGISTERED removes a dead token, but not a rotated token',async()=>{
  const {call,snapshot}=memory(),m=send();
  await call(bind);
  await assert.rejects(call(m,async()=>'unregistered'),/retry/);
  assert.equal(snapshot().token,'');
  assert.deepEqual((await call(pull)).items,[item(m)]);
  await call({...bind,token:'new-token:1234567890'});
  const current='current-token:12345678';
  await assert.rejects(call(m,async()=>{
    await call({...bind,token:current});
    return 'unregistered';
  }),/retry/);
  assert.equal(snapshot().token,current);
  assert.deepEqual(await call(m),{state:'pending'});
});


test('discard removes only one owned message, never a call, and never signals delivery',async()=>{
  const {call,pushes,snapshot}=memory();
  const other='9'.repeat(64),otherHash=hash(other),otherId='0'.repeat(32);
  await call({...bind,grants:[grantHash,otherHash]});
  const message=send(),otherMessage={...send(),grant:other},ring={...send('call'),id:otherId};
  await call(message);await call(otherMessage);await call(ring);
  const discard={...ack,op:'discard'};
  await assert.rejects(call({...cancel,op:'discard'}),/invalid/);
  await call({...discard,owner:'3'.repeat(64)});
  await call({...discard,id:otherId});
  assert.equal((await call(status)).state,'pending');
  assert.deepEqual((await call({...check,id:otherId})).item,item(ring));
  await call(discard);await call(discard);
  assert.equal((await call(status)).state,'missing');
  assert.deepEqual((await call(check)).item,null);
  assert.deepEqual((await call(pull)).items,[{...item(otherMessage),grantHash:otherHash}]);
  assert.deepEqual(snapshot().ack,{});
  assert.equal(pushes.length,3);
});

test('BIND_UNTIL gates only new registrations and stays closed after unbind',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1893456000000});
  const adapter=memory(),env={...envFor(),BIND_UNTIL:String(Date.now()+1000)};
  const post=m=>route(request(m),env,()=>adapter);
  assert.equal((await post(bind)).status,200);
  t.mock.timers.tick(1000);
  const next={...bind,token:'next-token:abcdefghij'};
  assert.equal((await post(next)).status,200);
  assert.equal(adapter.snapshot().token,next.token);
  assert.equal((await post(send())).status,200);
  assert.equal((await (await post(check)).json()).item.id,id);
  assert.equal((await post({op:'unbind',owner})).status,200);
  assert.equal((await post(bind)).status,403);
  assert.equal(adapter.snapshot(),null);
  for(const invalid of ['0','', 'invalid', '1e20']){
    env.BIND_UNTIL=invalid;
    assert.equal((await post(bind)).status,403);
  }
  delete env.BIND_UNTIL;
  assert.equal((await post(bind)).status,200);
});

test('BIND_UNTIL is checked again after a CAS conflict',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1893456000000});
  const {store,notify}=memory();
  let writes=0;
  store.write=async()=>{writes++;t.mock.timers.tick(500);return false;};
  await assert.rejects(handle(bind,store,notify,'*',Date.now()+500),/denied/);
  assert.equal(writes,1);
});

test('waitUntil keeps the same send/cancel response alive through final CAS, without a second push',async()=>{
  const env=envFor(),box=memory(),held=[];
  const ctx={waitUntil:p=>held.push(p)};
  const post=(m,adapter=box)=>route(request(m),env,()=>adapter,ctx);
  await post(bind);await post(pull);
  assert.equal(held.length,0);
  const ring=send('call');
  for(const packet of [ring,cancel]){
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    const client=post(packet,{store:box.store,notify:async(...args)=>{
      entered.resolve();await release.promise;return box.notify(...args);
    }});
    await entered.promise;
    assert.equal(held.length,1);
    assert(box.snapshot().events[0].lease>0);
    // Exercise the background promise before the HTTP client consumes a reply.
    release.resolve();
    const response=await held.shift();
    assert.equal(response.status,200);
    const done=box.snapshot().events[0];
    assert.equal(done.sent,true);
    assert.equal(done.lease,undefined);
    assert.equal(done.attempt,undefined);
    assert.equal(await client,response);
    await post(status);await post(check);
    assert.equal(held.length,0);
    const duplicate=await post(packet);
    assert.equal(held.length,1);
    assert.equal(await held.shift(),duplicate);
  }
  assert.deepEqual(box.pushes.map(p=>p.data.kind),['call','cancel']);
});

test('waitUntil returns a sanitized error and leaves a transient FCM failure retryable',async()=>{
  const env=envFor(),box=memory(),held=[];
  await box.call(bind);
  const m=send(),ctx={waitUntil:p=>held.push(p)};
  const response=await route(request(m),env,()=>({
    store:box.store,notify:async()=>{throw Error('internal upstream failure');}
  }),ctx);
  assert.equal(held.length,1);
  assert.equal(await held[0],response);
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{ok:false,error:'retry'});
  assert.equal(box.snapshot().events[0].lease,undefined);
  assert.equal((await box.call(m)).state,'pending');
  assert.equal(box.pushes.length,1);
});

test('successful FCM recovers from one failed read, write or lost commit response without a second notification',async()=>{
  for(const phase of ['read','write','lost-response']){
    const box=memory(),m=send('call');
    await box.call(bind);
    const {read,write}=box.store;
    let reads=0,writes=0,attempt;
    box.store.read=async key=>{
      const doc=await read(key);
      if(++reads===2&&phase==='read')throw new DOMException('timeout','TimeoutError');
      if(doc.value.events[0]?.attempt)assert.equal(doc.value.events[0].attempt,attempt);
      return doc;
    };
    box.store.write=async(key,version,value)=>{
      if(++writes===1)attempt=value.events[0].attempt;
      if(writes===2&&phase==='write')throw Object.assign(Error('write'),{status:503});
      const ok=await write(key,version,value);
      if(writes===2&&phase==='lost-response')throw Error('Network connection lost');
      return ok;
    };
    assert.deepEqual(await box.call(m),{state:'pending'});
    assert.equal(reads,3);assert.equal(writes,phase==='write'?3:2);
    assert.equal(box.snapshot().events[0].sent,true);
    assert.deepEqual(await box.call(m),{state:'pending'});
    assert.equal(box.pushes.length,1);
  }
});

test('final CAS recovery skips logical denials, permanent errors, failed FCM and expired leases, retries once at most',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1893456000000});
  for(const [error,delivered,delay,max] of [
    [new Failure(503,'retry'),true,0,1],
    [Object.assign(Error('write'),{status:403}),true,0,1],
    [Object.assign(Error('read'),{status:429}),true,0,1],
    [new DOMException('timeout','TimeoutError'),false,0,1],
    [new DOMException('timeout','TimeoutError'),true,12000,1],
    [new DOMException('timeout','TimeoutError'),true,0,2]
  ]){
    const box=memory();await box.call(bind);
    const write=box.store.write;
    let finals=0,calls=0;
    box.store.write=async(...args)=>{
      if(!calls)return write(...args);
      finals++;t.mock.timers.tick(delay);throw error;
    };
    await assert.rejects(box.call(send('call'),async()=>{calls++;return delivered;}),e=>e===error);
    assert.equal(finals,max);assert.equal(calls,1);
  }
});

test('a concurrent cancel wins over final write recovery and a replaced attempt is never overwritten',async()=>{
  for(const race of ['cancel','replacement']){
    const box=memory();await box.call(bind);
    const write=box.store.write;
    box.store.write=async(key,version,value)=>{
      if(!box.pushes.length)return write(key,version,value);
      box.store.write=write;
      if(race==='cancel')await box.call(cancel);
      else{
        const next=box.snapshot();
        next.events[0].attempt='new-attempt';
        await write(key,version,next);
      }
      throw new DOMException('timeout','TimeoutError');
    };
    const request=box.call(send('call'));
    if(race==='cancel'){
      assert.deepEqual(await request,{state:'missing'});
      assert.deepEqual(await box.call(check),{item:null});
      assert.deepEqual(box.pushes.map(p=>p.data.kind),['call','cancel']);
    }else{
      await assert.rejects(request,/retry/);
      assert.equal(box.snapshot().events[0].attempt,'new-attempt');
      assert.equal(box.pushes.length,1);
    }
  }
});
