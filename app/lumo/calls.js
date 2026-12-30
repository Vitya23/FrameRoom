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
 else if(typeof mobileEvent30==='function'&&Date.now()-at<60000)mobileEvent30('missed',{uid,sid,private:true});
 if(!host.hidden)queueVoiceRender();
 return true;
}
function recordCall({key,sid,type,video,start=0,answered=false}){
 const r=rooms[key];
 if(!privateCallRoom(r)||r.guest||!people[SELF]?.uid)return;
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
 if(row.unread&&typeof mobileEvent30==='function')result.then(ok=>{if(ok&&unreadMiss(row))mobileEvent30('missed',{uid,sid,private:true});});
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
  (window.frameRoomAndroid?window.FrameAndroid?.foreground===true:!(window.frameRoomDesktop&&deskHidden30)&&document.hasFocus?.()!==false);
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
function journalDuration30(seconds){
 if(!seconds)return '';
 const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60];
 return parts.slice(seconds<3600?1:0).map(n=>String(n).padStart(2,'0')).join(':');
}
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
  rows.push({at:item.at,type:item.type,unread:unreadMiss(item),video:item.video===true,key,time,duration:journalDuration30(s)});
 }
 return rows;
}
function callChoice(key,where){
 if(inCall(key))return ib('room','CornerUpLeft','Вернуться в разговор',key);
 const quick=where==='quick',past=where==='history';
 const audio=quick?ib('dial','Phone','Позвонить',rooms[key].dm,'',18):
  ib('join','Phone',past?'Перезвонить':'Аудиозвонок',key,'',20);
 const video=meshRoom(key)?'':ib('video','Video','Видеозвонок',key,'',quick?19:20);
 return past?video+audio:audio+video;
}
function chooseCall(){
 if(!people[SELF]?.uid)return toast('Сначала создайте профиль');
 present('newCall','Новый вызов',queryField('Найти друга или группу')+'<div id="results" class="picker-list scroll"></div>',
  `<button class="listline" data-id="V01.multi" ${act('oneTimeCall')}>${icon('UsersRound',19)}<b>Несколько участников</b></button>`,'picker frDial30');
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
 const quick=[...scores.keys()].filter(id=>!meshOnly||meshPerson(id)).sort((a,b)=>scores.get(b)-scores.get(a)).slice(0,2);
 const search=(S.search||'').toLocaleLowerCase().trim(),matches=id=>!search||rooms[id]?.name?.toLocaleLowerCase().includes(search);
 const now=new Date(),yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
 const dayLabel=d=>d.toDateString()===now.toDateString()?'Сегодня':d.toDateString()===yesterday.toDateString()?'Вчера':d.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
 let lastDay='';
 const history=callLog.filter(log=>(!S.missed||log.type==='missed')&&matches(log.key)).map(log=>{
  const [,caption]=labels[log.type],r=rooms[log.key],date=new Date(log.at),day=dayLabel(date);
  const header=lastDay===day?'':'<h3>'+esc(day)+'</h3>';lastDay=day;
  return header+`<div class="past-call${log.unread?' is-new':''} logRow row"><button class="entry grow" data-id="V01.row" ${act('room',log.key)}>${r.kind==='direct'?ava(r.dm,44):threadImage(log.key,44)}
    <div class="grow"><b class="cut">${esc(r.name)}</b><small class="callDetails30"><span class="${log.type==='missed'?'danger':''}">${caption}</span>${frMobile?'<br>':' · '}${log.video?'видео':'аудио'}${log.duration?' · '+log.duration:''}</small></div></button>
    <time>${esc(date.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}))}</time>${callChoice(log.key,'history')}</div>`;
 }).join('');
 const shortcuts=search||S.missed?'':quick.map(i=>`<button data-id="V01.frequent" aria-haspopup="true" ${act('quickCall30',i)}>${ava(i,28)}<span class="cut">${displayName(i)}</span>${frIcon('fold',16)}</button>`).join('');
 const blank=search?empty('Совпадений нет','Проверьте имя.'):S.missed?empty('Нет пропущенных звонков','Здесь появятся вызовы, на которые вы не ответили.'):'<div class="note">Здесь появятся входящие и исходящие вызовы.</div>';
 return `<div class="doc scroll stack" data-zone="V01"><div class="row"><h1>Звонки</h1><span class="grow"></span><button class="primary" data-id="V01.start" ${act('newCall')}>${icon('Phone',20)}<span>Новый вызов</span></button></div>
 <div class="logFilters"><div class="wrap">${['Все','Пропущенные'].map((text,i)=>`<button data-id="V01.filter.${i}" ${act('missed')} class="${!!i===!!S.missed?'sel':'secondary'}" aria-pressed="${!!i===!!S.missed}">${text}</button>`).join('')}</div>
 <label>${icon('Search',16)}<input id="logQuery" data-key="q" aria-label="Поиск по имени" type="search" placeholder="Поиск по имени" value="${esc(S.search)}"></label></div>
 ${shortcuts?`<div class="frequent"><small>Часто на связи</small>${shortcuts}</div>`:''}
 <div class="logHistory">${history||blank}</div></div>`;
}
