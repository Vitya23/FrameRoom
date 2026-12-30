let dialogGroup,valid,toastTimer,shortMenuAnchor30=null;
function alignShortMenu30(){
 if(!dialog.open||!dialog.classList.contains('shortMenu30'))return;
 const r=dialog.classList.contains('frEmoji30')&&!frMobile?{left:innerWidth/2-144,right:innerWidth/2+88,bottom:116,top:100}:shortMenuAnchor30||{left:innerWidth/2-150,right:innerWidth/2+150,top:100,bottom:116};
 const fit=(n,limit)=>Math.round(Math.max(12,Math.min(n,limit-12)));
 const w=dialog.offsetWidth,h=dialog.offsetHeight;
 dialog.style.setProperty('--menu-left',fit(r.left+w<=innerWidth-12?r.left:r.right-w,innerWidth-w)+'px');
 dialog.style.setProperty('--menu-top',fit(r.bottom+6+h>innerHeight-12?r.top-h-6:r.bottom+6,innerHeight-h)+'px');
}
listen(window,'resize',alignShortMenu30);
function present(key,title,content,foot='',cls='',back=''){
 stopUpdateView30?.();
 if(typeof endPDF30==='function')endPDF30();
 if(typeof suspendIncoming30==='function')suspendIncoming30(key);
 if(typeof presentSetting30==='function'&&content&&people[SELF]?.uid){
  const zone=({access:'privacy',developer:'network',settings:'general',uiSounds:'signals',devices:'devices',distribution:'quality'})[key];
  if(zone){
   presentSetting30(key,title,content,zone,foot);
   for(const cl of cls.split(' '))if(cl)dialog.classList.add(cl);
   const footer=$('.settingFoot30',dialog);if(footer)footer.classList.add('sheet-foot');
   applyStyles(dialog);return;
  }
 }
 if(S.dialog==='give30'&&key!=='give30')declineGive30();
 clearAvatarCrop();clearSoundEdit();
 clearDevices();clearBackup();hideTip();closePopup();
 S.dialog=key;
 dialog.className='sheet '+cls+(!window.frameRoomAndroid&&['emoji30','newCall'].includes(key)?' shortMenu30':'');
 dialog.innerHTML=`<header class="sheet-heading">${back?ib(back,'ArrowLeft','Назад'):''}<h2 id="dialogTitle">${title}</h2><span class="grow"></span>${ib('close','X','Закрыть','','close-dialog',21)}</header><div class="sheet-content scroll">${content}</div>${foot?`<footer class="sheet-foot">${foot}</footer>`:''}`;
 if(!dialog.classList.contains('shortMenu30')&&dialog.matches('.form-sheet,.picker,.photo-sheet,.pairModal30,.attach30,.frAlerts30,.voice-security,.category-sheet,.frGroup30'))dialog.classList.add('detail30');
 const zone=dialog.querySelector('[data-zone]')?.dataset.zone;
 if(zone&&/^[A-Z][0-9]{2}$/.test(zone)){
  const close=$('.close-dialog',dialog);
  if(close)close.dataset.id=zone+'.close';
 }
 applyStyles(dialog);
 if(!dialog.open)dialog.showModal();
 alignShortMenu30();
 const inp=$('[autofocus]',dialog);
 if(inp)inp.focus({preventScroll:true});else {dialog.tabIndex=-1;dialog.focus({preventScroll:true})}
}
function dismiss(){
 if(backupFlow?.pending&&backupFlow.install||dialog.querySelector('[data-do=installLogin]:disabled'))return;
 if(avatarCrop){finishAvatarCrop(false);return;}
 clearSoundEdit();
 clearDevices();clearBackup();
 if(typeof endPDF30==='function')endPDF30();
 if(S.dialog==='give30')declineGive30();
 stopUpdateView30?.();
 if(S.dialog){voiceDismiss();cancelShareDialog();}
 if(dialog.open)dialog.close();
 if(dialog.classList.contains('frSettings30'))dialog.replaceChildren();
 S.dialog=null;hideTip();
}
function actions(action,label,disabled=false,cancel='close',cl='primary',extra=''){
 return `${extra}<span class="grow"></span><button class="btn cancelbtn" ${act(cancel)}>Отмена</button><button class="btn ${cl}" id="submit" ${act(action)} ${disabled?'disabled':''}>${label}</button>`;
}
function toast(message){
 const e=$('#toast');clearTimeout(toastTimer);
 e.textContent=message;e.classList.add('visible');
 toastTimer=setTimeout(()=>{e.classList.remove('visible');e.textContent='';},2600)
}

