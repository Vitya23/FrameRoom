// A01. A private editable composition belongs to the unlocked profile. The public
// representation always includes the legacy WebP. Optional art is flattened locally.
const avatarStudio3=(()=>{
const s={myLayers:{hat:[],trim:[],rim:[]},identity:null,avatarDraft:null,pausePortrait:false};
const {icon,custom,main,btn,link,wrap,row,refresh,install}=studioControls3(s);
const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)')||{matches:false};
const uid=()=>people[SELF]?.uid;
const picture=()=>api.avatars.get(uid())||null;
const motionOff=()=>!!(S.reduce||reduce.matches||s.pausePortrait);
const mediaRef=id=>typeof id==='string'&&/^(gif|webp):[0-9a-f]{32}$/.test(id);
const layerKeys=['hat','trim','rim'];
const media=new Map(),urls=new Set();
let loading=null,storageError=false,ready=false,revision=0,saving=false;
let owner='',publicPhoto=null,publicFace=-1,storedIds=new Set(),library={hat:[],trim:[],rim:[]};
// Undefined belongs exclusively to older manifests. A saved private GIF has
// an explicit null and can never acquire permission from another device.
let approvedMotion;
const selfCurrent=()=>!!(owner&&uid()===owner&&!signal.aborted);
const inEditor=()=>selfCurrent()&&dialog.open&&S.dialog==='avatarStudio'&&!!s.avatarDraft;
const isAnimated=x=>[x?.image,...layerKeys.map(k=>x?.[k]?.src)].some(id=>id?.startsWith('gif:'));
function status(message=''){
 const el=$('#avatarStatus3',dialog);
 if(!el)return;
 el.textContent=message;el.hidden=!message;
 if(message)el.scrollIntoView({block:'nearest'});
}
function validPhoto(value){return typeof value==='string'&&api.avatars.valid(value)?value:null;}
const layers={
 hat:['Головной убор',{santa:'Колпак',knit:'Шапка',frost:'Снег',cat:'Ушки',sprout:'Росток',blossom:'Сакура',halo:'Сияние',sailor:'Фуражка',crown:'Корона'}],
 trim:['Деталь',{snow:'Сугроб',holly:'Остролист',bolt:'Молния',fern:'Листья',flowers:'Цветы',planet:'Планета',wave:'Волна',glint:'Искры'}],
 rim:['Рамка',{lights:'Гирлянда',laser:'Неон',leaves:'Лоза',petals:'Лепестки',stars:'Звёзды',surf:'Пена',silver:'Серебро'}]
}
const shapes={round:'Круг',soft:'Скругление',square:'Квадрат'}
const cleanFace=(photo=people[SELF]?.face??3)=>({photo,zoom:100,shift:50,shape:'round',hat:'none',trim:'none',rim:'none'})
function normalizeFace(raw={}){
 const x=cleanFace()
 if(Number.isInteger(raw.photo)&&raw.photo>=0&&raw.photo<16)x.photo=raw.photo
 if(mediaRef(raw.image)&&x.photo>=0)x.image=raw.image
 if(Number.isFinite(raw.vertical))x.vertical=Math.min(100,Math.max(0,raw.vertical))
 x.base=validPhoto(raw.base)
 if(typeof raw.shape==='string'&&Object.hasOwn(shapes,raw.shape))x.shape=raw.shape
 for(const [k,[,items]] of Object.entries(layers))if(typeof raw[k]==='string'&&Object.hasOwn(items,raw[k]))x[k]=raw[k];else if(validLayer(raw[k]))x[k]=validLayer(raw[k])
 if(Number.isFinite(raw.zoom))x.zoom=Math.min(200,Math.max(100,raw.zoom))
 if(Number.isFinite(raw.shift))x.shift=Math.min(100,Math.max(0,raw.shift))
 return x
}
const clampNumber=(v,lo,hi,d)=>Number.isFinite(+v)?Math.max(lo,Math.min(hi,+v)):d
function validLayer(item){
 if(!item||typeof item!=='object'||typeof item.src!=='string'||!mediaRef(item.src))return null
 return {src:item.src,w:clampNumber(item.w,1,900,600),h:clampNumber(item.h,1,900,680),x:clampNumber(item.x,0,600,300),y:clampNumber(item.y,0,680,340),size:clampNumber(item.size,5,260,100),angle:clampNumber(item.angle,-180,180,0)}
}
function idsFor(face,items){
 const keys=[face?.image];
 for(const k of layerKeys){
  keys.push(face?.[k]?.src);
  for(const entry of items[k])keys.push(entry.src);
 }
 return new Set(keys.filter(mediaRef));
}
function prune(){
 const keep=idsFor(s.identity,library);
 if(s.avatarDraft)for(const id of idsFor(s.avatarDraft,s.myLayers))keep.add(id);
 if(s.modal==='crop')keep.add(s.tempImage);
 if(s.modal==='fitAsset')keep.add(s.assetBase?.src);
 for(const [id,item] of media)if(!keep.has(id)){
  for(const url of [item.live,item.poster])if(url&&urls.delete(url))URL.revokeObjectURL(url);
  media.delete(id);
 }
}
function toUrl(data,type){
 const url=URL.createObjectURL(new Blob([data],{type}));urls.add(url);return url;
}
function cache(id,still,animated=null){
 if(!selfCurrent())return;
 const item={still,animated,poster:toUrl(still,'image/webp')};
 item.live=animated?toUrl(animated,'image/gif'):item.poster;
 media.set(id,item);
}
// Use the same encrypted, local-only records as private UI sounds. Distinct
// IDs and authenticated data prevent substituting a message for an image.
const inProfile=api.historyInProfile===true;
const store=inProfile?'identity':'records';
const record=id=>'avatar-studio-v1/'+id;
const path=id=>(api.historySession||owner)+'/'+record(id);
let db,key;
function openStore(){
 return new Promise((ok,no)=>{
  const req=indexedDB.open(inProfile?'screen-friends-4':'frameroom-conversations',1);
  req.onupgradeneeded=()=>req.result.createObjectStore(store);
  req.onerror=()=>no(req.error);req.onblocked=()=>no(Error('storage'));
  req.onsuccess=()=>{if(!selfCurrent()){req.result.close();no(Error('profile'));return;}ok(req.result);};
 });
}
async function read(id){
 const result=await new Promise((ok,no)=>{
  const q=db.transaction(store).objectStore(store).get(path(id));
  q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
 });
 if(!result)return null;
 const plain=await crypto.subtle.decrypt(historyCipher(owner,record(id),result.iv),key,result.data);
 return new Uint8Array(plain);
}
async function seal(id,bytes){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=await crypto.subtle.encrypt(historyCipher(owner,record(id),iv),key,bytes);
 return [path(id),{iv,data}];
}
async function readArt(id){
 if(media.has(id))return;
 const still=await read(id),animated=id.startsWith('gif:')?await read(id+'/gif'):null;
 if(!still||id.startsWith('gif:')&&!animated)throw Error('missing');
 cache(id,still,animated);
}
async function load(){
 try{
  const secret=await api.secret();
  key=await crypto.subtle.importKey('raw',secret,{name:'AES-GCM'},false,['encrypt','decrypt']);
  if(!selfCurrent())return;
  db=await openStore();
  const bytes=await read('manifest');
  if(!selfCurrent())return;
  if(bytes){
   const data=JSON.parse(new TextDecoder().decode(bytes));
   if(data?.version!==1)throw Error('version');
   const face=normalizeFace(data.identity||{});
   for(const k of layerKeys)library[k]=Array.isArray(data.library?.[k])?data.library[k].map(validLayer).filter(Boolean):[];
   publicPhoto=validPhoto(data.publicPhoto);publicFace=face.photo;
   approvedMotion=data.approvedMotion;
   storedIds=idsFor(face,library);
   if(publicPhoto===picture()&&publicFace===people[SELF].face){
    for(const id of idsFor(face,{hat:[],trim:[],rim:[]}))await readArt(id);
    s.identity=face;
   }
   s.pausePortrait=!!data.paused;
  }
  ready=true;
 }catch{storageError=true;}
}
async function storeFace(identity,items,photo,serial,approvedMotion){
 if(storageError||!db||!key)throw Error('storage');
 const keep=idsFor(identity,items),writes=[];
 for(const id of keep){
  if(storedIds.has(id))continue;
  const m=media.get(id);if(!m)throw Error('file');
  writes.push(await seal(id,m.still));
  if(m.animated)writes.push(await seal(id+'/gif',m.animated));
 }
 const json=JSON.stringify({version:1,identity,library:items,publicPhoto:photo,paused:s.pausePortrait,approvedMotion});
 writes.push(await seal('manifest',new TextEncoder().encode(json)));
 if(!inEditor()||serial!==revision||!sameClip()||picture()!==s.openedPhoto)throw Error('cancel');
 await new Promise((ok,no)=>{
  const tx=db.transaction(store,'readwrite'),records=tx.objectStore(store);
  tx.oncomplete=()=>ok();tx.onabort=tx.onerror=()=>no(tx.error||Error('storage'));
  records.delete(path('rendition-v2'));
  for(const [name,value] of writes)records.put(value,name);
  for(const id of storedIds)if(!keep.has(id)){
   records.delete(path(id));if(id.startsWith('gif:'))records.delete(path(id+'/gif'));
  }
 });
 storedIds=keep;
}
listen(signal,'abort',()=>{
 revision++;db?.close();key=null;
 for(const url of urls)URL.revokeObjectURL(url);
 media.clear();urls.clear();
});


// Read GIF descriptors before decoding. Reject truncated sub-blocks, oversized
// frame rectangles and excessive cumulative work, including mostly tiny deltas.
function gifInfo(buffer){
 const b=new Uint8Array(buffer),u16=i=>b[i]+b[i+1]*256;
 if(!/^GIF8[79]a/.test(String.fromCharCode(...b.subarray(0,6))))return null;
 const width=u16(6),height=u16(8);
 if(!width||!height||width>12000||height>12000||width*height>40000000)throw Error('dimensions');
 let cursor=13,frames=0,delay=100;
 const ends=[];
 const palette=flags=>flags&128?3*(2<<(flags&7)):0;
 const blocks=()=>{
  while(cursor<b.length){
   const n=b[cursor++];if(!n)return;cursor+=n;
  }
  throw Error('gif');
 };
 cursor+=palette(b[10]);
 while(cursor<b.length){
  const marker=b[cursor++];
  if(marker===59&&frames)return {width,height,frames,ends};
  if(marker===33){
   if(b[cursor]===249&&b[cursor+1]===4){
    const ms=u16(cursor+3)*10;delay=ms>=20?ms:100;
   }
   cursor++;blocks();continue;
  }
  if(marker!==44||cursor+9>b.length)throw Error('gif');
  const x=u16(cursor),y=u16(cursor+2),w=u16(cursor+4),h=u16(cursor+6);
  if(!w||!h||x+w>width||y+h>height)throw Error('gif');
  if(++frames>300||frames*width*height>120000000)throw Error('work');
  ends.push((ends.at(-1)||0)+delay);delay=100;
  cursor+=9+palette(b[cursor+8]);cursor++;blocks();
 }
 throw Error('gif');
}
function image(src){
 return new Promise((ok,no)=>{
  const img=new Image();
  img.onload=()=>ok(img);img.onerror=()=>no(Error('decode'));img.src=src;
 });
}
const importErrors={
 dimensions:'Уменьшите изображение до 40 Мп и 12 000 пикселей по стороне.',
 work:'Слишком сложный GIF. Уменьшите размер или число кадров.',
 empty:'Изображение полностью прозрачное. Выберите другое.',
 gif:'Не удалось разобрать кадры GIF. Выберите другой файл.'
};
async function importGraphic(file,k){
 if(!file||!inEditor()||saving)return;
 const photo=k==='photo';
 if(!photo&&!layerKeys.includes(k))return;
 if(!file.size||file.size>16*1024*1024)return status('Выберите файл до 16 МБ.');
 const serial=++revision,current=()=>serial===revision&&inEditor();
 status('Проверяем изображение…');
 let url;
 try{
  const bytes=await file.arrayBuffer();
  if(!current())return;
  const gif=gifInfo(bytes);
  const [width,height]=gif?[gif.width,gif.height]:avatarDimensions(bytes);
  if(!width||!height)throw Error('format');
  if(width*height>40000000||width>12000||height>12000)throw Error('dimensions');
  // A user-supplied MIME or extension never determines the decoder.
  const first=new Uint8Array(bytes)[0];
  const type=gif?'image/gif':first===255?'image/jpeg':first===137?'image/png':'image/webp';
  url=URL.createObjectURL(new Blob([bytes],{type}));
  const bitmap=await image(url);
  if(!current())return;
  const w=bitmap.naturalWidth,h=bitmap.naturalHeight;
  if(!w||!h||w*h>40000000||w>12000||h>12000)throw Error('dimensions');
  const canvas=document.createElement('canvas'),scale=Math.min(900/Math.max(w,h),Math.max(1,680/Math.max(w,h)));
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const alpha=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  let visible=false,clear=false;
  for(let j=3;j<alpha.length;j+=4){visible||=alpha[j]>8;clear||=alpha[j]<245;if(visible&&clear)break;}
  if(!visible)throw Error('empty');
  const poster=await new Promise(ok=>canvas.toBlob(ok,'image/webp',.94));
  if(poster?.type!=='image/webp')throw Error('format');
  const still=new Uint8Array(await poster.arrayBuffer());
  if(!current())return;
  const animated=gif?.frames>1;
  const src=(animated?'gif:':'webp:')+crypto.randomUUID().replaceAll('-','');
  cache(src,still,animated?new Uint8Array(bytes):null);
  if(photo)Object.assign(s,{tempImage:src,zoom:100,shift:50,vertical:50});
  else{
   beginFit(k,{src,w:canvas.width,h:canvas.height},true);
   s.assetInfo=(animated?'GIF · ':'')+w+' × '+h+' px'+(clear?'':' · Непрозрачный фон');
  }
  status();refreshEditor();
 }catch(err){
  if(current())status(importErrors[err.message]||'Не удалось прочитать файл. Выберите GIF, PNG, JPEG или WebP.');
 }finally{if(url)URL.revokeObjectURL(url);}
}
function source(x,still=false){
 const item=media.get(x.image);
 return item?(still||motionOff()?item.poster:item.live):avatarUrl(x.base,x.photo);
}
// Friend cards have one opaque VP8 image, even for a strip of frames.
// Keep the 500-unit portrait intact. Two dark backing colours identify the
// outer guide in its unused corners. Old clients still see an opaque picture.
const guides=[{extent:380,rgb:[32,32,92]},{extent:300,rgb:[84,32,76]}];
const portraitMasks=new Map();
listen(signal,'abort',()=>portraitMasks.clear());
function portraitMask(img,count){
 const side=img.naturalHeight,width=img.naturalWidth;
 if(width!==side*count||!side||!count||width*side>768*96)return null;
 if(count===1?side!==128:api.avatars.motionFrames?.(img.src.slice(23),img)!==count)return null;
 const sheet=document.createElement('canvas');sheet.width=width;sheet.height=side;
 const ctx=sheet.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
 ctx.drawImage(img,0,0);
 const pixels=ctx.getImageData(0,0,width,side),rgba=pixels.data;
 const distance=(i,c)=>Math.max(Math.abs(rgba[i]-c[0]),Math.abs(rgba[i+1]-c[1]),Math.abs(rgba[i+2]-c[2]));
 const n=Math.max(2,Math.floor(side*.055)),corners=[];
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)
  for(const top of [y,side-y-1])for(const left of [x,side-x-1])corners.push((top*width+left)*4);
 const guide=guides.find(g=>corners.filter(i=>distance(i,g.rgb)<21).length>=corners.length*.75);
 if(!guide)return null;
 const radius=side*250/(2*guide.extent);
 for(let y=0,i=0;y<side;y++)for(let x=0;x<width;x++,i+=4){
  const dx=x%side+.5-side/2,dy=y+.5-side/2;
  // Never remove a pixel inside the portrait, even if it matches the backing.
  const outside=dx*dx+dy*dy>radius*radius;
  rgba[i+3]=outside?Math.min(255,Math.max(0,(distance(i,guide.rgb)-13)*12)):255;
  rgba[i]=rgba[i+1]=rgba[i+2]=255;
 }
 ctx.putImageData(pixels,0,0);
 return {extent:guide.extent,mask:sheet.toDataURL('image/png')};
}
// Improve large portraits locally, using only the two already validated
// public derivatives. Never ask for the original GIF or expand wire limits.
// Align the 128 px still with each frame. No frame is dropped or blended.
const detailSheets=new Map(),pendingDetails=new Map();
// Only one portrait is prepared at a time, even when joining a full call.
let detailQueue=Promise.resolve();
async function enhancePortrait(img,strip,count,art){
 const id=Number(strip.dataset.portrait);
 const avatar=strip.closest('.av');
 if(!Number.isInteger(id)||!people[id]?.uid||!avatar||!img.isConnected||img.classList.contains('blend30')||strip.querySelector('.portraitStill30')||
    ![16,32,64].includes(count)||S.reduce||reduce.matches||document.hidden)return;
 const side=img.naturalHeight,src=img.getAttribute('src');
 if(side>=96||!src?.startsWith('data:image/webp;base64,')||api.avatars.motionFrames?.(src.slice(23),img)!==count)return;
 if(!strip.closest('.peerBody,.phVideo')&&avatar.getBoundingClientRect().width<=side+6)return;
 const uid=people[id].uid,photo=api.avatars.get(uid);
 const key=src+'|'+(photo||'');
 let task=detailSheets.get(key)||pendingDetails.get(key);
 if(!task){
  if(pendingDetails.size>=8)return;
  task=detailQueue.then(async()=>{
   if(signal.aborted||document.hidden||pendingDetails.get(key)!==task||img.getAttribute('src')!==src)return null;
   const still=photo&&photo.length<=8192?await image(avatarUrl(photo)):null;
   if(img.getAttribute('src')!==src)return null;
   return window.FramePortraitDetail(img,count,side,still,signal);
  }).catch(()=>null);
  detailQueue=task.then(result=>{
   pendingDetails.delete(key);
   if(!result||signal.aborted)return;
   if(detailSheets.size>=4)detailSheets.delete(detailSheets.keys().next().value);
   detailSheets.set(key,result);
  });
  pendingDetails.set(key,task);
 }
 const sheet=await task;
 if(!sheet||signal.aborted||S.reduce||reduce.matches||!img.isConnected||img.getAttribute('src')!==src||strip.querySelector('canvas'))return;
 if(people[id]?.uid!==uid||api.avatars.get(uid)!==photo||cardArt30(id).motion!==src.slice(23))return;
 const canvas=document.createElement('canvas');
 canvas.width=sheet.width;canvas.height=sheet.height;
 canvas.setAttribute('aria-hidden','true');canvas.className='portraitDetail30';
 canvas.getContext('2d').drawImage(sheet,0,0);
 canvas.style.setProperty('--clip',img.style.getPropertyValue('--clip'));
 canvas.style.animationDelay=-(performance.now()%(parseInt(img.style.getPropertyValue('--clip'),10)||1600))+'ms';
 if(art)canvas.style.maskImage=img.style.maskImage;
 img.after(canvas);
}
// Derive one local mask per validated picture, not a canvas per row or per
// animation frame. A changed photo must also clear the previous guide.
listen(root,'load',event=>{
 const img=event.target;
 if(!img.matches?.('.av:not([data-fr-self])>img,.av>.loop30>img'))return;
 const strip=img.closest('.loop30'),box=strip||img,src=img.getAttribute('src')||'';
 const poster=img.classList.contains('portraitStill30');
 if(strip?.querySelector('.portraitStill30')&&!poster)return;
 const count=strip&&!poster?Number(strip.dataset.frames):1;
 let art=null;
 if(src.startsWith('data:image/webp;base64,')&&src.length<=23552+23){
  if(!portraitMasks.has(src)){
   if(portraitMasks.size>=48)portraitMasks.delete(portraitMasks.keys().next().value);
   portraitMasks.set(src,portraitMask(img,count));
  }
  art=portraitMasks.get(src);
 }
 box.classList.toggle('portraitArt30',!!art);
 if(art)box.dataset.guide=art.extent;else delete box.dataset.guide;
 img.style.maskImage=art?'url("'+art.mask+'")':'';
 if(strip?.dataset.portrait){
  refreshHD();
  if(!poster)enhancePortrait(img,strip,count,art).catch(()=>{});
 }
},true);
function portraitExtent(x){
 if(!layerKeys.some(k=>x[k]!=='none'))return 250;
 return x.hat!=='none'||layerKeys.some(k=>typeof x[k]==='object')?380:300;
}
async function flatten(x,frames=null,images=new Map(),measureLegacy=false,n=api.avatars.size){
 const still=src=>{
  if(!images.has(src))images.set(src,image(src));
  return images.get(src);
 };
 const dressed=layerKeys.some(k=>x[k]!=='none');
 if(!dressed&&!x.image&&x.shape==='round'&&x.zoom===100)return x.base||null;
 const art=frames?.get(x.image)||await still(source(x,true));
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=n;
 const g=canvas.getContext('2d',{alpha:false});
 g.imageSmoothingQuality='high';
 const extent=portraitExtent(x),guide=!measureLegacy&&guides.find(g=>g.extent===extent);
 g.fillStyle=guide?'rgb('+guide.rgb.join(',')+')':'#1d1936';g.fillRect(0,0,n,n);
 if(measureLegacy&&dressed){
  // Budget reference only. This previous layout is never shown or sent.
  g.scale(n/680,n/680);g.translate(300,380);
 }else{
  g.translate(n/2,n/2);g.scale(n/(2*extent),n/(2*extent));
 }
 g.save();g.beginPath();
 if(x.shape==='round')g.arc(0,0,250,0,Math.PI*2);
 else g.roundRect(-250,-250,500,500,x.shape==='soft'?160:85);
 g.clip();g.fillStyle='#485375';g.fillRect(-250,-250,500,500);
 const extra=(x.zoom-100)*2.5;
 g.translate((x.shift-50)*extra/50,((x.vertical??50)-50)*extra/50);
 const aw=art.naturalWidth||art.displayWidth,ah=art.naturalHeight||art.displayHeight;
 const zoom=500*x.zoom/100/Math.min(aw,ah);
 const w=aw*zoom,h=ah*zoom;
 g.drawImage(art,-w/2,-h/2,w,h);g.restore();
 for(const k of ['rim','trim','hat']){
  const layer=x[k];if(layer==='none')continue;
  if(typeof layer==='string'){
   if(k==='rim'&&x.shape!=='round'){
    const colors={lights:'#ffb966',laser:'#f684de',leaves:'#8de6b1',petals:'#ff90be',surf:'#61dcef',silver:'#c3cfff',stars:'#a693ff'};
    g.save();g.strokeStyle=colors[layer];g.lineWidth=12;
    if(layer==='lights')g.setLineDash([9,12]);
    g.beginPath();g.roundRect(-255,-255,510,510,x.shape==='soft'?160:85);g.stroke();g.restore();
   }else g.drawImage(await still('stream/assets/wear-'+layer+'.svg'),-300,-380,600,680);
   continue;
  }
  const decoration=frames?.get(layer.src)||await still(media.get(layer.src).poster);
  const dw=layer.w*layer.size/100,dh=layer.h*layer.size/100;
  g.save();g.beginPath();g.rect(-300,-380,600,680);g.clip();
  g.translate(layer.x-300,layer.y-380);g.rotate(layer.angle*Math.PI/180);
  g.drawImage(decoration,-dw/2,-dh/2,dw,dh);g.restore();
 }
 if(frames)return canvas;
 const cap=dressed&&!measureLegacy?(await flatten(x,null,images,true)).length:8192;
 for(const quality of [.86,.74,.59,.42,.24,.12,.04,0]){
  const encoded=avatarFrame(canvas.toDataURL('image/webp',quality));
  if(!encoded)continue;
  if(encoded.length<=cap)return encoded;
 }
 throw Error('compress');
}


