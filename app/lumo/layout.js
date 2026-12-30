const modulesInfo={chats:['Чаты','MessageCircleMore'],calls:['Звонки','Phone'],channels:['Группы','Hash'],account:['Профиль','UserRound'],friends:['Друзья','UsersRound']};
const roomOpen=()=>S.view==='room';
const surfaceCall=()=>roomOpen()&&inCall()&&!S.miniCall&&!pendingDial30();
function section(){
 if(!roomOpen())return S.view;
 if(surfaceCall()&&S.call.channel)return 'channels';
 return isPrivate()?'chats':'channels';
}
const hasSideChat=()=>roomOpen()&&(surfaceCall()||!!stream()||!!here().guest);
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
 else if(r.g!=null){selectedGroup30=r.g;S.expanded.add(r.g);S.lastChannel=key}
 else{S.activeThread=key;if(!recent.includes(key))promote(key);if(S.folder==='new'||S.folder==='group'&&r.kind!=='group'||S.folder==='direct'&&r.kind!=='direct')S.folder='all'}
 if(r.kind==='direct')wakeMesh(r.dm);
 else if(!r.guest&&!same)groupRoles30.dial(roleGroup30(r));
 render({top:true,reveal:true,bottom:true});
}
function navigate(v,pip=false){
 if(v==='live')v='channels';
 if(v==='chats'&&frMobile){showList30(v);return;}
 if(v==='chats'){if(innerWidth<=980){showList30('chats')}else if(rooms[S.activeThread])room(S.activeThread,!!S.call);else{dismiss();stopAudio();S.view='chats';S.drawer=false;S.focus=false;render()}return}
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
function meshButton(id){
 if(!meshPerson(id)||!meshAvailable())return '';
 const phase=api.mesh(people[id].uid).state().phase;
 const label=phase==='closed'?(meshSaved(id)?'Подключиться к другу':'Подключить друга по QR'):
  phase==='reconnecting'?'Восстанавливаем связь · Диагностика':'Состояние связи Mesh';
 return ib('meshTalk','Smartphone',label,id);
}
function sessionStrip(){
 const ring=ringBar30();if(ring)return ring;
 if(frMobile&&typeof mediaPhoneBand==='function')return mediaPhoneBand();
 const other=voiceModel?.elsewhere;
 if(other&&!S.call&&typeof mediaElsewhere30==='function')return mediaElsewhere30(other);
 if(other&&!S.call){
  const phone=!!window.frameRoomAndroid;
  const label=phone?'Перейти на этот телефон':'Перейти на этот ПК';
  return `<div class="session-strip device-call" role="status"><span class="session-context">
   <small>${other.channel?'Канал':'Звонок'} ${phone?'на ПК':'на телефоне'}</small>
   <b class="truncate">${esc(other.label||'Разговор')}</b></span>
   <button class="btn primary" ${act('takeCall',other.sid)} ${voiceModel.taking||!other.available?'disabled':''}>
   ${voiceModel.taking?'Подключение…':other.available?label:'Переход недоступен'}</button></div>`;
 }
 const call=railAct()&&(frMobile||innerWidth<=980||!['channels','chats'].includes(section())),share=S.share&&(!roomOpen()||S.share.room!==S.room);
 if(!call&&!share)return '';
 if(call&&!share&&!frMobile&&innerWidth<=980&&roomOpen()&&section()==='chats'&&!S.drawer){
  const key=mediaKey;
  return `<div class="compactBar compactCall30" data-zone="V07">
   <button class="entry grow" data-id="V07.return" ${act('room',S.call.key,'Вернуться в разговор')}>
    ${frIcon(mediaSending()?'wave':'mute',18)}<span class="sessionText"><small class="cut">${esc(mediaMicLabel(true))}</small>
    <span class="voiceInfo"><b class="cut">${esc(mediaCallTitle())}</b>${mediaTime(S.call.start)}</span></span></button>
   <div class="controls">
    ${key('V07.mic','mic',mediaMicIcon30(),mediaMicTip(),mediaSending()?'green':'')}
    ${key('V07.head','ears',S.ears?'head':'quiet',mediaHeadTip(),S.ears?'green':'')}
    ${meshCall()?'':key('V07.cam','cam',S.cam?'cam':'nocam',S.cam?'Выключить камеру':'Предпросмотр камеры',S.cam?'sel':'')+
     (!S.share?key('V07.share','mediaShare','share','Показать экран'):'')+
     key('V07.invite','voiceInvite','add','Пригласить в разговор','','',!inviteAvailable30())}
    ${key('V07.options','mediaOptions','more','Действия разговора')}
    ${key('V06.exit','leave','end',mediaEnd(),'red')}
   </div></div>`;
 }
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
 if(frMobile)syncReading30();
 rememberReading30();
 releaseReading30();
 const prev=$('.history'),past=prev?.scrollTop||0,atBottom=!prev||prev.scrollHeight-prev.clientHeight-past<32;
 const pos=$('.side-scroll')?.scrollTop||0,oldPage=$('.catalog')?.scrollTop||0;
 const typing=root.activeElement?.id==='compose',caret=typing?$('#compose').selectionStart:0;
 const profileFocus=root.activeElement?.matches('.rail-profile button:focus-visible')&&root.activeElement.dataset;
 const anchor=!popup.hidden&&!opts.top&&lastPopup?.dataset;
 if(!anchor)closePopup();hideTip();
 const inside=roomOpen(),call=surfaceCall(),side=call?!S.focus:['chats','channels'].includes(section());
 document.title='FrameRoom — '+(inside?here().name:modulesInfo[S.view][0]);
 host.dataset.theme=S.dark?'night':'day';
 app.innerHTML=surface30(inside,call,side);
 if($('.catalog'))$('.catalog').scrollTop=opts.top?0:oldPage;
 if(profileFocus&&!opts.top&&!dialog.open)$$('.rail-profile button').find(b=>
  b.dataset.do===profileFocus.do&&b.dataset.val===profileFocus.val)?.focus({preventScroll:true});
 if($('.side-scroll'))$('.side-scroll').scrollTop=opts.top&&!opts.reveal?0:pos;
 if(opts.reveal) $('.thread-row.active,.channel.active')?.scrollIntoView({block:'nearest'});
 const area=$('#compose'),h=$('.history');
 if(area){saveDraft(area);updateSend();if(typing&&!opts.top){area.focus({preventScroll:true});area.setSelectionRange(caret,caret)}}
 mentions.render(area);
 // Reserve any offline notice before restoring the bottom of the thread.
 networkHint30();updateDelivery30();
 if(h)restoreReading30(h,opts,atBottom,past);else unreadStart30=null;
 refreshAudio();renderShare();renderVoice();applyStyles(root);if(people[SELF]?.uid)markRead();
 if(anchor&&messageAnchor30){
  const {key,index,item}=messageAnchor30;
  const row=key===S.room&&item&&here()?.messages[index]===item?$('#m-'+index,app):null;
  if(row&&h){
   lastPopup=frMobile?row:$('[data-do="messageMenu30"]',row)||row;
   messageAnchor30.top=h.scrollTop;
   position(popup,lastPopup);
  }else closePopup();
 }else if(anchor&&$('.channel-alerts',popup)){
  restoreChannelAlerts(anchor);
 }else if(anchor&&anchor.do!=='participant'){
  lastPopup=$$('[data-do]',app).find(b=>b.dataset.do===anchor.do&&b.dataset.val===anchor.val&&b.getClientRects().length);
  if(lastPopup)position(popup,lastPopup);else closePopup();
 }
 syncParticipantMenu();
 refreshProfilePresence();
 bindView30();
 journalViewChanged();
}
