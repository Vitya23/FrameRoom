
// FrameRoom 3.0 — V04/V05. Only presentation state lives here. The voice service
// owns membership, streams, microphone and camera permissions.
const mediaPhone=()=>document.documentElement.dataset.frDevice==='android'||!!window.frameRoomAndroid;
const mediaTime=start=>`<time class="duration" data-start="${start}">${formatTime(start)}</time>`;
const mediaTitle=(name,sub='')=>`<div class="grow"><b class="cut" title="${esc(name)}">${esc(name)}</b>${sub?`<small class="cut">${sub}</small>`:''}</div>`;
const mediaKey=(id,a,ic,tip,cls='',v='',disabled=false)=>`<button type="button" data-id="${id}" class="ico ${cls}" ${act(a,v,tip)} ${disabled?'disabled':''}>${frIcon(ic,cls.includes('tiny')?16:20)}</button>`;
const mediaCallTitle=()=>rooms[S.call.key]?.kind==='direct'&&S.call.others.length>1?'Групповой звонок':rooms[S.call.key]?.name||'Разговор';
const mediaRecovering=()=>{
 const peers=voiceModel?.call?.peers||[];
 // A recovering participant does not interrupt audio to the rest of the room.
 return peers.some(p=>p.recovering)&&!peers.some(p=>p.phase==='active'&&!p.recovering);
};
const mediaSending=()=>!!S.call&&S.mic&&S.ears&&!voiceModel?.muted&&voiceModel?.settings?.micVolume!==0&&!mediaRecovering();
function mediaMicLabel(side=false){
 if(mediaRecovering())return relayRequired30()?'Обрыв TURN · повтор':'Восстановление…';
 if(micMissing30())return side?'Выбрать микрофон':'Нет доступа к микрофону';
 if(!S.ears)return 'Без звука';
 if(!S.mic)return 'Микрофон выключен';
 if(voiceModel.settings?.micVolume===0)return 'Микрофон · 0%';
 if(voiceModel.settings?.ptt&&voiceModel.muted)return side||mediaPhone()?'Нажмите для речи':'Удерживайте Ctrl+Пробел';
 return !side&&S.call?.connected&&mediaSending()?'Вас слышно':'Голос подключён';
}
const mediaMicIcon30=()=>micMissing30()||mediaRecovering()&&relayRequired30()?'warn':S.mic&&S.ears?'mic':'mute';
const mediaMicTip=()=>S.mic?'Выключить микрофон':'Включить микрофон';
const mediaHeadTip=()=>S.ears?'Отключить звук разговора':'Включить звук разговора';
const mediaEnd=()=>S.call.channel?'Выйти из канала':'Завершить разговор';
let mediaLayout={sid:'',partner:null,pair:false,watch:''};
function mediaBoard(){
 const offers=meshCall()?[]:streamChoices();
 const ids=[...new Set([...listeners(),...offers.map(o=>o.host)])],watched=offers.find(o=>o.joined);
 // In a three-person conversation the two guests precede the local
 // preview. Larger calls keep the preview next to the first caller.
 const local=ids.indexOf(SELF);
 if(ids.length>3&&local>1)ids.splice(1,0,...ids.splice(local,1));
 if(mediaLayout.sid!==S.call.sid)mediaLayout={sid:S.call.sid,partner:null,pair:false,watch:''};
 const next=watched?.session||'';
 if(next!==mediaLayout.watch){
  if(next)S.spot=watched.host;
  mediaLayout.watch=next;
 }
 if(!ids.includes(S.spot)||ids.length<=1)S.spot=null;
 const primary=S.spot??ids[0];
 if(!ids.includes(mediaLayout.partner)||primary===mediaLayout.partner)mediaLayout.partner=ids.find(i=>i!==primary);
 const mode=S.spot==null?'grid':!mediaPhone()&&mediaLayout.pair?'pair':'focus';
 const large=mode==='grid'?[]:mode==='pair'?[primary,mediaLayout.partner]:[primary];
 return {ids,offers,watched,large,mode,primary};
}
const mediaProgress30=()=>'<span data-call-stage>'+esc(healthProgress30())+'</span>';
function callHeading(){
 const {ids,mode}=mediaBoard(),title=mediaCallTitle(),r=here();
 const recovering=mediaRecovering();
 const linked=S.call.connected&&!recovering,elapsed=recovering?(relayRequired30()?'Нет связи через TURN':mediaProgress30()):linked?mediaTime(S.call.start):mediaProgress30();
 const members=S.call.channel?rosterFor(S.call.key).length:1+S.call.others.filter(i=>voicePeer(i)?.phase==='active').length;
 const back=mediaKey('V04.back','minCall','back',S.call.channel?'Свернуть канал':'К переписке','tiny');
 const count=`<span class="party">${members}</span>${meshCall()?' · Mesh':' из 6'}`;
 // Use only the local connection type reported by the runtime.
 const network=({wifi:'Wi-Fi',cellular:'Мобильная сеть',ethernet:'Ethernet'})[globalThis.navigator?.connection?.type];
 // A single reconnecting participant changes the header, never the other audio paths.
 const partial=mediaPhone()&&!recovering&&voiceModel?.call?.peers?.some(p=>p.recovering);
 const status=partial?mediaProgress30():mediaPhone()?elapsed+(linked?' · '+mediaMicLabel():''):
  r?.kind==='direct'&&S.callChat&&innerWidth>=740&&innerWidth<=980?elapsed:count+(recovering||innerWidth<1181||S.focus?' · '+elapsed:network&&!meshCall()?' · '+network:'');
 const who=`<button ${act('callList','','Участники разговора')} class="mediaWho grow">${mediaTitle(title,status)}</button>`;
 const open=r.g!=null||S.call.channel?mediaKey('G03.room','collapse','group','Открыть список каналов','open-side'):'';
 if(mediaPhone())return `<header class="call-heading phBar phTop">${back}${who}${healthKey30()}
  ${window.FrameAndroid?.watchRoutes?mediaKey('V08.route','routeCall','head','Вывод звука'):''}
  ${ids.length>1?mediaKey('V05.grid','mediaLayout',mode==='focus'?'group':'screen',mode==='focus'?'Сетка':'Крупно','',mode==='focus'?'grid':'focus'):''}</header>`;
 const modes=ids.length>1?'<div class="modes row">'+[['grid','Сетка'],['focus','Крупно'],['pair','Рядом']].map(([k,t])=>
  `<button data-id="V04.${k}" class="${mode===k?'sel':''}" aria-pressed="${mode===k}" ${act('mediaLayout',k,t)}>${frIcon(k,20)}<span>${t}</span></button>`).join('')+'</div>':'';
 return `<header class="stageHead call-heading">${open}${back}${who}${healthKey30()}
  ${mediaKey('P02.open','voicePrivacy','shield',meshCall()?'Защита звонка Mesh · Проверить соединение':'Защита звонка','optional')}
  ${channelAlertButton(S.room)}${modes}${mediaKey('V07.options','mediaOptions','more','Действия разговора','tiny mediaMore')}
  ${mediaKey('V04.expand','focus',S.focus?'restore':'full',S.focus?'Вернуть панели':'Во весь экран (F)')}</header>`;
}
function mediaTile(i,b,big=false){
 const own=i===SELF,p=voicePeer(i),label=people[i]?.display||people[i]?.name||'Участник';
 const offer=b.offers.find(o=>o.host===i),playing=activeShow(offer),preview=offer&&!playing;
 const waiting=preview&&offer.id===shareState.grant,phase=p?.phase&&p.phase!=='active';
 const silent=voiceMuted(i),camera=own?S.cam:!!p?.camera,primary=big&&b.primary===i;
 const phone=mediaPhone(),tag=phase?'retry':silent?'mute':p?.speaking?'wave':'mic';
 const retry=p?.recovering&&!offer;
 const avatar=ava(i,phone?retry?46:big?100:b.ids.length>4?50:70:90);
 const poster=preview&&offer.voiceSid&&!offer.paused?`<img class="poster" data-screen="${esc(offer.id)}" data-session="${esc(offer.session)}" alt="" draggable="false" hidden>`:'';
 const verb=waiting?'Отменить':offer?.paused?'Пауза · Смотреть':'Смотреть';
 const view=retry?act('mediaRetry',S.call.sid,'Связь потеряна · Повторить'):preview?act(waiting?'cancelWatch':'watchShare',offer.id,verb+' · '+label)+` data-session="${esc(offer.session)}"`:act('mediaZoom',i,(primary?'Вернуться в сетку':'Показать крупно')+' · '+label);
 const visual=playing?mediaFrame(offer):`<button class="${phone?'phVideo':'peerBody'} ${preview?'screen-card':''}" data-id="${retry?'D06.retry':phone?'V05.focus':'V04.tile'}" ${view}>
  ${avatar}${poster}${preview?`<span class="${phone?'phPlay':'look'} offer-play">${frIcon(waiting?'x':'play',16)}<span>${verb}</span></span>`:''}</button>`;
 const badge=`<span class="frPeerMic" data-state="${tag}">${peerMicIcon(tag,phone)}</span>`;
 const isGuest=!own&&S.call.channel&&voiceModel?.call?.owner&&!rooms[S.call.key]?.people?.includes(i);
 const labelHtml=(own&&phone?'Вы':phone&&retry?esc(label.trim().split(/\s+/)[0]):displayName(i))+
  (!phone&&(own||isGuest)?'<span class="peerExtra"> · '+(own?'вы':'гость')+'</span>':'');
 const bars=lastHealth30?healthBars30(own?lastHealth30.quality:peerHealth30(i)?.quality):'';
 const text=`${badge}${bars}<span class="cut">${phone&&retry?'Нет связи · ':phone&&playing&&lostView30(offer)&&!offer.paused&&!watcher.info()?.stopped&&!watcher.info()?.paused?'Сбой · ':''}${labelHtml}</span>${phase&&!(phone&&retry)?`<span class="reconnecting">${esc(voiceMemberStatus(i))}</span>`:''}${participantMutedIcon(i)}`;
 const name=phone?`<span class="phLabel tile-id">${text}</span><button class="ico phMore" data-id="V05.actions" ${participantTrigger(i,'tile')}>${frIcon('more',20)}</button>`:
  `<button class="tagName tile-id" data-id="V05.name" ${participantTrigger(i,'tile')}>${text}${frIcon('fold',16)}</button>`;
 const second=b.mode==='pair'&&!big?mediaKey('V04.second','mediaSecond','pair','Во вторую область','tiny',i):'';
 const dismiss=preview&&offer.invite&&!waiting?mediaKey('S06.close','declineShare','x','Отклонить приглашение на показ','tiny',offer.id):'';
 const hint=playing?frIcon('screen',16)+(own?'Ваш показ':'Смотрите')+(big?' · '+esc(getSource(offer.source).title):''):!offer&&camera?frIcon('cam',16):'';
 const tools=phone?dismiss:`<div class="tileTag">${hint}</div><div class="peerTools">${second}${dismiss}</div>${big&&!primary?'<span class="paired">2</span>':''}`;
 const tone=own?2:b.ids.length===3&&b.ids.indexOf(i)===1?3:((phone?[1,2,0,3,4,5]:[1,2,0,4,3,5])[b.ids.indexOf(i)]??0);
 const cls=phone?`phTile t${tone%5} ${big?'bigPh':''} ${offer?'hasPh':''} ${retry?'isLost':''}`:`peerTile tone${tone%6} ${big?'largeTile':''} ${offer?'showing':''}`;
 return `<div class="tile ${cls} ${preview?'call-offer':''} ${primary?'pinned':''}" data-peer="${i}" data-camera="${i}" ${offer?'data-screen-tile':''}>${visual}${tools}${name}</div>`;
}
function videoGrid(){
 const b=mediaBoard(),{ids,mode,large}=b,preview=joiningPeople(),phone=mediaPhone();
 const pending=(preview||[]).filter(p=>p.i==null||!ids.includes(p.i)).slice(0,Math.max(0,6-ids.length));
 const n=ids.length+pending.length;
 const placeholders=pending.map(p=>`<div class="${phone?'phTile':'peerTile'} frConnecting">${channelFace(p,70)}<span>${esc(p.name)} · Сверяем состав…</span></div>`).join('');
 const big=large.map(i=>mediaTile(i,b,true)).join('');
 const others=ids.filter(i=>!large.includes(i)).map(i=>mediaTile(i,b)).join('')+placeholders;
 if(phone)return `<div class="phStage ${big?'zoomPh':''}" data-count="${n}">${big}${big&&others?`<div class="phStrip">${others}</div>`:others}</div>`;
 return `<div class="board ${mode} n${n}">${big?`<div class="topPeers">${big}</div>`:''}${others?`<div class="others">${others}</div>`:''}</div>`;
}
function callRoom(){
 const active=!meshCall()&&activeShow(stream())&&stream();
 if(S.focus&&active)return mediaTheater(active);
 return `<section class="studio call-body" data-zone="V04">
  ${voiceModel.giving?`<div class="note" role="status" data-zone="D05">Готовим переход на ${mediaPhone()?'ПК':'телефон'}…</div>`:''}
  ${videoGrid()}${active?.joined?mediaStrip(active):''}
  ${!mediaPhone()&&!meshCall()&&S.share?.room===S.call.key?mediaCapture(S.share):''}${callDock()}</section>`;
}

