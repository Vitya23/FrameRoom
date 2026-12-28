let dialogGroup,valid,toastTimer;
function present(key,title,content,foot='',cls='',back=''){
 clearAvatarCrop();clearSoundEdit();
 clearDevices();clearBackup();hideTip();closePopup();
 S.dialog=key;
 dialog.className='sheet '+cls;
 dialog.innerHTML=`<header class="sheet-heading">${back?ib(back,'ArrowLeft','Назад'):''}<h2 id="dialogTitle">${title}</h2><span class="grow"></span>${ib('close','X','Закрыть','','close-dialog',21)}</header><div class="sheet-content scroll">${content}</div>${foot?`<footer class="sheet-foot">${foot}</footer>`:''}`;
 applyStyles(dialog);
 if(!dialog.open)dialog.showModal();
 const inp=$('[autofocus]',dialog);
 if(inp)inp.focus({preventScroll:true});else {dialog.tabIndex=-1;dialog.focus({preventScroll:true})}
}
function dismiss(){
 if(backupFlow?.pending&&backupFlow.install||dialog.querySelector('[data-do=installLogin]:disabled'))return;
 if(avatarCrop){finishAvatarCrop(false);return;}
 clearSoundEdit();
 clearDevices();clearBackup();
 if(S.dialog==='pushDial')backgroundDelivery.cancel();
 if(S.dialog){voiceDismiss();cancelShareDialog();}
 if(dialog.open)dialog.close();S.dialog=null;hideTip();
}
function actions(action,label,disabled=false,cancel='close',cl='primary',extra=''){
 return `${extra}<span class="grow"></span><button class="btn cancelbtn" ${act(cancel)}>Отмена</button><button class="btn ${cl}" id="submit" ${act(action)} ${disabled?'disabled':''}>${label}</button>`;
}
function toast(message){
 const e=$('#toast');clearTimeout(toastTimer);
 e.textContent=message;e.classList.add('visible');
 toastTimer=setTimeout(()=>e.classList.remove('visible'),2600)
}

