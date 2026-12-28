// Capture and playback belong to the existing media panel. Keep only the
// selected conversation, recipients and transient picker state in this view.
const sources=[
 {id:'monitor',type:0,icon:'Monitor',title:'Весь экран'},
 {id:'window',type:1,icon:'AppWindow',title:'Окно приложения'},
 {id:'browser',type:2,icon:'Globe',title:'Вкладка сайта'},
 {id:'phone',type:3,icon:'Smartphone',title:'Экран телефона'}
];
const getSource=id=>sources.find(x=>x.id===id)||sources[1];
const shareModes=['auto','balanced','cinema','economy','games','movies'];
const qualities=['Авто','1080p · 60 FPS','1080p · 30 FPS','720p · 60 FPS','1440p · 60 FPS','1440p · 30 FPS'];
const capture=window.FrameLumoShare,watcher=window.FrameLumoWatch;
let draft,pickerJob,ownShow,watchedRoom,shareAttached=false,shareDisposed=false;
const offersByRoom=new Map(),shareTimes=new Map(),mediaNodes=[];
let shareState={},sharePending=0,shareLayoutId=0,shareIdleId,shareQuiet=false;
function formatTime(start){
 const n=Math.max(0,Math.floor((Date.now()-start)/1000));
 return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(i=>String(i).padStart(2,'0')).join(':');
}
function syncShare(){
 const s=shareState=api.state(),p=capture.state();
 S.share=null;watchedRoom=null;
 offersByRoom.clear();
 const sessions=new Set();
 // Call offers are scoped to a verified voice session. A guest can share
 // without a friendship, chat address or permanent conversation entry.
 for(const offer of [...(s.offers||[]),...(s.callOffers||[])]){
  const peer=byUid.get(offer.id);
  let key,host;
  if(offer.voiceSid){
   if(offer.voiceSid!==S.call?.sid||voicePeer(peer)?.phase!=='active')continue;
   key=S.call.key;host=peer;
  }else{
   const profile=s.people.find(f=>f.id===offer.id&&f.state==='friend');
   if(!profile)continue;
   host=personIndex(profile);
   const localKey=offer.roomKey&&chatLookup(offer.roomKey);
   const inRoom=localKey&&Object.hasOwn(rooms,localKey)&&
    ['group','voice','stream'].includes(rooms[localKey].kind)&&conversationMembers(rooms[localKey]).includes(host);
   key=inRoom?localKey:dm(host);
  }
  const joined=s.watching&&s.host===offer.id;
  if(joined)watchedRoom=key;
  sessions.add(offer.session);
  if(!shareTimes.has(offer.session))shareTimes.set(offer.session,Date.now());
  if(!offersByRoom.has(key))offersByRoom.set(key,[]);
  offersByRoom.get(key).push({...offer,room:key,source:offer.kind,host,joined,start:shareTimes.get(offer.session)});
 }
 for(const id of shareTimes.keys())if(!sessions.has(id))shareTimes.delete(id);
 if(p.active){
  // The signed updater can restore the original private audience before
  // this instance has a local room selection. Reuse an admitted friend's DM.
  let key=ownShow?.room||s.roomKey||s.selected?.roomKey;
  if(!rooms[key]){
   const friend=s.people.find(f=>f.state==='friend'&&(f.watching||f.admitted||f.invited));
   if(friend)key=dm(personIndex(friend));
  }
  if(key&&rooms[key]){
   const viewers=(s.voiceSid?s.callViewers:s.people).filter(f=>f.watching||f.invited||f.admitted).map(f=>personIndex(f));
   S.share={room:key,callSid:s.voiceSid,host:SELF,start:p.since,source:ownShow?.source||p.kind,people:viewers,
    paused:p.paused,hidden:p.hidden,sound:p.sound,quality:p.height+'p · '+p.fps+' FPS',count:p.viewers};
  }
 }else if(p.stage==='idle')ownShow=null;
 if(fullView&&(!S.focus||!roomOpen()||S.room!==fullView.room||
    (fullView.video?!activeShow(stream())&&(!s.grant||stream()?.id!==s.grant):!surfaceCall())))releaseFull();
 if(S.pip&&!activeShow(stream(S.pip)))S.pip=false;
 if(watchedRoom&&(!roomOpen()||S.room!==watchedRoom))S.pip=watchedRoom;
}
function activeShow(live){return !!live&&(live.host===SELF||live.joined);}
function stream(key=S.room){
 const offers=offersByRoom.get(key)||[],own=S.share?.room===key?S.share:null;
 return offers.find(o=>o.joined)||own||offers.find(o=>o.id===shareState.grant)||offers[0]||null;
}
// One receiver per client. Other broadcasts remain lightweight announcements.
function streamChoices(key=S.room){
 const own=S.share?.room===key?[S.share]:[];
 return own.concat(offersByRoom.get(key)||[]);
}
// The picker also uses #video. Never return an unconfirmed replacement or
// a paused source. The transport checks membership again before sending.
function screenPosterSource(){
 if(shareDisposed||shareSuspended||host.hidden||draft||!S.call?.sid||S.share?.callSid!==S.call.sid)return null;
 const p=capture.state(),video=document.getElementById('video');
 const track=video?.srcObject?.getVideoTracks?.()[0];
 if(!p.active||p.stage!=='live'||p.held||p.pending||p.busy||!p.ready||video?.slot!=='fr-host'||
    track?.readyState!=='live'||track.muted||!track.enabled)return null;
 return video;
}
function screenPosterChanged(id,session){
 if(shareDisposed||shareSuspended||host.hidden)return;
 for(const image of $$('.call-offer img[data-screen]')){
  if(image.dataset.screen!==id||image.dataset.session!==session)continue;
  const item=offersByRoom.get(S.room)?.find(o=>o.id===id&&o.session===session);
  const src=item&&!item.paused&&item.voiceSid&&item.voiceSid===S.call?.sid&&api.screenPoster?.(id,session);
  if(!src||!src.startsWith('data:image/jpeg;base64,')){
   image.hidden=true;image.removeAttribute('src');image.parentElement.style.removeProperty('--screen-wash');continue;
  }
  if(image.getAttribute('src')!==src){
   image.src=src;image.parentElement.style.setProperty('--screen-wash','url("'+src+'")');
  }
  image.hidden=false;
 }
}
function screenCard(item){
 const waiting=shareState.grant===item.id,who=people[item.host]?.display||'Участник';
 const state=waiting?'Подключение…':item.paused?'Пауза':'В эфире';
 const verb=waiting?'Отменить':'Смотреть';
 const action=waiting?'cancelWatch':'watchShare';
 return `<div class="call-offer">
  <button class="screen-card" ${act(action,item.id)} data-session="${esc(item.session)}" aria-label="${verb} · ${esc(who)} · ${state}">
   ${item.voiceSid&&!item.paused?`<img data-screen="${esc(item.id)}" data-session="${esc(item.session)}" alt="" draggable="false" hidden>`:''}
   <span class="offer-state ${waiting||item.paused?'idle':''}">${state}</span>
   <span class="offer-play">${icon(waiting?'CircleStop':'Play',20)}${verb}</span>
   <span class="offer-author">${icon('ScreenShare',18)}<b class="truncate">${esc(who)}</b></span>
  </button>
  ${item.invite&&!waiting?ib('declineShare','X','Отклонить приглашение на показ',item.id):''}
 </div>`;
}
function endWatchButton(){
 return `<button type="button" class="watch-end" ${act('leaveShare')}>${icon('EyeOff',19)}<span>Завершить просмотр</span></button>`;
}
function screenSelector(compact=false){
 const choices=streamChoices();
 if(choices.length<2)return '';
 const current=stream();
 const buttons=choices.map(item=>{
  const own=item.host===SELF,active=item===current&&activeShow(item);
  const pending=!own&&item.id===shareState.grant;
  const label=own?'Мой экран':nameOf(item.host);
  const state=pending?'Отменить':item.paused?'На паузе':active?own?'Предпросмотр':'Смотрите':own?'Вернуться':'Смотреть';
  const action=pending?'cancelWatch':own?'myScreen':'watchShare';
  return `<button class="screen-choice${compact?' popup-row':''}" ${act(action,item.id||'')}
   data-session="${esc(item.session||item.callSid||'')}" aria-pressed="${active}" ${active?'disabled':''}>
   ${ava(item.host,28)}<span><b class="truncate">${label}</b><small>${state}</small></span>
   ${icon(pending?'X':active?'Check':item.paused?'Pause':'Play',15)}
  </button>`;
 }).join('');
 const title=`<span class="screen-count">${icon('ScreenShare',18)} Экраны · ${choices.length}</span>`;
 return compact?'<div class="popup-title">Выберите показ</div>'+buttons:
  `<div class="screen-switcher" role="group" aria-label="Доступные показы">${title}<div class="screen-list scroll">${buttons}</div></div>`;
}
function selectScreen(id,session,confirmed=false){
 const item=offersByRoom.get(S.room)?.find(o=>o.id===id);
 if(!item||item.joined||session&&item.session!==session)return;
 const state=api.state(),callSid=item.voiceSid;
 const available=(callSid?state.callOffers:state.offers)?.some(o=>o.id===id&&o.session===item.session);
 if(!available||callSid&&S.call?.sid!==callSid){toast('Этот показ уже завершён');return;}
 if(S.share){
  if(!callSid||callSid!==S.share.callSid){toast('Остановите свой показ перед просмотром.');return;}
  if(!confirmed&&(capture.state().kind==='monitor'||S.share.sound)){
   present('watchWhileSharing','Открыть другой показ?',`<p class="hint">Вы продолжите показывать свой экран. Видео или звук из плеера могут попасть в ваш эфир.</p>`,
    `<button class="btn quiet" ${act('close')}>Отмена</button><button class="btn primary" ${act('confirmWatch',id)} data-session="${esc(item.session)}">Смотреть</button>`,'form-sheet');
   return;
  }
 }
 if((watchedRoom&&watchedRoom!==S.room)||(state.grant&&!offersByRoom.get(S.room)?.some(o=>o.id===state.grant))){
  toast('Завершите просмотр в другой беседе.');return;
 }
 if(state.grant)api.cancel();
 if(state.watching)api.leave();
 api.join(id);
}
function audience(key=S.room){
 const live=stream(key);
 return live?.host===SELF?(live.callSid?shareState.callViewers:shareState.people).filter(f=>f.watching).map(f=>personIndex(f)):live?.joined?[SELF]:[];
}
function shareCount(key=S.room){return stream(key)?.count||0;}
function canPresentTo(key){
 const r=rooms[key];
 return !meshOnly&&!meshRoom(key)&&!!r&&!r.retired&&(privateCallRoom(r)||r.kind==='stream'||r.kind==='voice'&&inCall(key));
}
function shareMenu(){
 if(!canPresentTo(S.room))return '';
 if(S.share&&window.frameRoomAndroid)return option('room','К моему показу','ScreenShare',S.share.room)+option('stop','Остановить показ','ScreenShareOff');
 if(S.share)return option('room','К моему показу','ScreenShare',S.share.room)+option('hostQuality','Настройки трансляции','Settings')+
  option('edit','Сменить источник','ArrowRightLeft')+option('stop','Остановить показ','ScreenShareOff');
 return option('share','Показать экран','ScreenShare')+(window.frameRoomAndroid?'':option('site','Показать сайт','Globe'));
}
function shareTools(){
 if(window.frameRoomAndroid)return S.share?
  `<button class="btn halt" ${act('stop')}>${icon('ScreenShareOff',19)}Остановить показ</button>`:
  `<button class="btn primary" ${act('share')}>${icon('ScreenShare',20)}<span>Показать экран</span></button>`;
 if(S.share)return `<button class="btn quiet" ${act('hostQuality')}>${icon('Settings',18)}<span>Настроить показ</span></button>
 <button class="btn halt" ${act('stop')}>${icon('ScreenShareOff',19)}Остановить показ</button>`;
 return `<button class="btn quiet site-action" ${act('site')}>${icon('Globe',19)}<span>Показать сайт</span></button>
 <button class="btn primary" ${act('share')}>${icon('ScreenShare',20)}<span>Показать экран</span></button>`;
}
function scene(id){
 const source=getSource(id);
 return `<div class="scene source-idle">${icon(source.icon,42)}<b>${esc(source.title)}</b></div>`;
}
function liveCard(key){
 const live=stream(key),src=getSource(live.source);
 return `<button class="livecard" ${act('room',key)}>
 <div class="cover">${scene(live.source)}<div class="shade"></div><div class="onair"><span class="live-pill ${live.paused?'onpause':''}"><i></i>${live.paused?'ПАУЗА':'В ЭФИРЕ'}</span></div>
 <span class="views">${icon('Eye',16)}${shareCount(key)}</span><span class="watch">${icon('Play',18)}${live.host===SELF||live.joined?'Вернуться':'Смотреть'}</span></div>
 <span class="card-info"><span class="identity">${ava(live.host,41)}<span><b class="truncate">${nameOf(live.host)} · ${esc(src.title)}</b><small>${roomLabel(key)}</small></span></span>${icon(src.icon,18)}</span></button>`;
}
function shareView(live){
 const own=live.host===SELF;
 return `<div class="scene share-video"><slot name="${own?'fr-host':'fr-viewer'}"></slot></div>`;
}
function player(){
 const live=stream();
 if(!live)return `<div class="no-stream"><div class="idle-icon">${icon('MonitorPlay',40)}</div><h2>В этом канале пока нет трансляций</h2>
 <p>Выберите, что увидят участники группы.</p><div class="start-tools">${S.share?`<button ${act('room',S.share.room)} class="btn primary">К моему показу</button>`:shareTools()}</div></div>`;
 const own=live.host===SELF,remote=!own&&watcher.info();
 if(!own&&!live.joined){
  const waiting=shareState.grant===live.id;
  return `<div class="no-stream preflight">${ava(live.host,64)}<h2>${nameOf(live.host)} · ${esc(getSource(live.source).title)}</h2>
   <p>${waiting?'Подключаемся к показу…':live.paused?'Ведущий приостановил показ':live.invite?'Вас приглашают на показ':'Показ доступен для просмотра'}</p>
   <div class="start-tools">${waiting?`<button class="btn quiet" ${act('cancelWatch')}>Отменить запрос</button>`:
   `<button class="btn primary" ${act('watchShare',live.id)}>${icon('Play',17)}Смотреть</button>${live.invite?`<button class="btn quiet" ${act('declineShare',live.id)}>Отклонить</button>`:''}`}</div></div>`;
 }
 const paused=live.paused||remote?.stopped||remote?.paused,hidden=own&&live.hidden&&!paused;
 return `<article class="player fr-player ${paused?'paused':''} ${shareQuiet&&!paused&&!hidden?'fr-quiet':''}" aria-label="${own?'Ваш показ':'Трансляция · '+nameOf(live.host)}">
 ${shareView(live)}
 <div class="shade"></div>
 <div class="onair"><span class="live-pill ${paused?'onpause':''}"><i></i>${paused?'ПАУЗА':own?'ВЫ В ЭФИРЕ':'В ЭФИРЕ'}</span>
 <span class="timer" data-start="${live.start}">${formatTime(live.start)}</span>
 ${own?`<button class="fr-preview-label timer" ${act('previewRetry')} hidden></button>`:''}</div>
 <button class="views" ${act('viewers','','Кто смотрит')}>${icon('Eye',17)} ${shareCount()}</button>
 ${paused||hidden?`<div class="paused-overlay">${icon(own?'EyeOff':'Pause',34)}<h3>${hidden?'Предпросмотр скрыт только у вас':own?'Показ скрыт от зрителей':remote?.stopped?'Просмотр на паузе':'Ведущий приостановил показ'}</h3>
 ${hidden?`<button class="btn quiet" ${act('revealShare')}>Показать у меня</button>`:own||remote?.stopped?`<button class="btn quiet" ${act('pause')}>${icon('Play',16)}Продолжить</button>`:''}</div>`:''}
 <div class="player-controls"><div class="player-cluster playback">
 ${ib('pause',own?live.paused?'Play':'Pause':remote?.stopped?'Play':'Pause',own?paused?'Продолжить показ':'Скрыть экран от зрителей':remote?.stopped?'Продолжить просмотр':'Пауза только у меня','','pausebtn',19)}
 ${own?`<button class="source-change" ${act('edit')}>${icon('ArrowRightLeft',17)}<span>Сменить источник</span></button>`:`
 ${ib('volume',!S.vol?'VolumeX':S.vol>40?'Volume2':'Volume1',S.vol?'Выключить звук эфира':'Включить звук эфира','','volbtn',21)}
 <input aria-label="Громкость эфира" type="range" class="volslide" min="0" max="100" value="${S.vol}">`}
 </div><span class="grow"></span><div class="player-cluster display-tools">
 <button class="quality" ${act('quality','',own?'Быстрый выбор качества':'Качество входящего видео')}><span class="bars"><i></i><i></i><i></i><i></i></span><span class="fr-quality">${esc(own?live.quality:remote?.dimensions||'Авто')}</span></button>
 ${S.focus&&streamChoices().length>1?ib('screenMenu','ScreenShare','Выбрать показ'):''}
 ${ib('streamSettings','Settings',own?'Настройки трансляции':'Настройки плеера','','pset',20)}
 ${ib('pip','PictureInPicture2','Мини-плеер','','mini-btn',21)}
 ${ib('focus',S.focus?'Minimize':'Maximize',S.focus?'Выйти из полноэкранного режима (Esc)':'На весь экран (F)','','',20)}
 ${own?ib('stop','ScreenShareOff','Остановить показ'):''}
 </div></div></article>`;
}
function streamInfo(){
 const live=stream();if(!live)return '';
 const own=live.host===SELF,src=getSource(live.source),watchers=audience();
 const title=own?live.paused?'Показ приостановлен':src.type===2?'Вы показываете сайт':src.type===1?'Вы показываете окно':src.type===3?'Вы показываете телефон':'Вы показываете экран':nameOf(live.host);
 const sub=esc(src.title)+(own?' · '+(live.sound?'Со звуком':'Без звука'):'');
 return `<section class="stream-info">
 <button class="identity" ${act(own?'edit':'profile',live.host)}>${ava(live.host,48)}<span><b>${title} ${icon('Radio',18)}</b><small>${icon(src.icon,16)}<span class="truncate">${sub}</span></small></span></button>
 <span class="grow"></span><button class="watchers" ${act('viewers','','Кто смотрит')}>${watchers.length?`<span class="avatar-stack">${watchers.slice(0,4).map(i=>ava(i,32)).join('')}</span>`:''}
 <span>${countName(shareCount(),['зритель','зрителя','зрителей'])}</span></button>
 ${own&&!live.callSid?`<span class="vert"></span><button class="btn invite" ${act('invite')} aria-label="Пригласить зрителей">${icon('UserRoundPlus',18)}<span>Пригласить</span></button>`:''}</section>`;
}
function miniPlayer(){
 const live=stream(S.pip);
 if(!live||live.host!==SELF&&!live.joined)return '';
 const hidden=live.paused||(live.host===SELF?live.hidden:watcher.info()?.stopped);
 return `<section class="mini fr-mini">${hidden?'<div class="paused-overlay">Показ скрыт</div>':shareView(live)}
 <button class="return-pip" ${act('room',S.pip,'Вернуться к показу')}>${icon('Maximize',22)}</button>
 ${live.joined?endWatchButton():ib('closepip','ChevronDown','Свернуть мини-плеер','','close-pip',17)}<b>${roomLabel(S.pip)}</b></section>`;
}

