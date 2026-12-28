// No SDK, real credentials, external HTTP or actual user files.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {handle,cleanup} from './relay.mjs';
import {mediaLimits,cleanMedia} from './media.mjs';
import {withMedia} from './media-memory.mjs';
import {route} from './worker.mjs';
import {google} from './google.mjs';

const hex=n=>n.toString(16).padStart(64,'0'),file=n=>hex(n).slice(-32);
const hash=x=>createHash('sha256').update(x).digest('hex');
const owner=hex(123),grant=hex(456),target=hash(owner),secret=hex(7);
const keys=[hex(8),hex(9),hex(10)],readers=keys.map(hash),id=file(1);
const chunk=524288,day=86400000,fixed=1893456000000;
const bind={op:'bind',owner,token:'fr-test:access-token',grants:[hash(grant)]};
const start=(n=1,size=1,kind='file')=>({op:'mediaStart',id:file(n),target,grant,secret,
  readers,size,kind,until:Date.now()+3*day});
const put=(index=0,n=1,data=251)=>({op:'mediaPut',id,secret,index,
  body:Buffer.alloc(n+28,data).toString('base64url')});
const get=(r=0,index=0)=>({op:'mediaGet',id,index,secret:keys[r]});
const ack=(r=0)=>({op:'mediaAck',id,secret:keys[r]});
const yes={limit:async()=>({success:true})};
const env={IP_LIMIT:yes,PUSH_LIMIT:yes,BIND_LIMIT:yes,TARGET_ALLOWLIST:'*'};
const denied=/denied/;
async function fixture(...others){
  const boxes=new Map();
  let version=0;
  const store=withMedia({
    async read(key){return structuredClone(boxes.get(key)??{value:null,version:null});},
    async write(key,expected,box){
      if(expected!==(boxes.get(key)?.version??null))return false;
      if(box)boxes.set(key,{version:++version,value:structuredClone(box)});
      else boxes.delete(key);
      return true;
    },
    async due(){return [];}
  });
  const notify=async()=>assert.fail('Media must not dispatch FCM');
  const call=(m,list)=>handle(m,store,notify,list,'0');
  for(const registration of [bind,...others])await handle(registration,store,notify);
  return {store,call,notify,budget:()=>store.mediaDocs.get('budget')?.value};
}

test('part ordering, lost replies, reader isolation, silent direct ACK and atomic deletion',async()=>{
  const {store,call,budget}=await fixture(),m=start(1,chunk+1);
  const pending={state:'pending',level:0},first=put(0,chunk),last=put(1);
  const before=await store.read(target);
  assert.deepEqual(await call(m),pending);
  const total=structuredClone(budget());
  assert.deepEqual(await call(m),pending);
  assert.deepEqual(budget(),total);
  await assert.rejects(call(last),/conflict/);
  await assert.rejects(call(get()),/conflict/);
  await assert.rejects(call(ack()),/conflict/);
  await assert.rejects(call(put()),/invalid/);
  assert.deepEqual(await call(first),{state:'pending'});
  assert.deepEqual(await call(put(0,chunk,1)),{state:'pending'});
  assert.deepEqual(await call(last),{state:'ready'});
  assert.deepEqual(await call(first),{state:'ready'});
  assert.deepEqual(await call(m),{state:'ready',level:0});
  assert.equal(store.mediaChunks.size,2);
  assert.equal((await call(get())).body,first.body);
  assert.equal((await call(get(1,1))).body,last.body);
  const serialized=JSON.stringify([...store.mediaDocs]);
  for(const raw of [secret,grant,owner,...keys,last.body])assert(!serialized.includes(raw));
  assert.deepEqual(await call(ack()),{state:'ack'});
  await assert.rejects(call(get()),denied);
  assert.equal((await call(get(1))).body,first.body);
  await call(ack(1));
  assert.equal(store.mediaChunks.size,2);
  const commit=store.mediaCommit;
  store.mediaCommit=async(...args)=>{
    assert.equal((args[1].remove).length,2);
    if(await commit(...args))throw Error('reply lost');
  };
  await assert.rejects(call(ack(2)),/reply lost/);
  assert.equal(store.mediaChunks.size,0);
  store.mediaCommit=commit;
  for(const r of [0,1,2])assert.deepEqual(await call(ack(r)),{state:'ack'});
  assert.deepEqual(await call(m),{state:'ack',level:0});
  assert.deepEqual(await call(first),{state:'ack'});
  await assert.rejects(call(get(1)),denied);
  assert(budget().stored<total.stored);
  assert.deepEqual(await store.read(target),before);
});

