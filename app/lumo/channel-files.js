// Explicit file downloads are live offers. Inline photos use the encrypted chat history.
// The catalog and account snapshots contain
// only the display name, length and an opaque source ID. No File, path,
// stream handle or file bytes are persisted or put in the push outbox.
function createChannelFiles({self,uid,valid,nonce,friend,safeName,channel,writable,owner,members,address,lookup,emit,renderSoon,readPhoto}){
 const limit=8*1024**3,part=12288,range=24*part;
 const sources=new WeakMap(),withdrawn=new WeakSet(),saved=new WeakSet(),lost=new WeakSet(),serving=new Map(),relays=new Map();
 let current=null,stopped=false;
 const safe=s=>safeName(s).replace(/[\u007f\u202a-\u202e\u2066-\u2069]/g,'_');
 function validOffer(o){
  return !!o&&typeof o==='object'&&Object.keys(o).length===3&&valid(o.source)&&
   typeof o.name==='string'&&o.name===safe(o.name)&&Number.isSafeInteger(o.size)&&o.size>0&&o.size<=limit;
 }
 function describe(file){
  const offer={name:safe(file.name),size:file.size,source:nonce()};
  return validOffer(offer)?offer:null;
 }
 function size(bytes){
  const unit=bytes>=1024**3?3:bytes>=1024**2?2:bytes>=1024?1:0;
  return (bytes/1024**unit).toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+['Б','КиБ','МиБ','ГиБ'][unit];
 }
 // Check the original audience AND the live membership. New members cannot
 // fetch old files and membership revocation stops a transfer mid-range.
 function allowed(r,m,author,to){
  return !stopped&&r&&m&&writable(r)&&uid(m.user)===author&&author!==to&&
   validOffer(m.offer)&&m.targets.includes(to)&&members(r).includes(to)&&members(r).includes(author);
 }
 async function destination(offer){
  const {name,size}=offer;
  if(window.FrameAndroid)return window.FrameAndroid.channelDownload(name,size);
  if(window.FrameChannelDownload)return window.FrameChannelDownload(name,size);
  if(!window.showSaveFilePicker)throw Error('Unsupported');
  const handle=await window.showSaveFilePicker({suggestedName:name});
  return handle.createWritable();
 }
 const route=(job,kind,offset)=>({op:'channelFile',kind,tag:job.tag,a:job.a,id:job.m.id,
  source:job.m.offer.source,author:job.author,to:job.to,offset});
 function abort(job,reason){
  if(!job||job!==current)return;
  current=null;clearTimeout(job.timer);
  job.sink?.abort().catch(()=>{});
  if(!stopped){
   if(reason)toast(reason);
   renderSoon();
  }
 }
 function watch(job){
  clearTimeout(job.timer);
  job.timer=setTimeout(()=>abort(job,'Передача прервалась. Проверьте, что отправитель в сети, и скачайте заново.'),45000);
 }
 function request(job){
  if(job!==current||job.next>=job.m.offer.size)return;
  if(!allowed(channel(job.k),job.m,job.author,job.to))return abort(job,'Канал недоступен.');
  job.end=Math.min(job.next+range,job.m.offer.size);
  const p=route(job,'get',job.next);
  const primary=owner(channel(job.k));
  job.via=job.author;
  if(!friend(job.author)||!emit(job.author,p)){
   job.via=primary;
   if(primary===self()||primary===job.author||!emit(primary,p))
    return abort(job,'Отправитель недоступен. Попробуйте, когда он будет в сети.');
  }
  watch(job);
 }
 async function download(k,m){
  if(current)return toast('Сначала завершите текущее скачивание.');
  const r=channel(k),author=m&&uid(m.user),to=self();
  if(!r?.messages.includes(m)||!allowed(r,m,author,to))return toast('Файл недоступен.');
  const job=current={k,m,to,author,a:address(k),tag:nonce(),next:0,written:0,chain:Promise.resolve(),paint:0};
  try{
   const sink=await destination(m.offer);
   if(current!==job){await sink.abort();return;}
   job.sink=sink;lost.delete(m);
   renderSoon();request(job);
  }catch(e){
   abort(job,e?.name==='AbortError'?'':'Файл не сохранён. Выберите новое имя и проверьте свободное место.');
  }
 }
 function take(job,p){
  if(!job.sink||p.offset!==job.next||p.offset>=job.end||job.closing)return;
  const count=Math.min(part,job.m.offer.size-job.next);
  if(typeof p.data!=='string'||p.data.length!==4*Math.ceil(count/3))return;
  let bytes;
  try{
   if(Uint8Array.fromBase64)bytes=Uint8Array.fromBase64(p.data);
   else{
    const raw=atob(p.data);
    bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
   }
  }catch{return;}
  if(bytes.length!==count)return;
  job.next+=count;
  watch(job);
  job.chain=job.chain.then(async()=>{
   if(current!==job)return;
   if(!allowed(channel(job.k),job.m,job.author,job.to))return abort(job,'Канал недоступен.');
   await job.sink.write(bytes);
   if(current!==job)return;
   job.written+=count;
   if(job.written===job.m.offer.size){
    job.closing=true;
    await job.sink.close();
    if(current!==job)return;
    saved.add(job.m);current=null;clearTimeout(job.timer);
    renderSoon();toast('Файл сохранён.');
   }else{
    if(Date.now()-job.paint>500){job.paint=Date.now();renderSoon();}
    // Request the next range only once this range has been written to disk.
    if(job.written===job.end)request(job);
   }
  }).catch(()=>abort(job,'Не удалось записать файл. Проверьте свободное место.'));
 }
 // Wait for backpressure on the existing authenticated data channel. A
 // request grants at most one range, including for a forwarding group owner.
 async function send(reply,packet,live){
  const until=Date.now()+30000;
  while(live()){
   if(reply(packet))return true;
   if(Date.now()>=until)break;
   await new Promise(resolve=>setTimeout(resolve,15));
  }
  return false;
 }
 async function serve(p,m,reply,k,photo){
  // Older Android clients can only request a download. Read a previously
  // delivered inline image only for the authorized range request below.
  let file=sources.get(m);
  // Another installation of the author may have only the card. Let the
  // actual source reply, unless this installation withdrew the offer.
  if(!file&&!photo){if(withdrawn.has(m))reply({...p,kind:'gone'});return;}
  if(serving.has(p.to)||serving.size>=6)return;
  const live=()=>serving.get(p.to)===p&&(photo||sources.get(m)===file)&&allowed(channel(k),m,p.author,p.to);
  serving.set(p.to,p);
  try{
   if(photo){
    file=await readPhoto?.(photo);
    if(!file||file.size!==m.offer.size)throw Error('Missing image');
    if(!live())return;
   }
   const end=Math.min(file.size,p.offset+range);
   const buffer=new Uint8Array(await file.slice(p.offset,end).arrayBuffer());
   if(buffer.length!==end-p.offset)throw Error('Source changed');
   for(let offset=p.offset;offset<end;offset+=part){
    const start=offset-p.offset;
    const bytes=buffer.subarray(start,start+part);
    const data=bytes.toBase64?bytes.toBase64():btoa(String.fromCharCode(...bytes));
    if(!await send(reply,{...p,kind:'part',offset,data},live)){
     if(!stopped&&withdrawn.has(m))reply({...p,kind:'gone',offset});
     return;
    }
   }
  }catch{
   if(sources.get(m)===file){sources.delete(m);withdrawn.add(m);}
   if(!stopped)reply({...p,kind:'gone'});
   renderSoon();
  }finally{if(serving.get(p.to)===p)serving.delete(p.to);}
 }
 // For two group members who are not friends, relay the requested range
 // through the owner. Never accept data without a matching open request.
 function forward(p,m,k,reply){
  if(relays.has(p.to)||relays.size>=6)return;
  const job={p,next:p.offset,end:Math.min(m.offer.size,p.offset+range),reply,chain:Promise.resolve()};
  const done=()=>{
   if(relays.get(p.to)===job)relays.delete(p.to);
   clearTimeout(job.timer);
  };
  job.done=done;
  job.timer=setTimeout(done,40000);relays.set(p.to,job);
  if(!emit(p.author,p)){done();reply({...p,kind:'gone'});}
 }
 function receive(from,b,reply){
  const {kind,a,id,tag,source,author,to,offset}=b;
  if(stopped||!valid(id)||!valid(tag)||!valid(source)||!valid(author)||!valid(to)||
     typeof a!=='string'||a.length>112||!Number.isSafeInteger(offset)||offset<0||offset%part)return;
  const k=lookup(a),r=channel(k);
  if(!r)return;
  let m=r.messages.find(x=>x.id===id&&uid(x.user)===author);
  const photo=m?.file&&source===m.id&&!m.voice&&['image/png','image/jpeg','image/webp','image/gif'].includes(m.file.type)?m:null;
  if(photo)m={...m,offer:photoOffer(m)};
  if(!allowed(r,m,author,to)||m.offer.source!==source||offset>=m.offer.size)return;
  const me=self(),host=owner(r);
  const p={op:'channelFile',kind,tag,a,id,source,author,to,offset};
  if(kind==='get'){
   if(offset%range||from!==to&&from!==host)return;
   const back=reply||((packet)=>emit(from,packet));
   if(me===author)return serve(p,m,back,k,photo);
   if(me===host&&from===to&&me!==to)return forward(p,m,k,back);
   return;
  }
  if(kind!=='part'&&kind!=='gone')return;
  if(kind==='part'){
   if(typeof b.data!=='string'||b.data.length!==Math.ceil(Math.min(part,m.offer.size-offset)/3)*4)return;
   p.data=b.data;
  }
  if(to===me){
   const job=current;
   if(!job||job.m!==m||job.tag!==tag||job.via!==from)return;
   if(kind==='gone'){lost.add(m);return abort(job,'Файл недоступен. Попросите отправителя выбрать его заново.');}
   return take(job,p);
  }
  if(me!==host||from!==author)return;
  const job=relays.get(to);
  if(!job||job.p.tag!==tag||job.p.id!==id||job.p.a!==a||job.p.source!==source||
     job.p.author!==author||job.next!==offset||offset>=job.end)return;
  job.next=kind==='gone'?job.end:Math.min(job.end,offset+part);
  const last=job.next===job.end;
  const live=()=>relays.get(to)===job&&allowed(channel(k),m,author,to);
  job.chain=job.chain.then(async()=>{
   if(!await send(job.reply,p,live)||last)job.done();
  }).catch(job.done);
 }
 function destroy(){
  stopped=true;abort(current);serving.clear();
  for(const job of relays.values())job.done();
 }
 // A source belongs to one original offer. Never select another card by name.
 function canRestore(k,m){
  const r=channel(k);
  return !stopped&&!!r&&writable(r)&&r.messages.includes(m)&&validOffer(m?.offer)&&
   uid(m.user)===self()&&!sources.has(m);
 }
 function restore(k,m,file){
  if(!canRestore(k,m)||!file||file.size!==m.offer.size||safe(file.name)!==m.offer.name)return false;
  sources.set(m,file);withdrawn.delete(m);renderSoon();return true;
 }
 function status(m,authorOnline=false){
  if(uid(m.user)===self())return sources.has(m)?'Доступен, пока приложение открыто':'Источник недоступен';
  if(current?.m===m)return current.closing?'Сохраняем…':Math.floor(current.written*100/m.offer.size)+' %';
  if(lost.has(m))return 'Нет источника';
  return saved.has(m)?'Сохранён':authorOnline?'Автор в сети':'Отправитель должен быть в сети';
 }
 const photoOffer=m=>({name:safe(m.file.name),size:m.file.size,source:m.id});
 return {limit,size,validOffer,describe,photoOffer,canRestore,restore,share:(m,file)=>sources.set(m,file),status,
  progress:m=>current?.m===m&&current.sink?current.written:null,lost:m=>lost.has(m),
  sharing:m=>sources.has(m),stop:m=>{if(!sources.has(m)||uid(m.user)!==self())return;sources.delete(m);withdrawn.add(m);renderSoon();},
  downloading:m=>current?.m===m&&!current.closing,download,cancel:m=>{if(current?.m===m&&!current.closing)abort(current);},
  busy:()=>!!(current||serving.size||relays.size),receive,destroy};
}
