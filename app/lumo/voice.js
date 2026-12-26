// Lumo's views are projections of the real call. Keep camera streams out
// of the chat model, its history and the DOM used for screen sharing.
let voiceModel=null,voiceActions=null,voiceIntent=null,voicePreview=null,voiceSwitch=null;
let voiceRenderPending=false,voiceClosing=false,voiceAudience='',voiceRoster='',voiceOptions=null;
let voiceDialList=null,voiceDeclined='',voiceForwarded='',voiceIncomingKey='',voiceDestroyed=false;
const voiceFeeds=new Map(),voicePeers=new Map();
const inCall=(k=S.room)=>!!S.call&&S.call.key===k;
const privateCallRoom=r=>r?.kind==='direct'||r?.kind==='group';
const voiceRoom=r=>privateCallRoom(r)||r?.kind==='voice';
const voiceUids=k=>[...new Set((rooms[k]?.people||[]).map(i=>people[i]?.uid).filter(uid=>uid&&uid!==people[SELF]?.uid))];
const voiceOpenChannel=k=>findChannel(k);
const voiceSeats=()=>voiceModel?.call?.canInvite&&voiceModel.call.phase==='active'?voiceModel.call.free:0;
const voicePeer=i=>i===SELF?voiceModel:voicePeers.get(i);
const voiceMuted=i=>!!voicePeer(i)?.muted||!!voicePeer(i)?.deaf;
function listeners(k=S.room){
 if(inCall(k))return [...S.call.others,SELF];
 return rosterFor(k).map(p=>p.i).filter(i=>i!=null);
}
const levels=()=>'<span class="speaking" aria-label="Говорит"><i></i><i></i><i></i><i></i><i></i></span>';
function dialTools(k){
 return `<div class="dial-tools">${ib('join','Phone','Аудиозвонок',k,'phone-link',20)}<button class="btn video-link" ${act('video',k)} aria-label="Видеозвонок">${icon('Video',20)}<span>Видеозвонок</span></button></div>`;
}
function voiceMemberStatus(id){
 const p=voicePeer(id);
 if(p?.phase==='invited')return 'Вызываем…';
 if(p?.phase==='connecting')return 'Подключение…';
 if(p?.deaf)return 'Звук выключен';
 if(voiceMuted(id))return 'Микрофон выключен';
 if(p?.speaking)return 'Говорит';
 return 'Микрофон включён';
}
function callMembers(){
 const members=listeners(),active=inCall();
 const rows=members.map(i=>{
  const p=voicePeer(i),level=Math.round(100*(p?.volume??1));
  const gain=active&&i!==SELF&&p?.phase==='active'
   ?`<label class="member-volume">${icon('Volume2',17)}<input type="range" data-gain="${i}" min="0" max="200" value="${level}" aria-label="Громкость · ${nameOf(i)}" style="--fraction:${level/2}%"><output>${level}%</output></label>`:'';
  return `<div class="listline voice-person" data-voice-person="${i}">
    <button class="participant-identity" ${participantTrigger(i,active?'members':'roster')}>${ava(i,40)}
    <span class="friend-info"><b class="truncate">${i===SELF?'Вы':displayName(i)}</b><small>${active?voiceMemberStatus(i):'В разговоре'}</small></span></button>${gain}</div>`;
 }).join('');
 present('callList','В разговоре · '+members.length,`<div class="picker-list scroll">${rows}</div>`,
  active?`<button class="btn primary" ${act('voiceInvite')} ${voiceSeats()?'':'disabled'}>${icon('UserRoundPlus',17)}Пригласить</button>`:'','picker');
}
function tile(id,small=false){
 const selected=S.spot===id,p=voicePeer(id),waiting=p?.phase&&p.phase!=='active';
 const info=waiting?voiceMemberStatus(id):S.cam&&id!==SELF&&p?.video===false?'Только звук':'';
 return `<button class="tile sound ${selected?'pinned':''} tone-${id%6}" data-camera="${id}" ${participantTrigger(id,'tile')}>
  ${ava(id,small?40:94)}
  ${info?`<span class="camera-wait">${info}</span>`:''}
  <span class="tile-id">${icon(p?.deaf?'HeadphoneOff':voiceMuted(id)?'MicOff':'Mic',15)}<b class="truncate">${id===SELF?'Вы':nameOf(id)}</b>${participantMutedIcon(id)}</span>
  <span class="tile-bars">${levels()}</span>
  ${S.call?.others.length?`<span class="tile-pin" ${act('spot',id,selected?'Открепить':'Закрепить')}>${icon(selected?'PinOff':'Pin',17)}</span>`:''}
 </button>`;
}
function videoGrid(small=false){
 const ids=listeners(),n=ids.length,cap=small?5:6;
 if(!n)return '';
 if(small&&S.spot!=null&&ids.includes(S.spot))ids.unshift(...ids.splice(ids.indexOf(S.spot),1));
 if(S.spot!=null&&!small&&n>1)return `<div class="speaker-grid">${tile(S.spot)}<div class="strip">${ids.filter(i=>i!==S.spot).map(id=>tile(id)).join('')}</div></div>`;
 return `<div class="${small?'filmstrip':'video-grid'} count-${n}" style="--cols:${n>=5?3:n===1?1:2}">${ids.slice(0,n>cap?cap-1:cap).map(id=>tile(id,small)).join('')}${n>cap?`<button class="tile more-tile" ${act('callList')}>+${n-cap+1}</button>`:''}</div>`;
}
function callHeading(){
 const r=here();
 return `<header class="call-heading">
 ${r.g!=null||S.call.channel?ib('collapse','PanelLeftOpen','Открыть список каналов','','open-side',20):''}
 ${ib('minCall','ChevronDown',S.call.channel?'Свернуть канал':'Свернуть звонок','','',23)}
 <button class="call-context" ${act('callList')}><b class="truncate">${r.kind==='direct'&&S.call.others.length>1?'Групповой звонок':esc(r.name)}</b><span><i></i>${S.call.connected?`<time data-start="${S.call.start}">${formatTime(S.call.start)}</time>`:'Подключение…'}</span></button><span class="grow"></span>
 <button ${act('callList','','Участники разговора')} class="party">${icon('UsersRound',18)} ${1+S.call.others.filter(i=>voicePeer(i)?.phase==='active').length}</button>
 ${!activeShow(stream())&&listeners().length>1?ib('layout',S.spot!=null?'Grid2X2':'LayoutPanelTop',S.spot!=null?'Показать сетку':'Выделить участника') :''}
 ${channelAlertButton(S.room)}
 ${ib('voicePrivacy','Shield','Защита звонка')}
 ${ib('voiceSettings','Settings','Настройки звонка')}
 ${ib('focus',S.focus?'Minimize':'Maximize',S.focus?'Вернуть размер':'На весь экран (F)')}
 </header>`
}
function compactButtons(){
 return `<div class="compact-tools">${ib('mic',S.mic?'Mic':'MicOff',S.mic?'Выключить микрофон':'Включить микрофон','','',17)}${rooms[S.call.key].kind==='voice'?ib('ears',S.ears?'Headphones':'HeadphoneOff',S.ears?'Отключить звук':'Включить звук','','',18):ib('cam',S.cam?'Video':'VideoOff',S.cam?'Выключить камеру':'Включить камеру','','',18)}${ib('leave','PhoneOff','Выйти из разговора','','hang',16)}</div>`
}
function dockKey(action,sym,title,tip,tone=''){
 // Audio and video can start arriving before the local connection state
 // is confirmed. Never preselect someone whose invitation is still pending.
 const waiting=action==='share'&&voiceModel?.call?.phase==='connecting';
 const disabled=waiting||action==='voiceInvite'&&!voiceSeats();
 return `<button class="dock-key ${tone}" ${disabled?'disabled':''} ${act(action,'',waiting?'Дождитесь подключения собеседника':tip)}><span>${icon(sym,21)}</span>${title}</button>`
}
function callDock(){
 return `${voiceModel?.needsResume?`<button class="btn primary voice-resume" ${act('voiceResume')}>Включить звук</button>`:'' }<div class="dock-wrap"><div class="dock">
 ${dockKey('mic',S.mic?'Mic':'MicOff','Микрофон',S.mic?'Выключить микрофон (M)':'Включить микрофон (M)',S.mic?'':'off')}
 ${dockKey('cam',S.cam?'Video':'VideoOff','Камера',S.cam?'Выключить камеру (V)':'Включить камеру (V)',S.cam?'':'off')}
 ${dockKey('ears',S.ears?'Headphones':'HeadphoneOff','Звук',S.ears?'Отключить звук разговора':'Включить звук разговора',S.ears?'':'off')}
 <i></i>
 ${S.share?.room===S.call.key?dockKey('stop','ScreenShareOff','Остановить','Остановить показ','sharing'):dockKey('share','ScreenShare','Экран','Показать окно, экран или сайт')}
 ${dockKey('voiceInvite','UserRoundPlus','Пригласить',voiceSeats()?'Пригласить в разговор':'Нет свободных мест или идёт подключение')}
 ${here()?.guest?'':dockKey('toggleChat','MessageCircleMore','Чат',S.callChat?'Скрыть чат':'Открыть чат',S.callChat?'active':'')}
 <i></i>
 ${dockKey('leave','PhoneOff',here().kind==='voice'?'Выйти':'Завершить','Выйти из разговора','danger')}
 </div></div>`
}
function waitingCall(){
 const ring=voiceModel?.incoming;
 if(!ring?.waiting||!S.call)return '';
 const label=S.call.channel?'Пригласить в канал':'Подключить к разговору';
 return `<aside class="call-waiting" role="alert" aria-label="Входящий звонок">
  ${ava(personIndex(ring),40)}<span><b class="truncate">${esc(ring.name)}</b>
   <small>${ring.video?'Входящий видеозвонок':'Входящий звонок'}</small></span>
  <button class="btn primary" ${act('connectCaller',ring.sid)}>${icon('UserRoundPlus',17)}${label}</button>
  ${ib('declineCaller','PhoneOff','Отклонить',ring.sid,'reject-caller',19)}
 </aside>`;
}
function callRoom(){
 const live=stream(),playing=activeShow(live),waiting=live&&shareState.grant===live.id;
 // An invitation should not replace the participants before the viewer joins.
 const offer=live&&!playing?`<div class="call-offer">${icon('ScreenShare',20)}
  <b class="truncate">${nameOf(live.host)} · ${waiting?'Ждём разрешения':live.paused?'Показ на паузе':'Показывает экран'}</b>
  ${waiting?`<button class="btn quiet" ${act('cancelWatch')}>Отменить</button>`:
   `<button class="btn primary" ${act('watchShare',live.id)}>Смотреть</button>${live.invite?ib('declineShare','X','Отклонить показ',live.id):''}`}
 </div>`:'';
 const selector=screenSelector();
 return `<div class="call-body ${playing?'on-air':''}">${selector}${playing?`<div class="shared-frame"><div class="stage-media">${player()}</div></div>${videoGrid(true)}`:
  (selector?'':offer)+videoGrid()}</div>${callDock()}`
}
function lobby(){
 const entry=findChannel(S.room),list=rosterFor(S.room,entry),n=entry?.count||0,full=n>=6;
 return `<div class="voice-lobby"><div class="lobby-cover">${n?levels():icon('Headphones',31)}<h2>${esc(here().name)}</h2>
 ${channelAccessLabel(entry?.access?entry.access==='friends':here().friendsOpen)}
 <span>${n?countName(n)+' в разговоре':'В канале пока тихо'}</span>
 <div class="lobby-people">${list.map(p=>`<button ${p.i!=null?participantTrigger(p.i,'lobby'):'disabled'}>${channelFace(p,54)}<b class="truncate">${esc(p.name)}</b></button>`).join('')}</div>
 <div class="lobby-tools"><button class="btn primary" ${act('join',S.room)} ${full?'disabled':''}>${icon('Headphones',18)}${full?'Канал заполнен':'Войти в разговор'}</button>${full?'':ib('video','Video','Войти с видео',S.room,'lobby-video')}</div>
 <small>Микрофон при входе выключен</small></div></div>`
}
function sharedStage(){
 const live=stream(),own=live.host===SELF,voice=here().kind==='voice';
 return `<div class="shared-wrap scroll"><div class="shared-box">${screenSelector()}<div class="stage-media">${player()}</div>${streamInfo()}
 <div class="shared-controls">${voice?`<button class="identity" ${act('callList')}><span class="avatar-stack">${listeners().slice(0,4).map(id=>ava(id,32)).join('')}</span>${voiceOpenChannel(S.room)?.count||0} в разговоре</button>`:''}
 <span class="grow"></span>${own?`<button class="btn halt" ${act('stop')}>${icon('ScreenShareOff',18)}Остановить показ</button>`:''}
 ${voice?`<button class="btn primary" ${act('join',S.room)}>${icon('Headphones',18)}Войти в разговор</button>${ib('video','Video','Войти с видео',S.room,'lobby-video')}`:''}</div></div></div>`
}


