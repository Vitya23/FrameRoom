// Privacy and viewer controls live in the same dialog as the rest of the app.
// Keep the existing PIN form and storage API as the only owners of credentials.
function openAccess(page='protection'){
 if(!api.security||host.hidden||signal.aborted||voiceModel?.incoming)return false;
 if(page==='audience'&&S.share){showViewers();return true;}
 if(page==='history'){openAccessHistory();return true;}
 const s=api.security.snapshot();
 const row=(id,label,symbol,sub,enabled=true)=>'<button class="choice" '+act(id)+(enabled?'':' disabled')+'>'+
  icon(symbol,20)+'<span class="friend-info"><b>'+label+'</b><small>'+sub+'</small></span>'+icon('ChevronRight',16)+'</button>';
 const text=s.relay?'Только через TURN. Сервер видит ваш IP.':'При прямом соединении участники могут видеть ваш IP.';
 let body=compactRadio('ShieldCheck','Скрывать IP от участников',text,s.relay,'accessRelay');
 if(s.profile){
  body+=row('accessPin','PIN при входе','LockKeyhole',
   s.pin?'Включён на этом устройстве · Изменить или отключить':'Выключен · Задать PIN для этого устройства',s.canEdit);
  if(s.pin)body+=row('accessLock','Заблокировать профиль','Lock','Для входа понадобится PIN',s.canEdit);
 }
 if(!s.canEdit)body+='<p class="hint">Изменения доступны после завершения звонка, показа или просмотра.</p>';
 body+=row('accessHistory','История доступа','Clock','Подключения и события на этом устройстве');
 present('access','Безопасность и доступ','<div class="options">'+body+'</div>',
  '<button class="btn primary" '+act('close')+'>Готово</button>','access-sheet','settings');
 $('[data-do=accessRelay]',dialog).disabled=!s.canEdit;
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
