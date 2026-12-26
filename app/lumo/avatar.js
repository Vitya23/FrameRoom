// Only the profile editor holds the uncommitted selection. The numeric face
// remains the fallback for previous FrameRoom versions and non-friends.
const avatarUrl=(photo,face)=>photo?'data:image/webp;base64,'+photo:ASSETS['face-'+(face??3)];
const personAvatar=p=>avatarUrl(api.avatars.get(p?.uid),p?.face);
let editFace=3,editPhoto=null,readingPhoto=false,photoGeneration=0;
function avatarEditor(p){
 photoGeneration++;readingPhoto=false;editFace=p.face;editPhoto=api.avatars.get(p.uid)||null;
 return '<div class="avatar-edit">'+
  '<img id="avatarPreview" src="'+esc(avatarUrl(editPhoto,editFace))+'" alt="Предпросмотр аватара" draggable="false">'+
  '<div><div class="avatar-buttons">'+
  '<button type="button" class="btn quiet" '+act('pickAvatar')+'>'+(editPhoto?'Заменить фото':'Выбрать фото')+'</button>'+
  '<button type="button" class="remove-photo" '+act('clearAvatar')+(editPhoto?'':' hidden')+'>Убрать фото</button>'+
  '<input id="avatarFile" type="file" accept="image/jpeg,image/png,image/webp" hidden></div>'+
  '<small>JPG, PNG или WebP до 8 МБ. Фото увидят друзья.</small></div></div>'+
  '<p id="avatarNotice" role="status" hidden></p>'+
  '<div class="faces">'+Array.from({length:16},(_,n)=>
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
 $('[data-do=pickAvatar]').textContent=photo?'Заменить фото':'Выбрать фото';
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
function avatarFrame(url){
 const prefix='data:image/webp;base64,';
 if(!url.startsWith(prefix))return null;
 const encoded=url.slice(prefix.length);
 if(api.avatars.valid(encoded))return encoded;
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
   if(result||size>6124)return null;
   result=new Uint8Array(12+end-i);
   result.set(bytes.subarray(0,12));
   new DataView(result.buffer).setUint32(4,result.length-8,true);
   result.set(bytes.subarray(i,i+8+size),12);
  }else if(tag!==0x49434350&&tag!==0x45584946&&tag!==0x584d5020)return null;
  i=end;
 }
 if(!result)return null;
 const photo=btoa(String.fromCharCode(...result));
 return api.avatars.valid(photo)?photo:null;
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
  const size=api.avatars.size,side=Math.min(bitmap.width,bitmap.height);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle='#eeeef6';ctx.fillRect(0,0,size,size);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,size,size);
  // Encode pixels only. The original file, name and metadata stay local.
  for(const quality of [.86,.74,.59,.42,.24,.12]){
   const photo=avatarFrame(canvas.toDataURL('image/webp',quality));
   if(photo)return selectAvatar(editFace,photo);
  }
  fail('Не удалось сжать фото. Выберите другое изображение.');
 }catch{fail('Не удалось прочитать фото. Выберите другое изображение.');}
 finally{bitmap?.close();}
}