test('strict schemas, byte lengths, canonical base64url, owner grant and reader capabilities',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call}=await fixture(),m=start();
  for(const change of [
    {readers:[]},{readers:[...readers,hash(hex(11))]},{readers:[readers[0],readers[0]]},
    {readers:[hash(secret)]},{readers:[grant.slice(1)]},{readers:[hash(grant)]},{secret:grant},
    {size:0},{size:8388609},{size:1.5},{kind:'message'},{kind:'call'},{name:'private.pdf'},
    {until:fixed+3*day+5001},{id:'aa'},{secret:'a'.repeat(63)}
  ])await assert.rejects(call({...m,...change}),/invalid/);
  await assert.rejects(call({...m,until:fixed}),/expired/);
  for(const change of [{target:hash(hex(33))},{grant:owner}])await assert.rejects(call({...m,...change}),denied);
  await assert.rejects(call(m,hash(grant)),denied);
  assert.equal(store.mediaDocs.size,0);
  await call(m);
  for(const change of [{until:m.until-1},{readers:readers.slice(1)},{kind:'voice'},{size:2}])
    await assert.rejects(call({...m,...change}),/conflict/);
  for(const change of [{index:-1},{index:16},{index:0.5},{index:1},{body:put().body+'='},
    {body:put().body.slice(0,-1)+'b'},{body:'x'.repeat(40)},{body:put(0,chunk+1).body}])
    await assert.rejects(call({...put(),...change}),/invalid/);
  for(const msg of [m,put(),get(),ack()]){
    await assert.rejects(call({...msg,secret:hex(99)}),denied);
    await assert.rejects(call(msg,hex(99)),denied);
    await assert.rejects(call({...msg,token:'extra'}),/invalid/);
  }
  await assert.rejects(call({...put(),secret:keys[0]}),denied);
  await call(put());
  await assert.rejects(call({...get(),secret}),denied);
  await assert.rejects(call({...ack(),secret}),denied);
  await assert.rejects(call({...get(),index:1}),/invalid/);
  await call({...bind,grants:[]});
  for(const msg of [m,put(),get()])await assert.rejects(call(msg),denied);
  assert.equal(store.mediaChunks.size,1);
  await call({op:'unbind',owner});
  await assert.rejects(call(get(1)),denied);
  for(const i of [0,1,2])await call(ack(i));
  assert.equal(store.mediaChunks.size,0);
});

test('8 MiB maximum, sixteen encrypted blocks, two devices and concurrent ACKs',async()=>{
  const {store,call}=await fixture();
  const m={...start(1,8388608,'voice'),readers:readers.slice(0,2)};
  await Promise.all([call(m),call(m)]);
  const first=put(0,chunk);
  await Promise.all([call(first),call(first)]);
  assert.equal(store.mediaChunks.size,1);
  for(let i=1;i<16;i++){
    const result=await call(put(i,chunk,i));
    assert.equal(result.state,i===15?'ready':'pending');
  }
  const blocks=await Promise.all([call(get(0,15)),call(get(1,0))]);
  assert.equal(blocks[0].body,put(15,chunk,15).body);
  assert.equal(blocks[1].body,first.body);
  assert.equal(store.mediaChunks.size,16);
  await Promise.all([call(ack()),call(ack(1)),call(ack())]);
  assert.equal(store.mediaChunks.size,0);
  assert.equal((await call(m)).state,'ack');
});

