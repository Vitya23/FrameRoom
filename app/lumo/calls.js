// The journal belongs to this unlocked profile. Store stable addresses or
// contact IDs only. Never serialize local indices, names, devices or streams.
const voiceLogLabels={
 missed:['PhoneMissed','Пропущенный'],out:['PhoneOutgoing','Исходящий'],
 in:['PhoneIncoming','Входящий'],declined:['PhoneOff','Отклонённый'],cancelled:['PhoneOff','Отменённый']
};
function historyCalls(){navigate('calls');}
function recordCall({key,type,video,start=0,answered=false}){
 const r=rooms[key];
 if(!privateCallRoom(r)||!people[SELF]?.uid)return;
 const uid=r.kind==='direct'?people[r.dm]?.uid:'',address=uid?'':chatAddress(key);
 if(!uid&&!address)return;
 const at=Date.now(),seconds=start?Math.max(1,Math.round((at-start)/1000)):0;
 if(!seconds&&!answered&&type==='out')type='cancelled';
 const old=api.log();
 api.saveLog([{uid,address,type,video:!!video,at,seconds},...(Array.isArray(old)?old.slice(0,99):[])]);
}
function voiceHistory(){
 const logs=api.log(),rows=[];
 if(!Array.isArray(logs))return rows;
 for(const item of logs.slice(0,100)){
  if(!item||!Object.hasOwn(voiceLogLabels,item.type)||!Number.isSafeInteger(item.at)||item.at<=0)continue;
  const id=byUid.get(item.uid);
  const key=item.uid?(friends.includes(id)?dm(id):''):chatLookup(item.address);
  if(!key||!privateCallRoom(rooms[key])||meshOnly&&!meshRoom(key))continue;
  const date=new Date(item.at),today=date.toDateString()===new Date().toDateString();
  const time=date.toLocaleString('ru-RU',{hour:'2-digit',minute:'2-digit',...(today?{}:{day:'numeric',month:'short'})});
  const s=Number.isSafeInteger(item.seconds)&&item.seconds>0?item.seconds:0;
  rows.push({type:item.type,video:item.video===true,key,time,duration:!s?'':s<60?s+' с':Math.ceil(s/60)+' мин'});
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
  return `<div class="past-call"><button class="identity" ${act('room',log.key)}>${threadImage(log.key,46)}<span><b class="truncate ${log.type==='missed'?'red':''}">${esc(r.name)}</b><small>${icon(ic,14)} ${caption} · ${log.video?'Видео':'Аудио'}${log.duration?' · '+log.duration:''}</small></span></button><span class="grow"></span><time>${esc(log.time)}</time>${callChoice(log.key,'history')}</div>`
  }).join('')||empty(S.missed?'Нет пропущенных звонков':'Звонков пока нет',S.missed?'Здесь появятся вызовы, на которые вы не ответили.':'Начните разговор из списка друзей или чата.')}</div></div>
 <aside class="call-right"><h2>${scores.size?'Часто на связи':'Друзья'}</h2><section class="quick-calls">
 ${quick.map(id=>`<div class="call-choice"><button ${act('profile',id)}>${ava(id,40,true)}<b class="truncate">${nameOf(id)}</b></button><span class="grow"></span>${callChoice(dm(id),'quick')}</div>`).join('')||
 `<button class="btn quiet" ${act(people[SELF]?.uid?'addfriend':'setup')}>${icon('UserRoundPlus',18)}${people[SELF]?.uid?'Добавить друга':'Создать профиль'}</button>`}
 </section></aside></div></div>`;
}
