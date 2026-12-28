// Only the open account sheet can display a pairing secret or approve a phone.
const {deviceAction,clearDevices}=(()=>{
 let flow=null;
 function clearDevices(){
  if(!flow)return;
  const closed=flow;
  flow=null;
  clearInterval(closed.timer);
  closed.unsubscribe?.();
  dialog.replaceChildren();
  api.devices.cancel();
 }
 function openDevices(){
  if(!api.devices||!people[SELF].uid)return editIdentity();
  present('devices','Аккаунт и устройства',
   '<p id="deviceNotice" role="status"></p><div id="deviceBody"></div><p id="deviceError" role="alert"></p>',
   '<span></span>','device-sheet','settings');
  const view=flow={body:$('#deviceBody',dialog),foot:$('.sheet-foot',dialog),title:$('#dialogTitle',dialog)};
  view.unsubscribe=api.devices.observe(state=>{
   if(flow!==view)return;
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
 function account(view){
  view.title.textContent='Аккаунт и устройства';
  view.body.innerHTML=`<div class="device-profile">${ava(SELF,44,true)}<div class="device-name">
   <bdi class="truncate">${displayName(SELF)}</bdi><small>Этот компьютер</small></div>${icon('Monitor',22)}</div>
   <p class="hint">На телефоне будут доступны друзья, личная переписка и статус. Оставьте FrameRoom на ПК запущенным и разблокированным. Звонки доступны на ПК.</p>
   <section><h3>Телефоны</h3><div id="deviceList"></div></section>
   ${api.devices.pin()?`<label class="inputwrap">Введите PIN профиля, чтобы привязать телефон<span class="field">${icon('LockKeyhole',17)}
    <input type="password" id="devicePin" inputmode="numeric" maxlength="12" autocomplete="off" spellcheck="false" placeholder="От 6 до 12 цифр" aria-describedby="deviceError"></span></label>`:''}
   <p class="device-note">Показ экрана телефона включается отдельно в меню «Показать экран» → «Телефон».</p>`;
  applyStyles(view.body);
  view.foot.innerHTML=`<button class="btn primary" ${act('pairDevice')}>${icon('Plus',18)}Привязать телефон</button>`;
  const pin=$('#devicePin',dialog);
  if(pin)pin.onkeydown=e=>{
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('[data-do="pairDevice"]',dialog)?.click();}
  };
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
  if(mode==='list')$('#deviceList',dialog).innerHTML=rows(devices);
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
   case 'pairDevice':case 'confirmUnlink':case 'approveDevice':
    if(action==='approveDevice'&&view.state.pair.expires<=Date.now())countdown(view);
    else submit(view,action);
    break;
   case 'showDeviceCode':{
    const input=$('#deviceToken',dialog),show=input.hidden;
    input.hidden=!show;
    input.value=show?view.state.pair.token:'';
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
 return {deviceAction,clearDevices};
})();
