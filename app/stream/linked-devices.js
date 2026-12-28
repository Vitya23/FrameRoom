// The unlocked PC is the only owner of the friend's existing identity.
// The companion interface below has no access to profile keys or files.
(()=>{
'use strict';
const L=FrameDeviceLink;
window.createLinkedDevices=function({book,save,pin,check,relay,desktop,presence}){
 const observers=new Set(),sessions=new Map(),removing=new Set();
 let pending=null,endpoint=null,notice='',generation=0,closed=false,writing=false;
 let address=book.companion?.address||'',retry,timer,refresh,delay=2000;
 const devices=()=>book.companion?.devices||[];
 const find=id=>devices().find(d=>d.id===id&&!removing.has(id));
 function fail(userMessage){throw Object.assign(Error(userMessage),{userMessage});}
 function emit(){
  const pair=pending?{token:pending.token,expires:pending.expires,name:pending.name,code:pending.code}:null;
  const list=devices().map(({id,name,added})=>({id,name,added,online:sessions.has(id)}));
  for(const fn of observers)fn({devices:list,pair,notice});
 }
 function observe(fn){observers.add(fn);emit();return ()=>observers.delete(fn);}
 function listen(){
  if(closed||endpoint||!address||(!pending&&!devices().length))return;
  clearTimeout(retry);
  const failed=()=>{
   endpoint=null;
   if(closed)return;
   if(pending){notice='Не удалось подключиться. Проверьте интернет на ПК.';emit();}
   retry=setTimeout(listen,delay);delay=Math.min(delay*2,30000);
  };
  try{endpoint=L.service({address,host:true,relay:relay(),connected:attach,failed});}
  catch{failed();}
 }
 function reset(){
  clearTimeout(retry);
  const old=endpoint;endpoint=null;old?.stop();
 }
 function idle(){
  if(!pending&&!devices().length&&!writing){reset();address='';}
 }
 function cancel(message=''){
  generation++;clearTimeout(timer);
  const old=pending;pending=null;notice=message;
  old?.link?.close();idle();emit();
 }
 function live(p){return p&&pending===p&&p.expires>Date.now()&&!closed;}
 async function start(value){
  if(closed||writing||pending)return;
  if(devices().length>=4)fail('Уже привязаны четыре телефона. Сначала отвяжите один из них.');
  const attempt=++generation;
  await check(value);
  if(closed||generation!==attempt)return;
  address||=L.nonce();
  pending={token:L.invite(address),expires:Date.now()+120000,name:'',code:'',link:null};
  timer=setTimeout(()=>cancel('Срок действия кода истёк. Запросите новый код.'),120000);
  notice='';listen();emit();
 }
 async function approve(){
  const p=pending,link=p?.link;
  if(writing||!live(p)||!p.code||!link||link.closed)return;
  writing=true;
  const previous=book.companion;
  const device={id:L.nonce(),name:p.name,added:Date.now(),secret:L.encode(L.random(32))};
  // Wait for a durable encrypted profile write before handing out a credential.
  book.companion={address,devices:[...devices(),device]};
  try{
   await save();
   if(!live(p)||link.closed)throw Error('Expired');
   link.device=device;
   link.until(Date.now()+18000);
   if(!link.send({t:'grant',id:device.id,secret:device.secret}))throw Error('Disconnected');
   clearTimeout(timer);pending=null;link.enrolling=true;notice='Ждём подтверждения с телефона…';emit();
  }catch{
   book.companion=previous;
   try{await save();}catch{}
   if(pending===p)cancel('Не удалось сохранить привязку. Создайте новый код.');
  }finally{writing=false;idle();}
 }
 async function remove(id){
  if(closed||!find(id))return;
  if(writing)fail('Дождитесь сохранения профиля и повторите попытку.');
  writing=true;removing.add(id);
  const before=book.companion,link=sessions.get(id);
  const list=devices().filter(d=>d.id!==id);
  if(list.length)book.companion={address,devices:list};
  else delete book.companion;
  try{
   await save();
   if(link&&!link.closed){
    link.send({t:'revoked'});
    await new Promise(done=>setTimeout(done,150));
    link.close();
   }
   notice='Телефон отвязан.';
  }catch{
   book.companion=before;
   try{await save();}catch{}
   fail('Не удалось сохранить отзыв доступа. Повторите попытку.');
  }finally{removing.delete(id);writing=false;idle();emit();}
 }
 function authorized(link){
  const d=link.device;
  return !closed&&!link.closed&&d&&find(d.id)===d&&sessions.get(d.id)===link;
 }
 function changed(){
  if(!sessions.size||refresh)return;
  refresh=setTimeout(()=>{
   refresh=null;
   for(const link of sessions.values())sync(link);
  },90);
 }
 function sync(link){
  if(!authorized(link))return;
  if(link.syncing){link.again=true;return;}
  const value=desktop()?.snapshot(link.peer);
  if(!value)return;
  link.peer=value.peer;
  let text=JSON.stringify(value);
  if(text.length>2000000){
   for(const friend of value.friends)friend.avatar='';
   text=JSON.stringify(value);
  }
  if(text===link.last)return;
  if(text.length>2000000)return link.close();
  link.syncing=true;
  let offset=0;
  function flush(){
   if(!authorized(link)){link.syncing=false;return;}
   while(offset<text.length){
    if(link.channel.bufferedAmount>131072){setTimeout(flush,60);return;}
    const data=text.slice(offset,offset+6400);offset+=data.length;
    if(!link.send({t:'part',data,done:offset===text.length})){link.syncing=false;return;}
   }
   link.last=text;link.syncing=false;
   if(link.again){link.again=false;sync(link);}
  }
  flush();
 }
 function attach(link){
  const hostNonce=L.nonce();
  link.peer='';
  link.end=()=>{
   if(pending?.link===link)cancel('Телефон отключился. Создайте новый код.');
   if(link.enrolling&&find(link.device.id)){
    notice='Телефон не подтвердил привязку. Если он не подключится, отвяжите его и повторите попытку.';emit();
   }
   if(link.device&&sessions.get(link.device.id)===link){sessions.delete(link.device.id);emit();}
  };
  link.receive=async p=>{
   if(p.t!=='auth'||!L.valid(p.n)||typeof p.name!=='string'||!p.name||p.name.length>24||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(p.name))return link.close();
   const request=pending,d=p.id===''?null:find(p.id);
   if(!d&&(p.id!==''||!live(request)||request.link))return link.close();
   const k=await L.key(d?L.decode(d.secret):L.parse(request.token).secret);
   const proof=L.proof(k,link,hostNonce,p.n,p.id,p.name);
   if(!await proof.verify('phone',p.sig)||link.closed)return link.close();
   const sig=await proof.sign('desktop'),code=d?'':await proof.digits();
   if(closed||link.closed)return;
   if(d){
    if(find(d.id)!==d)return link.close();
    link.device=d;
   }else{
    if(!live(request)||request.link)return link.close();
    request.link=link;request.name=p.name;request.code=code;notice='';
    link.until(request.expires);emit();
   }
   link.receive=ready=>{
    const found=link.device;
    if(!found||ready.t!=='ready'||find(found.id)!==found)return link.close();
    sessions.get(found.id)?.close();
    if(link.enrolling){link.enrolling=false;notice='Телефон привязан.';}
    sessions.set(found.id,link);delay=2000;link.until(0);
    link.receive=packet=>command(link,packet);
    emit();sync(link);
   };
   link.send({t:'verified',sig});
  };
  link.send({t:'hello',n:hostNonce});
 }
 async function command(link,p){
  if(!authorized(link))return link.close();
  if(p.t==='forget')return remove(link.device.id);
  const ui=desktop();
  if(!ui)return link.close();
  if(p.t==='open'){
   link.peer=typeof p.uid==='string'&&ui.has(p.uid)?p.uid:'';
   link.last=null;sync(link);return;
  }
  if(p.t==='read'){
   if(link.peer&&p.uid===link.peer&&typeof p.id==='string')ui.read(p.uid,p.id);
   return;
  }
  if(!L.valid(p.request))return link.close();
  let ok=false;
  if(p.t==='presence'&&['online','away','dnd','invisible'].includes(p.value))ok=presence(p.value);
  if(p.t==='send'&&link.peer&&p.uid===link.peer&&typeof p.text==='string'&&p.text.trim()&&p.text.length<=3000)
   ok=await ui.send(p.uid,p.text);
  if(authorized(link)){link.send({t:'result',request:p.request,ok:!!ok});changed();}
 }
 return {pin,observe,start,approve,remove,cancel,changed,listen,
  restart(){cancel();reset();listen();},
  close(){closed=true;observers.clear();clearTimeout(refresh);cancel();reset();}};
};
})();
