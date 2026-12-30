// Only the owner can supply a new rendition. The wire representation is
// a sequence of self-contained opaque VP8 frames, never an uploaded GIF,
// animation container, markup, file name, URL or private layer.
function portraitCodec30(){
 const limit=3*1024*1024,signature=0x46524831;
 // 2688 bytes fit with base64 and both envelopes in four UDP fragments.
 // The authenticated local session alone determines the size.
 const packetSize=session=>session?.mesh===true?2688:10240;
 function pack({side,frames}){
  const size=frames.reduce((sum,f)=>sum+6+f.bytes.length,8);
  if(size>limit)throw Error('size');
  const bytes=new Uint8Array(size),v=new DataView(bytes.buffer);
  v.setUint32(0,signature);v.setUint16(4,side);v.setUint16(6,frames.length);
  let i=8;
  for(const f of frames){
   v.setUint16(i,f.ms);v.setUint32(i+2,f.bytes.length);bytes.set(f.bytes,i+6);
   i+=6+f.bytes.length;
  }
  unpack(bytes);
  return bytes;
 }
 function unpack(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<80||bytes.length>limit)throw Error('size');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const side=v.getUint16(4),count=v.getUint16(6);
  if(v.getUint32(0)!==signature||![256,512].includes(side)||count<2||count>120||side*side*count>8000000)
   throw Error('format');
  let i=8,ms=0;
  const frames=[];
  for(let n=0;n<count;n++){
   const delay=v.getUint16(i),size=v.getUint32(i+2);i+=6;
   ms+=delay;
   if(delay<20||ms>12000||size<30||size>256*1024||i+size>bytes.length)throw Error('frame');
   const length=v.getUint32(i+16,true);
   if(v.getUint32(i)!==0x52494646||v.getUint32(i+4,true)!==size-8||
      v.getUint32(i+8)!==0x57454250||v.getUint32(i+12)!==0x56503820||
      length<10||length+(length&1)!==size-20||(bytes[i+20]&1)||
      bytes[i+23]!==0x9d||bytes[i+24]!==1||bytes[i+25]!==0x2a||
      v.getUint16(i+26,true)!==side||v.getUint16(i+28,true)!==side)throw Error('VP8');
   frames.push({end:ms,bytes:bytes.subarray(i,i+size)});i+=size;
  }
  if(i!==bytes.length)throw Error('trailing');
  return {side,ms,frames};
 }
 const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 const hash=async bytes=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
 const version=card=>hash(new TextEncoder().encode(JSON.stringify(['portrait-v1',card.photo,card.motion,card.ms])));
 function append(job,m){
  if(!Number.isInteger(m.n)||m.n!==job.next||typeof m.data!=='string'||
     !Number.isSafeInteger(m.total)||m.total<80||m.total>limit||
     typeof m.hash!=='string'||!/^[a-f0-9]{64}$/.test(m.hash))throw Error('packet');
  const packet=packetSize(job.session),pos=m.n*packet,size=Math.min(packet,m.total-pos);
  if(size<=0||m.data.length!==Math.ceil(size/3)*4||!/^[a-zA-Z0-9+/]+={0,2}$/.test(m.data))throw Error('length');
  const raw=atob(m.data);
  if(raw.length!==size)throw Error('length');
  if(!job.next){job.bytes=new Uint8Array(m.total);job.hash=m.hash;}
  if(m.total!==job.bytes.length||m.hash!==job.hash)throw Error('changed');
  for(let j=0;j<size;j++)job.bytes[pos+j]=raw.charCodeAt(j);
  job.next++;
  return pos+size===m.total;
 }
 return {limit,packetSize,pack,unpack,hash,hex,version,append};
}

