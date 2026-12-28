// Lumo's views are projections of the real call. Keep camera streams out
// of the chat model, its history and the DOM used for screen sharing.
let voiceModel=null,voiceActions=null,voiceIntent=null,voicePreview=null,voiceSwitch=null;
let voiceRenderPending=false,voiceClosing=false,voiceAudience='',voiceRoster='',voiceOptions=null;
let voiceDialList=null,voiceDeclined='',voiceForwarded='',voiceIncomingKey='',voiceDestroyed=false;
const voiceFeeds=new Map(),voicePeers=new Map();
const inCall=(k=S.room)=>!!S.call&&S.call.key===k;
const privateCallRoom=r=>r?.kind==='direct'||r?.kind==='group';
const voiceRoom=r=>privateCallRoom(r)||r?.kind==='voice';
const meshPerson=i=>!!api.voice()?.mesh?.(people[i]?.uid);
const meshRoom=k=>rooms[k]?.kind==='direct'&&meshPerson(rooms[k].dm);
const meshCall=()=>!!voiceModel?.call?.mesh;
const voiceUids=k=>[...new Set((rooms[k]?.people||[]).filter(i=>!meshPerson(i)).map(i=>people[i]?.uid).filter(uid=>uid&&uid!==people[SELF]?.uid))];
const voiceOpenChannel=k=>findChannel(k);
const voiceSeats=()=>voiceModel?.call?.canInvite&&voiceModel.call.phase==='active'?voiceModel.call.free:0;
const voicePeer=i=>i===SELF?voiceModel:voicePeers.get(i);
const voiceMuted=i=>!!voicePeer(i)?.muted||!!voicePeer(i)?.deaf;
const joinWithMic=()=>S.call?!!S.mic:!S.initialMute;
function listeners(k=S.room){
 if(inCall(k))return [...S.call.others,SELF];
 return rosterFor(k).map(p=>p.i).filter(i=>i!=null);
}
const levels=()=>'<span class="speaking" aria-label="Говорит"><i></i><i></i><i></i><i></i><i></i></span>';
function dialTools(k){
 if(meshRoom(k))return `<div class="dial-tools">${ib('join','Phone',window.frameRoomFriends?'Аудиозвонок':'Аудиозвонок Mesh',k,'phone-link',20)}</div>`;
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
function joiningPeople(){
 if(!inCall()||!voiceModel?.call?.awaitingRoster)return;
 const entry=findChannel(S.call.key);
 if(entry?.sid!==S.call.sid||entry.id!==voiceModel.call.host)return;
 return rosterFor(S.call.key,entry).slice(1);
}
function callMembers(){
 const preview=joiningPeople();
 const members=preview?[...preview,SELF]:listeners(),active=inCall();
 const rows=members.map(i=>{
  if(typeof i==='object')return '<div class="listline voice-person">'+channelFace(i,40)+
   '<span class="friend-info"><b class="truncate">'+esc(i.name)+'</b><small>Подключение…</small></span></div>';
  const p=voicePeer(i),level=Math.round(100*(p?.volume??1));
  const gain=active&&i!==SELF&&p?.phase==='active'
   ?`<label class="member-volume">${icon('Volume2',17)}<input type="range" data-gain="${i}" min="0" max="200" value="${level}" aria-label="Громкость · ${nameOf(i)}" style="--fraction:${level/2}%"><output>${level}%</output></label>`:'';
  return `<div class="listline voice-person" data-voice-person="${i}">
    <button class="participant-identity" ${participantTrigger(i,active?'members':'roster')}>${ava(i,40)}
    <span class="friend-info"><b class="truncate">${i===SELF?'Вы':displayName(i)}</b><small>${active?voiceMemberStatus(i):'В разговоре'}</small></span></button>${gain}</div>`;
 }).join('');
 present('callList','В разговоре · '+members.length,`<div class="picker-list scroll">${rows}</div>`,
  active&&!meshCall()?`<button class="btn primary" ${act('voiceInvite')} ${voiceSeats()?'':'disabled'}>${icon('UserRoundPlus',17)}Пригласить</button>`:'','picker');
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
function videoGrid(small=false,offers=[]){
 const preview=!small&&joiningPeople();
 if(preview?.length){
  const n=preview.length+1;
  const cards=preview.map((p,i)=>'<div class="tile sound tone-'+((p.i??i+1)%6)+'">'+channelFace(p,94)+
   '<span class="camera-wait">Подключение…</span><span class="tile-id"><b class="truncate">'+esc(p.name)+'</b></span></div>');
  return '<div class="video-grid count-'+n+'" style="--cols:'+(n>=5?3:2)+'">'+cards.join('')+tile(SELF)+'</div>';
 }
 const ids=listeners(),n=ids.length,cap=small?5:6;
 if(!n)return '';
 if(small&&S.spot!=null&&ids.includes(S.spot))ids.unshift(...ids.splice(ids.indexOf(S.spot),1));
 const cards=offers.map(item=>screenCard(item)).join('');
 if(S.spot!=null&&!small&&n>1)return `<div class="speaker-grid">${tile(S.spot)}<div class="strip">${cards}${ids.filter(i=>i!==S.spot).map(id=>tile(id)).join('')}</div></div>`;
 if(cards){
  const count=n+offers.length;
  return `<div class="video-grid with-screens count-${count}" style="--cols:${count>=5?3:2}">${cards}${ids.map(id=>tile(id)).join('')}</div>`;
 }
 return `<div class="${small?'filmstrip':'video-grid'} count-${n}" style="--cols:${n>=5?3:n===1?1:2}">${ids.slice(0,n>cap?cap-1:cap).map(id=>tile(id,small)).join('')}${n>cap?`<button class="tile more-tile" ${act('callList')}>+${n-cap+1}</button>`:''}</div>`;
}
function callHeading(){
 const r=here();
 return `<header class="call-heading">
 ${r.g!=null||S.call.channel?ib('collapse','PanelLeftOpen','Открыть список каналов','','open-side',20):''}
 ${ib('minCall','ChevronDown',S.call.channel?'Свернуть канал':'Свернуть звонок','','',23)}
 <button class="call-context" ${act('callList')}><b class="truncate">${r.kind==='direct'&&S.call.others.length>1?'Групповой звонок':esc(r.name)}</b><span><i></i>${S.call.connected?`<time data-start="${S.call.start}">${formatTime(S.call.start)}</time>`:'Подключение…'}</span></button><span class="grow"></span>
 <button ${act('callList','','Участники разговора')} class="party">${icon('UsersRound',18)} ${S.call.channel?rosterFor(S.call.key).length:1+S.call.others.filter(i=>voicePeer(i)?.phase==='active').length}</button>
 ${!activeShow(stream())&&listeners().length>1?ib('layout',S.spot!=null?'Grid2X2':'LayoutPanelTop',S.spot!=null?'Показать сетку':'Выделить участника') :''}
 ${window.FrameAndroid?.watchRoutes?ib('routeCall','Volume2','Вывод звука'):''}
 ${channelAlertButton(S.room)}
 ${meshCall()?ib('voicePrivacy',voiceModel.call.privacy.secure?'ShieldCheck':'Shield',window.frameRoomFriends?'Проверить соединение':'Защита звонка Mesh · Проверить соединение'):
  ib('voicePrivacy','Shield','Защита звонка')+ib('voiceSettings','Settings','Настройки звонка')}
 ${ib('focus',S.focus?'Minimize':'Maximize',S.focus?'Вернуть размер':'На весь экран (F)')}
 </header>`
}
function compactButtons(){
 return `<div class="compact-tools">${ib('mic',S.mic?'Mic':'MicOff',S.mic?'Выключить микрофон':'Включить микрофон','','',17)}${meshCall()||rooms[S.call.key].kind==='voice'?ib('ears',S.ears?'Headphones':'HeadphoneOff',S.ears?'Отключить звук':'Включить звук','','',18):ib('cam',S.cam?'Video':'VideoOff',S.cam?'Выключить камеру':'Включить камеру','','',18)}${ib('leave','PhoneOff','Выйти из разговора','','hang',16)}</div>`
}
function dockKey(action,sym,title,tip,tone=''){
 if(meshCall()&&['cam','share','stop','voiceInvite'].includes(action))return '';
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
 ${S.share?.room===S.call.key?dockKey('stop','ScreenShareOff','Остановить','Остановить показ','sharing'):dockKey('share','ScreenShare','Экран',window.frameRoomAndroid?'Показать экран телефона':'Показать окно, экран или сайт')}
 ${stream()?.joined?endWatchButton():''}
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
 if(meshCall())return `<div class="call-body">${videoGrid()}</div>${callDock()}`;
 const playing=activeShow(stream());
 return `<div class="call-body ${playing?'on-air':''}">${playing?`${screenSelector()}<div class="shared-frame"><div class="stage-media">${player()}</div></div>${videoGrid(true)}`:
   videoGrid(false,streamChoices())}</div>${callDock()}`
}
function lobby(){
 const entry=findChannel(S.room),list=rosterFor(S.room,entry),n=entry?.count||0,full=n>=6;
 return `<div class="voice-lobby"><div class="lobby-cover">${n?levels():icon('Headphones',31)}<h2>${esc(here().name)}</h2>
 ${channelAccessLabel(entry?.access?entry.access==='friends':here().friendsOpen)}
 <span>${n?countName(n)+' в разговоре':'В канале пока тихо'}</span>
 <div class="lobby-people">${list.map(p=>`<button ${p.i!=null?participantTrigger(p.i,'lobby'):'disabled'}>${channelFace(p,54)}<b class="truncate">${esc(p.name)}</b></button>`).join('')}</div>
 <div class="lobby-tools"><button class="btn primary" ${act('join',S.room)} ${full?'disabled':''}>${icon('Headphones',18)}${full?'Канал заполнен':'Войти в разговор'}</button>${full?'':ib('video','Video','Войти с видео',S.room,'lobby-video')}</div>
 <small>${joinWithMic()?'При входе включится микрофон':'Вы войдёте с выключенным микрофоном'}</small></div></div>`
}
function sharedStage(){
 const live=stream(),own=live.host===SELF,voice=here().kind==='voice';
 const media='<div class="stage-media">'+player()+'</div>';
 return `<div class="shared-wrap scroll ${activeShow(live)?'playing':''}"><div class="shared-box">${screenSelector()}${activeShow(live)?'<div class="shared-frame">'+media+'</div>':media}${streamInfo()}
 <div class="shared-controls">${voice?`<button class="identity" ${act('callList')}><span class="avatar-stack">${listeners().slice(0,4).map(id=>ava(id,32)).join('')}</span>${voiceOpenChannel(S.room)?.count||0} в разговоре</button>`:''}
 <span class="grow"></span>${own?`<button class="btn halt" ${act('stop')}>${icon('ScreenShareOff',18)}Остановить показ</button>`:live.joined?endWatchButton():''}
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
 if(p.incoming?.mesh||meshCall()||meshRoom(p.key))return;
 discardCamera(p);
 const epoch=p.epoch;
 p.loading=true;p.message='';p.device=device;
 previewContent();
 const current=()=>p===voicePreview&&p.epoch===epoch&&!voiceDestroyed;
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
   width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:24},...(device?{deviceId:{exact:device}}:globalThis.frameRoomAndroid?{facingMode:{ideal:'user'}}:{})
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
 const p=voicePreview={key,direction,ids,incoming,mic:!inProgress&&joinWithMic(),loading:false,message:'',epoch:0,stream:null,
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
 const caption=incoming?.mesh&&!window.frameRoomFriends?'Личный звонок · Mesh':incoming?incoming.group?(incoming.title||'Групповой звонок'):'Личный звонок':
  channel?'Голосовой канал':r.kind==='direct'?esc(people[r.dm].status):countName(r.people.length+1);
 const who=incoming?ava(personIndex(incoming),48):threadImage(key,44);
 const title=incoming?incoming.name:r.name;
 const info=`<div class="before-who">${who}<span><b class="truncate">${esc(title)}</b><small>${esc(caption)}</small></span></div>`;
 const controls=`${current?'':ib('previewMic',mic?'Mic':'MicOff',mic?'Войти без микрофона':'Войти с микрофоном','',mic?'':'off')}
  ${incoming?.mesh?'':ib('previewCam',cam?'Video':'VideoOff',cam?'Выключить камеру':'Открыть предпросмотр камеры','',cam?'':'off')}`;
 const image=stream?'<video muted autoplay playsinline class="feed mirror" data-local-camera></video>':ava(SELF,74);
 const stage=video?`${info}<div class="my-preview">${image}
  <span class="camera-local">${loading?'Подключаем камеру…':stream?'Предпросмотр · Видите только вы':'Камера выключена'}</span>
  <div>${controls}</div></div>`:
  `<div class="outgoing">${ava(personIndex(incoming),90)}<h2>${esc(title)}</h2><small>${esc(caption)}</small><div class="ring-tools">${controls}</div></div>`;
 const state=current?(stream?'Видео пока видно только вам':loading?'Подключаем камеру…':'Камера выключена'):
  (mic?'При входе включится микрофон':'Микрофон выключен')+' · '+(cam?'С видео':'Без видео');
 const warning=incoming?.group?'<p class="notice">В группе могут быть гости. При прямом подключении им может быть виден ваш IP-адрес.</p>':'';
 const start=current?'Включить камеру':incoming?.redirected?(cam?'Войти с видео':'Присоединиться'):incoming?cam?'Принять с видео':'Принять':channel?'Войти':'Позвонить';
 present(incoming?'incoming':'preview',heading,`<div class="before-call">${stage}
  <label class="camera-device" data-camera-list hidden>Камера<select></select></label>
  <div class="preview-state">${state}</div>${p.message?`<p class="notice" role="alert">${esc(p.message)}</p>`:''}${warning}</div>`,
  `<button class="btn ${incoming?'halt':'quiet'}" ${act(incoming?'decline':'close')}>${incoming?'Отклонить':'Отмена'}</button>
   <button class="btn primary" ${act(incoming?'accept':'startVideo')} data-camera-confirm ${loading||cam&&!p.ready||current&&!stream?'disabled':''}>${icon(cam?'Video':'Phone',18)}${start}</button>`,
  (video?'preview-sheet':'form-sheet')+(incoming&&!incoming.group&&!incoming.channel&&!incoming.redirected?' personal-incoming':''));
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
// Only the native alert associated with this exact pending call may respond.
function phoneCallAction(sid,action){
 if(!window.frameRoomAndroid||signal.aborted||!sid||voiceModel?.incoming?.sid!==sid||
    !voicePreview?.incoming||voicePreview.sid!==sid||S.dialog!=='incoming')return;
 if(action==='decline'){dismiss();return;}
 if(action!=='answer'||voiceModel.call)return;
 // Answering never turns on a camera. Android checks the microphone
 // permission independently once this exact invitation has been accepted.
 discardCamera(voicePreview);
 voiceConfirm();
 return true;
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
 const ok=p.direction==='current'||beginVoice(key,!!stream,p.incoming,p.ids,p.mic);
 if(guest&&!ok)delete rooms[key];
 const call=voiceModel?.call;
 if(stream&&(!ok||!call||!voiceActions.camera(stream,call.sid))){
  stream.getTracks().forEach(t=>t.stop());
  if(ok)toast('Не удалось включить камеру');
 }
 if(ok&&call&&p.direction!=='current'&&p.micChanged)S.initialMute=!p.mic;
}
function voiceDismiss(){
 if(S.dialog==='voiceSettings'||S.dialog==='routeCall')window.FrameAndroid?.watchRoutes?.(false);
 if(voiceMeter){clearTimeout(voiceMeter.timer);voiceMeter=null;}
 stopMicCheck();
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
   handledIncomingCall(preview.incoming);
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
 const unknown=offline&&api.state().discovery==='retry';
 present('outgoing',unknown?'Нет связи с сервером':offline?'Сейчас не в сети':video?'Видеозвонок':'Аудиозвонок',`<div class="outgoing">
  ${threadImage(key,88)}<h2>${esc(r.name)}</h2><p>${unknown?'Статус друга пока неизвестен. FrameRoom повторит подключение.':offline?'Попробуйте позже или напишите сообщение.':'Вызываем…'}</p>
  ${offline?`<button class="btn primary" ${act('room',key)}>${icon('MessageSquare',17)}Написать</button>`:
  `<button class="btn halt" ${act('close')}>${icon('PhoneOff',18)}Отменить</button>`}
 </div>`,'','form-sheet');
}
function requestCall(key,video=false,selected=null,callback=null){
 const r=rooms[key];
 if(!voiceRoom(r)||r.retired)return;
 if(meshOnly&&!meshRoom(key))return toast('В этой сборке доступны личные звонки Mesh.');
 if(!voiceActions||!api.voice()){toast('Откройте профиль для звонка');return;}
 if(voiceModel?.elsewhere){
  toast(voiceModel.taking?'Подключение…':'Чтобы продолжить разговор здесь, нажмите «Перейти» вверху.');return;
 }
 if(inCall(key)){room(key);return;}
 if(video&&meshRoom(key))return toast('В Mesh доступен только голосовой звонок.');
 if(r.kind==='voice'&&voiceOpenChannel(key)?.count>=6){toast('Канал заполнен. В разговоре уже 6 человек.');return;}
 if(voiceModel.incoming)return;
 if(S.call){
  voiceSwitch={key,video};
  present('switchCall','Перейти в другой разговор?',`<p class="hint">Вы покинете «${esc(rooms[S.call.key].name)}» и перейдёте в «${esc(r.name)}».${S.share?.callSid?' Показ в этом разговоре завершится.':S.share?' Показ продолжится для прежних зрителей.':''}</p>`,actions('switchCall','Перейти'),'form-sheet');
  return;
 }
 const ids=selected||voiceCandidates(key);
 if(r.kind!=='voice'){
  if(!ids.length){
   if(r.kind==='direct'&&backgroundDelivery.can(r.dm)){backgroundDelivery.dial(key,video,false,callback);return;}
   outgoing(key,video,true);return;
  }
  if(ids.length>5){selectVoiceGroup(key,video);return;}
  if(r.kind==='direct'&&ids.length===1&&ids[0]===r.dm&&!meshRoom(key)&&backgroundDelivery.canCheck(r.dm)){
   backgroundDelivery.dial(key,video,true,callback);return;
  }
 }
 if(video){dialPreview(key,'out',null,ids);return;}
 dismiss();beginVoice(key,false,null,ids);
}
function voiceCandidates(key){
 const members=new Set(rooms[key]?.people||[]);
 return friends.filter(i=>members.has(i)&&online(i)&&(rooms[key].kind==='direct'||!meshPerson(i)));
}
function beginVoice(key,video,incoming,ids,mic=joinWithMic(),wakeId){
 // Only local call/answer/join gestures reach this point. Repaints, an
 // incoming ring, camera changes and media reconnects cannot open input.
 const ok=openVoice(key,video,incoming,ids,mic,wakeId);
 if(ok&&mic&&voiceModel?.call&&!voiceModel.call.mesh)voiceActions.mic(true);
 return ok;
}
function openVoice(key,video,incoming,ids,mic,wakeId){
 const r=rooms[key],control=api.voice();
 if(!voiceRoom(r)||r.retired||!control||S.call||meshOnly&&!meshRoom(key))return false;
 voiceIntent={key,direction:incoming&&!incoming.redirected?'in':'out',video:video||!!incoming?.video};
 try{
  if(incoming){
   // accept() can synchronously replace voiceModel and clear incoming.
   const accepted=voiceActions.accept(mic);
   if(accepted)handledIncomingCall(incoming);
   return accepted;
  }
  if(r.kind==='voice'){
   const open=voiceOpenChannel(key);
   if(open?.via)return control.joinGroup(open.id,open.sid,open.roomKey,r.name);
   if(open)return control.join(open.id,open.sid);
   if(r.guest||r.retired)return false;
   return control.channel(chatAddress(key),r.name,voiceUids(key),r.friendsOpen===true);
  }
  const valid=voiceCandidates(key);
  if(!ids?.length||ids.some(i=>!valid.includes(i))){toast('Кто-то из друзей вышел из сети. Выберите участников заново.');return false;}
  return voiceActions.call(ids.map(i=>people[i].uid),r.kind==='direct'?'':r.name,video,chatAddress(key),r.kind==='direct',mic,wakeId);
 }finally{
  voiceIntent=null;
  if(!voiceModel.call&&!voiceModel.error)toast('Не удалось начать звонок. Проверьте подключение.');
 }
}
function leaveVoice(){if(S.call){soundLeaveSelf();voiceActions.hangup();}}
function toggleVideo(){
 if(!S.call||meshCall())return;
 if(S.cam)voiceActions.camera(null,S.call.sid);
 else if(!dialog.open)dialPreview(S.call.key,'current');
}
function toggleMic(){
 if(!S.call)return;
 const enable=!S.mic&&!voiceModel.busy;
 S.initialMute=!enable;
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
 const button=$('.call-heading [data-do="voicePrivacy"]');
 if(call.mesh){
  if(button){
   button.dataset.privacy=call.privacy.secure?'secure':'checking';
   button.setAttribute('aria-haspopup','dialog');
  }
  return;
 }
 const privacy=window.FrameVoicePrivacy;
 privacy.shield(button,call,icon);
 if(S.dialog==='voicePrivacy')privacy.draw($('.voice-privacy',dialog),call);
}
function releaseFeed(i,v){
 v.pause();v.srcObject=null;v.remove();voiceFeeds.delete(i);
}
function renderVoice(){
 if(voiceDestroyed)return;
 drawRoutes();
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
 if(call?.channel&&call.owner&&call.roomKey&&S.call&&!rooms[S.call.key]?.guest){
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
 const {call,incoming}=model;
 if(model.taking!==previous?.taking||model.elsewhere!==previous?.elsewhere)queueVoiceRender();
 backgroundDelivery.voiceState(call);
 soundVoice(backgroundDelivery.approved(incoming)?{...model,incoming:null}:model);
 if(call||incoming)stopMicCheck();
 if(!!call!==!!previous?.call)globalThis.FrameAndroid?.keepCallAwake(!!call);
 if(model.error&&model.error!==previous?.error){
  if(S.dialog==='voiceSettings')voiceSettingsError(model.error);
  else toast(model.error);
 }
 if(previous?.incoming&&previous.incoming.sid!==incoming?.sid){
  const ring=previous.incoming;
  if(call?.sid!==ring.sid&&voiceForwarded!==ring.sid){
   recordCall({key:voiceIncomingKey,sid:ring.sid,type:voiceDeclined===ring.sid?'declined':'missed',video:ring.video});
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
  liveIncomingCall(incoming);
  if(incoming.waiting)queueVoiceRender();
  else{
   if(dialog.open)dismiss();
   dialPreview(voiceIncomingKey,'in',incoming);
   backgroundDelivery.onRing(incoming);
  }
 }
 if(!call&&S.call){
  const prev=S.call;
  if(!incoming?.redirected&&!model.transferred)recordCall({key:prev.key,sid:prev.sid,type:prev.direction,answered:prev.answered,start:prev.connected?prev.start:0,video:prev.video});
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
  if(['outgoing','callList','voiceInvite','switchCall','voicePrivacy','routeCall'].includes(S.dialog)||voicePreview?.direction==='current'){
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
  let key=voiceIntent?.key||(voiceRoom(rooms[target])&&target);
  if(!key&&call.moved&&call.channel){
   key='guest'+call.sid;
   rooms[key]={name:call.title||'Голосовой канал',kind:'voice',people:call.peers.map(personIndex),
    messages:[],guest:{id:call.host,sid:call.sid}};
  }
  if(!key)key=contact?dm(personIndex(contact)):S.room;
  if(!rooms[key])return;
  S.call={sid:call.sid,key,start:Date.now(),connected:false,direction:voiceIntent?.direction||(call.moved&&!call.owner?'in':'out'),
   video:!!voiceIntent?.video||call.video,others:[],channel:call.channel};
  S.miniCall=false;S.spot=null;
  S.callChat=rooms[key].kind==='group'&&innerWidth>=1270&&(!stream(key)||innerWidth>=1400);
 }
 // Answer and media readiness are separate events. Preserve the answer
 // if the other person hangs up before the protected tracks become active.
 if(call.phase==='connecting'||call.phase==='active')S.call.answered=true;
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
 const next=JSON.stringify([call.sid,call.phase,call.host,call.owner,call.awaitingRoster,call.canInvite,call.free,model.mic,model.muted,model.deaf,model.busy,
  model.needsResume,S.cam,...call.peers.map(p=>[p.id,p.name,p.face,p.phase,p.admitted,p.kickToken,p.muted,p.deaf,!!p.camera])]);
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
 if(voiceMeter){clearTimeout(voiceMeter.timer);voiceMeter=null;}
 stopMicCheck();
 if(voiceModel?.call)globalThis.FrameAndroid?.keepCallAwake(false);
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
 const ids=group?voiceCandidates(voiceDialList.key):friends.filter(i=>online(i)&&!meshPerson(i)&&!voicePeers.has(i));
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
// The input and the speech gate share one dBFS scale. Volume is applied
// downstream, so changing gain must not move the input or threshold marker.
const micDb=(n,places=0)=>Number(n.toFixed(places)).toString().replace('-', '−').replace('.',',')+' дБ';
const micPosition=db=>Math.max(0,Math.min(100,(db+66)*100/66))+'%';
let voiceMeter=null;
function updateMicLevel(){
 const meter=voiceMeter;
 if(!meter||!voiceOptions)return;
 const {panel,gate,bar,value,state,threshold,auto}=meter;
 const sample=micCheck?micCheck.audio?.level?.():S.call&&!meshCall()?voiceActions?.level?.():null;
 const live=Number.isFinite(sample?.db);
 const db=live?sample.db:-100,manual=voiceOptions.threshold>0;
 const actual=Number.isFinite(sample?.thresholdDb)?sample.thresholdDb:null;
 const limit=manual?FrameVoiceAudio.thresholdDb(voiceOptions.threshold):
  S.call&&voiceModel?.settings?.threshold?null:actual;
 const label=micDb(limit??-47,manual?1:0);
 // While a call is live, only the proposed marker moves. Its actual gate
 // and device remain unchanged until the user explicitly saves.
 const passing=live&&sample.open,changed=S.call&&voiceOptions.threshold!==voiceModel?.settings?.threshold;
 const text=!live?S.call?'Нет входа':micCheck?'Подключение…':'Нет замера':
  db>=-1?'У пика':passing?'Звук проходит':voiceOptions.micVolume===0&&!S.call?'Без звука':
  db<=(actual??-100)?'Ниже порога':'Звук отсечён';
 const tone=!live?'idle':db>=-1?'peak':passing?'open':'quiet';
 if(panel.dataset.tone!==tone)panel.dataset.tone=tone;
 if(state.textContent!==text)state.textContent=text;
 const level=!live?'— дБ':db<=-100?'−∞ дБ':micDb(db);
 if(value.textContent!==level)value.textContent=level;
 if(meter.db!==db||meter.text!==text){
  meter.text=text;
  meter.db=db;bar.style.setProperty('--mic-level',micPosition(db));
  bar.setAttribute('aria-valuenow',String(Math.round(db)));bar.setAttribute('aria-valuetext',live?level+' · '+text:text);
 }
 if(meter.limit!==limit||meter.manual!==manual){
  meter.limit=limit;meter.manual=manual;
  panel.style.setProperty('--gate',micPosition(limit??-47));
  auto.setAttribute('aria-pressed',String(!manual));
  gate.setAttribute('aria-valuetext',manual?label:limit==null?'Автоматически':'Автоматически, '+label);
  if(threshold.textContent!==label)threshold.textContent=label;
 }
 const tip=changed?'В звонке новый порог начнёт действовать после сохранения.':
  manual?'Сдвигайте метку вправо, пока щелчки остаются слева, а речь проходит.':
  'Авто подстраивает порог под фон. Для ручной настройки сдвиньте метку на шкале.';
 if(meter.tip.textContent!==tip)meter.tip.textContent=tip;
}
function watchMicLevel(){
 const meter=voiceMeter;
 if(!meter)return;
 clearTimeout(meter.timer);
 if(!meter.panel.isConnected||voiceOptions!==meter.options||S.dialog!=='voiceSettings'){voiceMeter=null;return;}
 updateMicLevel();
 if(micCheck||S.call)meter.timer=setTimeout(watchMicLevel,65);
}
function mountMicLevel(options){
 if(voiceMeter)clearTimeout(voiceMeter.timer);
 const gate=$('#voiceThreshold',dialog),auto=$('#voiceAuto',dialog);
 voiceMeter={options,gate,auto,panel:$('.mic-signal',dialog),bar:$('#micCheckLevel',dialog),
  value:$('#micDb',dialog),state:$('#micGateState',dialog),threshold:$('#voiceLevel',dialog),tip:$('#micGateTip',dialog)};
 auto.onclick=()=>{gate.value=0;voiceInput(gate);};
 // The display marker follows the automatic threshold. Arrow adjustments
 // start from that mark, instead of jumping all the way to minimum.
 gate.onkeydown=e=>{
  if(+gate.value||!['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(e.key))return;
  e.preventDefault();
  const step=e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:1;
  gate.value=Math.max(1,Math.round(((voiceMeter.limit??-47)+66)/.54)+step);voiceInput(gate);
 };
 watchMicLevel();
}
function previewMicSettings(){
 if(micCheck)micCheck.audio.preview({threshold:voiceOptions.threshold,micVolume:voiceOptions.micVolume,ptt:false});
 updateMicLevel();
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
  $('#voiceMicLevel').textContent=el.value+'%';previewMicSettings();
  el.setAttribute('aria-valuetext',el.value==='0'?'0%, без звука':el.value+'%');return true;
 }
 if(el.id==='voiceThreshold'&&voiceOptions){
  voiceOptions.threshold=+el.value;previewMicSettings();return true;
 }
 return false;
}
function voiceSettingsError(message){
 const box=$('#voiceSettingsError',dialog);
 if(!box||S.dialog!=='voiceSettings')return;
 box.textContent=message;box.hidden=!message;
 if(message)box.scrollIntoView({block:'nearest'});
}
// A separate audio graph with no peers, playback, recorder or persistence.
let micCheck=null;
function stopMicCheck(status='stopped',message='Проверка остановлена'){
 const check=micCheck;
 if(!check)return;
 micCheck=null;clearTimeout(check.timer);check.audio.close();
 check.button.textContent='Проверить микрофон';
 check.hint.textContent=message;check.hint.dataset.result=status;
 watchMicLevel();
 window.FrameAndroid?.micStatus?.(status);
}
async function testMic(button){
 if(micCheck){stopMicCheck();return;}
 if(S.dialog!=='voiceSettings'||!voiceOptions||!dialog.open)return;
 if(S.call||voiceModel?.incoming||recording||S.share||api.voice()?.busy()){
  voiceSettingsError('Сначала завершите звонок, запись или показ.');return;
 }
 if(!voiceOptions.micVolume||voiceOptions.ptt){
  voiceSettingsError(voiceOptions.ptt?'Для проверки отключите режим по нажатию.':'Увеличьте громкость микрофона.');return;
 }
 voiceSettingsError('');
 const hint=$('#micCheckHint',dialog);
 const check=micCheck={button,hint,heard:false};
 button.textContent='Остановить проверку';
 hint.textContent='Подключаем микрофон…';hint.dataset.result='opening';
 window.FrameAndroid?.micStatus?.('opening');
 check.audio=new FrameVoiceAudio({
  initial:voiceOptions,
  error:message=>{if(micCheck===check)stopMicCheck('failed',message);},
  speaking:(id,on)=>{
   if(micCheck!==check||id!=='self')return;
   if(on)check.heard=true;
   updateMicLevel();
  }
 });
 try{
  const opened=await check.audio.enable(true);
  if(micCheck!==check)return;
  if(!opened||document.hidden||S.dialog!=='voiceSettings'){stopMicCheck();return;}
  hint.textContent='Печатайте, затем скажите фразу.';
  hint.dataset.result='listening';watchMicLevel();
  window.FrameAndroid?.micStatus?.('listening');
  check.timer=setTimeout(()=>{
   if(micCheck!==check)return;
   if(check.heard)stopMicCheck('signal','Микрофон работает. Звук обнаружен.');
   else stopMicCheck('silent','Микрофон открыт, но звука не слышно. Проверьте устройство и порог микрофона.');
  },5000);
 }catch{if(micCheck===check)stopMicCheck('failed','Не удалось запустить проверку звука.');}
}
listen(document,'visibilitychange',()=>{if(document.hidden)stopMicCheck();});
listen(window,'frameroomactivity',()=>{if(!window.FrameAndroid?.foreground)stopMicCheck();});
const routeNames={phone:'Телефон',speaker:'Громкая связь',wired:'Проводные наушники',
 usb:'Гарнитура USB',bluetooth:'Bluetooth',aid:'Слуховой аппарат',other:'Аудиоустройство'};
function routeChoices(data){
 const devices=data?.devices||[],seen={};
 return [{id:'',name:'Автоматически',type:'auto'},...devices.map(({id,type})=>{
  const n=seen[type]=(seen[type]||0)+1;
  return {id,type,name:(routeNames[type]||routeNames.other)+(devices.filter(d=>d.type===type).length>1?' '+n:'')};
 })];
}
function drawRoutes(event){
 const data=window.FrameAndroid?.routes;
 if(!data)return;
 const items=routeChoices(data);
 const actual=items.find(item=>item.id&&item.id===data.current);
 const problem=data.error==='removed'?'Устройство отключено. Выход выбирает Android.':
  data.error?'Android не смог переключить звук. Проверьте доступные устройства.':'';
 if(event&&problem)toast(problem);
 const quick=$('[data-do=routeCall]');
 if(quick){
  quick.setAttribute('aria-label','Вывод звука'+(actual?' · '+actual.name:''));
  quick.classList.toggle('route-loud',actual?.type==='speaker');
 }
 if(S.dialog==='voiceSettings'&&voiceOptions){
  const select=$('#voiceOut',dialog);
  if(!select)return;
  const key=voiceOptions.route??data.saved;
  select.replaceChildren(...items.map(item=>new Option(item.name,item.id)));
  select.value=items.some(item=>item.id===key)?key:'';
  if(voiceOptions.route!==undefined)voiceOptions.route=select.value;
  select.disabled=items.length===1;
  select.onchange=()=>{voiceOptions.route=select.value;};
  $('#routeNote',dialog).textContent=key&&!select.value?'Сохранённый выход недоступен. Звук выберет Android.':
   'Для звонков и голосовых каналов на этом телефоне.';
 }
 if(S.dialog!=='routeCall')return;
 const list=$('#routeList',dialog);
 if(!list)return;
 list.innerHTML=items.map(({id,name,type})=>{
  const on=data.selected===id;
  return '<button class="route-item" role="radio" aria-checked="'+on+'" '+act('selectRoute',id)+'>'+
   icon(type==='phone'?'Smartphone':type==='speaker'?'Volume2':type==='auto'?'AudioLines':'Headphones',21)+
   '<span class="grow">'+esc(name)+'</span>'+(on?icon('Check',18):'')+'</button>';
 }).join('');
 $('#routeStatus',dialog).textContent=problem||(data.pending?'Переключаем звук…':actual?'Сейчас звучит · '+actual.name:
  'Устройство выбирает Android.');
}
function openRoutes(){
 if(!S.call||!window.FrameAndroid?.watchRoutes)return;
 present('routeCall','Вывод звука','<div id="routeList" role="radiogroup" aria-label="Устройство вывода"></div>'+
  '<p class="hint" id="routeStatus" role="status">Проверяем доступные устройства…</p>'+
  '<p class="hint">Выбор действует до конца разговора.</p>','','form-sheet');
 drawRoutes();window.FrameAndroid.watchRoutes(true);
}
listen(window,'frameroomroutes',drawRoutes);
async function voiceSettings(deviceId=''){
 stopMicCheck();
 if(!voiceActions||!voiceModel)return toast('Откройте профиль для настройки звука');
 const options=voiceOptions={micVolume:100,...voiceModel.settings};
 const device=(id,label)=>`<label class="camera-device${deviceId===id?' requested-device':''}">${label}<select id="${id}" disabled><option>По умолчанию</option></select></label>`;
 const switches=[['noise','AudioLines','Шумоподавление'],['echo','Volume2','Эхоподавление'],
  ['agc','Mic','Автогромкость микрофона']];
 // A previously enabled keyboard gate stays closed until the owner opts out.
 if(!window.frameRoomAndroid||options.ptt)switches.push(['ptt','MicOff','Говорить по нажатию',
  window.frameRoomAndroid?'Для речи без клавиатуры выключите этот режим и сохраните настройки.':'Удерживайте Ctrl + Пробел']);
 const actual=voiceActions.processing();
 const testingAllowed=!S.call&&!recording&&!S.share;
 present('voiceSettings','Голос и звук',`<div class="audio-prefs">
  ${meshCall()?'<small class="audio-notice">В Mesh используются системные устройства. Здесь настраиваются обычные звонки.</small>':''}
  <section class="mic-main">
   ${device('voiceIn','Микрофон')}
   <div class="mic-signal" data-tone="idle">
    <div class="mic-reading"><b>Вход</b><span id="micGateState">Нет замера</span><strong id="micDb">— дБ</strong></div>
    <div class="mic-scale">
     <div id="micCheckLevel" role="meter" aria-label="Уровень входа до усиления" aria-valuemin="-100" aria-valuemax="0" aria-valuenow="-100"><i></i></div>
     <span class="mic-mark" aria-hidden="true"></span>
     <input id="voiceThreshold" type="range" min="0" max="100" step="1" value="${options.threshold}" aria-describedby="micGateTip">
     <div class="mic-ticks" aria-hidden="true"><span>−66</span><span>−48</span><span>−36</span><span>−24</span><span>−12</span><span>0</span></div>
    </div>
    <div class="mic-limit"><label for="voiceThreshold">Порог речи</label><output id="voiceLevel" for="voiceThreshold" aria-live="off"></output>
     <button type="button" id="voiceAuto" aria-label="Автоматический порог речи" aria-pressed="false">Авто</button></div>
    <small id="micGateTip"></small>
    ${testingAllowed?`<button type="button" class="btn" ${act('testMic')}>Проверить микрофон</button>
     <small id="micCheckHint" role="status">5 секунд. Без записи и отправки.</small>`:S.call&&!meshCall()?'<small class="mic-live">Уровень виден при включённом микрофоне в звонке.</small>':''}
   </div>
   <div class="mic-volume">
    <div class="volume-line"><label for="voiceMicVolume">Громкость микрофона</label><output id="voiceMicLevel" for="voiceMicVolume"></output></div>
    <input type="range" id="voiceMicVolume" min="0" max="200" value="${options.micVolume}" aria-describedby="micVolumeHelp">
    <div class="mic-gain-scale"><span>0%</span><button type="button" id="voiceMicReset" aria-label="Вернуть громкость микрофона на 100%">100%</button><span>200%</span></div>
    <small id="micVolumeHelp">Усиление после порога. 100% — исходная громкость.</small>
   </div>
  </section>
  <section class="mic-side">
   ${device('voiceOut','Вывод звука')}
   ${window.FrameAndroid?.watchRoutes?'<small class="hint" id="routeNote"></small>':''}
   <div class="voice-switches">${switches.map(([key,sym,name,note])=>{
    if(actual&&key!=='ptt'&&actual[key]!==options[key]){
     note=actual[key]==null?'Устройство не сообщает состояние':actual[key]?'Сейчас включено':'Сейчас выключено';
    }
    return compactRadio(sym,name,note,options[key],'voice-'+key);
   }).join('')}</div>
   <div class="mic-advice"><b>Как убрать стук клавиш</b>
    <small>Включите шумоподавление. Наберите текст, затем скажите фразу. Порог должен быть выше щелчков и ниже тихих слов.</small>
    <small>Во время речи щелчки могут оставаться слышны.</small></div>
  </section>
  <small id="voiceSettingsError" class="danger-text audio-notice" role="alert" hidden></small></div>`,
  actions('voiceSave','Сохранить'),'form-sheet voice-sheet');
 if(window.FrameAndroid?.watchRoutes){
  options.output='';drawRoutes();window.FrameAndroid.watchRoutes(true);
 }
 mountMicLevel(options);
 const volume=$('#voiceMicVolume',dialog);
 voiceInput(volume);
 $('#voiceMicReset',dialog).onclick=()=>{volume.value=100;voiceInput(volume);};
 try{
  const list=await voiceActions.devices();
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  for(const [selector,items,key] of [['#voiceIn',list.inputs,'input'],['#voiceOut',list.outputs,'output']]){
   if(key==='output'&&window.FrameAndroid?.watchRoutes)continue;
   const select=$(selector,dialog);
   select.replaceChildren(new Option('По умолчанию',''));
   for(const item of items)if(item.deviceId)select.add(new Option(item.label||'Устройство '+select.options.length,item.deviceId));
   if(options[key]&&!items.some(o=>o.deviceId===options[key]))select.add(new Option('Ранее выбранное устройство',options[key]));
   select.value=options[key];select.disabled=select.options.length<2;
   select.title=select.selectedOptions[0].text;
   if(deviceId===select.id&&root.activeElement===dialog&&!select.disabled)select.focus();
   select.onchange=()=>{
    if(key==='input')stopMicCheck('stopped','Устройство изменено. Повторите проверку.');
    options[key]=select.value;select.title=select.selectedOptions[0].text;
   };
  }
 }catch{if(voiceOptions===options)voiceSettingsError('Не удалось получить список устройств. Текущий выбор сохранён.');}
}
async function saveVoiceSettings(button){
 stopMicCheck();
 const options=voiceOptions;
 if(!options||button.disabled)return;
 const form=$('.audio-prefs',dialog);
 button.disabled=true;form.inert=true;voiceSettingsError('');
 try{
  const ok=await voiceActions.configure(options);
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  if(ok&&options.route!==undefined&&!window.FrameAndroid?.chooseRoute(options.route,true))
   return voiceSettingsError('Выход недоступен. Выберите устройство ещё раз.');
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
  if(voiceActions.answerWaiting(v,connect)){
   handledIncomingCall(ring);
   if(connect)toast('Приглашение отправлено. Ждём подтверждения.');
  }
  break;
 }
 case 'takeCall':
  if(recording||S.writing||S.share){toast('Сначала завершите запись или показ.');break;}
  stopMicCheck();voiceActions.take(v);break;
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
 case 'previewMic':if(voicePreview){voicePreview.mic=!voicePreview.mic;voicePreview.micChanged=true;previewContent();}break;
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
  S.initialMute=!joinWithMic();
  dismiss();leaveVoice();requestCall(key,video);break;
 }
 case 'historyCalls':historyCalls();break;
 case 'accept':if(S.dialog!=='incoming')return false;voiceConfirm();break;
 case 'decline':if(S.dialog!=='incoming')return false;dismiss();break;
 case 'routeCall':openRoutes();break;
 case 'selectRoute':
  if(S.dialog==='routeCall'&&S.call){
   if(window.FrameAndroid?.chooseRoute(v||''))dismiss();
   else toast('Выход недоступен. Выберите устройство ещё раз.');
  }
  break;
 case 'voiceSettings':voiceSettings(v);break;
 case 'testMic':testMic(button);break;
 case 'voicePrivacy':
  if(meshCall()){if(api.transportSettings)showTransportSettings();else voiceActions.details();break;}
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
  stopMicCheck('stopped','Настройки изменены. Повторите проверку.');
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
