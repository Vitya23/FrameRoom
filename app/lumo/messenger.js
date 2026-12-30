// Voice notes have their own short-lived stream. A pending permission
// request is invalidated on cancel, navigation and profile teardown.
const duration=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
let playing=null,recording=null;
const posting=new Map();
function stopAudio(){
 const p=playing;playing=null;
 if(p?.audio){p.audio.pause();p.audio.removeAttribute('src');p.audio.load();}
 if(p?.url)chatStore.forgetUrl(p.url);
}
function refreshAudio(){
 if(!playing?.audio)return;
 const {audio,idx,m}=playing;
 const node=$('.note-voice[data-id="'+idx+'"]');
 if(!node)return;
 const n=audio.currentTime||0;
 const seek=$('.voiceSeek input',node);
 if(seek){seek.value=n;seek.setAttribute('aria-valuetext',duration(n)+' из '+duration(m.voice));}
 $('.voice-time',node).textContent=duration(n||m.voice);
 const bars=$$('.voiceBars i',node);
 bars.forEach((bar,j)=>bar.classList.toggle('past',j/bars.length<n/m.voice));
 const b=$('button',node),state=audio.paused?'Play':'Pause';
 if(b.dataset.state!==state){b.innerHTML=icon(state,17);b.dataset.state=state;b.ariaLabel=state==='Pause'?'Пауза':'Воспроизвести';}
}
async function togglePlayback(idx,seek=null){
 const m=idx==='draft'?S.pendingFile[S.room]:here()?.messages[idx];if(!m?.voice)return;
 const wasPlaying=playing?.m===m&&playing.audio&&!playing.audio.paused;
 const adjust=audio=>{
  if(seek==null||!Number.isFinite(seek))return;
  const at=Math.max(0,Math.min(m.voice,seek));
  const set=()=>{if(playing?.audio===audio){audio.currentTime=at;refreshAudio();}};
  if(audio.readyState)set();else audio.addEventListener('loadedmetadata',set,{once:true});
 };
 if(wasPlaying&&seek===null){playing.audio.pause();refreshAudio();return;}
 if(playing?.m!==m){
  stopAudio();
  const p=playing={idx,m};
  try{
   const blob=idx==='draft'?m.file:await chatStore.file(m);
   if(playing!==p)return;
   p.url=chatStore.objectUrl(blob);
   const audio=p.audio=new Audio(p.url);
   audio.ontimeupdate=audio.onplay=audio.onpause=refreshAudio;
   audio.onended=()=>{if(playing===p){stopAudio();render();}};
   audio.onerror=()=>{if(playing===p){stopAudio();toast('Запись недоступна.');}};
  }catch{if(playing===p){stopAudio();toast('Не удалось открыть запись.');}return;}
 }
 if(playing?.audio&&seek!==null){adjust(playing.audio);return;}
 try{await playing?.audio?.play();}catch{if(playing?.m===m)toast('Нажмите ещё раз для воспроизведения.');}
}
function endCapture(p){
 clearInterval(p.timer);clearTimeout(p.until);
 try{p.recognition?.abort();}catch{}
 try{if(p.recorder?.state==='recording')p.recorder.stop();}catch{}
 p.voiceInput?.close();
}
function resetRecording(){
 const p=recording;recording=null;S.writing=null;
 if(p)endCapture(p);
}
function captureError(p){
 if(recording!==p)return;
 resetRecording();render();
 toast('Не удалось записать голос. Проверьте разрешение на микрофон и устройство.');
}
async function transcribeNote(){
 const p=recording,Engine=window.SpeechRecognition;
 if(!p?.stream||p.recognition)return;
 try{
  // Never fall back to a network speech service or install language packs.
  if(!Engine?.available||!('processLocally' in Engine.prototype)||
     await Engine.available({langs:['ru-RU'],processLocally:true})!=='available')throw Error();
  if(recording!==p)return;
  const recognition=p.recognition=new Engine();
  recognition.processLocally=true;
  if(!recognition.processLocally)throw Error();
  recognition.lang='ru-RU';recognition.continuous=true;
  recognition.onresult=e=>{
   if(recording!==p)return;
   p.transcript=Array.from(e.results).filter(r=>r.isFinal).map(r=>r[0].transcript).join(' ').slice(0,3000);
  };
  recognition.onerror=()=>{if(recording===p)toast('Локальная расшифровка недоступна.');};
  recognition.start(p.stream.getAudioTracks()[0]);
  toast('После остановки можно приложить распознанный текст к записи.');
 }catch{if(recording===p)toast('Для расшифровки нужна локальная поддержка русского языка.');}
}
async function beginRecording(){
 if(meshRoom(S.room)||recording||!chatStore.writable(here())||posting.has(S.room))return;
 const p=recording={key:S.room,chunks:[],samples:[]};
 S.writing=Date.now();stopAudio();
 try{
  if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia)throw Error();
  stopMicCheck();
  const pref=FrameVoiceAudio.current();
  if(!pref.micVolume)throw Error();
  // Starting a note is an explicit record action independent of a call's
  // push-to-talk button. Never re-use a call sender or fall back to raw input.
  const audio=p.voiceInput=new FrameVoiceAudio({initial:{...pref,ptt:false},purpose:'note',
   error:()=>{if(p.start)captureError(p);}});
  const input=audio.enable(true);
  render();
  if(!await input)throw Error();
  p.stream=audio.local.out.stream;
  if(recording!==p||p.key!==S.room||signal.aborted){endCapture(p);return;}
  const t=p.stream.getAudioTracks()[0];t.onended=()=>captureError(p);
  const mimeType=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(s=>MediaRecorder.isTypeSupported(s));
  if(!mimeType)throw Error();
  const rec=p.recorder=new MediaRecorder(p.stream,{mimeType,audioBitsPerSecond:48000});
  rec.ondataavailable=e=>{if(e.data.size)p.chunks.push(e.data);};
  rec.onerror=()=>captureError(p);
  rec.onstop=()=>{
   if(recording!==p)return;
   const key=p.key,n=p.seconds;
   resetRecording();
   if(!n||key!==S.room||signal.aborted){render();return;}
   const file=new File(p.chunks,['Запись',new Date().toISOString().slice(0,10)].join(' ')+'.'+(mimeType.includes('mp4')?'m4a':mimeType.includes('ogg')?'ogg':'webm'),{type:mimeType.split(';')[0]});
   if(!file.size||file.size>chatStore.fileLimit){render();toast('Запись пуста или слишком велика.');return;}
   const levels=Array.from({length:47},(_,i)=>p.samples[Math.floor(i*p.samples.length/47)]||0);
   S.pendingFile[key]={file,voice:n,transcript:p.transcript||'',includeTranscript:!!p.transcript,levels};
   render();if(p.send)sendMessage();
  };
  rec.start(1000);p.start=S.writing=Date.now();
  try{
   const ctx=audio.context,meter=ctx.createAnalyser();
   meter.fftSize=256;ctx.createMediaStreamSource(p.stream).connect(meter);
   const values=new Float32Array(meter.fftSize);
   p.sample=()=>{meter.getFloatTimeDomainData(values);p.samples.push(Math.min(24,Math.round(100*Math.max(...values))));};
  }catch{}
  p.timer=setInterval(()=>{
   if(p!==recording)return;
   const el=$('.record-length');
   if(el)el.textContent=duration((Date.now()-p.start)/1000);
   p.sample?.();
   const bars=$$('.audioDraft .recDot+.voiceBars i');
   if(bars.length)bars.forEach((bar,j)=>bar.style.height=(4+(p.samples[p.samples.length-bars.length+j]||0))+'px');
  },100);
  p.until=setTimeout(()=>{if(recording===p)finishRecording(false);},180000);
  render();
 }catch{captureError(p);}
}
function finishRecording(send){
 const p=recording;
 if(!p?.start||p.seconds)return;
 if(p.key!==S.room||!chatStore.writable(here())){resetRecording();render();return;}
 p.seconds=Math.max(1,Math.min(180,Math.round((Date.now()-p.start)/1000)));p.send=send;
 try{p.recorder.stop();}catch{captureError(p);}
}
function soundWave(m){
 // The design has 90 columns. Keep the compact 47-sample message format.
 const bars=Array.from({length:90},(_,j)=>{
  const level=m.levels?.[Math.round(j*((m.levels?.length||1)-1)/89)]||0;
  return '<i style="height:'+(4+level)+'px"></i>';
 });
 return '<span class="voiceBars" aria-hidden="true">'+bars.join('')+'</span>';
}
function deliveryState30(m){
 const n=m.targets.length;
 const state=!n?'local':m.read.length>=n?'read':m.delivered.length>=n?'delivered':m.failed?'failed':m.sent?'sent':'queued';
 return {n,state};
}
function messageStatus(m,i){
 const {state,n}=deliveryState30(m);
 const label={failed:'Не отправлено. Нажмите для повтора',local:'Сохранено на этом устройстве',read:'Прочитано',delivered:'Доставлено на устройство',sent:'Отправлено, ждём подтверждения',queued:'В очереди на отправку'}[state];
 const tip=label+(n>1?' · доставлено '+m.delivered.length+' из '+n+', прочитано '+m.read.length:'');
 if(state==='failed'&&n<=1)return ib('retryMessage','RotateCw',tip,i,'retry-message',15);
 if(n<=1&&m.delayed&&(state==='sent'||state==='queued'))return ib('retryMessage','Clock3','Доставка задерживается. Повторим автоматически. Нажмите для повтора сейчас',i,'retry-message delayed30',15);
 return '<button type="button" data-id="C04.state" data-do="delivery30" data-val="'+i+'" class="ico tiny msg-state '+state+'" data-tip="'+esc(tip)+'" aria-label="'+esc(tip)+'">'+
   icon(state==='read'||state==='delivered'?'CheckCheck':state==='failed'?'RotateCw':state==='queued'||m.delayed?'Clock3':'Check',15)+'</button>';
}
const deliveryHints30={
  save:'Сохраняем сообщение на устройстве.',
  accepted:'Сообщение передано для фоновой доставки. Ждём подтверждения от получателя.',
  sending:'Идёт передача. Повторно нажимать «Отправить» не нужно.',
  queued:'Сообщение в очереди. Отправим автоматически, когда появится связь.',
  blocked:'Канал занят. Передача продолжится автоматически.',
  retry:'Подтверждение задерживается. Повторяем отправку автоматически.',
  receipt:'Ждём подтверждения с устройства получателя.',
  failed:'Отправить не удалось. Проверьте подключение и повторите отправку.'
};
let openDelivery30;
function updateDelivery30(){
 if(!openDelivery30)return;
 const {r,m}=openDelivery30;
 if(S.dialog!=='delivery30'||!dialog.open||here()!==r||!r.messages.includes(m)){openDelivery30=null;return;}
 const box=$('[data-recipients]',dialog);
 if(!box)return;
 const {n,state}=deliveryState30(m);
 const label={local:'Сохранено у вас',queued:'В очереди',sent:'Отправлено',delivered:'Доставлено',read:'Прочитано',failed:'Ошибка отправки'};
 const reason=n===1&&r.kind==='direct'&&!['read','delivered'].includes(state)?chatStore.deliveryReason(S.room,m):'';
 const hint=$('[data-delivery-hint]',dialog);
 const title=reason==='retry'?'Повторная отправка':reason==='blocked'?'Ожидаем освобождения канала':label[state];
 if($('#dialogTitle',dialog).textContent!==title)$('#dialogTitle',dialog).textContent=title;
 if(hint){
  const text=deliveryHints30[reason]||'';
  if(hint.textContent!==text)hint.textContent=text;
  hint.hidden=!text;
 }
 for(const el of $$('[data-delivery-step]',dialog)){
  const steps=['local','queued','sent','delivered','read'],step=el.dataset.deliveryStep;
  const current=step===state,done=steps.indexOf(step)<=steps.indexOf(state);
  el.hidden=step==='failed'&&state!=='failed';
  if(current)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');
  el.classList.toggle('done30',done);
  $('span',el).innerHTML=frIcon(step==='failed'?'retry':done?'done':'history',16);
 }
 const recipients=chatStore.recipientStates(r,m);
 const summary=recipients.length?'<small class="sub">Доставлено '+m.delivered.length+' из '+n+' · Прочитано '+m.read.length+'</small>':'';
 const rows=recipients.map(({name,state})=>'<div class="row"><b class="grow cut">'+esc(name)+'</b><small class="sub">'+esc(state)+'</small></div>').join('');
 const html=summary+rows;
 if(box.innerHTML!==html)box.innerHTML=html;
}
function delivery30(r,m){
 if(!m||m.user!==SELF||!r.messages.includes(m))return;
 const {state,n}=deliveryState30(m);
 const steps=[['local','Сохранено у вас','На диске'],['queued','Ожидает подключения','В очереди'],
  ['sent','Отправлено','Передано'],['delivered','Доставлено','На устройстве'],['read','Прочитано','Открыто'],['failed','Ошибка отправки','Нужен повтор']];
 const note=r.g!=null||r.kind==='group'?'Сообщения сохраняются на устройстве. Каждый получатель подтверждает доставку отдельно. Владелец может быть вне сети.':
  r.kind==='direct'&&!meshRoom(S.room)?'Подтверждение приходит с устройства собеседника.':'Для доставки нужна связь с участниками.';
 const items=steps.map(([key,name,hint])=>`<div class="row" data-delivery-step="${key}"><span>${frIcon(key===state?'done':'history',16)}</span>
   <span class="grow">${name}</span><small class="sub">${hint}</small></div>`).join('');
 const key=S.room;
 present('delivery30',steps.find(t=>t[0]===state)?.[1]||'Ошибка отправки',
  `<section class="stack" data-zone="C04"><div class="note">${note}</div><div class="note deliveryHint30" data-delivery-hint aria-live="polite" hidden></div>${items}<div class="stack" data-recipients aria-live="polite"></div></section>`,
  n?`<button class="btn secondary" data-id="C04.retry">${frIcon('retry',18)}Проверить доставку</button>`:'','form-sheet');
 openDelivery30={r,m};updateDelivery30();
 const retry=$('[data-id="C04.retry"]',dialog);
 if(retry)retry.onclick=()=>{
  if(signal.aborted||S.dialog!=='delivery30'||key!==S.room||r!==here()||!r.messages.includes(m))return;
  dismiss();
  if(m.failed||m.delayed)chatStore.retry(key,r.messages.indexOf(m));
  else if(!chatStore.checkPending(key,m))toast(steps.find(t=>t[0]===deliveryState30(m).state)?.[1]||'Ожидаем подтверждения');
 };
}
// Keep the visual boundary while this history is on screen. Read
// receipts and notification counters continue to use m.unread only.
let unreadStart30=null;
// Updating an active thread must not recreate hundreds of rows in the
// critical path of a receipt or an encrypted write. Use the same templates
// for appended text. The normal render still owns navigation and rich media.
const drawnHistory30=new WeakMap();
let threadRefresh30;
// A send and its reply often cross on the wire. Insert plain text into
// the existing day, preserving DOM identity, receipts and storage indices.
// A new day or rich content still takes the full layout path.
function insertEarlier30(list,ms,start,prior){
 const day=new Date(prior.at).toDateString();
 for(let i=start;i<ms.length;i++)if(new Date(ms[i].at).toDateString()!==day)return false;
 const rows=Array.from(list.querySelectorAll('article[data-msg]'));
 if(rows.length!==start)return false;
 let divider=list.querySelector('.unread30');
 for(let i=start;i<ms.length;i++){
  const m=ms[i];
  let lo=0,hi=rows.length;
  while(lo<hi){
   const mid=(lo+hi)>>1;
   if(messageTime30(ms[rows[mid].dataset.msg])<=messageTime30(m))lo=mid+1;else hi=mid;
  }
  const next=rows[lo],before=next&&divider&&divider.nextElementSibling===next?divider:next;
  const html=message(m,i,false);
  if(before)before.insertAdjacentHTML('beforebegin',html);
  else list.insertAdjacentHTML('beforeend',html);
  const row=before?before.previousElementSibling:list.lastElementChild;
  rows.splice(lo,0,row);
  if(m.unread&&(!divider||unreadStart30?.room!==S.room||messageTime30(m)<messageTime30(unreadStart30.first))){
   unreadStart30={room:S.room,first:m};
   if(divider)row.before(divider);
   else{
    row.insertAdjacentHTML('beforebegin',unreadMarker30);
    divider=row.previousElementSibling;
   }
  }
  joinDirectRow30(row,ms);
  joinDirectRow30(row.nextElementSibling,ms);
  applyStyles(row);
 }
 return true;
}
function refreshText30(k,id,bottom=false){
 if(k!==S.room||!roomOpen()||S.call||S.writing||dialog.open||signal.aborted)return false;
 const r=rooms[k],ms=r?.messages;
 if(r?.kind!=='direct'||ms.length<24||!chatStore.writable(r))return false;
 const h=$('.main-chat .history'),list=h?.querySelector('.inside');
 const drawn=drawnHistory30.get(list);
 if(!drawn||h.dataset.key30!==k||drawn.messages!==ms)return false;
 const start=drawn.count;
 if(!Number.isInteger(start)||start<1||start>ms.length||drawn.tail!==ms[start-1])return false;
 const i=id?ms.findIndex(m=>m.id===id):ms.length-1;
 if(i<0||ms[i].file||ms[i].offer||ms[i].voice)return false;
 if(start<ms.length){
  // A delayed delivery can belong above the current last row, even on another day.
  const prior=ms[Number(list.lastElementChild?.dataset.msg)];
  if(!prior)return false;
  let earlier=false;
  for(let j=start;j<ms.length;j++){
   if(messageTime30(ms[j])<messageTime30(j===start?prior:ms[j-1])){earlier=true;break;}
  }
  if(ms.slice(start).some(m=>m.file||m.offer||m.voice||m.reply!=null||m.mentions||/https?:/i.test(m.text)))return false;
  const follow=bottom||h.scrollHeight-h.scrollTop-h.clientHeight<32;
  if(earlier){
   if(!insertEarlier30(list,ms,start,prior))return false;
  }else{
   const tail=list.lastElementChild;
   list.insertAdjacentHTML('beforeend',messageDates(ms,false,start,prior));
   joinDirectRow30(tail.nextElementSibling,ms);
   for(let row=tail.nextElementSibling;row;row=row.nextElementSibling)applyStyles(row);
  }
  drawn.count=ms.length;drawn.tail=ms.at(-1);
  if(follow)h.scrollTop=h.scrollHeight;
  syncReading30();markRead();
 }
 if(ms[i].user===SELF){
  const button=$('#m-'+i+' time button',list);
  if(!button)return false;
  button.outerHTML=messageStatus(ms[i],i);
 }
 clearTimeout(threadRefresh30);
 threadRefresh30=setTimeout(()=>{
  threadRefresh30=null;
  if(!signal.aborted&&S.room===k&&roomOpen())render();
 },550);
 return true;
}
// Keep storage indices for quotes, reactions, attachments and read receipts.
// Sorting the view also repairs the order of already saved, late arrivals.
function messageTime30(m){return Number.isSafeInteger(m.arrived)?m.arrived:m.at;}
function messageOrder30(ms,start=0){
 const indices=[];
 let sorted=true;
 for(let i=start;i<ms.length;i++){
  if(i>start&&messageTime30(ms[i])<messageTime30(ms[i-1]))sorted=false;
  indices.push(i);
 }
 return sorted?indices:indices.sort((a,b)=>messageTime30(ms[a])-messageTime30(ms[b])||a-b);
}
function latestMessage30(ms){
 return ms?.reduce((last,m)=>!last||messageTime30(m)>=messageTime30(last)?m:last,null);
}
function messageClock30(m){
 const d=new Date(m.at);
 return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
}
const unreadMarker30='<div class="date unread30" role="separator">Новые сообщения</div>';
// Group neighbouring rows only in display order. Storage indices, receipts,
// quotes, reactions and per-message actions remain independent.
function sameRun30(a,b){
 if(!a||!b||a.user!==b.user||b===unreadStart30?.first)return false;
 return Math.abs(messageTime30(b)-messageTime30(a))<=300000&&
  new Date(a.at).toDateString()===new Date(b.at).toDateString();
}
function joinDirectRow30(row,ms){
 if(!row)return;
 const before=row.previousElementSibling;
 const joined=sameRun30(ms[before?.dataset.msg],ms[row.dataset.msg]);
 row.classList.toggle('continues30',joined);
 before?.classList.toggle('more30',joined);
}
function authorHue30(id){
 const uid=people[id]?.uid||String(id);
 let value=0;
 for(let i=0;i<uid.length;i++)value=(value*31+uid.charCodeAt(i))>>>0;
 return value%8;
}
function authorPalette30(room){
 const palette=new Map(),used=new Set();
 if(room.kind==='direct')return palette;
 const ids=conversationMembers(room).sort((a,b)=>
  String(people[a]?.uid).localeCompare(String(people[b]?.uid)));
 for(const id of ids){
  let hue=authorHue30(id);
  while(used.size<8&&used.has(hue))hue=(hue+3)%8;
  palette.set(id,hue);used.add(hue);
 }
 return palette;
}
function messageDates(ms,compact,start=0,prior=null){
 const palette=authorPalette30(here());
 const order=messageOrder30(ms,start),today=new Date().toDateString();
 let previous=prior?new Date(prior.at).toDateString():'';
 const keep=unreadStart30?.room===S.room&&ms.includes(unreadStart30.first);
 const first=ms[order.find(i=>ms[i].unread)];
 if(!keep||first&&messageTime30(first)<messageTime30(unreadStart30.first))
  unreadStart30=first?{room:S.room,first}:null;
 return order.map((i,pos)=>{
  const m=ms[i],date=new Date(m.at),day=date.toDateString();
  let header='';
  if(previous!==day){
   const label=day===today?'Сегодня':date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
   header='<div class="date date-row">'+esc(label)+'</div>';
   previous=day;
  }
  const divider=m===unreadStart30?.first?unreadMarker30:'';
  return header+divider+message(m,i,compact,
   sameRun30(pos?ms[order[pos-1]]:prior,m),sameRun30(m,ms[order[pos+1]]),palette.get(m.user));
 }).join('');
}
function voiceNote(m,i){
 const draft=i==='draft';
 return `<div class="note-voice audioClip" data-id="${i}"><button class="ico voicePlay" data-id="C06.play" ${act('playNote',i,'Слушать голосовое')} data-state="Play">${frIcon('play',17)}</button><div class="voiceSeek">${soundWave(m)}<input type="range" class="voiceSeek30" data-id="C06.seek" aria-label="Позиция голосового сообщения" min="0" max="${m.voice}" step="0.1" value="0"></div><time class="voice-time">${duration(m.voice)}</time>${!draft&&m.transcript?ib('transcript','TextCursorInput',m.show?'Скрыть расшифровку':'Прочитать расшифровку',i,'',16):''}</div>${!draft&&m.show?`<div class="transcript">${esc(m.transcript)}</div>`:''}`;
}
function voiceDraft30(file){
 const active=!!S.writing,started=recording?.start;
 const note=active?`<span class="recDot"></span>${soundWave({})}<time class="record-length">${started?duration((Date.now()-started)/1000):'0:00'}</time>
 <button type="button" class="red" data-id="C06.stop" ${act('stopNote')} ${started?'':'disabled'}>${frIcon('square',16)}Остановить</button>`:
 voiceNote(file,'draft')+`<button class="primary submit" data-id="C06.send" ${act('sendNote','','Отправить голосовое')}><span>Отправить</span>${frIcon('send',16)}</button>`;
 return `<div class="audioDraft"><div class="row"><b class="cut">${active?started?'Идёт запись':'Ожидаем разрешения':'Голосовое'} · ${esc(here().name)}</b>
 ${active?'<small>до 3:00</small>':''}<span class="grow"></span>${started?ib('recognizeNote','TextCursorInput','Включить локальную расшифровку','','tiny',17):''}
 <button class="ico tiny" data-id="C06.abort" ${act(active?'discard':'removeFile','','Удалить запись')}>${frIcon('x',16)}</button></div>
 <div class="row">${note}</div>${!active&&!file.transcript&&!frMobile?'<label class="option unavailable30"><input type="checkbox" disabled>Добавить расшифровку · нет локального текста</label>':''}${!active&&file.transcript?`<label class="option"><input type="checkbox" id="includeTranscript" data-id="C06.text" ${file.includeTranscript?'checked':''}>Добавить расшифровку к сообщению</label>`:''}</div>`;
}
function attach30(){
 const channel=here()?.g!=null;
 const item=(key,i,ic,label,hint)=>`<button type="button" class="entry" data-id="C05.pick${i}" ${act(key)} >${frIcon(ic)}<div class="grow"><b>${label}</b><small>${hint}</small></div>${frIcon('next',16)}</button>`;
 present('attachment','Вложение · '+esc(here().name),'<div class="stack"><div class="note">'+(channel?'Фото появится в чате. Файлы до 8 ГиБ доступны для скачивания, пока вы в сети.':'До 8 МиБ. Подпись можно изменить перед отправкой.')+'</div>'+
  item('attachPhoto',0,'photo','Фотография','PNG, JPEG, WebP до 32 МиБ или GIF до 8 МиБ')+
  item('attachFile',1,'file','Оригинал без сжатия',channel?'До 8 ГиБ':'До 8 МиБ')+
  item('pasteShot',2,'photo','Снимок экрана',window.frameRoomAndroid?'Из галереи телефона':'Из буфера обмена · Ctrl + V')+
  item('attachVideo30',3,'file','Видео',channel?'До 8 ГиБ':'До 8 МиБ')+'</div>','','attach30');
}
function downloadOffer30(key,m){
 const transfer=chatStore.channelFiles,r=rooms[key];
 if(!m?.offer||m.user===SELF||r?.retired||!r?.messages.includes(m)||transfer.downloading(m))return;
 const note=frMobile?'Выберите папку в системном окне Android.':'Нужен локальный диск NTFS с метками безопасности.';
 present('downloadOffer30','Куда скачать?',`<section class="stack" data-zone="C07">
 <div class="note"><bdi>${esc(m.offer.name)}</bdi> · ${transfer.size(m.offer.size)}. ${note}</div>
 <label class="stack">Папка<button class="entry secondary folderPicker30" type="button" data-id="C07.disk">Выбрать при сохранении${frIcon('fold',16)}</button></label>
 <small class="sub">Для загрузки нужна связь с автором файла. Прерванная загрузка начнётся сначала.</small>
 </section>`,`<button class="btn secondary" data-id="C07.cancel" ${act('close')}>Отмена</button>
 <button class="btn primary" data-id="C07.begin">Скачать</button>`,'form-sheet detail30 folder30');
 const start=()=>{
  if(S.dialog!=='downloadOffer30'||signal.aborted||S.room!==key||here()!==r||!r.messages.includes(m))return;
  dismiss();transfer.download(key,m);
 };
 for(const button of $$('[data-id="C07.disk"],[data-id="C07.begin"]',dialog))button.onclick=start;
}
function restoreOffer30(key,m){
 const transfer=chatStore.channelFiles;
 if(!transfer.canRestore(key,m))return toast('Сообщение недоступно.');
 const offer=m.offer;
 present('restoreOffer30','Вернуть доступ?',
  `<section class="stack" data-zone="C08"><div class="row">${frIcon('file',26)}<div class="grow"><bdi class="cut">${esc(offer.name)}</bdi><div class="sub">${transfer.size(offer.size)}</div></div></div>
  <div class="note">Выберите исходный файл. Проверим имя и размер. Участники канала снова смогут скачать файл из этого сообщения. Доступ к другим копиям не изменится.</div><div role="alert" hidden></div></section>`,
  `<button class="btn secondary" data-id="C08.cancel" ${act('close')}>Отмена</button>
   <button class="btn primary" data-id="C08.pick">Выбрать файл</button>`,'form-sheet');
 const pick=$('[data-id="C08.pick"]',dialog),alert=$('[role=alert]',dialog);
 pick.onclick=()=>{
  const inp=document.createElement('input');inp.type='file';
  inp.onchange=()=>{
   const file=inp.files?.[0];
   if(!file||signal.aborted||S.dialog!=='restoreOffer30'||!dialog.open||!pick.isConnected||key!==S.room||m.offer!==offer)return;
   if(!transfer.canRestore(key,m)){dismiss();toast('Сообщение недоступно.');return;}
   if(!transfer.restore(key,m,file)){
    alert.hidden=false;alert.textContent='Имя или размер отличаются. Выберите исходный файл.';return;
   }
   dismiss();toast('Доступ к файлу восстановлен');
  };
  inp.click();
 };
}
function channelFileCard(m,i){
 const transfer=chatStore.channelFiles,own=m.user===SELF;
 const lost=transfer.lost(m),progress=transfer.progress(m);
 const action=own?(transfer.sharing(m)?['channelStop','Закрыть доступ']:['channelRestore30','Выбрать файл заново']):
  transfer.downloading(m)?['channelCancel','Отменить загрузку']:['channelDownload',lost?'Повторить с начала':'Скачать'];
 const who=own?'Вы':people[m.user]?.name;
 const state=esc(transfer.status(m,online(m.user)));
 const separate=typeof frMobile!=='undefined'&&frMobile&&!own;
 return `<div class="channel-file file stack" data-zone="${own?'C08':'C07'}">
  <div class="channel-file-title">${icon('FileText',22)}<div class="grow"><bdi>${esc(m.offer.name)}</bdi>
  <small>${who?esc(who)+' · ':''}${transfer.size(m.offer.size)}${separate?'':' · '+state}</small></div></div>
  ${separate?`<small class="channelFileState30">${state}</small>`:''}
  ${progress==null?'':`<progress aria-label="Загрузка файла" max="${m.offer.size}" value="${progress}"></progress>`}
  <button class="secondary" data-id="${own?'C08.revoke':action[0]==='channelDownload'?'C07.get':'C07.cancel'}" ${act(action[0],i)}>${action[0]==='channelCancel'?'':frIcon(action[0]==='channelDownload'?'down':action[0]==='channelRestore30'?'file':'x',16)}${action[1]}</button>
  ${lost?'<div class="note warn">Источник недоступен. Попросите автора повторно выбрать файл.</div>':''}
 </div>`;
}
function fileLabel30(file){
 const ext=/\.([a-z0-9]{1,9})$/i.exec(file.name)?.[1];
 return chatStore.channelFiles.size(file.size)+(ext?' · '+ext.toUpperCase():'');
}
function fileCard30(file,i){
 return `<div class="file stack fileCard30" data-zone="C05">
  <div class="row">${frIcon('file',26)}<div class="grow"><bdi class="cut" title="${esc(file.name)}">${esc(file.name)}</bdi><small class="sub">${fileLabel30(file)}</small></div>
  <button class="sent-file ico" data-id="C05.save" ${act('download',i,'Сохранить файл')}><span class="srFile30">${esc(file.name)}</span>${frIcon('down',19)}</button></div>
  <button class="link" data-id="C05.open" ${act('filePreview30',i)}>Открыть файл</button>
 </div>`;
}
async function filePreview30(r,i){
 const m=r?.messages[i],file=m?.file;
 if(!file||m.voice||m.local)return;
 if(/\.pdf$/i.test(file.name)||file.type==='application/pdf'){
  present('filePreview30',esc(file.name),`<section data-zone="C05" class="stack">
   <div class="pdfFrame30" hidden><button type="button" aria-label="Предыдущая страница" data-page="-1" hidden>${frIcon('back',20)}</button><button type="button" aria-label="Следующая страница" data-page="1" hidden>${frIcon('next',20)}</button></div>
   <small class="sub pdfStatus30" role="status">Открываем документ…</small>
  </section>`,`<button class="btn quiet" data-id="C05.exportFile" ${act('download',i)}>${frIcon('down',17)}Сохранить</button>`,'photo-sheet detail30 pdf30');
  return previewPDF30(r,i,m);
 }
 const text=/\.(txt|csv|log|md|json)$/i.test(file.name);
 present('filePreview30',esc(file.name),`<section data-zone="C05" class="stack">
  <div class="note row">${frIcon('file',26)}<div class="grow"><bdi class="cut">${esc(file.name)}</bdi><small class="sub">${fileLabel30(file)}</small></div></div>
  ${text?'<pre class="textFile30" role="status">Загрузка…</pre>':'<div class="note">Сохраните файл и откройте его в приложении для этого формата.</div>'}
  </section>`,`<button class="btn secondary" data-id="C05.exportFile" ${act('download',i)}>${frIcon('down',17)}Сохранить</button>`,'photo-sheet');
 if(!text)return;
 const preview=$('.textFile30',dialog);
 try{
  const blob=await chatStore.file(m),max=64*1024;
  const content=await blob.slice(0,max).text();
  if(!signal.aborted&&preview.isConnected&&S.dialog==='filePreview30'&&here()===r)
   preview.textContent=content+(blob.size>max?'\n… Показано начало файла.':'');
 }catch{if(preview.isConnected)preview.textContent='Не удалось прочитать файл.';}
}
function message(m,i,compact,continues=false,more=false,hue=authorHue30(m.user)){
 const {user,text,reactions,reply,file}=m,ref=here().messages[reply],time=messageClock30(m);
 const mine=user===SELF;
 const loading=chatStore.photo(m),picture=m.local;
 const links=typeof videoLinks30==='undefined'?'':videoLinks30.html(m,i);
 const caption=links?videoLinks30.caption(m):text;
 const line=m.voice?voiceNote(m,i):loading?'<div class="picture" aria-busy="true" aria-label="Загружается фото"></div>':file&&!picture?fileCard30(file,i):'';
 const group=here().kind!=='direct',author=group&&!mine,readOnly=group&&roleReadOnly30(here());
 const stamp=`<time class="stamp30">${esc(time)}${mine?messageStatus(m,i):''}</time>`;
 const plain=!line&&!picture&&!m.offer&&!links;
 const badge=group&&!continues?roleBadge30(roleGroup30(here()),user,true):'';
 const label=author&&!continues?`<button type="button" class="author30 cut hue${hue}" ${act('profile',user)}>${nameOf(user)}${badge}</button>`:
  !author?`<b class="lineAuthor30 cut hue${hue}">${mine?'Вы':nameOf(user)}${badge}</b>`:'';
 return `<article class="entry msg ${mine?'mine':'theirs'} ${group?'group30':'dm30'}${continues?' continues30':''}${more?' more30':''}${picture||loading?' has-picture':''}${links?' has-clip':''}" id="m-${i}" data-msg="${i}" aria-label="${mine?'Вы':nameOf(user)}">
 ${author&&!more?`<button class="avatarBtn" data-id="F01.author" ${act('profile',user)} aria-label="${nameOf(user)}">${ava(user,compact?28:32,false,true)}</button>`:''}
 <div class="grow">${label}
 ${ref?`<button class="quote" data-id="C02.original" ${act('jumpMessage',reply)}><b>${nameOf(ref.user)}</b><span class="truncate">${esc(ref.text||ref.file?.name||ref.offer?.name||'Вложение')}</span></button>`:''}
 ${plain?'<div class="bodyLine30">':''}
 ${!m.voice&&caption&&text!==m.offer?.name?`<p class="body-text">${mentions.html(caption===text?m:{...m,text:caption})}</p>`:''}
 ${plain?stamp+'</div>':''}
 ${picture?`<button class="picture" data-id="C05.photo" ${act('zoom',i,'Посмотреть фото')}><img loading="lazy" src="${picture}" alt="${esc(file?.name||'Фото из переписки')}"></button>`:''}
 ${m.offer?channelFileCard(m,i):line}${links}${plain?'':stamp}
 ${!meshRoom(S.room)&&Object.values(reactions).some(r=>r.count)?`<div class="message-reactions">${Object.entries(reactions).filter(([,r])=>r.count).map(([e,r])=>`<button data-id="C02.react" ${readOnly?'disabled':''} class="r-chip ${r.mine?'applied':''}" ${act('react',i+'|'+e)} aria-pressed="${r.mine}"><span>${e}</span>${r.count}</button>`).join('')}</div>`:''}
 </div>${chatKey30('messageMenu30','more','Действия с сообщением',i,'tiny',16)}
 ${readOnly||meshRoom(S.room)?'':`<div class="tools">${chatKey30('reply','reply','Ответить',i,'tiny',16)}${chatKey30('smile','smile','Добавить реакцию',i,'tiny',16)}</div>`}
 </article>`
}
function chatPanel(compact){
 const r=here(),ms=r.messages,reply=ms[S.replies[S.room]],file=S.pendingFile[S.room],mesh=meshRoom(S.room);
 if(!ms.length)unreadStart30=null;
 const placeholder=mesh&&!reachable(r.dm)?'Отправим при подключении…':compact?'Сообщение…':'Написать сообщение';
 return `<section class="${!compact&&typeof frMobile!=='undefined'&&frMobile?'phoneThread':'chat'} conversation ${compact?'rail-chat withStage':'main-chat'}" aria-label="Переписка">
 ${!compact?heading30():directViewer30()||!frMobile&&surfaceCall()&&r.kind==='direct'&&stream()?.joined?viewerChatHead30(r):`<header class="conversation-head"><h2>${r.g!=null?'Чат канала':'Чат'}</h2><span class="grow"></span>${ib('findText','Search','Найти сообщение','','',18)}${ib('toggleChat','X','Скрыть чат','','',19)}</header>`}
 <div class="note warn" data-network-hint hidden role="status"></div><div class="history scroll" data-zone="C02"><div class="readingDay30" aria-hidden="true"><span></span></div><div class="inside">
 ${ms.length?messageDates(ms,compact):`<div class="blank-messages emptyThread30">${r.kind==='direct'?threadImage(S.room,64):`<span class="av">${r.g!=null?icon(roomIcon(r),26):frIcon('chat',26)}</span>`}<h2>${esc(r.name)}</h2><small>Здесь пока нет сообщений.</small></div>`}
 </div></div>
 <div class="inside compose" data-zone="C03">
 <button class="jump" data-id="C02.bottom" hidden ${act('latest30')}>К последним<span class="jumpCount30" hidden></span></button>
 <div class="inputbox composer">
 <div id="mentionList" class="mentions mention-list scroll" role="listbox" aria-label="Упомянуть участника" hidden></div>
 ${!chatStore.writable(r)?`<div class="chat-readonly">${chatStore.needsRepair()?option('retrySave','Повторить сохранение','RotateCw'):r.retired?'Доступ к группе закрыт':roleReadOnly30(r)?'Ваша роль разрешает только чтение':'Переписка недоступна'}</div>`:`
 ${reply?`<div class="row reply-preview">${icon('Reply',18)}<span class="friend-info"><b>Ответ · ${nameOf(reply.user)}</b><small class="truncate">${esc(reply.text||reply.file?.name||reply.offer?.name||'Вложение')}</small></span>${ib('cancelReply','X','Отменить ответ','','',17)}</div>`:''}
 ${file&&!file.voice?`<div class="row reply-preview">${file.local?`<img src="${file.local}" width="54" height="38">`:icon('FileText')}${r.g!=null&&!file.voice&&!file.photo?`<span class="friend-info"><b class="truncate">${esc(file.file.name)}</b><small>${chatStore.channelFiles.size(file.file.size)} · Оставьте приложение открытым</small></span>`:`<span class="truncate">${esc(file.file.name)} · ${chatStore.channelFiles.size(file.file.size)}</span>`}<span class="grow"></span>${ib('removeFile','X','Убрать вложение')}</div>`:''}
 <div class="lv-draft" hidden><span></span>${ib('skipCover','X','Отправить без обложки','','',16)}</div>
 ${S.writing||file?.voice?voiceDraft30(file):`<div class="row compose-line">${mesh?'':chatKey30('attach','clip','Добавить вложение','','plus-btn',21)}<textarea id="compose" data-id="C03.text" rows="1" aria-label="Сообщение" placeholder="${esc(placeholder)}" maxlength="3000">${esc(S.drafts[S.room]||'')}</textarea>${chatKey30('smile','smile','Эмодзи','compose','emoji-button',21)}<div id="frSend"><button class="send-action submit" type="button"></button></div></div>`}
 `}
 </div></div></section>`
}
function updateSend(){
 const b=$('.composer .send-action');if(!b||!$('#compose'))return;
 if(typeof videoLinks30!=='undefined')videoLinks30.hint($('#compose'));
 const send=meshRoom(S.room)||!!($('#compose').value.trim()||S.pendingFile[S.room]);const act=send?'send':'record';
 if(b.dataset.do===act)return;
 b.dataset.id=send?'C03.send':'C06.record';b.dataset.do=act;b.dataset.tip=b.ariaLabel=send?'Отправить сообщение':'Голосовое сообщение';b.classList.toggle('primary',send);b.classList.toggle('ico',!send);
 b.innerHTML=send?((frMobile?'':'<span>Отправить</span>')+frIcon('send',20)):frIcon('wave',20)
}

