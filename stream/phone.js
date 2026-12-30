// Local phone session. Only media tracks can enter a room, never pairing details.
window.createPhone=function(api){
  'use strict';
  const $=id=>document.getElementById(id);
  const box=$('phoneBox'),screen=$('phoneScreen'),video=$('phoneVideo');
  const text=(id,value)=>{$(id).textContent=value;};
  const reasons={
    pairing:'iPhone не подтвердил код. Остановите повтор экрана и подключитесь заново.',
    noVideo:'Код принят, но iPhone не начал передавать экран. Остановите повтор на iPhone и попробуйте снова в 1080p при 30 FPS.',
    network:'Не удалось включить приём в этой сети. Проверьте домашнее подключение и повторите попытку.',
    usb:'Устройство не подтвердило подключение. Проверьте USB-кабель, драйвер, отладку и разрешение на экране телефона. Подключите только один телефон.',
    wireless:'Не удалось подключиться. Проверьте беспроводную отладку на телефоне. Если ПК удалён из списка связанных устройств, повторите сопряжение.',
    bridge:'Телефон подключён, но видео не запустилось. Разблокируйте экран и попробуйте 720p или подключение через QR.',
    codec:'Не удалось декодировать видео. Попробуйте 1080p при 30 FPS или отключите ускорение GPU в настройках приёма.',
    stopped:'Телефон остановил показ экрана.',
    slow:'Не успеваем обработать видео. Закройте лишние приложения и подключитесь заново.',
    timeout:'Время подключения истекло. Снова включите приём.',
    lost:'Приём прерван. Закройте другие сеансы приёма, проверьте сеть и повторите подключение.'
  };
  let session=null,fromPicker=false,phase='off';
  let choice='auto',rate=60,cap=1080,checked=false;
  let android=false;
  const net=$('phoneNetwork'),qr=$('phoneQR'),fast=$('phoneFast'),gpu=$('phoneGPU');
  let method='qr',usb=false,pairing=null,castId=0,castState='pending',pairAddress='';
  const bridge=()=>android&&method==='adb',cast=()=>android&&method==='cast';
  const wired=()=>bridge()&&usb;
  const remote=$('bridgeAddress'),pairTo=$('bridgePairAddress'),pin=$('bridgePin');
  const manual=$('bridgeManual'),devices=$('bridgeDevices'),refresh=$('bridgeRefresh');
  const qrAdb=$('bridgeQr'),pairPanel=$('bridgePair');
  let qrClock;
  const wifiMode=()=>bridge()&&!usb;
  const wifiAddress=()=>manual.open?remote.value.trim():devices.value;
  let search=null,retry=0;
  const help=$('phoneHelp'),action=$('phoneAction');
  const messages={
    pending:['Проверяем ПК…','Ищем приёмник Windows и проверяем Wi-Fi Direct.'],
    noWifi:['На ПК нет доступного Wi-Fi','Для Miracast нужен адаптер с Wi-Fi Direct. С кабелем Ethernet выберите «Без APK» или «Через QR».'],
    unsupported:['Miracast не поддерживается','Windows не может принимать изображение с текущим драйвером. Используйте «Без APK» или «Через QR».'],
    setup:['Настройте приём в Windows','В параметрах проецирования добавьте компонент «Беспроводной дисплей». После установки проверьте ещё раз.'],
    unknown:['Проверьте приём в Windows','Статус Wi-Fi Direct неизвестен. Попробуйте открыть приёмник и следуйте указаниям Windows.'],
    ready:['ПК поддерживает Miracast','Понадобится телефон с Miracast. На некоторых моделях в меню трансляции доступен только Google Cast.'],
    launched:['Приёмник открыт','Выберите компьютер в меню трансляции телефона. Отключить приём можно в окне Windows.'],
    failed:['Не удалось проверить приёмник','Проверьте параметры проецирования Windows или выберите другой способ.']
  };
  async function androidRequest(key,signal){
    try{
      const r=await fetch('./video-android',{method:'POST',headers:{'X-Frame-Video':key},cache:'no-store',redirect:'error',signal});
      return await r.json();
    }catch{return {status:'failed'};}
  }
  async function androidAction(key,signal){
    return (await androidRequest(key,signal)).status;
  }
  async function projection(key){
    const id=++castId;
    castState='pending';castStatus();
    const result=await androidAction(key,AbortSignal.timeout(7000));
    if(id!==castId||!box.open||!android)return;
    castState=result==='settings'?'setup':Object.hasOwn(messages,result)?result:'failed';
    castStatus();
  }
  function castStatus(){
    text('castTitle',messages[castState][0]);text('castAdvice',messages[castState][1]);
    $('castSteps').hidden=['noWifi','unsupported'].includes(castState);
    text('castBadge',({pending:'Проверяем…',noWifi:'Нужен Wi-Fi',unsupported:'Недоступен',setup:'Настроить',ready:'Доступен',launched:'Открыт'})[castState]||'Проверить');
    $('castCheck').disabled=castState==='pending';
    if(cast()){
      text('phoneAction',castState==='noWifi'||castState==='unsupported'?'Подключить без APK':
        castState==='setup'||castState==='failed'?'Параметры Windows':'Открыть приёмник');
      action.disabled=castState==='pending';
    }
  }
  $('castCheck').onclick=()=>projection('check');
  $('castShare').onclick=()=>{if(cast()&&!session){close();api.receiver(fromPicker);}};
  function endpoint(value){
    const [host,port,...rest]=value.trim().split(':'),octets=host.split('.');
    return !rest.length&&octets.length===4&&octets.every(v=>/^(0|[1-9][0-9]{0,2})$/.test(v)&&Number(v)<=255)&&
      (host.startsWith('10.')||host.startsWith('192.168.')||octets[0]==='172'&&+octets[1]>=16&&+octets[1]<=31)&&
      host!==net.value&&/^[1-9][0-9]{3,4}$/.test(port)&&+port>=1024&&+port<=65535&&+port!==5555;
  }
  function cancelSearch(){
    clearTimeout(retry);
    search?.abort();search=null;
    refresh.disabled=false;
  }
  function searchStatus(state,title,note){
    $('bridgeDiscovery').dataset.state=state;
    text('bridgeStatus',title);text('bridgeNote',note);
    refresh.disabled=state==='looking'||state==='offline'||!!pairing;
    text('bridgeRefresh',state==='looking'?'Ищем…':'Найти снова');
  }
  async function discover(attempt=0,pairedIP=''){
    cancelSearch();
    devices.replaceChildren();devices.hidden=true;
    if(!wifiMode()||!box.open||session||pairing)return;
    const local=net.value;
    controls();
    if(!checked||!local)return searchStatus('offline',checked?'Нет домашней сети':'Проверяем сеть…','Выберите подключение к домашнему роутеру.');
    const job=search=new AbortController();controls();
    searchStatus('looking','Поиск телефона','Проверяем сопряжённые устройства в этой сети.');
    const result=await androidRequest('discover-'+local+(pairedIP?'-'+pairedIP:''),AbortSignal.any([job.signal,AbortSignal.timeout(12500)]));
    if(search!==job||local!==net.value||!box.open||session||!wifiMode())return;
    search=null;
    $('bridgeForget').hidden=!result.saved;
    const found=(Array.isArray(result.devices)?result.devices:[]).filter(s=>typeof s==='string'&&endpoint(s)&&s!==pairAddress);
    const preferred=found.filter(s=>s.split(':')[0]===pairedIP);
    const chosen=preferred.length===1?preferred[0]:!pairedIP&&found.length===1?found[0]:'';
    if(found.length&&(!pairedIP||preferred.length)){
      if(!chosen)devices.add(new Option('Выберите телефон',''));
      for(const value of found)devices.add(new Option('Android · '+value,value));
      devices.value=chosen;devices.hidden=found.length===1;
      if(chosen&&pairedIP&&remote.value.trim()===pairedIP)manual.open=false;
      searchStatus('found',found.length===1?'Телефон найден':'В сети несколько телефонов',
        found.length===1?'Адрес определён автоматически · '+chosen:'Выберите нужный телефон перед подключением.');
    }else if(result.status==='unpaired'){
      searchStatus('unpaired','Первое подключение','Свяжите телефон по QR или коду из шести цифр.');
    }else{
      const missing=result.status==='missing'||result.status==='found';
      searchStatus('missing',missing?'Телефон пока не найден':'Поиск пока недоступен',
        missing?'Если отладка включена, укажите IP телефона и нажмите «Найти порт».':result.status==='invalid'?'Проверьте IP и выбранную домашнюю сеть.':'Повторите поиск или укажите адрес вручную.');
      if(attempt<3&&(missing||result.status==='busy')&&!manual.open)
        retry=setTimeout(()=>discover(attempt+1,pairedIP),result.status==='busy'?500:6500);
    }
    controls();
  }
  refresh.onclick=()=>{manual.open=false;discover();};
  $('bridgeFindPort').onclick=()=>{
    if(!pairing&&wifiMode()&&validIP(remote.value.trim()))discover(0,remote.value.trim());
  };
  $('bridgeForget').onclick=async()=>{
    if(pairing||session)return;
    cancelSearch();$('bridgeForget').hidden=true;remote.value=pairAddress='';
    const status=await androidAction('forget',AbortSignal.timeout(3500));
    if(!box.open||!wifiMode()||pairing||session)return;
    if(status==='forgotten')discover();
    else searchStatus('missing','Не удалось забыть IP','Повторите попытку.');
  };
  devices.onchange=()=>{manual.open=false;controls();};
  manual.ontoggle=controls;
  const validIP=ip=>!ip.includes(':')&&endpoint(ip+':5353');
  function codePanel(open){
    pairPanel.open=open;
    $('bridgeCodeStart').setAttribute('aria-expanded',String(open));
    if(!open)pin.value=pairTo.value='';
  }
  $('bridgeCodeStart').onclick=()=>{codePanel(!pairPanel.open);controls();};
  function controls(){
    if(session)return;
    if(cast())return castStatus();
    const wifi=wifiMode();
    action.disabled=!checked||!!pairing||(!wired()&&!net.value)||wifi&&(!endpoint(wifiAddress())||wifiAddress()===pairAddress);
    $('bridgeLink').disabled=!!pairing||!wifi||!net.value||!endpoint(pairTo.value)||!/^[0-9]{6}$/.test(pin.value);
    $('bridgeFindPort').disabled=!!pairing||!!search||!wifi||!net.value||!validIP(remote.value.trim());
    $('bridgeQrStart').disabled=$('bridgeCodeStart').disabled=!!pairing||!wifi||!net.value;
    $('bridgeForget').disabled=!!pairing||!!search;
    remote.disabled=!!pairing;
    net.disabled=!!pairing;
  }
  function endQR(){
    clearInterval(qrClock);qrAdb.width=qrAdb.height=0;
    $('bridgeQrPanel').hidden=true;
    $('bridgeConnect').hidden=manual.hidden=$('bridgeDiscovery').hidden=false;
  }
  function clearPair(){
    cancelSearch();
    endQR();codePanel(false);
    pairing?.abort();pairing=null;pin.value=pairTo.value='';net.disabled=false;
    $('bridgeResult').hidden=true;
    text('bridgeLink','Связать');
  }
  function qrToken(n){
    const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>alphabet[x&31]).join('');
  }
  $('bridgeQrCancel').onclick=()=>{clearPair();discover();};
  $('bridgeQrStart').onclick=async()=>{
    if(pairing||session||!net.value||!wifiMode())return;
    const ip=manual.open?remote.value.trim().split(':')[0]:'';
    if(ip&&!validIP(ip)){
      searchStatus('missing','Проверьте IP','Укажите только IP телефона или закройте ручной ввод.');
      return;
    }
    clearPair();devices.replaceChildren();devices.hidden=true;
    const cancel=pairing=new AbortController();
    const id=qrToken(10),secret=qrToken(16);
    drawQR('WIFI:T:ADB;S:studio-'+id+';P:'+secret+';;',qrAdb);
    $('bridgeQrPanel').hidden=false;
    $('bridgeConnect').hidden=manual.hidden=$('bridgeDiscovery').hidden=true;
    const deadline=performance.now()+90000;
    const countdown=()=>{
      const n=Math.max(0,Math.ceil((deadline-performance.now())/1000));
      text('bridgeCountdown',n?'Осталось '+n+' с':'Проверяем…');
      if(!n)qrAdb.width=qrAdb.height=0;
    };
    countdown();qrClock=setInterval(countdown,500);controls();
    const result=await androidRequest(['pairqr',net.value,ip||'auto',id,secret].join('-'),
      AbortSignal.any([cancel.signal,AbortSignal.timeout(117000)]));
    if(pairing!==cancel)return;
    pairing=null;endQR();
    const ok=result.status==='paired'&&validIP(result.phone||'');
    if(ok){pairAddress='';manual.open=false;remote.value=result.phone+':';}
    $('bridgeResult').hidden=false;$('bridgeResult').classList.toggle('good',ok);
    text('bridgeResult',ok?'Связано по QR. Код больше не действует.':
      result.status==='expired'?'Время вышло. Если сканирование не помогло, укажите IP телефона и запросите новый QR.':
      result.status==='busy'?'Предыдущий сеанс завершается. Повторите через несколько секунд.':
      'Не удалось связать телефон. Запросите новый QR или выберите код из 6 цифр.');
    discover(0,ok?result.phone:'');
  };
  pin.oninput=pairTo.oninput=remote.oninput=controls;
  $('bridgeLink').onclick=async()=>{
    if(pairing||session||$('bridgeLink').disabled)return;
    cancelSearch();devices.replaceChildren();devices.hidden=true;
    const cancel=pairing=new AbortController(),target=pairTo.value.trim();
    searchStatus('pairing','Связываем телефон…','После сопряжения проверим адрес подключения.');
    const req=androidAction('pair-'+net.value+'-'+target+'-'+pin.value,AbortSignal.any([cancel.signal,AbortSignal.timeout(31000)]));
    pin.value='';text('bridgeLink','Связываем…');$('bridgeResult').hidden=true;controls();
    const result=await req;
    if(cancel!==pairing)return;
    pairing=null;text('bridgeLink','Связать');
    const ok=result==='paired';
    if(ok){
      pairAddress=target;codePanel(false);
      manual.open=false;remote.value=target.split(':')[0]+':';
    }
    $('bridgeResult').hidden=false;$('bridgeResult').classList.toggle('good',ok);
    text('bridgeResult',ok?'Связано. Повторно вводить код не нужно.':
      result==='invalid'?'Проверьте адрес и выбранную домашнюю сеть. Нужен телефон в той же подсети.':
      result==='busy'?'Предыдущее подключение ещё завершается. Повторите через несколько секунд.':
      'Сопряжение не удалось. Запросите новый код на телефоне и проверьте порт из окна с кодом.');
    discover(0,ok?target.split(':')[0]:'');
  };
  function methodSelect(next,wire=usb){
    if(session||!android)return;
    clearPair();method=next;usb=wire;help.open=false;
    $('bridgePair').open=manual.open=false;
    render('off');preferences();discover();
    box.querySelector('.sheet-content').scrollTop=0;
  }
  for(const b of document.querySelectorAll('[data-droid]'))b.onclick=()=>methodSelect(b.dataset.droid);
  $('bridgeWifi').onclick=()=>methodSelect('adb',false);
  $('bridgeUsb').onclick=()=>methodSelect('adb',true);
  const platform=()=>android?'Android':'iPhone';
  const prefKey=()=>android?'frameroom.android.display.1':'frameroom.iphone.display.1';
  function restore(){
    let saved={};
    try{saved=JSON.parse(localStorage.getItem(prefKey()))||{};}catch{}
    choice=['720','1080','1440','2160'].includes(saved.choice)?saved.choice:'auto';
    rate=saved.rate===30?30:60;
    fast.checked=saved.fast!==false;gpu.checked=saved.gpu!==false;
  }
  function save(){
    try{localStorage.setItem(prefKey(),JSON.stringify({choice,rate,fast:fast.checked,gpu:gpu.checked}));}catch{}
    preferences();
  }
  fast.onchange=gpu.onchange=save;
  function select(value){
    if(session)return;
    clearPair();
    android=value;
    $('phoneDroid').setAttribute('aria-pressed',String(android));
    $('phoneApple').setAttribute('aria-pressed',String(!android));
    if(android)projection('check');
    restore();render('off');options();
  }
  $('phoneApple').onclick=()=>select(false);
  $('phoneDroid').onclick=()=>select(true);
  function requested(){
    const height=Math.min(window.screen.height,window.screen.width)*devicePixelRatio;
    return choice==='auto'?Math.min(cap,height>1440?2160:height>1080?1440:1080):Number(choice);
  }
  function preferences(){
    for(const b of document.querySelectorAll('[data-air-height]')){
      b.setAttribute('aria-pressed',String(b.dataset.airHeight===choice));
      b.disabled=!checked||Number(b.dataset.airHeight)>cap;
    }
    for(const b of document.querySelectorAll('[data-air-fps]'))b.setAttribute('aria-pressed',String(Number(b.dataset.airFps)===rate));
    const height=requested();
    const hint=bridge()?'До '+({720:1280,1080:1920,1440:2560})[height]+' пикс. по длинной стороне.':android?'До 2K, с учётом возможностей телефона.':cap<1440?'Для 2K и 4K нужен декодер HEVC в браузере.':cap<2160?'Декодер HEVC поддерживает до 1440p.':'Фактическое качество выбирает iPhone.';
    text('phoneQualityHint',checked?'Запросим '+height+'p · '+rate+' FPS. '+hint:'Проверяем поддержку видео…');
    controls();
  }
  for(const b of document.querySelectorAll('[data-air-height],[data-air-fps]'))b.onclick=()=>{
    if(session)return;
    if(b.dataset.airFps)rate=Number(b.dataset.airFps);else choice=b.dataset.airHeight;
    save();
  };
  net.onchange=()=>{
    clearPair();remote.value=pairAddress='';manual.open=false;
    preferences();discover();
  };
  let requestId=0;
  async function options(){
    const id=++requestId,preferred=!android&&box.dataset.preferredNetwork,previous=preferred||net.value;
    checked=false;net.replaceChildren(new Option('Поиск…',''));preferences();
    if(wifiMode())discover();
    const supported=async(height)=>{
      try{
        const config={codec:'hev1.1.6.L153.B0',codedWidth:Math.round(height*16/9),codedHeight:height,optimizeForLatency:true};
        return (await VideoDecoder.isConfigSupported(config)).supported;
      }catch{return false;}
    };
    const adapters=fetch('./video-phone-options',{method:'POST',headers:{'X-Frame-Video':'adapters'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4200)})
      .then(r=>r.json()).catch(()=>[]);
    const [rows,qhd,uhd]=await Promise.all([adapters,supported(1440),supported(2160)]);
    if(id!==requestId||!box.open)return;
    cap=android?1440:uhd?2160:qhd?1440:1080;
    if(Number(choice)>cap)choice='auto';
    net.replaceChildren(...rows.map(x=>new Option(x.label,x.address)));
    if(rows.some(x=>x.address===previous))net.value=previous;
    else if(preferred){net.add(new Option('Сеть недоступна. Выберите другую',''));net.value='';}
    if(!net.value){
      net.add(new Option('Не найдена',''));
      if(!cast()&&!wired())text('phoneHint','Подключите компьютер к домашней сети по Wi-Fi или кабелю и заново откройте это окно.');
    }
    checked=true;preferences();
    if(bridge()&&!session){$('phoneHint').hidden=wired()||!!net.value;discover();}
  }
  function size(){
    if(session&&video.videoWidth)text('phoneSize',video.videoWidth+' × '+video.videoHeight+
      (session.fps!=null?' · '+session.fps+' FPS':'')+(session.codec?' · '+session.codec:''));
  }
  function drawQR(value,qr=$('phoneQR')){
    const code=qrcode(0,'M');
    code.addData(value);code.make();
    const count=code.getModuleCount(),scale=5;
    qr.width=qr.height=(count+8)*scale;
    const ctx=qr.getContext('2d',{alpha:false});
    ctx.fillStyle='white';ctx.fillRect(0,0,qr.width,qr.height);ctx.fillStyle='black';
    for(let y=0;y<count;y++)for(let x=0;x<count;x++){
      if(code.isDark(y,x))ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
    }
  }
  // Independent outbound track. Pausing, scaling and changing room FPS do not
  // touch the decoder or the local screen. Respect the preview's selected crop.
  function broadcast(track){
    const s=session;
    if(!s?.attached||!track)throw Error('phone closed');
    const input=track.clone(),reader=new MediaStreamTrackProcessor({track:input,maxBufferSize:1}).readable.getReader();
    const out=new MediaStreamTrackGenerator({kind:'video'}),writer=out.writable.getWriter();
    let closed=false,last=-Infinity,surface;
    s.stopCast=()=>{
      if(closed)return;
      closed=true;out.stop();input.stop();
      reader.cancel().catch(()=>{});writer.abort().catch(()=>{});
    };
    (async()=>{
      try{
        while(!closed){
          const {done,value:frame}=await reader.read();
          if(done)break;
          let copy;
          try{
            const {width,height,fps}=s.settings;
            if(frame.timestamp-last<0.8*1e6/fps)continue;
            const w=frame.displayWidth,h=frame.displayHeight;
            const factor=Math.min(1,width/Math.max(w,h),height/Math.min(w,h));
            if(factor>.999)copy=frame.clone();
            else{
              const a=Math.max(2,Math.round(w*factor/2)*2),b=Math.max(2,Math.round(h*factor/2)*2);
              if(surface?.width!==a||surface.height!==b)surface=new OffscreenCanvas(a,b);
              surface.getContext('2d',{alpha:false}).drawImage(frame,0,0,a,b);
              copy=new VideoFrame(surface,{timestamp:frame.timestamp});
            }
            last=frame.timestamp;await writer.write(copy);
          }finally{frame.close();copy?.close();}
        }
      }catch{}finally{
        if(!closed&&s===session&&out.readyState==='live')ended(s,'lost');
      }
    })();
    return out;
  }
  function render(state,note=''){
    box.dataset.receiverMethod=android?(method==='adb'?(usb?'usb':'adb'):method):'air';
    phase=box.dataset.phase=state;
    const s=session,playing=state==='play',name=s?.name||'FrameRoom',code=state==='pair'?s.code:'';
    $('phoneHero').hidden=playing||!s&&android&&method!=='qr';
    screen.hidden=!playing;
    const guide=!playing&&state!=='connected'&&state!=='paired';
    $('phoneSteps').hidden=android||!guide;
    $('androidSteps').hidden=!android||method!=='qr'||!guide;
    $('androidMethods').hidden=!android||!!s;
    $('androidBridge').hidden=!bridge()||!!s;
    $('androidCast').hidden=!cast()||!!s;
    $('bridgeWifiGuide').hidden=usb;$('bridgeUsbGuide').hidden=!usb;
    for(const b of document.querySelectorAll('[data-droid]'))b.setAttribute('aria-pressed',String(b.dataset.droid===method));
    $('bridgeWifi').setAttribute('aria-pressed',String(!usb));
    $('bridgeUsb').setAttribute('aria-pressed',String(usb));
    net.closest('label').hidden=wired();
    $('phoneLicense').hidden=cast();
    $('phoneLicense').href=bridge()?'stream/scrcpy.txt':android?'stream/LICENSE-qr.txt':'stream/receiver.txt';
    text('phoneLicense',bridge()?'scrcpy 5.2 · ADB · Лицензия':android?'QR-код · Лицензия':'Приёмник FrameRoom · Лицензии');
    help.querySelector('summary').textContent=bridge()?'Где на Xiaomi включить отладку?':'Не видно компьютера?';
    help.querySelector('p').textContent=bridge()?
      'В разделе «О телефоне» несколько раз нажмите на версию HyperOS или MIUI, пока не появится сообщение о режиме разработчика. Откройте «Расширенные настройки» → «Для разработчиков». Управление телефоном и «Отладка по USB (настройки безопасности)» для просмотра не нужны. Для звука нужен Android 11 или новее.':
      'Проверьте, что устройства в одной домашней сети, а VPN не блокирует локальные подключения. В запросе брандмауэра разрешайте '+(android?'FrameRoom':'FrameRoom-Air')+' только в доверенной частной сети. Гостевой Wi-Fi может изолировать устройства.';
    $('phonePlatforms').hidden=!!s;
    text('phoneTitle',s?'Экран '+platform():'Экран телефона');
    $('phonePreferences').hidden=!!s||cast();
    action.disabled=false;
    help.hidden=playing||cast();
    text('phoneBanner',({off:android?'По домашней сети Wi-Fi':'Повтор экрана по AirPlay',opening:'Запускаем приёмник…',ready:'Ожидаем iPhone',pair:'Введите код на iPhone',paired:'Код принят. Ожидаем видео…',qr:'Одноразовое подключение',connected:'Получаем видео…',error:'Приём выключен'})[state]||'');
    text('phoneName',state==='qr'?'Сканируйте в FrameRoom':bridge()?(wired()?'Android по USB':'Android по Wi-Fi'):s?name:platform()+' → этот ПК');
    qr.hidden=state!=='qr';
    if(qr.hidden)qr.width=qr.height=0;
    $('phoneTTL').hidden=!s||s.started||state==='opening'||state==='paired';
    $('phoneCode').hidden=!code;
    $('phoneCode').replaceChildren(...[...code].map(n=>{const b=document.createElement('b');b.textContent=n;return b;}));
    text('phoneStep','Выберите «'+name+'» и введите на iPhone код с экрана ПК.');
    $('phoneHint').hidden=!note&&bridge()&&!s&&(wired()||!!net.value||!checked);
    text('phoneHint',note||(playing?'Сейчас экран видите только вы. Перед показом друзьям включите «Не беспокоить» на телефоне.':
      cast()?'Качеством и задержкой управляют телефон и Windows. Для игр лучше использовать USB.':
      bridge()?(s?(s.started?'Получаем первый кадр…':wired()?'Разблокируйте телефон и разрешите отладку по USB. На подтверждение есть 45 секунд.':'Оставьте телефон разблокированным.'):'Выберите домашнюю сеть или подключите кабель USB.'):
      state==='qr'?'Не пересылайте QR-код. Он подходит только для одного подключения.':
      android?'Для связи по Wi-Fi не требуется режим разработчика или USB.':
      state==='ready'?'Код появится здесь, когда вы выберете «'+name+'» на iPhone.':
      code?'Код действует для одного подключения. Не сообщайте его другим.':s?
      'Чтобы остановить приём, закройте это окно.':'Включайте приём в доверенной домашней сети. Ничего устанавливать на iPhone не нужно.'));
    text('phoneCancel',s?'Отключить':'Закрыть');
    $('phoneAction').hidden=!!s&&!playing;
    text('phoneAction',playing?(fromPicker?'К предпросмотру':'Показать друзьям'):bridge()?'Подключить':'Включить приём');
    controls();
  }
  function cleanup(s){
    if(!s||s!==session)return;
    session=null;s.stopCast?.();clearTimeout(s.timer);clearInterval(s.clock);s.worker?.terminate();
    qr.width=qr.height=0;
    s.track?.stop();s.writer?.abort().catch(()=>{});s.out?.stream.getTracks().forEach(t=>t.stop());
    s.input?.port.postMessage('close');s.ctx?.close().catch(()=>{});
    video.srcObject=null;
    if(document.fullscreenElement===screen)document.exitFullscreen().catch(()=>{});
    $('phoneCode').replaceChildren();
  }
  function ended(s,reason){
    if(s!==session)return;
    const attached=s.attached;
    cleanup(s);
    if(attached)s.track.dispatchEvent(new Event('ended'));
    else {
      if(s.choosing)$('who').close();
      render(reason==='stopped'?'off':'error',reasons[reason]||reasons.lost);
      if(wifiMode())discover();
    }
  }
  function listen(s,value){
    if(!s?.monitor)return;
    s.listening=value;s.monitor.gain.value=value?1:0;
    const b=$('phoneListen');
    b.querySelector('use').setAttribute('href',value?'#luVolume2':'#luVolumeX');
    b.title=value?'Выключить звук на ПК':'Включить звук на ПК';
    b.setAttribute('aria-pressed',String(value));
    $('phoneSpeaker').checked=value;
  }
  async function enable(){
    if(session||action.disabled)return;
    if(cast()){
      if(castState==='noWifi'||castState==='unsupported')return methodSelect('adb',false);
      return projection(castState==='setup'||castState==='failed'?'settings':'launch');
    }
    if(!checked||(!net.value&&!wired()))return;
    const address=wifiMode()?wifiAddress():'';
    if(wifiMode()&&(!endpoint(address)||address===pairAddress))return;
    clearPair();
    if(!window.VideoDecoder||!window.MediaStreamTrackGenerator||!window.AudioWorkletNode)return render('error',reasons.codec);
    const s=session={name:'',attached:false,started:false,playing:false,height:requested(),rate};
    $('phoneNumbers').hidden=true;$('phoneInfo').setAttribute('aria-expanded','false');
    text('phoneSize','');text('phoneRequest',s.height+'p · '+rate+' FPS');
    text('phoneTraffic','—');text('phoneAudio','Ожидаем');
    $('phoneListen').disabled=$('phoneSpeaker').disabled=false;
    render('opening');
    try{
      s.ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
      await Promise.all([s.ctx.resume(),s.ctx.audioWorklet.addModule('stream/pcm.js')]);
      if(session!==s)return;
      s.input=new AudioWorkletNode(s.ctx,'frameroom-input',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{fast:fast.checked}});
      s.out=s.ctx.createMediaStreamDestination();
      s.monitor=s.ctx.createGain();
      s.input.connect(s.out);
      s.input.connect(s.monitor);s.monitor.connect(s.ctx.destination);
      listen(s,true);
      s.track=new MediaStreamTrackGenerator({kind:'video'});
      s.writer=s.track.writable.getWriter();
      s.stream=new MediaStream([s.track,...s.out.stream.getAudioTracks()]);
      video.srcObject=new MediaStream([s.track]);
      video.play().catch(()=>{});
      const worker=s.worker=new Worker('stream/airplay.js');
      worker.onerror=()=>ended(s,'lost');
      const wait=bridge()?90000:180000;
      s.timer=setTimeout(()=>ended(s,'timeout'),wait);
      const deadline=performance.now()+wait;
      function remaining(){
        const seconds=Math.max(0,Math.ceil((deadline-performance.now())/1000));
        text('phoneTTL','На подключение '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'));
      }
      remaining();s.clock=setInterval(remaining,1000);
      worker.onmessage=async({data:{type,data}})=>{
        if(s!==session){if(type==='frame')data.close();return;}
        try{
          if(type==='end')return ended(s,data);
          if(type==='device'){
            text('phoneBanner','Телефон подключён');text('phoneHint','Запускаем передачу экрана…');
          }else if(type==='qr'&&android){
            drawQR(data);render('qr');
          }else if(type==='ready'){
            s.name='FrameRoom '+(s.label?s.label+' ':'')+data;
            if(!s.started&&!s.code)render('ready');
          }else if(type==='code'&&!s.started&&!s.paired){
            if(data===''){
              s.paired=true;s.code='';clearInterval(s.clock);clearTimeout(s.timer);
              s.timer=setTimeout(()=>ended(s,'noVideo'),20000);render('paired');
            }else if(/^[0-9]{4}$/.test(data)){
              s.code=data;render('pair');
            }else return ended(s,'pairing');
          }else if(type==='connected'){
            s.started=true;s.code='';clearInterval(s.clock);clearTimeout(s.timer);
            s.timer=setTimeout(()=>ended(s,'codec'),15000);render('connected');
          }else if(type==='silent'){
            s.out.stream.getAudioTracks().forEach(t=>t.stop());
            $('phoneListen').disabled=$('phoneSpeaker').disabled=true;listen(s,false);
            text('phoneAudio','Отключён');api.refresh();
          }else if(type==='stats'){
            s.fps=data.fps;size();text('phoneTraffic',data.mbps.toFixed(1).replace('.',',')+' Мбит/с');
            if(s.attached)api.refresh();
          }else if(type==='pcm'&&s.started){
            if(!s.audio){s.audio=true;text('phoneAudio','Стерео · 48 кГц');}
            s.input.port.postMessage(data,[data.buffer]);
          }else if(type==='codec'){s.codec=data;size();
          }else if(type==='frame'){
            try {
              await s.writer.write(data);
              if(s!==session)return;
              worker.postMessage('ready');
              if(!s.playing){
                clearTimeout(s.timer);s.playing=true;render('play');
              }
            }finally{data.close();}
          }
        }catch{ended(s,'lost');}
      };
      const start=bridge()?['scrcpy',wired()?'local':net.value,s.height,rate,wired()?box.dataset.usbChoice||'usb':address].join('-'):
        (android?'android-':'air-')+net.value+'-'+s.height+'-'+rate;
      s.label=!android&&box.dataset.airLabel||'';
      const extra=s.label?'-'+btoa(String.fromCharCode(...new TextEncoder().encode(s.label))):'';
      worker.postMessage({start:start+extra,fast:fast.checked,gpu:gpu.checked});
    }catch{ended(s,'lost');}
  }
  function open(picker){
    if(session||box.open||!api.allowed(picker))return false;
    delete box.dataset.usbChoice;delete box.dataset.preferredNetwork;delete box.dataset.airLabel;
    fromPicker=picker;
    $('phoneHelp').open=false;
    box.showModal();select(android);return true;
  }
  function close(){
    clearPair();
    if(!session?.attached)cleanup(session);
    box.close();
  }
  function fullscreen(){
    if(document.fullscreenElement===screen)document.exitFullscreen().catch(()=>{});
    else screen.requestFullscreen().catch(()=>{});
  }
  video.addEventListener('resize',size);
  $('showPhone').onclick=()=>open(false);
  $('usePhone').onclick=()=>open(true);
  $('phoneFull').onclick=video.ondblclick=fullscreen;
  $('phoneInfo').onclick=()=>{
    const n=$('phoneNumbers');n.hidden=!n.hidden;
    $('phoneInfo').setAttribute('aria-expanded',String(!n.hidden));
  };
  box.addEventListener('keydown',e=>{
    if(e.code==='F11'&&phase==='play'&&!e.repeat&&box.matches(':modal')){
      e.preventDefault();fullscreen();
    }
  });
  $('phoneListen').onclick=()=>listen(session,!session?.listening);
  $('phoneSpeaker').onchange=e=>listen(session,e.target.checked);
  $('phoneClose').onclick=$('phoneCancel').onclick=close;
  box.oncancel=e=>{e.preventDefault();close();};
  box.addEventListener('close',()=>{
    if(box.open)return;
    clearPair();castId++;pairAddress=remote.value='';manual.open=$('bridgePair').open=false;
    devices.replaceChildren();text('bridgeNote','');
    if(!session?.attached)cleanup(session);
  });
  $('phoneAction').onclick=()=>{
    if(!session)return enable();
    if(phase!=='play')return;
    const s=session;
    s.choosing=true;
    if(api.share(fromPicker)===false&&session===s&&!s.attached){
      s.choosing=false;
      text('phoneHint','Чтобы начать показ, откройте профиль с друзьями или войдите в разговор. Пока экран видите только вы.');
    }
  };
  return {
    platform,fps:()=>session?.fps,
    openPicker:()=>open(true),
    approved:()=>!!session?.choosing&&session.playing&&!session.attached&&box.open,
    listening:()=>!!session?.listening,
    monitor:on=>{if(session?.attached&&!$('phoneSpeaker').disabled)listen(session,on);},
    ready:()=>!!session?.playing&&!session.attached&&box.open,
    active:()=>!!session,
    has:t=>!!t&&session?.track===t,
    take(settings){
      const s=session;
      if(!s?.playing||s.attached||!box.open)throw Error('closed');
      s.attached=true;
      if(document.fullscreenElement===screen)document.exitFullscreen().catch(()=>{});
      video.srcObject=null;
      box.close();
      s.settings=settings;
      return s.stream;
    },
    broadcast,
    tune:settings=>{if(session)session.settings=settings;},
    release:t=>{if(t&&session?.track===t)cleanup(session);},
    close:()=>{cleanup(session);box.close();}
  };
};
