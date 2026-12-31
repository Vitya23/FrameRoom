// Web flags are separate from both native bridges. No service or browser
// permission is requested on startup except the local shell registration.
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

window.frameRoomPwa=true;
window.frameRoomFriends=true;
window.frameRoomFullMedia=true;
window.FrameWeb=(()=>{
 const installed=!!navigator.standalone||matchMedia('(display-mode: standalone)').matches;
 const doc=document.documentElement;
 const wake=createFrameWake(new URL('.',location.href));
 // Retain clicks that precede profile unlock or registration of the chat UI.
 let handler=null,pendingClick=null;
 const handle=(page,id)=>{
  if(!['chats','calls'].includes(page))return;
  const notice={page,id:typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)?id:''};
  if(handler)handler(notice);else pendingClick=notice;
 };
 const match=/^#(calls|chats)(?:\.([a-f0-9]{32}))?$/.exec(location.hash);
 if(match){handle(match[1],match[2]);history.replaceState(history.state,'',location.pathname+location.search);}
 navigator.serviceWorker?.addEventListener('message',e=>{
  if(e.source&&e.source===navigator.serviceWorker.controller&&e.data?.event==='frame-notice')handle(e.data.page,e.data.id);
 });
 function onNotice(fn,signal){
  handler=fn;
  signal.addEventListener('abort',()=>{if(handler===fn)handler=null;},{once:true});
  const first=pendingClick;pendingClick=null;
  if(first)queueMicrotask(()=>{if(handler===fn)fn(first);});
 }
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
  .then(()=>navigator.serviceWorker.ready)
  .catch(async()=>{
   // Launching from cache can make a worker update fail even when an
   // active subscription for this exact installation remains available.
   const reg=await navigator.serviceWorker.getRegistration?.('./');
   return reg?.scope===new URL('.',location.href).href&&reg.active?.scriptURL===new URL('sw.js',location.href).href?reg:null;
  }).catch(()=>null)||Promise.resolve(null);
 // iOS can report a shorter visual viewport in standalone mode even with
 // no keyboard. Use the fixed viewport until an editor actually loses space.
 const viewport=window.visualViewport;
 function fitEditor(){
  const style=document.documentElement.style;
  let editor=document.activeElement;
  while(editor?.shadowRoot?.activeElement)editor=editor.shadowRoot.activeElement;
  if(viewport.width<=0||viewport.height<=0)return;
  const fullHeight=installed?doc.offsetHeight:doc.clientHeight;
  const typing=editor?.matches('textarea,input:not([type=range]):not([type=checkbox]),[contenteditable=true]');
  // The layout viewport can remain wider than the visible app after
  // editing a field on iOS. Keep the shell and top-layer dialogs together.
  // Preserve normal pinch panning at high magnification.
  const zoomed=viewport.scale>1.01&&viewport.width>=300&&viewport.width<doc.clientWidth-1;
  const keyboard=typing&&fullHeight-viewport.height*viewport.scale>100;
  const inset=zoomed||keyboard;
  const set=(name,n)=>n==null?style.removeProperty(name):style.setProperty(name,Math.max(0,n)+'px');
  set('--web-left',inset?viewport.offsetLeft:null);
  set('--web-offset',inset?viewport.offsetTop:null);
  set('--web-width',zoomed?viewport.width:null);
  set('--web-height',inset?viewport.height:null);
  set('--web-keyboard-inset',keyboard?0:null);
 }
 if(viewport){
  let pending=false;
  const fit=()=>{
   if(pending)return;
   pending=true;requestAnimationFrame(()=>{pending=false;fitEditor();});
  };
  for(const event of ['resize','scroll'])viewport.addEventListener(event,fit);
  for(const event of ['focusin','focusout','pageshow','resize','orientationchange'])window.addEventListener(event,fit);
  fit();
 }
 // Reuse the control on the current screen. A call or a new dialog can
 // replace it while a finger is still down. Never navigate in that case.
 function bindBack(root,signal,buttonForScreen){
  let swipe=null;
  const cancel=()=>{
   swipe?.button.classList.remove('webBackReady');
   swipe=null;
  };
  const passive={signal,capture:true,passive:true};
  root.addEventListener('touchstart',e=>{
   cancel();
   if(e.touches.length!==1||e.defaultPrevented||e.target.closest('.history .msg,.phHold,.pushKey'))return;
   const finger=e.touches[0],button=buttonForScreen();
   if(!button||button.disabled||!button.getClientRects().length)return;
   const edge=button.closest('.phMain,.sheet')?.getBoundingClientRect().left||0;
   if(finger.clientX>edge+36)return;
   // Mobile hit testing can retarget an edge touch to a nearby editor.
   // Keep the actual editor's full area for text selection and range input.
   const target=root.elementFromPoint?.(finger.clientX,finger.clientY)||e.target;
   if(target.closest('input,textarea,select,[contenteditable=true],[role=slider],canvas,video,audio'))return;
   for(let node=target;node&&node!==root;node=node.parentElement){
    if(node.scrollWidth>node.clientWidth+1&&/^(auto|scroll)$/.test(getComputedStyle(node).overflowX))return;
   }
   swipe={button,id:finger.identifier,x:finger.clientX,y:finger.clientY};
  },passive);
  root.addEventListener('touchmove',e=>{
   if(!swipe)return;
   const t=e.touches[0];
   if(e.touches.length!==1||t.identifier!==swipe.id)return cancel();
   const x=t.clientX-swipe.x,y=Math.abs(t.clientY-swipe.y);
   if(x < -8||y>9&&x<1.5*y)return cancel();
   if(x<10)return;
   if(e.cancelable)e.preventDefault();
   swipe.button.classList.toggle('webBackReady',x>=64);
  },{signal,capture:true,passive:false});
  root.addEventListener('touchend',e=>{
   if(!swipe)return;
   const g=swipe,t=e.changedTouches[0];
   cancel();
   if(e.touches.length||!t||g.id!==t.identifier||!g.button.isConnected)return;
   const x=t.clientX-g.x;
   if(x<64||x<1.5*Math.abs(t.clientY-g.y)||buttonForScreen()!==g.button)return;
   if(e.cancelable)e.preventDefault();
   g.button.click();
  },{signal,capture:true,passive:false});
  root.addEventListener('touchcancel',cancel,passive);
  document.addEventListener('visibilitychange',cancel,{signal});
  window.addEventListener('blur',cancel,{signal});
 }
 async function post(value){
  const response=await fetch(endpoint,{method:'POST',mode:'cors',redirect:'error',cache:'no-store',credentials:'omit',
   referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),signal:AbortSignal.timeout(9000)});
  if(!response.ok)throw Error('Web Push unavailable');
  const result=await response.json();
  if(!result?.ok)throw Error('Web Push unavailable');
  return result;
 }
 // Always use the build's endpoint, never a URL received from a peer.
 const relay='https://frameroom-push.rame-oom.workers.dev';
 const mailbox=relay?Object.freeze({endpoint:relay,async request(data){
  const fail={ok:false,error:'retry',retryable:true};
  try{
   const part=data.op==='mediaGet'||data.op==='mediaPut';
   // A small, already checkpointed message or receipt may finish while
   // iOS backgrounds the page. Large parts use the normal transfer path.
   const keepalive=data.op==='send'&&data.kind==='message'||['ack','cancel'].includes(data.op);
   const response=await fetch(relay+'/ios',{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',keepalive,
    redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data),signal:AbortSignal.timeout(part?35000:10500)});
   if(!response.ok)return {ok:false,error:'http'+response.status,
    retryable:response.status>=500||[408,429].includes(response.status)};
   const result=await response.json();
   return result?.ok===true?result:fail;
  }catch{return fail;}
 }}):null;
 // One scope per installation. Never copy the mailbox secret, a profile
 // key or a message here. Only explicit text previews get decrypt-only keys.
 const previewDB='frameroom-preview-v1:'+new URL('.',location.href).pathname;
 const previewId=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
 function clipPreview(value,max){
  const clean=typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,' ').replace(/\s+/g,' ').trim():'';
  const chars=Array.from(clean);
  return chars.length>max?chars.slice(0,max-1).join('')+'…':clean;
 }
 let activePreviews=new Map(),writes=Promise.resolve(),epoch=0;
 async function writePreviews(rows){
  const db=await new Promise((resolve,reject)=>{
   const op=indexedDB.open(previewDB,1);
   op.onupgradeneeded=()=>op.result.createObjectStore('friends',{keyPath:'ref'});
   op.onerror=()=>reject(op.error);
   op.onsuccess=()=>resolve(op.result);
  });
  try{
   await new Promise((resolve,reject)=>{
    const tx=db.transaction('friends','readwrite');
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||Error('preview'));
    try{
     const records=tx.objectStore('friends');
     records.clear();
     for(const row of rows)records.put(row);
    }catch(error){tx.abort();reject(error);}
   });
  }finally{db.close();}
 }
 function setPreviews(rows){
  // Invalidate the live view before starting a slower disk operation. An
  // earlier asynchronous update cannot resurrect a disabled preview.
  const change=++epoch;
  activePreviews=new Map();
  const task=async()=>{
   const contacts=new Map(),stored=[];
   try{
    if(change===epoch&&installed&&window.Notification?.permission==='granted'){
     for(const row of rows){
      const {ref,from,to,grantHash,key,until}=row,name=clipPreview(row.name,56);
      if(!name||!previewId(ref)||!previewId(from)||!Number.isSafeInteger(until)||until<=Date.now())continue;
      const record={ref,name,until};
      if(key!=null){
       if(!previewId(to)||typeof grantHash!=='string'||!/^[a-f0-9]{64}$/.test(grantHash)||
          !(key instanceof CryptoKey)||key.type!=='secret'||key.extractable||key.algorithm.name!=='AES-GCM'||
          key.algorithm.length!==256||key.usages.length!==1||key.usages[0]!=='decrypt')throw Error('preview key');
       Object.assign(record,{from,to,grantHash,key});
      }
      stored.push(record);
      contacts.set(from,{name,text:!!key,until});
     }
    }
    await writePreviews(stored);
    if(change===epoch)activePreviews=contacts;
   }catch(error){
    await writePreviews([]).catch(()=>{});
    throw error;
   }
  };
  const result=writes.then(task);
  writes=result.catch(()=>{});
  return result;
 }
 function notify(kind,id,from,text){
  if(!document.hidden||!installed||window.Notification?.permission!=='granted')return;
  const tag='fr-'+(/^[a-f0-9]{32}$/.test(id)?id:kind);
  let closed=false;
  registration.then(reg=>{
   if(closed||!document.hidden||window.Notification?.permission!=='granted')return;
   const contact=activePreviews.get(from),show=contact?.until>Date.now();
   const message=show&&contact.text&&kind==='chats'&&clipPreview(text,140);
   return reg?.showNotification(show?contact.name:'FrameRoom',{
    body:message||(kind==='calls'?'Входящий звонок. Откройте, чтобы ответить.':'Новое личное сообщение'),
    tag,icon:'icon.png',data:show?{kind,preview:true}:{kind}
   });
  }).catch(()=>{});
  return {close(){closed=true;registration.then(async reg=>{
   for(const n of await reg?.getNotifications?.({tag})||[])n.close();
  }).catch(()=>{});}};
 }
 return Object.freeze({registration,installed,post,notify,bindBack,mailbox,setPreviews,wake,onNotice});
})();