async function sendMessage(){
 const key=S.room;
 if(S.writing||!here())return;
 const input=$('#compose'),value=input?.value||'',extra=S.pendingFile[key],current=posting.get(key);
 if(current){
  // A new Enter can arrive while the previous encrypted commit is in
  // progress. Never turn a double tap or a later edit into a second send.
  if(!current.file&&!extra&&value.trim()&&value!==current.value&&S.replies[key]==null)current.next=value;
  return;
 }
 if(!value.trim()&&!extra){input?.focus();return;}
 const reply=S.replies[key];
 const flight={value,file:!!extra};posting.set(key,flight);
 try{
  let file=extra?.file;
  if(extra?.photo){
   try{file=await prepareChatPhoto(file,here().kind==='direct'&&backgroundDelivery.media.level()>=1);}
   catch{if(!signal.aborted)toast('Не удалось подготовить фото. Для отправки оригинала выберите «Файл».');return;}
   if(signal.aborted||S.room!==key||S.pendingFile[key]!==extra||!chatStore.writable(here()))return;
  }
  const details=extra?.voice&&extra.includeTranscript===false?{...extra,transcript:''}:extra;
  const ok=await chatStore.post(key,extra?.voice?'Голосовое сообщение':value,file,details);
  if(!ok||signal.aborted)return;
  flight.saved=true;
  if(!extra?.voice&&S.drafts[key]===value){delete S.drafts[key];mentions.clear(key);}
  if(S.replies[key]===reply)delete S.replies[key];
  if(extra===S.pendingFile[key])removeAttachment(key);
  chatStore.schedule();
  if(key===S.room){
   S.folder='all';
   if(!extra?.voice&&$('#compose')?.value===value)$('#compose').value='';
   if(extra||reply!=null||!refreshText30(key,null,true))render({bottom:true});
   else{saveDraft($('#compose'));updateSend();mentions.render($('#compose'));}
   $('#compose')?.focus({preventScroll:true});
  }else render();
 }catch{toast('Отправка не удалась. Черновик сохранён.');}
 finally{
  posting.delete(key);
  if(flight.saved&&flight.next&&!signal.aborted&&S.room===key&&!S.pendingFile[key]&&S.replies[key]==null&&
     !dialog.open&&$('#compose')?.value===flight.next)sendMessage();
 }
}
function removeAttachment(k){
 if(playing&&playing.m===S.pendingFile[k])stopAudio();
 chatStore.forgetUrl(S.pendingFile[k]?.local);
 delete S.pendingFile[k];
}
async function attachFile(key,file,photos){
 if(meshRoom(key))return toast('В Mesh пока можно отправлять только текст.');
 if(!file||signal.aborted||!chatStore.writable(rooms[key])||posting.has(key)||S.writing)return;
 const before=S.pendingFile[key];
 if(photos&&!chatStore.images.includes(file.type)){
  try{
   const type=chatStore.imageType(new Uint8Array(await file.slice(0,12).arrayBuffer()));
   if(signal.aborted||S.room!==key||S.pendingFile[key]!==before||posting.has(key)||S.writing||!chatStore.writable(rooms[key]))return;
   if(type)file=new File([file],file.name,{type});
  }catch{return toast('Не удалось прочитать изображение.');}
 }
 const pic=chatStore.images.includes(file.type);
 if(photos&&!pic){toast('Выберите изображение PNG, JPEG, WebP или GIF.');return;}
 const resize=photos&&['image/jpeg','image/png','image/webp'].includes(file.type);
 const channel=rooms[key]?.g!=null&&!photos;
 if(!file.size||file.size>(channel?chatStore.channelFiles.limit:resize?32*1024*1024:chatStore.fileLimit)){
  toast(channel?'Выберите непустой файл до 8 ГиБ.':resize?'Выберите непустое фото до 32 МБ.':'Выберите непустой файл до 8 МБ.');return;
 }
 removeAttachment(key);
 S.pendingFile[key]={file,photo:!!photos,local:pic&&!channel&&file.size<=chatStore.fileLimit?chatStore.objectUrl(file):''};
 if(roomOpen()&&S.room===key){render({bottom:true});$('#compose')?.focus();}
}
function pickFile(photos,video=false){
 const key=S.room,inp=document.createElement('input');
 inp.type='file';if(photos)inp.accept=chatStore.images.join(',');else if(video)inp.accept='video/*';
 inp.addEventListener('change',()=>attachFile(key,inp.files?.[0],photos),{once:true});inp.click();
}
// An image from the clipboard is only a local draft. An asynchronous read
// must never move the picture to another chat or replace a newer selection.
let screenshotRequest=0;
async function pasteScreenshot(image){
 if(meshRoom(S.room))return toast('В Mesh пока можно отправлять только текст.');
 const key=S.room,previous=S.pendingFile[key],request=++screenshotRequest;
 const active=()=>request===screenshotRequest&&!signal.aborted&&roomOpen()&&S.room===key&&
   S.pendingFile[key]===previous&&!dialog.open&&!S.writing&&!!$('#compose');
 if(!active())return;
 if(previous)return toast('Сначала отправьте или удалите текущее вложение.');
 const hint=()=>{if(active()){toast(window.frameRoomAndroid?'Выберите снимок в галерее через «Фотография».':'Сделайте снимок через Win + Shift + S и вставьте в чат Ctrl + V.');$('#compose').focus();}};
 if(!image){
  try{
   const items=await navigator.clipboard.read();
   for(const item of items){
    const mime=chatStore.images.find(t=>item.types.includes(t));
    if(mime){image=await item.getType(mime);break;}
   }
  }catch{return hint();}
 }
 if(!active())return;
 if(!image)return hint();
 try{
  if(!chatStore.images.includes(image.type)){
   const type=chatStore.imageType(new Uint8Array(await image.slice(0,12).arrayBuffer()));
   if(!active()||!type)return hint();
   image=image.slice(0,image.size,type);
  }
  if(image.size>chatStore.fileLimit&&image.type!=='image/gif'){
   // A full-resolution 4K PNG can exceed the attachment limit.
   if(image.size>48*1024*1024)throw Error();
   const bitmap=await createImageBitmap(image);
   try{
    if(!active())return;
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,4096/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    image=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.9));
    if(!image)throw Error();
   }finally{bitmap.close();}
  }
  if(!active())return;
  const stamp=new Date().toISOString().slice(0,19).replace(/[T:]/g,'-');
  attachFile(key,new File([image],'Снимок '+stamp+'.'+image.type.split('/')[1],{type:image.type}),true);
 }catch{if(active())toast('Не удалось подготовить снимок. Выберите область поменьше.');}
}
async function downloadMessage(m){
 if(!m?.file)return;
 try{
  const name=m.file.name;
  if(window.FrameAndroid)await FrameAndroid.save(await chatStore.file(m),name);
  else if(window.showSaveFilePicker){
   const handle=await window.showSaveFilePicker({suggestedName:name});
   const blob=await chatStore.file(m);
   const writer=await handle.createWritable();
   try{await writer.write(blob);await writer.close();}
   catch(e){await writer.abort().catch(()=>{});throw e;}
  }else{
   const blob=await chatStore.file(m),link=document.createElement('a');
   link.href=chatStore.objectUrl(blob);link.download=name;link.click();
   setTimeout(()=>chatStore.forgetUrl(link.href),15000);
  }
 }catch(e){if(e.name!=='AbortError')toast('Не удалось сохранить вложение.');}
}
function infoPane(){
 const r=here(),id=r.dm,g=r.g!=null,d=r.kind==='direct',pics=r.messages.map((m,i)=>m.local?`<button ${act('zoom',i)}><img src="${m.local}" alt="Фото"></button>`:'').filter(Boolean);
 const ids=g?groupMembers(r.g):[...r.people,SELF];
 return `<aside class="info-pane scroll"><div class="info-title"><h2>${d?'Профиль':g?'О канале':'О группе'}</h2>${ib('info','X','Закрыть')}</div>
 <div class="person-card">${threadImage(S.room,80)}<h2>${esc(r.name)}</h2><small>${d?'@'+esc(people[id].tag)+' · '+esc(people[id].status):countName(ids.length)}</small></div>
 <div class="details">${!g?option('pinThread',S.pins.has(S.room)?'Открепить чат':'Закрепить чат',S.pins.has(S.room)?'PinOff':'Pin'):canManageGroup(r.g)?option('newchannel','Создать канал','Plus',r.g):''}
 ${memberControls(r)}${option('findText','Найти сообщение','Search')}${shareMenu()}</div>
 ${pics.length?`<h3>Фото</h3><div class="media-gallery">${pics.join('')}</div>`:''}
 ${d?'':`<div class="info-title"><h3>Участники · ${ids.length}</h3></div>${membershipControls(r,ids)}`}</aside>`
}
function extraAction(a,v,b){
 const i=+v,r=here();
 switch(a){
 case 'mention':mentions.pick(i);break;
 case 'folder':S.folder=v;render({top:true});break;
 case 'info':if(hasSideChat()||frMobile&&r.g!=null){if(r.kind==='direct')showProfile(r.dm);else conversationAction('members','',b)}else{S.info=!S.info;render()}break;
 case 'more':menu(b,(r.g!=null&&!frMobile?option('mentions30','Упоминания','AtSign'):'')+(r.kind==='voice'&&!inCall()&&!r.guest&&roleVoice30(r)?option('video','Войти с видео','Video',S.room):'')+(frMobile||directViewer30()?option('findText','Поиск в переписке','Search')+(privateCallRoom(r)&&!S.call&&!meshRoom(S.room)&&roleVoice30(r)?option('video','Видеозвонок','Video',S.room):''):'')+option('info',r.kind==='direct'?'Профиль':r.g!=null?'О канале':'О группе',r.kind==='direct'?'UserRound':'UsersRound')+memberControls(r)+(isPrivate()?option('pinThread',S.pins.has(S.room)?'Открепить чат':'Закрепить чат',S.pins.has(S.room)?'PinOff':'Pin'):canManageGroup(r.g)?option('newchannel','Создать канал','Plus',r.g):'')+(canPresentTo(S.room)?'<hr>'+shareMenu():''));break;
 case 'pinThread':if(S.pins.has(S.room))S.pins.delete(S.room);else S.pins.add(S.room);chatStore.schedule();render({reveal:true});break;
 case 'attach':if(!meshRoom(S.room))attach30();break;
 case 'attachVideo30':dismiss();pickFile(false,true);break;
 case 'pasteShot':dismiss();if(window.frameRoomAndroid)pickFile(true);else pasteScreenshot();break;
 case 'attachPhoto':case 'attachFile':dismiss();pickFile(a==='attachPhoto');break;
 case 'removeFile':removeAttachment(S.room);render();break;
 case 'filePreview30':filePreview30(r,i);break;
 case 'zoom':{
  const m=r.messages[i];if(!m?.local)break;
  present('photo',esc(m.file?.name||'Фото из чата'),'<img data-zone="C05" class="lightbox" src="'+m.local+'" alt="Фото из чата">',
    '<button class="btn secondary" data-id="C05.export" '+act('download',i)+'>'+icon('ArrowDownToLine',17)+'Сохранить</button>','photo-sheet');break;
 }
 case 'download':downloadMessage(r.messages[i]);break;
 case 'channelDownload':downloadOffer30(S.room,r.messages[i]);break;
 case 'channelCancel':chatStore.channelFiles.cancel(r.messages[i]);break;
 case 'channelStop':chatStore.channelFiles.stop(r.messages[i]);break;
 case 'channelRestore30':restoreOffer30(S.room,r.messages[i]);break;
 case 'delivery30':delivery30(r,r?.messages[i]);break;
 case 'playNote':togglePlayback(v==='draft'?'draft':i);break;
 case 'transcript':r.messages[i].show=!r.messages[i].show;render();break;
 case 'record':
  if(!r||meshRoom(S.room)||S.pendingFile[S.room])break;
  present('record','Запись для «'+esc(r.name)+'»','<div class="note">Разрешите доступ к микрофону. До 3 минут. Остановка не отправляет запись. Вызов продолжается независимо.</div>',
   '<button class="secondary" data-id="C06.deny" '+act('close')+'>Отмена</button><button class="primary" data-id="C06.allow" '+act('allowNote',S.room)+'>Разрешить и записать</button>','record30');break;
 case 'allowNote':if(S.dialog==='record'&&v===S.room&&roomOpen()){dismiss();beginRecording();}break;
 case 'recognizeNote':transcribeNote();break;
 case 'stopNote':finishRecording(false);break;
 case 'sendNote':if(!S.writing&&S.pendingFile[S.room]?.voice)sendMessage();break;
 case 'discard':resetRecording();render();break;
 case 'retryMessage':chatStore.retry(S.room,i);break;
 case 'retrySave':chatStore.commit().then(ok=>{if(!ok)toast('Проверьте свободное место.');render();});break;
 default:return false;
 }
 return true;
}

listen(root,'input',e=>{
 const t=e.target;
 if(t.id==='includeTranscript'&&S.pendingFile[S.room]?.voice)S.pendingFile[S.room].includeTranscript=t.checked;
 if(t.classList?.contains('voiceSeek30')){
  const key=t.closest('.note-voice')?.dataset.id;
  if(key!=null)togglePlayback(key==='draft'?key:+key,t.valueAsNumber);
 }
});