// Requesting a camera and publishing it are separate user gestures. A stale
// permission response is discarded even after cancel, hangup or profile swap.
function discardCamera(p){
 if(!p)return;
 p.epoch++;p.loading=false;p.ready=false;
 const old=p.stream;p.stream=null;
 for(const track of old?.getTracks()||[]){
  track.onended=null;track.stop();
 }
 const video=$('[data-local-camera]',dialog);
 if(video)video.srcObject=null;
}
async function openPreviewCamera(p,device=''){
 discardCamera(p);
 const epoch=p.epoch;
 p.loading=true;p.message='';p.device=device;
 previewContent();
 const current=()=>p===voicePreview&&p.epoch===epoch&&!voiceDestroyed;
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
   width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:24},...(device?{deviceId:{exact:device}}:{})
  }});
  if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
  p.stream=stream;p.loading=false;
  const track=stream.getVideoTracks()[0];
  if(track?.readyState!=='live')throw Error();
  p.device=track.getSettings?.().deviceId||device;
  track.onended=()=>{
   if(!current())return;
   discardCamera(p);p.message='Камера отключена. Можно продолжить без видео.';previewContent();
  };
  previewContent();
  const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);
  if(!current())return;
  p.cameras=devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
  cameraChoices(p);
 }catch(e){
  if(!current())return;
  discardCamera(p);
  p.message=e.name==='NotAllowedError'?'Доступ к камере запрещён. Проверьте разрешения на камеру.':
   e.name==='NotFoundError'||e.name==='OverconstrainedError'?'Камера не найдена. Проверьте подключение.':
   'Не удалось открыть камеру. Возможно, её использует другая программа.';
  previewContent();
 }
}
function cameraChoices(p){
 const box=$('[data-camera-list]',dialog);
 if(!box)return;
 box.hidden=p.cameras.length<2;
 const select=$('select',box);
 select.replaceChildren(...p.cameras.map((d,i)=>new Option(d.label||'Камера '+(i+1),d.deviceId,false,d.deviceId===p.device)));
 select.onchange=()=>{if(p===voicePreview)openPreviewCamera(p,select.value);};
}
function dialPreview(key,direction='out',incoming=null,ids=null){
 const inProgress=direction==='current';
 const p=voicePreview={key,direction,ids,incoming,mic:false,loading:false,message:'',epoch:0,stream:null,
  cameras:[],device:'',ready:false,sid:incoming?.sid||voiceModel?.call?.sid};
 if(incoming)previewContent();
 else openPreviewCamera(p);
}
function previewContent(){
 const p=voicePreview;
 if(!p||!rooms[p.key])return;
 const {key,incoming,mic,stream,loading}=p,r=rooms[key],channel=r.kind==='voice',current=p.direction==='current';
 const cam=!!stream||loading,video=!!incoming?.video||!incoming||cam;
 const heading=incoming?.redirected?(incoming.channel?'Вас приглашают в канал':'Вас приглашают в разговор'):incoming?(incoming.video?'Входящий видеозвонок':'Входящий звонок'):current?'Включить камеру':channel?'Войти с видео':'Видеозвонок';
 const caption=incoming?incoming.group?(incoming.title||'Групповой звонок'):'Личный звонок':
  channel?'Голосовой канал':r.kind==='direct'?esc(people[r.dm].status):countName(r.people.length+1);
 const who=incoming?ava(personIndex(incoming),48):threadImage(key,44);
 const title=incoming?incoming.name:r.name;
 const info=`<div class="before-who">${who}<span><b class="truncate">${esc(title)}</b><small>${esc(caption)}</small></span></div>`;
 const controls=`${current?'':ib('previewMic',mic?'Mic':'MicOff',mic?'Выключить микрофон':'Включить микрофон при ответе','',mic?'':'off')}
  ${ib('previewCam',cam?'Video':'VideoOff',cam?'Выключить камеру':'Открыть предпросмотр камеры','',cam?'':'off')}`;
 const image=stream?'<video muted autoplay playsinline class="feed mirror" data-local-camera></video>':ava(SELF,74);
 const stage=video?`${info}<div class="my-preview">${image}
  <span class="camera-local">${loading?'Подключаем камеру…':stream?'Предпросмотр · Видите только вы':'Камера выключена'}</span>
  <div>${controls}</div></div>`:
  `<div class="outgoing">${ava(personIndex(incoming),90)}<h2>${esc(title)}</h2><small>${esc(caption)}</small><div class="ring-tools">${controls}</div></div>`;
 const state=current?(stream?'Видео пока видно только вам':loading?'Подключаем камеру…':'Камера выключена'):
  (mic?'Включить микрофон при входе':'Микрофон выключен')+' · '+(cam?'С видео':'Без видео');
 const warning=incoming?.group?'<p class="notice">В группе могут быть гости. При прямом подключении им может быть виден ваш IP-адрес.</p>':'';
 const start=current?'Включить камеру':incoming?.redirected?(cam?'Войти с видео':'Присоединиться'):incoming?cam?'Принять с видео':'Принять':channel?'Войти':'Позвонить';
 present(incoming?'incoming':'preview',heading,`<div class="before-call">${stage}
  <label class="camera-device" data-camera-list hidden>Камера<select></select></label>
  <div class="preview-state">${state}</div>${p.message?`<p class="notice" role="alert">${esc(p.message)}</p>`:''}${warning}</div>`,
  `<button class="btn ${incoming?'halt':'quiet'}" ${act(incoming?'decline':'close')}>${incoming?'Отклонить':'Отмена'}</button>
   <button class="btn primary" ${act(incoming?'accept':'startVideo')} data-camera-confirm ${loading||cam&&!p.ready||current&&!stream?'disabled':''}>${icon(cam?'Video':'Phone',18)}${start}</button>`,
  video?'preview-sheet':'form-sheet');
 cameraChoices(p);
 if(stream){
  const view=$('[data-local-camera]',dialog);
  view.muted=true;
  view.onloadeddata=()=>{
   if(voicePreview!==p||p.stream!==stream||!view.isConnected||!view.videoWidth)return;
   p.ready=true;$('[data-camera-confirm]',dialog).disabled=false;
  };
  view.srcObject=stream;
  view.play().catch(()=>{
   if(voicePreview!==p||p.stream!==stream||!view.isConnected)return;
   discardCamera(p);p.message='Не удалось открыть предпросмотр. Попробуйте ещё раз.';previewContent();
  });
 }
}
function voiceConfirm(){
 const p=voicePreview;
 if(!p||p.loading||p.stream&&!p.ready)return;
 const stream=p.stream;
 if(p.direction==='current'&&(!stream||p.sid!==voiceModel.call?.sid))return;
 if(p.incoming&&voiceModel.incoming?.sid!==p.sid)return;
 const view=$('[data-local-camera]',dialog);
 if(view)view.srcObject=null;
 p.stream=null;voicePreview=null;
 dismiss();
 let key=p.key;
 const guest=p.incoming?.channel&&rooms[key]?.kind!=='voice';
 if(guest){
  key='guest'+p.sid;
  rooms[key]={name:p.incoming.title||'Голосовой канал',kind:'voice',people:[personIndex(p.incoming)],
   messages:[],guest:{id:p.incoming.id,sid:p.sid}};
 }
 const ok=p.direction==='current'||beginVoice(key,!!stream,p.incoming,p.ids);
 if(guest&&!ok)delete rooms[key];
 const call=voiceModel?.call;
 if(stream&&(!ok||!call||!voiceActions.camera(stream,call.sid))){
  stream.getTracks().forEach(t=>t.stop());
  if(ok)toast('Не удалось включить камеру');
 }
 if(ok&&call&&p.mic)voiceActions.mic(true);
}
function voiceDismiss(){
 if(S.dialog==='voicePrivacy')window.FrameVoicePrivacy.clear($('.voice-privacy',dialog));
 if(voiceClosing)return;
 voiceClosing=true;
 const preview=voicePreview;
 voicePreview=null;
 discardCamera(preview);
 voiceSwitch=null;voiceDialList=null;voiceOptions=null;
 try{
  if(preview?.incoming&&preview.sid===voiceModel?.incoming?.sid){
   voiceDeclined=preview.sid;
   voiceActions.decline();
  }else if(S.dialog==='outgoing'&&voiceModel?.call?.phase==='outgoing'){soundLeaveSelf();voiceActions.hangup();}
 }finally{voiceClosing=false;}
}
function voiceCloseDialog(){
 if(voiceClosing)return;
 voiceClosing=true;
 try{dismiss();}finally{voiceClosing=false;}
}
function outgoing(key,video,offline){
 const r=rooms[key];
 present('outgoing',offline?'Сейчас не в сети':video?'Видеозвонок':'Аудиозвонок',`<div class="outgoing">
  ${threadImage(key,88)}<h2>${esc(r.name)}</h2><p>${offline?'Попробуйте позже или напишите сообщение.':'Вызываем…'}</p>
  ${offline?`<button class="btn primary" ${act('room',key)}>${icon('MessageSquare',17)}Написать</button>`:
  `<button class="btn halt" ${act('close')}>${icon('PhoneOff',18)}Отменить</button>`}
 </div>`,'','form-sheet');
}
function requestCall(key,video=false,selected=null){
 const r=rooms[key];
 if(!voiceRoom(r)||r.retired)return;
 if(!voiceActions||!api.voice()){toast('Откройте профиль для звонка');return;}
 if(inCall(key)){room(key);return;}
 if(r.kind==='voice'&&voiceOpenChannel(key)?.count>=6){toast('Канал заполнен. В разговоре уже 6 человек.');return;}
 if(voiceModel.incoming)return;
 if(S.call){
  voiceSwitch={key,video};
  present('switchCall','Перейти в другой разговор?',`<p class="hint">Вы покинете «${esc(rooms[S.call.key].name)}» и перейдёте в «${esc(r.name)}».${S.share?.callSid?' Показ в этом разговоре завершится.':S.share?' Показ продолжится для прежних зрителей.':''}</p>`,actions('switchCall','Перейти'),'form-sheet');
  return;
 }
 const ids=selected||voiceCandidates(key);
 if(r.kind!=='voice'){
  if(!ids.length){outgoing(key,video,true);return;}
  if(ids.length>5){selectVoiceGroup(key,video);return;}
 }
 if(video){dialPreview(key,'out',null,ids);return;}
 dismiss();beginVoice(key,false,null,ids);
}
function voiceCandidates(key){
 const members=new Set(rooms[key]?.people||[]);
 return friends.filter(i=>members.has(i)&&online(i));
}
function beginVoice(key,video,incoming,ids){
 const r=rooms[key],control=api.voice();
 if(!voiceRoom(r)||r.retired||!control||S.call)return false;
 voiceIntent={key,direction:incoming&&!incoming.redirected?'in':'out',video:video||!!incoming?.video};
 try{
  if(incoming)return voiceActions.accept();
  if(r.kind==='voice'){
   const open=voiceOpenChannel(key);
   if(open?.via)return control.joinGroup(open.id,open.sid,open.roomKey,r.name);
   if(open)return control.join(open.id,open.sid);
   if(r.guest||r.retired)return false;
   return control.channel(chatAddress(key),r.name,voiceUids(key),r.friendsOpen===true);
  }
  const valid=voiceCandidates(key);
  if(!ids?.length||ids.some(i=>!valid.includes(i))){toast('Кто-то из друзей вышел из сети. Выберите участников заново.');return false;}
  return voiceActions.call(ids.map(i=>people[i].uid),r.kind==='direct'?'':r.name,video,chatAddress(key),r.kind==='direct');
 }finally{
  voiceIntent=null;
  if(!voiceModel.call&&!voiceModel.error)toast('Не удалось начать звонок. Проверьте подключение.');
 }
}
function leaveVoice(){if(S.call){soundLeaveSelf();voiceActions.hangup();}}
function toggleVideo(){
 if(!S.call)return;
 if(S.cam)voiceActions.camera(null,S.call.sid);
 else if(!dialog.open)dialPreview(S.call.key,'current');
}
function toggleMic(){
 if(!S.call)return;
 const enable=!S.mic&&!voiceModel.busy;
 if(enable&&voiceModel.deaf)voiceActions.deafen(false);
 if(voiceModel.mic!==enable||voiceModel.busy)voiceActions.mic(enable);
}
function toggleEars(){if(S.call)voiceActions.deafen(!voiceModel.deaf);}