test('72 h cap, interrupted uploads, bounded expiry scan and a simultaneous update',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  const m={...start(1,chunk+1),until:fixed+3*day+5000};
  await call(m);await call(put(0,chunk));
  for(let i=2;i<=10;i++)await call(start(i));
  const complete=start(11);
  await call(complete);await call({...put(),id:complete.id});
  assert.equal(store.mediaChunks.size,2);
  t.mock.timers.tick(3*day-1);
  await cleanup(store);
  assert.equal(store.mediaDocs.size,12);
  t.mock.timers.tick(1);
  await assert.rejects(call(m),/expired/);
  await assert.rejects(call(put(1)),/expired/);
  await assert.rejects(call({...get(),id:complete.id}),/expired/);
  const commit=store.mediaCommit;
  let race=true;
  store.mediaCommit=async(...args)=>race?(race=false,false):commit(...args);
  await cleanup(store);
  assert.equal(store.mediaDocs.size,5);
  assert.equal(store.mediaChunks.size,2);
  await cleanup(store);
  assert.equal(store.mediaDocs.size,1);
  assert.equal(store.mediaChunks.size,0);
  assert.equal(budget().stored,0);
});

test('project-wide admission levels and reservations for existing readers',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  const started=start();
  await call(started);await call(put());
  const current=budget().days[Math.floor(fixed/day)];
  const original=structuredClone(current);
  const charge=ratio=>{budget().days[Math.floor(fixed/day)].traffic=Math.ceil(mediaLimits.traffic*ratio);};
  const limit=async(n,kind,size,level)=>{
    const before=structuredClone(budget());
    assert.deepEqual(await call(start(n,size,kind)),{state:'limited',level});
    assert.deepEqual(before,budget());
    assert(!store.mediaDocs.has(file(n)));
  };
  charge(.6);
  await limit(2,'photo',chunk+1,1);
  assert.deepEqual(await call(start(2,chunk,'photo')),{state:'pending',level:1});
  charge(.75);
  await limit(3,'file',2*chunk+1,2);
  assert.deepEqual(await call(start(3,2*chunk)),{state:'pending',level:2});
  charge(.85);
  await limit(4,'file',1,3);await limit(4,'photo',1,3);
  assert.deepEqual(await call(start(4,1,'voice')),{state:'pending',level:3});
  charge(.9);
  await limit(5,'voice',1,4);
  charge(1);
  const read=store.mediaBody;
  let fetched=0;
  store.mediaBody=async k=>{fetched++;return read(k);};
  for(const i of [0,1,2]){
    assert.equal((await call(get(i))).body,put().body);
    assert.deepEqual(await call(get(i)),{state:'limited',level:4});
    await call(ack(i));
  }
  assert.equal(fetched,3);
  assert.equal(store.mediaChunks.size,0);
  assert.equal((await call(started)).state,'ack');
  assert(original.traffic>Buffer.byteLength(put().body)*3);
});

test('budget races cannot spend one reservation twice, and failed commits never fetch bytes',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  await call(start());await call(put());
  const d=Math.floor(fixed/day);
  const demand=budget().days[d].writes;
  budget().days[d].writes=Math.ceil(mediaLimits.writes*.9)-demand-1;
  const uploads=await Promise.all([call(start(2,1,'voice')),call(start(3,1,'voice'))]);
  assert.deepEqual(uploads.map(x=>x.state).sort(),['limited','pending']);
  assert.equal(store.mediaDocs.size,3);
  const read=store.mediaBody,commit=store.mediaCommit;
  let reads=0;
  store.mediaBody=async key=>{reads++;return read(key);};
  store.mediaCommit=async()=>false;
  await assert.rejects(call(get()),/retry/);
  assert.equal(reads,0);
  store.mediaCommit=commit;
  const traffic=budget().days[d].traffic;
  const res=await Promise.all([call(get()),call(get())]);
  assert.equal(res[0].body,res[1].body);
  assert(budget().days[d].traffic>traffic);
  await call(get());await call(get());
  assert.deepEqual(await call(get()),{state:'limited',level:4});
  assert.equal(reads,4);
  assert.equal((await call(get(1))).body,put().body);
});

