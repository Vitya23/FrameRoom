// Only the contact channel delivers envelopes here. Local person numbers,
// blob URLs, signing credentials and the profile data never travel on it.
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
 const writable=r=>!!r&&ready&&!damaged&&!dead&&!r.retired&&
   (r.kind==='direct'?friend(uid(r.dm)):!!own(r)?.gid&&!own(r).retired&&(owner(r)===self()||friend(owner(r))));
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
 const alertMode=k=>modes.includes(channel(k)?.alertMode)?rooms[k].alertMode:'mentions';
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
 const pending=new Map(),unsaved=new Map(),saved=new Set(),seen=new Set(),rx=new Map(),jobs=new Map();
 // A restored outbox preserves the message and badge, never a live alert.
 const liveMessages=new WeakSet();
 const links=new Set();
 let db,key,ready=false,dead=false,damaged=false,writing=null,dirty=false,timer,reminder,previous='',repaintTimer;
 const utf8=new TextEncoder();
 const path=s=>self()+'/'+s;
 const aad=s=>utf8.encode('FrameRoom/chat/v1/'+path(s));
 function open(){
  return new Promise((ok,no)=>{
   const q=indexedDB.open('frameroom-conversations',1);
   q.onupgradeneeded=()=>q.result.createObjectStore('records');
   q.onerror=()=>no(q.error);q.onsuccess=()=>ok(q.result);
  });
 }
 async function seal(id,bytes){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(id)},key,bytes);
  return [path(id),{iv,data}];
 }
 async function get(id){
  const record=await new Promise((ok,no)=>{
   const q=db.transaction('records').objectStore('records').get(path(id));
   q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);
  });
  if(!record)return null;
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:aad(id)},key,record.data));
 }
 function snapshot(){
  const histories=[];
  for(const [k,r] of Object.entries(rooms)){
   if(r.kind!=='direct'&&!own(r)?.gid)continue;
   const {name,kind,dm,g,owner,gid,cid,version,retired,audience}=r;
   histories.push({k,name,kind,dm,g,owner,gid,cid,version,retired,audience,people:r.people,friendsOpen:r.friendsOpen,category:r.category,
    alertMode:r.alertMode,snoozeUntil:muteTime(r.snoozeUntil)||undefined,pinnedChannel:r.pinnedChannel===true||undefined,
    draft:S.drafts[k],draftMentions:mentions.draft(k),reply:S.replies[k],pin:S.pins.has(k),messages:r.messages.map(m=>{
     const {local,show,...data}=m;return data;
    })});
  }
  return JSON.stringify({version:1,people:people.map((_,i)=>profile(i)),histories,
   groups:groups.map(({id,name,members,channels,owner,gid,version,retired,audience,categories,collapsed,muteUntil})=>
    ({id,name,members,channels,owner,gid,version,retired,audience,categories,collapsed,muteUntil:muteTime(muteUntil)||undefined})),
   recent,active:S.activeThread,seen:[...seen],pending:[...pending.values()]});
 }
 function restore(data){
  if(data.version!==1||data.people[SELF].id!==self())throw Error('Wrong profile');
  const indices=data.people.map(remember),remap=i=>indices[i],renamed=new Map();
  for(const g of data.groups)groups.push({...g,members:(g.members||[]).map(remap)});
  for(const entry of data.histories){
   const {k:old,draft,draftMentions,reply,pin,...r}=entry;
   r.people=r.people.map(remap);r.voice=[];
   if(r.dm!=null){r.dm=remap(r.dm);r.name=people[r.dm].display||people[r.dm].name;}
   const k=r.dm!=null?'dm'+r.dm:old;
   for(const m of r.messages){
    m.user=remap(m.user);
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
 // An acknowledgement must follow the IndexedDB commit, including any
 // queued copies for other group members and the encrypted attachment.
 async function commit(){
  if(dead||!ready)return false;
  dirty=true;
  clearTimeout(timer);timer=null;
  if(writing)return writing;
  writing=(async()=>{
   try{
    while(dirty){
     dirty=false;
     const tags=[...pending.keys()],parts=[...unsaved];
     const batch=[await seal('catalog',utf8.encode(snapshot()))];
     for(const [id,data] of parts)batch.push(await seal(id,data));
     await new Promise((ok,no)=>{
      const tx=db.transaction('records','readwrite');
      tx.oncomplete=ok;tx.onabort=()=>no(tx.error);
      const table=tx.objectStore('records');
      for(const [id,data] of batch)table.put(data,id);
     });
     for(const [id] of parts)unsaved.delete(id);
     for(const tag of tags)if(pending.has(tag))saved.add(tag);
    }
    damaged=false;wake();return true;
   }catch{
    if(!dead&&!damaged)toast('История не сохранена. Проверьте свободное место и повторите попытку.');
    damaged=true;return false;
   }finally{writing=null;}
  })();
  return writing;
 }
 function schedule(){
  if(!ready||dead)return;
  clearTimeout(timer);timer=setTimeout(commit,180);
 }
 function renderSoon(bottom=false){
  if(dead)return;
  if(bottom){clearTimeout(repaintTimer);repaintTimer=null;render({bottom:true});}
  else if(!repaintTimer)repaintTimer=setTimeout(()=>{repaintTimer=null;if(!dead)render();},90);
 }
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
 const hydrating=new WeakSet();
 function photo(m){
  if(!images.includes(m.file?.type)||m.local||hydrating.has(m))return;
  hydrating.add(m);
  file(m).then(blob=>{
   if(dead)return;
   m.local=objectUrl(blob);renderSoon();
  }).catch(()=>{hydrating.delete(m);});
 }
 function destroy(){
  if(dead)return;
  const flush=ready?commit():Promise.resolve();
  dead=true;ready=false;
  clearTimeout(reminder);clearTimeout(timer);clearTimeout(repaintTimer);
  stopAudio();resetRecording();
  for(const u of links)URL.revokeObjectURL(u);
  links.clear();rx.clear();jobs.clear();
  return flush.finally(()=>{db?.close();key=null;unsaved.clear();});
 }

 function enqueue(to,body,fileId=''){
  if(!friend(to))return;
  const tag=nonce(),q={tag,to,body,fileId};
  if(body.kind==='message'&&!body.quiet&&reachable(index(to)))liveMessages.add(q);
  pending.set(tag,q);
 }
 function remove(tag){
  const q=pending.get(tag);
  if(q&&jobs.get(q.to)?.tag===tag)jobs.delete(q.to);
  saved.delete(tag);pending.delete(tag);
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
  if(!g||!ready||dead||g.retired||g.owner&&g.owner!==self())return false;
  const categories=g.categories||[];
  if(g.channels&&(!g.channels.length||!validCategories(categories)||new Set(g.channels).size!==g.channels.length||
     g.channels.some(k=>rooms[k]?.g!==g.id||rooms[k].retired||rooms[k].category&&!categories.some(c=>c.id===rooms[k].category))))return false;
  const ids=[...new Set((g.channels?g.members:g.people)||[])].filter(i=>i!==SELF);
  if(ids.length>=maxMembers||ids.some(i=>!friend(uid(i)))||(g.channels?.length||0)>64){
   toast('До 32 участников из друзей и 64 каналов в группе.');return false;
  }
  g.owner=self();g.gid??=self()+':'+nonce();g.version=(g.version||0)+1;
  if(g.channels)g.members=ids;
  for(const r of roomList(g)){
   r.people=[...ids];
   if(g.channels)r.cid??=nonce();
  }
  const audience=ids.map(uid),removed=(g.audience||[]).filter(id=>!audience.includes(id));
  g.audience=audience;
  // Copy each field: pending manifests must not change when the owner
  // renames a category. Collapsed categories are private to this profile.
  const manifest={kind:'group',gid:g.gid,name:clean(g.name,48),version:g.version,
    categories:g.channels&&categories.length?categories.map(({id,name})=>({id,name})):undefined,
    members:[SELF,...ids].map(profile),channels:g.channels?.map(k=>({id:rooms[k].cid,kind:rooms[k].kind,name:clean(rooms[k].name,48),
      category:rooms[k].category?categories.findIndex(c=>c.id===rooms[k].category):undefined,
      friendsOpen:rooms[k].kind==='voice'&&rooms[k].friendsOpen===true||undefined}))};
  for(const id of removed){
   for(const q of pending.values())if(q.to===id&&(q.body.gid===g.gid||q.body.a?.startsWith(g.gid)))remove(q.tag);
   enqueue(id,{kind:'retire',gid:g.gid,version:g.version});
  }
  for(const id of audience)enqueue(id,manifest);
  commit();return true;
 }
 function manifest(from,b){
  if(typeof b.gid!=='string'||!b.gid.startsWith(from+':')||!valid(b.gid.slice(33))||
     !Number.isSafeInteger(b.version)||b.version<1)return false;
  let g=entity(b.gid);
  if(g&&(g.owner!==from||g.version>=b.version))return !!g&&g.owner===from;
  if(b.kind==='retire'){
   if(!g)return true;
   g.retired=true;g.version=b.version;
   for(const r of roomList(g)){r.retired=true;r.people=[];}
   if(g.channels)g.members=[];
   for(const q of pending.values())if(q.body.a?.startsWith(g.gid))remove(q.tag);
   return true;
  }
  const name=clean(b.name,48),list=b.members,channels=b.channels;
  if(!name||!Array.isArray(list)||list.length<2||list.length>maxMembers||list[0]?.id!==from||
     !list.some(p=>p?.id===self())||list.some(p=>!valid(p?.id))||new Set(list.map(p=>p.id)).size!==list.length)return false;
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
  Object.assign(g,{name,owner:from,gid:b.gid,version:b.version,retired:false});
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
  return true;
 }
 function onlineChanged(){
  if(!ready||dead)return;
  let changed=false;
  for(const q of pending.values()){
   if(!friend(q.to)){remove(q.tag);changed=true;}
   else if(!reachable(index(q.to)))liveMessages.delete(q);
  }
  for(const g of [...groups,...Object.values(rooms).filter(r=>r.kind==='group')]){
   if(!g.gid||g.owner!==self())continue;
   const k=g.channels?'members':'people',ids=g[k].filter(i=>friend(uid(i)));
   if(ids.length!==g[k].length){g[k]=ids;sync(g);}
  }
  for(const r of Object.values(rooms))if(r.dm!=null)r.name=people[r.dm].display||people[r.dm].name;
  for(const id of jobs.keys())if(!friend(id)||!reachable(index(id)))jobs.delete(id);
  if(changed)schedule();
  wake();
 }
 function resolve(from,b){
  if(b.a===''){
   if(b.author!==from)return null;
   const k=dm(index(from));return {k,r:rooms[k]};
  }
  const k=lookup(b.a),r=rooms[k];
  if(!r||!r.people.some(i=>uid(i)===from)||!r.people.some(i=>uid(i)===b.author))return null;
  if(owner(r)===self()?b.author!==from:from!==owner(r))return null;
  return {k,r};
 }
 // Group messages have a fixed list of recipients. Relaying an old queued
 // message must never expand it to newly joined members.
 function route(r,b,fileId=''){
  if(r.kind==='direct')enqueue(uid(r.dm),b,fileId);
  else if(owner(r)!==self())enqueue(owner(r),b,fileId);
  else for(const id of b.targets)if(id!==self()&&id!==b.author&&members(r).includes(id))enqueue(id,b,fileId);
 }
 const time=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
 function append(r,b,raw,fileId){
  const m={id:b.id,user:index(b.author),text:b.text,time:time(b.at),at:b.at,reactions:{},unread:b.author!==self(),
    targets:b.targets,delivered:[],read:[],reply:b.reply?r.messages.findIndex(v=>v.id===b.reply):undefined};
  if(b.mentions)m.mentions=b.mentions;
  if(raw){
   m.file=b.file;m.fileId=fileId;
   if(b.voice){m.voice=b.voice;m.levels=b.levels;}
   if(b.transcript)m.transcript=b.transcript;
   unsaved.set(fileId,raw);
  }
  r.messages.push(m);
  const k=keyOf(r);
  if(m.unread){S.unread[k]=(S.unread[k]||0)+1;mentions.count(k,m,1);}
  if(r.g==null)promote(k);
  return m;
 }
 function receipt(r,m,level){
  const target=uid(m.user);
  if(target===self()||!writable(r)||!members(r).includes(target))return;
  route(r,{kind:'receipt',a:address(keyOf(r)),id:m.id,author:self(),targets:[target],level});
 }
 function changeReaction(m,by,emoji,on){
  const r=m.reactions[emoji]??={people:[]};
  r.people=r.people.filter(id=>id!==by);
  if(on)r.people.push(by);
  r.count=r.people.length;r.mine=r.people.includes(self());
 }
 function react(k,i,emoji){
  const r=rooms[k],m=r?.messages[i];
  if(!m||!writable(r)||!symbols.includes(emoji))return;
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
 function apply(from,b,raw){
  if(b?.kind==='group'||b?.kind==='retire')return manifest(from,b);
  if(!valid(b?.id)||!valid(b.author)||!Array.isArray(b.targets)||b.targets.length>=maxMembers||
     b.targets.some(id=>!valid(id)||id===b.author)||new Set(b.targets).size!==b.targets.length)return false;
  const target=resolve(from,b);if(!target)return false;
  const {r,k}=target;
  const m=r.messages.find(v=>v.id===b.id);
  const relay=r.kind!=='direct'&&owner(r)===self();
  if(!b.targets.includes(self())&&!relay)return false;
  if(b.kind==='message'){
   if(!b.targets.includes(self()))return false;
   if(m)return uid(m.user)===b.author;
   const msg={kind:'message',id:b.id,author:b.author,targets:b.targets,a:b.a,text:clean(b.text,3000),
    at:Number.isSafeInteger(b.at)&&b.at>0&&b.at<=Date.now()+60000?b.at:Date.now()};
   if(valid(b.reply))msg.reply=b.reply;
   const fileId=raw?nonce():'';
   if(raw){
    msg.file=asFile(b.file);if(!msg.file||msg.file.size!==raw.length)return false;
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
   if(m.user===SELF){
    if(!m.delivered.includes(b.author))m.delivered.push(b.author);
    if(b.level==='read'&&!m.read.includes(b.author))m.read.push(b.author);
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
  const b={kind:'message',id:nonce(),a:address(k),at:Date.now(),author:self(),text:clean(text,3000),
    targets:r.people.map(uid),reply:r.messages[S.replies[k]]?.id};
  if(!details.voice)mentions.attach(r,b,mentions.outgoing(k,text));
  let raw,fileId='';
  if(attachment){
   b.file=asFile(attachment);
   if(!b.file){toast('Выберите непустой файл до 8 МБ.');return false;}
   fileId=nonce();raw=new Uint8Array(await attachment.arrayBuffer());
   if(!writable(r)||S.room!==k||b.targets.join()!==r.people.map(uid).join())return false;
   if(details.voice){b.voice=details.voice;b.transcript=clean(details.transcript,3000);b.levels=details.levels;}
  }else if(!b.text)return false;
  const msg=append(r,b,raw,fileId);
  route(r,b,fileId);
  if(!(await commit())){
   // Keep the draft and make retry possible after a storage error.
   for(const q of pending.values())if(q.body.id===msg.id)remove(q.tag);
   const at=r.messages.indexOf(msg);if(at>=0)r.messages.splice(at,1);
   unsaved.delete(fileId);return false;
  }
  return true;
 }
 // One in-flight record per peer preserves ordering on reconnect and
 // limits buffering. Chunks stay well below the contact channel's ceiling.
 function wake(delay=0){
  if(dead||!ready||damaged||!pending.size)return;
  if(reminder&&delay)return;
  clearTimeout(reminder);reminder=setTimeout(pump,delay);
 }
 function pump(){
  reminder=null;
  if(!ready||dead||damaged)return;
  const busy=new Set();
  for(const q of pending.values()){
   if(busy.has(q.to))continue;
   busy.add(q.to);
   if(!friend(q.to)||!reachable(index(q.to))||!saved.has(q.tag))continue;
   const j=jobs.get(q.to);
   if(j?.busy||j?.due>Date.now())continue;
   const job=j||{tag:q.tag,offset:-1,attempts:0};
   jobs.set(q.to,job);job.busy=true;
   sendChunk(q,job).catch(()=>{job.due=Date.now()+4000;}).finally(()=>{job.busy=false;});
  }
  if(pending.size&&jobs.size){
   const next=[...jobs.values()].map(j=>j.busy?15:j.due-Date.now());
   wake(Math.max(15,Math.min(3000,...next)));
  }
 }
 function emit(id,body){
  if(dead||!friend(id))return false;
  try{return api.send(id,body)===true;}catch{return false;}
 }
 async function sendChunk(q,j){
  const {to,tag,body}=q;
  if(j.offset<0){
   if(q.fileId&&!j.bytes)j.bytes=await get(q.fileId);
   if(dead||jobs.get(to)!==j||!pending.has(tag))return;
   const packet=body.kind==='message'&&!liveMessages.has(q)?{...body,quiet:true}:body;
   if(!emit(to,{op:'begin',tag,body:packet})){j.due=Date.now()+240;return;}
   liveMessages.delete(q);
   j.offset=0;
  }
  if(j.bytes){
   const end=Math.min(j.bytes.length,j.offset+chunk);
   const data=btoa(String.fromCharCode(...j.bytes.subarray(j.offset,end)));
   if(!emit(to,{op:'part',tag,offset:j.offset,data})){j.due=Date.now()+120;return;}
   j.offset=end;
   if(end<j.bytes.length){j.due=Date.now()+12;return;}
  }
  if(body.kind==='message'&&body.author===self()){
   const k=body.a?lookup(body.a):'dm'+index(to);
   const m=rooms[k]?.messages.find(v=>v.id===body.id);
   if(m&&(!m.sent||j.attempts===1)){m.sent=true;m.delayed=j.attempts>0;schedule();renderSoon();}
  }
  j.offset=-1;j.bytes=null;
  j.due=Date.now()+Math.min(60000,4500*2**Math.min(j.attempts++,4));
 }
 function notify(k,m){
  if(m.user===SELF||people[SELF]?.presence==='dnd')return;
  const mention=mentions.mine(m),id=uid(m.user)+m.id;
  if(rooms[k]?.g==null){
   if(mention)soundMention(id);
   return;
  }
  const mode=alertMode(k);
  if(!channel(k)||alertsMuted(k)||!mention&&mode!=='all')return;
  // mark() may already have read this message during a foreground render.
  if(!m.unread)return;
  if(document.hidden||!document.hasFocus())api.notifyChannel?.(k);
  if(mention)soundMention(id,k);else soundChannelMessage(id,k);
 }
 const pendingAcks=new Set();
 async function accept(from,tag,body,raw){
  const token=from+':'+tag;
  if(pendingAcks.has(token))return;
  pendingAcks.add(token);
  try{
   if(!seen.has(token)){
    const result=apply(from,body,raw);
    if(!result){
     // Invalid or obsolete envelopes cannot block later valid messages.
     emit(from,{op:'reject',tag});return;
    }
    seen.add(token);if(seen.size>4096)seen.delete(seen.values().next().value);
    // Only a newly appended, addressed message can notify. An ACK retry
    // with a new tag, receipts, history restoration and relays cannot.
    const incoming=typeof result==='string'&&fresh(body)?rooms[result].messages.at(-1):null;
    const tail=$('.history'),bottom=result===S.room&&(!tail||tail.scrollHeight-tail.scrollTop-tail.clientHeight<90);
    renderSoon(bottom);
    if(!await commit())return;
    if(incoming&&!dead&&!signal.aborted){
     // Never let platform notifications or a missing audio device block the ACK.
     try{notify(result,incoming);}catch{}
    }
   }else if(damaged&&!await commit())return;
   emit(from,{op:'ack',tag});
  }finally{pendingAcks.delete(token);}
 }
 function receive(from,b){
  if(!ready||dead||!friend(from)||!valid(b?.tag))return;
  const {op,tag,body}=b;
  if(op==='ack'||op==='reject'){
   const q=pending.get(tag);
   if(q?.to!==from||jobs.get(from)?.tag!==tag)return;
   remove(tag);
   if(op==='ack'&&q.body.kind==='group')renderSoon();
   if(op==='reject'&&q.body.kind==='message'&&q.body.author===self()){
    const k=q.body.a?lookup(q.body.a):'dm'+index(from);
    const m=rooms[k]?.messages.find(v=>v.id===q.body.id);
    if(m){m.failed=true;renderSoon();}
   }
   schedule();wake();return;
  }
  if(op==='begin'){
   rx.delete(from);
   if(!body||typeof body!=='object')return;
   if(!body.file||seen.has(from+':'+tag))return accept(from,tag,body);
   if(body.kind!=='message'||!valid(body.id)||!asFile(body.file)||!resolve(from,body)){
    emit(from,{op:'reject',tag});return;
   }
   for(const [id,j] of rx)if(Date.now()-j.at>60000)rx.delete(id);
   if([...rx.values()].reduce((s,j)=>s+j.bytes.length,body.file.size)>4*fileLimit)return;
   rx.set(from,{tag,body,bytes:new Uint8Array(body.file.size),at:Date.now(),offset:0});
  }else if(op==='part'){
   const j=rx.get(from);
   if(!j||j.tag!==tag||b.offset!==j.offset||typeof b.data!=='string'||b.data.length>11000)return;
   let data;try{data=atob(b.data);}catch{return;}
   if(data.length!==Math.min(chunk,j.bytes.length-j.offset))return;
   for(let i=0;i<data.length;i++)j.bytes[j.offset++]=data.charCodeAt(i);
   j.at=Date.now();
   if(j.offset===j.bytes.length){rx.delete(from);return accept(from,tag,j.body,j.bytes);}
  }
 }
 function mark(){
  if(dead||!ready)return;
  // Joining a call, changing pages or losing access can remove the
  // composer without a click on its cancel button. Never record invisibly.
  if(S.writing&&(!$('.record-length')||recording?.key!==S.room||!writable(rooms[S.room])))resetRecording();
  if(S.activeThread!==previous){previous=S.activeThread;schedule();}
  const k=S.room,r=rooms[k],node=$('.history');
  if(!r||!node||document.hidden||!document.hasFocus()||!node.getClientRects().length||dialog.open)return;
  if(!node.dataset.receipts){
   node.dataset.receipts='1';node.addEventListener('scroll',()=>{if(node=== $('.history'))mark();},{passive:true});
  }
  if(!r.messages.length)return;
  const rect=node.getBoundingClientRect();
  let changed=false;
  for(let i=0;i<r.messages.length;i++){
   const m=r.messages[i];if(!m.unread)continue;
   const box=$('#m-'+i)?.getBoundingClientRect();
   if(!box||box.bottom<=rect.top||box.top>=rect.bottom)continue;
   m.unread=false;mentions.count(k,m,-1);receipt(r,m,'read');changed=true;
  }
  if(changed){
   S.unread[k]=r.messages.filter(m=>m.unread).length;
   if(!S.unread[k]&&r.g!=null)api.clearChannelNotice?.(k);
   commit();renderSoon();
  }
 }
 function retry(k,i){
  const r=rooms[k],m=r?.messages[i];if(!m)return;
  if(!writable(r))return toast('Ожидаем доступ к переписке.');
  const targets=m.targets.filter(id=>!m.delivered.includes(id)&&members(r).includes(id));
  if(!targets.length)return;
  if(!pending.size||![...pending.values()].some(q=>q.body.id===m.id)){
   route(r,{kind:'message',a:address(k),id:m.id,at:m.at,text:m.text,author:self(),targets:m.targets,
    file:m.file,voice:m.voice,levels:m.levels,transcript:m.transcript,reply:r.messages[m.reply]?.id,
    mentions:m.mentions,quiet:true},m.fileId);
  }
  for(const q of pending.values())if(q.body.id===m.id)jobs.delete(q.to);
  m.failed=m.delayed=false;commit();render();
 }
 return {init,receive,mark,destroy,alertMode,setAlertMode,snoozeUntil,snooze,groupMuteUntil,muteGroup,alertsMuted,pinChannel,
   onlineChanged,schedule,commit,post,react,retry,sync,address,lookup,
   waitingGroup:(to,gid)=>{
    for(const q of pending.values())if(q.to===to&&q.body.kind==='group'&&q.body.gid===gid)return true;
    return false;
   },
   needsRepair:()=>damaged&&ready,
   canRestart:()=>!ready||!damaged&&!dirty&&!timer&&!writing&&!unsaved.size&&
    ![...rx.values()].some(j=>Date.now()-j.at<=60000),
   canManage,writable,nonce,file,fileLimit,images,photo,objectUrl,forgetUrl,maxMembers,categoryLimit,clean};
})();
const initMessages=()=>chatStore.init(),receiveChat=(uid,body)=>chatStore.receive(uid,body);
const markRead=()=>chatStore.mark(),destroyMessages=()=>chatStore.destroy(),chatOnline=()=>chatStore.onlineChanged();
const syncGroup=g=>chatStore.sync(groups[g]),canManageGroup=g=>!!groups[g]&&!groups[g].retired&&(!groups[g].owner||groups[g].owner===people[SELF].uid);
const chatAddress=k=>chatStore.address(k),chatLookup=a=>chatStore.lookup(a);
