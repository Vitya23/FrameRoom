// One mailbox belongs to one installation. It contains only opaque message
// bodies and capabilities' digests. Encrypted parts never enter a mailbox.
import {allowed,denied,digest,Failure,invalid,retry} from './protocol.mjs';
import {media,cleanMedia,mediaFields,validPart} from './media.mjs';
export {Failure};
const HEX=/^[0-9a-f]{64}$/, ID=/^[0-9a-f]{32}$/;
const DAY=86400000, LIFE={message:3*DAY,call:32000}, DRIFT=5000;
// Existing released clients authenticate a longer "until" as part of the
// ciphertext. Never rewrite it or use it to extend the storage or FCM TTL.
const LEGACY_SEND_LIMIT=7*DAY;
const MAX_ACTIVE=256, MAX_BODY=24576, MAX_MAILBOX=900*1024, MAX_ACK=4096, DESKTOP_PAGE=16;
const fields={
  ...mediaFields,
  profileHead:'target grant', profileGet:'target grant', profilePut:'target grant revision body',
  bind:'owner token grants', unbind:'owner',
  check:'owner grantHash id', pull:'owner', ack:'owner grantHash id', discard:'owner grantHash id',
  desktopPut:'owner grantHash id body until', desktopPull:'target grant', desktopAck:'target grant ids',
  send:'target grant kind id body until', cancel:'target grant id', status:'target grant id'
};

const full=()=>{throw new Failure(409,'full');};
function validate(m){
  if(!m||typeof m!=='object'||Array.isArray(m)||typeof m.op!=='string'||!Object.hasOwn(fields,m.op))invalid();
  const direct=m.op==='mediaPut'||m.op==='mediaGet';
  const required=direct&&Object.hasOwn(m,'direct')?['id','secret','index','direct']:fields[m.op].split(' ');
  if(m.op==='mediaStart'&&Object.hasOwn(m,'resume'))required.push('resume');
  if(m.op==='bind'&&Object.hasOwn(m,'cardHash'))required.push('cardHash');
  if(required.length+1!==Object.keys(m).length)invalid();
  for(const key of required){
    if(!Object.hasOwn(m,key))invalid();
    const v=m[key];
    switch(key){
      case 'revision':
        if(!Number.isSafeInteger(v)||v<1||v>(Date.now()+300000)*2+1)invalid();break;
      case 'cardHash':case 'owner':case 'grant':case 'grantHash':case 'target':case 'secret':
        if(typeof v!=='string'||!HEX.test(v))invalid();break;
      case 'readers':
        if(!Array.isArray(v)||v.length<1||v.length>3||new Set(v).size!==v.length||
           v.some(h=>typeof h!=='string'||!HEX.test(h)))invalid();break;
      case 'size':if(!Number.isInteger(v)||v<1||v>8388608)invalid();break;
      case 'direct':case 'resume':if(v!==true)invalid();break;
      case 'index':if(!Number.isInteger(v)||v<0||v>=16)invalid();break;
      case 'id':if(typeof v!=='string'||!ID.test(v))invalid();break;
      case 'ids':
        if(!Array.isArray(v)||!v.length||v.length>DESKTOP_PAGE||new Set(v).size!==v.length||
           v.some(id=>typeof id!=='string'||!ID.test(id)))invalid();break;
      case 'token':
        if(typeof v!=='string'||!/^[A-Za-z0-9_:.\-]{16,4096}$/.test(v))invalid();break;
      case 'grants':
        if(!Array.isArray(v)||v.length>256||new Set(v).size!==v.length||
           v.some(h=>typeof h!=='string'||!HEX.test(h)))invalid();break;
      case 'body':
        if(m.op==='mediaPut'){if(!validPart(v))invalid();break;}
        if(m.op==='profilePut'){if(typeof v!=='string'||v.length>65536||!validPart(v))invalid();break;}
        // Unpadded base64url, including an AES-GCM nonce and authentication tag.
        if(typeof v!=='string'||v.length<39||v.length>MAX_BODY||v.length%4===1||!/^[A-Za-z0-9_-]+$/.test(v))invalid();
        break;
      case 'until':if(!Number.isSafeInteger(v))invalid();break;
      case 'kind':
        if(m.op==='mediaStart'?!['photo','voice','file'].includes(v):v!=='message'&&v!=='call')invalid();
        break;
    }
  }
}

