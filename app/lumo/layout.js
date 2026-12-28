const modulesInfo={chats:['Чаты','MessageCircleMore'],calls:['Звонки','Phone'],channels:['Каналы','Hash'],friends:['Друзья','UsersRound']};
const roomOpen=()=>S.view==='room';
const surfaceCall=()=>roomOpen()&&inCall()&&!S.miniCall;
function section(){
 if(!roomOpen())return S.view;
 if(surfaceCall()&&S.call.channel)return 'channels';
 return isPrivate()?'chats':'channels';
}
const hasSideChat=()=>roomOpen()&&(surfaceCall()||!!stream()||['voice','stream'].includes(here().kind));
const mediaChat=()=>!here()?.guest&&(surfaceCall()?S.callChat:S.chat);
const railAct=()=>S.call&&!surfaceCall();
const groupPictures={
 circle:`<rect width="64" height="64" fill="#7960F7"/><circle cx="39" cy="25" r="13" fill="#ffcc8a"/><path d="M-4 48 21 21 31 33 39 27 67 51V65H-4Z" fill="#e6dbff"/><path d="M-1 46 20 30 25 32 32 41 39 34 47 41 50 38 65 49V64H0Z" fill="#aa95ff"/><path d="M-4 38Q10 32 27 45Q36 50 48 46L66 41 66 67-4 67Z" fill="#3f2b9c"/><path d="M2 54Q22 48 33 53Q51 61 66 54V66H0Z" fill="#5846c8"/><path d="m12 18 4 1 4-3m2-5 3 1 3-2" stroke="white" fill="none" stroke-width="2" stroke-linecap="round"/>`,
 team:`<rect width="64" height="64" fill="#ffaf77"/>${Array.from({length:12},(_,i)=>' <rect x="28" y="9" rx="0.8" width="8" height="24" fill="#782f17" transform="rotate('+i*30+' 32 32)"/>').join('')}`,
 screenclub:`<rect width="64" height="64" fill="#27344a"/><path d="M28 12a20 20 0 1 0 23 26A19 19 0 0 1 28 12" fill="#ffd69d"/><path d="m43 10 2.4 9 8.6 2.5-8.6 2.5-2.4 9-2.5-9-9-2.5 9-2.5Z" fill="#f8e4ce"/>`
};
function threadImage(k,size=44){
 const r=rooms[k];
 if(r.kind==='direct')return ava(r.dm,size,true);
 const picture=r.kind==='group'?Object.values(groupPictures)[(k.charCodeAt(k.length-1)||0)%3]:null;
 if(picture)return `<span class="avatar badge-pic" style="--size:${size}px"><svg width="100%" height="100%" viewBox="0 0 64 64">${picture}</svg></span>`;
 return groupMark(r.g??(r.people.length%4),size)
}
function promote(key){const i=recent.indexOf(key);if(i>=0)recent.splice(i,1);recent.unshift(key)}
function room(key,mini=false,openChat=false){
 if(!rooms[key])return;const same=roomOpen()&&S.room===key;dismiss();resetRecording();
 S.room=key;S.view='room';S.info=false;S.focus=false;S.drawer=false;S.paused=false;S.pip=false;S.miniCall=mini;
 if(!same||S.miniCall||surfaceCall())stopAudio();if(!same)S.chat=innerWidth>=950;
 const r=here();
 if(r.kind==='voice'){
  if(!same)S.chat=false;
  if(openChat){if(inCall(key))S.callChat=true;else S.chat=true;}
 }
 if(r.guest){S.chat=false;S.callChat=false;}
 else if(r.g!=null){S.expanded.add(r.g);S.lastChannel=key}
 else{S.activeThread=key;if(!recent.includes(key))promote(key);if(S.folder==='new'||S.folder==='group'&&r.kind!=='group'||S.folder==='direct'&&r.kind!=='direct')S.folder='all'}
 if(r.kind==='direct')wakeMesh(r.dm);
 render({top:true,reveal:true,bottom:true});
}
function navigate(v,pip=false){
 if(v==='live')v='channels';
 if(v==='chats'){if(section()==='chats'&&!surfaceCall()&&innerWidth<=1000){S.drawer=!S.drawer;render()}else if(rooms[S.activeThread])room(S.activeThread,!!S.call);else{dismiss();stopAudio();S.view='chats';S.drawer=false;S.focus=false;render()}return}
 dismiss();resetRecording();stopAudio();S.view=v;S.drawer=false;S.focus=false;S.pip=pip;S.info=false;
 S.filter='all';S.search='';S.missed=false;render({top:true})
}
function statusIcon(m){
 const delivered=m.targets.length&&m.delivered.length>=m.targets.length;
 return icon(m.failed?'RotateCw':delivered?'CheckCheck':m.sent?'Check':'Clock3',15);
}
function profileAudio(){
 if(!people[SELF]?.uid)return '';
 if(!S.call)return `<div class="profile-audio devices" role="group" aria-label="Голос и устройства">
  ${ib('voiceSettings','Mic','Настроить микрофон','voiceIn','',19)}
  ${ib('voiceSettings','Headphones','Настроить вывод звука','voiceOut','',19)}
 </div>`;
 const busy=voiceModel?.busy,paused=S.mic&&voiceModel?.muted;
 const mic=busy?'Отменить подключение микрофона':S.mic?'Выключить микрофон':
  S.ears?'Включить микрофон':'Включить микрофон и звук разговора';
 const hint=!paused?'':voiceModel.settings?.micVolume===0?'Громкость микрофона 0% · ':
  voiceModel.settings?.ptt?'Говорить — Ctrl + Пробел · ':'Нет сигнала · ';
 const ears=S.ears?'Отключить звук разговора и микрофон':
  voiceModel?.mic?'Включить звук разговора и микрофон':'Включить звук разговора';
 return `<div class="profile-audio in-call" role="group" aria-label="Звук разговора">
  <button ${act('mic','',hint+mic+' (M)')} aria-keyshortcuts="M" aria-pressed="${S.mic}" aria-busy="${!!busy}" class="${busy||paused?'standby':''}">${icon(S.mic&&!paused?'Mic':'MicOff',19)}</button>
  <button ${act('ears','',ears)} aria-pressed="${S.ears}">${icon(S.ears?'Headphones':'HeadphoneOff',19)}</button>
 </div>`;
}
function profileBar(){
 const me=people[SELF],label=me.uid?'Мой профиль · '+me.name+' · '+me.bio:'Создать профиль';
 return `<footer class="rail-profile" aria-label="Профиль и настройки"><div class="profile-bar">
  <button class="my-face" ${act('profile',SELF,label)} aria-haspopup="dialog">
   ${ava(SELF,42,true)}
   <span class="profile-copy"><b class="truncate">${displayName(SELF)}</b><small>${esc(me.bio)}</small></span>
  </button>
  ${profileAudio()}
  ${ib('settings','Settings','Настройки','','profile-settings',20)}
 </div></footer>`;
}
function navigation(){
 const n=section(),hasNew=recent.some(k=>S.unread[k]);
 const missed=missedCallCount();
 const badge=missed?`<b class="missed-badge" data-count="${missed}" aria-label="Новых пропущенных звонков — ${missed}">${missed}</b>`:'';
 const channelNews=n!=='channels'&&groups.some(g=>g.channels.some(k=>S.unread[k]));
 return `<nav class="rail" aria-label="Основное меню FrameRoom">
 <button class="logotype" ${act('navigate','chats')} aria-label="FrameRoom · Мои чаты"><img src="${ASSETS.lumo}" width="39" alt="FrameRoom"></button>
 <div class="navlist">${Object.entries(modulesInfo).filter(([key])=>!meshOnly||key!=='channels').map(([key,[title,sym]])=>`<button class="rail-link ${key===n&&(!surfaceCall()||n==='channels')?'on':''}" ${act('navigate',key)} ${key===n?'aria-current="page"':''}>${icon(sym,23)}<span>${title}</span>${key==='calls'?badge:(key==='chats'&&hasNew&&n!=='chats'||key==='friends'&&S.invitations.some(i=>people[i].state==='incoming')||key==='channels'&&(channelNews||api.state().offers.length>0))?'<i></i>':''}</button>`).join('')}</div>
 ${S.call&&privateCallRoom(rooms[S.call.key])?`<button class="rail-link current-session" ${act('room',S.call.key,'Текущий разговор')}>${levels()}<span>Звонок</span></button>`:''}
 <span class="grow"></span>
 ${ib('theme',S.dark?'Sun':'Moon',S.dark?'Светлая тема':'Тёмная тема','','rail-tool',21)}
 </nav>`+profileBar()
}
function finder(){return `<button class="quick" ${act('search')}>${icon('Search',18)}<span>Поиск</span><kbd>Ctrl K</kbd></button>`}
function threadRows(){
 const list=recent.filter(k=>rooms[k]).filter(k=>S.folder==='all'||S.folder==='new'&&S.unread[k]||S.folder===rooms[k].kind).sort((x,y)=>+S.pins.has(y)-+S.pins.has(x));
 return list.map(k=>{
  const r=rooms[k],m=r.messages.at(-1),pin=S.pins.has(k),unread=S.unread[k]||0,live=inCall(k),mine=m?.user===SELF;
  const prefix=!m?'':mine?'Вы: ':r.kind==='group'?people[m.user].name+': ':'';
  const prev=live?levels()+' Идёт звонок':S.drafts[k]||S.pendingFile[k]?'<em>Черновик</em> '+esc(S.drafts[k]||'Вложение'):!m?'Начните разговор':esc(prefix)+(m.voice?icon('Mic',14)+'Голосовое, '+duration(m.voice):m.photo?icon('Image',14)+esc(m.text||'Фото'):esc(m.text||m.file?.name));
  const selected=S.room===k;
  return `<button class="thread-row ${selected?'active':''}" ${act('room',k)} ${selected?'aria-current="true"':''}>
  ${threadImage(k,48)}<span class="thread-text">
  <span class="thread-top"><b class="truncate">${esc(r.name)}</b>${pin?icon('Pin',13):''}<span class="grow"></span>${mine&&!unread?statusIcon(m):''}<time>${esc(m?.time)}</time></span>
  <span class="thread-last"><span class="truncate">${prev}</span>${mentionBadge(k)}${unread?`<span class="unread">${unread}</span>`:''}</span></span></button>`
 }).join('')||(recent.length?empty('Всё прочитано','Пока нет новых сообщений.'):empty('Пока нет чатов','Здесь появятся ваши беседы.'))
}
function threadSidebar(){
 const count=recent.filter(k=>S.unread[k]).length;
 return `<div class="side-head"><h1>Чаты</h1>${ib('composeChat','SquarePen','Новый чат','','new-button',20)}</div>
 ${finder()}<div class="folders">${[['all','Все'],['direct','Личные'],['group','Группы'],['new','Новые']].map(([k,l])=>`<button ${act('folder',k)} aria-pressed="${S.folder===k}">${l}${k==='new'&&count?`<span>${count}</span>`:''}</button>`).join('')}</div>
 <div class="side-scroll scroll"><div class="threads">${threadRows()}</div></div>`;
}
function currentChannel(){
 if(!S.call?.channel)return '';
 const key=S.call.key,r=rooms[key];
 if(!r)return '';
 const g=groups[r.g],category=r.category;
 if(g?.channels.includes(key)&&S.expanded.has(g.id)&&
    (!category||g.categories?.some(c=>c.id===category)&&!g.collapsed?.includes(category)))return '';
 // Guests see only this call's local roster, without a link to the host's group.
 const name=r.kind==='voice'?r.name:voiceModel?.call?.title||'Голосовой канал';
 const on=surfaceCall(),list=rosterFor(key);
 return `<section class="current-channel" aria-label="Текущий голосовой канал">
  <div class="channel-item"><div class="channel-row${chatStore.alertsMuted(key)?' is-muted':''}" ${canSetChannelAlerts(key)?'data-channel-key="'+esc(key)+'"':''}>
   <button class="jump channel${on?' active':''}" ${act('room',key,'Открыть канал «'+name+'»')} ${on?'aria-current="page"':''}>
    ${icon('Volume2',18)}<span class="channel-summary"><small>Текущий канал</small><b class="truncate">${esc(name)}</b></span>
    <span class="seat-count">${icon('UsersRound',15)}${list.length}</span>
   </button>${channelAlertButton(key,true)}
  </div>${occupantsHtml(list,true)}</div>
 </section>`;
}
function channelSidebar(){
 return `<div class="side-head"><button ${act('navigate','channels')}><h1>Каналы</h1></button>${ib('newgroup','Plus','Создать группу','','new-button',21)}</div>${finder()}
 <div class="side-scroll scroll channels-tree"><button class="jump overview ${S.view==='channels'?'active':''}" ${act('navigate','channels')}>${icon('Radio',20)} Обзор каналов</button>
 ${currentChannel()}${pinnedChannels()}${friendsDirectory(true)}${groups.map(g=>{
  const open=S.expanded.has(g.id),unread=open?0:g.channels.reduce((total,k)=>total+(S.unread[k]||0),0);
  return `<section class="group-block${chatStore.groupMuteUntil(g.id)?' is-muted':''}" data-group-id="${g.id}"><div class="group-head"><button class="group-title" ${act('expand',g.id)} aria-expanded="${open}">${groupMark(g.id,33)}<b class="truncate">${esc(g.name)}</b><span class="grow"></span>${unread?`<span class="unread">${unread}</span>`:''}${icon(open?'ChevronDown':'ChevronRight',17)}</button>${groupAlertButton(g)}</div>
  ${open?`<div class="group-indent">${channelSections(g,true)}</div>`:''}</section>`
 }).join('')}</div>`
}
function sidebar(){
 return `<aside class="sidebar" aria-label="${section()==='chats'?'Чаты':'Каналы'}">${section()==='chats'?threadSidebar():channelSidebar()}</aside>`
}
function meshButton(id){
 if(!meshPerson(id)||!meshAvailable())return '';
 const phase=api.mesh(people[id].uid).state().phase;
 const label=phase==='closed'?(meshSaved(id)?'Подключиться к другу':'Подключить друга по QR'):
  phase==='reconnecting'?'Восстанавливаем связь · Диагностика':'Состояние связи Mesh';
 return ib('meshTalk','Smartphone',label,id);
}
function contactHeading(){
 const r=here(),isGroup=r.g!=null;
 const stat=isGroup?groupName(r.g)+' · '+roomType(r):r.kind==='direct'?people[r.dm].status:countName(r.people.length+1)+'<i></i>'+([SELF,...r.people].filter(online).length)+' в сети';
 return `<button class="title-id" ${act('info','','Информация о беседе')}>${isGroup?`<span class="head-symbol">${icon(roomIcon(r),24)}</span>`:threadImage(S.room,46)}<span><b class="truncate">${esc(r.name)}</b><small class="truncate">${stat}</small></span></button>`
}
function topbar(){
 const r=here(),split=hasSideChat();
 if(surfaceCall())return callHeading();
 return `<header class="topbar">
 ${ib('collapse','PanelLeftOpen','Открыть список','','open-side')}
 ${contactHeading()}<span class="grow"></span>
 ${r.kind==='direct'?meshButton(r.dm):''}
 ${privateCallRoom(r)&&!S.call&&(!meshOnly||meshRoom(S.room))?dialTools(S.room):''}
 ${split?ib('toggleChat','MessageCircleMore',S.chat?'Скрыть чат':'Открыть чат','','show-chat '+(S.chat?'selected':''),21):''}
 ${channelAlertButton(S.room)}<i class="vert"></i>${ib('findText','Search','Поиск в переписке','','find-action',21)}
 ${ib('more','Ellipsis','Действия с беседой','','menu-action',23)}
 </header>`;
}
function sessionStrip(){
 const other=voiceModel?.elsewhere;
 if(other&&!S.call){
  const phone=!!window.frameRoomAndroid;
  const label=phone?'Перейти на этот телефон':'Перейти на этот ПК';
  return `<div class="session-strip device-call" role="status"><span class="session-context">
   <small>${other.channel?'Канал':'Звонок'} ${phone?'на ПК':'на телефоне'}</small>
   <b class="truncate">${esc(other.label||'Разговор')}</b></span>
   <button class="btn primary" ${act('takeCall',other.sid)} ${voiceModel.taking||!other.available?'disabled':''}>
   ${voiceModel.taking?'Подключение…':other.available?label:'Переход недоступен'}</button></div>`;
 }
 const call=railAct(),share=S.share&&(!roomOpen()||S.share.room!==S.room);
 if(!call&&!share)return '';
 const channel=call&&rooms[S.call.key]?.kind==='voice';
 const label=call?'<b class="truncate">'+esc(rooms[S.call.key].name)+'</b>':'';
 return `<div class="session-strip ${channel&&!share?'channel-session':''}">${call?`<button class="back-call" ${act('room',S.call.key,'Вернуться в разговор')}>${levels()}${channel?`<span class="session-context"><small>${S.call.connected?'Голос подключён':'Подключение…'}</small>${label}</span>`:label}<time data-start="${S.call.start}">${formatTime(S.call.start)}</time></button>${compactButtons()}`:''}
 ${share?`<button class="back-call" ${act('room',S.share.room)}>${icon('ScreenShare',18)}<b class="truncate">${S.share.paused?'Пауза':'Ваш показ'} · ${esc(rooms[S.share.room].name)}</b></button>${ib('stop','CircleStop','Остановить показ','','red')}`:''}</div>`;
}
function stage(){
 if(!hasSideChat())return chatPanel(false)+(S.info?infoPane():'');
 const live=stream(),voice=here().kind==='voice'||surfaceCall(),emptyRoom=!live&&!voice;
 const body=surfaceCall()?callRoom():live?sharedStage():emptyRoom?`<div class="no-broadcast">${player()}</div>`:lobby();
 return `<main class="stage ${surfaceCall()?'immersive':''}">${body}</main>${mediaChat()?chatPanel(true):''}`
}
function render(opts={}){
 if(signal.aborted)return;
 if(roomOpen()&&!here()){S.view='chats';S.room=''}
 syncShare();
 const prev=$('.history'),past=prev?.scrollTop||0,atBottom=!prev||prev.scrollHeight-prev.clientHeight-past<32;
 const pos=$('.side-scroll')?.scrollTop||0,oldPage=$('.catalog')?.scrollTop||0;
 const typing=root.activeElement?.id==='compose',caret=typing?$('#compose').selectionStart:0;
 const profileFocus=root.activeElement?.matches('.rail-profile button:focus-visible')&&root.activeElement.dataset;
 const anchor=!popup.hidden&&!opts.top&&lastPopup?.dataset;
 if(!anchor)closePopup();hideTip();
 const inside=roomOpen(),call=surfaceCall(),side=call?(here().g!=null||S.call.channel)&&!S.focus:['chats','channels'].includes(section());
 document.title='FrameRoom — '+(inside?here().name:modulesInfo[S.view][0]);
 host.dataset.theme=S.dark?'night':'day';
 app.className=[side?'two':'one',S.drawer?'drawer':'',S.focus?'focus':'',S.reduce?'reduced':'',hasSideChat()&&mediaChat()?'with-chat':'',call?'calling':'',S.paper?'pattern':''].join(' ');
 app.innerHTML=navigation()+(side?sidebar():'')+`<div class="workspace">${sessionStrip()}${inside?topbar():''}<div class="body-area">${inside?stage():catalog()}</div></div>`+(S.drawer?'<button class="veil" data-do="collapse" aria-label="Закрыть меню"></button>':'')+(S.pip&&stream(S.pip)&&(!inside||S.room!==S.pip)?miniPlayer():'')+waitingCall();
 if($('.catalog'))$('.catalog').scrollTop=opts.top?0:oldPage;
 if(profileFocus&&!opts.top&&!dialog.open)$$('.rail-profile button').find(b=>
  b.dataset.do===profileFocus.do&&b.dataset.val===profileFocus.val)?.focus({preventScroll:true});
 if($('.side-scroll'))$('.side-scroll').scrollTop=opts.top&&!opts.reveal?0:pos;
 if(opts.reveal) $('.thread-row.active,.channel.active')?.scrollIntoView({block:'nearest'});
 const area=$('#compose'),h=$('.history');
 if(area){saveDraft(area);updateSend();if(typing&&!opts.top){area.focus({preventScroll:true});area.setSelectionRange(caret,caret)}}
 mentions.render(area);
 if(h)h.scrollTop=opts.bottom||atBottom?h.scrollHeight:past;
 refreshAudio();renderShare();renderVoice();applyStyles(root);if(people[SELF]?.uid)markRead();
 if(anchor&&$('.channel-alerts',popup)){
  restoreChannelAlerts(anchor);
 }else if(anchor&&anchor.do!=='participant'){
  lastPopup=$$('[data-do]',app).find(b=>b.dataset.do===anchor.do&&b.dataset.val===anchor.val&&b.getClientRects().length);
  if(lastPopup)position(popup,lastPopup);else closePopup();
 }
 syncParticipantMenu();
 refreshProfilePresence();
 journalViewChanged();
}
