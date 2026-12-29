function channelsCatalog(){
 const list=Object.keys(rooms).filter(k=>stream(k));
 return `<div class="catalog-inner channel-hub"><div class="page-title">${ib('collapse','PanelLeftOpen','Открыть список','','open-side')}<h1>Каналы</h1><span class="grow"></span><button class="btn quiet" ${act('newgroup')}>${icon('Plus',18)}Создать группу</button></div>
 ${list.length?`<div class="section-title"><h2>Сейчас в эфире</h2></div><div class="live-grid">${list.map(liveCard).join('')}</div>`:''}
 ${friendsDirectory()}
 <div class="section-title"><h2>Мои группы</h2></div>
 ${groups.length?'':'<p class="idle-note">Создайте группу, чтобы разделить переписку, разговоры и показы экрана по каналам.</p>'}<div class="room-list">${groups.map(g=>`<section class="group-card${chatStore.groupMuteUntil(g.id)?' is-muted':''}" data-group-id="${g.id}"><header>${groupMark(g.id,36)}<h3 class="truncate">${esc(g.name)}</h3><span class="grow"></span>${groupAlertButton(g)}${canManageGroup(g.id)?ib('newchannel','Plus','Новый канал',g.id,'',17):''}</header>${channelSections(g,false)}</section>`).join('')}</div></div>`
}
function catalog(){
 return `<main class="catalog scroll pane">${S.view==='channels'?channelsCatalog():S.view==='calls'?journal():S.view==='chats'?welcome():peopleCatalog()}</main>`
}
function peopleCatalog(){
 return `<div class="doc stack scroll friends" data-zone="F01">
 <div class="row"><h1>Друзья</h1><span class="grow"></span>${meshAvailable()&&!meshOnly?`<button class="btn quiet" ${act("meshTalk")}>${icon("Smartphone",18)}${meshSession?'Состояние связи':'Добавить по QR'}</button>`:''}<button class="primary" ${act("addfriend")}>${icon("UserRoundPlus",18)}Добавить друга</button></div><div class="wrap">${[['all','Все друзья',friends.length],['online','В сети',friends.filter(online).length],['sent','Заявки',S.invitations.length]].map(([key,label,n])=>`<button ${act('filter',key)} data-id="F01.filter.${['all','online','sent'].indexOf(key)}" class="${key===S.filter?'sel':'secondary'}">${label}${key==='sent'&&n?'<span class="badge">'+n+'</span>':''}</button>`).join('')}</div>
 <label>Поиск по имени<input id="filter" data-id="F01.search" placeholder="Имя друга" aria-label="Найти друга" value="${esc(S.search)}"></label>
 <div id="friendList" class="stack">${friendResults()}</div>${meshOnly?'':friendsDirectory()}</div>`
}
function friendRequests30(incoming){
 const rows=S.invitations.filter(i=>people[i]?.state===(incoming?'incoming':'sent')&&
  matches([people[i].display,people[i].name,people[i].tag,codeOf(people[i].uid)],S.search)).map(id=>{
  const info=incoming?'Последние 8 знаков · '+esc(people[id].uid.slice(-8).toUpperCase()):'Ждём подтверждения';
  return '<div class="friend-row row request30'+(incoming?' pending30':'')+'">'+
   '<div class="grow"><b class="cut">'+displayName(id)+'</b><small>'+info+'</small></div>'+
   '<button class="secondary" data-id="'+(incoming?'F02.reject':'F02.revoke')+'" '+act('rejectFriend',id)+'>'+(incoming?'Отклонить':'Отозвать')+'</button>'+
   (incoming?'<button class="primary" data-id="F02.accept" '+act('approveFriend',id)+'>Сверить</button>':'')+'</div>';
 });
 return '<h3>'+(incoming?'Входящие':'Исходящие')+'</h3>'+(rows.join('')||'<div class="note">'+(S.search?'Совпадений нет.':incoming?'Входящих заявок нет':'Исходящих заявок нет')+'</div>');
}
function friendAccess30(id){
 const uid=people[id]?.uid;
 if(!uid||meshOnly||directMesh30()||meshCall())return '';
 const guest=friendRooms().find(c=>c.id===uid&&c.sid!==S.call?.sid);
 const offer=shareState?.offers?.find(item=>item.id===uid&&!item.voiceSid);
 const watch=offer?`<button type="button" data-id="S06.friend" class="secondary friendAccess30" ${act('friendWatch30',id,'Смотреть показ')} data-session="${esc(offer.session)}">${frIcon('watch',16)}<span>Смотреть</span></button>`:'';
 const enter=guest?`<button type="button" data-id="G04.guest" class="secondary friendAccess30" ${act('joinFriend',id+'|'+guest.sid,guest.title+' · '+guest.count+'/6')} ${guest.count>=6?'disabled':''}>${frIcon('mic',16)}<span>${guest.count>=6?'Занято':'Войти гостем'}</span></button>`:'';
 return watch+enter;
}
function friendResults(){
 if(S.filter==='sent')return friendRequests30(true)+friendRequests30(false);
 return friends.filter(id=>(S.filter==='all'||online(id))&&matches([people[id].display,people[id].tag,people[id].uid,codeOf(people[id].uid)],S.search)).sort((a,b)=>Number(online(b))-Number(online(a))).map(id=>`<div class="friend-row row">
 <button class="entry grow identity" data-id="F01.row" ${act('profile',id)}>${ava(id,44,true)}<span class="grow"><b class="cut">${displayName(id)} ${people[id].status==='В эфире'?icon('Radio',16):''}</b><small>${note(id)}</small></span></button>
 <span class="grow"></span>${friendAccess30(id)}${meshButton(id)}${chatKey30('dm','chat','Написать',id)}${(online(id)||backgroundDelivery.can(id))&&!S.share?(inCall(dm(id))?ib('room','CornerUpLeft','Вернуться в разговор',dm(id)):ib('dial','Phone','Позвонить',id,'',18)):''}${S.share&&!S.share.callSid&&!meshPerson(id)?`<button class="btn quiet" ${act('inviteOne',id)}>${icon('UserRoundPlus',18)}Пригласить</button>`:''}</div>`).join('')||'<div class="note">'+(friends.length?'Никого не нашли. Попробуйте другое имя.':meshOnly?'Создайте приглашение и отсканируйте QR на телефоне.':'Здесь пока пусто.')+'</div>';
}
function empty(title,text){
 return `<div class="empty-result">${icon('SearchX',28)}<h3>${esc(title)}</h3><small>${esc(text)}</small></div>`
}
const matches=(words,q)=>!q||words.join(' ').toLowerCase().includes(q.trim().toLowerCase().replace(/^@/,''));
function selectLine(id,checked,audience=S.dialog==='tofriends'){
 if(audience||S.dialog==='compose')return `<span class="checkbox ${checked?'checked':''}">${icon(checked?'Check':'Plus',17)}</span>`;
 return `<span class="checkbox ${checked?'checked':''}">${checked?icon('Check',15):''}</span>`}
