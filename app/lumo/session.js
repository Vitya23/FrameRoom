// Only presentation values from local templates. Keep the desktop CSP
// restrictive, including the ban on inline style attributes.
function applyStyles(container){
 for(const el of $$('[data-lumo-style]',container)){
  const [key,value]=el.dataset.lumoStyle.split(':');
  el.removeAttribute('data-lumo-style');
  if(['--person','--size','--cols','--fraction','--clip','height'].includes(key)&&value&&!/[;{}]/.test(value)){
   el.style.setProperty(key,value);
   // Recreated message rows stay in phase with the same friend's avatar.
   if(key==='--clip'&&/^[1-9]\d{2,3}ms$/.test(value)){
    avatarStudio3.observePortrait(el.closest('.loop30'));
    const ms=parseInt(value,10),delay=-(performance.now()%ms);
    el.style.animationDelay=delay+'ms';
    // Old cards have only eight stills. Crossfade consecutive samples locally
    // until the owner saves a higher frame count from their original GIF.
    if(ms>1000&&el.parentElement?.matches('.loop30[data-frames="8"]')&&!el.nextElementSibling){
     const next=el.cloneNode(false);
     next.className='blend30';next.style.animationDelay=(delay-ms/8)+'ms,'+delay+'ms';
     el.after(next);
    }
   }
  }
 }
}
const appearance=['paper','dark','reduce','hideSound','defaultQuality','sounds'];
function saveAppearance(){
 api.savePreferences({...api.preferences?.(),...Object.fromEntries(appearance.map(k=>[k,S[k]]))});
}
function requests(){navigate('friends');S.filter='sent';render();}
const oldPanel=document.getElementById('app');
let fingerprint='',scheduled=false;
function update(){
 if(signal.aborted||scheduled)return;
 scheduled=true;
 queueMicrotask(()=>{
  scheduled=false;if(signal.aborted)return;
  const s=api.snapshot(),key=JSON.stringify([s.me,api.avatars.version,s.online,s.discovery,s.people,s.voice.channels,s.offers,s.callOffers,s.callViewers,s.voiceSid,s.host,s.grant,s.count,s.phase,s.paused,s.watchingCount,s.alerts]);
  if(key===fingerprint)return;
  fingerprint=key;
  updateContacts(s);soundPresence();chatOnline();backgroundDelivery.refresh();api.devices?.changed();
  if(!host.hidden)render();
 });
}
const layoutChanges=new MutationObserver(rows=>{
 if(rows.some(row=>Array.from(row.removedNodes).some(node=>node.nodeType===1)))avatarStudio3.releasePortraits();
 if(rows.some(row=>Array.from(row.addedNodes).some(node=>node.nodeType===1)))applyStyles(root);
});
let meshSession=null,meshChange=null;
const meshOnly=!window.frameRoomFriends&&(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true);
const meshAvailable=()=>!window.frameRoomFriends&&window.frameRoomConnect&&window.FrameConnect&&api.openMesh&&people[SELF]?.uid;
const meshSaved=id=>meshOnly&&api.meshSaved?.(people[id]?.uid);
const preferredMesh=()=>people[rooms[S.activeThread]?.dm]?.uid;
const meshPeer=()=>meshSession?.state().peer?.id;
const meshMic=()=>!recording&&!S.writing&&!api.state().watching&&api.state().phase==='idle';
const canStartMesh=()=>meshMic()&&!api.voice()?.busy()&&!S.call;
function startMesh(id,automatic){
 meshSession=api.openMesh({
  css:'stream/connect.css',dark:S.dark,canUseMic:meshMic,automatic,preferred:preferredMesh,
  expectedId:id?people[id].uid:'',expected:id?people[id].name:'',
  ready(uid){
   if(signal.aborted)return;
   updateContacts(api.snapshot());chatOnline();
   // Receiving presence or pending messages must never select a different
   // conversation or mark that conversation as read.
   if(automatic)return;
   const index=byUid.get(uid);
   if(friends.includes(index))room(dm(index));
  },
  queued:()=>chatStore.queued(meshPeer()),
  onClose(reason,retry){
   meshSession=null;
   if(signal.aborted)return;
   if(retry===true)queueMicrotask(()=>wakeMesh());
   else if(reason)toast(reason);
  }
 });
}
function wakeMesh(id=0){
 if(signal.aborted||!meshOnly||!meshAvailable()||(id?!meshSaved(id):!friends.some(meshSaved)))return false;
 if(!meshSession){
  if(!canStartMesh())return false;
  // A suspended or unavailable native transport must not prevent sign-in.
  try{startMesh(0,true);}catch{return false;}
 }
 const state=meshSession?.state();
 if(!state?.automatic||state.phase==='online')return false;
 if(id)meshSession.wake?.(people[id].uid);
 return true;
}
function openMeshTalk(id=0,invite=false){
 if(!meshAvailable()||id&&(!people[id]?.uid||!friends.includes(id)))return;
 const peer=meshPeer();
 if(peer&&!invite&&(!id||peer===people[id].uid))return meshSession.details();
 if(!canStartMesh())return toast('Сначала завершите текущий звонок, запись или трансляцию.');
 if(peer){
  // An active connection is replaced only after explicit confirmation.
  meshChange={peer,id};
  return present('switchMesh','Сменить подключение?',
   `<p class="hint">Связь с «${esc(people[byUid.get(peer)]?.name||'Друг')}» закроется. Переписка сохранится.</p>`,
   actions('switchMesh','Продолжить'),'form-sheet');
 }
 if(id&&wakeMesh(id))return toast('Ищем друга. Откройте FrameRoom на обоих устройствах.');
 if(meshSession){
  if(!meshSession.state().automatic)return meshSession.details();
  meshSession.close();
 }
 startMesh(id,false);
}
function switchMesh(){
 const change=meshChange;meshChange=null;dismiss();
 if(!change||meshPeer()!==change.peer)return;
 if(!canStartMesh())return toast('Сначала завершите текущий звонок, запись или трансляцию.');
 meshSession.close();
 openMeshTalk(change.id);
}
const canRestartLumo=()=>(!meshSession||meshSession.state().automatic&&meshSession.state().call==='idle')&&
 !dialog.open&&!recording&&!posting.size&&!S.call&&!voiceModel?.incoming&&!backgroundDelivery.dialing()&&
 !Object.keys(S.pendingFile).length&&chatStore.canRestart()&&(typeof videoLinks30==='undefined'||!videoLinks30.playing());
