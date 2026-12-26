// FrameRoom surface. All IDs, people and room names come from the local profile.
// The artwork on unopened rooms is a cover, never a screenshot of a friend's desktop.
window.createDesk=function(api){
'use strict';
const $=id=>document.getElementById(id), all=s=>[...document.querySelectorAll(s)];
const show=(id,yes)=>{$(id).hidden=!yes;};
const put=(id,x)=>{if($(id).textContent!==String(x))$(id).textContent=x;};
// Compare source markup, since the browser normalizes <use/> when reading it back.
const previous=new WeakMap();
const html=(id,markup)=>{
  const el=$(id);
  if(previous.get(el)===markup)return;
  el.innerHTML=markup;previous.set(el,markup);
};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(id,n=20)=>`<svg class="icon" width="${n}" height="${n}" aria-hidden="true"><use href="#lu${id}"/></svg>`;
const face=n=>Number.isInteger(n)&&n>=0&&n<16?n:3;
const avatar=(n,size=36,online)=>`<span class="avatar av${size}"><img src="stream/assets/face-${face(n)}.webp" alt="">${online===undefined?'':'<i class="status '+(online?'online':'')+'"></i>'}</span>`;
const theme=x=>['sunset','city','planet'].indexOf(x)===-1?0:['sunset','city','planet'].indexOf(x);
const mark=(r,size=35)=>`<span class="gmark av${size} theme-${theme(r.theme)}">${icon(r.voice?'Headphones':['Clapperboard','Gamepad2','MonitorPlay'][theme(r.theme)],20)}</span>`;
const ib=(action,ic,label,id='')=>`<button class="ib" data-op="${action}" data-id="${esc(id)}" title="${label}" aria-label="${label}">${icon(ic,18)}</button>`;
const button=(action,label,id='',kind='quiet',ic='')=>`<button class="btn ${kind}" data-op="${action}" data-id="${esc(id)}" title="${label}">${ic?icon(ic,17):''}${label}</button>`;
const textBlock=(title,note)=>`<span class="friend-info"><b class="truncate">${esc(title)}</b><small class="truncate">${esc(note)}</small></span>`;
const identity=(image,title,note)=>`<span class="identity">${image}${textBlock(title,note)}</span>`;
const short=id=>id.slice(-8).toUpperCase();
const match=(x,q)=>x.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase());
const list=(a,fn)=>a.map(fn).join('');
const tabOn=(selector,key,value)=>all(selector).forEach(b=>{const on=b.dataset[key]===value;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
const modal=id=>{if(!$(id).open)$(id).showModal();};
const close=id=>$(id).close();
const needed=fn=>{if(model().me)fn();else {afterSetup=fn;faces('newFaces',3);modal('signup');$('nick').focus();}};
const model=api.state;
const byID=(s,id)=>s.people.find(p=>p.id===id);
const isLive=s=>['paused','live','starting'].includes(s.phase);
const sourceName=kind=>({browser:'Сайт',window:'Окно',monitor:'Весь экран',phone:'Телефон'}[kind]||'Экран');
const access=r=>r.open?'Все мои друзья':'Только приглашённые';
const cinemas=s=>s.rooms.filter(r=>!r.voice);
const inVoice=(s,r)=>!!s.voice?.active&&s.voice.roomId===r.id;
const voiceLabel=(s,r)=>inVoice(s,r)?'Вернуться в разговор':'Войти в голосовой канал';
let afterSetup=null,filter='all',channel='',recipientMode='rooms',recipients=new Set(),roomID='',capture='window',editing=false;
let choosing=false,activeFocus='',profileFace=3;

function faces(id,selected){
  profileFace=face(selected);
  html(id,Array.from({length:16},(_,i)=>`<button type="button" data-avatar="${i}" aria-pressed="${i===profileFace}" aria-label="Аватар ${i+1}">${avatar(i,40)}</button>`).join(''));
}
function dismissDrawer(){$('app').classList.remove('drawer');show('veil',false);}
function nav(to){
  dismissDrawer();
  if(model().watching){if(to==='watch')return;api.leave();}
  if(to==='rooms'){
    channel='';api.navigate('cast');$('roomsHeading').scrollIntoView({block:'start'});return;
  }
  if(to==='people'&&!model().me){needed(()=>nav('people'));return;}
  channel='';api.navigate(to);
}
function roomPage(id){
  dismissDrawer();
  if(model().watching)api.leave();
  if(isLive(model())&&!model().rooms.some(r=>r.id===id&&r.voice))return nav('live');
  channel=id;api.navigate('channel');
}
function eye(n){return `<span class="views">${icon('Eye',16)} ${n}</span>`;}
function art(key){
  if(key==='form')return `<span class="scene website cover-forma"><img src="stream/assets/form.webp" alt=""><span class="web-top"><b><i></i>Forma</b></span><span class="web-title"><span>Галерея 3D</span><strong>Форма и цвет</strong><span class="go-to">Смотреть ${icon('ArrowRight',14)}</span></span></span>`;
  return `<span class="scene"><img src="stream/assets/${key}.webp" alt=""></span>`;
}
function quickCard(kind){
  if(kind==='browser'&&document.body.classList.contains('desktop-preview')){
    const pic='<span class="quickMark web">'+icon('Settings2',21)+'</span>';
    return '<span class="cover">'+art('night')+
      '<span class="shade"></span><span class="watch">'+icon('Settings2')+' Настроить</span></span>'+
      '<span class="card-info">'+identity(pic,'Качество видео','Разрешение, битрейт и проверка 60 FPS')+
      '<span class="source-kind">'+icon('Settings2',16)+' Настроить</span></span>';
  }
  const site=kind==='browser',ic=site?'Globe':'ScreenShare',name=site?'Показать сайт':'Показать экран';
  const pic=`<span class="quickMark ${site?'web':''}">${icon(ic,21)}</span>`;
  return `<span class="cover">${art(site?'form':'race')}<span class="shade"></span><span class="watch">${icon(ic)} ${name}</span></span>
    <span class="card-info">${identity(pic,name,site?'Одна вкладка браузера':'Окно, монитор или область')}<span class="source-kind">${icon(ic,16)} ${site?'Сайт':'Экран'}</span></span>`;
}
function liveCard(s,offer){
  const p=offer.mine?s.me:byID(s,offer.id),waiting=s.grant===offer.id;
  const op=offer.mine?'live':waiting?'cancel':'join',label=offer.mine?'Вернуться к показу':waiting?'Отменить запрос':'Смотреть';
  const name=p?.name||'Вы';
  return `<article class="livecard"><button class="cover" data-op="${op}" data-id="${esc(offer.id)}" aria-label="${label} · ${esc(name)}">
    ${art(['film','race','night'][theme(offer.theme)])}<span class="shade"></span>
    <span class="onair"><span class="live-pill ${offer.paused?'onpause':''}"><i></i>${offer.paused?'ПАУЗА':offer.mine?'ВЫ В ЭФИРЕ':'В ЭФИРЕ'}</span>${offer.invite?'<span class="timer">Приглашение</span>':''}</span>${eye(offer.count)}
    <span class="watch">${icon('Play')} ${label}</span></button>
    <div class="card-info"><button class="identity" data-op="${op}" data-id="${esc(offer.id)}">${avatar(p?.face,42)}${textBlock(name+' · '+offer.name,waiting?'Ожидаем ответа ведущего':offer.mine?'Ваш показ':offer.open?'Комната для друзей':'Личный доступ')}</button>
    ${waiting?button('cancel','Отменить',offer.id):offer.invite&&!offer.mine?ib('decline','X','Отклонить приглашение',offer.id):`<span class="source-kind">${icon(offer.kind==='browser'?'Globe':'Monitor',16)} ${sourceName(offer.kind)}</span>`}</div></article>`;
}
function roomCard(s,r){
  const live=s.room===r.id, id=esc(r.id),ongoing=isLive(s),talking=inVoice(s,r);
  const op=r.voice?'voiceRoom':ongoing?'live':'share';
  const label=r.voice?voiceLabel(s,r):ongoing?'Вернуться к эфиру':'Показать экран';
  const glyph=r.voice?'Headphones':live?'Radio':'MonitorPlay';
  return `<article class="group-card"><header><button data-op="room" data-id="${id}">${mark(r)}<h3 class="truncate">${esc(r.name)}</h3></button><div class="grow"></div>${talking?icon('AudioLines',20):live?ib('live','Radio','К эфиру'):ib('edit','Settings','Настроить комнату',r.id)}</header>
   <button class="jump" data-op="room" data-id="${id}">${icon(r.open?'UsersRound':'LockKeyhole',17)}${access(r)}</button>
   <button class="jump" data-op="${op}" data-id="${id}">${icon(glyph,17)}${label}</button></article>`;
}
function catalog(s){
  const live=[...s.offers];
  if(isLive(s)&&!s.selected?.voiceSid)live.unshift({mine:true,id:'self',name:s.title,theme:s.selected?.theme,count:s.count,paused:s.paused,kind:s.kind});
  show('activeFeed',live.length>0);show('homeActions',!isLive(s));
  html('feedTitle','Сейчас в эфире <span>'+live.length+'</span>');
  html('liveOffers',list(live,o=>liveCard(s,o)));
  html('showDisplay',quickCard('window'));html('showWeb',quickCard('browser'));
  put('rBadge',live.length);
  html('owned',s.rooms.length?list(s.rooms,r=>roomCard(s,r)):`<article class="group-card starter"><header>${mark({theme:'sunset'})}<h3>${s.me?'Новая комната':'Создайте профиль'}</h3></header>
    <p>${s.me?'Выберите название и настройте доступ.':'Придумайте имя, чтобы приглашать друзей без ссылок.'}</p>${button(s.me?'new':'me',s.me?'Создать комнату':'Создать профиль','','invite','Plus')}</article>
    <article class="group-card starter"><header>${mark({theme:'city'})}<h3>Друзья</h3></header><p>Обменяйтесь личными кодами, чтобы смотреть вместе.</p>${button('add','Добавить друга','','invite','UserRoundPlus')}</article>
    <article class="group-card starter"><header>${mark({theme:'planet'})}<h3>Доступ к эфиру</h3></header><p>${s.private?'Ссылки отключены. Настройте вход и видимость IP.':'Проверьте доступ, режим сети и подтверждение входа.'}</p>${button('safe','Безопасность','','invite','ShieldCheck')}</article>`);
}
function sidebar(s){
  put('meName',s.me?.name||'Гость');
  put('meStatus',s.voice?.active?'В разговоре':s.me?(s.online?(s.relay?'В сети · TURN':'В сети'):'Подключение…'):'Создать профиль');
  const src='stream/assets/face-'+face(s.me?.face)+'.webp';
  if($('mePic').firstElementChild.getAttribute('src')!==src)$('mePic').firstElementChild.src=src;
  $('dot').classList.toggle('online',s.online);
  const req=s.people.filter(p=>p.state==='incoming').length;
  put('pBadge',req);show('pBadge',req>0);
  const entries=s.rooms.map(r=>{
    const talking=inVoice(s,r),live=s.room===r.id||talking,opened=activeFocus===r.id||(!activeFocus&&r===s.rooms[0]);
    const caption=r.voice?(talking?'В разговоре':'Голосовой канал'):live?'Вы в эфире':'Трансляция';
    return `<div class="group"><button class="g-head" data-op="foldRoom" aria-expanded="${opened}" data-id="${esc(r.id)}">${mark(r,33)}<span class="truncate">${esc(r.name)}</span>${icon(opened?'ChevronDown':'ChevronRight',16)}</button>
      ${opened?`<div class="channel-list"><button class="channel ${channel===r.id||live?'active':''}" data-op="${r.voice?'voiceRoom':'room'}" data-id="${esc(r.id)}">${icon(r.voice?'Headphones':'MonitorPlay',18)}<span class="truncate">${caption}</span>${live?icon(talking?'AudioLines':'Radio',17):''}</button>
      ${live?'':`<button class="channel" data-op="edit" data-id="${esc(r.id)}">${icon('Settings',17)}Настроить</button>`}</div>`:''}</div>`;
  }).join('');
  html('railRooms',entries||`<button class="g-head" data-op="new">${mark({theme:'sunset'},33)}<span>Создать комнату</span>${icon('Plus',16)}</button>`);
  const channels=s.voice?.channels||[];
  show('voiceChannelsWrap',channels.length>0);
  html('voiceChannels',list(channels,c=>{
    const current=s.voice.active&&s.voice.host===c.id;
    const action=current?'Вернуться в разговор':'Войти в голосовой канал';
    return `<button class="buddy${current?' current':''}" data-op="voiceJoin" data-id="${esc(c.id)}" title="${action} · ${esc(c.title)}">
      ${identity(avatar(c.face,32,true),c.title,c.name+' · '+c.count+' из 6')}${icon(current?'AudioLines':'Headphones',17)}</button>`;
  }));
  const online=s.people.filter(p=>p.state==='friend'&&p.online);
  html('railOnlineList',list(online,p=>`<button class="buddy" data-op="person" data-id="${esc(p.id)}">${avatar(p.face,32,true)}<span class="truncate">${esc(p.name)}</span>${p.offer?icon('Radio',17):p.watching?icon('Eye',17):''}</button>`)||`<button class="channel addchannel" data-add>${icon('UserRoundPlus',17)}Добавить друга</button>`);
  const own=s.me?.face??3;
  html('ownAvatar',avatar(own,46));
  html('liveAvatars',list(s.people.filter(p=>p.watching).slice(0,4),p=>avatar(p.face,30)));
  put('audienceCaption',s.waiting?'Запросы':'Зрители');
  $('tabCast').classList.toggle('selected',s.screen==='cast');
  $('tabPeople').classList.toggle('selected',s.screen==='people');
}
function people(s){
  const users=s.people.filter(p=>p.state==='friend'),req=s.people.filter(p=>p.state!=='friend');
  put('allFriends',users.length);put('onlineFriends',users.filter(p=>p.online).length);put('pendingFriends',req.length);
  tabOn('[data-filter]','filter',filter);
  const term=$('friendQuery').value;
  const data=(filter==='pending'?req:users).filter(p=>filter!=='online'||p.online).filter(p=>match(p.name+' '+short(p.id),term));
  html('friendList',list(data,p=>{
    let tools='';
    if(p.state==='incoming')tools=button('accept','Принять',p.id,'primary')+button('reject','Отклонить',p.id);
    else if(p.state==='sent')tools=button('reject','Отменить',p.id);
    else if(s.room&&!s.selected?.voiceSid){
      if(p.excluded)tools='<small>Исключён</small>';
      else if(p.waiting||p.watching||p.admitted)tools=button('audience',p.waiting?'Запрос':'Смотрит эфир',p.id);
      else if(p.invited)tools=button('withdraw','Отозвать',p.id);
      else tools=button('invite','Пригласить',p.id,'primary','UserRoundPlus');
    }else if(!isLive(s)){
      if(p.offer)tools=button('join','Смотреть',p.id,'primary','Play');
      tools+=button('sitePerson','Показать сайт',p.id,'outline','Globe')+button('castPerson','Показать экран',p.id,'outline','ScreenShare');
    }
    if(p.state==='friend'&&p.online)tools=ib('call','Phone','Позвонить',p.id)+tools;
    const note=p.state==='sent'?'Ожидает подтверждения':p.state==='incoming'?'Заявка в друзья':p.offer?'В эфире':p.watching?'Смотрит показ':p.invited?'Приглашение отправлено':p.online?'В сети':'Не в сети';
    return `<div class="friend-row"><button class="identity" data-op="person" data-id="${esc(p.id)}">${avatar(p.face,44,p.online)}${textBlock(p.name,note+' · '+short(p.id))}</button><div class="grow"></div>${tools}${p.state==='friend'?ib('person','Ellipsis','Профиль друга',p.id):''}</div>`;
  }));
  show('peopleEmpty',!data.length);
  if(!data.length)html('peopleEmpty',icon('UsersRound',34)+`<h3>${term?'Ничего не найдено':filter==='pending'?'Нет заявок':filter==='online'?'Сейчас никого нет в сети':'Здесь появятся друзья'}</h3>${button('add','Добавить друга','','primary','UserRoundPlus')}`);
}
function render(){
  const s=model(),live=isLive(s),player=s.watching,active=live&&s.screen==='live';
  const r=s.rooms.find(x=>x.id===channel),inRoom=!!r&&s.screen==='channel'&&!player;
  const friendsPage=s.screen==='people'&&!player;
  if(player){
    dismissDrawer();
    const host=byID(s,s.host)||s.watchingHost,n=s.watchingCount||0;
    $('hostIdentity').disabled=!!s.watchingHost&&!byID(s,s.host);
    const unit=n%100>=11&&n%100<=14?'зрителей':n%10===1?'зритель':n%10>=2&&n%10<=4?'зрителя':'зрителей';
    $('hostIdentity').dataset.id=s.host;
    html('hostIdentity',avatar(host?.face,46)+'<span><b>'+esc(host?.name||'Ведущий')+icon('Radio',18)+'</b><small>'+esc(s.watchingTitle)+'</small></span>');
    put('viewerTotal',n+' '+unit);window.setRoomCount?.(n);
  }
  show('studio',active&&!player);show('channel',inRoom);show('peoplePage',friendsPage);
  show('roomPage',!active&&!player&&!inRoom&&!friendsPage);
  show('watchSlot',player);
  put('pageTitle',player?s.watchingTitle:active?s.title:inRoom?r.name:friendsPage?'Друзья':'Трансляции');
  show('crumb',player||inRoom);
  show('showPhone',location.hostname==='127.0.0.1'&&!live&&!player&&!inRoom);
  show('adjust',active);show('status',live&&!active);show('exitWatch',player);
  show('bell',!player);
  if(inRoom){
    const talking=inVoice(s,r);
    html('channelArt',icon(r.voice?'Headphones':'MonitorPlay',40));
    put('channelTitle',r.voice?(talking?'Вы в разговоре':'Голосовой канал'):'В комнате пока нет трансляций');
    put('channelDesc',r.voice?(r.open?'Пока вы в канале, ваши друзья могут войти без приглашения.':'Вход только по приглашению.')+' В канале до 6 человек. Каждый может пригласить своих друзей и показать экран.':
      r.open?'После запуска комнату увидят ваши друзья.':'Выберите источник, а затем пригласите друзей в комнату.');
    show('cinemaTools',!r.voice);show('voiceRoomEnter',!!r.voice);show('manageRoom',!talking);
    $('voiceRoomEnter').dataset.id=r.id;
    $('voiceRoomEnter').querySelector('span').textContent=voiceLabel(s,r);
  }
  if(live){
    const link=!s.room;
    html('inviteMore',icon(link?'Link':'UserRoundPlus',18)+'<span>'+(link?'Копировать ссылку':'Пригласить')+'</span>');
    html('castLabel',(s.kind==='phone'?'Вы показываете телефон':s.kind==='browser'?'Вы показываете сайт':'Вы показываете экран')+' '+icon('Radio',19));
  }
  sidebar(s);catalog(s);
  if(friendsPage)people(s);
  if($('who').open)refreshChoices();
  if($('findBox').open)search();
  if($('shareSheet').open)destination();
}
function add(){
  needed(()=>{
    if(isLive(model())&&model().kind==='monitor')return api.flash('Завершите показ экрана','Личный код может попасть в кадр.');
    modal('addFriendBox');$('friendCode').focus();
  });
}
function person(id){
  const s=model(),p=byID(s,id);
  if(!p)return;
  put('personName',p.name);
  html('personInfo',avatar(p.face,72,p.online)+'<p>'+esc((p.online?'В сети':'Не в сети')+' · '+short(p.id))+'</p>');
  let actions='';
  if(p.offer&&!s.watching)actions+=button('join','Смотреть',id,'primary','Play');
  if(p.state==='friend'){
    if(p.online)actions+=button('call','Позвонить',id,'quiet','Phone');
    if(!isLive(s)&&!s.watching)actions+=button('sitePerson','Показать сайт',id,'quiet','Globe')+button('castPerson','Показать экран',id,'primary','ScreenShare');
    if(s.room&&!p.excluded&&!p.admitted&&!p.invited)actions+=button('invite','Пригласить',id,'primary','UserRoundPlus');
    actions+=button('remove','Удалить из друзей',id,'cancelbtn');
  }
  html('personActions',actions);modal('personBox');
}
function search(){
  const s=model(),q=$('find').value;
  const rooms=s.rooms.filter(r=>match(r.name,q)),friends=s.people.filter(p=>match(p.name,q));
  html('results',list(rooms,r=>`<button class="listline" data-op="room" data-id="${esc(r.id)}">${identity(mark(r),r.name,r.voice?'Голосовой канал':'Кино')}</button>`)+
    list(friends,p=>`<button class="listline" data-op="person" data-id="${esc(p.id)}">${identity(avatar(p.face,36,p.online),p.name,p.offer?'В эфире':'Профиль')}</button>`)||
    (q?'<p>Ничего не найдено.</p>':button('add','Добавить друга','','quiet','UserRoundPlus')+button('new','Создать комнату','','quiet','Plus')));
}
function showSearch(){dismissDrawer();$('find').value='';search();modal('findBox');$('find').focus();}
function markChoice(id,img,title,note,on){
  return `<button class="choiceLine" data-select="${esc(id)}" aria-pressed="${on}">${identity(img,title,note)}<span class="tick">${on?icon('Check',15):''}</span></button>`;
}
function refreshChoices(){
  const s=model(),q=$('whoFilter').value,fromFriends=recipientMode==='friends',link=recipientMode==='link';
  const rooms=cinemas(s);
  const contacts=s.people.filter(p=>p.state==='friend'&&!p.excluded&&(!choosing||(!p.admitted&&!p.invited)));
  recipients=new Set([...recipients].filter(id=>contacts.some(p=>p.id===id)));
  tabOn('[data-kindtab]','kindtab',recipientMode);
  $('whoTabs').hidden=choosing||!s.me;
  document.querySelector('[data-kindtab=link]').hidden=s.private;
  $('whoFilter').parentElement.hidden=link;
  $('whoFilter').placeholder=fromFriends?'Найти друга':'Найти комнату';
  put('whoTitle',choosing?'Пригласить друзей':'Кто увидит показ');
  let rows='',note='';
  if(link){
    rows='<p>Любой, кто получит ссылку, сможет смотреть эфир. Контроль входа и исключение зрителей доступны в комнатах.</p>';
  }else if(fromFriends){
    rows=list(contacts.filter(p=>match(p.name,q)),p=>markChoice(p.id,avatar(p.face,36,p.online),p.name,p.online?'В сети':'Не в сети',recipients.has(p.id)));
    if(!contacts.length)note=choosing?'Нет других друзей для приглашения.':'Добавьте друзей или выберите комнату.';
  }else{
    rows=list(rooms.filter(r=>match(r.name,q)),r=>markChoice(r.id,mark(r),r.name,access(r),roomID===r.id));
    if(!rooms.length)note='Создайте комнату «Кино» или выберите друзей.';
  }
  html('choices',rows||'<p>'+(note||'Ничего не найдено.')+'</p>');
  html('whoHint',link?'':fromFriends?button('add','Добавить друга','','add-link','UserRoundPlus'):button('new','Создать комнату','','add-link','Plus'));
  $('whoNext').disabled=link?s.private:fromFriends?!recipients.size:!rooms.some(r=>r.id===roomID);
  put('whoNext',(choosing?'Пригласить':'Выбрать')+(fromFriends?' · '+recipients.size:''));
}
function chooseAudience(change=false,now=false){
  const s=model();
  editing=change;choosing=now;
  if(!change){
    recipients.clear();roomID=cinemas(s)[0]?.id||'';
    recipientMode=now?'friends':!s.me?'link':s.people.some(p=>p.state==='friend')?'friends':'rooms';
  }
  $('whoFilter').value='';refreshChoices();modal('who');
}
function destination(){
  const s=model(),r=s.selected,group=r?.id==='personal'?api.selection():[];
  let label,detail,pic;
  if(r?.voiceSid)return;
  if(group.length){
    const peers=group.map(id=>byID(s,id)).filter(Boolean);
    label=peers.map(x=>x.name).join(', ')||'Проверьте получателей';
    detail=peers.length===1?'Только этот друг':'Только выбранные друзья';
    pic=`<span class="avatar-stack">${list(peers.slice(0,3),p=>avatar(p.face,36))}</span>`;
  }else{
    label=r?.name||(s.private?'Выберите получателей':'По ссылке');detail=r?access(r):s.private?'Нажмите «Изменить»':'Любой получатель ссылки';
    pic=r?mark(r,36):icon('Link');
  }
  html('dest',identity(pic,label,detail)+'<span class="grow"></span><span class="change">Изменить '+icon('ChevronRight',16)+'</span>');
}
function openSource(mode){
  if(mode==='phone'&&!api.phoneReady())return;
  capture=mode;
  $('webURL').value='';
  $('sourceAudio').checked=false;
  $('alert').hidden=true;
  destination();
  modal('shareSheet');
  api.configure(mode);
}
function shareVoice(){
  dismissDrawer();choosing=editing=false;
  openSource('window');
}
function begin(mode,id='',personal=false){
  const s=model();dismissDrawer();
  if(s.watching||isLive(s)||s.selected?.voiceSid)return;
  capture=mode;
  if(!s.me&&s.private)return needed(()=>begin(mode,id,personal));
  if(id&&personal){
    recipients=new Set([id]);recipientMode='friends';roomID='';
    api.choose('personal',[id]);openSource(mode);
  }else if(id||(channel&&s.screen==='channel')){
    if(!cinemas(s).some(r=>r.id===(id||channel)))return;
    recipients.clear();roomID=id||channel;recipientMode='rooms';
    api.choose(roomID,[]);openSource(mode);
  }else if(!s.me){recipients.clear();recipientMode='link';api.choose('link',[]);openSource(mode);}
  else chooseAudience();
}
$('whoNext').onclick=()=>{
  if(recipientMode==='rooms'&&!cinemas(model()).some(r=>r.id===roomID))return refreshChoices();
  const ids=[...recipients];
  close('who');
  if(choosing){ids.forEach(id=>api.invite(id));return;}
  api.choose(recipientMode==='friends'?'personal':recipientMode==='rooms'?roomID:'link',recipientMode==='friends'?ids:[]);
  if(editing){destination();api.render();return;}
  openSource(capture);
};
$('dest').onclick=()=>chooseAudience(true);
$('whoFilter').oninput=refreshChoices;
$('friendQuery').oninput=()=>people(model());
$('find').oninput=search;
$('searchAll').onclick=showSearch;
$('homeLogo').onclick=()=>nav('cast');
$('tabCalls').onclick=()=>{dismissDrawer();needed(()=>api.call());};
$('openVoiceSettings').onclick=()=>{close('prefsBox');needed(()=>api.voiceSettings());};
$('roomMode').addEventListener('change',()=>$('access').onchange?.());
$('manageRoom').onclick=()=>api.edit(channel);
$('createRoom').onclick=$('railPlus').onclick=()=>needed(()=>api.edit(''));
$('inviteMore').onclick=()=>model().room?chooseAudience(false,true):api.copy();
$('liveAudience').onclick=api.manage;
$('prefsBtn').onclick=()=>{show('goUpdates',!$('updatesButton').hidden);modal('prefsBox');};
$('ownProfile').onclick=$('meBtn').onclick=()=>needed(()=>{
  const me=model().me;
  faces('editFaces',me.face);$('editName').value=me.name;modal('profileBox');
});
$('fold').onclick=()=>{dismissDrawer();if(innerWidth>1080)$('app').classList.add('collapse');};
$('veil').onclick=dismissDrawer;
$('unfold').onclick=()=>{
  $('app').classList.remove('collapse');
  if(innerWidth<=1080){$('app').classList.add('drawer');show('veil',true);}
};
window.addEventListener('resize',()=>{if(innerWidth>1080)dismissDrawer();});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')dismissDrawer();
  if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'&&!document.querySelector('dialog[open]')&&!model().watching){
    e.preventDefault();showSearch();
  }
});
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  const d=b.dataset,id=d.id,op=d.op;
  if('close' in d)return b.closest('dialog')?.close();
  if('avatar' in d)return faces(b.parentElement.id,Number(d.avatar));
  if('select' in d){
    if(recipientMode==='rooms')roomID=d.select;
    else if(recipients.has(d.select))recipients.delete(d.select);else recipients.add(d.select);
    return refreshChoices();
  }
  if(d.kindtab){recipientMode=d.kindtab;$('whoFilter').value='';return refreshChoices();}
  if(d.filter){filter=d.filter;return people(model());}
  if('go' in d){b.closest('dialog')?.close();$(d.go).click();return;}
  if(d.start)return begin(d.start);
  if(d.page)return nav(d.page);
  if('add' in d)return add();
  if(!op)return;
  if(b.closest('#findBox,#personBox'))b.closest('dialog').close();
  if(op==='call'){dismissDrawer();return api.call(id);}
  if(op==='voiceRoom'||op==='voiceJoin'){
    dismissDrawer();
    const s=model();
    if(op==='voiceRoom'){
      const r=s.rooms.find(r=>r.id===id&&r.voice);
      if(r)return inVoice(s,r)?api.call():api.voiceRoom(id);
    }else if(s.voice?.channels.some(c=>c.id===id)){
      return s.voice.active&&s.voice.host===id?api.call():api.voiceJoin(id);
    }
    return;
  }
  if(op==='foldRoom'){activeFocus=b.getAttribute('aria-expanded')==='true'?'none':id;return sidebar(model());}
  if(op==='room')return roomPage(id);
  if(op==='new')return needed(()=>api.edit(''));
  if(op==='me')return $('meBtn').click();
  if(op==='safe')return $('safeBtn').click();
  if(op==='live')return nav('live');
  if(op==='share')return isLive(model())?nav('live'):begin('window',id);
  if(op==='sitePerson'||op==='castPerson')return begin(op==='sitePerson'?'browser':'window',id,true);
  if(op==='person')return person(id);
  if(op==='add')return add();
  if(op==='audience')return api.manage();
  if(op==='edit')return api.edit(id);
  if(['join','decline','accept','reject','remove','invite','withdraw','cancel'].includes(op))api[op](id);
});
$('signup').addEventListener('cancel',()=>{afterSetup=null;});

$('exitWatch').onclick=api.leave;
$('status').onclick=()=>nav('live');
$('tabPeople').addEventListener('click',()=>{filter='all';$('friendQuery').value='';});
return {
  render,showSearch,shareVoice,profileFace:()=>profileFace,
  sharePhone:()=>needed(()=>{
    if(!api.phoneReady())return;
    capture='phone';chooseAudience();
  }),
  shareReceiver:()=>begin('window'),
  selectRoom:id=>{roomID=id;recipientMode='rooms';$('whoFilter').value='';refreshChoices();},
  notifyCreated:()=>{
    if(!$('signup').open)return;
    close('signup');
    const fn=afterSetup;afterSetup=null;
    if(fn)queueMicrotask(fn);
  },
  requests:()=>{filter='pending';$('friendQuery').value='';nav('people');},
  invitePeople:()=>chooseAudience(false,true)
};
};
