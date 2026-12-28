// Persist one device credential. Never cache profile data, contacts, messages,
// drafts or the QR token in phone storage.
(()=>{
'use strict';
const L=FrameDeviceLink,subscribers=new Set(),requests=new Map();
const empty=()=>({phase:'idle',linked:false,name:'Телефон',code:'',error:'',me:null,friends:[],messages:[],peer:'',loading:false});
// The private preview must not even load the old companion credential.
if(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true&&!window.frameRoomFriends){
 window.FrameMobile=Object.freeze({observe(fn){fn(empty());return ()=>{};}});
 return;
}
let state=empty(),device=null,endpoint=null,transport=null,attempt=0,retryTimer,backoff=2000,suspended=false;
let unlinking=null,localMode=false;
try{localMode=!!window.MeshAndroid&&localStorage.getItem('fr-mobile-account')==='local';}catch{}
function suspendLinked(value){
 const next=!!value;
 if(localMode===next)return;
 localMode=next;
 if(next){
  stop();
  update({...empty(),phase:device?'paused':'idle',linked:!!device,name:device?.name||'Телефон'});
 }else if(device)retry();
 else update(empty());
}
function update(patch){
 state={...state,...patch};
 for(const fn of subscribers)fn(state);
}
function storage(value){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('frameroom-mobile-v1',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('credentials');
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
   const db=open.result;
   try{
    const tx=db.transaction('credentials',value===undefined?'readonly':'readwrite'),table=tx.objectStore('credentials');
    const op=value===undefined?table.get('pc'):value?table.put(value,'pc'):table.delete('pc');
    tx.oncomplete=()=>resolve(op.result);tx.onabort=()=>reject(tx.error);
   }catch(e){reject(e);}finally{db.close();}
  };
 });
}
async function load(){
 try{
  const saved=await storage();
  if(saved&&L.valid(saved.address)&&L.valid(saved.id)&&saved.key?.type==='secret'&&!saved.key.extractable){
   device=saved;
   if(localMode)update({...empty(),phase:'paused',linked:true,name:saved.name});
   else connect(saved);
  }
 }catch{update({error:'Для привязки разрешите хранение данных на телефоне.'});}
}
function stop(){
 attempt++;clearTimeout(retryTimer);
 const old=endpoint;endpoint=null;transport=null;old?.stop();
 for(const {finish} of requests.values())finish(false,'Связь прервалась. Проверьте чат перед повторной отправкой.');
}
function offline(){
 stop();
 if(!device){
  update({...empty(),error:'Не удалось привязать телефон. Проверьте интернет и запросите новый QR-код.'});return;
 }
 update({...empty(),linked:true,name:device.name,phase:'offline'});
 if(!suspended&&!unlinking){
  retryTimer=setTimeout(retry,backoff);backoff=Math.min(30000,backoff*2);
 }
}
function retry(){if(device&&!suspended&&!unlinking&&!localMode)connect(device);}
function connect(record){
 stop();
 const current=attempt;
 const failed=()=>{if(current===attempt)offline();};
 update({...empty(),phase:'connecting',name:record.name,linked:!!device});
 function connected(link){
  let proof,buffer='',phase='hello';
  link.receive=async p=>{
   if(current!==attempt)return;
   if(phase==='hello'&&p.t==='hello'&&L.valid(p.n)){
    const n=L.nonce();
    proof=L.proof(record.key,link,p.n,n,record.id,record.name);
    phase='proof';
    const sig=await proof.sign('phone');
    return link.send({t:'auth',n,id:record.id,name:record.name,sig});
   }
   if(phase==='proof'&&p.t==='verified'){
    if(!await proof.verify('desktop',p.sig))return link.close();
    if(!record.id){
     const code=await proof.digits();
     if(current!==attempt||link.closed)return;
     phase='grant';link.until(Date.now()+123000);
     update({phase:'confirm',code});return;
    }
   }else if(phase==='grant'&&p.t==='grant'&&L.valid(p.id)){
    const saved={id:p.id,name:record.name,address:record.address,key:await L.key(L.decode(p.secret))};
    if(current!==attempt||link.closed)return;
    try{
     await storage(saved);
     if(current!==attempt||link.closed){if(!device)await storage(null);return;}
     device=saved;
    }catch{
     stop();update({...empty(),error:'Не удалось сохранить доступ. Проверьте хранилище телефона и отвяжите его на ПК.'});return;
    }
   }else if(phase==='active'){
    if(p.t==='revoked'){
     if(unlinking)return unlinking();
     return forget(true);
    }
    if(p.t==='result')return requests.get(p.request)?.finish(p.ok===true);
    if(p.t!=='part'||typeof p.data!=='string'||p.data.length>6400||buffer.length+p.data.length>2000000)return link.close();
    buffer+=p.data;
    if(!p.done)return;
    const v=JSON.parse(buffer);buffer='';
    if(!v.me||!Array.isArray(v.friends)||!Array.isArray(v.messages)||v.messages.length>40)return link.close();
    if(state.loading&&v.peer!==state.peer&&(!state.peer||v.friends.some(f=>f.id===state.peer)))return;
    backoff=2000;link.until(0);
    update({phase:'online',code:'',error:'',linked:true,loading:false,me:v.me,friends:v.friends,peer:v.peer,messages:v.messages});
    return;
   }else return link.close();
   if(current!==attempt||link.closed)return;
   phase='active';proof=null;transport=link;
   link.until(Date.now()+18000);link.send({t:'ready'});
  };
 }
 try{endpoint=L.service({address:record.address,connected,failed});}catch{failed();}
}
async function pair(token,name){
 await loaded;
 if(localMode||device||endpoint)return;
 if(!globalThis.isSecureContext||!crypto.subtle||!globalThis.RTCPeerConnection)
  throw Error('Для подключения откройте приложение или защищённый сайт FrameRoom.');
 let data;
 try{data=L.parse(token);}catch{throw Error('Проверьте код с экрана ПК.');}
 name=String(name).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,24)||'Телефон';
 const current=attempt,k=await L.key(data.secret);
 if(current===attempt)connect({address:data.address,name,key:k,id:''});
}
async function forget(revoked=false){
 const link=transport;
 if(link&&!revoked&&link.send({t:'forget'})){
  // Let the PC durably revoke the credential. Offline removal always
  // clears this phone locally and requires separate cleanup on the PC.
  await new Promise(done=>{
   const timeout=setTimeout(done,3500);
   unlinking=()=>{clearTimeout(timeout);done();};
  });
  unlinking=null;
  if(!device)return;
 }
 device=null;stop();
 update({...empty(),phase:revoked?'revoked':'idle'});
 try{await storage(null);}catch{
  update({error:'Очистите данные приложения и отвяжите телефон в настройках ПК.'});
 }
}
function command(payload){
 return new Promise((resolve,reject)=>{
  if(state.phase!=='online'||!transport)return reject(Error('Нет связи с компьютером.'));
  const request=L.nonce();
  const timer=setTimeout(()=>finish(false,'Нет подтверждения от ПК. Проверьте чат перед повтором.'),18000);
  function finish(ok,message){
   clearTimeout(timer);requests.delete(request);
   if(ok)resolve();else reject(Error(message||'Компьютер не смог сохранить изменение.'));
  }
  requests.set(request,{finish});
  if(!transport.send({...payload,request}))finish(false);
 });
}
function open(uid){
 if(uid&&!state.friends.some(f=>f.id===uid))return;
 if(!transport?.send({t:'open',uid}))return;
 update({peer:uid,messages:[],loading:true});
}
window.FrameMobile=Object.freeze({
 observe(fn){subscribers.add(fn);fn(state);return ()=>subscribers.delete(fn);},
 pair,cancel(){if(!device){stop();update(empty());}},disconnect:()=>forget(),retry,open,suspendLinked,
 send:(uid,text)=>command({t:'send',uid,text}),
 presence:value=>command({t:'presence',value}),
 read:(uid,id)=>{if(uid===state.peer&&state.messages.some(m=>m.id===id&&!m.mine))transport?.send({t:'read',uid,id});}
});
const loaded=load();
window.addEventListener('online',()=>{if(state.phase==='offline')retry();});
window.addEventListener('pagehide',()=>{suspended=true;stop();});
window.addEventListener('pageshow',()=>{if(suspended){suspended=false;if(device)retry();else update(empty());}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.phase==='offline')retry();});

