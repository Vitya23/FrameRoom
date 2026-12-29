// Only the open account sheet can display a pairing secret or approve a phone.
const {deviceAction,clearDevices,openAccountLogin}=(()=>{
 let flow=null;
 function clearDevices(){
  if(!flow)return;
  const closed=flow;
  flow=null;
  clearInterval(closed.timer);
  closed.confirmation?.close();
  closed.unsubscribe?.();
  dialog.replaceChildren();
  closed.login?.close();
  api.devices?.cancel();
 }
 function openDevices(){
  if(!people[SELF].uid)return editIdentity();
  present('devices','Связанные устройства',
   '<p id="deviceNotice" role="status"></p><div id="deviceBody"></div><p id="deviceError" role="alert"></p>',
   '<span></span>','device-sheet','settings');
  const view=flow={body:$('#deviceBody',dialog),foot:$('.sheet-foot',dialog),title:$('#dialogTitle',dialog)};
  if(!api.devices){account(view);return;}
  view.unsubscribe=api.devices.observe(state=>{
   if(flow!==view)return;
   if(view.login)return;
   view.state=state;
   renderDevices(view);
  });
 }
 function deviceError(message){
  const field=$('#deviceError',dialog);
  field.textContent=message;
  if(message)field.scrollIntoView({block:'nearest'});
 }
 function drawQr(token){
  const qr=$('#deviceQr',dialog);
  try{
   const code=qrcode(0,'M');
   code.addData(token);
   code.make();
   const count=code.getModuleCount(),scale=5;
   qr.width=qr.height=(count+8)*scale;
   const ctx=qr.getContext('2d',{alpha:false});
   ctx.fillStyle='#fff';
   ctx.fillRect(0,0,qr.width,qr.height);
   ctx.fillStyle='#000';
   for(let y=0;y<count;y++)for(let x=0;x<count;x++)if(code.isDark(y,x))ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
  }catch{
   qr.parentElement.replaceWith(Object.assign(document.createElement('p'),{className:'hint',textContent:'Не удалось создать QR-код. Выберите «Ввести код вручную» на телефоне.'}));
  }
 }
 function rows(devices){
  return devices.map(d=>`<div class="device-row">
   <span class="device-icon">${icon('Smartphone',21)}</span>
   <div class="device-name"><bdi class="truncate">${esc(d.name)}</bdi>
    <small><span class="${d.online?'device-online':''}">${d.online?'В сети':'Не в сети'}</span> · ${new Date(d.added).toLocaleDateString('ru-RU')}</small></div>
   <button class="device-remove" ${act('unlinkDevice',d.id)} aria-label="Отвязать ${esc(d.name)}">Отвязать</button></div>`).join('')||
   '<p class="hint">Нет привязанных телефонов</p>';
 }
 const phone=!!window.frameRoomAndroid;
 const target=phone?'ПК':'телефоне';
 const buttonIds30={scanLogin:'scan',typeLogin:'next',matchLogin:'confirm',approveLogin:'confirm',close:'cancel',newLogin:'refresh'};
 const btn=(action,text,primary=true)=>`<button type="button" class="btn ${primary?'primary':'quiet'}"${buttonIds30[action]?' data-id="A03.'+buttonIds30[action]+'"':''} ${act(action)}>${text}</button>`;
 const manual=()=>`<details class="device-manual"><summary data-id="A03.manual">Ввести код с ПК вручную</summary>
  <label class="field"><input id="loginToken" data-id="A03.input" type="password" aria-label="Код входа с ПК" placeholder="Код с экрана компьютера" maxlength="47" autocomplete="off" spellcheck="false"></label>
  ${btn('typeLogin','Подключиться по коду',false)}</details>`;
 function account(view){
  view.title.textContent='Связанные устройства';
  const paired=api.account.paired();
  const row=(glyph,title,detail)=>'<div class="row linkedDevice30">'+frIcon(glyph,phone?26:32)+
   '<div class="grow"><b class="cut">'+title+'</b><small>'+detail+'</small></div></div>';
  const here=phone?row('mobile','Этот телефон','Android'):row('screen','Этот компьютер','Windows');
  const other=paired?row(phone?'screen':'mobile',phone?'Компьютер':'Мой телефон',
   (phone?'':'Android · ')+(api.account.online()?'В сети':'Нет связи')):'<div class="note">'+(phone?'Компьютер не связан.':'Телефон не связан.')+'</div>';
  view.body.className='stack devicePanel30';
  view.body.innerHTML=(phone?'':'<div class="note">Один ПК и один телефон. Вход не переносит разговор.</div>')+
   here+'<hr>'+other+
   '<label class="backup-history accountImport30"><input type="checkbox" checked data-id="A03.history" id="initialHistory30" aria-describedby="historyNote30">Передать историю сообщений</label>'+

   (phone&&paired?'<div class="note">Чаты доступны на обоих устройствах. Микрофон переносится по вашей команде.</div>':'')+
   (api.backup.pin()?backupField('devicePin','Текущий PIN профиля','От 6 до 12 цифр',true):'')+
   (paired?backgroundDelivery.cards.row():'')+
   '<div id="deviceList"></div>'+
   (!phone&&!window.frameRoomFriends?btn('pairDevice','Подключить старую версию телефона',false):'');
  applyStyles(view.body);
  view.foot.classList.add('deviceTools30');
  view.foot.innerHTML='<div class="wrap"><button type="button" data-id="'+(phone&&!paired?'A03.link':'A04.pair')+
   '" class="'+(phone&&paired?'secondary':'primary')+'" '+act(phone?'scanLogin':'showLogin')+'>'+
   frIcon(phone&&paired?'transfer':'qr',18)+(paired?(phone?'Заменить ПК':'Заменить телефон'):(phone?'Связать компьютер':'Связать телефон'))+'</button></div>'+
   (phone?'<small>На компьютере выберите «Войти по QR». Отсканируйте код здесь или введите его вручную.</small>'+manual():
    '<small>Код входа даёт доступ к профилю. Для добавления знакомого используйте код друга.</small>'+
    '<button type="button" class="link" data-id="F02.difference" '+act('addfriend')+'>Показать код друга</button>')+
   '<details class="deviceInfo30"><summary title="Синхронизация и уведомления" aria-label="Синхронизация и уведомления">'+(phone?'Синхронизация и уведомления':frIcon('help',18))+'</summary>'+
   '<small id="historyNote30">Выбор истории относится к первой копии. После привязки переписка синхронизируется на обоих устройствах.</small>'+
   '<small>Если на ПК не прочитать личное сообщение и не ответить за 15 секунд, телефон тоже уведомит. Когда ПК не в сети, телефон уведомляет сразу.</small>'+
   (paired?'<small>Чтобы получать личные сообщения после перерыва, включите на телефоне системные уведомления и уведомления через Firebase. Откройте оба приложения вместе один раз. Зашифрованные копии удаляются после подтверждения сохранения.</small><small>'+esc(backgroundDelivery.media.status())+'</small>':
    phone?'<small>Для доставки при закрытом приложении включите в настройках системные уведомления и уведомления через Firebase.</small>':'')+'</details>';
  if(paired)backgroundDelivery.cards.mount(view.body);
  const pin=$('#devicePin',dialog);
  if(pin)pin.onkeydown=e=>{
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('button',view.foot)?.click();}
  };
 }
 function openAccountLogin(){
  if(people[SELF].uid||meshOnly)return;
  present('accountLogin',phone?'Войти с компьютера':'Вход в аккаунт','<div id="deviceBody"></div><p id="deviceError" role="alert"></p>',
   '<span></span>','device-sheet pairModal30');
  $('.close-dialog',dialog).dataset.id='A03.close';
  const view=flow={body:$('#deviceBody',dialog),foot:$('.sheet-foot',dialog),title:$('#dialogTitle',dialog)};
  if(!phone)return begin(view,'showLogin');
  view.body.innerHTML='<div class="note">Вход даёт доступ к профилю. Не передавайте код посторонним. Код друга и код показа здесь не подходят.</div>'+
   '<div class="row linkedDevice30">'+frIcon('qr',46)+'<div class="grow"><b>Сканировать код с ПК</b><small>На компьютере откройте «Связанные устройства» → «Связать телефон».</small></div></div>'+manual();
  view.foot.innerHTML=btn('close','Отмена',false)+btn('scanLogin',frIcon('qr',18)+'Сканировать');
 }
 function replacingBusy30(){
  return !!(people[SELF].uid&&api.account?.paired()&&(S.call||voiceModel?.elsewhere||voiceModel?.incoming||voiceModel?.taking));
 }
 async function begin(view,action){
  if(view.busy||view.login)return;
  const owner=!!people[SELF].uid;
  if(replacingBusy30())return deviceError('Устройство участвует в разговоре. Завершите звонок перед заменой.');
  const initialHistory=$('#initialHistory30',dialog)?.checked!==false;
  view.initialHistory=initialHistory;
  const pin=$('#devicePin',dialog),value=pin?.value||'';
  if(pin&&!/^\d{6,12}$/.test(value)){pin.focus();return deviceError('Введите текущий PIN профиля.');}
  if(pin)pin.value='';
  deviceError('');view.busy=true;
  try{
   api.backup.requireIdle();
   if(posting.size||S.writing||recording||S.call||voiceModel?.incoming)return deviceError('Дождитесь сохранения переписки и завершите запись.');
   let token='';
   if(phone){
    const input=$('#loginToken',dialog);
    token=action==='typeLogin'?input.value.trim():await window.FrameAndroid.scanAccount(owner);
    if(flow!==view)return;
    input.value='';
    if(!token)return deviceError(action==='typeLogin'?'Введите код с компьютера.':'Сканирование отменено. Можно ввести код вручную.');
   }
   if(replacingBusy30())return deviceError('Замена недоступна во время разговора.');
   const share=owner?await api.account.authorize(value,()=>view.initialHistory?chatStore.backup():[]):null;
   if(flow!==view)return;
   api.backup.requireIdle();
   view.login=FrameAccountLink.pair({phone,owner,token,relay:api.security.snapshot().relay,share,
    inspect:(file,key,device)=>api.account.inspect(file,key,device,checkBackupHistory),
    change:state=>{if(flow===view)loginState(view,state,owner);}});
  }catch(e){
   if(flow===view)deviceError(e?.userMessage||'Не удалось открыть вход. Попробуйте ещё раз.');
  }finally{view.busy=false;}
 }
 // Keep the live QR canvas and the same sheet event targets when a
 // settings page changes to the compact pairing dialog.
 function pairPanel30(view){
  if(dialog.classList.contains('pairModal30'))return;
  const head=document.createElement('header'),content=document.createElement('div');
  head.className='sheet-heading';
  head.innerHTML='<h2 id="dialogTitle"></h2><span class="grow"></span><button type="button" data-id="A03.close" class="ico close-dialog" '+act('close','','Закрыть')+'>'+frIcon('x',20)+'</button>';
  content.className='sheet-content scroll';
  view.title=head.firstElementChild;
  view.body.className='stack';
  view.foot.className='sheet-foot';
  content.append(view.body,$('#deviceError',dialog));
  dialog.className='sheet device-sheet pairModal30 detail30';
  dialog.replaceChildren(head,content,view.foot);
  dialog.focus({preventScroll:true});
 }
 function loginState(view,state,owner){
  pairPanel30(view);
  clearInterval(view.timer);
  view.step=state;
  dialog.classList.remove('manual30','expired30','offer30');
  const historyChoice=()=>owner?`<label class="backup-history transferOption30"><input type="checkbox" id="historyOnRetry30" data-id="A03.history" ${view.initialHistory?'checked':''}>Передать историю сообщений</label>`:
   `<div class="row transferOption30"><span class="grow">Перенести историю переписки</span><span class="sub">Выбор на ${phone?'ПК':'телефоне'}</span></div>`;
  const trackHistory=()=>{
   const field=$('#historyOnRetry30',dialog);
   if(field)field.onchange=()=>{if(flow===view&&view.step===state)view.initialHistory=field.checked;};
  };
  const {phase,expires,code}=state;
  view.title.textContent=owner?'Вход на '+target:'Вход в аккаунт';
  const timer=expires?`<span class="device-timer">${icon('Clock3',17)}<span id="deviceCountdown" role="timer" aria-label="Код действителен ещё"></span></span>`:'';
  const cancel=btn('close','Отмена',false);
  view.foot.innerHTML=timer+cancel;
  if(phase==='offer'){
   dialog.classList.add('offer30');
   view.title.textContent='Вход в аккаунт';
   view.body.innerHTML=`<div class="note warn">Это доступ к аккаунту, включая историю. Не отправляйте код друзьям.</div>
    <div class="pairStamp30"><div class="pairQr30"><canvas role="img" aria-label="QR-код для входа" id="deviceQr"></canvas></div>${timer}</div>
    <small data-scan-step>${owner?'На новом телефоне нажмите «Войти с помощью ПК» → «Сканировать».':'На телефоне с аккаунтом откройте «Связанные устройства».'}</small>
    <button type="button" class="secondary" data-id="A03.manual" ${act('showDeviceCode')} aria-controls="deviceToken" aria-expanded="false">Показать код для ручного ввода</button>
    <input hidden id="deviceToken" aria-label="Код входа" type="text" readonly autocomplete="off" spellcheck="false">
    <small hidden data-manual-step>${owner?'На телефоне выберите «Войти с помощью ПК»':'Откройте «Связанные устройства»'} → «Ввести код с ПК вручную».</small>
    ${historyChoice()}`;
   trackHistory();
   view.foot.innerHTML=cancel+'<button class="primary" data-id="A03.next" type="button" aria-expanded="false" aria-controls="pairGuide30">К сверке цифр</button>';
   const guide=document.createElement('div');
   guide.id='pairGuide30';guide.className='note';guide.hidden=true;
   guide.textContent='Отсканируйте QR на телефоне или введите код вручную. После подключения сравните шесть цифр на обоих устройствах. При несовпадении отмените вход.';
   view.body.append(guide);
   const next=$('[data-id="A03.next"]',view.foot);
   next.onclick=()=>{
    if(flow!==view||view.step!==state)return;
    guide.hidden=!guide.hidden;next.setAttribute('aria-expanded',String(!guide.hidden));
    if(!guide.hidden)guide.scrollIntoView({block:'nearest'});
   };
   drawQr(state.token);
  }else if(phase==='connecting')view.body.innerHTML='<p class="hint">Подключаемся к компьютеру…</p>';
  else if(phase==='confirm'){
   view.title.textContent='Сверьте шесть цифр';
   view.body.innerHTML=`<div id="deviceDigits" class="code center" role="img" aria-label="${code.split('').join(' ')}"><span>${code.slice(0,3)}</span><span>${code.slice(3)}</span></div>
    <div class="note">Сверьте цифры на обоих устройствах. ${owner?'Доступ к аккаунту и истории давайте только своему устройству.':'Если цифры отличаются, отмените вход.'}</div>`+
    (owner?(api.account.paired()?'<div class="note warn">После входа на новом '+(phone?'ПК':'телефоне')+' прежний '+(phone?'ПК':'телефон')+' выйдет при следующем соединении с этим устройством. Для выхода нужна обновлённая версия FrameRoom.</div>':'')+
     (!state.matched?'<small>На новом устройстве нажмите «Цифры совпадают».</small>':''):'');
   view.foot.innerHTML=timer+cancel+(owner?btn('approveLogin','Цифры совпали · подтвердить'):btn('matchLogin','Цифры совпадают'));
   if(owner)$('[data-do=approveLogin]',dialog).disabled=!state.matched;
  }else if(phase==='waiting'){
   view.body.innerHTML=`<p class="hint">Подтвердите вход на ${target}, где открыт ваш аккаунт.</p>`;
  }else if(phase==='transfer'){
   view.body.innerHTML='<p role="status">Переносим профиль и историю…</p><p class="hint">Оставьте оба приложения открытыми.</p>';
  }else if(phase==='pin'){
   view.body.innerHTML='<p role="status">Нажмите «Войти» на новом устройстве.</p><p class="hint">Оставьте оба приложения открытыми. До завершения входа текущая привязка сохранится.</p>';
  }else if(phase==='install'){
   const {name,friends,messages}=state.info;
   view.title.textContent='Завершите вход';
   view.body.innerHTML=`<div class="device-profile">${icon('UserRound',24)}<div class="device-name"><bdi class="truncate">${esc(name)}</bdi>
    <small>Друзей ${friends} · Сообщений ${messages}</small></div></div>
    ${optionalProfilePin('newLoginPin','repeatLoginPin')}`;
   view.foot.innerHTML=cancel+btn('installLogin','Войти');
   bindProfilePin();
  }else if(phase==='sent'){
   view.title.textContent='Вход подтверждён';
   view.body.innerHTML='<p>Теперь ваш аккаунт открыт на ПК и телефоне.</p>';
   view.foot.innerHTML=btn('close','Готово');
  }else if(/срок[^.]*ист[её]к/i.test(state.error||'')){
   if(!phone){
    view.title.textContent='Вход в аккаунт';
    dialog.classList.add('expired30','detail30','offer30');
    view.body.innerHTML=`<div class="note warn">Это доступ к аккаунту, включая историю. Не отправляйте код друзьям.</div>
     <div class="expiredQr30" role="img" aria-label="QR-код истёк">${frIcon('qr',72)}<small>Срок истёк</small></div>
     <small>Прежний код больше не действует.</small>
     <button type="button" class="secondary" disabled>Показать код для ручного ввода</button>${historyChoice()}
     <div class="note warn" role="alert">Срок действия кода истёк. Получите новый код.</div>`;
    view.foot.innerHTML=cancel+btn('newLogin','Получить новый код');
    trackHistory();deviceError('');return;
   }
   view.title.textContent=owner?'Связать компьютер':'Войти с компьютера';
   dialog.classList.add('expired30','detail30');
   view.body.className='stack';
   view.body.innerHTML=`<div class="note">Вход даёт доступ к профилю. Не передавайте код посторонним. Код друга и код показа здесь не подходят.</div>
    <div class="note warn" role="alert">Срок действия истёк. Связанные устройства не изменились.</div>${historyChoice()}`;
   trackHistory();
   view.foot.innerHTML=cancel+btn('newLogin',frIcon('retry',18)+'Новый код');
   deviceError('');
   return;
  }else{
   view.body.innerHTML='<div class="note warn">Для входа нужен новый QR-код. Связанные устройства не изменились.</div>';
   view.foot.innerHTML=cancel+btn('newLogin',phone?'Повторить':'Получить новый код');
   deviceError(state.error);
  }
  if(expires){
   const tick=()=>{
    if(flow!==view||view.step!==state)return;
    const left=Math.max(0,Math.ceil((expires-Date.now())/1000));
    const countdown=$('#deviceCountdown',dialog);
    if(!countdown){clearInterval(view.timer);return;}
    countdown.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    if(!left)view.login?.expire();
   };
   view.timer=setInterval(tick,500);tick();
  }
  $('.sheet-content',dialog).scrollTop=0;
 }
 async function install(view){
  if(view.busy||view.step?.phase!=='install')return;
  const pin=$('#newLoginPin',dialog),again=$('#repeatLoginPin',dialog);
  const protect=$('#useProfilePin',dialog).checked;
  if(protect&&!/^\d{6,12}$/.test(pin.value))return deviceError('Нужен PIN от 6 до 12 цифр.');
  if(protect&&pin.value!==again.value)return deviceError('PIN-коды не совпадают.');
  view.busy=true;deviceError('');
  const submit=$('[data-do=installLogin]',dialog);
  submit.disabled=true;
  try{
   const value=protect?pin.value:'';pin.value=again.value='';
   await view.step.info.install(value);
  }catch(e){
   if(flow===view)deviceError(e?.userMessage||'Вход не завершён. Проверьте свободное место и повторите попытку.');
  }finally{view.busy=false;submit.disabled=false;}
 }
 function pairing(view,pair){
  view.title.textContent='Привязать телефон';
  view.body.innerHTML=`<div class="device-scan">
   ${window.frameRoomFriends?'':'<div class="device-qr"><canvas role="img" aria-label="QR-код для привязки телефона" id="deviceQr"></canvas></div>'}
   <div class="device-steps"><h3>FrameRoom Mobile</h3>
    <p class="hint">${window.frameRoomFriends?'На телефоне выберите вход с ПК и введите код привязки.':'На телефоне нажмите «Сканировать QR-код» и наведите камеру на код.'}</p>
    <p class="hint">Затем нажмите «Привязать телефон» и сверьте цифры на обоих устройствах.</p>
    <button ${act('showDeviceCode')} aria-controls="deviceToken" aria-expanded="false">${icon('Eye',17)}Показать код</button>
   </div></div>
   <input hidden id="deviceToken" aria-label="Код для ручного ввода на телефоне" type="text" readonly autocomplete="off" spellcheck="false">
   <p class="device-note">${icon('ShieldCheck',18)}${window.frameRoomFriends?'Никому не отправляйте код привязки.':'Никому не отправляйте QR-код или код для ручного ввода.'}</p>`;
  if(!window.frameRoomFriends)drawQr(pair.token);
 }
 function confirmPhone(view,pair){
  view.title.textContent='Сверьте код';
  view.body.innerHTML=`<div class="device-request">${icon('Smartphone',24)}<bdi>${esc(pair.name)}</bdi></div>
   <p class="hint">Подтвердите доступ к профилю, только если вы сами запросили привязку и все шесть цифр совпадают с кодом на телефоне.</p>
   <div id="deviceDigits" role="img" aria-label="${pair.code.split('').join(' ')}">${pair.code}</div>`;
 }
 function unlink(view,phone){
  view.title.textContent='Отвязать телефон?';
  view.body.innerHTML=`<div class="device-request">${icon('Smartphone',24)}<bdi>${esc(phone.name)}</bdi></div>
   <p class="hint">Телефон потеряет доступ к профилю. Чтобы подключить его снова, понадобится новый код с этого компьютера.</p>`;
  view.foot.innerHTML=actions('confirmUnlink','Отвязать',false,'cancelDevice','endshare');
 }
 function countdown(view){
  if(flow!==view||!view.state.pair)return;
  const left=Math.ceil((view.state.pair.expires-Date.now())/1000);
  if(left<=0){
   api.devices.cancel();
   if(flow===view&&!view.state.notice)deviceError('Срок действия кода истёк. Запросите новый код.');
   return;
  }
  $('#deviceCountdown',dialog).textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
 }
 function lockControls(view){
  for(const el of $$('#deviceBody button,#deviceBody input,.sheet-foot button',dialog))el.disabled=!!view.busy;
 }
 function renderDevices(view){
  const {devices,pair,notice}=view.state;
  const phone=devices.find(d=>d.id===view.remove);
  if(!phone)view.remove=null;
  const mode=pair?(pair.name&&/^\d{6}$/.test(pair.code)?'approve':'scan'):phone?'unlink':'list';
  const changed=view.mode!==mode||pair&&(view.pair?.code!==pair.code||view.pair?.name!==pair.name||view.pair?.token!==pair.token||view.pair?.expires!==pair.expires);
  $('#deviceNotice',dialog).textContent=notice||'';
  if(changed){
   clearInterval(view.timer);
   view.mode=mode;
   view.pair=pair;
   deviceError('');
   if(pair){
    const timer=`<span class="device-timer">${icon('Clock3',17)}<span id="deviceCountdown" role="timer" aria-label="Код действителен ещё"></span></span>`;
    if(mode==='approve'){
     confirmPhone(view,pair);
     view.foot.innerHTML=actions('approveDevice','Подтвердить',false,'cancelDevice','primary',timer);
    }else{
     pairing(view,pair);
     view.foot.innerHTML=timer+`<button class="btn quiet" ${act('cancelDevice')}>Отмена</button>`;
    }
    view.timer=setInterval(()=>countdown(view),1000);
    countdown(view);
    if(view.state.pair!==pair)return;
   }else if(phone)unlink(view,phone);
   else account(view);
   $('.sheet-content',dialog).scrollTop=0;
   view.title.tabIndex=-1;
   view.title.focus({preventScroll:true});
  }
  // A presence update must not reset the PIN or reveal a hidden code.
  if(mode==='list'){
   const list=$('#deviceList',dialog);
   list.hidden=!devices.length&&!!window.frameRoomFriends;
   list.innerHTML=list.hidden?'':rows(devices);
  }
  lockControls(view);
 }
 async function submit(view,action){
  if(view.busy)return;
  const pin=$('#devicePin',dialog);
  const value=pin?.value||'';
  if(action==='pairDevice'&&pin&&!/^\d{6,12}$/.test(value)){
   pin.focus();
   return deviceError('PIN профиля должен содержать от 6 до 12 цифр.');
  }
  if(pin)pin.value='';
  deviceError('');
  view.busy=true;
  lockControls(view);
  try{
   if(action==='pairDevice')await api.devices.start(value);
   else if(action==='approveDevice')await api.devices.approve();
   else await api.devices.remove(view.remove);
  }catch(e){
   if(flow===view)deviceError(e?.userMessage||'Не удалось выполнить действие. Попробуйте ещё раз.');
  }finally{
   if(flow===view){
    view.busy=false;
    lockControls(view);
   }
  }
 }
 function askReplace30(view,action){
  if(view.busy||view.login||view.confirmation||flow!==view)return;
  if(replacingBusy30())return deviceError('Устройство участвует в разговоре. Завершите звонок перед заменой.');
  const picker=document.createElement('dialog');
  picker.className='replaceDialog30';
  picker.setAttribute('aria-labelledby','replaceTitle30');
  const name=phone?'компьютер':'телефон';
  picker.innerHTML=`<header class="row"><h2 class="grow" id="replaceTitle30">Заменить ${name}?</h2>
    <button type="button" class="ico" aria-label="Закрыть" data-stay>${frIcon('x',20)}</button></header>
   <div class="note warn" role="alert">Сейчас подключён ${phone?'компьютер':'телефон'}. Прежнее устройство выйдет из учётной записи при следующем подключении, только когда вы завершите новый вход.</div>
   <footer class="row"><button type="button" class="quiet" data-id="A04.cancel" data-stay>Отменить замену</button>
   <button type="button" class="primary" data-id="A04.continue">Продолжить</button></footer>`;
  dialog.append(picker);view.confirmation=picker;
  const clear=()=>{
   if(view.confirmation!==picker)return;
   view.confirmation=null;picker.close();picker.remove();
  };
  picker.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
  picker.oncancel=e=>{e.preventDefault();clear();};
  for(const b of $$('[data-stay]',picker))b.onclick=clear;
  $('button.primary',picker).onclick=()=>{
   if(flow!==view||view.confirmation!==picker||!picker.open||signal.aborted)return;
   clear();begin(view,action);
  };
  picker.showModal();$('[data-id="A04.cancel"]',picker).focus();
 }
 function deviceAction(action,id,button){
  if(action==='devices'){openDevices();return true;}
  const view=flow;
  if(!view||!dialog.contains(button))return false;
  switch(action){
   case 'showLogin':case 'scanLogin':case 'typeLogin':
    if(people[SELF].uid&&api.account.paired())askReplace30(view,action);
    else begin(view,action);
    break;
   case 'newLogin':{
    const history=$('#historyOnRetry30',dialog)?.checked??view.initialHistory;
    if(people[SELF].uid){
     openDevices();
     const input=$('#initialHistory30',dialog);if(input)input.checked=history!==false;
    }else openAccountLogin();
    break;
   }
   case 'matchLogin':view.login?.match();break;
   case 'approveLogin':
    if(replacingBusy30()){
     dismiss();toast('Начался разговор. Замена устройства отменена.');break;
    }
    view.login?.approve();break;
   case 'installLogin':install(view);break;
   case 'pairDevice':case 'confirmUnlink':case 'approveDevice':
    if(action==='approveDevice'&&view.state.pair.expires<=Date.now())countdown(view);
    else submit(view,action);
    break;
   case 'showDeviceCode':{
    const input=$('#deviceToken',dialog),show=input.hidden;
    input.hidden=!show;
    if(view.step?.phase==='offer'){
     dialog.classList.toggle('manual30',show);
     const qr=$('.pairStamp30',dialog);
     if(qr)qr.hidden=show;
     $('[data-scan-step]',dialog).hidden=show;
     $('[data-manual-step]',dialog).hidden=!show;
     if(show){
      input.placeholder='Код входа';
      input.dataset.id='A03.input';
      button.before(input);input.setAttribute('aria-label','Код входа для другого устройства');
      const hint=$('[data-manual-step]',dialog);
      input.before(hint);input.setAttribute('aria-describedby',hint.id='manualHelp30');
     }
    }
    input.value=show?(view.step?.token||view.state.pair.token):'';
    button.setAttribute('aria-expanded',String(show));
    button.innerHTML=show?(view.step?'Показать QR':icon('EyeOff',17)+'Скрыть код'):view.step? 'Показать код для ручного ввода':icon('Eye',17)+'Показать код';
    if(show){input.focus();input.select();}
    break;
   }
   case 'unlinkDevice':view.remove=id;renderDevices(view);break;
   case 'cancelDevice':
    if(view.state.pair)api.devices.cancel();
    else{view.remove=null;renderDevices(view);}
    break;
   default:return false;
  }
  return true;
 }
 return {deviceAction,clearDevices,openAccountLogin};
})();