// Reuse each video element while pinning tiles or updating the chat DOM.
// Speaking changes touch only the corresponding status and waveform.
function paintSpeakers(){
 for(const el of $$('.channel-person[data-seated]')){
  const i=+el.dataset.seated;
  el.classList.toggle('says',!!voicePeer(i)?.speaking&&!voiceMuted(i));
 }
 for(const tile of $$('.tile[data-camera]')){
  const i=+tile.dataset.camera;
  tile.classList.toggle('says',!!voicePeer(i)?.speaking&&!voiceMuted(i));
 }
 for(const el of $$('[data-voice-person]',dialog)){
  const status=voiceMemberStatus(+el.dataset.voicePerson);
  const text=$('small',el);if(text.textContent!==status)text.textContent=status;
 }
}
function updateVoicePrivacy(){
 const call=voiceModel?.call;
 if(!call)return;
 const privacy=window.FrameVoicePrivacy;
 privacy.shield($('.call-heading [data-do="voicePrivacy"]'),call,icon);
 if(S.dialog==='voicePrivacy')privacy.draw($('.voice-privacy',dialog),call);
}
function releaseFeed(i,v){
 v.pause();v.srcObject=null;v.remove();voiceFeeds.delete(i);
}
function renderVoice(){
 if(voiceDestroyed)return;
 distributePresence();
 updateVoicePrivacy();
 const keep=new Set();
 for(const el of $$('.tile[data-camera]')){
  const i=+el.dataset.camera,p=voicePeer(i);
  const stream=i===SELF?voiceModel?.call?.camera:p?.phase==='active'&&p.camera;
  el.classList.toggle('camera',!!stream);el.classList.toggle('sound',!stream);
  if(!stream)continue;
  keep.add(i);
  let v=voiceFeeds.get(i);
  if(!v){
   v=document.createElement('video');v.className='feed'+(i===SELF?' mirror':'');
   v.muted=true;v.autoplay=true;v.playsInline=true;voiceFeeds.set(i,v);
  }
  if(v.parentElement!==el)el.prepend(v);
  if(v.srcObject!==stream)v.srcObject=stream;
  if(v.paused)v.play().catch(()=>{});
 }
 for(const [i,v] of voiceFeeds)if(!keep.has(i))releaseFeed(i,v);
 paintSpeakers();
 const call=voiceModel?.call;
 if(call?.channel&&call.owner&&call.roomKey&&S.call){
  const key=S.call.key;
  const ids=rooms[key]&&chatAddress(key)===call.roomKey?voiceUids(key):[];
  const open=rooms[key]?.friendsOpen===true&&chatAddress(key)===call.roomKey;
  const next=[call.sid,open,...ids].join(':');
  if(next!==voiceAudience){voiceAudience=next;api.voice()?.audience(call.roomKey,ids,open);}
 }
 if(S.dialog==='voiceInvite'||S.dialog==='voiceGroup')refreshVoiceInvite();
}
function queueVoiceRender(){
 if(voiceRenderPending)return;
 voiceRenderPending=true;
 queueMicrotask(()=>{
  voiceRenderPending=false;
  if(!voiceDestroyed&&!signal.aborted)render();
 });
}
function voiceKey(profile){
 const i=personIndex(profile),address=profile.roomKey;
 const k=address&&chatLookup(address);
 if(profile.channel&&!k){
  // A non-owner invites by ticket. Reuse a known channel only when its
  // live session and local membership match, never by its display name.
  const local=Object.keys(rooms).find(key=>rooms[key].kind==='voice'&&!rooms[key].guest&&
   rooms[key].people.includes(i)&&findChannel(key)?.sid===profile.sid);
  if(local)return local;
 }
 return k&&voiceRoom(rooms[k])&&rooms[k].people.includes(i)?k:dm(i);
}
function voiceUpdate(model,control,command=''){
 if(command==='destroy'){voiceDispose();return;}
 if(signal.aborted||!model)return;
 voiceDestroyed=false;
 const previous=voiceModel;
 voiceModel=model;voiceActions=control;
 soundVoice(model);
 const {call,incoming}=model;
 if(model.error&&model.error!==previous?.error){
  if(S.dialog==='voiceSettings')voiceSettingsError(model.error);
  else toast(model.error);
 }
 if(previous?.incoming&&previous.incoming.sid!==incoming?.sid){
  const ring=previous.incoming;
  if(call?.sid!==ring.sid&&voiceForwarded!==ring.sid){
   recordCall({key:voiceIncomingKey,type:voiceDeclined===ring.sid?'declined':'missed',video:ring.video});
   queueVoiceRender();
  }
  if(ring.waiting)queueVoiceRender();
  voiceDeclined='';voiceForwarded='';voiceIncomingKey='';
  if(voicePreview?.incoming?.sid===ring.sid){
   discardCamera(voicePreview);voicePreview=null;voiceCloseDialog();
  }
 }
 if(incoming&&incoming.sid!==previous?.incoming?.sid){
  voiceIncomingKey=voiceKey(incoming);
  if(incoming.waiting)queueVoiceRender();
  else{
   if(dialog.open)dismiss();
   dialPreview(voiceIncomingKey,'in',incoming);
  }
 }
 if(!call&&S.call){
  const prev=S.call;
  if(!incoming?.redirected)recordCall({key:prev.key,type:prev.direction,start:prev.connected?prev.start:0,video:prev.video});
  S.call=null;S.mic=false;S.cam=false;S.ears=true;S.spot=null;
  if(draft?.callSid===prev.sid){
   qualityEditor=null;dismiss();
   if(draft?.callSid===prev.sid)cancelShareDialog();
  }
  if(rooms[prev.key]?.guest){
   if(S.room===prev.key){S.room='';if(roomOpen())S.view='channels';}
   delete rooms[prev.key];
  }
  S.miniCall=false;S.callChat=false;S.focus=false;voiceRoster='';voiceAudience='';voicePeers.clear();
  if(['outgoing','callList','voiceInvite','switchCall','voicePrivacy'].includes(S.dialog)||voicePreview?.direction==='current'){
   discardCamera(voicePreview);voicePreview=null;voiceSwitch=null;voiceCloseDialog();
  }
  for(const [i,v] of voiceFeeds)releaseFeed(i,v);
  queueVoiceRender();
 }
 if(command==='settings')return voiceSettings();
 if(command==='choose')return chooseCall();
 if(!call)return;
 updateVoicePrivacy();
 const fresh=!S.call||S.call.sid!==call.sid;
 if(fresh){
  const contact=call.peers[0];
  const target=call.roomKey&&chatLookup(call.roomKey);
  const key=voiceIntent?.key||(voiceRoom(rooms[target])&&target)||(contact?dm(personIndex(contact)):S.room);
  if(!rooms[key])return;
  S.call={sid:call.sid,key,start:Date.now(),connected:false,direction:voiceIntent?.direction||'out',
   video:!!voiceIntent?.video||call.video,others:[],channel:call.channel};
  S.miniCall=false;S.spot=null;
  S.callChat=rooms[key].kind==='group'&&innerWidth>=1270&&(!stream(key)||innerWidth>=1400);
 }
 if(call.startedAt){S.call.start=call.startedAt;S.call.connected=true;}
 S.mic=model.mic&&!model.deaf;S.cam=!!call.camera;S.ears=!model.deaf;
 voicePeers.clear();
 for(const p of call.peers){
  const i=personIndex(p);
  // A temporary guest initially has no profile, until both sides have
  // authenticated the pair and exchanged their ready messages.
  if(!people[i].friend&&p.phase==='active'&&people[i].name==='Участник'){
   Object.assign(people[i],{name:p.name,display:p.name,face:p.face});
  }
  voicePeers.set(i,p);
 }
 S.call.others=[...voicePeers.keys()];
 if(S.spot!=null&&S.spot!==SELF&&!voicePeers.has(S.spot))S.spot=null;
 if(S.cam||call.peers.some(p=>p.camera))S.call.video=true;
 const next=JSON.stringify([call.sid,call.phase,call.host,call.owner,call.canInvite,call.free,model.mic,model.muted,model.deaf,model.busy,
  model.needsResume,S.cam,...call.peers.map(p=>[p.id,p.name,p.face,p.phase,p.kickToken,p.muted,p.deaf,!!p.camera])]);
 const changed=voiceRoster!==next;voiceRoster=next;
 if(command==='open'||S.dialog==='outgoing'&&call.phase!=='outgoing'){
  if(call.phase==='outgoing')outgoing(S.call.key,S.call.video,false);
  else{
   if(S.dialog==='outgoing')voiceCloseDialog();
   room(S.call.key);
  }
 }else if(changed){
  if(S.dialog==='callList')callMembers();
  if(S.dialog==='voiceInvite')refreshVoiceInvite();
  queueVoiceRender();
 }else paintSpeakers();
}
function voiceDispose(){
 soundVoice(null);
 voiceDestroyed=true;
 discardCamera(voicePreview);voicePreview=null;voiceIntent=null;voiceSwitch=null;voiceOptions=null;
 for(const [i,v] of voiceFeeds)releaseFeed(i,v);
 voicePeers.clear();voiceModel=null;voiceActions=null;
 voiceRoster='';voiceAudience='';voiceIncomingKey='';voiceDeclined='';voiceForwarded='';voiceDialList=null;
 S.call=null;S.mic=false;S.cam=false;S.ears=true;S.spot=null;
}


