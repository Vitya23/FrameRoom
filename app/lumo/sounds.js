// One sound controller per unlocked identity. No microphone, media tracks,
// downloads or signalling. Keep the call's audio graph completely separate.
// Android may keep an active WebRTC connection and a running WebView during a screen share.
const foregroundCues=()=>!window.frameRoomAndroid||window.FrameAndroid?.foreground===true;
const {soundVoice,soundLeaveSelf,soundMention,soundChannelMessage,soundDirectMessage,soundAction,soundInput,soundPresence,destroySounds}=(()=>{
 const types={
  incoming:['Входящий звонок','PhoneIncoming'],
  outgoing:['Исходящий звонок','PhoneOutgoing'],
  direct:['Личное сообщение','MessageCircleMore'],
  message:['Сообщение в канале','MessageSquare'],
  mention:['Вас упомянули','AtSign'],
  join:['Вход в разговор','UserRoundPlus'],
  leave:['Выход из разговора','LogOut']
 };
 let normalized,closed=false,dirty=false,deaf=false;
 S.sounds={};
 function preferences(){
  if(normalized&&normalized===S.sounds)return normalized;
  const raw=S.sounds;
  const p={volume:Number.isFinite(raw?.volume)?Math.min(100,Math.max(0,Math.round(raw.volume))):60};
  for(const key of ['enabled',...Object.keys(types)])p[key]=typeof raw?.[key]==='boolean'?raw[key]:true;
  return normalized=S.sounds=p;
 }
 function flush(){
  if(!dirty)return;
  dirty=false;saveAppearance();
 }
 const playing=new Map();
 let context,output,idle;
 function release(){
  clearTimeout(idle);
  const old=context;context=output=null;
  if(old)try{old.close().catch(()=>{});}catch{}
 }
 function stop(slot){
  const record=playing.get(slot);if(!record)return;
  playing.delete(slot);clearTimeout(record.timer);
  if(record.node){
   record.node.onended=null;
   try{record.node.stop();}catch{}
   record.node.disconnect();
  }
  record.ended?.();
  if(!playing.size&&context)idle=setTimeout(release,2600);
 }
 function silence(key){
  if(!key||key==='message')cancelMessage();
  for(const [slot,r] of playing)if(!key||r.kind===key)stop(slot);
 }
 const level=()=>Math.pow(preferences().volume/100,1.5);
 const mutedChannel=k=>!!k&&chatStore.alertsMuted(k);
 function allowed(kind,preview=false,k){
  const p=preferences();
  return !closed&&!host.hidden&&!deaf&&p.enabled&&p.volume>0&&
   (preview||foregroundCues()&&p[kind]&&people[SELF]?.presence!=='dnd'&&!mutedChannel(k));
 }
 function soundPresence(){
  const quiet=people[SELF]?.presence==='dnd';
  if(pendingMessage){
   const {batch}=pendingMessage;
   for(const [id,k] of batch)if(quiet||mutedChannel(k))batch.delete(id);
   if(!batch.size)cancelMessage();
  }
  for(const [slot,r] of playing)if(slot!=='preview'&&(quiet||mutedChannel(r.channel)))stop(slot);
 }
 function wake(){
  if(context?.state==='suspended'&&playing.size)context.resume().catch(()=>{});
 }
 if(window.frameRoomAndroid){
  // Discard pending alerts as well as active rings. Do not stop call audio.
  const suspend=()=>{if(!foregroundCues())silence();};
  listen(window,'frameroomactivity',suspend);
  listen(document,'visibilitychange',suspend);
  listen(window,'blur',()=>silence());
 }
 listen(root,'pointerdown',wake,true);
 listen(root,'keydown',wake,true);
 function play(kind,slot,channel,choice,ended){
  const preview=slot==='preview',loop=slot==='ring';
  if(!allowed(kind,preview,channel)){ended?.();return;}
  stop(slot);clearTimeout(idle);
  const duration=loop?32000:800;
  const r={kind,channel,ended,deadline:Date.now()+duration};
  playing.set(slot,r);
  const failed=()=>{
   if(playing.get(slot)!==r)return;
   stop(slot);
   if(preview)toast('Не удалось включить звук. Проверьте настройки воспроизведения.');
  };
  try{
   if(!context||context.state==='closed'){
    context=new window.AudioContext({latencyHint:'interactive'});
    output=context.createGain();output.gain.value=level();output.connect(context.destination);
   }
   const ctx=context;
   const begin=()=>{
    if(playing.get(slot)!==r||context!==ctx)return;
    const left=(r.deadline-Date.now())/1000;
    if(left<=0||!allowed(kind,preview,channel)){stop(slot);return;}
    clearTimeout(r.timer);
    const src=r.node=ctx.createBufferSource();
    src.buffer=cueBuffer(ctx,kind,loop,choice);src.loop=loop;src.connect(output);
    src.onended=()=>{if(playing.get(slot)===r)stop(slot);};
    src.start();
    // Web Audio keeps the cadence when UI timers are throttled in the tray.
    // Never let a missed control event leave a signal looping indefinitely.
    if(loop)src.stop(ctx.currentTime+left);
   };
   if(ctx.state==='running')begin();
   else{
    // A browser may wait for a trusted gesture. Do not replay stale notices
    // when the tab finally gets permission, or ring after the call ended.
    r.timer=setTimeout(failed,duration);
    ctx.resume().then(begin).catch(failed);
   }
  }catch{failed();}
 }
 let ready=false,sid='',ring='',ownExit='',connected=false,voiceChannel='';
 const members=new Set(),notified=new Set();
 let previousDirect=-Infinity,previousMention=-Infinity,previousMessage=-Infinity,pendingMessage=null;
 function soundLeaveSelf(){
  ownExit=sid;stop('ring');stop('party');
 }
 function channelForCall(call,cached=''){
  if(!call?.channel)return '';
  // Voice updates precede the UI's S.call assignment. Never use S.room:
  // the user may be browsing another conversation during a channel call.
  const k=S.call?.sid===call.sid&&S.call?.key||cached||call.roomKey&&chatLookup(call.roomKey);
  return k&&rooms[k]?.kind==='voice'?k:'';
 }
 function soundVoice(model){
  if(closed)return;
  if(!model){
   silence();ready=connected=deaf=false;sid=ring=ownExit=voiceChannel='';members.clear();return;
  }
  if(!ready)preferences();
  const {call,incoming}=model,peers=call?.peers||[],next=call?.sid||'';
  const wasDeaf=deaf;
  deaf=!!model.deaf;
  if(deaf!==wasDeaf){if(deaf)silence();updateControls();}
  const ringing=incoming?.sid?'incoming':next&&call.owner&&!call.channel&&!call.startedAt&&
   call.phase==='outgoing'&&peers.some(p=>p.phase==='invited')?'outgoing':'';
  const key=ringing?ringing+'-'+(incoming?.sid||next):'';
  if(key!==ring){
   stop('ring');ring=key;
   if(ready&&key)play(ringing,'ring',channelForCall(incoming));
  }
  const changed=next!==sid;
  const previousChannel=S.call?.sid===sid&&S.call.channel?S.call.key:voiceChannel;
  voiceChannel=channelForCall(call,changed?'':previousChannel);
  let left=false,joined=false;
  if(changed){
   // The last remote peer may end a direct call in one model update.
   left=!wasDeaf&&!next&&!!sid&&ownExit!==sid&&members.size>0;
   members.clear();connected=false;ownExit='';sid=next;
  }else if(sid){
   // ICE restarts temporarily move an established peer to "connecting".
   // Only a real removal is a departure.
   for(const id of members)if(!peers.some(p=>p.id===id&&p.phase!=='invited')){
    members.delete(id);left=true;
   }
  }
  if(sid){
   for(const p of peers)if(p.id&&p.id!==model.self?.id&&p.phase==='active'&&!members.has(p.id)){
    members.add(p.id);joined=true;
   }
   if(changed||(!connected&&call.channel&&!call.owner))joined=false;
   if(call.phase==='active')connected=true;
  }
  if(ready&&(!next||ownExit!==next)){
   if(joined)play('join','party',voiceChannel);
   else if(left)play('leave','party',next?voiceChannel:previousChannel);
  }
  ready=true;
 }
 function cancelMessage(){
  if(!pendingMessage)return;
  clearTimeout(pendingMessage.timer);pendingMessage=null;
 }
 function notifyChat(id,kind,k){
  if(closed||!Number.isSafeInteger(id)&&!(typeof id==='string'&&id.length&&id.length<=256))return;
  const priority=kind==='mention',upgrade=priority&&pendingMessage?.batch.has(id);
  if(notified.has(id)&&!upgrade)return;
  notified.add(id);if(notified.size>256)notified.delete(notified.values().next().value);
  if(upgrade)pendingMessage.batch.delete(id);
  if(!ready||!allowed(kind,false,k))return;
  const now=performance.now();
  if(kind==='direct'){
   if(now-previousDirect<900||now-previousMention<950)return;
   previousDirect=now;cancelMessage();play(kind,'chat');return;
  }
  if(priority){
   cancelMessage();
   if(now-previousMention<450)return;
   previousMention=now;play(kind,'chat',k);return;
  }
  // Give a mention in the same delivery batch priority. One playback
  // slot also covers late arrivals and suspended AudioContext resumes.
  if(pendingMessage){
   if(pendingMessage.batch.size<256)pendingMessage.batch.set(id,k);
   return;
  }
  if(now-previousMention<950||now-previousMessage<1250||now-previousDirect<900)return;
  pendingMessage={batch:new Map([[id,k]]),timer:setTimeout(()=>{
   const {batch}=pendingMessage;
   pendingMessage=null;
   const at=performance.now();
   if(!ready||at-now>1200)return;
   for(const channel of batch.values()){
    if(!allowed(kind,false,channel))continue;
    previousMessage=at;play(kind,'chat',channel);break;
   }
  },90)};
 }
 const soundMention=(id,k)=>notifyChat(id,'mention',k);
 const soundDirectMessage=id=>notifyChat(id,'direct');
 const soundChannelMessage=(id,k)=>notifyChat(id,'message',k);
 function switchRow(kind,label,symbol){
  const checked=preferences()[kind];
  return `<button class="choice" role="switch" aria-checked="${checked}" ${act('uiSoundToggle',kind)}>
   ${icon(symbol,19)}<span class="friend-info"><b>${label}</b>${kind==='enabled'?'':'<small>'+cueLabel(cueChoices.get(kind))+'</small>'}</span>
   <span class="toggle ${checked?'on':''}"><i></i></span></button>`;
 }
 function updateControls(){
  if(S.dialog!=='uiSounds')return;
  const p=preferences();
  const slider=$('#uiSoundVolume',dialog);
  slider.style.setProperty('--fraction',p.volume+'%');
  $('#uiSoundLevel',dialog).textContent=p.volume+'%';
  for(const button of $$('[data-do="uiSoundPreview"]',dialog))button.disabled=!allowed('mention',true);
  $('#uiSoundHint',dialog).textContent=deaf?'Звук разговора выключен. Сигналы на паузе.':
   !p.enabled||!p.volume?'Для прослушивания включите сигналы и поднимите громкость.':
   window.frameRoomAndroid?'Пока FrameRoom открыт, работают эти звуки. Звук в фоне выбирается в настройках Android.':
   'Эти звуки работают и в трее. Системные уведомления Windows настраиваются отдельно.';
 }
 function openSounds(){
  const p=preferences();
  present('uiSounds','Звуки уведомлений',`<div class="ui-sounds">
   <div class="ui-sounds-level">${switchRow('enabled','Включить звуки','Volume2')}
    <output id="uiSoundLevel" for="uiSoundVolume"></output>
    <input id="uiSoundVolume" aria-label="Громкость звуков уведомлений" type="range" min="0" max="100" step="1" value="${p.volume}"></div>
   <div class="ui-sounds-list"><p class="cue-tip">Выберите сигнал или обрежьте свою запись</p>${Object.entries(types).map(([kind,[label,symbol]])=>
    `<div class="ui-sound">${switchRow(kind,label,symbol)}${ib('uiSoundEdit','Pencil','Изменить звук · '+label,kind,'',16)}${ib('uiSoundPreview','Play','Прослушать · '+label,kind,'',16)}</div>`).join('')}</div>
   <p id="uiSoundHint"></p></div>`,
   `<button class="btn primary" ${act('close')}>Готово</button>`,'ui-sounds-sheet','settings');
  soundEditorExit=()=>stop('preview');
  updateControls();
 }
 function soundAction(action,kind,button){
  if(closed)return false;
  if(action==='uiSounds'){openSounds();return true;}
  if(S.dialog!=='uiSounds')return false;
  if(action==='uiSoundEdit'&&Object.hasOwn(types,kind)){
   openCueEditor(kind,types[kind][0],{
    stop:()=>stop('preview'),allowed:()=>allowed(kind,true),
    play:(choice,ended)=>play(kind,'preview',null,choice,ended),done:openSounds
   });
   return true;
  }
  if(action==='uiSoundPreview'&&Object.hasOwn(types,kind)){
   if(playing.get('preview')?.kind===kind){stop('preview');return true;}
   const label=button.getAttribute?.('aria-label');
   if(label){
    button.innerHTML=icon('Pause',16);button.setAttribute('aria-label','Стоп');
    button.dataset.tip='Стоп';
   }
   play(kind,'preview',null,undefined,()=>{
    if(label){button.innerHTML=icon('Play',16);button.setAttribute('aria-label',label);button.dataset.tip=label;}
   });
   return true;
  }
  if(action!=='uiSoundToggle'||kind!=='enabled'&&!Object.hasOwn(types,kind))return false;
  const p=preferences();p[kind]=!p[kind];
  button.setAttribute('aria-checked',p[kind]);
  $('.toggle',button).classList.toggle('on',p[kind]);
  if(!p[kind])silence(kind==='enabled'?null:kind);
  dirty=true;flush();updateControls();return true;
 }
 function soundInput(t){
  if(closed||S.dialog!=='uiSounds'||t.id!=='uiSoundVolume')return false;
  const p=preferences();
  p.volume=Math.round(Math.min(100,Math.max(0,Number(t.value)||0)));
  if(!p.volume)silence();
  if(output)output.gain.setTargetAtTime(level(),context.currentTime,.012);
  dirty=true;updateControls();return true;
 }
 // A drag updates the running gain immediately, but persists just once.
 listen(root,'change',e=>{if(e.target.id==='uiSoundVolume')flush();});
 function destroySounds(){
  if(closed)return;
  closed=true;cueChoices.clear();silence();release();members.clear();notified.clear();flush();
 }
 return {soundVoice,soundLeaveSelf,soundMention,soundChannelMessage,soundDirectMessage,soundAction,soundInput,soundPresence,destroySounds};
})();