function mediaPhoneBand(){
 if(S.focus&&activeShow(stream()))return '';
 const live=S.share,call=S.call;
 let html=!call&&voiceModel?.elsewhere?mediaElsewhere30(voiceModel.elsewhere):'';
 if(call&&!surfaceCall()){
  const state=mediaRecovering()||call.connected?mediaMicLabel():mediaProgress30();
  html+=`<div class="phBand phoneVoice30" data-zone="V07">
   <button class="grow phWho back-call" data-id="V07.back" ${act('room',call.key,'Вернуться в разговор')}>${frIcon(mediaRecovering()?'retry':'wave',20)}${mediaTitle(mediaCallTitle(),state)}</button>
   ${S.cam?mediaKey('V10.quickOff','cam','cam','Камера включена · Выключить'):''}
   ${mediaKey('V07.mic','mic',mediaSending()?'mic':'mute',mediaMicTip(),mediaSending()?'':'offPh')}
   ${mediaKey('V07.more','mediaOptions','more','Управление разговором')}
   ${mediaKey('V06.leave','leave','end',mediaEnd(),'hangPh')}</div>`;
 }
 if(live){
  const n=live.count||0,subtitle=live.paused?'Пауза для всех':(live.byLink?'По ссылке':live.callSid?'Весь разговор':'По приглашению')+' · '+(live.sound?'Со звуком':'Без звука');
  html+=`<div class="phBand phLive capture" data-zone="S10">
   <button class="grow phWho" data-id="S05.viewers" ${act('mediaHost','','Кто видит показ')}>${frIcon('share',18)}
    ${mediaTitle(getSource(live.source).title+' · '+countName(n,['зритель','зрителя','зрителей']),subtitle)}</button>
   <button class="red" data-id="S05.stop" ${act('stop','','Остановить показ')}>${frIcon('stop',18)}Остановить</button></div>`;
 }
 return html;
}