function selectVoiceGroup(key,video){
 voiceDialList={key,video};
 showVoicePicker(true);
}
function showVoicePicker(group=false){
 if(!group&&!voiceSeats())return;
 S.selected=new Set();
 const limit=group?5:voiceSeats();
 const caption=group?'Выберите до пяти друзей из этой беседы.':'Каждый участник может пригласить своих друзей. Приглашение не открывает переписку или показ экрана.';
 present(group?'voiceGroup':'voiceInvite',group?'Участники разговора':'Пригласить в разговор',
  `<p class="notice">${caption}</p>${queryField('Найти друга')}<div id="results" class="picker-list scroll"></div>`,
  actions('addToVoice',group?'Далее':'Пригласить',true,'close','primary',`<small id="seatCount">0 из ${limit}</small>`),'picker');
 refreshVoiceInvite();
}
function refreshVoiceInvite(){
 if(!['voiceGroup','voiceInvite'].includes(S.dialog)||!$('#results',dialog))return;
 const group=S.dialog==='voiceGroup';
 if(group&&!voiceDialList)return;
 const space=group?5:voiceSeats();
 const ids=group?voiceCandidates(voiceDialList.key):friends.filter(i=>online(i)&&!voicePeers.has(i));
 const valid=new Set(ids);
 let n=0;
 for(const i of S.selected){
  if(!valid.has(i)||n>=space)S.selected.delete(i);
  else n++;
 }
 const query=$('#query',dialog).value;
 const html=ids.filter(i=>matches([people[i].display,people[i].tag],query)).map(i=>{
  const selected=S.selected.has(i);
  return `<button class="listline" ${act('voicePick',i)} aria-pressed="${selected}" ${!selected&&n>=space?'disabled':''}>
    ${ava(i,36,true)}<span class="friend-info"><b>${displayName(i)}</b><small>${esc(people[i].status)}</small></span>${selectLine(i,selected)}</button>`;
 }).join('')||empty('Нет доступных друзей',query?'Попробуйте другое имя.':'Дождитесь, пока друзья появятся в сети.');
 const results=$('#results',dialog);
 if(results.innerHTML!==html){
  const focus=root.activeElement?.dataset,top=results.scrollTop;
  results.innerHTML=html;results.scrollTop=top;
  if(focus?.do==='voicePick')$(`[data-val="${+focus.val}"]`,results)?.focus({preventScroll:true});
 }
 $('#submit',dialog).disabled=!n||n>space;
 $('#seatCount',dialog).textContent=space?`Выбрано ${n} из ${space}`:'Нет свободных мест';
}
function voiceInput(el){
 if(el.id==='query'&&['voiceInvite','voiceGroup'].includes(S.dialog)){refreshVoiceInvite();return true;}
 if(el.id==='query'&&S.dialog==='newCall')return true;
 if(el.dataset?.gain!=null&&S.dialog==='callList'){
  const p=voicePeer(+el.dataset.gain);
  if(p?.id&&p.phase==='active')voiceActions.volume(p.id,+el.value/100);
  el.nextElementSibling.textContent=el.value+'%';el.style.setProperty('--fraction',el.value/2+'%');
  el.setAttribute('aria-valuetext',el.value+'%');return true;
 }
 if(el.id==='voiceMicVolume'&&voiceOptions){
  voiceOptions.micVolume=+el.value;el.style.setProperty('--fraction',el.value/2+'%');
  $('#voiceMicLevel').textContent=el.value+'%';
  el.setAttribute('aria-valuetext',el.value==='0'?'0%, без звука':el.value+'%');return true;
 }
 if(el.id==='voiceThreshold'&&voiceOptions){
  voiceOptions.threshold=+el.value;el.style.setProperty('--fraction',el.value+'%');
  $('#voiceLevel').textContent=el.value==='0'?'Авто':el.value+'%';
  el.setAttribute('aria-valuetext',$('#voiceLevel').textContent);return true;
 }
 return false;
}
function voiceSettingsError(message){
 const box=$('#voiceSettingsError',dialog);
 if(!box||S.dialog!=='voiceSettings')return;
 box.textContent=message;box.hidden=!message;
 if(message)box.scrollIntoView({block:'nearest'});
}
async function voiceSettings(){
 if(!voiceActions||!voiceModel)return toast('Откройте профиль для настройки звука');
 const options=voiceOptions={micVolume:100,...voiceModel.settings};
 const device=(id,label)=>`<label class="camera-device">${label}<select id="${id}" disabled><option>По умолчанию</option></select></label>`;
 const switches=[['noise','AudioLines','Шумоподавление'],['echo','Volume2','Эхоподавление'],
  ['agc','Mic','Автогромкость микрофона'],['ptt','MicOff','Говорить по нажатию','Удерживайте Ctrl + Пробел']];
 const actual=voiceActions.processing();
 const level=options.threshold?options.threshold+'%':'Авто';
 present('voiceSettings','Голос и звук',`<div class="audio-prefs">
  ${device('voiceIn','Микрофон')}${device('voiceOut','Вывод звука')}
  <div class="mic-volume">
   <div class="volume-line"><label for="voiceMicVolume">Громкость микрофона</label><output id="voiceMicLevel" for="voiceMicVolume"></output></div>
   <input type="range" id="voiceMicVolume" min="0" max="200" value="${options.micVolume}">
   <div class="mic-scale"><span>0%</span><button type="button" id="voiceMicReset" aria-label="Вернуть громкость микрофона на 100%">100%</button><span>200%</span></div>
  </div>
  <div class="voice-switches">${switches.map(([key,sym,name,note])=>{
   if(actual&&key!=='ptt'&&actual[key]!==options[key]){
    note=actual[key]==null?'Устройство не сообщает состояние':actual[key]?'Сейчас включено':'Сейчас выключено';
   }
   return compactRadio(sym,name,note,options[key],'voice-'+key);
  }).join('')}</div>
  <div class="volume-line"><label for="voiceThreshold">Порог микрофона</label><output id="voiceLevel" for="voiceThreshold">${level}</output></div>
  <input id="voiceThreshold" min="0" max="100" type="range" value="${options.threshold}" aria-valuetext="${level}" style="--fraction:${options.threshold}%">
  <small>При нуле порог определяется автоматически. Чем выше значение, тем громче нужно говорить.</small>
  <small id="voiceSettingsError" class="danger-text" role="alert" hidden></small></div>`,
  actions('voiceSave','Сохранить'),'form-sheet');
 const volume=$('#voiceMicVolume',dialog);
 voiceInput(volume);
 $('#voiceMicReset',dialog).onclick=()=>{volume.value=100;voiceInput(volume);};
 try{
  const list=await voiceActions.devices();
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  for(const [selector,items,key] of [['#voiceIn',list.inputs,'input'],['#voiceOut',list.outputs,'output']]){
   const select=$(selector,dialog);
   select.replaceChildren(new Option('По умолчанию',''));
   for(const item of items)if(item.deviceId)select.add(new Option(item.label||'Устройство '+select.options.length,item.deviceId));
   if(options[key]&&!items.some(o=>o.deviceId===options[key]))select.add(new Option('Ранее выбранное устройство',options[key]));
   select.value=options[key];select.disabled=select.options.length<2;
   select.title=select.selectedOptions[0].text;
   select.onchange=()=>{options[key]=select.value;select.title=select.selectedOptions[0].text;};
  }
 }catch{if(voiceOptions===options)voiceSettingsError('Не удалось получить список устройств. Текущий выбор сохранён.');}
}
async function saveVoiceSettings(button){
 const options=voiceOptions;
 if(!options||button.disabled)return;
 const form=$('.audio-prefs',dialog);
 button.disabled=true;form.inert=true;voiceSettingsError('');
 try{
  const ok=await voiceActions.configure(options);
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  if(ok){dismiss();toast('Настройки звука сохранены');}
  else voiceSettingsError(voiceModel.error||'Не удалось применить настройки звука. Проверьте выбранные устройства.');
 }catch{if(voiceOptions===options)voiceSettingsError('Не удалось применить настройки звука. Повторите попытку.');}
 finally{button.disabled=false;form.inert=false;}
}
function voiceAction(a,v,button){
 switch(a){
 case 'connectCaller':
 case 'declineCaller':{
  const ring=voiceModel?.incoming;
  if(!ring?.waiting||ring.sid!==v)break;
  const connect=a==='connectCaller';
  if(connect)voiceForwarded=v;else voiceDeclined=v;
  if(voiceActions.answerWaiting(v,connect)&&connect)toast('Приглашение отправлено. Ждём подтверждения.');
  break;
 }
 case 'join':requestCall(v);break;
 case 'video':requestCall(v,true);break;
 case 'cam':toggleVideo();break;
 case 'startVideo':voiceConfirm();break;
 case 'previewCam':{
  const p=voicePreview;
  if(!p)break;
  if(p.stream||p.loading){discardCamera(p);p.message='';previewContent();}
  else openPreviewCamera(p,p.device);
  break;
 }
 case 'previewMic':if(voicePreview){voicePreview.mic=!voicePreview.mic;previewContent();}break;
 case 'minCall':if(S.call.channel||!isPrivate())navigate('channels');else if(!stream())room(S.call.key,true);else navigate('calls');break;
 case 'spot':if(listeners().length>1){S.spot=S.spot===+v?null:+v;render();}break;
 case 'layout':S.spot=S.spot==null?listeners()[0]:null;render();break;
 case 'missed':S.missed=!S.missed;render();break;
 case 'newCall':chooseCall();break;
 case 'dialContact':case 'dial':requestCall(dm(+v));break;
 case 'mic':toggleMic();break;
 case 'ears':toggleEars();break;
 case 'leave':leaveVoice();break;
 case 'callList':callMembers();break;
 case 'switchCall':{
  if(!voiceSwitch)break;
  const {key,video}=voiceSwitch;
  dismiss();leaveVoice();requestCall(key,video);break;
 }
 case 'historyCalls':historyCalls();break;
 case 'accept':if(S.dialog!=='incoming')return false;voiceConfirm();break;
 case 'decline':if(S.dialog!=='incoming')return false;dismiss();break;
 case 'voiceSettings':voiceSettings();break;
 case 'voicePrivacy':
  if(voiceModel?.call){
   present('voicePrivacy','Защита звонка','<section class="voice-privacy"></section>','','voice-security');
   updateVoicePrivacy();
  }
  break;
 case 'voiceSave':saveVoiceSettings(button);break;
 case 'voiceResume':voiceActions?.resume();break;
 case 'voice-echo':case 'voice-noise':case 'voice-ptt':case 'voice-agc':{
  const key=a.slice(6);
  if(!voiceOptions)break;
  const on=voiceOptions[key]=!voiceOptions[key];
  button.setAttribute('aria-checked',String(on));$('.toggle',button).classList.toggle('on',on);break;
 }
 case 'voiceInvite':showVoicePicker();break;
 case 'voicePick':S.selected.has(+v)?S.selected.delete(+v):S.selected.add(+v);refreshVoiceInvite();break;
 case 'addToVoice':{
  refreshVoiceInvite();
  if(!S.selected.size)break;
  if(S.dialog==='voiceGroup'){
   const {key,video}=voiceDialList,ids=[...S.selected];
   dismiss();requestCall(key,video,ids);break;
  }
  if(S.dialog==='voiceInvite'&&voiceActions.invite([...S.selected].map(i=>people[i].uid)))dismiss();
  break;
 }
 default:return false;
 }
 return true;
}