function showOffer(id,open=false){
 if(host.hidden||shareSuspended||shareDisposed||dialog.open||signal.aborted)return false;
 syncShare();
 const item=Array.from(offersByRoom.values()).flat().find(o=>o.id===id);
 if(!item)return false;
 if(open)room(item.room);
 return roomOpen()&&S.room===item.room&&!S.focus&&!S.share&&!watchedRoom;
}
function shareRecipients(key){
 const r=rooms[key];
 return r?conversationMembers(r).filter(id=>id!==SELF&&friends.includes(id)):[];
}
function openShare(type=1,id='',edit=false,fromPhone=false){
 if(window.frameRoomAndroid){
  if(edit){toast('Чтобы сменить источник, остановите показ и выберите экран заново.');return;}
  type=0;fromPhone=false;
 }
 if(draft||meshOnly||meshCall()||id!==''&&meshPerson(+id))return;
 if(!fromPhone&&!edit&&id===''&&roomOpen()&&!canPresentTo(S.room))return;
 if(S.share&&!edit){room(S.share.room);return;}
 const key=fromPhone?S.call?.key||'':edit?S.share?.room:id!==''?dm(+id):roomOpen()?S.room:'';
 const callSid=fromPhone?S.call?.sid:edit?S.share?.callSid:id===''&&surfaceCall()&&S.call.key===key?S.call.sid:null;
 if(shareState.grant||watchedRoom&&(!callSid||stream(watchedRoom)?.voiceSid!==callSid)){
  toast('Завершите просмотр перед началом своего показа.');return;
 }
 if(!callSid&&!friends.length){toast('Сначала добавьте друга, чтобы выбрать получателей.');return;}
 const p=capture.state(),takePhone=fromPhone&&type===3;
 if(edit&&!S.share||!capture.begin(callSid,takePhone)){toast('Дождитесь завершения текущей операции.');return;}
 const selected=callSid?S.call.others.filter(i=>voicePeer(i)?.phase==='active'):
  edit?[...S.share.people]:shareRecipients(key);
 // The local preference applies to a new show only. A replacement can
 // expose a different process or the whole system, so never inherit audio.
 const initialSound=!window.frameRoomAndroid&&!edit&&!S.hideSound;
 draft={room:key,callSid,originSid:callSid,people:selected,edit,source:edit?(S.share.source==='phone'?'window':S.share.source):sources[type].id,
  quality:window.frameRoomAndroid?'economy':edit?p.quality:shareModes[S.defaultQuality||1]||'balanced',sound:initialSound,initialSound,
  url:'',selected:false,busy:false,error:''};
 if(takePhone){pickSource();return true;}
 if(!selected.length&&!edit&&!callSid){recipients('friends');return;}
 showShare();
}
// Only the panel retains the phone's track and pairing information.
function phoneReady(picker){
 if(shareDisposed||shareSuspended||host.hidden||signal.aborted)return false;
 if(!picker)return openShare(3,'',false,true)===true;
 if(S.dialog!=='share'||draft?.source!=='phone'||draft.busy||draft.selected)return false;
 pickSource();return true;
}
async function phoneWindow(picker){
 // Miracast displays the phone in a Windows application. Let the user
 // explicitly choose that window, just like any other application.
 if(picker&&draft?.source==='phone')await changeSource(1);
 else if(!picker)openShare(1,'',false,true);
 if(draft)shareStatus('Выберите окно «Беспроводной дисплей» с изображением телефона.');
}
function phonePicker(){
 return `<section class="phone-picker">
  <span class="phone-art">${icon('Smartphone',34)}</span>
  <div><b>Экран iPhone или Android</b>
   <p>iPhone через AirPlay. Android по Wi-Fi или USB.</p>
   <p>Сначала экран увидите только вы.</p></div>
  <button class="btn primary" ${act('connectPhone')}>Подключить телефон</button>
 </section>`;
}
function siteSelection(){
 const desktop=capture.state().desktop;
 return `<div class="site-picker"><div class="fr-url"><label class="field">${icon('Link',18)}
 <input type="text" id="url" aria-label="Адрес сайта" value="${esc(draft.url)}" placeholder="Введите адрес сайта" autocomplete="off" spellcheck="false" maxlength="2048"></label>
 <button class="btn quiet" ${act('openSite')} ${draft.url?'':'disabled'}>Открыть ${icon('ArrowUpRight',16)}</button></div>
 <p class="notice" id="webNotice">${icon('Info',16)}${desktop?'Откройте сайт в отдельном окне браузера и выберите его ниже. Будут видны все вкладки, на которые вы переключитесь в этом окне.':'Откройте сайт или выберите уже открытую вкладку. Зрители увидят прокрутку и переходы в ней.'}</p></div>`;
}
function shareStatus(text){
 if(draft)draft.error=text;
 const node=$('#shareWarning',dialog);
 if(node){node.textContent=text;node.hidden=!text;}
 else if(text)toast(text);
}
function displayShareMode(){
 return draft.source==='browser'&&capture.state().desktop?'window':draft.source;
}
function shareBorderLine(){
 const border=window.FrameSources?.border;
 if(!border?.state().local||!['monitor','window'].includes(displayShareMode()))return '';
 if(draft.selected&&!draft.nativeId)return '<p class="notice">При системном выборе рамкой управляет Windows или браузер.</p>';
 return `<div class="fr-border-line"><label class="quality-choice">Жёлтая рамка
 <select id="shareCaptureBorder" aria-describedby="frBorderNote" disabled><option value="auto">Авто</option>
 <option value="off">Выкл.</option><option value="on">Вкл.</option></select></label>
 <small id="frBorderNote" role="status"></small></div>`;
}
function paintShareBorder(block){
 const field=$('#shareCaptureBorder',dialog);
 if(!field)return;
 const {mode,checking,supported,updating,unsaved,legacy,actual}=window.FrameSources.border.state(draft.nativeId);
 field.value=mode;field.disabled=block||!supported||updating;
 const note=$('#frBorderNote',dialog);
 let text=checking?'Проверяем поддержку Windows…':!supported?'Настройка рамки недоступна.':
  updating?'Применяем…':draft.selected&&actual===null?'Не удалось подтвердить режим рамки.':
  draft.selected&&actual===true&&mode!=='on'?'Для этого источника Windows оставила рамку.':
  draft.selected&&mode==='on'&&actual===false?'Для этого источника рамку включить не удалось.':
  mode==='auto'?'Сначала без рамки. Если не получится, включим её.':
  mode==='on'?'Индикатор захвата виден на вашем экране.':
  !legacy?'Скрытие рамки зависит от разрешения Windows.':
  displayShareMode()==='window'?'Для окон из списка. Если кадр чёрный, включите рамку.':'Для мониторов из списка FrameRoom.';
 if(unsaved)text+=' Выбор не сохранён.';
 if(note.textContent!==text)note.textContent=text;
}
async function selectShareBorder(mode){
 const d=draft,border=window.FrameSources?.border;
 if(!d||d.busy||!border||border.state().mode===mode)return;
 d.busy=true;
 try{
  const apply=border.set(mode,d.selected?d.nativeId:'');
  updateShareDialog();await apply;
 }finally{
  d.busy=false;if(d===draft)updateShareDialog();
 }
}
function showShare(){
 if(!draft)return;
 clearSources();
 const d=draft,r=rooms[d.room],src=getSource(d.source),desktop=src.type===0,web=src.type===2;
 const p=capture.state(),tab=web&&!p.desktop,mobile=src.id==='phone';
 const contacts=d.people.map(nameOf).join(', ');
 const title=d.callSid?(r?.kind==='voice'?roomLabel(d.room):'Текущий разговор'):r&&r.kind!=='direct'?roomLabel(d.room):contacts||'Выберите получателей';
 const fixed=d.edit||d.callSid;
 const audienceChoice=d.originSid&&!d.bound&&!d.edit&&friends.length&&!watchedRoom&&!rooms[S.call?.key]?.guest;
 const detail=d.callSid?(contacts?contacts+' · ':'')+'Всем участникам, включая тех, кто войдёт позже':
  r&&r.kind!=='direct'?contacts||'Выберите друзей':d.people.length===1?'Только этот друг':'Только выбранные друзья';
 const changing=d.edit&&d.selected;
 const soundLabel=mobile?'Звук для зрителей':desktop?'Звук системы':tab?'Звук вкладки':web?'Звук браузера':'Звук приложения';
 const tabRow=[['AppWindow','Окно',1],['Monitor','Весь экран',0],['Globe','Сайт',2]];
 if(p.phoneAvailable&&!(d.edit&&p.phoneSource))tabRow.push(['Smartphone','Телефон',3]);
 const preview=`<div class="fr-preview"><slot name="fr-preview"></slot></div>
 <div class="fr-preview-caption">${icon(src.icon,18)}<span class="truncate">${esc(d.title||src.title)}</span>
 <b class="fr-preview-mode"></b>
 ${mobile&&p.hasSound?ib('phoneMonitor',p.phoneListening?'Volume2':'VolumeX',p.phoneListening?'Выключить звук на ПК':'Включить звук на ПК'):''}
 <button class="btn quiet" ${act('resetSource')}>${icon('ArrowRightLeft',15)}Другой источник</button></div>`;
 const android=!!window.frameRoomAndroid;
 const pick=android?`<div class="fr-picker-tools"><button class="btn primary" ${act('systemSource')}>${icon('ScreenShare',18)}Выбрать экран или приложение</button></div>`:mobile?phonePicker():`${web?siteSelection():''}
 <div class="fr-picker-tools">${tab?'':`<button class="btn quiet" ${act('refreshSources')}>Обновить список</button>`}
 <span class="grow"></span><button class="btn quiet" ${act('systemSource')}>${icon(src.icon,16)}
 ${tab?'Выбрать вкладку':window.FrameSources?.border?.state().local?'Системный выбор · возможна рамка':desktop?'Выбрать монитор':'Выбрать окно'}</button></div>
 ${shareBorderLine()}
 <div id="frSources" class="source-grid scroll"></div>`;
 present('share',d.edit?'Сменить источник':mobile?'Показать экран телефона':web?'Показать сайт':'Показать экран',`
 ${audienceChoice?`<div class="seg recipient-tabs share-audience" role="group" aria-label="Кто увидит экран">
  <button ${act('shareScope','call')} class="${d.callSid?'on':''}" aria-pressed="${!!d.callSid}">${icon('Headphones',17)}Весь разговор</button>
  <button ${act('shareScope','private')} class="${d.callSid?'':'on'}" aria-pressed="${!d.callSid}">${icon('UsersRound',17)}Только друзьям</button>
 </div>`:''}
 <button class="destination" ${act(fixed?'':'recipients',r?.g!=null?'channels':'friends')} ${fixed?'disabled':''}>
 ${r?.g!=null?groupMark(r.g,38):`<span class="avatar-stack">${d.people.slice(0,3).map(i=>ava(i,36)).join('')}</span>`}
 <span class="friend-info"><b class="truncate">${title}</b><small>${detail}</small></span>${fixed?'':`<span class="change">Изменить ${icon('ChevronRight',16)}</span>`}</button>
 ${!d.callSid&&d.originSid?'<p class="notice">Личный показ продолжится после выхода из разговора.</p>':''}
 ${android?'':`<div class="source-tabs">${tabRow.map(([ic,l,t])=>`<button ${act('sourceTab',t)} class="${t===src.type?'on':''}">${icon(ic,18)}${l}</button>`).join('')}</div>`}
 ${d.selected?preview+(android?'':shareBorderLine()):pick}
 ${mobile&&d.selected?`<p class="notice warn">${icon('Info',16)}${p.hasSound?'':'Телефон не передаёт звук. '}В кадр могут попасть уведомления. Включите «Не беспокоить» на телефоне.</p>`:''}
 ${d.callSid&&watchedRoom?`<p class="notice warn">${icon('Info',16)}Вы смотрите другой показ. Его видео или звук могут попасть в вашу трансляцию.</p>`:''}
 ${android?`<p class="notice">${icon('Info',17)}После разрешения Android нажмите «Начать показ» и откройте нужное приложение. Окно FrameRoom защищено и может выглядеть чёрным. Звук других приложений не передаётся. При переходе в другое приложение камера выключится.</p>`:desktop?`<p class="notice warn">${icon('TriangleAlert',18)}Зрители увидят другие окна и уведомления на этом мониторе.</p>`:''}
 ${web&&!tab&&d.selected?`<p class="notice warn">${icon('Info',17)}Видно всё окно браузера, включая смену вкладок.</p>`:''}
 ${android?'':`<div class="share-prefs"><div class="fr-quality-group"><label class="quality-choice">Качество <select id="shareQuality" aria-label="Качество показа">
 ${shareModes.slice(1).map((m,i)=>`<option value="${m}" ${m===d.quality?'selected':''}>${qualities[i+1]}</option>`).join('')}
 ${d.quality==='manual'?'<option value="manual" selected>Вручную · '+(d.plan?.height||p.height)+'p · '+(d.plan?.fps||p.fps)+' FPS</option>':''}</select></label>
 ${ib('streamSettings','Settings','Настройки трансляции','','fr-gear',19)}</div>
 ${compactRadio(d.sound?'Volume2':'VolumeX',soundLabel,'',d.sound,'sounds')}</div>`}
 ${d.sound&&!tab&&!mobile?`<p class="notice warn">${icon('Info',16)}${desktop?'Проверьте, что в системный звук не попадают приватные разговоры.':'Звук приложения включает другие его окна, вкладки и звонки.'}</p>`:''}
 ${d.selected&&p.browser&&p.browser.state==='off'?`<button class="btn quiet fr-browser-audio" ${act('browserAudio')}>${icon('Volume2',16)}Подключить звук всех вкладок браузера</button>`:''}
 <p class="notice warn" role="status" id="shareWarning" ${d.error?'':'hidden'}>${esc(d.error)}</p>`,
 actions('start',icon(d.edit?'Check':web?'Globe':'ScreenShare',19)+(changing?'Заменить источник':'Начать показ'),true,'close','primary',
 `<div class="private">${icon('ShieldCheck',17)}${d.edit?'Эфир на паузе':android?'Android':mobile?'Только телефон':desktop?'Весь монитор':tab?'Только вкладка':'Только окно'}</div>`),'share-sheet');
 if(!android&&!d.selected&&!tab&&!mobile)loadSources();
 if($('#shareCaptureBorder',dialog))window.FrameSources.border.check().then(updateShareDialog);
 updateShareDialog();renderShare();
}
function updateShareDialog(){
 if(!draft||S.dialog!=='share')return;
 const p=capture.state(),d=draft,block=d.busy||p.busy;
 paintShareBorder(block);
 const submit=$('#submit',dialog);
 submit.disabled=block||!d.selected||!p.ready||(!d.edit&&!d.callSid&&!d.people.length);
 for(const b of $$('.source-tabs button,.share-audience button,.fr-picker-tools button,.fr-preview-caption button,.share-prefs button,.share-prefs select,.source-card,.fr-browser-audio',dialog))b.disabled=block;
 if(d.source==='phone'&&d.selected&&!p.hasSound){
  const sound=$('[data-do=sounds]',dialog);
  sound.disabled=true;sound.setAttribute('aria-checked','false');d.sound=false;
 }
 const status=$('.fr-preview-mode',dialog);
 if(status){
  const engine=document.getElementById('previewEngine');
  status.textContent=!p.ready?'Ждём кадр…':engine?.textContent==='D3D11'&&!engine.hidden?'D3D11':'Только у вас';
 }
}
function checkURL(){
 const input=$('#url',dialog);if(!input||!draft)return null;
 draft.url=input.value.trim();
 let url=null;
 try{
  const address=new URL(/^[a-z][a-z0-9+.-]*:/i.test(draft.url)?draft.url:'https://'+draft.url);
  const local=/^(localhost\.?|127\.|0\.|\[::1\]$)/i.test(address.hostname);
  if(!local&&!address.username&&!address.password&&address.protocol==='https:'&&address.href.length<=4096)url=address;
 }catch{}
 $('[data-do=openSite]',dialog).disabled=!url;
 input.setAttribute('aria-invalid',String(!!draft.url&&!url));
 return url;
}
function recipients(tab='channels'){
 if(!draft||draft.edit||draft.callSid||draft.busy)return;
 clearSources();
 if(!['channels','tofriends'].includes(S.dialog))S.selected=new Set(draft.people);
 const peopleTab=tab==='friends';
 const tabs=`<div class="seg recipient-tabs"><button ${act('recipients','friends')} class="${peopleTab?'on':''}">${icon('UsersRound',17)}Друзья</button>
 <button ${act('recipients','channels')} class="${!peopleTab?'on':''}">${icon('MonitorPlay',17)}Каналы групп</button></div>`;
 present(peopleTab?'tofriends':'channels','Кто увидит показ',tabs+queryField(peopleTab?'Найти друга':'Найти группу или канал')+
  `<div class="picker-list scroll" id="results">${peopleTab?pickList('','tofriends'):channelResults('','target')}</div>`,
  peopleTab?actions('selectedFriends','Выбрать',true,draft.people.length?'backshare':'close'):'','picker',draft.people.length?'backshare':'');
 selectionCount();renderShare();
}
function clearSources(){
 const old=pickerJob;pickerJob=null;
 if(!old)return;
 old.abort.abort();old.observer?.disconnect();
 for(const url of old.urls)URL.revokeObjectURL(url);
}
async function loadSources(){
 const list=$('#frSources',dialog);
 if(!list||!draft)return;
 clearSources();list.replaceChildren();
 const mode=displayShareMode();
 if(mode==='browser'||location.hostname!=='127.0.0.1'||!window.MediaStreamTrackGenerator||!window.VideoFrame)return;
 const j=pickerJob={abort:new AbortController(),urls:[],items:[],queue:[]};
 const get=(key,value,ms)=>fetch('./video-'+key,{method:'POST',headers:{'X-Frame-Video':value},
  cache:'no-store',redirect:'error',signal:AbortSignal.any([j.abort.signal,AbortSignal.timeout(ms)])});
 const notice=msg=>{list.innerHTML=`<p class="hint">${esc(msg)}</p>`;};
 // Single-use offers and stills are scoped to this sheet. Only visible
 // sources are thumbnailed, sequentially, and never stored in chat data.
 async function drain(){
  if(j.loading)return;
  j.loading=true;
  while(j===pickerJob&&j.queue.length){
   const card=j.queue.shift();
   j.observer.unobserve(card);
   try{
    const item=j.items[+card.dataset.val];
    const res=await get('still',item.id,2500);
    if(!res.ok)continue;
    const blob=await res.blob();
    if(j!==pickerJob||!card.isConnected)break;
    const img=new Image();img.alt='';img.src=URL.createObjectURL(blob);j.urls.push(img.src);
    img.onerror=()=>img.remove();$('.scene',card).append(img);
   }catch{}
  }
  j.loading=false;
 }
 notice('Ищем доступные источники…');
 try{
  const response=await get('list',mode,3500);
  const data=await response.json();
  if(j!==pickerJob)return;
  if(!data.supported||!Array.isArray(data.items)){list.replaceChildren();return;}
  const browser=/^(chrome|msedge|firefox|brave|opera|vivaldi|browser|yandex|chromium|zen|librewolf|arc|waterfox)$/i;
  j.items=data.items.filter(item=>/^[a-f0-9]{32}$/.test(item?.id)&&typeof item.title==='string'&&
   (draft.source!=='browser'||browser.test(item.app)));
  if(!j.items.length)return notice(draft.source==='browser'?'Откройте окно браузера и обновите список.':'Источников пока нет. Разверните нужное окно и обновите список.');
  const src=getSource(draft.source);
  list.innerHTML=j.items.map((item,i)=>`<button class="source-card" ${act('source',i)} aria-label="${esc(item.title)}">
   <span class="shot"><span class="scene fr-shot">${icon(src.icon,26)}</span></span>
   <span class="shot-label">${icon(src.icon,16)}<span class="truncate" dir="auto">${esc(item.title)}</span><small>${+item.width}×${+item.height}</small></span></button>`).join('');
  j.observer=new IntersectionObserver(entries=>{
   for(const entry of entries)if(entry.isIntersecting&&!j.queue.includes(entry.target))j.queue.push(entry.target);
   drain();
  },{root:list});
  for(const card of list.children)j.observer.observe(card);
 }catch{if(j===pickerJob)notice('Список недоступен. Повторите попытку или откройте системное окно выбора.');}
}