function mediaAudioKeys(){
 if(!S.call||mediaPhone())return '';
 return [['mic',mediaMicIcon30(),mediaMicTip(),mediaSending(),'voiceIn','Микрофон'],['ears',S.ears?'head':'quiet',mediaHeadTip(),S.ears,'voiceOut','Вывод звука']].map(([a,ic,t,on,v,label])=>{
  const key=mediaKey('V07.side'+(a==='mic'?'mic':'head'),a,ic,t,'tiny '+(on?'ready':'muted'));
  return meshCall()?key:`<div class="quickPair">${key}<button class="levelArrow" data-id="V08.${a==='mic'?'quickMic':'quickHead'}" ${act('mediaQuick',v,label)} aria-haspopup="dialog">${frIcon('fold',14)}</button></div>`;
 }).join('');
}
function mediaSideDock(){
 if(!S.call||mediaPhone())return '';
 const relayDown=mediaRecovering()&&relayRequired30();
 const stage=surfaceCall(),title=mediaCallTitle(),ready=mediaSending(),extras=stage?'':`<div class="voiceExtras">
  ${meshCall()?'':mediaKey('V07.cam','cam',S.cam?'cam':'nocam',S.cam?'Выключить камеру':'Предпросмотр камеры',S.cam?'sel':'')+
   (!S.share?mediaKey('V07.share','mediaShare','share','Показать экран'):'')+
   mediaKey('V07.invite','voiceInvite','add','Пригласить в разговор','','',!inviteAvailable30())}
  ${mediaKey('V07.options','mediaOptions','more','Действия разговора')}</div>`;
 return `<div class="voiceDeck" data-zone="V07"><div class="voiceLine">
  <button class="voiceStatus ${ready?'ready':'muted'}" data-id="${micMissing30()||relayDown?'D06.fix':stage?'V07.options':'V07.return'}" ${micMissing30()?act('mediaInput','','Исправить · Нет доступа к микрофону'):relayDown?act('mediaRelay30','','Обрыв TURN · повтор'):act(stage?'mediaOptions':'room',stage?'':S.call.key,stage?'Действия разговора':'Вернуться в разговор')}>
   ${frIcon(relayDown||micMissing30()?'warn':mediaRecovering()?'retry':ready?'wave':'mute',18)}<div class="sessionText"><small class="cut">${S.call.connected||mediaRecovering()?mediaMicLabel(true):mediaProgress30()}</small>
   <div class="voiceInfo"><b class="cut">${esc(title)}</b>${S.call.connected?mediaTime(S.call.start):''}</div></div>
  </button>${mediaKey('V06.sideExit','leave','end',mediaEnd(),'slimLeave')}</div>${extras}</div>`;
}
function callDock(){
 const phone=mediaPhone(),mesh=meshCall(),sharing=!!S.share;
 const resume=voiceModel?.needsResume?`<button class="btn primary voice-resume" ${act('voiceResume')}>Включить звук</button>`:'';
 const key=(id,a,ic,label,tip,tone='',disabled=false)=>`<button class="${phone?'phAct':'dockKey'} ${tone}" data-id="${id}" ${act(a,'',tip)} ${disabled?'disabled':''}>`+
  (phone?frIcon(ic,20)+`<small>${label}</small>`:`<span class="dockGlyph">${frIcon(ic,18)}</span><span>${label}</span>`)+'</button>';
 const wait=voiceModel?.call?.phase==='connecting';
 const controls=key('V07.mic','mic',mediaMicIcon30(),voiceModel.settings?.micVolume===0?'Микр. 0%':phone?S.mic?'Микр.':'Вкл. микр.':'Микрофон',mediaMicTip(),mediaSending()?'':phone?'offPh':'off')+
  (mesh?'':key('V07.cam','cam',S.cam?'cam':'nocam','Камера',S.cam?'Выключить камеру':'Предпросмотр камеры',phone?S.cam?'onPh':'':S.cam?'active':'off'))+
  (phone?'':key('V07.head','ears',S.ears?'head':'quiet','Звук',mediaHeadTip(),S.ears?'':'off')+'<i></i>')+
  (mesh?'':sharing?phone?key('S10.stop','stop','stop','Стоп','Остановить показ','onPh'):'':key('V07.share','share','share','Экран',wait?'Дождитесь подключения собеседника':'Показать экран','',wait))+
  (phone||mesh?'':key('V07.invite','voiceInvite','add','Пригласить',voiceSeats()?'Пригласить в разговор':'Нет свободных мест или идёт подключение','',!inviteAvailable30()))+
  (here()?.guest?'':key('V04.beside','toggleChat','chat','Чат',S.callChat?'Скрыть чат':'Чат рядом',S.callChat?phone?'onPh':'active':''))+
  (phone?key('V07.more','mediaOptions','more','Ещё','Действия разговора'):'<i></i>')+
  key('V06.exit','leave','end',S.call.channel||phone?'Выйти':'Завершить',mediaEnd(),phone?'hangPh':'hang');
 const hold=phone&&!mesh&&voiceModel.settings?.ptt?`<button type="button" class="phHold" data-id="V09.hold" data-talk aria-pressed="${!!mediaHold}" ${S.mic&&S.ears?'':'disabled'}>${frIcon('mic',18)}Удерживайте для речи</button>`:'';
 return resume+hold+(phone?`<div class="phActions" data-zone="V07">${controls}</div>`:`<div class="callbar dock stageDock" data-zone="V07"><div class="controls mainDock">${controls}</div></div>`);
}
function mediaOptions(button){
 if(!S.call)return;
 const row=(id,a,ic,t,disabled=false,value='')=>`<button data-id="${id}" class="entry popup-row" ${act(a,value)} ${disabled?'disabled':''}>${frIcon(ic,18)}<span>${t}</span></button>`;
 const phone=mediaPhone(),stage=surfaceCall();
 // On a wide desktop the return, invite and audio buttons are already visible
 // next to the opener. In a compact window keep each fallback action available.
 const deck=button.closest('.voiceDeck'),wide=!phone&&!!deck&&innerWidth>1180;
 const devices=meshCall()?'':row('V08.devices','voiceSettings','head','Микрофон и звук');
 const privacy=row('P02.open','voicePrivacy','shield','Защита разговора');
 const compact=typeof desktop30!=='undefined'&&desktop30?row('W04.compact','nativeCompact30','compact','Компактная панель'):'';
 const members=row('V05.member','callList','friends','Участники разговора');
 const health=lastHealth30?row('V07.health','voiceHealth','wave','Качество связи',false,S.call.sid):'';
 const actions=wide?devices+health+privacy+compact+(S.call.channel||S.call.others.length>1?members:''):
  devices+health+(!phone&&!stage?row('V07.return','room','screen','Экран разговора',false,S.call.key):'')+
  compact+members+(meshCall()?'':row('V07.invite','voiceInvite','add','Пригласить',!inviteAvailable30()))+
  (window.FrameAndroid?.watchRoutes?row('V08.route','routeCall','head','Вывод звука'):'')+
  row('V08.ear','ears',S.ears?'quiet':'head',mediaHeadTip())+privacy+
  (stage?row('V04.expand','focus',S.focus?'restore':'full',S.focus?'Вернуть панели':'Во весь экран'):'');
 menu(button,menuHeading30(mediaCallTitle())+'<section class="frCallMenu voiceMenu30" data-zone="V07">'+actions+'</section>');
}
function mediaLeave(){
 if(!S.call||dialog.open)return;
 const call=S.call,sharing=S.share,watching=stream(call.key)?.joined;
 const copy=[call.channel||call.others.length>1?'Остальные участники смогут продолжить разговор.':'Вы перестанете слышать друг друга.',
  sharing?(sharing.callSid===call.sid?'Ваш показ в этом разговоре завершится.':'Ваш отдельный показ продолжится.'):'',
  watching?'Просмотр в разговоре закроется.':''].filter(Boolean).join(' ');
 present('mediaLeave',mediaEnd()+'?',`<p class="hint" data-zone="V06">${copy}</p>`,
  `<button class="btn secondary" data-id="V06.cancel" ${act('close')}>Отмена</button>
   <button class="btn red halt" id="submit" data-id="V06.confirm" ${act('mediaHang',call.sid)}>${frIcon('end',18)}${call.channel?'Выйти':'Завершить'}</button>`,'form-sheet');
}
function mediaQuick(button,input){
 if(!S.call||meshCall())return;
 const title=input?'Микрофон':'Вывод звука',settings=voiceModel.settings;
 const value=input?settings.micVolume??100:null;
 const rows=input?`<label class="frQuickLevel">Громкость микрофона<output>${value}%</output>
   <input type="range" min="0" max="200" value="${value}" data-quick-mic></label>
   <button class="entry popup-row" ${act('mediaResetMic')}>${frIcon('retry',16)}Вернуть 100%</button>`:
  `<button class="entry popup-row" ${act('ears')}>${frIcon(S.ears?'quiet':'head',18)}${mediaHeadTip()}</button>
   <button class="entry popup-row" ${act('callList')}>${frIcon('friends',18)}Громкость участников</button>`;
 menu(button,`<section class="frCallMenu" role="dialog" aria-label="${title}" data-zone="V08"><div class="popup-title">${title}</div>
   ${rows}<button class="entry popup-row" ${act('voiceSettings',input?'voiceIn':'voiceOut')}>${frIcon('gear',18)}Устройства и обработка</button></section>`);
}
async function mediaSetMic(gain){
 if(!S.call||meshCall()||!Number.isFinite(gain)||gain<0||gain>200)return;
 const sid=S.call.sid;
 try{
  const ok=await voiceActions.configure({...voiceModel.settings,micVolume:gain});
  if(sid===S.call?.sid&&!ok)toast(voiceModel.error||'Не удалось изменить уровень микрофона.');
 }catch{if(sid===S.call?.sid)toast('Не удалось изменить уровень микрофона.');}
}
function media30Action(a,v,button){
 switch(a){
  case 'mediaLayout':
  case 'mediaZoom':
  case 'mediaSecond':{
   if(!surfaceCall())break;
   const {ids,primary,mode}=mediaBoard();
   if(a==='mediaLayout'){
    if(!['grid','focus','pair'].includes(v))break;
    mediaLayout.pair=v==='pair';S.spot=v==='grid'?null:primary;
   }else if(ids.includes(+v)){
    if(a==='mediaSecond'&&mode==='pair'&&+v!==primary)mediaLayout.partner=+v;
    else if(mode!=='grid'&&+v===primary){S.spot=null;mediaLayout.pair=false;}
    else S.spot=+v;
   }
   render();break;
  }
  case 'mediaOptions':mediaOptions(button);break;
  case 'mediaRelay30':if(mediaRecovering()&&relayRequired30())relayNotice30();break;
  case 'mediaInput':if(micMissing30())mediaInputSheet30();break;
  case 'mediaInputSave':mediaInputSave30(button);break;
  case 'mediaListen':
   if(S.dialog==='lostInput30'){missingMicSid30='';dismiss();render();}
   break;
  case 'mediaRetry':
   if(mediaRecovering()&&S.call?.sid===v){
    if(relayRequired30())api.testLink?.();
    voiceActions.retryPath(v);button.disabled=true;
    setTimeout(()=>{if(button.isConnected)button.disabled=false;},1800);
   }
   break;
  case 'mediaCancelTake':
   if(voiceModel?.canCancelTake&&voiceActions.cancelTake(v))toast('Переход отменён. Разговор остался на прежнем устройстве.');
   break;
  case 'mediaHideMove':mediaMoveProblem='';render();break;
  case 'mediaShare':if(S.call&&!meshCall()){room(S.call.key);openShare();}break;
  case 'mediaQuick':mediaQuick(button,v==='voiceIn');break;
  case 'mediaResetMic':mediaSetMic(100);break;
  case 'mediaHang':if(S.dialog==='mediaLeave'&&S.call?.sid===v){dismiss();leaveVoice();}break;
  case 'mediaVolume':mediaVolume(button);break;
  case 'mediaHost':mediaHost(button);break;
  case 'mediaViewer':if(stream()?.joined)mediaViewer(button);break;
  case 'mediaMixer':mediaMixer();break;
  case 'mediaPauseOwn':
   if(S.dialog==='viewers'&&!viewerSessionValid()){dismiss();break;}
   if(S.share&&capture.state().active){
    capture.pause();render();
    if(S.dialog==='viewers'&&viewerSessionValid())showViewers(viewerSession);
   }
   break;
  default:return false;
 }
 return true;
}
listen(root,'input',e=>{
 const target=e.target;
 if(target.matches('[data-quick-mic]'))target.closest('label').querySelector('output').textContent=target.value+'%';
});
listen(root,'change',e=>{if(e.target.matches('[data-quick-mic]'))mediaSetMic(+e.target.value);});
listen(root,'contextmenu',e=>{
 const key=e.target.closest('.mainDock [data-do=mic],.mainDock [data-do=ears],.quickPair [data-do=mic],.quickPair [data-do=ears]');
 if(!key||!S.call||meshCall())return;
 e.preventDefault();mediaQuick(key,key.dataset.do==='mic');
});
// Leave the pointer bound to the stable shadow host across DOM replacements.
let mediaHold=null;
function mediaRelease(){
 const hold=mediaHold;if(!hold)return;
 mediaHold=null;hold.action.hold(false,hold.sid);
 if(host.hasPointerCapture?.(hold.pointer))host.releasePointerCapture(hold.pointer);
 $('[data-talk]')?.setAttribute('aria-pressed','false');
}
listen(root,'pointerdown',e=>{
 const target=e.target.closest('[data-talk]');
 if(!target||target.disabled||mediaHold||!e.isPrimary||e.button!==0||!S.call||!voiceActions?.hold)return;
 host.setPointerCapture(e.pointerId);
 mediaHold={pointer:e.pointerId,sid:S.call.sid,action:voiceActions};
 target.setAttribute('aria-pressed','true');
 e.preventDefault();voiceActions.hold(true,S.call.sid);
});
for(const event of ['pointerup','pointercancel','lostpointercapture']){
 listen(host,event,e=>{if(mediaHold?.pointer===e.pointerId)mediaRelease();},true);
}
listen(window,'blur',mediaRelease);
listen(window,'pagehide',mediaRelease);
listen(window,'frameroomactivity',()=>{if(!window.FrameAndroid?.foreground)mediaRelease();});
listen(document,'visibilitychange',()=>{if(document.hidden)mediaRelease();});
signal.addEventListener('abort',mediaRelease,{once:true});