test('storage, reads, writes, deletes and egress all gate admission across rolling windows',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  await call(start());
  const usage=budget().days[fixed/day];
  for(const name of Object.keys(mediaLimits)){
    const obj=name==='stored'?budget():usage;
    const old=obj[name];obj[name]=mediaLimits[name];
    assert.deepEqual(await call(start(2)),{state:'limited',level:4});
    obj[name]=old;
  }
  usage.writes=mediaLimits.writes;
  t.mock.timers.tick(4*day);
  await cleanup(store);
  assert.equal(budget().stored,0);
  assert.deepEqual(await call(start(2)),{state:'limited',level:4});
  t.mock.timers.tick(day);
  assert.equal((await call(start(2))).level,0);
  budget().days[fixed/day].traffic=mediaLimits.traffic;
  t.mock.timers.tick(29*day);
  assert.deepEqual(await call(start(3)),{state:'limited',level:4});
  t.mock.timers.tick(day);
  assert.equal((await call(start(3))).level,0);
  assert(!budget().days[fixed/day]);
});

for(const direct of [false,true])test((direct?'direct Firestore':'relay')+' / ten friends: voice and compressed photos, half P2P, three downloads and retries',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  // Per person, per day: 20 voice notes (30 s at 48 kbit/s) and 3 photos.
  // Half go through the relay. All three destinations fetch each uploaded
  // object, with one extra GET per reader on every tenth upload.
  const notes=100,photos=15,total=notes+photos,days=process.env.FR_MEDIA_MONTH==='1'?35:5;
  const sample={voice:put(0,180000).body,photo:put(0,480000).body};
  let id=0,peak=0,tickets=0;
  if(direct)store.directTicket=async()=>{tickets++;return {project:'demo-frameroom',token:'test'};};
  for(let d=0;d<days;d++){
    if(d)t.mock.timers.tick(day);
    while((await store.mediaDue(Date.now(),1)).length)await cleanMedia(store,Date.now());
    for(let i=0;i<total;i++){
      const voice=i<notes,kind=voice?'voice':'photo',size=voice?180000:480000;
      const result=await call(start(++id,size,kind));
      assert.equal(result.state,'pending','Unexpected fallback at item '+id+', day '+(d+1));
      peak=Math.max(peak,result.level);
      const put={op:'mediaPut',id:file(id),secret,index:0};
      if(direct){
        const {firestore}=await call({...put,direct:true});
        const doc=await store.mediaRead(put.id);
        assert.equal(doc.value.next,0);
        // Emulate the client commit. Actual Security Rules are exercised in
        // tests/DirectFirestore.cjs against the local Firestore emulator.
        doc.value.next=1;
        assert(await store.mediaCommit([doc],{put:{key:firestore.part,body:sample[kind]}}));
      }else await call({...put,body:sample[kind]});
      for(let r=0;r<3;r++){
        const read={...get(r),id:file(id)};
        if(direct)read.direct=true;
        await call(read);
        if(id%10===0)await call(read);
        await call({...ack(r),id:file(id)});
      }
      assert.equal(store.mediaChunks.size,0);
    }
  }
  const buckets=Object.values(budget().days);
  const used=buckets.slice(-5).reduce((sum,c)=>{
    for(const k of Object.keys(c))sum[k]=(sum[k]||0)+c[k];
    return sum;
  },{});
  const traffic=buckets.reduce((n,c)=>n+c.traffic,0)*35/days/mediaLimits.traffic;
  if(direct)assert.equal(tickets,4*id+3*Math.floor(id/10));
  assert(traffic<.85);
  assert(peak<3);
  t.diagnostic(id+' files in '+days+' days. Last five days reserved '+used.reads+' reads, '+used.writes+
    ' writes, '+used.deletes+' deletes. '+(days===5?'Projected ':'')+'35-day traffic: '+
    (traffic*100).toFixed(1)+'% of media allowance');
});

