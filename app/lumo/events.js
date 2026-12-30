function dispatch(button){
 const {do:a,val:v=''}=button.dataset,n=+v;
 if(['smile','newCall'].includes(a))shortMenuAnchor30=button.getBoundingClientRect();
 if(popup.contains(button))closePopup();
 hideTip();
 if(a==='missed'&&button.getAttribute('aria-pressed')==='true')return;
 if(typeof videoLinks30!=='undefined'&&videoLinks30.action(a,v,button))return;
 if(deviceAction(a,v,button)||backupAction(a,button)||soundAction(a,v,button))return;
 if(!people[SELF].uid&&['addfriend','composeChat','newgroup','newCall','copyCode','soundSettings','alerts'].includes(a))return editIdentity();
 if(meshOnly&&a==='composeChat'){
  if(!friends.length){dismiss();openMeshTalk();}
  else navigate('friends');
  return;
 }
 if(a==='makeThread'&&S.selected.size>1&&[...S.selected].some(meshPerson))
  return toast('С участником Mesh пока доступен только личный чат.');
 if(typeof navAction30==='function'&&navAction30(a,v,button))return;
 if(channelAction(a,v,button)||voiceAction(a,v,button)||shareAction(a,v,button)||conversationAction(a,v,button)||extraAction(a,v,button))return;
 switch(a){
 case 'close':dismiss();break;
 case 'navigate':navigate(v);break;
 case 'room':room(v,false,!!button.closest('#results')&&rooms[v]?.kind==='voice');break;
 case 'collapse':S.drawer=!S.drawer;render();break;
 case 'expand':S.expanded.has(n)?S.expanded.delete(n):S.expanded.add(n);render();break;
 case 'profile':showProfile(n,!!button.closest('.avatarBtn,.dcPerson'));break;
 case 'setPresence':choosePresence(button,v);break;
 case 'filter':S.filter=v;render();break;
 case 'theme':case 'paper':case 'hideSound':case 'reduce':{
  const field=a==='theme'?'dark':a;S[field]=!S[field];saveAppearance();
  button.setAttribute('aria-checked',S[field]);$('.toggle',button)?.classList.toggle('on',S[field]);render();break;
 }
 case 'toggleChat':if(here()?.guest)break;resetRecording();if(surfaceCall())S.callChat=!S.callChat;else S.chat=!S.chat;render({bottom:true});break;
 case 'settings':settings();break;
 case 'mobileUpdates':mobileUpdates?.open();break;
 case 'deferMobile30':mobileUpdates?.defer();break;
 case 'mobileUpdate':mobileUpdates?.request(v);break;
 case 'accountHome':dismiss();S.drawer=false;S.view='chats';render({top:true});break;
 case 'linkedDesktop':
  if(meshOnly||api.voice()?.busy()||recording||S.writing||api.state().phase!=='idle'||api.state().watching)
    return toast('Сначала завершите разговор, запись или показ.');
  dismiss();
  if(!canRestartLumo())return toast('Дождитесь сохранения переписки и попробуйте ещё раз.');
  if(people[SELF].uid)return toast('На этом устройстве уже открыт аккаунт.');
  openAccountLogin();break;
 case 'developer':showTransportSettings();break;
 case 'refreshPaths':{
  const state=api.transportSettings?.();
  if(state?.discovery==='retry'&&(state.locked||state.mode==='turn')){
   dismiss();relayNotice30();
  }else{api.testLink();refreshPaths();}
  break;
 }
 case 'testNotice':if(api.state().alerts)window.FrameAndroid?.testNotice?.();break;
 case 'meshTalk':dismiss();openMeshTalk(n);break;
 case 'switchMesh':switchMesh();break;
 case 'soundSettings':dismiss();voiceSettings();break;
 case 'setup':editIdentity();break;
 case 'avatar':faceSelected30=true;selectAvatar(n);break;
 case 'pickAvatar':$('#avatarFile').click();break;
 case 'clearAvatar':faceSelected30=false;selectAvatar(editFace);break;
 case 'cropReset':avatarCrop?.reset();break;
 case 'cropCancel':finishAvatarCrop(false);break;
 case 'cropUse':finishAvatarCrop(true);break;
 case 'saveIdentity':saveIdentity();break;
 case 'copyCode':copyCode();break;
 case 'approveFriend':verifyFriend30(n);break;
 case 'rejectFriend':api.reject(people[n].uid);break;
 case 'removeFriend':dismiss();api.remove(people[n].uid);break;
 case 'friendInbox':requests();break;
 case 'callSettings':window.FrameAndroid?.callSettings?.(v||'full');break;
 case 'callGuide':showCallGuide(true);break;
 case 'guideAll':guideFlag('notifications.2',true);enableGuidedAlerts(true);break;
 case 'guideEnable':guideFlag('notifications.2',true);enableGuidedAlerts();break;
 case 'pushToggle':backgroundDelivery.toggle();break;
 case 'guideXiaomi':guideFlag('xiaomi',true);showCallGuide();break;
 case 'guideDone':guideFlag('notifications.2',true);guideFlag('done',true);dismiss();break;
 case 'phoneQuick':case 'phoneShares':case 'phoneCaller':case 'phoneChannels':case 'phonePreview':{
  const on=!api.state()[a];
  api[a](on);button.setAttribute('aria-checked',on);$('.toggle',button)?.classList.toggle('on',on);
  if(a==='phonePreview'){
   const quick=$('[data-do=phoneQuick]',dialog);
   if(quick)quick.hidden=!on;
  }
  if(a==='phonePreview'&&$('.lock-preview',dialog)){
   $('.lock-preview',dialog).hidden=!on;$('#lockPreview',dialog).value=api.state().phoneLock;
  }
  break;
 }
 case 'alerts':dismiss();document.getElementById('notifyMe').click();break;
 case 'legacy':
  if(v==='showPhone'&&!frMobile){phoneSettings30(false);break;}
  if(v==='updatesButton'&&!frMobile&&desktopUpdates30())break;
  if(['desktopTray','updatesButton','showPhone'].includes(v)){
   dismiss();document.getElementById(v).click();
  }
  break;
 case 'access':openAccess();break;
 case 'accessHistory':openAccessHistory();break;
 case 'confirmClear30':
  if(S.dialog==='access')present('clearLog30','Очистить историю доступа?','<div class="note">Будут удалены только записи на этом устройстве. Подключённые устройства и права доступа сохранятся.</div>',actions('clearLocal30','Очистить',false,'access','red'),'form-sheet','access');
  break;
 case 'clearLocal30':
  if(S.dialog==='clearLog30'){api.security.clear();openAccess();}
  break;
 case 'accessClear':api.security.clear();openAccessHistory();break;
 case 'accessPin':api.security.editPin('edit');break;
 case 'accessRemovePin':if(api.security.snapshot().pin)api.security.editPin('remove');break;
 case 'accessLock':api.security.lock();break;
 case 'posterPreference':chatStore.posters?.toggle();openAccess();break;
 case 'accessPrivate':{
  const snapshot=api.security.snapshot();
  if(snapshot.canEdit&&api.security.privateOnly){
   api.security.privateOnly(!snapshot.privateOnly);openAccess();
   if(api.security.snapshot().privateOnly===snapshot.privateOnly)toast('Не удалось изменить приватный режим.');
  }
  break;
 }
 case 'accessRelay':{
  const next=!api.security.snapshot().relay;api.security.relay(next);openAccess();
  if(api.security.snapshot().relay!==next)toast('Не удалось изменить режим соединения.');
  break;
 }
 case 'distribution':distributionSettings();break;
 case 'accessHelp':document.getElementById('relayHelp').click();distributionSettings();break;
 case 'search':searchBox30();break;
 case 'channels':present('list',groupName(n),'<div class="picker-list scroll">'+channelResults('','room',n)+'</div>',`<button class="btn quiet" ${act('newchannel',n)}>${icon('Plus',17)}Новый канал</button>`,'picker');break;
 case 'addfriend':
  if(meshOnly&&meshAvailable()){dismiss();openMeshTalk(0,true);}
  else editName(a,n);
  break;
 case 'newgroup':case 'newchannel':editName(a,n);break;
 case 'saveName':create();break;
 case 'select':S.selected.has(n)?S.selected.delete(n):S.selected.add(n);$('.checkbox',button).outerHTML=selectLine(n,S.selected.has(n));if(button.hasAttribute('aria-pressed'))button.setAttribute('aria-pressed',String(S.selected.has(n)));selectionCount();break;


 }
}
listen(root,'click',e=>{
 const button=e.target.closest('[data-do]');
 if(button){if(!popup.hidden&&button!==lastPopup&&!popup.contains(button))closePopup();dispatch(button);return}
 if(!popup.contains(e.target))closePopup();
 if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss()}
});
listen(root,'contextmenu',e=>{
 const channel=e.target.closest('.channel-row[data-channel-key]');
 if(channel&&canSetChannelAlerts(channel.dataset.channelKey)){
  e.preventDefault();showChannelAlerts(channel.querySelector('.jump'),channel.dataset.channelKey);return;
 }
 const cover=e.target.closest('.groupCover, .phGroupTitle');
 if(cover&&!dialog.open){
  const btn=$('[data-do=groupMenu30]',cover);
  if(btn&&canMuteGroup(groups[+btn.dataset.val])){e.preventDefault();showGroupAlerts(btn,+btn.dataset.val);return;}
 }
 const group=e.target.closest('.group-head,.group-card>header');
 if(group&&!dialog.open){
  const bell=$('[data-do=groupAlerts]',group);
  if(bell){e.preventDefault();showGroupAlerts(bell,+bell.dataset.val);return;}
 }
 const button=e.target.closest('.my-face');
 if(!button||!people[SELF].uid||dialog.open)return;
 e.preventDefault();quickPresence(button);
});
listen(root,'dblclick',e=>{
 if(!e.button&&e.target.closest('.fr-player')&&!e.target.closest('button,input,.player-controls,.onair,.paused-overlay'))toggleFull();
});
dialog.addEventListener('cancel',e=>{
 e.preventDefault();
 if(window.frameRoomAndroid&&S.dialog==='incoming'&&dialog.classList.contains('personal-incoming'))return;
 dismiss();
});
// An encrypted draft normally waits for a pause in typing. Start its write
// as soon as the user leaves the editor, before navigation or a reload.
listen(root,'focusout',e=>{
 if(e.target.id==='compose'&&!chatStore.canRestart())chatStore.commit();
});
listen(root,'paste',e=>{
 if(e.target.id!=='compose'||dialog.open||host.hidden||!e.clipboardData)return;
 const files=Array.from(e.clipboardData.files||[]);
 const image=files.find(file=>chatStore.images.includes(file.type))||
  Array.from(e.clipboardData.items||[]).find(item=>item.kind==='file'&&chatStore.images.includes(item.type))?.getAsFile()||
  files.find(file=>/\.(png|jpe?g|webp|gif)$/i.test(file.name));
 if(!image)return;
 e.preventDefault();pasteScreenshot(image);
});
listen(root,'input',e=>{
 const t=e.target,v=t.value;
 if(t.id==='nickname'){validateIdentity();return}
 if(soundInput(t)||voiceInput(t)||shareInput(t))return;
 if(t.id==='newName')validate();
 if(t.id==='compose'){saveDraft(t);updateSend()}
 if(t.id==='query'&&['findText','newCall'].includes(S.dialog))return;
 if(t.id==='query'&&S.dialog==='compose'){refreshCompose();return}
 if(t.id==='logQuery'){
  S.search=v;const template=document.createElement('template');template.innerHTML=journal();
  const list=$('.logHistory');$('.frequent')?.remove();
  const quick=$('.frequent',template.content);if(quick)list.before(quick);
  list.replaceWith($('.logHistory',template.content));applyStyles(app);return;
 }
 if(t.id==='filter'){S.search=v;$('#friendList').innerHTML=friendResults()}
 if(t.id==='query'&&S.dialog==='voiceInvite')return;
 if(t.id==='query'&&$('#results'))$('#results').innerHTML=S.dialog==='channels'?channelResults(v,'target'):S.dialog==='search'?searchAll(v):pickList(v);
});