function queryField(label='Поиск'){
 return `<label class="field">${icon('Search',18)}<input id="query" type="text" autofocus placeholder="${label}" aria-label="${label}" maxlength="60" autocomplete="off"></label>`;
}
function pickList(q='',key=S.dialog){
 const skip=key==='addMembers'?(isPrivate()?here().people:groupMembers(here().g)):key==='invite'?[...audience(),stream()?.host]:[];
 return friends.filter(id=>matches([people[id].display,people[id].tag],q)&&!skip.includes(id)&&(key==='compose'||!meshPerson(id))).map(id=>personLine(id,'select',selectLine(id,S.selected.has(id)),people[id].status)).join('')||empty('Никого не нашли','Проверьте имя или попробуйте другое.');
}
function channelResults(q='',a='room',group=null){
 return groups.filter(g=>group==null||group===g.id).flatMap(g=>g.channels.filter(k=>(a!=='target'||canPresentTo(k))&&matches([g.name,rooms[k].name],q)).map(k=>roomLine(k,a,a==='target'?draft.room===k:S.room===k))).join('')||empty('Каналов не нашлось','Попробуйте другое название.');
}
function searchAll(q=''){
 const ps=friends.filter(i=>matches([people[i].display,people[i].tag],q));
 const chats=recent.filter(k=>matches([rooms[k].name],q));
 return `${chats.length?' <h3 class="smallcap">Чаты</h3>'+chats.map(k=>roomLine(k,'room')).join(''):''}<h3 class="smallcap">Каналы</h3>${channelResults(q)}${ps.length?`<h3 class="smallcap">Друзья</h3>${ps.map(i=>personLine(i,'profile',icon('ChevronRight',17))).join('')}`:''}`;
}
function selectionCount(){
 if(S.dialog==='compose'){composeCount();return}
 const count=S.selected.size,b=$('#submit',dialog);if(!b)return;
 b.disabled=!count;b.textContent=(S.dialog==='tofriends'?'Выбрать':S.dialog==='addMembers'?'Добавить':'Пригласить')+(count?' · '+count:'');
}
function editName(key,g=0){
 if(key==='newchannel'&&!canManageGroup(g))return toast('Каналы создаёт владелец группы.');
 dialogGroup=g;channelKind='text';channelPublic=false;
 const group=key==='newgroup',friend=key==='addfriend';
 const txt=group?'Название группы':friend?'Код друга':'Название канала',title=group?'Создать группу':friend?'Добавить друга':'Создать канал';
 const desc=group?'В новой группе появится текстовый канал «Общий».':friend?'Попросите друга открыть свой профиль в FrameRoom и скопировать код.':'Группа «'+groupName(g)+'»';
 const category=key==='newchannel'&&groups[g].categories?.length?categorySelect(groups[g],'channelCategory'):'';
 present(key,title,`<p class="hint">${desc}</p>${friend?`<button class="my-code" ${act('copyCode')}>${icon('Copy',16)} Мой код <b>${codeOf(people[SELF].uid)}</b></button>`:''}${key==='newchannel'?channelTypes()+category:''}<label class="inputwrap">${txt}<span class="field">${icon(group?'UsersRound':friend?'AtSign':'Hash',18)}<input id="newName" placeholder="${group?'Например, Клуб друзей':friend?'Код из 32 символов':'Например, Вечерние игры'}" autofocus maxlength="${friend?70:28}" autocomplete="off"></span></label><small id="validation" role="alert"></small>`,actions('saveName',friend?'Отправить заявку':'Создать',true),'form-sheet');
}
function validate(){
 const k=S.dialog,v=$('#newName').value.trim(), same=name=>name.toLowerCase()===v.toLowerCase();
 let err='';
 if(k==='addfriend'){
 const id=v.toLowerCase().replace(/[\s-]/g,'');
 if(!/^[a-f0-9]{32}$/.test(id))err='Проверьте код. В нём должно быть 32 символа.';
 else if(people[SELF].uid===id)err='Это ваш профиль.';
 else if(friends.some(i=>people[i].uid===id))err='Этот человек уже в друзьях.';
 else if(S.invitations.some(i=>people[i].uid===id))err='Проверьте вкладку «Заявки».';
 }else if(k==='newgroup'?groups.some(g=>same(g.name)):groups[dialogGroup].channels.some(c=>same(rooms[c].name)))err='Это название уже занято.';
 $('#validation').textContent=v?err:'';
 valid=!!v&&!err;$('#submit').disabled=!valid;return valid;
}


