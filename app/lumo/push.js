// Capabilities live in a device-local encrypted record outside chat backups.
// They are exchanged only over the existing authenticated friendship link.
const backgroundDelivery=(()=>{
 const android=window.FrameAndroid,desktop=window.FramePush;
 const messageLife=3*86400000;
 const enabled=()=>android?.pushCapabilities||desktop;
 const endpoint=()=>enabled()?.endpoint;
 const own=()=>people[SELF]?.uid;
 const friend=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&friends.includes(byUid.get(id));
 const short=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
 const long=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
 const toHex=buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
 const secret=()=>toHex(crypto.getRandomValues(new Uint8Array(32)));
 const enc=new TextEncoder(),dec=new TextDecoder();
 const hash=async s=>toHex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
 const key=h=>crypto.subtle.importKey('raw',Uint8Array.from(h.match(/../g),s=>parseInt(s,16)),'AES-GCM',false,['encrypt','decrypt']);
 const aad=(kind,id,grantHash,until)=>enc.encode(['fr1',kind,id,grantHash,until].join(':'));
 const fail=()=>({ok:false});
 const native=(op,fields={})=>android?.push(op,{profile:own(),...fields}).catch(fail)||Promise.resolve(fail());
 const out=request=>android?native('pushOut',{request}):desktop.request(request).catch(fail);
 const jobs=new Map(),announced=new Set(),queues=new Map();
 let inbound={},routes={},target='',ready=false,pending=false,bound='',written=Promise.resolve(),activePull=false,again=false;
 let pullRetry=0,pullFailures=0;
 let waiting=null,handoff=null,answer=null,openThread='',reload=false,needsSync=false,syncing=false,retry=0;
 const media=createMediaDelivery({request:q=>android?native('pushMedia',{request:q}):out(q),
  onSharedReady:(peer,msg)=>history.sharedReady(peer,msg),
  sendReady:(peer,msg,id)=>friend(peer)&&api.send(peer,{op:'mediaReady',tag:msg,id}),
  sendReceipt:(peer,msg,id,reader)=>friend(peer)&&api.send(peer,{op:'mediaSaved',tag:msg,id,reader}),
  save,short,long,secret,hash,key,toHex,enc,life:messageLife,routeFor:(peer,role)=>role==='history'?history.access():route(peer),
  queued:(peer,id,role)=>role==='history'?history.has(peer,id):
   !!route(peer)&&friend(peer)&&chatStore.accountHistory.queuedFile(peer,id)});
 // A phone allocates a separate delivery grant to its own PC. This is never
 // advertised as a friend route and never included in a profile backup.
 const validCard=c=>!!c&&long(c.grant)&&long(c.hash);
 const cards=createProfileCloud({
  account:api.account,android,grantHash:hash,validateGrant:validCard,
  stored:()=>history.access(),
  source:()=>ready&&(!android||bound)&&history.access()||null,
  request:q=>android?native('pushProfile',{request:q}):out(q),
  changeConsent:async on=>{
   const r=history.access();
   if(!android||!r||(on?(!bound||!target||r.target!==target):!r.card))throw Error('inactive');
   const old=r.card,grant=secret(),next=on?{grant,hash:await hash(grant)}:null;
   if(history.access()!==r||signal.aborted)throw Error('stale');
   const prior=bound;bound='';cards.reset();
   if(next)r.card=next;else delete r.card;
   try{await save();}catch(e){
    if(history.access()===r){if(old)r.card=old;else delete r.card;bound=prior;}
    throw e;
   }
   if(history.access()===r&&!signal.aborted)refresh();
  }
 });
 const history=(()=>{
  const wait=15000,attachmentWait=15*60000,reverse='desktop-history-v1';
  let batch=null,unsupported=false,reading=false,readTimer,lastRead=0,failures=0;
  let uploaded='',reread=false,capability='';
  const sending=new WeakSet(),fileRetry=new WeakMap(),forwarded=new Map();
  const has=(peer,id)=>current(route)&&queue.some(x=>x.file&&x.peer===peer&&x.id===id);
  const ref=q=>q.peer+q.id;
  let route=null,queue=[],timer,busy=false,attempt=0,openId='';
  const link=()=>api.account?.binding();
  const valid=r=>r&&short(link())&&r.binding===link()&&typeof r.endpoint==='string'&&
    (r.endpoint===endpoint()||android&&!android.pushCapabilities)&&
    long(r.target)&&long(r.grant)&&long(r.key)&&long(r.grantHash);
  const current=r=>r===route&&valid(r)&&!signal.aborted;
  function reset(){
   cards.reset();forwarded.clear();route=null;queue=[];batch=null;openId=uploaded='';attempt=failures=lastRead=0;unsupported=exiting=reread=false;
   clearTimeout(timer);timer=null;clearTimeout(readTimer);readTimer=null;
  }
  function load(value){
   if(!valid(value?.route))return;
   route=value.route;
   if(!validCard(route.card))delete route.card;
   if(Array.isArray(value.forwarded))for(const [id,until] of value.forwarded)
    if(short(id)&&Number.isSafeInteger(until)&&until>Date.now())forwarded.set(id,until);
   if(short(value.uploaded))uploaded=value.uploaded;
   if(Array.isArray(value.queue))queue=value.queue.filter(item=>short(item?.id)&&short(item.peer)&&
    Number.isSafeInteger(item.time)&&item.time>Date.now()-messageLife&&friend(item.peer));
   const b=value.batch;
   if(b&&short(b.id)&&Number.isSafeInteger(b.until)&&b.until>Date.now()&&typeof b.body==='string'&&
      b.body.length<=24576&&Array.isArray(b.refs)&&b.refs.length>0&&b.refs.length<=64&&
      // A frozen envelope from a previous version can have a longer signed
      // deadline. Rebuild it from the saved rows rather than rewriting its AAD.
      b.refs.every(id=>queue.some(q=>ref(q)===id&&b.until<=q.time+messageLife)))batch=b;
  }
  function data(){
   if(!valid(route))return;
   for(const [id,until] of forwarded)if(until<=Date.now())forwarded.delete(id);
   return {route,queue,batch,uploaded,forwarded:[...forwarded]};
  }
  async function enroll(peers){
   if(!link()||!android||!target||peers.length>=256)return false;
   let changed=false;
   if(!valid(route)||route.target!==target){
    const grant=secret(),grantHash=await hash(grant);
    reset();
    route={binding:link(),endpoint:endpoint(),target,grant,grantHash,key:secret(),media:capability===link()?1:0};
    changed=true;
   }
   peers.push({grantHash:route.grantHash,key:route.key,history:true});
   return changed;
  }
  function peerMedia(enabled){
   capability=enabled?link():'';
   if(!android||!valid(route)||route.media===(enabled?1:0))return;
   route.media=enabled?1:0;save().catch(()=>{});
   announced.clear();for(const i of friends)hello(people[i].uid);
  }
  function offered(){
   if(!android||!ready||!android.pushCapabilities)return;
   if(!target)return {off:true};
   return bound&&valid(route)&&route.target===target?{...route,uploaded,media:1}:undefined;
  }
  async function setRoute(r){
   if(android||!desktop||!ready)return;
   if(r.off===true){
    if(!route)return;
    reset();
   }else{
    if(!valid(r)||await hash(r.grant)!==r.grantHash||signal.aborted||!valid(r))return;
    const card=validCard(r.card)&&await hash(r.card.grant)===r.card.hash&&r.card.grant!==r.grant?
      {grant:r.card.grant,hash:r.card.hash}:null;
    if(signal.aborted||!valid(r))return;
    if(!valid(route)||r.grant!==route.grant){
     reset();
     const {binding,endpoint,target,grant,grantHash,key}=r;
     route={binding,endpoint,target,grant,grantHash,key,media:r.media===1?1:0};
    }else if(route.media!==(r.media===1?1:0))route.media=r.media===1?1:0;
    else if((route.card?.hash||null)===(card?.hash||null)&&(!short(r.uploaded)||uploaded===r.uploaded))return;
    if(route.card?.hash!==card?.hash){
     cards.reset();if(card)route.card=card;else delete route.card;
    }
    // The phone may finish posting after the PC already opened an empty
    // mailbox. Reconcile once on peer contact, without polling while online.
    if(short(r.uploaded)){
     uploaded=r.uploaded;
     if(reading)reread=true;else later(250);
    }
   }
   await save();cards.changed();
  }
  function changed(peer,id,file,mirror){
   if(!ready||!current(route)||!friend(peer)||!short(id)||file&&route.media!==1){
    if(mirror)media.release(mirror);
    return;
   }
   // A mailbox retry may follow a successful catalog commit but a failed
   // queue write. Keep its reader until the forwarding record is durable.
   if(mirror&&forwarded.has(mirror.id))return save();
   const existing=queue.find(x=>x.id===id&&x.peer===peer);
   if(existing){
    if(!mirror)return;
    if(existing.media){
     if(existing.media?.id!==mirror.id)media.release(mirror);
    }else existing.media=mirror;
   }else{
    if(queue.length>=4096){queue.shift();toast('Часть истории будет доступна при прямой синхронизации.');}
    queue.push({peer,id,time:Date.now(),file:file||undefined,media:mirror});
   }
   if(mirror)forwarded.set(mirror.id,mirror.until);
   // A delayed file must never hold the timer for text or a ready reference.
   if(!busy){clearTimeout(timer);timer=null;}
   api.account.changed();schedule();
   return save().catch(e=>{
    toast('Не удалось сохранить очередь синхронизации.');
    if(mirror)throw e;
   });
  }
  function receipt(){
   if(!queue.length||!valid(route))return;
   const items=new Set(queue);
   return ()=>{
    for(const item of items)if(item.file&&queue.includes(item)){
     if(item.media)media.release(item.media);
     else media.direct(item.peer,item.id,'history');
    }
    return clear(items);
   };
  }
  function clear(items){
   const size=queue.length;
   queue=queue.filter(item=>!items.has(item));
   if(queue.length===size)return;
   if(batch&&!batch.refs.every(id=>queue.some(q=>ref(q)===id)))batch=null;
   if(!queue.length){clearTimeout(timer);timer=null;attempt=0;}
   return save();
  }
  const canSend=()=>ready&&current(route)&&!unsupported&&queue.length&&
    (android?bound&&target===route.target:desktop);
  function due(item){
   if(!item.file)return exiting?0:item.time+(android?(api.account.online()?6000:1200):wait);
   const retry=fileRetry.get(item);
   if(retry&&(!exiting||retry.tries&&!retry.waitForPeer))return retry.at;
   if(exiting||item.media||media.ready(item.peer,item.id))return 0;
   if(android&&!android.visible)return api.account.online()?item.time+6000:0;
   // Only defer mirroring an attachment. First delivery to a friend,
   // text notifications and forwarding an existing cloud link stay prompt.
   return item.time+attachmentWait+media.stagger(item.peer,item.id);
  }
  function schedule(delay){
   if(timer||busy||!canSend())return;
   const pending=queue.filter(item=>!sending.has(item));
   if(!pending.length&&!batch)return;
   const next=Math.min(...pending.map(due));
   timer=setTimeout(flush,delay??(batch?0:Math.max(40,next-Date.now())));
  }
  function uploadedFile(peer,id){
   if(!has(peer,id)||busy)return;
   clearTimeout(timer);timer=null;schedule();
  }
  function sharedReady(peer,id){
   const item=queue.find(q=>q.file&&q.peer===peer&&q.id===id);
   const retry=item&&fileRetry.get(item);
   if(!(retry?.resumeAt||retry?.waitForPeer)||item.media||sending.has(item))return;
   // Only reschedule an interrupted transfer. Preserve the grace period
   // for a new file, and the attempt count for this one.
   fileRetry.set(item,{tries:retry.tries,at:Date.now()});
   if(!busy){clearTimeout(timer);timer=null;schedule();}
  }
  function background(){
   if(android.visible)return;
   cards.prepareExit();
   expediteFiles();
   if(!canSend()||attempt)return;
   clearTimeout(timer);timer=null;
   if(api.account.online())schedule(400);else flush();
  }
  let exiting=false;
  function prepareExit(){
   if(!desktop||signal.aborted)return true;
   const sendingFile=expediteFiles(),profileReady=cards.prepareExit();
   if(!valid(route)||!busy&&queue.every(x=>!sending.has(x)&&fileRetry.get(x)?.resumeAt>Date.now()))return !sendingFile&&profileReady;
   if(!exiting){
    exiting=true;clearTimeout(timer);timer=null;
    // Give an in-flight direct receipt a chance to win before using the mailbox.
    if(!busy)schedule(api.account.online()?400:0);
   }
   return false;
  }
  prepareExit.files=()=>queue.some(item=>item.file)||[...jobs.values()].some(j=>j.q.fileId&&j.pending);
  // Do not hold up text while a multi-part upload is running.
  async function upload(item,dest){
   sending.add(item);
   try{
    const ref=await media.upload(item.peer,item.id,'history',dest,item.time+messageLife);
    if(!current(dest)||!queue.includes(item)||item.media){media.release(ref);return;}
    item.media=ref;
    await save();
   }catch(e){
    if(!current(dest)||!queue.includes(item)||item.media)return;
    const tries=(fileRetry.get(item)?.tries||0)+1;
    if(e.resumeAt&&tries<=5){
     fileRetry.set(item,{tries,at:e.resumeAt,resumeAt:e.resumeAt});
    }else if(e.waitForPeer&&tries<=5&&!exiting){
     fileRetry.set(item,{tries,at:Date.now()+12000,waitForPeer:true});
    }else if(e.directOnly||tries>5){
     if(!e.directOnly)toast('Вложение сохранено локально. Передадим при прямом подключении.');
     await clear(new Set([item])).catch(()=>{});
    }else fileRetry.set(item,{tries,at:Date.now()+(exiting?500*tries:Math.min(60000,1500*2**tries))});
   }finally{
    sending.delete(item);
    clearTimeout(timer);timer=null;schedule();
   }
  }
  // Freeze the envelope before posting. A retry must never consume newer
  // messages under a previously accepted ID, even after an app restart.
  async function prepare(dest){
   const now=Date.now(),items=[],rows=[],skipped=new Set();
   let bytes=0,alert='';
   for(const item of queue){
    if(rows.length>=64)break;
    if(!friend(item.peer)||item.time<=now-messageLife){skipped.add(item);continue;}
    if(item.file){
     if(sending.has(item)||due(item)>now)continue;
     if(!item.media){upload(item,dest);continue;}
     if(item.media.until<=now){skipped.add(item);continue;}
     if(rows.length)break;
    }
    const row=chatStore.accountHistory.row(item.peer,item.id,item.media);
    if(!row){skipped.add(item);continue;}
    if(!android&&!exiting&&row.notify&&item.time+wait>now){
     if(item.file)fileRetry.set(item,{tries:0,at:item.time+wait});
     continue;
    }
    const length=enc.encode(JSON.stringify(row)).length+1;
    if(bytes+length>18000){
     if(!rows.length){skipped.add(item);toast('Большое описание вложения передадим при прямом подключении.');}
     break;
    }
    if(!android&&row.notify&&item.time+90000>now)alert=row.id;
    bytes+=length;items.push(item);rows.push(row);if(item.file)break;
   }
   if(skipped.size)await clear(skipped);
   if(!rows.length||!current(dest))return;
   const value=android?{op:reverse,binding:dest.binding,rows}:{op:'history-v1',rows,alert};
   const deadline=Math.min(Math.min(now,...items.map(item=>item.time))+messageLife,rows[0].media?.until??Infinity);
   const {id,until,body}=await seal(dest,android?reverse:'message',alert||chatStore.nonce(),deadline,value);
   if(!current(dest)||!items.every(item=>queue.includes(item)))return;
   batch={id,until,body,refs:items.map(ref)};
  }
  async function flush(){
   timer=null;
   if(busy||!canSend())return;
   const dest=route;
   let pause;
   busy=true;
   try{
    if(batch&&(batch.until<=Date.now()||!batch.refs.every(id=>queue.some(q=>ref(q)===id&&friend(q.peer)))))batch=null;
    if(!batch)await prepare(dest);
    if(!batch||!current(dest))return;
    const packet=batch,{id,until,body,refs}=packet,items=new Set(queue.filter(q=>refs.includes(ref(q))));
    await save();
    if(batch!==packet||!current(dest)||!canSend())return;
    const result=android?await native('pushDesktopPut',{id,until,body,grantHash:dest.grantHash}):
     await out({op:'send',kind:'message',id,until,body,target:dest.target,grant:dest.grant});
    if(!current(dest))return;
    if(android&&result.ok&&result.state==='pending'){
     uploaded=id;api.account.changed();
     if(batch!==packet)await save();
    }
    if(batch!==packet)return;
    if(!result.ok||!['pending','ack'].includes(result.state)){
     if(!android&&result.error==='http403'){reset();await save();return;}
     if(android&&['http400','http404'].includes(result.error)){unsupported=true;return;}
     throw Error('Delivery pending');
    }
    await clear(items);
    attempt=0;
   }catch{
    if(current(dest))pause=Math.min(300000,4000*2**Math.min(attempt++,7));
   }finally{busy=false;schedule(pause);}
  }
  const owns=hash=>!!android&&valid(route)&&route.target===target&&hash===route.grantHash;
  function open(id){
   const peer=chatStore.accountHistory.locate(id);
   if(peer&&friend(peer)){openThread=peer;openId='';}else openId=id;
  }
  async function decode(source,item,direction){
   const {id,grantHash,body,until,kind}=item,now=Date.now();
   if(!current(source)||grantHash!==source.grantHash||!short(id)||!Number.isSafeInteger(until)||
      until<=now||until>now+messageLife+5000||kind!=='message'||typeof body!=='string'||body.length>24576)return;
   const bytes=Uint8Array.from(atob(body.replaceAll('-','+').replaceAll('_','/')),v=>v.charCodeAt(0));
   const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad(direction,id,grantHash,until)},
    await key(source.key),bytes.slice(12));
   const value=JSON.parse(dec.decode(raw));
   if(!current(source)||!Array.isArray(value?.rows)||!value.rows.length||value.rows.length>64)return;
   if(direction===reverse?value.op!==reverse||value.binding!==source.binding:value.op!=='history-v1')return;
   return value.rows;
  }
  async function restore(source,rows){
   if(!rows||!current(source))return false;
   const v=rows[0],attachment=v?.media;
   let bytes;
   if(rows.some(r=>r?.media!==undefined)){
    if(rows.length!==1||!short(v.peer)||!short(v.id)||v.peer===own()||
       api.relationship(v.peer)==='blocked'||!media.valid(attachment,v.id))return false;
    bytes=await media.download(v.peer,v.id,attachment,()=>current(source));
   }
   if(!current(source)||!await chatStore.accountHistory.restore(rows,bytes)||!current(source))return false;
   return !attachment||await media.ack(attachment)&&current(source);
  }
  async function accept(item){
   const source=route,rows=await decode(source,item,'message');
   if(!rows||!owns(item.grantHash)||!await restore(source,rows)||!current(source))return false;
   if(openId===item.id){open(item.id);opened();}
   return (await native('pushAck',{id:item.id,grantHash:item.grantHash})).ok;
  }
  // No continuous polling. Fetch on startup, reconnect and resuming a
  // dormant window. A single follow-up covers a concurrent phone shutdown.
  function later(delay){
   clearTimeout(readTimer);readTimer=setTimeout(()=>read(false),delay);
  }
  async function read(first){
   if(android||!desktop||!ready||reading||!current(route)||unsupported)return;
   const source=route,{target,grant}=source;
   reading=true;lastRead=Date.now();clearTimeout(readTimer);
   try{
    for(let page=0;page<16&&current(source);page++){
     const response=await out({op:'desktopPull',target,grant});
     if(!current(source))return;
     if(!response.ok){
      if(['http400','http404'].includes(response.error))return;
      if(response.retryable)throw Error('Retry pull');
      return;
     }
     const {items}=response;
     if(!Array.isArray(items)||items.length>16)return;
     if(!items.length){
      if(first&&!page&&!api.account.online())later(8000);
      break;
     }
     const ids=[];
     for(const item of items){
      const rows=await decode(source,item,reverse).catch(()=>null);
      if(!current(source))return;
      if(rows&&await restore(source,rows).catch(()=>false))ids.push(item.id);
     }
     if(!current(source))return;
     if(ids.length){
      const ack=await out({op:'desktopAck',target,grant,ids});
      if(!ack.ok||ack.state!=='ack')throw Error('Retry ACK');
     }
     if(ids.length<items.length)throw Error('Incomplete page');
     if(items.length<16)break;
    }
    failures=0;
   }catch{
    if(current(source)&&failures<4)later(5000*2**failures++);
   }finally{
    reading=false;
    if(reread){reread=false;later(250);}
   }
  }
  function start(){
   schedule();
   listen(window,'online',()=>{
    media.resetTransport();
    for(const item of queue)if(fileRetry.get(item)?.resumeAt)fileRetry.set(item,{tries:0,at:Date.now()});
    for(const job of jobs.values())job.reconnect?.();
    clearTimeout(timer);timer=null;schedule();
   });
   if(android){
    listen(window,'frameroomactivity',background);
    listen(document,'visibilitychange',background);
   }else{
    read(true);
    listen(window,'online',()=>read(true));
    listen(document,'visibilitychange',()=>{
     if(!document.hidden&&Date.now()-lastRead>60000&&!api.account?.online())read(false);
    });
   }
  }
  return {access:()=>current(route)?route:null,data,load,enroll,offered,setRoute,peerMedia,has,receipt,changed,uploadedFile,sharedReady,owns,accept,open,prepareExit,start,schedule,clear:reset};
 })();
 function save(){
  const bytes=enc.encode(JSON.stringify({inbound,routes,history:history.data(),media:media.data()}));
  written=written.catch(()=>{}).then(()=>chatStore.pushData(bytes));
  return written;
 }
 const route=id=>ready&&friend(id)&&endpoint()&&routes[id]?.endpoint===endpoint()&&routes[id];
 const can=i=>!!route(people[i]?.uid);
 function hello(id,force=false){
  if(!ready||signal.aborted||!friend(id)||!api.pushPeer(id)||!android||!endpoint())return;
  const p=target&&inbound[id];
  if(answer?.from===id&&force)announceAnswer();
  if(!force&&announced.has(id))return;
  // Starting registration, loading the native address and adding a new
  // friend are not revocations. Wait until their grant has been bound.
  const caps=android.pushCapabilities;
  if(target?(!p||!bound||caps.profile!==own()||caps.target!==target||!api.state().alerts):
    (caps.registering||caps.profile===own()&&caps.target))return;
  if(api.pushRoute(id,p?{endpoint:endpoint(),target,grant:p.grant,key:p.key,checkVoice:true,media:1,mirror:history.access()?.media===1}:{off:true}))announced.add(id);
 }
 function persistRoute(id,value,changed){
  const saved=changed?save():written;
  return saved.then(()=>!signal.aborted&&friend(id)&&routes[id]===value,()=>{
   if(signal.aborted||!friend(id)||routes[id]!==value)return false;
   if(!changed)return persistRoute(id,value,true);
   toast('Не удалось сохранить доступ к фоновым сообщениям.');return false;
  });
 }
 function received(id,m,slot){
  if(signal.aborted||!friend(id)||!api.pushPeer(id,slot))return;
  if(short(m.wakeAnswered)){
   // A fresh, exact answer over the authenticated friend link also proves
   // liveness. The phone already checked the invitation with the relay.
   const job=waiting;
   if(job?.queued&&job.id===id&&job.ref.id===m.wakeAnswered&&current(job)&&route(id)===job.cap){
    job.slot=slot;job.live=true;job.answered=true;
    if(linked(job))direct(job);
   }
   return;
  }
  if(short(m.wakeCheck)){
   if(!m.wakeReply&&api.state().me?.presence!=='invisible')api.pushRoute(id,{wakeReply:m.wakeCheck},slot);
   return;
  }
  if(short(m.wakeReply)){
   const job=waiting;
   if(job&&job.id===id&&job.proof===m.wakeReply&&current(job)&&linked(job)){
    job.proof='';job.slot=slot;job.live=true;
    if(job.queued)advance();else direct(job);
   }
   return;
  }
  if(!ready||!endpoint())return;
  if(m.off===true){
   if(!routes[id])return persistRoute(id,undefined,false);
   delete routes[id];
  }
  else{
   if(m.endpoint!==endpoint()||!long(m.target)||!long(m.grant)||!long(m.key))return;
   if(routes[id]?.target===m.target&&routes[id].key===m.key&&routes[id].grant===m.grant&&routes[id].endpoint===m.endpoint&&
      !!routes[id].checkVoice===(m.checkVoice===true)&&routes[id].media===(m.media===1?1:0)&&
      routes[id].mirror===(m.mirror===true))return persistRoute(id,routes[id],false);
   routes[id]={endpoint:m.endpoint,target:m.target,grant:m.grant,key:m.key,checkVoice:m.checkVoice===true,media:m.media===1?1:0,mirror:m.mirror===true};
  }
  if(waiting?.id===id&&!current(waiting))cancel();
  const saved=persistRoute(id,routes[id],true);
  chatOnline();render();
  return saved;
 }
 const appliedStyles=new Map();
 function localStyle(uid){
  const grantHash=inbound[uid]?.grantHash,i=byUid.get(uid);
  if(!target||!bound||!friend(uid)||!long(grantHash)||!android?.noticeStyle||signal.aborted)return;
  const rule=deskFriends30.get(uid),pause=rule?.until>Date.now()?rule.until:0,tone=rule?.tone||0;
  const s=api.state(),source=!api.backup.pin()&&(s.phonePreview||s.phoneCaller)?personAvatar(people[i]):'';
  const previous=appliedStyles.get(uid);
  if(previous?.source===source&&previous.grantHash===grantHash&&previous.pause===pause&&previous.tone===tone)return;
  const item={source,grantHash,pause,tone};appliedStyles.set(uid,item);
  const send=avatar=>{
   if(!signal.aborted&&appliedStyles.get(uid)===item&&inbound[uid]?.grantHash===grantHash&&friend(uid))
    android.noticeStyle({profile:own(),grantHash,pause,tone,avatar});
  };
  if(source)phoneFace30(i).then(send,()=>send(''));else send('');
 }
 function refresh(){
  if(!ready||signal.aborted)return;
  for(const id of announced)if(!api.pushPeer(id))announced.delete(id);
  if(waiting&&!current(waiting))cancel();
  else if(waiting?.answered&&linked(waiting))direct(waiting);
  else if(waiting&&(!friend(waiting.id)||api.pushPeer(waiting.id)))advance();
  needsSync=true;
  if(syncing)return;
  syncing=true;
  (async()=>{while(needsSync&&!signal.aborted){needsSync=false;await sync();}})()
   .catch(()=>{bound='';clearTimeout(retry);retry=setTimeout(refresh,30000);})
   .finally(()=>{syncing=false;});
 }
 async function sync(){
  let dirty=false;
  for(const set of [routes,inbound])for(const id of Object.keys(set))if(!friend(id)){delete set[id];dirty=true;}
  const s=api.state(),caps=android?.pushCapabilities;
  if(caps){
   if(caps.registering&&!slowTimer){
    slowTimer=setTimeout(()=>{slowStep='Google отвечает дольше обычного. Продолжаем регистрацию.';updateSwitch();},12000);
   }else if(!caps.registering){
    clearTimeout(slowTimer);slowTimer=0;slowStep='';
   }
   const next=caps.profile===own()&&long(caps.target)?caps.target:'';
   if(next!==target){
    resetMissed();
    target=next;bound='';announced.clear();reload=false;registrationError='';
    clearAnswer();claim=null;openThread='';
   }
   if(caps.registering)registrationError='';
   else if(!target&&caps.registrationError&&caps.registrationError!=='none'&&!pending)
    registrationError=deliveryIssue(caps.registrationError);
   updateSwitch();
  }
  if(target&&!s.alerts&&!s.newPhoneAlerts){await disable();return;}
  if(!target||!android){
   if(dirty)await save();
   if(caps)for(const i of friends)hello(people[i].uid);
   return;
  }
  // Don't make the user's answer wait for a round trip to the mailbox.
  loadMissed();
  opened();
  const pin=api.backup.pin(),peers=[];
  for(const i of friends.slice(0,256)){
   const p=people[i],id=p.uid;if(!friend(id))continue;
   if(!inbound[id]){
    bound='';
    const grant=secret();
    inbound[id]={grant,grantHash:await hash(grant),key:secret()};dirty=true;
   }
   const {grantHash,key}=inbound[id];
   peers.push({grantHash,key,name:pin?'':p.display||p.name});
  }
  if(await history.enroll(peers))dirty=true;
  const payload={peers,mode:pin?'hidden':s.phoneLock,preview:!pin&&s.phonePreview,caller:!pin&&s.phoneCaller,
    ...s.phoneQuick===false&&{reply:false},
   silent:['dnd','invisible'].includes(s.me?.presence)};
  const route=history.access();
  if(validCard(route?.card)&&peers.some(p=>p.history&&p.grantHash===route.grantHash))payload.cardHash=route.card.hash;
  if(route?.card&&!payload.cardHash){
   delete route.card;cards.reset();dirty=true;
  }
  const fingerprint=JSON.stringify([target,payload]);
  if(dirty)await save();
  if(signal.aborted||!target)return;
  if(fingerprint!==bound){
   const before=target;
   let response=await native('pushSync',payload);
   if(payload.cardHash&&response.error==='http400'&&!signal.aborted&&target===before){
    // An earlier Worker rejects optional bind fields. Preserve messaging
    // on that version and leave card sharing inactive until a fresh opt-in.
    const {cardHash,...legacy}=payload;
    if(history.access()===route&&route.card?.hash===cardHash){
     delete route.card;cards.reset();await save();
     cards.unsupported();
     if(signal.aborted||history.access()!==route||before!==target)return;
     response=await native('pushSync',legacy);needsSync=true;
    }
   }
   if(signal.aborted||!target||before!==target)return;
   if(!response.ok){
    bound='';
    cards.pending();
    registrationError='Телефон зарегистрирован. Список друзей пока не синхронизирован. Повторим при восстановлении связи.';
    updateSwitch();throw Error('sync');
   }
   if(route!==history.access()||payload.cardHash!==route?.card?.hash){bound='';needsSync=true;return;}
   bound=fingerprint;announced.clear();clearTimeout(retry);api.account?.changed();
   cards.registered(!!payload.cardHash);
   cards.changed();
  }
  registrationError='';updateSwitch();
  for(const uid of appliedStyles.keys())if(!friend(uid))appliedStyles.delete(uid);
  for(const i of friends.slice(0,256))localStyle(people[i].uid);
  for(const i of friends)hello(people[i].uid);
  history.schedule();
  if(!reload){reload=true;pull();}
  opened();
 }
 async function disable(){
  const profile=android?.pushCapabilities?.profile||own();
  resetMissed();
  target='';bound='';inbound={};announced.clear();clearAnswer();claim=null;reload=false;
  clearTimeout(pullRetry);pullFailures=0;
  history.clear();media.clear();api.account?.changed();
  const req=native('pushDisable',{profile});
  for(const i of friends){
   const id=people[i].uid;
   if(friend(id)&&api.pushPeer(id)&&api.pushRoute(id,{off:true}))announced.add(id);
  }
  await save();return (await req).ok;
 }
 let registrationError='',pendingText='',slowStep='',slowTimer=0;
 function deliveryIssue(code){
  const tips={
   alerts:'Сначала включите «Системные уведомления» в FrameRoom.',
   permission:'Разрешите уведомления FrameRoom в настройках Android и повторите попытку.',
   gesture:'Вернитесь в FrameRoom и ещё раз нажмите на переключатель.',
   profile:'Откройте свой профиль на телефоне и повторите попытку.',
   busy:'Регистрация уже идёт. Подождите несколько секунд.',
   disabled:'Включение прервано. Повторите попытку в открытом приложении.',
   storage:'Телефон не смог сохранить параметры доставки. Проверьте свободное место.',
   play:'Недоступны сервисы Google Play. Проверьте их на телефоне.',
   installation:'Google не подтвердил установку приложения. Проверьте подключение и повторите попытку.',
   throttled:'Google временно ограничил регистрацию. Повторите попытку позже.',
   fcm:'Google не выдал адрес для уведомлений. Проверьте соединение и повторите попытку.',
   fcmAuth:'Google отклонил регистрацию устройства. Повторите попытку позже.',
   config:'Параметры Firebase в этой сборке требуют проверки.',
   dns:'Не удалось найти адрес сервера. Проверьте подключение к интернету.',
   tls:'Нет защищённого соединения. Проверьте дату и время на телефоне.',
   network:'Нет связи с сервером доставки. Проверьте подключение к интернету.',
   timeout:'Сервер не ответил вовремя. Повторите попытку.',
   http403:'Сервер не разрешил регистрацию этого устройства.',
   http429:'Слишком много попыток. Подождите минуту и попробуйте ещё раз.',
   http503:'Сервис доставки временно недоступен. Повторите попытку позже.',
   relay:'Сервер доставки прислал неожиданный ответ.',
   internal:'Не удалось изменить настройку. Повторите попытку.'
  };
  if(Object.hasOwn(tips,code))return tips[code];
  if(/^http[1-5]\d\d$/.test(code))return 'Сервер доставки вернул ошибку '+code.slice(4)+'. Повторите попытку позже.';
  return tips.internal;
 }
 function enrollmentView(){
  const caps=android?.pushCapabilities;
  const active=caps?.registering===true&&caps.profile===own();
  let text=registrationError||pendingText;
  if(active){
   const labels={installation:'Регистрируем установку в Google…',token:'Получаем адрес уведомлений…',bind:'Подключаем телефон к FrameRoom…'};
   text=labels[caps.registrationStage]||'Регистрируем телефон…';
   if(slowStep&&caps.registrationStage!=='bind')text=slowStep;
   if(caps.registrationTry>1)text+=' Попытка '+caps.registrationTry+'.';
  }else if(!text&&target&&!bound)text='Синхронизируем список друзей…';
  return {busy:pending||active,text};
 }
 function callStatus(){
  if(meshOnly||!android?.pushCapabilities)return;
  if(!ready)return 'Не удалось открыть настройки фоновой доставки.';
  const view=enrollmentView();
  if(view.text)return view.text;
  if(!target)return 'Включите «Уведомления через Firebase» для звонков после закрытия приложения.';
  if(['dnd','invisible'].includes(api.state().me?.presence))return 'Фоновые звонки заглушены текущим статусом профиля.';
  const caps=android.pushCapabilities;
  const info=['Телефон зарегистрирован.'];
  if(caps.backgroundRestricted)info.push('Android ограничивает работу FrameRoom в фоне. Проверьте раздел «Батарея» в настройках приложения.');
  const at=caps.lastSignal;
  if(caps.profile===own()&&caps.target===target&&Number.isSafeInteger(at)&&at>0&&at<=Date.now()&&Date.now()-at<86400000){
   const time=new Date(at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
   info.push('Последний сигнал звонка через Firebase получен '+time+(caps.signalLate?', уже после окончания вызова.':'.'));
   if(caps.signalNormal)info.push('Сигнал пришёл с обычным приоритетом. В режиме сна возможна задержка.');
  }else info.push('Чтобы друзья могли звонить после закрытия приложения, один раз откройте FrameRoom одновременно с ними.');
  return info.join(' ');
 }
 function updateSwitch(){
  if(!signal.aborted&&S.dialog==='callGuide'){
   const line=$('[data-delivery-status]',dialog);
   if(line)line.textContent=callStatus()||'';
   return;
  }
  if(signal.aborted||!['uiSounds','settings'].includes(S.dialog))return;
  const button=$('[data-do=pushToggle]',dialog),status=$('#pushStatus',dialog);
  if(!button||!status)return;
  const view=enrollmentView();
  button.disabled=view.busy;
  button.setAttribute('aria-busy',String(view.busy));
  button.setAttribute('aria-checked',String(!!target));
  $('.toggle',button).classList.toggle('on',!!target);
  status.classList.toggle('danger-text',!!registrationError);
  status.textContent=view.text;
  if(status.textContent)status.scrollIntoView({block:'nearest'});
 }
 function offerSetup(){
  const c=android?.pushCapabilities;
  return !!c&&ready&&!target&&!c.target&&!c.registering&&!pending&&!signal.aborted&&!meshOnly;
 }
 async function toggle(setup=false){
  if(enrollmentView().busy||!ready||!android?.pushCapabilities)return;
  if(setup&&!offerSetup())return;
  if(!setup&&!target&&!api.state().alerts){registrationError=deliveryIssue('alerts');updateSwitch();return;}
  pending=true;registrationError='';
  pendingText=target?'Отключаем доставку…':'Регистрируем телефон в Firebase…';
  updateSwitch();
  try{
   if(target){if(!await disable())registrationError=deliveryIssue('internal');return;}
   const res=await native('pushEnable',setup?{requestAlerts:true}:{});
   if(!res.ok||!long(res.target)){registrationError=deliveryIssue(res.error);return;}
   target=res.target;bound='';refresh();
  }catch{registrationError=deliveryIssue('internal');}
  finally{pending=false;pendingText='';updateSwitch();}
 }
 function settingsRow(){
  if(!android?.pushCapabilities||!ready)return '';
  const button=compactRadio('BellRing','Уведомления через Firebase',
   'Личные сообщения, вложения и звонки при закрытом приложении. '+media.status(),!!target,'pushToggle');
  const view=enrollmentView();
  return (view.busy?button.replace('<button ','<button disabled aria-busy="true" '):button)+
   `<p id="pushStatus" role="status" aria-live="polite" class="hint${registrationError?' danger-text':''}">${esc(view.text)}</p>`;
 }
 async function init(){
  if(!short(own())||meshOnly||(!android&&!desktop))return;
  try{
   const bytes=await chatStore.pushData();
   if(bytes){
    const state=JSON.parse(dec.decode(bytes));
    ({inbound,routes}=state);history.load(state.history);media.load(state.media);
   }
  }catch{return;}
  if(signal.aborted)return;
  ready=true;
  history.start();cards.start();
  if(android){
   listen(window,'frameroompush',refresh);
   listen(window,'frameroompull',()=>pull(true));
   listen(window,'frameroomopen',opened);
   listen(window,'frameroommissed',()=>loadMissed(true));
   listen(window,'focus',opened);
   listen(window,'frameroomactivity',()=>{
    if(android.visible){
     loadMissed(true);
     if(target&&!bound)refresh();
    }
    opened();
   });
   listen(document,'visibilitychange',opened);
   listen(window,'frameroompushcancel',e=>{
    const {id,grantHash,declined}=e.detail||{},from=peer(grantHash);
    if(from&&short(id)&&long(grantHash)){
     if(declined&&voiceModel?.incoming?.id===from&&voiceModel.incoming.sid===id)voiceDeclined=id;
     api.voice?.()?.cancelInvite?.(from,id,declined===true);
    }
    if(claim&&claim.id===e.detail?.id&&claim.grantHash===e.detail?.grantHash)claim=null;
    if(answer&&answer.id===e.detail?.id&&answer.grantHash===e.detail?.grantHash){clearAnswer();stage('cancel');}
   });
   listen(window,'online',()=>{refresh();pull();});
  }
  refresh();chatOnline();
 }
 async function seal(r,kind,id,until,value){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(kind,id,await hash(r.grant),until)},
   await key(r.key),enc.encode(JSON.stringify(value)));
  const bytes=new Uint8Array(12+data.byteLength);
  bytes.set(iv);bytes.set(new Uint8Array(data),12);
  if(bytes.length>18432)throw Error('Large payload');
  const body=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  return {op:'send',target:r.target,grant:r.grant,kind,id,until,body};
 }
 function personal(b,from,to){
  return b?.kind==='message'&&b.a===''&&!b.file&&short(b.id)&&b.author===from&&
   Array.isArray(b.targets)&&b.targets.length===1&&b.targets[0]===to&&typeof b.text==='string'&&b.text.length<=3000;
 }
 const pendingReads=new Map();
 function noticeStored(uid,id){pendingReads.get(uid+id)?.();}
 function retire(uid,id){
  const grantHash=inbound[uid]?.grantHash;
  if(android&&target&&ready&&long(grantHash)&&short(id)&&friend(uid))
   android.retirePush?.({profile:own(),grantHash,id,history:history.access()?.grantHash});
 }
 async function reply(action){
  const caps=android?.pushCapabilities;
  if(!ready||signal.aborted||!target||caps?.target!==target||caps.profile!==own()||action.profile!==own()||
     !short(action.id)||!long(action.grantHash)||history.owns(action.grantHash)||action.until<=Date.now())return false;
  const from=peer(action.grantHash);
  if(!from)return false;
  // A read command may beat an already running mailbox delivery. Do not
  // initiate another pull or acknowledge a message we have not stored.
  if(action.action==='read'&&!chatStore.accountHistory.source(from,action.id)){
   const ref=from+action.id;
   if(pendingReads.has(ref))return false;
   await new Promise(resolve=>{
    const settle=()=>{pendingReads.delete(ref);clearTimeout(timer);resolve();};
    const timer=setTimeout(settle,Math.max(0,action.until-Date.now()-250));
    pendingReads.set(ref,settle);
   });
  }
  if(signal.aborted||Date.now()>=action.until||peer(action.grantHash)!==from||android.pushCapabilities?.target!==target)return false;
  return phoneReply30(from,action.id,action.text,true,action.action);
 }
 function peer(hash){
  return Object.keys(inbound).find(id=>inbound[id].grantHash===hash&&friend(id));
 }
 async function accept(item){
  if(history.owns(item.grantHash))return history.accept(item);
  const {kind,id,grantHash,body,until}=item,from=peer(grantHash);
  if(!target||!from||!short(id)||kind!=='message'||typeof body!=='string'||body.length>24576||
     !Number.isSafeInteger(until)||until<=Date.now())return false;
  const secretKey=await key(inbound[from].key);
  let packet;
  try{
   const bytes=Uint8Array.from(atob(body.replaceAll('-','+').replaceAll('_','/')),v=>v.charCodeAt(0));
   const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad(kind,id,grantHash,until)},
    secretKey,bytes.slice(12));
   packet=JSON.parse(dec.decode(raw)).packet;
  }catch(e){
   if(!['OperationError','InvalidCharacterError','SyntaxError'].includes(e.name))return false;
  }
  if(signal.aborted||!target||from!==peer(grantHash))return false;
  if(packet?.op!=='begin'||!short(packet.tag)||packet.body?.id!==id||!personal(packet.body,from,own())||!packet.body.text.trim())
   return (await native('pushDiscard',{id,grantHash})).ok;
  const v=packet.body.media;
  let message=packet.body,bytes,mirror;
  const live=()=>!!target&&!signal.aborted&&from===peer(grantHash);
  if(v!==undefined){
   if(!media.valid(v,id)||v.until!==until||typeof packet.emptyCaption!=='boolean')return false;
   bytes=await media.download(from,id,v,live);
   const {file,voice,levels,transcript}=v;
   message={...message,text:packet.emptyCaption?'':message.text,file,voice,levels,transcript};
   delete message.media;
   if(v.mirror)mirror={...v,reader:v.mirror,mirror:undefined};
  }
  if(!live()||!await chatStore.receiveQueued(from,packet.tag,message,bytes,mirror)||!live())return false;
  if(v&&!await media.ack(v))return false;
  return live()&&(await native('pushAck',{id,grantHash})).ok;
 }
 async function pull(newArrival=false){
  if(!ready||!target||signal.aborted)return;
  if(activePull){if(newArrival||activePull!==target)again=true;return;}
  clearTimeout(pullRetry);activePull=target;
  const source=target;
  let failed=false;
  try{
   for(let n=0;n<8&&target===source&&!signal.aborted;n++){
    const res=await native('pushPull');
    if(source!==target||signal.aborted)return;
    if(!res.ok||!Array.isArray(res.items)){failed=true;break;}
    let count=0;
    for(const item of res.items)if(await accept(item).catch(()=>false))count++;
    if(count<res.items.length){failed=true;break;}
    if(res.items.length<32)break;
   }
  }finally{
   activePull=false;
   if(!failed)pullFailures=0;
   if(again){again=false;queueMicrotask(pull);}
   else if(failed&&source===target&&!signal.aborted&&pullFailures<2)
    pullRetry=setTimeout(pull,5000*3**pullFailures++);
  }
 }
 function forget(tag){
  const job=jobs.get(tag);
  if(job){clearTimeout(job.timer);jobs.delete(tag);if(!job.accepted&&chatStore.stillPending(job.q))chatStore.pushSending(job.q,false);}
 }
 // A standalone friend upload may still be in its initial grace period
 // when the app closes. Do not bypass backoff or a rate-limit response.
 function expediteFiles(){
  let pending=false;
  for(const job of jobs.values())if(job.q.fileId&&job.pending){
   pending=true;
   if(job.expedite){job.expedite();job.expedite=null;}
  }
  return pending;
 }
 function offer(q,connected){
  const {tag,body:b,to}=q,r=route(to);
  if(!r||q.pushAccepted||jobs.has(tag)||signal.aborted)return;
  const file=!!q.fileId;
  if(file){
   if(r.media!==1||!chatStore.asFile(b.file)||!personal({...b,file:undefined},own(),to))return;
  }else if(!personal(b,own(),to))return;
  const until=b.at+messageLife;
  if(!Number.isSafeInteger(until)||until<=Date.now())return;
  const backoff=[800,12300,45000,120000,300000];
  const j={attempt:0,q},current=()=>jobs.get(tag)===j&&!q.pushAccepted&&chatStore.stillPending(q)&&!signal.aborted;
  function stop(){
   if(jobs.get(tag)===j)forget(tag);
  }
  async function prepare(dest){
   const binding=await hash(JSON.stringify([dest.endpoint,dest.target,dest.grant,dest.key]));
   if(!current()||route(to)!==dest)return;
   const saved=q.relay;
   if(saved?.binding===binding&&saved.id===b.id&&Number.isSafeInteger(saved.until)&&
      typeof saved.body==='string'&&saved.body.length<=24576&&(!file||short(saved.mediaId))){
    j.request={op:'send',target:dest.target,grant:dest.grant,kind:'message',id:b.id,until:saved.until,body:saved.body};
    j.mediaId=saved.mediaId;j.attempt=saved.attempt;
   }else{
    let body=b;
    if(file){
     if(dest.media!==1)return;
     const ref=await media.upload(to,b.id,'friend',dest,until);
     history.uploadedFile(to,b.id);
     if(!current())return;
     j.mediaId=ref.id;
     const preview=b.voice?'Голосовое сообщение':chatStore.images.includes(b.file.type)?'Фото':'Файл';
     body={kind:'message',id:b.id,a:'',author:b.author,targets:b.targets,text:b.text||preview,
      at:b.at,reply:b.reply,media:ref};
    }
    j.request=await seal(dest,'message',b.id,file?body.media.until:until,{packet:{op:'begin',tag,body,
     emptyCaption:file?!b.text:undefined},preview:body.text.slice(0,160)});
   }
   j.binding=binding;j.route=dest;
  }
  jobs.set(tag,j);chatStore.pushSending(q,true);
  const run=async()=>{
   if(!current()||!route(to)||Date.now()>=until)return stop();
   const r=route(to);
   let pause=0;
   try{
    if(j.route!==r)await prepare(r);
    const request=j.request;
    if(!current()||route(to)!==r||j.route!==r)return stop();
    if(!Number.isInteger(j.attempt)||j.attempt<0||j.attempt>backoff.length||request.until<=Date.now()){
     chatStore.pushSending(q,false);return;
    }
    if(file)await media.publishing(to,b.id,j.mediaId);
    // Spend this attempt durably before the POST. After a crash replay the
    // same envelope, under the same grant, within the original retry budget.
    const checkpoint={binding:j.binding,id:b.id,until:request.until,body:request.body,mediaId:j.mediaId,
     attempt:j.attempt+1,due:Date.now()+(backoff[j.attempt]||0)};
    if(!current()||route(to)!==r)return stop();
    if(!await chatStore.checkpoint(q,checkpoint)){if(current())chatStore.pushSending(q,false);return;}
    if(!current()||route(to)!==r||request.until<=Date.now())return stop();
    const result=await out(request);
    if(!current())return;
    if(route(to)!==r)return stop();
    if(result.ok){
     j.accepted=result.state==='ack'||result.state==='pending';
     if(!j.accepted)chatStore.pushSending(q,false);
     j.request=j.route=null;
     if(result.state==='ack')await chatStore.pushedAck(q);
     else if(result.state==='pending')await chatStore.pushed(q);
     if(j.accepted)stop();
     // No timer polling the server for each message. A normal direct ACK
     // or the next active session confirms delivery after the device saves.
     return;
    }
    if(result.retryable===false){
     j.request=j.route=null;chatStore.pushSending(q,false);
     await chatStore.checkpoint(q,{...checkpoint,attempt:backoff.length+1});return;
    }
    if(result.error==='http429')pause=60000;
   }catch(e){
    if(e.directOnly){if(current())chatStore.pushSending(q,false);return;}
    if(e.resumeAt){
     pause=Math.max(0,e.resumeAt-Date.now());
     j.reconnect=()=>{clearTimeout(j.timer);if(current())enqueue();};
    }
   }
   if(current()&&j.attempt<backoff.length){
    const delay=Math.max(pause,backoff[j.attempt++]);
    if(pause&&q.relay)await chatStore.checkpoint(q,{...q.relay,due:Date.now()+delay});
    if(!current())return;
    j.timer=setTimeout(enqueue,delay+Math.random()*400);
   }else{j.request=j.route=null;if(current())chatStore.pushSending(q,false);}
  };
  function enqueue(){
   j.reconnect=j.expedite=null;j.pending=true;
   const chain=(queues.get(to)||Promise.resolve()).then(run).catch(()=>{});
   queues.set(to,chain);
   chain.then(()=>{j.pending=false;if(queues.get(to)===chain)queues.delete(to);});
  }
  if(file){
   j.pending=true;
   j.expedite=()=>{clearTimeout(j.timer);j.timer=setTimeout(enqueue,Math.max(connected?400:0,(q.relay?.due||0)-Date.now()));};
  }
  const grace=file?Math.max(8000,3000+Math.ceil(b.file.size/8192)*25):5200;
  j.timer=setTimeout(enqueue,Math.max(connected?grace:650,(q.relay?.due||0)-Date.now()));
 }
 function seen(from,id){
  const p=inbound[from];
  if(target&&p&&short(id))native('pushSeen',{id,grantHash:p.grantHash});
 }
 // Local handoff from Android's encrypted journal. Keep the row on the
 // phone until the same profile has durably saved it, including on replay.
 let missedLoaded=false,missedJob=null,missedTimer=0,missedRetry=0,tapTimer=0;
 function resetMissed(){
  clearTimeout(missedTimer);clearTimeout(tapTimer);
  missedLoaded=false;missedJob=null;missedRetry=0;
 }
 function missedEnabled(){
  const caps=android?.pushCapabilities;
  return ready&&!signal.aborted&&caps?.missed&&target&&caps.target===target&&caps.profile===own()&&api.state().alerts;
 }
 function missedEvent(op,uid,id){
  const grantHash=inbound[uid]?.grantHash;
  if(missedEnabled()&&friend(uid)&&short(id)&&long(grantHash))return native(op,{id,grantHash});
 }
 const missedRead=(uid,id)=>missedEvent('pushMissedRead',uid,id);
 const handledCall=(uid,id)=>missedEvent('pushCallHandled',uid,id);
 async function loadMissed(fresh=false){
  if(!missedEnabled())return;
  if(fresh){missedRetry=0;missedLoaded=false;clearTimeout(missedTimer);}
  if(missedJob){if(fresh)missedJob.again=true;return;}
  if(missedLoaded)return;
  const job=missedJob={};
  const active=()=>missedJob===job&&missedEnabled();
  let saved=false;
  try{
   const result=await native('pushMissed');
   if(!active()||!result.ok||!Array.isArray(result.items))return;
   saved=true;
   for(const row of result.items){
    if(!active())return;
    if(!short(row?.id)||!long(row.grantHash)||!Number.isSafeInteger(row.at)||row.at<=0||row.at>Date.now()+5000)continue;
    const uid=peer(row.grantHash);
    if(!uid)continue;
    if(!await importMissedCall({uid,sid:row.id,at:row.at,video:row.video===true})){saved=false;continue;}
    if(!active()||peer(row.grantHash)!==uid)return;
    if(!(await missedEvent('pushMissedStored',uid,row.id))?.ok)saved=false;
   }
  }catch{saved=false;}
  finally{
   if(missedJob===job){
    missedJob=null;missedLoaded=saved;
    if(job.again)loadMissed(true);
    else if(!saved&&missedRetry<3)missedTimer=setTimeout(loadMissed,[1000,5000,15000][missedRetry++]);
   }
  }
 }
 function missedTap(action,from){
  // During cold start init() runs just before the first profile render.
  // A tap on the notification itself is navigation only.
  clearTimeout(tapTimer);
  const owner=target,until=Math.min(action.until,Date.now()+8000);
  let tried=false;
  function start(){
   if(!missedEnabled()||target!==owner||action.profile!==own()||!android.foreground||
      peer(action.grantHash)!==from||Date.now()>=action.until||waiting||handoff||answer||
      S.call||S.writing||recording||dialog.open||voiceModel?.incoming||voiceModel?.call)return;
   if(host.hidden){if(Date.now()<until)tapTimer=setTimeout(start,100);return;}
   if(action.kind==='missed'){historyCalls();return;}
   if(mutedAnswer())return;
   const i=byUid.get(from);
   if(Date.now()<until&&(!voiceActions||!api.voice()||!online(i)&&!can(i))){
    if(!tried)tried=api.pushConnect?.(from)===true;
    tapTimer=setTimeout(start,200);return;
   }
   android.runCallback(action,()=>{
    acknowledgeMissedCall(from,action.id);
    requestCall(dm(i),false,null,action);
   });
  }
  tapTimer=setTimeout(start,0);
 }
 const stage=value=>android?.pushStage?.(value);
 let claim=null;
 const mutedAnswer=()=>['dnd','invisible'].includes(api.state().me?.presence);
 function clearAnswer(){
  clearTimeout(answer?.timer);
  answer=null;
 }
 function remaining(a){
  return Math.min(a.until-Date.now(),a.deadline-(globalThis.performance?.now()??Date.now()));
 }
 // A cold WebView can consume the tap before connectFriends() has created
 // the network. Retry only the same friend's control link and wake receipt.
 // Never enqueue another push, open the microphone or extend the call here.
 function retryAnswer(a){
  if(answer!==a)return;
  const left=remaining(a);
  if(left<=0){
   clearAnswer();stage('late');
   if(android?.foreground&&!voiceModel?.incoming&&!S.call)toast('Время ожидания звонка истекло.');
   return;
  }
  if(signal.aborted||!target||!friend(a.from)||peer(a.grantHash)!==a.from||
     own()!==a.profile||target!==a.target||S.call||voiceModel?.call||
     mutedAnswer()){
   clearAnswer();stage('cancel');return;
  }
  a.timer=setTimeout(()=>retryAnswer(a),Math.min(1250,Math.ceil(left)));
  if(android?.foreground)announceAnswer();
 }
 function announceAnswer(){
  const a=answer;
  if(!a||remaining(a)<=0||!friend(a.from)||!android?.foreground||a.scheduled||mutedAnswer()||
     !target||target!==a.target||own()!==a.profile||peer(a.grantHash)!==a.from||signal.aborted)return;
  const now=performance.now();
  if(api.pushPeer(a.from)){
   if(a.signalled!==undefined&&now-a.signalled<1200)return;
   if(a.signalled!==undefined&&(a.presence===undefined||now-a.presence>=5000)){
    a.presence=now;api.pushPresence?.(a.from);
   }
   if(api.pushRoute(a.from,{wakeAnswered:a.id})){
    a.signalled=now;stage('signalled');
   }
  }else if(now>=(a.dialAt||0)){
   // An uninitialised SDK does not count as an outbound attempt.
   const started=api.pushConnect?.(a.from)===true;
   a.dialAt=now+(started?5000:1000);
   stage(started?'dialling':'waiting');
  }
 }
 function opened(){
  if(!ready||signal.aborted||!android)return;
  if(!target){stage('profile');return;}
  const action=android.foreground&&android.takePushOpen();
  if(action&&short(action.id)&&action.until>Date.now()){
   const from=peer(action.grantHash);
   if(action.kind==='message'&&history.owns(action.grantHash)){history.open(action.id);pull();}
   else if(!from||!friend(from)){stage('friend');return;}
   else if(action.kind==='message'){openThread=from;pull();}
   else if((action.kind==='missed'||action.kind==='callback')&&missedEnabled()){
    missedTap(action,from);return;
   }
   if(action.kind==='call'&&action.until<=Date.now()+37000){
    clearAnswer();
    answer={from,id:action.id,grantHash:action.grantHash,until:action.until,profile:own(),target,
     deadline:performance.now()+Math.max(0,Math.min(32000,action.until-Date.now()))};
    stage('waiting');retryAnswer(answer);
    if(!voiceModel?.incoming&&!dialog.open)toast('Подключаем звонок…');
   }
  }
  if(answer&&remaining(answer)<=0){clearAnswer();stage('late');}
  if(answer)announceAnswer();
  onRing(voiceModel?.incoming);
  if(android.foreground&&openThread&&friend(openThread)&&!dialog.open&&!S.call&&!S.writing){
   const id=openThread;openThread='';room(dm(byUid.get(id)));
  }
 }
 function approved(ring){
  return !!(answer&&!mutedAnswer()&&ring?.personal&&ring.id===answer.from&&ring.sid===answer.id&&
   !signal.aborted&&android?.foreground&&target&&target===answer.target&&own()===answer.profile&&remaining(answer)>0&&
   friend(answer.from)&&peer(answer.grantHash)===answer.from);
 }
 function acceptExact(ring){
  if(!ring?.personal||voiceModel?.incoming?.sid!==ring.sid||voiceModel.incoming.id!==ring.id||
     S.call||voiceModel.call||signal.aborted||!friend(ring.id)||!target||mutedAnswer())return;
  if(phoneCallAction(ring.sid,'answer')){
   if(answer?.id===ring.sid&&answer.from===ring.id)clearAnswer();
   claim=null;stage('accepted');
  }else stage('busy');
 }
 async function claimAnswer(ring){
  // The Android activity may have focus before the WebView gets its first
  // tap. Only Android can confirm an actual, still-valid lock-screen answer.
  if(!android?.pushCapabilities?.claim||!android.visible||!ready||!target||signal.aborted||mutedAnswer()||
     !ring?.personal||!friend(ring.id)||!short(ring.sid)||S.call||voiceModel?.call||claim?.id===ring.sid)return;
  const grantHash=inbound[ring.id]?.grantHash;
  if(!long(grantHash))return;
  const check=claim={id:ring.sid,grantHash};
  const started=performance.now(),wall=Date.now(),profile=own(),recipient=target;
  const res=await native('pushClaim',{id:ring.sid,grantHash});
  if(claim!==check)return;
  claim=null;
  if(!res.ok||performance.now()-started>=500||Date.now()-wall>=500||Date.now()<wall||
     !android.visible||profile!==own()||target!==recipient||peer(grantHash)!==ring.id)return;
  acceptExact(ring);
 }
 function onRing(incoming){
  if(!incoming?.personal)return;
  if(!approved(incoming)){
   if(answer&&incoming.sid!==answer.id)stage('mismatch');
   claimAnswer(incoming);
   return;
  }
  if(answer.scheduled)return;
  const choice=answer;
  choice.scheduled=true;stage('ring');
  queueMicrotask(()=>{
   choice.scheduled=false;
   if(answer!==choice||!approved(voiceModel?.incoming))return;
   acceptExact(incoming);
  });
 }
 function linked(job){
  return api.pushPeer(job.id,job.slot)&&online(job.index);
 }
 function current(job){
  return waiting===job&&!signal.aborted&&!voiceModel?.call&&!voiceModel?.incoming&&!voiceModel?.elsewhere&&
   job.profile===own()&&rooms[job.key]?.kind==='direct'&&rooms[job.key].dm===job.index&&
   people[job.index]?.uid===job.id&&friend(job.id)&&route(job.id)===job.cap;
 }
 function dialing(){
  return waiting&&{sid:waiting.ref.id,key:waiting.key,video:waiting.video,answered:!!waiting.answered};
 }
 function probe(job){
  if(!linked(job))return false;
  job.proof=chatStore.nonce();job.probed=Date.now();
  return api.pushRoute(job.id,{wakeCheck:job.proof});
 }
 function clearDial(job){
  if(waiting!==job)return;
  waiting=null;clearTimeout(job.timer);clearTimeout(job.expiry);clearTimeout(job.recheck);
  if(!signal.aborted&&typeof queueVoiceRender==='function')queueVoiceRender();
 }
 function retire(job){
  if(!job?.queued||job.retired)return;
  job.retired=true;
  const cancelRequest={...job.ref,op:'cancel'};
  out(cancelRequest).then(r=>{
   if(!r.ok&&r.retryable!==false&&r.error!=='http429'&&job.until>Date.now()+1200)
    setTimeout(()=>{if(!signal.aborted&&job.until>Date.now())out(cancelRequest);},750);
  });
 }
 function cancel(sid){
  const job=waiting;if(!job||sid&&job.ref.id!==sid)return;
  clearDial(job);retire(job);
  if(!signal.aborted&&S.dialog==='pushDial')dismiss();
 }
 function voiceState(call){
  if(waiting&&!current(waiting))cancel();
  if(!handoff||call?.sid===handoff.ref.id&&call.phase==='outgoing')return;
  const completed=handoff;handoff=null;retire(completed);
 }
 function finish(text){
  cancel();
  if(text)toast(text);
 }
 function direct(job){
  if(!current(job)||!linked(job))return;
  if(remaining(job)<=0)return finish('Нет ответа');
  // A relay cancel also revokes the phone's still-pending answer. Preserve
  // it through cold start until direct acceptance or the end of this call.
  clearDial(job);
  if(S.dialog==='pushDial')dismiss();
  if(job.video&&!job.queued){dialPreview(job.key,'out',null,[job.index],job.mic,job);return;}
  if(job.queued)handoff=job;
  const start=()=>beginVoice(job.key,job.video,null,[job.index],job.mic,job.ref.id,job.until,job.slot,job.deadline);
  if(!(job.callback?android.runCallback(job.callback,start):start())){
   voiceState(null);toast('Не удалось установить голосовую связь.');
  }
 }
 async function advance(poll=false){
  const job=waiting;
  if(!job||!job.sent)return;
  if(job.answered&&linked(job)&&current(job))return direct(job);
  if(!current(job)){cancel();return;}
  if(remaining(job)<=0)return finish('Нет ответа');
  const connected=linked(job);
  if(!connected&&Date.now()-(job.lastDial||0)>=5500){
   job.lastDial=Date.now();api.pushConnect?.(job.id);
  }
  if(connected&&job.cap.checkVoice&&!job.live&&(!job.proof||Date.now()-job.probed>=1500))probe(job);
  if(job.checking||!poll&&(!connected||job.cap.checkVoice&&!job.live))return;
  // A burst of presence changes must not multiply status requests.
  if(job.nextCheck>Date.now())return;
  job.nextCheck=Date.now()+3500;
  job.checking=true;
  const state=await out({...job.ref,op:'status'});job.checking=false;
  if(!current(job)||!state.ok)return;
  if(state.state!=='pending'||remaining(job)<=0)return finish(state.state==='ack'?'Вызов отклонён':'Вызов завершён');
  if(!job.cap.checkVoice||job.live)direct(job);
 }
 async function wake(job,checkLink){
  if(!current(job))return;
  const {cap,ref}=job;
  if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
  if(remaining(job)<=0)return finish('Нет ответа');
  clearTimeout(job.recheck);
  // Recover the silent channel in parallel with the one push invitation.
  // The normal 95 s dead-link timeout exceeds the entire 32 s call window.
  checkLink?.();
  try{
   const request=await seal(cap,'call',ref.id,job.until,job.video?{call:true,video:true}:{call:true});
   if(!current(job))return;
   if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
   // The first POST may have committed even if Windows lost the response.
   // Reuse the exact envelope. A second recovery attempt waits out the
   // relay's 12s dispatch lease without extending the invitation.
   const started=Date.now();
   let result;
   for(let attempt=0;attempt<3;attempt++){
    if(!current(job))return;
    if(remaining(job)<=0)return finish('Нет ответа');
    if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
    job.queued=true;
    result=await out(request);
    if(!current(job))return;
    if(result.ok||result.retryable===false||result.error==='http429'||attempt===2)break;
    const delay=attempt===0?750:Math.max(1500,started+12800-Date.now());
    if(delay+2200>=remaining(job))break;
    await new Promise(resolve=>setTimeout(resolve,delay));
   }
   if(!result.ok){
    if(job.startedOnline&&linked(job)&&job.live)return direct(job);
    return finish(result.error==='http429'?'Много запросов. Повторите звонок через минуту.':'Не удалось оповестить телефон.');
   }
   if(result.state!=='pending')return finish(result.state==='ack'?'Вызов отклонён':'Вызов завершён');
   job.sent=true;
   const check=async()=>{
    if(waiting!==job)return;
    await advance(true);
    if(waiting===job)job.timer=setTimeout(check,3500);
   };
   await advance();
   if(waiting===job)job.timer=setTimeout(check,3500);
  }catch{if(waiting===job)finish('Нет связи с сервисом уведомлений.');}
 }
 function dial(k,video,startedOnline=false,callback=null){
  const r=rooms[k],index=r?.dm,id=people[index]?.uid,cap=route(id);
  if(!cap||r.kind!=='direct'||waiting||S.call||voiceModel?.call||voiceModel?.incoming||voiceModel?.elsewhere)return;
  const ref={id:chatStore.nonce(),target:cap.target,grant:cap.grant};
  const job={ref,cap,key:k,id,index,video,startedOnline,callback,profile:own(),mic:joinWithMic(),until:Date.now()+32000,
   deadline:(globalThis.performance?.now()??Date.now())+32000};
  present('pushDial',video?'Видеозвонок':'Аудиозвонок',
   '<div class="outgoing">'+threadImage(k,88)+'<h2>'+esc(r.name)+'</h2><p>Вызываем телефон…</p><button class="btn halt" '+act('cancelDial30',ref.id)+'>'+icon('PhoneOff',18)+'Отменить</button></div>','','form-sheet');
  waiting=job;
  if(typeof queueVoiceRender==='function')queueVoiceRender();
  job.expiry=setTimeout(()=>{if(waiting===job)finish('Нет ответа');},32000);
  // Presence can outlive a dismissed WebView. Probe only a confirmed,
  // opted-in phone that advertised support. A probe never rings or opens input.
  const checkLink=api.pushWatch?.(id);
  if(startedOnline&&linked(job)){
   probe(job);
   if(waiting!==job)return;
   // A single lost peer check must not turn a live call into a cloud
   // invitation. Repeat the same challenge once within the existing grace.
   const proof=job.proof;
   job.recheck=setTimeout(()=>{
    if(proof&&current(job)&&job.proof===proof&&!job.queued&&linked(job)&&remaining(job)>0)
     api.pushRoute(id,{wakeCheck:proof});
   },600);
   job.timer=setTimeout(()=>wake(job,checkLink),1600);return;
  }
  wake(job,checkLink);
 }
 function destroy(){
  resetMissed();
  cancel();voiceState(null);clearAnswer();claim=null;ready=false;clearTimeout(retry);clearTimeout(slowTimer);
  for(const finish of pendingReads.values())finish();
  clearTimeout(pullRetry);history.clear();media.clear();
  for(const tag of jobs.keys())forget(tag);
 }
 return {init,history,media,cards,reply,localStyle,retire,noticeStored,can,hello,received,refresh,settingsRow,offerSetup,toggle,offer,forget,seen,missedRead,handledCall,dial,dialing,cancel,onRing,approved,voiceState,destroy,callStatus,
  missingRoute:i=>!!endpoint()&&friend(people[i]?.uid)&&!can(i),
  canCheck:i=>!!route(people[i]?.uid)?.checkVoice&&api.pushPeer(people[i].uid)};
})();
