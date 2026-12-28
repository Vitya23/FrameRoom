// One mailbox belongs to one installation. It contains only opaque message
// bodies and capabilities' digests. Presence, channels and media stay local.
const HEX=/^[0-9a-f]{64}$/, ID=/^[0-9a-f]{32}$/;
const DAY=86400000, LIFE={message:7*DAY,call:32000}, DRIFT=5000;
const MAX_ACTIVE=256, MAX_BODY=24576, MAX_MAILBOX=900*1024, MAX_ACK=4096;
const fields={
  bind:'owner token grants', unbind:'owner',
  check:'owner grantHash id', pull:'owner', ack:'owner grantHash id', discard:'owner grantHash id',
  send:'target grant kind id body until', cancel:'target grant id', status:'target grant id'
};

export class Failure extends Error {
  constructor(status,reason){super(reason);this.status=status;}
}
const invalid=()=>{throw new Failure(400,'invalid');};
const full=()=>{throw new Failure(409,'full');};
const retry=()=>{throw new Failure(503,'retry');};
function validate(m){
  if(!m||typeof m!=='object'||Array.isArray(m)||typeof m.op!=='string'||!Object.hasOwn(fields,m.op))invalid();
  const required=fields[m.op].split(' ');
  if(required.length+1!==Object.keys(m).length)invalid();
  for(const key of required){
    if(!Object.hasOwn(m,key))invalid();
    const v=m[key];
    switch(key){
      case 'owner':case 'grant':case 'grantHash':case 'target':
        if(typeof v!=='string'||!HEX.test(v))invalid();break;
      case 'id':if(typeof v!=='string'||!ID.test(v))invalid();break;
      case 'token':
        if(typeof v!=='string'||!/^[A-Za-z0-9_:.\-]{16,4096}$/.test(v))invalid();break;
      case 'grants':
        if(!Array.isArray(v)||v.length>256||new Set(v).size!==v.length||
           v.some(h=>typeof h!=='string'||!HEX.test(h)))invalid();break;
      case 'body':
        // Unpadded base64url, including an AES-GCM nonce and authentication tag.
        if(typeof v!=='string'||v.length<39||v.length>MAX_BODY||v.length%4===1||!/^[A-Za-z0-9_-]+$/.test(v))invalid();
        break;
      case 'until':if(!Number.isSafeInteger(v))invalid();break;
      case 'kind':if(v!=='message'&&v!=='call')invalid();break;
    }
  }
}
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Remove both undelivered and acknowledged records when a grant disappears.
// Keep tombstones for a cancelled call so a late POST cannot resurrect it.
function prune(box,now){
  const valid=new Set(box.grants);
  const old=box.events.length;
  box.events=box.events.filter(e=>e.expires>now&&valid.has(e.grantHash));
  let changed=box.events.length!==old;
  for(const [grant,delivered] of Object.entries(box.ack)){
    for(const [id,until] of Object.entries(delivered)){
      if(until>now&&valid.has(grant))continue;
      delete delivered[id];changed=true;
    }
    if(!Object.keys(delivered).length)delete box.ack[grant];
  }
  return changed;
}
function ackCount(box){
  let total=0;
  for(const group of Object.values(box.ack))total+=Object.keys(group).length;
  return total;
}
// CAS runs over a single Firestore document. Every retry rechecks authorization
// and deadlines. No irreversible work (in particular no FCM call) inside it.
async function mutate(store,target,edit,attempts=5){
  for(let i=0;i<attempts;i++){
    const {value,version}=await store.read(target);
    const now=Date.now();
    if(value)prune(value,now);
    const {save,result}=edit(value,now);
    if(save===undefined)return result;
    if(save&&JSON.stringify(save).length>MAX_MAILBOX)full();
    if(await store.write(target,version,save))return result;
  }
  retry();
}
function publicItem(e){
  const {id,grantHash,kind,body,until}=e;
  return {id,grantHash,kind,body,until};
}
const state=(value)=>({result:{state:value}});
function sendAllowed(m,now){
  if(m.until<=now)throw new Failure(409,'expired');
  if(m.until>now+LIFE[m.kind]+DRIFT)invalid();
}
function process(box,now,m,grantHash,bindUntil){
  if(m.op==='unbind')return {save:box?null:undefined,result:{}};
  if(m.op==='bind'){
    // Only initial enrollment is time-limited. Evaluate after every CAS
    // conflict so that an intervening unbind cannot recreate a mailbox.
    if(!box&&bindUntil!==undefined&&
       (!/^[0-9]{1,16}$/.test(String(bindUntil))||!Number.isSafeInteger(Number(bindUntil))||now>=Number(bindUntil))){
      throw new Failure(403,'denied');
    }
    const grants=[...m.grants].sort();
    if(box&&box.token===m.token&&JSON.stringify(grants)===JSON.stringify(box.grants))return {result:{}};
    box??={events:[],ack:{}};
    box.grants=grants;box.token=m.token;prune(box,now);
    return {save:box,result:{}};
  }
  if(m.op==='pull')return {result:{items:(box?.events||[]).filter(e=>e.kind==='message').slice(0,32).map(publicItem)}};
  const allowed=box?.grants.includes(grantHash);
  const e=allowed&&box.events.find(e=>e.grantHash===grantHash&&e.id===m.id);
  if(m.op==='check')return {result:{item:e&&e.kind!=='cancel'?publicItem(e):null}};
  if(m.op==='discard'){
    // Owner-only rejection of a corrupt record. Never signal successful
    // delivery, touch a call, or discard another friend's matching ID.
    if(!e||e.kind!=='message')return {result:{}};
    box.events.splice(box.events.indexOf(e),1);
    return {save:box,result:{}};
  }
  if(m.op==='ack'){
    if(!e||e.kind==='cancel')return {result:{}};
    box.events.splice(box.events.indexOf(e),1);
    (box.ack[grantHash]??={})[e.id]=e.expires;
    return {save:box,result:{}};
  }
  if(!allowed)throw new Failure(403,'denied');
  if(box.ack[grantHash]?.[m.id])return state('ack');
  if(m.op==='status')return state(!e||e.kind==='cancel'?'missing':'pending');
  let item=e;
  if(m.op==='send'){
    sendAllowed(m,now);
    if(e?.kind==='cancel')return state('missing');
    if(e&&e.kind!==m.kind)throw new Failure(409,'conflict');
    if(!box.token)retry();
    if(!item){
      // Leave room for cancelling calls and acknowledging completed entries.
      if(box.events.length>=MAX_ACTIVE||ackCount(box)+box.events.length>=MAX_ACK)full();
      item={kind:m.kind,id:m.id,grantHash,until:m.until,body:m.body,expires:Math.min(m.until,now+LIFE[m.kind])};
      box.events.push(item);
    }
  }else if(m.op==='cancel'){
    if(e?.kind==='message')throw new Failure(409,'conflict');
    if(!item){
      if(box.events.length>=MAX_ACTIVE+32)full();
      box.events.push({kind:'cancel',id:m.id,grantHash,expires:now+LIFE.call+DRIFT,sent:true});
      return {save:box,result:{state:'missing'}};
    }
    if(item.kind==='call'){
      delete item.body;delete item.attempt;delete item.lease;
      item.kind='cancel';item.sent=false;
      if(!box.token){item.sent=true;return {save:box,result:{state:'missing'}};}
    }
  }
  if(item.sent)return state(item.kind==='cancel'?'missing':'pending');
  if(item.lease>now)retry();
  item.attempt=crypto.randomUUID();
  item.lease=now+12000;
  return {save:box,result:{dispatch:{...item,token:box.token}}};
}