function create(){
 if(!validate())return;
 const v=$('#newName').value.trim(),key=S.dialog;
 if(key==='addfriend'){
  dismiss();api.request(v);navigate('friends');S.filter='sent';render();return;
 }
 const k='channel'+crypto.randomUUID().replaceAll('-',''),g=key==='newgroup'?groups.length:dialogGroup;
 if(key==='newgroup')groups.push({id:g,name:v,members:[],channels:[]});
 if(!canManageGroup(g))return;
 const category=$('#channelCategory',dialog)?.value;
 if(category&&!groups[g].categories?.some(c=>c.id===category))return;
 groups[g].channels.push(k);
 rooms[k]={name:key==='newgroup'?'Общий':v,g,kind:key==='newgroup'?'text':channelKind,people:[],voice:[],messages:[]};
 if(rooms[k].kind==='voice')rooms[k].friendsOpen=channelPublic;
 if(category)rooms[k].category=category;
 if(!syncGroup(g)){groups[g].channels.pop();delete rooms[k];if(key==='newgroup')groups.pop();return;}
 if(category&&groups[g].collapsed?.includes(category))toggleCategory(groups[g],category);
 dismiss();room(k);toast(key==='newgroup'?'Группа создана':'Канал создан');
}
function editIdentity(){
 const p=people[SELF],existing=!!p.uid;
 present('identity',existing?'Изменить профиль':'Создать профиль',
 `${avatarEditor(p)}
 <label class="inputwrap">Ваше имя<span class="field">${icon('UserRound',18)}<input id="nickname" maxlength="24" autofocus value="${existing?esc(p.name):''}" placeholder="Имя в FrameRoom"></span></label>
 <p class="hint">Профиль и история хранятся на этом устройстве. При прямом соединении собеседники могут видеть ваш IP-адрес.</p>
 ${!existing&&!meshOnly?`<button class="backup-check" ${act('accountHome')}>${icon('ArrowLeft',17)}У меня уже есть профиль</button>`:''}`,
 actions('saveIdentity',existing?'Сохранить':'Создать профиль',!existing),'form-sheet')
}
async function saveIdentity(){
 const n=$('#nickname')?.value.trim();if(!n||readingPhoto||$('#submit').disabled)return;
 if(people[SELF].uid){if(api.rename(n,editFace,editPhoto))dismiss();return;}
 $('#submit').disabled=true;
 await api.create(n,editFace,editPhoto);
 if(!signal.aborted){$('#submit').disabled=false;toast('Не удалось создать профиль. Проверьте хранилище.');}
}
async function copyCode(){
 const code=codeOf(people[SELF].uid);
 try{await navigator.clipboard.writeText(code);toast('Код скопирован')}
 catch{present('code','Мой код',`<label class="field"><input readonly value="${code}" autofocus></label>`,'','form-sheet');$('input',dialog).select()}
}
function showProfile(id){
 const p=people[id];if(!p)return;
 if(!people[SELF].uid)return editIdentity();
 if(id!==SELF&&!friends.includes(id)){
  return present('guest','Участник',`<div class="profile-view">${ava(id,88)}<h2>${displayName(id)}</h2><small>Нет в списке друзей</small></div>`,'','form-sheet');
 }
 if(id===SELF){
  present('profile','Мой профиль',`<div class="profile-view" data-profile-id="${id}">${ava(id,88,true)}<h2>${displayName(id)}</h2><small data-profile-status>${note(id)}</small></div>
  <button class="my-code" ${act('copyCode')}>${icon('Copy',16)}${codeOf(p.uid)}</button>
  <div class="profile-buttons"><button class="btn quiet" ${act('setup')}>Изменить профиль</button><button class="btn primary" ${act('settings')}>Настройки</button></div>
  ${presencePicker()}`,'','form-sheet own-profile');return;
 }
 const key=Object.keys(rooms).find(k=>stream(k)?.host===id);
 present('profile','Профиль',`<div class="profile-view" data-profile-id="${id}">${ava(id,88,true)}<h2>${displayName(id)}</h2><small>@${esc(p.tag)} · <span data-profile-status>${note(id)}</span></small></div>
 ${key?`<button class="profile-live" ${act('room',key)}>${icon('Radio',18)}Смотреть трансляцию ${icon('ChevronRight',16)}</button>`:''}
 <div class="profile-buttons"><button class="btn primary" ${act('dm',id)}>${icon('MessageSquare',17)}Написать</button>
 ${S.share&&!S.share.callSid&&!meshPerson(id)?`<button class="btn quiet" ${act('inviteOne',id)}>${icon('UserRoundPlus',18)}Пригласить на показ</button>`:''}</div>
 <button class="btn danger-link" ${act('removeFriend',id)}>Удалить из друзей</button>`,'','form-sheet');
}