function personLine(id,a,extra='',sub='',picking=false){
 return `<button class="listline" ${S.dialog==='compose'?'data-id="G01.choose" ':''}${act(a,id)}${picking?` aria-pressed="${S.selected.has(id)}"`:'' }>${ava(id,picking?30:36,!picking)}<span class="friend-info"><b>${displayName(id)}</b><small>${sub||'@'+esc(people[id].tag)}</small></span>${extra}</button>`
}
function roomLine(key,action,selected=false){
 const r=rooms[key];
 return `<button class="listline" ${act(action,key)}>${r.g!=null?groupMark(r.g,36):threadImage(key,36)}<span class="friend-info"><b class="truncate">${r.g!=null?groupName(r.g)+' / ':''}${esc(r.name)}</b><small>${stream(key)?'В эфире':roomType(r)}</small></span>${selected?icon('Check',20):icon('ChevronRight',17)}</button>`
}
function times(){
 $$('[data-start]').forEach(t=>t.textContent=formatTime(+t.dataset.start))
}
function compactRadio(iconName,title,sub,on,action){
 return `<button class="choice" role="switch" aria-checked="${on}" ${act(action)}>${icon(iconName,20)}<span class="friend-info"><b>${title}</b>${sub?`<small>${sub}</small>`:''}</span><span class="toggle ${on?'on':''}"><i></i></span></button>`
}
function accountWelcome(){
 const phone=window.frameRoomAndroid;
 let replaced=false;
 try{replaced=sessionStorage.getItem('fr-session-replaced')==='1';}catch{}
 const choice=(action,symbol,title,detail)=>`<button class="account-option" ${act(action)}>
  <span class="device-icon">${icon(symbol,22)}</span><span class="friend-info"><b>${title}</b><small>${detail}</small></span>${icon('ChevronRight',17)}</button>`;
 return `<section class="welcome account-start"><div class="welcome-card">
  <img class="account-logo" src="${ASSETS.lumo}" width="56" height="56" alt="">
  <h1>${replaced?'Сеанс завершён':'Добро пожаловать в FrameRoom'}</h1>
  <p>${replaced?'Вы вошли на другом '+(phone?'телефоне':'ПК')+'. Для повторного входа подтвердите новый QR-код.':'Уже есть профиль?'}</p>
  ${choice('linkedDesktop','QrCode','Войти по QR-коду',phone?'Откройте свой аккаунт на ПК и отсканируйте код.':'Подтвердите вход на телефоне, где уже открыт ваш аккаунт.')}
  ${choice('restoreBackup','FolderOpen','Восстановить профиль','Перенести профиль на это устройство. Нужны файл .frbackup и ключ.')}
  <div class="account-divider">Впервые здесь?</div>
  <button class="btn primary" ${act('setup')}>${icon('UserRoundPlus',18)}Создать профиль</button>
 </div></section>`;
}
function welcome(){
 const profile=!!people[SELF].uid,have=friends.length>0;
 if(!profile&&!meshOnly)return accountWelcome();
 if(profile&&!meshOnly&&!frMobile)return `<section class="emptyInbox30">
  ${frIcon('chat',40)}<h2>Здесь появятся ваши сообщения</h2><small>Выберите друга или создайте беседу.</small>
  <button class="secondary" data-id="C01.new" ${act(have?'composeChat':'addfriend')}>${frIcon('edit',18)}Начать беседу</button>
  ${S.invitations.some(i=>people[i].state==='incoming')?`<button class="secondary" ${act('friendInbox')}>Заявки в друзья</button>`:''}</section>`;
 const create=profile?have?'composeChat':'addfriend':'setup';
 return `<section class="welcome"><div class="welcome-card">
 <div class="welcome-icon">${icon(profile?'MessageCircleMore':'UsersRound',37)}</div>
 <h1>${profile?'Начните разговор':'Добро пожаловать в FrameRoom'}</h1>
 <p>${meshOnly?(profile?have?'Откройте переписку с другом.':'Создайте приглашение и отсканируйте QR на телефоне.':'Создайте профиль на этом компьютере для проверки переписки и звонков.'):profile?have?'Напишите другу или соберите всех в одной беседе.':'Добавьте друга по его коду или отправьте ему свой.':window.frameRoomAndroid?'Создайте отдельный профиль на телефоне, чтобы звонить друзьям и показывать экран.':'Создайте профиль на этом компьютере, чтобы переписываться, звонить и показывать экран друзьям.'}</p>
 <div class="profile-buttons"><button class="btn primary" ${act(create)}>${icon(have?'SquarePen':'UserRoundPlus',18)}${profile?have?'Новый чат':'Добавить друга':'Создать профиль'}</button>
 ${profile?meshOnly?'':`<button class="btn quiet" ${act('copyCode')}>${icon('Copy',16)}Скопировать мой код</button>`:`<button class="btn quiet" ${act('restoreBackup')}>${icon('FolderOpen',18)}Восстановить профиль</button>`}</div>
 ${S.invitations.some(i=>people[i].state==='incoming')?`<button class="btn quiet" ${act('friendInbox')}>Заявки в друзья</button>`:''}</div></section>`
}
