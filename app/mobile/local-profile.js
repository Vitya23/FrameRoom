// Standalone Android account. Store the conversation and outbox in the same
// authenticated book. The UI and transport never receive the storage key.
(()=>{
 'use strict';
 if(!window.MeshAndroid||!/\bFrameRoomCompanion\/1\b/.test(navigator.userAgent))return;
 const {profile,saveProfile,clean,valid,archives,credential,random}=window.createFrameProfiles();
 const validFace=face=>Number.isInteger(face)&&face>=0&&face<=15;
 const messageText=s=>typeof s==='string'?s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim():'';
 const check=(ok,msg='Не удалось открыть контакт.')=>{if(!ok)throw Error(msg);};
 const storageError='Не удалось сохранить данные на телефоне. Проверьте свободное место.';
 const watchers=new Set();
 let data=null,queue=Promise.resolve(),peer='',activeId='',link=null,state={},presence='offline',error='';
 let generation=0,retry=0,sending='';
 const integrated=window.frameRoomFriends===true;
 const friend=(id,b=data?.book)=>valid(id)&&b?.contacts[id]?.state==='friend'&&(integrated||b.contacts[id].mesh);
 function relayOnly(){
  try{return localStorage.getItem('frameroom.mesh.relayOnly')==='yes';}catch{return true;}
 }
 function setRelayOnly(on){
  if(!window.frameRoomHybrid||state.call&&state.call!=='idle'||typeof on!=='boolean')return;
  try{localStorage.setItem('frameroom.mesh.relayOnly',on?'yes':'no');}
  catch{error=storageError;publish();return;}
  if(integrated){stopFriends();startFriends();return;}
  disconnect(true);wake();publish();
 }
 const meshProfiles=(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true);
 // Return a fresh, narrow copy. Neither contact cards nor the observed UI state
 // may expose route hints or credentials from the sealed profile.
 function resumeEntry(value){
  if(typeof value?.secret!=='string'||!/^[0-9a-f]{64}$/.test(value.secret)||
     typeof value.list!=='string'||value.list.length>260||!Number.isSafeInteger(value.at)||value.at<=0)return null;
  return {secret:value.secret,list:value.list,at:value.at};
 }
 function saved(id){
  return meshProfiles&&friend(id)&&id!==data.identity.id&&data.book.contacts[id].mesh===true&&
   resumeEntry(data.book.contacts[id].meshResume);
 }
 const hasResume=id=>integrated?!!paths?.known(id):!!saved(id);
 function recoveryList(confirmed=''){
  if(!data||!meshProfiles)return [];
  const entries=[];
  for(const id of Object.keys(data.book.contacts)){
   const entry=saved(id);
   if(entry)entries.push({id,...entry});
  }
  // Keep the newly confirmed grant verifiable before the first onState,
  // even when five other contacts have more recent device clocks.
  const rank=id=>id===confirmed?3:id===peer?2:id===activeId?1:0;
  return entries.sort((a,b)=>rank(b.id)-rank(a.id)||b.at-a.at).slice(0,5);
 }
 const thread=(b,id)=>b.directHistory[id]||[];
 const queued=(id=activeId)=>data?.book.mobileOutbox.filter(q=>q.to===id&&q.body.kind==='message').length||0;
 const online=()=>link&&friend(activeId)&&state.phase==='online';
 function serial(job){
  const task=queue.then(job);
  queue=task.catch(()=>{});
  return task;
 }
 function card(){
  if(!data)return null;
  const {identity,book}=data;
  const contacts=Object.keys(book.contacts).filter(id=>friend(id)).map(id=>{
   const {name,face,at}=book.contacts[id],log=thread(book,id),last=log[log.length-1];
   return {id,name,face,last:last?.text||'',at:last?.at||at||0,unread:log.filter(m=>m.unread).length,
    presence:integrated?paths?.presence(id)??network?.links.get(id)?.presence??'offline':id===activeId&&online()?presence:'offline'};
  }).sort((a,b)=>b.at-a.at);
  return {id:identity.id,name:book.name,face:book.face,contacts};
 }
 function snapshot(){
  const {contacts=[],...account}=card()||{};
  const requests=integrated&&data?Object.entries(data.book.contacts).filter(([,r])=>['incoming','sent'].includes(r.state))
   .map(([id,r])=>({id,state:r.state,name:r.name||'Профиль '+id.slice(-8),face:r.face||0})):[];
  return {requests,searching:!!(link&&state.automatic&&!activeId),me:data?account:null,friends:contacts,peer,activeId,loading:false,
   messages:peer?thread(data.book,peer).map(m=>({...m})):[],
   apkSupported:!!state.apkSupported,apkStatus:state.apkStatus||'',apkProgress:state.apkProgress||0,
   phase:state.phase||'offline',route:state.route||'',notice:state.notice||'',error:error||state.error||'',
   call:state.call||'idle',callSince:state.callSince||0,muted:!!state.muted,remoteMuted:!!state.remoteMuted};
 }
 function publish(){for(const fn of watchers)fn(snapshot());}
 async function init(next){
  if(next){
   const {book}=next;
   book.directHistory??={};book.mobileOutbox??=[];
   for(const [id,contact] of Object.entries(book.contacts)){
    if(contact?.meshResume!==undefined&&(!friend(id,book)||id===next.identity.id||!integrated&&contact.mesh!==true||!resumeEntry(contact.meshResume)))
     delete contact.meshResume;
   }
   // Preserve verified cards from Connect Preview without granting a session.
   if(Array.isArray(book.meshContacts)){
    for(const c of book.meshContacts){
     if(valid(c.id)&&!book.contacts[c.id]&&c.id!==next.identity.id){
      book.contacts[c.id]={mesh:true,state:'friend',name:clean(c.name,24),face:validFace(c.face)?c.face:0,at:c.at};
     }
    }
    delete book.meshContacts;
    await saveProfile(next.identity,JSON.stringify(book));
   }
  }
  data=next;
  if(!integrated)wake();
  publish();
  return card();
 }
 // Mutations run on the same serial queue. Publish only after IndexedDB has
 // committed, so a failed write neither loses the old book nor produces an ACK.
 async function commit(change){
  check(data);
  const book=JSON.parse(JSON.stringify(data.book));
  if(change(book)===false)return;
  try{await saveProfile(data.identity,JSON.stringify(book));}
  catch{throw Error(storageError);}
  data.book=book;if(network)network.book=book;
  if(peer&&!friend(peer))peer='';
  error='';publish();
 }
 function change(name,face,creating){
  return serial(async()=>{
   name=clean(name,24);check(name&&validFace(face),'Проверьте имя и аватар.');
   if(creating)return init(await profile(name,face,undefined,true));
   await commit(b=>{b.name=name;b.face=face;});
   if(network)for(const id of network.links.keys())network.cb.ready(id);
   return card();
  });
 }

 // One in-flight Lumo envelope. Its tag, message ID and recipient survive
 // process restarts. Reconnect sends only the newly authenticated peer's queue.
 function stopRetry(){clearTimeout(retry);sending='';}
 function post(to,body){
  if(integrated){
   if(!friend(to))return false;
   if(paths?.online(to))return paths.current(to).send({op:'chat',body});
   if(!paths?.known(to)&&paths?.mode==='auto')return !!network?.send(to,{op:'chat',body});
   return false;
  }
  return !!(online()&&activeId===to&&link.send({op:'chat',body}));
 }
 function pump(){
  if(sending||!data||!integrated&&!online())return;
  const q=data.book.mobileOutbox.find(q=>integrated?friend(q.to)&&(paths?.online(q.to)||
    paths?.mode==='auto'&&!paths.known(q.to)&&network?.links.has(q.to)):q.to===activeId);
  if(!q)return;
  sending=q.tag;
  const body={...q.body,a:'',author:data.identity.id,targets:[q.to]};
  if(body.kind==='message'&&Date.now()-body.at>60000)body.quiet=true;
  retry=setTimeout(()=>{sending='';pump();},5000);
  post(q.to,{op:'begin',tag:q.tag,body});
 }
 function enqueue(b,to,body){b.mobileOutbox.push({tag:random(16),to,body});}
 function receipt(b,to,id,level){
  const prior=b.mobileOutbox.find(q=>q.to===to&&q.body.kind==='receipt'&&q.body.id===id);
  if(prior&&(prior.body.level==='read'||prior.body.level===level))return;
  if(prior&&prior.tag!==sending)b.mobileOutbox.splice(b.mobileOutbox.indexOf(prior),1);
  enqueue(b,to,{kind:'receipt',id,level});
 }
 function send(to,value){
  return serial(async()=>{
   const text=messageText(value);
   check(friend(to));
   check(text&&text.length<=3000,'Введите сообщение до 3000 символов.');
   check(queued(to)<64,'В очереди 64 сообщения. Дождитесь отправки и повторите попытку.');
   await commit(b=>{
    const id=random(16),at=Date.now();
    (b.directHistory[to]??=[]).push({id,at,text,mine:true,status:'pending'});
    enqueue(b,to,{kind:'message',id,at,text});
   });
   pump();
  });
 }
 function readMessage(from,id){
  return serial(async()=>{
   if(!friend(from)||!valid(id)||peer!==from||document.hidden)return;
   await commit(b=>{
    const m=thread(b,from).find(m=>m.id===id);
    if(!m||m.mine||!m.unread)return false;
    m.unread=false;
    receipt(b,from,id,'read');
   });
   pump();
  });
 }

 async function chat(from,frame){
  if(!valid(frame?.tag))return;
  const {tag,op,body}=frame;
  if(op==='ack'||op==='reject'){
   if(tag!==sending)return;
   await commit(b=>{
    const index=b.mobileOutbox.findIndex(q=>q.to===from&&q.tag===tag);
    if(index<0)return false;
    const [q]=b.mobileOutbox.splice(index,1);
    if(q.body.kind!=='message')return;
    const m=thread(b,from).find(m=>m.mine&&m.id===q.body.id);
    if(m?.status==='pending')m.status=op==='reject'?'failed':'sent';
   });
   if(tag===sending)stopRetry();
   pump();return;
  }
  if(op!=='begin')return;
  const reply=op=>post(from,{op,tag});
  if(!valid(body?.id)||body.a!==''||body.file!=null||body.author!==from||
     !Array.isArray(body.targets)||body.targets.length!==1||body.targets[0]!==data.identity.id){
   reply('reject');return;
  }
  const {id,kind,level}=body;
  const prior=thread(data.book,from).find(m=>m.id===id);
  if(kind==='message'){
   const text=messageText(body.text);
   if(!text||text.length>3000||prior&&(prior.mine||prior.text!==text)){
    reply('reject');return;
   }
   if(!prior){
    const at=Number.isSafeInteger(body.at)&&body.at>0&&body.at<=Date.now()+60000?body.at:Date.now();
    await commit(b=>{
     (b.directHistory[from]??=[]).push({id,text,at,mine:false,unread:true});
     receipt(b,from,id,'delivered');
    });
   }
  }else if(kind==='receipt'&&(level==='read'||level==='delivered')){
   // A receipt can race an ACK or be replayed after a reconnect. It must
   // never downgrade the state of an outgoing message or affect another peer.
   if(prior?.mine&&prior.status!==level&&prior.status!=='read'){
    await commit(b=>{thread(b,from).find(m=>m.id===id).status=level;});
   }
  }else{reply('reject');return;}
  reply('ack');
  pump();
 }

 // A phone account uses the same signed friend requests as the desktop.
 // The linked desktop identity stays in its separate companion store.
 let paths=null,network=null;
 function syncFriends(){
  if(!integrated)return;
  const id=paths?.inCall()||peer;
  link=id?paths?.current(id):null;
  activeId=link?id:'';
  state=link?.state()||{};
  publish();pump();
 }
 function stopFriends(){
  const old=network;
  generation++;network=null;paths=null;
  old?.close();stopRetry();link=null;state={};activeId='';
 }
 function startFriends(){
  if(!integrated||!data||network)return;
  const {identity}=data,current=++generation;
  const live=()=>generation===current&&data?.identity===identity;
  const report=message=>{if(live()){error=message;publish();}};
  const send=(id,m)=>live()&&network?.send(id,m);
  const greet=id=>{
   if(!live())return;
   const b=data.book,r=b.contacts[id];
   if(!r)return;
   if(r.state==='sent'){
    r.requestAt=Date.now();
    send(id,{op:'request',ticket:r.ticket,name:b.name,face:b.face});
   }else if(r.state==='friend'){
    send(id,{op:'friend',name:b.name,face:b.face,ticket:r.ticket,presence:'online'});
    paths.hello(id);
   }else if(r.state==='declined')send(id,{op:'reject',ticket:r.ticket});
  };
  const receive=(id,m)=>serial(async()=>{
   if(!live()||!valid(id)||id===identity.id||!m)return;
   const r=data.book.contacts[id];
   if(r?.state==='blocked')return;
   const name=clean(m.name,24),face=validFace(m.face)?m.face:0;
   if(m.op==='request'&&name&&valid(m.ticket)){
    if(r?.state==='declined'&&r.ticket===m.ticket)return greet(id);
    if(r?.state==='incoming'&&r.ticket===m.ticket)return;
    const mutual=r?.state==='sent'||friend(id);
    if(!r&&Object.keys(data.book.contacts).length>=64)return;
    if(!friend(id))await commit(b=>{b.contacts[id]={state:mutual?'friend':'incoming',ticket:m.ticket,name,face,at:Date.now()};});
    if(mutual){
     send(id,{op:'accept',name:data.book.name,face:data.book.face,ticket:m.ticket});
     greet(id);
    }
    return;
   }
   if(!r)return;
   if((m.op==='reject'&&r.state==='sent'||m.op==='cancel'&&r.state==='incoming')&&m.ticket===r.ticket){
    await commit(b=>{delete b.contacts[id];});return;
   }
   if(r.state==='sent'&&['accept','friend'].includes(m.op)&&name&&m.ticket===r.ticket){
    await commit(b=>{Object.assign(b.contacts[id],{state:'friend',name,face,at:Date.now()});});
    greet(id);
   }
   if(!friend(id))return;
   if(m.op==='friend'||m.op==='presence'){
    const l=network?.links.get(id);
    if(l)l.presence=['online','away','dnd'].includes(m.presence)?m.presence:'offline';
    if(name&&m.op==='friend'&&(name!==r.name||face!==r.face))await commit(b=>{Object.assign(b.contacts[id],{name,face});});
    syncFriends();
   }else if(m.op==='remove')await remove(id);
   else if(m.op==='chat')await chat(id,m.body);
  }).catch(()=>report(storageError));
  paths=FrameFriendPaths.create({
   identity,platform:'android',privacy:relayOnly(),book:()=>data.book,signal:send,
   save:(id,entry,handset)=>serial(async()=>{
    check(live()&&friend(id));
    await commit(b=>{b.contacts[id].meshResume=entry;b.contacts[id].handset=handset;});
   }),
   change:()=>{if(live())syncFriends();},canCall:()=>live()&&!document.hidden,
   packet:receive,error:report
  });
  network=new FrameFriendNetwork(credential(identity),data.book,{
   paths,relay:paths.mode==='turn',ready:greet,presence:greet,receive,
   status:()=>{if(live())publish();},gone:()=>{if(live())syncFriends();},
   alert:()=>report('Не удалось проверить профиль.'),
   failed:()=>report('Ретранслятор TURN пока недоступен.')
  });
  paths.start();syncFriends();
 }
 function requestFriend(code){
  return serial(async()=>{
   const id=String(code).toLowerCase().replace(/[\s-]/g,'');
   check(integrated&&data&&network&&valid(id),'Введите 32 символа кода профиля друга.');
   check(id!==data.identity.id,'Это ваш собственный код.');
   const r=data.book.contacts[id];
   check(!friend(id),'Этот человек уже в друзьях.');
   check(r?.state!=='incoming','Вам уже пришла заявка. Нажмите «Принять».');
   check(r||Object.keys(data.book.contacts).length<64,'Список контактов заполнен.');
   if(r?.state!=='sent')await commit(b=>{b.contacts[id]={state:'sent',ticket:random(16),at:Date.now()};});
   if(network.links.has(id))network.cb.ready(id);else network.dial(id,true);
  });
 }
 function decideFriend(id,accept){
  return serial(async()=>{
   const r=data?.book.contacts[id];
   check(integrated&&network&&valid(id)&&['sent','incoming'].includes(r?.state));
   const incoming=r.state==='incoming';
   if(accept){
    check(incoming);
    await commit(b=>{b.contacts[id].state='friend';});
    network.send(id,{op:'accept',ticket:r.ticket,name:data.book.name,face:data.book.face});
    network.cb.ready(id);
    if(!network.links.has(id))network.dial(id,true);
   }else{
    await commit(b=>{if(incoming)b.contacts[id].state='declined';else delete b.contacts[id];});
    network.send(id,{op:incoming?'reject':'cancel',ticket:r.ticket});
   }
  });
 }
 function transportMode(value){
  if(!integrated||paths?.inCall()||!FrameFriendPaths.choose(value,relayOnly()))return false;
  stopFriends();startFriends();return true;
 }

 function close(reason=''){
  stopRetry();generation++;
  link=null;activeId='';state={};presence='offline';error=reason;
  publish();
 }
 function disconnect(keepChat=false){
  if(!keepChat)peer='';
  if(integrated){stopFriends();publish();return;}
  if(link)link.close();else close();
 }
 async function remove(id){
  // Keep history but discard the send queue. A later invitation must not
  // release old unsent drafts after friendship was withdrawn.
  // Stop using the grant immediately, including while the write is pending.
  delete data.book.contacts[id].meshResume;
  if(integrated){paths?.forget(id);stopRetry();}else link.close();
  await commit(b=>{
   b.contacts[id].state='removed';
   b.mobileOutbox=b.mobileOutbox.filter(q=>q.to!==id);
   for(const m of thread(b,id))if(m.status==='pending')m.status='failed';
  });
 }
 function wake(id=''){
  if(integrated){if(id)paths?.ensure(id);syncFriends();return !!paths;}
  if(!meshProfiles||!data||!window.FrameConnect||id&&!hasResume(id)||activeId&&activeId!==id)return false;
  if(!link){
   if(!id&&!recoveryList().length)return false;
   // A missing native transport must not prevent opening the local profile.
   try{startLink('',true);}catch{state={};return false;}
  }
  if(!state.automatic)return false;
  if(id&&state.phase!=='online')link.wake?.(id);
  return true;
 }
 async function connect(expectedId=''){
  if(integrated)return;
  check(data&&(!expectedId||friend(expectedId)));
  if(expectedId&&hasResume(expectedId)&&state.phase!=='online'&&wake(expectedId)){
   publish();return;
  }
  // A background search has no conversation to tear down. A live session is
  // disconnected only by the user's explicit confirmation in mobile.js.
  if(link&&state.automatic&&!activeId)link.close();
  if(link){
   check(expectedId&&activeId===expectedId);
   if(state.phase==='reconnecting')link.retry();else link.details();
   return;
  }
  startLink(expectedId,false);
 }
 function startLink(expectedId,automatic){
  const {identity,book}=data,current=++generation;
  let confirmed='';
  const currentProfile=()=>generation===current&&data?.identity===identity;
  const allowed=id=>currentProfile()&&valid(id)&&id!==identity.id&&(!automatic||hasResume(id))&&
   (!expectedId||id===expectedId)&&data.book.contacts[id]?.state!=='blocked';
  const recovery=meshProfiles?{
   all:()=>currentProfile()?recoveryList(confirmed):[],
   save:(id,value)=>serial(async()=>{
    const entry=resumeEntry(value),previous=saved(id);
    check(currentProfile()&&previous&&(value===null||entry&&previous.secret===entry.secret));
    await commit(b=>{
     if(entry)b.contacts[id].meshResume=entry;
     else delete b.contacts[id].meshResume;
    });
   })
  }:undefined;
  state={automatic};
  link=window.FrameConnect.open({
   automatic,recovery,relayOnly:relayOnly(),
   platform:'android',identity:credential(identity),name:book.name,face:book.face,verifier:archives.verifier,
   css:'connect.css',dark:matchMedia('(prefers-color-scheme: dark)').matches,
   expected:expectedId?book.contacts[expectedId].name:'',allowed,queued,
   canCall:()=>!document.hidden&&generation===current,
   remember:(person,value=null)=>serial(async()=>{
    const entry=meshProfiles&&resumeEntry(value);
    check(!automatic&&allowed(person.id)&&(value===null||entry));
    await commit(b=>{
     const prior=b.contacts[person.id];
     b.contacts[person.id]={...prior,mesh:true,state:'friend',name:clean(person.name,24),
      face:validFace(person.face)?person.face:0,at:prior?.at||Date.now()};
     if(entry)b.contacts[person.id].meshResume=entry;
     else delete b.contacts[person.id].meshResume;
    });
    check(allowed(person.id));
    confirmed=person.id;
   }),
   packet:(id,packet)=>serial(async()=>{
    if(id!==activeId||!allowed(id)||!friend(id))return;
    if(packet.op==='presence'){
     presence=['online','away','dnd'].includes(packet.presence)?packet.presence:'offline';
     publish();
    }else if(packet.op==='remove')await remove(id);
    else if(packet.op==='chat')await chat(id,packet.body);
   }).catch(()=>{
    // On storage failure the remote queue keeps its unacknowledged packet.
    if(generation===current){error=storageError;publish();}
   }),
   onState:next=>{
    const id=next.peer.id;
    if(!link||!allowed(id)||!friend(id))return;
    const changed=next.phase!==state.phase||activeId!==id;
    confirmed='';
    if(!activeId&&!automatic&&!next.automatic)peer=id;
    activeId=id;state=next;
    if(changed){
     stopRetry();presence='offline';
     if(online()){
      const own=data.book.presence||'online';
      link.send({op:'presence',presence:['online','away','dnd'].includes(own)?own:'offline'});
      pump();
     }
    }
    publish();
   },
   onClose:(reason,retry)=>{
    if(!currentProfile())return;
    const restart=retry===true&&hasResume(activeId);
    close(reason);
    if(restart)queueMicrotask(()=>{if(generation===current+1&&wake())publish();});
   }
  });
  check(link);
 }

 window.FrameLocalProfile=Object.freeze({
  read:()=>serial(async()=>data?card():init(await profile())),
  create:(name,face)=>change(name,face,true),
  edit:(name,face)=>change(name,face,false),
  observe(fn){watchers.add(fn);fn(snapshot());return ()=>watchers.delete(fn);},
  async open(id){
   check(!id||friend(id));peer=id;error='';
   if(integrated||id)wake(id);
   publish();
  },
  send,readMessage,connect,disconnect,hasResume,relayOnly,setRelayOnly,
  startFriends,requestFriend,decideFriend,transportMode,testLink:()=>paths?.test(),
  transportSettings:()=>({mode:FrameFriendPaths.mode(relayOnly()),locked:relayOnly(),busy:!!paths?.inCall(),rows:paths?.report()||[]}),
  details:()=>link?.details(),
  checkUpdate:()=>!!(online()&&link.checkUpdate()),
  // Calls stay in the user-activation task so Android can request microphone access.
  call:()=>link?.call(),accept:()=>link?.accept(),hangup:()=>link?.hangup(),mute:value=>link?.mute(value)
 });
})();
