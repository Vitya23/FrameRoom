// Lumo's views are projections of the real call. Keep camera streams out
// of the chat model, its history and the DOM used for screen sharing.
let voiceModel=null,voiceActions=null,voiceIntent=null,voicePreview=null,voiceSwitch=null;
let voiceRenderPending=false,voiceClosing=false,voiceAudience='',voiceRoster='',voiceOptions=null;
let voiceDialList=null,voiceDeclined='',voiceForwarded='',voiceIncomingKey='',voiceDestroyed=false;
const voiceFeeds=new Map(),voicePeers=new Map();
const inCall=(k=S.room)=>!!S.call&&S.call.key===k;
const privateCallRoom=r=>r?.kind==='direct'||r?.kind==='group';
const voiceRoom=r=>privateCallRoom(r)||r?.kind==='voice';
const meshPerson=i=>!!api.voice()?.mesh?.(people[i]?.uid);
const meshRoom=k=>rooms[k]?.kind==='direct'&&meshPerson(rooms[k].dm);
const meshCall=()=>!!voiceModel?.call?.mesh;
// A selected direct-only route is distinct from an automatic route that
// happens to use Mesh for a personal call. Never change the user's mode.
const directMesh30=()=>meshOnly||api.transportSettings?.()?.mode==='udp';
function groupMeshBlocked30(allowSwitch=false){
 if(!directMesh30()&&(allowSwitch||!meshCall()))return false;
 toast('В прямом Mesh можно говорить только вдвоём.');
 return true;
}
function voiceUids(k){
 const r=rooms[k],g=roleGroup30(r);
 return [...new Set((r?.people||[]).filter(i=>!meshPerson(i)&&(!g||groupRoles30.can(g,'voice',i)))
  .map(i=>people[i]?.uid).filter(uid=>uid&&uid!==people[SELF]?.uid))];
}
const voiceOpenChannel=k=>findChannel(k);
const voiceSeats=()=>voiceModel?.call?.canInvite&&voiceModel.call.phase==='active'&&!meshCall()&&!directMesh30()?voiceModel.call.free:0;
const voicePeer=i=>i===SELF?voiceModel:voicePeers.get(i);
const voiceMuted=i=>!!voicePeer(i)?.muted||!!voicePeer(i)?.deaf;
const joinWithMic=()=>S.call?!!S.mic:!S.initialMute;
function listeners(k=S.room){
 if(inCall(k))return [...S.call.others,SELF];
 return rosterFor(k).map(p=>p.i).filter(i=>i!=null);
}
const levels=()=>'<span class="speaking" aria-label="Говорит"><i></i><i></i><i></i><i></i><i></i></span>';
function dialTools(k){
 if(meshRoom(k))return `<div class="dial-tools">${ib('join','Phone',window.frameRoomFriends?'Аудиозвонок':'Аудиозвонок Mesh',k,'phone-link',20)}</div>`;
 return `<div class="dial-tools">${ib('join','Phone','Аудиозвонок',k,'phone-link',20)}<button class="btn video-link" ${act('video',k)} aria-label="Видеозвонок">${icon('Video',20)}<span>Видеозвонок</span></button></div>`;
}
// All indicators use the same read-only snapshot. Network checks and repair
// are explicit actions on the current session, never a side effect of painting.
let lastHealth30=null,healthDialogSid30='';
const healthLabels30={good:'Связь в порядке',poor:'Нестабильная связь',recovering:'Восстанавливаем связь',lost:'Связь потеряна',unknown:'Проверяем связь'};
function readHealth30(sid){
 if(!sid||voiceModel?.call?.sid!==sid||S.call?.sid!==sid)return null;
 const h=voiceActions?.health?.(sid);
 return h?.sid===sid?h:null;
}
function peerHealth30(i,h=lastHealth30){
 if(!h||h.sid!==S.call?.sid)return;
 return h.peers.find(p=>p.id===people[i]?.uid);
}
function healthBars30(q='unknown'){
 return `<span class="healthBars30" data-signal="${esc(q)}" role="img" aria-label="${healthLabels30[q]}"><i></i><i></i><i></i><i></i></span>`;
}
function updateBars30(el,q='unknown'){
 if(!el||el.dataset.signal===q)return;
 el.dataset.signal=q;el.setAttribute('aria-label',healthLabels30[q]);
 const key=el.closest('[data-do=voiceHealth]');
 if(key)key.dataset.tip='Качество связи · '+healthLabels30[q];
}
function healthKey30(){
 if(!lastHealth30)return '';
 return `<button class="ico healthKey30" ${act('voiceHealth',S.call.sid,'Качество связи')} aria-haspopup="dialog" data-id="V07.health">${healthBars30(lastHealth30.quality)}</button>`;
}
function healthStage30(i){
 const p=voicePeer(i);
 if(p?.phase==='invited')return p.ringing?'Идут гудки…':'Вызываем…';
 return peerHealth30(i)?.stage||(p?.recovering?'Восстановление…':'Устанавливаем связь…');
}
function healthProgress30(){
 if(voiceModel?.call?.awaitingRoster)return 'Сверяем состав…';
 const peers=lastHealth30?.peers;
 return peers?.find(p=>p.quality==='recovering'||p.quality==='lost')?.stage||peers?.[0]?.stage||'Устанавливаем связь…';
}
function refreshVoiceHealth30(){
 if(!S.call)return;
 const h=lastHealth30=readHealth30(S.call.sid);
 if(S.dialog==='voiceHealth'&&(!h||healthDialogSid30!==h.sid))voiceCloseDialog();
 if(!h)return;
 updateBars30($('.healthKey30 [data-signal]',app),h.quality);
 for(const tile of $$('.tile[data-peer]',app)){
  const i=+tile.dataset.peer;
  updateBars30($('[data-signal]',tile),i===SELF?h.quality:peerHealth30(i,h)?.quality);
  const stage=$('.reconnecting',tile);
  if(stage&&stage.textContent!==healthStage30(i))stage.textContent=healthStage30(i);
 }
 for(const el of $$('[data-call-stage]',app))if(el.textContent!==healthProgress30())el.textContent=healthProgress30();
 for(const el of $$('[data-health-wait]',app)){
  const stage=healthStage30(+el.dataset.healthWait);
  if(el.title!==stage){el.title=stage;$('[aria-label]',el)?.setAttribute('aria-label',stage);}
 }
 if(S.dialog==='voiceHealth')paintHealth30(h);
 if(participantMenu?.sid===h.sid)syncParticipantMenu();
}
function openHealth30(sid){
 const h=readHealth30(sid);if(!h)return;
 lastHealth30=h;healthDialogSid30=sid;
 const body=`<div class="healthSummary30">${healthBars30(h.quality)}<div class="grow"><b></b><small></small></div></div>
  <div class="healthNumbers30"></div><div class="healthPeers30"></div>
  <section id="healthDetails30" hidden>
   <div class="healthPairs30"></div><div class="healthEvents30"></div>
   <button class="btn" ${act('voiceCopy')}>${frIcon('copy',16)}Скопировать диагностику</button>
   <small>Без имён, адресов и кодов. Только в буфер обмена.</small>
   <textarea readonly hidden aria-label="Обезличенная диагностика"></textarea>
  </section>`;
 const foot=`<small role="status" class="healthNotice30"></small><button class="btn quiet" aria-expanded="false" aria-controls="healthDetails30" ${act('voiceDetails')}>Подробнее ${frIcon('fold',16)}</button>
  <button class="btn primary" ${act('voiceCheck')}>${frIcon('retry',16)}Проверить связь</button>`;
 present('voiceHealth','Качество связи',body,foot,'detail30 voiceHealth30');
 paintHealth30(h);
}
function healthStats30(p,mesh){
 const values=mesh?[]:[p.route];
 if(Number.isFinite(p.rtt))values.push((mesh?'Задержка управления':'Задержка')+'\u00a0'+Math.round(p.rtt)+'\u00a0мс');
 if(Number.isFinite(p.loss))values.push('Потери\u00a0'+Number(p.loss.toFixed(1)).toLocaleString('ru')+'\u00a0%');
 if(Number.isFinite(p.jitter))values.push('Джиттер\u00a0'+Math.round(p.jitter)+'\u00a0мс');
 return values.filter(Boolean).join(' · ');
}
function healthRow30(i,mesh){
 const repair=mesh?'':`<button class="ico" ${act('voiceRepair',i,'Восстановить соединение · '+people[i].display)}>${frIcon('retry',18)}</button>`;
 return `<div class="healthPeer30" data-health-peer="${i}">
  <div class="healthPerson30">${ava(i,34)}<div class="grow"><b class="cut"></b><small></small></div>${healthBars30()}${repair}</div>
  <div class="healthMedia30"></div><small class="healthStats30"></small>
 </div>`;
}
function paintHealth30(h){
 if(h.sid!==healthDialogSid30||S.dialog!=='voiceHealth')return;
 const set=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
 const summary=$('.healthSummary30',dialog);
 const roster={ok:'Состав совпадает',checking:'Сверяем состав…',different:'Состав различается',unknown:'Ждём сверки состава'};
 const checked=h.age==null?'':h.age<1?'сейчас':h.age<60?h.age+'\u00a0с\u00a0назад':Math.floor(h.age/60)+'\u00a0мин\u00a0назад';
 updateBars30($('[data-signal]',summary),h.quality);
 set($('b',summary),h.peers.length?healthLabels30[h.quality]:'Ожидаем участников');
 set($('small',summary),h.group||h.channel?roster[h.sync]+(checked?' · Сверка '+checked:''):h.mesh?'Звонок Mesh':'Личный звонок');
 const numbers=[['Участники',h.members],['Пары',h.connected+' из '+h.pairs],['Восстановлено',h.restored]];
 const html=numbers.map(([label,n])=>`<div><b>${esc(n)}</b><small>${label}</small></div>`).join('');
 const counters=$('.healthNumbers30',dialog);
 if(counters.innerHTML!==html)counters.innerHTML=html;
 counters.hidden=h.mesh;
 const rows=$('.healthPeers30',dialog);
 const peers=h.peers.map(p=>[byUid.get(p.id),p]).filter(([i,p])=>i!=null&&i!==SELF&&voicePeer(i)?.id===p.id);
 // Preserve focus, scroll, avatar playback and pointer targets on each tick.
 const key=peers.map(([i])=>i).join(',');
 if(rows.dataset.members!==key){
  rows.dataset.members=key;
  rows.innerHTML=peers.map(([i])=>healthRow30(i,h.mesh)).join('')||'<small>Пока вы одни в разговоре</small>';
  applyStyles(rows);
 }
 const traffic={ok:'есть',idle:'пауза',lost:'нет',unknown:'нет данных'};
 for(const [i,p] of peers){
  const row=$('[data-health-peer="'+i+'"]',rows);
  set($('b',row),people[i].display);
  set($('small',row),p.stage);
  updateBars30($('[data-signal]',row),p.quality);
  const repair=$('[data-do=voiceRepair]',row);
  if(repair)repair.disabled=!p.canRepair;
  const flow=$('.healthMedia30',row);
  const directions=[['↓ Приём',p.rx],[h.mesh?'↑ На отправку':'↑ Передача',p.tx]].filter(([,state])=>state&&(!h.mesh||state!=='unknown'));
  const chips=directions.map(([label,state])=>`<span data-flow="${esc(state)}">${label} · ${traffic[state]}</span>`).join('');
  if(flow.innerHTML!==chips)flow.innerHTML=chips;
  set($('.healthStats30',row),healthStats30(p,h.mesh));
 }
 const check=$('[data-do=voiceCheck]',dialog);
 check.disabled=!h.canCheck;
 const notice=$('.healthNotice30',dialog);
 if(notice.textContent&&performance.now()>+notice.dataset.until)notice.textContent='';
 if($('#healthDetails30',dialog).hidden)return;
 const name=uid=>{const i=byUid.get(uid);return i===SELF?'Вы':people[i]?displayName(i):'Участник';};
 const pairs=$('.healthPairs30',dialog);
 const links=h.links.map(l=>`<div class="healthPair30">${healthBars30(l.quality)}<bdi class="cut">${name(l.a)}</bdi>↔<bdi class="cut">${name(l.b)}</bdi><small>${l.quality==='unknown'?'Нет данных':healthLabels30[l.quality]}</small></div>`).join('');
 const heading=`<b>Связи между участниками${h.unknown?' · без данных '+h.unknown:''}</b>`;
 const list=links?heading+links:'';
 if(pairs.innerHTML!==list)pairs.innerHTML=list;
 set($('.healthEvents30',dialog),h.events.join('\n'));
}
function healthNotice30(sid,message){
 if(S.dialog!=='voiceHealth'||healthDialogSid30!==sid)return;
 const notice=$('.healthNotice30',dialog);
 notice.dataset.until=performance.now()+5000;
 notice.textContent=message;
}
async function healthAction30(a,sid,i){
 const h=readHealth30(sid);if(!h||S.dialog!=='voiceHealth'||healthDialogSid30!==sid)return;
 if(a==='voiceDetails'){
  const d=$('#healthDetails30',dialog);
  d.hidden=!d.hidden;
  $('[data-do=voiceDetails]',dialog).setAttribute('aria-expanded',String(!d.hidden));
  if(!d.hidden){paintHealth30(h);d.scrollIntoView({block:'start'});}
  else $('.sheet-content',dialog).scrollTop=0;
 }else if(a==='voiceCopy'){
  // The service formats an anonymised report. Never copy DOM text or raw stats.
  const report=voiceActions.healthText(sid);
  if(!report)return;
  const field=$('#healthDetails30 textarea',dialog);
  try{
   await navigator.clipboard.writeText(report);
   if(field.isConnected)healthNotice30(sid,'Диагностика скопирована');
  }catch{
   if(!field.isConnected||S.dialog!=='voiceHealth'||sid!==healthDialogSid30)return;
   field.value=report;field.hidden=false;field.focus();field.select();
   healthNotice30(sid,'Скопируйте выделенный текст');
  }
 }else{
  if(a==='voiceCheck'){
   if(!h.canCheck)return;
   healthNotice30(sid,voiceActions.checkHealth(sid)?'Проверка запущена':'Проверка пока недоступна');
  }else if(a==='voiceRepair'){
   const p=peerHealth30(i,h);
   if(h.mesh||!p?.canRepair||p.id!==voicePeer(i)?.id)return;
   healthNotice30(sid,voiceActions.repairHealth(sid,p.id)?'Восстанавливаем соединение':'Восстановление пока недоступно');
  }
  refreshVoiceHealth30();
 }
}
function voiceMemberStatus(id){
 const p=voicePeer(id);
 if(p?.recovering||p?.phase==='invited'||p?.phase==='connecting')return healthStage30(id);
 if(p?.deaf)return 'Звук выключен';
 if(voiceMuted(id))return 'Микрофон выключен';
 if(p?.speaking)return 'Говорит';
 return 'Микрофон включён';
}
function joiningPeople(){
 if(!inCall()||!voiceModel?.call?.awaitingRoster)return;
 const entry=findChannel(S.call.key);
 if(entry?.sid!==S.call.sid||entry.id!==voiceModel.call.host)return;
 return rosterFor(S.call.key,entry).slice(1);
}
function callMembers(){
 const preview=joiningPeople();
 const members=preview?[...preview,SELF]:listeners(),active=inCall();
 const rows=members.map(i=>{
  if(typeof i==='object')return '<div class="listline voice-person">'+channelFace(i,40)+
   '<span class="friend-info"><b class="truncate">'+esc(i.name)+'</b><small>Сверяем состав…</small></span></div>';
  const p=voicePeer(i),level=Math.round(100*(p?.volume??1));
  const gain=active&&i!==SELF&&p?.phase==='active'
   ?`<label class="member-volume">${icon('Volume2',17)}<input type="range" data-gain="${i}" min="0" max="200" value="${level}" aria-label="Громкость · ${nameOf(i)}" style="--fraction:${level/2}%"><output>${level}%</output></label>`:'';
  return `<div class="listline voice-person" data-voice-person="${i}">
    <button class="participant-identity" ${participantTrigger(i,active?'members':'roster')}>${ava(i,40)}
    <span class="friend-info"><b class="truncate">${i===SELF?'Вы':displayName(i)}</b><small>${active?esc(voiceMemberStatus(i)):'В разговоре'}</small></span></button>${gain}</div>`;
 }).join('');
 present('callList','В разговоре · '+members.length,`<div class="picker-list scroll">${rows}</div>`,
  active&&!meshCall()?`<button class="btn primary" ${act('voiceInvite')} ${voiceSeats()?'':'disabled'}>${icon('UserRoundPlus',17)}Пригласить</button>`:'','picker');
}
function compactButtons(){
 return `<div class="compact-tools">${ib('mic',S.mic?'Mic':'MicOff',S.mic?'Выключить микрофон':'Включить микрофон','','',17)}${meshCall()||rooms[S.call.key].kind==='voice'?ib('ears',S.ears?'Headphones':'HeadphoneOff',S.ears?'Отключить звук':'Включить звук','','',18):ib('cam',S.cam?'Video':'VideoOff',S.cam?'Выключить камеру':'Включить камеру','','',18)}${ib('leave','PhoneOff','Выйти из разговора','','hang',16)}</div>`
}
function lobby(){
 const entry=findChannel(S.room),list=rosterFor(S.room,entry),n=entry?.count||0,full=n>=6;
 return `<div class="voice-lobby"><div class="lobby-cover">${n?levels():icon('Headphones',31)}<h2>${esc(here().name)}</h2>
 ${channelAccessLabel(entry?.access?entry.access==='friends':here().friendsOpen)}
 <span>${n?countName(n)+' в разговоре':'В канале пока тихо'}</span>
 <div class="lobby-people">${list.map(p=>`<button ${p.i!=null?participantTrigger(p.i,'lobby'):'disabled'}>${channelFace(p,54)}<b class="truncate">${esc(p.name)}</b></button>`).join('')}</div>
 <div class="lobby-tools"><button class="btn primary" ${act('join',S.room)} ${full?'disabled':''}>${icon('Headphones',18)}${full?'Канал заполнен':'Войти в разговор'}</button>${full?'':ib('video','Video','Войти с видео',S.room,'lobby-video')}</div>
 <small>${joinWithMic()?'При входе включится микрофон':'Вы войдёте с выключенным микрофоном'}</small></div></div>`
}
// Requesting a camera and publishing it are separate user gestures. A stale
// permission response is discarded even after cancel, hangup or profile swap.
function discardCamera(p){
 if(!p)return;
 p.epoch++;p.loading=false;p.ready=false;
 const old=p.stream;p.stream=null;
 for(const track of old?.getTracks()||[]){
  track.onended=null;track.stop();
 }
 const video=$('[data-local-camera]',dialog);
 if(video)video.srcObject=null;
}
async function openPreviewCamera(p,device=''){
 if(p.incoming?.mesh||meshCall()||meshRoom(p.key))return;
 discardCamera(p);
 const epoch=p.epoch;
 p.loading=true;p.message='';p.device=device;
 previewContent();
 const current=()=>p===voicePreview&&p.epoch===epoch&&!voiceDestroyed;
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
   width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:24},...(device?{deviceId:{exact:device}}:globalThis.frameRoomAndroid?{facingMode:{ideal:'user'}}:{})
  }});
  if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
  p.stream=stream;p.loading=false;
  const track=stream.getVideoTracks()[0];
  if(track?.readyState!=='live')throw Error();
  p.device=track.getSettings?.().deviceId||device;
  track.onended=()=>{
   if(!current())return;
   previewFailure30(p,'Камера отключена.');
  };
  previewContent();
  const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[]);
  if(!current())return;
  p.cameras=devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
  cameraChoices(p);
 }catch(e){
  if(!current())return;
  previewFailure30(p,['NotAllowedError','SecurityError'].includes(e.name)?'Нет доступа к камере.':
   ['NotFoundError','OverconstrainedError'].includes(e.name)?'Камера отключена.':
   e.name==='NotReadableError'?'Возможно, камеру использует другая программа.':'Не удалось открыть камеру.');
 }
}
async function previewFailure30(p,reason){
 discardCamera(p);
 const epoch=p.epoch;
 p.message=reason+' Выберите доступное устройство и повторите.';
 p.cameras=[];p.device='';
 previewContent();
 try{
  const found=await navigator.mediaDevices.enumerateDevices();
  if(p!==voicePreview||p.epoch!==epoch||voiceDestroyed)return;
  p.cameras=found.filter(d=>d.kind==='videoinput'&&d.deviceId);
  cameraChoices(p);
 }catch{}
}
function cameraChoices(p){
 const box=$('[data-camera-list]',dialog);
 if(!box)return;
 const retry=!!p.message&&!p.incoming;
 const singlePreview=dialog.classList.contains('localPreview30');
 box.hidden=!retry&&!singlePreview&&p.cameras.length<2;
 const select=$('select',box);
 select.replaceChildren(...p.cameras.map((d,i)=>new Option(d.label||'Камера '+(i+1),d.deviceId,false,d.deviceId===p.device)));
 if(singlePreview&&!retry){
  if(!p.cameras.length)select.add(new Option('Камера по умолчанию',''));
  select.disabled=p.cameras.length<2;
 }
 if(retry){
  if(!p.cameras.length)select.add(new Option('Камера по умолчанию',''));
  p.device=select.value;
 }
 select.onchange=()=>{
  if(p!==voicePreview)return;
  if(retry)p.device=select.value;else openPreviewCamera(p,select.value);
 };
}
function dialPreview(key,direction='out',incoming=null,ids=null,withMic=joinWithMic(),invite){
 const inProgress=direction==='current';
 const p=voicePreview={key,direction,ids,incoming,invite,mic:!inProgress&&withMic,loading:false,message:'',epoch:0,stream:null,
  cameras:[],device:'',ready:false,sid:incoming?.sid||voiceModel?.call?.sid};
 if(inProgress)syncCallPower(voiceModel);
 if(incoming)previewContent();
 else openPreviewCamera(p);
}
function previewContent(){
 const p=voicePreview;
 if(!p||!rooms[p.key])return;
 const {key,incoming,mic,stream,loading}=p,r=rooms[key],channel=r.kind==='voice',current=p.direction==='current';
 if(p.message&&!stream&&!loading&&!incoming){
  present('preview','Предпросмотр камеры',
   `<div class="note warn" role="alert">${esc(p.message)}</div>
    <label class="category-field" data-camera-list>Камера<select></select></label>`,
   `<button class="btn quiet" ${act('close')}>Отмена</button>
    <button class="btn primary" ${act('previewCam')}>${icon('Video',18)}Проверить снова</button>`,'form-sheet cameraProblem30');
  cameraChoices(p);return;
 }
 const cam=!!stream||loading,video=!!incoming?.video||!incoming||cam;
 const heading=incoming?.redirected?(incoming.channel?'Вас приглашают в канал':'Вас приглашают в разговор'):incoming?(incoming.video?'Входящий видеозвонок':'Входящий звонок'):current?'Предпросмотр камеры':channel?'Войти с видео':'Видеозвонок';
 const caption=incoming?.mesh&&!window.frameRoomFriends?'Личный звонок · Mesh':incoming?incoming.group?(incoming.title||'Групповой звонок'):'Личный звонок':
  channel?'Голосовой канал':r.kind==='direct'?esc(people[r.dm].status):countName(r.people.length+1);
 const who=incoming?ava(personIndex(incoming),48):threadImage(key,44);
 const title=incoming?incoming.name:r.name;
 const info=`<div class="before-who">${who}<span><b class="truncate">${esc(title)}</b><small>${esc(caption)}</small></span></div>`;
 const controls=`${current?'':ib('previewMic',mic?'Mic':'MicOff',mic?'Войти без микрофона':'Войти с микрофоном','',mic?'':'off')}
  ${incoming?.mesh?'':ib('previewCam',cam?'Video':'VideoOff',cam?'Выключить камеру':'Открыть предпросмотр камеры','',cam?'':'off')}`;
 const image=stream?'<video muted autoplay playsinline class="feed mirror" data-local-camera></video>':ava(SELF,74);
 const stage=video?`${current?'':info}<div class="my-preview">${image}
  <span class="camera-local">${loading?'Подключаем камеру…':stream?'Предпросмотр · Видите только вы':'Камера выключена'}</span>
  <div>${controls}</div></div>`:
  `<div class="outgoing">${ava(personIndex(incoming),90)}<h2>${esc(title)}</h2><small>${esc(caption)}</small><div class="ring-tools">${controls}</div></div>`;
 const state=current?(stream?'Видео пока видно только вам':loading?'Подключаем камеру…':'Камера выключена'):
  (mic?'При входе включится микрофон':'Микрофон выключен')+' · '+(cam?'С видео':'Без видео');
 const warning=incoming?.group?'<p class="notice">В группе могут быть гости. При прямом подключении им может быть виден ваш IP-адрес.</p>':'';
 const start=current?'Включить камеру':incoming?.redirected?(cam?'Войти с видео':'Присоединиться'):incoming?cam?'Принять с видео':'Принять':channel?'Войти':'Позвонить';
 present(incoming?'incoming':'preview',heading,`<div class="before-call">${stage}
  <label class="camera-device" data-camera-list hidden>Камера<select></select></label>
  ${current?'':`<div class="preview-state">${state}</div>`}${p.message?`<p class="notice" role="alert">${esc(p.message)}</p>`:''}${warning}</div>`,
  `<button class="btn ${incoming?'halt':'quiet'}" ${act(incoming?'decline':'close')}>${incoming?'Отклонить':'Отмена'}</button>
   <button class="btn primary" ${act(incoming?'accept':'startVideo')} data-camera-confirm ${loading||cam&&!p.ready||current&&!stream?'disabled':''}>${icon(cam?'Video':'Phone',18)}${start}</button>`,
  (video?'preview-sheet':'form-sheet')+(current?' detail30 localPreview30':'')+(incoming&&!incoming.group&&!incoming.channel&&!incoming.redirected?' personal-incoming':''));
 cameraChoices(p);
 if(stream){
  const view=$('[data-local-camera]',dialog);
  view.muted=true;
  view.onloadeddata=()=>{
   if(voicePreview!==p||p.stream!==stream||!view.isConnected||!view.videoWidth)return;
   p.ready=true;$('[data-camera-confirm]',dialog).disabled=false;
  };
  view.srcObject=stream;
  view.play().catch(()=>{
   if(voicePreview!==p||p.stream!==stream||!view.isConnected)return;
   previewFailure30(p,'Не удалось открыть предпросмотр.');
  });
 }
}
// Only the native alert associated with this exact pending call may respond.
function phoneCallAction(sid,action,muted=false){
 if(!window.frameRoomAndroid&&!window.chrome?.webview)return;
 const ring=voiceModel?.incoming;
 // An authenticated native action belongs to the live invitation, even
 // while its card is being rebuilt. Never inherit a preview camera.
 if(ring?.personal&&ring.sid===sid&&!ring.waiting){
  if(signal.aborted||voiceModel.call||!sid||!friends.includes(byUid.get(ring.id)))return;
  if(action==='decline'){
   voiceDeclined=sid;handledIncomingCall(ring);voiceActions.decline();return true;
  }
  if(action!=='answer')return;
  const mic=!muted&&ringWithMic30(ring);
  if(voicePreview?.incoming?.sid===sid)discardCamera(voicePreview);
  return beginVoice(voiceIncomingKey||voiceKey(ring),false,ring,null,mic);
 }
 if(muted&&action==='answer'&&ring?.sid===sid){
  ringAudio30={sid,mic:false};
  if(voicePreview?.incoming?.sid===sid)voicePreview.mic=false;
 }
 if(typeof mediaAnswer30==='function'&&mediaAnswer30(sid,action))return true;
 if(signal.aborted||!sid||voiceModel?.incoming?.sid!==sid||
    !voicePreview?.incoming||voicePreview.sid!==sid||S.dialog!=='incoming')return;
 if(action==='decline'){dismiss();return;}
 if(action!=='answer'||voiceModel.call)return;
 // Answering never turns on a camera. Android checks the microphone
 // permission independently once this exact invitation has been accepted.
 discardCamera(voicePreview);
 voiceConfirm();
 return true;
}
function voiceConfirm(){
 const p=voicePreview;
 if(!p||p.loading||p.stream&&!p.ready)return;
 const stream=p.stream;
 if(p.direction==='current'&&(!stream||p.sid!==voiceModel.call?.sid))return;
 if(p.incoming&&voiceModel.incoming?.sid!==p.sid)return;
 const view=$('[data-local-camera]',dialog);
 if(view)view.srcObject=null;
 p.stream=null;voicePreview=null;
 dismiss();
 let key=p.key;
 const guest=p.incoming?.channel&&rooms[key]?.kind!=='voice'&&!roleGroup30(rooms[key]);
 if(guest){
  key='guest'+p.sid;
  rooms[key]={name:p.incoming.title||'Голосовой канал',kind:'voice',people:[personIndex(p.incoming)],
   messages:[],guest:{id:p.incoming.id,sid:p.sid}};
 }
 const ok=p.direction==='current'||beginVoice(key,!!stream,p.incoming,p.ids,p.mic,p.invite?.ref.id,p.invite?.until,p.invite?.slot,p.invite?.deadline);
 if(guest&&!ok)delete rooms[key];
 const call=voiceModel?.call;
 if(stream&&(!ok||!call||!voiceActions.camera(stream,call.sid))){
  stream.getTracks().forEach(t=>t.stop());
  if(ok)toast('Не удалось включить камеру');
 }
 if(p.direction==='current')syncCallPower(voiceModel);
 if(ok&&call&&p.direction!=='current'&&p.micChanged)S.initialMute=!p.mic;
}
function voiceDismiss(){
 if(S.dialog==='voiceHealth')healthDialogSid30='';
 if(S.dialog==='voiceSettings'||S.dialog==='routeCall')window.FrameAndroid?.watchRoutes?.(false);
 if(voiceMeter){clearTimeout(voiceMeter.timer);voiceMeter=null;}
 stopMicCheck();
 if(S.dialog==='voicePrivacy'){reportMismatch30=false;window.FrameVoicePrivacy.clear($('.voice-privacy',dialog));}
 if(voiceClosing)return;
 voiceClosing=true;
 const preview=voicePreview;
 voicePreview=null;
 discardCamera(preview);
 if(preview?.direction==='current')syncCallPower(voiceModel);
 voiceSwitch=null;voiceDialList=null;voiceOptions=null;
 try{
  if(preview?.incoming&&preview.sid===voiceModel?.incoming?.sid){
   voiceDeclined=preview.sid;
   handledIncomingCall(preview.incoming);
   voiceActions.decline();
  }else if(S.dialog==='outgoing'&&voiceModel?.call?.phase==='outgoing'){soundLeaveSelf();voiceActions.hangup();}
 }finally{voiceClosing=false;}
}
function voiceCloseDialog(){
 if(voiceClosing)return;
 voiceClosing=true;
 try{dismiss();}finally{voiceClosing=false;}
}
let retryDial30=null;
function pendingDial30(){
 const call=voiceModel?.call;
 if(!call||call.phase!=='outgoing'||call.channel||S.call?.sid!==call.sid)return null;
 return call;
}
function ringBar30(){
 const pending=backgroundDelivery.dialing?.();
 const call=pendingDial30();
 const failed=!pending&&!call&&!S.call&&!voiceModel?.incoming&&!voiceModel?.elsewhere&&retryDial30;
 if(!call&&!failed&&!pending)return '';
 const key=pending?.key||(call?S.call.key:failed.key),r=rooms[key];
 if(!r||r.retired)return '';
 const video=pending?pending.video:call?S.call.video:failed.video;
 const state=pending?.answered?'Соединяем…':pending?'Проверяем связь…':
  call?.peers.some(p=>p.recovering)?'Восстанавливаем связь…':call?.peers.some(p=>p.ringing)?'Идут гудки…':'Вызываем…';
 const caption=failed?(r.kind==='direct'&&online(r.dm)?'Связь восстановлена. Можно позвонить.':failed.reason):(video?'Видеозвонок':'Аудиозвонок')+' · '+state;
 const name=r.adhoc?call.peers.map(p=>p.name).join(', '):r.name;
 return `<div class="callbar ringing frRinging30" data-zone="V02">${threadImage(key,40)}
  <div class="grow" role="status"><b class="cut">${esc(name)}</b><small class="cut">${esc(caption)}</small></div>
  ${failed?`<button class="secondary" data-id="V02.retry" ${act('retryDial30',key)}>${frIcon('retry',20)}Повторить</button>`:''}
  <button class="red" data-id="V02.cancel" ${act('cancelDial30',pending?.sid||call?.sid||key)}>${frIcon(failed?'x':'end',20)}${failed?'Закрыть':'Отменить вызов'}</button></div>`;
}
function outgoing(key,video,offline){
 if(dialog.open)voiceCloseDialog();
 const unknown=offline&&api.state().discovery==='retry';
 const missing=offline&&rooms[key]?.kind==='direct'&&!meshOnly&&!meshRoom(key)&&backgroundDelivery.missingRoute(rooms[key].dm);
 const checking=missing&&api.retryFriend?.(people[rooms[key].dm]?.uid);
 retryDial30=offline?{key,video,reason:checking?'Запросили подключение. Когда друг появится в сети, повторите звонок.':unknown?'Нет связи с сервером':missing?
  'Нет связи и адреса для фонового звонка. Откройте FrameRoom одновременно с другом.':'Сейчас не в сети'}:null;
 queueVoiceRender();
}
function requestCall(key,video=false,selected=null,callback=null){
 const r=rooms[key];
 if(!voiceRoom(r)||r.retired)return;
 if(meshOnly&&!meshRoom(key))return toast('В этой сборке доступны личные звонки Mesh.');
 if(!voiceActions||!api.voice()){toast('Откройте профиль для звонка');return;}
 if(voiceModel?.elsewhere){
  toast(voiceModel.taking?'Подключение…':'Чтобы продолжить разговор здесь, нажмите «Перейти» вверху.');return;
 }
 if(inCall(key)){room(key);return;}
 if(r.kind!=='direct'&&groupMeshBlocked30(true))return;
 if(video&&meshRoom(key))return toast('В Mesh доступен только голосовой звонок.');
 if(!roleVoice30(r))return toast('Ваша роль не разрешает вход в голосовой канал.');
 if(voiceOpenChannel(key)?.count>=6){toast('Канал заполнен. В разговоре уже 6 человек.');return;}
 if(voiceModel.incoming||backgroundDelivery.dialing?.())return;
 if(S.call){
  voiceSwitch={key,video};
  present('switchCall','Перейти в другой разговор?',`<p class="hint">Вы покинете «${esc(rooms[S.call.key].name)}» и перейдёте в «${esc(r.name)}».${S.share?.callSid?' Показ в этом разговоре завершится.':S.share?' Показ продолжится для прежних зрителей.':''}</p>`,actions('switchCall','Перейти'),'form-sheet');
  return;
 }
 const ids=selected||voiceCandidates(key);
 if(r.kind!=='voice'&&!(r.kind==='group'&&roleGroup30(r))){
  if(!ids.length){
   if(r.kind==='direct'&&backgroundDelivery.can(r.dm)){backgroundDelivery.dial(key,video,false,callback);return;}
   outgoing(key,video,true);return;
  }
  if(ids.length>5){selectVoiceGroup(key,video);return;}
  if(r.kind==='direct'&&ids.length===1&&ids[0]===r.dm&&!meshRoom(key)&&backgroundDelivery.canCheck(r.dm)){
   backgroundDelivery.dial(key,video,true,callback);return;
  }
 }else if(r.kind==='group'&&!voiceOpenChannel(key)&&ids.length>5&&groupRoles30.can(r,'inviteVoice')){
  selectVoiceGroup(key,video);return;
 }
 if(video){dialPreview(key,'out',null,ids);return;}
 dismiss();beginVoice(key,false,null,ids);
}
function voiceCandidates(key){
 const members=new Set(rooms[key]?.people||[]),g=roleGroup30(rooms[key]);
 return friends.filter(i=>members.has(i)&&online(i)&&(rooms[key].kind==='direct'||!meshPerson(i))&&
  (!g||groupRoles30.can(g,'voice',i)));
}
function beginVoice(key,video,incoming,ids,mic=joinWithMic(),wakeId,until,slot,deadline){
 // Only local call/answer/join gestures reach this point. Repaints, an
 // incoming ring, camera changes and media reconnects cannot open input.
 const ok=openVoice(key,video,incoming,ids,mic,wakeId,until,slot,deadline);
 if(ok&&mic&&voiceModel?.call&&!voiceModel.call.mesh)voiceActions.mic(true);
 return ok;
}
function openVoice(key,video,incoming,ids,mic,wakeId,until,slot,deadline){
 const r=rooms[key],control=api.voice();
 if(!voiceRoom(r)||r.retired||!roleVoice30(r)||!control||S.call||meshOnly&&!meshRoom(key))return false;
 if((r.kind!=='direct'||incoming?.group||incoming?.channel)&&groupMeshBlocked30())return false;
 voiceIntent={key,adhoc:!!(incoming?.group&&!incoming.channel&&!incoming.roomKey),direction:incoming&&!incoming.redirected?'in':'out',video:video||!!incoming?.video};
 try{
  if(incoming){
   // accept() can synchronously replace voiceModel and clear incoming.
   // A sponsored invitation has no address on the wire. Recover it only
   // from a current, matching directory entry in our own group.
   const address=incoming.channel&&!incoming.roomKey&&roleGroup30(r)&&
    findChannel(key)?.sid===incoming.sid?chatAddress(key):'';
   const accepted=voiceActions.accept(mic,address);
   if(accepted)handledIncomingCall(incoming);
   return accepted;
  }
  if(r.kind==='voice'||r.kind==='group'&&roleGroup30(r)){
   const open=voiceOpenChannel(key);
   if(open?.privateReturn)return control.joinGroup(open.id,open.sid,open.roomKey,r.name,true);
   if(open?.via)return control.joinGroup(open.id,open.sid,open.roomKey,r.name);
   if(open)return control.join(open.id,open.sid);
   if(r.guest||r.retired)return false;
   const invitees=r.kind==='group'&&groupRoles30.can(r,'inviteVoice')?
    (ids||[]).filter(i=>voiceCandidates(key).includes(i)).map(i=>people[i].uid):undefined;
   return control.channel(chatAddress(key),r.name,voiceUids(key),r.friendsOpen===true,invitees);
  }
  const valid=voiceCandidates(key);
  if(!ids?.length||ids.some(i=>!valid.includes(i))){toast('Кто-то из друзей вышел из сети. Выберите участников заново.');return false;}
  return voiceActions.call(ids.map(i=>people[i].uid),r.kind==='direct'?'':r.name,video,chatAddress(key),r.kind==='direct',mic,wakeId,until,slot,deadline);
 }finally{
  voiceIntent=null;
  if(!voiceModel.call&&!voiceModel.error)toast('Не удалось начать звонок. Проверьте подключение.');
 }
}
function leaveVoice(){if(S.call){soundLeaveSelf();voiceActions.hangup();}}
function toggleVideo(){
 if(!S.call||meshCall())return;
 if(S.cam)voiceActions.camera(null,S.call.sid);
 else if(!dialog.open)dialPreview(S.call.key,'current');
}
function toggleMic(){
 if(!S.call)return;
 const enable=!S.mic&&!voiceModel.busy;
 S.initialMute=!enable;
 if(enable&&voiceModel.deaf)voiceActions.deafen(false);
 if(voiceModel.mic!==enable||voiceModel.busy)voiceActions.mic(enable);
}
function toggleEars(){if(S.call)voiceActions.deafen(!voiceModel.deaf);}