function shareTarget(d){
 if(d.callSid){
  if(S.call?.sid!==d.callSid||S.call.key!==d.room||!api.chooseCallShare(d.room,d.callSid)){
   shareStatus('Разговор изменился. Выберите источник заново.');return false;
  }
  return true;
 }
 if(d.edit)return true;
 if(!canPresentTo(d.room)){shareStatus('Выберите беседу, канал трансляции или свой голосовой канал.');return false;}
 const ids=d.people.filter(id=>friends.includes(id)).map(id=>people[id].uid);
 if(!ids.length||ids.length!==d.people.length||!rooms[d.room]){
  shareStatus('Выберите получателей из списка друзей.');return false;
 }
 const r=rooms[d.room],title=r.kind==='direct'?'Личный показ':r.name;
 if(api.chooseShare(d.room,title,ids,r.kind==='direct'?'':chatAddress(d.room))===false){shareStatus('Проверьте доступ к показу и список получателей.');return false;}
 return true;
}
async function pickSource(item=null){
 const d=draft;
 if(!d||d.busy||d.selected)return;
 // The phone preview can come from Settings without an audience. The
 // publish action always rechecks the current call or the selected friends.
 const mobile=d.source==='phone';
 if(!mobile&&!shareTarget(d))return;
 d.busy=true;if(!mobile)d.bound=true;d.error='';updateShareDialog();
 const mode=displayShareMode();
 clearSources();
 try{
  const picked=await capture.pick(mode,item,d.sound,d.plan||d.quality);
  if(d!==draft)return;
  d.selected=picked;d.title=item?.title||'';d.nativeId=picked&&item?.id||'';
  if(!picked){d.error||='Выбор отменён. Повторите выбор источника.';return;}
  d.initialSound=false;
  const p=capture.state();
  if(window.frameRoomAndroid)d.title='Экран телефона';
  if(mobile)d.title='Экран '+p.phoneName;
  if(d.sound&&!p.hasSound){
   d.sound=false;
   d.error=mobile?'':p.browser?'Для этого окна можно подключить звук всего браузера.':p.error||'Источник открыт без звука.';
  }
 }catch{if(d===draft)d.error='Не удалось открыть источник. Обновите список и повторите выбор.';}
 finally{
  d.busy=false;
  if(d===draft){
   if(!d.edit&&!d.callSid&&!d.people.length)recipients('friends');
   else showShare();
  }
 }
}
async function changeSource(type){
 const d=draft;
 if(!d||d.busy||capture.state().busy)return;
 if(type===3&&(!capture.state().phoneAvailable||d.edit&&capture.state().phoneSource))return;
 d.busy=true;clearSources();updateShareDialog();
 try{
  await capture.reset();
  if(d!==draft)return;
  d.error='';d.title='';d.nativeId='';d.selected=false;d.sound=d.initialSound;
  if(type!==undefined)d.source=sources[type]?.id||'window';
 }finally{d.busy=false;if(d===draft)showShare();}
}
async function shareSound(browser=false){
 const d=draft;
 if(!d||d.busy)return;
 if(!d.selected){d.initialSound=false;d.sound=!d.sound;showShare();return;}
 const on=browser||!d.sound;
 if(d.source==='phone'){
  d.sound=on&&capture.state().hasSound;showShare();return;
 }
 // A browser tab's audio permission is part of the tab picker. Never
 // substitute process capture if its user chose the video track only.
 if(displayShareMode()==='browser'){
  if(on&&!capture.state().hasSound){shareStatus('Выберите вкладку ещё раз и разрешите звук в окне выбора.');return;}
  d.sound=on;showShare();return;
 }
 d.busy=true;d.error='';updateShareDialog();
 try{
  if(browser)await capture.browserSound();
  else await capture.configureSound(on);
  if(d!==draft)return;
  const p=capture.state();
  d.sound=on&&!!p.hasSound;
  if(on&&!d.sound)d.error=p.browser?'Подтвердите передачу звука всех вкладок браузера.':p.error||'Этот источник звука недоступен.';
 }catch{if(d===draft){d.sound=false;d.error='Не удалось подключить звук.';}}
 finally{d.busy=false;if(d===draft)showShare();}
}
async function startShare(){
 const d=draft;
 if(!d||d.busy||!d.selected||!capture.state().ready||!shareTarget(d))return;
 d.busy=true;updateShareDialog();
 try{
  ownShow={room:d.room,source:d.source};
  const started=await capture.publish(d.room,d.plan||d.quality,d.sound,d.callSid);
  if(d!==draft)return;
  if(!started)throw Error(capture.state().error||'Не удалось начать показ. Проверьте источник и получателей.');
  draft=null;clearSources();dismiss();S.info=false;room(d.room);
  toast(d.edit?'Источник изменён':'Показ начат');
 }catch(err){
  if(d!==draft)return;
  const p=capture.state();
  if(p.stage==='idle'||d.edit&&!p.pending){
   draft=null;capture.cancel();dismiss();render();
   toast(err.message||'Не удалось применить настройки.');
  }else shareStatus(err.message||'Не удалось начать показ.');
 }finally{d.busy=false;updateShareDialog();}
}
function cancelShareDialog(){
 if(S.dialog==='streamQuality'&&qualityEditor){
  const d=qualityEditor.draft;
  qualityEditor=null;
  if(d&&d===draft&&!shareSuspended&&!shareDisposed){
   queueMicrotask(()=>{if(!shareDisposed&&!shareSuspended&&draft===d&&!dialog.open)showShare();});
   return;
  }
 }
 qualityEditor=null;
 if(draft){
  draft=null;clearSources();capture.cancel();
 }
 if(['end','viewers','invite'].includes(S.dialog))capture.protect(false);
 layoutShare();
}
function confirmEnd(){
 if(!S.share)return;
 capture.protect(true);
 present('end','Остановить показ?',`<p class="hint">Трансляция завершится для всех зрителей.${S.call?' Разговор продолжится.':''}</p>`,
  actions('endshare','Остановить',false,'close','halt'),'form-sheet');
 layoutShare();
}
function finishShare(){
 if(!capture.state().active)return;
 capture.stop();S.share=null;S.focus=false;S.pip=false;
 dismiss();render({bottom:true});toast('Показ завершён');
}
function invite(){
 if(!S.share||S.share.callSid)return;
 if(capture.state().kind==='monitor')capture.protect(true);
 S.selected.clear();
 present('invite','Пригласить зрителей',`<div class="notice">${icon('MonitorPlay',19)}${roomLabel(S.share.room)}</div>
  ${queryField('Имя друга')}<div class="picker-list scroll" id="results">${pickList('','invite')}</div>`,actions('inviteSelected','Пригласить',true),'picker');
}
function inviteViewers(ids){
 if(!S.share||S.share.callSid)return;
 const accepted=ids.filter(id=>friends.includes(id)&&!audience(S.share.room).includes(id));
 if(!accepted.length){toast('Выберите друзей, которые ещё не смотрят показ.');return;}
 for(const id of accepted)api.invite(people[id].uid);
 dismiss();render();toast('Приглашение для '+accepted.map(i=>people[i].name).join(', '));
}
function viewerList(){
 const s=api.state();
 if(stream()?.host!==SELF)return `<p class="hint">${countName(shareCount(),['зритель','зрителя','зрителей'])}. Имена зрителей доступны только ведущему.</p>`;
 const rows=(s.voiceSid?s.callViewers:s.people).filter(f=>f.watching||f.admitted||f.invited);
 return rows.map(f=>{
  const id=personIndex(f);
  const state=f.watching?'Смотрит эфир':f.admitted?'Подключается':'Приглашение отправлено';
  return `<div class="listline fr-viewer">${ava(id,37,true)}<span class="friend-info"><b>${nameOf(id)}</b><small>${state}</small></span>
   ${f.admitted||f.watching?`<button class="btn quiet" ${act('excludeShare',f.id)}>Отключить</button>`:
    `<button class="btn quiet" ${act('withdrawShare',f.id)}>Отозвать</button>`}</div>`;
 }).join('')||'<p class="hint">Пока никто не подключился.</p>';
}
function showViewers(){
 if(S.share&&capture.state().kind==='monitor')capture.protect(true);
 const own=stream()?.host===SELF;
 present('viewers',own?'Зрители и доступ':'Зрители',`<div id="frViewers" class="picker-list scroll">${viewerList()}</div>`,
  own&&!S.share.callSid?`<button class="btn primary" ${act('invite')}>${icon('UserRoundPlus',18)}Пригласить зрителей</button>`:'','picker');
}
function togglePause(){
 const live=stream();
 if(live?.host===SELF)capture.pause();
 else if(live?.joined)watcher.pause();
 else return;
 shareMotion();render();
}
function setVol(value){
 S.vol=range(0,100,+value||0);
 if(S.vol)S.lastVol=S.vol;
 watcher.volume(S.vol);paintVolume();
}
function paintVolume(){
 const button=$('.volbtn'),slider=$('.volslide');
 if(!button||!slider)return;
 const label=S.vol?'Выключить звук эфира':'Включить звук эфира';
 button.innerHTML=icon(S.vol>40?'Volume2':S.vol?'Volume1':'VolumeX',21);
 button.dataset.tip=label;button.setAttribute('aria-label',label);
 slider.style.setProperty('--fraction',S.vol+'%');slider.value=S.vol;
}
// Render replaces the player and the call grid. Keep the document as the
// stable fullscreen element. WebView2 then also removes the Windows chrome.
let fullView=null;
function releaseFull(){
 const view=fullView;
 fullView=null;S.focus=false;shareQuiet=false;
 if(view?.mode==='native')window.chrome.webview.postMessage('frameroom:video-full:off');
 if(view?.mode==='document'&&document.fullscreenElement===document.documentElement)
  document.exitFullscreen().catch(()=>{});
}
function toggleFull(nativeClick=false){
 if(fullView){releaseFull();render();return;}
 const video=activeShow(stream());
 if(!roomOpen()||(!video&&!surfaceCall())||dialog.open||shareSuspended||host.hidden)return;
 const page=document.documentElement;
 if(document.fullscreenElement&&document.fullscreenElement!==page)return;
 closePopup();S.drawer=false;
 const view=fullView={room:S.room,video,mode:'existing'};
 S.focus=true;shareQuiet=false;
 if(!document.fullscreenElement){
  if(nativeClick&&window.frameRoomVideoFull&&window.chrome?.webview){
   // A double click on a DXGI child HWND is not a browser user gesture.
   view.mode='native';
   window.chrome.webview.postMessage('frameroom:video-full:on');
  }else{
   view.mode='request';
   const failed=()=>{
    if(fullView!==view)return;
    releaseFull();render();toast('Не удалось развернуть видео. Нажмите F11.');
   };
   if(!page.requestFullscreen)return failed();
   page.requestFullscreen({navigationUI:'hide'}).then(()=>{
    if(fullView===view)view.mode='document';
    else if(!fullView&&document.fullscreenElement===page)document.exitFullscreen().catch(()=>{});
   },failed);
  }
 }
 render();shareMotion();
}
listen(document,'fullscreenchange',()=>{
 if(fullView&&fullView.mode!=='native'&&!document.fullscreenElement){
  releaseFull();render();
 }
 layoutShare();
});
// A quick preset changes the encoder, whereas the viewer can only tune
// playback locally. The host's editor holds a draft until Apply is pressed.
let qualityEditor=null;
const shareRate=n=>n===Infinity?'Без лимита':n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' Мбит/с';
const shareTargetText=p=>p.actualHeight+'p · '+p.fps+' FPS · '+shareRate(p.rate/1000);
function shareQualityMenu(button,playerSettings=false){
 const p=capture.state(),live=stream();
 if(!live)return;
 if(live.host===SELF){
  const status=p.rate?'Цель · '+p.height+'p · '+shareRate(p.rate/1000):'Быстрый выбор качества';
  menu(button,'<div class="popup-title">'+esc(status)+'</div>'+shareModes.slice(1).map((mode,i)=>
   option('setquality',qualities[i+1],'',mode,mode===p.quality)).join('')+'<hr>'+
   option('streamSettings','Настройки трансляции','Settings')+
   option('revealShare',p.hidden?'Показать предпросмотр':'Скрыть предпросмотр',p.hidden?'Monitor':'EyeOff')+
   (p.hasSound&&p.phoneSource?option('phoneMonitor',p.phoneListening?'Выключить звук на ПК':'Включить звук на ПК','Headphones'):'')+
   (p.hasSound?option('shareMute',p.sound?'Выключить звук источника':'Включить звук источника','Volume2'):''));
 }else{
  const v=watcher.info();if(!v)return;
  const label=[v.dimensions,v.fps,v.delay].filter(Boolean).join(' · ')||'Ждём видео';
  if(!playerSettings){
   menu(button,'<div class="popup-title">Входящее видео</div><div class="popup-title">'+esc(label)+'</div>'+
    '<div class="popup-title">Качество задаёт ведущий</div><hr>'+
    option('shareStats','Скопировать статистику','Copy')+option('streamSettings','Настройки плеера','Settings'));
  }else{
   menu(button,'<div class="popup-title">Только у вас</div>'+
    (v.engine?option('shareEngine',v.native?'Перейти на Web':'Включить Direct3D 11','MonitorPlay'):'')+
    (v.native?'<div class="popup-title">Адаптивный буфер</div>':option('shareLatency','Минимальная задержка','','fast',v.low)+option('shareLatency','Обычный буфер','','normal',!v.low))+
    (v.distribution?'<div class="popup-title">'+esc(v.distribution)+'</div>':'')+
    (v.helping?option('stopRelay','Не раздавать','X'):'')+
    option('shareStats','Скопировать статистику','Copy'));
  }
 }
 layoutShare();
}
async function quickShareQuality(mode){
 if(stream()?.host!==SELF||!capture.state().active||!shareModes.slice(1).includes(mode))return;
 try{
  const plan=await capture.quality(mode);
  if(!shareDisposed&&plan?.live){render();toast('Качество · '+shareTargetText(plan));}
 }catch(e){if(!shareDisposed)toast(e.message);}
}
function videoSelect(field,label,choices){
 return '<label><span>'+label+'</span><select id="frVideo-'+field+'" data-video="'+field+'">'+
  choices.map(([value,name])=>'<option value="'+value+'">'+esc(name)+'</option>').join('')+'</select></label>';
}
function videoToggle(field,label){
 return '<label class="fr-video-toggle"><span>'+label+'</span><input data-video="'+field+'" id="frVideo-'+field+'" type="checkbox" role="switch"></label>';
}
function videoForm(){
 return '<div class="fr-video-editor">'+
  '<div class="fr-video-goal">'+icon('MonitorPlay',21)+'<span><small id="frPlanLabel"></small><b id="frVideoSummary"></b></span></div>'+
  '<div class="fr-video-grid">'+
   videoSelect('height','Разрешение',[[720,'1280 × 720'],[1080,'1920 × 1080'],[1440,'2560 × 1440']])+
   videoSelect('fps','Частота кадров',[[30,'30 FPS'],[60,'60 FPS']])+
   videoSelect('videoRate','Битрейт видео',[['profile','По профилю'],...[2700,4300,6800,14000,22000].map(v=>[v,shareRate(v/1000)])])+
   videoSelect('videoBudget','Общая отдача',[['auto','Авто'],['off','Без лимита'],...[5,10,15,20,30,40,60,80,100].map(v=>[v,shareRate(v)])])+
  '</div><div class="fr-video-switches">'+videoToggle('auto','Автокачество')+videoToggle('priority60','Приоритет 60 FPS')+'</div>'+
  '<p class="fr-video-note" id="frQualityHint"></p><div class="fr-video-grid">'+
   videoSelect('steady','Режим передачи',[['yes','Стабильный битрейт'],['no','Обычный WebRTC']])+
   videoSelect('videoCodec','Видеокодек',[['auto','Авто'],['h264','H.264 / AVC'],['hevc','H.265 / HEVC'],['av1','AV1'],['vp9','VP9']])+
  '</div>'+videoToggle('fast','Минимальная задержка')+
  '<p class="fr-video-note" id="frVideoHint"></p><p class="fr-video-feedback" role="status" id="frVideoFeedback" hidden></p></div>';
}
function editStreamQuality(own=false){
 const d=draft||null,p=capture.state();
 if(!d&&!(p.active&&(own?S.share?.host===SELF:stream()?.host===SELF)))return;
 if(p.busy||d?.busy||qualityEditor)return;
 const initial=capture.qualityInfo(d?.plan||(d?.quality!=='manual'?d?.quality:undefined));
 const fields={height:initial.height,fps:initial.fps,videoBudget:initial.q.videoBudget,
  videoRate:initial.relay&&initial.live?String(initial.goal):initial.q.videoMode==='manual'?initial.q.videoRate:'profile',
  auto:initial.automatic,priority60:!!initial.priority&&initial.encoded&&!initial.automatic,
  steady:initial.encoded,fast:initial.fast,videoCodec:initial.q.videoMode==='manual'?initial.q.videoCodec:'auto'};
 qualityEditor={draft:d,initial,fields,original:{...fields},since:p.since,busy:false};
 if(d)clearSources();
 present('streamQuality','Настройки трансляции',videoForm(),actions('applyVideo','Применить'),'fr-quality-sheet');
 refreshQualityEditor();layoutShare();
}
function automaticMode(fields){
 if(fields.height===1080)return fields.fps===60?'balanced':'cinema';
 if(fields.height===720&&fields.fps===60)return 'economy';
 return '';
}
function videoSelection(e){
 const {fields:f,initial,original}=e;
 // Opening and closing an existing preset must not convert it to manual.
 if(Object.keys(f).every(k=>k==='videoBudget'||f[k]===original[k]))return {...initial.q,videoBudget:f.videoBudget};
 if(f.auto&&f.steady)return {...initial.q,videoMode:automaticMode(f),videoBudget:f.videoBudget};
 return {...initial.q,...f,videoMode:'manual'};
}
function changeQualityField(t){
 const e=qualityEditor,f=e.fields,id=t.dataset.video;
 if(e.busy||t.disabled||!Object.hasOwn(f,id))return;
 f[id]=t.type==='checkbox'?t.checked:id==='steady'?t.value==='yes':['height','fps'].includes(id)?Number(t.value):t.value;
 if(f.steady&&(!automaticMode(f)||!e.initial.rtp||e.initial.relay))f.auto=false;
 if(f.auto||!f.steady||f.fps!==60)f.priority60=false;
 if(!e.initial.live&&(!f.steady||f.auto))f.videoCodec='auto';
 if(f.auto&&f.steady)f.fast=true;
 refreshQualityEditor();
}
function refreshQualityEditor(message=''){
 const e=qualityEditor;if(!e||S.dialog!=='streamQuality')return;
 const f=e.fields,p=e.initial;
 const frozen=p.live||p.relay;
 const locked={videoRate:f.auto||p.live&&p.relay,videoBudget:p.relay,
  auto:p.relay||f.steady&&(!p.rtp||!automaticMode(f)),
  priority60:!f.steady||f.fps!==60||f.auto,fast:p.live||f.auto&&f.steady,
  videoCodec:p.live||!f.steady||f.auto,steady:frozen||!p.supported};
 for(const t of $$('[data-video]',dialog)){
  const id=t.dataset.video;
  if(t.type==='checkbox')t.checked=id==='priority60'&&f.auto&&f.steady?f.fps===60:f[id];
  else t.value=id==='steady'?(f.steady?'yes':'no'):String(f[id]);
  t.disabled=e.busy||!!locked[id];
 }
 const plan=capture.qualityInfo(videoSelection(e));
 $('#frPlanLabel').textContent=(e.draft?'После подтверждения':'Цель в эфире')+(plan.encoded?' · один поток':' · на зрителя');
 $('#frVideoSummary').textContent=shareTargetText(plan);
 $('#frVideo-videoRate').options[0].textContent='По профилю · '+shareRate(plan.recommended/1000);
 if(plan.automatic)$('#frVideo-videoRate').value='profile';
 const cap=shareRate(plan.total);
 $('#frVideo-videoBudget').options[0].textContent=p.relay?'Общий лимит · '+cap:'Авто'+(f.videoBudget==='auto'?' · '+cap:'');
 if(p.relay)$('#frVideo-videoBudget').value='auto';
 $('#frQualityHint').textContent=p.relay?(p.live?'При раздаче через зрителей сохраняются битрейт и общий лимит.':'Общий лимит задан в настройках раздачи через зрителей.'):
  locked.auto?(!p.rtp?'Для автокачества выберите обычный WebRTC до начала показа.':'Для автокачества выберите 1080p или 720p при 60 FPS.'):
  f.auto?(f.steady?'Если связь ухудшится, снизим разрешение и битрейт для всех и позже восстановим качество.':'Разрешение и битрейт подстраиваются под соединение каждого зрителя.'):
  f.steady?'Битрейт задан для одного потока. При большем числе зрителей потребуется больше отдачи.':'Битрейт ограничивает видео для одного зрителя. Общая отдача делится между активными зрителями.';
 $('#frVideoHint').textContent=p.live?(p.codec?'Сейчас · '+p.codec+'. ':'')+'Кодек, режим передачи и задержку можно сменить перед следующим показом.':
  !p.supported?'Доступен обычный режим WebRTC.':f.steady?'При несовместимости кодека возможен переход на H.264.':'Кодек согласует WebRTC.';
 const error=message||plan.problem;
 const note=$('#frVideoFeedback');note.hidden=!error&&!e.busy;
 note.classList.toggle('problem',!!error);
 note.textContent=e.busy?'Применяем настройки…':error;
 const submit=$('#submit',dialog);
 submit.textContent=e.busy?'Применяем…':e.draft?'Применить':'Применить в эфире';
 submit.disabled=e.busy||!!plan.problem;
 for(const b of $$('[data-do="close"]',dialog))b.disabled=e.busy;
}
async function applyStreamQuality(){
 const e=qualityEditor;
 if(!e||e.busy||S.dialog!=='streamQuality')return;
 const d=e.draft,p=capture.state();
 if(e.initial.live&&(!p.active||p.since!==e.since)||d&&draft!==d){
  qualityEditor=null;dismiss();toast('Показ или выбор источника завершён.');return;
 }
 try{
  const plan=capture.qualityInfo(videoSelection(e));
  if(plan.problem){refreshQualityEditor();return;}
  e.busy=true;if(d)d.busy=true;refreshQualityEditor();
  if(!d||d.selected&&!d.edit)await capture.quality(plan.q);
  if(shareDisposed||qualityEditor!==e||S.dialog!=='streamQuality')return;
  if(d){
   d.plan=plan.q;d.quality=plan.q.videoMode;d.error='';
   d.busy=false;qualityEditor=null;showShare();
  }else{
   qualityEditor=null;dismiss();render();
  }
  toast((d?'Выбрано · ':'В эфире · ')+shareTargetText(plan));
 }catch(err){
  if(qualityEditor===e&&!shareDisposed){
   e.busy=false;refreshQualityEditor(err.message||'Не удалось применить качество.');
  }
 }finally{if(d)d.busy=false;}
}
function shareInput(t){
 if(t.matches?.('.volslide'))setVol(t.value);
 else if(t.id==='shareCaptureBorder')selectShareBorder(t.value);
 else if(t.id==='url')checkURL();
 else if(t.id==='shareQuality'&&draft){
  draft.quality=t.value;
  if(draft.plan)draft.plan={...draft.plan,videoMode:t.value};
 }
 else if(t.dataset?.video&&qualityEditor)changeQualityField(t);
 else return false;
 return true;
}
function shareAction(a,v,button){
 const id=+v;
 switch(a){
  case 'share':openShare(1,v);break;
  case 'site':openShare(2,v);break;
  case 'edit':openShare(1,'',true);break;
  case 'stop':confirmEnd();break;
  case 'endshare':finishShare();break;
  case 'shareScope':{
   const d=draft;
   if(!d?.originSid||d.originSid!==S.call?.sid||d.busy||d.bound||d.edit||watchedRoom||rooms[S.call.key]?.guest)break;
   if(v==='call'){
    d.callSid=d.originSid;d.room=S.call.key;
    d.people=S.call.others.filter(i=>voicePeer(i)?.phase==='active');showShare();
   }else if(v==='private'&&d.callSid){
    d.callSid=null;
    d.people=d.people.filter(i=>friends.includes(i));
    if(d.people.length)showShare();else recipients('friends');
   }
   break;
  }
  case 'recipients':recipients(v);break;
  case 'target':{
   if(!draft||draft.callSid||!canPresentTo(v))break;
   const ids=shareRecipients(v);
   if(!ids.length){toast('В этом канале нет друзей. Выберите получателей вручную.');break;}
   draft.room=v;draft.people=ids;showShare();break;
  }
  case 'selectedFriends':{
   if(!draft||draft.callSid||!S.selected.size)break;
   const ids=[...S.selected].filter(i=>friends.includes(i));
   if(!ids.length)break;
   const match=recent.find(k=>rooms[k]?.people?.length===ids.length&&ids.every(i=>rooms[k].people.includes(i)));
   // Selecting recipients never creates a group chat or grants access to
   // the history of an existing one. Extra guests get an individual offer.
   const origin=rooms[draft.room]?.kind!=='direct'&&rooms[draft.room]?draft.room:'';
   draft.room=origin||match||dm(ids[0]);draft.people=ids;showShare();break;
  }
  case 'backshare':showShare();break;
  case 'sourceTab':changeSource(id);break;
  case 'source':if(pickerJob?.items[id])pickSource(pickerJob.items[id]);break;
  case 'resetSource':changeSource();break;
  case 'refreshSources':loadSources();break;
  case 'connectPhone':
   if(draft?.source==='phone'&&!draft.busy&&!draft.selected&&!capture.openPhone())shareStatus('Не удалось открыть приём телефона. Проверьте текущее подключение.');
   break;
  case 'phoneMonitor':
   capture.phoneMonitor(!capture.state().phoneListening);
   if(draft?.source==='phone')showShare();
   break;
  case 'systemSource':if(draft?.source!=='phone')pickSource();break;
  case 'sounds':shareSound();break;
  case 'browserAudio':shareSound(true);break;
  case 'openSite':{
   const url=checkURL();
   if(!url){shareStatus('Введите адрес сайта вида https://example.org');break;}
   api.openSite(url.href);
   shareStatus(capture.state().desktop?'Вернитесь сюда, обновите список и выберите окно с нужным сайтом.':'Нажмите «Выбрать вкладку» и подтвердите нужный сайт.');
   break;
  }
  case 'start':startShare();break;
  case 'viewers':showViewers();break;
  case 'invite':invite();break;
  case 'inviteOne':inviteViewers([id]);break;
  case 'inviteSelected':inviteViewers([...S.selected]);break;
  case 'excludeShare':api.exclude(v);break;
  case 'withdrawShare':api.withdraw(v);break;
  case 'screenMenu':menu(button,screenSelector(true));break;
  case 'watchShare':selectScreen(v,button.dataset.session);break;
  case 'confirmWatch':
   if(S.dialog==='watchWhileSharing'){dismiss();selectScreen(v,button.dataset.session,true);}
   break;
  case 'myScreen':
   if(S.share?.room===S.room&&(!button.dataset.session||button.dataset.session===S.share.callSid)){
    if(shareState.grant)api.cancel();
    if(watchedRoom===S.room)api.leave();
   }
   break;
  case 'cancelWatch':api.cancel();break;
  case 'declineShare':api.decline(v);break;
  case 'leaveShare':
   if(watchedRoom){
    if(fullView?.video)releaseFull();
    if(S.pip===watchedRoom)S.pip=false;
    api.leave();
   }
   break;
  case 'pause':togglePause();break;
  case 'volume':setVol(S.vol?0:S.lastVol||100);break;
  case 'shareMute':capture.sound();render();break;
  case 'revealShare':capture.reveal();render();break;
  case 'previewRetry':document.getElementById('previewEngine')?.click();break;
  case 'quality':shareQualityMenu(button);break;
  case 'setquality':quickShareQuality(v);break;
  case 'hostQuality':editStreamQuality(true);break;
  case 'streamSettings':
   if(!draft&&stream()?.host!==SELF)shareQualityMenu($('.fr-player .pset')||button,true);
   else editStreamQuality();
   break;
  case 'applyVideo':applyStreamQuality();break;
  case 'shareEngine':watcher.toggleEngine();break;
  case 'shareStats':watcher.copy();break;
  case 'shareLatency':watcher.latency(v==='fast');break;
  case 'stopRelay':watcher.decline();break;
  case 'focus':toggleFull();break;
  case 'pip':navigate('live',S.room);break;
  case 'closepip':
   if(S.pip===watchedRoom)api.leave();
   S.pip=false;render();break;
  default:return false;
 }
 return true;
}

