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
const qualities=['Авто','1080p · 60 FPS','1080p · 30 FPS','720p · 60 FPS','1440p · 60 FPS','1440p · 30 FPS','Вручную'];
// Keep the user's next-show defaults separate from the live encoder. The
// media panel validates every value again with the current device limits.
function videoDefault30(){
 const saved=api.preferences?.()?.videoDefaults;
 const mode=S.defaultQuality===6?'manual':shareModes[S.defaultQuality||1]||'balanced';
 if(saved?.videoMode===mode){
  try{return capture.qualityInfo(saved).q;}catch{}
 }
 return mode==='manual'?'balanced':mode;
}
const capture=window.FrameLumoShare,watcher=window.FrameLumoWatch;
let draft,pickerJob,ownShow,watchedRoom,shareAttached=false,shareDisposed=false;
const offersByRoom=new Map(),shareTimes=new Map(),mediaNodes=[];
let shareState={},sharePending=0,shareLayoutId=0,shareIdleId,shareQuiet=false;
function formatTime(start){
 const n=Math.max(0,Math.floor((Date.now()-start)/1000));
 return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].slice(n<3600?1:0).map(i=>String(i).padStart(2,'0')).join(':');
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
   S.share={room:key,callSid:s.voiceSid,byLink:!!p.byLink,host:SELF,start:p.since,source:ownShow?.source||p.kind,people:viewers,hideCards30:ownShow?.hideCards30,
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
 if(S.dialog==='streams30')refreshStreamPosters30();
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
function endWatchButton(){
 return `<button type="button" class="watch-end" ${act('leaveShare')}>${icon('EyeOff',19)}<span>Завершить просмотр</span></button>`;
}
function pickStream30(){
 const list=screenSelector(true);
 if(!list||meshCall()||directMesh30())return;
 present('streams30','Сменить показ',`<section class="stack" data-zone="S06">${list}
 <div class="note">Воспроизводится один показ. Разговор продолжится.</div></section>`,'','form-sheet streams30');
 refreshStreamPosters30();
}
function refreshStreamPosters30(){
 if(S.dialog!=='streams30')return;
 const choices=streamChoices();
 if(choices.length<2||meshCall()||directMesh30()){dismiss();return;}
 for(const img of $$('img.streamPoster30[data-screen]',dialog)){
  const item=choices.find(c=>c.id===img.dataset.screen&&c.session===img.dataset.session);
  const allowed=item&&!item.paused&&item.host!==SELF&&item.voiceSid&&item.voiceSid===S.call?.sid;
  const src=allowed&&api.screenPoster?.(item.id,item.session);
  if(typeof src==='string'&&src.startsWith('data:image/jpeg;base64,')){
   if(img.getAttribute('src')!==src)img.src=src;
   img.hidden=false;
  }else{img.hidden=true;img.removeAttribute('src');}
 }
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
  const available=!own&&!item.paused&&(!item.voiceSid||item.voiceSid===S.call?.sid);
  const poster=available&&compact&&item.voiceSid?`<img class="streamPoster30" hidden data-screen="${esc(item.id)}" data-session="${esc(item.session)}" alt="">`:
   available&&item.poster&&/^data:image\/(?:webp|png|jpeg);base64,/.test(item.poster)?`<img class="streamPoster30" alt="" src="${esc(item.poster)}">`:'';
  return `<button class="screen-choice${compact?' popup-row':''}" ${act(action,item.id||'')}
   data-session="${esc(item.session||item.callSid||'')}" aria-pressed="${active}" ${active?'disabled':''}>
   ${poster}${!poster||compact&&item.voiceSid?ava(item.host,compact?36:28):''}<span><b class="truncate">${label}</b><small>${state}</small></span>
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
 if(directMesh30()||meshCall())return toast('Просмотр недоступен в прямом Mesh. Выберите другой режим в настройках соединения.');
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
 const own=live.host===SELF;
 if(!own&&!live.joined){
  const waiting=shareState.grant===live.id;
  return `<div class="no-stream preflight">${ava(live.host,64)}<h2>${nameOf(live.host)} · ${esc(getSource(live.source).title)}</h2>
   <p>${waiting?'Подключаемся к показу…':live.paused?'Ведущий приостановил показ':live.invite?'Вас приглашают на показ':'Показ доступен для просмотра'}</p>
   <div class="start-tools">${waiting?`<button class="btn quiet" ${act('cancelWatch')}>Отменить запрос</button>`:
   `<button class="btn primary" ${act('watchShare',live.id)}>${icon('Play',17)}Смотреть</button>${live.invite?`<button class="btn quiet" ${act('declineShare',live.id)}>Отклонить</button>`:''}`}</div></div>`;
 }
 return mediaFrame(live)+(live.joined?mediaStrip(live):mediaCapture(live));
}
function miniPlayer(){
 const live=stream(S.pip);
 if(!live||live.host!==SELF&&!live.joined)return '';
 const hidden=live.paused||(live.host===SELF?live.hidden:watcher.info()?.stopped);
 if(!frMobile&&live.joined){
  const stopped=watcher.info()?.stopped;
  return `<section class="mini fr-mini viewerMini30" data-zone="S07">
   <button type="button" class="miniHead30" ${act('room',S.pip,'Вернуться к показу')}>${ava(live.host,32)}${mediaTitle(people[live.host].display||people[live.host].name,esc(getSource(live.source).title))}</button>
   <div class="miniScreen30">${hidden?'<div class="paused-overlay">'+(stopped?'Пауза у вас':'Пауза у ведущего')+'</div>':shareView(live)}
    <button type="button" class="return-pip" ${act('room',S.pip,'Вернуться к показу')}></button></div>
   <div class="viewControls glassTools player-controls">
    <div class="mediaIsland playGroup">${mediaKey('S07.pause','miniPause30',stopped?'play':'pause',stopped?'Продолжить у меня':'На паузу у меня','playLocal')}
    ${mediaKey('S07.mute','volume',S.vol?'sound':'soundOff',S.vol?'Выключить звук показа':'Включить звук показа','volbtn')}
    ${mediaKey('S07.volume','miniLevel30','fold','Громкость показа','tiny')}</div>
    <div class="mediaIsland displayGroup">${mediaKey('S07.stats','miniStats30','stats','Статистика просмотра')}
    ${mediaKey('S07.mini','room','restore','Вернуться к показу','',S.pip)}${mediaKey('S07.full','miniFull30','full','Во весь экран')}
    ${mediaKey('S11.end','leaveShare','leaveView','Завершить просмотр','endViewing watch-end')}</div>
   </div></section>`;
 }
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
const mobileModes30={height:[480,720,1080],fps:[15,30,60],rate:[2700,4300,6800,14000]};
function mobilePlan30(){
 const saved=api.preferences?.()?.mobileShare||{},q={height:720,fps:15,rate:2700};
 for(const [k,list] of Object.entries(mobileModes30))if(list.includes(saved[k]))q[k]=saved[k];
 return q;
}
function mobileRate30(q){return q.height+'p · '+q.fps+' FPS · '+(q.rate/1000).toLocaleString('ru-RU')+' Мбит/с';}
function mobileFields30(q){
 return '<div class="stack mobileFields30">'+Object.entries(mobileModes30).map(([k,values],i)=>
  '<label>'+['Разрешение','Частота кадров','Битрейт видео'][i]+'<select data-mobile-field="'+k+'">'+values.map(n=>'<option value="'+n+'" '+(q[k]===n?'selected':'')+'>'+[n+'p',n+' FPS',(n/1000).toLocaleString('ru-RU')+' Мбит/с'][i]+'</option>').join('')+'</select></label>').join('')+
  '<small>Целевое качество зависит от экрана, нагрузки и сети. При слабой связи оно снизится автоматически.</small></div>';
}
function bindMobileFields30(q){
 for(const field of $$('[data-mobile-field]',dialog))field.onchange=()=>{
  if(!mobileModes30[field.dataset.mobileField]?.includes(+field.value))return;
  q[field.dataset.mobileField]=+field.value;
  const caption=$('.phoneQuality61 summary small',dialog);
  if(caption)caption.textContent=mobileRate30(q);
 };
}
function openShare(type=1,id='',edit=false,fromPhone=false,chooseAudience=false){
 if(window.frameRoomAndroid){
  type=0;fromPhone=false;
 }
 if(draft||meshOnly||meshCall()||id!==''&&meshPerson(+id))return;
 if(!chooseAudience&&!fromPhone&&!edit&&id===''&&roomOpen()&&!canPresentTo(S.room))return;
 if(S.share&&!edit){room(S.share.room);return;}
 const key=chooseAudience?'':fromPhone?S.call?.key||'':edit?S.share?.room:id!==''?dm(+id):roomOpen()?S.room:'';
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
 const initialSound=!window.frameRoomAndroid&&!edit&&(takePhone?receiverSoundChoice30(!S.hideSound):!S.hideSound);
 const quality=window.frameRoomAndroid?'economy':edit?p.quality:videoDefault30();
 draft={room:key,callSid,originSid:callSid,people:selected,edit,byLink:!!(edit&&S.share.byLink),source:edit?(S.share.source==='phone'?'window':S.share.source):sources[type].id,
  quality:typeof quality==='string'?quality:quality.videoMode,plan:typeof quality==='object'?quality:null,sound:initialSound,initialSound,
  url:'',selected:false,busy:false,error:'',hideCards30:edit?S.share?.hideCards30:undefined};
 if(window.frameRoomAndroid)draft.mobilePlan=mobilePlan30();
 if(takePhone){pickSource();return true;}
 if(!selected.length&&!edit&&!callSid){recipients('friends');return;}
 showShare();
}
// Only the panel retains the phone's track and pairing information.
function phoneReady(picker){
 if(shareDisposed||shareSuspended||host.hidden||signal.aborted)return false;
 if(!picker)return openShare(3,'',false,true)===true;
 if(S.dialog!=='share'||draft?.source!=='phone'||draft.busy||draft.selected)return false;
 draft.sound=receiverSoundChoice30(draft.sound);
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
 const d=draft;
 present('share','Сайт в отдельном окне',`<div class="stack" data-zone="S03">
  <label for="url">Адрес HTTPS<input type="text" id="url" data-id="S03.url" inputmode="url" autocomplete="off"
   spellcheck="false" value="${esc(d.url)}" maxlength="2048" placeholder="Введите адрес сайта" aria-describedby="webNotice" autofocus></label>
  <p class="note warn" id="webNotice">В кадр могут попасть адрес, другие вкладки и данные форм. После открытия выберите ${capture.state().desktop?'окно браузера':'вкладку браузера'}.</p>
  <p class="note warn" role="status" id="shareWarning" hidden></p></div>`,
  `<button class="btn quiet" data-id="S03.back" ${act('sourceTab',1)}>Назад</button>
  <button class="btn primary" id="submit" data-id="S03.launch" ${act('openSite')} disabled>Открыть отдельно</button>`,
  'form-sheet siteEntry30');
 checkURL();updateShareDialog();renderShare();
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
 return `<div class="fr-border-line captureEdge"><label class="quality-choice">Жёлтая рамка
 <select id="shareCaptureBorder" data-id="S02.border" aria-describedby="frBorderNote" disabled><option value="auto">Авто</option>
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
function canChooseLink30(d){
 return !!d&&!d.edit&&!d.bound&&!d.selected&&!d.busy&&!d.originSid&&!d.callSid&&!d.byLink&&
  !S.share&&!S.call&&!meshOnly&&!meshRoom(d.room)&&rooms[d.room]?.kind==='direct'&&
  capture.state().stage==='idle'&&api.security?.snapshot()?.privateOnly===false&&api.canSelectLink?.()===true;
}
function reviewLimit30(d){
 const label=$('#reviewLimit30',dialog);
 const name=$('[data-id="Q01.set"] span',dialog);
 if(name)name.textContent=$('#shareQuality',dialog)?.selectedOptions[0]?.textContent||'Качество';
 if(!label)return;
 try{
  const plan=capture.qualityInfo(d.plan||d.quality);
  label.textContent='Предел · '+shareTargetText(plan);
  label.hidden=false;
 }catch{label.hidden=true;}
}
function showShare(){
 if(!draft)return;
 clearSources();
 const d=draft,r=rooms[d.room],src=getSource(d.source),desktop=src.type===0,web=src.type===2;
 const p=capture.state(),tab=web&&!p.desktop,mobile=src.id==='phone';
 const contacts=d.people.map(nameOf).join(', ');
 const title=d.byLink?'Все, у кого есть ссылка':d.callSid?(r?.kind==='voice'?roomLabel(d.room):'Текущий разговор'):r&&r.kind!=='direct'?roomLabel(d.room):contacts||'Выберите получателей';
 const fixed=d.edit||d.callSid||d.byLink;
 const linkNotice='Ссылку можно переслать. Чтобы отозвать доступ, завершите показ.';
 const linkChoice=canChooseLink30(d)?`<button class="secondary linkMode30" data-id="S09.invite" ${act('shareByLink')}>${icon('Link',18)}Отдельный показ по ссылке</button>`:'';
 const audienceChoice=d.originSid&&!d.bound&&!d.edit&&friends.length&&!watchedRoom&&!rooms[S.call?.key]?.guest;
 const detail=d.byLink?linkNotice:d.callSid?(contacts?contacts+' · ':'')+'Всем участникам, включая тех, кто войдёт позже':
  r&&r.kind!=='direct'?contacts||'Выберите друзей':d.people.length===1?'Только этот друг':'Только выбранные друзья';
 const changing=d.edit&&d.selected;
 const soundLabel=mobile?'Звук для зрителей':desktop?'Звук системы':tab?'Звук вкладки':web?'Звук браузера':'Звук окна';
 const tabRow=[['AppWindow','Окно',1],['Monitor','Весь экран',0],['Globe','Сайт',2]];
 if(p.phoneAvailable&&!(d.edit&&p.phoneSource))tabRow.push(['Smartphone','Телефон',3]);
 const android=!!window.frameRoomAndroid;
 const review=d.selected&&!android;
 const gallery=!d.selected&&!android&&!web&&!mobile;
 const preview=review?`<div class="fr-preview thumb" data-zone="S04"><slot name="fr-preview"></slot>
  <div class="fr-preview-caption frameBadge30"><span class="truncate">${esc(d.title||src.title)}</span> · <b class="fr-preview-mode"></b>
   ${mobile&&p.hasSound?ib('phoneMonitor',p.phoneListening?'Volume2':'VolumeX',p.phoneListening?'Выключить звук на ПК':'Включить звук на ПК'):''}</div></div>`:`<div class="fr-preview thumb" data-zone="S04"><slot name="fr-preview"></slot></div>
 <div class="fr-preview-caption">${icon(src.icon,18)}<span class="truncate">${esc(d.title||src.title)}</span>
 <b class="fr-preview-mode"></b>
 ${mobile&&p.hasSound?ib('phoneMonitor',p.phoneListening?'Volume2':'VolumeX',p.phoneListening?'Выключить звук на ПК':'Включить звук на ПК'):''}
 <button class="btn quiet" ${act('resetSource')}>${icon('ArrowRightLeft',15)}Другой источник</button></div>`;
 if(android&&!d.selected){
  const personal=!d.callSid&&d.people.length;
  present('share','Показать экран',`<div class="shareMobile" data-zone="S01">
   <label>Кто увидит<select id="mediaRecipients" data-id="S01.to" ${!audienceChoice&&fixed?'disabled':''}>
    ${d.callSid||audienceChoice?'<option value="call" '+(d.callSid?'selected':'')+'>Весь разговор</option>':''}
    ${!d.callSid?'<option value="current" selected>'+title+'</option>':''}
    ${!fixed||audienceChoice?'<option value="friends">Выбранные друзья</option>':''}
    ${!fixed&&!d.originSid?'<option value="channels">Канал группы</option>':''}
   </select></label><small>${d.byLink?linkNotice:d.callSid?'Включает гостей и тех, кто войдёт позже.':personal?detail:'Выберите получателей.'}</small>${linkChoice}
   ${!d.callSid&&d.originSid?'<small>Личный показ продолжится после выхода из разговора.</small>':''}
   ${!d.byLink&&d.callSid?'<small>В приватном режиме доступ по ссылке скрыт.</small>':''}
   <hr><label>Что показать<select data-id="M04.what" id="mobileSurface30" ${window.FrameAndroid?.capabilities?.displayApi>=34?'':'disabled'}>
    ${window.FrameAndroid?.capabilities?.displayApi>=34?'<option value="ask">Экран или приложение</option>':''}
    <option value="all" ${d.wholeScreen?'selected':''}>Весь экран</option></select></label>
   ${d.edit?'<p class="notice warn">Android завершит текущий захват перед выбором нового. Отмена после этого остановит показ. До подтверждения новый экран видите только вы.</p>':''}
   <small>Могут быть видны уведомления. Включите «Не беспокоить».</small>
   <label class="row gameSound30"><b>Звук игр и медиа</b><input type="checkbox" role="switch" class="switch" data-id="M04.sound" id="gameSound30" ${d.sound?'checked':''}></label>
   <small id="gameNotice30" ${d.sound?'':'hidden'}>Может быть слышен звук других приложений, даже если выбрано одно окно. Некоторые приложения запрещают захват. Микрофон настраивается отдельно.</small>
   <details class="phoneQuality61"><summary data-id="Q01.open" class="entry">${frIcon('tune',20)}${mediaTitle('Качество',mobileRate30(d.mobilePlan))}${frIcon('next',16)}</summary>
    ${mobileFields30(d.mobilePlan)}</details>
   <p class="notice warn" role="status" id="shareWarning" ${d.error?'':'hidden'}>${esc(d.error)}</p></div>`,
    actions('systemSource',frIcon('share',18)+(d.edit?'Заменить захват':'Продолжить'),false),'share-sheet');
  bindMobileFields30(d.mobilePlan);
  const choose=$('#mobileSurface30',dialog),media=$('#gameSound30',dialog);
  if(choose.options.length>1&&!d.surfaceSet)choose.value='ask';
  choose.onchange=()=>{d.surfaceSet=true;d.wholeScreen=choose.value==='all';};
  media.onchange=()=>{d.sound=media.checked;$('#gameNotice30',dialog).hidden=!d.sound;};
  updateShareDialog();renderShare();return;
 }
 if(web&&!d.selected&&!d.siteOpened)return siteSelection();
 const pick=mobile?phonePicker():`${web?'<button class="btn quiet" '+act('sourceTab',2)+'>Другой адрес сайта</button>':''}
 <div class="fr-picker-tools sourceTools">${tab?'':`<button class="btn secondary" data-id="S02.refresh" ${act('refreshSources')}>Обновить список</button>`}
 <span class="grow"></span><button class="btn secondary" data-id="S02.os" ${act('systemSource')}>${icon(src.icon,16)}
 ${tab?'Выбрать вкладку':window.FrameSources?.border?.state().local?'Системный выбор · возможна рамка':desktop?'Выбрать монитор':'Выбрать окно'}</button></div>
 ${shareBorderLine()}
 <div id="frSources" class="windowGrid source-grid scroll"></div>`;
 present('share',d.selected?d.edit?'Заменить источник':'Проверка передачи':d.edit?'Сменить источник':mobile?'Показать экран телефона':web?'Сайт в отдельном окне':'Показать экран',`
 ${audienceChoice?`<div class="seg recipient-tabs share-audience audModes" data-zone="S01" role="group" aria-label="Кто увидит экран">
  <button data-id="S01.roomQuick" ${act('shareScope','call')} class="${d.callSid?'on current':''}" aria-pressed="${!!d.callSid}">${icon('Headphones',17)}Весь разговор</button>
  <button data-id="S01.friendsQuick" ${act('shareScope','private')} class="${d.callSid?'':'on current'}" aria-pressed="${!d.callSid}">${icon('UsersRound',17)}Только друзьям</button>
 </div>`:''}
 ${review?`<button class="destination audCard reviewNotice30" ${act(fixed?'':'recipients',r?.g!=null?'channels':'friends')} ${fixed?'disabled':''}>
  ${icon('ShieldCheck',18)}<span class="friend-info"><b>Кому · ${title}</b>
  <small>${detail}</small><small>${d.sound?soundLabel+' включён':'Без звука источника'}</small></span>
  ${fixed?'':`<span class="change">Изменить ${icon('ChevronRight',16)}</span>`}</button>`:`<button class="destination audCard" ${act(fixed?'':'recipients',r?.g!=null?'channels':'friends')} ${fixed?'disabled':''}>
 ${d.byLink?icon('Link',20):r?.g!=null?groupMark(r.g,38):`<span class="avatar-stack">${d.people.slice(0,3).map(i=>ava(i,36)).join('')}</span>`}
 <span class="friend-info"><b class="truncate">${title}</b><small>${detail}</small></span>${fixed?'':`<span class="change">Изменить ${icon('ChevronRight',16)}</span>`}</button>`}
 ${linkChoice}
 ${!d.callSid&&d.originSid?'<p class="notice">Личный показ продолжится после выхода из разговора.</p>':''}
 ${android||d.selected?'':`<div class="source-tabs sourceTabs" data-zone="S02">${tabRow.map(([ic,l,t])=>`<button ${act('sourceTab',t)} data-id="${['S02.screen','S02.windows','S03.site','S05.mobile'][t]}" class="${t===src.type?'on active':''}" aria-current="${t===src.type}">${icon(ic,18)}${l}</button>`).join('')}</div>`}
 ${d.selected?preview+(android?'':shareBorderLine()):pick}
 ${mobile&&d.selected?`<p class="notice warn">${icon('Info',16)}${p.hasSound?'':'Телефон не передаёт звук. '}В кадр могут попасть уведомления. Включите «Не беспокоить» на телефоне.</p>`:''}
 ${d.callSid&&watchedRoom?`<p class="notice warn">${icon('Info',16)}Вы смотрите другой показ. Его видео или звук могут попасть в вашу трансляцию.</p>`:''}
 ${android?`<p class="notice">${icon('Info',17)}После разрешения Android нажмите «Начать показ» и откройте нужное приложение. Окно FrameRoom защищено и может выглядеть чёрным. ${d.sound?'Звук игр и медиа включён. Возможен звук других приложений.':'Звук приложений выключен.'} При переходе в другое приложение камера выключится.</p>`:desktop?`<p class="notice warn">${icon('TriangleAlert',18)}Зрители увидят другие окна и уведомления на этом мониторе.</p>${typeof nativeCaptureControl30==='function'?nativeCaptureControl30(d):''}`:''}
 ${web&&!tab&&d.selected?`<p class="notice warn">${icon('Info',17)}Видно всё окно браузера, включая смену вкладок.</p>`:''}
 ${android?'':`<div class="share-prefs sourceBottom"><div class="fr-quality-group"><label class="quality-choice">Качество <select id="shareQuality" data-id="Q01.quick" aria-label="Качество показа">
 ${shareModes.slice(1).map((m,i)=>`<option value="${m}" ${m===d.quality?'selected':''}>${qualities[i+1]}</option>`).join('')}
 <option value="manual" ${d.quality==='manual'?'selected':''}>Вручную${d.quality==='manual'?' · '+(d.plan?.height||p.height)+'p · '+(d.plan?.fps||p.fps)+' FPS':''}</option></select></label>
 ${ib('streamSettings','Settings','Настройки трансляции','','fr-gear',19)}</div>
 ${compactRadio(d.sound?'Volume2':'VolumeX',soundLabel,'',d.sound,'sounds')}${d.selected&&!mobile&&!d.edit?`<button class="secondary" data-id="Q05.open" ${act('mediaMixer')}>${frIcon('tune',18)}Звук для зрителей</button>`:''}</div>`}
 ${review?'<small id="reviewLimit30" hidden></small>':''}
 ${d.sound&&!tab&&!mobile?`<p class="notice warn">${icon('Info',16)}${desktop?'Проверьте, что в системный звук не попадают приватные разговоры.':'Звук приложения включает другие его окна, вкладки и звонки.'}</p>`:''}
 ${d.selected&&p.browser&&p.browser.state==='off'?`<button class="btn quiet fr-browser-audio" ${act('browserAudio')}>${icon('Volume2',16)}Подключить звук всех вкладок браузера</button>`:''}
 <p class="notice warn" role="status" id="shareWarning" ${d.error?'':'hidden'}>${esc(d.error)}</p>`,
 review?`<div class="reviewWaiting30" role="status" hidden><progress aria-label="Получение видео"></progress><span>Ждём первого кадра…</span></div>
 <button class="btn cancelbtn" ${act('resetSource')}><span class="reviewBack30">${frIcon('back',18)}К источникам</span><span class="reviewCancel30">Отменить</span></button>
 <button class="btn primary" id="submit" ${act('start')} disabled><span class="reviewAction30">${icon(changing?'Check':'ScreenShare',19)}${changing?'Заменить источник':'Начать показ'}</span></button>`:
 actions(d.selected||android||mobile?'start':'inspectSource',icon(d.edit?'Check':web?'Globe':'ScreenShare',19)+(changing?'Заменить источник':!d.selected&&!android&&!mobile?'Предпросмотр':'Начать показ'),true,'close','primary',
 `<div class="private">${icon('ShieldCheck',17)}${d.edit?'Эфир на паузе':android?'Android':mobile?'Только телефон':desktop?'Весь монитор':tab?'Только вкладка' :'Только окно'}</div>`),'share-sheet'+(review?' reviewStage30':gallery?' sourceStage30':!android&&web?' siteStage30':''));
 if(review){
  // Changing the audience is still possible from the visible recipient card.
  // The same controls keep their state and validation while the panel is folded.
  const body=$('.sheet-content',dialog),card=$('.reviewNotice30',body);
  const options=document.createElement('details');
  options.className='reviewOptions30';
  options.innerHTML='<summary aria-label="Дополнительные параметры показа" title="Дополнительные параметры показа">'+frIcon('more',18)+'</summary>';
  const image=$('.fr-preview',body);
  if(image)body.prepend(image);
  const prefs=$('.sourceBottom',body),mixer=prefs?.querySelector('[data-do="mediaMixer"]');
  if(card&&prefs){
   const line=document.createElement('div');line.className='reviewTools30';
   card.after(line);if(mixer)line.append(mixer);
   const quality=$('.fr-gear',prefs);
   if(quality){
    quality.className='secondary';quality.dataset.id='Q01.set';
    quality.innerHTML=frIcon('stats',18)+'<span></span>';line.append(quality);
   }
   const sound=$('[data-do=sounds]',prefs);
   if(sound&&(mobile||d.sound||d.edit))line.append(sound);
   line.append(options);
   for(const control of body.querySelectorAll('.share-audience,.linkMode30,.sourceBottom'))options.append(control);
  }
  reviewLimit30(d);
 }
 if(!android&&!d.selected&&!tab&&!mobile)loadSources();
 if($('#shareCaptureBorder',dialog))window.FrameSources.border.check().then(updateShareDialog);
 updateShareDialog();renderShare();
}
function updateShareDialog(){
 if(!draft||S.dialog!=='share')return;
 const p=capture.state(),d=draft,block=d.busy||p.busy;
 paintShareBorder(block);
 const submit=$('#submit',dialog);
 if(submit.dataset.do==='openSite'){
  submit.disabled=block||!checkURL();
  $('[data-id="S03.back"]',dialog).disabled=block;
  return;
 }
 if(submit.dataset.do==='systemSource'){
  submit.dataset.id='S01.next';
  for(const field of $$('.shareMobile [data-mobile-field],#gameSound30',dialog))field.disabled=block;
  const surface=$('#mobileSurface30',dialog);
  if(surface)surface.disabled=block||!(window.FrameAndroid?.capabilities?.displayApi>=34);
  submit.disabled=block||!d.byLink&&!d.callSid&&!d.people.length;
  const recipients=$('#mediaRecipients',dialog);
  if(recipients&&recipients.options.length>1)recipients.disabled=block;
  return;
 }
 const inspect=submit.dataset.do==='inspectSource';
 submit.disabled=block||(inspect?!pickerJob?.items[pickerJob?.selected]:!d.selected||!p.ready)||(!d.byLink&&!d.edit&&!d.callSid&&!d.people.length);
 submit.dataset.id=inspect?'S02.inspect':'S04.begin';
 for(const b of $$('.reviewStage30 [data-do=resetSource],.source-tabs button,.share-audience button,.fr-picker-tools button,.fr-preview-caption button,.reviewTools30 button,.share-prefs button,.share-prefs select,.source-card,.fr-browser-audio',dialog))b.disabled=block;
 if(d.source==='phone'&&d.selected&&!p.hasSound){
  const sound=$('[data-do=sounds]',dialog);
  sound.disabled=true;sound.setAttribute('aria-checked','false');d.sound=false;
 }
 const status=$('.fr-preview-mode',dialog);
 if(status){
  const engine=document.getElementById('previewEngine');
  if(dialog.classList.contains('reviewStage30')){
   const waiting=$('.reviewWaiting30',dialog);
   waiting.hidden=p.ready||!!d.error;
   submit.hidden=!waiting.hidden;
   status.textContent='Видите только вы';
  }else status.textContent=!p.ready?'Ждём кадр…':engine?.textContent==='D3D11'&&!engine.hidden?'D3D11':'Только у вас';
 }
}
function checkURL(){
 const input=$('#url',dialog);if(!input||!draft)return null;
 draft.url=input.value.trim();
 let url=null;
 try{
  const address=new URL(/^[a-z][a-z0-9+.-]*:/i.test(draft.url)?draft.url:'https://'+draft.url);
  const local=/^(localhost\.?|127\.|0\.|\[::1\]$)/i.test(address.hostname);
  if(draft.url&&!local&&!address.username&&!address.password&&address.protocol==='https:'&&address.href.length<=4096)url=address;
 }catch{}
 $('[data-do=openSite]',dialog).disabled=!url||draft.busy||capture.state().busy;
 input.setAttribute('aria-invalid',String(!!draft.url&&!url));
 return url;
}
function recipients(tab='channels'){
 const d=draft;
 if(!d||d.edit||d.callSid||d.byLink||d.busy)return;
 const linked=canChooseLink30(d);
 if(tab==='link'&&!linked)return;
 const entering=!['channels','tofriends','linkAudience30','allFriends30'].includes(S.dialog);
 if(entering)S.selected=new Set(d.people);
 const eligible=friends.filter(i=>!meshPerson(i));
 const choices=[['friends','Только друзьям'],['all','Все мои друзья']];
 if(groups.some(g=>!g.retired&&g.channels.some(k=>canPresentTo(k))))choices.push(['channels','Каналы групп']);
 if(linked)choices.push(['link','Ссылка']);
 if(!choices.some(([id])=>id===tab))tab='friends';
 clearSources();
 const mode=({channels:'channels',friends:'tofriends',all:'allFriends30',link:'linkAudience30'})[tab];
 const tabs=`<div class="wrap audienceTabs30" role="group" aria-label="Кто увидит показ">${choices.map(([id,label],idx)=>`<button type="button" class="${tab===id?'sel':'secondary'}" data-id="S01.access.${idx}" ${act('recipients',id)} aria-pressed="${tab===id}">${label}</button>`).join('')}</div>`;
 const channel=tab==='channels',personal=tab==='friends',link=tab==='link';
 const caption=link?'Любой получатель может открыть и переслать ссылку. Для отзыва остановите показ. Распределение недоступно.':
  personal?'Личное приглашение · выберите друзей':channel?'Участники выбранного канала смогут смотреть без входа в голос.':
  'Всем доступным друзьям будут отправлены личные приглашения. Показ продолжится после выхода из разговора.';
 const hint=link?'Доступ разрешённым зрителям предоставляется автоматически.':
   'Доступ разрешённым зрителям предоставляется автоматически.'+(api.security?.snapshot()?.privateOnly===false?'':' Приватный режим скрывает вариант «Ссылка».');
 const people=personal||channel?((channel||eligible.length>6?queryField(channel?'Найти группу или канал':'Найти друга'):'')+
    `<div class="picker-list scroll" id="results">${personal?pickList('','tofriends'):channelResults('','target')}</div>`):'';
 const back=d.people.length?'backshare':'close';
 const submit=link?'chooseLink30':personal?'selectedFriends':'allFriends30';
 const foot=`<button class="btn quiet" data-id="S01.cancel" ${act(back)}>Отмена</button>`+(channel?'':`<button class="btn primary" id="submit" data-id="S01.next" ${act(submit)} ${!eligible.length&&!link?'disabled':''}>${frIcon('next',18)}${d.selected?'К предпросмотру':'Выбрать источник'}</button>`);
 present(mode,'Кто увидит показ?',`<section data-zone="S01" class="stack${link?' linkAudience61':''}">${tabs}<div class="note ${personal?'':'warn'}">${caption}</div>${people}<small class="sub">${hint}</small></section>`,foot,'picker detail30 audience30');
 if(personal)selectionCount();
 if(tab==='all'){
  // Freeze the set displayed on this screen. A new friendship cannot
  // silently extend a pending grant.
  const confirm=$('#submit',dialog);
  confirm.onclick=e=>{
   e.stopPropagation();
   if(S.dialog!=='allFriends30'||draft!==d||d.busy||!eligible.length)return;
   S.selected=new Set(eligible.filter(i=>friends.includes(i)&&!meshPerson(i)));
   if(S.selected.size!==eligible.length){recipients('all');return;}
   shareAction('selectedFriends','',confirm);
  };
 }
 renderShare();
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
 const j=pickerJob={abort:new AbortController(),urls:[],items:[],queue:[],selected:null};
 updateShareDialog();
 const get=(key,value,ms)=>fetch('./video-'+key,{method:'POST',headers:{'X-Frame-Video':value},
  cache:'no-store',redirect:'error',signal:AbortSignal.any([j.abort.signal,AbortSignal.timeout(ms)])});
 const notice=(msg,warn=false)=>{list.innerHTML=`<p role="status" class="${warn?'note warn emptySource30':'hint'}">${esc(msg)}</p>`;};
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
  if(!j.items.length)return notice(draft.source==='browser'?'Откройте окно браузера и обновите список.':'Окон нет. Откройте окно и обновите список.',true);
  const src=getSource(draft.source);
  list.innerHTML=j.items.map((item,i)=>`<button class="source-card sourcePick" data-id="S02.source${i}" aria-pressed="false" ${act('source',i)} aria-label="${esc(item.title)}">
   <span class="shot picture"><span class="scene fr-shot">${icon(src.icon,26)}</span></span>
   <span class="shot-label pictureTitle">${icon(src.icon,16)}<b class="cut truncate" dir="auto">${esc(item.title)}</b><small>${+item.width}×${+item.height}</small></span></button>`).join('');
  j.observer=new IntersectionObserver(entries=>{
   for(const entry of entries)if(entry.isIntersecting&&!j.queue.includes(entry.target))j.queue.push(entry.target);
   drain();
  },{root:list});
  for(const card of list.children)j.observer.observe(card);
 }catch{if(j===pickerJob)notice('Список недоступен. Повторите попытку или откройте системное окно выбора.',true);}
}

function shareTarget(d){
 if(d.byLink){
  if(d.edit)return !!S.share?.byLink&&capture.state().byLink;
  if(!d.callSid&&!d.originSid&&!S.call&&api.security?.snapshot()?.privateOnly===false&&api.chooseLinkShare?.(d.room))return true;
  shareStatus('Показ по ссылке недоступен. Закройте выбор и проверьте приватность.');return false;
 }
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
  const q=d.mobilePlan;
  if(q){
   d.quality='manual';
   d.plan={videoMode:'manual',height:q.height,fps:q.fps,videoRate:String(q.rate),videoBudget:'auto',
    auto:true,fast:true,videoCodec:'auto',priority60:false,steady:false};
  }
  const picked=await capture.pick(mode,item,d.sound,d.plan||d.quality,q&&{height:q.height,fps:q.fps,wholeScreen:!!d.wholeScreen});
  if(d!==draft)return;
  d.selected=picked;d.title=item?.title||'';d.nativeId=picked&&item?.id||'';
  if(!picked){
   if(d.edit&&window.FrameAndroid&&!capture.state().active){
    draft=null;dismiss();render();toast('Новый источник не выбран. Показ завершён.');return;
   }
   d.error||='Выбор отменён. Повторите выбор источника.';return;
  }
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
   if(!d.byLink&&!d.edit&&!d.callSid&&!d.people.length)recipients('friends');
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
  if(d.edit&&window.FrameAndroid&&!capture.state().active){
   draft=null;dismiss();render();toast('Захват завершён. Начните новый показ.');return;
  }
  d.error='';d.title='';d.nativeId='';d.selected=false;d.sound=d.initialSound;
  if(type!==undefined){d.source=sources[type]?.id||'window';d.siteOpened=false;}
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
  ownShow={room:d.room,source:d.source,hideCards30:d.source==='monitor'?d.hideCards30:undefined};
  const started=d.byLink&&!d.edit?await capture.publishLink(d.room,d.plan||d.quality,d.sound):
   await capture.publish(d.room,d.plan||d.quality,d.sound,d.callSid);
  if(d!==draft)return;
  if(!started)throw Error(capture.state().error||'Не удалось начать показ. Проверьте источник и получателей.');
  draft=null;clearSources();dismiss();S.info=false;room(d.room);
  if(d.byLink&&!d.edit)showViewers(S.share?.start);
  else toast(d.edit?'Источник изменён':'Показ начат');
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
 if(['viewers','viewerConfirm','invite'].includes(S.dialog)){
  capture.protect(false);const video=document.getElementById('video');
  if(video?.slot==='fr-control')video.slot='fr-host';
 }
 layoutShare();
}
function finishShare(){
 if(!capture.state().active)return;
 const keepView=!!watchedRoom&&stream(watchedRoom)?.joined;
 capture.stop();S.share=null;
 if(!keepView){if(fullView?.video)releaseFull();S.pip=false;}
 dismiss();render({bottom:true});toast('Показ завершён');
}
function invite(){
 if(!S.share||S.share.callSid||S.share.byLink)return;
 if(capture.state().kind==='monitor')capture.protect(true);
 S.selected.clear();
 const direct=friends.filter(i=>!meshPerson(i)&&!audience().includes(i)&&i!==stream()?.host);
 const one=direct.map(i=>`<button class="listline" type="button" data-id="S09.send" ${act('inviteOne',i,'Пригласить на показ · '+nameOf(i))}>
  ${icon('UserRoundPlus',19)}<span class="friend-info"><b>${displayName(i)}</b><small>${people[i].status||'@'+esc(people[i].tag)}</small></span>${frIcon('next',17)}</button>`).join('');
 present('invite','Личное приглашение',`<div data-zone="S09" class="stack newConversation30">
  <div class="note">Показ без доступа к переписке.</div>
  <div id="results" class="picker-list">${one||empty('Пригласить пока некого','Здесь появятся друзья, которые ещё не смотрят показ.')}</div>
 </div>`,'','picker inviteSheet30');
 if(!direct.length)return;
 const toggle=document.createElement('button');
 toggle.type='button';toggle.className='ico tiny';toggle.title='Поиск и выбор нескольких друзей';
 toggle.setAttribute('aria-label',toggle.title);toggle.innerHTML=frIcon('search',18);
 toggle.className='secondary inviteMulti30';
 toggle.innerHTML=frIcon('search',18)+'Поиск и выбор нескольких друзей';
 $('#results',dialog).append(toggle);
 toggle.onclick=()=>{
  if(S.dialog!=='invite'||!S.share||S.share.callSid||S.share.byLink)return;
  present('invite','Выберите друзей',`${queryField('Имя друга')}<div class="picker-list scroll" id="results">${pickList('','invite')}</div>`,
   actions('inviteSelected','Пригласить',true,'invite'),'picker','invite');
 };
}
function inviteViewers(ids){
 if(!S.share||S.share.callSid||S.share.byLink)return;
 const accepted=ids.filter(id=>friends.includes(id)&&!audience(S.share.room).includes(id));
 if(!accepted.length){toast('Выберите друзей, которые ещё не смотрят показ.');return;}
 for(const id of accepted)api.invite(people[id].uid);
 dismiss();render();toast('Приглашение для '+accepted.map(i=>people[i].name).join(', '));
}
let viewerSession=null;
function viewerSessionValid(){
 const s=capture.state();
 return s.active&&viewerSession!=null&&s.since===viewerSession&&S.share?.start===viewerSession;
}
function viewerAction(id,action){
 if(!viewerSessionValid()||S.share.byLink)return null;
 const s=api.state(),f=(s.voiceSid?s.callViewers:s.people).find(row=>row.id===id);
 if(!f||f.excluded)return null;
 return (action==='withdraw'?f.invited&&!f.admitted&&!f.watching:f.admitted||f.watching)?f:null;
}
function confirmViewer(id){
 const who=viewerAction(id,'exclude');
 if(S.dialog!=='viewers'||!who)return;
 present('viewerConfirm','Отключить зрителя?',`<p class="hint" data-zone="S08">${nameOf(personIndex(who))} не сможет вернуться до конца этого показа. В голосовом разговоре ничего не изменится.</p>`,
  `<button class="btn secondary" data-id="S08.cancel" ${act('cancelViewer')}>Отмена</button>
   <button class="btn red halt" data-id="S08.confirm" ${act('confirmViewer',id)}>Отключить</button>`,'form-sheet');
}
function viewerList(){
 const s=api.state();
 if(!viewerSessionValid())return `<p class="hint">${countName(shareCount(),['зритель','зрителя','зрителей'])}. Имена зрителей доступны только ведущему.</p>`;
 if(S.share.byLink)return `<div class="stack" data-zone="S09">
  <p class="note warn">Любой получатель ссылки может смотреть эфир и переслать ссылку. Для отзыва доступа остановите показ.</p></div>`;
 const rows=(s.voiceSid?s.callViewers:s.people).filter(f=>f.watching||f.admitted||f.invited);
 rows.sort((a,b)=>Number(!!(b.admitted||b.watching))-Number(!!(a.admitted||a.watching)));
 return rows.map(f=>{
  const id=personIndex(f);
  const state=f.watching?'Смотрит эфир':f.admitted?'Подключается':'Приглашение отправлено';
  return `<div class="listline fr-viewer${f.admitted||f.watching?'':' pending30'}">${ava(id,32)}<span class="friend-info"><b>${nameOf(id)}</b><small>${state}</small></span>
   ${f.admitted||f.watching?`<button class="btn quiet" data-id="S08.remove" ${act('excludeShare',f.id)}>Отключить</button>`:
    `<button class="btn quiet" data-id="S08.recall" ${act('withdrawShare',f.id)}>Отозвать</button>`}</div>`;
 }).join('')||'<p class="hint">Пока никто не подключился.</p>';
}
function hostActions30(){
 const s=S.share;
 return `<section class="stack" data-zone="S08">
 <div class="hostPreview30"><button type="button" class="ico previewPause30" data-id="S08.pause" ${act('mediaPauseOwn','',s.paused?'Продолжить показ':'Пауза для всех')}>${frIcon(s.paused?'play':'pause',18)}</button>${s.hidden?'<span>Предпросмотр скрыт только у вас</span>':`<slot name="fr-control"></slot><span class="frameBadge30">${esc(getSource(s.source).title)} · ${s.paused?'пауза':'в эфире'}</span>`}</div>
 <div class="wrap hostCommands30">
 <button class="secondary" ${act('revealShare')}>${s.hidden?'Показать у себя':'Скрыть у себя'}</button>
 <button class="secondary" ${act('edit')}>Сменить источник</button>
 <button class="secondary" ${act('hostQuality')}>Качество</button>
 ${!frMobile&&document.getElementById('stats')&&document.getElementById('details')?
 `<button class="secondary" data-id="Q04.open" ${act('hostStats30')}>Статистика</button>`:''}</div>
 <b>Доступ · ${s.byLink?'Ссылка · '+countName(s.count||0,['зритель','зрителя','зрителей']):s.callSid?'Разговор':'Только друзьям'}</b></section>`;
}
function showViewers(start=''){
 if(S.share&&capture.state().kind==='monitor')capture.protect(true);
 viewerSession=S.share&&(start?String(S.share.start)===String(start):S.share.room===S.room)?S.share.start:null;
 const own=viewerSessionValid();
 const controls=own?(S.share.byLink?`<button class="secondary" data-id="S09.copy" ${act('copyShareLink')}>${icon('Copy',18)}Копировать ссылку</button>`:
  !S.share.callSid?`<button class="secondary" data-id="S08.add" ${act('invite')}>${frIcon('add',18)}Пригласить зрителя</button>`:''):'';
 present('viewers',own?'Ваш показ · '+esc(getSource(S.share.source).title):'Зрители',`<div class="stack">${own?hostActions30():''}
  <div id="frViewers" class="picker-list scroll">${viewerList()}</div>${controls}</div>`,
  own?`<button class="btn red" data-id="S08.stop" ${act('stop')}>${frIcon('stop',18)}Остановить показ</button>`:'','picker hostPanel30');
 if(own){renderShare();placeInvite30();}
}
function placeInvite30(){
 const list=$('#frViewers',dialog),invite=$('[data-id="S08.add"]',dialog);
 if(!list||!invite)return;
 const pending=$('.pending30',list);
 if(pending)pending.before(invite);else list.after(invite);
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
 if(!button)return;
 const label=S.vol?'Выключить звук эфира':'Включить звук эфира';
 button.innerHTML=frIcon(S.vol?'sound':'soundOff',16);
 button.dataset.tip=label;button.setAttribute('aria-label',label);
 if(slider){slider.style.setProperty('--fraction',S.vol+'%');slider.value=S.vol;}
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
function shareQualityMenu(button,playerSettings=false,key=S.room){
 const p=capture.state(),live=stream(key);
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
    option('shareStats','Скопировать статистику','Copy')+option(key===S.pip?'miniPreferences30':'streamSettings','Настройки плеера','Settings'));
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
function videoForm(defaults=false){
 const profile='<label class="videoProfile30">Профиль<select id="frVideoPreset"><option value="auto" disabled>Авто</option>'+shareModes.slice(1).map((m,i)=>'<option value="'+m+'">'+['Игры','Видео','Экономный','Игры 2K','Фильмы 2K'][i]+'</option>').join('')+'<option value="manual">Вручную</option></select></label>';
 return '<div class="fr-video-editor qualityForm" data-zone="Q02">'+
  '<div class="fr-video-goal qualityTarget">'+icon('MonitorPlay',21)+'<span><small id="frPlanLabel"></small><b id="frVideoSummary"></b></span>'+profile+'</div>'+
  '<div class="fr-video-grid qualityGrid">'+
   videoSelect('height','Разрешение',[[720,'1280 × 720'],[1080,'1920 × 1080'],[1440,'2560 × 1440']])+
   videoSelect('fps','Частота кадров',[[30,'30 FPS'],[60,'60 FPS']])+
   videoSelect('videoRate','Битрейт видео',[['profile','По профилю'],...[2700,4300,6800,14000,22000].map(v=>[v,shareRate(v/1000)])])+
   videoSelect('videoBudget','Общая отдача',[['auto','Авто'],['off','Без лимита'],...[5,10,15,20,30,40,60,80,100].map(v=>[v,shareRate(v)])])+
  '</div><div class="fr-video-switches">'+videoToggle('auto','Автокачество')+videoToggle('priority60','Приоритет 60 FPS')+'</div>'+
  '<p class="fr-video-note" id="frQualityHint"></p><div class="fr-video-grid qualityGrid bottomGrid" data-zone="Q03">'+
   videoSelect('steady','Режим передачи',[['yes','Стабильный битрейт'],['no','Обычный WebRTC']])+
   videoSelect('videoCodec','Видеокодек',[['auto','Авто'],['h264','H.264 / AVC'],['hevc','H.265 / HEVC'],['av1','AV1'],['vp9','VP9']])+
  '</div>'+videoToggle('fast','Минимальная задержка')+
  (defaults?relayEditor30():'')+'<p class="fr-video-note" id="frVideoHint"></p>'+'<p class="fr-video-feedback" role="status" id="frVideoFeedback" hidden></p></div>';
}
function relayEditor30(){
 const rows=[['relayCast','Распределённый показ · эксперимент','relayHostLimit','Отдача видео с моего ПК'],['relayHelp','Помогать с раздачей','relayUpload','Лимит отдачи при просмотре']];
 return rows.map(([id,text,budget,label])=>{
  const field=document.getElementById(id),limit=document.getElementById(budget);
  if(!field||!limit)return '';
   const rate=budget==='relayUpload'&&!!window.FrameRelaySettings?.setPercent;
   const control=`<select data-relay30="${budget}" ${limit.disabled?'disabled':''}>${Array.from(limit.options,o=>`<option value="${esc(o.value)}" ${o.selected?'selected':''}>${esc(o.textContent)}</option>`).join('')}</select>`;
   const percent=rate?`<div class="videoLimit30 percent30" ${field.checked?'':'hidden'}><div class="row"><label for="relayFraction30">Доля отдачи</label><label class="ceiling30">Лимит ${control}</label></div><span class="rateControl30"><input id="relayFraction30" type="range" min="0" max="100" step="1" value="${FrameRelaySettings.percent()}" data-id="Q03.percent" ${limit.disabled?'disabled':''}><output for="relayFraction30"></output></span></div>`:'';
  return `<label class="fr-video-toggle"><span>${text}</span><input type="checkbox" role="switch" data-relay30="${id}" ${field.checked?'checked':''} ${field.disabled?'disabled':''}></label>
   ${percent||`<label class="videoLimit30" ${field.checked?'':'hidden'}>${label}${control}</label>`}`;
 }).join('')+'<p class="fr-video-note">Раздача меняется сразу. При прямой связи ваш IP виден зрителям, включая гостей.</p>';
}
function qualitySettings30(initial){
 const e=qualityEditor;
 if(!e?.defaults||e.busy)return;
 presentSetting30('streamQuality','Качество показа',videoForm(true),'quality',
  '<button type="button" class="btn primary" id="submit" '+act('applyVideo')+'>Сохранить профиль</button>');
 for(const range of $$('.rateControl30 input',dialog)){
  const host=document.getElementById('relayUpload');
  range.oninput=()=>{
   const percent=Number(range.value),amount=Number(host.value)*percent/100;
   const label=percent+' % · '+amount.toLocaleString('ru-RU')+' Мбит/с';
   range.setAttribute('aria-valuetext',label);
   range.title=label;
   range.nextElementSibling.textContent=percent+' %';
   range.nextElementSibling.title=label;
   range.style.setProperty('--fraction',percent+'%');
  };
  range.onchange=()=>{
   if(e!==qualityEditor||e.busy||host.disabled)return;
   if(!FrameRelaySettings.setPercent(Number(range.value)))toast('Не удалось сохранить долю отдачи');
   range.value=FrameRelaySettings.percent();range.oninput();
  };
  range.oninput();
 }
 for(const item of $$('[data-relay30]',dialog))item.onchange=()=>{
  if(e!==qualityEditor||e.busy)return;
  const target=document.getElementById(item.dataset.relay30);
  if(!target)return;
  if(!target.disabled){
   if(item.type==='checkbox')target.click();
   else{
    target.value=item.value;target.dispatchEvent(new Event('change'));
   }
  }
  openQualityEditor30(capture.qualityInfo(videoSelection(e)),null,capture.state(),true);
 };
}
function editStreamQuality(own=false,defaults=false){
 const d=draft||null,p=capture.state();
 if(defaults&&window.frameRoomAndroid){
  const q=mobilePlan30();
  presentSetting30('videoLimits','Качество показа',mobileFields30(q)+'<button type="button" class="primary" data-save-mobile>Сохранить профиль</button>','quality');
  bindMobileFields30(q);
  $('[data-save-mobile]',dialog).onclick=async()=>{
   const saved=await api.savePreferences({...api.preferences(),mobileShare:{...q}});
   if(!signal.aborted)toast(saved?'Качество сохранено для следующих показов':'Не удалось сохранить качество');
  };
  return;
 }
 if(defaults&&p.active)defaults=false;
 if(!defaults&&!d&&!(p.active&&(own?S.share?.host===SELF:stream()?.host===SELF)))return;
 if(p.busy||d?.busy||qualityEditor)return;
 const initial=capture.qualityInfo(defaults?videoDefault30():d?.plan||(d?.quality!=='manual'?d?.quality:undefined));
 openQualityEditor30(initial,d,p,defaults);
}
function openQualityEditor30(initial,d,p,defaults){
 const fields={height:initial.height,fps:initial.fps,videoBudget:initial.q.videoBudget,
  videoRate:initial.relay&&initial.live?String(initial.goal):initial.q.videoMode==='manual'?initial.q.videoRate:'profile',
  auto:initial.automatic,priority60:!!initial.priority&&initial.encoded&&!initial.automatic,
  steady:initial.encoded,fast:initial.fast,videoCodec:initial.q.videoMode==='manual'?initial.q.videoCodec:'auto'};
 qualityEditor={draft:d,initial,fields,original:{...fields},since:p.since,busy:false,defaults};
 if(d)clearSources();
 if(defaults)qualitySettings30(initial);
 else present('streamQuality','Настройки трансляции',videoForm(),actions('applyVideo','Применить'),'fr-quality-sheet');
 const editor=qualityEditor,preset=$('#frVideoPreset',dialog);
 preset.onchange=()=>{
  if(editor!==qualityEditor||editor.busy||S.dialog!=='streamQuality')return;
  const mode=preset.value,state=capture.state();
  if(state.active!==p.active||state.since!==editor.since||d&&d!==draft)return;
  if(mode!=='manual'&&!shareModes.slice(1).includes(mode))return;
  const plan=mode==='manual'?{...initial.q,...editor.fields,videoMode:mode,auto:false}:
   {...initial.q,videoMode:mode,videoBudget:editor.fields.videoBudget};
  // Changing this control only previews the plan. Apply still checks the live
  // session and runs the same relay, budget and codec checks as manual edits.
  const next=capture.qualityInfo(plan);
  openQualityEditor30(next,d,state,defaults);
  $('#frVideoPreset',dialog).focus?.({preventScroll:true});
 };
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
  if(id==='priority60')t.closest('label').hidden=!!locked.priority60;
  if(t.type==='checkbox')t.checked=id==='priority60'&&f.auto&&f.steady?f.fps===60:f[id];
  else t.value=id==='steady'?(f.steady?'yes':'no'):String(f[id]);
  t.disabled=e.busy||!!locked[id];
 }
 const plan=capture.qualityInfo(videoSelection(e));
 $('#frPlanLabel').textContent=e.defaults?'Цель показа':(e.draft?'После подтверждения':'Цель в эфире')+(plan.encoded?' · один поток':' · на зрителя');
 const preset=$('#frVideoPreset',dialog);
 preset.value=plan.q.videoMode;preset.disabled=e.busy;
 $('#frVideoSummary').textContent=shareTargetText(plan);
 $('#frVideo-videoRate').options[0].textContent='По профилю · '+shareRate(plan.recommended/1000);
 if(plan.automatic)$('#frVideo-videoRate').value='profile';
 const cap=shareRate(plan.total);
 $('#frVideo-videoBudget').options[0].textContent=p.relay?'Общий лимит · '+cap:'Авто'+(f.videoBudget==='auto'?' · '+cap:'');
 if(p.relay)$('#frVideo-videoBudget').value='auto';
 $('#frQualityHint').textContent=p.relay?(p.live?'При раздаче через зрителей сохраняются битрейт и общий лимит.':'Общий лимит задан в настройках раздачи через зрителей.'):
  locked.auto?(!p.rtp?'Для автокачества выберите обычный WebRTC до начала показа.':'Для автокачества выберите 1080p или 720p при 60 FPS.'):
  f.auto?(f.steady?'При слабой связи временно снизим разрешение и битрейт для всех.':'Разрешение и битрейт подстраиваются под соединение каждого зрителя.'):
  f.steady?'Битрейт задан для одного потока. При большем числе зрителей потребуется больше отдачи.':'Битрейт указан на зрителя. Общая отдача делится между зрителями.';
 $('#frVideoHint').hidden=!!(e.defaults&&!p.live&&p.supported&&!f.steady);
 $('#frVideoHint').textContent=p.live?(p.codec?'Сейчас · '+p.codec+'. ':'')+'Кодек, режим передачи и задержку можно сменить перед следующим показом.':
  !p.supported?'Доступен обычный режим WebRTC.':f.steady?'При несовместимости кодека возможен переход на H.264.':'Кодек согласует WebRTC.';
 const error=message||plan.problem;
 const note=$('#frVideoFeedback');note.hidden=!error&&!e.busy;
 note.classList.toggle('problem',!!error);
 note.textContent=e.busy?'Применяем настройки…':error;
 const submit=$('#submit',dialog);
 submit.textContent=e.busy?'Применяем…':e.defaults?'Сохранить профиль':e.draft?'Применить':'Применить в эфире';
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
  if(e.defaults){
   const keys=['videoMode','videoBudget','height','fps','videoRate','videoCodec','auto','steady','priority60','fast'];
   const saved=Object.fromEntries(keys.map(k=>[k,plan.q[k]]));
   const num=saved.videoMode==='manual'?6:shareModes.indexOf(saved.videoMode);
   const ok=await api.savePreferences({...api.preferences(),defaultQuality:num,videoDefaults:saved});
   if(shareDisposed||qualityEditor!==e||S.dialog!=='streamQuality')return;
   if(!ok)throw Error('Не удалось сохранить профиль качества.');
   S.defaultQuality=num;qualityEditor=null;dismiss();toast('Сохранено · '+shareTargetText(plan));return;
  }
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
 else if(t.id==='mediaRecipients'&&draft&&t.isConnected&&!draft.busy&&!t.disabled){
  if(t.value==='call')shareAction('shareScope','call',t);
  if(t.value==='friends'){
   if(draft.callSid)shareAction('shareScope','private',t);
   if(draft&&!draft.callSid&&S.dialog==='share')recipients('friends');
  }
  if(t.value==='channels'&&!draft.callSid)recipients('channels');
 }
 else if(t.id==='shareCaptureBorder')selectShareBorder(t.value);
 else if(t.id==='url')checkURL();
 else if(t.id==='shareQuality'&&draft){
  if(t.value==='manual'){t.value=draft.quality;editStreamQuality();return true;}
  draft.quality=t.value;
  if(draft.plan)draft.plan={...draft.plan,videoMode:t.value};
  reviewLimit30(draft);
 }
 else if(t.dataset?.video&&qualityEditor)changeQualityField(t);
 else return false;
 return true;
}
function shareAction(a,v,button){
 const id=+v;
 switch(a){
  case 'mediaVideoSettings':editStreamQuality(true,true);break;
  case 'share':openShare(1,v);break;
  case 'site':openShare(2,v);break;
  case 'edit':
   if(S.dialog==='viewers'){const active=viewerSessionValid();dismiss();if(!active)break;}
   openShare(1,'',true);break;
  case 'stop':if(S.dialog==='viewers'&&!viewerSessionValid()){dismiss();break;}if(S.share)finishShare();break;
  case 'shareByLink':
   if(S.dialog==='share'&&canChooseLink30(draft))recipients('link');
   break;
  case 'threadAudience30':
   if(!S.call&&!S.share&&roomOpen()&&here().g!=null&&!here().guest)openShare(1,'',false,false,true);
   break;
  case 'chooseLink30':
   if(S.dialog==='linkAudience30'&&canChooseLink30(draft)){
    draft.byLink=true;draft.people=[];draft.sound=false;draft.initialSound=false;showShare();
   }
   break;
  case 'copyShareLink':
   if(S.dialog==='viewers'&&viewerSessionValid()&&S.share.byLink)capture.copyShareLink(viewerSession);
   break;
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
   if(!draft||draft.byLink||draft.callSid||!canPresentTo(v))break;
   const ids=shareRecipients(v);
   if(!ids.length){toast('В этом канале нет друзей. Выберите получателей вручную.');break;}
   draft.room=v;draft.people=ids;showShare();break;
  }
  case 'selectedFriends':{
   if(!draft||draft.byLink||draft.callSid||!S.selected.size)break;
   const ids=[...S.selected].filter(i=>friends.includes(i)&&!meshPerson(i));
   if(!ids.length||ids.length!==S.selected.size){recipients('friends');break;}
   const match=recent.find(k=>rooms[k]?.people?.length===ids.length&&ids.every(i=>rooms[k].people.includes(i)));
   // Selecting recipients never creates a group chat or grants access to
   // the history of an existing one. Extra guests get an individual offer.
   const origin=rooms[draft.room]?.kind!=='direct'&&rooms[draft.room]?draft.room:'';
   draft.room=origin||match||dm(ids[0]);draft.people=ids;showShare();break;
  }
  case 'backshare':showShare();break;
  case 'pickAgain30':if(S.dialog==='sourceLost30'){dismiss();openShare(1,'',false,false,true);}break;
  case 'sourceTab':changeSource(id);break;
  case 'source':
   if(!draft?.busy&&pickerJob?.items[id]&&button.isConnected){
    pickerJob.selected=id;
    for(const b of $$('.sourcePick',dialog)){b.classList.toggle('picked',b===button);b.setAttribute('aria-pressed',String(b===button));}
    updateShareDialog();
   }
   break;
  case 'inspectSource':if(pickerJob?.items[pickerJob.selected])pickSource(pickerJob.items[pickerJob.selected]);break;
  case 'resetSource':changeSource();break;
  case 'refreshSources':loadSources();break;
  case 'connectPhone':
   if(draft?.source==='phone'&&!draft.busy&&!draft.selected)phoneSettings30(true);
   break;
  case 'soloOptions30':{
   if(!stream()?.joined||!roomOpen()||surfaceCall())break;
   menu(button,(here()?.guest?'':option('toggleChat',mediaChat()?'Скрыть чат':'Показать чат','MessageSquare'))+
     option('quality','Статистика просмотра','Settings')+option('streamSettings','Настройки плеера','Settings')+
     option('pip','Мини-плеер','PictureInPicture2')+option('leaveShare','Завершить просмотр','ScreenShare'));
   break;
  }
  case 'phoneMixer30':{
   const p=capture.state();
   if(!S.share||!p.active||!p.phoneSource||draft)break;
   menu(button,'<div class="popup-title">Микшер · Экран телефона</div>'+
    (p.hasSound?option('phoneMonitor','Звук у меня на ПК','Headphones','',p.phoneListening)+
      option('shareMute','Звук для зрителей','Volume2','',p.sound):
      '<div class="popup-title">Телефон не передаёт звук.</div>'));
   break;
  }
  case 'phoneMonitor':
   capture.phoneMonitor(!capture.state().phoneListening);
   if(draft?.source==='phone')showShare();
   break;
  case 'systemSource':
   if(draft&&draft.source!=='phone'){
    if(!frMobile&&desktop30&&capture.state().desktop&&draft.source!=='browser')systemPicker30();
    else pickSource();
   }
   break;
  case 'sounds':shareSound();break;
  case 'browserAudio':shareSound(true);break;
  case 'openSite':{
   if(!draft||draft.busy||capture.state().busy||!dialog.classList.contains('siteEntry30'))break;
   const url=checkURL();
   if(!url){shareStatus('Введите адрес сайта вида https://example.org');break;}
   const d=draft;
   api.openSite(url.href);
   if(d!==draft||S.dialog!=='share')break;
   d.siteOpened=true;showShare();
   shareStatus(capture.state().desktop?'Вернитесь сюда, обновите список и выберите окно с нужным сайтом.':'Нажмите «Выбрать вкладку» и подтвердите нужный сайт.');
   break;
  }
  case 'start':startShare();break;
  case 'viewers':showViewers(v);break;
  case 'invite':if(S.dialog!=='viewers'||viewerSessionValid())invite();break;
  case 'inviteOne':inviteViewers([id]);break;
  case 'inviteSelected':inviteViewers([...S.selected]);break;
  case 'excludeShare':confirmViewer(v);break;
  case 'cancelViewer':case 'confirmViewer':
   if(S.dialog==='viewerConfirm'){
    if(!viewerSessionValid()){dismiss();break;}
    if(a==='confirmViewer'&&viewerAction(v,'exclude'))api.exclude(v);
    showViewers(viewerSession);
   }
   break;
  case 'withdrawShare':if(S.dialog==='viewers'&&viewerAction(v,'withdraw'))api.withdraw(v);break;
  case 'resumeView30':{
   const live=stream();
   if(lostView30(live)&&v===String(live.session||'')){
    watcher.retryVideo?.();button.disabled=true;
    setTimeout(()=>{if(button.isConnected)button.disabled=false;},1400);
   }
   break;
  }
  case 'friendWatch30':{
   if(!friends.includes(id)||directMesh30()||meshCall())break;
   const uid=people[id].uid,session=button.dataset.session;
   const pair=[...offersByRoom].find(([,items])=>items.some(item=>item.id===uid&&item.session===session&&!item.voiceSid));
   if(!pair){toast('Этот показ уже завершён.');break;}
   room(pair[0]);if(S.room===pair[0])selectScreen(uid,session);
   break;
  }
  case 'screenMenu':pickStream30();break;
  case 'watchShare':if(S.dialog==='streams30')dismiss();selectScreen(v,button.dataset.session);break;
  case 'confirmWatch':
   if(S.dialog==='watchWhileSharing'){dismiss();selectScreen(v,button.dataset.session,true);}
   break;
  case 'myScreen':
   if(S.dialog==='streams30')dismiss();
   if(S.share?.room===S.room&&(!button.dataset.session||button.dataset.session===S.share.callSid)){
    if(shareState.grant)api.cancel();
    if(watchedRoom===S.room)api.leave();
   }
   break;
  case 'cancelWatch':if(S.dialog==='streams30')dismiss();api.cancel();break;
  case 'declineShare':api.decline(v);break;
  case 'leaveShare':
   if(watchedRoom){
    if(fullView?.video)releaseFull();
    if(S.pip===watchedRoom)S.pip=false;
    api.leave();
   }
   break;
  case 'miniPause30':case 'miniLevel30':case 'miniStats30':case 'miniPreferences30':case 'miniFull30':{
   if(!S.pip||S.pip!==watchedRoom||!stream(S.pip)?.joined)break;
   if(a==='miniPause30'){watcher.pause();render();}
   else if(a==='miniFull30'){room(S.pip);toggleFull();}
   else if(a==='miniLevel30'){
    menu(button,`<label class="frQuickLevel">Громкость показа<input aria-label="Громкость просмотра" type="range" class="volslide" min="0" max="100" value="${S.vol}"></label>`);
    paintVolume();
   }else shareQualityMenu(a==='miniPreferences30'?$('.viewerMini30 [data-do=miniStats30]'):button,a==='miniPreferences30',S.pip);
   break;
  }
  case 'pause':togglePause();break;
  case 'volume':setVol(S.vol?0:S.lastVol||100);break;
  case 'shareMute':capture.sound();render();break;
  case 'revealShare':{
   if(S.dialog==='viewers'&&!viewerSessionValid()){dismiss();break;}
   capture.reveal();render();if(S.dialog==='viewers'&&viewerSessionValid())showViewers(viewerSession);
   break;
  }
  case 'previewRetry':document.getElementById('previewEngine')?.click();break;
  case 'quality':shareQualityMenu(button);break;
  case 'setquality':quickShareQuality(v);break;
  case 'hostStats30':{
   if(S.dialog!=='viewers'||!viewerSessionValid()||frMobile)break;
   const stats=document.getElementById('stats'),details=document.getElementById('details');
   if(!stats||stats.disabled||!details||details.open)break;
   const palette=getComputedStyle(frUI);
   for(const role of ['panel','font','fg','sub','seam','base','raised','accent','onAccent','veil','shadow']){
    const value=palette.getPropertyValue('--'+role).trim();
    if(value)details.style.setProperty('--fr-'+role,value);
   }
   details.classList.add('shareStats30');
   details.addEventListener('close',()=>details.classList.remove('shareStats30'),{once:true});
   stats.click();
   break;
  }
  case 'hostQuality':
   if(S.dialog==='viewers'){const active=viewerSessionValid();dismiss();if(!active)break;}
   editStreamQuality(true);break;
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
 const banner=$('.call-waiting,.frIncoming')?.getBoundingClientRect();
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
 if(player){
  const tile=player.closest('.tile');
  if(tile)overlays.push(...$$('.tagName,.phMore,.phLabel,.tileTag,.paired,.peerTools .ico',tile));
  overlays.push(...$$('.fr-preview-label,.pinnedControls30 .mediaIsland',player));
  const board=player.closest('.board');
  if(board)overlays.push(...$$('.cinema .mediaIsland:not(.pinnedControls30 .mediaIsland)',board));
 }
 if(S.focus&&player&&!player.classList.contains('fr-quiet'))
  overlays.push(...$$('.theaterBars .mediaIsland,.theaterBars .capture,.theaterBars .phPlayer:not(.capture)'));
 if(picker)overlays.push(...$$('.frameBadge30,.previewPause30',area));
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
  if(!player||!popup.hidden||dialog.open||player.querySelector('.paused-overlay,.fr-request,input:active')||$('.theaterBars input:active'))return;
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
function sourceLost30(){
 if(dialog.open||S.share||draft||host.hidden||signal.aborted||voiceModel?.incoming)return;
 present('sourceLost30','Окно закрыто','<div class="note warn">Доступ больше не передаётся. Разговор продолжится. Показ нового окна потребует подтверждения.</div>',
  `<button class="btn quiet" ${act('close')}>Закрыть</button><button class="btn primary" data-id="S02.again" ${act('pickAgain30')}>Выбрать заново</button>`,'form-sheet');
}
function shareSignature(p,v){
 return [p.active,p.paused,p.hidden,p.sound,p.quality,p.height,p.fps,p.viewers,v?.paused,v?.stopped,v?.lost,v?.retry].join('/');
}
function attachShare(){
 if(shareAttached||shareDisposed||shareSuspended)return;
 shareAttached=true;
 for(const [id,slot] of [['video','fr-host'],['roomWatch','fr-viewer']]){
  const node=document.getElementById(id),marker=document.createComment('FrameRoom '+id);
  node.before(marker);node.slot=slot;host.append(node);mediaNodes.push({node,marker});
 }
 capture.project({changed:shareChanged,sourceLost:()=>requestAnimationFrame(()=>{
  if(!shareDisposed&&!shareSuspended&&!capture.state().active){render();sourceLost30();}
 }),phoneReady,phoneWindow,viewport:shareViewport,motion:shareMotion,tell:shareStatus,fullscreen:()=>{
  if(S.pip&&activeShow(stream(S.pip)))room(S.pip);
  if($('.fr-player')&&!dialog.open)toggleFull(true);
 }});
}
// Preserve the room link and stop action already rendered by sessionStrip().
function compactCapture30(){
 if(frMobile||!S.share)return;
 const strip=$('.workspace>.session-strip:not(.compactCapture30)');
 const back=strip&&$('.back-call:first-child',strip),stop=strip&&$('[data-do=stop]',strip);
 if(!back||!stop||back.nextElementSibling!==stop)return;
 const live=S.share,source=getSource(live.source),name=back.textContent.trim();
 const audience=live.byLink?'По ссылке · ':'';
 const viewers=live.count?countName(live.count,['зритель','зрителя','зрителей']):'Зрителей нет';
 strip.classList.add('compactCapture30');strip.dataset.zone='S10';
 // This strip is shared by the whole desktop, including the side deck.
 // Keep the original action nodes and route clicks through the app.
 app.append(strip);
 back.dataset.id='S08.host';stop.dataset.id='S10.stop';
 back.title=name;
 back.innerHTML=frIcon('share',20)+mediaTitle((live.paused?'Пауза · ':'Показываете · ')+source.title,
  esc(audience+viewers+(live.sound?' · Со звуком':' · Без звука')));
 stop.innerHTML=frIcon('stop',20)+'<span>Остановить показ</span>';
 const mixer=source.type===3||capture.state().phoneSource?'phoneMixer30':'mediaMixer';
 stop.insertAdjacentHTML('beforebegin',
  `<button class="secondary" data-id="Q05.mix" ${act(mixer,'','Микшер')}>${frIcon('tune',20)}<span>Микшер</span></button>
   ${mediaKey('S08.pause','mediaPauseOwn',live.paused?'play':'pause',live.paused?'Продолжить показ':'Пауза для всех','tiny')}`);
}
function renderShare(){
 compactCapture30();
 if(shareDisposed||shareSuspended)return;
 if(S.dialog!=='streamQuality')qualityEditor=null;
 attachShare();
 for(const image of $$('.call-offer img[data-screen]'))screenPosterChanged(image.dataset.screen,image.dataset.session);
 const p=capture.state(),v=watcher.info();
 shareLastState=shareSignature(p,v);
 if(v){S.vol=v.muted?0:Math.round(v.volume*100);if(S.vol)S.lastVol=S.vol;}
 paintVolume();
 const video=document.getElementById('video');
 if(S.dialog==='viewers'&&viewerSession!=null&&!viewerSessionValid())dismiss();
 if(S.dialog==='streams30')refreshStreamPosters30();
 const statsBox=document.querySelector('#details.shareStats30[open]');
 if(statsBox&&(S.dialog!=='viewers'||!viewerSessionValid()))statsBox.close();
 const slot=draft?.selected&&S.dialog==='share'?'fr-preview':S.dialog==='viewers'&&viewerSessionValid()?'fr-control':'fr-host';
 if(video.slot!==slot)video.slot=slot;
 if(S.dialog==='viewers'&&$('#frViewers')){
  const value=viewerList();
  if(viewersMarkup!==value){
   const list=$('#frViewers'),invite=$('[data-id="S08.add"]',list);
   if(invite)list.after(invite);
   list.innerHTML=value;applyStyles(list);viewersMarkup=value;placeInvite30();
  }
 }else viewersMarkup='';
 updateShareDialog();previewLabel();
 shareResize.disconnect();
 for(const node of $$('.share-video,.fr-preview,.frameBadge30,.previewPause30,.fr-player,.fr-player .onair,.fr-player .views,.player-cluster,.watch-end,.fr-mini,.theaterBars .mediaIsland,.theaterBars .player-controls,.pinnedControls30 .mediaIsland'))shareResize.observe(node);
 const player=$('.fr-player');
 if(!player){clearTimeout(shareIdleId);shareIdleId=0;shareQuiet=false;}
 else if(shareQuiet&&(!player.classList.contains('fr-quiet')||player.querySelector('.fr-request')))shareMotion();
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
 if(e.target.closest?.('.fr-player,.theaterBars')&&(e.movementX||e.movementY||e.pointerType!=='mouse'))shareMotion();
});
for(const name of ['pointerdown','pointerup','pointercancel','keydown'])listen(root,name,e=>{
 if(e.target.closest?.('.fr-player,.theaterBars'))shareMotion();
});
listen(root,'focusin',e=>{if(e.target.closest?.('.fr-player,.theaterBars'))shareMotion();});
listen(root,'keydown',e=>{
 if(e.key==='Enter'&&e.target.id==='url'){e.preventDefault();$('[data-do=openSite]',dialog)?.click();}
});


// The panel retains ownership of the real receiver, QR, OS permissions
// and live tracks. Choosing a transport here cannot initiate capture.
// A receiver never publishes audio. The switch is read once when the user
// chooses to open the preview. The panel still checks the track and audience.
function receiverSoundChoice30(fallback){
 const box=document.getElementById('phoneBox');
 const choice=box?.querySelector('.receiverSound30');
 if(!box?.open||box.dataset.phase!=='play'||!choice)return fallback;
 return !choice.disabled&&choice.getAttribute('aria-checked')==='true';
}
function receiverSound30(box,initial){
 const screen=box.querySelector('#phoneScreen'),local=box.querySelector('#phoneListen');
 if(!screen||!local)return;
 const choice=document.createElement('button');
 choice.type='button';choice.className='receiverSound30';choice.dataset.id='S05.audio';
 choice.setAttribute('role','switch');
 choice.textContent='Звук для зрителей';
 const set=enabled=>choice.setAttribute('aria-checked',String(!!enabled));
 const state=()=>{
  choice.disabled=local.disabled;
  choice.title=local.disabled?'Телефон не передаёт звук':'Выбор применится при переходе к предпросмотру';
  if(local.disabled)set(false);
 };
 set(initial);state();
 choice.onclick=()=>set(choice.getAttribute('aria-checked')!=='true');
 screen.append(choice);
 const watch=new MutationObserver(state);
 watch.observe(local,{attributes:true,attributeFilter:['disabled']});
 const dispose=()=>{
  choice.remove();watch.disconnect();
  box.removeEventListener('close',dispose);signal.removeEventListener('abort',dispose);
 };
 box.addEventListener('close',dispose);signal.addEventListener('abort',dispose,{once:true});
}
let receiverMethod30='usb',airLabel30='',preferredNetwork30='';
async function phoneItems30(action){
 try{
  const r=await fetch(action==='adapters'?'./video-phone-options':'./video-android',{
   method:'POST',headers:{'X-Frame-Video':action},cache:'no-store',redirect:'error',
   signal:AbortSignal.any([signal,AbortSignal.timeout(12500)])});
  if(r.ok)return await r.json();
 }catch{}
 return [];
}
function phoneSettings30(picker=false){
 if(frMobile||signal.aborted)return;
 const pending=draft;
 const title='Экран телефона';
 const body='<section class="stack receiver30" data-zone="S05">'+
  '<div class="note">Подключение даёт только локальный просмотр. Звонок остаётся на текущем устройстве.</div>'+
  '<label class="category-field">Способ подключения<select id="method30" data-id="S05.type">'+
  '<option value="usb">Android · USB</option><option value="qr">Android · Wi-Fi</option>'+
  '<option value="adb">Android · ADB по Wi-Fi</option><option value="air">iPhone · AirPlay</option>'+
  '<option value="cast">Беспроводной дисплей Windows</option></select></label>'+
  '<div class="receiverHelp30 stack"></div><button type="button" class="primary" data-open-receiver data-id="S05.connect"></button></section>';
 if(picker)present('receiving30',title,body,'<button class="btn quiet" '+act('backshare')+'>К источникам</button>','form-sheet receiverPicker30');
 else presentSetting30('receiving30',title,body,'phone');
 let selectedUsb='';
 const method=$('#method30',dialog),details=$('.receiverHelp30',dialog),go=$('[data-open-receiver]',dialog);
 method.value=receiverMethod30;
 const update=()=>{
  const mode=method.value;
  receiverMethod30=mode;
  const hint={
   air:'Подключите iPhone и ПК к одной сети. Выберите сеть приёмника и откройте «Повтор экрана» на iPhone.',
   qr:'На телефоне откройте «Экран телефона». Одноразовый QR-код появится после включения приёма.',
   usb:'Подключите кабель и подтвердите доступ на Android.',
   adb:'Выберите доверенную сеть и подтвердите сопряжение с телефоном.',
   cast:'Откройте «Беспроводной дисплей» в Windows и выберите его окно.'
  }[mode];
  details.innerHTML='<div class="note">'+esc(hint)+'</div>';
  if(mode==='air'){
   details.innerHTML=`<label class="category-field">Сеть<select data-id="S05.net" class="receiverNetwork30"><option value="">Поиск сети…</option></select></label>
    <label class="category-field">Имя приёмника<input data-id="S05.receiver" class="receiverName30" maxlength="20" placeholder="Например, Дом" autocomplete="off"></label>
    <div class="note">Выберите «Повтор экрана» на iPhone. Имя видно в этой сети. Код появится при подключении.</div>`;
   const input=$('.receiverName30',details),network=$('.receiverNetwork30',details);
   input.value=airLabel30;
   input.oninput=()=>{input.setCustomValidity('');airLabel30=input.value.trim();};
   network.onchange=()=>{preferredNetwork30=network.value;};
   phoneItems30('adapters').then(rows=>{
    if(!network.isConnected)return;
    network.replaceChildren();
    for(const row of Array.isArray(rows)?rows:[])network.add(new Option(row.label,row.address));
    if(!network.options.length)network.add(new Option('Выбрать сеть при запуске',''));
    if(preferredNetwork30&&Array.from(network.options).some(o=>o.value===preferredNetwork30))network.value=preferredNetwork30;
   });
  }
  selectedUsb='';
  if(mode!=='cast'){
   const device=document.createElement('select'),field=document.createElement('label');
   field.className='category-field';field.textContent='Устройство';device.dataset.id='S05.device';
   device.add(new Option(({usb:'Мой телефон',air:'Выбор на iPhone',adb:'Выбрать после поиска в сети',qr:'Телефон, который отсканирует QR'})[mode],''));
   if(mode==='usb'){
    const search=()=>new Option('Найти подключённые телефоны…','search');
    device.add(search());
    device.onchange=async()=>{
     if(device.value!=='search'){selectedUsb=device.value;go.disabled=!selectedUsb&&device.options.length>3;return;}
     selectedUsb='';device.disabled=go.disabled=true;
     device.replaceChildren(new Option('Поиск по USB…',''));
     const rows=await phoneItems30('usbList');
     if(!device.isConnected)return;
     device.disabled=go.disabled=false;
     device.replaceChildren(new Option('Один телефон по USB',''));
     for(const row of Array.isArray(rows)?rows:[])if(/^usb[0-9A-F]{24}$/.test(row.key))device.add(new Option(row.label,row.key));
     if(device.options.length===1)device.options[0].textContent='Нет подтверждённых · подключить по USB';
     else if(device.options.length===2){device.selectedIndex=1;selectedUsb=device.value;}
     else{device.options[0].textContent='Выберите телефон';go.disabled=true;}
     device.add(search());device.focus();
    };
   }else device.disabled=true;
   field.append(device);details.append(field);
  }
  go.disabled=false;
  go.classList.toggle('primary',mode!=='cast');
  go.classList.toggle('secondary',mode==='cast');
  go.textContent=mode==='cast'?'Выбрать окно':mode==='qr'?'Настроить приём':'Подключить';
 };
 method.onchange=update;update();
 go.onclick=()=>{
  if(signal.aborted||S.dialog!=='receiving30'||!dialog.open||draft!==pending)return;
  const value=method.value;
  const name=$('.receiverName30',details),network=$('.receiverNetwork30',details)?.value||'';
  if(value==='air'&&name){
   airLabel30=name.value.trim();
   if(!/^[a-zA-Zа-яА-ЯёЁ0-9 _-]{0,20}$/.test(airLabel30)||new TextEncoder().encode(airLabel30).length>35){
    name.setCustomValidity('Используйте буквы, цифры, пробелы и дефис. До 20 символов и 35 байт.');name.reportValidity();return;
   }
  }
  const usbChoice=selectedUsb;
  if(picker){
   if(!draft||draft.source!=='phone'||draft.busy)return;
   showShare();
   if(!capture.openPhone()){shareStatus('Не удалось открыть приём телефона. Проверьте текущее подключение.');return;}
  }else{
   const button=document.getElementById('showPhone');
   if(!button||button.hidden||button.disabled)return toast('Сейчас приём недоступен.');
   button.click();
  }
  const box=document.getElementById('phoneBox');
  if(!box?.open)return toast('Приём телефона сейчас недоступен.');
  if(value==='air'){box.dataset.airLabel=airLabel30;box.dataset.preferredNetwork=network;}
  if(value==='usb')box.dataset.usbChoice=usbChoice;
  // The receiver stays in the document so its focus, video, QR and cleanup
  // are owned by the same dialog throughout the session.
  if(!picker){
   receiverSound30(box,!S.hideSound);
   const place=()=>{
    const active=box.open&&dialog.open&&method.isConnected&&S.dialog==='receiving30'&&
     (box.dataset.phase==='qr'||box.dataset.phase==='play');
    if(active&&box.dataset.receiverMethod&&method.value!==box.dataset.receiverMethod){
     method.value=box.dataset.receiverMethod;update();
    }
    const receiver=$('.receiverName30',details);
    if(receiver&&box.dataset.receiverMethod==='air'){
     const ready=['ready','pair','paired','connected'].includes(box.dataset.phase);
     receiver.readOnly=ready;receiver.value=ready?box.querySelector('#phoneName').textContent:airLabel30;
    }
    const rect=active&&method.getBoundingClientRect();
    const top=active?Math.ceil(rect.bottom)+12:0;
    const fits=active&&rect.width>=440&&rect.left>=0&&rect.right<=innerWidth&&top>=80&&top+360<innerHeight;
    box.classList.toggle('receivingInline30',!!fits);
    if(fits){
     box.style.setProperty('--receiver-top',top+'px');
     box.style.setProperty('--receiver-left',Math.round(rect.left)+'px');
     box.style.setProperty('--receiver-width',Math.floor(rect.width)+'px');
    }
    details.hidden=go.hidden=!!fits;
   };
   const phase=new MutationObserver(place),size=new ResizeObserver(place);
   const dispose=()=>{
    phase.disconnect();size.disconnect();
    window.removeEventListener('resize',place);
    box.removeEventListener('close',dispose);signal.removeEventListener('abort',dispose);
    box.classList.remove('receivingInline30');details.hidden=go.hidden=false;
    if(method.isConnected&&method.value==='air')update();
   };
   phase.observe(box,{attributes:true,attributeFilter:['data-phase']});size.observe(method);
   box.addEventListener('close',dispose);signal.addEventListener('abort',dispose,{once:true});
   window.addEventListener('resize',place);place();
  }
  const palette=getComputedStyle(frUI);
  for(const role of ['panel','fg','soft','sub','seam','base','raised','accent','onAccent']){
   const color=palette.getPropertyValue('--'+role).trim();
   if(color)box.style.setProperty('--fr-phone-'+role,color);
  }
  if(value==='air')document.getElementById('phoneApple').click();
  else{
   document.getElementById('phoneDroid').click();
   if(value==='usb'||value==='adb')document.getElementById(value==='usb'?'bridgeUsb':'bridgeWifi').click();
   else box.querySelector('[data-droid="'+value+'"]')?.click();
  }
 };
}
function systemPicker30(){
 const d=draft;
 if(!d||d.busy||d.selected||frMobile)return;
 clearSources();
 const row=(mode,sym,label,sub)=>'<button type="button" class="entry" data-pick-mode="'+mode+'">'+frIcon(sym,20)+
  '<div class="grow"><b>'+label+'</b><small class="sub">'+sub+'</small></div>'+frIcon('next',16)+'</button>';
 present('windowsPicker30','Выбор источника Windows',
  '<section class="stack" data-zone="S02"><div class="note">Системное окно выбора. Подтвердите нужное окно или экран в Windows.</div>'+
  row('window','window','Окно программы','Выберите одно окно')+row('monitor','screen','Весь экран','На экране могут быть личные данные')+'</section>',
  '<button class="btn quiet" '+act('backshare')+'>Назад</button>','form-sheet windowsPicker30');
 for(const button of $$('[data-pick-mode]',dialog))button.onclick=()=>{
  if(draft!==d||d.busy||d.selected||signal.aborted||S.dialog!=='windowsPicker30')return;
  if(d.source!==button.dataset.pickMode){
   // Never carry consent for a window's sound into system sound.
   d.source=button.dataset.pickMode;d.sound=false;d.nativeId='';d.title='';d.error='';
  }
  showShare();pickSource();
 };
}
