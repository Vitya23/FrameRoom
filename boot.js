// Web flags are separate from both native bridges. No service or browser
// permission is requested on startup except the local shell registration.
'use strict';
window.frameRoomPwa=true;
window.frameRoomFriends=true;
window.frameRoomFullMedia=true;
window.FrameWeb=(()=>{
 const installed=!!navigator.standalone||matchMedia('(display-mode: standalone)').matches;
 const doc=document.documentElement;
 // Only a full-width, portrait Home Screen window can use the display
 // height as an additional hint. CSS limits it to one real safe inset.
 function fitScreen(){
  const {width,height}=window.screen;
  if(navigator.standalone&&width===innerWidth&&height>width&&innerHeight>innerWidth&&height>innerHeight){
   doc.style.setProperty('--web-phone-height',height+'px');
  }else doc.style.removeProperty('--web-phone-height');
 }
 if(installed){
  doc.setAttribute('data-fr-home','');
  fitScreen();
  for(const event of ['pageshow','resize','orientationchange'])window.addEventListener(event,fitScreen);
 }
 const endpoint=('https://frameroom-ios.rame-oom.workers.dev'||location.origin)+'/pwa';
 const registration=navigator.serviceWorker?.register('./sw.js',{scope:'./',updateViaCache:'none'})
  .then(()=>navigator.serviceWorker.ready).catch(()=>null)||Promise.resolve(null);
 // iOS can report a shorter visual viewport in standalone mode even with
 // no keyboard. Use the fixed viewport until an editor actually loses space.
 const viewport=window.visualViewport;
 function fitEditor(){
  const style=document.documentElement.style;
  let editor=document.activeElement;
  while(editor?.shadowRoot?.activeElement)editor=editor.shadowRoot.activeElement;
  const visibleBottom=viewport.height+viewport.offsetTop;
  const lost=(installed?doc.offsetHeight:doc.clientHeight)-visibleBottom;
  const typing=editor?.matches('textarea,input:not([type=range]):not([type=checkbox]),[contenteditable=true]');
  if(typing&&Math.abs(viewport.scale-1)<0.01&&lost>100){
   style.setProperty('--web-height',Math.round(visibleBottom)+'px');
   style.setProperty('--web-keyboard',Math.round(lost)+'px');
   style.setProperty('--web-keyboard-inset','0px');
  }else{
   style.removeProperty('--web-height');
   style.removeProperty('--web-keyboard');
   style.removeProperty('--web-keyboard-inset');
  }
 }
 if(viewport){
  const fit=()=>requestAnimationFrame(fitEditor);
  for(const event of ['resize','scroll'])viewport.addEventListener(event,fit);
  for(const event of ['focusin','focusout','pageshow','resize'])window.addEventListener(event,fit);
 }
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