// S06–S11: keep both native slots in their author's tile. A viewer may
// continue sharing a separate source in the same call.
function mediaTheater(live){
 return `<section class="mediaTheater on-air" data-zone="S07">${mediaFrame(live)}
  <div class="theaterBars">${live.joined?mediaStrip(live):''}
   ${S.share?.room===S.room?mediaCapture(S.share):''}</div></section>`;
}
function lostView30(live){
 const remote=watcher.info();
 return !!live?.joined&&!!(live.lost||remote?.lost);
}
// Keep the controls in the large video tile, with a separate row in a grid or on a phone.
function playerOverlay30(live){
 return live?.joined&&!S.focus&&!mediaPhone()&&surfaceCall()&&!mediaLayout.pair&&S.spot===live.host;
}
function mediaFrame(live){
 const own=live.host===SELF,remote=own?null:watcher.info();
 const hidden=own&&live.hidden,paused=live.paused||remote?.stopped||remote?.paused;
 const label=hidden?'Предпросмотр скрыт только у вас':own?'Пауза для всех':remote?.stopped?'Пауза у вас':'Пауза у ведущего';
 const resume=hidden||own||remote?.stopped;
 const lost=!own&&!paused&&lostView30(live);
 const recovery=lost?`<div class="paused-overlay lostView30" role="status">${live.retry||remote?.retry||mediaPhone()?
   `<button class="secondary" data-id="S07.retry" ${act('resumeView30',live.session||'')}>${frIcon('retry',17)}${mediaPhone()?'Повторить':'Восстановить видео'}</button>`:
   'Нет видео · повторяем…'}</div>`:'';
 return `<article class="frame stage-media fr-player ${paused||hidden?'paused':''}" aria-label="${own?'Ваш показ':'Трансляция · '+displayName(live.host)}">
   ${shareView(live)}${recovery}${playerOverlay30(live)?mediaStrip(live,true):''}
   ${paused&&remote?.stopped&&!mediaPhone()?`<div class="paused-overlay hold pauseHere30">
     <button type="button" data-id="S07.resume" ${act('pause','','Продолжить просмотр')}>${frIcon('pause',24)}<span>Пауза у вас</span></button></div>`:
    hidden||paused?`<div class="paused-overlay hold">${frIcon(hidden?'unwatch':'pause',26)}<span>${label}</span>
    ${resume?`<button class="btn secondary" data-id="S07.resume" ${act(hidden?'revealShare':own?'mediaPauseOwn':'pause')}>${hidden?'Показать у меня':'Продолжить'}</button>`:''}</div>`:''}
   ${own?`<button class="fr-preview-label timer" ${act('previewRetry')} hidden></button>`:''}
  </article>`;
}
function mediaCapture(live){
 const source=getSource(live.source),phone=mediaPhone();
 const state=(live.paused?'Пауза · ':'Показываете · ')+source.title;
 const sound=live.sound?'Со звуком':'Без звука',sub=(live.byLink?'По ссылке · ':'')+(live.count?countName(live.count,['зритель','зрителя','зрителей']):'Зрителей нет')+' · '+sound;
 return `<div class="capture player-controls ${phone?'phPlayer':''}" data-zone="S10">
   <button class="entry" data-id="S08.host" ${act('mediaHost','','Управление своим показом')}>${frIcon('share',20)}${mediaTitle(state,sub)}</button>
   ${!phone?`<button class="secondary" data-id="Q05.mix" ${act(source.type===3?'phoneMixer30':'mediaMixer','','Микшер')}>${frIcon('tune',20)}<span>Микшер</span></button>`:''}
   ${mediaKey('S08.pause','mediaPauseOwn',live.paused?'play':'pause',live.paused?'Возобновить для всех':'Пауза изображения и звука для всех','tiny')}
   ${S.focus&&!stream()?.joined?mediaKey('S07.full','focus','restore','Вернуть панели'):''}
   <button class="red" data-id="S10.stop" ${act('stop','','Остановить показ')}>${frIcon('stop',20)}<span>Остановить показ</span></button></div>`;
}
function mediaHost(button){
 if(!S.share)return;
 const p=capture.state();
 menu(button,`<div class="popup-title">${esc(getSource(S.share.source).title)}</div>`+
  (mediaPhone()&&(!roomOpen()||S.room!==S.share.room)?option('room','Вернуться к показу','ScreenShare',S.share.room):'')+
  (mediaPhone()?option('mediaPauseOwn',S.share.paused?'Возобновить для всех':'Пауза для всех',S.share.paused?'Play':'Pause'):'')+
  option('viewers',S.share.byLink?'Зрители и ссылка':'Кто смотрит','Eye',S.share.start)+
  (S.share.callSid||S.share.byLink?'':option('invite','Пригласить зрителей','UserRoundPlus'))+
  option('revealShare',p.hidden?'Показать предпросмотр':'Скрыть предпросмотр',p.hidden?'Monitor':'EyeOff')+
  (p.hasSound?option('shareMute',p.sound?'Выключить звук источника':'Включить звук источника','Volume2'):'')+
  (p.phoneSource&&p.hasSound?option('phoneMonitor',p.phoneListening?'Выключить звук на ПК':'Включить звук на ПК','Headphones'):'')+
  option('edit','Сменить источник','ArrowRightLeft')+
  (stream()?.host===SELF?option('quality','Качество трансляции','Settings'):'')+
  option('hostQuality','Настройки трансляции','Settings')+
  option('pip','Мини-плеер','PictureInPicture2'));
}
function mediaViewer(button){
 const choices=streamChoices();
 if(choices.length>1)pickStream30();
 else shareQualityMenu(button,true);
}
function mediaVolume(button){
 if(!stream()?.joined)return;
 menu(button,`<section class="frCallMenu" data-zone="S07">
  <label class="frQuickLevel">Громкость показа<input aria-label="Громкость просмотра" type="range" class="volslide" min="0" max="100" value="${S.vol}"></label>
  ${mediaKey('S07.mute','volume',S.vol?'sound':'soundOff',S.vol?'Выключить звук эфира':'Включить звук эфира','volbtn')}
  ${option('quality','Статистика просмотра','Settings')}${option('streamSettings','Настройки плеера','Settings')}
  ${option('pip','Мини-плеер','PictureInPicture2')}
  ${streamChoices().length>1?option('screenMenu','Сменить показ','ScreenShare'):''}</section>`);
 paintVolume();
}
function mediaStrip(live,inside=false){
 if(!inside&&playerOverlay30(live))return '';
 const remote=watcher.info(),source=esc(getSource(live.source).title),name=displayName(live.host),other=streamChoices().length>1;
 const pause=mediaPhone()&&!remote?.stopped&&!remote?.paused&&!live.paused&&lostView30(live)?
  mediaKey('S07.retryStrip','resumeView30','retry','Повторить получение видео','playLocal',live.session||''):
  mediaKey('S07.pause','pause',remote?.stopped?'play':'pause',remote?.stopped?'Продолжить у меня':'На паузу у меня','playLocal');
 const full=mediaKey('S07.full','focus',S.focus?'restore':'full',S.focus?'Вернуть панели':'Во весь экран');
 const end=mediaKey('S11.end','leaveShare',mediaPhone()?'unwatch':'leaveView','Завершить просмотр','endViewing watch-end');
 if(mediaPhone())return `<div class="phPlayer player-controls" data-zone="S07">${pause}${mediaTitle(people[live.host]?.display||people[live.host]?.name,remote?.stopped?'Пауза у вас':lostView30(live)?'Нет видео':'Просмотр')}
  ${mediaKey('S07.volume','mediaVolume','sound','Звук показа')}${full}${end}</div>`;
 return `<div class="viewControls glassTools player-controls${inside?' pinnedControls30':''}" data-zone="S07">
  <div class="mediaIsland playGroup">${pause}
   <div class="soundPair">${mediaKey('S07.mute','volume',S.vol?'sound':'soundOff',S.vol?'Отключить звук показа у меня':'Вернуть звук показа','tiny volbtn')}
   <input data-id="S07.volume" aria-label="Громкость просмотра" type="range" class="volslide" min="0" max="100" value="${S.vol}"></div>
   <button class="streamOwner pset" data-id="S06.switch" ${act('mediaViewer','',other?'Сменить показ':'Настройки плеера')}><span class="cut">${inside?'':name+' · '}${source}</span>${frIcon('fold',15)}</button></div>
  <div class="mediaIsland displayGroup">
   <button class="playerStats" data-id="S07.stats" ${act('quality','','Статистика просмотра')}>${frIcon('stats',18)}<span class="fr-quality">${esc(remote?.dimensions||'Авто')}</span></button>
   ${mediaKey('S07.mini','pip','compact','Плеер поверх переписки','mini-btn')}${full}${end}
  </div></div>`;
}
function mediaMixer(){
 const key=document.getElementById(draft?'mixSetup':'mixLive');
 const box=document.getElementById('mixBox');
 if(!box||!key||!S.share&&!draft||mediaPhone()||capture.state().phoneSource||draft?.source==='phone')return;
 // The mixer stays in the host document. Its existing handlers enforce
 // source permissions, app selection, monitor shielding and audio consent.
 const look=getComputedStyle(frUI);
 for(const name of ['font','panel','fg','sub','field','accent','onAccent','raised','soft','seam','danger','alert','negative','veil','shadow','focus']){
  box.style.setProperty('--fr-'+name,look.getPropertyValue('--'+name));
 }
 box.dataset.zone='Q05';
 box.classList.add('frMixer30');
 for(const [id,title] of [['mixFind','Передавать звук программ'],['excludeFind','Исключить из передачи']]){
  const field=document.getElementById(id)?.closest('label');
  if(!field||field.querySelector('.mixHeading30'))continue;
  const label=document.createElement('span');label.className='mixHeading30';label.textContent=title;
  field.prepend(label);field.title='Поиск по списку';
 }
 for(const [id,key] of [['mixTabs','mode'],['mixRows','app'],['excludeRows','excluded'],['excludeReset','reset'],['mixDismiss','cancel'],['mixApply','save']]){
  const el=document.getElementById(id);if(el)el.dataset.id='Q05.'+key;
 }
 const close=box.querySelector('.sheet-heading [data-close]');
 if(close)close.innerHTML=frIcon('x',20);
 key.click();
 if(!box.open)toast('Микшер сейчас недоступен. Завершите выбор источника и повторите.');
}
function sharedStage(){
 const live=stream(),voice=here().kind==='voice',active=activeShow(live);
 if(S.focus&&active)return mediaTheater(live);
 const join=voice?`<div class="shared-controls">
  <button class="identity" ${act('callList')}><span class="avatar-stack">${listeners().slice(0,4).map(id=>ava(id,32)).join('')}</span>${voiceOpenChannel(S.room)?.count||0} в разговоре</button>
  <span class="grow"></span><button class="btn primary" ${act('join',S.room)}>${frIcon('head',18)}Войти в разговор</button>
  ${ib('video','Video','Войти с видео',S.room,'lobby-video')}</div>`:'';
 const header=directViewer30()||!mediaPhone()&&active&&live.joined?`<header class="stageHead soloHeading30">
  ${ava(live.host,32)}${mediaTitle(people[live.host]?.display||people[live.host]?.name||'Показ',
    (live.start?mediaTime(live.start)+' · ':'')+esc(getSource(live.source).title))}
  ${directViewer30()&&!mediaChat()?mediaKey('S07.openChat','toggleChat','chat','Открыть чат','tiny'):''}
  ${mediaKey('S07.options','soloOptions30','more','Действия с показом','tiny')}</header>`:'';
 return `<section class="studio solo mediaSolo" data-zone="S07">${header}
  ${!active?screenSelector()+player():mediaFrame(live)+(live.joined?mediaStrip(live):'')+(!mediaPhone()&&S.share?.room===S.room?mediaCapture(S.share):'')}
  ${join}</section>`;
}

