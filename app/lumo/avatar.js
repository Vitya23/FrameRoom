// Only the profile editor holds the uncommitted selection. The numeric face
// remains the fallback for previous FrameRoom versions and non-friends.
const avatarUrl=(photo,face)=>photo?'data:image/webp;base64,'+photo:ASSETS['face-'+(face??3)];
const personAvatar=p=>avatarUrl(api.avatars.get(p?.uid),p?.face);
let faceSelected30=false,editFace=3,editPhoto=null,readingPhoto=false,photoGeneration=0;
function avatarEditor(p,compact=false){
 faceSelected30=false;photoGeneration++;readingPhoto=false;editFace=p.face;editPhoto=api.avatars.get(p.uid)||null;
 return '<div class="avatar-edit'+(compact?' firstAvatar30':'')+'">'+
  (compact?'<button type="button" data-choose-face aria-label="Выбрать аватар" aria-controls="profileFaces30" aria-expanded="false" class="ico chooseFace30">'+frIcon('user',24):'')+
  '<img id="avatarPreview" src="'+esc(avatarUrl(editPhoto,editFace))+'" alt="Предпросмотр аватара" draggable="false">'+
  (compact?'</button>':'')+
  '<div><div class="avatar-buttons">'+
  '<button type="button" class="btn quiet" data-id="A01.photo" '+act('pickAvatar')+'>'+(compact?frIcon('photo',18):'')+(editPhoto?'Заменить фото':'Выбрать фото')+'</button>'+
  '<button type="button" class="remove-photo" '+act('clearAvatar')+(editPhoto?'':' hidden')+'>Убрать фото</button>'+
  '<input id="avatarFile" type="file" accept="image/jpeg,image/png,image/webp" hidden></div>'+
  '<small>JPG, PNG или WebP до 8 МБ. Фото увидят друзья.</small></div></div>'+
  '<p id="avatarNotice" role="status" hidden></p>'+
  '<div id="profileFaces30" class="faces"'+(compact?' hidden':'')+'>'+Array.from({length:16},(_,n)=>
   '<button '+act('avatar',n)+' aria-pressed="'+(!editPhoto&&editFace===n)+'" aria-label="Аватар '+(n+1)+'">'+
    '<img alt="" src="'+ASSETS['face-'+n]+'"></button>').join('')+'</div>';
}
function validateIdentity(){
 $('#submit').disabled=readingPhoto||!$('#nickname').value.trim();
}
function showPhotoNotice(message=''){
 const notice=$('#avatarNotice');
 notice.hidden=!message;notice.textContent=message;
 notice.classList.toggle('error',!!message&&!readingPhoto);
 $('[data-do=pickAvatar]').disabled=readingPhoto;
 validateIdentity();
}
function selectAvatar(face,photo=null){
 photoGeneration++;readingPhoto=false;editFace=face;editPhoto=photo;
 $('#avatarPreview').src=avatarUrl(photo,face);
 const options=$('[data-choose-face]',dialog);
 if(options){
  options.classList.add('hasFace30');options.setAttribute('aria-expanded','false');
  $('.faces',dialog).hidden=true;
  if(!photo)options.focus({preventScroll:true});
 }
 $('[data-do=pickAvatar]').innerHTML=(options?frIcon('photo',18):'')+(photo?'Заменить фото':'Выбрать фото');
 $('[data-do=clearAvatar]').hidden=!photo;
 for(const b of $$('.faces button'))b.setAttribute('aria-pressed',!photo&&+b.dataset.val===face);
 showPhotoNotice();
}

