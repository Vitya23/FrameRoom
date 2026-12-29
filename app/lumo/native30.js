// A native action is valid only while its owning profile, call and capture still
// match. The host receives random UI handles, never peer IDs, routes or keys.
const desktop30=!window.frameRoomAndroid&&window.frameRoomDesktop===true?window.chrome?.webview:null;
const nativePrefs30={tray:false,remember:false,standard:false,savePosition:true,badge:true,over:true,protect:true};
let deskBounds30='',deskZoom30=false,deskFull30=false,deskModel30='',deskRevision30='',deskCall30='',deskBar30='';
let deskRing30=null,deskNotice30=null,deskQueued30=false;
const deskFaces30=new Map();
const deskWaiting30=new Map();
function deskAvatar30(slot,member){
 if(!member){deskFaces30.delete(slot);return '';}
 const source=personAvatar(member);
 if(!source)return '';
 const saved=deskFaces30.get(slot);
 if(saved?.source===source)return saved.data;
 const photo={source,data:''};
 deskFaces30.set(slot,photo);
 const image=new Image();
 image.onload=()=>{
  if(signal.aborted||deskFaces30.get(slot)!==photo)return;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=52;
  try{
   canvas.getContext('2d').drawImage(image,0,0,52,52);
   const data=canvas.toDataURL('image/webp',.65);
   if(data.length<2300)photo.data=data;
  }catch{}
  nativeSync30();
 };
 image.src=source;
 return '';
}
const deskIcon30=(name,tip,action,id)=>'<button type="button" class="ico tiny" data-id="'+id+'" '+act(action,'',tip)+'>'+frIcon(name,16)+'</button>';
function nativeTitleBar30(){
 if(window.frameRoomAndroid)return '';
 const active=!!people[SELF]?.uid;
 const windows=desktop30&&window.frameRoomCaption===true&&!nativePrefs30.standard;
 return '<div class="titlebar frTitle'+(nativePrefs30.standard?' standard':'')+'" data-zone="W06"'+(deskFull30?' hidden':'')+'>'+
  '<img width="20" src="stream/assets/lumo.svg" class="frSymbol" alt=""><b>FrameRoom</b>'+
  (active&&document.getElementById('updatesButton')?.dataset.deferred==='1'?
   '<button type="button" class="green deskDeferred" data-id="P05.wait" '+act('legacy','updatesButton','Обновление отложено')+'>Обновление отложено</button>':'')+
  (active?'<button type="button" class="universal" data-id="C01.quick" '+act('search','','Поиск по FrameRoom')+'>'+frIcon('search',16)+'Поиск по FrameRoom<kbd>Ctrl K</kbd></button>':'')+
  '<span class="space"></span><small class="deskCallLabel"></small>'+
  (active?deskIcon30('sun','Сменить тему · правой кнопкой открыть оформление','theme','W06.theme'):'')+
  (windows?'<div>'+deskIcon30('min','Свернуть на панель задач','deskMin','W01.min')+
   deskIcon30(deskZoom30?'restore':'max',deskZoom30?'Восстановить размер':'Развернуть','deskMax','W01.max')+
   deskIcon30('x','Закрыть окно','deskClose','W05.close')+'</div>':'')+'</div>';
}
function refreshCaption30(){
 for(const header of $$('.frTitle'))header.outerHTML=nativeTitleBar30();
 nativeSync30();
}
if(!window.frameRoomAndroid)listen(window,'frameupdatedeferred',refreshCaption30);
function nativeCheck30(key,id,label,disabled=false){
 const on=key==='preview'?api.preferences()?.deskPreview===true&&!disabled:nativePrefs30[key];
 return '<button type="button" data-id="'+id+'" class="deskCheck" role="switch" aria-checked="'+!!on+'" data-native-pref="'+key+'"'+
  (disabled?' disabled':'')+'><span>'+label+'</span><span aria-hidden="true" class="switch'+(on?' on':'')+'"></span></button>';
}
function nativeOptions30(){
 if(!desktop30)return '';
 const modes={manual:'Вручную',window:'Открывать окно',tray:'В трее с подключением',idle:'В трее до открытия без подключения'};
 const boot=Object.hasOwn(modes,window.frameRoomStartup)?
  '<label class="deskChoice">Запуск с Windows<select data-native-boot data-id="W01.boot">'+Object.entries(modes).map(([k,v])=>
  '<option value="'+k+'"'+(window.frameRoomStartup===k?' selected':'')+'>'+v+'</option>').join('')+'</select></label>':
  '<small>Запуск с Windows настраивается в установленной копии FrameRoom.</small>';
 return '<div class="deskOptions">'+boot+'<label class="deskChoice">Крестик окна<select data-native-cross data-id="W05.cross">'+
  '<option value="tray"'+(nativePrefs30.tray?' selected':'')+'>Скрыть в трей</option>'+
  '<option value="quit"'+(!nativePrefs30.tray?' selected':'')+'>Полностью выйти</option></select></label>'+
  (window.frameRoomCaption?nativeCheck30('standard','W06.standard','Стандартный заголовок Windows'):'')+
  nativeCheck30('savePosition','W06.saved','Запоминать положение окна')+
  nativeCheck30('badge','W06.badge','Счётчик на панели задач')+
  nativeCheck30('over','W06.over','Компактная панель поверх обычных окон')+
  '<small>При отключении монитора окно вернётся в рабочую область основного экрана.</small></div>';
}
function nativeNotifications30(){
 if(!desktop30)return '';
 const pin=!!api.security?.snapshot().pin;
 const disabled=!api.state().alerts;
 return '<div class="deskOptions deskNotices30">'+nativeCheck30('preview','N01.preview','Показывать текст и имя в уведомлениях',pin)+
  (pin?'<small>Пока профиль защищён PIN, имя и текст скрыты.</small>':'')+
  nativeCheck30('protect','N01.screen','Скрывать карточки при показе монитора')+
  (people[SELF]?.uid?'<button type="button" class="deskCheck" role="switch" data-id="N01.disabled" '+act('alerts')+
   ' aria-checked="'+disabled+'"><span>Не показывать системные уведомления</span><span aria-hidden="true" class="switch'+
   (disabled?' on':'')+'"></span></button>':'')+'</div>';
}
function saveNative30(){
 if(!nativePrefs30.savePosition)deskBounds30='';
 try{localStorage.setItem('frameroom-window-3',JSON.stringify({...nativePrefs30,bounds:deskBounds30}));}
 catch{toast('Параметры окна действуют до выхода.');}
 nativeSync30();
}
function nativeCaptureControl30(d){
 if(!desktop30)return '';
 const on=d.hideCards30??nativePrefs30.protect;
 return '<button type="button" data-id="N01.hide" class="deskCheck" role="switch" aria-checked="'+on+'" '+act('nativeCapture30')+
  (d.busy?' disabled':'')+'><span>Скрыть текст и карточки FrameRoom на время показа</span><span aria-hidden="true" class="switch'+(on?' on':'')+'"></span></button>';
}
function nativeQuiet30(){
 return !!desktop30&&(host.hidden||signal.aborted||ownPresence()==='dnd'||!api.state().alerts||
  window.Notification?.permission!=='granted'||(S.share?.hideCards30??ownShow?.hideCards30??nativePrefs30.protect)&&!!capture.state().active);
}
function deskText30(value,limit=72){
 return Array.from(String(value||'').slice(0,limit*2).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\s]+/gu,' ').trim()).slice(0,limit).join('');
}
function nativeNoticeLines30(info){
 // Only measure the text already authorised for the notification. The
 // window height must not reveal the length of a private message.
 // The panel supplies its own fixed action for a mention. Never send a
 // preview, channel name, address or jump target through the OS bridge.
 if(info.label==='Упоминание в канале')return 1;
 const text=info.body||(info.name?info.label:'');
 if(!text)return 0;
 const context=document.createElement('canvas').getContext('2d');
 if(!context)return 2;
 context.font='650 14px Manrope, "Segoe UI", sans-serif';
 context.letterSpacing='-0.252px';
 return context.measureText(text).width<=324?1:2;
}
function nativeNotice30(kind,options={}){
 if(!desktop30)return null;
 if(nativeQuiet30())return {close(){}};
 const isRing=kind==='call';
 const record={...options,kind,until:Date.now()+(isRing?32000:12000)};
 if(kind==='channel'){
  // Keep the jump target entirely inside the unlocked message store. A channel
  // notification must not carry an author, channel title or message preview.
  const messages=rooms[options.key]?.messages||[];
  const last=messages[messages.length-1];
  if(last?.unread&&mentions.mine(last)){
   record.mention=last;record.label='Упоминание в канале';
  }
 }
 const note={onclick:null,onclose:null,close(){
  if((isRing?deskRing30:deskNotice30)!==record)return;
  if(isRing)deskRing30=null;else deskNotice30=null;
  clearTimeout(record.timer);
  note.onclose?.();nativeSync30();
 }};
 record.note=note;
 if(isRing){
  if(deskWaiting30.size>=8)deskWaiting30.delete(deskWaiting30.keys().next().value);
  deskWaiting30.set(record.sid,Date.now()+90000);
  deskRing30?.note.close();deskRing30=record;
 }
 else{deskNotice30?.note.close();deskNotice30=record;}
 record.timer=setTimeout(()=>note.close(),isRing?32000:12000);
 nativeSync30();return note;
}
function nativeOpenMessage30(item){
 if(dialog.open||S.writing||recording)return;
 if(item.kind==='missed'){
  if(!callRows().some(row=>row.sid===item.sid&&unreadMiss(row)))return;
  navigate('calls',!!S.call);S.missed=true;render({top:true});
  return;
 }
 if(item.kind==='channel'){
  if(item.mention&&S.room===item.key&&roomOpen()&&canSetChannelAlerts(item.key)){
   const index=rooms[item.key].messages.indexOf(item.mention);
   if(index>=0)conversationAction('jumpMessage',String(index));
  }
  return;
 }
 if(!item.mid||!item.from)return;
 const peer=byUid.get(item.from);
 const k=item.key||(friends.includes(peer)&&dm(peer));
 if(!k||!rooms[k]||item.key&&!canSetChannelAlerts(k))return;
 const index=rooms[k].messages.findIndex(m=>m.id===item.mid&&m.user===peer);
 if(index<0)return;
 if(S.room!==k||!roomOpen())room(k,false,true);
 if(S.room===k)conversationAction('jumpMessage',String(index));
}
function nativeMissed30(quiet){
 // Only notify for a live invitation seen by this background window.
 // A timeout alone never implies a missed call: a second device can answer.
 if(quiet){deskWaiting30.clear();return;}
 const rows=callRows();
 if(deskNotice30?.kind==='missed'&&!rows.some(row=>row.sid===deskNotice30.sid&&unreadMiss(row)))
  deskNotice30.note.close();
 for(const [sid,until] of deskWaiting30){
  if(Date.now()>until||S.call?.sid===sid){deskWaiting30.delete(sid);continue;}
  if(voiceModel?.incoming?.sid===sid)continue;
  const entry=rows.find(row=>row.sid===sid);
  if(!entry)continue;
  deskWaiting30.delete(sid);
  if(unreadMiss(entry)&&(document.hidden||!document.hasFocus())){
   const peer=people[byUid.get(entry.uid)];
   nativeNotice30('missed',{label:'Пропущенный вызов',name:peer?.name||'',sid});
  }
 }
}
function nativeCommand30(a){
 if(signal.aborted||host.hidden||!people[SELF]?.uid)return;
 const ring=voiceModel?.incoming;
 if(a==='answer'||a==='decline'){
  if(!ring||ring.sid!==deskRing30?.sid||Date.now()>=deskRing30.until||nativeQuiet30())return;
  deskRing30.note.close();
  if(ring.waiting)voiceAction(a==='answer'?'connectCaller':'declineCaller',ring.sid);
  else phoneCallAction(ring.sid,a);
 }else if(a==='open'||a==='hideNotice'){
  const item=deskNotice30;
  if(!item)return;
  if(a==='open'&&Date.now()<item.until&&!nativeQuiet30()){
   item.note.onclick?.();nativeOpenMessage30(item);
  }
  item.note.close();
 }else if(a==='settings'){if(!dialog.open)settings();}
 else if(a==='pin'){nativePrefs30.over=!nativePrefs30.over;saveNative30();}
 else if(a.startsWith('status-')&&Object.hasOwn(presenceLabels,a.slice(7)))api.setPresence(a.slice(7));
 else if(a==='stop'&&S.share&&capture.state().active)finishShare();
 else if(a==='pause'&&S.share&&capture.state().active){capture.pause();shareMotion();render();}
 else if(a==='mixer'&&S.share&&!dialog.open)mediaMixer();
 else if(a==='share'&&S.share&&!dialog.open&&!recording)room(S.share.room);
 else if(S.call&&S.call.sid===voiceModel?.call?.sid){
  if(a==='return'&&!dialog.open&&!recording)room(S.call.key);
  else if(a==='mic'&&!voiceModel.busy)toggleMic();
  else if(a==='mute'&&S.mic)toggleMic();
  else if(a==='unmute'&&!S.mic&&!dialog.open){
   if(!recording)room(S.call.key);
   // A system notification cannot grant a permission or supply a WebView gesture.
   toast('Нажмите микрофон в разговоре, чтобы включить его.');
  }else if(a==='ears')toggleEars();
  else if(a==='cam')toggleVideo();
  else if(a==='leave'&&!dialog.open)mediaLeave();
 }
}
function nativeSync30(){
 if(signal.aborted||deskQueued30)return;
 deskQueued30=true;
 queueMicrotask(()=>{
  deskQueued30=false;
  if(signal.aborted)return;
  const ready=!host.hidden&&!!people[SELF]?.uid;
  const call=ready&&S.call&&S.call.sid===voiceModel?.call?.sid?S.call:null;
  if(window.frameRoomAndroid){
   if(!window.FrameAndroid?.conversationBar)return;
   const current=call?[call.sid,S.mic].join(':'):'';
   if(current!==deskCall30){
    deskCall30=current;deskBar30=call?crypto.randomUUID():'';
    window.FrameAndroid.conversationBar(deskBar30,S.mic);
   }
   return;
  }
  for(const label of $$('.deskCallLabel'))label.textContent=call?mediaCallTitle()+' · '+mediaMicLabel():'';
  if(!desktop30)return;
  const capturing=!!capture.state().active;
  const share=ready&&S.share&&capturing?S.share:null;
  const quiet=!ready||nativeQuiet30();
  if(quiet){deskRing30?.note.close();deskNotice30?.note.close();}
  nativeMissed30(quiet);
  const ring=!quiet&&deskRing30&&deskRing30.sid===voiceModel?.incoming?.sid?voiceModel.incoming:null;
  const notice=!quiet?deskNotice30:null;
  const preview=ready&&api.preferences()?.deskPreview===true&&!api.security.snapshot().pin&&!capturing;
  const colors=getComputedStyle(frUI);
  // Both native surfaces accept six-digit hex only. The supplied light
  // palette uses #fff for text on the accent and for the dialog surface.
  const swatch=k=>colors.getPropertyValue('--'+k).trim().replace(/^#([a-f0-9])([a-f0-9])([a-f0-9])$/i,'#$1$1$2$2$3$3');
  const info={
   ready,call:!!call,channel:!!call?.channel,sharing:!!share,paused:!!share?.paused,
   mic:!!call&&!!S.mic,sending:!!call&&mediaSending(),ears:!!call&&!!S.ears,cam:!!call&&!!S.cam,
   title:call?(capturing?'Разговор':deskText30(mediaCallTitle())):'',
   avatar:deskAvatar30('call',call&&!capturing&&rooms[call.key]?.kind==='direct'&&call.others.length===1?people[call.others[0]]:null),
   micLabel:call?deskText30(mediaMicLabel()):'',started:call?.connected?call.start:0,
   elsewhere:!!voiceModel?.elsewhere,source:share?deskText30(getSource(share.source).title):'',
   mixer:!!share&&getSource(share.source).type!==3,
   shareDetail:share?(share.count?countName(share.count,['зритель','зрителя','зрителей']):'Зрителей нет')+' · '+(share.sound?'Со звуком':'Без звука'):'',
   presence:ready?ownPresence():'',badge:ready&&nativePrefs30.badge?Math.min(999,Object.values(S.unread).reduce((n,i)=>n+(+i||0),0)+missedCallCount()):0,
   ring:!!ring,waiting:!!ring?.waiting,video:!!ring?.video,
   withMic:!!ring&&(typeof ringWithMic30==='function'?ringWithMic30(ring):joinWithMic()),
   ringAvatar:deskAvatar30('ring',ring&&preview?people[byUid.get(ring.id)]:null),
   caller:ring&&preview?deskText30(deskRing30.name):'',notice:!!notice,
   label:notice?deskText30(notice.label):'',name:notice&&preview?deskText30(notice.name):'',
   body:notice&&preview?deskText30(notice.text,160):'',until:ring?deskRing30.until:notice?.until||0,
   tray:nativePrefs30.tray,remember:nativePrefs30.remember,standard:nativePrefs30.standard,
   over:nativePrefs30.over,bounds:deskBounds30,savePosition:nativePrefs30.savePosition,
   theme:Object.fromEntries(['base','side','panel','surface','raised','fg','sub','accent','onAccent','negative','danger','alert','focus','line','seam','edge','soft'].map(k=>[k,swatch(k)]))
  };
  if(frUI.classList.contains('light')){
   Object.assign(info.theme,{negative:'#ffe6e9',danger:'#a42334',alert:'#84470b'});
  }
  if(notice){
   if(notice.kind==='channel'){info.name='';info.body='';}
   info.noticeLines=nativeNoticeLines30(info);
  }
  const next=JSON.stringify([call?.sid,share?.start,ring?.sid,notice?.mid,info]);
  if(next===deskModel30)return;
  deskModel30=next;deskRevision30=crypto.randomUUID();
  desktop30.postMessage('frameroom:desk:state:'+JSON.stringify({...info,revision:deskRevision30}));
 });
}
function deskReceive30(event){
 const value=event.data;
 if(typeof value!=='string'||!value.startsWith('frameroom:desk:')||signal.aborted)return;
 const [, ,op,token,action]=value.split(':');
 if(op==='action'&&token===deskRevision30&&action){
  nativeCommand30(action);
  // The host restores the foreground window after consuming the click.
  // Otherwise the focus event may dismiss the notification before navigation.
  if(action==='open')desktop30.postMessage('frameroom:desk:opened:'+token);
 }
 else if(op==='boot'){
  const input=$('[data-native-boot]');
  if(['manual','window','tray','idle'].includes(token))window.frameRoomStartup=token;
  else toast('Проверить ярлык автозапуска не удалось. Настройки не изменены.');
  if(input)input.value=window.frameRoomStartup;
 }else if(op==='zoom'){
  deskZoom30=token==='max';deskFull30=token==='full';
  refreshCaption30();
 }else if(op==='bounds'&&nativePrefs30.savePosition&&/^-?\d{1,6},-?\d{1,6},\d{1,5},\d{1,5}$/.test(token)){
  deskBounds30=token;saveNative30();
 }else if(op==='remember'&&token===deskRevision30){
  nativePrefs30.remember=true;saveNative30();
 }
}
if(desktop30){
 try{
  const prefs=JSON.parse(localStorage.getItem('frameroom-window-3')||'{}');
  for(const k of Object.keys(nativePrefs30))if(typeof prefs[k]==='boolean')nativePrefs30[k]=prefs[k];
  if(nativePrefs30.savePosition&&typeof prefs.bounds==='string'&&prefs.bounds.length<=32)deskBounds30=prefs.bounds;
 }catch{}
 desktop30.addEventListener('message',deskReceive30);
 listen(root,'contextmenu',e=>{
  if(!e.target.closest('.frTitle [data-do="theme"]'))return;
  e.preventDefault();e.stopImmediatePropagation();openAppearance3();
 },true);
 listen(root,'change',e=>{
  if(e.target.matches('[data-native-boot]')){
   if(e.isTrusted&&['manual','window','tray','idle'].includes(e.target.value))desktop30.postMessage('frameroom:desk:boot:'+e.target.value);
   e.target.value=window.frameRoomStartup;return;
  }
  if(!e.target.matches('[data-native-cross]'))return;
  nativePrefs30.tray=e.target.value==='tray';nativePrefs30.remember=false;saveNative30();
 });
 listen(root,'click',async e=>{
  const el=e.target.closest('[data-native-pref],.frTitle [data-do^="desk"],[data-do="nativeCompact30"],[data-do="nativeCapture30"]');
  if(!el||el.disabled)return;
  e.preventDefault();e.stopImmediatePropagation();
  const op=el.dataset.do;
  if(op==='nativeCompact30'){
   if(!e.isTrusted||!S.call||S.call.sid!==voiceModel?.call?.sid||dialog.open)return;
   closePopup();desktop30.postMessage('frameroom:desk:compact:'+deskRevision30);return;
  }
  if(op==='nativeCapture30'){
   if(!e.isTrusted||!dialog.open||S.dialog!=='share'||!draft||draft.source!=='monitor'||draft.busy)return;
   draft.hideCards30=el.getAttribute('aria-checked')!=='true';
   el.setAttribute('aria-checked',String(draft.hideCards30));$('.switch',el)?.classList.toggle('on',draft.hideCards30);
   return;
  }
  if(['deskMax','deskMin','deskClose'].includes(op)){
   if(e.isTrusted)desktop30.postMessage('frameroom:desk:'+op);
   return;
  }
  const key=el.dataset.nativePref,on=el.getAttribute('aria-checked')!=='true';
  if(key==='preview'){
   if(api.security.snapshot().pin)return;
   if(await api.savePreferences({...api.preferences(),deskPreview:on})===false)return;
   deskNotice30?.note.close();nativeSync30();
  }else if(Object.hasOwn(nativePrefs30,key)){
   nativePrefs30[key]=on;saveNative30();
   if(key==='standard')refreshCaption30();
  }else return;
  el.setAttribute('aria-checked',String(on));$('.switch',el)?.classList.toggle('on',on);
 },true);
 listen(window,'focus',()=>deskNotice30?.note.close());
}
if(window.frameRoomAndroid)listen(window,'frameroomconversation',e=>{
 if(deskBar30&&e.detail?.token===deskBar30)nativeCommand30(e.detail.action);
});
if(window.frameRoomAndroid)listen(root,'click',e=>{
 const command=e.target.closest('[data-do]')?.dataset.do;
 if(!['nativeMirror30','nativeScan30','nativeSession30','nativeLock30'].includes(command))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!e.isTrusted||signal.aborted||host.hidden||!people[SELF]?.uid)return;
 const security=api.security.snapshot();
 if(!security.canEdit||S.call||S.share||recording||S.writing||voiceModel?.incoming||api.state().watching){
  toast('Сначала завершите разговор, запись или показ.');return;
 }
 if(command==='nativeMirror30'){
  presentSetting30('nativeMirror30','Экран телефона',
   `<section class="stack phoneProject30" data-zone="M04">
   <div class="row">${frIcon('mobile',24)}${frIcon('next',17)}${frIcon('screen',24)}
   ${mediaTitle('Телефон на ПК','Android 10 или новее')}</div>
   <div class="note">Оба устройства в одной сети. На ПК откройте «Настройки» → «Экран телефона» → «Android · Wi-Fi», выберите качество и включите приём.</div>
   <button type="button" class="primary" data-id="M04.scan" ${act('nativeScan30')}>${frIcon('qr',18)}Сканировать QR с ПК</button>
   <small class="sub">Сначала изображение видите только вы. Аудиторию выберите отдельно на ПК.</small></section>`,'phone');
  return;
 }
 if(command==='nativeScan30'){
  if(S.dialog!=='nativeMirror30'||!dialog.open)return;
  if(!window.FrameAndroid?.localMirror?.())toast('Откройте подключение из приложения FrameRoom на телефоне.');
  return;
 }
 if(!security.pin){
  toast('Сначала задайте PIN. Без него профиль автоматически откроется при следующем запуске.');
  return;
 }
 if(command==='nativeSession30'){
  present('nativeSession30','Завершить сеанс на телефоне?',
   '<p class="hint">Соединение закроется. Для входа понадобится PIN. Профиль и переписка сохранятся на телефоне. Сеанс на ПК продолжится.</p>',
   actions('nativeLock30','Завершить сеанс',false,'close','halt'),'form-sheet');
  return;
 }
 if(S.dialog!=='nativeSession30'||!dialog.open)return;
 dismiss();
 if(!canRestartLumo()){toast('Дождитесь сохранения переписки и попробуйте ещё раз.');return;}
 api.security.lock();
},true);
signal.addEventListener('abort',()=>{
 if(desktop30){
  deskFaces30.clear();deskWaiting30.clear();deskRing30?.note.close();deskNotice30?.note.close();
  desktop30.removeEventListener('message',deskReceive30);
  desktop30.postMessage('frameroom:desk:reset');
 }
 if(deskBar30)window.FrameAndroid?.conversationBar?.('',false);
},{once:true});