const ico=(id,ic,t,fn,c='')=>custom(id,t,icon(ic,16),fn,'ico '+c);
const sub=t=>'<small>'+esc(t)+'</small>';
const stack=(...parts)=>'<div class="stack">'+parts.join('')+'</div>';
const bad=status;
const show=name=>{s.modal=name;};
function close(){
 revision++;s.modal='';s.assetBase=null;s.tempImage='';
}
function popup(id,title,body,actions,wide=false){
 return '<div id="overlay"><section class="dialog avatarTool '+(wide?'large':'')+'" role="dialog" aria-modal="true" aria-label="'+esc(title)+'" data-zone="'+id+'">'+
  '<header class="spread"><h2>'+esc(title)+'</h2>'+ico(id+'.close','x','Закрыть',close,'tiny')+'</header>'+
  '<div class="scroll stack modalbody">'+body+'</div><footer class="wrap">'+actions+'</footer></section></div>';
}
function slider(id,k,t,max=100,start=100,unit='%',min=0){
 return '<label>'+t+'<div class="row"><input type="range" data-id="'+id+'" data-adjust="'+k+'" min="'+min+'" max="'+max+'" value="'+(s[k]??start)+'"><output>'+(s[k]??start)+'</output>'+unit+'</div></label>';
}
function cropTransform(zoom,shift,vertical=50){
 const room=(zoom-100)/2
 return 'translate('+((shift-50)*room/50)+'%,'+((vertical-50)*room/50)+'%) scale('+zoom/100+')'
}