test('Worker accepts a full encrypted part only for mediaPut, enforces limits and keeps errors private',async()=>{
  const adapter=await fixture(),held=[];
  const post=(data,settings=env,headers={})=>route(new Request('https://relay.example/v1',{
    method:'POST',body:JSON.stringify(data),headers:{'content-type':'application/json',...headers}
  }),settings,()=>adapter,{waitUntil:p=>held.push(p)});
  const m=start(1,chunk,'photo'),large=put(0,chunk);
  assert.equal((await post(m,{...env,PUSH_LIMIT:{limit:async()=>({success:false})}})).status,429);
  assert.equal((await post(m,env,{Origin:'https://other.example'})).status,403);
  assert.equal((await post({...m,padding:'0'.repeat(27000)})).status,413);
  assert.equal((await post({...large,body:'a'.repeat(704*1024)})).status,413);
  assert.equal((await post({...large,op:'send'})).status,413);
  assert.equal((await post({...large,op:'desktopPut'})).status,413);
  assert.equal(held.length,0);
  const accepted=await post(m);
  assert.equal(await held.shift(),accepted);
  assert.deepEqual(await accepted.json(),{ok:true,state:'pending',level:0});
  const ready=await post(large);
  assert.equal(await held.shift(),ready);
  assert.deepEqual(await ready.json(),{ok:true,state:'ready'});
  const response=await post(get());
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await response.json(),{ok:true,body:large.body});
  adapter.store.mediaBody=async()=>{throw Error('private failure');};
  const failed=await post(get(1));
  assert.equal(failed.status,503);
  assert.deepEqual(await failed.json(),{ok:false,error:'retry'});
  const done=await post(ack());
  assert.equal(await held.shift(),done);
  assert.deepEqual(await done.json(),{ok:true,state:'ack'});
});

