'use strict';
// Shared by the installed app and its worker. Only opaque notification
// handles and, when enabled, the original sealed envelope can cross here.
// Never put profile ids, grants, decryption keys or visible previews here.
function createFrameWake(scope){
 const name='frameroom-wake-v1:'+new URL(scope).pathname;
 const id=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
 function hint(data){
  const now=Date.now(),{kind,until,preview:p}=data||{};
  if(!id(data?.id)||!['message','call'].includes(kind)||!Number.isSafeInteger(until)||
     until<=now||until>now+(kind==='call'?37000:305000))return;
  const entry={id:data.id,kind,expires:until,at:now};
  if(id(p?.ref)){
   entry.ref=p.ref;
   if(kind==='message'&&id(p.id)&&Number.isSafeInteger(p.until)&&p.until>now&&p.until<=now+259205000&&
      typeof p.body==='string'&&p.body.length>=38&&p.body.length<=3200&&/^[0-9a-zA-Z_-]+$/.test(p.body)){
    entry.mid=p.id;entry.body=p.body;entry.expires=p.until;
   }
  }
  return entry;
 }
 async function change(add,remove){
  if(typeof indexedDB==='undefined')return [];
  const db=await new Promise((resolve,reject)=>{
   const op=indexedDB.open(name,1);
   op.onupgradeneeded=()=>op.result.createObjectStore('pending',{keyPath:'id'});
   op.onerror=()=>reject(op.error);
   op.onsuccess=()=>resolve(op.result);
  });
  try{
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction('pending','readwrite'),store=tx.objectStore('pending');
    let out=[];
    tx.oncomplete=()=>resolve(out);
    tx.onabort=()=>reject(tx.error||Error('local delivery'));
    if(remove===true){store.clear();return;}
    if(remove)for(const key of remove)if(id(key))store.delete(key);
    if(add)store.put(add);
    const read=store.getAll();
    read.onsuccess=()=>{
     const now=Date.now();
     for(const row of read.result.sort((a,b)=>b.at-a.at)){
      if(row.expires>now&&out.length<64)out.push(row);
      else store.delete(row.id);
     }
     out.reverse();
    };
   });
  }finally{db.close();}
 }
 return Object.freeze({hint,put:row=>change(row),read:()=>change(),drop:ids=>change(null,ids),clear:()=>change(null,true)});
}