function customContent(item){
 const asset=media.get(item.src);
 if(!asset)return '';
 return '<img class="localPicture" alt="" draggable="false" data-position="'+[item.x,item.y,item.w,item.h,item.size,item.angle].join(',')+'" data-art="'+item.src+'" src="'+esc(asset.poster)+'">';
}
function decal(k,v){
 if(typeof v==='object')return '<span aria-hidden="true" class="decal local overlay-'+k+'">'+customContent(v)+'</span>';
 return !v||v==='none'?'':'<span aria-hidden="true" class="decal '+k+'" data-wear="'+v+'"></span>';
}
function profileAvatar(x,z,dot=false,own=false){
 return '<span class="av identityFace '+(own?'avatar':'')+'" data-fr-self '+(own?'data-fit="'+portraitExtent(x)+'" ':'')+'data-shape="'+x.shape+'" data-lumo-style="--size:'+Number(z)+'px">'+
 '<span class="faceClip"><span class="faceImage" data-crop="'+[x.zoom,x.shift,x.vertical??50].join(',')+'"><img alt="" draggable="false" class="motionArt" '+(x.image?'data-art="'+x.image+'"':'')+' src="'+esc(source(x,true))+'"></span></span>'+
 ['rim','trim','hat'].map(k=>decal(k,x[k])).join('')+(dot?presenceDot(SELF):'')+'</span>';
}
// A single opaque WebP is shared. All layers and the original GIF stay local.
// Spend the same pixel and byte budget on more temporal samples when needed.
async function filmstrip(face,serial,preview,upgrade=null){
 const tracks=[],frames=new Map(),images=new Map();
 const current=upgrade?upgrade.current:()=>inEditor()&&revision===serial&&(preview===undefined||preview===draftPreview);
 const strip=(count,side)=>{
  const canvas=document.createElement('canvas');canvas.width=count*side;canvas.height=side;
  const ctx=canvas.getContext('2d',{alpha:false});ctx.imageSmoothingQuality='high';
  return {canvas,ctx,side,count};
 };
 try{
  for(const id of new Set([face.image,...layerKeys.map(k=>face[k]?.src)])){
   const item=media.get(id);
   if(!item?.animated)continue;
   const {ends}=gifInfo(item.animated.buffer);
   tracks.push({id,ends,period:ends.at(-1),decoder:new ImageDecoder({type:'image/gif',data:item.animated,preferAnimation:true})});
  }
  if(!tracks.length)throw Error('gif');
  const period=Math.max(...tracks.map(t=>t.period)),ms=Math.min(4800,Math.max(640,period));
  const changes=Math.max(...tracks.map(t=>t.ends.length*period/t.period));
  const count=changes<=8?8:changes<=16?16:changes<=32||ms<=1600?32:64;
  const options=[[8,96],[16,64],[32,48],[64,32]].filter(([n])=>n<=count).map(([n,size])=>strip(n,size));
  const reference=layerKeys.some(k=>face[k]!=='none')?strip(8,96):options[0];
  for(const t of tracks){
   t.samples=Array.from({length:count},(_,i)=>t.ends.findIndex(end=>(i*period/count)%t.period<end));
   // Preserve a brief change even if the capture times align with one frame.
   if(t.samples.every(n=>n===0))t.samples[count-count/8]=t.ends.length-1;
  }
  for(let i=0;i<count;i++){
   for(const t of tracks){
    if(!current())throw Error('cancel');
    const index=t.samples[i];
    if(index===t.index)continue;
    frames.get(t.id)?.close();frames.delete(t.id);
    const {image}=await t.decoder.decode({frameIndex:index,completeFramesOnly:true});
    frames.set(t.id,image);t.index=index;
   }
   if(reference!==options[0]&&i%(count/8)===0)
    reference.ctx.drawImage(await flatten(face,frames,images,true),i*8/count*96,0,96,96);
   const composite=await flatten(face,frames,images);
   for(const {ctx,side,count:n} of options){
    const cell=i*n/count;
    if(Number.isInteger(cell))ctx.drawImage(composite,cell*side,0,side,side);
   }
  }
  if(!current())throw Error('cancel');
  // Measure the eight-frame rendition for this exact composition. Never send
  // it alongside the denser one, or trade a larger packet for smoother motion.
  const base=encodeArt30(reference.canvas,'motion',ms);
  if(upgrade?.verify){
   const clip=upgrade.verify;
   if(ms!==clip.ms)return false;
   if(clip.motion===base)return true;
   const match=options.find(o=>o.count===api.avatars.motionFrames?.(clip.motion));
   return !!match&&clip.motion===encodeArt30(match.canvas,'motion',ms,base.length,match.side===32 ? .2 : 0);
  }
  if(upgrade&&(base!==upgrade.source.motion||ms!==upgrade.source.ms))throw Error('different source');
  const reuse=!upgrade&&canReuseClip(face),budget=reuse?Math.min(base.length,s.openedMotion.length):base.length;
  for(const {canvas} of options.reverse()){
   if(!current())throw Error('cancel');
   const motion=canvas===reference.canvas?base:encodeArt30(canvas,'motion',ms,budget,canvas.height===32 ? .2 : 0);
   if(motion&&motion.length<=budget)return {motion,ms};
  }
  if(reuse)return {motion:s.openedMotion,ms:s.openedMs};
  throw Error('art');
 }finally{
  for(const frame of frames.values())frame.close();
  for(const t of tracks)t.decoder.close();
 }
}
// A matching still alone is not consent to share a local animation. In
// particular, a linked device can replace just the public motion strip.
function motionApproved(motion,ms){
 return approvedMotion===undefined||!!approvedMotion&&approvedMotion.motion===motion&&approvedMotion.ms===ms;
}
function portraitHDSource(){
 const face=s.identity;
 if(!ready||!selfCurrent()||saving||!face||!publicPhoto||picture()!==publicPhoto||
    people[SELF].face!==publicFace||!isAnimated(face)||typeof ImageDecoder!=='function')return null;
 const {motion,ms}=cardArt30(SELF);
 return motion&&motionApproved(motion,ms)?face:null;
}