// N02/V03. Keep drafts and permissions intact while presenting the ring.
let foldedRing=null;
let ringAudio30=null;
const ringWithMic30=ring=>voicePreview?.incoming?.sid===ring.sid?voicePreview.mic:ringAudio30?.sid===ring.sid?ringAudio30.mic:joinWithMic();
function mediaIncomingMarkup(ring){
 const wait=ring.waiting,masked=!!S.share||!!draft?.selected,phone=mediaPhone();
 const full=phone&&!wait;
 const who=masked?frIcon('phone',full?60:28):ava(personIndex(ring),full?104:phone?36:84);
 const guest=!!(ring.group||ring.channel||ring.redirected);
 const type=wait?(phone?'Второй вызов':'Приглашение · текущий звонок сохранится'):guest?(ring.channel?'Канал':'Разговор')+' · гости и прямой IP':ring.mesh?'Mesh · только голос':ring.video?(full?'Входящий видеозвонок':'Видео · ответ без камеры'):'Входящий звонок';
 const title=mediaTitle(masked?'Входящий звонок':ring.name,masked?'FrameRoom':type);
 const caption=wait?(phone?(S.call?.channel?'Пригласить в канал':'Подключить к разговору'):'Подключить'):'Принять';
 const take=`<button class="primary" data-id="${wait?'V03.add':'N02.accept'}" ${act(wait?'connectCaller':'accept',ring.sid,caption)} ${wait&&!voiceSeats()?'disabled':''}>${frIcon(wait?'add':'phone',20)}<span>${caption}</span></button>`;
 const reject=`<button class="red ${phone&&wait?'hangPh ico':''}" data-id="N02.decline" ${act(wait?'declineCaller':'decline',ring.sid,'Отклонить')}>${frIcon('end',20)}${phone&&wait?'':'<span>Отклонить</span>'}</button>`;
 const mic=!wait&&!guest?mediaKey('N02.mic','mediaRingMic',ringWithMic30(ring)?'mic':'mute',ringWithMic30(ring)?'Ответить без микрофона':'Ответить с микрофоном','tiny',ring.sid):'';
 const video=!wait&&!guest&&ring.video&&!ring.mesh?mediaKey('V10.input','mediaRingCamera','cam','Предпросмотр камеры','tiny',ring.sid):'';
 const detail=wait?voiceSeats()?'Друг подтвердит вход. Участники увидят имя.':'Все места заняты или идёт подключение.':
  ringWithMic30(ring)?'Ответ с микрофоном, без вашей камеры.':'Ответ без микрофона и камеры.';
 if(full)return `<div class="phoneRing30" data-zone="N02">
  <strong>FrameRoom</strong><div class="ringWho30">${who}${title}</div>
  <div class="ringOptions30">${mic}${video}<small aria-live="polite">${guest?'Перед входом вы увидите условия подключения.':detail}</small></div>
  <div class="ringButtons30">${reject}${take}</div></div>`;
 if(phone)return `<div class="phBand ringPh" data-zone="N02">${who}${title}${mic}${reject}${video}${take}</div>`;
 const withAudio=ringWithMic30(ring);
 const options=wait?detail:
  '<button class="ncStatus" data-id="N02.mic" '+act('mediaRingMic',ring.sid,withAudio?'Ответить без микрофона':'Ответить с микрофоном')+'>'+
  frIcon(withAudio?'mic':'mute',15)+(withAudio?'С микрофоном':'Без микрофона')+'</button>'+
  (video?'<button class="ncStatus" data-id="V10.input" '+act('mediaRingCamera',ring.sid,'Предпросмотр камеры')+'>'+frIcon('cam',15)+'Камера</button>':
   '<span class="ncStatus">'+frIcon('nocam',15)+'Без камеры</span>');
 return '<div data-zone="N02" '+deskCardAttrs30(true)+'>'+noticeCallFrame30({
  type:wait?'Второй вызов':ring.mesh?'Mesh · только голос':ring.video?'Видеозвонок':'Голосовой вызов',
  glow:masked?'':'<img src="'+esc(personAvatar(people[personIndex(ring)]))+'" alt="">',
  face:who,title:masked?'Входящий звонок':esc(ring.name),detail:options,decline:reject,accept:take
 })+'</div>';
}
function waitingCall(){
 const ring=voiceModel?.incoming;
 if(!ring?.waiting||!S.call)return '';
 return `<aside class="call-waiting frWaiting" role="alert" aria-label="Входящий звонок">${mediaIncomingMarkup(ring)}</aside>`;
}
function clearIncoming30(){
 if(voiceModel?.incoming?.sid!==ringAudio30?.sid)ringAudio30=null;
 foldedRing?.close?.();foldedRing?.remove();foldedRing=null;
 if(dialog.classList.contains('frIncoming')){
  if(mediaPhone())dialog.close();else dialog.removeAttribute('open');
  dialog.replaceChildren();dialog.className='';
  dialog.setAttribute('aria-labelledby','dialogTitle');dialog.removeAttribute('aria-label');
  if(S.dialog==='incoming')S.dialog=null;
 }
 layoutShare();
}
function mediaIncoming30(ring){
 if(!ring||ring.waiting||!mediaPhone()&&(ring.group||ring.channel||ring.redirected)||voicePreview?.incoming)return false;
 clearIncoming30();
 if(dialog.open){
  // Keep an open settings sheet or draft intact beneath the phone call.
  foldedRing=document.createElement(mediaPhone()?'dialog':'aside');
  foldedRing.className='frIncoming';foldedRing.setAttribute('role',mediaPhone()?'alertdialog':'alert');
  foldedRing.setAttribute('aria-label','Входящий звонок');
  foldedRing.innerHTML=mediaIncomingMarkup(ring);
  (mediaPhone()?dialog.parentElement:dialog).append(foldedRing);applyStyles(foldedRing);
  if(mediaPhone()){
   foldedRing.oncancel=e=>e.preventDefault();
   foldedRing.showModal();
  }
 }else{
  S.dialog='incoming';dialog.className='personal-incoming frIncoming';
  dialog.removeAttribute('aria-labelledby');dialog.setAttribute('aria-label','Входящий звонок');
  dialog.innerHTML=mediaIncomingMarkup(ring);applyStyles(dialog);
  // Only the desktop card leaves keyboard focus in the composer.
  if(mediaPhone())dialog.showModal();else dialog.setAttribute('open','');
 }
 layoutShare();return true;
}
function suspendIncoming30(key){
 if(key==='incoming'||!voiceModel?.incoming||(!foldedRing&&!dialog.classList.contains('frIncoming')))return;
 const ring=voiceModel.incoming;
 clearIncoming30();
 queueMicrotask(()=>{if(!signal.aborted&&voiceModel?.incoming?.sid===ring.sid)mediaIncoming30(voiceModel.incoming);});
}
listen(dialog,'close',()=>{
 const ring=voiceModel?.incoming;
 if(!dialog.open&&ring&&!signal.aborted)mediaIncoming30(ring);
});
function mediaAnswer30(sid,action){
 const ring=voiceModel?.incoming;
 if(signal.aborted||!sid||ring?.sid!==sid||ring.waiting||voiceModel.call||voicePreview?.incoming||
    !foldedRing&&!dialog.classList.contains('frIncoming'))return;
 if(action==='mic'){
  ringAudio30={sid,mic:!ringWithMic30(ring)};mediaIncoming30(ring);
  if(typeof nativeSync30==='function')nativeSync30();
  return true;
 }
 if(action==='decline'){
  clearIncoming30();voiceDeclined=sid;handledIncomingCall(ring);voiceActions.decline();return true;
 }
 if(action!=='answer'&&action!=='camera')return;
 if(dialog.open&&!dialog.classList.contains('frIncoming')){
  dismiss();
  if(dialog.open||voiceModel?.incoming?.sid!==sid)return;
 }
 clearIncoming30();
 if(action==='camera'||ring.group||ring.channel||ring.redirected){dialPreview(voiceIncomingKey,'in',ring,null,ringWithMic30(ring));return true;}
 const answered=beginVoice(voiceIncomingKey,false,ring,null,ringWithMic30(ring));
 if(!answered&&voiceModel?.incoming?.sid===ring.sid)mediaIncoming30(voiceModel.incoming);
 return answered;
}