const root=self.registration.scope;
const pendingWake=createFrameWake(root);
const prefix='frameroom-shell-'+new URL(root).pathname+'@',version=prefix+'A5D263FF2C66126ABDF5';
const assets=new Set((["boot.js","icon.png","index.html","jsQR.js","manifest.webmanifest","scan.js","stream/airplay.js","stream/assets/avatar-guide.svg","stream/assets/face-0.webp","stream/assets/face-1.webp","stream/assets/face-10.webp","stream/assets/face-11.webp","stream/assets/face-12.webp","stream/assets/face-13.webp","stream/assets/face-14.webp","stream/assets/face-15.webp","stream/assets/face-2.webp","stream/assets/face-3.webp","stream/assets/face-4.webp","stream/assets/face-5.webp","stream/assets/face-6.webp","stream/assets/face-7.webp","stream/assets/face-8.webp","stream/assets/face-9.webp","stream/assets/film.webp","stream/assets/form.webp","stream/assets/lumo.svg","stream/assets/Manrope.ttf","stream/assets/night.webp","stream/assets/Onest-cyrillic.woff2","stream/assets/Onest-latin.woff2","stream/assets/pattern.svg","stream/assets/race.webp","stream/assets/skin-arcade.svg","stream/assets/skin-base.svg","stream/assets/skin-coast.svg","stream/assets/skin-dawn.svg","stream/assets/skin-discord.svg","stream/assets/skin-orbit.svg","stream/assets/skin-pines.svg","stream/assets/skin-winter.svg","stream/assets/wear-blossom.svg","stream/assets/wear-bolt.svg","stream/assets/wear-cat.svg","stream/assets/wear-crown.svg","stream/assets/wear-fern.svg","stream/assets/wear-flowers.svg","stream/assets/wear-frost.svg","stream/assets/wear-glint.svg","stream/assets/wear-halo.svg","stream/assets/wear-holly.svg","stream/assets/wear-knit.svg","stream/assets/wear-laser.svg","stream/assets/wear-leaves.svg","stream/assets/wear-lights.svg","stream/assets/wear-petals.svg","stream/assets/wear-planet.svg","stream/assets/wear-sailor.svg","stream/assets/wear-santa.svg","stream/assets/wear-silver.svg","stream/assets/wear-snow.svg","stream/assets/wear-sprout.svg","stream/assets/wear-stars.svg","stream/assets/wear-surf.svg","stream/assets/wear-wave.svg","stream/avatar-detail.js","stream/call-security.js","stream/circle.js","stream/desk.css","stream/desk.js","stream/device-client.js","stream/device-link.js","stream/fr-document-worker.js","stream/fr-document.js","stream/frames.js","stream/friend-network.js","stream/friend-paths.js","stream/gallery.css","stream/gallery.js","stream/hevc.js","stream/icon.svg","stream/linked-devices.js","stream/lumo-v3.css","stream/lumo-v3.js","stream/lumo.css","stream/mixer.css","stream/mixer.js","stream/native-player.js","stream/native-preview.js","stream/panel.css","stream/panel.js","stream/pcm.js","stream/phone.css","stream/phone.js","stream/profile-backup.js","stream/profile.js","stream/qrcode.js","stream/quality.js","stream/relay-codec.js","stream/relay-media.js","stream/relay-plan.js","stream/relay-rtp.js","stream/relay-settings.js","stream/relay-timing.js","stream/relay-wire.js","stream/room-media.js","stream/security.css","stream/security.js","stream/updates.css","stream/vdoninja-sdk.js","stream/voice-audio.js","stream/voice-health.js","stream/voice-model.js","stream/voice-ui.js","stream/voice.css","stream/voice.js","stream/watch.css","stream/watch.js"]).map(name=>name==='index.html'?root:new URL(name,root).href));
self.addEventListener('install',e=>{
 e.waitUntil(caches.open(version).then(cache=>cache.addAll([...assets].map(url=>new Request(url,{cache:'reload',redirect:'error'})))));
});
self.addEventListener('activate',e=>{
 e.waitUntil(caches.keys().then(list=>Promise.all(list.filter(k=>k.startsWith(prefix)&&k!==version)
  .map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||e.request.headers.has('range'))return;
 const url=new URL(e.request.url);
 url.search='';url.hash='';
 const path=url.href===new URL('index.html',root).href?root:url.href;
 // No push, media from a call, user files, TURN credentials or other network traffic in the cache.
 if(!assets.has(path))return;
 e.respondWith(caches.open(version).then(cache=>cache.match(path)).then(hit=>hit||fetch(e.request)));
});
// An incoming push is never a source of names or plaintext. A separate
// store contains only the contacts the user chose to preview on this device.
const previewDB='frameroom-preview-v1:'+new URL(root).pathname;
const previewId=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
function clipPreview(value,max){
 const clean=typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ').replace(/\s+/g,' ').trim():'';
 const chars=Array.from(clean);
 return chars.length>max?chars.slice(0,max-1).join('')+'…':clean;
}
async function lookupPreview(ref){
 const db=await new Promise((resolve,reject)=>{
  const op=indexedDB.open(previewDB,1);
  op.onupgradeneeded=()=>op.result.createObjectStore('friends',{keyPath:'ref'});
  op.onerror=()=>reject(op.error);
  op.onsuccess=()=>resolve(op.result);
 });
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction('friends','readonly'),q=tx.objectStore('friends').get(ref);
   tx.oncomplete=()=>resolve(q.result);
   tx.onabort=()=>reject(tx.error);
  });
 }finally{db.close();}
}
async function fingerprint(text){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 return [...new Uint8Array(digest,0,16)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
async function previewNotice(data){
 const p=data?.preview,now=Date.now();
 if(!previewId(p?.ref)||!['call','message'].includes(data.kind)||!previewId(data.id)||
    !Number.isSafeInteger(data.until)||data.until<=now||data.until>now+(data.kind==='call'?37000:305000)||
    self.Notification?.permission!=='granted')return;
 const row=await lookupPreview(p.ref),name=clipPreview(row?.name,56);
 if(!name||!Number.isSafeInteger(row.until)||row.until<=Date.now())return;
 if(!row.key||p.body===undefined||data.kind!=='message')return {name};
 const {key,from,to,grantHash}=row,{id,until,body}=p;
 if(!previewId(from)||!previewId(to)||!previewId(id)||!Number.isSafeInteger(until)||
    until<=now||until>now+3*86400000+5000||typeof body!=='string'||body.length>3200||
    !/^[a-zA-Z0-9_-]+$/.test(body)||typeof grantHash!=='string'||!/^[a-f0-9]{64}$/.test(grantHash)||
    key.extractable||key.algorithm.name!=='AES-GCM'||key.algorithm.length!==256||
    key.usages.length!==1||key.usages[0]!=='decrypt')return;
 if(await fingerprint('fr.preview.1.'+grantHash)!==p.ref||
    await fingerprint('ios.message.'+grantHash+'.'+id)!==data.id)return;
 const bytes=Uint8Array.from(atob(body.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 const additionalData=new TextEncoder().encode(['fr1','message',id,grantHash,until].join(':'));
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData},key,bytes.slice(12));
 const packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))?.packet,b=packet?.body;
 if(packet?.op!=='begin'||!previewId(packet.tag)||b?.kind!=='message'||b.a!==''||b.id!==id||
    b.author!==from||!Array.isArray(b.targets)||b.targets.length!==1||b.targets[0]!==to||
    typeof b.text!=='string'||b.text.length>3000||b.file||b.media!==undefined)return;
 // A policy change while decryption was in flight takes priority.
 const current=await lookupPreview(p.ref);
 if(!current?.key||current.grantHash!==grantHash||current.until<=Date.now()||
    current.name!==row.name||until<=Date.now())return;
 return {name,body:clipPreview(b.text,140)};
}
async function displayNotice(data,kind,id){
 let timer,details;
 try{
  // iOS expects a visible notification even if storage is locked or unavailable.
  if(data?.preview)details=await Promise.race([previewNotice(data),new Promise(resolve=>{
   timer=setTimeout(resolve,1200);
  })]);
 }catch{}finally{if(timer)clearTimeout(timer);}
 const call=kind==='calls',expired=!(data?.until>Date.now());
 if(expired||self.Notification?.permission!=='granted')details=null;
 const body=call?(expired?'Пропущенный вызов':'Входящий звонок. Откройте, чтобы ответить.'):'Новое личное сообщение';
 return self.registration.showNotification(details?.name||'FrameRoom',{
  body:details?.body||body,tag:'fr-'+id,icon:new URL('icon.png',root).href,data:details?{kind,preview:true}:{kind}
 });
}
self.addEventListener('push',e=>{
 let data;
 try{data=e.data.json();}catch{}
 const call=data?.kind==='call';
 const kind=call?'calls':'chats';
 const id=/^[a-f0-9]{32}$/.test(data?.id)?data.id:kind;
 const entry=pendingWake.hint(data);
 const display=displayNotice(data,kind,entry?'push-'+id:id);
 // Persist a compact sealed envelope before notifying a running client.
 // A locked database must never prevent iOS from showing its visible alert.
 const arrival=(async()=>{
  if(entry)await pendingWake.put(entry).catch(()=>{});
  for(const client of await self.clients.matchAll({type:'window'})){
   const u=new URL(client.url);u.hash='';u.search='';
   if(u.href!==root&&u.href!==new URL('index.html',root).href)continue;
   client.postMessage({event:call?'frame-call':'frame-mail',id:entry?.id});
  }
 })().catch(()=>{});
 e.waitUntil(Promise.all([display,arrival]));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const page=e.notification.data?.kind==='calls'?'calls':'chats';
 const id=/^fr-push-([a-f0-9]{32})$/.exec(e.notification.tag)?.[1]||'';
 e.waitUntil((async()=>{
  for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
   const u=new URL(client.url);u.hash='';u.search='';
   if(u.href!==root&&u.href!==new URL('index.html',root).href)continue;
   try{await client.focus();client.postMessage({event:'frame-notice',page,id});return;}catch{}
  }
  await self.clients.openWindow(root+'#'+page+(id?'.'+id:''));
 })());
});
