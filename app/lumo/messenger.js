// Voice notes have their own short-lived stream. A pending permission
// request is invalidated on cancel, navigation and profile teardown.
const duration=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
let playing=null,recording=null;
const posting=new Set();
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
 $('.voice-time',node).textContent=duration(n||m.voice);
 $$('.wave i',node).forEach((bar,j)=>bar.style.opacity=j/47<n/m.voice?'1':'.52');
 const b=$('button',node),state=audio.paused?'Play':'Pause';
 if(b.dataset.state!==state){b.innerHTML=icon(state,17);b.dataset.state=state;b.ariaLabel=state==='Pause'?'Пауза':'Воспроизвести';}
}
async function togglePlayback(idx){
 const m=here()?.messages[idx];if(!m?.voice)return;
 if(playing?.m===m&&playing.audio&&!playing.audio.paused){playing.audio.pause();refreshAudio();return;}
 if(playing?.m!==m){
  stopAudio();
  const p=playing={idx,m};
  try{
   const blob=await chatStore.file(m);
   if(playing!==p)return;
   p.url=chatStore.objectUrl(blob);
   const audio=p.audio=new Audio(p.url);
   audio.ontimeupdate=audio.onplay=audio.onpause=refreshAudio;
   audio.onended=()=>{if(playing===p){stopAudio();render();}};
   audio.onerror=()=>{if(playing===p){stopAudio();toast('Запись недоступна.');}};
  }catch{if(playing===p){stopAudio();toast('Не удалось открыть запись.');}return;}
 }
 try{await playing?.audio?.play();}catch{if(playing?.m===m)toast('Нажмите ещё раз для воспроизведения.');}
}
function endCapture(p){
 clearInterval(p.timer);clearTimeout(p.until);
 try{p.recognition?.abort();}catch{}
 try{if(p.recorder?.state==='recording')p.recorder.stop();}catch{}
 p.stream?.getTracks().forEach(t=>t.stop());
 p.context?.close().catch(()=>{});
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
  toast('Локально распознанный текст будет приложен к записи.');
 }catch{if(recording===p)toast('Для расшифровки нужна локальная поддержка русского языка.');}
}
async function beginRecording(){
 if(meshRoom(S.room)||recording||!chatStore.writable(here())||posting.has(S.room))return;
 const p=recording={key:S.room,chunks:[],samples:[]};
 S.writing=Date.now();stopAudio();
 try{
  if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia)throw Error();
  const input=navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
  render();
  p.stream=await input;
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
   S.pendingFile[key]={file,voice:n,transcript:p.transcript||'',levels};
   render();if(p.send)sendMessage();
  };
  rec.start(1000);p.start=S.writing=Date.now();
  try{
   const ctx=p.context=new AudioContext(),meter=ctx.createAnalyser();
   meter.fftSize=256;ctx.createMediaStreamSource(p.stream).connect(meter);
   const values=new Float32Array(meter.fftSize);
   p.sample=()=>{meter.getFloatTimeDomainData(values);p.samples.push(Math.min(24,Math.round(100*Math.max(...values))));};
  }catch{}
  p.timer=setInterval(()=>{
   if(p!==recording)return;
   const el=$('.record-length');
   if(el)el.textContent=duration((Date.now()-p.start)/1000);
   p.sample?.();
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
 const bars=Array.from({length:47},(_,j)=>'<i style="height:'+(4+(m.levels?.[j]||0))+'px"></i>');
 return '<span class="wave">'+bars.join('')+'</span>';
}
function messageStatus(m,i){
 const n=m.targets.length;
 const state=!n?'local':m.read.length>=n?'read':m.delivered.length>=n?'delivered':m.failed?'failed':m.sent?'sent':'queued';
 const label={failed:'Ошибка отправки. Повторить',local:'Сохранено у вас',read:'Прочитано',delivered:'Доставлено',sent:'Отправлено',queued:'Ожидает подключения'}[state];
 const tip=label+(n>1?' · доставлено '+m.delivered.length+' из '+n+', прочитано '+m.read.length:'');
 if(state==='failed')return ib('retryMessage','RotateCw',tip,i,'retry-message',15);
 if(m.delayed&&(state==='sent'||state==='queued'))return ib('retryMessage','RotateCw','Нет подтверждения доставки. Повторить сейчас',i,'retry-message',15);
 return '<span class="msg-state '+state+'" data-tip="'+esc(tip)+'" aria-label="'+esc(tip)+'">'+
   icon(state==='read'||state==='delivered'?'CheckCheck':state==='queued'?'Clock3':'Check',15)+'</span>';
}
function messageDates(ms,compact){
 let previous='';
 return ms.map((m,i)=>{
  const date=new Date(m.at),day=date.toDateString();
  const label=day===new Date().toDateString()?'Сегодня':date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  const header=previous===day?'':'<div class="date-row">'+esc(label)+'</div>';
  previous=day;
  return header+message(m,i,compact);
 }).join('');
}
function voiceNote(m,i){
 return `<div class="note-voice" data-id="${i}"><button ${act('playNote',i,'Воспроизвести')} data-state="Play">${icon('Play',17)}</button>${soundWave(m)}<span class="voice-time">${duration(m.voice)}</span>${m.transcript?ib('transcript','TextCursorInput',m.show?'Скрыть расшифровку':'Прочитать расшифровку',i,'',16):''}</div>${m.show?`<div class="transcript">${esc(m.transcript)}</div>`:''}`
}
function channelFileCard(m,i){
 const transfer=chatStore.channelFiles;
 const action=m.user===SELF?(transfer.sharing(m)?['channelStop','Закрыть доступ']:null):
  transfer.downloading(m)?['channelCancel','Отменить']:['channelDownload','Скачать'];
 return `<div class="channel-file">
  <div class="channel-file-title">${icon('FileText',21)}<bdi>${esc(m.offer.name)}</bdi></div>
  <small>${transfer.size(m.offer.size)} · ${esc(transfer.status(m))}</small>
  ${action?`<button ${act(action[0],i)}>${icon(action[0]==='channelDownload'?'ArrowDownToLine':'X',15)}${action[1]}</button>`:''}
 </div>`;
}
function message(m,i,compact){
 const {user,time,text,reactions,reply,file}=m,ref=here().messages[reply];
 const mine=user===SELF,group=here().kind!=='direct',author=!mine&&group;
 const style=author?` style="--person:hsl(${[22,255,207,246,170,339,15,186,301,218][user]??215} 61% var(--lightness))"`:'';
 chatStore.photo(m);const picture=m.local;
 const line=m.voice?voiceNote(m,i):file&&!m.local?`<button class="sent-file" ${act('download',i)}>${icon('FileText',22)}<span class="truncate">${esc(file.name)}</span>${icon('ArrowDownToLine',16)}</button>`:'';
 return `<article class="entry ${mine?'mine':''} ${picture?'has-picture':''}" id="m-${i}"${style}>
 ${author?`<button class="entry-face" ${act('profile',user)} aria-label="${nameOf(user)}">${ava(user,compact?30:36)}</button>`:''}
 <div class="bubble">
 ${author?`<button class="author" ${act('profile',user)}>${nameOf(user)}</button>`:''}
 ${ref?`<button class="quote" ${act('jumpMessage',reply)}><b>${nameOf(ref.user)}</b><span class="truncate">${esc(ref.text||ref.file?.name||'Фото')}</span></button>`:''}
 ${picture?`<button class="picture" ${act('zoom',i,'Посмотреть фото')}><img loading="lazy" src="${picture}" alt="${esc(file?.name||'Фото из переписки')}"></button>`:''}
 ${m.offer?channelFileCard(m,i):line}
 <div class="text-row">${!m.voice&&text&&text!==m.offer?.name?`<span class="body-text">${mentions.html(m)}</span>`:''}<time>${esc(time)}${mine?messageStatus(m,i):''}</time></div>
 ${!meshRoom(S.room)&&Object.values(reactions).some(r=>r.count)?`<div class="message-reactions">${Object.entries(reactions).filter(([,r])=>r.count).map(([e,r])=>`<button class="r-chip ${r.mine?'applied':''}" ${act('react',i+'|'+e)} aria-pressed="${r.mine}"><span>${e}</span>${r.count}</button>`).join('')}</div>`:''}
 ${meshRoom(S.room)?'':`<div class="actions-msg">${ib('smile','SmilePlus','Добавить реакцию',i,'',16)}${ib('reply','Reply','Ответить',i,'',17)}</div>`}
 </div></article>`
}
function chatPanel(compact){
 const r=here(),ms=r.messages,reply=ms[S.replies[S.room]],file=S.pendingFile[S.room],mesh=meshRoom(S.room);
 const placeholder=mesh&&!reachable(r.dm)?'Отправим при подключении…':compact?'Сообщение…':r.kind==='text'?'Написать в #'+r.name:'Написать сообщение…';
 return `<section class="conversation ${compact?'rail-chat':'main-chat'}" aria-label="Переписка">
 ${compact?`<header class="conversation-head"><h2>${r.g!=null?'Чат канала':'Чат'}</h2><span class="grow"></span>${ib('findText','Search','Найти сообщение','','',18)}${ib('toggleChat','X','Скрыть чат','','',19)}</header>`:''}
 <div class="history scroll"><div class="entries">
 ${ms.length?messageDates(ms,compact):`<div class="blank-messages">${icon('MessageCircleMore',40)}<h2>Здесь пока тихо</h2><small>Отправьте первое сообщение</small></div>`}
 </div></div>
 <div class="compose-wrap">
 <div id="mentionList" class="mention-list scroll" role="listbox" aria-label="Упомянуть участника" hidden></div>
 <div class="composer">
 ${!chatStore.writable(r)?`<div class="chat-readonly">${chatStore.needsRepair()?option('retrySave','Повторить сохранение','RotateCw'):r.retired?'Доступ к группе закрыт':'Переписка недоступна'}</div>`:`
 ${reply?`<div class="reply-preview">${icon('Reply',18)}<span class="friend-info"><b>Ответ · ${nameOf(reply.user)}</b><small class="truncate">${esc(reply.text||reply.file?.name)}</small></span>${ib('cancelReply','X','Отменить ответ','','',17)}</div>`:''}
 ${file?`<div class="reply-preview">${file.local?`<img src="${file.local}" width="54" height="38">`:icon('FileText')}${r.g!=null&&!file.voice?`<span class="friend-info"><b class="truncate">${esc(file.file.name)}</b><small>${chatStore.channelFiles.size(file.file.size)} · Оставьте приложение открытым</small></span>`:`<span class="truncate">${esc(file.file.name)}</span>`}<span class="grow"></span>${ib('removeFile','X','Убрать вложение')}</div>`:''}
 ${S.writing?`<div class="compose-line">${ib('discard','Trash2','Удалить запись','','red')}<i class="hot"></i><b class="record-length">${recording?.start?duration((Date.now()-recording.start)/1000):'0:00'}</b><small>${recording?.start?'Запись':'Ожидаем разрешения…'}</small>${recording?.start?ib('recognizeNote','TextCursorInput','Приложить локальную расшифровку'):''}<span class="grow"></span>${ib('sendNote','ArrowUp','Отправить голосовое','','send-action',21)}</div>`:`<div class="compose-line">${mesh?'':ib('attach','Plus','Добавить вложение','','plus-btn',23)}<textarea id="compose" rows="1" aria-label="Сообщение" placeholder="${esc(placeholder)}" maxlength="3000">${esc(S.drafts[S.room]||'')}</textarea>${ib('smile','Smile','Эмодзи','compose','emoji-button',23)}${mesh?ib('send','ArrowUp','Отправить сообщение','','send-action',21):ib('record','Mic','Голосовое сообщение','','send-action',21)}</div>`}
 `}
 </div></div></section>`
}
function updateSend(){
 const b=$('.composer .send-action');if(!b||!$('#compose'))return;
 const send=meshRoom(S.room)||!!($('#compose').value.trim()||S.pendingFile[S.room]);const act=send?'send':'record';
 if(b.dataset.do===act)return;
 b.dataset.do=act;b.dataset.tip=b.ariaLabel=send?'Отправить сообщение':'Голосовое сообщение';b.innerHTML=icon(send?'ArrowUp':'Mic',22)
}

async function sendMessage(){
 const key=S.room;
 if(posting.has(key)||S.writing||!here())return;
 const input=$('#compose'),value=input?.value||'',extra=S.pendingFile[key];
 if(!value.trim()&&!extra){input?.focus();return;}
 const reply=S.replies[key];
 posting.add(key);
 try{
  let file=extra?.file;
  if(extra?.photo&&here().kind==='direct'){
   try{file=await prepareChatPhoto(file,backgroundDelivery.media.level()>=1);}
   catch{if(!signal.aborted)toast('Не удалось подготовить фото. Для отправки оригинала выберите «Файл».');return;}
   if(signal.aborted||S.room!==key||S.pendingFile[key]!==extra||!chatStore.writable(here()))return;
  }
  const ok=await chatStore.post(key,extra?.voice?'Голосовое сообщение':value,file,extra);
  if(!ok||signal.aborted)return;
  if(!extra?.voice&&S.drafts[key]===value){delete S.drafts[key];mentions.clear(key);}
  if(S.replies[key]===reply)delete S.replies[key];
  if(extra===S.pendingFile[key])removeAttachment(key);
  chatStore.schedule();
  if(key===S.room){
   S.folder='all';
   if(!extra?.voice&&$('#compose')?.value===value)$('#compose').value='';
   render({bottom:true});$('#compose')?.focus({preventScroll:true});
  }else render();
 }catch{toast('Отправка не удалась. Черновик сохранён.');}
 finally{posting.delete(key);}
}
function removeAttachment(k){
 chatStore.forgetUrl(S.pendingFile[k]?.local);
 delete S.pendingFile[k];
}
function attachFile(key,file,photos){
 if(meshRoom(key))return toast('В Mesh пока можно отправлять только текст.');
 if(!file||signal.aborted||!chatStore.writable(rooms[key])||posting.has(key)||S.writing)return;
 const pic=chatStore.images.includes(file.type);
 if(photos&&!pic){toast('Выберите изображение PNG, JPEG, WebP или GIF.');return;}
 const resize=photos&&rooms[key]?.kind==='direct'&&['image/jpeg','image/png','image/webp'].includes(file.type);
 const channel=rooms[key]?.g!=null;
 if(!file.size||file.size>(channel?chatStore.channelFiles.limit:resize?32*1024*1024:chatStore.fileLimit)){
  toast(channel?'Выберите непустой файл до 8 ГиБ.':resize?'Выберите непустое фото до 32 МБ.':'Выберите непустой файл до 8 МБ.');return;
 }
 removeAttachment(key);
 S.pendingFile[key]={file,photo:!!photos,local:pic&&file.size<=chatStore.fileLimit?chatStore.objectUrl(file):''};
 if(roomOpen()&&S.room===key){render({bottom:true});$('#compose')?.focus();}
}
function pickFile(photos){
 const key=S.room,inp=document.createElement('input');
 inp.type='file';if(photos)inp.accept=chatStore.images.join(',');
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
 const hint=()=>{if(active()){toast(window.frameRoomAndroid?'Прикрепите снимок экрана через «Файл».':'Сделайте снимок через Win + Shift + S и вставьте в чат Ctrl + V.');$('#compose').focus();}};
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
 if(!image||!chatStore.images.includes(image.type))return hint();
 try{
  if(rooms[key]?.g==null&&image.size>chatStore.fileLimit){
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
 <div class="details">${!g?option('pinThread',S.pins.has(S.room)?'Открепить чат':'Закрепить чат',S.pins.has(S.room)?'PinOff':'Pin'):manageChat(r)?option('newchannel','Создать канал','Plus',r.g):''}
 ${memberControls(r)}${option('findText','Найти сообщение','Search')}${shareMenu()}</div>
 ${pics.length?`<h3>Фото</h3><div class="media-gallery">${pics.join('')}</div>`:''}
 ${d?'':`<div class="info-title"><h3>Участники · ${ids.length}</h3></div>${membershipControls(r,ids)}`}</aside>`
}
function extraAction(a,v,b){
 const i=+v,r=here();
 switch(a){
 case 'mention':mentions.pick(i);break;
 case 'folder':S.folder=v;render({top:true});break;
 case 'info':if(hasSideChat()){if(r.kind==='direct')showProfile(r.dm);else conversationAction('members','',b)}else{S.info=!S.info;render()}break;
 case 'more':menu(b,option('info',r.kind==='direct'?'Профиль':r.g!=null?'О канале':'О группе',r.kind==='direct'?'UserRound':'UsersRound')+memberControls(r)+(isPrivate()?option('pinThread',S.pins.has(S.room)?'Открепить чат':'Закрепить чат',S.pins.has(S.room)?'PinOff':'Pin'):manageChat(r)?option('newchannel','Создать канал','Plus',r.g):'')+(canPresentTo(S.room)?'<hr>'+shareMenu():''));break;
 case 'pinThread':if(S.pins.has(S.room))S.pins.delete(S.room);else S.pins.add(S.room);chatStore.schedule();render({reveal:true});break;
 case 'attach':menu(b,option('attachPhoto','Фото','Image')+option('pasteShot','Скриншот <kbd>Ctrl V</kbd>','ImagePlus')+option('attachFile',here().kind==='direct'?'Файл · без сжатия':here().g!=null?'Файл · до 8 ГиБ':'Файл','Paperclip'));break;
 case 'pasteShot':pasteScreenshot();break;
 case 'attachPhoto':case 'attachFile':pickFile(a==='attachPhoto');break;
 case 'removeFile':removeAttachment(S.room);render();break;
 case 'zoom':{
  const m=r.messages[i];if(!m?.local)break;
  present('photo','Фото · '+nameOf(m.user),'<img class="lightbox" src="'+m.local+'" alt="Фото из чата">',
    '<button class="btn quiet" '+act('download',i)+'>'+icon('ArrowDownToLine',17)+'Сохранить</button>','photo-sheet');break;
 }
 case 'download':downloadMessage(r.messages[i]);break;
 case 'channelDownload':chatStore.channelFiles.download(S.room,r.messages[i]);break;
 case 'channelCancel':chatStore.channelFiles.cancel(r.messages[i]);break;
 case 'channelStop':chatStore.channelFiles.stop(r.messages[i]);break;
 case 'playNote':togglePlayback(i);break;
 case 'transcript':r.messages[i].show=!r.messages[i].show;render();break;
 case 'record':beginRecording();break;
 case 'recognizeNote':transcribeNote();break;
 case 'sendNote':finishRecording(true);break;
 case 'discard':resetRecording();render();break;
 case 'retryMessage':chatStore.retry(S.room,i);break;
 case 'retrySave':chatStore.commit().then(ok=>{if(!ok)toast('Проверьте свободное место.');render();});break;
 default:return false;
 }
 return true;
}