// Check raster dimensions before asking the browser to allocate decoded
// pixels. A file name or image/* MIME type alone cannot exclude an SVG.
function avatarDimensions(data){
 const d=new DataView(data),byte=i=>d.getUint8(i),be=i=>d.getUint32(i);
 if(be(0)===0x89504e47&&be(4)===0x0d0a1a0a&&be(8)===13&&be(12)===0x49484452)
  return [be(16),be(20)]; // PNG IHDR
 if(be(0)===0x52494646&&be(8)===0x57454250){
  const codec=be(12);
  if(codec===0x56503820&&byte(23)===0x9d&&byte(24)===1&&byte(25)===0x2a)
   return [d.getUint16(26,true)&16383,d.getUint16(28,true)&16383];
  if(codec===0x5650384c&&byte(20)===0x2f){
   const n=d.getUint32(21,true);return [(n&16383)+1,((n>>>14)&16383)+1];
  }
  if(codec===0x56503858&&!(byte(20)&2)){ // Extended WebP, no animation.
   const size=i=>1+byte(i)+256*byte(i+1)+65536*byte(i+2);
   return [size(24),size(27)];
  }
 }
 if(d.getUint16(0)===0xffd8){
  for(let i=2;i+8<d.byteLength;){
   if(byte(i++)!==0xff)break;
   while(byte(i)===0xff)i++;
   const marker=byte(i++),length=d.getUint16(i);
   if(length<2||i+length>d.byteLength||marker===0xda||marker===0xd9)break;
   if([0xc0,0xc1,0xc2].includes(marker)&&length>=8)return [d.getUint16(i+5),d.getUint16(i+3)];
   i+=length;
  }
 }
 return [0,0];
}
// Chromium may put an ICC colour profile around the opaque canvas frame.
// Rebuild the minimal RIFF only from our own encoder, never from a peer.
function avatarFrame(url,valid=api.avatars.valid,maxBytes=6124){
 const prefix='data:image/webp;base64,';
 if(!url.startsWith(prefix))return null;
 const encoded=url.slice(prefix.length);
 if(valid(encoded))return encoded;
 const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),v=new DataView(bytes.buffer);
 if(bytes.length<30||v.getUint32(0)!==0x52494646||v.getUint32(4,true)!==bytes.length-8||
    v.getUint32(8)!==0x57454250||v.getUint32(12)!==0x56503858||v.getUint32(16,true)!==10||
    bytes[20]&0x12)return null; // VP8X with animation or alpha.
 let result;
 for(let i=30;i<bytes.length;){
  if(i+8>bytes.length)return null;
  const tag=v.getUint32(i),size=v.getUint32(i+4,true),end=i+8+size+(size%2);
  if(end>bytes.length)return null;
  if(tag===0x56503820){
   if(result||size>maxBytes)return null;
   result=new Uint8Array(12+end-i);
   result.set(bytes.subarray(0,12));
   new DataView(result.buffer).setUint32(4,result.length-8,true);
   result.set(bytes.subarray(i,i+8+size),12);
  }else if(tag!==0x49434350&&tag!==0x45584946&&tag!==0x584d5020)return null;
  i=end;
 }
 if(!result)return null;
 const photo=btoa(String.fromCharCode(...result));
 return valid(photo)?photo:null;
}
async function readAvatar(input){
 const file=input.files?.[0];if(!file||readingPhoto)return;
 input.value='';
 const generation=++photoGeneration;
 const current=()=>!signal.aborted&&S.dialog==='identity'&&generation===photoGeneration&&input.isConnected;
 const fail=message=>{if(current()){readingPhoto=false;showPhotoNotice(message);}};
 if(file.size>8*1024*1024)return fail('Выберите фото размером до 8 МБ.');
 readingPhoto=true;showPhotoNotice('Подготовка фото…');
 let bitmap;
 try{
  const [w,h]=avatarDimensions(await file.slice(0,512*1024).arrayBuffer());
  if(!current())return;
  if(!w||!h)return fail('Выберите обычное изображение JPG, PNG или WebP.');
  if(w>8192||h>8192||w*h>16*1024*1024)return fail('Слишком большое разрешение. Уменьшите фото до 16 Мп.');
  bitmap=await createImageBitmap(file);
  if(!current())return;
  showAvatarCrop(bitmap);
  bitmap=null; // The cropper now owns the decoded bitmap.
 }catch{fail('Не удалось прочитать фото. Выберите другое изображение.');}
 finally{bitmap?.close();}
}

