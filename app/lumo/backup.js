// Secrets and the prepared import live only for the current modal. A
// replaced dialog (for example an incoming call) invalidates async work.
let backupFlow=null;
function clearBackup(){
 if(!backupFlow)return;
 backupFlow=null;
 dialog.replaceChildren();
}
function backupField(id,label,placeholder,pin=false){
 const mark={confirmKey:'A05.confirmKey',backupPin:'A02.old',restoreKey:'A06.key'}[id];
 return '<label class="accountField30">'+label+
  '<input type="password" autocomplete="off" spellcheck="false" id="'+id+'" placeholder="'+placeholder+'" '+
  (mark?'data-id="'+mark+'" ':'')+(pin?'inputmode="numeric" maxlength="12"':'maxlength="110"')+'></label>';
}
// This is a new local profile, never a request to remove an existing PIN.
function optionalProfilePin(id,repeat){
 return '<label class="backup-history"><input id="useProfilePin" type="checkbox" aria-controls="profilePinFields">Запрашивать PIN при входе</label>'+
  '<p class="hint">Только на этом устройстве. Изменить можно в настройках «Приватность и PIN».</p>'+
  '<div id="profilePinFields" class="backup-pins" hidden>'+backupField(id,'Новый PIN','6–12 цифр',true)+
  backupField(repeat,'Повторите PIN','Ещё раз',true)+'</div>';
}
function bindProfilePin(){
 const box=$('#useProfilePin',dialog),fields=$('#profilePinFields',dialog);
 box.onchange=()=>{
  fields.hidden=!box.checked;
  if(box.checked)$('input',fields).focus();
  else for(const input of $$('input',fields))input.value='';
 };
}
function backupDialog(title,body,action,label,back=''){
 present('backup',title,body+'<div id="backupError" role="alert"></div><div id="backupProgress" role="status"></div>',
  actions(action,label),'backup-sheet backup30',back);
 const section=action==='saveBackup'?'A05':'A06';
 $('.close-dialog',dialog).dataset.id=section+'.close';
 $('.cancelbtn',dialog).dataset.id=section+'.cancel';
 $('#submit',dialog).dataset.id=section+(action==='saveBackup'?'.save':action==='readBackup'?'.read':'.apply');
 backupFlow={};
}
function backupError(message){
 const field=$('#backupError',dialog);
 field.textContent=message;
 field.scrollIntoView({block:'nearest'});
}
function backupEstimate30(){
 // A preview of the available payload only. Actual capacity and contents
 // are determined by the existing exporter at confirmation time.
 let bytes=0;
 const files=new Set(),encoder=new TextEncoder();
 for(const room of Object.values(rooms)){
  if(room.guest)continue;
  for(const m of room.messages||[]){
   if(m.fileId&&m.file?.size&&!files.has(m.fileId)){files.add(m.fileId);bytes+=m.file.size;}
   if(m.text)bytes+=encoder.encode(m.text).length;
  }
 }
 return bytes?' · около '+chatStore.channelFiles.size(bytes):'';
}
function startBackup(){
 try{api.backup.requireIdle();}catch(e){return toast(e.userMessage);}
 if(S.writing||posting.size||Object.keys(S.pendingFile).length)return toast('Завершите запись или отправку вложения.');
 const pin=api.backup.pin();
 backupDialog('Резервная копия',
  '<label class="backup-history"><input data-id="A05.history" id="backupHistory" type="checkbox" checked>Включить историю, группы и вложения'+backupEstimate30()+'</label>'+
  '<small>До 192 МиБ зашифрованной истории и 32 МиБ каталога.</small>'+
  (pin?backupField('backupPin','Текущий PIN профиля','От 6 до 12 цифр',true):'')+
  '<div class="note recoveryNote30">Ключ скрыт · • • • •  • • • •</div>'+
  '<textarea id="recoveryKey" aria-label="Ключ восстановления" readonly hidden rows="3" spellcheck="false"></textarea>'+
  '<div class="recoveryButtons30"><button type="button" class="secondary" data-id="A05.show" aria-controls="recoveryKey" aria-expanded="false" '+
  act('revealRecovery')+'>Показать ключ</button><button type="button" class="secondary" '+act('copyRecovery')+'>'+frIcon('copy',16)+'Копировать</button></div>'+
  backupField('confirmKey','Повторите ключ для проверки','')+
  '<label class="backup-history"><input data-id="A05.safe" id="backupKeySafe" type="checkbox">Ключ сохранён отдельно</label>'+
  '<small>Профиль, друзья, оформление и журнал звонков сохраняются в файле. Храните ключ отдельно. Вместе с файлом он даёт доступ к профилю.</small>'+
  '<button type="button" class="backup-check ico" title="Проверить готовую копию" '+act('checkBackup','','Проверить готовую копию')+'>'+frIcon('shield',18)+'</button>',
  'saveBackup','Сохранить .frbackup','settings');
 $('.close-dialog',dialog).before($('.backup-check',dialog));
 const key=$('#recoveryKey',dialog);
 backupFlow.code=key.value=api.backup.newCode();
 key.onclick=()=>key.select();
}
function chooseBackup(){
 const verify=!!people[SELF].uid;
 backupDialog(verify?'Проверка копии':'Восстановление',
  '<label class="accountField30">Файл<span class="backup-file">'+
  '<input id="backupFile" data-id="A06.file" type="file" accept=".frbackup" aria-label="Выберите резервную копию">'+
  '<b class="cut grow">Выбрать файл .frbackup</b>'+frIcon('down',16)+'</span></label>'+
  '<div class="note">'+(verify?'Проверим ключ, профиль, историю и вложения. Данные на этом устройстве останутся без изменений.':
  'Перенесите файл с прежнего устройства и введите ключ. Кода друга или PIN недостаточно. До восстановления вы увидите имя и код профиля.')+'</div>'+
  backupField('restoreKey','Ключ копии',''),
  'readBackup','Проверить файл',verify?'backup':'');
 const file=$('#backupFile',dialog);
 file.onchange=()=>{
  $('.backup-file b',dialog).textContent=file.files[0]?.name||'Выбрать файл';
  $('#backupError',dialog).textContent='';
 };
}
function previewBackup(info){
 const verify=!info.install;
 const rows=[['Создана',new Date(info.created).toLocaleString('ru-RU',{dateStyle:'long',timeStyle:'short'})],
  ['Друзья',info.friends]];
 if(info.withHistory)rows.push(['Сообщения',info.messages],['Вложения',info.files]);
 else rows.push(['Группы и переписка','Без истории']);
 const details='<div class="backup-summary"><div>'+icon('CircleCheck',23)+'<span><b class="truncate">'+esc(info.name)+
  '</b><small>'+codeOf(info.id)+'</small></span></div>'+rows.map(([label,value])=>'<p>'+label+'<b>'+esc(value)+'</b></p>').join('')+'</div>';
 if(verify){
  present('backup','Копия проверена',details+'<p class="hint">Ключ подходит, все данные прочитаны. Текущий профиль не изменён.</p>',
   '<button class="btn primary" '+act('close')+'>Готово</button>','backup-sheet backup30');
  return;
 }
 backupDialog('Восстановить профиль?',details+
  '<p class="hint">Код друга сохранится. Закройте FrameRoom на прежнем устройстве. На ПК выберите «Выйти» в трее. Не используйте обе копии одновременно.</p>'+
  optionalProfilePin('restorePin','repeatPin')+
  (info.withHistory?'<p class="hint">Сообщения из очереди повторно не отправятся.</p>':''),
  'applyBackup','Восстановить','restoreBackup');
 bindProfilePin();
 backupFlow.install=info.install;
}
async function downloadBackup(blob){
 const link=document.createElement('a');
 const now=new Date(),local=new Date(now.getTime()-now.getTimezoneOffset()*60000);
 link.download='FrameRoom-'+local.toISOString().slice(0,19).replace(/[T:]/g,'-')+'.frbackup';
 if(window.FrameAndroid)await FrameAndroid.save(blob,link.download);
 else{
  link.href=URL.createObjectURL(blob);
  try{link.click();}finally{setTimeout(()=>URL.revokeObjectURL(link.href),60000);}
 }
 present('backup','Копия подготовлена',
  '<div class="backup-result">'+icon('ShieldCheck',26)+'<span><b>'+esc(link.download)+'</b><small>'+
   (blob.size<1048576?Math.ceil(blob.size/1024)+' КБ':(blob.size/1048576).toLocaleString('ru-RU',{maximumFractionDigits:2})+' МБ')+'</small></span></div>'+
  '<p class="hint">Дождитесь завершения загрузки и проверьте файл с сохранённым ключом. Перед переустановкой приложения перенесите копию на другой носитель. Ключ храните отдельно.</p>',
  '<button class="btn quiet" '+act('close')+'>Закрыть</button><button class="btn primary" '+act('checkBackup')+'>Проверить файл</button>',
  'backup-sheet backup30');
}
async function runBackup(action){
 const flow=backupFlow;
 if(!flow||flow.pending)return;
 const save=action==='saveBackup',install=action==='applyBackup';
 const input=id=>$('#'+id,dialog)?.value||'';
 const protect=install&&$('#useProfilePin',dialog)?.checked;
 const pin=save?input('backupPin'):protect?input('restorePin'):'',code=input('restoreKey'),file=$('#backupFile',dialog)?.files[0];
 if(save&&api.backup.normalize(input('confirmKey'))!==api.backup.normalize(flow.code))return backupError('Вставьте ключ, показанный выше, полностью.');
 if(save&&!$('#backupKeySafe',dialog)?.checked)return backupError('Сохраните ключ отдельно от файла и подтвердите это.');
 if((protect||save&&api.backup.pin())&&!/^\d{6,12}$/.test(pin))return backupError('Нужен PIN от 6 до 12 цифр.');
 if(protect&&pin!==input('repeatPin'))return backupError('PIN-коды не совпадают.');
 if(!save&&!install&&!file)return backupError('Сначала выберите файл .frbackup.');
 if(install&&!flow.install)return;
 const progress=$('#backupProgress',dialog);
 $('#backupError',dialog).textContent='';
 flow.pending=true;
 progress.textContent=save?'Шифруем копию…':install?'Восстанавливаем профиль…':'Проверяем копию и вложения…';
 progress.scrollIntoView({block:'nearest'});
 for(const el of $$('button,input',dialog))el.disabled=true;
 try{
  if(save){
   const history=$('#backupHistory',dialog).checked;
   const blob=await api.backup.exportProfile(pin,flow.code,history?()=>chatStore.backup():null);
   if(flow===backupFlow)await downloadBackup(blob);
  }else if(install){
   await flow.install(pin);
   location.reload();
  }else{
   const info=await api.backup.inspectProfile(file,code,checkBackupHistory);
   if(flow===backupFlow)previewBackup(info);
  }
 }catch(e){
  if(flow!==backupFlow)return;
  if(save&&$('#backupPin',dialog))$('#backupPin',dialog).value='';
  backupError(e.userMessage||(save?'Копия не создана. Проверьте свободное место или попробуйте сохранить профиль без переписки.':
   install?'Не удалось записать профиль. Проверьте свободное место. Данные не изменены.':
   'Ключ не подходит или файл повреждён. Проверьте ключ и выберите исходный файл.'));
 }finally{
  if(backupFlow===flow){
   flow.pending=false;progress.textContent='';
   for(const el of $$('button,input',dialog))el.disabled=false;
  }
 }
}
function backupAction(a,button){
 switch(a){
 case 'backup':startBackup();break;
 case 'restoreBackup':case 'checkBackup':chooseBackup();break;
 case 'revealRecovery':{
  const key=$('#recoveryKey',dialog);
  key.hidden=!key.hidden;
  button.setAttribute('aria-expanded',String(!key.hidden));
  button.textContent=key.hidden?'Показать ключ':'Скрыть ключ';
  break;
 }
 case 'copyRecovery':{
  const key=$('#recoveryKey',dialog);
  const manual=()=>{
   if(!button.isConnected)return;
   if(key.hidden)$('[data-do=revealRecovery]',dialog).click();
   key.select();backupError('Нажмите Ctrl + C, чтобы скопировать ключ.');
  };
  if(!navigator.clipboard?.writeText){manual();break;}
  navigator.clipboard.writeText(key.value).then(()=>{button.textContent='Скопировано';},manual);
  break;
 }
 case 'readBackup':case 'saveBackup':case 'applyBackup':runBackup(a);break;
 default:return false;
 }
 return true;
}