// Optional, encrypted local cache. The index and each individual entry are
// bound to the unlocked profile by the same authenticated local store as the
// editor. Only slot numbers are visible outside the ciphertext.
function portraitCache30({read,seal,write,current}){
 const max=24*1024*1024,slots=48,catalog='direct-v1/index';
 const key=k=>'direct-v1/'+k;
 let rows,queue=Promise.resolve();
 async function load(){
  if(rows)return;
  const data=await read(catalog);
  const list=data?JSON.parse(new TextDecoder().decode(data)):[];
  rows=list.filter(r=>r&&typeof r.id==='string'&&/^[0-9a-f]{32}$/.test(r.id)&&
   Number.isInteger(r.slot)&&r.slot>=0&&r.slot<slots&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=3145728).slice(0,slots);
 }
 function run(fn){
  const task=queue.then(async()=>{
   if(!current())return;
   await load();
   if(current())return fn();
  });
  queue=task.catch(()=>{rows=null;});
  return task;
 }
 async function commit(next,add,stillValid=current){
  const index=await seal(catalog,new TextEncoder().encode(JSON.stringify(next)));
  const lost=rows.filter(r=>!next.some(x=>x.slot===r.slot)).map(r=>key(r.slot));
  if(!current()||!stillValid())return;
  await write(add?[index,add]:[index],lost);
  rows=next;
 }
 return {
  get:(id,version)=>run(async()=>{
   const row=rows.find(r=>r.id===id&&r.version===version);
   if(!row)return;
   const data=await read(key(row.slot));
   if(data?.length!==row.size)return;
   if(row!==rows.at(-1))rows=[...rows.filter(r=>r!==row),row];
   return data;
  }),
  drop:keep=>run(async()=>{
   const next=rows.filter(keep);
   if(next.length!==rows.length)await commit(next);
  }),
  put:(id,version,data,valid)=>run(async()=>{
   if(!valid())return;
   const next=rows.filter(r=>r.id!==id);
   let total=next.reduce((n,r)=>n+r.size,data.length);
   while(next.length&&(total>max||next.length>=slots))total-=next.shift().size;
   let slot=0;
   while(next.some(r=>r.slot===slot))slot++;
   const add=await seal(key(slot),data);
   next.push({id,version,slot,size:data.length});
   await commit(next,add,valid);
  })
 };
}


// One playback clock per visible friend. The compact strip remains in place
// until the first decoded frame, and becomes visible again on any failure.
function playPortrait30(clip,targets,guide,valid,failed,budget){
 const views=new Map(),saved=new Map();
 const span=clip.ms,count=clip.frames.length;
 let timer,ended=false;
 const close=()=>{
  if(ended)return;
  ended=true;clearTimeout(timer);
  if(memo)budget.free+=cost;
  for(const c of views.values())c.remove();
  for(const im of saved.values())im.close?.();
  views.clear();saved.clear();
 };
 const update=nodes=>{
  targets=nodes;
  // A call redraw replaces the tile. Move the last verified frame with it
  // instead of waiting for the next (possibly long) GIF frame to arrive.
  const missing=nodes.filter(node=>!views.has(node));
  for(const [strip,c] of views)if(!nodes.includes(strip)){
   views.delete(strip);
   const next=missing.shift();
   if(next){next.append(c);views.set(next,c);}else c.remove();
  }
 };
 // Share a decoded frame among repeated rows. Keep a full loop only when
 // it fits the small bitmap budget, otherwise decode on demand.
 const large=targets.some(t=>t.closest('.peerBody,.phVideo,dialog')||t.clientWidth>92);
 const side=large?clip.side:128;
 const cost=count*side*side,memo=cost<=budget.free;
 if(memo)budget.free-=cost;
 async function frame(n){
  if(saved.has(n))return saved.get(n);
  const blob=new Blob([clip.frames[n].bytes],{type:'image/webp'});
  let im=await createImageBitmap(blob,side===clip.side?{}:{resizeWidth:side,resizeHeight:side,resizeQuality:'high'});
  if(im.width!==side||im.height!==side){im.close();throw Error('dimensions');}
  if(ended){im.close();return;}
  if(guide){
   // Key out only the backing outside the portrait itself. Decorative
   // layers are already flattened, never reconstructed from the editor.
   const canvas=document.createElement('canvas');canvas.width=canvas.height=side;
   const g=canvas.getContext('2d',{willReadFrequently:true});
   g.drawImage(im,0,0);im.close();
   const pixels=g.getImageData(0,0,side,side),a=pixels.data;
   const [red,green,blue]=guide.rgb,r2=(side*125/guide.extent)**2;
   for(let y=0,i=0;y<side;y++)for(let x=0;x<side;x++,i+=4){
    if((x+.5-side/2)**2+(y+.5-side/2)**2<=r2)continue;
    const d=Math.max(Math.abs(a[i]-red),Math.abs(a[i+1]-green),Math.abs(a[i+2]-blue));
    a[i+3]=(d-13)*12;
   }
   g.putImageData(pixels,0,0);im=canvas;
  }
  if(memo)saved.set(n,im);
  return im;
 }
 async function tick(){
  if(ended||!valid())return close();
  const now=performance.now(),elapsed=now%span;
  const n=clip.frames.findIndex(f=>elapsed<f.end);
  let im;
  try{
   im=await frame(n);
   if(ended||!valid())return close();
   for(const strip of targets){
    if(!strip.isConnected)continue;
    let c=views.get(strip);
    if(!c){
     c=document.createElement('canvas');c.width=c.height=side;
     c.className='portraitHD30';c.setAttribute('aria-hidden','true');
     views.set(strip,c);
    }
    const ctx=c.getContext('2d');
    ctx.clearRect(0,0,side,side);ctx.drawImage(im,0,0);
    if(c.parentNode!==strip)strip.append(c);
   }
   // Derive position from the clock so slow decodes cannot accumulate lag.
   const offset=elapsed+performance.now()-now;
   timer=setTimeout(tick,Math.max(4,clip.frames[n].end-offset));
  }catch{close();failed();}
  finally{if(!memo)im?.close?.();}
 }
 tick();
 return {close,update,get ended(){return ended;}};
}


