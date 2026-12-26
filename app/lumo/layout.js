const modulesInfo={chats:['Чаты','MessageCircleMore'],calls:['Звонки','Phone'],channels:['Каналы','Hash'],friends:['Друзья','UsersRound']};
const roomOpen=()=>S.view==='room';
const section=()=>roomOpen()?isPrivate()?'chats':'channels':S.view;
const surfaceCall=()=>roomOpen()&&inCall()&&!S.miniCall;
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
function navigation(){
 const n=section(),hasNew=recent.some(k=>S.unread[k]);
 const channelNews=n!=='channels'&&groups.some(g=>g.channels.some(k=>S.unread[k]));
 return `<nav class="rail" aria-label="Основное меню FrameRoom">
 <button class="logotype" ${act('navigate','chats')} aria-label="FrameRoom · Мои чаты"><img src="${ASSETS.lumo}" width="39" alt="FrameRoom"></button>
 <div class="navlist">${Object.entries(modulesInfo).map(([key,[title,sym]])=>`<button class="rail-link ${key===n&&(!surfaceCall()||here().g!=null)?'on':''}" ${act('navigate',key)} ${key===n?'aria-current="page"':''}>${icon(sym,23)}<span>${title}</span>${(key==='chats'&&hasNew&&n!=='chats'||key==='friends'&&S.invitations.some(i=>people[i].state==='incoming')||key==='channels'&&(channelNews||api.state().offers.length>0))?'<i></i>':''}</button>`).join('')}</div>
 ${S.call&&privateCallRoom(rooms[S.call.key])?`<button class="rail-link current-session" ${act('room',S.call.key,'Текущий разговор')}>${levels()}<span>Звонок</span></button>`:''}
 <span class="grow"></span>
 ${ib('theme',S.dark?'Sun':'Moon',S.dark?'Светлая тема':'Тёмная тема','','rail-tool',21)}
 ${ib('settings','Settings','Настройки','','rail-tool',22)}
 <button class="my-face" ${act('profile',SELF,'Мой профиль')}>${ava(SELF,41,true)}</button>
 </nav>`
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
function channelSidebar(){
 return `<div class="side-head"><button ${act('navigate','channels')}><h1>Каналы</h1></button>${ib('newgroup','Plus','Создать группу','','new-button',21)}</div>${finder()}
 <div class="side-scroll scroll channels-tree"><button class="jump overview ${S.view==='channels'?'active':''}" ${act('navigate','channels')}>${icon('Radio',20)} Обзор каналов</button>
 ${friendsDirectory(true)}${groups.map(g=>{
  const open=S.expanded.has(g.id),unread=open?0:g.channels.reduce((total,k)=>total+(S.unread[k]||0),0);
  return `<section class="group-block"><button class="group-title" ${act('expand',g.id)} aria-expanded="${open}">${groupMark(g.id,33)}<b class="truncate">${esc(g.name)}</b><span class="grow"></span>${unread?`<span class="unread">${unread}</span>`:''}${icon(open?'ChevronDown':'ChevronRight',17)}</button>
  ${open?`<div class="group-indent">${channelSections(g,true)}${canManageGroup(g.id)?`<button class="jump add-channel" ${act('newchannel',g.id)}>${icon('Plus',17)}Новый канал</button>`:''}
  </div>`:''}</section>`
 }).join('')}</div>`
}
function sidebar(){
 return `<aside class="sidebar" aria-label="${section()==='chats'?'Чаты':'Каналы'}">${section()==='chats'?threadSidebar():channelSidebar()}</aside>`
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
 ${privateCallRoom(r)&&!S.call?dialTools(S.room):''}
 ${split?ib('toggleChat','MessageCircleMore',S.chat?'Скрыть чат':'Открыть чат','','show-chat '+(S.chat?'selected':''),21):''}
 <i class="vert"></i>${ib('findText','Search','Поиск в переписке','','find-action',21)}
 ${ib('more','Ellipsis','Действия с беседой','','menu-action',23)}
 </header>`;
}
function sessionStrip(){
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
 const anchor=!popup.hidden&&!opts.top&&lastPopup?.dataset;
 if(!anchor)closePopup();hideTip();
 const inside=roomOpen(),call=surfaceCall(),side=call?here().g!=null&&!S.focus:['chats','channels'].includes(section());
 document.title='FrameRoom — '+(inside?here().name:modulesInfo[S.view][0]);
 host.dataset.theme=S.dark?'night':'day';
 app.className=[side?'two':'one',S.drawer?'drawer':'',S.focus?'focus':'',S.reduce?'reduced':'',hasSideChat()&&mediaChat()?'with-chat':'',call?'calling':'',S.paper?'pattern':''].join(' ');
 app.innerHTML=navigation()+(side?sidebar():'')+`<div class="workspace">${sessionStrip()}${inside?topbar():''}<div class="body-area">${inside?stage():catalog()}</div></div>`+(S.drawer?'<button class="veil" data-do="collapse" aria-label="Закрыть меню"></button>':'')+(S.pip&&stream(S.pip)&&(!inside||S.room!==S.pip)?miniPlayer():'');
 if($('.catalog'))$('.catalog').scrollTop=opts.top?0:oldPage;
 if($('.side-scroll'))$('.side-scroll').scrollTop=opts.top&&!opts.reveal?0:pos;
 if(opts.reveal) $('.thread-row.active,.channel.active')?.scrollIntoView({block:'nearest'});
 const area=$('#compose'),h=$('.history');
 if(area){saveDraft(area);updateSend();if(typing&&!opts.top){area.focus({preventScroll:true});area.setSelectionRange(caret,caret)}}
 mentions.render(area);
 if(h)h.scrollTop=opts.bottom||atBottom?h.scrollHeight:past;
 refreshAudio();renderShare();renderVoice();applyStyles(root);if(people[SELF]?.uid)markRead();
 if(anchor){
  lastPopup=$$('[data-do]',app).find(b=>b.dataset.do===anchor.do&&b.dataset.val===anchor.val&&b.getClientRects().length);
  if(lastPopup)position(popup,lastPopup);else closePopup();
 }
 syncParticipantMenu();
}