listen(root,'change',e=>{
 const t=e.target;
 if(t.id==='avatarFile')return readAvatar(t);
 if(t.id==='lockPreview'&&['uiSounds','settings'].includes(S.dialog))return api.phoneLock(t.value);
 if(t.id==='defaultQuality'){S.defaultQuality=+t.value;saveAppearance();return}
 if(!voiceInput(t))shareInput(t);
});
listen(window,'keydown',e=>{
 if(host.hidden||document.querySelector('#frame-connect')?.shadowRoot?.querySelector('dialog[open]')||document.querySelector('dialog[open]')||e.defaultPrevented||e.isComposing)return;
 if(e.key==='Escape'&&!dialog.open&&popup.hidden&&typeof videoLinks30!=='undefined'&&videoLinks30.close()){
  e.preventDefault();e.stopPropagation();return;
 }
 if(e.key==='F11'){
  if(!dialog.open&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&
    (S.focus||roomOpen()&&(activeShow(stream())||surfaceCall()))){
   e.preventDefault();e.stopPropagation();toggleFull();
  }
  return;
 }
 if(e.ctrlKey&&['Space','F10'].includes(e.code))return;
 const target=e.composedPath()[0];if(!target?.matches)return;
 if(!dialog.open&&channelAlertKeys(e,target))return;
 if(target.matches('.my-face')&&people[SELF].uid&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){
  e.preventDefault();e.stopPropagation();quickPresence(target);return;
 }
 if(target.dataset.do==='setPresence'&&!e.altKey&&!e.metaKey&&!e.ctrlKey){
  if(e.key==='Escape'&&popup.contains(target)){
   e.preventDefault();e.stopPropagation();closePopup();$('.my-face')?.focus();return;
  }
  if(['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'].includes(e.key)){
   e.preventDefault();e.stopPropagation();
   const choices=$$('button',target.closest('.presence-options'));
   const delta=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1;
   const i=e.key==='Home'?0:e.key==='End'?choices.length-1:(choices.indexOf(target)+delta+choices.length)%choices.length;
   choices[i].focus();choosePresence(choices[i],choices[i].dataset.val);return;
  }
 }
 if(target.id==='compose'&&mentions.key(e,target))return;
 if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'||e.code==='Space'||e.code==='KeyF')e.stopPropagation();
 if(e.key==='Escape'){
 if(dialog.open)return;
 if(!popup.hidden){closePopup();return}
 if(S.focus){e.preventDefault();e.stopPropagation();toggleFull();}
 else if(S.info){S.info=false;render()}
 else if(S.writing){resetRecording();render()}
 else if(surfaceCall()&&S.callChat){S.callChat=false;render()}
 else if(S.drawer){S.drawer=false;render()}
 else if(S.pip){S.pip=false;render()}
 else if(S.replies[S.room]!==undefined){cancelReply()}
 else if(innerWidth<900&&S.chat&&hasSideChat()){S.chat=false;render()}
 return;
 }
 if(dialog.open){
 if(e.key==='Enter'&&target.id==='nickname'){e.preventDefault();saveIdentity()}
 if(e.key==='Enter'&&target.id==='newName'){e.preventDefault();create()}
 if(e.key==='Enter'&&target.id==='threadName'&&!$('#submit').disabled){e.preventDefault();$('#submit').click()}
 if(e.key==='Enter'&&target.id==='query'&&S.dialog!=='newCall'){e.preventDefault();$('#results button')?.click()}
 return;
 }
 if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'){e.preventDefault();searchBox30();return}

 if(target.id==='compose'&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendMessage();return}
 if(target.matches('input,select,textarea')||e.ctrlKey||e.metaKey||e.altKey||e.repeat)return;
 if(e.code==='KeyV'&&S.call)toggleVideo();
 if(e.code==='KeyM'&&S.call)toggleMic();
 if(e.code==='KeyF')toggleFull();
 if(e.code==='Space'&&S.view==='room'&&stream()&&!target.closest('button')){e.preventDefault();togglePause()}
},true);
listen(root,'pointerover',e=>{
 const b=e.target.closest('[data-tip]');if(!b||dialog.open||!popup.hidden)return;
 clearTimeout(hintTimer);hoverButton=b;hintTimer=setTimeout(()=>{if(root.contains(b)&&b.matches(':hover')&&!dialog.open&&popup.hidden){
 hint.textContent=b.dataset.tip;hint.hidden=false;position(hint,b,true)}},520)
});
listen(root,'pointerout',e=>{
 if(hoverButton&&!hoverButton.contains(e.relatedTarget)){clearTimeout(hintTimer);hideTip();hoverButton=null}
});
listen(root,'scroll',e=>{
 // Rendering replaces the sidebar and restores its scroll position. A
 // scroll in the message history also leaves the participant row in place.
 if(!popup.hidden&&!popup.contains(e.target)){
  const m=participantMenu;
  if(messageAnchor30){
   if(e.target.contains(lastPopup)&&Math.abs(e.target.scrollTop-messageAnchor30.top)>1)closePopup();
  }else if($('.channel-alerts',popup)){
   if(e.target.contains(lastPopup)&&e.target.scrollTop!==alertScroll)closePopup();
  }else if(!m?.sidebar||e.target.contains(m.anchor)&&e.target.scrollTop!==m.scrollTop)closePopup();
 }
 hideTip();
},true);

listen(window,'resize',()=>{
 if(innerWidth>1230&&S.drawer){S.drawer=false;render()}
 hideTip();closePopup();
});
let compact=innerWidth<950;
listen(window,'resize',()=>{if(compact!==(innerWidth<950)){compact=innerWidth<950;if(!surfaceCall()&&!hasSideChat()&&(here()?.kind!=='voice'||compact))S.chat=!compact;render({bottom:true})}});
