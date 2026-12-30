// Never infer a vendor permission from the standard full-screen switch.
// Only open system pages on a user's tap. No audio/video capture on setup.
let guideSeen=false,guideManual=false,guidePending=false,guideDenied=false;
function guideFlag(key,set=false){
 try{
  const id='frameroom.calls.setup.1.'+key;
  if(set)localStorage.setItem(id,'1');
  return localStorage.getItem(id)==='1';
 }catch{return false;}
}
function callerSwitch(){
 return api.backup.pin()?'':compactRadio('PhoneIncoming','Имя звонящего','В том числе на экране блокировки',api.state().phoneCaller,'phoneCaller');
}
function lockMessageChoice(){
 const s=api.state();
 if(!window.frameRoomAndroid||!people[SELF]?.uid||!s.alerts||api.backup.pin())return '';
 const options=[['hidden','Скрывать содержимое'],['sender','Только имя'],['text','Имя и текст']];
 return '<div class="lock-preview" '+(s.phonePreview?'':'hidden')+'><label for="lockPreview">Личные сообщения на экране блокировки</label>'+
  '<select id="lockPreview">'+options.map(([v,title])=>'<option value="'+v+'" '+(s.phoneLock===v?'selected':'')+'>'+title+'</option>').join('')+
  '</select><small>Системные настройки Android могут скрыть подробности.</small></div>';
}
// Track only the device setting. No profile identifier or call data is
// needed to warn once if Android withdraws access after an update.
let fullScreenHint=false,fullScreenState='';
const fullScreenKey='frameroom.calls.setup.1.full';
function rememberFullScreen(value){
 fullScreenState=value;
 try{localStorage.setItem(fullScreenKey,value);}catch{}
}
function refreshCallGuide(){
 if(S.dialog==='uiSounds')$('.noticeHealth30',dialog)?.refresh?.();
 const c=window.FrameAndroid?.capabilities;
 if(signal.aborted||host.hidden||!people[SELF]?.uid||!c)return;
 try{fullScreenState=localStorage.getItem(fullScreenKey)||'';}catch{}
 if(c.fullScreen&&fullScreenState!=='on')rememberFullScreen('on');
 if(S.dialog==='callGuide'){showCallGuide();return;}
 const done=guideFlag('done'),state=api.state();
 // 0.4.3/0.4.4 recorded the manual Xiaomi step but not the Android grant.
 const previous=fullScreenState==='on'||!fullScreenState&&c.xiaomi&&guideFlag('xiaomi');
 const review=done&&previous&&state.alerts&&c.notifications&&!c.fullScreen;
 const needsPermission=state.newPhoneAlerts&&!c.notifications&&!guideFlag('notifications.2');
 if(!review&&(guideSeen||done&&!needsPermission))return;
 if(dialog.open||S.call||voiceModel?.incoming||S.writing||document.hidden)return;
 if(review&&(recording||state.watching||state.phase!=='idle'||window.FrameAndroid.foreground===false))return;
 showCallGuide(false,review);
}
async function enableGuidedAlerts(all=false){
 if(guidePending)return;
 guidePending=true;
 try{
  if(all){
   await backgroundDelivery.toggle(true);
   guideDenied=!window.FrameAndroid.capabilities?.notifications;
  }else guideDenied=!await api.enablePhoneAlerts();
 }
 finally{
  guidePending=false;
  if(!signal.aborted&&S.dialog==='callGuide')showCallGuide();
 }
}
function showCallGuide(manual=false,review=false){
 const c=window.FrameAndroid?.capabilities;
 if(!c||!people[SELF]?.uid)return;
 if(S.dialog!=='callGuide'){guideManual=manual;fullScreenHint=review;}
 if(!c.fullScreen&&fullScreenState!=='off')rememberFullScreen('off');
 if(c.fullScreen)fullScreenHint=false;
 guideSeen=true;
 const on=c.notifications&&api.state().alerts;
 const vendor=guideFlag('xiaomi');
 const complete=on&&c.calls&&c.fullScreen&&(!c.xiaomi||vendor);
 const jump=(page,label)=>'<button class="btn quiet" '+act('callSettings',page)+'>'+label+'</button>';
 let n=0;
 function step(label,ok,info,controls=''){
  n++;
  return '<section class="call-step'+(ok?' ready':'')+'"><span>'+(ok?icon('Check',16):n)+'</span><div><b>'+label+
   '</b><p>'+info+'</p>'+(controls?'<div class="call-buttons">'+controls+'</div>':'')+'</div></section>';
 }
 const openOS=!c.notifications&&(guideDenied||api.state().alerts);
 const setup=!guidePending&&!openOS&&api.state().newPhoneAlerts&&backgroundDelivery.offerSetup?.();
 const request=setup?'<button class="btn primary" '+act('guideAll')+'>Включить с Firebase</button>'+
  (on?'':'<button class="btn quiet" '+act('guideEnable')+'>Только при прямой связи</button>'):
  on?'':openOS?jump('notifications','Открыть уведомления'):
  '<button class="btn primary" '+act('guideEnable')+'>'+(c.notifications?'Включить в FrameRoom':'Разрешить уведомления')+'</button>';
 const intro=fullScreenHint?'Полноэкранные звонки в Android отключены. Чтобы вернуть вызов на весь экран блокировки, нажмите «Открыть доступ».':
  'В открытом FrameRoom звонок занимает весь экран. Для звонков в фоне проверьте настройки Android.';
 const delivery=backgroundDelivery.callStatus();
 const content='<p class="call-intro">'+intro+'</p>'+
  step('Уведомления',on,setup?'Личные сообщения и звонки при закрытом приложении доставляет Firebase. Группы работают напрямую.':on?'Включены в Android и в профиле.':openOS?'Включите уведомления для FrameRoom в Android.':'Получайте личные сообщения и звонки.',request)+
  (c.calls?'':step('Личные звонки',false,'Выберите высокую важность и разрешите всплывающие уведомления.',jump('calls','Открыть канал звонков')))+
  (c.xiaomi?step('Экран блокировки Xiaomi',vendor,vendor?'Вы подтвердили настройку вручную.':'В «Других разрешениях» включите «Показывать на экране блокировки». FrameRoom не может проверить этот пункт автоматически.',
    (vendor&&!manual&&!guideManual?'':jump('device','О приложении'))+(vendor?'':'<button class="btn quiet" '+act('guideXiaomi')+'>Я проверил</button>')):'')+
  step('На весь экран',c.fullScreen,c.fullScreen?'Android разрешает полноэкранный вызов.':'Без доступа Android может показать только баннер с кнопками.',c.fullScreen?'':jump('full','Открыть доступ'))+
  (delivery&&!setup?'<p class="call-intro" data-delivery-status role="status">'+esc(delivery)+'</p>':'')+
  (api.backup.pin()?'<p class="call-intro">PIN профиля скрывает имя звонящего.</p>':'<div class="options">'+callerSwitch()+'</div>');
 const top=S.dialog==='callGuide'?$('.sheet-content',dialog).scrollTop:0;
 present('callGuide','Входящие звонки',content,
  '<span class="grow"></span><button class="btn '+(complete?'primary':'quiet')+'" '+act('guideDone')+'>'+(complete?'Готово':'Настроить позже')+'</button>',
  'call-guide',guideManual?'settings':'');
 $('.sheet-content',dialog).scrollTop=top;
}
