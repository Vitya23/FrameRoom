// The browser only talks to its local host. It cannot select a download URL or a file path.
'use strict';
window.setupUpdates = function({idle, inCall=()=>false, notify, snapshot, interrupt, restore, flash}) {
  const $ = id => document.getElementById(id);
  const dialog = $('updateDialog'), rail = $('updatesButton');
  const install = $('installButton'), check = $('checkButton'), close = $('updateClose');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let current = '', offer = null, checking = false, installing = false, told = '', error = '';
  let installedNotes='';
  let preparing=false,cancelled=false,restoring=false;
  // This tab holds only a version and a status. The signed package remains
  // in the host's memory. A call never creates a session recovery payload.
  let afterCall=null;
  const cancel=$('cancelUpdate'),later=$('deferUpdate');
  function displayTheme(){
    const ui=$('frameLumo')?.shadowRoot?.querySelector('#frUI');
    if(!ui)return;
    const style=getComputedStyle(ui);
    for(const key of ['fg','sub','base','surface','raised','line','accent','onAccent','link','focus','veil','r','rl','font','body','shadow']){
      dialog.style.setProperty('--fr-'+key,style.getPropertyValue('--'+key));
    }
    dialog.style.colorScheme=style.colorScheme;
  }
  const messages = {
    network:'Нет ответа от GitHub. Проверьте интернет и повторите попытку.',
    limit:'GitHub временно ограничил проверки. Попробуйте позже.',
    verification:'Не удалось подтвердить подлинность выпуска. Обновление отменено.',
    storage:'Не удалось заменить FrameRoom.exe. Проверьте доступ к папке для записи.',
    busy:'Приложение занято. Закройте лишние окна FrameRoom и повторите попытку.',
    changed:'Сеанс изменился. Повторите обновление, когда будете готовы.',
    stale:'Проверьте доступную версию заново.',
    restart:'Закройте окно, подождите несколько секунд и запустите FrameRoom.exe снова.'
  };
  async function request(action, version, body) {
    const headers = {'X-Update':'1'};
    if(version)headers['X-Version'] = version;
    const timeout=action==='prepare'?150000:action==='install'?120000:25000;
    const res = await fetch('./'+action, {method:'POST', headers, body, cache:'no-store',
      redirect:'error', credentials:'omit', signal:AbortSignal.timeout(timeout)});
    if(!res.ok)throw new Error();
    return res.json();
  }
  async function download(action,version){
    let active=true,timer;
    const meter=$('downloadMeter30');
    async function poll(){
      try{
        const {received,total}=await request('progress',version);
        if(!active||!Number.isInteger(total)||!Number.isInteger(received)||total<=0||received<0||received>total)return;
        const n=Math.floor(100*received/total);
        dialog.dataset.progress=String(n);
        if(meter){meter.value=n;meter.hidden=false;}
      }catch{}finally{if(active)timer=setTimeout(poll,350);}
    }
    if(meter)timer=setTimeout(poll,250);
    try{return await request(action,version);}
    finally{active=false;clearTimeout(timer);delete dialog.dataset.progress;if(meter)meter.hidden=true;}
  }
  function status(kind, title, hint, notes='') {
    dialog.dataset.state = kind;
    dialog.dataset.release=offer?.latest||current||"";
    $('updateTitle').textContent = title;
    $('updateHint').textContent = hint;
    $('updateNotes').textContent = notes;
    $('updateNotes').hidden = !notes;
  }
  function render() {
    const voice=inCall(),free=!voice&&idle();
    const session=offer&&!free&&!voice&&!afterCall&&!installing?snapshot():null;
    rail.classList.toggle('hasUpdate',!!offer);
    $('updatesText').textContent = preparing?'Загрузка…':afterCall?'Готово к установке':offer?'Новая версия':'Обновления';
    rail.title = preparing?'Обновление загружается':afterCall?'Обновление готово. Открыть или отменить':
      offer?'Доступна FrameRoom '+offer.latest:'Проверить обновления';
    rail.setAttribute('aria-label',rail.title);
    $('currentVersion').textContent = current?'Установлена версия '+current:'Обновления приложения';
    check.disabled = checking || installing || preparing || restoring;
    check.classList.toggle('main',!offer);
    check.hidden = installing||preparing||!!afterCall;
    install.hidden = !offer || installing || preparing || !!afterCall;
    install.disabled = checking || restoring || (!voice&&!free&&!session) || error==='restart';
    install.dataset.afterCall=voice?'1':'0';
    install.dataset.id=voice?'P05.defer':'P05.install';
    later.hidden=install.hidden||free||voice;
    later.disabled=checking||restoring||error==='restart';
    const deferred=afterCall?'1':'0';
    if(rail.dataset.deferred!==deferred){
      rail.dataset.deferred=deferred;
      window.dispatchEvent?.(new Event('frameupdatedeferred'));
    }
    install.textContent=voice?'Установить после разговора':free?'Обновить и перезапустить':'Обновить';
    cancel.hidden=installing||(!preparing&&!afterCall)||cancelled;
    close.disabled = installing;
    if(installing)return;
    if(preparing)status('loading',cancelled?'Отменяем обновление':'Скачиваем обновление',cancelled?
      'После загрузки файл будет удалён из памяти. Перезапуска не будет.':
      afterCall?'Разговор продолжается. Можно закрыть это окно. Мы проверим подпись и дождёмся завершения звонка и показа.':
      'Эфир продолжается. Можно закрыть это уведомление. После проверки подписи FrameRoom перезапустится автоматически.');
    else if(afterCall)status('ready','Обновление готово','Подпись проверена. Закройте это окно и другие диалоги. '+
      (afterCall.busy?'Дождёмся закрытия других окон FrameRoom. ':'')+
      'FrameRoom перезапустится после звонка, показа и сохранения данных чата.');
    else if(checking)status('loading','Проверяем обновления','Ищем последний выпуск на GitHub…');
    else if(error)status('error',error==='restart'?'Перезапустите приложение':'Не удалось обновить',messages[error]||messages.network,installedNotes);
    else if(offer)status('available',voice?'FrameRoom '+offer.latest+' · Windows':'Доступна версия '+offer.latest,voice?
      'Скачаем обновление и проверим подпись. FrameRoom перезапустится после звонка и показа. До установки обновление можно отменить.':free?
      'Проверим подпись и перезапустим панель. Друзья и комнаты сохранятся.':
      session?.role==='viewer'?'После загрузки плеер ненадолго закроется и попробует вернуться в этот эфир. Старый клиент ведущего может запросить подтверждение.':
      session?.role==='host'?'После загрузки показ ненадолго прервётся. Вернём прежний источник и комнату.'+
        (session.media.audio.type==='manual'?' Звук из микшера потребуется выбрать заново.':''):
      session?.role==='manual'?(session.link?'После перезапуска потребуется новая ссылка.':'После перезапуска потребуется заново подключить телефон или разрешить доступ к источнику.'):
      'Завершите выбор источника или запись и дождитесь сохранения данных.',offer.notes);
    else if(current)status('current','У вас последняя версия','Следующая проверка пройдёт автоматически.',installedNotes);
  }
  function announce() {
    if(!offer || told===offer.latest || installing || checking || preparing || afterCall || restoring || !idle() || document.querySelector('dialog[open]'))return;
    if(notify(offer.latest,show))told=offer.latest;
  }
  async function refresh() {
    if(checking || installing || preparing || afterCall || restoring)return;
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
    displayTheme();dialog.showModal();
    render();
    if(!offer)refresh();
  }
  async function apply(queued=false,explicitLater=false) {
    if(!offer||checking||installing||preparing||restoring)return;
    if(queued){
      // Check again for every retry, including an incoming call, a pending
      // recording or a new broadcast that started since the last poll.
      if(!afterCall||afterCall.version!==offer.latest||cancelled||inCall()||!idle()||
        document.querySelector('dialog[open]'))return;
    }else if(!dialog.open||afterCall)return;
    const defer=!queued&&(explicitLater||inCall()||install.dataset.afterCall==='1');
    const free=idle(),first=queued||defer||free?null:snapshot(),version=offer.latest;
    if(!defer&&!free&&!first)return;
    let saved=null,body,interrupted=false;
    error='';cancelled=false;
    try {
      if(first||defer){
        if(defer)afterCall={version,busy:false};
        preparing=true;render();
        const ready=await download('prepare',version);
        if(ready.prepared!==true||ready.version!==version){error=ready.error||'stale';return;}
        if(cancelled)return;
        if(defer){preparing=false;render();return;}
        saved=snapshot();
        if(!saved||['session','owner','host','role','surface'].some(k=>saved[k]!==first[k])||
          saved.media?.continuity!==first.media?.continuity||document.querySelector('dialog[open]:not(#updateDialog)')){
          error='changed';return;
        }
        body=JSON.stringify(saved);
        if(new TextEncoder().encode(body).length>65536){error='storage';return;}
        preparing=false;
      }
      if(!dialog.open)dialog.showModal();
      installing=true;document.body.dataset.updating='1';render();
      status('loading',saved||queued?'Перезапускаем FrameRoom':'Скачиваем обновление',queued?
        'Повторно проверяем подпись и устанавливаем обновление.':saved?
        'Подпись проверена. Сохраняем сеанс на время перезапуска.':'Дождитесь проверки подписи. Панель перезапустится сама.');
      let result;
      if(queued){
        // The host rechecks the signature and exclusive session ownership.
        // No body, no interrupt, no reconnect, no second download.
        result=await request('apply',version);
        if(result.error==='busy'){
          afterCall.busy=true;installing=false;delete document.body.dataset.updating;
          dialog.close();render();return;
        }
      }else if(saved){
        await interrupt(saved);interrupted=true;
        // The host may still be releasing global hotkeys and phone workers.
        // Retry only the verified in-memory package, never an ongoing stream.
        for(let i=0;i<45;i++){
          if(i)await sleep(200);
          if(!idle())continue;
          result=await request('apply',version,body);
          if(result.error!=='busy')break;
        }
        if(!result){error='busy';return;}
      }else result=await download('install',version);
      if(!result.restarting){error=result.error||'network';return;}
      interrupted=false;
      status('loading','Перезапускаем FrameRoom','Возвращаемся в приложение…');
      for(let i=0;i<50;i++){
        await sleep(350);
        try {
          const res=await request('version');
          if(res.current===version){
            try { sessionStorage.setItem('frameroom-updated',res.current); } catch {}
            location.reload();
            return;
          }
        } catch {}
      }
      error='restart';
    } catch(e) {error=e.message==='changed'?'changed':'network';}
    finally {
      if(error||cancelled){
        if(first||afterCall)await request('discard',version).catch(()=>{});
        afterCall=null;
        preparing=installing=false;delete document.body.dataset.updating;
        if(cancelled)error='';
        render();
        if(interrupted&&idle()){
          dialog.close();await resume(saved);
        }
        if(error&&!dialog.open)flash('Не удалось обновить',messages[error]||messages.network);
      }
    }
  }
  async function resume(saved){
    restoring=true;
    try{
      if(!await restore(saved)&&saved.role==='viewer')
        flash('Не удалось вернуться в эфир','Проверьте, доступна ли та же комната.');
    }catch{flash('Не удалось вернуть сеанс','Откройте нужную комнату повторно.');}
    finally{restoring=false;if(dialog.open)render();}
  }
  cancel.onclick=async()=>{
    if(installing||cancelled||(!preparing&&!afterCall))return;
    cancelled=true;render();
    if(preparing)return; // The prepare request owns the host lock until it resolves.
    const version=afterCall.version;
    preparing=true;render();
    await request('discard',version).catch(()=>{});
    afterCall=null;preparing=cancelled=false;render();
  };
  rail.hidden=false;rail.onclick=show;
  later.onclick=()=>{if(!later.hidden&&!later.disabled)return apply(false,true);};
  check.onclick=refresh;install.onclick=()=>apply();close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(installing)e.preventDefault();};
  const updateOnIdle=()=>{
    if(dialog.open&&!installing)render();
    announce();
  };
  new MutationObserver(updateOnIdle).observe(document.body,{attributes:true,attributeFilter:['data-state'],attributeOldValue:true});
  setInterval(()=>{
    if(offer&&!installing)updateOnIdle();
    if(afterCall)apply(true);
  },4000);
  setInterval(refresh,4*60*60*1000);
  async function init(){
    try{
      const info=await request('version');
      current=info.current;
      installedNotes=info.notes||'';
      if(info.recoverable){
        const saved=await request('recover',current);
        if(saved.state)await resume(JSON.parse(saved.state));
      }
      if(current && sessionStorage.getItem('frameroom-updated')===current){
        sessionStorage.removeItem('frameroom-updated');
        $('updatesText').textContent='Обновлено · '+current;
      }
    }catch{if(current)flash('Проверьте подключение','Не удалось автоматически вернуть сеанс.');}
    setTimeout(()=>{if(!checking && !offer && !error && !dialog.open)refresh();},1700);
  }
  init();
};