// Unsolicited bytes are ignored. Each request refers to the exact compact
// public card already received through the ordinary authenticated channel.
function directPortraits30({direct,storage,source,compose,observed,guides,reduce}){
 const codec=portraitCodec30(),cache=portraitCache30(storage);
 const visible=()=>storage.current()&&!document.hidden&&!S.reduce&&!reduce.matches;
 const allowed=id=>storage.current()&&direct.friend(id)&&!direct.withdrawn(id);
 const token=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value);
 const equal=(a,b)=>!!a&&!!b&&a.photo===b.photo&&a.motion===b.motion&&a.ms===b.ms;
 function card(id){
  if(!allowed(id))return;
  const art=api.avatars.art(id),photo=api.avatars.get(id);
  if(art?.motion&&photo)return {photo,motion:art.motion,ms:art.ms};
 }
 const pending=new Map(),active=new Map(),sending=new Map(),recent=new Map();
 const retry=new Map(),memory=new Map(),asked=new Map(),deferred=new Map();
 // A shared 8 megapixel budget covers decoded loops across all visible rows.
 const budget={free:8000000};
 let memo,scheduled,started=false;
 const wait=ms=>new Promise(done=>setTimeout(done,ms));
 function sync(){
  if(!signal.aborted&&!scheduled)scheduled=setTimeout(refresh,40);
 }
 function abort(job){
  if(pending.get(job.id)!==job)return;
  clearTimeout(job.timeout);clearTimeout(job.deadline);pending.delete(job.id);
  if(job.request&&!job.complete)direct.send(job.id,{op:'cancel',request:job.request},job.session);
  sync();
 }
 function forget(id){
  const job=pending.get(id);
  if(job)abort(job);
  active.get(id)?.player.close();active.delete(id);memory.delete(id);
  clearTimeout(retry.get(id)?.timer);retry.delete(id);
  cache.drop(r=>r.id!==id).catch(()=>{});
 }
 // Keep only the last request ID, never the contents of an incoming packet.
 // When a hidden editor becomes available again the viewer can ask afresh.
 function defer(id,tx){
  if(deferred.size>=16)deferred.delete(deferred.keys().next().value);
  deferred.set(id,{session:tx.session,request:tx.request,at:Date.now()});
 }
 function remember(id,entry){
  memory.delete(id);memory.set(id,entry);
  let total=0;
  for(const [key,item] of [...memory].reverse()){
   total+=item.size;
   if(total>12*1024*1024)memory.delete(key);
  }
  while(memory.size>32)memory.delete(memory.keys().next().value);
 }
 // Reuse the exact same prepared animation for simultaneous requests.
 // A change in consent, local composition or public card invalidates it.
 async function deliver(id,m,session){
  if(!storage.current()||!token(m.request)||typeof m.version!=='string'||
     !/^[0-9a-f]{64}$/.test(m.version)||sending.has(id)||sending.size>=3)return;
  const original=source(),snapshot=direct.current(true);
  if(!original||!snapshot?.motion)return;
  const now=Date.now(),last=(recent.get(id)||[]).filter(t=>now-t<60000);
  if(last.length>=4)return;
  const tx={request:m.request,session};
  if(document.hidden)return defer(id,tx);
  deferred.delete(id);
  recent.set(id,[...last,now]);
  sending.set(id,tx);
  const current=()=>sending.get(id)===tx&&storage.current()&&!document.hidden&&
   source()===original&&equal(snapshot,direct.current(true))&&direct.valid(id,session)&&Date.now()-now<(session.mesh?600000:45000);
  try{
   // The first greeting may precede the local upgrade of a legacy strip.
   // Both cards must still refer to this exact approved composition.
   const published=direct.current();
   if(await codec.version(snapshot)!==m.version&&
      (equal(snapshot,published)||await codec.version(published)!==m.version))return;
   if(!current())return;
   if(!memo||memo.original!==original||!equal(snapshot,memo.snapshot)){
    direct.send(id,{op:'preparing',request:m.request},session);
    const prepared=memo={original,snapshot};
    prepared.task=(async()=>{
     const clip=await compose(()=>memo===prepared&&storage.current()&&!document.hidden&&
      equal(snapshot,direct.current(true))&&source()===original&&sending.size>0);
     if(!clip)return null;
     const bytes=codec.pack(clip);
     return {bytes,hash:await codec.hash(bytes)};
    })().catch(()=>null);
   }
   const target=memo,payload=await target.task;
   if(!payload){if(memo===target)memo=null;return;}
   const {bytes,hash}=payload,packet=codec.packetSize(session);
   for(let pos=0,n=0;pos<bytes.length;pos+=packet,n++){
    if(!current())return;
    const data=btoa(String.fromCharCode(...bytes.subarray(pos,pos+packet)));
    const message={op:'frame',request:m.request,n,total:bytes.length,hash,data};
    // Never queue behind control, chat or voice traffic. Back off locally.
    while(!direct.send(id,message,session)){
     await wait(120);
     if(!current())return;
    }
    if(pos+packet<bytes.length)await wait(session.mesh?(S.call?340:180):(S.call?55:28));
   }
  }finally{
   if(sending.get(id)===tx)sending.delete(id);
  }
 }
 function valid(job){
  return pending.get(job.id)===job&&visible()&&equal(job.card,card(job.id))&&
   (!job.request||direct.session(job.id)===job.session);
 }
 function miss(job,again){
  if(pending.get(job.id)!==job)return;
  const last=retry.get(job.id);
  clearTimeout(last?.timer);
  const r={card:job.card,session:job.session,request:job.request,large:job.large,
   attempt:(last?.attempt||0)+1,blocked:true,temporary:again};
  retry.set(job.id,r);
  if(again&&r.attempt<3)r.timer=setTimeout(()=>{r.blocked=false;sync();},r.attempt*2000);
  abort(job);
 }
 function accepted(job,clip,size){
  const id=job.id;
  clearTimeout(retry.get(id)?.timer);retry.delete(id);
  remember(id,{card:job.card,clip,size,version:job.version});
  job.complete=true;abort(job);
 }
 async function receive(job,m){
  if(job.complete||!valid(job))return;
  try{
   const complete=codec.append(job,m);
   if(job.session.mesh){
    // Native UDP is paced below voice. Renew the idle timeout only after
    // validated progress, with a separate absolute deadline for the clip.
    clearTimeout(job.timeout);
    job.timeout=setTimeout(()=>miss(job,true),complete?45000:20000);
   }
   if(!complete)return;
   job.complete=true;
   if(await codec.hash(job.bytes)!==job.hash||!valid(job))throw Error('digest');
   const clip=codec.unpack(job.bytes);
   // No partial or corrupt animation is made persistent. Check each
   // bounded still with the platform decoder, releasing it immediately.
   for(const frame of clip.frames){
    if(!valid(job))return abort(job);
    const im=await createImageBitmap(new Blob([frame.bytes],{type:'image/webp'}));
    const ok=im.width===clip.side&&im.height===clip.side;
    im.close();if(!ok)throw Error('dimensions');
   }
   if(!valid(job))return abort(job);
   accepted(job,clip,job.bytes.length);
   cache.put(job.id,job.version,job.bytes,()=>equal(job.card,card(job.id))).catch(()=>{});
  }catch{miss(job,false);}
 }
 async function obtain(job){
  const id=job.id;
  try{
   job.version=await codec.version(job.card);
   if(!valid(job))return abort(job);
   const bytes=await cache.get(id,job.version).catch(()=>null);
   if(!valid(job))return abort(job);
   if(bytes){
    try{return accepted(job,codec.unpack(bytes),bytes.length);}
    catch{cache.drop(r=>r.id!==id).catch(()=>{});}
   }
   job.session=direct.session(id);
   if(!job.session)return miss(job,false);
   // A rapidly changing untrusted card cannot pull unbounded new data.
   const now=Date.now(),requests=(asked.get(id)||[]).filter(t=>now-t<60000);
   if(requests.length>=4){
    const r={card:job.card,session:job.session,attempt:0,blocked:true};
    retry.set(id,r);abort(job);
    r.timer=setTimeout(()=>{r.blocked=false;sync();},Math.max(1000,requests[0]+60010-now));
    return;
   }
   job.request=codec.hex(crypto.getRandomValues(new Uint8Array(16)));
   if(!direct.send(id,{op:'get',request:job.request,version:job.version},job.session))return miss(job,true);
   asked.set(id,[...requests,now]);
   if(job.session.mesh)job.deadline=setTimeout(()=>miss(job,false),600000);
   job.timeout=setTimeout(()=>miss(job,true),10000);
  }catch{miss(job,false);}
 }
 function onMessage(id,type,m,session){
  if(!storage.current())return;
  if(type==='withdraw'){
   if(!direct.friend(id)){sending.delete(id);recent.delete(id);asked.delete(id);deferred.delete(id);}
   forget(id);return;
  }
  if(type==='close'||type==='open'){
   if(type==='close'){
    if(deferred.get(id)?.session===session)deferred.delete(id);
    if(sending.get(id)?.session===session)sending.delete(id);
    const job=pending.get(id);
    if(job?.session===session)abort(job);
   }
   clearTimeout(retry.get(id)?.timer);retry.delete(id);
   sync();return;
  }
  if(type!=='message'||!direct.valid(id,session)||!token(m?.request))return;
  if(m.op==='get')return deliver(id,m,session);
  if(m.op==='cancel'){
   const tx=sending.get(id);
   if(tx?.session===session&&tx.request===m.request)sending.delete(id);
   return;
  }
  const job=pending.get(id);
  if(m.op==='ready'){
   const r=retry.get(id);
   if(!job&&r?.temporary&&r.request===m.request&&r.session===session){
    clearTimeout(r.timer);r.blocked=false;sync();
   }else if(job?.request===m.request&&job.session===session&&!job.complete){
    abort(job);
   }
   return;
  }
  if(!job||session!==job.session||job.request!==m.request||job.complete)return;
  if(m.op==='preparing'&&!job.preparing&&!job.next){
   job.preparing=true;
   clearTimeout(job.timeout);
   job.timeout=setTimeout(()=>miss(job,true),45000);
   return;
  }
  if(m.op!=='frame')return;
  if(!job.next){
   clearTimeout(job.timeout);
   job.timeout=setTimeout(()=>miss(job,true),45000);
  }
  return receive(job,m);
 }

 function refresh(){
  scheduled=0;
  if(!storage.current())return;
  if(!started){
   started=true;
   cache.drop(r=>direct.friend(r.id)&&!direct.withdrawn(r.id)).catch(()=>{});
  }
  if(memo&&(source()!==memo.original||!equal(memo.snapshot,direct.current(true))))memo=null;
  for(const [id,tx] of sending)if(document.hidden||!direct.valid(id,tx.session)){
   if(document.hidden)defer(id,tx);
   sending.delete(id);
  }
  for(const [id,tx] of deferred){
   if(!direct.valid(id,tx.session)||Date.now()-tx.at>600000||!source())deferred.delete(id);
   else if(!document.hidden){
    deferred.delete(id);
    direct.send(id,{op:'ready',request:tx.request},tx.session);
   }
  }
  for(const [id,job] of pending)if(!valid(job))abort(job);
  for(const [id,state] of retry)if(!equal(state.card,card(id))||state.session!==direct.session(id)){
   clearTimeout(state.timer);retry.delete(id);
  }
  for(const [id,entry] of memory)if(!equal(entry.card,card(id)))forget(id);
  const wanted=new Map();
  if(visible())for(const strip of observed){
   if(!strip.isConnected||!strip.dataset.portrait||strip.closest('.outOfView30,dialog:not([open])'))continue;
   const id=people[Number(strip.dataset.portrait)]?.uid;
   if(!id)continue;
   const current=card(id);
   if(!current||strip.querySelector('img')?.getAttribute('src')!=='data:image/webp;base64,'+current.motion)continue;
   if(!wanted.has(id))wanted.set(id,{id,card:current,nodes:[],large:false});
   const item=wanted.get(id);
   item.large||=!!strip.closest('.peerBody,.phVideo,dialog')||strip.clientWidth>92;
   if(strip.dataset.guide&&(!item.guide||strip.querySelector('.portraitStill30')))item.guide=strip.dataset.guide;
   item.nodes.push(strip);
  }
  const order=[...wanted.values()].sort((a,b)=>Number(b.large)-Number(a.large)).slice(0,8);
  for(const [id,state] of active){
   const target=wanted.get(id);
   if(!target||state.player.ended||!order.includes(target)||target.large!==state.large||
      target.guide!==state.guide||!equal(target.card,state.card)){
    state.player.close();active.delete(id);
   }else state.player.update(target.nodes);
  }
  for(const {id,card:current,nodes,large,guide:extent} of order){
   if(active.has(id))continue;
   const entry=memory.get(id);
   if(!entry){
    const r=retry.get(id);
    // An exhausted thumbnail request gets one more chance on enlargement.
    // Never reopen a rejected packet, bad digest or failed decode this way.
    if(large&&r?.temporary&&!r.large&&r.attempt>=3)r.blocked=false;
    if(!pending.has(id)&&!r?.blocked&&pending.size<3){
     const job={id,card:current,large,next:0,session:direct.session(id)};
     pending.set(id,job);obtain(job);
    }
    continue;
   }
   const guide=guides.find(g=>String(g.extent)===extent);
   const player=playPortrait30(entry.clip,nodes,guide,()=>visible()&&equal(current,card(id)),()=>{
    forget(id);
    retry.set(id,{card:current,session:direct.session(id),blocked:true});
   },budget);
   active.set(id,{player,card:current,large,guide:extent});
  }
 }
 const unsubscribe=direct.subscribe(onMessage);
 listen(signal,'abort',()=>{
  unsubscribe();clearTimeout(scheduled);
  for(const {player} of active.values())player.close();
  for(const job of pending.values()){clearTimeout(job.timeout);clearTimeout(job.deadline);}
  for(const item of retry.values())clearTimeout(item.timer);
  for(const items of [pending,active,memory,sending,retry,recent,asked,deferred])items.clear();
  memo=null;
 });
 return sync;
}
