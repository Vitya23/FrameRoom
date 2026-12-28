// Temporary encrypted attachments. The only durable reference sent to a
// recipient travels inside an existing end-to-end encrypted message.
import {allowed,denied,digest,Failure,invalid,retry} from './protocol.mjs';

export const mediaFields={
  mediaStart:'target grant id secret readers size until kind',
  mediaPut:'id secret index body',mediaGet:'id secret index',mediaAck:'id secret'
};
const DAY=86400000,TTL=3*DAY,PART=524288,MiB=1024*1024;
const parts=f=>Math.ceil(f.size/PART);
const encoded=n=>Math.ceil((n+28)*4/3);
const length=(f,i)=>encoded(Math.min(PART,f.size-i*PART));
const key=(f,i)=>f.generation+'_'+i;
const conflict=()=>{throw new Failure(409,'conflict');};
const expired=()=>{throw new Failure(409,'expired');};
const limited=level=>({state:'limited',level});
const state=f=>f.done?'ack':f.next===parts(f)?'ready':'pending';

export function validPart(body){
  if(typeof body!=='string'||body.length<encoded(1)||body.length>encoded(PART)||
     !/^[a-zA-Z0-9_-]+$/.test(body))return false;
  // Canonical unpadded base64url, including the unused trailing bits.
  const rem=body.length%4;
  return !rem||rem===2&&/[AQgw]$/.test(body)||rem===3&&/[AEIMQUYcgkosw048]$/.test(body);
}

// A project-wide envelope for attachments only. The ordinary mailbox keeps
// the rest of the free allowance. Buckets use whole UTC days with a guard
// day for time zones and delayed downloads. No per-request usage polling.
const BUDGET='budget',META=16384,ATTEMPTS=4;
export const mediaLimits=Object.freeze({
  stored:384*MiB,reads:32000,writes:14000,deletes:8000,traffic:5*1024*MiB
});
const day=now=>Math.floor(now/DAY);
const storage=f=>f.size+parts(f)*12288;
const empty=()=>({reads:0,writes:0,deletes:0,traffic:0});
function plan(f,direct){
  const n=parts(f),r=f.readers.length;
  const bytes=(n-1)*encoded(PART)+length(f,n-1);
  // Includes access masks, version checks, first download by each reader,
  // ACKs and cleanup. Extra download attempts are charged before reading.
  // A second uploader can resume the same file. Reserve one status
  // lookup (manifest and both grant masks), never a second set of bytes.
  const relay=12+3*n+4*n*r+3*r+(r>1?3:0);
  // Direct PUT: 2 checks at the Worker, up to 5 dependent rule reads.
  // GET: 2 checks, 2 rule reads, 1 body. Include starts, ACKs and GC;
  // preserve the larger legacy allowance when it already covers these.
  const reads=direct?Math.max(relay,10+r+(r>1?3:0)+7*n+5*n*r):relay;
  return {reads,writes:6+2*n+n*r+r,deletes:n+1,traffic:r*bytes+reads*4096};
}
function reserve(doc,now,cost,space){
  const b=doc.value??={stored:0,days:{}},today=day(now);
  for(const d of Object.keys(b.days))if(+d<today-34)delete b.days[d];
  const bucket=b.days[today]??=empty();
  for(const k of Object.keys(cost))bucket[k]+=cost[k];
  b.stored+=space;
  const totals={...empty(),stored:b.stored};
  for(const [d,c] of Object.entries(b.days)){
    totals.traffic+=c.traffic;
    if(+d>=today-4){
      totals.reads+=c.reads;totals.writes+=c.writes;totals.deletes+=c.deletes;
    }
  }
  return Math.max(...Object.keys(totals).map(k=>totals[k]/mediaLimits[k]));
}
function pressure(ratio){
  return ratio>=0.9?4:ratio>=0.85?3:ratio>=0.75?2:ratio>=0.6?1:0;
}
function restrict(level,f){
  return level===4||level>=3&&f.kind!=='voice'||level>=2&&f.kind==='file'&&f.size>MiB||
    level>=1&&f.kind==='photo'&&f.size>PART;
}
function release(b,f,remove){
  b.stored-=storage(f);
  for(let i=0;i<f.next;i++)remove.push(key(f,i));
  // Return only unused download reservations. A lost HTTP response may
  // already have consumed traffic and cannot safely be refunded.
  const bucket=b.days[f.day];
  if(bucket)for(const reader of f.hits){
    for(let i=0;i<reader.length;i++)if(!reader[i])bucket.traffic-=length(f,i);
  }
}

function startResult(m,f){
  const result={state:state(f),level:f.level};
  // Older native clients validate the exact response shape. The cursor is
  // already part of the authorized manifest, so no extra lookup is needed.
  if(result.state==='pending'&&Object.hasOwn(m,'resume')&&m.resume===true)result.next=f.next;
  return result;
}

