// Web flags are separate from both native bridges. No service or browser
// permission is requested on startup except the local shell registration.
'use strict';
window.frameRoomPwa=true;
window.frameRoomFriends=true;
window.frameRoomFullMedia=true;
window.FrameWeb=(()=>{
 const installed=!!navigator.standalone||matchMedia('(display-mode: standalone)').matches;
 const endpoint=('https://frameroom-ios.rame-oom.workers.dev'||location.origin)+'/pwa';
 const registration=navigator.serviceWorker?.register('./sw.js',{scope:'./',updateViaCache:'none'})
  .then(()=>navigator.serviceWorker.ready).catch(()=>null)||Promise.resolve(null);
 const height=()=>document.documentElement.style.setProperty('--web-height',Math.round(visualViewport?.height||innerHeight)+'px');
 height();window.visualViewport?.addEventListener('resize',height);
 async function post(value){
  const response=await fetch(endpoint,{method:'POST',mode:'cors',redirect:'error',cache:'no-store',credentials:'omit',
   referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),signal:AbortSignal.timeout(9000)});
  if(!response.ok)throw Error('Web Push unavailable');
  const result=await response.json();
  if(!result?.ok)throw Error('Web Push unavailable');
  return result;
 }
 function notify(kind,id){
  if(!document.hidden||!installed||window.Notification?.permission!=='granted')return;
  const tag='fr-'+(/^[a-f0-9]{32}$/.test(id)?id:kind);
  let closed=false;
  registration.then(reg=>{
   if(!closed&&document.hidden)return reg?.showNotification('FrameRoom',{
    body:kind==='calls'?'Входящий звонок. Откройте, чтобы ответить.':'Новое личное сообщение',
    tag,icon:'icon.png',data:{kind}
   });
  }).catch(()=>{});
  return {close(){closed=true;registration.then(async reg=>{
   for(const n of await reg?.getNotifications?.({tag})||[])n.close();
  }).catch(()=>{});}};
 }
 return Object.freeze({registration,installed,post,notify});
})();