// Retain the actual change times, including changes to animated decorations.
// Uniform sampling is only needed for unusually long or very dense loops.
function portraitTimeline(tracks){
 const period=Math.max(...tracks.map(t=>t.period)),duration=Math.min(period,12000);
 const changes=new Set([0]);
 outer:for(const t of tracks)for(let start=0;start<period;start+=t.period){
  for(const end of t.ends){
   if(start+end>=period)break;
   changes.add(start+end);
   if(changes.size>120)break outer;
  }
 }
 const starts=changes.size>120?Array.from({length:120},(_,i)=>i*period/120):[...changes].sort((a,b)=>a-b);
 const timeline=[];
 for(const start of starts){
  const time=Math.round(start*duration/period),previous=timeline.at(-1);
  if(duration-time<20||previous&&time-previous.time<20)continue;
  const indices=tracks.map(t=>t.ends.findIndex(end=>start%t.period<end));
  if(previous&&indices.every((n,i)=>n===previous.indices[i]))continue;
  if(previous)previous.ms=time-previous.time;
  timeline.push({time,indices,ms:duration-time});
 }
 return timeline;
}

// Only a fresh, opaque canvas export leaves the compositor. Some platforms
// add a colour profile. Copy the VP8 chunk alone into a new WebP container.
async function portraitVP8(canvas,limit,current){
 for(const quality of [.94,.84,.68,.46,.28]){
  if(!current())return null;
  const blob=await new Promise(ok=>canvas.toBlob(ok,'image/webp',quality));
  if(blob?.type!=='image/webp'||!current())return null;
  if(blob.size>limit+4096)continue;
  const bytes=new Uint8Array(await blob.arrayBuffer()),v=new DataView(bytes.buffer);
  if(bytes.length<30||v.getUint32(0)!==0x52494646||v.getUint32(8)!==0x57454250)return null;
  for(let i=12;i+8<=bytes.length;){
   const size=v.getUint32(i+4,true),end=i+8+size+size%2;
   if(end>bytes.length)return null;
   if(v.getUint32(i)===0x56503820){
    if(12+end-i>limit)break;
    const result=new Uint8Array(12+end-i);
    result.set(bytes.subarray(0,12));
    new DataView(result.buffer).setUint32(4,result.length-8,true);
    result.set(bytes.subarray(i,i+8+size),12);
    return result;
   }
   i=end;
  }
 }
 return null;
}

// Compose once from the saved local sources, not the editor draft. Bound
// both the input decoding work and the output. Keep only one decoded image
// per layer plus a single output canvas, including on Android WebView.
async function renderPortraitHD(requested=()=>true){
 const face=portraitHDSource();
 if(!face)return null;
 const {motion,ms}=cardArt30(SELF);
 const current=()=>requested()&&portraitHDSource()===face&&cardArt30(SELF).motion===motion&&cardArt30(SELF).ms===ms;
 const tracks=[],decoded=new Map(),images=new Map(),frames=[];
 try{
  if(!current())return null;
  let pixels=0;
  for(const id of new Set([face.image,...layerKeys.map(k=>face[k]?.src)])){
   if(!id?.startsWith('gif:'))continue;
   const data=media.get(id)?.animated;
   if(!data)return null;
   const {width,height,ends}=gifInfo(data.buffer);
   pixels+=width*height;
   if(pixels>8000000)return null;
   tracks.push({id,data,pixels:width*height,ends,period:ends.at(-1)});
  }
  if(!tracks.length)return null;
  const timeline=portraitTimeline(tracks);
  if(timeline.length<2)return null;
  const side=timeline.length<=30?512:256;
  let work=0;
  for(const [i,t] of tracks.entries()){
   let last=-1;
   for(const {indices} of timeline){
    const n=indices[i];
    work+=t.pixels*(n<last?n+1:n-last);
    last=n;
   }
  }
  if(work>160000000)return null;
  // A pre-HD manifest does not record permission. Require its public
  // preview and the animation to match this particular source byte for byte.
  if(approvedMotion===undefined){
   if(await flatten(face,null,images)!==publicPhoto&&await flatten(face,null,images,true)!==publicPhoto)return null;
   if(!current()||!await filmstrip(face,revision,undefined,{current,verify:{motion,ms}}))return null;
  }
  if(!current())return null;
  for(const t of tracks)t.decoder=new ImageDecoder({type:'image/gif',data:t.data,preferAnimation:true});
  let remaining=3*1024*1024-4096;
  for(const step of timeline){
   for(const [i,t] of tracks.entries()){
    if(!current())return null;
    const index=step.indices[i];
    if(index===t.index)continue;
    decoded.get(t.id)?.close();decoded.delete(t.id);
    const {image}=await t.decoder.decode({frameIndex:index,completeFramesOnly:true});
    decoded.set(t.id,image);t.index=index;
   }
   if(!current())return null;
   const canvas=await flatten(face,decoded,images,false,side);
   const limit=Math.min(256*1024,Math.floor(remaining/(timeline.length-frames.length)));
   const bytes=await portraitVP8(canvas,limit,current);
   canvas.width=canvas.height=1;
   if(!bytes||!current())return null;
   remaining-=bytes.length;
   frames.push({ms:step.ms,bytes});
  }
  return {side,frames};
 }catch{return null;}
 finally{
  for(const frame of decoded.values())frame.close();
  for(const t of tracks)t.decoder?.close();
 }
}
function position(el,x,y,w,h,size,angle){
 el.style.left=x/6+'%';el.style.top=y/6.8+'%';
 el.style.width=w*size/600+'%';el.style.height=h*size/680+'%';
 el.style.transform='translate(-50%,-50%) rotate('+angle+'deg)';
}

// Each uploaded GIF has its own frame durations but all visible layers use
// one monotonic clock. Decode once per source, then paint every occurrence
// of the same layer in a single turn. Pausing releases all decoder buffers.
let playback=null;
function stopMotion(){
 const prior=playback;playback=null;
 if(!prior)return;
 clearTimeout(prior.timer);
 for(const track of prior.tracks){
  track.frame?.close();track.frame=null;
  track.decoder?.close();
 }
}
function removeSurface(el){
 const canvas=el.nextElementSibling;
 if(canvas?.hasAttribute('data-avatar-frame'))canvas.remove();
 el.hidden=false;
}
function drawMotion(el,frame,index){
 let surface=el.nextElementSibling;
 if(!surface?.hasAttribute('data-avatar-frame')){
  surface=document.createElement('canvas');
  surface.setAttribute('aria-hidden','true');surface.className=el.className;
  const extent=Number.parseFloat(el.closest('[data-fr-self]')?.style.getPropertyValue('--size'))||140;
  const dim=Math.min(540,Math.ceil(extent>=64?Math.max(256,extent*3):extent*2));
  const scale=Math.min(1,dim/Math.max(frame.displayWidth,frame.displayHeight));
  surface.width=Math.max(1,Math.round(scale*frame.displayWidth));surface.height=Math.max(1,Math.round(scale*frame.displayHeight));
  if(el.dataset.position)position(surface,...el.dataset.position.split(',').map(Number));
  el.after(surface);
 }
 if(surface.dataset.avatarFrame===String(index))return;
 const ctx=surface.getContext('2d');if(!ctx)return;
 ctx.imageSmoothingQuality='high';
 ctx.clearRect(0,0,surface.width,surface.height);
 ctx.drawImage(frame,0,0,surface.width,surface.height);
 surface.dataset.avatarFrame=index;el.hidden=true;
}
async function tickMotion(state){
 if(playback!==state)return;
 const elapsed=performance.now()-state.start;
 let wait=250;
 try{
  await Promise.all(state.tracks.map(async t=>{
   const time=elapsed%t.duration;
   const index=t.ends.findIndex(end=>time<end);
   wait=Math.min(wait,t.ends[index]-time);
   if(t.frame&&index===t.index)return;
   const result=await t.decoder.decode({frameIndex:index,completeFramesOnly:true});
   if(playback!==state){result.image.close();return;}
   t.frame?.close();t.frame=result.image;t.index=index;
  }));
  if(playback!==state)return;
  for(const track of state.tracks){
   for(const el of state.nodes.get(track.id)||[])if(el.isConnected)drawMotion(el,track.frame,track.index);
  }
  state.timer=setTimeout(()=>tickMotion(state),Math.max(16,wait-(performance.now()-state.start-elapsed)));
 }catch{
  if(playback!==state)return;
  stopMotion();
  for(const [id,nodes] of state.nodes){
   const item=media.get(id);if(!item)continue;
   item.native=true;
   for(const el of nodes){removeSurface(el);el.src=item.live;}
  }
 }
}
// Observe the container, since rendering into a canvas hides its image.
const observed=new Set();
// The optional friend cache never goes through profile sync or backups.
const refreshHD=api.avatars.direct&&typeof directPortraits30==='function'?directPortraits30({
 direct:api.avatars.direct,source:portraitHDSource,compose:renderPortraitHD,observed,guides,reduce,
 storage:{
  read,seal,current:()=>ready&&selfCurrent(),
  write:(writes,deletions)=>new Promise((resolve,reject)=>{
   const tx=db.transaction(store,'readwrite'),records=tx.objectStore(store);
   tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error);
   for(const id of deletions)records.delete(path(id));
   for(const [name,value] of writes)records.put(value,name);
  })
 }
}):()=>{};
const visibility=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
 let changed=false;
 for(const {target,isIntersecting} of entries){
  if(!observed.has(target)||!target.isConnected)continue;
  if(target.classList.contains('outOfView30')===!isIntersecting)continue;
  target.classList.toggle('outOfView30',!isIntersecting);
  if(target.hasAttribute('data-fr-self'))changed=true;
 }
 if(changed)refreshMotion();
 refreshHD();
}):null;
function observePortrait(node){
 if(!node||observed.has(node)||signal.aborted)return;
 // A whole decorated face may occupy just 21 px of a 32 px thumbnail.
 // Use the independently validated 128 px poster in call tiles until
 // the first decoded HD frame. Its mask also has full poster resolution.
 if(node.matches('.loop30[data-portrait]')&&node.closest('.peerBody,.phVideo')){
  const id=Number(node.dataset.portrait),uid=people[id]?.uid;
  const photo=uid&&api.avatars.get(uid);
  if(photo&&id!==SELF&&cardArt30(id).motion&&Number(node.dataset.frames)>8){
   const poster=new Image();
   poster.className='portraitStill30';poster.alt='';poster.draggable=false;
   poster.src=avatarUrl(photo);
   node.append(poster);
  }
 }
 observed.add(node);visibility?.observe(node);refreshHD();
}
function releasePortraits(){
 let changed=false;
 for(const node of observed)if(!node.isConnected){
  visibility?.unobserve(node);observed.delete(node);
  if(node.hasAttribute('data-fr-self'))changed=true;
 }
 if(changed&&!signal.aborted)refreshMotion();
 refreshHD();
}
listen(signal,'abort',()=>{visibility?.disconnect();observed.clear();pendingDetails.clear();detailSheets.clear();});
function refreshMotion(){
 refreshHD();
 const nodes=new Map(),still=motionOff()||document.hidden;
 for(const el of $$('img[data-art]',root)){
  const id=el.dataset.art,item=media.get(id);
  if(!item?.animated)continue;
  observePortrait(el.closest('[data-fr-self]'));
  const active=!still&&!el.closest('dialog:not([open]),.outOfView30');
  const managed=active&&!item.native&&typeof ImageDecoder==='function';
  const url=active&&!managed?item.live:item.poster;
  if(el.getAttribute('src')!==url)el.src=url;
  if(!managed){removeSurface(el);continue;}
  if(!nodes.has(id))nodes.set(id,[]);
  nodes.get(id).push(el);
 }
 const ids=[...nodes.keys()].sort().join('|');
 if(!ids){stopMotion();return;}
 if(playback?.ids===ids){
  playback.nodes=nodes;
  for(const t of playback.tracks)if(t.frame)for(const el of nodes.get(t.id))drawMotion(el,t.frame,t.index);
  return;
 }
 stopMotion();
 const tracks=[];
 for(const [id,targets] of nodes){
  const item=media.get(id);
  for(const el of targets)removeSurface(el);
  try{
   const {ends}=gifInfo(item.animated.buffer);
   tracks.push({id,ends,duration:ends.at(-1),decoder:new ImageDecoder({type:'image/gif',data:item.animated,preferAnimation:true})});
  }catch{
   item.native=true;
   for(const el of targets)el.src=item.live;
  }
 }
 if(tracks.length){
  playback={tracks,nodes,ids,start:performance.now()};
  tickMotion(playback);
 }
}
listen(signal,'abort',stopMotion);
function motionVisibility(){
 frUI.classList.toggle('hiddenMotion30',document.hidden);
 if(!document.hidden&&!motionOff()){
  for(const strip of $$(':is(.phVideo,.peerBody,dialog[open]) .loop30[data-portrait]',root)){
   const img=strip.querySelector('img');
   if(img?.naturalHeight&&!strip.querySelector('canvas')){
    enhancePortrait(img,strip,Number(strip.dataset.frames),strip.classList.contains('portraitArt30')).catch(()=>{});
   }
  }
 }
 refreshMotion();
}
listen(document,'visibilitychange',motionVisibility);
if(reduce.addEventListener)listen(reduce,'change',refreshMotion);
frUI.classList.toggle('hiddenMotion30',document.hidden);

