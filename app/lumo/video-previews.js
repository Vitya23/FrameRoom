// The author contacts the platform once, after sending a public link. A
// compact still travels only over an existing, non-relayed friend channel.
// No link, title or image is inserted in the delivery or notification queue.
function publicVideo30(items){
 for(const v of items){
  if(v.kind==='file'||/[?&](?:h|hash)=/.test(v.src))continue;
  const u=new URL(v.original);
  if([...u.searchParams.keys()].some(k=>/^(?:access_key|key|private|auth|hash|token|p|h|password|signature)$/i.test(k)))continue;
  return v;
 }
}
function posterTitle30(x){
 return typeof x==='string'?x.slice(0,1024).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ')
  .replace(/\s+/g,' ').trim().slice(0,140).trimEnd():'';
}
// A peer can send only one small lossy WebP frame, without scripts, metadata,
// extra chunks, animation or external resources. Validate before making a URL.
function posterFrame30(s){
 if(typeof s!=='string'||s.length<44||s.length>15360||s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return false;
 const b=atob(s.slice(0,40)),n=s.length/4*3-(s.endsWith('==')?2:s.endsWith('=')?1:0);
 const u16=i=>b.charCodeAt(i)+b.charCodeAt(i+1)*256,u32=i=>u16(i)+u16(i+2)*65536;
 return b.slice(0,4)==='RIFF'&&u32(4)===n-8&&b.slice(8,16)==='WEBPVP8 '&&
   u32(16)+20+(u32(16)&1)===n&&b.slice(23,26)==='\x9d\x01\x2a'&&u16(26)===384&&u16(28)===216;
}
// Chromium may wrap even an opaque canvas in VP8X with an ICC profile.
// Keep just the VP8 frame produced by our encoder; never forward its metadata.
function posterStill30(data){
 const b=atob(data);
 if(b.slice(0,4)!=='RIFF'||b.slice(8,12)!=='WEBP')return '';
 for(let i=12;i+8<=b.length;){
  const size=b.charCodeAt(i+4)+b.charCodeAt(i+5)*256+b.charCodeAt(i+6)*65536+b.charCodeAt(i+7)*16777216;
  const end=i+8+size+(size&1);
  if(end>b.length)return '';
  if(b.slice(i,i+4)==='VP8 '){
   const n=end-i+4;
   if(n>11512)return '';
   return btoa('RIFF'+String.fromCharCode(n&255,n>>8,0,0)+'WEBP'+b.slice(i,end));
  }
  i=end;
 }
 return '';
}
function posterDimensions30(b){
 const view=new DataView(b.buffer,b.byteOffset,b.length);
 if(view.getUint32(0)===0x89504e47&&view.getUint32(4)===0x0d0a1a0a&&view.getUint32(12)===0x49484452)
  return [view.getUint32(16),view.getUint32(20),'image/png'];
 if(view.getUint32(0)===0x52494646&&view.getUint32(8)===0x57454250&&view.getUint32(12)===0x56503820)
  return [view.getUint16(26,true)&16383,view.getUint16(28,true)&16383,'image/webp'];
 if(view.getUint32(0)===0x52494646&&view.getUint32(8)===0x57454250&&view.getUint32(12)===0x56503858&&
    view.getUint32(16,true)===10&&!(b[20]&2))
  return [1+b[24]+b[25]*256+b[26]*65536,1+b[27]+b[28]*256+b[29]*65536,'image/webp'];
 if(view.getUint16(0)===0xffd8){
  for(let pos=2;pos+9<b.length&&b[pos]===255;){
   const marker=b[pos+1],size=view.getUint16(pos+2);
   if(size<2||pos+size+2>b.length||marker===0xda)break;
   if([0xc0,0xc1,0xc2].includes(marker))return [view.getUint16(pos+7),view.getUint16(pos+5),'image/jpeg'];
   pos+=size+2;
  }
 }
 return [];
}
async function posterImage30(raw){
 if(typeof raw!=='string'||raw.length>524288||raw.length<48)return;
 const b=Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0)),[w,h,type]=posterDimensions30(b);
 if(!type||w<64||h<48||w>4096||h>4096||w*h>5000000)return;
 const frame=await createImageBitmap(new Blob([b],{type}));
 const canvas=document.createElement('canvas');canvas.width=384;canvas.height=216;
 try{
  const scale=Math.max(canvas.width/frame.width,canvas.height/frame.height);
  const width=frame.width*scale,height=frame.height*scale;
  canvas.getContext('2d',{alpha:false}).drawImage(frame,(384-width)/2,(216-height)/2,width,height);
 }finally{frame.close();}
 for(const quality of [.82,.64,.46,.28,.16]){
  const data=posterStill30(canvas.toDataURL('image/webp',quality).split(',')[1]);
  if(posterFrame30(data))return data;
 }
}
function createPosterStore30({uid,self,friend,valid,localData,address,lookup,index,owner,writable,busy,repaint}){
 const disk='chat-video-posters-v1',cache=new Map(),byMessage=new WeakMap(),attempts=new WeakMap();
 const life=7*86400000,capacity=32;
 let enabled=true,timer,writing=Promise.resolve(true),queued=false,stopped=false,restored=false;
 const active=()=>!stopped&&!signal.aborted;
 const identity=(scope,id)=>scope+'/'+id;
 const keyFor=(k,r)=>r.kind==='direct'?'@'+uid(r.dm):address(k);
 const video=m=>!m.voice&&m.offer?.name!==m.text&&publicVideo30(videoLinks30.resolve(m.text));
 const source=v=>v.src.replace(/&(?:start|t)=\d+$/,'');
 const allowed=()=>active()&&enabled&&api.videoPreviews?.()===true&&!meshOnly&&navigator.onLine!==false;
 function locate(scope,id,author){
  if(typeof scope!=='string'||!scope||scope.length>100||!valid(id)||!valid(author))return;
  const k=scope.startsWith('@')?'dm'+index(scope.slice(1)):lookup(scope),r=rooms[k];
  if(!r||!writable(r)||meshRoom(k)||keyFor(k,r)!==scope)return;
  const m=r.messages.find(x=>x.id===id&&uid(x.user)===author);
  if(!m||!Array.isArray(m.targets)||author!==self()&&(!m.targets.includes(self())||!r.people.includes(m.user)))return;
  return {k,r,m};
 }
 function targets(r,m){
  if(r.kind==='direct')return m.user===SELF?[uid(r.dm)]:[];
  if(owner(r)!==self())return m.user===SELF?[owner(r)]:[];
  return m.targets.filter(id=>id!==self()&&id!==uid(m.user)&&r.people.includes(index(id)));
 }
 function store(){
  if(queued)return writing;
  queued=true;
  const save=async()=>{
   queued=false;
   if(!active())return false;
   const rows=[...cache.values()].filter(row=>row.expires>Date.now());
   await localData(disk,new TextEncoder().encode(JSON.stringify({enabled,rows})));
   return true;
  };
  writing=writing.then(save).catch(()=>false);
  return writing;
 }
 function install(m,row){
  const key=identity(row.scope,row.id);
  cache.set(key,row);byMessage.set(m,key);
  while(cache.size>capacity)cache.delete(cache.keys().next().value);
 }
 function attached(m){
  const row=cache.get(byMessage.get(m));
  return row&&row.expires>Date.now()?row:null;
 }
 async function restore(){
  try{
   const bytes=await localData(disk);
   if(!bytes||!active())return;
   const data=JSON.parse(new TextDecoder().decode(bytes));
   enabled=data.enabled===true;
   for(const row of data.rows.slice(-capacity)){
    if(!row||!Number.isSafeInteger(row.expires)||row.expires<=Date.now()||row.expires>Date.now()+life||
       !posterFrame30(row.pic)||!row.title||row.title!==posterTitle30(row.title)||!Array.isArray(row.saved))continue;
    const hit=locate(row.scope,row.id,row.author),v=hit&&video(hit.m);
    if(v&&source(v)===row.source)install(hit.m,row);
   }
  }catch{enabled=false; /* Fail closed without blocking the text queue. */}
  finally{restored=true;wake();}
 }
 function wake(delay=220){
  if(!active()||!restored||!cache.size||timer)return;
  timer=setTimeout(()=>{timer=0;if(active())pump();},delay);
 }
 function pump(){
  if(!api.videoPeer||meshOnly)return;
  let retry=false;
  for(const row of [...cache.values()].reverse()){
   const hit=locate(row.scope,row.id,row.author);
   if(!hit||row.expires<=Date.now())continue;
   for(const id of targets(hit.r,hit.m)){
    if(row.saved.includes(id)||!friend(id)||busy(id))continue;
    const peer=api.videoPeer(id);
    if(!peer)continue;
    let seen=attempts.get(peer.path);
    if(!seen)attempts.set(peer.path,seen=new Map());
    const key=identity(row.scope,row.id),last=seen.get(key);
    if(last?.count>=2)continue;
    if(last&&Date.now()-last.at<8000){retry=true;continue;}
    if(peer.path.bufferedAmount>16384){retry=true;continue;}
    const packet={op:'videoPoster',tag:row.id,author:row.author,a:address(hit.k),title:row.title,pic:row.pic};
    seen.set(key,{count:(last?.count||0)+1,at:Date.now()});
    peer.send(packet);
    wake(140);return;
   }
  }
  if(retry)wake(1500);
 }
 function receive(from,b,reply){
  if(!active()||!restored||!reply?.path||!valid(b.author)||!valid(b.tag)||typeof b.a!=='string'||b.a.length>98)return;
  const peer=api.videoPeer?.(from,reply.path);
  if(!peer)return;
  const scope=b.a||'@'+from,hit=locate(scope,b.tag,b.author);
  if(!hit||address(hit.k)!==b.a)return;
  const {m,r}=hit,row=attached(m);
  if(b.op==='videoPosterSaved'){
   if(row&&targets(r,m).includes(from)&&!row.saved.includes(from)){
    row.saved.push(from);store();
   }
   return;
  }
  if(b.author===self()||(r.kind==='direct'||owner(r)===self()?b.author!==from:owner(r)!==from))return;
  const ack=()=>peer.send({op:'videoPosterSaved',tag:m.id,a:b.a,author:b.author});
  if(row){
   if(b.pic===row.pic&&b.title===row.title)writing.then(saved=>{if(saved&&active())ack();});
   return;
  }
  const v=video(m),title=posterTitle30(b.title);
  if(!v||!title||title!==b.title||!posterFrame30(b.pic))return;
  install(m,{scope,id:m.id,author:b.author,source:source(v),pic:b.pic,title,expires:Date.now()+life,saved:[]});
  store().then(saved=>{if(saved&&active())ack();});wake();repaint();
 }
 function sent(k,m){
  if(!allowed()||!restored||!window.isSecureContext||host.hidden||document.hidden||!navigator.userActivation?.isActive||
     m.user!==SELF||!m.targets.length||meshRoom(k))return;
  const v=video(m);
  if(!v||!videoLinks30.canRequest(k,v))return;
  const scope=keyFor(k,rooms[k]),key=source(v);
  const attach=({pic,title,expires=Date.now()+life})=>{
   if(!allowed()||locate(scope,m.id,self())?.m!==m||attached(m))return;
   install(m,{scope,id:m.id,source:key,author:self(),title,pic,expires,saved:[]});
   store();wake();repaint();
  };
  const hit=[...cache.values()].find(row=>row.author===self()&&row.source===key&&row.expires>Date.now());
  if(hit)attach(hit);else videoLinks30.request(v,attach);
 }
 return {restore,receive,sent,wake,allowed,get enabled(){return enabled;},
  toggle(){enabled=!enabled;store().then(ok=>{if(active()&&!ok)toast('Не удалось сохранить настройку обложек');});wake();},
  forCard(m,v){const row=attached(m);if(row&&row.source===source(v))return row;},
  destroy(){stopped=true;clearTimeout(timer);cache.clear();}};
}
