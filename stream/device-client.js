// Full account enrolment and subsequent device-to-device replication.
// A legacy companion ticket is never valid for either operation.
(()=>{
'use strict';
const L=FrameDeviceLink,limit=209*1024*1024,step=9000;
const check=ok=>{if(!ok)throw Error('Invalid device exchange');};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function credential(){
 return {address:L.nonce(),secret:L.encode(L.random(32))};
}
function valid(value){
 try{return L.valid(value?.address)&&L.decode(value.secret).length===32;}catch{return false;}
}
// Authenticate the actual ordered DTLS connection in both directions.
// Include purpose, direction and account ID in the existing device proof.
function authenticate(link,host,secret,context,ready){
 const mine=L.nonce();
 let confirmInstall=false;
 async function answer(other){
  check(L.valid(other));
  const proof=L.proof(await L.key(secret),link,host?mine:other,host?other:mine,'account-v1',context);
  link.receive=async p=>{
   check(p.t==='accountProof'&&await proof.verify(host?'android':'windows',p.sig));
   if(host)check(link.send({t:'accountProof',sig:await proof.sign('windows')}));
   if(!link.closed)await ready(await proof.digits(),confirmInstall);
  };
  if(!host)check(link.send({t:'accountProof',sig:await proof.sign('android')}));
 }
 link.receive=p=>{
  check(p.t==='accountHello');
  confirmInstall=p.confirmInstall===1;
  link.voice=p.voice===1;
  if(!host)check(link.send({t:'accountHello',n:mine,confirmInstall:1,voice:1}));
  return answer(p.n);
 };
 if(host)link.send({t:'accountHello',n:mine,confirmInstall:1,voice:1});
}
// Bounded ordered transfers. Flow control keeps files off the SDK signalling
// path and leaves room on the data channel for the existing heartbeat.
async function sendFile(link,blob,meta={},live=()=>true){
 check(live()&&blob.size>0&&blob.size<=limit&&link.send({t:'begin',size:blob.size,meta}));
 for(let pos=0;pos<blob.size;pos+=step){
  while(live()&&!link.closed&&link.channel.bufferedAmount>192*1024)await wait(20);
  if(!live())return;
  check(!link.closed);
  const part=new Uint8Array(await blob.slice(pos,pos+step).arrayBuffer());
  if(!live())return;
  check(link.send({t:'part',data:btoa(String.fromCharCode(...part))}));
 }
 check(link.send({t:'complete'}));
}
function reader(done,max=limit){
 let current;
 return p=>{
  if(p.t==='begin'){
   check(!current&&Number.isSafeInteger(p.size)&&p.size>0&&p.size<=max);
   current={size:p.size,meta:p.meta,parts:[]};return;
  }
  check(current);
  if(p.t==='part'){
   check(typeof p.data==='string'&&p.data.length<=12000);
   const part=Uint8Array.from(atob(p.data),c=>c.charCodeAt(0));
   check(part.length===Math.min(step,current.size));
   current.parts.push(part);current.size-=part.length;return;
  }
  check(p.t==='complete'&&current.size===0);
  const {parts,meta}=current;current=null;
  return done(new Blob(parts),meta);
 };
}
function pair({phone,owner,relay,token,change,share,inspect}){
 const purpose=phone===owner?'FR4-':'FR3-';
 if(!phone)token=purpose+L.invite(L.nonce()).slice(4);
 if(!token?.startsWith(purpose))throw {userMessage:'Нужен QR-код входа с вашего компьютера. Откройте его заново.'};
 let ticket;
 try{ticket=L.parse('FR1-'+token.slice(4));}catch{throw {userMessage:'Проверьте код входа с компьютера.'};}
 let active,service,timer,closed=false,matched=false,approved=false,completion;
 const expires=Date.now()+120000;
 const live=()=>!closed&&Date.now()<expires;
 function close(){
  closed=true;clearTimeout(timer);service?.stop();active=null;
  completion?.reject(Error('Login closed'));completion=null;
 }
 function fail(error){
  if(closed)return;
  close();change({phase:'failed',error:error?.userMessage||'Связь прервалась. Откройте новый QR-код и повторите вход.'});
 }
 function expire(){
  fail({userMessage:'Срок действия кода истёк. Откройте новый QR-код.'});
 }
 function transfer(){
  clearTimeout(timer);
  timer=setTimeout(fail,600000);
  active.until(Date.now()+600000);
  change({phase:'transfer'});
 }
 function connected(link){
  if(!live()||active)return link.close();
  authenticate(link,!phone,ticket.secret,purpose,(code,confirmInstall)=>{
   if(!live()||active)return link.close();
   if(!confirmInstall)return fail({userMessage:'Обновите FrameRoom на обоих устройствах и повторите вход.'});
   active=link;
   link.end=()=>fail();
   link.until(expires);
   const confirm=()=>change({phase:'confirm',owner,code,expires,matched});
   link.receive=p=>{
    check(live()&&!matched&&owner&&p.t==='matched');
    matched=true;confirm();
   };
   confirm();
  });
 }
 function match(){
  if(!live())return expire();
  if(owner||!active||matched)return;
  matched=true;
  const link=active;
  link.receive=async p=>{
   check(live()&&p.t==='approved');
   transfer();
   link.receive=reader(async(file,meta)=>{
    check(valid(meta?.device)&&typeof meta.key==='string');
    link.receive=()=>link.close();
    const info=await inspect(file,meta.key,meta.device);
    if(closed)return;
    check(typeof info.install==='function'&&link.send({t:'received'}));
    // Keep the authenticated QR channel alive until the new local profile
    // has actually been written. Closing the PIN form cancels the transfer.
    const install=info.install;
    info.install=pin=>install(pin,async()=>{
     check(!closed&&!completion&&!link.closed);
     await new Promise((resolve,reject)=>{
      completion={resolve,reject};
      link.receive=msg=>{
       check(completion&&msg.t==='committed'&&msg.address===meta.device.address);
       completion=null;link.end=null;resolve();
      };
      if(!link.send({t:'installed',address:meta.device.address}))fail();
     });
     return async()=>{
      await new Promise(resolve=>{
       const done=()=>{clearTimeout(timeout);resolve();};
       const timeout=setTimeout(done,3000);
       link.end=done;
       link.receive=p=>{check(p.t==='accepted');done();};
       if(!link.send({t:'activated',address:meta.device.address}))done();
      });
      close();
     };
    });
    change({phase:'install',info});
   });
  };
  if(link.send({t:'matched'}))change({phase:'waiting',expires});
 }
 async function approve(){
  if(!live())return expire();
  if(!owner||!active||!matched||approved)return;
  approved=true;
  const link=active;
  try{
   transfer();
   check(link.send({t:'approved'}));
   const {file,key,device,prepare}=await share(()=>!closed&&!link.closed);
   if(closed)return;
   link.receive=p=>{
    check(p.t==='received');
    change({phase:'pin'});
    link.receive=async msg=>{
     check(!closed&&msg.t==='installed'&&msg.address===device.address);
     try{
      const activate=await prepare();
      if(closed)return;
      link.receive=async packet=>{
       check(packet.t==='activated'&&packet.address===device.address);
       await activate();
       if(closed)return;
       link.end=null;
       link.send({t:'accepted'});
       clearTimeout(timer);timer=setTimeout(close,400);
       change({phase:'sent'});
      };
      check(link.send({t:'committed',address:device.address}));
     }catch(error){fail(error);}
    };
   };
   await sendFile(link,file,{key,device});
  }catch(error){fail(error);}
 }
 timer=setTimeout(expire,120000);
 service=L.service({address:ticket.address,host:!phone,relay,connected,failed:()=>{if(active?.end||!active)fail();}});
 change({phase:phone?'connecting':'offer',expires,token:phone?'':token});
 return {match,approve,expire,close};
}

function connect({device,uid,phone,relay,snapshot,merge,status,logout,retiring,pending,voice,authorized=()=>true}){
 if(!valid(device)||!L.valid(uid))return;
 let service,active,timer,scheduled,closed=false,dirty=false,sending=false,attempt=0;
 // A retired route can only request logout and receive its receipt. It
 // never sends the new binding, history, or phone delivery credentials.
 function notify(link){
  link.until(Date.now()+15000);
  link.receive=async p=>{
   if(p.t!=='signedOut')return;
   check(p.address===device.address&&p.phone===!phone);
   await retiring();
   close();
  };
  link.send({t:'signOut',address:device.address,phone:!phone});
 }
 function retire(done){
  retiring=done;dirty=false;clearTimeout(scheduled);
  if(active)notify(active);
 }
 function retry(){
  if(closed||timer)return;
  timer=setTimeout(()=>{timer=null;start();},Math.min(retiring?120000:20000,1500*2**Math.min(attempt++,7)));
 }
 function start(){
  if(closed)return;
  try{
   service=L.service({address:device.address,host:!phone,relay,connected(link){
    authenticate(link,!phone,L.decode(device.secret),'sync/'+uid,()=>{
     if(closed||active)return link.close();
     active=link;attempt=0;link.until(0);
     link.end=()=>{
      if(active===link){active=null;if(!retiring&&!pending)status(false);}
     };
     if(retiring)return notify(link);
     if(pending)return pending();
     link.receipts=new Map();
     const read=reader(async(file,meta)=>{
      if(active!==link||retiring||!authorized())return;
      check(L.valid(meta?.id));
      const live=()=>active===link&&!retiring&&!closed&&authorized();
      await merge(file,live);
      if(live())link.send({t:'saved',id:meta.id});
     });
     link.receive=p=>{
      if(p.t==='signOut'){
       check(!closed&&active===link&&p.address===device.address&&p.phone===phone);
       return logout(device,()=>link.send({t:'signedOut',address:device.address,phone}));
      }
      // Ephemeral control is independent of the history reader, also
      // between two chunks. A retired or obsolete link has no authority.
      if(p.t==='voice'){
       if(link.voice&&active===link&&!closed&&!retiring)voice?.(p.data);
       return;
      }
      if(p.t!=='saved')return read(p);
      const stored=link.receipts.get(p.id);
      link.receipts.delete(p.id);
      return stored?.();
     };
     status(true);changed();
    });
   },failed:retry});
  }catch{retry();}
 }
 function changed(){
  if(closed||!active||retiring)return;
  dirty=true;
  if(!sending&&!scheduled)scheduled=setTimeout(flush,160);
 }
 async function flush(){
  scheduled=null;
  if(!active||closed||sending)return;
  const link=active;
  sending=true;dirty=false;
  try{
   if(!authorized())return;
   const item=await snapshot(link);
   if(item&&active===link&&!retiring&&!closed&&authorized()){
    const id=L.nonce();
    if(link.receipts.size>=16)throw Error('Missing device receipts');
    link.receipts.set(id,item.stored);
    await sendFile(link,item.file,{id},()=>!closed&&!retiring&&active===link&&authorized());
   }
  }catch{link.close();}
  finally{sending=false;if(dirty)changed();}
 }
 function wake(){
  if(!closed&&!active&&phone){
   clearTimeout(timer);timer=null;service?.stop();attempt=0;start();
  }
 }
 function close(){
  closed=true;clearTimeout(timer);clearTimeout(scheduled);
  window.removeEventListener('online',wake);
  window.removeEventListener('frameroomactivity',wake);
  service?.stop();
 }
 window.addEventListener('online',wake);
 window.addEventListener('frameroomactivity',wake);
 function control(data){
  if(closed||retiring||pending||!active?.voice)return false;
  const packet={t:'voice',data};
  return JSON.stringify({pipe:{frDevice1:packet}}).length<=16000&&active.send(packet);
 }
 start();return {changed,close,retire,control};
}
// Only profile fields with explicit merge rules leave the local book.
// Grants, signing keys, private settings and network state are device-local.
// New personal calls have a shared session ID. A device's answer overrides
// a timeout on the other device, and read receipts cannot go backwards.
function mergeCallLog(local,remote){
 const rank={in:3,out:3,declined:2,cancelled:2,missed:1},entries=new Map();
 const legacyKey=row=>[row.uid,row.address,row.at,row.type].join('/');
 const upgraded=new Set();
 for(const row of [...local,...remote]){
  if(!Number.isSafeInteger(row?.at)||row.at<=0||!Object.hasOwn(rank,row.type)||
     !L.valid(row.uid)&&typeof row.address!=='string')continue;
  if(!L.valid(row.uid)||!L.valid(row.sid)){
   entries.set(legacyKey(row),row);
   continue;
  }
  const key=row.uid+'/'+row.sid,old=entries.get(key);
  upgraded.add(legacyKey(row));
  const item={uid:row.uid,address:'',type:row.type,video:row.video===true,at:row.at,
   seconds:Number.isSafeInteger(row.seconds)&&row.seconds>0?row.seconds:0,sid:row.sid};
  if(item.type==='missed')item.unread=row.unread===true;
  if(old){
   if(rank[old.type]>rank[item.type])continue;
   if(rank[old.type]===rank[item.type]){
    if(item.type==='missed')item.unread&&=old.unread;
    item.video||=old.video;
    item.seconds=Math.max(item.seconds,old.seconds);
    if(old.at>item.at||old.at===item.at&&old.type<item.type){item.type=old.type;item.at=old.at;}
   }
  }
  entries.set(key,item);
 }
 for(const key of upgraded)entries.delete(key);
 return [...entries.values()].sort((a,b)=>b.at-a.at||String(a.sid||'').localeCompare(b.sid||'')).slice(0,100);
}
function sync({book,uid,phone,relay,save,validAvatar,validArt,history,remove,update,logout,voice,voiceStatus}){
 const versions=book.accountVersions??={},previous=new Map();
 let channel,online=false,closed=false,lastLink,lastData;
 const fields=()=>['profile','presence',...new Set([...Object.keys(book.contacts),...Object.keys(versions).filter(L.valid)])];
 function read(id){
  if(id==='profile')return {name:book.name,face:book.face,avatar:book.avatar,art:book.profileArt||null};
  if(id==='presence')return book.presence||'online';
  const r=book.contacts[id];
  if(!r)return null;
  return {state:r.state,ticket:r.ticket,name:r.name,face:r.face,avatar:r.avatar};
 }
 const remember=id=>previous.set(id,JSON.stringify(read(id)));
 for(const id of fields())remember(id);
 function stamp(){
  for(const id of new Set([...fields(),...previous.keys()])){
   if(previous.get(id)===JSON.stringify(read(id)))continue;
   versions[id]=Math.max((versions[id]||0)+2,Date.now()*2)+(phone?0:1);
   remember(id);
  }
 }
 function metadata(){
  const data={};
  for(const id of fields())data[id]={v:versions[id]||0,value:read(id)};
  return {data,log:book.callLog||[],media:1,delivery:phone?history.route():undefined};
 }
 function apply({data,log}){
  let changed=false;
  for(const [id,{v,value:r}] of Object.entries(data)){
   if(!Number.isSafeInteger(v)||v<=0||v>Number.MAX_SAFE_INTEGER-4||v<=(versions[id]||0))continue;
   if(id==='presence'){
    if(!['online','away','dnd','invisible'].includes(r))continue;
    book.presence=r;
   }else{
    if(r&&(r.face!=null&&(!Number.isInteger(r.face)||r.face<0||r.face>=16)||
       r.avatar!=null&&!validAvatar(r.avatar)||r.name!=null&&(typeof r.name!=='string'||r.name.length>64||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(r.name))))continue;
    if(id==='profile'){
     if(!r?.name?.trim())continue;
     if(r.art!=null&&(!validArt?.(r.art)||r.art.motion&&!r.avatar))continue;
     if(r.art)book.profileArt=r.art;
     else if(r.art===null)delete book.profileArt;
     else if(book.avatar!==r.avatar&&book.profileArt)Object.assign(book.profileArt,{motion:'',ms:0});
     book.name=r.name;book.face=r.face;
     if(r.avatar)book.avatar=r.avatar;else delete book.avatar;
    }else{
     if(!L.valid(id)||uid===id)continue;
     const old=book.contacts[id];
     if(old?.state==='blocked'&&r?.state!=='blocked')continue;
     if(r&&(!['sent','incoming','friend','blocked','declined'].includes(r.state)||
       r.ticket!==undefined&&!L.valid(r.ticket)||r.state==='friend'&&!r.name?.trim()))continue;
     if(old?.state==='friend'&&r?.state!=='friend')remove(id);
     if(!r)delete book.contacts[id];
     else if(old?.state==='friend'&&r.state==='friend'&&old.ticket===r.ticket&&old.avatar===r.avatar){
      old.name=r.name;old.face=r.face;
     }else book.contacts[id]={...old,state:r.state,ticket:r.ticket,name:r.name,face:r.face,avatar:r.avatar};
    }
   }
   versions[id]=v;remember(id);changed=true;
  }
  if(Array.isArray(log)&&log.length<=100){
   const merged=mergeCallLog(book.callLog||[],log);
   if(JSON.stringify(merged)!==JSON.stringify(book.callLog||[])){book.callLog=merged;changed=true;}
  }
  return changed;
 }
 // Only the four public fields cross the offline card boundary. No
 // delivery secrets, PIN metadata, identity keys, contacts or editor layers.
 function profileCard(binding){
  if(closed||book.accountDevice?.address!==binding)return;
  const art=book.profileArt;
  return {revision:versions.profile||1,value:{name:book.name,face:book.face,
   avatar:book.avatar||null,art:art?{motion:art.motion,ms:art.ms,banner:art.banner,effect:art.effect}:null}};
 }
 async function restoreCard(binding,revision,value){
  const before=profileCard(binding);
  if(!before||!Number.isSafeInteger(revision)||revision<=before.revision||revision>(Date.now()+300000)*2+1||
     !value||Object.keys(value).sort().join(',')!=='art,avatar,face,name'||
     !Number.isInteger(value.face)||typeof value.name!=='string'||value.name.trim()!==value.name||
     value.avatar!==null&&!validAvatar(value.avatar)||value.art!==null&&!validArt?.(value.art))return false;
  const prior=versions.profile;
  if(!apply({data:{profile:{v:revision,value}}}))return false;
  try{await save();}catch{
   if(profileCard(binding)?.revision===revision){
    const old=before.value;
    book.face=old.face;book.name=old.name;
    if(old.avatar)book.avatar=old.avatar;else delete book.avatar;
    if(old.art)book.profileArt=old.art;else delete book.profileArt;
    if(prior)versions.profile=prior;else delete versions.profile;
    remember('profile');
   }
   return false;
  }
  if(!profileCard(binding))return false;
  update();return true;
 }
 async function snapshot(link){
  const state=JSON.stringify(metadata());
  const reset=lastLink!==link;
  const stored=history.receipt();
  const changed=reset||lastData!==state;
  const file=await history.snapshot(changed?state:null,changed||!!stored,reset);
  lastLink=link;lastData=state;return file&&{file,stored};
 }
 async function merge(file,live){
  if(!live()||closed)return;
  await history.merge(file,live,async source=>{
   if(!live()||closed||source===null)return;
   const meta=JSON.parse(source);
   if(phone)history.peerMedia(meta.media===1);
   else if(meta.delivery)await history.setRoute(meta.delivery);
   if(!live()||closed)return;
   if(apply(meta)){
    await save();
    if(live()&&!closed)update();
   }
  });
 }
 const notices=new Map();
 function notifyOld(device,previous){
  if(!valid(device)||device.address===book.accountDevice?.address||notices.has(device.address))return;
  const done=async()=>{
   if(closed||!notices.has(device.address))return;
   book.accountRetired=book.accountRetired.filter(d=>d.address!==device.address);
   notices.delete(device.address);
   await save();
  };
  const route=previous||connect({device,uid,phone,relay:relay(),retiring:done});
  notices.set(device.address,route);
  if(previous)route.retire(done);
 }
 function stop(){
  channel?.close();online=false;voiceStatus?.(false);
  for(const route of notices.values())route.close();
  notices.clear();
 }
 function bind(){
  lastLink=null;lastData=null;online=false;
  // The old link can still be active while a replacement is being
  // committed locally. Authorize against the original binding throughout.
  const device=book.accountDevice;
  const current=channel=connect({device,uid,phone,relay:relay(),snapshot,merge,logout,
   authorized:()=>!closed&&book.accountDevice===device&&current===channel,
   voice:data=>{if(!closed&&current===channel)voice?.(data);},
   status:on=>{if(!closed&&current===channel){online=on;voiceStatus?.(on);}}});
 }
 function restart(){
  stop();bind();
  for(const device of book.accountRetired||[])notifyOld(device);
 }
 function replace(old){
  const previous=channel;
  voiceStatus?.(false);bind();notifyOld(old,previous);
 }
 restart();
 return {restart,replace,stamp,profileCard,restoreCard,control:data=>channel?.control(data),changed:()=>channel?.changed(),online:()=>online,close(){closed=true;stop();}};
}
function waitForLogin(device,uid,phone,relay,pending){
 return connect({device,uid,phone,relay,pending});
}
window.FrameAccountLink=Object.freeze({pair,credential,sync,waitForLogin});
})();