function decorate(scope){
 for(const el of $$('[data-fr-self] [data-wear]',scope)){
  if(el.style.backgroundImage)continue;
  el.style.backgroundImage='url("stream/assets/wear-'+el.dataset.wear+'.svg")';
 }
 for(const el of $$('img[data-position]',scope))position(el,...el.dataset.position.split(',').map(Number));
 for(const el of $$('[data-crop]',scope))el.style.transform=cropTransform(...el.dataset.crop.split(',').map(Number));
 refreshMotion();
}
function friendSample(x,small=false){
 const flat=z=>'<span class="av" data-friend-preview data-lumo-style="--size:'+z+'px"><img alt="" data-flat-avatar src="'+esc(personAvatar(people[SELF]))+'"></span>';
 return '<div class="seenBy"><div class="friendMessage">'+flat(small?34:42)+'<div><b>'+nameOf(SELF)+'</b> <time>'+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})+'</time><p>Сообщение в чате</p></div></div>'+
 '<div class="friendVoice">'+icon('sound',16)+' Голосовой канал<div class="samplePerson">'+flat(24)+'<span class="cut">'+nameOf(SELF)+'</span>'+icon('mic',14)+'</div></div></div>';
}
const canAnimate=a=>!!api.avatars.validArt&&(isAnimated(a)||canReuseClip(a));
function shareControl(){
 const label='Показывать анимацию друзьям';
 const hint=!s.publish?'Друзья увидят только стоп-кадр.':!isAnimated(s.avatarDraft)?
  'На этом устройстве есть только миниатюра. Для HD выберите исходный GIF.':
  'HD передаётся напрямую друзьям. Пока оно загружается, в звонке виден стоп-кадр. Исходный файл остаётся у вас.';
 return custom('A01.broadcast',label,row('<span class="grow"><b>'+label+'</b><small aria-live="polite">'+hint+'</small></span>',
  '<span aria-hidden="true" class="switch '+(s.publish?'on':'')+'"></span>'),()=>{s.publish=!s.publish;},
  'frEnable toggle shareMotion30','aria-pressed="'+!!s.publish+'"');
}
function avatarEditor(){
 const a=s.avatarDraft
 const sharing=canAnimate(a);
 const fields=Object.entries(layers).map(([k,[label,items]])=>{
 const choices=Object.entries({none:'Без '+({hat:'убора',trim:'детали',rim:'рамки'}[k]),...items})
 return `<section class="wardrobe"><div class="paletteHead"><h3>${label}</h3>${layerButtons(k,label)}</div>${myLayersRow(k)}<div class="wearGrid">${choices.map(([id,name])=>{
 let visual=id==='none'?icon('x',18):profileAvatar({...cleanFace(a.photo),base:a.base,image:a.image,shape:a.shape,zoom:a.zoom,shift:a.shift,vertical:a.vertical,[k]:id},32)
 return custom('A01.'+k+'.'+id,label+' · '+name,'<span class="wearVisual">'+visual+'</span><span>'+name+'</span>',()=>a[k]=id,'wearChoice','aria-pressed="'+(a[k]===id)+'"')
 }).join('')}</div></section>`
 }).join('')
 return `<section class="lookPanel profileEditor">
 <div class="wearPreview"><div class="wearFocus">${profileAvatar(a,92,true)}<div><b class="cut">${esc(s.name)}</b>${link('A01.editorPhoto','Фото или GIF',()=>startPhoto(true),'photo')}</div></div><div class="friendSide"><b>${sharing&&s.publish?'У друзей · Анимация':'У друзей · Стоп-кадр'}</b>${friendSample(a,true)}</div></div>
 <div class="paletteHead faceShape"><div class="wrap">${Object.entries(shapes).map(([key,t])=>custom('A01.shape.'+key,t,'<span class="shapeGlyph '+key+'"></span>'+t,()=>a.shape=key,a.shape===key?'sel':'secondary','aria-pressed="'+(a.shape===key)+'"')).join('')}</div><div class="wrap">${previewMotion(a)}${link('A01.plain','Снять украшения',()=>Object.assign(a,{hat:'none',trim:'none',rim:'none'}),'x')}</div></div>
 ${fields}
 <div class="assetHelp"><small>Анимация — GIF. Для неподвижных украшений подойдут PNG и WebP с прозрачностью. До 16 МБ на файл.</small><a download="FrameRoom-600x680.svg" href="stream/assets/avatar-guide.svg">Шаблон 600 × 680</a></div>
 <div class="avatarActions${sharing?' hasMotion30':''}">${sharing?shareControl():'<small>Друзья увидят стоп-кадр. Исходники остаются на устройстве.</small>'}${btn('A01.cancelAvatar','Отмена',leaveAvatar)}${main('A01.commit','Сохранить аватар',commitAvatar)}</div>
 </section>`
}
function layerButtons(k,label){
 const x=s.avatarDraft[k],items=s.myLayers[k]
 return `<div class="assetButtons">${typeof x==='object'?link('A01.adjust.'+k,'Подогнать',()=>beginFit(k,x),'tune'):''}${custom('A01.upload.'+k,'Загрузить · '+label,icon('plus',16)+'Загрузить',()=>{$('#file-'+k,dialog).click();return false},'secondary')}<input class="assetInput" type="file" hidden id="file-${k}" data-layer="${k}" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Загрузить · ${label}"></div>`
}
function myLayersRow(k){
 const items=s.myLayers[k],a=s.avatarDraft
 if(!items.length)return ''
 return '<div class="personalLayers">'+items.map((v,i)=>{
 const yes=a[k]?.src===v.src
 return `<div class="ownLayer">${custom('A01.own.'+k+'.'+i,'Примерить · '+layers[k][0]+' '+(i+1),profileAvatar({...cleanFace(a.photo),base:a.base,image:a.image,zoom:a.zoom,shift:a.shift,vertical:a.vertical,shape:a.shape,[k]:v},32),()=>{a[k]=v},'layerPick','aria-pressed="'+yes+'"')}${ico('A01.drop.'+k+'.'+i,'x','Удалить из моих загрузок',()=>{s.dropKey=k;s.dropIndex=i;show('dropAsset')},'tiny')}</div>`
 }).join('')+'</div>'
}
function placement(k,v,full=false){
 const template=full||Math.abs(v.w/v.h-600/680)<.012
 const [w,h,x,y]=template?[600,680,300,340]:({hat:[400,222,279,126],trim:[225,188,167,548],rim:[548,548,300,380]})[k]
 return {x,y,angle:0,size:+Math.max(5,Math.min(260,Math.min(w/v.w,h/v.h)*100)).toFixed(0)}
}
function setPlacement(v){s.assetX=v.x;s.assetY=v.y;s.assetSize=v.size;s.assetTurn=v.angle}
function beginFit(k,v,initial=false){
 s.assetKind=k;s.assetBase=v;s.assetInfo=(v.src.startsWith('gif:')?'GIF · ':'')+v.w+' × '+v.h+' px'
 setPlacement(initial?placement(k,v):v)
 show('fitAsset')
}
function fittedLayer(){return validLayer({...s.assetBase,x:s.assetX,y:s.assetY,angle:s.assetTurn,size:s.assetSize})}
function applyAsset(){
 let v=fittedLayer(),k=s.assetKind,items=s.myLayers[k]
 if(!v)return bad('Повторно выберите изображение.')
 const index=items.findIndex(x=>x.src===v.src)
 if(index!==-1)items[index]=v;else items.unshift(v)

 s.avatarDraft[k]=v;close();
}
function fitAsset(){
 const k=s.assetKind,x={...s.avatarDraft,[k]:fittedLayer()}
 const control=(id,key,t,max,min=0,unit='')=>slider('A01.fit.'+id,key,t,max,0,unit,min)
 return popup('A01','Подогнать украшение',`<div class="fitHead"><b>${layers[k][0]}</b><small>${s.assetInfo}</small></div>
 <div class="assetFit"><div><div class="fitCanvas" aria-label="Положение украшения">${profileAvatar(x,200)}</div><div class="fitMini">${profileAvatar(x,36)}${profileAvatar(x,24)}<small>Чат и канал</small></div></div>
 <div class="assetControls">${control('size','assetSize','Масштаб',260,5,'%')}${control('turn','assetTurn','Поворот',180,-180,'&deg;')}${control('x','assetX','По горизонтали',600)}${control('y','assetY','По вертикали',680)}
 <div class="wrap">${link('A01.snap','Сбросить',()=>setPlacement(placement(k,s.assetBase)),'retry')}${link('A01.fullArt','На весь холст',()=>setPlacement(placement(k,s.assetBase,true)))}</div></div></div>
 <small>Перетащите рисунок на фото или используйте ползунки. За границами холста рисунок обрезается.</small>`,btn('A01.stopFit','Отмена',close)+main('A01.applyFit','Примерить',applyAsset),true)
}
function previewMotion(x){
 if(!isAnimated(x))return ''
 if(S.reduce||reduce.matches)return '<small class="gifOff">GIF · Движение ограничено</small>'
 return btn('A01.motionPreview',s.pausePortrait?'Запустить GIF':'Пауза GIF',()=>{s.pausePortrait=!s.pausePortrait;},s.pausePortrait?'play':'pause')
}