test('Google adapter projects grants, writes bytesValue beside manifests, retries CAS and deletes atomically',async()=>{
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const creds={type:'service_account',project_id:'test-project',client_email:'local@example.invalid',
    private_key:privateKey.export({format:'pem',type:'pkcs8'})};
  const docs=new Map(),commits=[],reads=[];
  const root='projects/test-project/databases/(default)/documents',mailbox=root+'/frAndroidV1/'+target;
  const path='https://firestore.googleapis.com/v1/';
  let seq=0,conflict=true;
  const http=async(url,init)=>{
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'test',expires_in:3600});
    assert(url.startsWith(path));
    const name=url.slice(path.length).split('?')[0],op=init.body&&JSON.parse(init.body);
    if(name===root+':commit'){
      for(const w of op.writes){
        const prior=docs.get(w.update?.name??w.delete);
        if(w.currentDocument)assert.deepEqual(w.currentDocument,prior?{updateTime:prior.updateTime}:{exists:false});
      }
      const deleting=op.writes.filter(w=>w.delete?.includes('/frMediaPartsV1/'));
      if(deleting.length){
        assert.equal(deleting.length,2);
        assert.equal(op.writes.length,4);
        assert(op.writes.find(w=>w.update?.name===root+'/frMediaV1/budget'));
        assert(op.writes.find(w=>w.update?.name===root+'/frMediaV1/'+id));
        if(conflict){
          conflict=false;
          return Response.json({error:{status:'ABORTED'}},{status:409});
        }
      }
      commits.push(op.writes);
      for(const w of op.writes){
        if(w.delete){docs.delete(w.delete);continue;}
        const {name,fields}=w.update;
        const previous=w.updateMask?docs.get(name).fields:{};
        docs.set(name,{name,fields:{...previous,...fields},updateTime:'test-'+ ++seq});
      }
      return Response.json({writeResults:[]});
    }
    if(name===root+':runQuery'){
      const query=op.structuredQuery,collection=query.from[0].collectionId;
      const until=Number(query.where.fieldFilter.value.integerValue);
      const due=[...docs.values()].filter(d=>d.name.startsWith(root+'/'+collection+'/')&&
        Number(d.fields.gcAt?.integerValue)<=until);
      return Response.json(due.slice(0,query.limit).map(document=>({document})));
    }
    reads.push(name);
    const doc=docs.get(name);
    if(!doc)return Response.json({error:{status:'NOT_FOUND'}},{status:404});
    if(url.includes('?')){
      assert.equal(name,mailbox);
      assert.deepEqual(new URL(url).searchParams.getAll('mask.fieldPaths'),['access.active','access.g'+hash(grant)]);
      return Response.json({...doc,fields:{access:doc.fields.access}});
    }
    return Response.json(doc);
  };
  const {store,notify}=google({GOOGLE_SERVICE_ACCOUNT:JSON.stringify(creds)},http);
  const call=m=>handle(m,store,notify);
  await call(bind);
  const saved=docs.get(mailbox).fields.mailbox.stringValue;
  delete docs.get(mailbox).fields.access; // Legacy installation.
  const m={...start(1,chunk+1),readers:readers.slice(0,1)};
  await call(m);
  assert.equal(docs.get(mailbox).fields.mailbox.stringValue,saved);
  assert.equal(commits.filter(c=>c[0].updateMask).length,1);
  const first=put(0,chunk,255),last=put(1,1,250);
  await call(first);await call(last);
  const parts=()=>[...docs.values()].filter(d=>d.name.includes('/frMediaPartsV1/'));
  assert.equal(parts().length,2);
  for(const [i,p] of parts().entries()){
    assert.deepEqual(Object.keys(p.fields),['ciphertext']);
    assert.equal(p.fields.ciphertext.bytesValue,Buffer.from([first,last][i].body,'base64url').toString('base64'));
  }
  const manifest=docs.get(root+'/frMediaV1/'+id);
  assert.equal(Number(manifest.fields.gcAt.integerValue),m.until);
  for(const text of [secret,keys[0],grant,last.body])assert(!JSON.stringify(manifest).includes(text));
  assert.equal((await call(get())).body,first.body);
  assert.equal((await call(get(0,1))).body,last.body);
  await call({...bind,grants:[]});
  await assert.rejects(call(get()),denied);
  assert.equal(reads.filter(n=>n.includes('/frMediaPartsV1/')).length,2);
  await call(ack());
  assert.equal(conflict,false);assert.equal(parts().length,0);
  const writes=commits.length;
  await call(ack());
  assert.equal(commits.length,writes);
  assert.equal((await store.mediaDue(m.until,8)).length,1);
  await cleanup(store);
  assert.equal(docs.get(mailbox).fields.access.mapValue.fields['g'+hash(grant)],undefined);
});

test('revocation on CAS retry and expiry in flight never return or overwrite a part',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call}=await fixture(),commit=store.mediaCommit,read=store.mediaBody;
  const m={...start(),until:fixed+3*day+5000};
  let race=true,reads=0;
  store.mediaCommit=async(...args)=>{
    if(race){race=false;t.mock.timers.tick(1000);return false;}
    return commit(...args);
  };
  await call(m);
  assert.equal(store.mediaDocs.get(id).value.expires,fixed+3*day);
  await call(put());
  store.mediaCommit=async()=>{
    await call({...bind,grants:[]});
    return false;
  };
  store.mediaBody=async key=>{reads++;return read(key);};
  await assert.rejects(call(get()),denied);
  assert.equal(reads,0);
  assert.equal(store.mediaDocs.get(id).value.hits[0][0],0);
  store.mediaCommit=commit;
  await call(bind);
  store.mediaBody=async key=>{
    t.mock.timers.tick(3*day-1000);
    return read(key);
  };
  await assert.rejects(call(get()),/expired/);
  await cleanup(store);
  assert.equal(store.mediaChunks.size,0);
});

