'use strict';
const root=self.registration.scope;
const prefix='frameroom-shell-'+new URL(root).pathname+'@',version=prefix+'BA65B5D31209E0163404';
const assets=new Set((["boot.js","icon.png","index.html","manifest.webmanifest","stream/airplay.js","stream/assets/avatar-guide.svg","stream/assets/face-0.webp","stream/assets/face-1.webp","stream/assets/face-10.webp","stream/assets/face-11.webp","stream/assets/face-12.webp","stream/assets/face-13.webp","stream/assets/face-14.webp","stream/assets/face-15.webp","stream/assets/face-2.webp","stream/assets/face-3.webp","stream/assets/face-4.webp","stream/assets/face-5.webp","stream/assets/face-6.webp","stream/assets/face-7.webp","stream/assets/face-8.webp","stream/assets/face-9.webp","stream/assets/film.webp","stream/assets/form.webp","stream/assets/lumo.svg","stream/assets/Manrope.ttf","stream/assets/night.webp","stream/assets/Onest-cyrillic.woff2","stream/assets/Onest-latin.woff2","stream/assets/pattern.svg","stream/assets/race.webp","stream/assets/skin-arcade.svg","stream/assets/skin-base.svg","stream/assets/skin-coast.svg","stream/assets/skin-dawn.svg","stream/assets/skin-discord.svg","stream/assets/skin-orbit.svg","stream/assets/skin-pines.svg","stream/assets/skin-winter.svg","stream/assets/wear-blossom.svg","stream/assets/wear-bolt.svg","stream/assets/wear-cat.svg","stream/assets/wear-crown.svg","stream/assets/wear-fern.svg","stream/assets/wear-flowers.svg","stream/assets/wear-frost.svg","stream/assets/wear-glint.svg","stream/assets/wear-halo.svg","stream/assets/wear-holly.svg","stream/assets/wear-knit.svg","stream/assets/wear-laser.svg","stream/assets/wear-leaves.svg","stream/assets/wear-lights.svg","stream/assets/wear-petals.svg","stream/assets/wear-planet.svg","stream/assets/wear-sailor.svg","stream/assets/wear-santa.svg","stream/assets/wear-silver.svg","stream/assets/wear-snow.svg","stream/assets/wear-sprout.svg","stream/assets/wear-stars.svg","stream/assets/wear-surf.svg","stream/assets/wear-wave.svg","stream/avatar-detail.js","stream/call-security.js","stream/circle.js","stream/desk.css","stream/desk.js","stream/device-client.js","stream/device-link.js","stream/fr-document-worker.js","stream/fr-document.js","stream/frames.js","stream/friend-network.js","stream/friend-paths.js","stream/gallery.css","stream/gallery.js","stream/hevc.js","stream/icon.svg","stream/linked-devices.js","stream/lumo-v3.css","stream/lumo-v3.js","stream/lumo.css","stream/mixer.css","stream/mixer.js","stream/native-player.js","stream/native-preview.js","stream/panel.css","stream/panel.js","stream/pcm.js","stream/phone.css","stream/phone.js","stream/profile-backup.js","stream/profile.js","stream/qrcode.js","stream/quality.js","stream/relay-codec.js","stream/relay-media.js","stream/relay-plan.js","stream/relay-rtp.js","stream/relay-settings.js","stream/relay-timing.js","stream/relay-wire.js","stream/room-media.js","stream/security.css","stream/security.js","stream/updates.css","stream/vdoninja-sdk.js","stream/voice-audio.js","stream/voice-health.js","stream/voice-model.js","stream/voice-ui.js","stream/voice.css","stream/voice.js","stream/watch.css","stream/watch.js"]).map(name=>name==='index.html'?root:new URL(name,root).href));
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
self.addEventListener('push',e=>{
 let data;
 try{data=e.data.json();}catch{}
 const call=data?.kind==='call',expired=call&&!(data.until>Date.now());
 const kind=call?'calls':'chats';
 const id=/^[a-f0-9]{32}$/.test(data?.id)?data.id:kind;
 const display=self.registration.showNotification('FrameRoom',{
  body:call?(expired?'Пропущенный вызов':'Входящий звонок. Откройте, чтобы ответить.'):'Новое личное сообщение',
  tag:'fr-'+id,icon:new URL('icon.png',root).href,data:{kind},
 });
 // Only tell active windows there may be mail. Never fetch a private
 // message or hold the installation's credentials in the service worker.
 const arrival=call?Promise.resolve():self.clients.matchAll({type:'window'}).then(clients=>{
  for(const client of clients)if(client.url.startsWith(root))
   client.postMessage({event:'frame-mail'});
 }).catch(()=>{});
 e.waitUntil(Promise.all([display,arrival]));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const page=e.notification.data?.kind==='calls'?'calls':'chats';
 e.waitUntil((async()=>{
  for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
   const u=new URL(client.url);u.hash='';u.search='';
   if(u.href!==root&&u.href!==new URL('index.html',root).href)continue;
   try{await client.focus();client.postMessage({event:'frame-notice',page});return;}catch{}
  }
  await self.clients.openWindow(root+'#'+page);
 })());
});
