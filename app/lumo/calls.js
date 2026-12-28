// The journal belongs to this unlocked profile. Store stable addresses or
// contact IDs only. Never serialize local indices, names, devices or streams.
const voiceLogLabels={
 missed:['PhoneMissed','Пропущенный'],out:['PhoneOutgoing','Исходящий'],
 in:['PhoneIncoming','Входящий'],declined:['PhoneOff','Отклонённый'],cancelled:['PhoneOff','Отменённый']
};
function historyCalls(){navigate('calls');}
const callIdentity=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id);
const callRows=()=>{const rows=api.log?.();return Array.isArray(rows)?rows:[];};
const callMatch=(row,uid,sid)=>row?.uid===uid&&row.sid===sid;
const journalFriend=uid=>callIdentity(uid)&&uid!==people[SELF]?.uid&&friends.includes(byUid.get(uid));
let journalWrite=null,journalTimer=null,resumedMiss=null;
let lastUnread=[];
const callbackReads=new Set();
function saveCalls(rows){
 // saveLog updates the profile synchronously and then commits its encrypted
 // snapshot. A duplicated native event must wait for that same commit.
 const writing=Promise.resolve(api.saveLog(rows)).then(ok=>ok!==false&&!signal.aborted,()=>false);
 journalWrite=writing;
 writing.then(()=>{if(journalWrite===writing)journalWrite=null;});
 return writing;
}
function directRing(ring){
 return ring&&!ring.channel&&!ring.group&&!ring.redirected&&!ring.mesh&&
  callIdentity(ring.sid)&&journalFriend(ring.id);
}
function liveCallId(uid,sid){
 if(!sid)return false;
 const ring=voiceModel?.incoming,active=S.call;
 return ring?.id===uid&&ring.sid===sid||active?.sid===sid&&people[rooms[active.key]?.dm]?.uid===uid;
}
function handledIncomingCall(ring){
 if(!directRing(ring))return;
 resumedMiss=null;
 backgroundDelivery.handledCall?.(ring.id,ring.sid);
}
function liveIncomingCall(ring){
 resumedMiss=null;
 if(!directRing(ring))return;
 const {id:uid,sid}=ring,rows=callRows();
 const previous=rows.find(row=>callMatch(row,uid,sid)&&row.type==='missed');
 if(!previous)return;
 // A delayed live invitation supersedes the timeout sent by the phone.
 // If it expires again, retain any earlier read receipt.
 resumedMiss=previous;
 saveCalls(rows.filter(row=>row!==previous)).then(ok=>{
  if(ok)backgroundDelivery.missedRead?.(uid,sid);
  if(!signal.aborted)queueVoiceRender();
 });
}
function confirmMissedRead(uid,sid){
 callbackReads.delete(uid+'/'+sid);
 lastUnread=lastUnread.filter(row=>!callMatch(row,uid,sid));
 backgroundDelivery.missedRead?.(uid,sid);
}
async function readMissedRows(seen){
 const selected=new Set(seen);
 if(!await saveCalls(callRows().map(row=>selected.has(row)?{...row,unread:false}:row)))return false;
 for(const {uid,sid} of seen)confirmMissedRead(uid,sid);
 if(!host.hidden)queueVoiceRender();
 return true;
}
async function acknowledgeMissedCall(uid,sid){
 if(signal.aborted||!people[SELF]?.uid||!journalFriend(uid)||!callIdentity(sid))return false;
 // The notification action may precede the encrypted inbox after PIN unlock.
 // Keep a bounded intent in this profile only. Do not create a synthetic log.
 callbackReads.add(uid+'/'+sid);
 if(callbackReads.size>100)callbackReads.delete(callbackReads.values().next().value);
 if((journalWrite&&!await journalWrite)||signal.aborted)return false;
 const row=callRows().find(item=>callMatch(item,uid,sid));
 if(!row)return true;
 if(row.type==='missed'&&row.unread===true)return readMissedRows([row]);
 confirmMissedRead(uid,sid);
 return true;
}
async function importMissedCall({uid,sid,at,video}={}){
 if(signal.aborted||!people[SELF]?.uid||!journalFriend(uid)||!callIdentity(sid)||
    !Number.isSafeInteger(at)||at<=0||at>8640000000000000)return false;
 const rows=callRows(),existing=rows.find(row=>callMatch(row,uid,sid));
 if(liveCallId(uid,sid)&&(!existing||existing.type==='missed')){
  // Hide a premature timeout. Leave its durable native copy intact until
  // the live call actually ends or the user handles it.
  backgroundDelivery.missedRead?.(uid,sid);
  return false;
 }
 if(existing){
  if(journalWrite&&!await journalWrite)return false;
  if(signal.aborted)return false;
  if(existing.type!=='missed'||existing.unread!==true)confirmMissedRead(uid,sid);
  else if(callbackReads.has(uid+'/'+sid))return acknowledgeMissedCall(uid,sid);
  return true;
 }
 const entry={uid,address:'',type:'missed',video:video===true,at,seconds:0,sid,unread:!callbackReads.has(uid+'/'+sid)};
 const next=[entry,...rows].sort((a,b)=>b.at-a.at).slice(0,100);
 if(!next.includes(entry)||!await saveCalls(next))return false;
 if(!entry.unread)confirmMissedRead(uid,sid);
 if(!host.hidden)queueVoiceRender();
 return true;
}
function recordCall({key,sid,type,video,start=0,answered=false}){
 const r=rooms[key];
 if(!privateCallRoom(r)||!people[SELF]?.uid)return;
 const uid=r.kind==='direct'?people[r.dm]?.uid:'',address=uid?'':chatAddress(key);
 if(!uid&&!address)return;
 const at=Date.now(),seconds=start?Math.max(1,Math.round((at-start)/1000)):0;
 if(!seconds&&!answered&&type==='out')type='cancelled';
 const row={uid,address,type,video:!!video,at,seconds};
 let old=callRows();
 if(callIdentity(uid)&&callIdentity(sid)){
  const previous=old.find(item=>callMatch(item,uid,sid));
  if(previous&&(type==='missed'||previous.type==='in'&&type==='declined'))return;
  row.sid=sid;
  if(type==='missed')row.unread=!callbackReads.has(uid+'/'+sid)&&(!callMatch(resumedMiss,uid,sid)||resumedMiss.unread===true);
  if(callMatch(resumedMiss,uid,sid))resumedMiss=null;
  old=old.filter(item=>!callMatch(item,uid,sid));
 }
 const result=saveCalls([row,...old.slice(0,99)]);
 if(row.sid&&callbackReads.has(uid+'/'+sid))result.then(ok=>{if(ok)confirmMissedRead(uid,sid);});
 return result;
}
function unreadMiss(item){
 if(item?.type!=='missed'||item.unread!==true||!callIdentity(item.sid)||!journalFriend(item.uid)||liveCallId(item.uid,item.sid))return false;
 return !meshOnly||meshPerson(byUid.get(item.uid));
}
function missedCallCount(){return callRows().filter(unreadMiss).length;}
function journalVisible(){
 return !signal.aborted&&S.view==='calls'&&!dialog.open&&!host.hidden&&!document.hidden&&
  (window.frameRoomAndroid?window.FrameAndroid?.foreground===true:document.hasFocus?.()!==false);
}
function journalViewChanged(){
 if(signal.aborted)return;
 const rows=callRows(),unread=rows.filter(unreadMiss);
 if(!journalWrite){
  // The other signed-in device may have read or answered this call.
  for(const {uid,sid} of lastUnread){
   const now=rows.find(row=>callMatch(row,uid,sid));
   if(now&&(now.type!=='missed'||now.unread===false))confirmMissedRead(uid,sid);
  }
  lastUnread=unread;
 }
 if(!journalVisible()||!unread.length){
  clearTimeout(journalTimer);journalTimer=null;return;
 }
 if(journalTimer!==null)return;
 const displayed=new Set(unread);
 journalTimer=setTimeout(async()=>{
  journalTimer=null;
  if(!journalVisible())return;
  const current=callRows(),seen=current.filter(row=>displayed.has(row)&&unreadMiss(row));
  if(!seen.length){journalViewChanged();return;}
  await readMissedRows(seen);
 },800);
}
listen(document,'visibilitychange',journalViewChanged);
listen(window,'frameroomactivity',journalViewChanged);
listen(window,'focus',journalViewChanged);
listen(window,'blur',journalViewChanged);
listen(dialog,'close',journalViewChanged);
function voiceHistory(){
 const logs=callRows(),rows=[];
 for(const item of logs.slice(0,100)){
  if(!item||!Object.hasOwn(voiceLogLabels,item.type)||!Number.isSafeInteger(item.at)||item.at<=0)continue;
  if(item.type==='missed'&&liveCallId(item.uid,item.sid))continue;
  const id=byUid.get(item.uid);
  const key=item.uid?(friends.includes(id)?dm(id):''):chatLookup(item.address);
  if(!key||!privateCallRoom(rooms[key])||meshOnly&&!meshRoom(key))continue;
  const date=new Date(item.at),today=date.toDateString()===new Date().toDateString();
  const time=date.toLocaleString('ru-RU',{hour:'2-digit',minute:'2-digit',...(today?{}:{day:'numeric',month:'short'})});
  const s=Number.isSafeInteger(item.seconds)&&item.seconds>0?item.seconds:0;
  rows.push({type:item.type,unread:unreadMiss(item),video:item.video===true,key,time,duration:!s?'':s<60?s+' с':Math.ceil(s/60)+' мин'});
 }
 return rows;
}
function callChoice(key,where){
 if(inCall(key))return ib('room','CornerUpLeft','Вернуться в разговор',key);
 const quick=where==='quick',past=where==='history';
 const audio=quick?ib('dial','Phone','Позвонить',rooms[key].dm,'',18):
  ib('join','Phone',past?'Перезвонить':'Аудиозвонок',key,'',past?18:20);
 return audio+(meshRoom(key)?'':ib('video','Video','Видеозвонок',key,'',quick?19:20));
}
function chooseCall(){
 if(!people[SELF]?.uid)return toast('Сначала создайте профиль');
 present('newCall','Новый звонок',queryField('Найти друга или группу')+'<div id="results" class="picker-list scroll"></div>','','picker');
 const el=$('#query',dialog);
 const fill=()=>{
  const keys=[...new Set([...recent,...friends.map(i=>dm(i))])].filter(k=>{
   const r=rooms[k];
   return r&&!r.retired&&(!meshOnly||meshRoom(k))&&((r.kind==='direct'&&friends.includes(r.dm))||r.kind==='group')&&
    matches([r.name,people[r.dm]?.tag],el.value);
  });
  $('#results',dialog).innerHTML=keys.map(k=>`<div class="call-choice">${threadImage(k,38)}<b class="truncate">${esc(rooms[k].name)}</b><span class="grow"></span>${callChoice(k,'picker')}</div>`).join('')||
   empty('Никого не нашли',friends.length?'Попробуйте другое имя':'Добавьте друга для первого звонка');
 };
 el.oninput=fill;fill();
}
function journal(){
 const labels=voiceLogLabels,callLog=voiceHistory();
 const scores=new Map();
 for(const log of callLog){
  const i=rooms[log.key].dm;
  if(friends.includes(i))scores.set(i,(scores.get(i)||0)+1);
 }
 const quick=friends.filter(id=>!meshOnly||meshPerson(id)).sort((a,b)=>(scores.get(b)||0)-(scores.get(a)||0)||Number(online(b))-Number(online(a))).slice(0,5);
 return `<div class="catalog-inner phonebook"><div class="page-title"><h1>Звонки</h1><span class="grow"></span><button class="btn video-link" ${act('newCall')}>${icon('Phone',18)}Новый звонок</button></div>
 <div class="call-layout"><div class="recent-calls">
 <div class="seg"><button ${act('missed')} class="${!S.missed?'on':''}" ${!S.missed?'disabled':''}>Все</button><button ${act('missed')} class="${S.missed?'on':''}" ${S.missed?'disabled':''}>Пропущенные</button></div>
 <div class="call-paper">${callLog.filter(log=>!S.missed||log.type==='missed').map(log=>{
  const [ic,caption]=labels[log.type],r=rooms[log.key];
  return `<div class="past-call${log.unread?' is-new':''}"><button class="identity" ${act('room',log.key)}>${threadImage(log.key,46)}<span><b class="truncate ${log.type==='missed'?'red':''}">${esc(r.name)}</b><small>${icon(ic,14)} ${caption} · ${log.video?'Видео':'Аудио'}${log.duration?' · '+log.duration:''}</small></span></button><span class="grow"></span><time>${esc(log.time)}</time>${callChoice(log.key,'history')}</div>`
  }).join('')||empty(S.missed?'Нет пропущенных звонков':'Звонков пока нет',S.missed?'Здесь появятся вызовы, на которые вы не ответили.':'Начните разговор из списка друзей или чата.')}</div></div>
 <aside class="call-right"><h2>${scores.size?'Часто на связи':'Друзья'}</h2><section class="quick-calls">
 ${quick.map(id=>`<div class="call-choice"><button ${act('profile',id)}>${ava(id,40,true)}<b class="truncate">${nameOf(id)}</b></button><span class="grow"></span>${callChoice(dm(id),'quick')}</div>`).join('')||
 `<button class="btn quiet" ${act(people[SELF]?.uid?'addfriend':'setup')}>${icon('UserRoundPlus',18)}${people[SELF]?.uid?'Добавить друга':'Создать профиль'}</button>`}
 </section></aside></div></div>`;
}