// In-app events are scoped to the currently unlocked profile. No tokens,
// message bodies or navigation targets are stored in a data attribute.
let bandEvent30=null,bandTimer30;
function hideBand30(){
 clearTimeout(bandTimer30);bandEvent30=null;$('.noticeBand30',app)?.remove();
}
function mobileEvent30(kind,options={}){
 if(!frMobile||signal.aborted||host.hidden||document.hidden||!people[SELF]?.uid||ownPresence()==='dnd'||S.share||recording||voiceModel?.incoming)return false;
 const {uid,name,key,sid}=options;
 const id=uid&&byUid.get(uid),target=key||((kind==='message'&&friends.includes(id))?dm(id):'');
 if((kind==='channel'||kind==='message')&&(!rooms[target]||rooms[target].retired||roomOpen()&&S.room===target&&!S.drawer))return false;
 if(kind==='missed'&&S.view==='calls')return false;
 const hide=options.private===true;
 const label=kind==='request'?'Новая заявка':kind==='missed'?'Пропущенный звонок':kind==='channel'?'Сообщение в канале':'Личное сообщение';
 const sender=hide?'':deskText30(name||people[id]?.display||rooms[target]?.name||'',48);
 const sub=new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})+
  (sender?' · '+sender:'')+(kind==='request'&&sender?' хочет в друзья':'');
 hideBand30();
 bandEvent30={kind,label,sub,target,uid,sid};
 bandTimer30=setTimeout(hideBand30,11000);paintBand30();return true;
}
function paintBand30(){
 const data=bandEvent30;
 if(!data)return;
 if(signal.aborted||host.hidden||!people[SELF]?.uid||ownPresence()==='dnd'||S.share||voiceModel?.incoming||
    data.target&&roomOpen()&&data.target===S.room&&!S.drawer)return hideBand30();
 const top=$('.phAux',app);
 if(!top||$('.noticeBand30',top))return;
 const band=document.createElement('div');
 band.className='phBand noticeBand30';band.dataset.notice=data.kind;band.setAttribute('role','status');
 const glyph=({request:'add',missed:'end',message:'chat',channel:'bell'})[data.kind];
 band.innerHTML='<button type="button" class="phWho grow" data-id="N01.open">'+frIcon(glyph,18)+mediaTitle(data.label,esc(data.sub))+'</button><button type="button" data-id="N01.dismiss" class="ico" aria-label="Закрыть">'+frIcon('x',18)+'</button>';
 band.lastElementChild.onclick=hideBand30;
 band.firstElementChild.onclick=()=>{
  if(bandEvent30!==data||signal.aborted||dialog.open||host.hidden||S.writing||recording)return;
  hideBand30();
  if(data.kind==='request')requests();
  else if(data.kind==='missed')navigate('calls');
  else if(data.kind==='channel')openChannelAlert(data.target);
  else if(rooms[data.target]?.kind==='direct'&&friends.includes(rooms[data.target].dm))room(data.target);
 };
 top.prepend(band);
}
listen(document,'visibilitychange',()=>{if(document.hidden)hideBand30();});
signal.addEventListener('abort',hideBand30,{once:true});