let mediaMoveProblem='';
function mediaMoveConfirm30(other,failed=false){
 if(dialog.open||!other?.available)return;
 const phone=mediaPhone(),from=phone?'ПК':'телефоне',to=phone?'телефон':'ПК';
 const note=failed?'Не удалось подготовить переход. Разговор остался на '+from+'.':
  'До готовности разговор остаётся на '+from+'. '+(other.mic?'Разрешите доступ к микрофону.':'Микрофон останется выключенным.')+' Камеру нужно включить отдельно.';
 present('mediaMove','Переход на этот '+to,`<div class="stack" data-zone="${failed?'D04':'D02'}">
  <div class="row">${frIcon(phone?'mobile':'screen',32)}${mediaTitle('Этот '+to,other.mic?'Проверка связи и микрофона':'Проверка связи')}</div>
  <p class="note ${failed?'warn':''}">${note}</p></div>`,
  `<button class="btn secondary" data-id="${failed?'D04.cancel':'D04.deny'}" ${act('close')}>${failed?'Отмена':'Отказать'}</button>
  <button class="btn primary" id="submit" data-id="${failed?'D04.retry':'D02.grant'}" ${act('mediaGrant',other.sid)}>${failed?frIcon('retry',18)+'Повторить':other.mic?'Разрешить':'Продолжить'}</button>`,'form-sheet mediaMove30');
 dialog.dataset.moveSid=other.sid;
}
let missingMicSid30='';
const micMissing30=()=>!!missingMicSid30&&missingMicSid30===voiceModel?.call?.sid&&!voiceModel.mic&&!voiceModel.busy;
async function mediaInputSheet30(){
 if(!micMissing30()||dialog.open)return;
 present('lostInput30','Микрофон недоступен',`<div class="stack" data-zone="V08">
  <p class="note warn" role="status">Микрофон отключён. Вы можете слушать. Другой вход сам не включится.</p>
  <label>Другой вход<select id="lostInput30" data-id="V08.new" disabled></select></label>
  <small class="danger-text" role="alert" id="inputProblem30" hidden></small></div>`,
  `<button class="btn quiet" data-id="V08.listen" ${act('mediaListen')}>Только слушать</button>
  <button class="btn primary" data-id="V08.activate" disabled ${act('mediaInputSave')}>Подключить без передачи</button>`,'form-sheet detail30 inputRepair30');
 const select=$('#lostInput30',dialog),save=$('[data-do=mediaInputSave]',dialog);
 try{
  const devices=await voiceActions.devices();
  if(!select.isConnected||!micMissing30())return;
  select.add(new Option('По умолчанию в системе',''));
  for(const item of devices.inputs)select.add(new Option(item.label,item.deviceId));
  if(devices.inputs.some(d=>d.deviceId===voiceModel.settings.input))select.value=voiceModel.settings.input;
  select.disabled=save.disabled=false;
 }catch{
  if(select.isConnected)mediaInputWarning30('Не удалось получить список устройств. Откройте настройки звука.');
 }
}
function mediaInputWarning30(text){
 const notice=$('#inputProblem30',dialog);
 if(notice){notice.textContent=text;notice.hidden=false;}
}
async function mediaInputSave30(button){
 if(S.dialog!=='lostInput30'||!micMissing30())return;
 const select=$('#lostInput30',dialog),input=select.value;
 button.disabled=select.disabled=true;
 let ok=false;
 try{
  const devices=await voiceActions.devices();
  if(!select.isConnected||!micMissing30())return;
  if(input&&!devices.inputs.some(item=>item.deviceId===input))return mediaInputWarning30('Этот микрофон отключён. Выберите другой.');
  // No live input exists. Save the selected endpoint without opening it.
  ok=await voiceActions.configure({...voiceModel.settings,input});
 }catch{}
 finally{if(button.isConnected)button.disabled=select.disabled=false;}
 if(!select.isConnected||!micMissing30())return;
 if(!ok)return mediaInputWarning30('Не удалось сохранить устройство. Выберите другой микрофон.');
 missingMicSid30='';dismiss();render();toast('Вход выбран. Включите микрофон, когда будете готовы.');
}
let pendingGive30=null;
function mediaGive30(request){
 if(!request||!mediaPhone()||pendingGive30||voiceModel?.call?.sid!==request.sid||voiceModel?.giveRequest?.move!==request.move)return;
 const {sid,move}=request;
 if(dialog.open||voiceModel.incoming||signal.aborted){
  voiceActions.answerGive(sid,move,false);return;
 }
 pendingGive30={sid,move};
 present('give30','Запрос с компьютера',`<section class="stack" data-zone="D05">
  <div class="row">${frIcon('screen',20)}${mediaTitle('Связанный ПК',esc(mediaCallTitle()))}</div>
  <div class="note">Переход запрошен на ПК. До подтверждения микрофон остаётся на телефоне. Камеру включите заново.</div>
 </section>`,
 `<button class="secondary" data-id="D05.deny" ${act('close')}>Оставить здесь</button>
 <button class="primary" data-id="D05.grant" data-confirm-give>${frIcon('transfer',18)}Подтвердить</button>`,'form-sheet give30');
 $('[data-confirm-give]',dialog).onclick=()=>{
  if(S.dialog!=='give30'||pendingGive30?.move!==move||document.hidden||signal.aborted)return;
  pendingGive30=null;dismiss();
  if(!voiceActions.answerGive(sid,move,true))toast('Переход недоступен. Разговор остался здесь.');
 };
}
function declineGive30(){
 const req=pendingGive30;pendingGive30=null;
 if(req)voiceActions?.answerGive(req.sid,req.move,false);
}
function mediaTransfer30(previous,model,command){
 if(pendingGive30&&(pendingGive30.move!==model.giveRequest?.move||model.incoming)){
  declineGive30();if(S.dialog==='give30')dismiss();
 }
 if(model.giveRequest&&!pendingGive30)queueMicrotask(()=>mediaGive30(model.giveRequest));
 if(command==='inputLost'&&model.call&&!model.mic&&!model.call.mesh){
  missingMicSid30=model.call.sid;
  if(!model.incoming&&!dialog.open)queueMicrotask(()=>{if(!signal.aborted&&!voiceModel?.incoming)mediaInputSheet30();});
 }
 if(missingMicSid30&&(model.call?.sid!==missingMicSid30||model.mic||model.incoming)){
  missingMicSid30='';
  if(S.dialog==='lostInput30')dismiss();
 }
 if(S.dialog==='mediaMove'&&(!model.elsewhere?.available||model.elsewhere.sid!==dialog.dataset.moveSid||
    previous?.elsewhere?.mic!==model.elsewhere.mic||model.call||model.incoming))dismiss();
 if(previous?.taking&&!model.taking&&model.error&&model.elsewhere){
  mediaMoveProblem=model.elsewhere.sid;
  queueMicrotask(()=>{
   if(!signal.aborted&&mediaMoveProblem===model.elsewhere.sid&&voiceModel?.elsewhere?.sid===mediaMoveProblem&&!voiceModel.incoming)
    mediaMoveConfirm30(voiceModel.elsewhere,true);
  });
 }
 if(!model.elsewhere||model.taking||mediaMoveProblem!==model.elsewhere.sid)mediaMoveProblem='';
 if(model.transferred&&!previous?.transferred)toast(mediaPhone()?'Разговор перешёл на ПК.':'Разговор перешёл на телефон.');
 if(model.call?.moved&&!previous?.call?.moved)toast('Разговор на этом устройстве. Камеру можно включить отдельно.');
}
function mediaElsewhere30(other){
 const phone=mediaPhone(),taking=voiceModel.taking,failed=other.sid===mediaMoveProblem;
 const blocked=!other.available||directMesh30();
 const from=phone?'ПК':'телефоне',destination=phone?'этот телефон':'этот ПК';
 const title=failed?'Разговор остался на '+from:taking?'Готовим переход на '+destination+'…':'Разговор идёт на '+from;
 const detail=taking?'До подтверждения говорите на прежнем устройстве. Камера останется выключенной.':
  esc(other.label||'Разговор')+' · '+(directMesh30()?'Прямой Mesh · переход недоступен':!blocked?'микрофон '+(phone?'телефона':'ПК')+' выключен':'переход недоступен');
 const caption=failed?'Повторить':taking?'Подключение…':'Перейти на '+destination;
 if(phone&&!taking&&!failed)return `<button class="phBand pullPh device-take" data-id="D01.take" data-zone="D01" ${act('takeCall',other.sid,caption)} ${blocked?'disabled':''}>
   ${frIcon('transfer',20)}${mediaTitle((other.label||'Разговор')+' · разговор на ПК',!blocked?caption:'Переход недоступен')}${frIcon('next',16)}</button>`;
 return `<div class="session-strip device-call ${phone?'phBand pullPh':'phonebar'}" data-zone="${taking?'D02':failed?'D04':'D01'}" role="status">
  ${frIcon(phone?'screen':'mobile',20)}${mediaTitle(title,detail)}
  <button class="btn primary" data-id="${failed?'D04.retry':'D01.take'}" ${act('takeCall',other.sid)} ${taking||blocked?'disabled':''}>
   ${frIcon(failed?'retry':'transfer',18)}<span>${caption}</span></button>
  ${voiceModel.canCancelTake?mediaKey('D02.close','mediaCancelTake','x','Отменить переход','',other.sid):failed?mediaKey('D04.cancel','mediaHideMove','x','Скрыть ошибку'):''}
 </div>`;
}


