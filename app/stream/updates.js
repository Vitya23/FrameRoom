// The browser only talks to its local host. It cannot select a download URL or a file path.
'use strict';
window.setupUpdates = function({idle, notify}) {
  const $ = id => document.getElementById(id);
  const dialog = $('updateDialog'), rail = $('updatesButton');
  const install = $('installButton'), check = $('checkButton'), close = $('updateClose');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let current = '', offer = null, checking = false, installing = false, told = '', error = '';
  const messages = {
    network:'Нет ответа от GitHub. Проверьте интернет и повторите попытку.',
    limit:'GitHub временно ограничил проверки. Попробуйте позже.',
    verification:'Не удалось подтвердить подлинность выпуска. Обновление отменено.',
    storage:'Не удалось заменить FrameRoom.exe. Проверьте доступ к папке для записи.',
    busy:'Закройте лишние окна FrameRoom и завершите показ или просмотр.',
    restart:'Закройте окно, подождите несколько секунд и запустите FrameRoom.exe снова.'
  };
  async function request(action, version) {
    const headers = {'X-Update':'1'};
    if(version)headers['X-Version'] = version;
    const res = await fetch('./'+action, {method:'POST', headers, cache:'no-store',
      redirect:'error', credentials:'omit', signal:AbortSignal.timeout(action==='install'?120000:25000)});
    if(!res.ok)throw new Error();
    return res.json();
  }
  function status(kind, title, hint, notes='') {
    dialog.dataset.state = kind;
    $('updateTitle').textContent = title;
    $('updateHint').textContent = hint;
    $('updateNotes').textContent = notes;
    $('updateNotes').hidden = !notes;
  }
  function render() {
    const free = idle();
    rail.classList.toggle('hasUpdate',!!offer);
    $('updatesText').textContent = offer?'Новая версия':'Обновления';
    rail.title = offer?'Доступна FrameRoom '+offer.latest:'Проверить обновления';
    rail.setAttribute('aria-label',rail.title);
    $('currentVersion').textContent = current?'Установлена версия '+current:'Обновления приложения';
    check.disabled = checking || installing;
    check.classList.toggle('main',!offer);
    check.hidden = installing;
    install.hidden = !offer || installing;
    install.disabled = checking || !free || error==='restart';
    close.disabled = installing;
    if(installing)return;
    if(checking)status('loading','Проверяем обновления','Ищем последний выпуск на GitHub…');
    else if(error)status('error',error==='restart'?'Перезапустите приложение':'Не удалось обновить',messages[error]||messages.network);
    else if(offer)status('available','Доступна версия '+offer.latest,free?
      'Проверим подпись и перезапустим панель. Друзья и комнаты сохранятся.':
      'Завершите просмотр, показ или предпросмотр, чтобы установить обновление.',offer.notes);
    else if(current)status('current','У вас последняя версия','Следующая проверка пройдёт автоматически.');
  }
  function announce() {
    if(!offer || told===offer.latest || installing || checking || !idle() || document.querySelector('dialog[open]'))return;
    if(notify(offer.latest,show))told=offer.latest;
  }
  async function refresh() {
    if(checking || installing)return;
    checking=true;error='';render();
    try {
      const res=await request('check');
      current=res.current||current;
      if(res.error)error=res.error;
      else {
        offer=res.available?res:null;
        if(offer && dialog.open)told=offer.latest;
      }
    } catch {error='network';}
    finally {checking=false;render();announce();}
  }
  function show() {
    if(installing || dialog.open || document.querySelector('dialog[open]'))return;
    if(offer){
      told=offer.latest;
      if($('flashAction').textContent==='Обновления')$('flash').hidden=true;
    }
    dialog.showModal();
    render();
    if(!offer)refresh();
  }
  async function apply() {
    if(!dialog.open || !offer || checking || installing || !idle())return;
    installing=true;error='';document.body.dataset.updating='1';render();
    status('loading','Скачиваем обновление','Дождитесь проверки подписи. Панель перезапустится сама.');
    try {
      const result=await request('install',offer.latest);
      if(!result.restarting){error=result.error||'network';return;}
      status('loading','Перезапускаем FrameRoom','Возвращаемся в приложение…');
      for(let i=0;i<50;i++){
        await sleep(350);
        try {
          const res=await request('version');
          if(res.current===offer.latest){
            try { sessionStorage.setItem('frameroom-updated',res.current); } catch {}
            location.reload();
            return;
          }
        } catch {}
      }
      error='restart';
    } catch {error='network';}
    finally {
      if(error){installing=false;delete document.body.dataset.updating;render();}
    }
  }
  rail.hidden=false;rail.onclick=show;
  check.onclick=refresh;install.onclick=apply;close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(installing)e.preventDefault();};
  const updateOnIdle=()=>{
    if(dialog.open&&!installing)render();
    announce();
  };
  new MutationObserver(updateOnIdle).observe(document.body,{attributes:true,attributeFilter:['data-state'],attributeOldValue:true});
  setInterval(()=>{if(offer && !installing)updateOnIdle();},4000);
  setInterval(refresh,4*60*60*1000);
  async function init(){
    try{
      const info=await request('version');
      current=info.current;
      if(current && sessionStorage.getItem('frameroom-updated')===current){
        sessionStorage.removeItem('frameroom-updated');
        $('updatesText').textContent='Обновлено · '+current;
      }
    }catch{}
    setTimeout(()=>{if(!checking && !offer && !error && !dialog.open)refresh();},1700);
  }
  init();
};
