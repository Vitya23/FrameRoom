(()=>{
'use strict';
const $=id=>document.getElementById(id);
const encoder=new TextEncoder();
async function derive(pin,salt){
  const material=await crypto.subtle.importKey('raw',encoder.encode(pin),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
function pinForm(mode,submit){
  const modal=$('pinBox'),form=$('pinForm'),locked=mode==='unlock',existing=mode!=='new',removing=mode==='remove';
  if(modal.open)return;
  form.reset();
  modal.classList.toggle('pinUnlock',locked);
  const phone=window.frameRoomAndroid||window.frameRoomPwa;
  const local=phone?'телефоне':'ПК';
  if($('pinLocal'))$('pinLocal').textContent=locked?'До разблокировки друзья не смогут позвонить на '+(phone?'телефон':'ПК')+'. Сервер не восстанавливает PIN.':removing?'При следующем запуске на этом устройстве PIN не потребуется.':'PIN нужен только на этом устройстве. Запомните его. Сервер не восстанавливает PIN.';
  $('pinTitle').textContent=locked?'Разблокируйте профиль':removing?'Отключить PIN на этом '+local:existing?'Изменить PIN':'Включить PIN';
  $('oldLine').hidden=!existing;$('newLines').hidden=locked||removing;
  $('pinRemove').hidden=!removing&&mode!=='change';$('pinSave').hidden=removing;$('pinCancel').hidden=locked;
  $('oldLabel').textContent=locked?'PIN на этом '+local:'Текущий PIN';
  $('pinSave').textContent=locked?'Разблокировать':'Сохранить';
  $('pinError').textContent='';
  let pending=false,failures=0,wait=0;
  modal.oncancel=e=>{if(locked||pending)e.preventDefault();};
  modal.onclose=()=>{form.reset();form.onsubmit=null;$('pinRemove').onclick=null;};
  $('pinCancel').onclick=()=>{if(!pending&&!locked)modal.close();};
  const dismiss=$('pinDismiss30');
  if(dismiss){
    dismiss.hidden=locked;
    dismiss.onclick=$('pinCancel').onclick;
    modal.dataset.mode=mode;
    modal.dataset.device=phone?'android':'windows';
    $('pinOld').dataset.id=locked?'A02.unlock':'A02.old';
    $('pinNew').dataset.id='A02.new';$('pinRepeat').dataset.id='A02.repeat';
    $('pinSave').dataset.id=locked?'A02.enter':'A02.apply';
    $('pinCancel').dataset.id='A02.cancel';$('pinRemove').dataset.id='A02.applyRemove';
    const ui=!locked&&$('frameLumo')?.shadowRoot?.getElementById('frUI');
    const palette=ui?getComputedStyle(ui):null;
    for(const role of ['panel','field','seam','surface','fg','sub','accent','onAccent','negative','danger','alert','shadow','focus','font']){
      const value=palette?.getPropertyValue('--'+role).trim();
      if(value)modal.style.setProperty('--pin-'+role,value);
      else modal.style.removeProperty('--pin-'+role);
    }
  }
  const submitPin=async remove=>{
    if(pending||remove&&mode!=='change'&&!removing)return;
    const old=$('pinOld').value,next=$('pinNew').value;
    const error=msg=>{$('pinError').textContent=msg;};
    if(Date.now()<wait)return error('Попробуйте через '+Math.ceil((wait-Date.now())/1000)+' с.');
    if(existing&&!/^\d{6,12}$/.test(old))return error('Введите PIN от 6 до 12 цифр.');
    if(!locked&&!remove){
      if(!/^\d{6,12}$/.test(next))return error('Нужны от 6 до 12 цифр.');
      if(next!==$('pinRepeat').value)return error('Коды не совпадают.');
    }
    pending=true;error('');
    for(const b of form.querySelectorAll('button'))b.disabled=true;
    try{
      await submit(old,remove?'':next);
      modal.close();
    }catch(e){
      if(e.name==='OperationError'){
        if(++failures>=4)wait=Date.now()+Math.min(60000,3000*2**(failures-4));
        error('Не удалось разблокировать профиль. Проверьте PIN.');
        $('pinOld').value='';$('pinOld').focus();
      }else error('Не удалось сохранить изменения. Проверьте доступ к данным браузера.');
    }finally{pending=false;for(const b of form.querySelectorAll('button'))b.disabled=false;}
  };
  form.onsubmit=e=>{e.preventDefault();if(!removing)submitPin(false);};
  $('pinRemove').onclick=()=>submitPin(true);
  modal.showModal();$(existing?'pinOld':'pinNew').focus();
}
function unlock(record,unseal){
  return new Promise(resolve=>pinForm('unlock',async pin=>{
    const storageKey=await derive(pin,record.pinSalt);
    const book=await unseal({...record,storageKey});
    resolve({book,storageKey});
  }));
}
function editKey(identity,verify,commit,intent){
  const mode=identity.pinSalt?(intent==='remove'?'remove':intent==='edit'?'edit':'change'):'new';
  pinForm(mode,async (old,next)=>{
    if(identity.pinSalt)await verify(await derive(old,identity.pinSalt));
    const pinSalt=next?crypto.getRandomValues(new Uint8Array(16)):null;
    const storageKey=pinSalt?await derive(next,pinSalt):
      await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    await commit({...identity,storageKey,pinSalt});
  });
}
function createUI(actions){
  const box=$('safety');
  let active='protection';
  const make=(host,tag,label,cls='')=>{
    const item=document.createElement(tag);item.textContent=label;item.className=cls;host.append(item);return item;
  };
  const button=(row,name,fn,cls)=>{const b=make(row,'button',name,cls);b.onclick=fn;};
  function refresh(){
    const s=actions.snapshot();
    $('safeDot').hidden=!s.requests;
    $('safeBtn').classList.toggle('viaRelay',s.relay);
    $('safeBtn').title=s.relay?'Безопасность · Только через TURN':'Безопасность';
    $('audienceBtn').hidden=!s.live;
    $('headCount').textContent=s.requests?'+'+s.requests:String(s.count);
    $('audienceBtn').classList.toggle('request',!!s.requests);
    $('panic').hidden=$('killStream').hidden=!s.showStop;
    if(!box.open)return;
    $('reqCount').textContent=s.requests?'+'+s.requests:'';
    $('pathLabel').textContent=s.relay?'IP скрыт от участников · Только TURN':'Прямое соединение в приоритете';
    $('privateOnly').checked=s.privateOnly;$('relayOnly').checked=s.relay;
    $('privateOnly').disabled=$('relayOnly').disabled=!s.canEdit;
    $('safeHint').textContent=!s.canEdit?'Изменить защиту можно после завершения показа или просмотра.':
      !s.privateOnly?'Любой получатель ссылки может смотреть эфир. Отключить отдельного зрителя можно в комнате.':
      !s.profile?'Создайте профиль в разделе «Друзья», чтобы открыть комнату.':
      s.relay?'Без TURN подключение не начнётся. Изменение режима переподключает сеть друзей.':
      'Для минимальной задержки используется прямое соединение, если оно доступно. Собеседник может видеть ваш IP.';
    $('pinLabel').textContent=!s.profile?'Создайте профиль в разделе «Друзья»':s.pin?'Включён':'Не задан';
    $('pinEdit').hidden=!s.profile;$('pinEdit').disabled=!s.canEdit;
    $('pinEdit').textContent=s.pin?'Изменить':'Задать PIN';
    $('lockNow').hidden=!s.pin;$('lockNow').disabled=!s.canEdit;
    if(active==='audience'){
      const list=$('audienceList');list.replaceChildren();
      for(const v of s.viewers){
        const row=make(list,'div','','safeItem'),info=make(row,'div','');
        make(info,'b',v.name);make(info,'small',v.detail);
        if(v.id)button(row,'Исключить',()=>actions.kick(v.id),'reject');
      }
      $('audienceHint').textContent=!s.live?'Во время показа здесь появятся зрители.':
        !s.room?'Личность зрителей по ссылке не подтверждена. Остановите эфир, чтобы закрыть доступ всем.':
        !s.viewers.length?'Зрителей пока нет. Пригласите друзей в комнату.':
        'Исключённый зритель не сможет вернуться до конца этого эфира.';
    }
    if(active==='history'){
      const list=$('eventList');list.replaceChildren();
      for(const item of s.history){
        const row=make(list,'div','','safeItem'),info=make(row,'div','');
        make(info,'b',item.action);make(info,'small',item.detail);
        make(row,'time',new Date(item.time).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}));
      }
      if(!s.history.length)make(list,'p','Событий пока нет.');
      $('logHint').textContent=s.profile?'Последние 100 событий · Только на этом ПК':'История гостя доступна до закрытия окна';
      $('clearLog').disabled=!s.history.length;
    }
  }
  function show(page='protection'){
    if(actions.overlay?.(page))return;
    active=page;
    for(const button of box.querySelectorAll('[data-shelf]')){
      const yes=button.dataset.shelf===page;
      button.setAttribute('aria-pressed',String(yes));$(button.dataset.shelf).hidden=!yes;
    }
    if(!box.open)box.showModal();
    refresh();
  }
  for(const button of box.querySelectorAll('[data-shelf]'))button.onclick=()=>show(button.dataset.shelf);
  $('audienceBtn').onclick=()=>show('audience');
  $('safeBtn').onclick=()=>show();
  $('safeClose').onclick=()=>box.close();
  $('killStream').onclick=()=>{box.close();actions.stop();};
  $('panic').onclick=actions.confirmStop;
  $('clearLog').onclick=actions.clear;
  $('lockNow').onclick=actions.lock;
  $('pinEdit').onclick=actions.editPin;
  for(const id of ['privateOnly','relayOnly'])$(id).onchange=()=>actions.toggle(id,$(id).checked);
  return {show,refresh};
}
window.FrameSafety={unlock,editKey,createUI,pinKey:derive};
})();