let avatarCrop=null;
function clearAvatarCrop(){
 if(!avatarCrop)return;
 avatarCrop.bitmap.close();avatarCrop=null;
 dialog.classList.remove('cropping');
 $('.avatar-crop',dialog)?.remove();
}
function finishAvatarCrop(apply){
 if(!avatarCrop)return;
 let encoded=null;
 if(apply){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=api.avatars.size;
  try{
   avatarCrop.draw(canvas);
   // Encode only the selected pixels. Never retain the filename or EXIF.
   for(const quality of [.86,.74,.59,.42,.24,.12]){
    encoded=avatarFrame(canvas.toDataURL('image/webp',quality));
    if(encoded)break;
   }
  }catch{}
 }
 const {title,scroll}=avatarCrop;
 clearAvatarCrop();readingPhoto=false;
 $('#dialogTitle').textContent=title;$('.sheet-content',dialog).scrollTop=scroll;
 if(encoded)selectAvatar(editFace,encoded);
 else showPhotoNotice(apply?'Не удалось сжать фрагмент. Попробуйте другое фото.':'');
 $('[data-do=pickAvatar]',dialog).focus({preventScroll:true});
}
function showAvatarCrop(bitmap){
 const {width:w,height:h}=bitmap,short=Math.min(w,h);
 let x=w/2,y=h/2,side=short;
 const box=document.createElement('div');
 box.className='avatar-crop';
 box.innerHTML='<div class="sheet-content scroll">'+
  '<div class="crop-frame"><canvas tabindex="0" width="640" height="640" aria-label="Фрагмент фото. Перемещайте стрелками, меняйте масштаб клавишами плюс и минус."></canvas></div>'+
  '<div class="crop-controls"><label for="avatarZoom">Масштаб</label><output for="avatarZoom"></output>'+
  '<input type="range" id="avatarZoom" min="100" max="600" value="100" step="1"></div>'+
  '<p>Перемещайте фото внутри круга. Для увеличения '+(window.frameRoomAndroid?'разведите два пальца':'прокрутите колёсико мыши')+' или сдвиньте ползунок.</p></div>'+
  '<footer class="sheet-foot">'+ib('cropReset','RefreshCw','По центру')+'<span class="grow"></span>'+
  '<button class="btn cancelbtn" '+act('cropCancel')+'>Отмена</button><button class="btn primary" '+act('cropUse')+'>Применить</button></footer>';
 const canvas=$('canvas',box),slider=$('input',box),pct=$('output',box),title=$('#dialogTitle').textContent;
 const scroll=$('.sheet-content',dialog).scrollTop;
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
 function draw(target){
  const g=target.getContext('2d',{alpha:false}),n=target.width;
  g.fillStyle='#eeeef6';g.fillRect(0,0,n,n);
  g.imageSmoothingQuality='high';
  g.drawImage(bitmap,x-side/2,y-side/2,side,side,0,0,n,n);
 }
 function update(){
  x=clamp(x,side/2,w-side/2);y=clamp(y,side/2,h-side/2);
  const z=Math.round(100*short/side);
  slider.value=z;pct.textContent=z+'%';
  slider.style.setProperty('--zoom',(z-100)/5+'%');
  draw(canvas);
 }
 function zoom(z,fx=0,fy=0){
  const before=side;side=short/clamp(z,1,6);
  x+=fx*(before-side);y+=fy*(before-side);update();
 }
 const pointers=new Map();
 function point(){
  const [a,b=a]=pointers.values();
  return {cx:(a.clientX+b.clientX)/2,cy:(a.clientY+b.clientY)/2,
   dist:Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY)};
 }
 canvas.onpointerdown=e=>{
  if(e.button||pointers.size===2)return;
  canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);
 };
 canvas.onpointermove=e=>{
  if(!pointers.has(e.pointerId))return;
  const p=point();pointers.set(e.pointerId,e);
  const q=point(),r=canvas.getBoundingClientRect();
  x+=(p.cx-q.cx)*side/r.width;y+=(p.cy-q.cy)*side/r.height;
  if(p.dist>1&&q.dist>1)zoom(short/side*q.dist/p.dist,(q.cx-r.left)/r.width-.5,(q.cy-r.top)/r.height-.5);
  else update();
 };
 canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=e=>pointers.delete(e.pointerId);
 canvas.onwheel=e=>{
  e.preventDefault();const r=canvas.getBoundingClientRect();
  zoom(short/side*Math.pow(1.12,-Math.sign(e.deltaY)),(e.clientX-r.left)/r.width-.5,(e.clientY-r.top)/r.height-.5);
 };
 canvas.onkeydown=e=>{
  const step=side/(e.shiftKey?10:75);
  if(e.key==='ArrowLeft')x-=step;
  else if(e.key==='ArrowRight')x+=step;
  else if(e.key==='ArrowUp')y-=step;
  else if(e.key==='ArrowDown')y+=step;
  else if(e.key==='+'||e.key==='=')zoom(short/side+.1);
  else if(e.key==='-')zoom(short/side-.1);
  else return;
  e.preventDefault();e.stopPropagation();update();
 };
 slider.oninput=()=>zoom(+slider.value/100);
 avatarCrop={bitmap,title,scroll,draw,reset(){x=w/2;y=h/2;zoom(1);}};
 dialog.classList.add('cropping');dialog.append(box);$('#dialogTitle').textContent='Выберите фрагмент';
 update();canvas.focus({preventScroll:true});
}
