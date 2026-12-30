// Personal attachments have their own encrypted documents. The mailbox gets
// only a sealed reference. No reader token or key enters the chat catalog.
function createMediaDelivery({request,save,short,long,secret,hash,key,toHex,enc,life,routeFor,queued,sendReceipt,sendReady,onSharedReady}){
 const part=512*1024,skew=5000,records=new Map(),inFlight=new Map(),closing=new Set();
 const verifyReady=new WeakSet();
 let generation=0,chain=Promise.resolve(),quota=0,knownAt=0,lastNotice=0;
 let blockedUntil=0;
 function resetTransport(){blockedUntil=0;}
 function deferTransfer(){
  if(Date.now()-lastNotice>=12000){
   lastNotice=Date.now();
   toast('Загрузка прервалась. Повторим позже с места обрыва. Для прямой передачи откройте оба приложения.');
  }
  throw Object.assign(Error('Transfer interrupted'),{resumeAt:blockedUntil});
 }
 function level(){return Date.now()-knownAt<3600000?quota:0;}
 function status(){
  return [
   'Личные вложения до 8 МиБ сначала передаются напрямую. Через 15 минут или при выходе недостающие копии могут ждать второе устройство в базе до 3 суток.',
   'Фото сжимаются сильнее. Изображения больше 512 КБ передаются напрямую.',
   'Файлы больше 1 МиБ передаются при прямом подключении.',
   'Фото и файлы передаются напрямую. Для голосовых ещё есть резерв.',
   'Временная загрузка вложений приостановлена. Подключите устройства одновременно для прямой передачи.'
  ][level()];
 }
 function hint(){
  if(Date.now()-lastNotice<12000)return;
  lastNotice=Date.now();
  toast('Вложение сохранено на устройстве. Передадим его при прямом подключении.'+(level()?' '+status():''));
 }
 function limited(){hint();throw Object.assign(Error('Direct transfer required'),{directOnly:true});}
 const active=gen=>!signal.aborted&&gen===generation;
 function prune(){
  for(const [k,v] of records)if(v.until<=Date.now()||v.done)records.delete(k);
 }
 function load(state){
  if(!state)return;
  if(Number.isInteger(state.level)&&state.level>=0&&state.level<=4&&Number.isSafeInteger(state.at)){
   quota=state.level;knownAt=state.at;
  }
  for(const v of state.records||[]){
   if(records.size>=256)break;
   if(!short(v?.id)||!short(v.peer)||!short(v.msg)||!long(v.key)||!long(v.secret)||!long(v.digest)||
      !['friend','history'].includes(v.origin)||!long(v.target)||!long(v.grantHash)||
      !Number.isSafeInteger(v.until)||v.until<=Date.now()||v.until>Date.now()+life+skew||
      !Array.isArray(v.iv)||!v.iv.every(s=>/^[0-9a-f]{24}$/.test(s))||
      !v.slots||!Object.values(v.slots).every(long)||
      v.partner!==undefined&&!long(v.partner)||v.offer!==undefined&&!long(v.offer))continue;
   records.set(v.peer+v.msg,v);
  }
 }
 function data(){
  prune();
  if(knownAt||records.size)return {level:quota,at:knownAt,records:[...records.values()]};
 }
 function clear(){
  generation++;records.clear();inFlight.clear();quota=knownAt=0;resetTransport();
 }
 function checkLevel(kind,size){
  const l=level();
  if(l>=4||l>=3&&kind!=='voice'||l>=2&&kind==='file'&&size>1048576||l>=1&&kind==='photo'&&size>part)limited();
 }
 function note(r){
  if(Number.isInteger(r?.level)&&r.level>=0&&r.level<=4){
   const old=level();
   quota=r.level;knownAt=Date.now();
   if(old!==quota)save().catch(()=>{});
  }
  if(r?.state==='limited'||['http400','http404','http413','http429','http403'].includes(r?.error))limited();
  if(!r?.ok)throw Error('Attachment relay unavailable');
  return r;
 }
 function b64(bytes){
  let s='';
  for(let p=0;p<bytes.length;p+=8192)s+=String.fromCharCode(...bytes.subarray(p,p+8192));
  return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 }
 function bytes(s){
  const raw=atob(s.replaceAll('-','+').replaceAll('_','/')),out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  return out;
 }
 function digest(data){return crypto.subtle.digest('SHA-256',data).then(toHex);}
 const aad=(v,i)=>enc.encode(['fr-media-v1',v.id,v.msg,v.digest,v.size,v.until,i].join(':'));
 // A direct DM carries a one-file upload capability beside the message.
 // Each participant keeps its private reader and shares only its hash.
 // No mailbox grant or account key goes over the chat or into its catalog.
 async function prepare(peer,msg,raw,at){
  const until=at+life;
  const dest=routeFor(peer,'history'),token=peer+msg,gen=generation;
  if(dest?.media!==1||!queued(peer,msg,'history')||!Number.isSafeInteger(until)||
     until<=Date.now()||until>Date.now()+life+skew)return;
  prune();
  let v=records.get(token);
  if(!v){
   if(records.size>=256||inFlight.has(token))return;
   const reader=secret(),offer=await hash(reader),sum=await digest(raw);
   if(!active(gen)||dest!==routeFor(peer,'history')||!queued(peer,msg,'history')||
      records.has(token)||inFlight.has(token))return;
   v={peer,msg,origin:'history',target:dest.target,grantHash:dest.grantHash,offer,
    id:chatStore.nonce(),secret:secret(),key:secret(),size:raw.length,digest:sum,until,slots:{history:reader},
    iv:Array.from({length:Math.ceil(raw.length/part)},()=>toHex(crypto.getRandomValues(new Uint8Array(12))))};
   records.set(token,v);
  }
  if(!v.offer||v.guest||v.started||v.ready||v.grantHash!==dest.grantHash)return;
  await save();
  if(!active(gen)||v!==records.get(token)||v.started)return;
  const {id,secret:upload,key,iv,digest:sum,until:deadline,offer}=v;
  return {id,secret:upload,key,iv,digest:sum,until:deadline,offer};
 }
 async function join(peer,msg,ticket,raw,at){
  const dest=routeFor(peer,'history'),token=peer+msg,gen=generation;
  if(!ticket||dest?.media!==1||!raw?.length||!short(ticket.id)||!long(ticket.secret)||
     !long(ticket.key)||!long(ticket.offer)||!long(ticket.digest)||
     !Number.isSafeInteger(at)||!Number.isSafeInteger(ticket.until)||ticket.until<=Date.now()||ticket.until!==at+life||
     ticket.until>Date.now()+life+skew||!Array.isArray(ticket.iv)||
     ticket.iv.length!==Math.ceil(raw.length/part)||
     !ticket.iv.every(i=>typeof i==='string'&&/^[a-f0-9]{24}$/.test(i))||
     new Set(ticket.iv).size!==ticket.iv.length)return;
  prune();
  if(records.size>=256||records.has(token)||inFlight.has(token)||await digest(raw)!==ticket.digest)return;
  const {id,secret:upload,key,iv,digest:sum,until,offer}=ticket;
  const reader=secret(),local=await hash(reader);
  if(!active(gen)||dest!==routeFor(peer,'history')||records.has(token)||inFlight.has(token))return;
  records.set(token,{peer,msg,origin:'history',target:dest.target,grantHash:dest.grantHash,
   id,secret:upload,key,iv,digest:sum,size:raw.length,until,slots:{history:reader},
   partner:offer,offer:local,guest:true});
 }
 function joined(peer,msg){
  const v=records.get(peer+msg);
  if(v?.guest)return {id:v.id,msg,reader:v.offer};
 }
 function confirm(peer,reply){
  if(!reply||!short(reply.msg)||!short(reply.id)||!long(reply.reader))return;
  const v=records.get(peer+reply.msg);
  if(!v?.offer||v.guest||v.id!==reply.id||v.started||v.partner||v.offer===reply.reader)return;
  v.partner=reply.reader;
  if(v.unused?.includes('history'))direct(peer,reply.msg,'history');
  return save();
 }
 // A hint can bring forward an existing retry, never create a new upload
 // or authorize a reference. Verify with the original grant in mediaStart.
 function available(peer,msg,id){
  const v=records.get(peer+msg);
  if(v?.partner&&v.id===id&&!v.remoteReady&&!v.ready){
   v.remoteReady=true;
   verifyReady.add(v);
   onSharedReady?.(peer,msg);
   return save();
  }
 }
 // A direct save can race the other participant's scheduled upload.
 // Forward a receipt for exactly that file, allowing just that reader to close.
 async function saved(peer,msg,id,reader){
  const v=records.get(peer+msg);
  if(!v?.offer||v.id!==id||!long(reader))return;
  const proof=await hash(reader);
  if(records.get(peer+msg)!==v)return;
  if(!v.partner)await confirm(peer,{msg,id,reader:proof});
  if(proof!==v.partner||records.get(peer+msg)!==v)return;
  v.saved=reader;
  if(v.ready)release({...v,reader});
  await save();
 }
 // Only one file is uploaded at a time. Requests for the same message
 // from the friend and the sender's other device share this exact object.
 function upload(peer,msg,role,dest,until){
  const token=peer+msg;
  let pending=inFlight.get(token);
  if(!pending){
   const gen=generation;
   pending=chain.then(()=>send(peer,msg,role,dest,until,gen));
   chain=pending.catch(()=>{});
   inFlight.set(token,pending);
   chain.then(()=>{if(inFlight.get(token)===pending)inFlight.delete(token);});
  }
  return pending.then(v=>{
   if(!v.slots[role])limited();
   const m=chatStore.accountHistory.source(peer,msg);
   if(!m?.file||m.file.size!==v.size)throw Error('Missing source');
   const {id,key,digest,size,until}=v,{file,voice,levels,transcript}=m;
   return {id,msg,key,digest,size,until,file,voice,levels,transcript,reader:v.slots[role],
    mirror:role==='friend'?v.slots.mirror:undefined};
  });
 }
 async function send(peer,msg,role,dest,until,gen){
  const token=peer+msg,store=chatStore.accountHistory;
  const m=store.source(peer,msg);
  if(!active(gen)||!m?.file||!dest||until<=Date.now())throw Error('Stale upload');
  const {size,type}=m.file;
  const kind=m.voice?'voice':chatStore.images.includes(type)?'photo':'file';
  prune();
  let v=records.get(token);
  // Both outgoing jobs can retry a single interrupted upload. Its original
  // authenticated route is part of the server manifest and cannot change.
  let auth=v&&routeFor(peer,v.origin);
  if(v&&(!auth||auth.target!==v.target||await hash(auth.grant)!==v.grantHash)){
   if(v.partner)limited();
   v=null;
  }
  if(!active(gen))throw Error('Closed');
  // On a fresh session, a previously accepted message can get an ACK by
  // resubmitting only its sealed reference. Never re-upload accepted bytes.
  if(v?.ready)return v;
  if(!queued(peer,msg,role))throw Error('Stale upload');
  if(size>2048&&blockedUntil>Date.now()&&!verifyReady.has(v))deferTransfer();
  if(!v||v.offer&&!v.started)checkLevel(kind,size);
  const blob=await chatStore.file(m),raw=new Uint8Array(await blob.arrayBuffer());
  const sum=await digest(raw);
  if(!active(gen)||!queued(peer,msg,role))throw Error('Closed');
  if(!v){
   if(records.size>=256)limited();
   const slots={[role]:secret()};
   if(queued(peer,msg,'history'))slots.history??=secret();
   const r=routeFor(peer,'friend');
   if(queued(peer,msg,'friend')&&r?.media===1)slots.friend??=secret();
   if(slots.friend&&r?.mirror)slots.mirror=secret();
   auth=dest;
   const grantHash=await hash(auth.grant);
   if(!active(gen)||routeFor(peer,role)!==auth)throw Error('Route changed');
   v={peer,msg,origin:role,target:auth.target,grantHash,id:chatStore.nonce(),secret:secret(),key:secret(),size,digest:sum,until,slots,
    iv:Array.from({length:Math.ceil(size/part)},()=>toHex(crypto.getRandomValues(new Uint8Array(12))))};
   records.set(token,v);
  }
  // If the friend went offline before accepting the invitation, preserve
  // the existing offline delivery and the independent reader for their PC.
  if(v.offer&&!v.partner&&!v.started&&queued(peer,msg,'friend')&&routeFor(peer,'friend')?.media===1){
   v.slots.friend=secret();
   if(routeFor(peer,'friend').mirror)v.slots.mirror=secret();
  }
  if(!v.slots[role])throw Error('Delivery already handled');
  v.started=true;
  // Persist the exact encryption inputs before posting the first part.
  // A restarted upload can reuse them only with the identical plaintext.
  if(v.digest!==sum||v.size!==raw.length||v.iv.length!==Math.ceil(size/part))throw Error('Changed source');
  const live=()=>active(gen)&&records.get(token)===v&&v.until>Date.now()&&routeFor(peer,v.origin)===auth&&
    Object.keys(v.slots).some(s=>s!=='mirror'&&queued(peer,msg,s));
  await save();
  const readers=v.partner?(v.guest?[v.partner,v.offer]:[v.offer,v.partner]):
   await Promise.all(Object.values(v.slots).map(hash));
  if(!live())throw Error('Closed');
  const start={op:'mediaStart',target:auth.target,grant:auth.grant,id:v.id,
   secret:v.secret,readers,size,until:v.until,kind};
  verifyReady.delete(v);
  let response=await request({...start,resume:true});
  // Older Workers reject unknown fields before making any database changes.
  if(!response?.ok&&response?.error==='http400'&&live())response=await request(start);
  note(response);
  if(response.state==='pending'){
   // A stale or false hint must not bypass the pause on sending file bytes.
   if(size>2048&&blockedUntil>Date.now())deferTransfer();
   const next=response.next===undefined?0:response.next;
   if(!Number.isInteger(next)||next<0||next>=v.iv.length)throw Error('Invalid upload position');
   const cipher=await key(v.key);
   for(let index=next;index<v.iv.length;index++){
    if(!live())throw Error('Closed');
    const iv=Uint8Array.from(v.iv[index].match(/../g),s=>parseInt(s,16));
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(v,index)},cipher,
     raw.subarray(index*part,(index+1)*part));
    const sealed=new Uint8Array(12+data.byteLength);
    sealed.set(iv);sealed.set(new Uint8Array(data),12);
    if(!live())throw Error('Closed');
    const result=await request({op:'mediaPut',id:v.id,secret:v.secret,index,body:b64(sealed)});
    // Repeated resets on the same large body can exhaust the shared
    // allowance. Keep the direct channel live and postpone new reservations.
    if(active(gen)&&sealed.length>2048&&!result?.ok&&['timeout','network','http408'].includes(result?.error)){
     if(v.interrupted===index){
      delete v.interrupted;
      blockedUntil=Date.now()+15*60000;
      if(!verifyReady.has(v))deferTransfer();
     }
     v.interrupted=index;
     // The other participant normally starts five seconds later. Give
     // their network a chance before repeating the same failing body.
     if(v.partner&&!v.remoteReady)
      throw Object.assign(Error('Attachment relay unavailable'),{waitForPeer:true});
    }
    response=note(result);
    delete v.interrupted;
    if(response.state==='ready')break;
   }
  }
  if(!active(gen)||!['ready','ack'].includes(response.state))throw Error('Incomplete upload');
  v.ready=true;
  if(v.saved)release({...v,reader:v.saved});
  else if(v.partner&&!v.remoteReady){
   try{sendReady?.(peer,msg,v.id);}catch{}
  }
  for(const role of v.unused||[])direct(peer,msg,role);
  await save();
  return v;
 }
 function valid(v,msg){
  if(!v||Object.keys(v).some(k=>!['id','msg','key','digest','size','until','file','voice','levels','transcript','reader','mirror'].includes(k))||
     v.msg!==msg||!short(v.msg)||!short(v.id)||!long(v.reader)||!long(v.key)||!long(v.digest)||
     v.mirror!==undefined&&!long(v.mirror)||!Number.isSafeInteger(v.until)||
     v.until<=Date.now()||v.until>Date.now()+life+skew||v.size!==v.file?.size)return false;
  const f=chatStore.asFile(v.file);
  if(!f||Object.keys(v.file).length!==3||f.name!==v.file.name||f.type!==v.file.type)return false;
  if(v.voice===undefined)return v.transcript===undefined&&v.levels===undefined;
  return Number.isInteger(v.voice)&&v.voice>=1&&v.voice<=180&&chatStore.voiceTypes.includes(f.type)&&
   (v.transcript===undefined||chatStore.clean(v.transcript,3000)===v.transcript)&&
   (v.levels===undefined||Array.isArray(v.levels)&&v.levels.length===47&&v.levels.every(n=>Number.isInteger(n)&&n>=0&&n<=24));
 }
 // Fixed, profile-local slots keep retries from exhausting a reader's
 // four attempts on an earlier part. Authenticate every restored part
 // against this message, digest, length, deadline and position.
 async function marker(v){
  return v.size>part&&chatStore.partialMedia?enc.encode(await hash([v.id,v.msg,v.reader,v.digest,v.until].join(':'))):null;
 }
 async function cached(index,tag){
  if(!tag)return;
  const data=await chatStore.partialMedia(index).catch(()=>null);
  if(data&&tag.every((n,i)=>data[i]===n))return data.subarray(tag.length);
 }
 async function forgetParts(v){
  const tag=await marker(v);
  if(!tag)return;
  for(let i=0;i*part<v.size;i++){
   if(await cached(i,tag))await chatStore.partialMedia(i,null);
  }
 }
 async function download(peer,msg,v,live){
  if(!valid(v,msg)||!live())throw Error('Invalid media');
  const gen=generation;
  const current=()=>active(gen)&&live()&&v.until>Date.now();
  const existing=chatStore.accountHistory.source(peer,msg);
  let raw;
  // A lost acknowledgement must not force a second download of a body
  // already deleted by the server.
  if(existing){
   if(existing.file?.size!==v.size)throw Error('Attachment mismatch');
   raw=new Uint8Array(await (await chatStore.file(existing)).arrayBuffer());
  }else{
   raw=new Uint8Array(v.size);
   const cipher=await key(v.key),tag=await marker(v);
   for(let index=0;index*part<v.size;index++){
    if(!current())throw Error('Closed');
    const n=Math.min(v.size-index*part,part);
    const open=sealed=>crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12),additionalData:aad(v,index)},
     cipher,sealed.subarray(12));
    const local=await cached(index,tag);
    let data=local?.length===n+28?await open(local).catch(()=>null):null;
    if(!data){
     if(!current())throw Error('Closed');
     const result=note(await request({op:'mediaGet',id:v.id,secret:v.reader,index}));
     if(typeof result.body!=='string'||result.body.length!==Math.ceil((n+28)*4/3))throw Error('Wrong size');
     const sealed=bytes(result.body);
     if(sealed.length!==n+28)throw Error('Invalid attachment');
     data=await open(sealed);
     if(tag&&current()){
      const entry=new Uint8Array(tag.length+sealed.length);
      entry.set(tag);entry.set(sealed,tag.length);
      await chatStore.partialMedia(index,entry).catch(()=>{});
     }
    }
    raw.set(new Uint8Array(data),index*part);
   }
  }
  if(await digest(raw)!==v.digest||!current())throw Error('Incomplete attachment');
  return raw;
 }
 async function ack(v,reader=v?.reader){
  if(!v||!short(v.id)||!long(reader)||signal.aborted)return false;
  const result=await request({op:'mediaAck',id:v.id,secret:reader});
  const complete=result.ok&&result.state==='ack';
  if(complete&&v.file&&reader===v.reader)await forgetParts(v).catch(()=>{});
  return complete;
 }
 // A durable receipt over the direct link can arrive after an upload began.
 // Release only the specific unused reader(s), never a pending recipient.
 function release(v){
  if(!v?.reader||closing.has(v.reader))return;
  closing.add(v.reader);
  const gen=generation;
  async function finish(n){
   if(active(gen)&&v.until>Date.now()&&n<3&&!await ack(v).catch(()=>false)){
    setTimeout(()=>finish(n+1),2000*2**n);return;
   }
   closing.delete(v.reader);
  }
  finish(0);
 }
 async function publishing(peer,msg,id){
  const v=records.get(peer+msg);
  if(!v?.ready||v.id!==id||v.unused?.includes('friend'))throw Error('Canceled delivery');
  // A direct receipt may arrive while the HTTP response is still pending.
  // The phone can already be forwarding the extra reader to its own PC.
  if(v.published)return;
  v.published=true;
  try{await save();}catch(error){v.published=false;throw error;}
 }
 function direct(peer,msg,role){
  const v=records.get(peer+msg);
  if(!v?.slots[role]||role==='friend'&&v.published)return;
  if(role==='history'&&v.partner&&!v.ready){
   if(v.remoteReady)release({...v,reader:v.slots.history});
   else try{sendReceipt?.(peer,msg,v.id,v.slots.history);}catch{}
   if(!v.started){
    v.done=true;
    return;
   }
  }
  if(!v.ready){
   v.unused??=[];
   if(!v.unused.includes(role))v.unused.push(role);
   return;
  }
  release({...v,reader:v.slots[role]});
  if(role==='friend'&&v.slots.mirror)release({...v,reader:v.slots.mirror});
 }
 return {load,data,clear,level,status,upload,valid,download,ack,release,direct,publishing,
  prepare,join,joined,confirm,saved,available,resetTransport,ready:(peer,msg)=>!!records.get(peer+msg)?.ready,
  stagger:(peer,msg)=>records.get(peer+msg)?.guest?5000:0};
}