function startPhoto(){
 const a=s.avatarDraft;
 Object.assign(s,{tempPhoto:a.photo,tempBase:a.base,tempImage:a.image||'',zoom:a.zoom,shift:a.shift,vertical:a.vertical??50});
 show('crop');
}
function saveCrop(){
 Object.assign(s.avatarDraft,{photo:s.tempPhoto,base:s.tempBase,image:s.tempImage||'',zoom:s.zoom,shift:s.shift,vertical:s.vertical});
 close();
}
function photoDialog(){
 const temp={...cleanFace(s.tempPhoto),image:s.tempImage,base:s.tempBase};
 const art='<img alt="" src="'+esc(source(temp))+'">';
 const title=s.tempImage?.startsWith('gif:')?'Анимированный аватар':'Выберите кадр';
 return popup('A01',title,stack(
 '<div class="photoCrop"><div id="crop" data-crop="'+[s.zoom,s.shift,s.vertical].join(',')+'">'+art+'</div></div>',
 '<div class="cropChoices">'+[0,2,5,7].map(i=>custom('A01.sample.'+i,'Выбрать фото '+(i+1),profileAvatar(cleanFace(i),38),()=>Object.assign(s,{tempPhoto:i,tempImage:'',tempBase:null,zoom:100,shift:50,vertical:50}),'secondary')).join('')+
 btn('A01.uploadPhoto','Фото или GIF',()=>{$('#file-photo',dialog).click();return false;},'plus')+
 '<input type="file" hidden id="file-photo" data-layer="photo" accept="image/jpeg,image/png,image/webp,image/gif"></div>',
 sub('Файл до 16 МБ. Перед сохранением можно выбрать, увидят друзья анимацию или стоп-кадр.'),
 slider('A01.zoom','zoom','Масштаб',200,100,'%',100),slider('A01.shift','shift','По горизонтали',100,50),slider('A01.vertical','vertical','По вертикали',100,50)
 ),btn('A01.abort','Отмена',close)+main('A01.apply',s.photoOnly?'Применить':'Примерить',saveCrop));
}
function dropAsset(){
 return popup('A01','Удалить из загрузок?',sub('На аватаре украшение останется. Изменения вступят в силу после сохранения аватара.'),
  btn('A01.keepLayer','Отмена',close)+main('A01.deleteLayer','Удалить',()=>{s.myLayers[s.dropKey].splice(s.dropIndex,1);close();}));
}


function syncFit(){
 if(s.modal==='fitAsset'){
  const v=fittedLayer();if(!v)return;
  for(const el of $$('.assetFit .overlay-'+s.assetKind+' .localPicture',dialog)){
   el.dataset.position=[v.x,v.y,v.w,v.h,v.size,v.angle].join(',');
   position(el,v.x,v.y,v.w,v.h,v.size,v.angle);
  }
 }else if(s.modal==='crop'){
  const crop=$('#crop',dialog);
  crop.dataset.crop=[s.zoom,s.shift,s.vertical].join(',');
  crop.style.transform=cropTransform(s.zoom,s.shift,s.vertical);
 }
 for(const el of $$('[data-adjust]',dialog)){
  el.value=s[el.dataset.adjust];el.nextElementSibling.textContent=el.value;
  el.style.setProperty('--track',100*(+el.value-Number(el.min))/(Number(el.max)-Number(el.min))+'%');
 }
}
listen(dialog,'input',event=>{
 if(!inEditor()||saving)return;
 const el=event.target;
 if(el.matches('input[type=range][data-adjust]')){
  s[el.dataset.adjust]=Number(el.value);syncFit();
 }
});
listen(dialog,'change',event=>{
 const el=event.target;
 if(!inEditor()||!el.matches('input[type=file][data-layer]'))return;
 const file=el.files?.[0];el.value='';importGraphic(file,el.dataset.layer);
});
listen(dialog,'pointerdown',event=>{
 const box=event.target.closest('.fitCanvas');
 if(!box||!inEditor()||saving||event.button!==0)return;
 const frame=box.getBoundingClientRect(),x=s.assetX,y=s.assetY;
 box.setPointerCapture(event.pointerId);event.preventDefault();
 box.onpointermove=e=>{
  s.assetX=Math.round(clampNumber(x+(e.clientX-event.clientX)*600/frame.width,0,600,x));
  s.assetY=Math.round(clampNumber(y+(e.clientY-event.clientY)*680/frame.height,0,680,y));syncFit();
 };
 box.onlostpointercapture=()=>{box.onpointermove=null;};
});
let draftPreview=0,previewTimer=0,previewClip=null;
async function clipFor(face,serial,preview){
 // A linked device may have only the public copy. With the private source
 // available, an explicit save also upgrades an older eight-frame portrait.
 if(canReuseClip(face)&&(!isAnimated(face)||typeof ImageDecoder!=='function'||api.avatars.motionFrames?.(s.openedMotion)>8))
  return {motion:s.openedMotion,ms:s.openedMs};
 const stamp=JSON.stringify(face);
 if(previewClip?.stamp===stamp)return previewClip.clip;
 const clip=await filmstrip(face,serial,preview);
 if(preview===draftPreview&&inEditor()&&revision===serial)previewClip={stamp,clip};
 return clip;
}
function previewForFriends(draft,preview){
 if(!s.publish||!canAnimate(draft)||motionOff()||saving)return;
 const serial=revision;
 const current=()=>preview===draftPreview&&serial===revision&&inEditor()&&!saving;
 previewTimer=setTimeout(async()=>{
  if(!current())return;
  try{
   const clip=await clipFor(draft,serial,preview);
   if(!current()||motionOff())return;
   for(const el of $$('[data-friend-preview]',dialog)){
    el.innerHTML=friendFrames30(clip);applyStyles(el);
   }
  }catch{
   if(current())status('Не удалось подготовить анимацию для друзей. Выберите другой GIF или оставьте стоп-кадр.');
  }
 },140);
}
function refreshEditor(){
 if(!inEditor())return;
 clearTimeout(previewTimer);
 const el=$('#avatarStudio3',dialog),tool=s.modal,serial=++draftPreview;
 const previous=$('#overlay',dialog),before=!!previous,scroller=el.closest('.scroll');
 const statusNode=$('#avatarStatus3',dialog);
 if(previous){el.before(statusNode);previous.remove();}
 for(const child of dialog.children)child.inert=false;
 if(!before&&tool)s.scroll=scroller.scrollTop;
 const toolMarkup=tool==='fitAsset'?fitAsset:tool==='dropAsset'?dropAsset:photoDialog;
 refresh(el,()=>avatarEditor()+(tool?toolMarkup():''));
 if(tool){
  const overlay=$('#overlay',el);
  for(const child of dialog.children)child.inert=true;
  dialog.append(overlay);$('.avatarTool footer',overlay).before(statusNode);
  if(!before)$('header button',overlay)?.focus({preventScroll:true});
 }else if(before)scroller.scrollTop=s.scroll||0;
 decorate(root);syncFit();prune();
 if(!tool){
  const draft=normalizeFace(s.avatarDraft);
  flatten(draft).then(photo=>{
   if(serial!==draftPreview||!inEditor())return;
   for(const img of $$('img[data-flat-avatar]',dialog))img.src=avatarUrl(photo,draft.photo);
   previewForFriends(draft,serial);
  }).catch(()=>{if(serial===draftPreview&&inEditor())status('Не удалось подготовить стоп-кадр. Выберите другое изображение.');});
 }
}
function discard(){
 if(!s.avatarDraft)return;
 clearTimeout(previewTimer);previewClip=null;
 revision++;draftPreview++;s.avatarDraft=null;
 s.myLayers={hat:[],trim:[],rim:[]};s.assetBase=null;s.tempImage='';s.modal='';
 s.pausePortrait=s.previousPause;prune();decorate(root);
}
function leaveAvatar(){
 discard();dismiss();
}
function canReuseClip(a){
 return !!s.openedMotion&&JSON.stringify(normalizeFace(a))===s.openedDraft;
}
function sameClip(){
 const current=api.avatars.art?.(uid());
 return (current?.motion||'')===s.openedMotion&&(current?.ms||0)===s.openedMs;
}
async function commitAvatar(){
 if(!inEditor()||saving)return;
 const serial=++revision,face=normalizeFace(s.avatarDraft);
 const p=people[SELF],container=$('#avatarStudio3',dialog);
 if(!sameClip()||picture()!==s.openedPhoto||p.face!==s.openedFace)return status('Аватар изменился на другом устройстве. Откройте редактор заново.');
 clearTimeout(previewTimer);
 saving=true;container.inert=true;status('Сохраняем аватар…');
 try{
  const photo=await flatten(face);
  const animated=s.publish&&canAnimate(face);
  let clip={motion:'',ms:0};
  if(animated){
   try{clip=await clipFor(face,serial);}
   catch{if(inEditor())status('Не удалось подготовить анимацию. Выберите другой GIF или отключите показ анимации друзьям.');return;}
  }
  if(!inEditor()||revision!==serial)return;
  const approval=animated&&isAnimated(face)?{motion:clip.motion,ms:clip.ms}:null;
  await storeFace(face,s.myLayers,photo,serial,approval);
  if(!inEditor()||revision!==serial)return;
  if(!sameClip()||picture()!==s.openedPhoto||p.face!==s.openedFace||!api.rename(p.name,face.photo,photo,api.avatars.validArt?{...cardArt30(SELF),...clip}:undefined))throw Error('changed');
  if(api.preferences?.()?.studioInitials===true)api.savePreferences({...api.preferences(),studioInitials:false});
  library=s.myLayers;s.identity=face;publicPhoto=photo;publicFace=face.photo;approvedMotion=approval;s.previousPause=s.pausePortrait;
  discard();dismiss();render();
  toast(animated?'Аватар сохранён. Анимация для друзей включена.':isAnimated(face)?'Аватар сохранён. Друзья увидят стоп-кадр.':'Аватар сохранён');
 }catch(err){
  if(inEditor())status(err.message==='changed'?'Профиль изменился. Откройте редактор заново.':'Аватар не сохранён. Проверьте изображение и свободное место на устройстве.');
 }finally{saving=false;container.inert=false;}
}
async function open(photoOnly=false){
 if(!uid()||saving)return;
 discard();onRender();
 const serial=++revision;
 presentSetting30('avatarStudio',document.documentElement.dataset.frDevice==='android'?'Аватар':'Мой аватар','<div id="avatarStatus3" role="status">Открываем библиотеку…</div><div id="avatarStudio3"></div>','me');
 await loading;
 const current=()=>serial===revision&&S.dialog==='avatarStudio'&&dialog.open&&selfCurrent();
 if(!current())return;
 if(!ready||storageError)return status('Локальное хранилище недоступно. Библиотека и сохранённый аватар не изменены.');
 try{
  for(const id of idsFor(null,library)){
   if(!current())return;
   await readArt(id);
  }
 }catch{if(current())status('Не удалось открыть библиотеку украшений. Сохранённый аватар не изменён.');return;}
 if(!current())return;
 s.name=people[SELF].name;s.previousPause=s.pausePortrait;s.modal='';
 s.openedFace=people[SELF].face;s.openedPhoto=picture();
 const currentArt=api.avatars.art?.(uid());
 s.openedMotion=currentArt?.motion||'';s.openedMs=currentArt?.ms||0;
 s.myLayers=Object.fromEntries(layerKeys.map(k=>[k,library[k].map(v=>({...v}))]));
 s.avatarDraft=s.identity&&s.openedPhoto===publicPhoto&&s.openedFace===publicFace?
  normalizeFace(s.identity):{...cleanFace(s.openedFace),base:s.openedPhoto};
 // Default to the animated rendition for a new GIF. An existing private
 // composition stays private, even when only a frame or hat is edited.
 const sameSource=!isAnimated(s.avatarDraft)||motionApproved(s.openedMotion,s.openedMs);
 s.publish=!!s.openedMotion&&sameSource||!isAnimated(s.avatarDraft);
 s.openedDraft=sameSource?JSON.stringify(normalizeFace(s.avatarDraft)):'';
 s.photoOnly=photoOnly;if(photoOnly)startPhoto();
 status();refreshEditor();
}
// Recreate only a previously shared composition from its own encrypted
// local library. The legacy still and strip must both match byte for byte.
async function upgradePortrait(){
 const face=s.identity,serial=revision;
 if(!face||!selfCurrent()||!publicPhoto||!api.avatars.usePortrait||inEditor())return;
 const {motion='',ms=0}=cardArt30(SELF);
 if(isAnimated(face)!==!!motion||motion&&api.avatars.motionFrames?.(motion)!==8)return;
 if(!motion&&portraitExtent(face)===250)return;
 const source={owner,face:publicFace,photo:publicPhoto,motion,ms};
 const current=()=>selfCurrent()&&s.identity===face&&serial===revision&&!inEditor()&&
  picture()===source.photo&&people[SELF].face===source.face&&
  (cardArt30(SELF).motion||'')===motion&&(cardArt30(SELF).ms||0)===ms;
 if(!current())return;
 const memo='rendition-v2',bytes=await read(memo);
 if(!current())return;
 if(bytes){
  const saved=JSON.parse(new TextDecoder().decode(bytes));
  if(JSON.stringify(saved.source)===JSON.stringify(source)&&api.avatars.usePortrait(source,saved.still,saved.clip))return;
 }
 if(motion&&typeof ImageDecoder!=='function')return;
 const images=new Map();
 if(await flatten(face,null,images,true)!==source.photo||!current())return;
 const still=await flatten(face,null,images);
 if(!current()||still.length>source.photo.length)return;
 const clip=motion?(await filmstrip(face,serial,undefined,{source,current})).motion:'';
 if(!current()||!api.avatars.usePortrait(source,still,clip))return;
 const [name,value]=await seal(memo,new TextEncoder().encode(JSON.stringify({source,still,clip})));
 if(current())db.transaction(store,'readwrite').objectStore(store).put(value,name);
}
function own(size,dot){
 if(uid()&&api.preferences?.()?.studioInitials===true&&!picture())return initials30(people[SELF].name,size,dot);
 if(s.identity&&!isAnimated(s.identity)&&api.avatars.art?.(uid())?.motion)return '';
 if(!ready||!s.identity||!selfCurrent()||publicPhoto!==picture()||publicFace!==people[SELF].face)return '';
 return profileAvatar(s.identity,size,dot,true);
}
function onRender(){
 if(!uid()||signal.aborted)return;
 if(!loading){
  owner=uid();loading=load();
  loading.then(()=>{
   refreshHD();
   if(!ready||!selfCurrent()||!s.identity)return;
   if(!host.hidden)render();
   // Optional, local-only. Old cards remain usable if the source is missing.
   upgradePortrait().catch(()=>{});
  });
 }
 refreshHD();
 if(s.avatarDraft&&!inEditor())discard();
 if(s.identity||s.avatarDraft)decorate(root);
}
install('avatarStudio','avatarStudio',()=>{
 const pending=$('#profilePending30',dialog);
 if(S.dialog==='profile'&&pending&&!pending.hidden){$('small',pending).textContent='Сохраните изменения профиля или отмените их перед примеркой.';return;}
 open();
},(fn,el)=>{
 if(saving||!inEditor())return;
 status();
 const result=fn(el);
 if(result===false||result?.then||!inEditor())return;
 refreshEditor();
});
listen(dialog,'close',()=>{if(!dialog.open){discard();refreshMotion();}});
listen(dialog,'cancel',e=>{
 if(S.dialog!=='avatarStudio')return;
 if(saving||s.modal){
  e.preventDefault();e.stopImmediatePropagation();
  if(!saving){close();refreshEditor();}
 }
},true);
listen(dialog,'click',e=>{
 if(S.dialog==='avatarStudio'&&saving){e.preventDefault();e.stopImmediatePropagation();}
},true);
if(typeof MutationObserver==='function'){
 const changes=new MutationObserver(()=>{
  if(s.avatarDraft&&!inEditor())discard();
  else if(s.identity&&S.dialog!=='avatarStudio')decorate(dialog);
 });
 changes.observe(dialog,{childList:true});
 listen(signal,'abort',()=>changes.disconnect());
}
function sharingHint(){
 if(api.avatars.art?.(uid())?.motion)return !ready||portraitHDSource()?'Анимация включена · HD при прямой связи':'Для HD выберите исходный GIF на этом устройстве';
 if(selfCurrent()&&publicPhoto===picture()&&publicFace===people[SELF].face&&isAnimated(s.identity))
  return 'Друзья видят стоп-кадр. Нажмите, чтобы включить анимацию.';
 return '';
}
return {own,open,onRender,sharingHint,observePortrait,releasePortraits};
})();
function ownAvatar3(size,status){return avatarStudio3.own(size,status);}
function openAvatarStudio(){return avatarStudio3.open();}

