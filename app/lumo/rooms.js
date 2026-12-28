function channelsCatalog(){
 const list=Object.keys(rooms).filter(k=>stream(k));
 return `<div class="catalog-inner channel-hub"><div class="page-title">${ib('collapse','PanelLeftOpen','Открыть список','','open-side')}<h1>Каналы</h1><span class="grow"></span><button class="btn quiet" ${act('newgroup')}>${icon('Plus',18)}Создать группу</button></div>
 ${list.length?`<div class="section-title"><h2>Сейчас в эфире</h2></div><div class="live-grid">${list.map(liveCard).join('')}</div>`:''}
 ${friendsDirectory()}
 <div class="section-title"><h2>Мои группы</h2></div>
 ${groups.length?'':'<p class="idle-note">Создайте группу, чтобы разделить переписку, разговоры и показы экрана по каналам.</p>'}<div class="room-list">${groups.map(g=>`<section class="group-card${chatStore.groupMuteUntil(g.id)?' is-muted':''}" data-group-id="${g.id}"><header>${groupMark(g.id,36)}<h3 class="truncate">${esc(g.name)}</h3><span class="grow"></span>${groupAlertButton(g)}${canManageGroup(g.id)?ib('newchannel','Plus','Новый канал',g.id,'',17):''}</header>${channelSections(g,false)}</section>`).join('')}</div></div>`
}
function catalog(){
 return `<main class="catalog scroll">${S.view==='channels'?channelsCatalog():S.view==='calls'?journal():S.view==='chats'?welcome():peopleCatalog()}</main>`
}
function peopleCatalog(){
 return `<div class="catalog-inner friends">
 <div class="page-title"><h1>Друзья</h1><span class="grow"></span>${meshAvailable()&&!meshOnly?`<button class="btn quiet" ${act("meshTalk")}>${icon("Smartphone",18)}${meshSession?'Состояние связи':'Добавить по QR'}</button>`:''}<button class="btn video-link" ${act("addfriend")}>${icon("UserRoundPlus",18)}Добавить друга</button></div><div class="friends-head"><div class="seg">${[['all','Все',friends.length],['online','В сети',friends.filter(online).length],['sent','Заявки',S.invitations.length]].map(([key,label,n])=>`<button ${act('filter',key)} class="${key===S.filter?'on':''}">${label} <span>${n}</span></button>`).join('')}</div>
 <label class="field">${icon('Search',17)}<input id="filter" placeholder="Найти друга" aria-label="Найти друга" value="${esc(S.search)}"></label></div>
 <div id="friendList" class="call-paper">${friendResults()}</div></div>`
}
function friendResults(){
 if(S.filter==='sent')return S.invitations.map(id=>{
  const p=people[id],incoming=p.state==='incoming';
  return `<div class="friend-row">${ava(id,42)}<div class="friend-info"><b>${displayName(id)}</b><small>${incoming?'Входящая заявка':'Заявка отправлена'} · ${esc(p.tag)}</small></div>
  <span class="grow"></span>${incoming?`<button ${act('approveFriend',id)} class="btn primary">Принять</button>`:''}<button ${act('rejectFriend',id)} class="btn quiet">${incoming?'Отклонить':'Отозвать'}</button></div>`
 }).join('')||empty('Нет заявок','Здесь появятся входящие и отправленные заявки.');
 return friends.filter(id=>(S.filter==='all'||online(id))&&matches([people[id].display,people[id].tag,people[id].uid,codeOf(people[id].uid)],S.search)).sort((a,b)=>Number(online(b))-Number(online(a))).map(id=>`<div class="friend-row">
 <button class="identity" ${act('profile',id)}>${ava(id,46,true)}<span><b>${displayName(id)} ${people[id].status==='В эфире'?icon('Radio',16):''}</b><small>${note(id)}</small></span></button>
 <span class="grow"></span>${meshButton(id)}${(online(id)||backgroundDelivery.can(id))&&!S.share?(inCall(dm(id))?ib('room','CornerUpLeft','Вернуться в разговор',dm(id)):ib('dial','Phone','Позвонить',id,'',18)):''}${ib('dm','MessageCircle','Написать',id)}${S.share&&!S.share.callSid&&!meshPerson(id)?`<button class="btn quiet" ${act('inviteOne',id)}>${icon('UserRoundPlus',18)}Пригласить</button>`:''}</div>`).join('')||empty(friends.length?'Никого не нашли':'Здесь появятся друзья',friends.length?'Попробуйте другое имя.':meshOnly?'Создайте приглашение и отсканируйте QR на телефоне.':'Поделитесь кодом или добавьте друга по его коду.');
}
function empty(title,text){
 return `<div class="empty-result">${icon('SearchX',28)}<h3>${esc(title)}</h3><small>${esc(text)}</small></div>`
}
const matches=(words,q)=>!q||words.join(' ').toLowerCase().includes(q.trim().toLowerCase().replace(/^@/,''));
function selectLine(id,checked){return `<span class="checkbox ${checked?'checked':''}">${checked?icon('Check',15):''}</span>`}
function personLine(id,a,extra='',sub=''){
 return `<button class="listline" ${act(a,id)}>${ava(id,36,true)}<span class="friend-info"><b>${displayName(id)}</b><small>${sub||'@'+esc(people[id].tag)}</small></span>${extra}</button>`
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
 const create=profile?have?'composeChat':'addfriend':'setup';
 return `<section class="welcome"><div class="welcome-card">
 <div class="welcome-icon">${icon(profile?'MessageCircleMore':'UsersRound',37)}</div>
 <h1>${profile?'Начните разговор':'Добро пожаловать в FrameRoom'}</h1>
 <p>${meshOnly?(profile?have?'Откройте переписку с другом.':'Создайте приглашение и отсканируйте QR на телефоне.':'Создайте профиль на этом компьютере для проверки переписки и звонков.'):profile?have?'Напишите другу или соберите всех в одной беседе.':'Добавьте друга по его коду или отправьте ему свой.':window.frameRoomAndroid?'Создайте отдельный профиль на телефоне, чтобы звонить друзьям и показывать экран.':'Создайте профиль на этом компьютере, чтобы переписываться, звонить и показывать экран друзьям.'}</p>
 <div class="profile-buttons"><button class="btn primary" ${act(create)}>${icon(have?'SquarePen':'UserRoundPlus',18)}${profile?have?'Новый чат':'Добавить друга':'Создать профиль'}</button>
 ${profile?meshOnly?'':`<button class="btn quiet" ${act('copyCode')}>${icon('Copy',16)}Скопировать мой код</button>`:`<button class="btn quiet" ${act('restoreBackup')}>${icon('FolderOpen',18)}Восстановить профиль</button>`}</div>
 ${S.invitations.some(i=>people[i].state==='incoming')?`<button class="btn quiet" ${act('friendInbox')}>Заявки в друзья</button>`:''}</div></section>`
}