// Reuse each video element while pinning tiles or updating the chat DOM.
// Speaking changes touch only the corresponding status and waveform.
const peerMicIcon=(state,phone)=>phone&&state==='wave'?levels():frIcon(state,phone?14:16);
function paintSpeakers(){
 for(const el of $$('.channel-person[data-seated]')){
  const i=+el.dataset.seated;
  const muted=voiceMuted(i),active=!!voicePeer(i)?.speaking&&!muted;
  el.classList.toggle('says',active);
  const mic=$('.seatMic30',el),state=muted?'mute':active?'wave':'mic';
  if(mic&&mic.dataset.state!==state){mic.dataset.state=state;mic.innerHTML=frIcon(state,16);}
 }
 for(const tile of $$('.tile[data-camera]')){
  const i=+tile.dataset.camera;
  const p=voicePeer(i),waiting=p?.phase&&p.phase!=='active';
  const active=!waiting&&!!p?.speaking&&!voiceMuted(i);
  tile.classList.toggle('says',active);
  tile.classList.toggle('talk',active);
  const badge=$('.frPeerMic',tile);
  const state=waiting?'retry':voiceMuted(i)?'mute':active?'wave':'mic';
  if(badge&&badge.dataset.state!==state){
   badge.dataset.state=state;
   badge.innerHTML=peerMicIcon(state,mediaPhone());
  }
 }
 for(const el of $$('[data-voice-person]',dialog)){
  const status=voiceMemberStatus(+el.dataset.voicePerson);
  const text=$('small',el);if(text.textContent!==status)text.textContent=status;
 }
}
// A manual comparison applies only to this live roster. Retain no verification codes.
let checkedRoster30=false,reportMismatch30=false;
function canCompare30(call){
 return !!(call&&!call.mesh&&call.privacy?.secure&&call.privacy.code&&
  call.peers.some(p=>p.phase==='active')&&call.peers.every(p=>p.phase!=='connecting'&&
  (p.phase!=='active'||p.secure&&p.verificationCode)));
}
function compareRefresh30(before,after){
 if(!canCompare30(after)||before?.sid!==after.sid||before.privacy?.code!==after.privacy.code||
   before.peers.length!==after.peers.length||after.peers.some(p=>!before.peers.some(q=>
    p.id===q.id&&p.phase===q.phase&&p.verificationCode===q.verificationCode))){
  checkedRoster30=false;reportMismatch30=false;
 }
}
function comparison30(call){
 const zone=$('[data-comparison]',dialog),controls=$('[data-verify-actions]',dialog);
 if(!zone||!controls)return;
 const state=!canCompare30(call)?'wait':reportMismatch30?'warning':checkedRoster30?'checked':'ready';
 if(zone.dataset.comparison===state)return;
 zone.dataset.comparison=state;
 const body=zone.parentNode;
 if(state==='warning')body.append(zone);else body.prepend(zone);
 zone.hidden=state==='wait';
 zone.textContent=state==='warning'?'Коды расходятся. Выйдите и свяжитесь с участниками другим способом.':
  state==='checked'?'Состав сверен':'Сверьте коды по независимому каналу.';
 controls.innerHTML=state==='warning'?
  `<button class="btn red halt" data-id="P02.leave" ${act('mismatchLeave30')}>${frIcon('end',17)}Выйти из разговора</button>`:
  `<button class="btn secondary" data-id="P02.mismatch" ${act('mismatch30')}>Есть расхождение</button>
  <button class="btn primary" data-id="P02.verify" ${act('verify30')} ${state==='wait'?'disabled':''}>Коды совпали</button>`;
 controls.parentElement.hidden=state==='wait';
}
function updateVoicePrivacy(){
 const call=voiceModel?.call;
 if(!call)return;
 const button=$('.call-heading [data-do="voicePrivacy"]');
 if(call.mesh){
  if(button){
   button.dataset.privacy=call.privacy.secure?'secure':'checking';
   button.setAttribute('aria-haspopup','dialog');
  }
  return;
 }
 const privacy=window.FrameVoicePrivacy;
 privacy.shield(button,call,icon);
 if(S.dialog==='voicePrivacy'){
  const box=$('.voice-privacy',dialog);
  privacy.draw(box,call);
  comparison30(call);
  if(box?.dataset.privacy==='secure'&&!$('details',box)){
   const summary=$('.privacy-summary',box),ip=$('.privacy-ip',box),common=$('.privacy-common',box);
   $('b',common).textContent='Состав ·';
   const help=$('.privacy-help',box);
   help.textContent='Сверьте состав со всеми, а код пары с каждым отдельно.';
   const details=document.createElement('details'),label=document.createElement('summary');
   label.textContent='О защите разговора';details.append(label,summary,$('p',common),ip);box.append(details);
   for(const row of $$('[data-privacy-peer]',box)){
    const id=byUid.get(row.dataset.privacyPeer);
    const info=document.createElement('div'),role=document.createElement('small'),name=$('bdi',row);
    info.className='grow';name.className='cut';
    role.textContent=people[id]?.friend?'В разговоре':'Гость';info.append(name,role);row.prepend(info);
    if(people[id])row.insertAdjacentHTML('afterbegin',ava(id,30));
   }
  }
 }
}
function releaseFeed(i,v){
 v.pause();v.srcObject=null;v.remove();voiceFeeds.delete(i);
}
function renderVoice(){
 if(voiceDestroyed)return;
 drawRoutes();
 distributePresence();
 updateVoicePrivacy();
 const keep=new Set();
 for(const el of $$('.tile[data-camera]')){
  const i=+el.dataset.camera,p=voicePeer(i);
  const stream=el.hasAttribute('data-screen-tile')?null:i===SELF?voiceModel?.call?.camera:p?.phase==='active'&&p.camera;
  el.classList.toggle('camera',!!stream);el.classList.toggle('sound',!stream);
  if(!stream)continue;
  keep.add(i);
  let v=voiceFeeds.get(i);
  if(!v){
   v=document.createElement('video');v.className='feed'+(i===SELF?' mirror':'');
   v.muted=true;v.autoplay=true;v.playsInline=true;voiceFeeds.set(i,v);
  }
  if(v.parentElement!==el)el.prepend(v);
  if(v.srcObject!==stream)v.srcObject=stream;
  if(v.paused)v.play().catch(()=>{});
 }
 for(const [i,v] of voiceFeeds)if(!keep.has(i))releaseFeed(i,v);
 paintSpeakers();
 const call=voiceModel?.call;
 if(call?.channel&&call.owner&&call.roomKey&&S.call&&!rooms[S.call.key]?.guest){
  const key=S.call.key;
  const ids=rooms[key]&&chatAddress(key)===call.roomKey?voiceUids(key):[];
  const open=rooms[key]?.friendsOpen===true&&chatAddress(key)===call.roomKey;
  const next=[call.sid,open,...ids].join(':');
  if(next!==voiceAudience){voiceAudience=next;api.voice()?.audience(call.roomKey,ids,open);}
 }
 if(S.dialog==='voiceInvite'||S.dialog==='voiceGroup')refreshVoiceInvite();
}
function queueVoiceRender(){
 if(voiceRenderPending)return;
 voiceRenderPending=true;
 queueMicrotask(()=>{
  voiceRenderPending=false;
  if(!voiceDestroyed&&!signal.aborted)render();
 });
}
function voiceKey(profile){
 const i=personIndex(profile),address=profile.roomKey;
 const k=address&&chatLookup(address);
 if(profile.channel&&!k){
  // A non-owner invites by ticket. Reuse a known channel only when its
  // live session and local membership match, never by its display name.
  const local=Object.keys(rooms).find(key=>roleGroup30(rooms[key])&&
   rooms[key].people.includes(i)&&findChannel(key)?.sid===profile.sid);
  if(local)return local;
 }
 return k&&voiceRoom(rooms[k])&&rooms[k].people.includes(i)?k:dm(i);
}
// Android verifies the hardware route. Only an established audio conversation
// may blank the display, including while our own microphone is muted.
let phoneCallActive=false,phoneProximity=false;
function syncCallPower(model){
 if(!globalThis.FrameAndroid)return;
 const c=model?.call,active=!!c;
 const proximity=active&&!model.deaf&&!model.inCallScreen&&!model.sharing&&
  voicePreview?.direction!=='current'&&!c.camera&&
  c.peers.some(p=>p.phase==='active')&&!c.peers.some(p=>p.camera);
 if(active===phoneCallActive&&proximity===phoneProximity)return;
 globalThis.FrameAndroid.keepCallAwake(active,proximity);
 phoneCallActive=active;phoneProximity=proximity;
}
function voiceUpdate(model,control,command=''){
 if(command==='destroy'){voiceDispose();return;}
 if(signal.aborted||!model)return;
 voiceDestroyed=false;
 const previous=voiceModel;
 voiceModel=model;voiceActions=control;
 const {call,incoming}=model;
 if(!call||call.sid!==previous?.call?.sid)lastHealth30=null;
 if(S.dialog==='voiceHealth'&&call?.sid!==healthDialogSid30)voiceCloseDialog();
 compareRefresh30(previous?.call,call);
 if(model.taking!==previous?.taking||model.canCancelTake!==previous?.canCancelTake||model.elsewhere!==previous?.elsewhere)queueVoiceRender();
 if(typeof mediaTransfer30==='function')mediaTransfer30(previous,model,command);
 if(S.dialog==='voiceFull30'&&(!call||call.free>0))dismiss();
 if(typeof relayUpdate30==='function')relayUpdate30(model,previous);
 backgroundDelivery.voiceState(call);
 soundVoice(backgroundDelivery.approved(incoming)?{...model,incoming:null}:model);
 if(call||incoming){
  retryDial30=null;
  if(typeof stopLaunch3==='function')stopLaunch3();
  stopMicCheck();
 }
 if(typeof mediaRelease==='function'&&mediaHold&&(!model.mic||model.deaf||!model.settings?.ptt||mediaHold.sid!==call?.sid))mediaRelease();
 syncCallPower(model);
 if(model.error&&model.error!==previous?.error){
  if(S.dialog==='voiceSettings')voiceSettingsError(model.error);
  else if(command!=='inputLost'||dialog.open)toast(model.error);
 }
 if(previous?.incoming&&previous.incoming.sid!==incoming?.sid){
  const ring=previous.incoming;
  if(typeof clearIncoming30==='function')clearIncoming30();
  if(call?.sid!==ring.sid&&voiceForwarded!==ring.sid){
   recordCall({key:voiceIncomingKey,sid:ring.sid,type:voiceDeclined===ring.sid?'declined':'missed',video:ring.video});
   queueVoiceRender();
  }
  if(ring.waiting)queueVoiceRender();
  voiceDeclined='';voiceForwarded='';voiceIncomingKey='';
  if(voicePreview?.incoming?.sid===ring.sid){
   discardCamera(voicePreview);voicePreview=null;voiceCloseDialog();
  }
 }
 if(incoming&&incoming.sid!==previous?.incoming?.sid){
  voiceIncomingKey=voiceKey(incoming);
  liveIncomingCall(incoming);
  if(incoming.waiting)queueVoiceRender();
  else{
   if(typeof mediaIncoming30!=='function'||!mediaIncoming30(incoming)){
    if(dialog.open)dismiss();
    dialPreview(voiceIncomingKey,'in',incoming);
   }
   backgroundDelivery.onRing(incoming);
  }
 }
 if(!call&&S.call){
  const prev=S.call;
  if(previous?.call?.phase==='outgoing'&&!prev.answered&&model.error&&!rooms[prev.key]?.guest&&!model.transferred){
   retryDial30={key:prev.key,video:prev.video,reason:model.error};
  }
  if(!incoming?.redirected&&!model.transferred)recordCall({key:prev.key,sid:prev.sid,type:prev.direction,answered:prev.answered,start:prev.connected?prev.start:0,video:prev.video});
  S.call=null;S.mic=false;S.cam=false;S.ears=true;S.spot=null;
  if(draft?.callSid===prev.sid){
   qualityEditor=null;dismiss();
   if(draft?.callSid===prev.sid)cancelShareDialog();
  }
  if(rooms[prev.key]?.guest){
   if(S.room===prev.key){S.room='';if(roomOpen())S.view=rooms[prev.key].adhoc?'calls':'channels';}
   delete rooms[prev.key];
  }
  S.miniCall=false;S.callChat=false;S.focus=false;voiceRoster='';voiceAudience='';voicePeers.clear();
  if(['outgoing','callList','voiceInvite','switchCall','voicePrivacy','routeCall','mediaLeave'].includes(S.dialog)||voicePreview?.direction==='current'){
   discardCamera(voicePreview);voicePreview=null;voiceSwitch=null;voiceCloseDialog();
  }
  for(const [i,v] of voiceFeeds)releaseFeed(i,v);
  queueVoiceRender();
 }
 if(!call&&typeof nativeSync30==='function')nativeSync30();
 if(command==='settings')return voiceSettings();
 if(command==='choose')return chooseCall();
 if(!call)return;
 updateVoicePrivacy();
 if(S.call&&call.previousSid===S.call.sid&&call.roomKey&&call.roomKey===chatAddress(S.call.key)){
  // A reconciled group keeps its UI, history entry and local camera.
  S.call.sid=call.sid;voiceAudience='';
 }
 const fresh=!S.call||S.call.sid!==call.sid;
 if(fresh){
  const contact=call.peers[0];
  const target=call.roomKey&&chatLookup(call.roomKey);
  let key=voiceIntent?.key||(voiceRoom(rooms[target])&&target);
  if(!call.channel&&!call.roomKey&&(voiceIntent?.adhoc||call.moved&&call.title)){
   key='adhoc'+call.sid;
   rooms[key]={name:call.title||'Групповой вызов',kind:'group',adhoc:true,guest:{sid:call.sid},
    people:call.peers.map(personIndex),messages:[]};
  }
  if(!key&&call.moved&&call.channel){
   key='guest'+call.sid;
   rooms[key]={name:call.title||'Голосовой канал',kind:'voice',people:call.peers.map(personIndex),
    messages:[],guest:{id:call.host,sid:call.sid}};
  }
  if(!key)key=contact?dm(personIndex(contact)):S.room;
  if(!rooms[key])return;
  S.call={sid:call.sid,key,start:Date.now(),connected:false,direction:voiceIntent?.direction||(call.moved&&!call.owner?'in':'out'),
   video:!!voiceIntent?.video||call.video,others:[],channel:call.channel};
  S.miniCall=false;S.spot=null;
  S.callChat=!rooms[key].guest&&rooms[key].kind==='group'&&innerWidth>=1270&&(!stream(key)||innerWidth>=1400);
 }
 // Answer and media readiness are separate events. Preserve the answer
 // if the other person hangs up before the protected tracks become active.
 if(call.phase==='connecting'||call.phase==='active')S.call.answered=true;
 if(call.startedAt){S.call.start=call.startedAt;S.call.connected=true;}
 S.mic=model.mic&&!model.deaf;S.cam=!!call.camera;S.ears=!model.deaf;
 voicePeers.clear();
 for(const p of call.peers){
  const i=personIndex(p);
  // A temporary guest initially has no profile, until both sides have
  // authenticated the pair and exchanged their ready messages.
  if(!people[i].friend&&p.phase==='active'&&people[i].name==='Участник'){
   Object.assign(people[i],{name:p.name,display:p.name,face:p.face});
  }
  voicePeers.set(i,p);
 }
 S.call.others=[...voicePeers.keys()];
 if(S.spot!=null&&S.spot!==SELF&&!voicePeers.has(S.spot))S.spot=null;
 if(S.cam||call.peers.some(p=>p.camera))S.call.video=true;
 const next=JSON.stringify([call.sid,call.phase,call.host,call.owner,call.awaitingRoster,call.canInvite,call.free,model.mic,model.muted,model.deaf,model.busy,
  model.needsResume,model.giving,model.settings?.ptt,model.settings?.micVolume,S.cam,...call.peers.map(p=>[p.id,p.name,p.face,p.phase,p.ringing,p.recovering,p.admitted,p.kickToken,p.muted,p.deaf,!!p.camera])]);
 const changed=voiceRoster!==next;voiceRoster=next;
 if(changed)lastHealth30=readHealth30(call.sid);
 if((changed||previous?.incoming?.sid!==incoming?.sid)&&typeof nativeSync30==='function')nativeSync30();
 if(command==='open'||(S.dialog==='outgoing'||previous?.call?.sid===call.sid&&previous.call.phase==='outgoing')&&call.phase!=='outgoing'){
  if(pendingDial30())outgoing(S.call.key,S.call.video,false);
  else{
   if(S.dialog==='outgoing')voiceCloseDialog();
   room(S.call.key);
  }
 }else if(changed){
  if(S.dialog==='callList')callMembers();
  if(S.dialog==='voiceInvite')refreshVoiceInvite();
  queueVoiceRender();
 }else paintSpeakers();
}
function voiceDispose(){
 lastHealth30=null;healthDialogSid30='';
 if(typeof mediaRelease==='function'){mediaRelease();clearIncoming30();}
 if(voiceMeter){clearTimeout(voiceMeter.timer);voiceMeter=null;}
 stopMicCheck();
 syncCallPower(null);
 soundVoice(null);
 voiceDestroyed=true;retryDial30=null;checkedRoster30=false;reportMismatch30=false;
 discardCamera(voicePreview);voicePreview=null;voiceIntent=null;voiceSwitch=null;voiceOptions=null;
 for(const [i,v] of voiceFeeds)releaseFeed(i,v);
 voicePeers.clear();voiceModel=null;voiceActions=null;
 voiceRoster='';voiceAudience='';voiceIncomingKey='';voiceDeclined='';voiceForwarded='';voiceDialList=null;
 S.call=null;S.mic=false;S.cam=false;S.ears=true;S.spot=null;
}


