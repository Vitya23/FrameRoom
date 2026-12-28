// Only the open account sheet can display a pairing secret or approve a phone.
const {deviceAction,clearDevices,openAccountLogin}=(()=>{
 let flow=null;
 function clearDevices(){
  if(!flow)return;
  const closed=flow;
  flow=null;
  clearInterval(closed.timer);
  closed.unsubscribe?.();
  dialog.replaceChildren();
  closed.login?.close();
  api.devices?.cancel();
 }
 function openDevices(){
  if(!people[SELF].uid)return editIdentity();
  present('devices','Аккаунт и устройства',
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
 const btn=(action,text,primary=true)=>`<button class="btn ${primary?'primary':'quiet'}" ${act(action)}>${text}</button>`;
 const manual=()=>`<details class="device-manual"><summary>Ввести код с ПК вручную</summary>
  <label class="field"><input id="loginToken" type="password" aria-label="Код входа с ПК" placeholder="Код с экрана компьютера" maxlength="47" autocomplete="off" spellcheck="false"></label>
  ${btn('typeLogin','Подключиться по коду',false)}</details>`;
 function account(view){
  view.title.textContent='Аккаунт и устройства';
  const paired=api.account.paired();
  view.body.innerHTML=`<div class="device-profile">${ava(SELF,44,true)}<div class="device-name">
   <bdi class="truncate">${displayName(SELF)}</bdi><small>${phone?'Этот телефон':'Этот компьютер'}</small></div>${icon(phone?'Smartphone':'Monitor',22)}</div>
   <p class="hint">Один аккаунт можно открыть на одном ПК и одном телефоне. Если на ПК не прочитать личное сообщение и не ответить за 15 секунд, телефон тоже уведомит. Когда ПК не в сети, телефон уведомляет сразу.</p>
   ${paired?`<div class="device-note">${icon(phone?'Monitor':'Smartphone',20)}${phone?'Компьютер':'Телефон'} · ${api.account.online()?'В сети':'Нет связи'}</div>`:''}
   ${paired?'<p class="hint">Чтобы получать личные сообщения после перерыва, включите на телефоне системные уведомления и уведомления через Firebase. Откройте оба приложения вместе один раз. Зашифрованные копии удаляются после подтверждения сохранения.</p><p class="hint">'+esc(backgroundDelivery.media.status())+'</p>':
     phone?'<p class="device-note">Для доставки при закрытом приложении включите в настройках системные уведомления и уведомления через Firebase.</p>':''}
   ${api.backup.pin()?backupField('devicePin','Текущий PIN профиля','От 6 до 12 цифр',true):''}
   ${phone?'<p class="hint">Выберите «Войти по QR-коду» на компьютере и отсканируйте код здесь.</p>'+manual():''}
   <div id="deviceList"></div>
   ${!phone&&!window.frameRoomFriends?btn('pairDevice','Подключить старую версию телефона',false):''}`;
  applyStyles(view.body);
  view.foot.innerHTML=btn(phone?'scanLogin':'showLogin',icon('QrCode',18)+(paired?(phone?'Заменить ПК':'Заменить телефон'):(phone?'Войти на ПК':'Войти на телефоне')));
  const pin=$('#devicePin',dialog);
  if(pin)pin.onkeydown=e=>{
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('button',view.foot)?.click();}
  };
 }
 function openAccountLogin(){
  if(people[SELF].uid||meshOnly)return;
  present('accountLogin','Вход по QR-коду','<div id="deviceBody"></div><p id="deviceError" role="alert"></p>',
   '<span></span>','device-sheet');
  const view=flow={body:$('#deviceBody',dialog),foot:$('.sheet-foot',dialog),title:$('#dialogTitle',dialog)};
  if(!phone)return begin(view,'showLogin');
  view.body.innerHTML='<h3>Откройте FrameRoom на компьютере</h3>'+
   '<p class="hint">В настройках выберите «Аккаунт и устройства» → «Войти на телефоне». Наведите камеру на QR-код с экрана ПК.</p>'+manual();
  view.foot.innerHTML=btn('scanLogin',icon('QrCode',18)+'Сканировать QR-код');
 }
 async function begin(view,action){
  if(view.busy||view.login)return;
  const owner=!!people[SELF].uid;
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
   const share=owner?await api.account.authorize(value,()=>chatStore.backup()):null;
   if(flow!==view)return;
   api.backup.requireIdle();
   view.login=FrameAccountLink.pair({phone,owner,token,relay:api.security.snapshot().relay,share,
    inspect:(file,key,device)=>api.account.inspect(file,key,device,checkBackupHistory),
    change:state=>{if(flow===view)loginState(view,state,owner);}});
  }catch(e){
   if(flow===view)deviceError(e?.userMessage||'Не удалось открыть вход. Попробуйте ещё раз.');
  }finally{view.busy=false;}
 }
 function loginState(view,state,owner){
  clearInterval(view.timer);
  view.step=state;
  const {phase,expires,code}=state;
  view.title.textContent=owner?'Вход на '+target:'Вход по QR-коду';
  const timer=expires?`<span class="device-timer">${icon('Clock3',17)}<span id="deviceCountdown" role="timer" aria-label="Код действителен ещё"></span></span>`:'';
  const cancel=btn('close','Отмена',false);
  view.foot.innerHTML=timer+cancel;
  if(phase==='offer'){
   view.body.innerHTML=`<div class="device-scan"><div class="device-qr"><canvas role="img" aria-label="QR-код для входа" id="deviceQr"></canvas></div>
    <div class="device-steps"><h3>На ${owner?'новом телефоне':'телефоне с аккаунтом'}</h3>
    <p class="hint">${owner?'Нажмите «Войти по QR-коду» → «Сканировать QR-код».':'Откройте «Настройки» → «Аккаунт и устройства» → «Войти на ПК».'}</p>
    <p class="hint">Наведите камеру на код и сверьте шесть цифр на обоих экранах.</p>
    <button ${act('showDeviceCode')} aria-controls="deviceToken" aria-expanded="false">${icon('Eye',17)}Показать код</button></div></div>
    <input hidden id="deviceToken" aria-label="Код входа" type="text" readonly autocomplete="off" spellcheck="false">
    <p class="device-note">${icon('ShieldCheck',18)}Никому не отправляйте этот код. Он даёт доступ к входу в аккаунт.</p>`;
   drawQr(state.token);
  }else if(phase==='connecting')view.body.innerHTML='<p class="hint">Подключаемся к компьютеру…</p>';
  else if(phase==='confirm'){
   view.title.textContent='Сверьте код';
   view.body.innerHTML=`<div id="deviceDigits" role="img" aria-label="${code.split('').join(' ')}">${code}</div>
    <p class="hint">Если цифры на двух устройствах отличаются, отмените вход.</p>`+
    (owner?`<p class="hint">Вы даёте полный доступ к аккаунту и истории. Устройство сможет работать самостоятельно.</p>`+
     (api.account.paired()?'<p class="device-note">'+icon('ShieldCheck',18)+'После входа на новом '+(phone?'ПК':'телефоне')+' прежний '+(phone?'ПК':'телефон')+' выйдет из аккаунта при следующем соединении с этим устройством. Для выхода нужна обновлённая версия FrameRoom.</p>':'')+
     (!state.matched?'<p class="hint">На новом устройстве нажмите «Цифры совпадают».</p>':''):'');
   view.foot.innerHTML=timer+cancel+(owner?btn('approveLogin','Разрешить вход'):btn('matchLogin','Цифры совпадают'));
   if(owner)$('[data-do=approveLogin]',dialog).disabled=!state.matched;
  }else if(phase==='waiting'){
   view.body.innerHTML=`<p class="hint">Подтвердите вход на ${target}, где открыт ваш аккаунт.</p>`;
  }else if(phase==='transfer'){
   view.body.innerHTML='<p role="status">Переносим профиль и историю…</p><p class="hint">Оставьте оба приложения открытыми.</p>';
  }else if(phase==='pin'){
   view.body.innerHTML='<p role="status">Задайте PIN на новом устройстве и нажмите «Войти».</p><p class="hint">Оставьте оба приложения открытыми. До завершения входа текущая привязка сохранится.</p>';
  }else if(phase==='install'){
   const {name,friends,messages}=state.info;
   view.title.textContent='Завершите вход';
   view.body.innerHTML=`<div class="device-profile">${icon('UserRound',24)}<div class="device-name"><bdi class="truncate">${esc(name)}</bdi>
    <small>Друзей ${friends} · Сообщений ${messages}</small></div></div>
    <p class="hint">Придумайте PIN для входа на этом устройстве. На другом устройстве PIN останется прежним.</p>
    <div class="backup-pins">${backupField('newLoginPin','Новый PIN','6–12 цифр',true)}${backupField('repeatLoginPin','Повторите PIN','Ещё раз',true)}</div>`;
   view.foot.innerHTML=cancel+btn('installLogin','Войти');
   $('#newLoginPin',dialog).focus();
  }else if(phase==='sent'){
   view.title.textContent='Вход подтверждён';
   view.body.innerHTML='<p>Теперь ваш аккаунт открыт на ПК и телефоне.</p>';
   view.foot.innerHTML=btn('close','Готово');
  }else{
   view.body.innerHTML='<p class="hint">Для входа нужен новый QR-код.</p>';
   view.foot.innerHTML=btn('newLogin',phone?'Повторить':'Новый QR-код');
   deviceError(state.error);
  }
  if(expires){
   const tick=()=>{
    if(flow!==view||view.step!==state)return;
    const left=Math.max(0,Math.ceil((expires-Date.now())/1000));
    $('#deviceCountdown',dialog).textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    if(!left)view.login?.expire();
   };
   view.timer=setInterval(tick,500);tick();
  }
  $('.sheet-content',dialog).scrollTop=0;
 }
 async function install(view){
  if(view.busy||view.step?.phase!=='install')return;
  const pin=$('#newLoginPin',dialog),again=$('#repeatLoginPin',dialog);
  if(!/^\d{6,12}$/.test(pin.value))return deviceError('Нужен PIN от 6 до 12 цифр.');
  if(pin.value!==again.value)return deviceError('PIN-коды не совпадают.');
  view.busy=true;deviceError('');
  const submit=$('[data-do=installLogin]',dialog);
  submit.disabled=true;
  try{
   const value=pin.value;pin.value=again.value='';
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
 function deviceAction(action,id,button){
  if(action==='devices'){openDevices();return true;}
  const view=flow;
  if(!view||!dialog.contains(button))return false;
  switch(action){
   case 'showLogin':case 'scanLogin':case 'typeLogin':begin(view,action);break;
   case 'newLogin':people[SELF].uid?openDevices():openAccountLogin();break;
   case 'matchLogin':view.login?.match();break;
   case 'approveLogin':view.login?.approve();break;
   case 'installLogin':install(view);break;
   case 'pairDevice':case 'confirmUnlink':case 'approveDevice':
    if(action==='approveDevice'&&view.state.pair.expires<=Date.now())countdown(view);
    else submit(view,action);
    break;
   case 'showDeviceCode':{
    const input=$('#deviceToken',dialog),show=input.hidden;
    input.hidden=!show;
    input.value=show?(view.step?.token||view.state.pair.token):'';
    button.setAttribute('aria-expanded',String(show));
    button.innerHTML=show?icon('EyeOff',17)+'Скрыть код':icon('Eye',17)+'Показать код';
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