// Photo mode makes one economical version for all recipients and local history.
// File mode keeps the original bytes. Never flatten animated pictures.
async function prepareChatPhoto(file,strong){
 if(!['image/png','image/jpeg','image/webp'].includes(file?.type))return file;
 const target=strong?500000:960000;
 if(file.size<=(strong?160000:320000))return file;
 const head=new Uint8Array(await file.slice(0,65536).arrayBuffer());
 if(file.type==='image/webp'&&head[12]===86&&head[15]===88&&(head[20]&2))return file;
 if(file.type==='image/png'&&new TextDecoder('latin1').decode(head).includes('acTL'))return file;
 const image=await createImageBitmap(file);
 try{
  if(!image.width||!image.height||image.width*image.height>64e6)throw Error('Large image');
  const canvas=document.createElement('canvas');
  let scale=Math.min(1,(strong?1440:2048)/Math.max(image.width,image.height));
  let best=file;
  for(const quality of (strong?[.76,.67,.6,.56]:[.88,.81,.75,.68])){
   if(signal.aborted)throw Error('Closed');
   canvas.width=Math.max(1,Math.round(image.width*scale));
   canvas.height=Math.max(1,Math.round(image.height*scale));
   const ctx=canvas.getContext('2d');
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   ctx.drawImage(image,0,0,canvas.width,canvas.height);
   const blob=await new Promise(ok=>canvas.toBlob(ok,'image/webp',quality));
   if(!blob||!blob.size||blob.type!=='image/webp')break;
   if(blob.size<best.size)best=blob;
   if(best.size<=target)break;
   scale*=Math.min(.9,Math.sqrt(target/best.size));
  }
  if(best===file)return file;
  return new File([best],file.name.replace(/\.[^.]{1,8}$/,'').slice(0,134)+'.webp',{type:best.type});
 }finally{image.close();}
}