// Keep the desktop-only shortcuts accessible under the profile. The section
// list already contains the full editors for sound, appearance and quality.
function localSettings30(){
 const row=(id,ic,label)=>'<button type="button" class="entry" '+act(id)+'>'+frIcon(ic)+'<b class="grow">'+esc(label)+'</b>'+frIcon('next',16)+'</button>';
 const tray=document.getElementById('desktopTray');
 const keys=[['Поиск','Ctrl K'],['Микрофон в разговоре','M'],['Камера в разговоре','V'],['Отправить сообщение','Enter'],['Пауза и продолжение','Пробел'],['На весь экран','F'],['Вернуться','Esc']];
 return '<hr><section class="stack localSettings30"><h3>На этом ПК</h3>'+
  (meshAvailable()?row('meshTalk','qr',meshPeer()?'Состояние связи Mesh':'Добавить друга по QR'):'')+
  row('backup','down','Сохранить копию профиля в файл')+noticeControls30()+
  '<label class="quality-choice">Качество показа по умолчанию<select id="defaultQuality">'+
  qualities.slice(1).map((q,i)=>'<option value="'+(i+1)+'"'+(i+1===S.defaultQuality?' selected':'')+'>'+esc(q)+'</option>').join('')+'</select></label>'+
  compactRadio('VolumeX','Начинать показ без звука','Звук источника можно изменить перед показом',S.hideSound,'hideSound')+
  row('distribution','screen','Раздача при просмотре')+
  (tray&&!tray.hidden?preferenceButton('desktopTray','Свернуть в трей','Minimize'):'')+
  '<div class="shortcuts"><h3>Быстрые клавиши</h3>'+keys.map(([label,key])=>'<div>'+label+'<kbd>'+key+'</kbd></div>').join('')+'</div></section>';
}
// The form edits the owner's display name and photo only. Friend cards never
// enter this branch and keep the regular profile actions.
function openSelf30(fromSettings=false){
 const p=people[SELF];
 if(!p?.uid)return editIdentity();
 const phone=document.documentElement.dataset.frDevice==='android';
 const item=(ic,label,caption,action,val='',attributes='')=>
  '<button type="button" class="entry" '+act(action,val)+' '+attributes+'>'+frIcon(ic)+
  '<div class="grow"><b>'+label+'</b><small>'+caption+'</small></div>'+frIcon('next',16)+'</button>';
 const face=ava(SELF,80).replace('class="avatar av"','class="avatar av identityFace"');
 const picture=api.avatars.get(p.uid)||null;
 const initials=api.preferences()?.studioInitials===true&&!picture;
 const devices=api.account?.paired?.()?'ПК и телефон':phone?'Только этот телефон':'Только этот ПК';
 const body='<div class="stack selfForm30" data-profile-id="'+SELF+'">'+
  cardBanner30(SELF)+
  '<div class="row selfPhoto30"><button id="profilePicture30" type="button" '+act('setup','','Выбрать стандартное фото или изменить профиль')+'>'+face+'</button>'+
  '<button type="button" class="secondary" data-self30="crop" data-id="A01.photo">'+frIcon('photo')+'Фото или GIF</button>'+
  '<button type="button" class="green" data-self30="remove" data-id="A01.remove"'+(initials?' hidden':'')+'>Убрать фото</button></div>'+
  '<label>Ваше имя<input id="profileName30" data-id="A01.name" maxlength="24" autocomplete="off" value="'+esc(p.name)+'"></label>'+
  '<div id="profilePending30" hidden><small role="status">Есть несохранённые изменения</small><div class="wrap">'+
  '<button type="button" class="secondary" data-id="A01.discard" data-self30="revert">Отмена</button><button type="button" class="primary" data-id="A01.save" data-self30="save">Сохранить</button></div></div>'+
  item('photo','Настроить аватар',avatarStudio3.sharingHint()||(phone?'Фото, GIF и украшения':'Фото, GIF, головной убор, детали и рамка'),'avatarStudio','','data-id="A01.avatar"')+
  (api.avatars.saveArt?'<button type="button" class="entry" data-self30="banner" data-id="A01.banner">'+frIcon('photo')+'<div class="grow"><b>Баннер и эффекты</b><small>Оформление карточки для друзей</small></div>'+frIcon('next',16)+'</button>':'')+
  '<hr>'+item('user','Статус','<span data-profile-status>'+esc(p.bio)+'</span>','expandSelf30','presencePanel30','data-id="F03.set" aria-expanded="false" aria-controls="presencePanel30"')+
  '<div id="presencePanel30" hidden>'+presencePicker()+'</div>'+
  item('friends','Обменяться кодами друзей',phone?'Мой код и заявки':'Показать свой код или отправить заявку','expandSelf30','codePanel30','data-id="F02.my" aria-expanded="false" aria-controls="codePanel30"')+
  '<div class="stack" id="codePanel30" hidden><button type="button" class="secondary" '+act('copyCode')+'>'+frIcon('copy',16)+codeOf(p.uid)+'</button>'+
  '<button type="button" class="secondary" '+act('addfriend')+'>Добавить друга</button></div>'+
  (!meshOnly?item('mobile','Связанные устройства',devices,'devices','','data-id="A04.list"'):'')+
  '</div>';
 presentSetting30('profile','Профиль',body+(fromSettings&&!phone?localSettings30():''),'me');
 if(fromSettings&&!phone){
  dialog.classList.add('settings-sheet');
  if(innerWidth<=960)$('.settingSmallBack',dialog)?.click();
 }
 const wrapper=$('.selfForm30',dialog),name=$('#profileName30',wrapper),pending=$('#profilePending30',wrapper);
 let remove=false;
 const update=()=>{
  pending.hidden=!remove&&name.value===p.name;
  $('small',pending).textContent=name.value.trim()?'Есть несохранённые изменения':'Введите имя.';
  $('[data-self30=save]',pending).disabled=!name.value.trim();
 };
 name.oninput=update;
 wrapper.onclick=e=>{
  const button=e.target.closest('button');
  if(!button)return;
  const which=button.dataset.self30;
  if(which==='banner'){
   if(!pending.hidden){$('small',pending).textContent='Сначала сохраните или отмените изменения профиля.';return;}
   editBanner30(fromSettings);return;
  }
  if(button.dataset.do==='expandSelf30'){
   const target=$('#'+button.dataset.val,wrapper);
   target.hidden=!target.hidden;button.setAttribute('aria-expanded',String(!target.hidden));
   if(!target.hidden)target.scrollIntoView({block:'nearest'});
   e.stopPropagation();return;
  }
  if(!pending.hidden&&(['avatarStudio','setup'].includes(button.dataset.do)||which==='crop')){
   e.preventDefault();e.stopPropagation();
   $('small',pending).textContent='Сохраните изменения профиля или отмените их перед примеркой.';
   return;
  }
  if(which==='crop')avatarStudio3.open(true);
  if(which==='remove'){
   remove=true;button.hidden=true;$('#profilePicture30',wrapper).innerHTML=initials30(name.value,80);applyStyles(wrapper);update();
  }
  if(which==='revert'){
   name.value=p.name;remove=false;$('#profilePicture30',wrapper).innerHTML=face;
   $('[data-self30=remove]',wrapper).hidden=initials;applyStyles(wrapper);update();name.focus();
  }
  if(which==='save'&&name.value.trim()){
   if((api.avatars.get(p.uid)||null)!==picture){$('small',pending).textContent='Изображение изменилось на другом устройстве. Обновите профиль.';return;}
   if(!api.rename(name.value.trim(),p.face,remove?null:picture)){$('small',pending).textContent='Не удалось изменить профиль.';return;}
   if(remove)api.savePreferences({...api.preferences(),studioInitials:true});
   dismiss();render();toast('Профиль сохранён');
  }
 };
}
function initials30(name,size,dot=false){
 const label=(name||'').trim().split(/\s+/).map(part=>Array.from(part)[0]).slice(0,2).join('').toUpperCase();
 return '<span class="avatar av identityFace initials30" data-lumo-style="--size:'+Number(size)+'px">'+esc(label)+(dot?presenceDot(SELF):'')+'</span>';
}


