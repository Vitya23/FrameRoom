// Personal attachments have their own encrypted documents. The mailbox gets
// only a sealed reference. No reader token or key enters the chat catalog.
function createMediaDelivery({request,save,short,long,secret,hash,key,toHex,enc,life,routeFor,queued}){
 const part=512*1024,skew=5000,records=new Map(),inFlight=new Map(),closing=new Set();
 let generation=0,chain=Promise.resolve(),quota=0,knownAt=0,lastNotice=0;
 function level(){return Date.now()-knownAt<3600000?quota:0;}
 function status(){
  return [
   'Фото, голосовые и файлы до 8 МБ могут ждать второе устройство до 3 суток. При прямой передаче копия в базе не нужна.',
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
  for(const [k,v] of records)if(v.until<=Date.now())records.delete(k);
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
      !v.slots||!Object.values(v.slots).every(long))continue;
   records.set(v.peer+v.msg,v);
  }
 }
 function data(){
  prune();
  if(knownAt||records.size)return {level:quota,at:knownAt,records:[...records.values()]};
 }
 function clear(){
  generation++;records.clear();inFlight.clear();quota=knownAt=0;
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
  if(v&&(!auth||auth.target!==v.target||await hash(auth.grant)!==v.grantHash))v=null;
  if(!active(gen))throw Error('Closed');
  // On a fresh session, a previously accepted message can get an ACK by
  // resubmitting only its sealed reference. Never re-upload accepted bytes.
  if(v?.ready)return v;
  if(!queued(peer,msg,role))throw Error('Stale upload');
  if(!v)checkLevel(kind,size);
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
  // Persist the exact encryption inputs before posting the first part.
  // A restarted upload can reuse them only with the identical plaintext.
  if(v.digest!==sum||v.size!==raw.length||v.iv.length!==Math.ceil(size/part))throw Error('Changed source');
  const live=()=>active(gen)&&records.get(token)===v&&v.until>Date.now()&&routeFor(peer,v.origin)===auth&&
    Object.keys(v.slots).some(s=>s!=='mirror'&&queued(peer,msg,s));
  await save();
  const readers=await Promise.all(Object.values(v.slots).map(hash));
  if(!live())throw Error('Closed');
  let response=note(await request({op:'mediaStart',target:auth.target,grant:auth.grant,id:v.id,
   secret:v.secret,readers,size,until:v.until,kind}));
  if(response.state==='pending'){
   const cipher=await key(v.key);
   for(let index=0;index<v.iv.length;index++){
    if(!live())throw Error('Closed');
    const iv=Uint8Array.from(v.iv[index].match(/../g),s=>parseInt(s,16));
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(v,index)},cipher,
     raw.subarray(index*part,(index+1)*part));
    const sealed=new Uint8Array(12+data.byteLength);
    sealed.set(iv);sealed.set(new Uint8Array(data),12);
    if(!live())throw Error('Closed');
    response=note(await request({op:'mediaPut',id:v.id,secret:v.secret,index,body:b64(sealed)}));
    if(response.state==='ready')break;
   }
  }
  if(!active(gen)||!['ready','ack'].includes(response.state))throw Error('Incomplete upload');
  v.ready=true;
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
   const cipher=await key(v.key);
   for(let index=0;index*part<v.size;index++){
    if(!current())throw Error('Closed');
    const result=note(await request({op:'mediaGet',id:v.id,secret:v.reader,index}));
    const n=Math.min(v.size-index*part,part);
    if(typeof result.body!=='string'||result.body.length!==Math.ceil((n+28)*4/3))throw Error('Wrong size');
    const sealed=bytes(result.body);
    if(sealed.length!==n+28)throw Error('Invalid attachment');
    const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12),additionalData:aad(v,index)},
     cipher,sealed.subarray(12));
    raw.set(new Uint8Array(data),index*part);
   }
  }
  if(await digest(raw)!==v.digest||!current())throw Error('Incomplete attachment');
  return raw;
 }
 async function ack(v,reader=v?.reader){
  if(!v||!short(v.id)||!long(reader)||signal.aborted)return false;
  const result=await request({op:'mediaAck',id:v.id,secret:reader});
  return result.ok&&result.state==='ack';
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
  v.published=true;
  await save();
 }
 function direct(peer,msg,role){
  const v=records.get(peer+msg);
  if(!v?.slots[role]||role==='friend'&&v.published)return;
  if(!v.ready){
   v.unused??=[];
   if(!v.unused.includes(role))v.unused.push(role);
   return;
  }
  release({...v,reader:v.slots[role]});
  if(role==='friend'&&v.slots.mirror)release({...v,reader:v.slots.mirror});
 }
 return {load,data,clear,level,status,upload,valid,download,ack,release,direct,publishing};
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