window.scanFrameCode=()=>new Promise((resolve,reject)=>{
 const dialog=document.createElement('dialog'),video=document.createElement('video'),button=document.createElement('button');
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
 let done=false,stream,timer;
 function close(error){
  if(done)return;
  done=true;clearTimeout(timer);
  window.removeEventListener('pagehide',cancel);document.removeEventListener('visibilitychange',hidden);
  stream?.getTracks().forEach(t=>t.stop());video.srcObject=null;
  dialog.close();dialog.remove();
  if(error)reject(Error('Камера недоступна. Разрешите доступ к ней или введите код вручную.'));
  else resolve();
 }
 const cancel=()=>close(false),hidden=()=>{if(document.hidden)cancel();};
 function scan(){
  if(done)return;
  try{
   if(video.videoWidth&&video.readyState>=2){
    const ratio=Math.min(1,850/Math.max(video.videoWidth,video.videoHeight));
    const w=canvas.width=Math.round(video.videoWidth*ratio),h=canvas.height=Math.round(video.videoHeight*ratio);
    ctx.drawImage(video,0,0,w,h);
    const value=jsQR(ctx.getImageData(0,0,w,h).data,w,h,{inversionAttempts:'dontInvert'})?.data;
    if(value&&/^FR1-[\w-]{43}$/.test(value)){cancel();window.FrameRoomScan(value);return;}
   }
   timer=setTimeout(scan,160);
  }catch{close(true);}
 }
 dialog.id='scanSheet';dialog.setAttribute('aria-label','Сканирование QR-кода');
 video.playsInline=true;video.autoplay=true;video.muted=true;button.textContent='Отмена';
 dialog.append(video,button);document.body.append(dialog);dialog.showModal();
 button.onclick=dialog.oncancel=cancel;
 window.addEventListener('pagehide',cancel);document.addEventListener('visibilitychange',hidden);
 (async()=>{
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
  if(done){stream.getTracks().forEach(t=>t.stop());return;}
  video.srcObject=stream;await video.play();scan();
 })().catch(()=>close(true));
});
})();