test('concurrent ack and cleanup never double release capacity, even if the client exits',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture();
  await call({...start(),readers:[readers[0]]});
  await call(put());
  const commit=store.mediaCommit;
  let race=true;
  store.mediaCommit=async(...args)=>{
    if(race){
      race=false;
      t.mock.timers.tick(3*day);
      await cleanup(store);
    }
    return commit(...args);
  };
  await assert.rejects(call(ack()),/denied/);
  assert.equal(store.mediaChunks.size,0);
  assert.equal(budget().stored,0);
  await cleanup(store);
  assert.equal(budget().stored,0);
});

const otherOwner=hex(124),otherGrant=hex(457),otherTarget=hash(otherOwner);
const otherBind={...bind,owner:otherOwner,grants:[hash(otherGrant)]};
const throughOther=m=>({...m,target:otherTarget,grant:otherGrant});

test('two active routes race to start one immutable upload, resume parts and share only status',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call,budget}=await fixture(otherBind);
  const a={...start(1,chunk+1),readers:readers.slice(0,2)},b=throughOther(a);
  const list=[target,otherTarget].join(','),commit=store.mediaCommit;
  let arrivals=0,saved=0,unlock;
  const both=new Promise(resolve=>{unlock=resolve;});
  store.mediaCommit=async(changes,parts)=>{
    if(changes.some(d=>d.id===id&&d.version===null)){
      if(++arrivals===2)unlock();
      await both;
    }
    const ok=await commit(changes,parts);
    if(ok)saved++;
    return ok;
  };
  const pending={state:'pending',level:0};
  assert.deepEqual(await Promise.all([call(a,list),call(b,list)]),[pending,pending]);
  assert.equal(arrivals,2);
  assert.equal(saved,1);
  assert.equal(store.mediaDocs.size,2);
  const reserved=structuredClone(budget());
  assert.equal(reserved.days[fixed/day].reads,12+3*2+4*2*2+3*2+3);
  const manifest=()=>store.mediaDocs.get(id).value;
  const [first,second]=manifest().target===target?[a,b]:[b,a];
  const original=structuredClone(manifest());
  await call(put(0,chunk));
  const afterPart=structuredClone(store.mediaDocs);
  assert.deepEqual(await call(second,list),pending);
  assert.deepEqual(store.mediaDocs,afterPart);
  await call(put(0,chunk));
  await call(put(1));
  assert.equal(store.mediaChunks.size,2);
  assert.deepEqual(await call(second,list),{state:'ready',level:0});
  assert.deepEqual(budget(),reserved);
  assert.equal(manifest().target,first.target);
  assert.equal(manifest().grantHash,hash(first.grant));
  assert.equal(manifest().generation,original.generation);
  for(const msg of [get(),ack()]){
    for(const code of [first.grant,second.grant,secret])await assert.rejects(call({...msg,secret:code}),denied);
  }
  await call(ack(0));
  assert.equal(store.mediaChunks.size,2);
  assert.equal((await call(get(1,1))).body,put(1).body);
  await call(ack(1));
  assert.equal(store.mediaChunks.size,0);
  const before=structuredClone(store.mediaDocs);
  for(const m of [a,b])assert.deepEqual(await call(m,list),{state:'ack',level:0});
  assert.deepEqual(store.mediaDocs,before);
});

test('shared start requires two current authorizations, matching upload secret, metadata and deadline',async t=>{
  t.mock.timers.enable({apis:['Date'],now:fixed});
  const {store,call}=await fixture(otherBind);
  const a=start(),b=throughOther(a),access=store.mediaAccess;
  let checks=0;
  store.mediaAccess=async(...args)=>{checks++;return access(...args);};
  await call(a);
  const snapshot=structuredClone(store.mediaDocs);
  checks=0;
  await call(a);
  assert.equal(checks,1);
  await call(b);
  assert.equal(checks,3);
  await assert.rejects(call(b,target),denied);
  await assert.rejects(call(b,otherTarget),denied);
  await assert.rejects(call({...b,secret:hex(222)}),denied);
  await assert.rejects(call({...b,grant}),denied);
  for(const change of [{readers:readers.slice().reverse()},{readers:readers.slice(1)},
    {size:2},{kind:'voice'},{until:a.until-1}])await assert.rejects(call({...b,...change}),/conflict/);
  await call({...otherBind,grants:[]});
  await assert.rejects(call(b),denied);
  assert.equal((await call(a)).state,'pending');
  await call(otherBind);
  await call({...bind,grants:[]});
  await assert.rejects(call(b),denied);
  await assert.rejects(call(put()),denied);
  await call(bind);
  assert.equal((await call(b)).state,'pending');
  store.mediaAccess=async(...args)=>{
    if(args[0]===target)t.mock.timers.tick(3*day);
    return access(...args);
  };
  await assert.rejects(call(b),/expired/);
  assert.deepEqual(store.mediaDocs,snapshot);
});