// The real video elements remain direct children of the shadow host for the
// entire session. Rebuilding a conversation only redistributes their slots.
let shareSuspended=false,shareResize,shareOverlay,shareLastState='',viewersMarkup='';
// Fit the very same media element and native swap chain to the source.
// Only the unused space outside the frame gets the stage's background.
function fitShareFrames(){
 for(const video of $$('.share-video')){
  const area=video.parentElement,stage=area.closest('.stage-media');
  const own=!!$('slot[name=fr-host]',video);
  const source=own?document.getElementById('video'):null;
  const dimensions=own?[source?.videoWidth,source?.videoHeight]:watcher.info()?.dimensions?.split('×');
  const ratio=Number(dimensions?.[0])/Number(dimensions?.[1]);
  if(!(ratio>0&&Number.isFinite(ratio)))continue;
  if(stage)stage.style.setProperty('--stage-ratio',String(ratio));
  const {width,height}=area.getBoundingClientRect();
  if(!width||!height)continue;
  video.style.setProperty('--video-w',Math.min(width,height*ratio)+'px');
  video.style.setProperty('--video-h',Math.min(height,width/ratio)+'px');
 }
}
function shareViewport(which){
 if(shareDisposed||shareSuspended||host.hidden||S.drawer||document.hidden||document.querySelector('dialog[open]'))return null;
 const node=document.getElementById(which==='watch'?'roomWatch':'video');
 const slot=node?.assignedSlot,area=slot?.parentElement;
 if(!area||dialog.open&&!dialog.contains(slot)||!popup.hidden)return null;
 const player=slot.closest('.fr-player'),mini=slot.closest('.fr-mini');
 if(player?.classList.contains('paused'))return null;
 const r=area.getBoundingClientRect();
 // Native child windows sit above CSS. Keep overlay chat controls clickable.
 let right=0;
 if(!S.focus&&innerWidth<=850&&player){
  const chat=$('.rail-chat')?.getBoundingClientRect();
  if(chat?.width&&chat.left<r.right&&chat.bottom>r.top&&chat.top<r.bottom){
   right=r.right-chat.left;
   if(r.width-right<8)return null;
  }
 }
 if(r.width<8||r.height<8||r.left<-.5||r.right>innerWidth+1)return null;
 let top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
 const banner=$('.call-waiting')?.getBoundingClientRect();
 if(banner&&banner.right>r.left&&banner.left<r.right)top=Math.max(top,banner.bottom+4);
 const picker=which==='preview'&&!player&&!mini;
 const start=picker?top:r.top,end=picker?bottom:r.bottom;
 for(let parent=area.parentElement;parent;parent=parent.parentElement){
  const overflow=getComputedStyle(parent).overflowY;
  if(overflow==='visible'||parent===player||parent===mini)continue;
  if(S.focus&&player)break;
  const bounds=parent.getBoundingClientRect();
  top=Math.max(top,bounds.top);bottom=Math.min(bottom,bounds.bottom);
 }
 if(bottom-top<8)return null;
 const bounds=[r.left,start,r.width,end-start,top-start,end-bottom];
 // The first seven values map the whole image. Each optional group of
 // five cuts a small rounded hole for just one interactive WebView control.
 const overlays=mini?$$('.close-pip,.watch-end,b,.return-pip svg',mini):
  player&&!player.classList.contains('fr-quiet')?$$('.onair,.views,.player-cluster',player):[];
 if(S.focus&&player&&!player.classList.contains('fr-quiet')){
  const endWatch=$('.watch-end');
  if(endWatch)overlays.push(endWatch);
 }
 const masks=[];
 for(const el of overlays){
  const box=el.getBoundingClientRect();
  const a=Math.max(0,box.left-r.left),b=Math.max(0,box.top-start);
  const w=Math.min(r.right,box.right)-r.left-a,h=Math.min(end,box.bottom)-start-b;
  if(w<1||h<1)continue;
  const radius=w<box.width-.5||h<box.height-.5?0:parseFloat(getComputedStyle(el).borderTopLeftRadius)||0;
  masks.push(a,b,w,h,radius);
 }
 if(right||masks.length)bounds.push(right,...masks);
 return bounds;
}
function previewLabel(){
 const label=$('.fr-preview-label');
 if(!label)return;
 const engine=document.getElementById('previewEngine');
 label.hidden=!engine||engine.hidden||engine.textContent==='…';
 if(label.hidden)return;
 label.textContent=engine.textContent;
 label.title=engine.title;
 label.disabled=engine.disabled;
}
function layoutShare(){
 if(shareDisposed||shareSuspended||shareLayoutId)return;
 shareLayoutId=requestAnimationFrame(()=>{
  shareLayoutId=0;
  if(shareDisposed||shareSuspended)return;
  fitShareFrames();
  window.FrameNativePreview?.layout();
  watcher.resize();
 });
}
function shareMotion(){
 if(!shareAttached||shareSuspended||shareDisposed)return;
 const player=$('.fr-player');if(!player)return;
 if(shareQuiet){shareQuiet=false;player.classList.remove('fr-quiet');layoutShare();}
 clearTimeout(shareIdleId);
 shareIdleId=setTimeout(()=>{
  const player=$('.fr-player');
  shareIdleId=0;
  if(!player||!popup.hidden||dialog.open||player.querySelector('.paused-overlay,.fr-request,input:active'))return;
  shareQuiet=true;player.classList.add('fr-quiet');layoutShare();
 },2200);
}
function shareChanged(){
 if(sharePending||shareDisposed||shareSuspended)return;
 sharePending=requestAnimationFrame(()=>{
  sharePending=0;
  if(shareDisposed||shareSuspended)return;
  const p=capture.state(),v=watcher.info();
  if(qualityEditor?.initial.live&&(!p.active||p.since!==qualityEditor.since)){
   qualityEditor=null;
   if(S.dialog==='streamQuality')dismiss();
  }
  if(draft?.selected&&!draft.busy&&(p.stage==='idle'||draft.edit&&!p.pending)){
   if(draft.edit&&!p.active){dismiss();render();return;}
   if(p.stage==='idle')capture.begin(draft.callSid);
   draft.selected=false;draft.sound=false;
   draft.error=p.error||'Источник закрыт. Повторите выбор.';showShare();
  }
  updateShareDialog();previewLabel();
  if(v){
   const quality=$('.fr-quality');
   if(quality)quality.textContent=[v.engine==='D3D11'?'D3D11':'',v.dimensions].filter(Boolean).join(' · ')||'Авто';
   const volume=v.muted?0:Math.round(v.volume*100);
   if(S.vol!==volume){S.vol=volume;if(volume)S.lastVol=volume;paintVolume();}
  }
  const next=shareSignature(p,v);
  if(next!==shareLastState){shareLastState=next;render();}
  else layoutShare();
 });
}
function shareSignature(p,v){
 return [p.active,p.paused,p.hidden,p.sound,p.quality,p.height,p.fps,p.viewers,v?.paused,v?.stopped].join('/');
}
function attachShare(){
 if(shareAttached||shareDisposed||shareSuspended)return;
 shareAttached=true;
 for(const [id,slot] of [['video','fr-host'],['roomWatch','fr-viewer']]){
  const node=document.getElementById(id),marker=document.createComment('FrameRoom '+id);
  node.before(marker);node.slot=slot;host.append(node);mediaNodes.push({node,marker});
 }
 capture.project({changed:shareChanged,phoneReady,phoneWindow,viewport:shareViewport,motion:shareMotion,tell:shareStatus,fullscreen:()=>{
  if(S.pip&&activeShow(stream(S.pip)))room(S.pip);
  if($('.fr-player')&&!dialog.open)toggleFull(true);
 }});
}
function renderShare(){
 if(shareDisposed||shareSuspended)return;
 if(S.dialog!=='streamQuality')qualityEditor=null;
 attachShare();
 for(const image of $$('.call-offer img[data-screen]'))screenPosterChanged(image.dataset.screen,image.dataset.session);
 const p=capture.state(),v=watcher.info();
 shareLastState=shareSignature(p,v);
 if(v){S.vol=v.muted?0:Math.round(v.volume*100);if(S.vol)S.lastVol=S.vol;}
 paintVolume();
 const video=document.getElementById('video');
 const slot=draft?.selected&&S.dialog==='share'?'fr-preview':'fr-host';
 if(video.slot!==slot)video.slot=slot;
 if(S.dialog==='viewers'&&$('#frViewers')){
  const value=viewerList();
  if(viewersMarkup!==value){const list=$('#frViewers');list.innerHTML=value;applyStyles(list);viewersMarkup=value;}
 }else viewersMarkup='';
 updateShareDialog();previewLabel();
 shareResize.disconnect();
 for(const node of $$('.share-video,.fr-preview,.fr-player,.fr-player .onair,.fr-player .views,.player-cluster,.watch-end,.fr-mini'))shareResize.observe(node);
 const player=$('.fr-player');
 if(!player){clearTimeout(shareIdleId);shareIdleId=0;shareQuiet=false;}
 else if(player.querySelector('.fr-request')&&shareQuiet)shareMotion();
 else if(!shareQuiet&&!shareIdleId)shareMotion();
 layoutShare();
}
function suspendShare(on){
 if(on&&fullView)releaseFull();
 shareSuspended=on;
 if(!on){renderShare();return;}
 if(qualityEditor&&S.dialog==='streamQuality')dismiss();
 else if(draft)cancelShareDialog();
 clearTimeout(shareIdleId);shareIdleId=0;shareResize.disconnect();
 if(!shareAttached)return;
 shareAttached=false;capture.project(null);
 for(const {node,marker} of mediaNodes.splice(0)){
  node.removeAttribute('slot');marker.replaceWith(node);
 }
}
function destroyShare(){
 shareDisposed=true;suspendShare(true);clearSources();
 shareOverlay.disconnect();cancelAnimationFrame(shareLayoutId);cancelAnimationFrame(sharePending);
}
shareResize=new ResizeObserver(layoutShare);
shareOverlay=new MutationObserver(()=>{
 layoutShare();
 if(shareAttached&&!dialog.open&&popup.hidden&&!host.hidden&&!shareQuiet&&!shareIdleId)shareMotion();
});
for(const el of [host,dialog,popup])shareOverlay.observe(el,{attributes:true,attributeFilter:['open','hidden']});
listen(dialog,'cancel',e=>{
 if(qualityEditor?.busy&&S.dialog==='streamQuality'){e.preventDefault();e.stopImmediatePropagation();}
},true);
listen(dialog,'click',e=>{if(e.target===dialog&&qualityEditor?.busy&&S.dialog==='streamQuality')e.stopPropagation();},true);
listen(root,'scroll',layoutShare,true);
listen(window,'resize',layoutShare);
listen(root,'pointermove',e=>{
 if(e.target.closest?.('.fr-player')&&(e.movementX||e.movementY||e.pointerType!=='mouse'))shareMotion();
});
for(const name of ['pointerdown','pointerup','pointercancel','keydown'])listen(root,name,e=>{
 if(e.target.closest?.('.fr-player'))shareMotion();
});
listen(root,'focusin',e=>{if(e.target.closest?.('.fr-player,.watch-end'))shareMotion();});
listen(root,'keydown',e=>{
 if(e.key==='Enter'&&e.target.id==='url'){e.preventDefault();$('[data-do=openSite]',dialog)?.click();}
});