function groupDialReason30(){
 if(directMesh30()||meshCall())return 'В прямом Mesh можно говорить только вдвоём.';
 if(voiceModel?.elsewhere)return 'Сначала перейдите в разговор на этом устройстве или завершите его.';
 if(S.call||voiceModel?.call)return 'Завершите текущий разговор.';
 if(voiceModel?.incoming||voiceModel?.taking)return 'Дождитесь завершения текущего вызова.';
 if(!voiceActions||!api.voice())return 'Откройте профиль для звонка.';
 return '';
}
function dialOnce30(){
 const blocked=groupDialReason30();
 if(blocked)return toast(blocked);
 if(S.dialog!=='voiceGroup'||!voiceDialList?.adhoc)return;
 const ids=[...S.selected];
 if(!ids.length||ids.length>5||ids.some(i=>i===SELF||!friends.includes(i)||!online(i)||meshPerson(i))){
  refreshVoiceInvite();return toast('Проверьте, кто сейчас в сети, и выберите участников заново.');
 }
 const mic=joinWithMic();
 dismiss();
 if(ids.length===1)return requestCall(dm(ids[0]));
 // The existing group-call controller accepts an empty chat address. Its
 // temporary surface is created only on successful dial, never persisted.
 voiceIntent={adhoc:true,direction:'out',video:false};
 try{
  if(!voiceActions.call(ids.map(i=>people[i].uid),'Групповой вызов',false,'',false,mic)){
   if(!voiceModel?.error)toast('Не удалось начать вызов. Проверьте подключение.');
   return;
  }
  if(mic&&voiceModel?.call)voiceActions.mic(true);
 }finally{voiceIntent=null;}
}
function selectVoiceGroup(key,video){
 voiceDialList={key,video};
 showVoicePicker(true);
}
const inviteAvailable30=()=>!!voiceSeats()||voiceModel?.call?.phase==='active'&&voiceModel.call.free===0&&!meshCall()&&!directMesh30();
function showVoicePicker(group=false){
 if(groupMeshBlocked30())return;
 if(!group&&!voiceSeats()){
  if(inviteAvailable30())present('voiceFull30','Пригласить в разговор','<div class="note warn" role="status">Все 6 мест заняты. Пригласите друга, когда кто-то выйдет.</div>','','form-sheet');
  return;
 }
 S.selected=new Set();
 const limit=group?5:voiceSeats(),once=group&&voiceDialList?.adhoc;
 const caption=group?'Выберите до пяти друзей из этой беседы.':'Участник услышит разговор после подтверждения. Приглашение не открывает переписку или показ экрана.';
 const search=queryField('Найти друга');
 const lookup=group?search:`<details class="inviteSearch30" ${friends.length>8?'open':''}><summary aria-label="Найти друга">${frIcon('search',18)}</summary>${search.replace(' autofocus','')}</details>`;
 present(group?'voiceGroup':'voiceInvite',once?'Групповой вызов':group?'Участники разговора':'Пригласить в разговор',
  `<p class="${group?'notice':'note'}">${once?'Выберите до пяти друзей. Вызов не создаст новую беседу.':caption}</p>${lookup}<div id="results" class="picker-list scroll"></div>`,
  actions('addToVoice',once?(joinWithMic()?'Позвонить с микрофоном':'Позвонить без микрофона'):group?'Далее':'Пригласить',true,'close','primary',`<small id="seatCount">0 из ${limit}</small>`),group?'picker':'picker voiceInvite30');
 const details=$('.inviteSearch30',dialog);
 if(details)details.ontoggle=()=>{
  if(!details.isConnected)return;
  const input=$('#query',details);
  if(details.open)input.focus({preventScroll:true});
  else if(input.value){input.value='';refreshVoiceInvite();}
 };
 refreshVoiceInvite();
}
// Blurring a changed search field can fire change between pointerdown and
// click. Comparing browser-serialized HTML replaces the pressed row even if
// no result changed. Keep the exact markup for this picker only.
const voiceInviteMarkup30=new WeakMap();
function refreshVoiceInvite(){
 if(!['voiceGroup','voiceInvite'].includes(S.dialog)||!$('#results',dialog))return;
 const group=S.dialog==='voiceGroup';
 if(group&&!voiceDialList)return;
 const space=group?5:voiceSeats();
 const currentGroup=roleGroup30(rooms[S.call?.key]);
 const ids=group&&!voiceDialList.adhoc?voiceCandidates(voiceDialList.key):friends.filter(i=>online(i)&&!meshPerson(i)&&!voicePeers.has(i)&&
  (!currentGroup||!groupRoles30.role(currentGroup,i)||groupRoles30.can(currentGroup,'voice',i)));
 const valid=new Set(ids);
 let n=0;
 for(const i of S.selected){
  if(!valid.has(i)||n>=space)S.selected.delete(i);
  else n++;
 }
 const query=$('#query',dialog).value;
 const html=ids.filter(i=>matches([people[i].display,people[i].tag],query)).map(i=>{
  const selected=S.selected.has(i);
  return `<button class="listline" ${act('voicePick',i)} aria-pressed="${selected}" ${!selected&&n>=space?'disabled':''}>
    ${ava(i,group?36:32,group)}<span class="friend-info"><b class="cut">${displayName(i)}</b><small>${esc(people[i].status)}</small></span>${group?selectLine(i,selected):frIcon(selected?'done':'add',18)}</button>`;
 }).join('')||empty('Нет доступных друзей',query?'Попробуйте другое имя.':'Дождитесь, пока друзья появятся в сети.');
 const results=$('#results',dialog);
 if(voiceInviteMarkup30.get(results)!==html){
  const focus=root.activeElement?.dataset,top=results.scrollTop;
  results.innerHTML=html;voiceInviteMarkup30.set(results,html);results.scrollTop=top;
  if(focus?.do==='voicePick')$(`[data-val="${+focus.val}"]`,results)?.focus({preventScroll:true});
 }
 if(!group)dialog.classList.toggle('voiceSelected30',n>0);
 $('#submit',dialog).disabled=!n||n>space;
 $('#seatCount',dialog).textContent=space?`Выбрано ${n} из ${space}`:'Нет свободных мест';
}
// The input and the speech gate share one dBFS scale. Volume is applied
// downstream, so changing gain must not move the input or threshold marker.
const micDb=(n,places=0)=>Number(n.toFixed(places)).toString().replace('-', '−').replace('.',',')+' дБ';
const micPosition=db=>Math.max(0,Math.min(100,(db+66)*100/66))+'%';
let voiceMeter=null;
function updateMicLevel(){
 const meter=voiceMeter;
 if(!meter||!voiceOptions)return;
 const {panel,gate,bar,value,state,threshold,auto}=meter;
 const sample=micCheck?micCheck.audio?.level?.():S.call&&!meshCall()?voiceActions?.level?.():null;
 const live=Number.isFinite(sample?.db);
 const db=live?sample.db:-100,manual=voiceOptions.threshold>0;
 const actual=Number.isFinite(sample?.thresholdDb)?sample.thresholdDb:null;
 const limit=manual?FrameVoiceAudio.thresholdDb(voiceOptions.threshold):
  S.call&&voiceModel?.settings?.threshold?null:actual;
 const label=micDb(limit??-47,manual?1:0);
 // While a call is live, only the proposed marker moves. Its actual gate
 // and device remain unchanged until the user explicitly saves.
 const passing=live&&sample.open,changed=S.call&&voiceOptions.threshold!==voiceModel?.settings?.threshold;
 const text=!live?S.call?'Нет входа':micCheck?'Подключение…':'Нет замера':
  db>=-1?'У пика':passing?'Звук проходит':voiceOptions.micVolume===0&&!S.call?'Без звука':
  db<=(actual??-100)?'Ниже порога':'Звук отсечён';
 const tone=!live?'idle':db>=-1?'peak':passing?'open':'quiet';
 if(panel.dataset.tone!==tone)panel.dataset.tone=tone;
 if(state.textContent!==text)state.textContent=text;
 const level=!live?'— дБ':db<=-100?'−∞ дБ':micDb(db);
 if(value.textContent!==level)value.textContent=level;
 if(meter.db!==db||meter.text!==text){
  meter.text=text;
  meter.db=db;bar.style.setProperty('--mic-level',micPosition(db));
  const percent=$('#voicePercent30',dialog);
  if(percent)percent.textContent=live?Math.floor(parseFloat(micPosition(db)))+'%':'0%';
  bar.setAttribute('aria-valuenow',String(Math.round(db)));bar.setAttribute('aria-valuetext',live?level+' · '+text:text);
 }
 if(meter.limit!==limit||meter.manual!==manual){
  meter.limit=limit;meter.manual=manual;
  panel.style.setProperty('--gate',micPosition(limit??-47));
  auto.setAttribute('aria-pressed',String(!manual));
  if(meter.choice){
   meter.choice.setAttribute('aria-checked',String(!manual));
   $('.toggle',meter.choice).classList.toggle('on',!manual);
   meter.scale.hidden=!manual;
   // The analyser ends at 0 dB, but the manual slider ends at -12 dB.
   const fraction=(gate.valueAsNumber-Number(gate.min))/(Number(gate.max)-Number(gate.min));
   meter.scale.style.setProperty('--gate','calc(8px + (100% - 16px) * '+fraction+')');
  }
  gate.setAttribute('aria-valuetext',manual?label:limit==null?'Автоматически':'Автоматически, '+label);
  if(threshold.textContent!==label)threshold.textContent=label;
 }
 const tip=changed?'В звонке новый порог начнёт действовать после сохранения.':
  manual?'Сдвигайте метку вправо, пока щелчки остаются слева, а речь проходит.':
  'Авто подстраивает порог под фон. Для ручной настройки сдвиньте метку на шкале.';
 if(meter.tip.textContent!==tip){meter.tip.textContent=tip;gate.title=tip;}
}
function watchMicLevel(){
 const meter=voiceMeter;
 if(!meter)return;
 clearTimeout(meter.timer);
 if(!meter.panel.isConnected||voiceOptions!==meter.options||S.dialog!=='voiceSettings'){voiceMeter=null;return;}
 updateMicLevel();
 if(micCheck||S.call)meter.timer=setTimeout(watchMicLevel,65);
}
function mountMicLevel(options){
 if(voiceMeter)clearTimeout(voiceMeter.timer);
 const gate=$('#voiceThreshold',dialog),auto=$('#voiceAuto',dialog);
 voiceMeter={options,gate,auto,panel:$('.mic-signal',dialog),bar:$('#micCheckLevel',dialog),
  value:$('#micDb',dialog),state:$('#micGateState',dialog),threshold:$('#voiceLevel',dialog),tip:$('#micGateTip',dialog)};
 auto.onclick=()=>{gate.value=0;voiceInput(gate);};
 const choice=$('#voiceAutomatic30',dialog);
 if(choice){
  voiceMeter.choice=choice;voiceMeter.scale=$('.manualGate30',dialog);
  choice.onclick=()=>{gate.value=+gate.value?0:Math.max(1,Math.round(((voiceMeter.limit??-47)+66)/.54));voiceInput(gate);};
 }
 // The display marker follows the automatic threshold. Arrow adjustments
 // start from that mark, instead of jumping all the way to minimum.
 gate.onkeydown=e=>{
  if(+gate.value||!['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(e.key))return;
  e.preventDefault();
  const step=e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:1;
  gate.value=Math.max(1,Math.round(((voiceMeter.limit??-47)+66)/.54)+step);voiceInput(gate);
 };
 watchMicLevel();
}
function previewMicSettings(){
 if(micCheck?.kind==='room')stopMicCheck();
 if(micCheck?.kind==='listen')monitorChange();
 else if(micCheck)micCheck.audio.preview({threshold:voiceOptions.threshold,micVolume:voiceOptions.micVolume,ptt:false});
 updateMicLevel();
}
function voiceInput(el){
 if(el.id==='query'&&['voiceInvite','voiceGroup'].includes(S.dialog)){refreshVoiceInvite();return true;}
 if(el.id==='query'&&S.dialog==='newCall')return true;
 if(el.dataset?.gain!=null&&S.dialog==='callList'){
  const p=voicePeer(+el.dataset.gain);
  if(p?.id&&p.phase==='active')voiceActions.volume(p.id,+el.value/100);
  el.nextElementSibling.textContent=el.value+'%';el.style.setProperty('--fraction',el.value/2+'%');
  el.setAttribute('aria-valuetext',el.value+'%');return true;
 }
 if(el.id==='voiceListenLevel'&&voiceOptions){
  el.style.setProperty('--fraction',el.value+'%');
  $('#voiceListenPercent',dialog).textContent=el.value+'%';
  el.setAttribute('aria-valuetext',el.value+'%');
  if(micCheck?.live)micCheck.audio.monitorVolume(+el.value);
  return true;
 }
 if(el.id==='voiceHold'&&voiceOptions){
  voiceOptions.holdMs=+el.value;
  $('#voiceHoldTime',dialog).textContent=el.value+' мс';
  el.style.setProperty('--fraction',(el.value-120)/4.8+'%');monitorChange();return true;
 }
 if(el.id==='voiceMicVolume'&&voiceOptions){
  voiceOptions.micVolume=+el.value;el.style.setProperty('--fraction',el.value/2+'%');
  $('#voiceMicLevel').textContent=el.value+'%';previewMicSettings();
  el.setAttribute('aria-valuetext',el.value==='0'?'0%, без звука':el.value+'%');return true;
 }
 if(el.id==='voiceOutputVolume'&&voiceOptions){
  voiceOptions.outputVolume=+el.value;el.style.setProperty('--fraction',el.value+'%');
  $('#voiceOutputLevel',dialog).textContent=el.value+'%';
  el.setAttribute('aria-valuetext',el.value+'%');return true;
 }
 if(el.id==='voiceThreshold'&&voiceOptions){
  voiceOptions.threshold=+el.value;previewMicSettings();return true;
 }
 return false;
}
function voiceSettingsError(message){
 const box=$('#voiceSettingsError',dialog);
 if(!box||S.dialog!=='voiceSettings')return;
 box.textContent=message;box.hidden=!message;
 if(message)box.scrollIntoView({block:'nearest'});
}
// The output of this temporary graph is connected to a local sink only
// after an explicit click. No recorder, sample buffers or call peers.
let micCheck=null;
function micBusy(){
 return S.dialog!=='voiceSettings'||!dialog.open||document.hidden||S.call||voiceModel?.incoming||
  recording||S.share||api.voice()?.busy()||!voiceOptions||window.FrameAndroid?.foreground===false;
}
function monitorFeedback(check,force=false){
 if(check!==micCheck||!check.live)return;
 const mode=micMode(check.audio.processing);
 if(!force&&mode===check.mode)return;
 check.mode=mode;
 check.hint.textContent=(voiceOptions.micVolume?'':'Без звука · ')+mode;
}
function monitorChange(){
 const check=micCheck;
 if(check?.kind!=='listen'||!check.live||check.refreshing)return;
 if(micBusy()||voiceOptions.ptt){stopMicCheck();return;}
 const version=++check.version;
 check.audio.configure({...voiceOptions}).then(ok=>{
  if(check!==micCheck||version!==check.version)return;
  if(ok)monitorFeedback(check,true);
  else{
   // Keep the same capture and the last working controls when the device
   // refuses a live filter change. Never request a replacement microphone.
   check.refreshing=true;
   Object.assign(voiceOptions,check.audio.settings);
   refreshVoiceControls();
   check.refreshing=false;
   check.hint.textContent='Устройство отклонило смену фильтра. Слышите прежние настройки.';
  }
 }).catch(()=>{if(micCheck===check&&version===check.version)stopMicCheck('failed','Не удалось обновить обработку.');});
}
function stopMicCheck(status='stopped',message='Проверка остановлена'){
 const check=micCheck;
 if(!check)return;
 micCheck=null;clearTimeout(check.timer);clearInterval(check.clock);check.audio.close();
 check.button.innerHTML=check.label;
 if(check.kind==='listen'){
  check.button.setAttribute('aria-pressed','false');
  check.button.closest('.mic-signal')?.classList.remove('listening');
 }
 for(const b of $$('.micTools button',dialog))b.disabled=false;
 check.hint.textContent=message;check.hint.dataset.result=status;
 const meter=$('#micProgress',dialog);if(meter)meter.hidden=true;
 watchMicLevel();
 window.FrameAndroid?.micStatus?.(status);
}
function micMode(actual){
 if(!actual)return '';
 return actual.local?'RNNoise · на устройстве':actual.noise===true?'Системное шумоподавление':
  actual.noise===false?'Шумоподавление выключено':'Устройство не сообщает о шумоподавлении';
}
function micAdvice(check){
 const peak=Math.max(-100,...check.levels);
 if(peak>=-1)return 'Слишком громко. Уменьшите усиление на микрофоне.';
 if(peak<-55)return 'Почти не слышно. Проверьте микрофон или подойдите ближе.';
 if(!check.heard)return 'Порог заглушает сигнал. Включите автоматическую чувствительность.';
 if(peak<-32)return 'Тихо. Подойдите ближе к микрофону.';
 return 'Звук проходит без перегрузки.';
}
function micCalibration(check){
 const result=FrameVoiceAudio.calibrate(check.phases,voiceOptions.agc);
 if(!result){
  stopMicCheck('silent','Голос и фон трудно различить. Подойдите ближе и повторите три шага. Ничего не изменено.');
  return;
 }
 const {threshold,micVolume,strong,background}=result;
 const mode=voiceOptions.noise&&!voiceOptions.system?(strong?'Сильное':'Авто'):'Как выбрано';
 stopMicCheck('signal','Фон '+micDb(background)+'. Порог '+micDb(FrameVoiceAudio.thresholdDb(threshold))+
  ', громкость '+micVolume+'%. Шумоподавление · '+mode+'. Послушайте результат перед сохранением.');
 // Keep explicit Off, system DSP, PTT, routes and all unrelated preferences.
 Object.assign(voiceOptions,{threshold,micVolume});
 if(voiceOptions.noise&&!voiceOptions.system)voiceOptions.strong=strong;
 refreshVoiceControls();
}
function monitorRouteChanged(check,removed=false){
 if(check?.kind!=='listen')return false;
 const current=window.FrameAndroid?.routes?.current;
 // The first device list may arrive with the permission response.
 if(!check.route&&current)check.route=current;
 if(!removed&&(!check.route||check.route===current))return false;
 if(check===micCheck)stopMicCheck('stopped','Аудиоустройство изменилось. Прослушивание остановлено.');
 return true;
}
async function testMic(button,kind='meter'){
 if(micCheck){stopMicCheck();return;}
 if(micBusy()){
  voiceSettingsError('Сначала завершите звонок, запись или показ.');return;
 }
 if(!voiceOptions.micVolume||voiceOptions.ptt){
  voiceSettingsError(voiceOptions.ptt?'Для проверки отключите режим по нажатию.':'Увеличьте громкость микрофона.');return;
 }
 voiceSettingsError('');
 const hint=$('#micCheckHint',dialog),meter=$('#micProgress',dialog);
 hint.hidden=false;
 const check=micCheck={button,hint,heard:false,kind,route:window.FrameAndroid?.routes?.current,levels:[],phases:[[],[],[]],label:button.innerHTML};
 check.outputsKnown=!!voiceOptions.output||!window.FrameAndroid?.watchRoutes&&$('#voiceOut',dialog).options.length>1;
 for(const b of $$('.micTools button',dialog))b.disabled=b!==button;
 button.textContent='Остановить';
 hint.textContent='Подключаем микрофон…';hint.dataset.result='opening';
 window.FrameAndroid?.micStatus?.('opening');
 check.audio=new FrameVoiceAudio({
  initial:voiceOptions,purpose:kind,
  // A late worklet fallback changes the active mode without a UI edit.
  changed:()=>monitorFeedback(check),
  error:message=>{if(micCheck===check)stopMicCheck('failed',message);},
  speaking:(id,on)=>{
   if(micCheck!==check||id!=='self')return;
   if(on)check.heard=true;
   updateMicLevel();
  }
 });
 try{
  const opened=await check.audio.enable(true);
  if(micCheck!==check)return;
  if(!opened||micBusy()){stopMicCheck();return;}
  if(kind==='listen'){
   if(monitorRouteChanged(check))return;
   const level=$('#voiceListenLevel',dialog);
   voiceInput(level);
   if(!await check.audio.listenLocal(+level.value)){
    if(micCheck===check)stopMicCheck('failed','Проверьте выбранные наушники.');return;
   }
   if(micCheck!==check||monitorRouteChanged(check))return;
   if(micBusy()){stopMicCheck();return;}
   check.live=true;check.version=0;
   button.closest('.mic-signal').classList.add('listening');
   button.innerHTML=frIcon('square',17)+'Остановить';button.setAttribute('aria-pressed','true');
   hint.dataset.result='listening';watchMicLevel();
   window.FrameAndroid?.micStatus?.('listening');monitorChange();
   return;
  }
  const start=performance.now(),duration=kind==='room'?11:5;
  meter.max=duration;meter.value=0;meter.hidden=false;
  hint.dataset.result='listening';watchMicLevel();
  window.FrameAndroid?.micStatus?.('listening');
  const tick=()=>{
   if(micCheck!==check)return;
   if(micBusy()){stopMicCheck();return;}
   const t=(performance.now()-start)/1000,phase=t<3?0:t<8?1:2;
   const db=check.audio.level()?.db;
   if(Number.isFinite(db)){
    check.levels.push(db);
    if(t-[0,3,8][phase]>.35)check.phases[phase].push(db);
   }
   meter.value=t;
   const msg=kind==='room'?['1 из 3 · Помолчите, измеряем фон','2 из 3 · Говорите обычным голосом','3 из 3 · Скажите фразу тихо'][phase]:
    'Скажите несколько слов';
   const left=Math.max(0,Math.ceil((kind==='room'?[3,8,11][phase]:duration)-t));
   const line=msg+' · '+left+' с';
   if(hint.textContent!==line)hint.textContent=line;
  };
  check.clock=setInterval(tick,80);tick();
  check.timer=setTimeout(()=>{
   if(micCheck!==check)return;
   if(kind==='room')micCalibration(check);
   else stopMicCheck(check.heard?'signal':'silent',micAdvice(check)+' '+micMode(check.audio.processing)+'.');
  },duration*1000);
 }catch{if(micCheck===check)stopMicCheck('failed','Не удалось запустить проверку звука.');}
}
listen(document,'visibilitychange',()=>{if(document.hidden)stopMicCheck();});
listen(window,'frameroomactivity',()=>{if(!window.FrameAndroid?.foreground)stopMicCheck();});
listen(window,'pagehide',()=>stopMicCheck());
if(navigator.mediaDevices?.addEventListener)listen(navigator.mediaDevices,'devicechange',()=>{
 if(micCheck?.kind!=='listen')return;
 if(!monitorRouteChanged(micCheck,micCheck.live||micCheck.outputsKnown))micCheck.outputsKnown=true;
});
function markVoiceChanges(){
 const footer=$('.settingFoot30',dialog),note=$('#audioApply30',dialog);
 if(footer)footer.hidden=false;
 if(note)note.hidden=true;
}
function drawNoiseModes(){
 const options=voiceOptions;
 const mode=options.system?'system':options.strong?'strong':'auto';
 for(const b of $$('[data-do=micMode]',dialog)){
  b.setAttribute('aria-pressed',String(options.noise&&mode===b.dataset.val));
 }
 $('#noiseHelp',dialog).textContent=!options.noise?'Шумоподавление отключено.':
  options.system?'Только фильтр устройства.':
  options.strong?'Для шумных мест. Тихие звуки могут стать слабее.':
  'Подстраивается под фон и сохраняет тихую речь.';
}
function refreshVoiceControls(){
 for(const b of $$('.audioToggle30[data-do]',dialog)){
  const k=b.dataset.do.slice(6);
  b.setAttribute('aria-checked',String(!!voiceOptions[k]));$('.toggle',b).classList.toggle('on',!!voiceOptions[k]);
 }
 for(const [id,k] of [['voiceMicVolume','micVolume'],['voiceThreshold','threshold'],['voiceHold','holdMs']]){
  const el=$('#'+id,dialog);el.value=voiceOptions[k];voiceInput(el);
 }
 drawNoiseModes();markVoiceChanges();
}
function installMicTools(){
 const panel=$('.audioPage30',dialog);
 panel.addEventListener('click',e=>{
  const option=e.target.closest('[data-do=micMode]');
  if(option){
   if(micCheck?.kind!=='listen')stopMicCheck();
   voiceOptions.noise=true;voiceOptions.system=option.dataset.val==='system';
   voiceOptions.strong=option.dataset.val==='strong';refreshVoiceControls();
  }
  if(e.target.closest('#micDefaults')){
   if(micCheck?.kind!=='listen')stopMicCheck();
   const {input,output,outputVolume,route,ptt,micVolume}=voiceOptions;
   Object.assign(voiceOptions,FrameVoiceAudio.defaults(),{input,output,outputVolume,route,ptt});
   if(micVolume===0)voiceOptions.micVolume=0;
   refreshVoiceControls();
  }
 });
 panel.addEventListener('input',e=>{
  if(e.target.matches('select')||micCheck?.kind==='room')stopMicCheck();
 });
 drawNoiseModes();
}
const routeNames={phone:'Телефон',speaker:'Громкая связь',wired:'Проводные наушники',
 usb:'Гарнитура USB',bluetooth:'Bluetooth',aid:'Слуховой аппарат',other:'Аудиоустройство'};
function routeChoices(data){
 const devices=data?.devices||[],seen={};
 return [{id:'',name:'Автоматически',type:'auto'},...devices.map(({id,type})=>{
  const n=seen[type]=(seen[type]||0)+1;
  return {id,type,name:(routeNames[type]||routeNames.other)+(devices.filter(d=>d.type===type).length>1?' '+n:'')};
 })];
}
function drawRoutes(event){
 const data=window.FrameAndroid?.routes;
 if(!data)return;
 const items=routeChoices(data);
 const actual=items.find(item=>item.id&&item.id===data.current);
 const problem=data.error==='removed'?'Устройство отключено. Выход выбирает Android.':
  data.error?'Android не смог переключить звук. Проверьте доступные устройства.':'';
 if(event&&problem)toast(problem);
 const quick=$('[data-do=routeCall]');
 if(quick){
  quick.setAttribute('aria-label','Вывод звука'+(actual?' · '+actual.name:''));
  quick.classList.toggle('route-loud',actual?.type==='speaker');
 }
 if(S.dialog==='voiceSettings'&&voiceOptions){
  const select=$('#voiceOut',dialog);
  if(!select)return;
  const key=voiceOptions.route??data.saved;
  select.replaceChildren(...items.map(item=>new Option(item.name,item.id)));
  select.value=items.some(item=>item.id===key)?key:'';
  if(event)monitorRouteChanged(micCheck,data.error==='removed');
  if(voiceOptions.route!==undefined)voiceOptions.route=select.value;
  select.disabled=items.length===1;
  select.onchange=()=>{stopMicCheck();voiceOptions.route=select.value;};
  $('#routeNote',dialog).textContent=key&&!select.value?'Сохранённый выход недоступен. Звук выберет Android.':
   '';
 }
 if(S.dialog!=='routeCall')return;
 const list=$('#routeList',dialog);
 if(!list)return;
 list.innerHTML=items.map(({id,name,type})=>{
  const on=data.selected===id;
  return '<button class="route-item" role="radio" aria-checked="'+on+'" '+act('selectRoute',id)+'>'+
   icon(type==='phone'?'Smartphone':type==='speaker'?'Volume2':type==='auto'?'AudioLines':'Headphones',21)+
   '<span class="grow">'+esc(name)+'</span>'+(on?icon('Check',18):'')+'</button>';
 }).join('');
 $('#routeStatus',dialog).textContent=problem||(data.pending?'Переключаем звук…':actual?'Сейчас звучит · '+actual.name:
  'Устройство выбирает Android.');
}
function openRoutes(){
 if(!S.call||!window.FrameAndroid?.watchRoutes)return;
 present('routeCall','Вывод звука','<div id="routeList" role="radiogroup" aria-label="Устройство вывода"></div>'+
  '<p class="hint" id="routeStatus" role="status">Проверяем доступные устройства…</p>'+
  '<p class="hint">Выбор действует до конца разговора.</p>','','form-sheet');
 drawRoutes();window.FrameAndroid.watchRoutes(true);
}
listen(window,'frameroomroutes',drawRoutes);
// The full settings window can switch pages without a dialog close event.
listen(dialog,'click',event=>{
 if(event.target.closest('.settingRail30.showList [aria-current]')||!event.target.closest('.settingRail30 .entry,.rail [data-do]'))return;
 if(S.dialog==='voiceSettings')voiceDismiss();
 if(S.dialog==='streamQuality'&&qualityEditor?.defaults)qualityEditor=null;
},true);
async function voiceSettings(deviceId=''){
 stopMicCheck();
 if(!voiceActions||!voiceModel)return toast('Откройте профиль для настройки звука');
 const options=voiceOptions={...FrameVoiceAudio.defaults(),...voiceModel.settings};
 const mobile=!!window.frameRoomAndroid;
 const device=(id,label,icon)=>`<label class="camera-device${deviceId===id?' requested-device':''}">
   <span class="audioHeading30">${frIcon(icon,18)}${label}</span>
   <select id="${id}" disabled><option>Системное устройство</option></select>
  </label>`;
 const gain=(id,out,label,max,value)=>`<label class="gain30" for="${id}">${mobile&&id!=='voiceListenLevel'?'Громкость':label}<span>
  <input type="range" aria-label="${label}" id="${id}" min="0" max="${max}" value="${value}"><output id="${out}" for="${id}"></output></span></label>`;
 const switches=[['noise','Шумоподавление'],['echo','Эхоподавление'],['agc','Автогромкость']];
 const toggle=(k,t)=>`<button type="button" class="audioToggle30" ${k==='auto'?'id="voiceAutomatic30"':act('voice-'+k)}
  role="switch" aria-checked="${k==='auto'?!options.threshold:!!options[k]}"><span>${t}</span>
  <span class="switch toggle ${options[k]?'on':''}" aria-hidden="true"></span></button>`;
 const actual=voiceActions.processing();
 const notices=actual?switches.filter(([k])=>actual[k]!==options[k]).map(([k,t])=>t+' · '+(actual[k]==null?'нет данных':actual[k]?'сейчас включено':'сейчас выключено')):[];
 const testingAllowed=!S.call&&!recording&&!S.share;
 const settings=`<div class="audio-prefs audioPage30" data-zone="V08">
  ${meshCall()?'<small class="audio-notice">В Mesh очистка меняется при следующем включении микрофона. Звук и отключение микрофона управляются в самом звонке.</small>':''}
  <div class="mic-signal${testingAllowed?' micTools':' callSignal30'}" data-tone="idle">
   <div class="checkTitle30">
    <span class="checkIcon30">${frIcon('wave',24)}</span>
    <div><b>${testingAllowed?'Проверка голоса':'Уровень микрофона'}</b>
     ${testingAllowed?'<small class="micPrivacy">В наушниках, без записи и отправки</small>':''}
     ${testingAllowed?'<small id="micCheckHint" role="status" hidden></small>':''}
    </div>
   </div>
   ${testingAllowed?`<button type="button" ${act('micListen')} aria-pressed="false">${frIcon('head',18)}Слышать себя</button>`:''}
   <div class="checkMeter30">
    <div class="meterTrack30"><div id="micCheckLevel" role="meter" aria-label="Уровень входа до усиления" aria-valuemin="-100" aria-valuemax="0" aria-valuenow="-100"><i></i></div>
     <output id="voicePercent30">0%</output></div>
    <div class="reading30"><span id="micGateState"></span><span id="micDb"></span></div>
   </div>
   ${testingAllowed?`
    <progress id="micProgress" hidden aria-label="Ход проверки"></progress>
    ${gain('voiceListenLevel','voiceListenPercent','Громкость проверки',100,60)}
    <div class="checkTasks30">
     <button type="button" ${act('testMic')}>${frIcon('stats',16)}Проверить уровень</button>
     <button type="button" ${act('micRoom')} title="Настроить микрофон под шум в комнате">${frIcon('tune',16)}Автонастройка</button>
    </div>`:''}
  </div>
  <div class="devices30">
   <div class="soundDevice30">
    ${device('voiceIn','Микрофон','mic')}
    <div class="deviceVolume30">${gain('voiceMicVolume','voiceMicLevel','Громкость микрофона',200,options.micVolume)}
     <button type="button" id="voiceMicReset" title="Сбросить до 100%" aria-label="Сбросить громкость микрофона до 100%">${frIcon('retry',16)}</button>
    </div>
   </div>
   <div class="soundDevice30">
    ${device('voiceOut',mobile?'Звук в звонке':'Вывод звука','head')}
    <div class="deviceVolume30">${gain('voiceOutputVolume','voiceOutputLevel','Громкость собеседников',100,options.outputVolume)}</div>
    ${window.FrameAndroid?.watchRoutes?'<small id="routeNote"></small>':''}
   </div>
  </div>
  <div class="processing30 voiceClean30">
   <div class="noisePick30">
    ${toggle('noise','Шумоподавление')}
    <div role="group" aria-label="Режим шумоподавления" class="noiseModes">
     <button type="button" ${act('micMode','auto')}>Авто</button>
     <button type="button" ${act('micMode','strong')}>Сильное</button>
     <button type="button" ${act('micMode','system')}>Система</button>
    </div>
    <small id="noiseHelp"></small>
   </div>
   ${toggle('auto','Автоматическая чувствительность')}
   <div class="manualGate30" hidden>
    <div class="mic-scale"><span class="mic-mark" aria-hidden="true"></span>
     <input id="voiceThreshold" type="range" min="0" max="100" step="1" value="${options.threshold}" aria-describedby="micGateTip">
     <div class="mic-ticks" aria-hidden="true"><span>−66</span><span>−48</span><span>−36</span><span>−24</span><span>−12</span><span>0</span></div>
    </div>
    <div class="mic-limit"><label for="voiceThreshold">Отсечение тихого звука</label><output id="voiceLevel" for="voiceThreshold"></output>
     <button type="button" id="voiceAuto" aria-label="Автоматический порог речи" aria-pressed="false">Авто</button></div>
    <small id="micGateTip"></small>
   </div>
   ${switches.slice(1).map(([k,t])=>toggle(k,t)).join('')}
   ${actual?'<small>'+micMode(actual)+(notices.length?' · '+notices.join(' · '):'')+'</small>':''}
   ${!mobile||voiceActions.hold||options.ptt?toggle('ptt',mobile?'Говорить по нажатию':'Говорить по Ctrl+Пробел')+
    '<small class="holdHelp30"'+(options.ptt?'':' hidden')+'>В Mesh микрофон включается отдельно.</small>':''}
   <details class="micAdvanced"><summary>${frIcon('tune',17)}Дополнительные настройки${frIcon('fold',16)}</summary>
   <div class="processing30">
    <label class="gain30" for="voiceHold">Задержка закрытия микрофона<span>
     <input id="voiceHold" type="range" min="120" max="600" step="10" value="${options.holdMs}">
     <output id="voiceHoldTime" for="voiceHold"></output></span></label>
    ${toggle('rumble','Убрать низкий гул')}
    ${toggle('limiter','Смягчать громкие пики при усилении')}
    <small>Эхоподавление и автогромкость зависят от устройства. Если локальная модель недоступна, используется системная очистка.</small>
    <button type="button" id="micDefaults">Сбросить обработку и усиление</button>
   </div>
   </details>
  </div>
  ${mobile?'':'<small id="audioApply30">Для звонков изменения вступят в силу после сохранения.</small>'}
  <small id="voiceSettingsError"  class="danger-text" role="alert" hidden></small></div>`;
 presentSetting30('voiceSettings','Микрофон и звук',settings,'voice',actions('voiceSave','Сохранить'));
 if(!mobile){
  // Do not change the live input, push-to-talk or routing on preview.
  const panel=$('.audioPage30',dialog),footer=$('.settingFoot30',dialog);
  footer.hidden=true;
  const dirty=event=>{if(event?.target.id!=='voiceListenLevel')markVoiceChanges();};
  panel.addEventListener('input',dirty);
  panel.addEventListener('change',dirty);
  panel.addEventListener('click',e=>{
   if(e.target.closest('.audioToggle30,#voiceMicReset,#voiceAuto'))dirty();
  });
 }
 installMicTools();
 voiceInput($('#voiceHold',dialog));
 voiceInput($('#voiceOutputVolume',dialog));
 if(window.FrameAndroid?.watchRoutes){
  options.output='';drawRoutes();window.FrameAndroid.watchRoutes(true);
 }
 mountMicLevel(options);
 const volume=$('#voiceMicVolume',dialog);
 voiceInput(volume);
 $('#voiceMicReset',dialog).onclick=()=>{volume.value=100;voiceInput(volume);};
 try{
  const list=await voiceActions.devices();
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  for(const [selector,items,key] of [['#voiceIn',list.inputs,'input'],['#voiceOut',list.outputs,'output']]){
   if(key==='output'&&window.FrameAndroid?.watchRoutes)continue;
   const select=$(selector,dialog);
   select.replaceChildren(new Option(mobile?'По выбору Android':'Системное устройство',''));
   for(const item of items)if(item.deviceId)select.add(new Option(item.label||'Устройство '+select.options.length,item.deviceId));
   if(options[key]&&!items.some(o=>o.deviceId===options[key]))select.add(new Option('Ранее выбранное устройство',options[key]));
   select.value=options[key];select.disabled=select.options.length<2;
   select.title=select.selectedOptions[0].text;
   if(deviceId===select.id&&root.activeElement===dialog&&!select.disabled)select.focus();
   select.onchange=()=>{
    stopMicCheck('stopped','Устройство изменено. Повторите проверку.');
    options[key]=select.value;select.title=select.selectedOptions[0].text;
    if(key==='input'){
     const profile=FrameVoiceAudio.profile(select.value);
     if(profile){
      const silent=options.micVolume===0;
      Object.assign(options,profile);if(silent)options.micVolume=0;
      refreshVoiceControls();
     }
    }
   };
  }
 }catch{if(voiceOptions===options)voiceSettingsError('Не удалось получить список устройств. Текущий выбор сохранён.');}
}
async function saveVoiceSettings(button){
 stopMicCheck();
 const options=voiceOptions;
 if(!options||button.disabled)return;
 const form=$('.audio-prefs',dialog);
 button.disabled=true;form.inert=true;voiceSettingsError('');
 try{
  const ok=await voiceActions.configure(options);
  if(voiceOptions!==options||S.dialog!=='voiceSettings')return;
  if(ok&&options.route!==undefined&&!window.FrameAndroid?.chooseRoute(options.route,true))
   return voiceSettingsError('Выход недоступен. Выберите устройство ещё раз.');
  if(ok){dismiss();toast('Настройки звука сохранены');}
  else voiceSettingsError(voiceModel.error||'Не удалось применить настройки звука. Проверьте выбранные устройства.');
 }catch{if(voiceOptions===options)voiceSettingsError('Не удалось применить настройки звука. Повторите попытку.');}
 finally{button.disabled=false;form.inert=false;}
}
function voiceAction(a,v,button){
 if(typeof media30Action==='function'&&media30Action(a,v,button))return true;
 switch(a){
 case 'connectCaller':
 case 'declineCaller':{
  const ring=voiceModel?.incoming;
  if(!ring?.waiting||ring.sid!==v)break;
  const connect=a==='connectCaller';
  if(connect)voiceForwarded=v;else voiceDeclined=v;
  if(voiceActions.answerWaiting(v,connect)){
   handledIncomingCall(ring);
   if(connect)toast('Приглашение отправлено. Ждём подтверждения.');
  }
  break;
 }
 case 'takeCall':
 case 'mediaGrant':
  if(directMesh30()||S.call||voiceModel?.taking||!voiceModel?.elsewhere?.available||voiceModel.elsewhere.sid!==v)break;
  if(recording||S.writing||S.share){toast('Сначала завершите запись или показ.');break;}
  if(a==='takeCall'){mediaMoveConfirm30(voiceModel.elsewhere);break;}
  if(S.dialog!=='mediaMove'||dialog.dataset.moveSid!==v)break;
  dismiss();
  stopMicCheck();voiceActions.take(v);break;
 case 'join':requestCall(v);break;
 case 'video':requestCall(v,true);break;
 case 'cam':toggleVideo();break;
 case 'startVideo':voiceConfirm();break;
 case 'previewCam':{
  const p=voicePreview;
  if(!p)break;
  if(p.stream||p.loading){discardCamera(p);p.message='';previewContent();}
  else openPreviewCamera(p,p.device);
  break;
 }
 case 'previewMic':if(voicePreview){voicePreview.mic=!voicePreview.mic;voicePreview.micChanged=true;previewContent();if(typeof nativeSync30==='function')nativeSync30();}break;
 case 'minCall':{
  if(!S.call)break;
  const key=S.call.key,r=rooms[key];
  if(!r||r.adhoc)navigate('calls');
  else if(S.call.channel&&!frMobile&&!r.guest&&r.kind==='voice'&&!stream(key))room(key,true);
  else if(S.call.channel||!isPrivate())navigate('channels');
  else if(!stream())room(key,true);
  else navigate('calls');
  break;
 }
 case 'spot':if(listeners().length>1){S.spot=S.spot===+v?null:+v;render();}break;
 case 'layout':S.spot=S.spot==null?listeners()[0]:null;render();break;
 case 'missed':S.missed=!S.missed;render();break;
 case 'retryDial30':{
  const prev=retryDial30;
  if(!prev||v!==prev.key||S.call||voiceModel?.incoming||voiceModel?.elsewhere)break;
  retryDial30=null;queueVoiceRender();requestCall(prev.key,prev.video);break;
 }
 case 'cancelDial30':{
  if(backgroundDelivery.dialing?.()?.sid===v)backgroundDelivery.cancel(v);
  else if(pendingDial30()?.sid===v)leaveVoice();
  else if(retryDial30?.key===v){retryDial30=null;queueVoiceRender();}
  break;
 }
 case 'newCall':chooseCall();break;
 case 'oneTimeCall':{
  if(S.dialog!=='newCall')break;
  const reason=groupDialReason30();
  if(reason){toast(reason);break;}
  voiceDialList={adhoc:true};
  showVoicePicker(true);
  break;
 }
 case 'dialContact':case 'dial':requestCall(dm(+v));break;
 case 'mic':toggleMic();break;
 case 'ears':toggleEars();break;
 case 'leave':mediaLeave();break;
 case 'callList':callMembers();break;
 case 'switchCall':{
  if(!voiceSwitch)break;
  const {key,video}=voiceSwitch;
  S.initialMute=!joinWithMic();
  dismiss();leaveVoice();requestCall(key,video);break;
 }
 case 'historyCalls':historyCalls();break;
 case 'mediaRingMic':mediaAnswer30(v,'mic');break;
 case 'mediaRingCamera':mediaAnswer30(v,'camera');break;
 case 'accept':if(v&&v===voiceModel?.incoming?.sid&&typeof mediaAnswer30==='function'){mediaAnswer30(v,'answer');break;}
  if(S.dialog!=='incoming')return false;voiceConfirm();break;
 case 'decline':if(v&&typeof mediaAnswer30==='function'){mediaAnswer30(v,'decline');break;}
  if(S.dialog!=='incoming')return false;dismiss();break;
 case 'routeCall':openRoutes();break;
 case 'selectRoute':
  if(S.dialog==='routeCall'&&S.call){
   if(window.FrameAndroid?.chooseRoute(v||''))dismiss();
   else toast('Выход недоступен. Выберите устройство ещё раз.');
  }
  break;
 case 'voiceSettings':voiceSettings(v);break;
 case 'testMic':testMic(button);break;
 case 'micListen':testMic(button,'listen');break;
 case 'micRoom':testMic(button,'room');break;
 case 'micMode':break;
 case 'verify30':case 'mismatch30':case 'mismatchLeave30':{
  if(S.dialog!=='voicePrivacy'||!canCompare30(voiceModel?.call))break;
  if(a==='verify30'&&!reportMismatch30){checkedRoster30=true;dismiss();toast('Состав сверен');}
  else if(a==='mismatch30'){checkedRoster30=false;reportMismatch30=true;updateVoicePrivacy();}
  else if(a==='mismatchLeave30'&&reportMismatch30){dismiss();mediaLeave();}
  break;
 }
 case 'voiceHealth':openHealth30(v);break;
 case 'voiceCheck':case 'voiceRepair':case 'voiceDetails':case 'voiceCopy':
  if(dialog.contains(button))healthAction30(a,healthDialogSid30,+v);
  break;
 case 'voicePrivacy':
  if(meshCall()){if(api.transportSettings)showTransportSettings();else voiceActions.details();break;}
  if(voiceModel?.call){
   present('voicePrivacy','Защита звонка','<div role="status" class="notice" data-comparison=""></div><section data-zone="P02" class="voice-privacy"></section>','<div class="wrap" data-verify-actions></div>','voice-security');
   updateVoicePrivacy();
  }
  break;
 case 'voiceSave':saveVoiceSettings(button);break;
 case 'voiceResume':voiceActions?.resume();break;
 case 'voice-rumble':case 'voice-limiter':
 case 'voice-echo':case 'voice-noise':case 'voice-ptt':case 'voice-agc':{
  const key=a.slice(6);
  if(!voiceOptions)break;
  if(key==='ptt'||micCheck?.kind!=='listen')stopMicCheck('stopped','Настройки изменены. Повторите проверку.');
  const on=voiceOptions[key]=!voiceOptions[key];
  if(key==='ptt')$('.holdHelp30',dialog).hidden=!on;
  if(key==='noise')drawNoiseModes();
  monitorChange();
  button.setAttribute('aria-checked',String(on));$('.toggle',button).classList.toggle('on',on);break;
 }
 case 'inviteFromThread30':{
  if(!S.call||S.call.sid!==v||here()?.kind!=='direct'||!inviteAvailable30())break;
  const i=here().dm;
  showVoicePicker();
  if(S.dialog==='voiceInvite'&&voiceSeats()&&friends.includes(i)&&online(i)&&!meshPerson(i)&&!voicePeers.has(i)){
   S.selected.add(i);refreshVoiceInvite();
  }
  break;
 }
 case 'voiceInvite':showVoicePicker();break;
 case 'voicePick':S.selected.has(+v)?S.selected.delete(+v):S.selected.add(+v);refreshVoiceInvite();break;
 case 'addToVoice':{
  if(groupMeshBlocked30())break;
  if(S.dialog==='voiceGroup'&&voiceDialList?.adhoc){dialOnce30();break;}
  refreshVoiceInvite();
  if(!S.selected.size)break;
  if(S.dialog==='voiceGroup'){
   const {key,video}=voiceDialList,ids=[...S.selected];
   dismiss();requestCall(key,video,ids);break;
  }
  if(S.dialog==='voiceInvite'&&voiceActions.invite([...S.selected].map(i=>people[i].uid)))dismiss();
  break;
 }
 default:return false;
 }
 return true;
}