function androidBack(){
 if(typeof foldedRing!=='undefined'&&foldedRing?.open)return true;
 if(frUI.querySelector('.frStartup[open]')&&typeof stopLaunch3==='function'&&stopLaunch3())return true;
 if(dialog.open){dialog.dispatchEvent(new Event('cancel',{cancelable:true}));return true;}
 if(!popup.hidden){closePopup();return true;}
 if(typeof videoLinks30!=='undefined'&&videoLinks30.close())return true;
 if(S.focus){toggleFull();return true;}
 if(S.info){S.info=false;render();return true;}
 if(S.drawer){
  if(roomOpen()&&isPrivate()){
   if(!S.call)return false;
   room(S.call.key);return true;
  }
  S.drawer=false;render();return true;
 }
 if(surfaceCall()){room(S.call.key,true);return true;}
 if(roomOpen()){showList30(section());return true;}
 if(S.view!=='chats'){navigate('chats');return true;}
 return false;
}
function destroy(){
 if(signal.aborted)return;
 if(window.FrameRoomBack===androidBack){window.FrameAndroid?.replyReady?.(null);delete window.FrameRoomBack;}
 if(window.FrameLumoCanRestart===canRestartLumo)delete window.FrameLumoCanRestart;
 if(window.FrameLumoPrepareExit===backgroundDelivery.history.prepareExit)delete window.FrameLumoPrepareExit;
 meshSession?.close();meshSession=null;
 clearAvatarCrop();clearSoundEdit();clearDevices();api.clearChannelNotice?.();destroySounds();backgroundDelivery.destroy();
 abortController.abort();layoutChanges.disconnect();
 clearInterval(clockTimer);clearTimeout(hintTimer);clearTimeout(toastTimer);clearTimeout(threadRefresh30);
 if(dialog.open)dialog.close();
 api.voice()?.surface(null);voiceDispose();destroyShare();
 // Cover the gap while replacing a profile or reloading after a lock.
 document.body.setAttribute('data-fr-starting','');
 oldPanel.inert=false;document.body.removeAttribute('data-lumo');
 host.remove();
 return destroyMessages();
}
const clockTimer=setInterval(()=>{if(!host.hidden&&!document.hidden){times();if(S.call)refreshVoiceHealth30();refreshPaths();mobileUpdates?.refresh();}},1000);
try{
 const prefs=api.preferences();
 for(const k of appearance)if(typeof prefs[k]===typeof S[k])S[k]=prefs[k];
 if(!qualities[S.defaultQuality])S.defaultQuality=1;
 updateContacts(api.snapshot());
 if(typeof initAppearance3==="function")initAppearance3(prefs);
 await Promise.all([styled,initMessages()]);
 if((desktop30||window.frameRoomAndroid)&&people[SELF]?.uid)await deskLoadPreferences30();
 if(people[SELF]?.uid)await loadSoundChoices();
 await backgroundDelivery.init();
 scheduleChannelAlerts();
 if(rooms[S.activeThread]){S.room=S.activeThread;S.view='room';}
 else if(friends.length){S.room=S.activeThread=dm(friends[0]);promote(S.room);S.view='room';}
 if(frMobile&&S.view==='room')S.view='chats';
 layoutChanges.observe(root,{childList:true,subtree:true});
 oldPanel.inert=true;document.body.setAttribute('data-lumo','');
 host.hidden=false;
 api.voice()?.surface(voiceUpdate);
 render({bottom:true});
 document.fonts.ready.then(()=>{const h=$('.history');if(h&&!signal.aborted)h.scrollTop=h.scrollHeight});
 window.FrameLumoCanRestart=canRestartLumo;
 if(!window.frameRoomAndroid)window.FrameLumoPrepareExit=backgroundDelivery.history.prepareExit;
 if(window.frameRoomAndroid){
  window.FrameRoomBack=androidBack;
  if(people[SELF]?.uid)window.FrameAndroid?.replyReady?.(backgroundDelivery.reply);
  listen(window,'frameroompermissions',refreshCallGuide);
  // On Android the onResume event may precede focus on the WebView.
  listen(window,'focus',()=>{if(!dialog.open)refreshCallGuide();});
 }
 wakeMesh();
 if(window.frameRoomAndroid)refreshCallGuide();
 return {update,openAccess,phoneCallAction,phoneReply30,phoneOptions30,mobileEvent30,nativeNotice30,nativeQuiet30,canUseMic:meshMic,companion,accountHistory:chatStore.accountHistory,showOffer,openChannelAlert,mutedChannelInvite,
  profileSaved:backgroundDelivery.cards.changed,pushHello:uid=>backgroundDelivery.hello(uid,true),pushRoute:backgroundDelivery.received,pushChanged:backgroundDelivery.refresh,
  screenPosterSource,screenPosterChanged,
  openPhoneNotice(uid,channelKey){
   if(signal.aborted||host.hidden||dialog.open||S.writing||S.call||voiceModel?.incoming)return;
   const i=byUid.get(uid);
   if(!friends.includes(i))return;
   if(channelKey&&rooms[channelKey]?.kind==='group'&&noticeScope30(channelKey))room(channelKey);
   else if(channelKey)openChannelAlert(channelKey);
   else room(dm(i));
  },
  chatReady:chatStore.resume,chatLost:chatStore.lost,
  groupStart:groupRoles30.dial,groupPeer:groupRoles30.peer,groupReady:groupRoles30.ready,groupReceive:groupRoles30.receive,
  groupMember:groupRoles30.member,groupCan:groupRoles30.authorized,
  receive:(id,b,peerLive=false,reply)=>b?.op==='channelPresence'?receivePresence(id,b):receiveChat(id,b,peerLive===true,reply),
  destroy,requests,friends:()=>navigate('friends')};
}catch(error){destroy();throw error;}
