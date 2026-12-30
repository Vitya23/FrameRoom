// Only authenticated contact and group channels deliver envelopes here. Local person numbers,
// blob URLs, signing credentials and the profile data never travel on it.
function historyCipher(uid,id,iv){
 return {name:'AES-GCM',iv,additionalData:new TextEncoder().encode('FrameRoom/chat/v1/'+uid+'/'+id)};
}
const chatStore=(()=>{
 const uid=i=>people[i]?.uid, self=()=>uid(SELF);
 const valid=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
 const nonce=()=>crypto.randomUUID().replaceAll('-','');
 const index=id=>people.findIndex(p=>p?.uid===id);
 const friend=id=>valid(id)&&friends.includes(index(id));
 const clean=(s,n)=>typeof s==='string'?s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n):'';
 const own=r=>r.g==null?r:groups[r.g];
 const owner=r=>own(r)?.owner;
 const members=r=>[self(),...r.people.map(uid)];
 const address=k=>{
  const r=rooms[k];if(!r||r.kind==='direct'||r.retired||own(r)?.retired||!own(r)?.gid)return '';
  return own(r).gid+(r.g==null?'':':'+r.cid);
 };
 const lookup=a=>typeof a==='string'&&a&&Object.keys(rooms).find(k=>address(k)===a)||'';
 const canManage=r=>!!r&&!own(r)?.retired&&(!owner(r)||owner(r)===self());
 const accessible=r=>!!r&&ready&&!damaged&&!dead&&!r.retired&&
   (!meshOnly||r.kind==='direct'&&meshPerson(r.dm))&&
   (r.kind==='direct'?friend(uid(r.dm)):!!own(r)?.gid&&!own(r).retired&&(roles?.enabled||owner(r)===self()||friend(owner(r))));
 const writable=r=>accessible(r)&&(r.kind==='direct'||!roles||roles.can(own(r),'write'));
 const keyOf=r=>Object.keys(rooms).find(k=>rooms[k]===r);
 const profile=i=>({id:uid(i),name:clean(people[i]?.display||people[i]?.name,48)||'Участник',face:Number.isInteger(people[i]?.face)?people[i].face:0});
 const remember=p=>{
  const n=index(p.id);if(n>=0)return n;
  return personIndex({id:p.id,uid:p.id,name:clean(p.name,48)||'Участник',face:Number.isInteger(p.face)&&p.face>=0&&p.face<16?p.face:0});
 };
 // Private channel preferences are saved with the encrypted room history.
 // A group manifest never contains these fields or overwrites them.
 const modes=['mentions','all','silent'];
 const channel=k=>{
  const r=rooms[k],g=groups[r?.g];
  return r?.g!=null&&!r.retired&&g&&!g.retired&&g.channels.includes(k)?r:null;
 };
 const groupAlertMode=id=>modes.includes(groups[id]?.defaultAlerts)?groups[id].defaultAlerts:'all';
 const alertMode=k=>modes.includes(channel(k)?.alertMode)?rooms[k].alertMode:groupAlertMode(channel(k)?.g);
 function setGroupAlertMode(id,value){
  const g=groups[id];
  if(!ready||dead||damaged||!Number.isInteger(id)||!g?.gid||g.retired||!modes.includes(value))return false;
  // Local default for channels without an explicit preference, including future ones.
  g.defaultAlerts=value;
  for(const k of g.channels)if(!rooms[k]?.alertMode)api.clearChannelNotice?.(k);
  commit();return true;
 }
 const muteTime=until=>until===-1||Number.isSafeInteger(until)&&until>Date.now()?until:0;
 const snoozeUntil=k=>muteTime(channel(k)?.snoozeUntil);
 const groupMuteUntil=id=>groups[id]?.retired?0:muteTime(groups[id]?.muteUntil);
 const alertsMuted=k=>!!(channel(k)&&(groupMuteUntil(rooms[k].g)||snoozeUntil(k)||alertMode(k)==='silent'));
 const durations=[-1,0,15,60,480,1440];
 const untilFor=minutes=>minutes>0?Date.now()+minutes*60000:minutes||undefined;
 function muteGroup(id,minutes){
  const g=groups[id];
  if(!ready||dead||damaged||!Number.isInteger(id)||!g?.gid||g.retired||!durations.includes(minutes))return false;
  // Read the group mute separately, including for channels created later.
  // Never copy it into individual preferences or a shared manifest.
  g.muteUntil=untilFor(minutes);
  if(minutes)for(const k of g.channels)api.clearChannelNotice?.(k);
  commit();return true;
 }
 function pinChannel(k,on){
  const r=channel(k);
  if(!ready||dead||damaged||!r||typeof on!=='boolean')return false;
  r.pinnedChannel=on||undefined;commit();return true;
 }
 function setAlertMode(k,value){
  const r=channel(k);
  if(!ready||dead||damaged||!r||!modes.includes(value))return false;
  r.alertMode=value;delete r.snoozeUntil;
  api.clearChannelNotice?.(k);commit();return true;
 }
 function snooze(k,minutes){
  const r=channel(k);
  if(!ready||dead||damaged||!r||!durations.includes(minutes))return false;
  r.snoozeUntil=untilFor(minutes);
  api.clearChannelNotice?.(k);commit();return true;
 }
 const fileLimit=8*1024*1024,chunk=8192, maxMembers=32;
 const images=['image/png','image/jpeg','image/gif','image/webp'];
 const safeName=s=>clean(s,140).replace(/[\\/:*?"<>|\n\r]/g,'_').replace(/^[. ]+|[. ]+$/g,'')||'Вложение';
 const voiceTypes=['audio/webm','audio/ogg','audio/mp4'];
 const asFile=f=>{
  if(!f||!Number.isInteger(f.size)||f.size<=0||f.size>fileLimit)return null;
  return {name:safeName(f.name),size:f.size,type:[...images,...voiceTypes].includes(f.type)?f.type:'application/octet-stream'};
 };
 // Allow only known raster formats in automatic channel transfers. Names and
 // MIME claims alone must never upgrade an arbitrary download to a picture.
 function imageType(bytes){
  const has=(at,...prefix)=>prefix.every((v,i)=>bytes[at+i]===v);
  if(has(0,137,80,78,71,13,10,26,10))return 'image/png';
  if(has(0,255,216,255))return 'image/jpeg';
  if(has(0,71,73,70,56)&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97)return 'image/gif';
  if(has(0,82,73,70,70)&&has(8,87,69,66,80))return 'image/webp';
  return '';
 }
 const channelFiles=createChannelFiles({self,uid,valid,nonce,friend:id=>friend(id)||api.groupOnline?.(id),safeName,channel,writable:accessible,owner,members,address,lookup,
  emit:(id,p)=>roles?.enabled&&roles.member(p.a,id)?api.groupSend(id,p):emit(id,p),renderSoon,
  readPhoto:m=>images.includes(m.file?.type)&&!m.voice&&m.fileId?file(m):null});
 const pending=new Map(),unsaved=new Map(),saved=new Set(),seen=new Set(),rx=new Map(),jobs=new Map();
 // A restored outbox preserves the message and badge, never a live alert.
 const liveMessages=new WeakSet(),pushing=new WeakSet();
 const links=new Set();
 let db,key,ready=false,dead=false,damaged=false,writing=null,dirty=false,timer,reminder,previous='',repaintTimer;
 const utf8=new TextEncoder();
 const path=s=>(api.historySession||self())+'/'+s;
 // Restored profiles keep their history alongside 'self' so the whole
 // restore fits in one transaction. Existing profiles keep the original DB.
 const inProfile=api.historyInProfile===true;
 const store=inProfile?'identity':'records';
 function open(){
  return new Promise((ok,no)=>{
   const q=indexedDB.open(inProfile?'screen-friends-4':'frameroom-conversations',1);
   q.onupgradeneeded=()=>q.result.createObjectStore(store);
   q.onerror=()=>no(q.error);q.onsuccess=()=>ok(q.result);
  });
 }
 async function seal(id,bytes){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt(historyCipher(self(),id,iv),key,bytes);
  return [path(id),{iv,data}];
 }
 function readRecord(id){
  return new Promise((ok,no)=>{
   const q=db.transaction(store).objectStore(store).get(path(id));
   q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
  });
 }
 async function get(id){
  const record=await readRecord(id);
  if(!record)return null;
  return new Uint8Array(await crypto.subtle.decrypt(historyCipher(self(),id,record.iv),key,record.data));
 }
 // Local UI clips use a separate namespace, outside history, attachments and outbox.
 async function localCue(kind,bytes){
  if(!ready||damaged||dead||!/^(incoming|outgoing|join|leave|mention|direct|message)$/.test(kind))throw Error('Unavailable');
  return localData('cue:'+kind,bytes);
 }
 async function localData(id,bytes){
  if(!ready||damaged||dead)throw Error('Unavailable');
  if(bytes===undefined)return get(id);
  const cap=id==='private-delivery-v1'?8*1024*1024:960002;
  if(bytes!==null&&(!(bytes instanceof Uint8Array)||bytes.length>cap))throw Error('Invalid local record');
  const entry=bytes&&await seal(id,bytes);
  if(dead)throw Error('Closed');
  await new Promise((ok,no)=>{
   const tx=db.transaction(store,'readwrite'),records=tx.objectStore(store);
   tx.oncomplete=ok;tx.onabort=tx.onerror=()=>no(tx.error);
   if(entry)records.put(entry[1],entry[0]);else records.delete(path(id));
  });
 }
 function snapshot(){
  const histories=[];
  for(const [k,r] of Object.entries(rooms)){
   if(r.kind!=='direct'&&!own(r)?.gid)continue;
   const {name,kind,dm,g,owner,gid,cid,version,retired,audience}=r;
   histories.push({k,name,kind,dm,g,owner,gid,cid,version,retired,audience,policy:r.policy,certificate:r.certificate,people:r.people,friendsOpen:r.friendsOpen,category:r.category,
    alertMode:r.alertMode,snoozeUntil:muteTime(r.snoozeUntil)||undefined,pinnedChannel:r.pinnedChannel===true||undefined,
    draft:S.drafts[k],draftMentions:mentions.draft(k),reply:S.replies[k],pin:S.pins.has(k),messages:r.messages.map(m=>{
     const {local,show,...data}=m;return data;
    })});
  }
  return JSON.stringify({version:1,importedMobile:importedMobile||undefined,people:people.map((_,i)=>profile(i)),histories,
   groups:groups.map(({id,name,members,channels,owner,gid,version,retired,audience,categories,collapsed,defaultAlerts,muteUntil,policy,certificate})=>
    ({id,name,members,channels,owner,gid,version,retired,audience,categories,collapsed,defaultAlerts,policy,certificate,muteUntil:muteTime(muteUntil)||undefined})),
   recent,active:S.activeThread,seen:[...seen],pending:[...pending.values()]});
 }
 function restore(data){
  if(data.version!==1||data.people[SELF].id!==self())throw Error('Wrong profile');
  importedMobile=data.importedMobile===true;
  const indices=data.people.map(remember),remap=i=>indices[i],renamed=new Map();
  for(const g of data.groups)groups.push({...g,members:(g.members||[]).map(remap)});
  for(const entry of data.histories){
   const {k:old,draft,draftMentions,reply,pin,...r}=entry;
   r.people=r.people.map(remap);r.voice=[];
   if(r.dm!=null){r.dm=remap(r.dm);r.name=people[r.dm].display||people[r.dm].name;}
   const k=r.dm!=null?'dm'+r.dm:old;
   for(const m of r.messages){
    m.user=remap(m.user);
    if(m.user===SELF&&m.targets.length&&m.delivered.length>=m.targets.length){
     m.sent=true;m.failed=m.delayed=false;
    }
    if(m.unread)mentions.count(k,m,1);
   }
   rooms[k]=r;renamed.set(old,k);
   if(pin)S.pins.add(k);
   if(draft){S.drafts[k]=draft;mentions.restore(k,draft,draftMentions);}
   if(reply!=null)S.replies[k]=reply;
   S.unread[k]=r.messages.filter(m=>m.unread).length;
  }
  for(const k of data.recent)if(renamed.has(k))recent.push(renamed.get(k));
  S.activeThread=renamed.get(data.active)||recent[0]||'';
  for(const tag of data.seen)seen.add(tag);
  for(const q of data.pending){pending.set(q.tag,q);saved.add(q.tag);}
 }
 // A sender or recipient waits for the snapshot containing its own row.
 // A busy conversation can keep the writer dirty across many subsequent
 // transactions. Backups, logout and account sync still wait for the drain.
 const barriers=[];
 function commitRow(){
  if(dead||!ready)return Promise.resolve(false);
  const durable=new Promise(done=>barriers.push(done));
  commit();return durable;
 }
 // An acknowledgement must follow the IndexedDB commit, including any
 // queued copies for other group members and the encrypted attachment.
 async function commit(){
  if(dead||!ready)return false;
  dirty=true;
  clearTimeout(timer);timer=null;
  if(writing)return writing;
  writing=Promise.resolve().then(async()=>{
   let covered=[];
   try{
    while(dirty){
     dirty=false;covered=barriers.splice(0);
     const tags=[...pending.keys()],parts=[...unsaved];
     const batch=[await seal('catalog',utf8.encode(snapshot()))];
     for(const [id,data] of parts)batch.push(await seal(id,data));
     await new Promise((ok,no)=>{
      const tx=db.transaction(store,'readwrite');
      tx.oncomplete=ok;tx.onabort=()=>no(tx.error);
      const table=tx.objectStore(store);
      for(const [id,data] of batch)table.put(data,id);
     });
     for(const [id] of parts)unsaved.delete(id);
     for(const tag of tags)if(pending.has(tag))saved.add(tag);
     for(const done of covered)done(true);
     covered=[];
     if(dirty&&!damaged)wake();
    }
    damaged=false;wake();api.devices?.changed();api.account?.changed();
    flushPhoneReads();return true;
   }catch{
    for(const done of [...covered,...barriers.splice(0)])done(false);
    if(!dead&&!damaged)toast('История не сохранена. Проверьте свободное место и повторите попытку.');
    damaged=true;return false;
   }finally{writing=null;}
  });
  return writing;
 }
 function settled(){
  return !damaged&&!dirty&&!timer&&!writing&&!unsaved.size&&
   ![...rx.values()].some(j=>Date.now()-j.at<=60000);
 }
 async function backup(){
  if(!ready||dead||!valid(self())||!await commit())throw Error('History unavailable');
  if(!settled()||posting.size||recording||Object.keys(S.pendingFile).length){
   const userMessage='Завершите запись и передачу файлов. Отправьте или уберите вложения из черновиков.';
   throw Object.assign(Error(userMessage),{userMessage});
  }
  // Attachments are immutable. Read just those referenced by the committed
  // catalog, even if a newer message arrives while collecting the files.
  const result=await readBackupHistory(self(),key,readRecord);
  if(dead)throw Error('History closed');
  return result.records;
 }
 function schedule(){
  if(!ready||dead)return;
  clearTimeout(timer);timer=setTimeout(commit,180);
 }
 function showDelivery(k,id,bottom=false){
  if(dead)return;
  if(!k||typeof refreshText30!=='function'||!refreshText30(k,id,bottom))renderSoon(bottom);
 }
 function renderSoon(bottom=false){
  if(dead)return;
  if(bottom){clearTimeout(repaintTimer);repaintTimer=null;render({bottom:true});}
  else if(!repaintTimer)repaintTimer=setTimeout(()=>{repaintTimer=null;if(!dead)render();},90);
 }
 // 0.3.x stored direct messages inside its sealed address book. Commit the
 // Lumo catalog first. A crash between the two writes must not duplicate
 // messages or requeue entries that have already been acknowledged.
 async function importMobile(old){
  if(!old)return;
  const ids=new Set();
  for(const [id,history] of Object.entries(old.threads)){
   if(!valid(id)||id===self()||!Array.isArray(history))continue;
   const i=remember({id,face:0,name:'Контакт '+id.slice(-8)}),k=dm(i),r=rooms[k];
   for(const m of r.messages)ids.add(id+'/'+m.id);
   for(const row of history){
    if(!valid(row?.id)||!Number.isSafeInteger(row.at)||!clean(row.text,3000)||ids.has(id+'/'+row.id))continue;
    const mine=row.mine===true,delivered=['delivered','read'].includes(row.status);
    r.messages.push({id:row.id,user:mine?SELF:i,text:clean(row.text,3000),at:row.at,time:time(row.at),
     targets:[mine?id:self()],delivered:mine&&delivered?[id]:[],read:mine&&row.status==='read'?[id]:[],
     sent:mine&&(delivered||row.status==='sent'),failed:mine&&row.status==='failed',
     reactions:{},unread:!mine&&!!row.unread});
    ids.add(id+'/'+row.id);
   }
   S.unread[k]=r.messages.filter(m=>m.unread).length;
   if(r.messages.length&&!recent.includes(k))promote(k);
  }
  for(const q of old.outbox){
   if(!friend(q.to)||!valid(q.tag)||!valid(q.body?.id)||pending.has(q.tag)||!ids.has(q.to+'/'+q.body.id))continue;
   if(!['message','receipt'].includes(q.body.kind))continue;
   pending.set(q.tag,{tag:q.tag,to:q.to,fileId:'',body:{...q.body,a:'',author:self(),targets:[q.to],quiet:true}});
  }
  importedMobile=true;
  if(!await commit())throw Error('Could not save Android history');
  await old.done();
 }
 let importedMobile=false;
 async function init(){
  if(ready||dead||!valid(self()))return;
  try{
   const secret=await api.secret();
   if(!(secret instanceof Uint8Array)||secret.byteLength!==32)throw Error('Missing key');
   key=await crypto.subtle.importKey('raw',secret,{name:'AES-GCM'},false,['encrypt','decrypt']);
   db=await open();
   const data=await get('catalog');
   if(dead){db.close();return;}
   if(data)restore(JSON.parse(new TextDecoder().decode(data)));
   ready=true;
   await posters?.restore();
   if(!importedMobile)await importMobile(api.mobileHistory);
   document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
     if(S.writing){resetRecording();renderSoon();}
     commit();
    }else mark();
   },{signal});
   window.addEventListener('focus',mark,{signal});
   window.addEventListener('pagehide',commit,{signal});
   onlineChanged();
  }catch{
   damaged=true;db?.close();toast('Не удалось открыть защищённую историю. Данные не перезаписаны.');
  }
 }
 function objectUrl(blob){const u=URL.createObjectURL(blob);links.add(u);return u;}
 function forgetUrl(u){if(u&&links.delete(u))URL.revokeObjectURL(u);}
 async function file(m){
  const raw=unsaved.get(m.fileId)||await get(m.fileId);
  if(!raw||raw.length!==m.file.size||dead)throw Error('File missing');
  return new Blob([raw],{type:m.file.type});
 }
 const hydrating=new WeakSet(),missingPhotos=new WeakSet();
 function photo(m){
  if(!images.includes(m.file?.type)||m.local||missingPhotos.has(m))return false;
  if(hydrating.has(m))return true;
  hydrating.add(m);
  file(m).then(blob=>{
   if(dead)return;
   m.local=objectUrl(blob);renderSoon();
  }).catch(()=>{missingPhotos.add(m);renderSoon();}).finally(()=>hydrating.delete(m));
  return true;
 }
 function destroy(){
  if(dead)return;
  posters?.destroy();
  channelFiles.destroy();
  const flush=ready?commit():Promise.resolve();
  dead=true;ready=false;
  clearTimeout(reminder);clearTimeout(timer);clearTimeout(repaintTimer);
  stopAudio();resetRecording();
  for(const u of links)URL.revokeObjectURL(u);
  links.clear();rx.clear();jobs.clear();
  return flush.finally(()=>{db?.close();key=null;unsaved.clear();});
 }

 function queuePath(q){return q.group?api.groupPath?.(q.to):api.chatPath?.(q.to,q.body);}
 function enqueue(to,body,fileId='',group=false){
  if(group?!roles?.member(body.a,to):!friend(to))return;
  const tag=nonce(),q={tag,to,body,fileId,...(group?{group:true}:{})};
  if(body.kind==='message'&&!body.quiet&&(group?api.groupOnline?.(to):reachable(index(to))))liveMessages.add(q);
  pending.set(tag,q);
 }
 function remove(tag){
  const q=pending.get(tag);
  if(q)pushing.delete(q);
  jobs.delete(tag);
  saved.delete(tag);pending.delete(tag);backgroundDelivery.forget(tag);posters?.wake();
 }
 function entity(id){
  return groups.find(g=>g.gid===id)||Object.values(rooms).find(r=>r.gid===id&&r.kind==='group');
 }
 function roomList(g){return g.channels?g.channels.map(k=>rooms[k]):[g];}
 // A category is a label on existing channels, never part of an address
 // or an access rule. Channel order follows the existing manifest array.
 const categoryLimit=64;
 function validCategories(list){
  if(!Array.isArray(list)||list.length>categoryLimit)return false;
  const ids=new Set(),names=new Set();
  for(const entry of list){
   if(!valid(entry?.id)||ids.has(entry.id)||!entry.name||clean(entry.name,48)!==entry.name||/[\r\n\t]/.test(entry.name))return false;
   const token=entry.name.toLowerCase();
   if(names.has(token))return false;
   ids.add(entry.id);names.add(token);
  }
  return true;
 }
 function sync(g){
  if(!g||!ready||dead||damaged||g.retired)return false;
  const categories=g.categories||[];
  if(g.channels&&(!g.channels.length||!validCategories(categories)||new Set(g.channels).size!==g.channels.length||
     g.channels.some(k=>rooms[k]?.g!==g.id||rooms[k].retired||rooms[k].category&&!categories.some(c=>c.id===rooms[k].category))))return false;
  const ids=[...new Set((g.channels?g.members:g.people)||[])].filter(i=>i!==SELF);
  if(g.owner&&g.owner!==self())return !!roles?.channels(g);
  if(ids.length>=maxMembers||ids.some(i=>!friend(uid(i))&&!(roles?.enabled&&g.audience?.includes(uid(i))))||(g.channels?.length||0)>64){
   toast('До 32 участников и 64 каналов в группе.');return false;
  }
  g.owner=self();g.gid??=self()+':'+nonce();g.version=(g.version||0)+1;
  if(g.channels)g.members=ids;
  for(const r of roomList(g)){
   r.people=[...ids];
   if(g.channels)r.cid??=nonce();
  }
  const audience=ids.map(uid),removed=(g.audience||[]).filter(id=>!audience.includes(id));
  g.audience=audience;
  if(roles?.enabled)roles.afterSync(g,removed);
  const manifest=groupDescription(g);
  for(const id of removed){
   for(const q of pending.values())if(q.to===id&&(q.body.gid===g.gid||q.body.a?.startsWith(g.gid)))remove(q.tag);
   enqueue(id,{kind:'retire',gid:g.gid,version:g.version});
  }
  for(const id of audience)if(friend(id))enqueue(id,manifest);
  commit();return true;
 }
 // Copy only public membership fields. Private preferences and old queued
 // manifests must not change when a channel or category is renamed.
 function groupDescription(g){
  const categories=g.categories||[];
  return {kind:'group',gid:g.gid,name:clean(g.name,48),version:g.version,policy:g.policy,
    categories:g.channels&&categories.length?categories.map(({id,name})=>({id,name})):undefined,
    members:[SELF,...(g.channels?g.members:g.people)].map(profile),channels:g.channels?.map(k=>({id:rooms[k].cid,kind:rooms[k].kind,name:clean(rooms[k].name,48),
      category:rooms[k].category?categories.findIndex(c=>c.id===rooms[k].category):undefined,
      friendsOpen:rooms[k].kind==='voice'&&rooms[k].friendsOpen===true||undefined}))};
 }
 function repairGroup(q,reason){
  const {body:b,to}=q;
  if(b.kind!=='message'||!b.a||!b.targets.includes(to))return false;
  const k=lookup(b.a),r=rooms[k];
  if(!writable(r)||!members(r).includes(to)||!members(r).includes(b.author))return false;
  const g=own(r);
  let description;
  if(reason==='missingGroup'&&g.owner===self()&&!q.repaired){
   // The peer can be a fresh installation. Repeat the current manifest for
   // this authorized recipient once, before the original ordered message.
   q.repaired=true;description=groupDescription(g);
  }else if(reason===undefined&&channel(k)&&images.includes(b.file?.type)&&!b.voice){
   // Older Android clients explicitly reject inline channel images. Keep
   // the same message ID and let them request the original as a live file.
   const offer=channelFiles.photoOffer(b);
   q.body={...b,offer,file:undefined,text:b.text||offer.name};q.fileId='';
  }else return false;
  const entries=[...pending.values()];
  remove(q.tag);pending.clear();
  for(const entry of entries){
   if(entry===q){
    if(description)enqueue(to,description);
    q.tag=nonce();
   }
   pending.set(entry.tag,entry);
  }
  commit();return true;
 }
 function manifest(from,b,verified=false){
  if(typeof b.gid!=='string'||!b.gid.startsWith(from+':')||!valid(b.gid.slice(33))||
     !Number.isSafeInteger(b.version)||b.version<1)return false;
  let g=entity(b.gid);
  if(g&&(g.owner!==from||g.version>b.version||!verified&&g.version===b.version))return !!g&&g.owner===from;
  if(b.kind==='retire'){
   if(!g)return true;
   g.retired=true;g.version=b.version;delete g.certificate;delete g.policy;
   roles?.changed();
   for(const r of roomList(g)){r.retired=true;r.people=[];}
   if(g.channels)g.members=[];
   for(const q of pending.values())if(q.body.a?.startsWith(g.gid))remove(q.tag);
   return true;
  }
  const name=clean(b.name,48),list=b.members,channels=b.channels;
  if(!name||!Array.isArray(list)||list.length<2||list.length>maxMembers||list[0]?.id!==from||
     !list.some(p=>p?.id===self())||list.some(p=>!valid(p?.id))||new Set(list.map(p=>p.id)).size!==list.length)return false;
  if(b.policy!==undefined&&!roles?.validPolicy(b.policy,list.slice(1).map(p=>p.id)))return false;
  if(channels!==undefined&&(!Array.isArray(channels)||!channels.length||channels.length>64||
      channels.some(c=>!valid(c?.id)||!clean(c.name,48)||!['voice','stream','text'].includes(c.kind))||
      new Set(channels.map(c=>c.id)).size!==channels.length))return false;
  if(g&&!!g.channels!==!!channels)return false;
  const categories=b.categories===undefined?[]:b.categories;
  if(b.categories!==undefined&&!channels||!validCategories(categories)||
    channels?.some(c=>c.category!==undefined&&(!Number.isInteger(c.category)||c.category<0||c.category>=categories.length)))return false;
  // Moving a channel must never turn the same chat address into a
  // voice room. Validate before mutating members or retiring old rooms.
  const old=channels&&new Map(g?.channels.map(k=>[rooms[k].cid,k]));
  if(channels?.some(c=>old.has(c.id)&&rooms[old.get(c.id)].kind!==c.kind))return false;
  const peers=list.filter(p=>p.id!==self()).map(remember);
  if(!g){
   if(channels){
    g={id:groups.length,channels:[]};groups.push(g);S.expanded.add(g.id);
   }else{
    const k='thread'+nonce();
    g=rooms[k]={kind:'group',voice:[],messages:[]};promote(k);
   }
  }
  if(g.version!==b.version)delete g.certificate;
  Object.assign(g,{name,owner:from,gid:b.gid,version:b.version,retired:false,policy:b.policy});
  if(channels){
   g.members=peers;
   g.categories=categories.map(({id,name})=>({id,name}));
   g.collapsed=(g.collapsed||[]).filter(id=>g.categories.some(c=>c.id===id));
   for(const r of roomList(g)){r.retired=true;r.people=[];}
   g.channels=channels.map(c=>{
    const k=old.get(c.id)||'chan'+nonce();
    const r=rooms[k]??={messages:[],voice:[]};
    Object.assign(r,{name:clean(c.name,48),g:g.id,cid:c.id,kind:c.kind,people:[...peers],retired:false,
      category:categories[c.category]?.id,friendsOpen:c.kind==='voice'&&c.friendsOpen===true});
    return k;
   });
  }else g.people=peers;
  if(!verified&&roles?.enabled){roles.changed();queueMicrotask(()=>roles.dial());}
  return true;
 }
 function resume(id){
  if(!ready||dead||damaged)return;
  posters?.wake();
  for(const [tag,j] of jobs){
   if(id&&j.to!==id)continue;
   const q=pending.get(tag);
   if(!q||j.path!==queuePath(q))jobs.delete(tag);
   else if(!id&&!j.busy&&j.offset<0)j.due=0;
  }
  wake();
 }
 // Ephemeral summaries only, derived from the existing protected queue.
 function waitingReason(q){
  const j=jobs.get(q.tag);
  if(!saved.has(q.tag))return 'save';
  if(q.pushAccepted)return 'accepted';
  if(pushing.has(q))return 'sending';
  if(!j)return 'queued';
  if(j.blocked||j.stalled)return 'blocked';
  if(j.offset>=0)return 'sending';
  if(j.attempts>1)return 'retry';
  return j.attempts?'receipt':'queued';
 }
 function queueHealth(){
  const counts={queued:0,blocked:0,receipt:0,retry:0,accepted:0,sending:0,save:0};
  // One group message may still be pending for several recipients. Count
  // the most delayed copy once, just like queuedMessages().
  const reasons=new Map(),order=['save','blocked','retry','queued','sending','receipt','accepted'];
  for(const q of pending.values()){
   if(q.body.kind!=='message')continue;
   const key=q.body.author+':'+q.body.id,state=waitingReason(q);
   if(!reasons.has(key)||order.indexOf(state)<order.indexOf(reasons.get(key)))reasons.set(key,state);
  }
  for(const state of reasons.values())counts[state]++;
  return counts;
 }
 function deliveryReason(k,m){
  if(!m||m.user!==SELF||!rooms[k]?.messages.includes(m))return '';
  if(m.failed)return 'failed';
  for(const q of pending.values())if(q.body.kind==='message'&&q.body.id===m.id&&q.body.author===self()&&q.body.a===address(k))
   return waitingReason(q);
  return '';
 }
 function checkPending(k,m){
  const r=rooms[k];
  if(!writable(r)||m.user!==SELF||m.delivered.length>=m.targets.length)return false;
  let queued=false;
  for(const q of pending.values()){
   if(q.body.a!==address(k)||outgoing(q)!==m)continue;
   queued=true;
   const j=jobs.get(q.tag);
   if(j?.tag===q.tag&&!j.busy&&j.offset<0)j.due=0;
  }
  if(queued)wake();
  return queued;
 }
 function onlineChanged(){
  if(!ready||dead)return;
  posters?.wake();
  let changed=false;
  for(const q of pending.values()){
   if(q.group?!authorizedGroupCopy(q):!friend(q.to)){remove(q.tag);changed=true;}
   else if(q.group?!api.groupOnline?.(q.to):!reachable(index(q.to)))liveMessages.delete(q);
  }
  for(const g of [...groups,...Object.values(rooms).filter(r=>r.kind==='group')]){
   if(!g.gid||g.owner!==self()||roles?.enabled)continue;
   const k=g.channels?'members':'people',ids=g[k].filter(i=>friend(uid(i)));
   if(ids.length!==g[k].length){g[k]=ids;sync(g);}
  }
  for(const r of Object.values(rooms))if(r.dm!=null)r.name=people[r.dm].display||people[r.dm].name;
  for(const [tag,j] of jobs)if(pending.get(tag)?.group?!api.groupOnline?.(j.to):!friend(j.to)||!reachable(index(j.to)))jobs.delete(tag);
  roles?.dial();
  if(changed)schedule();
  wake();
 }
 function resolve(from,b,group=false){
  if(b.a===''){
   if(b.author!==from)return null;
   const k=dm(index(from));return {k,r:rooms[k]};
  }
  const k=lookup(b.a),r=rooms[k];
  if(!r||!r.people.some(i=>uid(i)===from)||!r.people.some(i=>uid(i)===b.author))return null;
  if((group||owner(r)===self())?b.author!==from:from!==owner(r))return null;
  if(roles&&b.kind!=='receipt'&&!roles.can(own(r),'write',index(b.author)))return null;
  return {k,r};
 }
 // Group messages have a fixed list of recipients. Relaying an old queued
 // message must never expand it to newly joined members.
 function route(r,b,fileId=''){
  if(r.kind==='direct')enqueue(uid(r.dm),b,fileId);
  else if(roles?.enabled&&b.author===self()){
   for(const id of b.targets)if(id!==self()&&members(r).includes(id))enqueue(id,b,fileId,true);
   roles.dial(own(r));
  }else if(owner(r)!==self())enqueue(owner(r),b,fileId);
  else for(const id of b.targets)if(id!==self()&&id!==b.author&&members(r).includes(id))enqueue(id,b,fileId);
 }
 const time=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
 function append(r,b,raw,fileId){
  const m={id:b.id,user:index(b.author),text:b.text,time:time(b.at),at:b.at,reactions:{},unread:b.author!==self(),
    targets:b.targets,delivered:[],read:[],reply:b.reply?r.messages.findIndex(v=>v.id===b.reply):undefined};
  if(b.a&&b.evidence&&typeof b.evidence==='object'&&!Array.isArray(b.evidence)&&JSON.stringify(b.evidence).length<=8192)m.evidence=b.evidence;
  if(b.mentions)m.mentions=b.mentions;
  if(b.offer)m.offer=b.offer;
  if(raw){
   m.file=b.file;m.fileId=fileId;
   if(b.voice){m.voice=b.voice;m.levels=b.levels;}
   if(b.transcript)m.transcript=b.transcript;
   unsaved.set(fileId,raw);
  }
  // The author clock is for display, replies and forwarding. Only a fresh
  // group event gets a local ordering time, never a backfill or queued copy.
  if(r.kind!=='direct'&&fresh(b))m.arrived=Date.now();
  r.messages.push(m);
  const k=keyOf(r);
  if(m.unread){S.unread[k]=(S.unread[k]||0)+1;mentions.count(k,m,1);}
  if(r.g==null)promote(k);
  return m;
 }
 // Consume the existing encrypted history delta only after it is durable.
 // Clearing a local card never creates a receipt, upload or mailbox poll.
 const phoneReads=new Map();
 function retirePhone(k,m){
  if(!window.frameRoomAndroid||!m||m.user===SELF||m.unread)return;
  const peer=rooms[k]?.kind==='direct'?uid(m.user):'';
  phoneReads.set(k+':'+m.id,{k,peer,id:m.id});
 }
 function flushPhoneReads(){
  if(!phoneReads.size||dead)return;
  for(const {k,peer,id} of phoneReads.values()){
   try{
    window.FrameAndroid?.retireNotice?.(peer?'friend:'+peer:'room:'+k,id);
    if(peer)backgroundDelivery.retire?.(peer,id);
   }catch{}
  }
  phoneReads.clear();
 }
 function receipt(r,m,level){
  if(level==='read')retirePhone(keyOf(r),m);
  const target=uid(m.user);
  if(target===self()||!accessible(r)||!members(r).includes(target))return;
  // A read implies delivery. It has a fresh tag, so it cannot be
  // swallowed by deduplication of an earlier delivered receipt.
  if(level==='read'&&r.kind==='direct')for(const q of pending.values()){
   if(q.to===target&&q.body.kind==='receipt'&&q.body.a===''&&q.body.id===m.id&&
      q.body.level==='delivered'&&!jobs.has(q.tag))remove(q.tag);
  }
  route(r,{kind:'receipt',a:address(keyOf(r)),id:m.id,author:self(),targets:[target],level});
 }
 function outgoing(q){
  const {body:b,to}=q;
  if(b.kind!=='message'||b.author!==self())return;
  const k=b.a?lookup(b.a):'dm'+index(to);
  return rooms[k]?.messages.find(m=>m.id===b.id&&m.user===SELF);
 }
 function delivered(m,id){
  if(!m.delivered.includes(id))m.delivered.push(id);
  m.sent=true;
  if(m.delivered.length>=m.targets.length)m.failed=m.delayed=false;
 }
 // A saved receipt from any paired installation settles the same item.
 // A group owner's transport ACK does not establish individual delivery.
 function settlePersonal(m,peer){
  if(m.user!==SELF||!m.delivered.includes(peer))return;
  for(const q of pending.values()){
   if(q.to===peer&&q.body.kind==='message'&&q.body.a===''&&q.body.id===m.id&&q.body.author===self())remove(q.tag);
  }
 }
 function changeReaction(m,by,emoji,on){
  const r=m.reactions[emoji]??={people:[]};
  r.people=r.people.filter(id=>id!==by);
  if(on)r.people.push(by);
  r.count=r.people.length;r.mine=r.people.includes(self());
 }
 function react(k,i,emoji){
  const r=rooms[k],m=r?.messages[i];
  if(!m||!writable(r)||meshRoom(k)||!symbols.includes(emoji))return;
  const on=!m.reactions[emoji]?.mine,targets=[uid(m.user),...m.targets].filter(id=>id!==self()&&members(r).includes(id));
  changeReaction(m,self(),emoji,on);
  route(r,{kind:'react',a:address(k),id:m.id,author:self(),targets,emoji,on});
  commit();render();
 }
 function fresh(b){
  if(b.quiet||!Number.isSafeInteger(b.at))return false;
  const age=Date.now()-b.at;
  return age>=-60000&&age<=90000;
 }
 function apply(from,b,raw,group=false){
  if(b?.kind==='group'||b?.kind==='retire')return manifest(from,b);
  if(!valid(b?.id)||!valid(b.author)||!Array.isArray(b.targets)||b.targets.length>=maxMembers||
     b.targets.some(id=>!valid(id)||id===b.author)||new Set(b.targets).size!==b.targets.length)return false;
  const target=resolve(from,b,group);if(!target)return false;
  const {r,k}=target;
  const m=r.messages.find(v=>v.id===b.id);
  const relay=!group&&r.kind!=='direct'&&owner(r)===self();
  if(!b.targets.includes(self())&&!relay)return false;
  if(b.kind==='message'){
   if(!b.targets.includes(self()))return false;
   if(m)return uid(m.user)===b.author;
   const msg={kind:'message',id:b.id,author:b.author,targets:b.targets,a:b.a,text:clean(b.text,3000),
    at:Number.isSafeInteger(b.at)&&b.at>0&&b.at<=Date.now()+60000?b.at:Date.now()};
   if(group&&!raw&&!b.offer&&b.evidence)msg.evidence=b.evidence;
   if(valid(b.reply))msg.reply=b.reply;
   if(b.offer!==undefined){
    if(raw||b.file||b.voice||!channel(k)||!channelFiles.validOffer(b.offer))return false;
    msg.offer=b.offer;
   }
   const fileId=raw?nonce():'';
   if(raw){
    msg.file=asFile(b.file);if(!msg.file||msg.file.size!==raw.length)return false;
    if(channel(k)&&images.includes(msg.file.type)&&imageType(raw)!==msg.file.type)return false;
    if(Number.isInteger(b.voice)&&b.voice>0&&b.voice<=180&&voiceTypes.includes(msg.file.type)){
     msg.voice=b.voice;msg.transcript=clean(b.transcript,3000);
     if(Array.isArray(b.levels)&&b.levels.length===47&&b.levels.every(n=>Number.isInteger(n)&&n>=0&&n<=24))msg.levels=b.levels;
    }
   }else if(!msg.text||b.file)return false;
   if(!msg.voice&&msg.text&&msg.text===b.text){
    mentions.attach(r,msg,b.mentions);
   }
   if(!fresh(b))msg.quiet=true;
   const added=append(r,msg,raw,fileId);
   if(relay)route(r,msg,fileId);
   receipt(r,added,'delivered');
   return k;
  }
  if(!m||!m.targets.includes(b.author)&&uid(m.user)!==b.author)return true;
  if(b.kind==='receipt'&&b.targets.length===1&&b.targets[0]===uid(m.user)&&['read','delivered'].includes(b.level)){
   // A recipient's durable receipt can outlive its lost transport ACK.
   // Settle only that hop, never the owner's other forwarding obligations.
   if(r.kind!=='direct'){
    for(const q of pending.values())if(q.to===b.author&&q.body.a===b.a&&q.body.kind==='message'&&
      q.body.id===b.id&&q.body.author===uid(m.user))remove(q.tag);
   }
   if(m.user===SELF){
    delivered(m,b.author);
    if(b.level==='read'&&!m.read.includes(b.author))m.read.push(b.author);
    if(r.kind==='direct')settlePersonal(m,from);
   }else if(relay)route(r,{kind:'receipt',id:b.id,a:b.a,author:b.author,targets:b.targets,level:b.level});
   return true;
  }
  if(b.kind==='react'&&symbols.includes(b.emoji)&&typeof b.on==='boolean'){
   changeReaction(m,b.author,b.emoji,b.on);
   const targets=b.targets.filter(id=>m.targets.includes(id)||id===uid(m.user));
   if(relay)route(r,{kind:'react',id:b.id,a:b.a,author:b.author,targets,emoji:b.emoji,on:b.on});
   return true;
  }
  return false;
 }

 async function post(k,text,attachment,details={}){
  const r=rooms[k];
  if(!writable(r)){toast('Переписка недоступна. Текст остался в черновике.');return false;}
  if(attachment&&meshRoom(k)){toast('В Mesh пока можно отправлять только текст.');return false;}
  const b={kind:'message',id:nonce(),a:address(k),at:Date.now(),author:self(),text:clean(text,3000),
    targets:r.people.map(uid),reply:details.companion?undefined:r.messages[S.replies[k]]?.id};
  if(!details.voice&&!details.companion)mentions.attach(r,b,mentions.outgoing(k,text));
  let raw,fileId='';
  if(attachment&&channel(k)&&!details.voice&&!details.photo){
   b.offer=channelFiles.describe(attachment);
   if(!b.offer){toast('Выберите непустой файл до 8 ГиБ.');return false;}
   if(!b.text)b.text=b.offer.name;
  }else if(attachment){
   b.file=asFile(attachment);
   if(!b.file){toast('Выберите непустой файл до 8 МБ.');return false;}
   fileId=nonce();raw=new Uint8Array(await attachment.arrayBuffer());
   if(details.photo&&(!images.includes(b.file.type)||imageType(raw)!==b.file.type)){
    toast('Не удалось распознать изображение. Выберите другой снимок или отправьте как файл.');return false;
   }
   if(!writable(r)||S.room!==k||b.targets.join()!==r.people.map(uid).join())return false;
   if(details.voice){b.voice=details.voice;b.transcript=clean(details.transcript,3000);b.levels=details.levels;}
  }else if(!b.text)return false;
  if(b.a&&roles?.enabled){
   try{await roles.signText(b);}catch{toast('Не удалось подписать сообщение. Текст остался в черновике.');return false;}
   if(!writable(r)||b.a!==address(k)||b.targets.join()!==r.people.map(uid).join())return false;
  }
  const msg=append(r,b,raw,fileId);
  if(b.offer)channelFiles.share(msg,attachment);
  route(r,b,fileId);
  if(!await commitRow()){
   // Keep the draft and make retry possible after a storage error.
   for(const q of pending.values())if(q.body.id===msg.id)remove(q.tag);
   const at=r.messages.indexOf(msg);if(at>=0)r.messages.splice(at,1);
   unsaved.delete(fileId);return false;
  }
  if(!details.companion&&!details.voice){
   try{posters?.sent(k,msg);}catch{ /* A preview cannot fail a committed message. */ }
  }
  await accountHistory.sent(k,msg);
  return true;
 }
 // A fresh commit or a receipt can bring an existing timer forward.
 function wake(delay=0){
  if(dead||!ready||damaged||!pending.size)return;
  if(reminder&&delay)return;
  clearTimeout(reminder);reminder=setTimeout(pump,delay);
 }
 function authorizedGroupCopy(q){
  const {a,gid,kind,author}=q.body;
  if(kind==='group'){
   const g=entity(gid);
   return g?.owner===self()&&!g.retired&&(g.channels?g.members:g.people).some(i=>uid(i)===q.to);
  }
  if(!a)return true;
  const r=rooms[lookup(a)];
  if(!r)return false;
  const ids=members(r);
  if(q.group)return !!roles?.enabled&&author===self()&&ids.includes(q.to)&&q.body.targets.includes(q.to)&&
   (kind==='receipt'||roles.can(own(r),'write'));
  return ids.includes(q.to)&&ids.includes(author)&&(owner(r)===self()||owner(r)===q.to);
 }
 const promptDelay=900;
 function newJob(q,path){
  const {to,tag,body}=q,j={to,tag,offset:-1,attempts:0,path,checkAt:Date.now()+promptDelay};
  const waiting=()=>!dead&&!damaged&&jobs.get(tag)===j&&pending.get(tag)===q&&(j.offset<0||j.stalled)&&friend(to)&&
    authorizedGroupCopy(q)&&api.chatPath?.(to,body)===j.path;
  if(!q.group)j.watch=api.chatWatch?.(to,path,waiting,body);
  jobs.set(tag,j);
  return j;
 }
 // Batch adjacent small records only on a negotiated, authenticated full
 // client link. Each tag still needs its own durable receipt. A dropped
 // frame loses the whole batch, never a gap in the middle of the stream.
 function sendBatch(first,path){
  const to=first.to,send=api.chatBatch?.(to,path);
  if(!send)return false;
  const rows=[],items=[];
  let bytes=1;
  for(const q of pending.values()){
   if(q.to!==to)continue;
   const b=q.body;
   if(!saved.has(q.tag)||jobs.has(q.tag)||q.fileId||q.pushAccepted||b.a!==''||b.file||b.offer||
      b.author!==self()||b.targets?.length!==1||b.targets[0]!==to||
      !['message','receipt'].includes(b.kind)||api.chatPath(to,b)!==path||
      b.kind==='receipt'&&backgroundDelivery.media.joined(to,b.id))break;
   const item={tag:q.tag,body:b.kind==='message'&&!liveMessages.has(q)?{...b,quiet:true}:b};
   bytes+=utf8.encode(JSON.stringify(item)).length+1;
   if(bytes>11500)break;
   rows.push(q);items.push(item);
   if(rows.length===12)break;
  }
  if(items.length<2||rows[0]!==first||!send({op:'batch',tag:first.tag,items}))return false;
  const now=Date.now();
  for(const q of rows){
   const j=newJob(q,path);
   j.batched=true;j.attempts=1;j.due=now+promptDelay;j.secondDue=now+13500;
   if(liveMessages.has(q))j.liveUntil=now+4000;
   liveMessages.delete(q);
   const m=outgoing(q);
   if(m&&!m.sent){m.sent=true;showDelivery('dm'+index(to),m.id);}
  }
  schedule();return true;
 }
 function pump(){
  reminder=null;
  if(!ready||dead||damaged)return;
  const lanes=new Map(),selected=new Set();
  for(const q of pending.values()){
   const {to,tag,body}=q;
   const available=saved.has(tag)&&(q.group?!!api.groupOnline?.(to):friend(to)&&reachable(index(to)));
   // The one-to-one background budget is independent of peer scheduling.
   if(!q.pushAccepted&&saved.has(tag)&&friend(to)&&body.kind==='message'&&body.a==='')
    backgroundDelivery.offer(q,available);
   if(lanes.get(to)==='full')continue;
   if(!authorizedGroupCopy(q)){remove(tag);schedule();continue;}
   if(!available){
    // A restricted group route must not block a private Mesh or push job.
    if(!q.group)lanes.set(to,'full');
    continue;
   }
   // Keep a single ordered stream of texts. A receipt or a file may have
   // one short text beside it. Older receivers reset file assembly on any
   // new header, so never interleave a file without explicit peer support.
   const lane=lanes.get(to);
   if(lane){
    if(body.kind==='receipt')continue;
    lanes.set(to,'full');
    if(body.kind!=='message'||q.fileId||body.file||body.offer||body.reply)continue;
   }else lanes.set(to,body.kind==='receipt'?'receipt':q.fileId&&api.chatParallel?.(to)?'file':'full');
   selected.add(tag);
   let path=queuePath(q),j=jobs.get(tag);
   if(j&&j.path!==path){jobs.delete(tag);j=null;}
   if(j?.busy)continue;
   if(j?.watch&&(j.offset<0||j.stalled)&&Date.now()>=j.checkAt){
    const changed=j.watch();j.watch=null;
    if(changed===true){
     j.path=path=api.chatPath(to,body);j.due=0;
    }
   }
   if(j?.due>Date.now())continue;
   if(!j&&!lane&&body.a===''&&sendBatch(q,path)){lanes.set(to,'full');continue;}
   if(!j)j=newJob(q,path);
   j.batched=false;j.busy=true;
   sendChunk(q,j).catch(()=>{j.due=Date.now()+4000;}).finally(()=>{j.busy=false;});
  }
  for(const [tag,j] of jobs)if(!selected.has(tag)&&!j.batched)jobs.delete(tag);
  if(pending.size&&jobs.size){
   const now=Date.now();
   const next=[...jobs.values()].filter(j=>selected.has(j.tag)).map(j=>j.busy?15:
    Math.min(j.due,j.watch&&(j.offset<0||j.stalled)?j.checkAt:Infinity)-now);
   wake(Math.max(15,Math.min(3000,...next)));
  }
 }
 function emit(id,body){
  if(dead||!friend(id))return false;
  try{return api.send(id,body)===true;}catch{return false;}
 }
 async function sendChunk(q,j){
  const {to,tag,body}=q;
  const send=p=>q.group?api.groupSend(to,p):emit(to,p);
  if(j.offset<0){
   if(q.fileId&&!j.bytes){
    j.bytes=await get(q.fileId);
    if(!j.bytes||j.bytes.length!==body.file?.size){
     if(jobs.get(tag)!==j||!pending.has(tag))return;
     const m=outgoing(q);remove(tag);if(m)m.failed=true;
     toast('Вложение недоступно. Прикрепите его заново.');schedule();renderSoon();wake();return;
    }
   }
   if(dead||jobs.get(tag)!==j||!pending.has(tag))return;
   // Only the first prompt retry on this very same authenticated channel
   // may be the first copy the recipient actually sees. The original tag
   // still deduplicates it, even during the receiver's storage transaction.
   const repair=j.attempts===1&&j.liveUntil>Date.now()&&!q.pushAccepted;
   const packet=body.kind==='message'&&!liveMessages.has(q)&&!repair?{...body,quiet:true}:body;
   // This ticket travels beside a 1:1 transfer, outside the chat catalog.
   const share=j.bytes&&body.a===''&&!q.pushAccepted?
    await backgroundDelivery.media.prepare(to,body.id,j.bytes,body.at).catch(()=>undefined):undefined;
   // A durable delivered/read receipt can arrive before, or instead of,
   // the transport ACK. Both carry the same one-file reader hash.
   const joined=body.kind==='receipt'&&body.a===''&&backgroundDelivery.media.joined(to,body.id);
   if(dead||jobs.get(tag)!==j||!pending.has(tag))return;
   if(!authorizedGroupCopy(q)||queuePath(q)!==j.path){jobs.delete(tag);wake();return;}
   if(!send({op:'begin',tag,body:packet,...(share?{share}:joined?{joined}:{})})){
    if(!j.blocked)api.chatDelay?.(true);
    j.blocked=true;j.due=Date.now()+240;return;
   }
   if(j.attempts)api.chatDelay?.(false);
   j.blocked=false;
   if(!j.attempts&&j.watch&&!j.bytes&&liveMessages.has(q))j.liveUntil=Date.now()+4000;
   liveMessages.delete(q);
   j.offset=0;
  }
  if(j.bytes){
   const end=Math.min(j.bytes.length,j.offset+chunk);
   const data=btoa(String.fromCharCode(...j.bytes.subarray(j.offset,end)));
   if(!send({op:'part',tag,offset:j.offset,data})){if(!j.stalled)api.chatDelay?.(true);j.stalled=true;j.due=Date.now()+120;return;}
   j.stalled=false;j.offset=end;
   if(end<j.bytes.length){j.due=Date.now()+12;return;}
  }
  // Direct retries still carry a queued message to a reconnecting peer,
  // but cannot undo the relay's acceptance of this particular outbox tag.
  if(!q.pushAccepted){
   const m=outgoing(q);
   if(m&&(!m.sent||j.attempts===1)&&m.delivered.length<m.targets.length){
    m.sent=true;m.delayed=j.attempts>0&&!pushing.has(q);schedule();showDelivery(!body.a&&'dm'+index(to),m.id);
   }
  }
  // Move the first existing retry forward for short peer packets. Keep
  // later deadlines, attachment transfers and reserved Mesh paths unchanged.
  const now=Date.now();
  if(!j.attempts&&j.watch&&!j.bytes){
   j.due=now+promptDelay;j.secondDue=now+13500;
  }else j.due=Math.max(j.secondDue||0,now+Math.min(60000,4500*2**Math.min(j.attempts,4)));
  j.attempts++;j.offset=-1;j.bytes=null;
 }
 // A live transport is marked by the local receiver, never by an envelope.
 // History, retries and offline copies do not inherit this flag.
 const liveChannel=from=>online(SELF)&&(reachable(index(from))||api.groupOnline?.(from));
 function messagePreview(m){
  const preview=typeof m.text==='string'?m.text.trim().slice(0,320):'';
  return preview||(m.voice?'Голосовое сообщение':m.file?'Вложение':'Новое сообщение');
 }
 function notify(k,m,from,peerLive,wasForeground){
  if(m.user===SELF||people[SELF]?.presence==='dnd')return;
  const mention=mentions.mine(m),id=uid(m.user)+m.id;
  const room=rooms[k];
  if(typeof deskSilenced30==='function'&&deskSilenced30(room?.kind==='direct'?from:'g:'+own(room)?.gid,'message'))return;
  if(room?.kind==='direct'){
   if(room.dm===m.user&&uid(m.user)===from&&m.unread&&friend(from)&&
      m.targets?.length===1&&m.targets[0]===self()){
    api.notifyDirect?.(from,messagePreview(m),m.id);
   }
   if(wasForeground&&foregroundCues()){
    if(mention)soundMention(id,k);
    else if(m.unread&&friend(from)&&uid(m.user)===from&&room.dm===m.user)soundDirectMessage(id,k);
   }
   return;
  }
  if(!liveChannel(from))return;
  const smallGroup=room?.kind==='group'&&room.g==null;
  if(room?.g==null&&!(smallGroup&&(window.frameRoomAndroid||window.frameRoomDesktop))){
   if(mention&&wasForeground&&foregroundCues())soundMention(id);
   return;
  }
  if(!smallGroup&&(!channel(k)||alertsMuted(k)||!mention&&alertMode(k)!=='all'))return;
  if(smallGroup&&(!accessible(room)||!peerLive||uid(m.user)!==from||!friend(from)&&!roles?.member(address(k),from)))return;
  // mark() may already have read this message during a foreground render.
  if(!m.unread)return;
  if(window.frameRoomAndroid&&wasForeground&&foregroundCues()&&peerLive&&uid(m.user)===from&&
     friend(from)&&m.targets?.includes(self())&&typeof mobileEvent30==='function'){
   const settings=api.state?.();
   if(settings?.phoneChannels!==false&&settings?.alerts!==false)
    mobileEvent30('channel',{key:k,uid:from,private:settings?.phonePreview!==true});
  }
  if(window.frameRoomAndroid&&(!wasForeground||!foregroundCues())){
   // Only a message arriving directly from its author can notify Android.
   // A forwarded copy, even from the room owner, still updates the chat.
   if(!wasForeground&&!foregroundCues()&&peerLive&&uid(m.user)===from&&friend(from)&&
      m.targets?.includes(self()))api.notifyLiveChannel?.(from,k,room.name,messagePreview(m),m.id);
   return;
  }
  if(!window.frameRoomAndroid){
   if(window.frameRoomDesktop)api.notifyChannel?.(k,m.id,peerLive&&uid(m.user)===from&&friend(from)?from:null);
   else if(document.hidden||!document.hasFocus())api.notifyChannel?.(k);
  }
  if(mention)soundMention(id,k);else soundChannelMessage(id,k);
 }
 // The direct channel and a mailbox pull may reach the same tag while
 // IndexedDB is still committing. Both paths must observe the same result.
 const pendingAcks=new Map();
 function respond(from,reply,packet){
  if(dead||!(roles?.isGroup(reply)?roles.peer(from):friend(from)))return;
  return reply?reply(packet):emit(from,packet);
 }
 async function accept(from,tag,body,raw,peerLive=false,mirror,share,reply,updates){
  const group=!!roles?.isGroup(reply);
  const authorized=()=>group?roles.member(body.a,from):friend(from);
  const token=from+':'+tag;
  const existing=pendingAcks.get(token);
  if(existing){
   const first=existing.body;
   if(first.id!==body.id||first.kind!==body.kind||first.a!==body.a||
      first.author!==body.author||!!first.file!==!!body.file)return false;
   if(mirror&&!existing.mirror)existing.mirror=mirror;
   if(reply)existing.reply=reply;
   if(peerLive)existing.live=true;
   if(share)existing.share=true;
   return existing.saved;
  }
  const flight={body,mirror,live:peerLive,share:!!share,reply};
  pendingAcks.set(token,flight);
  flight.saved=storeIncoming().finally(()=>pendingAcks.delete(token));
  return flight.saved;
  async function storeIncoming(){
   if(!seen.has(token)){
    const result=apply(from,body,raw,group);
    if(!result){
     // Invalid or obsolete envelopes cannot block later valid messages.
     respond(from,flight.reply,{op:'reject',tag,reason:'invalid'});return false;
    }
    seen.add(token);if(seen.size>4096)seen.delete(seen.values().next().value);
    // Only a newly appended, addressed message can notify. An ACK retry
    // with a new tag, receipts, history restoration and relays cannot.
    const wasForeground=foregroundCues();
    const incoming=typeof result==='string'&&fresh(body)&&
      (rooms[result].kind==='direct'||liveChannel(from))?rooms[result].messages.at(-1):null;
    const tail=$('.history'),bottom=result===S.room&&(!tail||tail.scrollHeight-tail.scrollTop-tail.clientHeight<90);
    const liveKey=body.a===''&&(body.kind==='receipt'||body.kind==='message')?'dm'+index(from):null;
    if(updates)updates.push({key:liveKey,id:body.id,bottom});
    else showDelivery(liveKey,body.id,bottom);
    const directFile=share&&raw&&body?.kind==='message'&&body.a===''&&body.author===from&&typeof result==='string';
    if(directFile)await backgroundDelivery.media.join(from,body.id,share,raw,body.at);
    if(!await commitRow()||dead||!authorized())return false;
    if(body?.kind==='message'&&body.a===''&&body.author===from){
     if(flight.live)backgroundDelivery.seen(from,body.id);
     if(typeof result==='string')backgroundDelivery.noticeStored?.(from,body.id);
     if(!flight.mirror&&typeof result==='string')await accountHistory.sent(result,rooms[result].messages.find(m=>m.id===body.id));
    }
    if(incoming&&!dead&&!signal.aborted){
     // Never let platform notifications or a missing audio device block the ACK.
     try{notify(result,incoming,from,peerLive,wasForeground);}catch{}
    }
   }else if(damaged&&!await commit())return false;
   if(dead||!authorized())return false;
   // A concurrent mailbox copy can supply the account's file reader while
   // the direct copy commits. Both receipts must wait for its durable queue.
   if(body.kind==='message'&&body.a===''){
    const m=accountHistory.source(from,body.id);
    if(!m||uid(m.user)!==from||!!m.file!==!!body.file)return false;
    if(flight.mirror)await accountHistory.sent('dm'+index(from),m,flight.mirror);
   }
   if(dead||!authorized())return false;
   const joined=flight.share&&backgroundDelivery.media.joined(from,body.id);
   respond(from,flight.reply,{op:'ack',tag,...(joined?{joined}:{})});
   return true;
  }
 }
 function receive(from,b,peerLive=false,reply){
  const group=!!roles?.isGroup(reply);
  if(!ready||dead||!(group?roles.peer(from):friend(from))||!valid(b?.tag))return;
  const {op,tag,body}=b;
  if(op==='batch'){
   const list=b.items;
   if(reply?.batch!==true||!Array.isArray(list)||list.length<2||list.length>12||list[0]?.tag!==tag||
      utf8.encode(JSON.stringify(list)).length>11500||
      new Set(list.map(x=>x?.tag)).size!==list.length||list.some(x=>{
       const p=x?.body;
       return !valid(x?.tag)||!valid(p?.id)||p.a!==''||p.file||p.offer||p.author!==from||!Array.isArray(p.targets)||
        !['message','receipt'].includes(p.kind)||p.targets?.length!==1||p.targets[0]!==self();
      }))return;
   // Apply in wire order, sharing the normal encrypted commit barrier.
   // Stage all synchronous changes before reading layout. A single batch
   // must not rebuild the whole conversation once for each record.
   const updates=[];
   const savedRows=Promise.all(list.map(x=>accept(from,x.tag,x.body,null,peerLive,null,null,reply,updates)));
   const bottom=updates.some(x=>x.bottom);
   for(const {key,id} of updates){
    if(!key||typeof refreshText30!=='function'||!refreshText30(key,id,bottom)){
     renderSoon(bottom);break;
    }
   }
   return savedRows;
  }
  if(op==='videoPoster'||op==='videoPosterSaved')return posters?.receive(from,b,reply);
  if(op==='channelFile')return channelFiles.receive(from,b,reply);
  if(op==='mediaReady')return backgroundDelivery.media.available(from,tag,b.id)?.catch(()=>{});
  if(op==='mediaSaved')return backgroundDelivery.media.saved(from,tag,b.id,b.reader).catch(()=>{});
  if(op==='ack'||op==='reject'){
   // A chat-level receipt may already have removed the transport tag.
   if(!group&&op==='ack'&&b.joined)backgroundDelivery.media.confirm(from,b.joined)?.catch(()=>{});
   const q=pending.get(tag);
   if(q?.to!==from||!!q.group!==group||!jobs.has(tag)&&!(op==='ack'&&q.pushAccepted))return;
   if(op==='reject'&&reply?.path&&jobs.get(tag)?.path&&reply.path!==jobs.get(tag).path)return;
   if(op==='reject'&&group&&b.reason==='missingGroup'&&!q.repaired){
    // The invitation and first message can cross while another device
    // verifies the roster. Keep the durable tag and retry just this hop.
    q.repaired=true;roles.repair(q.body.a,from);
    const job=jobs.get(tag);job.due=Date.now()+900;job.offset=-1;
    wake();return;
   }
   if(op==='reject'&&!group&&repairGroup(q,b.reason))return;
   if(op==='ack'&&q.fileId&&!q.pushAccepted&&q.body.a==='')backgroundDelivery.media.direct(from,q.body.id,'friend');
   remove(tag);
   if(op==='ack'&&q.body.kind==='group')renderSoon();
   const m=outgoing(q);
   // A direct ACK follows the peer's local commit. A group owner's ACK
   // says nothing about delivery to the remaining group members.
   if(m&&op==='ack'&&m.targets.includes(from)){delivered(m,from);showDelivery(!q.body.a&&'dm'+index(from),m.id);}
   if(m&&op==='reject'&&m.delivered.length<m.targets.length){m.failed=true;renderSoon();}
   if(m)commit();else schedule();
   wake();return;
  }
  const path=reply?.path||from;
  if(op==='begin'){
   if(!body||typeof body!=='object')return;
   if(body.kind==='receipt'&&body.a===''&&body.author===from&&body.id===b.joined?.msg)
    backgroundDelivery.media.confirm(from,b.joined)?.catch(()=>{});
   if(body.kind==='message'&&typeof body.a==='string'&&body.a.startsWith(from+':')&&
      body.a.length<=98&&!entity(body.a.slice(0,65))){
    respond(from,reply,{op:'reject',tag,reason:'missingGroup'});return;
   }
   if(!body.file||seen.has(from+':'+tag))return accept(from,tag,body,null,peerLive,null,b.share,reply);
   if(body.kind!=='message'||!valid(body.id)||!asFile(body.file)||!resolve(from,body,group)||
      body.a&&channel(lookup(body.a))&&!images.includes(body.file.type)&&
       !(Number.isInteger(body.voice)&&body.voice>=1&&body.voice<=180&&voiceTypes.includes(body.file.type))){
    respond(from,reply,{op:'reject',tag,reason:'invalid'});return;
   }
   rx.delete(path);
   for(const [id,j] of rx)if(Date.now()-j.at>60000)rx.delete(id);
   if([...rx.values()].reduce((s,j)=>s+j.bytes.length,body.file.size)>4*fileLimit)return;
   rx.set(path,{tag,body,peerLive,group,from,share:body.a===''?b.share:undefined,bytes:new Uint8Array(body.file.size),at:Date.now(),offset:0});
  }else if(op==='part'){
   const j=rx.get(path);
   if(!j||j.tag!==tag||j.group!==group||j.from!==from||b.offset!==j.offset||typeof b.data!=='string'||b.data.length>11000)return;
   let data;try{data=atob(b.data);}catch{return;}
   if(data.length!==Math.min(chunk,j.bytes.length-j.offset))return;
   for(let i=0;i<data.length;i++)j.bytes[j.offset++]=data.charCodeAt(i);
   j.at=Date.now();
   if(j.offset===j.bytes.length){rx.delete(path);return accept(from,tag,j.body,j.bytes,j.peerLive&&peerLive,null,j.share,reply);}
  }
 }
 // Only acknowledge through the exact local message behind the clicked
 // notification. Later arrivals and a different conversation stay unread.
 function readThrough(k,target){
  const r=rooms[k];
  if(!accessible(r))return false;
  const end=r.messages.indexOf(target);
  if(end<0||target.user===SELF)return false;
  let changed=false;
  for(let i=0;i<=end;i++){
   const m=r.messages[i];
   if(!m.unread||m.user===SELF)continue;
   m.unread=false;mentions.count(k,m,-1);receipt(r,m,'read');changed=true;
  }
  if(changed){
   S.unread[k]=r.messages.filter(m=>m.unread).length;
   if(!S.unread[k]&&r.g!=null)api.clearChannelNotice?.(k);
   commit();renderSoon();
  }
  return true;
 }
 function readFromPhone(k,id){
  const r=rooms[k];
  if(dead||!ready||r?.kind!=='direct'||!writable(r))return;
  const m=r.messages.slice(-40).find(row=>row.id===id&&row.unread&&row.user===r.dm);
  if(!m)return;
  m.unread=false;mentions.count(k,m,-1);receipt(r,m,'read');
  S.unread[k]=r.messages.filter(row=>row.unread).length;
  commit();renderSoon();
 }
 function mark(){
  if(dead||!ready)return;
  // Joining a call, changing pages or losing access can remove the
  // composer without a click on its cancel button. Never record invisibly.
  if(S.writing&&(!$('.record-length')||recording?.key!==S.room||!writable(rooms[S.room])))resetRecording();
  if(S.activeThread!==previous){previous=S.activeThread;schedule();}
  const k=S.room,r=rooms[k],node=$('.history');
  if(!r||!node||!foregroundCues()||document.hidden||!document.hasFocus()||
     window.frameRoomDesktop&&deskHidden30||!node.getClientRects().length||dialog.open)return;
  if(!node.dataset.receipts){
   node.dataset.receipts='1';node.addEventListener('scroll',()=>{if(node=== $('.history'))mark();},{passive:true});
  }
  if(!r.messages.length)return;
  const rect=node.getBoundingClientRect();
  let changed=false;
  const read=m=>{
   m.unread=false;mentions.count(k,m,-1);receipt(r,m,'read');changed=true;
  };
  const list=typeof drawnHistory30==='undefined'?null:node.querySelector?.('.inside');
  const drawn=list&&drawnHistory30.get(list);
  if(drawn&&drawn.messages===r.messages&&drawn.count===r.messages.length&&drawn.count>=24){
   // Late messages can stay unread above the viewport. Only measure the
   // visible part of the sorted DOM, never mark through a storage index.
   const first=readingRow30(node,0);
   for(let row=first&&list.querySelector('#m-'+first.i);row;row=row.nextElementSibling){
    const box=row.getBoundingClientRect();
    if(box.top>=rect.bottom)break;
    const m=r.messages[row.dataset.msg];
    if(m?.unread&&box.bottom>rect.top)read(m);
   }
  }else for(let i=0;i<r.messages.length;i++){
   const m=r.messages[i];if(!m.unread)continue;
   const box=$('#m-'+i)?.getBoundingClientRect();
   if(!box||box.bottom<=rect.top||box.top>=rect.bottom)continue;
   read(m);
  }
  if(changed){
   S.unread[k]=r.messages.filter(m=>m.unread).length;
   if(!S.unread[k]&&r.g!=null)api.clearChannelNotice?.(k);
   if(typeof syncReading30==='function')syncReading30();
   commit();showDelivery(r.kind==='direct'&&k);
  }
 }
 function recipientStates(r,m){
  if(!r||!m||m.user!==SELF||r.kind==='direct'||!r.messages.includes(m))return [];
  const membersNow=members(r),a=address(keyOf(r)),ownGroup=owner(r)===self()||roles?.enabled;
  const copies=new Map();
  for(const q of pending.values())if(q.body.kind==='message'&&q.body.id===m.id&&q.body.author===self()&&q.body.a===a)copies.set(q.to,q);
  return m.targets.map(id=>{
   const present=accessible(r)&&membersNow.includes(id),person=present&&people[index(id)];
   const target=ownGroup?id:owner(r),q=copies.get(target),job=q&&jobs.get(q.tag);
   const state=m.read.includes(id)?'Прочитано':m.delivered.includes(id)?'Доставлено':
    !present?'Нет доступа':!q&&m.failed?'Нужен повтор':!q&&!ownGroup?'У владельца':
    job?.attempts>1?'Повторяем отправку':job?.attempts?'Ждём подтверждения':'В очереди';
   return {name:person?.display||person?.name||'Участник',state};
  });
 }
 function retry(k,i){
  const r=rooms[k],m=r?.messages[i];
  if(!m||m.user!==SELF||!m.failed&&!m.delayed)return;
  if(!writable(r))return toast('Ожидаем доступ к переписке.');
  const targets=m.targets.filter(id=>!m.delivered.includes(id)&&members(r).includes(id));
  if(!targets.length)return;
  const a=address(k),copies=[...pending.values()].filter(q=>q.body.a===a&&q.body.kind==='message'&&q.body.author===self()&&q.body.id===m.id);
  if(copies.some(q=>q.pushAccepted||pushing.has(q)))return;
  const body={kind:'message',a,id:m.id,at:m.at,text:m.text,author:self(),targets:m.targets,
   file:m.file,offer:m.offer,voice:m.voice,levels:m.levels,transcript:m.transcript,reply:r.messages[m.reply]?.id,
   mentions:m.mentions,evidence:m.evidence,quiet:true};
  // Keep the original audience in the signed-in history. Retry only the
  // missing hops, even if another member still has a queued copy.
  if(a&&(owner(r)===self()||roles?.enabled)){
   for(const id of targets)if(!copies.some(q=>q.to===id))enqueue(id,body,m.fileId,!!roles?.enabled);
  }else if(!copies.length)route(r,body,m.fileId);
  for(const q of copies){
   jobs.delete(q.tag);
   if(q.relay){q.relay.attempt=0;q.relay.due=0;}
   backgroundDelivery.forget(q.tag);
  }
  m.failed=m.delayed=false;commit();render();
 }
 function pushMessage(q){
  if(dead||pending.get(q.tag)!==q||!friend(q.to)||q.body.a!=='')return;
  return outgoing(q);
 }
 // A live send is transient. After a restart only actual acceptance
 // survives and the restored outbox can start a fresh delivery attempt.
 function pushSending(q,on){
  const m=pushMessage(q);if(!m||q.pushAccepted)return;
  if(on){
   pushing.add(q);
   if(!m.delayed)return;
   m.delayed=false;
  }else{
   if(!pushing.delete(q))return;
   m.delayed=true;
  }
  schedule();renderSoon();
 }
 function pushed(q){
  const m=pushMessage(q);if(!m)return;
  pushing.delete(q);
  // Persist acceptance on the local queue entry, never in the envelope.
  // A later explicit direct rejection removes that entry and permits retry.
  q.pushAccepted=true;delete q.relay;
  m.sent=true;m.failed=m.delayed=false;
  renderSoon();return commit();
 }
 function pushedAck(q){
  const m=pushMessage(q);if(!m)return;
  delivered(m,q.to);
  remove(q.tag);renderSoon();wake();return commit();
 }
 // Only a verified second installation of this account can open this pipe.
 // Merge stable IDs, never restore a live outbox or re-run a notification.
 const accountHistory=(()=>{
  const recentAlerts=new Map(),reminders=new Map();
  function direct(peer){
   const i=index(peer);
   return friend(peer)&&rooms['dm'+i];
  }
  function source(peer,id){return rooms['dm'+index(peer)]?.messages.find(m=>m.id===id);}
  function queuedFile(peer,id){
   return [...pending.values()].some(q=>q.fileId&&q.to===peer&&q.body.id===id&&q.body.a===''&&!q.pushAccepted);
  }
  function row(peer,id,media){
   const r=direct(peer),m=r&&source(peer,id);
   if(!m||(!m.text&&!m.file)||!!m.file!==!!media)return;
   const mine=m.user===SELF,unread=!!m.unread;
   const {name,face}=profile(r.dm);
   return {id,peer,name,face,mine,media,text:m.text,at:m.at,unread,reply:r.messages[m.reply]?.id,
    notify:!mine&&unread&&!answered(r,m)&&people[SELF]?.presence!=='dnd',
    sent:!!m.sent,delivered:m.delivered.includes(peer),read:m.read.includes(peer)};
  }
  function answered(r,m){
   return r.messages.some(other=>other.user===SELF&&other.at>=m.at&&other!==m);
  }
  function locate(id){
   for(const r of Object.values(rooms))if(r.kind==='direct'&&r.messages.some(m=>m.id===id))return uid(r.dm);
  }
  function sent(k,m,mirror){
   if(!m||!api.account?.paired()||rooms[k]?.kind!=='direct'){
    if(mirror)backgroundDelivery.media.release(mirror);
    return;
   }
   const peer=uid(rooms[k].dm);
   const saved=backgroundDelivery.history.changed(peer,m.id,!!m.file,mirror);
   if(!window.frameRoomAndroid&&m.user!==SELF&&m.unread){
    const now=Date.now();
    for(const [id,info] of recentAlerts)if(now>=info.due||info.peer===peer)recentAlerts.delete(id);
    recentAlerts.set(m.id,{peer,due:now+15000});
    api.account.changed();
   }
   return saved;
  }
  function remind(alerts){
   if(!window.frameRoomAndroid||!Array.isArray(alerts))return;
   for(const item of alerts.slice(0,256)){
    const {peer,id,delay}=item;
    if(!friend(peer)||!valid(id)||!Number.isFinite(delay)||delay<=0||delay>15000||reminders.has(id))continue;
    for(const [mid,job] of reminders)if(job.peer===peer){clearTimeout(job.timer);reminders.delete(mid);}
    const timer=setTimeout(()=>{
     reminders.delete(id);
     if(dead||signal.aborted||people[SELF]?.presence==='dnd'||!friend(peer))return;
     const r=direct(peer),m=r&&r.messages.find(m=>m.id===id);
     if(m?.unread&&m.user===r.dm&&!answered(r,m))api.notifyDirect?.(peer,messagePreview(m),id);
    },delay);
    reminders.set(id,{timer,peer});
   }
  }
  // A small text packet can arrive earlier than the file it quotes.
  // Store unresolved references by message ID until the file is present.
  const missingReplies=new WeakMap();
  function insertHistory(k,m,reply){
   const r=rooms[k],list=r.messages;
   let pos=list.length;
   while(pos&&list[pos-1].at>m.at)pos--;
   const quote=reply?list.findIndex(x=>x.id===reply):-1;
   if(quote>=0){m.reply=quote;pos=Math.max(pos,quote+1);}
   else if(reply)missingReplies.set(m,reply);
   if(S.replies[k]>=pos)S.replies[k]++;
   for(let i=pos;i<list.length;i++){
    const next=list[i];
    if(next.reply>=pos)next.reply++;
    if(missingReplies.get(next)===m.id){next.reply=pos;missingReplies.delete(next);}
   }
   list.splice(pos,0,m);
  }
  // An offline batch never restores an outbox, a chat command or a cue.
  // The attachment must commit in the same transaction as the message.
  async function restoreRows(rows,raw){
   if(!ready||dead||signal.aborted||!Array.isArray(rows)||!rows.length||rows.length>64)return false;
   // Validate the entire envelope before changing the catalog. A new
   // correspondent gets a historical thread, never a friendship grant.
   const ids=new Set();
   for(const v of rows){
    if(!v||!valid(v.id)||!valid(v.peer)||v.peer===self()||ids.has(v.peer+v.id)||
       !friend(v.peer)&&(!clean(v.name,48)||api.relationship(v.peer)==='blocked')||
       typeof v.mine!=='boolean'||typeof v.unread!=='boolean'||v.mine&&v.unread||
       !Number.isSafeInteger(v.at)||v.at<=0||v.at>8640000000000000||(!v.text&&!v.media)||clean(v.text,3000)!==v.text||
       v.media!==undefined&&(rows.length!==1||!backgroundDelivery.media.valid(v.media,v.id)||
         !(raw instanceof Uint8Array)||raw.length!==v.media.size)||
       !['sent','delivered','read'].every(flag=>typeof v[flag]==='boolean')||
       v.reply!==undefined&&!valid(v.reply)||v.file!==undefined||v.a!==undefined)return false;
    ids.add(v.peer+v.id);
    const i=index(v.peer),old=rooms['dm'+i]?.messages.find(m=>m.id===v.id);
    if(old&&(old.user!==(v.mine?SELF:i)||old.text!==v.text||!!old.file!==!!v.media||
       old.file&&old.file.size!==v.media.size))return false;
   }
   for(const v of rows){
    const i=remember({id:v.peer,name:v.name,face:v.face}),k=dm(i),r=rooms[k];
    let m=r.messages.find(m=>m.id===v.id);
    if(!m){
     m={id:v.id,user:v.mine?SELF:i,text:v.text,at:v.at,time:time(v.at),reactions:{},
      unread:!v.mine&&v.unread,targets:[v.mine?v.peer:self()],delivered:[],read:[]};
     if(v.media){
      m.file=asFile(v.media.file);m.fileId=nonce();
      if(v.media.voice){
       m.voice=v.media.voice;m.levels=v.media.levels;m.transcript=v.media.transcript;
      }
      unsaved.set(m.fileId,raw);
     }
     insertHistory(k,m,v.reply);
     if(m.unread){S.unread[k]=(S.unread[k]||0)+1;mentions.count(k,m,1);}
     promote(k);
    }else if(!v.mine&&m.unread&&!v.unread){
     m.unread=false;mentions.count(k,m,-1);retirePhone(k,m);
     S.unread[k]=r.messages.filter(m=>m.unread).length;
    }
    if(v.mine){
     if(v.sent)m.sent=true;
     if(v.delivered||v.read){delivered(m,v.peer);settlePersonal(m,v.peer);}
     if(v.read&&!m.read.includes(v.peer))m.read.push(v.peer);
    }
   }
   // A prior attempt can have updated RAM and failed its disk transaction.
   // Even an entirely duplicate page needs a successful commit before ACK.
   if(!await commit()||dead||signal.aborted)return false;
   renderSoon();
   return true;
  }
  const sentFiles=new Set(),sentRows=new Map();
  let last='';
  async function capture(meta,force,reset){
   if(!ready||dead||damaged||writing&&!await writing)return;
   if(reset){sentFiles.clear();sentRows.clear();last='';}
   const data=JSON.parse(snapshot());
   data.pending=[];data.seen=[];data.active='';
   for(const row of data.histories){
    delete row.draft;delete row.draftMentions;delete row.reply;
   }
   // On a live link send just the changed rows. A reply may refer to an
   // earlier batch, so carry its stable ID separately from local indices.
   const replies=Object.create(null);
   let changed=false;
   const sections=data.histories.map(r=>{
    const all=r.messages;
    r.messages=all.filter(m=>{
     const stamp=JSON.stringify(m),id=r.k+'/'+m.id;
     if(sentRows.get(id)===stamp)return false;
     sentRows.set(id,stamp);changed=true;
     if(all[m.reply])replies[id]=all[m.reply].id;
     delete m.reply;return true;
    });
    return {...r,messages:[]};
   });
   const json=JSON.stringify({...data,histories:sections});
   if(!force&&!changed&&last===json)return;
   const {files}=validateHistoryCatalog(data,self());
   const ids=[],parts=[];
   for(const [id,size] of files){
    if(sentFiles.has(id))continue;
    const raw=unsaved.get(id)||await get(id);
    if(!raw||raw.byteLength!==size)throw Error('Attachment unavailable');
    ids.push(id);parts.push(raw);
   }
   const alerts=[...recentAlerts].map(([id,{peer,due}])=>({id,peer,delay:due-Date.now()})).filter(x=>x.delay>0);
   const head=utf8.encode(JSON.stringify({meta,ids,data,alerts,replies}));
   const prefix=new Uint8Array(4);
   new DataView(prefix.buffer).setUint32(0,head.length);
   for(const id of ids)sentFiles.add(id);
   last=json;
   return new Blob([prefix,head,...parts]);
  }
  function mergeGroups(data,indices){
   const map=new Map(),byKey=new Map(data.histories.map(r=>[r.k,r]));
   for(const g of data.groups){
    let local=entity(g.gid);
    if(local&&!local.channels)continue;
    if(!local){
     local={id:groups.length,channels:[],gid:g.gid};groups.push(local);S.expanded.add(local.id);
    }
    const newer=!local.version||g.version>local.version;
    const old=new Map(roomList(local).map(r=>[r.cid,keyOf(r)]));
    if(newer){
     for(const r of roomList(local)){r.retired=true;r.people=[];}
     const members=g.members.map(i=>indices[i]);
     Object.assign(local,{members,name:g.name,owner:g.owner,version:g.version,retired:g.retired,
      categories:g.categories||[],audience:g.audience,policy:g.policy,certificate:g.certificate,collapsed:[]});
     local.channels=g.channels.map(remote=>{
      const r=byKey.get(remote),k=old.get(r.cid)||'chan'+nonce();
      const room=rooms[k]??={messages:[],voice:[]};
      Object.assign(room,{kind:r.kind,g:local.id,cid:r.cid,people:[...members],name:r.name,
       category:r.category,retired:r.retired,friendsOpen:r.friendsOpen});
      return k;
     });
    }
    for(const k of local.channels)map.set(g.gid+':'+rooms[k].cid,k);
   }
   for(const r of data.histories){
    if(r.kind!=='group')continue;
    let local=entity(r.gid);
    if(local&&local.kind!=='group')continue;
    if(!local)local=rooms['thread'+nonce()]={kind:'group',gid:r.gid,messages:[],voice:[]};
    if(!local.version||r.version>local.version)Object.assign(local,{name:r.name,owner:r.owner,
     version:r.version,retired:r.retired,people:r.people.map(i=>indices[i]),audience:r.audience,policy:r.policy,certificate:r.certificate});
    map.set(r.gid,keyOf(local));
   }
   return map;
  }
  async function merge(file,live,applyProfile){
   if(dead||!ready||damaged||file.size<4)throw Error('History unavailable');
   const length=new DataView(await file.slice(0,4).arrayBuffer()).getUint32(0);
   if(length>64*1024*1024||length+4>file.size)throw Error('Invalid catalog');
   const {meta,ids,data,alerts,replies}=JSON.parse(await file.slice(4,4+length).text());
   const {files}=validateHistoryCatalog(data,self()),raw=new Map();
   let pos=length+4;
   for(const id of ids){
    const size=files.get(id);
    if(!size||raw.has(id)||pos+size>file.size)throw Error('Invalid attachment');
    raw.set(id,file.slice(pos,pos+size));pos+=size;
   }
   if(pos!==file.size)throw Error('Invalid device record');
   if(dead||!live())return;
   // Resolve missing attachments before exposing any new history in the UI.
   const localFiles=new Set(Object.values(rooms).flatMap(r=>r.messages.map(m=>m.fileId).filter(Boolean)));
   // A cold restore stores bytes under a new, device-local ID. A later
   // status-only delta can still point at the sending device's file ID.
   for(const entry of data.histories)if(entry.kind==='direct'){
    const peer=data.people[entry.dm].id;
    for(const m of entry.messages){
     if(!m.file||raw.has(m.fileId)||localFiles.has(m.fileId))continue;
     const old=source(peer,m.id);
     if(old?.file&&uid(old.user)===data.people[m.user].id&&localFiles.has(old.fileId)&&
        ['size','name','type'].every(key=>old.file[key]===m.file[key]))localFiles.add(m.fileId);
    }
   }
   const additions=new Map();
   for(const [id] of files){
    if(localFiles.has(id))continue;
    if(!raw.has(id))throw Error('Incomplete attachment');
    additions.set(id,new Uint8Array(await raw.get(id).arrayBuffer()));
   }
   if(dead||!live())return;
   await applyProfile(meta);
   if(dead||!live())return;
   const before=snapshot();
   const indices=data.people.map(remember),keys=mergeGroups(data,indices);
   for(const entry of data.histories){
    const k=entry.kind==='direct'?dm(indices[entry.dm]):keys.get(entry.gid||data.groups[entry.g].gid+':'+entry.cid);
    const r=rooms[k];if(!r)continue;
    const known=new Map(r.messages.map((m,i)=>[m.id,i]));
    let appended=false;
    for(const m of entry.messages){
     const old=r.messages[known.get(m.id)],author=indices[m.user];
     if(old){
      if(old.user!==author)continue;
      const quote=known.get(replies?.[entry.k+'/'+m.id]);
      if(quote!==undefined&&quote<known.get(m.id)&&!(old.reply>=0))old.reply=quote;
      if(old.unread&&!m.unread){old.unread=false;mentions.count(k,old,-1);retirePhone(k,old);}
      if(old.user===SELF){
       for(const id of m.delivered)if(old.targets.includes(id))delivered(old,id);
       if(r.kind==='direct')settlePersonal(old,uid(r.dm));
       for(const id of m.read)if(old.targets.includes(id)&&!old.read.includes(id))old.read.push(id);
       if(m.sent)old.sent=true;
      }
      continue;
     }
     if(m.fileId){
      if(!additions.has(m.fileId))continue;
      unsaved.set(m.fileId,additions.get(m.fileId));
     }
     const reply=replies?.[entry.k+'/'+m.id];
     m.user=author;m.reply=reply?known.get(reply):undefined;
     if(m.unread)mentions.count(k,m,1);
     known.set(m.id,r.messages.length);r.messages.push(m);appended=true;
    }
    S.unread[k]=r.messages.filter(m=>m.unread).length;
    if(appended&&r.g==null)promote(k);
   }
   if(snapshot()!==before){
    if(!await commit())throw Error('Could not merge history');
    renderSoon();
   }
   remind(alerts);
  }
  return {snapshot:capture,merge,sent,row,locate,source,queuedFile,restore:restoreRows,
   receipt:()=>backgroundDelivery.history.receipt(),route:()=>backgroundDelivery.history.offered(),
   setRoute:value=>backgroundDelivery.history.setRoute(value),peerMedia:on=>backgroundDelivery.history.peerMedia(on)};
 })();
 const posters=typeof createPosterStore30==='function'?createPosterStore30({
  uid,self,friend,valid,localData,address,lookup,index,owner,writable,
  busy:id=>[...pending.values()].some(q=>q.to===id),
  repaint:()=>renderSoon()
 }):null;
 const roles=typeof createGroupProtocol30==='function'?createGroupProtocol30({
  uid,self,index,valid,friend,clean,nonce,profile,entity,own,address,lookup,roomList,keyOf,manifest,describe:groupDescription,
  sync,commit,renderSoon,wake,resume,validCategories,receive,usable:()=>ready&&!dead&&!damaged&&!meshOnly,
  applyHistory:b=>{
   if(typeof apply(b.author,b,null,true)!=='string')return;
   commit();renderSoon();
  }
 }):null;
 return {init,receive,mark,readFromPhone,readThrough,destroy,localCue,accountHistory,posters,roles,
   deskPreferences:bytes=>localData('desktop-alert-options-v1',bytes),
   pushData:bytes=>localData('private-delivery-v1',bytes),pushedAck,
   // At most sixteen encrypted part slots per profile, outside the catalog,
   // direct account snapshots, backups and the outgoing message queue.
   partialMedia(index,bytes){
    if(!Number.isInteger(index)||index<0||index>=16)throw Error('Invalid media part');
    return localData('partial-media-v1-'+index,bytes);
   },
   receiveQueued(from,tag,b,raw,mirror){
    if(ready&&!dead&&friend(from)&&valid(tag)&&b.a===''&&b.kind==='message'&&
       (b.file?raw instanceof Uint8Array&&asFile(b.file)?.size===raw.length:!raw))
     return accept(from,tag,{...b,quiet:true},raw,false,mirror);
   },
   // Only ciphertext and a route fingerprint are checkpointed beside the
   // outbox record. No cleartext relay credentials or second queue.
   checkpoint(q,relay){
    if(!pushMessage(q)||q.pushAccepted||!saved.has(q.tag))return false;
    q.relay=relay;
    return commit();
   },
   pushed,pushSending,
   stillPending:q=>pending.get(q.tag)===q&&saved.has(q.tag)&&friend(q.to)&&!dead,
   alertMode,setAlertMode,groupAlertMode,setGroupAlertMode,snoozeUntil,snooze,groupMuteUntil,muteGroup,alertsMuted,pinChannel,
   onlineChanged,resume,lost:path=>{rx.delete(path);roles?.lost(path);},checkPending,recipientStates,deliveryReason,queueHealth,schedule,commit,post,react,retry,sync,address,lookup,
   queued:id=>id?[...pending.values()].filter(q=>q.to===id&&q.body.kind==='message').length:0,
   // A group message can have several outstanding copies. Count it once.
   queuedMessages:()=>new Set([...pending.values()].filter(q=>q.body.kind==='message')
    .map(q=>q.body.author+':'+q.body.id)).size,
   waitingGroup:(to,gid)=>{
    for(const q of pending.values())if(q.to===to&&q.body.kind==='group'&&q.body.gid===gid)return true;
    return false;
   },
   needsRepair:()=>damaged&&ready,
   canRestart:()=>!ready||settled()&&!channelFiles.busy(),backup,asFile,channelFiles,voiceTypes,validCategories,
   canManage,writable,nonce,file,fileLimit,images,imageType,photo,objectUrl,forgetUrl,maxMembers,categoryLimit,clean};
})();
const initMessages=()=>chatStore.init(),receiveChat=(uid,body,peerLive,reply)=>chatStore.receive(uid,body,peerLive,reply);
const markRead=()=>chatStore.mark(),destroyMessages=()=>chatStore.destroy(),chatOnline=()=>chatStore.onlineChanged();
const groupRoles30=chatStore.roles;
const syncGroup=g=>chatStore.sync(groups[g]),canManageGroup=g=>!!groups[g]&&!groups[g].retired&&
 (!groups[g].owner||groups[g].owner===people[SELF].uid||!!groupRoles30?.can(groups[g],'channels'));
const chatAddress=k=>chatStore.address(k),chatLookup=a=>chatStore.lookup(a);