// Same document, independent namespaces. Old mailboxes have only the Android
// queue. Both directions share storage limits, grant revocation and expiry.
const queues=box=>box.desktop?[box,box.desktop]:[box];
const pendingCount=box=>box.events.length+(box.desktop?.events.length||0);
function prune(box,now){
  const valid=new Set(box.grants);
  let changed=false;
  for(const queue of queues(box)){
    const old=queue.events.length;
    for(const e of queue.events){
      if(e.kind!=='message')continue;
      // Cap outstanding entries left by a previous worker on first access.
      if(e.expires>now+LIFE.message){e.expires=now+LIFE.message;changed=true;}
      if(queue===box&&e.expires<=now&&e.until>now&&e.until>e.expires+DRIFT){
        // Reject an old sender's retry without retaining a body or reporting delivery.
        e.kind='expired';e.expires=e.until;
        delete e.body;delete e.lease;delete e.attempt;delete e.sent;changed=true;
      }
    }
    queue.events=queue.events.filter(e=>e.expires>now&&valid.has(e.grantHash));
    if(queue.events.length!==old)changed=true;
    for(const [grant,delivered] of Object.entries(queue.ack)){
      for(const [id,until] of Object.entries(delivered)){
        if(until>now&&valid.has(grant))continue;
        delete delivered[id];changed=true;
      }
      if(!Object.keys(delivered).length)delete queue.ack[grant];
    }
  }
  if(box.desktop&&!box.desktop.events.length&&!Object.keys(box.desktop.ack).length)delete box.desktop;
  return changed;
}
function ackCount(box){
  let total=0;
  for(const queue of queues(box))for(const group of Object.values(queue.ack))total+=Object.keys(group).length;
  return total;
}
function requireSpace(box){
  const count=pendingCount(box);
  if(count>=MAX_ACTIVE||ackCount(box)+count>=MAX_ACK)full();
}
const remaining=box=>box.token||pendingCount(box)||ackCount(box)?box:null;
// CAS runs over a single Firestore document. Every retry rechecks authorization
// and deadlines. No irreversible work (in particular no FCM call) inside it.
async function mutate(store,target,edit,attempts=5){
  for(let i=0;i<attempts;i++){
    const {value,version}=await store.read(target);
    const now=Date.now();
    const oldPermit=value?.cardHash;
    const cleaned=value&&prune(value,now);
    const {save=cleaned?remaining(value):undefined,result}=edit(value,now);
    if(save===undefined)return result;
    if(save&&JSON.stringify(save).length>MAX_MAILBOX)full();
    // Revocation and the mailbox transition share one Firestore commit.
    // Pass undefined for ordinary mailbox writes, null for a revocation.
    const permit=save?.cardHash;
    if(await store.write(target,version,save,save!==null&&permit===oldPermit?undefined:permit||null))return result;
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
  const limit=m.op==='desktopPut'?LIFE.message:m.kind==='message'?LEGACY_SEND_LIMIT:LIFE.call;
  if(m.until>now+limit+DRIFT)invalid();
}
// Only the Android owner can write. The paired computer presents its own
// grant, never the owner's credential. No desktop operation dispatches FCM.
function desktop(box,now,m,grantHash){
  if(!box?.grants.includes(grantHash))throw new Failure(403,'denied');
  const queue=box.desktop??{events:[],ack:{}};
  if(m.op==='desktopPull'){
    const items=queue.events.filter(e=>e.grantHash===grantHash).slice(0,DESKTOP_PAGE).map(publicItem);
    return {result:{items}};
  }
  if(m.op==='desktopAck'){
    const ids=new Set(m.ids),old=queue.events.length;
    queue.events=queue.events.filter(e=>{
      if(e.grantHash!==grantHash||!ids.has(e.id))return true;
      (queue.ack[grantHash]??={})[e.id]=e.expires;
      return false;
    });
    return {save:old===queue.events.length?undefined:box,result:{state:'ack'}};
  }
  sendAllowed(m,now);
  if(queue.ack[grantHash]?.[m.id])return state('ack');
  if(queue.events.some(e=>e.grantHash===grantHash&&e.id===m.id))return state('pending');
  requireSpace(box);
  box.desktop=queue;
  queue.events.push({kind:'message',id:m.id,grantHash,until:m.until,body:m.body,expires:Math.min(m.until,now+LIFE.message)});
  return {save:box,result:{state:'pending'}};
}
function process(box,now,m,grantHash,bindUntil){
  if(m.op==='unbind')return {save:box?null:undefined,result:{missing:!box}};
  if(m.op==='bind'){
    // Only initial enrollment is time-limited. Evaluate after every CAS
    // conflict so that an intervening unbind cannot recreate a mailbox.
    if(!box&&bindUntil!==undefined&&
       (!/^[0-9]{1,16}$/.test(String(bindUntil))||!Number.isSafeInteger(Number(bindUntil))||now>=Number(bindUntil))){
      throw new Failure(403,'denied');
    }
    const grants=[...m.grants].sort();
    if(m.cardHash&&(!grants.length||grants.includes(m.cardHash)))invalid();
    if(box&&box.token===m.token&&box.cardHash===m.cardHash&&JSON.stringify(grants)===JSON.stringify(box.grants))return {result:{}};
    box??={events:[],ack:{}};
    if(m.cardHash)box.cardHash=m.cardHash;else delete box.cardHash;
    box.grants=grants;box.token=m.token;prune(box,now);
    return {save:box,result:{}};
  }
  if(m.op==='pull')return {result:{items:(box?.events||[]).filter(e=>e.kind==='message').slice(0,32).map(publicItem)}};
  if(m.op==='desktopPut'||m.op==='desktopPull'||m.op==='desktopAck')return desktop(box,now,m,grantHash);
  const allowed=box?.grants.includes(grantHash);
  const e=allowed&&box.events.find(e=>e.grantHash===grantHash&&e.id===m.id);
  if(e?.kind==='expired'){
    if(m.op==='check')return {result:{item:null}};
    if(m.op==='ack'||m.op==='discard')return {result:{}};
    return state('missing');
  }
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
    (box.ack[grantHash]??={})[e.id]=e.kind==='message'&&e.until>e.expires+DRIFT?e.until:e.expires;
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
      requireSpace(box);
      item={kind:m.kind,id:m.id,grantHash,until:m.until,body:m.body,expires:Math.min(m.until,now+LIFE[m.kind])};
      box.events.push(item);
    }
  }else if(m.op==='cancel'){
    if(e?.kind==='message')throw new Failure(409,'conflict');
    if(!item){
      if(pendingCount(box)>=MAX_ACTIVE+32)full();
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

// A separate, owner-enrolled capability. Friend and delivery grants are
// never accepted as a card grant. Only the pair can decrypt the payload.
async function profileCard(m,store){
  const permit=await digest(m.grant);
  for(let i=0;i<4;i++){
    const doc=await store.cardRead(m.target,false);
    if(!doc||doc.permit!==permit)denied();
    const {revision}=doc;
    if(m.op==='profileGet'&&revision){
      // Only fetch the large field after the small access check. A
      // concurrent replacement can revoke access between these reads.
      const full=await store.cardRead(m.target,true);
      if(!full||full.permit!==permit)denied();
      if(full.version!==doc.version)continue;
      return {revision,body:full.body};
    }
    if(m.op!=='profilePut'||revision>=m.revision)return {revision};
    // A concurrent change of the binding or a newer upload invalidates
    // the read above. Never recreate a deleted card from an old request.
    if(await store.cardWrite(m.target,doc.version,permit,m.revision,m.body))return {revision:m.revision};
  }
  retry();
}

export async function handle(m,store,notify,allowlist='*',bindUntil){
  validate(m);
  if(Object.hasOwn(mediaFields,m.op))return media(m,store,allowlist);
  const target=m.owner?await digest(m.owner):m.target;
  // Never prevent the owner from deleting a registration.
  if(m.op!=='unbind'&&!allowed(allowlist,target))denied();
  if(['profileHead','profileGet','profilePut'].includes(m.op))return profileCard(m,store);
  if(m.op==='send'||m.op==='desktopPut')sendAllowed(m,Date.now());
  const grantHash=m.grant?await digest(m.grant):m.grantHash;
  const result=await mutate(store,target,(box,now)=>process(box,now,m,grantHash,bindUntil));
  if(m.op==='unbind'){
    if(result.missing&&store.removeOrphan)await store.removeOrphan(target);
    return {};
  }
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
    if(!item||item.kind==='expired')return state('missing');
    if(item.attempt!==attempt){
      if(item.kind==='cancel')return state('missing');
      // A write can commit even if its HTTP response never arrives.
      if(recovering&&item.kind===kind&&item.sent===true&&!item.attempt)return state('pending');
      retry();
    }
    if(recovering&&now>=lease)retry();
    // A token may have rotated while Google processed a request.
    if(sent==='unregistered'&&box.token===token){box.token='';delete box.cardHash;}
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
  for(const queue of queues(box)){
    for(const event of queue.events)min=Math.min(min,event.expires);
    for(const group of Object.values(queue.ack)){
      for(const until of Object.values(group))min=Math.min(min,until);
    }
  }
  return min;
}
// Each collection has one bounded query. Concurrent updates win over cleanup.
export async function cleanup(store){
  const now=Date.now();
  const docs=await store.due(now);
  for(const {target,value,version} of docs){
    if(prune(value,now)){
      const keep=remaining(value);
      await store.write(target,version,keep,!keep&&value.cardHash?null:undefined);
    }
  }
  if(store.mediaDue)await cleanMedia(store,now);
}
