// A1 navigation. Only local view state, no membership changes on navigation.
let selectedGroup30=0,folded30=false;
const activeGroup30=()=>groups[roomOpen()?here()?.g:selectedGroup30]||groups[0];
const designCommand30={list30:'C01.list',pinThread:'C01.pin',pinActive30:'C01.pin',moveChannel:'G02.options',composeChat:'C01.new',findText:'C02.find',messageMenu30:'C02.options',reply:'C02.reply',smile:'C02.reaction',attach:'C05.attach',dm:'F01.text',join:'V02.dial',video:'V10.video',share:'S01.chat',newCategory:'G02.createSection',groupMenu30:'G01.edit',newgroup:'G01.new',more:'C02.more',settings:'P01.settings'};
const chatKey30=(a,sym,tip,v='',cls='',size=20)=>`<button type="button" class="ico ${cls}" data-id="${v==='compose'?'C03.emoji':frMobile&&a==='list30'?'M01.back':designCommand30[a]||a}" ${act(a,v,tip)}>${frIcon(sym,size)}</button>`;
let replacementReviewed30=false;
function start30(){
 let replaced=false;
 try{replaced=sessionStorage.getItem('fr-session-replaced')==='1';}catch{}
 const brand=`<img width="64" class="frSymbol" src="${ASSETS.lumo}" alt=""><h1>FrameRoom</h1>`;
 if(replaced&&!replacementReviewed30){
  const action=`<button class="primary" data-id="A04.return" ${act('returnLogin30')}>Ко входу</button>`;
  if(frMobile)return `<div class="phScroll stack phWelcome revoked30"><img width="64" class="frSymbol" src="${ASSETS.lumo}" alt=""><h1>Телефон отвязан</h1>
   <p role="alert">Связь с ПК прекращена. Чтобы вернуться в свой профиль, войдите снова.</p>${action}</div>`;
  return `<div class="scroll column frWelcome"><div class="start stack revoked30"><div class="center">${brand}</div>
   <div class="note" role="alert">Сеанс завершён. Другой ПК заменил этот компьютер. Войдите заново.</div>${action}</div></div>`;
 }
 if(frMobile)return `<div class="phScroll stack phWelcome">${brand}<p>Откройте свой профиль на телефоне</p>
 <button class="primary" ${act('linkedDesktop')}>${frIcon('qr')}<span>Войти с помощью ПК</span></button>
 <button class="secondary" ${act('setup')}>${frIcon('user')}<span>Создать профиль</span></button>
 <button class="green" ${act('restoreBackup')}>Восстановить из копии</button></div>`;
 return `<div class="scroll column frWelcome"><div class="start stack"><div class="center">${brand}</div>
 ${[['setup','user','Создать профиль','Бесплатно · PIN по желанию'],['linkedDesktop','qr','Войти по QR','Подтвердить на телефоне'],['restoreBackup','cloud','Восстановить из файла','Копия .frbackup и отдельный ключ']].map(([a,ic,label,help])=>`<button class="entry account-option" ${act(a)}>${frIcon(ic)}<div class="grow"><b class="cut">${label}</b><small class="cut">${help}</small></div>${frIcon('next',16)}</button>`).join('')}</div></div>`;
}
function servers30(){
 return groups.map(g=>{
  let seats=0,unread=0;
  for(const k of g.channels){
   if(rooms[k]?.kind==='voice')seats+=rosterFor(k).length;
   unread+=S.unread[k]||0;
  }
  const selected=section()==='channels'&&g===activeGroup30();
  const tip=g.name+(seats?' · В голосовых каналах — '+seats:'')+(unread?' · Непрочитанных — '+unread:'');
  const badge=(key,n)=>n?'<span class="groupCount30 '+key+'" aria-hidden="true">'+frIcon(key==='inVoice'?'friends':'chat',13)+(n>99?'99+':n)+'</span>':'';
  return `<button class="${frMobile?'phGroup':'server'}${selected?(frMobile?' chosen':' sel'):''}" ${act('server30',g.id)} title="" data-tip="${esc(tip)}" aria-label="${esc(g.name)}" aria-description="${esc(tip.slice(g.name.length+3))}" data-room="${g.id}" data-id="G02.open" ${selected?'aria-current="true"':''}>${groupMark(g.id,44)}${badge('inVoice',seats)}${badge('newPosts',unread)}</button>`;
 }).join('');
}
function nav30(deck){
 const n=section(),missed=missedCallCount(),items=frMobile?['chats','channels','friends','calls','account']:['chats','friends','calls','channels'];
 const navIds=frMobile?{account:'M01.account',chats:'M01.inbox',channels:'M01.directory',friends:'M01.friends',calls:'M01.log'}:{chats:'C01.chat',friends:'C01.friends',calls:'C01.log',channels:'G02.toggle'};
 const main=items.filter(k=>k!=='channels'||!meshOnly).map(k=>{
  const selected=k===n,group=k==='channels',profile=k==='account';
  const ic=profile?ava(SELF,24,true):frIcon(({chats:'chat',friends:'friends',calls:'phone',channels:'group'})[k],22);
  const pending=k==='friends'?S.invitations.filter(i=>people[i].state==='incoming').length:k==='calls'?missed:k==='chats'?recent.filter(r=>S.unread[r]).length:0;
  const label=modulesInfo[k][0],fold=group&&!frMobile;
  return `<button class="${profile?'my-face ':''}${frMobile?'phTab':fold?'groupSwitch':''}${selected?(frMobile?' chosen':' sel'):''}" ${act('navigate',k)} data-id="${navIds[k]}" ${selected?'aria-current="page"':''} ${fold?`aria-expanded="${!folded30}" aria-controls="roomRail"`:''}>
  ${frMobile?`<span>${ic}${profile?'<b class="srName">'+displayName(SELF)+'</b>':''}</span>`:ic}${fold?'<span>Группы</span>'+frIcon('fold',14):label}${pending?`<b class="badge ${k==='calls'?'missed-badge':''}" data-count="${pending}" aria-label="Новых · ${pending}">${pending}</b>`:''}</button>`;
 }).join('');
 if(frMobile)return `<nav class="phNav navlist" aria-label="Основное меню">${main}</nav>`;
 return `<nav data-zone="C01" class="rail navlist ${deck?'':'rail-profile'}" aria-label="Основное меню">${main}
 ${meshOnly?'<span class="grow"></span>':`<div class="railSpace ${folded30?'folded':''}"><div id="roomRail" class="servers scroll" ${folded30?'hidden':''}>${servers30()}</div>${chatKey30('newgroup','plus','Создать группу','','addRoom')}</div>`}
 ${deck?'':chatKey30('settings','gear','Настройки')+`<button class="mineAv my-face" data-id="F03.me" ${act('profile',SELF,'Мой профиль')}>${ava(SELF,34,true)}</button>`}</nav>`;
}
function deck30(){
 const me=people[SELF];
 return `<footer class="profileDeck rail-profile">${S.call&&!pendingDial30()&&typeof mediaSideDock==='function'?mediaSideDock():''}
 <div class="profileLine"><button class="profileSelf my-face" data-id="F03.me" ${act('profile',SELF,'Мой профиль · '+me.name)}>
 ${ava(SELF,34,true)}<div class="grow"><b class="cut">${displayName(SELF)}</b><small class="cut">${esc(me.bio)}</small></div></button>
 ${S.call&&!pendingDial30()?(typeof mediaAudioKeys==='function'?mediaAudioKeys():profileAudio()):''}${chatKey30('settings','gear','Настройки','','tiny profile-settings',18)}</div></footer>`;
}
function inbox30(){
 const list=recent.filter(k=>rooms[k]&&(S.folder==='all'||S.folder==='new'&&S.unread[k]||S.folder===rooms[k].kind));
 const row=k=>{
  const r=rooms[k],m=latestMessage30(r.messages),pin=S.pins.has(k),unread=S.unread[k],selected=!frMobile&&roomOpen()&&S.room===k;
  const prefix=!m?'':m.user===SELF?'Вы · ':r.kind==='group'?people[m.user]?.name+' · ':'';
  const preview=inCall(k)?levels()+' Идёт звонок':S.drafts[k]||S.pendingFile[k]?'<span class="amber">Черновик</span> · '+esc(S.drafts[k]||'Вложение'):!m?'Начните разговор':esc(prefix)+(m.voice?frIcon('mic',14)+' Голосовое · '+duration(m.voice):esc(m.text||m.file?.name||(m.photo?'Фото':'')));
  return `<button class="entry thread-row ${selected?'sel active':''}" ${act('room',k)} data-thread="${esc(k)}" data-id="C01.thread" ${selected?'aria-current="true"':''}>
   ${r.kind==='group'?'<span class="av roomMark">'+frIcon('friends',22)+'</span>':threadImage(k,44)}
   <div class="grow"><b class="cut">${esc(r.name)}</b><small class="cut">${preview}</small></div>
   <div class="meta"><time>${m?messageClock30(m):''}</time>${mentionBadge(k)||(unread?`<span class="badge">${unread}</span>`:pin?frIcon('pin',14):'')}</div></button>`;
 };
 const header=`<h1 class="cut">Чаты</h1></div><div class="row">${chatKey30('composeChat','edit','Новый чат','',frMobile?'newPh':'tiny secondary',frMobile?21:18)}`;
 const body=['Закреплённые','Недавние'].map((title,i)=>{const keys=list.filter(k=>S.pins.has(k)===!i);return keys.length?'<div class="eyebrow">'+title+'</div>'+keys.map(row).join(''):'';}).join('');
 return frMobile?`<div class="phBar"><div class="grow">${header}</div></div><div class="phScroll phInbox side-scroll"><button class="phSearch" data-id="C01.quick" ${act('search')}>${frIcon('search',18)}Поиск по FrameRoom</button>${body||welcome()}</div>`:
 `<div class="sideTop"><div class="spread"><div>${header}</div></div></div><div class="scroll list grow side-scroll">${body||(meshOnly?empty('Пока нет чатов','Здесь появятся ваши беседы.'):'<div class="note">Здесь появятся ваши беседы. Добавьте друга по коду.</div><button class="primary" data-id="F02.first" '+act('addfriend')+'>'+frIcon('add',16)+'Добавить друга</button>')}</div>`;
}
const knownGroups30=new WeakSet();
function currentChannel(){
 if(!S.call?.channel)return '';
 const key=S.call.key,r=rooms[key];
 if(!r)return '';
 const g=groups[r.g],category=r.category;
 if(g?.channels.includes(key)&&g===activeGroup30()&&S.expanded.has(g.id)&&
    (category||!branchFolds30.has(g.id+'|'+r.kind))&&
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
  </div>${occupantsHtml(list,true,key)}</div>
 </section>`;
}
function groups30(){
 const g=activeGroup30();
 if(g&&!knownGroups30.has(g)){knownGroups30.add(g);S.expanded.add(g.id);}
 const head=g?`${canManageGroup(g.id)?chatKey30('newCategory','folderPlus','Новая категория',g.id,frMobile?'':'tiny',18):''}${chatKey30('groupMenu30','more','Состав и настройки группы',g.id).replace('data-do=', 'data-alert="'+(canMuteGroup(g)?alertBell(g.id,true).state:'group')+'" data-do=')}`:'';
 const tree=currentChannel()+friendsDirectory(true)+(g?pinnedChannels()+`<div class="group-indent group-block" ${S.expanded.has(g.id)?'':'hidden'} data-group-id="${g.id}">${channelSections(g,true)}</div>`:empty('Пока нет групп','Создайте группу, чтобы добавить каналы.'));
 if(frMobile)return `<div class="phBar"><div class="grow"><h1 class="cut">Группы</h1></div>${chatKey30('newgroup','plus','Создать группу','','newPh')}</div>
 <div class="phSplit"><div class="phRail phScroll">${servers30()}</div><div class="grow phScroll phTree side-scroll channels-tree">
 ${g?`<div class="phGroupTitle group-head"><button class="grow group-title cut" ${act('expand',g.id)} aria-expanded="${S.expanded.has(g.id)}">${esc(g.name)}</button>${head}</div>`:''}<div class="chan">${tree}</div></div></div>`;
 return `<div class="groupCover group-head">${g?groupMark(g.id,32):''}${g?`<button class="group-title" ${act('expand',g.id)} aria-expanded="${S.expanded.has(g.id)}"><h1 class="cut">${esc(g.name)}</h1></button>`:'<h1>Группы</h1>'}${head}</div><div class="scroll list grow chan side-scroll channels-tree">${tree}</div>`;
}
function account30(){
 const commandIds={appearance3:'theme',soundSettings:'voice',uiSounds:'signals',mediaVideoSettings:'quality',devices:'devices',nativeMirror30:'phone',access:'privacy',developer:'network',backupHub30:'copies',mobileUpdates:'update',help30:'help',settings:'settings'};
 const block=(items)=>'<div class="phBlock">'+items.filter(Boolean).map(([a,ic,title])=>`<button class="entry" data-id="M02.${commandIds[a]}" ${act(a)}>${frIcon(ic)}<div class="grow"><b class="cut">${title}</b></div>${frIcon('next',16)}</button>`).join('')+'</div>';
 return `<div class="phBar"><div class="grow"><h1 class="cut">Профиль</h1></div>${!meshOnly?chatKey30('addfriend','qr','Код друга').replace('data-id="addfriend"','data-id="F02.my"'):''}</div>
 <div class="phScroll phProfile side-scroll"><button class="entry mePh" data-id="A01.me" ${act('profile',SELF)}>${ava(SELF,58,true)}<div class="grow"><b class="cut">${displayName(SELF)}</b><small class="cut">${esc(people[SELF].bio)}</small></div>${frIcon('edit')}</button>
 ${block([['appearance3','sun','Оформление'],['soundSettings','head','Микрофон и звук'],['uiSounds','bell','Уведомления и звуки'],['mediaVideoSettings','stats','Качество показа']])}
 ${block([!meshOnly&&['devices','mobile','Связанные устройства'],window.frameRoomFullMedia&&['nativeMirror30','screen','Экран телефона'],['access','lock','Приватность и PIN'],api.transportSettings&&['developer','tune','Соединение'],['backupHub30','cloud','Резервные копии']])}
 ${block([mobileUpdates&&['mobileUpdates','down',mobileUpdates.deferred()?'Обновление отложено':'Обновления'],['help30','help','Помощь'],['settings','gear','Настройки']])}
 ${window.frameRoomFullMedia?'<button class="entry" '+act('nativeSession30')+'>'+frIcon('exit')+'<div class="grow"><b class="cut">Завершить сеанс</b><small>'+(api.security?.snapshot?.().pin?'Остановить связь на телефоне':'Сначала задайте PIN для повторного входа')+'</small></div>'+frIcon('next',16)+'</button>':''}</div>`;
}

function conversationDial30(r,compact=false){
 if(!privateCallRoom(r)||meshOnly&&!meshRoom(S.room)||!roleVoice30(r))return '';
 const dial=(cmd,symbol,label,value,blocked=false)=>{
  const html=chatKey30(cmd,symbol,label,value,'phone-link').replace('data-id="'+(designCommand30[cmd]||cmd)+'"','data-id="V02.dial"');
  return blocked?html.replace('<button ','<button disabled '):html;
 };
 const other=voiceModel?.elsewhere;
 if(!S.call&&other&&!directMesh30())return dial('takeCall','transfer',frMobile?'Перейти на этот телефон':'Перейти на этот ПК',other.sid,!other.available||voiceModel.taking);
 if(S.call){
  if(inCall(S.room)||r.kind!=='direct'||S.call.others.includes(r.dm)||meshCall()||directMesh30())
   return dial('room','head','К разговору',S.call.key);
  return dial('inviteFromThread30','add','Пригласить в разговор',S.call.sid,!inviteAvailable30());
 }
 return dial('join','phone','Аудиозвонок',S.room)+(!compact&&!frMobile&&!meshRoom(S.room)?chatKey30('video','cam','Видеозвонок',S.room,'optional video-link'):'');
}
function heading30(){
 if(surfaceCall())return callHeading();
 const r=here(),group=r.g!=null,dm=r.kind==='direct',split=hasSideChat();
 const voice=group&&r.kind==='voice'&&!split,emptyStream=group&&r.kind==='stream'&&!split;
 const back=voice&&inCall(),full=voice&&!back&&findChannel(S.room)?.count>=6;
 const sub=frMobile&&group?'Без облака · '+esc(groups[r.g]?.name||''):group?'<span class="contextPrefix">'+(voice?back?'Вы в голосе':'Только чат':groupName(r.g))+' · </span>Без облачной доставки':dm?esc(people[r.dm].status):countName(conversationMembers(r).length);
 const key=chatKey30;
 const utility=frMobile&&group&&!split;
 const desktopChannel=group&&!frMobile&&!split;
 let lastMention=-1;
 if(desktopChannel){
  for(let i=r.messages.length-1;i>=0;i--){
   if((lastMention<0||r.messages[i].at>r.messages[lastMention].at)&&r.messages[i].user!==SELF&&mentions.mine(r.messages[i]))lastMention=i;
  }
 }
 const more=key('more','more','Действия с беседой','','moreDirect menu-action');
 return `<header class="topbar ${frMobile?'phBar phTop':'chatHead'}${group?' channelHead':''}${voice?' withJoin voice-lobby':emptyStream?' no-broadcast':''}">
 ${key('list30','back','К списку','',frMobile?'':'mobileOnly tiny open-side')}
 ${desktopChannel?'<div class="channelTitle30">':''}<button class="${frMobile?'grow phWho':'person'}" ${act(group&&!frMobile&&!split?'channelInfo30':'info','','Информация о беседе')} data-id="C02.info">
 ${group?'<span class="av frChannelAvatar">'+icon(roomIcon(r),22)+'</span>':threadImage(S.room,frMobile?36:40)}<div class="grow"><b class="cut">${esc(r.name)}</b><small class="cut">${sub}</small></div></button>${desktopChannel?more+'</div>':''}
 ${dm?meshButton(r.dm):''}
 ${utility&&r.kind==='text'&&canManageGroup(r.g)?key('moveChannel','gear','Настроить канал',S.room):''}
 ${voice&&(back||roleVoice30(r))?`<button data-id="${back?'V07.toChannel':'G03.join'}" class="secondary join30" ${act(back?'room':'join',S.room,back?'К голосу':full?'Канал заполнен':joinWithMic()?'Войти с микрофоном':'Войти без микрофона')} ${full?'disabled':''}>${frIcon(back?'head':'mic',16)}<span>${back?'К голосу':full?'Канал заполнен':'Войти голосом'}</span></button>`:''}
 ${conversationDial30(r)}
 ${!utility&&!frMobile&&!split&&canPresentTo(S.room)?key('share','share',S.share?'Мой показ':'Показать экран','',emptyStream?'':'optional'):''}
 ${split?key('toggleChat','chat',S.chat?'Скрыть чат':'Открыть чат','','show-chat '+(S.chat?'sel':'')):''}
 ${lastMention>=0?key('jumpMessage','mention','К упоминанию',lastMention,'toMention').replace('data-id="jumpMessage"','data-id="G05.jump"'):''}${group&&!utility?channelAlertButton(S.room):''}
 ${frMobile?'':key('findText','search','Поиск в переписке','','optional find-action')+(isPrivate()?key('pinThread','pin',S.pins.has(S.room)?'Открепить чат':'Закрепить чат','','pinDirect '+(S.pins.has(S.room)?'sel':'')):group&&canSetChannelAlerts(S.room)?key('pinActive30','pin',r.pinnedChannel?'Открепить канал':'Закрепить канал','','pinDirect '+(r.pinnedChannel?'sel':'')):'')}
 ${desktopChannel?'':more}</header>${utility?`<div class="roomUtility">${emptyStream&&canPresentTo(S.room)?
  `<button data-id="S01.channel" ${act('share')}>${frIcon('share',18)}${S.share?'Мой показ':'Показать экран'}</button>`:
  `<small class="sub">${voice?back?'В голосе':'Только чат':r.kind==='stream'?'Трансляция':'Текстовый канал'}</small>`}
  <span class="grow"></span>${key('mentions30','mention','Упоминания','','toMention').replace('data-id="mentions30"','data-id="G05.jump"')}${channelAlertButton(S.room)}</div>`:''}`;
}
function memberRail30(){
 if(frMobile||frUI.dataset.layout!=='discord'||!roomOpen()||here()?.g==null||here().guest||hasSideChat())return '';
 const ids=conversationMembers(here()).filter(id=>people[id]);
 return '<aside class="dcRoster scroll">'+[true,false].map(on=>{
  const rows=ids.filter(id=>(online(id)||id!==SELF&&!friends.includes(id)&&groupRoles30.connected(groups[here().g],id))===on);
  return rows.length?`<div class="eyebrow">${on?'В сети':'Не в сети'} · ${rows.length}</div>`+rows.map(id=>`<button class="dcPerson ${on?'':'offlineMember'}" ${act('profile',id)}>${ava(id,32,true)}<span class="cut">${displayName(id)}</span>${roleBadge30(groups[here().g],id,true)}</button>`).join(''):'';
 }).join('')+'</aside>';
}
// A joined one-to-one stream has its own stage heading. Chat actions
// belong to the adjacent conversation, even when it overlays a narrow stage.
function directViewer30(){
 return !frMobile&&roomOpen()&&!surfaceCall()&&here()?.kind==='direct'&&!!stream()?.joined;
}
function viewerChatHead30(r){
 return `<header class="chatHead viewerChatHead30"><button class="person" ${act('info','','Информация о беседе')} data-id="C02.info">
  ${threadImage(S.room,32)}<div class="grow"><b class="cut">${esc(r.name)}</b><small class="cut">${esc(people[r.dm].status)}</small></div></button>
  ${meshButton(r.dm)}${surfaceCall()?inviteAvailable30()?mediaKey('V07.invite','voiceInvite','add','Пригласить в разговор','tiny'):'':conversationDial30(r,true)}
  ${mediaKey('C02.menu','more','more','Действия с беседой','tiny')}${mediaKey('S07.closeChat','toggleChat','x','Скрыть чат','tiny')}</header>`;
}
function surface30(inside,call,side){
 const first=!people[SELF].uid&&!meshOnly,view=section(),list=!inside&&['chats','channels'].includes(view);
 const front=inside&&(!S.drawer||call),groupsView=view==='channels';
 if(inside&&hasSideChat()&&mediaChat()&&(directViewer30()||innerWidth<1100&&!(groupsView&&call&&S.drawer)))side=false;
 const bar=typeof nativeTitleBar30==='function'?nativeTitleBar30():'';
 const popupLayer=(S.pip&&stream(S.pip)&&(!inside||S.room!==S.pip)?miniPlayer():'')+(frMobile?'':waitingCall());
 const mode=front?call?'call':hasSideChat()?'media':'chat':({chats:'inbox',account:'account',calls:'log',friends:'friends',channels:'directory'})[view];
 app.className=[frMobile?'android ph-'+mode:'shell',first&&frMobile?'entryPhone':'',side?'two withDeck':'one',
  S.drawer?'drawer':'',S.focus?'focus':'',S.reduce?'reduced':'',hasSideChat()&&mediaChat()?'with-chat':'',call?'calling withVideo':'',S.paper?'pattern':'',front?'showThread':'showList',groupsView?'inGroups':''].filter(Boolean).join(' ');
 if(first)return bar+'<div class="welcome entryStart">'+start30()+'</div>'+popupLayer;
 const simple=inside&&!hasSideChat();
 const content=()=>inside?(simple?chatPanel(false)+(S.info?infoPane():'')+memberRail30():(directViewer30()?'':heading30())+'<div class="body-area">'+stage()+'</div>'):catalog();
 const listHtml=()=>groupsView?groups30():inbox30();
 if(frMobile){
  const screen=front?content():list||inside?listHtml():view==='account'?account30():catalog();
  return `<div class="phAux">${waitingCall()}${sessionStrip()}</div><main class="phMain workspace">${screen}</main>${front?'':nav30(false)}${popupLayer}`;
 }
 const aside=side?`<aside class="column side sidebar" data-zone="${groupsView?'G02':'C01'}" aria-label="${groupsView?'Группы':'Чаты'}">${listHtml()}${deck30()}<div class="grip" data-id="C01.resize" role="separator" aria-label="Ширина списка" aria-orientation="vertical" tabindex="0"></div></aside>`:'';
 const blank=groupsView&&!inside?`<div class="catalog scroll groupLanding">${groups.length?empty('Выберите канал','Откройте переписку или подключитесь к разговору.'):empty('Пока нет групп','Создайте группу, чтобы добавить каналы.')}<button class="primary" ${act('newgroup')}>${frIcon('plus')}Создать группу</button></div>`:'';
 const moving=voiceModel?.elsewhere&&!S.call||!!ringBar30();
 const deckVisible=side&&(!front||groupsView&&innerWidth>=740||innerWidth>980);
 return bar+`<div class="body">${nav30(deckVisible)}${aside}<main class="${side||inside?'workspace':'pane'}">${moving?'':sessionStrip()}<div class="surfaceContent">${blank||content()}</div></main></div>${moving?'<div class="outsideVoice">'+sessionStrip()+'</div>':''}${popupLayer}`;
}
function chooseGroup30(id){
 const g=groups[id];if(!g)return;
 selectedGroup30=id;folded30=false;S.expanded.add(id);
 const key=g.channels.includes(S.lastChannel)?S.lastChannel:g.channels.find(k=>rooms[k]?.kind==='text');
 if(frMobile||!key)navigate('channels');else room(key);
}
function navAction30(a,v,b){
 switch(a){
 case 'returnLogin30':
  if(!people[SELF].uid){
   replacementReviewed30=true;
   try{sessionStorage.removeItem('fr-session-replaced')}catch{}
   render({top:true});
   $('.phWelcome button,.frWelcome button')?.focus({preventScroll:true});
  }
  break;
 case 'navigate':
  if(v==='channels'&&!frMobile&&groups.length){
   if(section()==='channels'){folded30=!folded30;render();}
   else chooseGroup30(selectedGroup30);
  }else if(frMobile&&v==='chats'){showList30('chats');}
  else navigate(v);
  break;
 case 'list30':showList30(section());break;
 case 'acceptDrop30':{
  if(frMobile)break;
  acceptDrop30=!acceptDrop30;
  try{localStorage.setItem('fr-drop-files-v1',acceptDrop30?'on':'off');}catch{toast('Настройка действует до закрытия окна.');}
  b.setAttribute('aria-checked',String(acceptDrop30));$('.switch',b)?.classList.toggle('on',acceptDrop30);break;
 }
 case 'server30':chooseGroup30(+v);break;
 case 'threadPin30':
  if(!rooms[v]||!recent.includes(v))break;
  if(S.pins.has(v))S.pins.delete(v);else S.pins.add(v);
  chatStore.schedule();render({reveal:true});break;
 case 'threadFind30':case 'threadInfo30':case 'threadShare30':{
  if(!rooms[v]||!recent.includes(v))break;
  if(!roomOpen()||S.room!==v)room(v,!!S.call);
  if(a==='threadFind30')findMessages();
  if(a==='threadInfo30')extraAction('info','',b);
  if(a==='threadShare30'&&canPresentTo(v))shareAction('share','',b);
  break;
 }
 case 'dismissMenu30':break;
 case 'channelInfo30':{
  const r=here();
  if(!roomOpen()||r?.g==null||r.guest||dialog.open)break;
  const key=S.room;
  const pin=canSetChannelAlerts(key)?menuItem30('C01.pin','pinActive30',r.pinnedChannel?'Открепить':'Закрепить','pin',key):'';
  const search=$('.chatHead [data-do=findText]',app)?.getClientRects().length?'':menuItem30('C02.search','findText','Поиск в беседе','search');
  const bell=$('.chatHead [data-do=channelAlerts]',app)?.getClientRects().length||!canSetChannelAlerts(key)?'':menuItem30('G06.options','channelAlerts','Уведомления','bell',key);
  const share=S.share||$('.chatHead [data-do=share]',app)?.getClientRects().length||meshOnly?'':canPresentTo(key)?
   menuItem30('S01.info','share','Показать экран','share'):!S.call?menuItem30('S01.info','threadAudience30','Показать экран','share'):'';
  const list=pin+search+share+bell;
  if(list)menu(b,menuHeading30(r.name)+list);
  else extraAction('info','',b);
  break;
 }
 case 'pinActive30':{
  if(v&&v!==S.room)break;
  if(!canSetChannelAlerts(S.room))break;
  const result=chatStore.pinChannel(S.room,!here().pinnedChannel);if(result)render();else toast('Не удалось сохранить закрепление.');break;
 }
 case 'mentions30':{
  const items=here().messages.map((m,i)=>mentions.mine(m)?'<button class="entry" '+act('jumpMessage',i)+'>'+ava(m.user,32)+'<span class="grow cut">'+esc(m.text)+'</span></button>':'').reverse().join('');
  present('mentions30','Упоминания',items||empty('Нет упоминаний','Здесь появятся сообщения с вашим именем.'),'','picker');break;
 }
 case 'help30':help30();break;
 case 'report30':report30();break;
 case 'prepareReport30':{
  const issue=$('#issue30',dialog);
  if(!issue||S.dialog!=='report30')break;
  const details=issue.value.trim();
  present('reportPreview30','Состав отчёта','<div class="note">Проверьте описание перед копированием. FrameRoom не отправляет отчёт автоматически.</div><textarea rows="9" readonly aria-label="Данные отчёта" id="localReport30">'+esc(localSummary30()+(details?'\n\n'+details:''))+'</textarea>',actions('copyReport30','Скопировать'),'form-sheet','report30');
  break;
 }
 case 'copyReport30':{
  const field=$('#localReport30',dialog);
  if(!field)break;
  const fallback=()=>{field.focus();field.select();};
  if(navigator.clipboard)navigator.clipboard.writeText(field.value).then(()=>{b.textContent='Скопировано';},fallback);
  else fallback();
  break;
 }
 case 'backupHub30':presentSetting30('backupHub','Резервные копии','<div class="note">Файл .frbackup и отдельный ключ храните раздельно. Для восстановления откройте экран входа.</div>'+
    settingsEntry30('backup','cloud','Создать копию','С историей или без неё')+
    settingsEntry30('checkBackup','file','Проверить копию','Без изменения профиля'),'backup');break;
 case 'quickCall30':{
  if(!friends.includes(+v))break;
  const key=dm(+v),active=inCall(key)||S.call?.others.includes(+v);
  menu(b,menuHeading30(people[+v].display||people[+v].name)+'<section class="voiceMenu30 quickRedial30">'+
   (active?option('room','Вернуться в разговор','CornerUpLeft',S.call.key):
   option('dial','<span class="cut">Позвонить · '+displayName(+v)+'</span>','Phone',v)+(meshPerson(+v)?'':option('video','Видеозвонок','Video',key)))+
   option('dm','Написать','MessageCircleMore',v)+'</section>');break;
 }
 case 'groupAlerts30':if(groups[+v])alertSheet30(S.room,+v,true);break;
 case 'groupMenu30':membership30(+v);break;
 case 'threadMembers30':if(roomOpen()&&here()?.kind==='group')membership30(S.room,true);break;
 case 'groupPeople30':if(groups[+v])present('groupPeople','Участники',groupMembers(+v).map(id=>personLine(id,'profile','',roleBadge30(groups[+v],id))).join(''));break;
 case 'messageMenu30':{
  const m=here()?.messages[+v];if(!m)break;
  menu(frMobile?b.closest('.msg'):b,menuHeading30('Сообщение')+(!meshRoom(S.room)&&!roleReadOnly30(here())?option('reply','Ответить','Reply',v)+option('smile','Добавить реакцию','Smile',v):'')+(m.text?option('copyMessage30','Копировать текст','Copy',v):'')+(m.file?option('download','Сохранить','Download',v):'')+option('profile','Профиль','UserRound',m.user));break;
 }
 case 'copyMessage30':{
  const text=here()?.messages[+v]?.text;
  if(text)navigator.clipboard?.writeText(text).then(()=>toast('Текст скопирован'),()=>toast('Нет доступа к буферу обмена'));
  break;
 }
 case 'latest30':{
  const h=$('.history'),typing=frMobile&&root.activeElement?.id==='compose';
  if(h)h.scrollTo({top:h.scrollHeight,behavior:S.reduce||typing?'instant':'smooth'});
  break;
 }
 default:return false;
 }
 return true;
}
const scroll30=new Map();
function showList30(view){
 if(roomOpen()&&here()?.g!=null)selectedGroup30=here().g;
 dismiss();resetRecording();stopAudio();S.view=view;S.drawer=false;S.info=false;S.focus=false;S.miniCall=!!S.call;render({top:true});
}
function bindView30(){
 if(frMobile)paintBand30();
 const rail=$('#roomRail,.phRail'),side=$('.side-scroll');
 if(rail)rail.scrollTop=scroll30.get('servers')||0;
 if(side&&frMobile)side.scrollTop=scroll30.get(section()+':'+selectedGroup30)||0;
 const grip=$('.grip');
 if(grip){
  const size=n=>{
   const width=range(224,Math.min(460,innerWidth*.42),Math.round(n));
   app.style.setProperty('--fr-side',width+'px');grip.setAttribute('aria-valuenow',String(width));
  };
  grip.onpointerdown=e=>{if(e.button===0){grip.setPointerCapture(e.pointerId);e.preventDefault();}};
  grip.onpointermove=e=>{if(grip.hasPointerCapture(e.pointerId))size(e.clientX-side.getBoundingClientRect().left);};
  grip.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();size(side.offsetWidth+(e.key==='ArrowRight'?8:-8));}};
  grip.ondblclick=()=>app.style.removeProperty('--fr-side');
 }
 const h=$('.history'),jump=$('[data-do="latest30"]');
 if(h&&jump){
  // Cancelling the pointer's default focus transfer keeps the IME and caret.
  // Keyboard users can still tab to the button and activate it normally.
  if(frMobile)jump.onpointerdown=jump.onmousedown=e=>{
   if(e.button===0&&root.activeElement?.id==='compose')e.preventDefault();
  };
  syncReading30();
 }
 if(typeof renderAppearance3==='function')renderAppearance3();
 if(typeof nativeSync30==='function')nativeSync30();
}
listen(root,'scroll',e=>{
 if(e.target.matches?.('#roomRail,.phRail'))scroll30.set('servers',e.target.scrollTop);
 if(e.target.matches?.('.side-scroll'))scroll30.set(section()+':'+selectedGroup30,e.target.scrollTop);
},true);
function menuHeading30(label){
 return `<div class="row menuHeading30"><span class="grow cut">${esc(label)}</span><button class="ico" data-id="C02.close" ${act('dismissMenu30','','Закрыть')}>${frIcon('x',16)}</button></div>`;
}
function menuItem30(id,key,label,symbol,value=''){
 return `<button class="popup-row" data-id="${id}" ${act(key,value)}>${frIcon(symbol,18)}${label}</button>`;
}
function threadMenu30(e){
 const row=e.target.closest('.thread-row[data-thread]');
 if(!row||dialog.open)return false;
 const key=row.dataset.thread,r=rooms[key];
 if(!r||!recent.includes(key))return false;
 e.preventDefault();
 menu(row,menuHeading30(r.name)+
  menuItem30('C01.pin','threadPin30',S.pins.has(key)?'Открепить':'Закрепить','pin',key)+
  menuItem30('C02.search','threadFind30','Поиск в беседе','search',key)+
  (canPresentTo(key)&&!S.share?menuItem30('S01.info','threadShare30','Показать экран','share',key):'')+
  (r.kind==='direct'&&!S.call&&!meshRoom(key)?menuItem30('V10.call','video','Видеозвонок','cam',key):'')+
  (r.kind==='direct'?menuItem30('F01.card','threadInfo30','Профиль','user',key):menuItem30('G01.members','threadInfo30','Участники','friends',key)));
 return true;
}
listen(root,'keydown',e=>{
 if((e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')&&threadMenu30(e))$('.popup-row',popup)?.focus();
});
listen(root,'contextmenu',e=>{
 if(threadMenu30(e))return;
 const el=e.target.closest('.msg[data-msg]');if(!el||getSelection()?.toString())return;
 e.preventDefault();if(popup.hidden)dispatch($('[data-do="messageMenu30"]',el));
});

// Keep the reading position in memory for this unlocked profile. Never persist text.
const readingPositions30=new Map();
let readingResize30=null,syncReading30=()=>{},readingDayTimer30,highlight30,highlightTimer30;
function releaseReading30(){
 readingResize30?.disconnect();readingResize30=null;syncReading30=()=>{};
 clearTimeout(readingDayTimer30);
}
signal.addEventListener('abort',()=>{
 releaseReading30();clearTimeout(highlightTimer30);readingPositions30.clear();
},{once:true});
function focusMessage30(i){
 const el=$('#m-'+i),m=here()?.messages[i];
 if(!el||!m)return;
 clearTimeout(highlightTimer30);
 $('.history .msg.flash')?.classList.remove('flash');
 highlight30={room:S.room,id:m.id};
 el.scrollIntoView({block:'center',behavior:'instant'});el.classList.add('flash');
 highlightTimer30=setTimeout(()=>{highlight30=null;$('.history .msg.flash')?.classList.remove('flash');},1650);
}
// A sorted thread may receive a photo from an earlier day. Find the first
// visible row by geometry, without enumerating every offscreen avatar.
function readingRow30(node,threshold=1){
 const content=node.querySelector('.inside'),children=content?.children;
 const messages=drawnHistory30.get(content)?.messages;
 if(!children?.length||!messages)return;
 const y=node.getBoundingClientRect().top;
 let lo=0,hi=children.length;
 while(lo<hi){
  const mid=(lo+hi)>>1;
  if(children[mid].getBoundingClientRect().bottom<=y+threshold)lo=mid+1;else hi=mid;
 }
 while(lo<children.length&&!children[lo].hasAttribute('data-msg'))lo++;
 const row=children[lo],i=Number(row?.dataset.msg),m=messages[i];
 if(m)return {i,id:m.id,offset:row.getBoundingClientRect().top-y,at:m.at};
}
function alignReading30(node,row){
 if(!row?.id)return false;
 const ms=drawnHistory30.get(node.querySelector('.inside'))?.messages;
 const i=ms?.[row.i]?.id===row.id?row.i:ms?.findIndex(m=>m.id===row.id);
 const el=i>=0&&node.querySelector('#m-'+i);
 if(!el)return false;
 const delta=el.getBoundingClientRect().top-node.getBoundingClientRect().top-row.offset;
 if(Math.abs(delta)>.5)node.scrollTop+=delta;
 return true;
}
function rememberReading30(){
 const node=$('.history[data-key30]');if(!node||!node.clientHeight)return;
 const bottom=node.scrollHeight-node.scrollTop-node.clientHeight<32;
 readingPositions30.set(node.dataset.key30,{bottom,top:node.scrollTop,row:bottom?null:readingRow30(node)});
}
function restoreReading30(node,opts,atBottom,past){
 const saved=readingPositions30.get(S.room),content=node.querySelector('.inside'),messages=here()?.messages;
 node.dataset.key30=S.room;
 if(content&&messages)drawnHistory30.set(content,{messages,count:messages.length,tail:messages.at(-1)});
 if(highlight30?.room===S.room&&messages){
  const i=messages.findIndex(m=>m.id===highlight30.id);
  node.querySelector('#m-'+i)?.classList.add('flash');
 }else highlight30=null;
 const resume=saved&&!saved.bottom&&(opts.reveal||!opts.bottom&&!atBottom);
 if(resume){if(!alignReading30(node,saved.row))node.scrollTop=saved.top;}
 else node.scrollTop=opts.bottom||atBottom?node.scrollHeight:past;
 const jump=$('[data-do="latest30"]',node.parentElement),badge=jump?.querySelector('.jumpCount30');
 const floating=node.querySelector('.readingDay30 span');
 let height=node.clientHeight,end=Math.max(0,node.scrollHeight-height),width=node.clientWidth;
 let following=end-node.scrollTop<32,row=following?null:readingRow30(node),day='',top=node.scrollTop;
 // The IME can dispatch scroll before resize. Correct geometry first, then
 // remember the new anchor. User scrolling always replaces the anchor.
 syncReading30=()=>{
  if(signal.aborted||!node.isConnected||!node.clientHeight)return;
  const nextHeight=node.clientHeight,nextEnd=Math.max(0,node.scrollHeight-nextHeight);
  const resized=nextHeight!==height||nextEnd!==end||width!==node.clientWidth;
  const moved=top!==node.scrollTop;
  if(resized){
   if(following)node.scrollTo({top:nextEnd,behavior:'instant'});
   else if(row)alignReading30(node,row);
   width=node.clientWidth;height=nextHeight;end=nextEnd;
  }
  following=end-node.scrollTop<32;top=node.scrollTop;
  if(moved||resized)row=following?null:readingRow30(node);
  if(jump){
   jump.hidden=end-top<110;
   const n=S.unread[node.dataset.key30]||0;
   if(badge&&badge.dataset.count!==String(n)){
    badge.dataset.count=String(n);badge.hidden=!n;badge.textContent=n>99?'99+':n||'';
    jump.setAttribute('aria-label','К последним'+(n?' · Непрочитанных — '+n:''));
   }
  }
  if(!floating)return;
  if(!row||top<32){floating.classList.remove('visible');return;}
  if(!moved||resized)return;
  const date=new Date(row.at),key=date.toDateString();
  if(key!==day){
   day=key;floating.textContent=key===new Date().toDateString()?'Сегодня':
    date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  }
  floating.classList.add('visible');clearTimeout(readingDayTimer30);
  readingDayTimer30=setTimeout(()=>floating.classList.remove('visible'),1050);
 };
 node.onscroll=syncReading30;
 if(!content||typeof ResizeObserver!=='function')return;
 readingResize30=new ResizeObserver(syncReading30);
 readingResize30.observe(node);readingResize30.observe(content);
}
if(frMobile){
 listen(window,'resize',()=>syncReading30());
 let gesture=null,heldRow=null;
 // The compatibility click after a touch-and-hold targets the message behind
 // or inside the new menu. A genuine next tap always begins with pointerdown.
 listen(root,'click',e=>{
  if(heldRow&&(e.sourceCapabilities?.firesTouchEvents||e.pointerType==='touch'||e.detail>0)){e.preventDefault();e.stopImmediatePropagation();}
  heldRow=null;
 },true);
 const cancel=()=>{
  if(!gesture)return;
  clearTimeout(gesture.timer);
  gesture.row.style.removeProperty('translate');
  gesture=null;
 };
 listen(root,'pointerdown',e=>{
  cancel();heldRow=null;
  const row=e.target.closest('.history .msg');
  if(!row||!e.isPrimary||e.button!==0||e.target.closest('button,a,textarea,input'))return;
  const item=gesture={row,x:e.clientX,y:e.clientY,id:e.pointerId,dx:0};
  item.timer=setTimeout(()=>{
   if(gesture!==item||!row.isConnected)return;
   heldRow=row;cancel();navigator.vibrate?.(8);
   dispatch($('[data-do="messageMenu30"]',row));
  },480);
 });
 listen(root,'pointermove',e=>{
  const g=gesture;if(!g||e.pointerId!==g.id)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(Math.abs(dy)>12&&Math.abs(dy)>=Math.abs(dx))return cancel();
  if(Math.abs(dx)>9)clearTimeout(g.timer);
  if(meshRoom(S.room))return;
  g.dx=dx;
  if(!S.reduce&&Math.abs(dx)>9)g.row.style.translate=range(-64,64,dx)+'px';
 });
 listen(root,'pointerup',e=>{
  const g=gesture;cancel();
  if(g&&g.id===e.pointerId&&g.row.isConnected&&Math.abs(g.dx)>55&&!dialog.open)
   conversationAction('reply',g.row.dataset.msg);
 });
 listen(root,'pointercancel',cancel);listen(window,'blur',cancel);
 listen(document,'visibilitychange',cancel);
}
// C09 never sends on drop. Bind a drag to its initial conversation and do not
// replace an existing draft, consume channels' internal drags, or accept URLs.
let acceptDrop30=true;
try{acceptDrop30=localStorage.getItem('fr-drop-files-v1')!=='off';}catch{}
function dropOption30(){
 return '<button type="button" class="deskCheck" data-id="C09.enable" role="switch" aria-checked="'+acceptDrop30+'" '+act('acceptDrop30')+'><span>Перетаскивание файлов в беседу</span><span class="switch'+(acceptDrop30?' on':'')+'" aria-hidden="true"></span></button>';
}
if(!frMobile){
 let target=null;
 const zone=e=>e.target.closest?.('.conversation');
 const files=e=>e.dataTransfer?.types.includes('Files');
 const allowed=()=>acceptDrop30&&roomOpen()&&!dialog.open&&!S.writing&&!meshRoom(S.room)&&chatStore.writable(here())&&!S.pendingFile[S.room]&&!posting.has(S.room);
 function clearTarget(){target=null;$('.dropNote')?.remove();}
 listen(root,'dragenter',e=>{
  if(!files(e)||!zone(e)||target!==null&&target!==S.room||!allowed()||$('.dropNote'))return;
  target=S.room;
  const note=document.createElement('div');note.className='dropNote';note.role='status';
  note.innerHTML=frIcon('clip',32)+'<b>Прикрепить файл</b><span>'+esc(here().name)+'</span><small>Перед отправкой проверьте получателя и размер</small>';
  zone(e).append(note);
 });
 listen(root,'dragover',e=>{
  if(!files(e))return;
  e.preventDefault();
  e.dataTransfer.dropEffect=zone(e)&&allowed()&&target===S.room?'copy':'none';
 });
 listen(root,'drop',e=>{
  if(!files(e))return;
  e.preventDefault();
  const key=target;clearTarget();
  if(!acceptDrop30)return;
  if(!zone(e)||!key||key!==S.room||!allowed())return toast('Вложение не добавлено. Проверьте беседу и черновик.');
  if(e.dataTransfer.files.length!==1)return toast('Выберите один файл.');
  const file=e.dataTransfer.files[0];
  attachFile(key,file,chatStore.images.includes(file.type)||/\.(png|jpe?g|webp|gif)$/i.test(file.name));
 });
 listen(root,'dragleave',e=>{if(target===null)return;
  if(!e.relatedTarget&&(!e.clientX||!e.clientY||e.clientX>=innerWidth||e.clientY>=innerHeight))clearTarget();
  else if(zone(e)&&!zone(e).contains(e.relatedTarget))$('.dropNote')?.remove();});
 listen(window,'dragend',clearTarget);
 listen(window,'blur',clearTarget);
}

function networkHint30(){
 const node=$('[data-network-hint]',app);
 if(!node||!roomOpen())return;
 const r=here();
 const group=roleGroup30(r);
 const away=group&&r.people.length>0&&!groupRoles30.online(group)&&groupRoles30.can(group,'write');
 const damaged=chatStore.needsRepair();
 const message=r.retired?'Нет доступа. Обратитесь к владельцу.':
  damaged?'Переписку не удалось сохранить. Повторите сохранение.':
  navigator.onLine===false?'Нет сети. Сообщения сохранятся на устройстве и отправятся при подключении.':
  away?'Участники не в сети. Доставим сообщения при подключении.':
  r.kind==='direct'&&!reachable(r.dm)&&chatStore.queued(people[r.dm]?.uid)?'Сообщения в очереди. Продолжим доставку автоматически.':'';
 node.classList.toggle('warn',!!(r.retired||damaged||away&&navigator.onLine!==false));
 node.hidden=!message;node.textContent=message;
}
listen(window,'offline',networkHint30);
listen(window,'online',()=>{
 networkHint30();
 chatStore.resume();
});

function settingsEntry30(action,sym,label,details=''){
 return `<button class="entry" ${act(action)}>${frIcon(sym)}<div class="grow"><b class="cut">${esc(label)}</b>${details?'<small>'+esc(details)+'</small>':''}</div>${frIcon('next',16)}</button>`;
}
function help30(){
 const text=frMobile?'Потяните сообщение вправо для ответа. Удерживайте его, чтобы выбрать реакцию. Стрелка в разговоре сворачивает его.':
 'Ctrl+K открывает поиск. M управляет микрофоном, V открывает предпросмотр камеры. В плеере пробел ставит просмотр на паузу, F меняет размер. Esc возвращает назад.';
 const title='FrameRoom для '+(frMobile?'Android':'Windows');
 presentSetting30('help30','Помощь','<h3>'+title+'</h3><div class="note">'+text+'</div>'+
  (api.transportSettings?settingsEntry30('developer','tune','Проверить связь','Маршрут и задержка'):'')+
  settingsEntry30('report30','help','Сообщить о проблеме','Посмотреть состав отчёта'),'help');
}
function localSummary30(){
 const path=api.transportSettings?.(),mode=path?.mode;
 const version=frMobile?window.frameRoomApkVersion:document.getElementById('currentVersion')?.textContent.match(/\d+\.\d+\.\d+/)?.[0];
 const route=({auto:'Автоматически',rtc:'WebRTC',turn:'Только TURN',udp:'Прямой Mesh'})[mode]||'Не определён';
 return ['FrameRoom · '+(frMobile?'Android':'Windows')+(version?' · '+version:''),
  'Режим связи · '+route,'Активные соединения · '+(path?.rows?.length||0),'Размер окна '+innerWidth+' × '+innerHeight,
  'Масштаб '+Math.round(devicePixelRatio*100)+'%','Сеть '+(navigator.onLine?'доступна':'недоступна')].join('\n');
}
function report30(){
 const details=$('#localReport30',dialog)?.value?.split('\n\n').slice(1).join('\n\n')||'';
 present('report30','Сообщить о проблеме',`<section class="stack" data-zone="P04">
  <div class="note">В отчёт войдут платформа, доступная версия, режим связи, число соединений, размер окна, масштаб и состояние сети. Переписку, адреса и коды не прикладываем.</div>
  <label class="stack">Что произошло?<textarea id="issue30" data-id="P04.description" rows="1" maxlength="1600" placeholder="Опишите проблему без паролей и кодов">${esc(details)}</textarea></label></section>`,
  actions('prepareReport30','Подготовить отчёт').replace('id="submit"','id="submit" data-id="P04.prepare"'),'form-sheet','help30');
}

if(!frMobile&&window.matchMedia){
 for(const query of ['(max-width:980px)','(max-width:739px)']){
  const breakpoint=window.matchMedia(query);
  if(breakpoint.addEventListener)listen(breakpoint,'change',()=>{if(!host.hidden&&!dialog.open)render();});
 }
}