// Friend cards contain an allow-listed effect and two local canvas exports.
function cardArt30(id){
 return api.avatars.art?.(people[id]?.uid)||{motion:'',ms:0,banner:'',effect:'none'};
}
function encodeArt30(canvas,key,ms=0,budget=0,minQuality=0){
 const valid=value=>api.avatars.validArt({motion:'',ms,banner:'',effect:'none',[key]:value});
 const encode=q=>avatarFrame(canvas.toDataURL('image/webp',q),valid,18000);
 let high=.87;
 for(const q of [.87,.72,.55,.36,.2,.09,.03]){
  if(q<minQuality)break;
  let data=encode(q);
  if(!budget&&data)return data;
  if(!data||data.length>budget){high=q;continue;}
  // Spend the remaining bytes on detail. Check the actual encoded size
  // every time, even if the encoder is non-monotonic.
  let low=q;
  for(let i=0;i<3&&high-low>.01;i++){
   const mid=(high+low)/2,candidate=encode(mid);
   if(candidate&&candidate.length<=budget){data=candidate;low=mid;}else high=mid;
  }
  return data;
 }
 if(budget)return '';
 throw Error('art');
}
function motionAvatar30(id){
 if(S.reduce||!api.avatars.art)return '';
 return friendFrames30(cardArt30(id),id);
}
function friendFrames30(a,id){
 if(!a.motion)return '';
 const count=api.avatars.motionFrames?.(a.motion)||8;
 const who=Number.isInteger(id)?' data-portrait="'+id+'"':'';
 return '<span class="loop30"'+who+' data-frames="'+count+'"><img draggable="false" alt="" src="data:image/webp;base64,'+a.motion+'" data-lumo-style="--clip:'+a.ms+'ms"></span>';
}
function cardBanner30(id,a=cardArt30(id)){
 if(!a.banner&&a.effect==='none')return '';
 return '<div class="cover30" aria-hidden="true" data-effect="'+a.effect+'">'+
  (a.banner?'<img alt="" draggable="false" src="data:image/webp;base64,'+a.banner+'">':'')+
  '<span></span></div>';
}
function editBanner30(fromSettings){
 const owner=people[SELF].uid,initial=cardArt30(SELF);
 const draft={...initial};
 const choices=[['none','Без эффекта'],['aurora','Сияние'],['orbit','Звёзды'],['petal','Лепестки'],['glow','Перелив']];
 presentSetting30('cardArt','Баннер и эффекты','<div class="stack cardEditor30"><div class="stack previewCard30"><div data-cover></div><div class="row">'+ava(SELF,56,true)+'<b class="cut">'+displayName(SELF)+'</b></div></div>'+
  '<h3>Баннер профиля</h3><div class="wrap"><button class="secondary" type="button" data-upload>'+frIcon('photo')+'Загрузить</button><input type="file" hidden accept="image/jpeg,image/png,image/webp"><button class="secondary" type="button" data-clear>Убрать</button></div>'+
  '<small>PNG, JPEG или WebP до 8 МБ. Друзья увидят только выделенную область 3 ∶ 1.</small>'+
  '<label hidden data-shift>Положение изображения<input type="range" min="0" max="100" value="50"></label>'+
  '<h3>Эффект профиля</h3><div class="wrap">'+choices.map(([key,name])=>'<button type="button" class="secondary" data-effect-choice="'+key+'">'+name+'</button>').join('')+'</div>'+
  '<small role="status"></small><div class="wrap"><button type="button" class="secondary" data-back>Отмена</button><button type="button" class="primary" data-commit>Сохранить</button></div></div>','me');
 const view=$('.cardEditor30',dialog),field=$('input[type=file]',view),range=$('input[type=range]',view),info=$('[role=status]',view),submit=$('[data-commit]',view);
 const current=()=>!signal.aborted&&view.isConnected&&dialog.open&&people[SELF]?.uid===owner;
 let art=null,seq=0;
 function paint(){
  $('[data-cover]',view).innerHTML=cardBanner30(SELF,draft)||'<div class="cover30 empty30">Без баннера</div>';
  $('[data-shift]',view).hidden=!art;
  $('[data-clear]',view).disabled=!draft.banner&&!art;
  for(const button of $$('[data-effect-choice]',view))button.setAttribute('aria-pressed',String(button.dataset.effectChoice===draft.effect));
 }
 function crop(){
  if(!art)return;
  const canvas=document.createElement('canvas');canvas.width=384;canvas.height=128;
  const g=canvas.getContext('2d',{alpha:false}),k=Math.max(384/art.width,128/art.height),t=+range.value/100;
  g.fillStyle='#24243a';g.fillRect(0,0,384,128);g.imageSmoothingQuality='high';
  g.drawImage(art,(384-art.width*k)*t,(128-art.height*k)*t,art.width*k,art.height*k);
  try{draft.banner=encodeArt30(canvas,'banner');info.textContent='';submit.disabled=false;}
  catch{info.textContent='Не удалось сжать изображение. Выберите другое.';submit.disabled=true;}
  paint();
 }
 range.oninput=crop;
 field.onchange=async()=>{
  const file=field.files[0];field.value='';if(!file)return;
  const mine=++seq;submit.disabled=true;info.textContent='Готовим баннер…';
  try{
   if(!file.size||file.size>8388608)throw Error();
   const bytes=await file.arrayBuffer(),[w,h]=avatarDimensions(bytes);
   if(!w||!h||w>8192||h>8192||w*h>16000000)throw Error();
   const image=await createImageBitmap(new Blob([bytes]));
   if(!current()||mine!==seq){image.close();return;}
   if(image.width*image.height>16000000){image.close();throw Error();}
   art?.close();art=image;range.value=50;crop();
  }catch{if(current()&&mine===seq){info.textContent='Выберите неподвижное изображение до 8 МБ и 16 Мп.';submit.disabled=false;}}
 };
 view.onclick=e=>{
  const b=e.target.closest('button');if(!b||!current())return;
  if(b.hasAttribute('data-upload'))return field.click();
  if(b.hasAttribute('data-clear')){seq++;art?.close();art=null;draft.banner='';submit.disabled=false;info.textContent='';}
  if(b.hasAttribute('data-effect-choice'))draft.effect=b.dataset.effectChoice;
  if(b===submit){
   const latest=cardArt30(SELF);
   if(latest.banner!==initial.banner||latest.effect!==initial.effect||!api.avatars.saveArt({...latest,banner:draft.banner,effect:draft.effect})){
    info.textContent='Профиль изменился. Откройте редактор заново.';return;
   }
  }
  if(b===submit||b.hasAttribute('data-back')){art?.close();openSelf30(fromSettings);return;}
  paint();
 };
 paint();
}