function queryField(label='Поиск'){
 return `<label class="field">${icon('Search',18)}<input id="query" type="text" autofocus placeholder="${label}" aria-label="${label}" maxlength="60" autocomplete="off"></label>`;
}
function pickList(q='',key=S.dialog){
 const skip=key==='addMembers'?(isPrivate()?here().people:groupMembers(here().g)):key==='invite'?[...audience(),stream()?.host]:[];
 return friends.filter(id=>matches([people[id].display,people[id].tag],q)&&!skip.includes(id)&&(key==='compose'||!meshPerson(id))).map(id=>personLine(id,'select',selectLine(id,S.selected.has(id),key==='tofriends'),people[id].status,key==='tofriends')).join('')||empty('Никого не нашли','Проверьте имя или попробуйте другое.');
}
function channelResults(q='',a='room',group=null){
 return groups.filter(g=>group==null||group===g.id).flatMap(g=>g.channels.filter(k=>(a!=='target'||canPresentTo(k))&&matches([g.name,rooms[k].name],q)).map(k=>roomLine(k,a,a==='target'?draft.room===k:S.room===k))).join('')||empty('Каналов не нашлось','Попробуйте другое название.');
}
function searchBox30(){
 present('search','Поиск в FrameRoom',`<div class="stack" data-zone="C01">
 <label>Поиск<input id="query" data-id="C01.query" autofocus autocomplete="off" placeholder="Чат, канал, группа или друг"></label>
 <div id="results">${searchAll()}</div></div>`,'','form-sheet frSearch30');
}
function searchAll(q=''){
 const out=[],seen=new Set();
 for(const g of groups){
  if(g.retired)continue;
  for(const k of g.channels){
   const r=rooms[k];if(!r||r.retired||!matches([g.name,r.name],q))continue;
   const symbol=r.kind==='voice'?'mic':r.kind==='stream'?'screen':'hash';
   out.push(`<button type="button" class="entry listline" data-id="C01.result" ${act('room',k)}>${frIcon(symbol,20)}
    <div class="grow"><b class="cut">${esc(r.name)}</b><small>${esc(g.name)} · переписка</small></div>${frIcon('next',17)}</button>`);
  }
 }
 for(const k of recent){
  const r=rooms[k];
  if(!r||r.retired||r.guest||r.g!=null||seen.has(k)||!matches([r.name,people[r.dm]?.tag],q))continue;
  seen.add(k);
  out.push(`<button type="button" class="entry listline" data-id="C01.result" ${act('room',k)}>${threadImage(k,32)}
   <div class="grow"><b class="cut">${esc(r.name)}</b><small>${r.kind==='group'?'Групповой чат':'Беседа'}</small></div></button>`);
 }
 for(const i of friends){
  if(!matches([people[i].display,people[i].tag],q)||[...seen].some(k=>rooms[k]?.dm===i))continue;
  out.push(`<button type="button" class="entry listline" data-id="C01.result" ${act('dm',i)}>${ava(i,32,true)}
   <div class="grow"><b class="cut">${displayName(i)}</b><small>${esc(people[i].status)}</small></div></button>`);
 }
 return out.join('')||'<div class="note">Совпадений нет. Проверьте написание.</div>';
}
function selectionCount(){
 if(S.dialog==='compose'){composeCount();return}
 const count=S.selected.size,b=$('#submit',dialog);if(!b)return;
 b.disabled=!count;
 if(S.dialog==='tofriends'&&dialog.classList.contains('audience30')){
  const picked=[...S.selected].filter(i=>friends.includes(i)&&!meshPerson(i));
  b.disabled=!picked.length;
  $('.note',dialog).textContent='Личное приглашение · '+(picked.map(i=>people[i].display||people[i].name).join(', ')||'Выберите друзей');
  return;
 }
 b.textContent=(S.dialog==='tofriends'?'Выбрать':S.dialog==='addMembers'?'Добавить':'Пригласить')+(count?' · '+count:'');
}
function editName(key,g=0){
 if(key==='newchannel'&&!canManageGroup(g))return toast('Ваша роль не позволяет создавать каналы.');
 if(key==='addfriend')return friendCode30();
 dialogGroup=g;channelKind='text';channelPublic=false;
 if(key==='newgroup')return newGroup30();
 const category=groups[g].categories?.length?categorySelect(groups[g],'channelCategory'):'';
 present(key,'Создать канал',`<section data-zone="G02"><p class="location">Группа «${groupName(g)}»</p>${channelTypes()}${category}
   <label class="inputwrap roomInput">Название канала<span class="field">${icon('Hash',18)}<input id="newName" data-id="G02.new" placeholder="Например, После работы" autofocus maxlength="28" autocomplete="off"></span></label>
   <small id="validation" role="alert"></small></section>`,actions('saveName','Создать',true),'form-sheet detail30 newRoom30');
 $('#submit',dialog).dataset.id='G02.addChannel';
}
function validate(){
 const k=S.dialog,v=$('#newName').value.trim(), same=name=>name.toLowerCase()===v.toLowerCase();
 let err='';
 if(k==='addfriend'){
 const id=v.toLowerCase().replace(/[\s-]/g,'');
 if(!/^[a-f0-9]{32}$/.test(id))err='Проверьте код. В нём должно быть 32 символа.';
 else if(people[SELF].uid===id)err='Это ваш код. Попросите код друга.';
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
 if(key==='newgroup'){
  const members=$$('[data-person][aria-pressed=true]',dialog).map(b=>Number(b.dataset.person));
  if(members.length>=chatStore.maxMembers||members.some(i=>i===SELF||!friends.includes(i))){
   $('#validation').textContent='Проверьте выбранных друзей.';return;
  }
  groups.push({id:g,name:v,members,channels:[]});
 }
 if(!canManageGroup(g))return;
 const category=$('#channelCategory',dialog)?.value;
 if(category&&!groups[g].categories?.some(c=>c.id===category))return;
 groups[g].channels.push(k);
 rooms[k]={name:key==='newgroup'?'Общий':v,g,kind:key==='newgroup'?'text':channelKind,people:[],voice:[],messages:[]};
 if(rooms[k].kind==='voice')rooms[k].friendsOpen=groupRoles30.isOwner(groups[g])&&channelPublic;
 if(category)rooms[k].category=category;
 if(!syncGroup(g)){groups[g].channels.pop();delete rooms[k];if(key==='newgroup')groups.pop();return;}
 if(category&&groups[g].collapsed?.includes(category))toggleCategory(groups[g],category);
 dismiss();room(k);toast(key==='newgroup'?'Группа создана':'Канал создан');
}
function editIdentity(){
 const p=people[SELF],existing=!!p.uid;
 const editor=avatarEditor(p,!existing);
 present('identity',existing?'Изменить профиль':'Новый профиль',
 `<div class="stack identityForm30" data-zone="A01">${editor}
 <label>Ваше имя<input id="nickname" data-id="A01.name" maxlength="24" autofocus value="${existing?esc(p.name):''}" placeholder="Например, Женя"></label>
 <div class="note">Имя и фото видны друзьям. При прямом соединении собеседники могут видеть ваш IP-адрес.</div></div>`,
 actions('saveIdentity',existing?'Сохранить':'Создать профиль',!existing,!existing&&!meshOnly?'accountHome':'close'),'form-sheet identity30');
 $('#submit',dialog).dataset.id=existing?'A01.save':'A01.create';
 const options=$('[data-choose-face]',dialog);
 if(options)options.onclick=()=>{
  const faces=$('.faces',dialog);faces.hidden=!faces.hidden;
  options.setAttribute('aria-expanded',String(!faces.hidden));
  if(!faces.hidden)($('[aria-pressed="true"]',faces)||faces.firstElementChild)?.focus();
 };
}
async function saveIdentity(){
 const n=$('#nickname')?.value.trim();if(!n||readingPhoto||$('#submit').disabled)return;
 if(people[SELF].uid){
  if(api.rename(n,editFace,editPhoto)){
   if((faceSelected30||editPhoto)&&api.preferences?.()?.studioInitials===true){
    api.savePreferences({...api.preferences(),studioInitials:false});
   }
   dismiss();render();
  }
  return;
 }
 $('#submit').disabled=true;
 await api.create(n,editFace,editPhoto);
 if(!signal.aborted){$('#submit').disabled=false;toast('Не удалось создать профиль. Проверьте хранилище.');}
}
async function copyCode(){
 const code=codeOf(people[SELF].uid);
 try{await navigator.clipboard.writeText(code);toast('Код скопирован')}
 catch{present('code','Мой код',`<label class="field"><input readonly value="${code}" autofocus></label>`,'','form-sheet');$('input',dialog).select()}
}
function friendCode30(){
 const code=codeOf(people[SELF].uid);
 present('addfriend','Добавить друга',
  '<div class="stack"><h3>Мой код друга</h3><div class="note my-code">'+esc(code)+'</div>'+
  '<button type="button" class="secondary" data-id="F02.copy" '+act('copyCode')+'>'+frIcon('copy')+'<span>Копировать код друга</span></button>'+
  '<small>Даёт возможность отправить заявку. Войти в профиль по нему нельзя.</small>'+
  '<label>Код друга · 32 символа<input data-id="F02.code" id="newName" placeholder="Вставьте код друга" maxlength="70" autocomplete="off" autofocus></label>'+
  '<small id="validation" role="alert"></small></div>',
  actions('saveName','Отправить заявку',true).replace('id="submit"','id="submit" data-id="F02.send"'),'friendSheet30');
}
function verifyFriend30(id){
 const uid=people[id]?.uid;
 const current=()=>uid&&people[id]?.uid===uid&&people[id].state==='incoming'&&S.invitations.includes(id)&&api.relationship(uid)==='incoming';
 if(!current())return toast('Заявка больше не доступна.');
 const suffix=uid.slice(-8).toUpperCase();
 present('verifyFriend30','Сверьте данные с другом',
  '<div class="note verifyFriend30"><bdi>'+displayName(id)+'</bdi> · '+esc(suffix)+'. Проверьте последние восемь знаков в другом канале связи.</div>',
  '<button type="button" class="cancelbtn" '+act('close')+'>Отмена</button>'+
  '<button type="button" class="primary" data-id="F02.confirm">Принять заявку</button>','friendSheet30');
 const target=$('[data-id="F02.confirm"]',dialog);
 target.onclick=()=>{
  if(signal.aborted||!dialog.open||!target.isConnected||S.dialog!=='verifyFriend30')return;
  const valid=current();dismiss();
  if(!valid)return toast('Заявка изменилась. Проверьте список заявок.');
  api.accept(uid);
 };
}
function showProfile(id,compactSelf=false){
 const p=people[id];if(!p)return;
 if(!people[SELF].uid)return editIdentity();
 if(id!==SELF&&!friends.includes(id)){
  return present('guest','Участник',`<div class="profile-view">${ava(id,88)}<h2>${displayName(id)}</h2><small>Нет в списке друзей</small></div>`,'','form-sheet');
 }
 if(id===SELF&&compactSelf){
  present('profile',displayName(SELF),'<div class="stack friendCard30">'+
   cardBanner30(SELF)+'<div class="row profile-view" data-profile-id="'+SELF+'">'+ava(SELF,64,true)+'<div class="grow"><b class="cut">'+displayName(SELF)+'</b><small class="cut" data-profile-status>'+note(SELF)+'</small></div></div>'+
   '<button class="secondary" type="button" data-id="A01.open" '+act('profile',SELF)+'>Изменить профиль</button></div>','','friendSheet30');
  $('.close-dialog',dialog).dataset.id='F01.close';return;
 }
 if(id===SELF&&typeof openSelf30==='function')return openSelf30();
 if(id===SELF){
  present('profile','Мой профиль',`<div class="profile-view" data-profile-id="${id}">${ava(id,88,true)}<h2>${displayName(id)}</h2><small data-profile-status>${note(id)}</small></div>
  <button class="entry" ${act('avatarStudio')}>${icon('Image',20)}Настроить аватар</button>
  <button class="my-code" ${act('copyCode')}>${icon('Copy',16)}${codeOf(p.uid)}</button>
  <div class="profile-buttons"><button class="btn quiet" ${act('setup')}>Изменить профиль</button><button class="btn primary" ${act('settings')}>Настройки</button></div>
  ${presencePicker()}`,'','form-sheet own-profile');return;
 }
 const key=Object.keys(rooms).find(k=>stream(k)?.host===id);
 const available=online(id)||backgroundDelivery.can(id);
 const invite=!meshOnly&&!meshPerson(id)&&!S.share?.callSid;
 const entry=(action,value,sym,label,sub,mark)=>'<button type="button" class="entry" data-id="'+mark+'" '+act(action,value)+'>'+frIcon(sym)+
  '<span class="grow"><b class="cut">'+label+'</b><small class="cut">'+sub+'</small></span>'+frIcon('next',16)+'</button>';
 present('profile',displayName(id),'<div class="stack friendCard30">'+
  cardBanner30(id)+'<div class="row profile-view" data-profile-id="'+id+'" data-portrait="'+api.avatars.version+'-'+p.face+'">'+ava(id,64,true)+'<div class="grow"><b class="cut">'+displayName(id)+'</b><small class="cut" data-profile-status>'+note(id)+'</small></div></div>'+
  '<div class="wrap"><button type="button" class="primary" data-id="F01.write" '+act('dm',id)+'>'+frIcon('chat')+'<span>Написать</span></button>'+
  (inCall(dm(id))?'<button class="secondary" '+act('room',dm(id))+'>'+frIcon('phone')+'Вернуться в разговор</button>':
   '<button type="button" class="secondary" data-id="F01.call" '+act('dial',id)+(available&&!S.share?'':' disabled')+'>'+frIcon('phone')+'<span>Позвонить</span></button>')+'</div>'+
  (key?entry('room',key,'watch','Смотреть показ',displayName(id)+' · '+roomLabel(key),'S06.friend'):'')+
  (invite?entry(S.share?'inviteOne':'share',id,'share','Пригласить на показ','Только этому другу','S09.invite'):'')+
  '<div class="wrap"><button type="button" class="red" data-id="F02.block" '+act('removeFriend',id)+'>Удалить и заблокировать</button></div></div>','','friendSheet30');
 $('.close-dialog',dialog).dataset.id='F01.close';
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
 if(id!==SELF&&card.hasAttribute('data-portrait')){
  const version=api.avatars.version+'-'+p.face;
  if(card.dataset.portrait!==version){
   card.dataset.portrait=version;
   $('.cover30',card.parentElement)?.remove();
   card.insertAdjacentHTML('beforebegin',cardBanner30(id));
   $('.av',card).outerHTML=ava(id,64,true);
   applyStyles(card);
  }
  const label=p.display||p.name;
  for(const el of [$('#dialogTitle',dialog),$('b.cut',card)])if(el&&el.textContent!==label)el.textContent=label;
 }
 const text=$('[data-profile-status]',card),dot=$('.status',card);
 if(text.textContent!==p.bio)text.textContent=p.bio;
 if(dot&&dot.dataset.presence!==presenceOf(id))dot.outerHTML=presenceDot(id);
 const picker=id===SELF&&$('.presence-picker',dialog);
 if(picker)paintPresencePicker(picker,ownPresence());
}
function preferenceButton(id,label,ic='Settings'){
 return `<button class="choice" ${act('legacy',id)}>${icon(ic,19)}<b class="grow">${label}</b>${icon('ChevronRight',16)}</button>`;
}
listen(window,'frameroomnotice',e=>{
 if(!['developer','uiSounds'].includes(S.dialog))return;
 const label=$('#noticeResult',dialog);
 if(label)label.textContent=e.detail?'Проверьте шторку Android. Тестовое уведомление исчезнет через 20 секунд.':'Проверьте, разрешены ли уведомления FrameRoom и включены ли «Личные сообщения» в Android.';
});
function showTransportSettings(){
 if(!api.transportSettings)return;
 const state=api.transportSettings();
 const list=Object.entries(FrameFriendPaths.modes).map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('');
 present('developer','Соединение','<div class="stack network30"><div class="note" id="pathHint"></div><div class="wrap" id="pathModes">'+Object.entries(FrameFriendPaths.modes).map(([key,name],i)=>'<button type="button" data-id="P03.mode.'+i+'" data-mode="'+esc(key)+'" class="secondary">'+esc(name)+'</button>').join('')+'</div><select id="pathMode" hidden aria-label="Соединение">'+list+'</select>'+
  '<b>Диагностика</b><div class="note" id="discoveryState" role="status"></div><div id="personalPathHint" class="note" hidden>Здесь показаны личные соединения. Маршрут звука для каждой пары можно посмотреть в звонке в разделе «Качество связи».</div><div id="pathResults" aria-live="polite"></div><div class="note" id="deliveryHealth" hidden></div>'+
  '<div class="wrap"><button class="primary" data-id="P04.test" '+act('refreshPaths')+'></button>'+
  '<button class="secondary" data-id="P04.mesh" '+(meshAvailable()?act('meshTalk'):'disabled aria-describedby="meshBuild30"')+'>'+frIcon('qr',18)+'Привязка Mesh по QR</button></div>'+
  '<small id="meshBuild30">Привязка Mesh доступна только в соответствующих сборках. Вход в профиль находится в разделе устройств.</small>'+
  (window.frameRoomAndroid&&window.FrameAndroid?.testNotice&&api.state().alerts?
   '<button class="btn quiet" '+act('testNotice')+'>Проверить уведомления</button><p class="hint" role="status" id="noticeResult"></p>':'')+
  '<button class="quiet" data-id="P04.help" '+act('report30')+'>Сообщить о проблеме</button></div>','','','settings');
 const control=$('#pathMode',dialog);
 control.value=state.mode;
 for(const b of $$('#pathModes button',dialog))b.onclick=()=>{
  if(control.disabled||b.dataset.mode===control.value)return;
  control.value=b.dataset.mode;control.dispatchEvent(new Event('change'));
 };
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
 for(const b of $$('#pathModes button',dialog)){
  const on=b.dataset.mode===s.mode;b.disabled=select.disabled;
  b.setAttribute('aria-pressed',String(on));b.className=on?'sel':'secondary';
 }
 $('#pathHint',dialog).textContent=s.locked?'Включено скрытие IP. Доступен только TURN.':s.busy?'Сменить режим можно после завершения звонка, записи или показа.':
   s.mode==='udp'?'Прямой Mesh · личные сообщения и звонки вдвоём. Групповой голос и просмотр трансляций недоступны.':
  s.mode==='rtc'?'Режим WebRTC. Прямой путь или ретранслятор. Отдельный UDP-маршрут выключен.':
  s.mode==='turn'?'Только через TURN. Если ретранслятор недоступен, прямого подключения не будет.':
  'Личные звонки и сообщения поддерживают Mesh. В группе каждая пара соединяется через WebRTC напрямую или через TURN. При смене режима друзья подключатся заново через VDO.Ninja.';
 const discovery={online:'Поиск друзей подключён',connecting:'Подключаемся к серверу поиска друзей…',retry:'Сервер поиска друзей не ответил. Повторим автоматически. Статус друзей без соединения неизвестен.'};
 $('#discoveryState',dialog).textContent=discovery[s.discovery]||'';
 const health=$('#deliveryHealth',dialog),v=s.quality;
 if(health&&v){
  health.hidden=false;
  const q=chatStore.queueHealth();
  const now=[['save','сохраняем'],['queued','ожидают отправки'],['blocked','канал занят'],['sending','передаём'],['receipt','ждём ответ'],['accepted','фоновая доставка'],['retry','повторяем']]
   .filter(([k])=>q[k]).map(([k,label])=>label+' — '+q[k]).join(' · ');
  health.textContent='За этот сеанс · сообщений в очереди '+chatStore.queuedMessages()+(now?' ('+now+')':'')+
   ' · повторов отправки '+v.retried+' · задержек передачи '+v.blocked+
   ' · проверок связи '+v.checks+' · обрывов '+v.stalls+' · смен маршрута '+v.rerouted+
   ' · повторов сигнала звонка '+v.voice+' · восстановлений звонка '+v.resumed+
   ' · совпавших проверок '+(v.overlap||0)+' · снятых ожиданий '+(v.late||0)+
   ' · пропаданий аудиопотока '+(v.media||0)+
   '. Только на этом устройстве. Содержимое переписки не записывается в диагностику.';
 }
 const repeat=$('[data-do=refreshPaths]',dialog);
 if(repeat){
  const relay=s.mode==='turn'||s.locked;
  repeat.dataset.id=relay?'P03.retry':'P04.test';
  repeat.innerHTML=frIcon('retry',18)+(relay?'Повторить через TURN':'Проверить связь');
 }
 const rows=$('#pathResults',dialog);
 rows.replaceChildren();
 for(const peer of s.rows){
  const item=document.createElement('div');
  item.className='choice';item.textContent=peer.name+' · '+peer.route+(peer.test?' · '+peer.test:peer.rtt?' · '+peer.rtt+' мс':'');
  rows.append(item);
 }
 rows.hidden=!s.rows.length;
 $('#personalPathHint',dialog).hidden=rows.hidden;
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
  const page=dialog.classList.contains('updatePage30');
  text('#mobileVersion',page?'FrameRoom'+(current?' '+current:'')+' · Android':current?'Установлена версия '+current:'Версия не определена');
  text('#mobileUpdateTitle',copy[0]);
  text('#mobileUpdateInfo',page&&state==='available'?
   'Проверим файл с GitHub. Подтвердите установку в Android. Затем проверьте PIN и подключение к ПК.'+
   (S.share?' Для нового показа снова разрешите захват.':''):copy[1]);
  $('#mobileUpdateTitle',dialog).classList.toggle('danger-text',state==='error');
  $('#mobileUpdateBusy',dialog).hidden=!busy||!cmd||cmd==='cancel'||state==='error'&&reason==='busy';
  if(page){
   const reasonText=[S.call?'Идёт разговор.':'',S.share?'Идёт показ.':''].filter(Boolean).join(' ');
   text('#mobileUpdateBusy',reasonText||'Завершите разговор, запись, показ или просмотр. Сеанс продолжится до вашего выхода.');
   const bands=$('.updateBand30',dialog);
   if(bands&&typeof mediaPhoneBand==='function'){
    const html=mediaPhoneBand();
    if(html!==bands.lastMarkup30){bands.innerHTML=html;bands.lastMarkup30=html;}
   }
  }
  const downloading=state==='downloading',bar=$('#mobileProgress',dialog);
  bar.parentElement.hidden=!downloading;
  if(downloading&&progress!==null)bar.value=progress;else bar.removeAttribute('value');
  text('#mobilePercent',downloading&&progress!==null?progress+' %':'');
  button.dataset.val=cmd;
  button.dataset.id=cmd==='cancel'?'P05.cancel':cmd==='download'?'P05.install':'P05.check';
  const later=$('[data-do=deferMobile30]',dialog);
  if(later)later.hidden=!busy||canCancel()||!cmd||starting||cancelling;
  button.disabled=starting||cancelling||!cmd||busy&&cmd!=='cancel';
  button.hidden=page&&!!later&&!later.hidden;
  button.className=(page?'':'btn ')+(cmd==='cancel'?(page?'secondary':'quiet'):'primary');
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
  if(typeof presentSetting30==='function'){
   const fromSettings=S.dialog==='settings';
   presentSetting30('mobileUpdates','Обновления',
    '<b id="mobileVersion"></b><div role="status" aria-live="polite" class="note" id="mobileUpdateTitle"></div>'+
    '<div class="note"><span id="mobileUpdateBusy" hidden></span><span id="mobileUpdateInfo"></span></div>'+
    '<div class="mobile-progress" hidden><progress id="mobileProgress" max="100" aria-label="Загрузка обновления"></progress><b id="mobilePercent" aria-hidden="true"></b></div>'+
    '<button type="button" class="primary" hidden data-id="P05.defer" '+act('deferMobile30')+'>Отложить до завершения</button>'+
    '<button type="button" class="primary" '+act('mobileUpdate')+'></button>','P05');
   dialog.classList.add('updatePage30');
   const header=$('.phBar',dialog),back=$('.close-dialog',header);
   header.classList.add('sheet-heading');back.dataset.id='M01.back';
   if(fromSettings)back.dataset.do='settings';
   const bands=document.createElement('div');
   bands.className='phAux updateBand30';header.before(bands);
   bands.addEventListener('click',event=>{
    const control=event.target.closest('button[data-id]');
    if(!control||!event.isTrusted||signal.aborted||S.dialog!=='mobileUpdates')return;
    event.stopPropagation();
    // Resolve the current control again before leaving the settings page.
    const original=$$('#app .phAux button[data-id]').find(el=>el.dataset.id===control.dataset.id&&
     el.dataset.do===control.dataset.do&&el.dataset.val===control.dataset.val);
    if(original&&!original.disabled){dismiss();dispatch(original);}
   });
   refresh();return;
  }
  present('mobileUpdates','Обновления',
   '<div class="mobile-build"><span>'+icon('Smartphone',24)+'</span><div><b>FrameRoom Mobile</b><small id="mobileVersion"></small></div></div>'+
   '<div role="status" aria-live="polite"><h3 id="mobileUpdateTitle"></h3><p class="hint" id="mobileUpdateInfo"></p></div>'+
   '<div class="mobile-progress" hidden><progress id="mobileProgress" max="100" aria-label="Загрузка обновления"></progress><b id="mobilePercent" aria-hidden="true"></b></div>'+
   '<p id="mobileUpdateBusy" class="hint" hidden>Обновления доступны после завершения разговора, записи, показа или просмотра.</p>',
   '<button type="button" class="btn secondary" hidden data-id="P05.defer" '+act('deferMobile30')+'>Отложить до завершения</button>'+
   '<button type="button" class="btn primary" '+act('mobileUpdate')+'></button>','mobile-updates','settings');
  refresh();
 }
 listen(window,'frameroomupdate',e=>report(e.detail));
 report(bridge.updateStatus);
 let deferred=false;
 function defer(){
  if(S.dialog!=='mobileUpdates'||!blocked()||canCancel()||!action()||starting||cancelling)return;
  deferred=true;dismiss();render();toast('Обновление отложено. После сеанса откройте «Обновления» в профиле.');
 }
 return {open:()=>{deferred=false;open();},request,refresh,defer,deferred:()=>deferred};
})();
// The settings page observes the local updater. Only the original privileged
// dialog can confirm installation, defer it, or resume a running session.
let stopUpdateView30=null;
function desktopUpdates30(){
 const node=id=>document.getElementById(id);
 const modal=node('updateDialog'),rail=node('updatesButton'),check=node('checkButton'),cancel=node('cancelUpdate');
 if(!modal||!check||!rail||rail.hidden||!people[SELF]?.uid||S.call||S.share||rail.dataset.deferred==='1')return false;
 presentSetting30('desktopUpdates30','Обновления',
  '<b class="versionFit30">FrameRoom для Windows</b><div role="status" aria-live="polite" class="note updateFit30"></div>'+
  '<div class="note updateHint30" hidden></div>'+
  '<progress class="updateProgress30" aria-label="Загрузка обновления" hidden></progress>'+
  '<button type="button" class="primary" data-id="P05.check">Проверить обновления</button>','updates');
 const button=$('[data-id="P05.check"]',dialog),line=$('.updateFit30',dialog),progress=$('.updateProgress30',dialog);
 const action=()=>cancel&&!cancel.hidden?'cancel':rail.classList.contains('hasUpdate')||rail.dataset.deferred==='1'?'install':'check';
 const paint=()=>{
  if(!button.isConnected||signal.aborted)return;
  const state=modal.dataset.state,kind=action();
  const release=modal.dataset.release;
  $('.versionFit30',dialog).textContent=release?'FrameRoom '+release+' · Windows':'FrameRoom для Windows';
  const version=node('currentVersion')?.textContent;
  const caption=node('updateTitle')?.textContent;
  const hint=node('updateHint')?.textContent;
  const more=node('updateNotes');
  line.textContent=state==='current'?'Последняя версия установлена.':caption||version||'Проверить доступность новой версии.';
  const detail=$('.updateHint30',dialog);
  detail.hidden=!hint||state==='current'||state==='error';
  detail.textContent=hint||'';
  if(state==='error'&&hint)line.textContent+='. '+hint;
  progress.hidden=state!=='loading';
  progress.max=100;
  if(!progress.hidden&&/^\d{1,3}$/.test(modal.dataset.progress||''))progress.value=Number(modal.dataset.progress);
  else progress.removeAttribute('value');
  button.dataset.id='P05.'+kind;
  button.className=kind==='cancel'?'secondary':'primary';
  button.disabled=kind==='cancel'?cancel.disabled:kind==='check'?check.disabled||check.hidden:check.disabled&&state==='loading';
  button.textContent=kind==='cancel'?'Отменить загрузку':kind==='install'?'Перейти к подтверждению установки':state==='error'?'Повторить':'Проверить обновления';
  const old=$('details.updateNotes30',dialog);
  if(more?.textContent&&!more.hidden){
   const details=old||document.createElement('details');
   if(!old){details.className='updateNotes30';details.innerHTML='<summary>Сведения о версии</summary><p></p>';button.after(details);}
   $('p',details).textContent=more.textContent;
  }else old?.remove();
 };
 button.onclick=()=>{
  if(signal.aborted||S.dialog!=='desktopUpdates30'||!dialog.open||!button.isConnected||rail.hidden)return;
  const kind=action();
  if(button.dataset.id!=='P05.'+kind){paint();return;}
  if(kind==='cancel'){if(!cancel.disabled&&!cancel.hidden)cancel.click();}
  else if(kind==='install'){dismiss();rail.click();}
  else if(!check.disabled&&!check.hidden)check.click();
 };
 const observer=new MutationObserver(paint);
 observer.observe(modal,{attributes:true,childList:true,subtree:true,characterData:true});
 observer.observe(rail,{attributes:true,attributeFilter:['class','data-deferred']});
 stopUpdateView30=()=>{observer.disconnect();stopUpdateView30=null;};
 paint();return true;
}
signal.addEventListener('abort',()=>stopUpdateView30?.(),{once:true});
function noticeControls30(){
 return `<div class="noticeOptions30">
 ${backgroundDelivery.settingsRow()}
 ${typeof nativeNotifications30==='function'?nativeNotifications30():''}
 ${!desktop30&&people[SELF].uid?compactRadio('Bell','Системные уведомления',window.frameRoomAndroid?'Личные сообщения и звонки при активной связи':'Заявки, звонки и сообщения в сети',api.state().alerts,'alerts'):''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts?compactRadio('BellRing','Каналы при прямой связи','Только новые сообщения от автора с учётом настроек канала',api.state().phoneChannels,'phoneChannels'):''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts&&!api.backup.pin()?compactRadio('MessageSquare','Имя и текст сообщения','Предпросмотр на разблокированном телефоне',api.state().phonePreview,'phonePreview'):''}
 ${window.frameRoomAndroid?lockMessageChoice():''}
 ${window.frameRoomAndroid&&people[SELF].uid&&api.state().alerts?callerSwitch():''}
 ${window.frameRoomAndroid&&people[SELF].uid?`<button class="choice" ${act('callGuide')}>${icon('Phone',20)}<b class="grow">Настройка входящих звонков</b>${icon('ChevronRight',16)}</button>`:''}
 </div>`;
}
function settings(){
 if(!window.frameRoomAndroid&&people[SELF].uid&&typeof openSelf30==='function')return openSelf30(true);
 present('settings','Настройки',`<div class="options">
 <button class="choice" ${act('appearance3')}>${icon('Sun',20)}<b class="grow">Оформление и окно</b>${icon('ChevronRight',16)}</button>
 ${typeof nativeOptions30==='function'?nativeOptions30():''}
 ${!meshOnly&&people[SELF].uid?`<button class="choice" ${act('devices')}>${icon('Smartphone',20)}<span class="friend-info"><b>Аккаунт и устройства</b><small>Войти на ${window.frameRoomAndroid?'ПК':'телефоне'} по QR-коду</small></span>${icon('ChevronRight',16)}</button>`:''}
 ${!meshOnly&&!people[SELF].uid?`<button class="choice" ${act('linkedDesktop')}>${icon('QrCode',20)}<b class="grow">Войти по QR-коду</b>${icon('ChevronRight',16)}</button>`:''}
 ${window.frameRoomAndroid?`<p class="hint">Показ экрана Android · до 1080p, 60 кадров/с на совместимых устройствах. В разговор можно добавить микрофон и камеру.</p>`:`<label class="quality-choice">Качество показа <select id="defaultQuality">${qualities.slice(1).map((q,i)=>`<option value="${i+1}" ${i+1===S.defaultQuality?'selected':''}>${q}</option>`).join('')}</select></label>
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
 ${noticeControls30()}
 ${compactRadio('Moon','Тёмная тема','',S.dark,'theme')}
 ${compactRadio('Palette','Узор в переписке','',S.paper,'paper')}
 ${compactRadio('Eye','Уменьшить движение','Отключает анимацию интерфейса',S.reduce,'reduce')}
 <div class="shortcuts"><h3>Быстрые клавиши</h3>${[['Поиск','Ctrl K'],['Микрофон в разговоре','M'],['Камера в разговоре','V'],['Отправить сообщение','Enter'],['Пауза и продолжение','Пробел'],['На весь экран','F'],['Вернуться','Esc']].map(([a,b])=>`<div>${a}<kbd>${b}</kbd></div>`).join('')}</div></div>`,`<span class="grow"></span><button class="btn primary" ${act('close')}>Готово</button>`,'settings-sheet');
}
