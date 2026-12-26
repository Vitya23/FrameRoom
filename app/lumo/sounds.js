// One sound controller per unlocked identity. No microphone, media tracks,
// downloads or signalling. Keep the call's audio graph completely separate.
const {soundVoice,soundLeaveSelf,soundMention,soundAction,soundInput,destroySounds}=(()=>{
 const types={
  incoming:['Входящий звонок','PhoneIncoming'],
  outgoing:['Исходящий звонок','PhoneOutgoing'],
  join:['Участник вошёл в разговор','UserRoundPlus'],
  leave:['Участник вышел из разговора','LogOut'],
  mention:['Вас упомянули','AtSign']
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
 // A brief, continuous frequency sweep with a soft attack and release.
 // Render only the sounding part. The zero-filled tail sets the ring period.
 function waveform(ctx,kind,loop){
  const shapes={
   incoming:[[0,.18,485,875],[.23,.21,550,965]],
   outgoing:[[0,.36,405,470]],
   join:[[0,.16,415,885]],
   leave:[[0,.18,735,345]],
   mention:[[0,.13,1080,795],[.10,.19,820,940]]
  };
  const pulses=shapes[kind],last=pulses.at(-1),hz=ctx.sampleRate;
  const seconds=loop?(kind==='incoming'?2.65:3.18):last[0]+last[1]+.01;
  const buffer=ctx.createBuffer(1,Math.ceil(seconds*hz),hz),samples=buffer.getChannelData(0);
  for(const [offset,length,from,to] of pulses){
   const start=Math.round(offset*hz),count=Math.floor(length*hz);
   for(let i=0;i<count;i++){
    const t=i/hz,x=i/count,phase=2*Math.PI*t*(from+(to-from)*x*.5);
    const envelope=Math.min(1,t/.012)*(1-x)**2;
    samples[start+i]+=.44*envelope*(Math.sin(phase)+.12*Math.sin(2.03*phase));
   }
  }
  return buffer;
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
  if(!playing.size&&context)idle=setTimeout(release,2600);
 }
 function silence(key){
  for(const [slot,r] of playing)if(!key||r.kind===key)stop(slot);
 }
 const level=()=>Math.pow(preferences().volume/100,1.5);
 function allowed(kind,preview=false){
  const p=preferences();
  return !closed&&!host.hidden&&!deaf&&p.enabled&&p.volume>0&&(preview||p[kind]);
 }
 function wake(){
  if(context?.state==='suspended'&&playing.size)context.resume().catch(()=>{});
 }
 listen(root,'pointerdown',wake,true);
 listen(root,'keydown',wake,true);
 function play(kind,slot){
  const preview=slot==='preview',loop=slot==='ring';
  if(!allowed(kind,preview))return;
  stop(slot);clearTimeout(idle);
  const duration=loop?32000:800;
  const r={kind,deadline:Date.now()+duration};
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
    if(left<=0||!allowed(kind,preview)){stop(slot);return;}
    clearTimeout(r.timer);
    const src=r.node=ctx.createBufferSource();
    src.buffer=waveform(ctx,kind,loop);src.loop=loop;src.connect(output);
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
 let ready=false,sid='',ring='',ownExit='',connected=false;
 const members=new Set(),mentions=new Set();
 let previousMention=-Infinity;
 function soundLeaveSelf(){
  ownExit=sid;stop('ring');stop('party');
 }
 function soundVoice(model){
  if(closed)return;
  if(!model){
   silence();ready=connected=deaf=false;sid=ring=ownExit='';members.clear();return;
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
   if(ready&&key)play(ringing,'ring');
  }
  const changed=next!==sid;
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
   if(joined)play('join','party');
   else if(left)play('leave','party');
  }
  ready=true;
 }
 function soundMention(id){
  if(closed||(!Number.isSafeInteger(id)&&!(typeof id==='string'&&id.length&&id.length<=256))||mentions.has(id))return;
  mentions.add(id);if(mentions.size>256)mentions.delete(mentions.values().next().value);
  if(!ready||!allowed('mention'))return;
  const now=performance.now();
  if(now-previousMention<450)return;
  previousMention=now;play('mention','mention');
 }
 function switchRow(kind,label,symbol){
  const checked=preferences()[kind];
  return `<button class="choice" role="switch" aria-checked="${checked}" ${act('uiSoundToggle',kind)}>
   ${icon(symbol,19)}<span class="friend-info"><b>${label}</b></span>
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
   'Сигналы звучат через системное устройство вывода. Уведомления Windows настраиваются отдельно.';
 }
 function openSounds(){
  const p=preferences();
  present('uiSounds','Звуки уведомлений',`<div class="ui-sounds">
   ${switchRow('enabled','Включить звуки','Volume2')}
   <div class="ui-sounds-level"><label for="uiSoundVolume">Громкость</label>
    <output id="uiSoundLevel" for="uiSoundVolume"></output>
    <input id="uiSoundVolume" type="range" min="0" max="100" step="1" value="${p.volume}"></div>
   <div class="ui-sounds-list">${Object.entries(types).map(([kind,[label,symbol]])=>
    `<div class="ui-sound">${switchRow(kind,label,symbol)}${ib('uiSoundPreview','Play','Прослушать · '+label,kind,'',16)}</div>`).join('')}</div>
   <p id="uiSoundHint"></p></div>`,
   `<button class="btn primary" ${act('close')}>Готово</button>`,'ui-sounds-sheet','settings');
  updateControls();
 }
 function soundAction(action,kind,button){
  if(closed)return false;
  if(action==='uiSounds'){openSounds();return true;}
  if(S.dialog!=='uiSounds')return false;
  if(action==='uiSoundPreview'&&Object.hasOwn(types,kind)){
   play(kind,'preview');return true;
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
  closed=true;silence();release();members.clear();mentions.clear();flush();
 }
 return {soundVoice,soundLeaveSelf,soundMention,soundAction,soundInput,destroySounds};
})();
