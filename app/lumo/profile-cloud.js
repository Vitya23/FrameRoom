// One ciphertext for a confirmed PC/phone pair. No original images, raw
// editor layers, account keys, contacts, messages or other book fields.
function createProfileCloud({source,stored,request,validateGrant,grantHash,android,account,changeConsent}){
 const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
 const bytes=hex=>Uint8Array.from(hex.match(/../g),v=>parseInt(v,16));
 const b64=data=>btoa(String.fromCharCode(...data)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 const context=(r,c)=>['FrameRoom/profile/v1',r.binding,r.target,c.hash].join('/');
 async function key(r,c){
  const material=await crypto.subtle.importKey('raw',bytes(r.key),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes(c.hash),info:enc.encode(context(r,c))},
   material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }
 function cipher(r,c,revision,iv){
  return {name:'AES-GCM',iv,additionalData:enc.encode(context(r,c)+'/'+revision),tagLength:128};
 }
 async function seal(r,c,{revision,value}){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const raw=enc.encode(JSON.stringify(value));
  if(raw.length>49152-28)throw Error('size');
  const sealed=await crypto.subtle.encrypt(cipher(r,c,revision,iv),await key(r,c),raw);
  const buf=new Uint8Array(12+sealed.byteLength);buf.set(iv);buf.set(new Uint8Array(sealed),12);
  return b64(buf);
 }
 async function open(r,c,{revision,body}){
  if(typeof body!=='string'||body.length<39||body.length>65536||!/^[A-Za-z0-9_-]+$/.test(body))throw Error('body');
  const buf=Uint8Array.from(atob(body.replaceAll('-','+').replaceAll('_','/')),ch=>ch.charCodeAt(0));
  if(b64(buf)!==body)throw Error('encoding');
  const raw=await crypto.subtle.decrypt(cipher(r,c,revision,buf.slice(0,12)),await key(r,c),buf.slice(12));
  return JSON.parse(dec.decode(raw));
 }
 let confirmed=0,deadline=0;
 let busy=false,again=false,timeout=0,tries=0,lastCheck=0,seen='',saved=0,status='',changing=false;
 function current(r,c){
  return !!c&&!signal.aborted&&source()===r&&r.card===c&&r.binding===account.binding();
 }
 function paint(text){
  if(text!==undefined)status=text;
  const line=$('#profileCloudState',dialog);
  if(line)line.textContent=status;
 }
 function queue(delay=300){
  if(signal.aborted)return;
  clearTimeout(timeout);timeout=setTimeout(run,delay);
 }
 function changed(force=false){
  const r=source(),c=r?.card;
  if(!c||!current(r,c))return;
  const record=account.profileCard?.(r.binding);
  if(!record)return;
  if(!force&&seen===c.hash&&record.revision===saved)return;
  seen=c.hash;saved=record.revision;tries=0;
  queue();
 }
 async function run(){
  if(busy){again=true;return;}
  const r=source(),c=r?.card;
  if(!current(r,c)||!account.profileCard(r.binding))return;
  busy=true;lastCheck=Date.now();
  function live(){if(!current(r,c))throw Error('stale');}
  async function send(op,data={}){
   live();
   const reply=await request({op,grant:c.grant,target:r.target,...data});
   live();
   if(!reply?.ok)throw Error(reply?.error||'transport');
   if(!Number.isSafeInteger(reply.revision)||reply.revision<0||reply.revision>(Date.now()+300000)*2+1)throw Error('revision');
   return reply;
  }
  try{
   if(!validateGrant(c)||await grantHash(c.grant)!==c.hash)throw Error('permit');
   let remote=await send('profileHead');
   for(let attempt=0;attempt<4;attempt++){
    live();
    const local=account.profileCard(r.binding);
    if(!local)throw Error('stale');
    if(remote.revision===local.revision){
     confirmed=saved=local.revision;seen=c.hash;tries=deadline=0;
     paint('Последняя версия сохранена в зашифрованном виде.');
     return;
    }
    if(remote.revision<local.revision){
     const body=await seal(r,c,local);
     live();
     if(account.profileCard(r.binding)?.revision!==local.revision)continue;
     remote=await send('profilePut',{revision:local.revision,body});
    }else{
     const packet=await send('profileGet');
     if(packet.revision<remote.revision)throw Error('stale');
     const value=await open(r,c,packet);
     live();
     if(account.profileCard(r.binding)?.revision<packet.revision&&
        !await account.restoreCard(r.binding,packet.revision,value))throw Error('invalid');
     remote=packet;
    }
   }
   throw Error('conflict');
  }catch(error){
   if(!current(r,c))return;
   if(error.message==='http403'){
    paint('Доступ к копии отозван. Проверьте настройки на телефоне.');
   }else if(['http400','http404'].includes(error.message)){
    paint('Сервис пока не поддерживает синхронизацию профиля.');
   }else{
    paint('Не удалось синхронизировать профиль. Локальная копия сохранена.');
    if(tries<5)queue(5000*2**tries++);
   }
  }finally{
   busy=false;
   if(again){again=false;queue();}
  }
 }
 function prepareExit(){
  const r=source();
  if(!r?.card||signal.aborted)return true;
  const local=account.profileCard(r.binding);
  if(!local||local.revision===confirmed)return true;
  if(!deadline){
   deadline=Date.now()+3000;
   if(!busy)queue(0);
  }
  return Date.now()>=deadline;
 }
 function reset(){
  clearTimeout(timeout);again=false;confirmed=deadline=tries=lastCheck=saved=0;seen='';paint('');
 }
 function start(){
  const resume=()=>{if(!document.hidden&&Date.now()-lastCheck>300000)changed(true);};
  listen(window,'online',()=>changed(true));
  listen(window,'focus',resume);
  listen(document,'visibilitychange',resume);
  if(android)listen(window,'frameroomactivity',()=>{if(android.visible)resume();});
  signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
  changed();
 }
 let awaiting=false;
 function pending(){
  const control=$('#cloudProfile30',dialog);
  if(control){control.checked=!!stored()?.card;control.disabled=!control.checked;}
  if(awaiting||stored()?.card)paint('Сервер пока не подтвердил изменение. Повторим после восстановления связи.');
 }
 function unsupported(){
  awaiting=false;
  paint('Сервис ещё не обновлён. Синхронизация профиля выключена.');
 }
 function registered(enabled){
  const control=$('#cloudProfile30',dialog);
  if(control){
   control.disabled=changing||!source();control.checked=enabled;
  }
  if(awaiting&&!enabled)paint('Синхронизация выключена. На сервере нет активной копии.');
  awaiting=false;
 }
 function mount(node){
  if(!node)return;
  const control=$('#cloudProfile30',node),r=stored();
  if(control){
   control.checked=!!r?.card;
   control.disabled=changing||(!r?.card&&!source());
   control.onchange=async()=>{
    const on=control.checked;
    changing=true;control.disabled=true;
    try{
     awaiting=true;
     await changeConsent(on);
     if(awaiting)paint(on?'Подключаем защищённую копию…':'Удаляем копию с сервера…');
    }catch{
     awaiting=false;control.checked=!on;paint('Изменение не сохранилось. Попробуйте ещё раз.');
    }finally{
     changing=false;control.disabled=!stored()?.card&&!source();
    }
   };
  }
  if(status)paint();
  else if(r?.card&&!source())pending();
 }
 function row(){
  const r=stored();
  if(!android&&!r?.card)return '';
  const choice=android?'<label class="backup-history accountImport30"><input type="checkbox" id="cloudProfile30">Синхронизация профиля через Firebase</label>':
   '<b>Синхронизация профиля через Firebase</b>';
  const note=android?'Только для вашего ПК и телефона. Храним одну зашифрованную копию имени, аватара, украшений, баннера и эффекта. Для первого обмена откройте оба приложения вместе. При выключении удалим копию после соединения с сервером.':
   'Управление доступом на телефоне в разделе «Связанные устройства».';
  return '<div class="stack cloudProfile30">'+choice+'<small>'+note+'</small><small id="profileCloudState" role="status">'+
   (android&&!r?'Сначала включите уведомления через Firebase и свяжите устройства.':
    '')+'</small></div>';
 }
 return {changed,start,reset,row,mount,unsupported,registered,pending,prepareExit};
}