async function start(m,store,secret,list){
  const {id,target,readers,kind,size,until}=m,grantHash=await digest(m.grant);
  if(readers.includes(secret)||secret===grantHash||readers.includes(grantHash))invalid();
  const ceiling=Date.now()+TTL;
  if(until>ceiling+5000)invalid();
  for(let attempt=0;attempt<5;attempt++){
    const now=Date.now();
    if(until<=now||ceiling<=now)expired();
    if(!await store.mediaAccess(target,grantHash))denied();
    const doc=await store.mediaRead(id);
    if(doc.value){
      const f=doc.value;
      if(f.upload!==secret||!allowed(list,f.target))denied();
      // The caller's grant was checked above. A peer holding the same
      // upload capability can observe status only while both grants live.
      // Never rebind the manifest or change its reader capabilities.
      if((f.target!==target||f.grantHash!==grantHash)&&!await store.mediaAccess(f.target,f.grantHash))denied();
      if(f.expires<=Date.now())expired();
      if(f.size!==size||f.kind!==kind||f.until!==until||f.readers.join()!==readers.join())conflict();
      return startResult(m,f);
    }
    // A fresh generation keeps a delayed GET from reading a future upload
    // even after the old manifest and its ACK marker have been collected.
    const f=doc.value={target,grantHash,upload:secret,readers:[...readers],kind,size,until,
      expires:Math.min(ceiling,until),day:day(now),next:0,acked:0,generation:crypto.randomUUID()};
    f.hits=readers.map(()=>Array(parts(f)).fill(0));
    const budget=await store.mediaRead(BUDGET);
    f.level=pressure(reserve(budget,now,plan(f,!!store.directTicket),META+storage(f)));
    if(restrict(f.level,f))return limited(f.level);
    if(f.expires<=Date.now())expired();
    if(await store.mediaCommit([doc,budget]))return startResult(m,f);
  }
  retry();
}

async function permit(store,f,id,index,reader){
  const put=reader===-1,now=Date.now(),last=index+1===parts(f);
  const until=Math.min(f.expires,now+(put?40000:20000));
  if(until<=now)expired();
  const bytes=Math.min(PART,f.size-index*PART)+28,part=key(f,index);
  const {token,project}=await store.directTicket({
    frMode:put?'put':'get',frId:id,frPart:part,frIndex:index,frBytes:bytes,
    frUntil:until,frTarget:f.target,frGrant:f.grantHash,frReader:reader
  });
  if(Date.now()>=until)expired();
  return {firestore:{part,bytes,last,project,token}};
}

export async function media(m,store,list){
  if(!list||m.op==='mediaStart'&&!allowed(list,m.target))denied();
  if(m.direct&&!store.directTicket)retry();
  const secret=await digest(m.secret);
  if(m.op==='mediaStart')return start(m,store,secret,list);
  const {id,index,op}=m;
  for(let attempt=0;attempt<5;attempt++){
    const doc=await store.mediaRead(id),f=doc.value;
    if(!f||!allowed(list,f.target))denied();
    const reader=f.readers.indexOf(secret);
    if(op==='mediaPut'?secret!==f.upload:reader<0)denied();
    if(f.expires<=Date.now())expired();
    if(index!==undefined&&index>=parts(f))invalid();
    if(op==='mediaAck'){
      if(f.acked&(1<<reader))return {state:'ack'};
      if(state(f)!=='ready')conflict();
      // A device can also confirm its independently saved direct transfer.
      f.acked|=1<<reader;
      const changes=[doc],remove=[];
      if(f.acked===(1<<f.readers.length)-1){
        const budget=await store.mediaRead(BUDGET);
        if(!budget.value)retry();
        release(budget.value,f,remove);
        changes.push(budget);
        delete f.hits;delete f.next;delete f.generation;delete f.day;
        f.done=true;
      }
      if(f.expires<=Date.now())expired();
      if(await store.mediaCommit(changes,{remove}))return {state:'ack'};
      continue;
    }
    if(!await store.mediaAccess(f.target,f.grantHash))denied();
    if(f.expires<=Date.now())expired();
    if(op==='mediaPut'){
      if(!m.direct&&m.body.length!==length(f,index))invalid();
      if(f.done||index<f.next)return {state:state(f)};
      if(index!==f.next)conflict();
      // The two Firestore writes advance the cursor and create the
      // immutable part together. Issuing a token alone advances nothing.
      if(m.direct)return permit(store,f,id,index,-1);
      f.next++;
      if(await store.mediaCommit([doc],{put:{key:key(f,index),body:m.body}}))return {state:state(f)};
      continue;
    }
    if(f.acked&(1<<reader))denied();
    if(state(f)!=='ready')conflict();
    const changes=[doc],hits=f.hits[reader];
    if(hits[index]>=ATTEMPTS)return limited(4);
    if(hits[index]++){
      const budget=await store.mediaRead(BUDGET);
      if(!budget.value)retry();
      const reads=m.direct?6:5;
      const extra={reads,writes:2,deletes:0,traffic:length(f,index)+reads*4096};
      if(reserve(budget,Date.now(),extra,0)>1)return limited(4);
      changes.push(budget);
    }
    // Spend the reservation before requesting bytes from Google. A race
    // never downloads an unmetered chunk or grants a second free first read.
    if(f.expires<=Date.now())expired();
    if(!await store.mediaCommit(changes))continue;
    if(f.expires<=Date.now())expired();
    if(m.direct)return permit(store,f,id,index,reader);
    const body=await store.mediaBody(key(f,index));
    if(f.expires<=Date.now())expired();
    if(!validPart(body)||body.length!==length(f,index))retry();
    return {body};
  }
  retry();
}

// Bounded scan over manifests only. At most one file per commit keeps
// deletes below Firestore's transaction size even for a full 8 MiB file.
export async function cleanMedia(store,now){
  for(const doc of await store.mediaDue(now,8)){
    const f=doc.value;
    if(!f||f.expires>now)continue;
    const budget=await store.mediaRead(BUDGET);
    if(!budget.value)retry();
    const remove=[];
    if(!f.done)release(budget.value,f,remove);
    budget.value.stored-=META;
    doc.value=null;
    // A concurrent write wins. The next cron will see the revised manifest.
    await store.mediaCommit([doc,budget],{remove});
  }
}