test('opt-in mediaStart resume returns only the next missing block with no additional reads or writes',async()=>{
  const {store,call}=await fixture(otherBind);
  const a=start(1,chunk+1),b=throughOther(a),resume={...b,resume:true};
  const pending={state:'pending',level:0};
  assert.deepEqual(await call({...a,resume:true}),{...pending,next:0});
  assert.deepEqual(await call(b),pending);
  const first=put(0,chunk);
  await call(first);await call(first);
  const docs=structuredClone(store.mediaDocs);
  const counts=async m=>{
    const read=store.mediaRead,access=store.mediaAccess;
    let lookups=0;
    store.mediaRead=async key=>{assert.equal(key,id);lookups++;return read(key);};
    store.mediaAccess=async(...args)=>{lookups++;return access(...args);};
    try{
      assert.deepEqual(await call(m),m.resume?{...pending,next:1}:pending);
      return lookups;
    }finally{store.mediaRead=read;store.mediaAccess=access;}
  };
  for(const m of [a,b]){
    assert.equal(await counts({...m,resume:true}),await counts(m));
  }
  assert.deepEqual(store.mediaDocs,docs);
  assert.equal(store.mediaChunks.size,1);
  await assert.rejects(call({...resume,secret:hex(900)}),denied);
  await assert.rejects(call({...resume,size:1}),/conflict/);
  await assert.rejects(call(resume,target),denied);
  await assert.rejects(call(resume,otherTarget),denied);
  await call({...otherBind,grants:[]});
  await assert.rejects(call(resume),denied);
  await call(otherBind);
  await call({...bind,grants:[]});
  await assert.rejects(call(resume),denied);
  await call(bind);
  await call(put((await call(resume)).next));
  assert.deepEqual(await call(resume),{state:'ready',level:0});
  for(let r=0;r<3;r++)await call(ack(r));
  assert.deepEqual(await call(resume),{state:'ack',level:0});
});

test('mediaStart resume accepts exactly boolean true, no other operations or additional fields',async()=>{
  const {store,call,budget}=await fixture();
  const m=start();
  for(const resume of [false,0,1,'true',null,{},[],undefined])
    await assert.rejects(call({...m,resume}),/invalid/);
  for(const request of [put(),get(),ack(),bind,{...m,next:0},{...m,extra:true}])
    await assert.rejects(call({...request,resume:true}),/invalid/);
  assert.equal(store.mediaDocs.size,0);
  assert.deepEqual(await call(m),{state:'pending',level:0});
  assert.deepEqual(await call({...m,resume:true}),{state:'pending',level:0,next:0});
  budget().stored=mediaLimits.stored;
  assert.deepEqual(await call({...start(2),resume:true}),{state:'limited',level:4});
});

test('mediaStart resume never returns a sixteenth index for a complete maximum-size file',async()=>{
  const {call}=await fixture();
  const m={...start(1,chunk*16),resume:true},part=put(0,chunk);
  await call(m);
  for(let index=0;index<16;index++){
    assert.deepEqual(await call(m),{state:'pending',level:0,next:index});
    await call({...part,index});
  }
  assert.deepEqual(await call(m),{state:'ready',level:0});
});
