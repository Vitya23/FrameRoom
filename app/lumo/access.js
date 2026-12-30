// Privacy and viewer controls live in the same dialog as the rest of the app.
// Keep the existing PIN form and storage API as the only owners of credentials.
function openAccess(page='protection'){
 if(!api.security||host.hidden||signal.aborted||voiceModel?.incoming)return false;
 if(page==='audience'&&S.share){showViewers();return true;}
 if(page==='history'){openAccessHistory();return true;}
 const s=api.security.snapshot();
 const command=(action,sym,title)=>'<button type="button" class="secondary" data-id="'+({accessPin:'A02.enable',accessLock:'A02.lock',accessRemovePin:'A02.disable',accessRelay:'P01.turn'})[action]+'" '+act(action)+(!s.canEdit?' disabled':'')+'>'+(sym?frIcon(sym):'')+esc(title)+'</button>';
 const status=s.pin?'PIN включён':'PIN выключен';
 let body=s.profile?'<h3>'+status+'</h3><div class="wrap">'+command('accessPin','lock',s.pin?'Изменить PIN':'Включить PIN')+
  (s.pin?command('accessRemovePin','','Отключить PIN на этом '+(frMobile?'телефоне':'ПК'))+command('accessLock','','Заблокировать'):'')+'</div><hr>':'';
 body+='<div class="note">Скрытие IP от участников требует TURN. Ретранслятор видит IP. Полной анонимности нет.</div>'+
  '<div class="wrap">'+command('accessRelay','shield',s.relay?'Только TURN · разрешить прямую связь':'Скрыть IP · только TURN')+'</div>';
 if(api.security.privateOnly)body+='<button type="button" class="toggle accessChoice30" role="switch" data-id="P01.private" aria-checked="'+!!s.privateOnly+'" '+act('accessPrivate')+'><span class="row"><span class="grow">Приватный режим · скрыть доступ по ссылке</span><span class="switch toggle '+(s.privateOnly?'on':'')+'"></span></span></button>';
 if(typeof videoLinks30!=='undefined'&&videoLinks30.available&&chatStore.posters){
  const on=chatStore.posters.enabled;
  body+='<button type="button" class="toggle accessChoice30" role="switch" aria-checked="'+on+'" '+act('posterPreference')+'><span class="row"><span class="grow">Загружать обложки моих видеоссылок</span><span class="switch toggle '+(on?'on':'')+'"></span></span></button>'+
   '<small>Только после отправки. Видеосайт увидит ваш IP. В режиме «Только TURN» запросов нет.</small>';
 }
 if(!s.canEdit)body+='<p class="note warn">Изменения доступны после завершения звонка, показа или просмотра.</p>';
 const last=s.history.at(-1);
 const stamp=last?new Date(last.time):null;
 const date=stamp?(stamp.toDateString()===new Date().toDateString()?'Сегодня':stamp.toLocaleDateString('ru-RU'))+' · '+stamp.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):'';
 body+='<h3>История доступа на этом '+(frMobile?'телефоне':'ПК')+'</h3><div class="row accessRecent30">'+
  '<button class="entry grow" '+act('accessHistory')+'><div class="grow"><b class="cut">'+esc(last?.action||'Подключений пока не было')+'</b>'+
  (last?'<small>'+esc(date)+'</small>':'')+'</div></button>'+
  (last?'<button type="button" class="secondary" data-id="P01.clear" '+act('confirmClear30')+'>Очистить</button>':'')+'</div>'+
  '<small class="sub">Журнал хранится на устройстве. Очистка записей не отменяет выданный доступ.</small>';
 present('access','Приватность и PIN','<div class="stack">'+body+'</div>','','access-sheet','settings');
 const privacy=$('[data-do=accessPrivate]',dialog);if(privacy)privacy.disabled=!s.canEdit;
 return true;
}
function openAccessHistory(){
 const rows=api.security.snapshot().history;
 const events=rows.map(e=>{
  const date=new Date(e.time).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  return '<li><time>'+esc(date)+'</time><b>'+esc(e.action)+'</b><small>'+esc(e.detail)+'</small></li>';
 }).join('');
 present('accessHistory','История доступа',events?'<ol class="access-log">'+events+'</ol>':'<p class="hint">Подключений пока не было.</p>',
  (events?'<button class="btn quiet" '+act('accessClear')+'>Очистить историю</button>':'')+
  '<button class="btn primary" '+act('close')+'>Готово</button>','access-sheet','access');
}
const accessPin=document.getElementById('pinBox');
if(accessPin)listen(accessPin,'close',()=>{
 if(S.dialog==='access'&&!signal.aborted)openAccess();
});
function distributionSettings(){
 const help=document.getElementById('relayHelp'),upload=document.getElementById('relayUpload');
 if(!help||!upload||window.frameRoomAndroid)return;
 const content=compactRadio('MonitorPlay','Помогать с раздачей',
  'Во время просмотра передавать видео другим зрителям. Для каждого показа можно отказаться.',help.checked,'accessHelp')+
  '<label class="quality-choice">Лимит отдачи<select id="accessLimit">'+
  Array.from(upload.options,o=>'<option value="'+esc(o.value)+'">'+esc(o.textContent)+'</option>').join('')+'</select></label>'+
  '<p class="hint">В числе зрителей могут быть люди за пределами вашего списка друзей. При прямом соединении они могут увидеть ваш IP.</p>'+
  (help.disabled?'<p class="hint">Менять раздачу можно после завершения показа или просмотра.</p>':'');
 present('distribution','Раздача при просмотре','<div class="options">'+content+'</div>',
  '<button class="btn primary" '+act('close')+'>Готово</button>','access-sheet','settings');
 $('[data-do=accessHelp]',dialog).disabled=help.disabled;
 const select=$('#accessLimit',dialog);
 select.disabled=upload.disabled;select.value=upload.value;
 select.onchange=()=>{
  if(upload.disabled)return;
  upload.value=select.value;upload.dispatchEvent(new Event('change'));
  select.value=upload.value;
 };
}