// The profile dialog lives outside #app. Keep its status current without
// replacing the dialog, changing focus or interrupting a profile edit.
function refreshProfilePresence(){
 const face=$('.my-face');
 if(face&&people[SELF]?.uid)face.dataset.tip=face.getAttribute('aria-label')+' · Правый клик для смены статуса';
 if(!popup.hidden){
  const picker=$('.presence-picker',popup);
  if(picker)paintPresencePicker(picker,ownPresence());
 }
 if(S.dialog!=='profile')return;
 const card=$('[data-profile-id]',dialog);
 if(!card)return;
 const id=Number(card.dataset.profileId),p=people[id];
 if(!p)return;
 const text=$('[data-profile-status]',card),dot=$('.status',card);
 if(text.textContent!==p.bio)text.textContent=p.bio;
 if(dot&&dot.dataset.presence!==presenceOf(id))dot.outerHTML=presenceDot(id);
 if(id===SELF)paintPresencePicker($('.presence-picker',dialog),ownPresence());
}
function preferenceButton(id,label,ic='Settings'){
 return `<button class="choice" ${act('legacy',id)}>${icon(ic,19)}<b class="grow">${label}</b>${icon('ChevronRight',16)}</button>`;
}
listen(window,'frameroomnotice',e=>{
 if(S.dialog!=='developer')return;
 const label=$('#noticeResult',dialog);
 if(label)label.textContent=e.detail?'Проверьте шторку Android. Тестовое уведомление исчезнет через 20 секунд.':'Проверьте, разрешены ли уведомления FrameRoom и включены ли «Личные сообщения» в Android.';
});
function showTransportSettings(){
 if(!api.transportSettings)return;
 const state=api.transportSettings();
 const list=Object.entries(FrameFriendPaths.modes).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('');
 present('developer','Для разработчика','<div class="options"><label class="quality-choice">Соединение <select id="pathMode">'+list+'</select></label>'+
  '<p id="pathHint" class="hint"></p><p class="hint" id="discoveryState" role="status"></p><div id="pathResults" aria-live="polite"></div>'+
  (window.frameRoomAndroid&&window.FrameAndroid?.testNotice&&api.state().alerts?
   '<button class="btn quiet" '+act('testNotice')+'>Проверить уведомления</button><p class="hint" role="status" id="noticeResult"></p>':'')+'</div>',
  '<button class="btn quiet" '+act('refreshPaths')+'>Проверить связь</button>','','settings');
 const control=$('#pathMode',dialog);
 control.value=state.mode;
 control.onchange=()=>{
  if(!api.transportMode(control.value))toast('Не удалось переключить соединение.');
  refreshPaths();
 };
 refreshPaths();
}
function refreshPaths(){
 if(S.dialog!=='developer'||!dialog.open||!api.transportSettings)return;
 const s=api.transportSettings(),select=$('#pathMode',dialog);
 if(!select)return;
 select.disabled=s.locked||s.busy;select.value=s.mode;
 $('#pathHint',dialog).textContent=s.locked?'Включено скрытие IP. Доступен только TURN.':s.busy?'Сменить режим можно после завершения звонка, записи или показа.':
   'Личные сообщения и голос поддерживают Mesh. Видеозвонки и показ экрана используют WebRTC. При смене режима друзья подключатся заново через VDO.Ninja.';
 const discovery={online:'Поиск друзей подключён',connecting:'Подключаемся к серверу поиска друзей…',retry:'Сервер поиска друзей не ответил. Повторим автоматически. Статус друзей без соединения неизвестен.'};
 $('#discoveryState',dialog).textContent=discovery[s.discovery]||'';
 const rows=$('#pathResults',dialog);
 rows.replaceChildren();
 for(const peer of s.rows){
  const item=document.createElement('div');
  item.className='choice';item.textContent=peer.name+' · '+peer.route+(peer.test?' · '+peer.test:peer.rtt?' · '+peer.rtt+' мс':'');
  rows.append(item);
 }
 if(!s.rows.length)rows.textContent='Нет активных соединений';
}
// Android owns the release URL, version checks and installer. The settings
// screen only sends a user action and displays status from the private port.
const mobileUpdates=(()=>{
 const bridge=window.FrameAndroid;
 if(!window.frameRoomAndroid||typeof bridge?.updateApp!=='function')return null;
 const version=v=>typeof v==='string'&&/^\d{1,6}(?:\.\d{1,6}){1,3}$/.test(v)?v:'';
 const installed=()=>version(bridge.appVersion)||version(window.frameRoomApkVersion);
 const errors={
  network:'Нет связи с GitHub. Проверьте подключение к интернету и повторите попытку.',
  timeout:'GitHub не ответил вовремя. Повторите попытку позже.',
  missing:'В последнем выпуске на GitHub нет обновления для Android. Проверьте позже.',
  invalid:'Обновление не прошло проверку. Установка остановлена.',
  busy:'Завершите разговор, запись, показ или просмотр и повторите попытку.',
  unavailable:'Сейчас обновления недоступны. Попробуйте позже.',
  permission:'Нет разрешения на установку из этого источника. Текущая версия сохранена.',
  blocked:'Android заблокировал установку. Не отключайте защиту. FrameRoom больше не предложит этот файл. Кнопкой ниже можно проверить наличие нового выпуска.',
  stopped:'Android не завершил установку. Текущая версия сохранена. Если система предупредила об угрозе, не повторяйте установку.',
  storage:'Android не хватило места для обновления. Текущая версия сохранена.'
 };
 let state='idle',release='',reason='',progress=null,starting=false,cancelling=false;
 const canCancel=()=>state==='checking'||state==='downloading';
 function blocked(){
  const s=api.state();
  return !!(S.call||voiceModel?.incoming||api.voice()?.busy()||recording||S.writing||
   S.share||s.watching||s.grant||s.phase!=='idle');
 }
 function action(){
  if(canCancel())return 'cancel';
  if(state==='verifying')return '';
  return state==='available'?'download':'check';
 }
 function refresh(){
  if(signal.aborted||S.dialog!=='mobileUpdates')return;
  const cmd=action(),busy=blocked(),button=$('[data-do=mobileUpdate]',dialog);
  const update=release?'версия '+release:'новая версия';
  const copy={
   idle:['Проверка на GitHub','Проверьте, вышла ли новая версия FrameRoom для Android.'],
   checking:['Проверяем обновления…','Ищем новый выпуск на GitHub.'],
   available:['Доступна '+update,'Скачаем файл с GitHub и проверим его. Установку нужно подтвердить в Android.'],
   current:['Установлена последняя версия','Новых обновлений для Android на GitHub пока нет.'],
   downloading:['Скачиваем обновление…',release?'FrameRoom Mobile '+release:'FrameRoom Mobile для Android'],
   verifying:['Проверяем файл…','Сверяем версию, контрольную сумму и подпись APK. При предупреждении об угрозе отмените установку.'],
   installed:['Обновление установлено','Можно продолжать работу в FrameRoom.'],
   cancelled:['Обновление отменено','При желании проверьте обновления ещё раз.'],
   error:[reason==='blocked'&&release?'Установка версии '+release+' заблокирована':'Не удалось обновить FrameRoom',
    Object.hasOwn(errors,reason)?errors[reason]:errors.unavailable]
  }[state];
  const text=(id,value)=>{
   const el=$(id,dialog);if(el.textContent!==value)el.textContent=value;
  };
  const current=state==='installed'&&release||installed();
  text('#mobileVersion',current?'Установлена версия '+current:'Версия не определена');
  text('#mobileUpdateTitle',copy[0]);
  text('#mobileUpdateInfo',copy[1]);
  $('#mobileUpdateTitle',dialog).classList.toggle('danger-text',state==='error');
  $('#mobileUpdateBusy',dialog).hidden=!busy||!cmd||cmd==='cancel'||state==='error'&&reason==='busy';
  const downloading=state==='downloading',bar=$('#mobileProgress',dialog);
  bar.parentElement.hidden=!downloading;
  if(downloading&&progress!==null)bar.value=progress;else bar.removeAttribute('value');
  text('#mobilePercent',downloading&&progress!==null?progress+' %':'');
  button.dataset.val=cmd;
  button.disabled=starting||cancelling||!cmd||busy&&cmd!=='cancel';
  button.className='btn '+(cmd==='cancel'?'quiet':'primary');
  text('[data-do=mobileUpdate]',cancelling?'Отменяем…':!cmd?'Проверяем файл…':
   cmd==='cancel'?'Отменить':cmd==='download'?'Скачать обновление':'Проверить обновления');
 }
 function report(m){
  if(!['checking','current','available','downloading','verifying','installed','cancelled','error'].includes(m?.state))return;
  starting=false;state=m.state;
  if(!canCancel())cancelling=false;
  if(state==='checking'||state==='available')release='';
  release=version(m.version)||release;
  reason=m.reason;
  progress=Number.isFinite(m.progress)?Math.max(0,Math.min(100,Math.round(m.progress))):null;
  refresh();
 }
 function request(cmd){
  if(signal.aborted||S.dialog!=='mobileUpdates'||starting||cancelling||!cmd||cmd!==action())return;
  if(cmd!=='cancel'&&blocked()){refresh();return;}
  if(cmd==='cancel')cancelling=true;
  else{
   // Main validates the gesture asynchronously. A cancel sent before the
   // first native status would arrive before there is a job to stop.
   starting=true;progress=null;
   state=cmd==='check'?'checking':'downloading';
   if(cmd==='check')release='';
  }
  refresh();
  if(bridge.updateApp(cmd)===false)report({state:'error',reason:'unavailable'});
 }
 function open(){
  present('mobileUpdates','Обновления',
   '<div class="mobile-build"><span>'+icon('Smartphone',24)+'</span><div><b>FrameRoom Mobile</b><small id="mobileVersion"></small></div></div>'+
   '<div role="status" aria-live="polite"><h3 id="mobileUpdateTitle"></h3><p class="hint" id="mobileUpdateInfo"></p></div>'+
   '<div class="mobile-progress" hidden><progress id="mobileProgress" max="100" aria-label="Загрузка обновления"></progress><b id="mobilePercent" aria-hidden="true"></b></div>'+
   '<p id="mobileUpdateBusy" class="hint" hidden>Обновления доступны после завершения разговора, записи, показа или просмотра.</p>',
   '<button type="button" class="btn primary" '+act('mobileUpdate')+'></button>','mobile-updates','settings');
  refresh();
 }
 listen(window,'frameroomupdate',e=>report(e.detail));
 report(bridge.updateStatus);
 return {open,request,refresh};
})();
function settings(){
 present('settings','Настройки',`<div class="options">
 ${!meshOnly&&people[SELF].uid?`<button class="choice" ${act('devices')}>${icon('Smartphone',20)}<span class="friend-info"><b>Аккаунт и устройства</b><small>Войти на ${window.frameRoomAndroid?'ПК':'телефоне'} по QR-коду</small></span>${icon('ChevronRight',16)}</button>`:''}
 ${!meshOnly&&!people[SELF].uid?`<button class="choice" ${act('linkedDesktop')}>${icon('QrCode',20)}<b class="grow">Войти по QR-коду</b>${icon('ChevronRight',16)}</button>`:''}
 ${window.frameRoomAndroid?`<p class="hint">Показ экрана Android · до 720p, 15 кадров/с. В разговор можно добавить микрофон и камеру.</p>`:`<label class="quality-choice">Качество показа <select id="defaultQuality">${qualities.slice(1).map((q,i)=>`<option value="${i+1}" ${i+1===S.defaultQuality?'selected':''}>${q}</option>`).join('')}</select></label>
 ${compactRadio('VolumeX','Начинать показ без звука','Звук источника можно изменить перед показом',S.hideSound,'hideSound')}`}
 ${people[SELF].uid?`<button class="choice" ${act('soundSettings')}>${icon('Headphones',20)}<b class="grow">Голос и устройства</b>${icon('ChevronRight',16)}</button>`:''}
 ${people[SELF].uid?`<button class="choice" ${act('uiSounds')}>${icon('Volume2',20)}<b class="grow">Звуки уведомлений</b>${icon('ChevronRight',16)}</button>`:''}
 <button class="choice" ${act('access')}>${icon('ShieldCheck',20)}<b class="grow">Безопасность и доступ</b>${icon('ChevronRight',16)}</button>
 ${api.transportSettings&&people[SELF].uid?`<button class="choice" ${act('developer')}>${icon('MonitorPlay',20)}<b class="grow">Для разработчика</b>${icon('ChevronRight',16)}</button>`:''}
 ${meshAvailable()?`<button class="choice" ${act("meshTalk")}>${icon("MessageCircleMore",20)}<b class="grow">${meshPeer()?'Состояние связи Mesh':'Добавить друга по QR'}</b>${icon("ChevronRight",16)}</button>`:''}
 <button class="choice" ${act(people[SELF].uid?'backup':'restoreBackup')}>${icon(people[SELF].uid?'ArrowDownToLine':'FolderOpen',20)}<b class="grow">${people[SELF].uid?'Резервная копия профиля':'Восстановить профиль'}</b>${icon('ChevronRight',16)}</button>
 ${window.frameRoomAndroid?'':`<button class="choice" ${act('distribution')}>${icon('MonitorPlay',20)}<b class="grow">Раздача при просмотре</b>${icon('ChevronRight',16)}</button>`}
 ${mobileUpdates?`<button class="choice" ${act('mobileUpdates')}>${icon('RefreshCw',20)}<b class="grow">Обновления</b>${icon('ChevronRight',16)}</button>`:''}
 ${window.frameRoomAndroid?'':['updatesButton','showPhone','desktopTray'].map((id,i)=>document.getElementById(id).hidden?'':preferenceButton(id,['Обновления','Экран телефона','Свернуть в трей'][i],['RefreshCw','Monitor','Minimize'][i])).join('')}
 ${people[SELF].uid?compactRadio('Bell','Системные уведомления',window.frameRoomAndroid?'Личные сообщения и звонки при активной связи':'Заявки, звонки и сообщения в сети',api.state().alerts,'alerts'):''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts?compactRadio('BellRing','Каналы при прямой связи','Только новые сообщения от автора с учётом настроек канала',api.state().phoneChannels,'phoneChannels'):''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts&&!api.backup.pin()?compactRadio('MessageSquare','Имя и текст сообщения','Предпросмотр на разблокированном телефоне',api.state().phonePreview,'phonePreview'):''}
 ${backgroundDelivery.settingsRow()}
 ${window.frameRoomAndroid?lockMessageChoice():''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts?callerSwitch():''}
 ${window.frameRoomAndroid&&people[SELF].uid?`<button class="choice" ${act('callGuide')}>${icon('Phone',20)}<b class="grow">Настройка входящих звонков</b>${icon('ChevronRight',16)}</button>`:''}
 ${compactRadio('Moon','Тёмная тема','',S.dark,'theme')}
 ${compactRadio('Palette','Узор в переписке','',S.paper,'paper')}
 ${compactRadio('Eye','Уменьшить движение','Отключает анимацию интерфейса',S.reduce,'reduce')}
 <div class="shortcuts"><h3>Быстрые клавиши</h3>${[['Поиск','Ctrl K'],['Микрофон в разговоре','M'],['Камера в разговоре','V'],['Отправить сообщение','Enter'],['Пауза и продолжение','Пробел'],['На весь экран','F'],['Вернуться','Esc']].map(([a,b])=>`<div>${a}<kbd>${b}</kbd></div>`).join('')}</div></div>`,`<span class="grow"></span><button class="btn primary" ${act('close')}>Готово</button>`,'settings-sheet');
}