// Keep a pinned route pinned. Retry only asks the current transport to
// resume discovery and refresh its existing voice links.
function relayRequired30(){
 const paths=api.transportSettings?.();
 return !!paths&&(paths.locked||paths.mode==='turn');
}
function relayNotice30(){
 if(!relayRequired30()||dialog.open||host.hidden||signal.aborted||voiceModel?.incoming)return;
 const sid=voiceModel?.call?.sid;
 present('relayNotice30','Ретранслятор TURN недоступен',
  '<div class="note warn" role="alert" data-zone="P03">Связь прервана. IP остаётся скрыт от участников. Проверим только через TURN. Прямого подключения не будет.</div>',
  '<button class="btn quiet" '+act('close')+'>Отмена</button><button class="btn primary" data-id="P03.retry">'+frIcon('retry',18)+'Повторить через TURN</button>','form-sheet relayNotice30');
 $('[data-id="P03.retry"]',dialog).onclick=()=>{
  if(S.dialog!=='relayNotice30'||signal.aborted)return;
  dismiss();
  if(!relayRequired30())return;
  api.testLink?.();
  if(sid&&voiceModel?.call?.sid===sid)voiceActions?.retryPath?.(sid);
 };
}
function relayUpdate30(model,previous){
 if(S.dialog==='relayNotice30'&&(model.incoming||!relayRequired30()||model.call?.phase==='active'&&!mediaRecovering()))dismiss();
 if(!model.error||model.error===previous?.error||model.incoming||!relayRequired30())return;
 if(/TURN|связь прерва|связь потеря|нет соединения|не удалось подключить|не удалось восстановить/i.test(model.error)){
  queueMicrotask(()=>{if(voiceModel?.error===model.error)relayNotice30();});
 }
}