function transientStoreError(error){
  // Application errors include lease contention and exhausted CAS retries.
  if(error instanceof Failure||error instanceof SyntaxError)return false;
  if(error?.status!==undefined)return [408,500,502,503,504].includes(error.status);
  // Network loss, fetch aborts and timeouts can arrive without an HTTP response.
  return ['AbortError','TimeoutError','NetworkError','TypeError'].includes(error?.name)||
    error?.retryable===true||/network|connection|socket|timed? ?out/i.test(error?.message||'');
}

export async function handle(m,store,notify,allowlist='*',bindUntil){
  validate(m);
  const target=m.owner?await digest(m.owner):m.target;
  // Never prevent the owner from deleting a registration.
  if(m.op!=='unbind'&&allowlist!=='*'&&!allowlist.split(',').some(v=>v.trim()===target)){
    throw new Failure(403,'denied');
  }
  if(m.op==='send')sendAllowed(m,Date.now());
  const grantHash=m.grant?await digest(m.grant):m.grantHash;
  const result=await mutate(store,target,(box,now)=>process(box,now,m,grantHash,bindUntil));
  if(!result.dispatch)return result;

  const {kind,id,until,expires,token,attempt,lease}=result.dispatch;
  // Never send message text, encrypted body, owner, profile, or raw grant to FCM.
  let sent=false;
  try{
    if(Date.now()<expires)sent=await notify(token,{kind,id,grantHash,until:String(until)},expires);
  }catch{/* The queue remains available for a retry with the same id. */}
  const settle=(box,now,recovering=false)=>{
    if(box?.ack[grantHash]?.[id])return state('ack');
    const item=box?.events.find(e=>e.grantHash===grantHash&&e.id===id);
    if(!item)return state('missing');
    if(item.attempt!==attempt){
      if(item.kind==='cancel')return state('missing');
      // A write can commit even if its HTTP response never arrives.
      if(recovering&&item.kind===kind&&item.sent===true&&!item.attempt)return state('pending');
      retry();
    }
    if(recovering&&now>=lease)retry();
    // A token may have rotated while Google processed a request.
    if(sent==='unregistered'&&box.token===token)box.token='';
    item.sent=sent===true&&box.token===token;
    delete item.attempt;delete item.lease;
    return {save:box,result:item.sent?{state:kind==='cancel'?'missing':'pending'}:{retry:true}};
  };
  let final;
  try{final=await mutate(store,target,settle);}
  catch(error){
    if(sent!==true||Date.now()>=Math.min(lease,expires)||!transientStoreError(error))throw error;
    // Re-read and CAS at most once, under the original lease. No new FCM send.
    final=await mutate(store,target,(box,now)=>settle(box,now,true),1);
  }
  if(final.retry)retry();
  return final;
}

export function nextExpiry(box){
  let min=Number.MAX_SAFE_INTEGER;
  for(const event of box.events)min=Math.min(min,event.expires);
  for(const group of Object.values(box.ack)){
    for(const until of Object.values(group))min=Math.min(min,until);
  }
  return min;
}
// A single indexed query with a hard limit. Concurrent updates win over cleanup.
export async function cleanup(store){
  const now=Date.now();
  const docs=await store.due(now);
  for(const {target,value,version} of docs){
    if(prune(value,now)){
      const empty=!value.token&&!value.events.length&&!ackCount(value);
      await store.write(target,version,empty?null:value);
    }
  }
}
