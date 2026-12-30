/* FrameRoom • показ экрана в комнатах.
   User gesture -> local or browser picker -> preview -> explicit publish/replace.
   No microphone, camera, account access or persistent stream links. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const put = (el,text) => { if(el.textContent !== String(text)) el.textContent=String(text); };
  const say = (id,text) => put($(id),text);
  const show = (id,on) => { $(id).hidden = !on; };
  const icon = (id,name) => $(id).setAttribute('href','#'+name);
  const desktop=location.origin==='http://127.0.0.1:57861'&&!!window.chrome?.webview;
  if(desktop){
    document.body.classList.add('desktop-preview');
    show('desktopTray',true);
    show('webviewNotices',true);
    $('desktopTray').onclick=()=>window.chrome.webview.postMessage('frameroom:tray');
    say('profileStorage','Профиль хранится на этом ПК. После создания обменяйтесь кодами с друзьями. При прямом соединении собеседнику может быть виден ваш IP-адрес.');
    say('profileLocation','Профиль, друзья и комнаты хранятся на этом ПК. Обновления настольного приложения их сохраняют.');
    for(const el of document.querySelectorAll('[data-start="browser"]')){
      delete el.dataset.start;el.dataset.go='qualityBtn';
      el.innerHTML='<svg class="icon" aria-hidden="true" width="19" height="19"><use href="#luSettings2"/></svg><span>Качество</span>';
    }
    // WebView2 cannot capture a tab from an external browser.
    for(const el of document.querySelectorAll('[data-kind="browser"],[data-swap="browser"],[data-browser-audio="tab"],[data-mix="tab"]'))el.hidden=true;
    document.querySelector('#mixWindows .mix-help').textContent='Слышны все окна выбранного приложения, включая вкладки со звонками.';
    document.querySelector('#mixExcept .mix-help').textContent='Исключения сохраняются на этом ПК. Если звонок идёт в браузере, исключите весь браузер.';
  }
  const notice=text=>{
    say('alert',text);show('alert',!!text);
    if(text&&projection)projection.tell(text);
    else if(text&&(!$('shareSheet').open||$('qualityBox').open))social?.flash(text);
  };
  const stopTracks = s => s?.getTracks().forEach(t=>{FrameSources.info(t)?.close();t.stop();});
  const disconnect = sdk => { if(sdk) sdk.disconnect().catch(()=>{}); };
  const newID = n => Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
  const fmt = (w,h) => w && h ? w+'×'+h : '—';
  const num = x => x.toFixed(1).replace('.',',');
  const ping = r => !Number.isFinite(r) ? '—' : r<.001 ? '<1 мс' : Math.round(1000*r)+' мс';
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  async function limit(p,ms) {
    let t;
    try { return await Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(new Error('timeout')),ms);})]); }
    finally { clearTimeout(t); }
  }
  const kinds = {
    phone:['Телефон','Экран телефона','iPhone или Android по Wi-Fi.','Подключить телефон','Только с телефона','В кадр могут попасть уведомления телефона.'],
    monitor:['Экран','Весь экран','Выберите один из подключённых мониторов.','Выбрать экран','Перед показом экрана','На экране будут видны уведомления. Проверьте звук и исключения в микшере.'],
    window:['Окно','Окно приложения','Покажите игру или программу.','Выбрать окно','Только одно приложение','Выберите окно с видео. Для повтора экрана используйте вкладку «Телефон».'],
    browser:['Вкладка','Вкладка браузера','Для фильма или сайта со звуком вкладки.','Выбрать вкладку','Для совместного просмотра','Отметьте звук вкладки в окне выбора. Друг будет слышать фильм без системных звуков и разговора в Discord.']
  };
  let mode='monitor', source=null, pending=null, outgoing=null, node=null, invite='';
  let stage='idle', picking=false, replacing=false, editing=false, epoch=0, pictureOK=false;
  let audio=null, muted=false, hiddenPreview=false, mini=null, connecting=false, copied=false;
  let copyTimer, statsTimer, meterTimer, liveSince=0, viewerSeq=0, statSeq=0;
  let social=null,mixer=null,mixGuard=false,guardTimer;
  let projection=null,shareRequest=0,shareReview=false;
  const peers=new Map();
  const prior=new Map();
  const active=()=>stage==='live'||stage==='paused';
  let restoringPause=false;
  const held=()=>restoringPause||active() && (stage==='paused'||picking||!!pending||replacing||mixGuard||privacyGuard);
  const busy=()=>picking||replacing||stage==='starting'||editing||!!browserChange;
  const current=()=>pending||source;
  const vt=s=>s?.getVideoTracks()[0];
  const at=s=>s?.getAudioTracks().find(t=>t.readyState==='live');
  let phone=null;
  const kind=s=>phone?.has(vt(s))?'phone':FrameSources.kind(vt(s));
  const embedded=s=>kind(s)==='browser'||kind(s)==='phone'||!!window.FrameAndroid&&kind(s)==='monitor';
  if(window.FrameAndroid){
    for(const [name,value] of [['height',480],['fps',15]]){
      const field=document.createElement('input');field.type='radio';field.hidden=true;
      field.name=name;field.value=String(value);
      document.querySelector('input[name="'+name+'"]').parentElement.after(field);
    }
  }
  let gallery,opening,privacyGuard=false,privacyTimer,miniConfirm=false;
  const chosen=name=>Number(document.querySelector('input[name="'+name+'"]:checked').value);
  const check=(key,val)=>{const el=document.querySelector('input[name="'+key+'"][value="'+val+'"]');if(el)el.checked=true;};
  const prefsKey='show-friend.settings.v2';
  const codecPicker=$('videoCodec');
  const videoModes={balanced:'Игры',economy:'Экономный',cinema:'Видео',games:'Игры',movies:'Фильмы',manual:'Вручную'};
  // While the host edits a live show, stats, new admissions, source swaps
  // and adaptation must continue using the last applied settings.
  let liveSettings=null,applying=false,qualityError='';
  const selectedMode=()=>document.querySelector('input[name="videoMode"]:checked').value;
  const videoMode=()=>liveSettings?.videoMode??selectedMode();
  // Screens in a call go directly to participants. A previous cinema
  // distribution preference must never turn a caller into a relay.
  const distribute=()=>!window.frameRoomAndroid&&!social?.inCall?.()&&FrameRelaySettings.casting();
  const canFixGame=()=>!window.frameRoomAndroid&&(shareReview||$('target').value!=='link')&&!distribute()&&FrameRelay.supported()&&!!window.FrameRelayRtp?.supported();
  const fixedGame=(q=settings())=>q.videoMode==='games'&&q.fixedGame&&(node?node.directOnly:canFixGame());
  const adaptiveDirect=(q=settings())=>!!FrameQuality.presets[q.videoMode]&&(node?node.directOnly:canFixGame());
  let offerGames=false;
  function syncCodec(){
    if($('adaptive').checked||!$('steadyRate').checked)codecPicker.value='auto';
  }
  let previousQuality=null;
  function priorityMode(on,override){
    if(on){
      previousQuality??={fps:chosen('fps'),auto:$('adaptive').checked,steady:$('steadyRate').checked};
      check('fps',60);$('adaptive').checked=false;$('steadyRate').checked=true;
    }else if(previousQuality){
      if(override!=='fps')check('fps',previousQuality.fps);
      if(override!=='adaptive')$('adaptive').checked=previousQuality.auto;
      if(override!=='steadyRate')$('steadyRate').checked=previousQuality.steady;
      previousQuality=null;
    }
    $('priority60').checked=on;
    syncCodec();
  }
  try {
    const p=JSON.parse(localStorage.getItem(prefsKey)||'{}');
    // A 2.0 host may have chosen a specific codec, bitrate or lower capture
    // resolution. Keep that configuration intact until they choose a preset.
    if(Object.hasOwn(videoModes,p.videoMode))check('videoMode',p.videoMode);
    else if([720,1080,1440].includes(p.height)){
      check('videoMode','manual');
      offerGames=true;
    }
    if([720,1080,1440].includes(p.height)) check('height',p.height);
    if([30,60].includes(p.fps)) check('fps',p.fps);
    if(typeof p.auto==='boolean') $('adaptive').checked=p.auto;
    $('fixedGame').checked=p.fixedGame===true;
    if(typeof p.steady==='boolean') $('steadyRate').checked=p.steady;
    if([...codecPicker.options].some(o=>o.value===p.videoCodec))codecPicker.value=p.videoCodec;
    syncCodec();
    if([...$('videoRate').options].some(o=>o.value===p.videoRate))$('videoRate').value=p.videoRate;
    if(typeof p.fast==='boolean') $('fast').checked=p.fast;
    if([...$('videoBudget').options].some(o=>o.value===p.videoBudget))$('videoBudget').value=p.videoBudget;
    if(p.mode!=='phone'&&Object.hasOwn(kinds,p.mode)) mode=p.mode;
    if(p.priority60===true&&FrameRelay.supported()){
      const prev=p.previousQuality;
      if([30,60].includes(prev?.fps)&&typeof prev.auto==='boolean'&&typeof prev.steady==='boolean')
        previousQuality={fps:prev.fps,auto:prev.auto,steady:prev.steady};
      priorityMode(true);
    }
  } catch {}
  if(desktop&&mode==='browser')mode='window';
  const profileRate=(height,fps)=>({480:[2700,4300],720:[2700,4300],1080:[6800,14000],1440:[14000,22000]})[height][fps===60?1:0];
  function readQuality(){
    return {height:chosen('height'),fps:chosen('fps'),fast:$('fast').checked,
      videoMode:selectedMode(),fixedGame:$('fixedGame').checked,auto:$('adaptive').checked,videoBudget:$('videoBudget').value,
      videoRate:$('videoRate').value,steady:$('steadyRate').checked,priority60:$('priority60').checked,previousQuality,videoCodec:codecPicker.value};
  }
  const settings=()=>liveSettings??readQuality();
  function restoreQuality(q){
    for(const key of ['videoMode','height','fps'])check(key,q[key]);
    for(const key of ['fast','fixedGame','priority60'])$(key).checked=q[key];
    for(const key of ['videoBudget','videoRate','videoCodec'])$(key).value=q[key];
    $('adaptive').checked=q.auto;$('steadyRate').checked=q.steady;previousQuality=q.previousQuality;
  }
  function prefs(q=settings()) {
    const mode=q.videoMode,preset=FrameQuality.presets[mode];
    if(preset){
      // Keep the UI choice separate from the WebRTC motion/detail policy
      // and from the user's manual settings. Admission still enforces the cap.
      const direct=adaptiveDirect(q),choice=q.videoBudget;
      const limit=choice==='auto'||choice==='off'?Infinity:Number(choice);
      const selected=direct?FrameQuality.choose(mode,limit)??preset:preset;
      return {...selected,mode:preset.mode,fast:true,priority60:selected.fps===60,videoCodec:'auto',
        ...(direct?{adaptiveQuality:true}:{})};
    }
    if(mode!=='manual'){
      const fps=mode==='games'?60:30;
      return {mode,height:1440,width:2560,fps,kbits:profileRate(1440,fps),fast:true,priority60:mode==='games',videoCodec:'auto'};
    }
    const {height,fps,fast,priority60,videoCodec}=q;
    const manual=!!window.FrameAndroid||distribute()||!q.auto;
    const kbits=manual&&Number(q.videoRate)||profileRate(height,fps);
    return {mode,height,width:Math.round(height*16/9),fps,kbits,fast,priority60,videoCodec};
  }
  function save() {
    // Presets never overwrite the separate manual profile or host upload cap.
    try {localStorage.setItem(prefsKey,JSON.stringify({...settings(),mode}));} catch {}
  }
  // Keep capture at the selected preset. Encoder-only levels such as 540p
  // and 900p are not Windows capture presets and may change mid-broadcast.
  const captureProfile=(q=settings())=>FrameQuality.presets[q.videoMode]??prefs(q);
  function bounds(q=settings()) {
    const {width,height,fps}=captureProfile(q);
    return {width:{ideal:width,max:width},height:{ideal:height,max:height},frameRate:{ideal:fps,max:fps}};
  }
  // Exercise the same source and sink as a room without opening a capture
  // permission, looking at the desktop, or creating any network connection.
  if(desktop){
    const box=$('codecCheck'),button=$('testCodec'),dialog=$('qualityBox');
    const idleText=$('testResult').textContent;
    let testing=false;
    function resetTest(){
      if(testing)return;
      delete box.dataset.result;say('testResult',idleText);
    }
    $('options').addEventListener('change',resetTest);
    button.onclick=async()=>{
      if(testing||!dialog.open||box.hidden||source||node||social.viewing())return;
      const {height,width}=captureProfile(),{priority60,videoCodec,mode}=prefs();
      const kbits=mode==='manual'&&Number($('videoRate').value)||profileRate(height,60);
      const profile={width,height,kbits,fps:60,priority60,constant:true,videoCodec};
      testing=true;button.disabled=true;
      const controls=[...$('options').querySelectorAll('input,select')].filter(el=>!el.disabled);
      for(const el of controls)el.disabled=true;
      let output=0,error=false,enc,dec,track,writer,closed=false;
      const cancel=()=>{closed=true;};
      dialog.addEventListener('close',cancel);
      const active=()=>!closed&&dialog.open&&!box.hidden&&!source&&!node&&!social.viewing()&&!document.hidden;
      const fail=()=>{error=true;};
      try{
        delete box.dataset.result;
        say('testResult','Запускаем локальный тест · '+height+'p, 60 FPS…');
        const art=new Image();art.src='stream/assets/race.webp';await art.decode();
        if(!active())return;
        const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d',{alpha:false});
        track=new MediaStreamTrackGenerator({kind:'video'});
        writer=track.writable.getWriter();
        dec=new FrameRelayCodec.Sink({priority60,error:fail,needKey:()=>enc?.keyframe(),incompatible:()=>enc?.useCompatible('decoder')});
        enc=new FrameRelayCodec.Source({profile,error:fail,output:(bytes,meta)=>{
          output++;dec.push(bytes,meta);
        }});
        enc.start(track);
        const start=performance.now(),period=1000/60;
        let n=0,base=null;
        while(active()&&!error){
          const now=performance.now(),elapsed=now-start;
          if(elapsed>=4000)break;
          if(!base&&elapsed>=1000){
            base={at:now,encoded:output,decoded:dec.decoded};
            say('testResult','Измеряем скорость кодирования и декодирования…');
          }
          const due=start+n*period;
          if(due-now>1){await delay(due-now);continue;}
          n=Math.max(n,Math.floor(elapsed/period));
          ctx.drawImage(art,-width*.1*(1+Math.sin(n/30)),-height*.1,width*1.2,height*1.2);
          ctx.fillStyle='#bdfa6b';ctx.fillRect((n*17)%width,height*.65,64,64);
          const frame=new VideoFrame(canvas,{timestamp:Math.round(n++*1000000/60)});
          try{await writer.write(frame);}finally{frame.close();}
        }
        if(!active())return;
        if(error||!base||dec.decoded===base.decoded)throw Error('codec');
        const seconds=(performance.now()-base.at)/1000;
        const rate=count=>Math.round(count/seconds);
        const actual=FrameRelayCodec.label(enc.codec);
        const switched=videoCodec!=='auto'&&FrameRelayCodec.family(enc.codec)!==videoCodec;
        box.dataset.result=switched?'fallback':'done';
        const msg=switched?(enc.fallbackReason==='decoder'?'Декодер недоступен. ':'Кодировщик недоступен. ')+'Переход на ':'';
        say('testResult',msg+actual+' · '+height+'p · кодирование '+rate(output-base.encoded)+
          ' FPS · декодирование '+rate(dec.decoded-base.decoded)+' FPS. Без сети.');
      }catch{
        if(active())say('testResult','Тест не завершён. Попробуйте меньшее разрешение или обычный режим.');
      }finally{
        enc?.stop();dec?.close();writer?.abort().catch(()=>{});track?.stop();
        dialog.removeEventListener('close',cancel);
        for(const el of controls)el.disabled=false;
        button.disabled=false;testing=false;
        if(!active())resetTest();
      }
    };
  }
  function encoding() {
    return {video:profile(0),audio:{maxBitrate:160000}};
  }
  // Keep one outbound stereo track, even when changing from a silent window to a tab with audio.
  function createAudio() {
    if(audio) {audio.ctx.resume().catch(()=>{});return;}
    const ctx=new AudioContext({latencyHint:'interactive',sampleRate:48000});
    const gain=ctx.createGain(), meter=ctx.createAnalyser(), dst=ctx.createMediaStreamDestination();
    meter.fftSize=1024;gain.connect(meter);meter.connect(dst);
    audio={ctx,gain,meter,dst,track:at(dst.stream),input:null,bins:new Float32Array(meter.fftSize)};
    ctx.resume().catch(()=>{});
    meterTimer=setInterval(()=>{
      if(!audio || !source) return;
      let peak=0;
      if(soundEnabled() && !held()) {
        audio.meter.getFloatTimeDomainData(audio.bins);
        for(const val of audio.bins) peak=Math.max(peak,Math.abs(val));
      }
      $('meter').value=Math.min(100,Math.sqrt(peak)*110);
    },100);
  }
  function routeAudio(s) {
    if(!audio) return;
    audio.input?.disconnect();audio.input=null;
    const track=embedded(s)&&!mixer.enabled()?at(s):null;
    if(track) {
      audio.input=audio.ctx.createMediaStreamSource(new MediaStream([track]));
      audio.input.connect(audio.gain);
    }
    applyGate();
  }
  function hasSound(s){
    if(s&&s===pending)return !!(mixer.previewLabel(vt(s))||embedded(s)&&at(s));
    return mixer.enabled()||!!(embedded(s)&&at(s));
  }
  // Outside the desktop shell an entire browser process may include the
  // call itself. Silence process capture for the duration of the call.
  let externalVoice=false;
  const unsafeMix=()=>externalVoice&&mixer.enabled();
  function soundEnabled() {
    return !unsafeMix()&&hasSound(source)&&(!mixer.enabled()||mixer.audible())&&!muted&&+$('gain').value>0;
  }
  function applyGate() {
    const pass=!held();
    if(!pass&&node?.distributed)node.gate(false);
    if(vt(outgoing) && vt(outgoing).enabled!==pass) vt(outgoing).enabled=pass;
    if(pass&&node?.distributed)node.gate(true);
    if(audio) {
      const on=pass && soundEnabled();
      window.FrameAndroid?.gateScreen?.(vt(source),active()&&on);
      mixer.gate(on);
      audio.track.enabled=on;
      audio.gain.gain.value=on?Number($('gain').value)/100:0;
    }
  }
  function destroyAudio() {
    clearInterval(meterTimer);
    if(!audio) return;
    audio.input?.disconnect();audio.gain.disconnect();audio.meter.disconnect();
    audio.track.stop();audio.ctx.close().catch(()=>{});audio=null;
  }
  function elapsed() {
    const n=Math.max(0,Math.floor((Date.now()-liveSince)/1000));
    return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');
  }
  function updateSource() {
    const s=current(), t=vt(display(s)), has=hasSound(s);
    const type=kinds[kind(s)]||kinds[mode];
    if(t) {
      const {width,height}=t.getSettings();
      icon('sourceIcon',kind(s)||mode);
      const mobile=kind(s)==='phone';
      say('size',(areas.has(s)?'Область':mobile?phone.platform():type[0])+' '+fmt($('video').videoWidth||width,$('video').videoHeight||height)+
        (mobile&&phone.fps()!=null?' · '+phone.fps()+' FPS':''));
    }
    const on=has && !unsafeMix() && (!mixer.enabled()||mixer.audible()) && !muted && +$('gain').value>0;
    $('sound').disabled=!has||unsafeMix()||busy()||!!pending;
    $('sound').setAttribute('aria-pressed',String(on));
    icon('soundIcon',on?'volume':'mute');
    const missing=!!s&&!has;
    say('soundText',unsafeMix()?'Звук программ отключён на время звонка':!has?'Без звука':on?'Звук включён':'Звук выключен');
    $('sound').title=!has?'Выберите звук в микшере':on?'Выключить звук для зрителей (M)':'Включить звук для зрителей (M)';
    show('meter',has&&!pending);show('gainLabel',has&&!pending);
    show('soundHint',missing||!!pending);
    say('soundHint',pending?(mixer.previewLabel(vt(pending))||'Проверка источника'):kind(s)==='phone'?'Звук отключён на телефоне':'Выберите источник в микшере');
    say('level',$('gain').value+'%');
    $('gain').style.setProperty('--fraction',Math.min(100,Number($('gain').value)*100/Number($('gain').max))+'%');
    if(active()&&!pending) say('previewTag',elapsed());
    icon('liveSpeaker',on?'volume':'mute');
    $('liveSound').disabled=$('sound').disabled;
    $('liveSound').title=$('sound').title;
    if(active())say('castDetail',$('size').textContent+'  ·  '+$('soundText').textContent);
    updateMini();
  }
  let browserChange=null;
  async function chooseBrowserSound(choice){
    const stream=current(),track=vt(stream),review=!!pending;
    const info=mixer.browserChoice(track,review);
    if(!info||busy()||(!review&&stage!=='ready')||(choice===info.state&&choice!=='tab'))return;
    const id=epoch;
    browserChange=track;notice('');render();
    try{
      await mixer.selectBrowser(track,review,choice);
      if(id===epoch&&current()===stream&&!review)routeAudio(stream);
    }catch(error){
      if(current()===stream&&id===epoch&&!['AbortError','NotAllowedError'].includes(error.name)){
        notice(choice==='tab'?'Выберите вкладку с видео и включите передачу её звука.':
          'Не удалось подключить браузер. Выберите программу в микшере.');
      }
    }finally{
      if(browserChange===track){browserChange=null;render();}
    }
  }
  for(const button of document.querySelectorAll('[data-browser-audio]'))
    button.onclick=()=>chooseBrowserSound(button.dataset.browserAudio);
  function browserControls(cur,review){
    const info=(stage==='ready'||review)&&mixer.browserChoice(vt(cur),review);
    show('browserSound',!!info);
    if(!info)return;
    const {name,state}=info;
    show('mixSetup',false);
    show('browserMixer',!review);
    $('browserMixer').disabled=busy();
    say('browserTitle','Звук · '+name);
    say('browserStatus',browserChange?'Подключаем…':state==='off'?'Выберите звук':
      review?'После подтверждения':state==='tab'?'Только вкладка':'Весь браузер');
    say('browserNote',desktop?'Звук браузера включает все вкладки и голосовые звонки. Для разговора в браузере выберите «Без звука».':
      state==='tab'?'Передаётся звук выбранной вкладки. Другие вкладки в эфир не попадут.':
      'В режиме «Все вкладки» слышны и звонки в браузере. Если Discord открыт в браузере, выберите «Одна вкладка».');
    for(const b of document.querySelectorAll('[data-browser-audio]')){
      b.disabled=busy();b.setAttribute('aria-pressed',String(state===b.dataset.browserAudio));
    }
  }
  function layoutCapture(){
    const live=active(),review=!!pending,cur=current(),inStage=live&&!review;
    const target=$(inStage?'liveSlot':'previewSlot'),player=$('preview');
    if(player.parentNode!==target)target.appendChild(player);
    const mix=$('sound').parentNode,mount=$(inStage?'soundSlot':'audioslot');
    if(mix.parentNode!==mount)mount.appendChild(mix);
    if(inStage)$('shareSheet').close();
    else if(review&&!projection&&!$('shareSheet').open)$('shareSheet').showModal();
    const {height,fps,mode:profileMode}=prefs(),site=mode==='browser';
    $('quickFixed').hidden=!canFixGame();
    $('quickQuality').value=profileMode==='manual'?height+'-'+fps:fixedGame()?'games-fixed':videoMode();
    $('quickQuality').disabled=busy()||review||!!node;
    show('tryGames',offerGames&&!node&&!review&&profileMode==='manual');
    $('tryGames').disabled=busy();
    $('screenAudio').disabled=$('autoWindow').disabled=$('sourceAudio').disabled=busy();
    $('mixLive').disabled=$('mixSetup').disabled=$('mixEdit').disabled=busy()||review;
    const inCall=social?.inCall?.();
    show('dest',!inCall);
    $('dest').disabled=busy()||review||!!inCall;
    $('cancelX').disabled=$('end').disabled=review&&replacing;
    $('liveSwap').disabled=$('replaceBtn').disabled=busy()||review;
    $('liveSound').disabled=$('sound').disabled;
    $('liveSound').title=$('sound').title;
    $('mixLive').title=mixer.label()||'Выбрать звук приложений или вкладки';
    $('secondary').title=$('secondaryText').textContent+' (P)';
    show('replaceBtn',!!cur&&!review&&$('cancelQuality').hidden);
    show('sourceAudioLabel',site&&!cur&&!mixer.enabled());
    const autoAvailable=mode==='window'&&!cur&&!mixer.enabled();
    show('autoWindowLabel',autoAvailable);
    const auto=autoAvailable&&$('autoWindow').checked;
    const screen=mode==='monitor'&&!cur&&!mixer.enabled();
    show('screenAudioLabel',screen);
    const screenOn=screen&&$('screenAudio').checked;
    const mobile=kind(cur)==='phone';
    show('mixSetup',!live&&!mobile);
    show('mixEdit',!mobile);show('mixLive',!mobile);
    show('phoneSpeakerRow',mobile);
    $('qualityCaptureBorder').closest('label').hidden=mobile;
    show('usePhone',hasHost&&!cur&&!live);
    $('usePhone').disabled=busy();
    const withTab=!cur?site&&$('sourceAudio').checked:kind(cur)==='browser'&&at(cur);
    const label=mixer.label()||(mixer.suggestion()?'Без звука · '+mixer.suggestion()+' · выберите звук выше':withTab?'Звук этой вкладки':auto?'Авто · приложение выбранного окна':
      screenOn?mixer.screenLabel():'Без звука · выбрать приложения или вкладку');
    say('mixSummary',label);
    $('mixSetup').classList.toggle('assigned',Boolean(withTab||auto||screenOn||mixer.enabled()));
    show('webForm',site&&!cur);
    show('audioslot',!!cur&&!live||review);
    show('castPill',inStage);
    show('swapSource',!review);
    show('captureHint',!inStage);
    say('shareTitle',review?'Сменить источник':inCall?'Показать экран в разговоре':mobile?'Показать '+phone.platform():site?'Показать сайт':'Показать экран');
    say('scopeHint',review?'Сейчас пауза':cur?'Видите только вы':'Приватно');

    say('castDetail',cur?$('size').textContent+'  ·  '+$('soundText').textContent:'');
    drawLiveQuality();
    say('liveText',held()?'ПАУЗА':'ВЫ В ЭФИРЕ');
    say('reveal',held()?'Продолжить':'Показать предпросмотр');
    $('reveal').disabled=busy();
    if(review)say('endText','Назад');
    if(!cur){
      for(const el of document.querySelectorAll('[data-kind]'))el.classList.toggle('on',el.dataset.kind===mode);
      const name=site?'form':mode==='window'?'race':'night';
      const file='stream/assets/'+name+'.webp';
      if($('screenArt').getAttribute('src')!==file)$('screenArt').src=file;
      $('sourceGlyph').innerHTML='<svg><use href="#'+mode+'"/></svg>';
    }
    say('captureHint',cur?$('nextDetail').textContent:site?
      (mixer.enabled()?'Выберите вкладку для показа. Звук уже выбран в микшере.':'Включите «Звук вкладки» для фильма. Во время показа зрители увидят и переходы по ссылкам.'):
      mode==='monitor'?(screenOn?'Звук программ включён. Discord на ПК исключён. Для звонка во вкладке исключите браузер в микшере.':
        'Перед показом монитора проверьте звук в микшере. В кадре будут видны уведомления.'):
      auto?'Звук приложения подключится сам. Для окна браузера выберите звук под предпросмотром.':
      'Покажите игру или программу. Для повтора экрана нажмите «Телефон».');
    if(mobile)say('captureHint',$('nextDetail').textContent+' В кадр могут попасть уведомления. Качество для зрителей выбирается отдельно.');
  }
  function render() {
    const live=active(), paused=stage==='paused', review=!!pending, cur=current();
    const preview=stage==='ready'||review;
    const blocked=busy(), type=kinds[mode];
    document.body.dataset.state=live&&(picking||review||replacing)?'switching':stage;
    for(const el of document.querySelectorAll('[data-kind]')){
      el.setAttribute('aria-pressed',String(el.dataset.kind===mode));
      el.disabled=blocked;
    }
    show('modes',!cur);show('picked',cur);show('splash',!cur);show('video',cur);
    $('swapSource').disabled=blocked||review;
    show('cropBtn',canCrop&&preview);
    $('cropBtn').disabled=blocked||!pictureOK;
    say('cropLabel',areas.has(cur)?'Изменить':'Область');
    qualityText();
    $('options').disabled=blocked||review;
    for(const input of $('options').querySelectorAll('input[type=radio]'))
      input.disabled=input.name==='videoMode'&&!!social?.viewing();
    $('adaptive').disabled=!!node?.distributed;
    $('fast').disabled=live;
    $('fast').parentElement.title=live?'Задержка выбирается до начала эфира':'Уменьшает буфер плеера. При рывках выключите перед запуском.';
    $('gain').disabled=blocked||review;
    show('mini',live && 'documentPictureInPicture' in window);
    $('mini').disabled=blocked||review;
    show('stats',live);show('metrics',live);show('welcomeBar',!live);
    $('splash').tabIndex=blocked?-1:0;
    show('previewTag',cur);show('hidePreview',live&&!review&&!held());
    const cover=live&&!review&&(held()||hiddenPreview);
    show('cover',cover);
    if(cover) {
      icon('coverIcon',held()?'pause':'hide');
      say('coverTitle',held()?'Показ на паузе':'Предпросмотр скрыт');
      say('coverText',held()?'Видео и звук не передаются.':'Зрители по-прежнему видят выбранный источник.');
    }
    icon('hideIcon',hiddenPreview?'eye':'hide');
    $('hidePreview').title=hiddenPreview?'Показать предпросмотр':'Скрыть предпросмотр только у себя';
    $('hidePreview').setAttribute('aria-label',$('hidePreview').title);
    say('splashTitle',type[1]);say('splashText',type[2]);
    if(!live||review) say('previewTag',review?'Только вы видите новый источник':'Предпросмотр');
    say('viewers',peers.size);
    let status='Не в эфире',title=type[4],detail=type[5],action=type[3],glyph='arrow';
    if(picking||replacing) {
      status=live?'На паузе':'Выбор источника';action=replacing?'Переключаем…':'Выберите источник…';
      title='Выбор источника';detail=live?'Передача приостановлена до подтверждения.':'Проверьте изображение перед началом показа.';
    } else if(stage==='starting') {
      status='Подключение';title=social?.selected()?'Открываем комнату':'Создаём ссылку';detail='Когда ссылка будет готова, отправьте её другу в личном сообщении.';action='Подключение…';glyph='link';
    } else if(preview) {
      status=review?'На паузе':'Предпросмотр';
      title=review?'Заменить источник?':'Проверьте картинку';
      detail=review?(paused?'После замены эфир останется на паузе.':'После подтверждения зрители увидят новый источник по той же ссылке.'):'Сейчас картинку видите только вы. Ссылка появится после запуска.';
      if(kind(cur)==='monitor') detail+=' На экране будут видны уведомления.';
      if(!hasSound(cur))detail+=' Без звука.';
      action=!pictureOK?'Ждём изображение…':review?(paused?'Заменить на паузе':'Показать новый источник'):'Начать показ';
      glyph=review?'swap':'go';
    } else if(live) {
      status=paused?'На паузе':peers.size?'В эфире':connecting?'Переподключение':'Ждём зрителя';
      title=paused?'Видео и звук на паузе':peers.size>1?'Несколько подключений':peers.size?'Зритель подключён':'Отправьте ссылку другу';
      detail=paused?'Ссылка остаётся активной. Нажмите «Продолжить», когда будете готовы.':peers.size>1?'Каждая вкладка считается отдельно. Нажмите на значок статистики для просмотра по зрителям.':peers.size?'Можно менять источник и качество без новой ссылки. Для управления поверх окон откройте мини-пульт.':'Вставьте ссылку в личный чат Discord. Попросите друга открыть её в Chrome или Edge.';
      if(connecting&&!peers.size) detail='Восстанавливаем соединение с VDO.Ninja…';
      action=copied?'Ссылка скопирована':'Копировать для Discord';glyph=copied?'check':'link';
    }
    const room=social?.selected();
    const needsRoom=social?.private()&&!room;
    if(needsRoom&&!live){
      title='Показ в комнате';detail='Создайте профиль или выберите комнату. Показ по ссылке можно включить в разделе «Безопасность».';
      action='Настроить комнату';glyph='roomsIcon';
    }

    if(room){
      if(stage==='starting')detail='Открываем комнату «'+room.name+'».';
      if(stage==='ready'&&!picking&&!replacing){
        title='Проверьте картинку';
        detail='Комната «'+room.name+'». '+(room.id==='personal'?'Выбранные друзья получат приглашение.':room.open?'После старта комнату увидят все друзья.':'После старта пригласите друзей.')+
          (kind(cur)==='monitor'?' Уведомления могут попасть в кадр.':'')+(!hasSound(cur)?' Без звука.':'');
      }
      if(live&&!review&&!picking&&!replacing){
        action='Пригласить друзей';glyph='peopleIcon';
        title='Комната «'+room.name+'»';
        detail=paused?'Показ на паузе. Продолжите, когда будете готовы.':
          room.open?'Все ваши друзья увидят эфир в разделе «Трансляции». Можно также отправить приглашение.':
          'Вход только по приглашению. Нажмите «Пригласить» и выберите, кому отправить уведомление.';
      }
    }
    if(room?.voiceSid&&!review){
      title=live?'Показ в разговоре':'Показать экран в разговоре';
      detail=live?'Показ видят участники этого разговора.':
        'Экран смогут смотреть все участники разговора, включая тех, кто подключится позже.'+
        (kind(cur)==='monitor'?' Уведомления могут попасть в кадр.':'');
    }
    say('statusText',status);say('nextTitle',title);say('nextDetail',detail);
    say('primaryText',action);icon('primaryIcon',glyph);
    $('primary').disabled=blocked||(preview&&!pictureOK);
    show('more',!!cur);show('secondary',live);
    $('secondary').disabled=blocked;
    say('secondaryText',review?'Назад':paused?'Продолжить':'Пауза');
    icon('secondaryIcon',review?'swap':paused?'go':'pause');
    say('endText',live?'Завершить':'Отменить');
    say('privacy',live?'По ссылке может смотреть любой получатель. Закрытие Discord не останавливает эфир.':'До начала эфира изображение видите только вы.');
    if(room)say('privacy',(room.open?'Доступ для всех друзей.':'Доступ по приглашению.')+' Голос остаётся в Discord. Чтобы закрыть комнату, завершите эфир.');
    if(needsRoom)say('privacy','Приватный режим. Ссылки на эфир отключены.');
    updateSource();layoutCapture();
    social?.update(stage,peers.size,held());
    gallery?.sync(mode,!cur&&!live&&mode!=='phone');
    browserControls(cur,review);
    const capture=FrameSources.info(vt(cur));
    // The local GPU surface must never bypass a crop or reveal a covered
    // monitor. A replacement stays in the normal private preview until accepted.
    const nativeAllowed=cur&&pictureOK&&(!blocked||applying)&&!review&&!cover&&!held()&&
      (stage==='ready'||stage==='live')&&!areas.has(cur)&&$('video').srcObject===cur&&vt(cur)?.enabled;
    window.FrameNativePreview?.sync(nativeAllowed?capture:null,cover&&!!capture&&!areas.has(cur));
    if(cur&&preview&&capture?.border&&!capture.requested)
      say('captureHint',$('captureHint').textContent+' Захват без рамки недоступен для этого источника.');
    $('gallery').inert=blocked;
    $('systemPick').disabled=$('swapSystem').disabled=blocked;
    for(const el of document.querySelectorAll('[data-swap]'))el.disabled=blocked;
    projection?.changed();
  }

  function stop(message='') {
    shareRequest++;shareReview=false;
    if(liveSettings)restoreQuality(liveSettings);
    liveSettings=null;applying=false;qualityError='';
    window.FrameNativePreview?.clear();
    restoringPause=false;
    phone?.close();if(mode==='phone')mode='window';
    browserChange=null;opening?.abort();opening=null;clearTimeout(privacyTimer);privacyGuard=miniConfirm=false;
    gallery?.clear();$('finishBox').close();
    clearTimeout(guardTimer);mixGuard=false;mixer.reset();
    for(const id of ['shareSheet','switchSheet','qualityBox','who'])$(id).close();
    if(document.fullscreenElement===$('preview'))document.exitFullscreen().catch(()=>{});
    $('webURL').value='';$('sourceAudio').checked=false;
    $('autoWindow').checked=true;
    epoch++;
    const sdk=node;node=null;invite='';stage='idle';
    if(sdk?.distributed)sdk.gate(false);
    clearInterval(statsTimer);clearTimeout(copyTimer);
    picking=replacing=editing=pictureOK=connecting=muted=copied=hiddenPreview=false;
    stopTracks(outgoing);release(source);release(pending);
    $('region').close();forgetShot();$('playerHelp').close();
    outgoing=source=pending=null;
    destroyAudio();disconnect(sdk);
    if(mini&&!mini.closed) mini.close();
    mini=null;
    $('video').srcObject=null;$('meter').value=0;$('gain').value='100';
    $('details').close();$('info').close();
    peers.clear();viewerSeq=0;resetStats();social?.end();
    notice(message);render();hotkeys();
  }
  function pause() {
    if(!active()||busy()||pending) return;
    stage=stage==='paused'?'live':'paused';
    applyGate();resetStats();render();
  }
  function toggleSound() {
    if($('sound').disabled) return;
    if(+$('gain').value===0) { $('gain').value='100';muted=false; }
    else muted=!muted;
    applyGate();updateSource();projection?.changed();
  }
  function checkPreview() {
    const v=$('video'), t=vt(display(current()));
    const ready=!!(t&&v.srcObject===display(current())&&t.readyState==='live'&&!t.muted&&v.readyState>=2&&v.videoWidth);
    if(ready!==pictureOK){pictureOK=ready;render();}
    else updateSource();
  }
  function preview(s) {
    window.FrameNativePreview?.clear();
    pictureOK=false;
    $('video').srcObject=display(s);
    $('video').play().then(checkPreview).catch(()=>{});
    checkPreview();
  }
  async function back() {
    if(!pending||replacing) return;
    if(window.FrameAndroid&&active()&&vt(source)?.readyState==='ended'){
      stop('Замена отменена. Предыдущий системный захват завершён.');return;
    }
    const discarded=pending, id=epoch;
    pending=null;replacing=true;
    release(discarded);preview(source);render();
    // Clear unconfirmed frames from the preview before resuming a shared monitor.
    if(kind(source)==='monitor') await delay(180);
    if(id!==epoch) return;
    replacing=false;applyGate();resetStats();render();
  }
  const retiredProjections=new WeakSet();
  function watch(s) {
    const track=vt(s);
    track.addEventListener('ended',()=>{
      if(stage==='idle'||retiredProjections.has(track))return;
      if(source===s){
        const lostWindow=active()&&mode!=='phone';
        stop(mode==='phone'?'Телефон отключён. Показ завершён.':'Захват остановлен. Показ завершён.');
        if(lostWindow)projection?.sourceLost?.();
      }
      else if(pending===s) {
        if(replacing||window.FrameAndroid&&vt(source)?.readyState==='ended') stop('Новый источник закрыт во время смены. Показ завершён.');
        else {back();notice('Новый источник закрыт. Сохранён предыдущий.');}
      }
    });
    at(s)?.addEventListener('ended',()=>{
      if(source===s){routeAudio(s);render();}
      if(pending===s) render();
    });
    track.addEventListener('mute',checkPreview);
    track.addEventListener('unmute',checkPreview);
  }
  async function selectSource(requested=mode,item=null,requestedSound=null,screenOptions){
    if(busy()||pending) return;
    const mobile=requested==='phone';
    // Phone settings may hand over a local preview before an audience has
    // been selected. The explicit publish step still validates it twice.
    const localPhone=mobile&&projection&&shareReview&&phone.approved();
    if(!active()&&!localPhone&&!social.allowStart())return;
    if(mobile&&(!phone.ready()||(!localPhone&&(active()||source||!$('shareSheet').open))))return;
    if(localPhone&&(active()?!privacyGuard:!!source))return;
    if((!mobile&&!item&&!window.FrameAndroid&&!navigator.mediaDevices?.getDisplayMedia)||!window.isSecureContext) {
      notice('Откройте файл «index.html» в настольном Chrome или Edge.');return;
    }
    const id=epoch,request=shareRequest;
    if(mobile&&!active())mode='phone';
    picking=true;applyGate();resetStats();notice('');render();
    let fresh;
    try {
      const switching=$('switchSheet').open;
      // A Lumo approval applies to this source only. It must not read or
      // change the classic panel's persistent audio and replacement toggles.
      const consent=(initial,swap)=>requestedSound===null?$(switching?swap:initial).checked:requestedSound===true;
      const tabSound=requested==='browser'&&!mixer.manual()&&consent('sourceAudio','switchAudio');
      const appSound=requested==='window'&&!mixer.manual()&&consent('autoWindow','switchWindow');
      const screenSound=requested==='monitor'&&consent('screenAudio','switchScreen');
      opening=new AbortController();
      if(mobile&&!active())mixer.reset();
      if(window.FrameAndroid){
        if(requested!=='monitor'||item)throw new Error('unavailable');
        // Android authorizes one projection at a time. The replacement
        // button explains that the previous grant ends here. Keep the
        // publisher gated through OS consent and the private preview.
        if(active()){
          if(!projection||!shareReview||!privacyGuard)throw new Error('unavailable');
          retiredProjections.add(vt(source));
          FrameAndroid.cancelScreen();
        }
        opening.signal.addEventListener('abort',()=>FrameAndroid.cancelScreen(),{once:true});
      }
      fresh=mobile?phone.take(captureProfile()):
        item?await FrameSources.open(item,requested,bounds(),opening.signal):window.FrameAndroid?await FrameAndroid.beginScreen({...screenOptions,playback:requestedSound===true}):await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:requested,...bounds()},
        audio:tabSound?
          {echoCancellation:false,noiseSuppression:false,autoGainControl:false,suppressLocalAudioPlayback:false}:false,
        windowAudio:'exclude',systemAudio:'exclude',monitorTypeSurfaces:'include',
        selfBrowserSurface:'exclude',surfaceSwitching:'exclude'
      });
      if(id!==epoch||request!==shareRequest) {stopTracks(fresh);return;}
      if(vt(fresh)?.readyState!=='live'||!Object.hasOwn(kinds,kind(fresh))) throw new Error('unavailable');
      if(kind(fresh)!==requested)throw new Error('surfaceMismatch');
      // Even if a picker unexpectedly returns system audio, a window or screen is video-only.
      const gameSound=!!window.FrameAndroid&&requested==='monitor'&&requestedSound===true;
      if(!tabSound&&!mobile&&!gameSound)for(const track of fresh.getAudioTracks()){track.stop();fresh.removeTrack(track);}
      if(tabSound&&!at(fresh))notice('Вкладка без звука. Выберите звук в микшере или повторите захват со звуком вкладки.');
      if(requested==='monitor'&&!window.FrameAndroid&&!mixer.manual())mixer.prepareScreen(vt(fresh),screenSound,requestedSound===null);
      if(appSound){
        const warning=await mixer.prepareWindow(vt(fresh));
        if(id!==epoch||request!==shareRequest){release(fresh);return;}
        if(vt(fresh).readyState!=='live')throw new Error('closed');
        if(warning)notice(warning);
      }
      watch(fresh);
      vt(fresh).contentHint=videoHint();
      if(active()) pending=fresh;
      else {
        createAudio();
        const old=source;source=fresh;release(old);
        stage='ready';mode=kind(source);save();
        if(!mobile)await mixer.follow(vt(fresh));
        if(id!==epoch||source!==fresh)return;
        routeAudio(source);
      }
      preview(fresh);
    } catch(err) {
      if(mobile){phone.close();mode=kind(source)||'window';notice('Связь с телефоном прервана. Подключите его заново.');}
      if(fresh&&fresh!==source&&fresh!==pending) stopTracks(fresh);
      if(id!==epoch||request!==shareRequest) return;
      if(window.FrameAndroid&&active()&&vt(source)?.readyState==='ended'){
        stop('Новый источник не выбран. Показ завершён.');return;
      }
      if(fresh===source||fresh===pending) {stop('Не удалось подготовить источник. Повторите выбор.');return;}
      if(item&&err.message==='noBorder')notice('Не удалось открыть источник без рамки. Включите жёлтую рамку и выберите источник ещё раз.');
      else if(item)notice('Не удалось получить кадры. Обновите список или повторите выбор через системное окно.');
      else if(err.message==='surfaceMismatch')notice('Выберите «'+kinds[requested][1]+'» в окне браузера. Другой источник не передаётся.');
      else if(!['AbortError','NotAllowedError'].includes(err.name)) notice('Не удалось открыть источник. Проверьте, что окно доступно, и повторите выбор.');
      else if(!source) notice('Выбор отменён или захват запрещён. Можно выбрать источник ещё раз.');
    } finally {
      if(id===epoch) {opening=null;picking=false;applyGate();render();}
    }
  }
  async function commit() {
    if(!pending||!active()||busy()||!pictureOK) return;
    const sdk=node, old=source, next=pending, prevTrack=vt(outgoing);
    let track=vt(display(next));
    replacing=true;applyGate();render();
    try {
      // The local decoder keeps running when the outgoing video is paused.
      if(kind(next)==='phone')track=phone.broadcast(track);
      track.enabled=stage==='live'&&!privacyGuard;track.contentHint=videoHint();
      await limit(sdk.replaceTrack(prevTrack,track),9500);
      if(node!==sdk) {track.stop();return;}
      if(track.readyState!=='live'||vt(outgoing)!==track) throw new Error('no track');
      for(const group of sdk.connections.values()) {
        const pc=group.publisher?.pc;
        if(pc&&pc.connectionState!=='closed'&&pc.getSenders().some(s=>s.track===prevTrack)) throw new Error('replace failed');
      }
      source=next;pending=null;mode=kind(source);save();
      hiddenPreview=mode==='monitor';release(old);
      if(mode==='window'&&!shareReview)$('autoWindow').checked=$('switchWindow').checked;
      if(mode==='phone')mixer.reset();
      else await mixer.follow(vt(next));
      if(sdk!==node)return;
      replacing=false;
      routeAudio(source);resetAdaptation();resetStats();render();
      renewMedia(sdk).catch(()=>{if(sdk===node)notice('Не все параметры видео приняты. Проверьте статистику.');});
    } catch {
      track.stop();prevTrack.stop();
      if(sdk===node) stop('Не удалось переключить видео для всех зрителей. Показ завершён. Запустите новый показ.');
    }
  }
  function draftSettings(q=readQuality()){
    if(!liveSettings||q.videoMode==='manual')return q;
    return {...liveSettings,videoMode:q.videoMode,videoBudget:q.videoBudget,
      fixedGame:q.videoMode==='games'?q.fixedGame:liveSettings.fixedGame};
  }
  function qualityChanged(q){
    return liveSettings&&JSON.stringify(draftSettings(q))!==JSON.stringify(liveSettings);
  }
  function livePlan(q){
    const profile=prefs(q),capacity=node.directOnly?budget(profile.kbits,q)/1e6:node.limit;
    // Keep the active encoder negotiation, including any fallback required
    // by connected viewers. The pre-show codec selection stays separate.
    const next={...profile,videoCodec:'auto',constant:true};
    let problem='';
    if(node.distributed&&!node.directOnly&&profile.kbits!==node.profile.kbits)
      problem='При раздаче через зрителей выберите «Вручную». Можно изменить разрешение и FPS с текущим битрейтом.';
    else if(node.distributed&&!node.canSetProfile(next,capacity)){
      const need=FrameRelayPlan.required(profile.kbits/1000)*Math.max(1,node.connections.size);
      problem=node.directOnly&&capacity<need?'Для всех зрителей нужно от '+mbps(Math.ceil(need*100)/100*1e6)+
        '. Увеличьте общую отдачу или уменьшите битрейт.':'Этот режим сейчас недоступен. Выберите другие параметры видео.';
    }
    return {profile:next,capacity,problem};
  }
  function liveQualityControls(q){
    const live=active()&&!!liveSettings,changed=live&&qualityChanged(q);
    const plan=changed&&!applying?livePlan(draftSettings(q)):null;
    const problem=plan?.problem||qualityError;
    show('liveChange',live);
    show('cancelQuality',changed);
    show('replaceBtn',!!current()&&!pending&&!changed);
    $('qualityBox').querySelector('.sheet-heading [data-close]').disabled=applying;
    $('cancelQuality').disabled=applying;
    $('qualityDone').disabled=applying||!!(changed&&(plan?.problem||busy()||pending));
    say('qualityDone',applying?'Применяем…':changed?'Применить в эфире':'Готово');
    if(!live)return;
    const selected=plan?.profile??prefs();
    const bitrate=node.distributed?selected.kbits*1000:profile(0,activeCount(),changed?q:liveSettings).maxBitrate;
    const label=selected.height+'p · '+selected.fps+' FPS · '+mbps(bitrate);
    $('liveChange').classList.toggle('problem',!!problem);
    say('liveChange',applying?'Меняем качество без отключения зрителей…':problem||
      (changed?'После применения · ':'Текущий профиль · ')+label);
  }
  async function tuneCapture(q){
    const track=vt(source),native=FrameSources.info(track);
    if(phone.has(track))phone.tune(captureProfile(q));
    else await limit(native?native.tune(bounds(q)):track.applyConstraints(bounds(q)),5000);
  }
  function hintTracks(q){
    const p=prefs(q),hint=FrameMedia.videoHint(adaptive(q),p.fps,p.mode);
    for(const track of new Set([vt(source),vt(display(source)),vt(outgoing)])){
      if(track&&track.contentHint!==hint)track.contentHint=hint;
    }
  }
  async function applyLiveQuality(){
    if(!active()||!node||!source||busy()||pending||!liveSettings)return;
    const sdk=node,id=epoch,before=liveSettings,next=draftSettings();
    const valid=()=>node===sdk&&id===epoch&&active();
    const plan=livePlan(next);
    if(plan.problem){qualityText();return;}
    const a=captureProfile(before),b=captureProfile(next);
    const captureChanged=a.width!==b.width||a.height!==b.height||a.fps!==b.fps;
    let triedMedia=false;
    applying=editing=true;qualityError='';policyVersion++;render();
    try{
      if(captureChanged)await tuneCapture(next);
      if(!valid())return;
      hintTracks(next);
      triedMedia=true;
      if(sdk.distributed){
        if(!await sdk.setProfile(plan.profile,plan.capacity))throw Error('profile');
      }else{
        await limit(updateLiveSenders(sdk,next),6500);
      }
      if(!valid())return;
      liveSettings=next;restoreQuality(next);save();
      $('qualityBox').close();
    }catch{
      if(!valid())return;
      let restored=true;
      try{
        hintTracks(before);
        if(captureChanged)await tuneCapture(before);
      }catch{restored=false;}
      if(!valid())return;
      if(triedMedia&&!sdk.distributed){
        try{await limit(updateLiveSenders(sdk,before),6500);}catch{restored=false;}
      }
      if(valid())qualityError=restored?'Изменения не применены. Эфир продолжается с прежними настройками.':
        'Не все параметры удалось вернуть. Эфир продолжается. Проверьте качество в статистике.';
    }finally{
      if(valid()){
        applying=editing=false;resetAdaptation();resetStats();render();
        if(!sdk.distributed)rebalance();
        if(!qualityError)social?.flash('Качество изменено',plan.profile.height+'p · '+plan.profile.fps+' FPS');
      }
    }
  }
  async function updateLiveSenders(sdk,q){
    const media={video:profile(0,activeCount(),q),audio:{maxBitrate:160000}};
    await sdk.updatePublisherMedia({media,adaptive:adaptive(q),profile:prefs(q),videoOnly:true});
  }
  async function tune() {
    if(busy()||pending) return;
    save();notice('');
    if(!source){render();return;}
    const id=epoch;
    editing=true;resetAdaptation();render();
    try {
      hintTracks(settings());
      // Updating existing senders is independent of the capture constraints.
      let rejected=false;
      try {await tuneCapture(settings());} catch {rejected=true;}
      if(id!==epoch)return;
      if(active())await limit(renewMedia(node),6500);
      if(rejected&&id===epoch)notice('Источник не принял новые параметры захвата. Проверьте разрешение и частоту кадров в статистике.');
    } catch {
      if(id===epoch) notice('Браузер применил не все параметры. Проверьте статистику и уменьшите разрешение или частоту кадров.');
    } finally {
      if(id===epoch) {editing=false;resetStats();render();}
    }
  }
  function makeLink(streamID,password) {
    const url=new URL('https://vdo.ninja/');
    // The receiver must allow later quality increases. The publisher enforces the selected bitrate.
    const q={view:streamID,wss2:'wss.vdo.ninja',scale:'100',vb:'22000',autostart:'1',videocontrols:'1'};
    if(prefs().fast) Object.assign(q,{lowlatency:'1',buffer:'0'});
    url.search=new URLSearchParams(q).toString();
    url.hash='password='+password;
    return url.href;
  }
  async function copy(from=window) {
    if(social?.active()){social.invite();return;}
    const link=invite;
    if(!link||!active()||pending||busy()) return;
    let ok=false;
    try {await from.navigator.clipboard.writeText(link);ok=true;}
    catch {
      if(invite!==link) return;
      const box=from.document.createElement('textarea');
      box.className='clip';box.value=link;box.readOnly=true;
      const focus=from.document.activeElement;
      try {
        from.document.body.append(box);box.select();
        ok=from.document.execCommand('copy');
      } catch {} finally {box.remove();focus?.focus();}
    }
    if(invite!==link) return;
    if(!ok) {notice('Браузер не дал скопировать ссылку. Нажмите «Копировать ссылку» в основной панели.');return;}
    social.flash('Ссылка скопирована','Отправьте её в личном сообщении.');
    clearTimeout(copyTimer);copied=true;render();
    copyTimer=setTimeout(()=>{copied=false;render();},2300);
  }

  async function start(initialPause=false) {
    if(stage!=='ready'||busy()||!pictureOK||vt(source)?.readyState!=='live') return;
    if(!social.allowStart())return;
    if(!window.VDONinjaSDK) {notice('Не найдена библиотека. Проверьте папку stream рядом с файлом панели.');return;}
    const roomChoice=social?.selected();
    const preset=prefs(),directOnly=!!roomChoice&&steadyRoom();
    const encoded=directOnly||distribute();
    const capacity=directOnly?budget(preset.kbits)/1e6:FrameRelaySettings.hostLimit();
    if(encoded){
      if(!roomChoice){notice('Для распределённого показа выберите друзей или комнату. По ссылке доступен обычный показ.');return;}
      if(!FrameRelay.supported()){notice('Для этого режима обновите Chrome или Edge либо отключите стабильный битрейт и распределённый показ.');return;}
      const need=FrameRelayPlan.required(preset.kbits/1000);
      if(capacity<need){notice('На один поток нужен лимит от '+Math.ceil(need)+' Мбит/с. Увеличьте его или выберите другой профиль.');return;}
    }
    const id=++epoch,streamID=roomChoice?null:newID(12),password=roomChoice?null:newID(20);
    const sdk=encoded?new FrameRelay.Publisher({profile:{...preset,constant:true},limit:capacity,directOnly}):roomChoice?new FrameMedia.Publisher({profile:preset}):new VDONinjaSDK({
      host:'wss://wss.vdo.ninja',salt:'vdo.ninja',password,debug:false,forceTURN:social.relay()
    });
    liveSettings=readQuality();node=sdk;restoringPause=initialPause;stage='starting';notice('');render();
    const valid=()=>sdk===node&&epoch===id;
    const on=(name,fn)=>sdk.addEventListener(name,e=>{if(valid()) fn(e.detail);});
    if(encoded){
      on('relayError',()=>stop('Не удалось закодировать видео. Попробуйте меньшую частоту кадров или обычный показ.'));
      on('routesChanged',()=>{drawLiveQuality();listStats();projection?.changed();});
    }
    on('peerConnected',d=>{
      const first=!peers.has(d.uuid);
      if(!peers.has(d.uuid)) peers.set(d.uuid,{n:++viewerSeq,level:0,bad:0,good:0,after:Date.now()+5700});
      if(roomChoice)social.viewerEvent(d.uuid,true);
      else if(first)social.linkEvent(peers.get(d.uuid).n,true);
      const peer=peers.get(d.uuid);peer.recovering=false;
      peer.paused=!!sdk.connections.get(d.uuid)?.publisher?.paused;
      rebalance();render();listStats();
    });
    on('peerDisconnected',d=>{
      if(roomChoice)social.viewerEvent(d.uuid,false,d.reason);
      else if(peers.has(d.uuid))social.linkEvent(peers.get(d.uuid).n,false);
      peers.delete(d.uuid);prior.delete(d.uuid);
      rebalance();
      if(!peers.size) resetStats();
      render();listStats();
    });
    if(roomChoice)on('peerPauseChanged',d=>{
      const peer=peers.get(d.uuid);
      if(!peer||peer.paused===d.paused)return;
      peer.paused=d.paused;delete peer.stats;delete peer.history;prior.delete(d.uuid);
      rebalance();listStats();
    });
    for(const ev of ['connectionRecovering','connectionRecovered']) on(ev,d=>{
      const peer=peers.get(d.uuid);
      if(peer){
        peer.recovering=ev==='connectionRecovering';delete peer.history;delete peer.feedback;prior.delete(d.uuid);
        if(!peer.recovering)syncPeer(sdk,d.uuid,peer);
        listStats();
      }
    });
    on('reconnecting',()=>{connecting=true;render();});
    on('connectionFailed',()=>{if(social.relay())notice('Соединение через TURN не установлено. Прямое подключение отключено.');});
    on('reconnected',()=>{connecting=false;render();});
    on('reconnectFailed',()=>stop('Связь с VDO.Ninja потеряна. Запустите показ заново.'));
    try {
      createAudio();
      const visible=vt(display(source));
      const sendTrack=kind(source)==='phone'?phone.broadcast(visible):visible;
      outgoing=new MediaStream([sendTrack,audio.track]);
      vt(outgoing).contentHint=videoHint();applyGate();
      await limit(sdk.connect(),16000);
      if(!valid()){disconnect(sdk);return;}
      const options={streamID,media:encoding(),adaptive:adaptive()};
      // Include pending admissions in the initial offer even on simultaneous joins.
      if(roomChoice&&!encoded)options.initialVideo=()=>profile(0,[...sdk.connections.values()].filter(c=>!c.publisher.paused).length);
      await limit(sdk.publish(outgoing,options),12000);
      if(!valid()){disconnect(sdk);return;}
      if(roomChoice)social.live(roomChoice,sdk,prefs().fast);
      else invite=makeLink(streamID,password);
      stage=initialPause?'paused':'live';restoringPause=false;applyGate();
      hiddenPreview=kind(source)==='monitor';liveSince=Date.now();
      render();hotkeys();tick();statsTimer=setInterval(tick,1200);
    } catch {
      if(!valid()){disconnect(sdk);return;}
      stop(encoded?'Не удалось запустить кодировщик. Проверьте настройки качества и повторите попытку.':
        roomChoice?'Не удалось запустить показ в комнате. Проверьте источник и подключение.':'Не удалось подключиться к VDO.Ninja. Проверьте интернет и повторите попытку.');
    }
  }
  function drawLiveQuality(){
    const {height,fps}=prefs(),target=height+'p · '+fps+' FPS';
    show('ordinaryStats',!node?.distributed);
    put($('outFps').previousElementSibling,node?.distributed?'Выход, кадр/с':'Кадр/с');
    if(node?.distributed){
      const routes=[...node.parents.values()],roots=routes.filter(id=>id===null).length;
      const helpers=new Set(routes.filter(id=>id!==null)).size;
      const meta=node.lastMeta;
      const quality=meta?fmt(meta.width,meta.height)+' · '+$('outFps').textContent+' FPS':'до '+target;
      say('liveQuality',quality);
      const title=node.profile.adaptiveQuality?videoModes[videoMode()]+' · адаптивное качество':
        node.directOnly?(node.profile.mode==='games'?'Игры · фиксированный 2K':'Стабильный битрейт'):'Распределённый показ';
      const rateMode=node.source?.rateMode;
      $('stats').title=title+' · '+target+'. Открыть статистику';
      const modeHint=node.profile.priority60&&meta?({'prefer-hardware':' · приоритет GPU','prefer-software':' · программный режим'}[node.source?.acceleration]||' · авто'):'';
      const reason=node.codecFallback==='viewer'?' · совместимость со зрителем':
        node.source?.fallbackReason==='encoder'?' · резервный кодировщик':'';
      const kbits=node.currentQuality?.kbits??node.profile.kbits;
      say('statsMode',title+' · до '+target+(meta?' · '+FrameRelayCodec.label(meta.codec):'')+modeHint+reason+' · цель '+mbps(kbits*1000));
      say('budgetStats',node.directOnly?'Напрямую от ведущего · '+roots:
        'Напрямую — '+roots+' · через друзей — '+(routes.length-roots)+' · помощников — '+helpers);
      show('captureStats',true);
      say('captureStats','Кодирование · '+(node.running&&node.encodedRate!=null?num(node.encodedRate)+' Мбит/с':'—')+
        (rateMode==='constant'?' · CBR':rateMode==='variable'?' · CBR недоступен, переменный битрейт':''));
      const low=node.lowPoint;
      const gap=ms=>ms>0?Math.round(ms)+' мс':'—';
      const summary=low?'Вход кодировщика '+node.inputFps+' кадр/с. Макс. интервал за 30 с · вход '+
        gap(node.maxInputGap)+' · выход '+gap(node.maxOutputGap)+'. Минимум за 30 с · '+
        Math.round((performance.now()-low.at)/1000)+' с назад · вход '+low.input+' → закодировано '+low.fps+
        ' кадр/с · '+num(low.mbps)+' Мбит/с. ':'';
      FrameRelaySettings.status(summary+'Скорость — суммарная отдача видео. Пинг — до первого зрителя по каналу звука. В списке — приём у зрителей.');
      return;
    }
    FrameRelaySettings.status('');
    const sending=[...peers.values()].filter(p=>!p.paused);
    const input=sending[0]?.stats?.capture;
    show('captureStats',!!input);
    if(input)say('captureStats','Захват · '+input);
    const s=sending.length===1&&sending[0].stats;
    const actual=s&&s.size!=='—';
    say('liveQuality',actual?s.size+' · '+s.fps+' FPS':'до '+target);
    $('stats').title='Выбрано '+target+'. Открыть статистику передачи';
    say('statsMode',(videoMode()==='manual'?(adaptive()?'Авто':'Ручной режим'):videoModes[videoMode()])+
      (node instanceof FrameMedia.Publisher?' · WebRTC RTP':'')+' · до '+target);
    say('budgetStats',budgetText());
  }
  function listStats() {
    if(!$('details').open)return;
    const rows=$('rows');rows.replaceChildren();
    if(!peers.size) {put(rows,'Пока никто не подключился.');return;}
    for(const [id,peer] of peers) {
      const block=document.createElement('section'),title=document.createElement('b'),info=document.createElement('p');
      title.textContent=(social.viewerName(id)||'Зритель '+peer.n+' · По ссылке')+(peer.level?' · автокачество снижено':'');
      const s=peer.stats;
      if(node?.distributed&&!peer.paused){
        const parent=node.parents.get(id);
        const jobs=[...node.parents.values()].filter(from=>from===id).length;
        title.textContent+=node.member(id)?.waiting?' · ждёт свободную отдачу':parent===undefined?' · выбор маршрута':parent===null?' · напрямую':' · через '+(social.viewerName(parent)||'помощника');
        if(parent===null&&node.member(id)?.video?.ready)title.textContent+=' · RTP';
        if(jobs)title.textContent+=' · раздаёт для '+jobs;
      }
      info.textContent=held()?'Показ приостановлен':peer.paused?'Зритель поставил просмотр на паузу':peer.recovering?'Восстановление связи…':!s?'Собираем данные…':
        [s.size,s.fps+' кадр/с',s.ping,s.rate===null?'—':num(s.rate)+' Мбит/с'].join('   ·   ');
      if(s&&!held()&&!peer.paused&&!peer.recovering){
        if(s.codec)info.textContent+=' · '+s.codec;
        if(Number.isFinite(s.encodeMs))info.textContent+=' · Кодирование '+num(s.encodeMs)+' мс/кадр';
        if(Number.isFinite(s.queueMs))info.textContent+=' · В очереди отправки '+num(s.queueMs)+' мс/пакет';
        if(!node?.distributed&&adaptive()&&peer.level)
          info.textContent+=' · Лимит '+mbps(profile(peer.level).maxBitrate);
        if(s.reason==='cpu')info.textContent+=' · Высокая нагрузка на ПК';
        if(s.reason==='bandwidth')info.textContent+=' · WebRTC ограничивает битрейт';
        if(s.stalled)info.textContent+=adaptive()?' · Отправка отстаёт от захвата':' · Отправка отстаёт. Включите автокачество для плавности';
        if(!adaptive()&&peer.mode!==undefined&&peer.mode!==FrameMedia.fixed)
          info.textContent+=peer.mode==='maintain-resolution'?' · Приоритет разрешения':' · Браузер может менять качество';
        const low=s.lowPoint;
        if(low&&Number.isFinite(low.input)&&low.fps<Math.min(40,prefs().fps*.8))
          info.textContent+=' · Минимум за 30 с — захват '+Math.round(low.input)+', отправка '+low.fps+' кадр/с';
      }
      block.append(title,info);rows.append(block);
    }
  }
  function resetStats() {
    statSeq++;prior.clear();
    for(const p of peers.values()){delete p.stats;delete p.history;}
    for(const name of ['ping','outSize','outFps','outBitrate']) say(name,'—');
    drawLiveQuality();listStats();
  }
  function statsFor(id,report) {
    const transport=report.find(s=>s.type==='transport'&&s.selectedCandidatePairId);
    const pair=report.find(s=>s.type==='candidate-pair'&&(transport?s.id===transport.selectedCandidatePairId:s.nominated&&s.state==='succeeded'));
    const rtt=pair?.currentRoundTripTime??report.find(s=>s.type==='remote-inbound-rtp'&&s.kind==='video')?.roundTripTime;
    const video=report.find(s=>s.type==='outbound-rtp'&&s.kind==='video'&&s.connectionType==='publisher');
    const media=report.find(s=>s.type==='media-source'&&s.kind==='video'&&(!video?.mediaSourceId||video.mediaSourceId===s.id));
    const capture=media?.width&&media.height?fmt(media.width,media.height)+
      (Number.isFinite(media.framesPerSecond)?' · '+Math.round(media.framesPerSecond)+' кадр/с':''):'';
    const last=prior.get(id);
    const codec=video&&report.find(s=>s.type==='codec'&&s.id===video.codecId)?.mimeType?.split('/')[1];
    const load=FrameMedia.videoLoad(video,last,media,prefs().fps);
    let rate=null,fps=video?.framesPerSecond,encodeMs,queueMs;
    if(video) {
      prior.set(id,video);
      if(last&&video.id===last.id&&video.timestamp>last.timestamp&&video.bytesSent>=last.bytesSent) {
        const dt=(video.timestamp-last.timestamp)/1000;
        rate=(video.bytesSent-last.bytesSent)*8/dt/1000000;
        fps??=load?.encoded;
        if(video.framesEncoded>last.framesEncoded&&video.totalEncodeTime>=last.totalEncodeTime)
          encodeMs=1000*(video.totalEncodeTime-last.totalEncodeTime)/(video.framesEncoded-last.framesEncoded);
        if(video.packetsSent>last.packetsSent&&video.totalPacketSendDelay>=last.totalPacketSendDelay)
          queueMs=1000*(video.totalPacketSendDelay-last.totalPacketSendDelay)/(video.packetsSent-last.packetsSent);
      }
    }
    return {capture,input:media?.framesPerSecond,codec,encodeMs,queueMs,stalled:load?.stalled,reason:video?.qualityLimitationReason,
      size:fmt(video?.frameWidth,video?.frameHeight),ping:ping(rtt),fps:Number.isFinite(fps)?Math.round(fps):'—',rate};
  }
  async function tick() {
    const sdk=node;
    if(!sdk||!active())return;
    updateSource();
    if(!peers.size||held()||editing) {resetStats();return;}
    const ticket=++statSeq;
    try {
      const all=await sdk.getStats();
      if(ticket!==statSeq||sdk!==node||held()) return;
      if(sdk.distributed){
        const {rate,fps,meta}=sdk.stats();
        let first=null;
        for(const [id,p] of peers){
          if(p.paused)continue;
          const s=statsFor(id,all[id]||[]),feedback=sdk.member(id)?.report;
          const fresh=feedback&&performance.now()-feedback.at<5000;
          s.size=fmt(meta?.width,meta?.height);s.fps=fresh?Math.round(feedback.fps):'—';
          s.rate=fresh?feedback.mbps:null;
          p.stats=s;first??=s;
        }
        say('outSize',first?.size??'—');say('ping',first?.ping??'—');
        say('outFps',first?fps:'—');say('outBitrate',num(rate));
        drawLiveQuality();listStats();return;
      }
      let first=null,total=null;
      for(const [id,p] of peers) {
        if(!p.checkAt||Date.now()>=p.checkAt)syncPeer(sdk,id,p);
        if(p.paused)continue;
        if(adaptive())adapt(id,p,all[id]||[]);
        const s=p.stats=statsFor(id,all[id]||[]);
        if(!p.recovering)s.lowPoint=FrameMedia.recentLow(p.history??=[],performance.now(),{fps:s.fps,input:s.input});
        first??=s;
        if(s.rate!==null) total=(total||0)+s.rate;
      }
      drawLiveQuality();
      say('outSize',first?.size??'—');say('ping',first?.ping??'—');say('outFps',first?.fps??'—');
      say('outBitrate',!first?'0':total===null?'—':num(total));listStats();
    } catch {if(ticket===statSeq&&sdk===node)resetStats();}
  }
  function updateMini() {
    if(!mini||mini.closed) return;
    const bar=id=>mini.document.getElementById(id);
    if(!bar('barPause')) return;
    put(bar('barState'),miniConfirm?'Завершить показ?':held()?'На паузе':peers.size?'В эфире':'Ждём зрителя');
    put(bar('barTime'),(copied?'Скопировано':'Зрители '+peers.size)+'  ·  '+elapsed());
    put(bar('barPause'),stage==='paused'?'Продолжить':'Пауза');
    put(bar('barAudio'),!hasSound(source)?'Нет звука':soundEnabled()?'Выключить звук':'Включить звук');
    bar('barPause').disabled=busy()||!!pending;
    bar('barAudio').disabled=$('sound').disabled;
  }
  async function openMini() {
    if(!active()||busy()||pending) return;
    if(mini&&!mini.closed) {mini.focus();return;}
    const id=epoch;
    try {
      const win=await window.documentPictureInPicture.requestWindow({width:376,height:106});
      if(id!==epoch) {win.close();return;}
      mini=win;
      const doc=win.document;
      doc.documentElement.lang='ru';doc.title='FrameRoom';doc.body.className='bar';
      const style=doc.createElement('link');style.rel='stylesheet';
      style.href=document.querySelector('link[href*="panel.css"]').href;doc.head.append(style);
      const add=(parent,tag,id)=>{const el=doc.createElement(tag);el.id=id;parent.append(el);return el;};
      const top=add(doc.body,'div','barHead'),buttons=add(doc.body,'div','barRow');
      add(top,'b','barState');add(top,'output','barTime');
      add(buttons,'button','barPause').onclick=pause;
      add(buttons,'button','barAudio').onclick=toggleSound;
      const end=add(buttons,'button','barStop');end.textContent='Завершить';
      const confirm=add(doc.body,'div','barConfirm');confirm.hidden=true;
      const keep=add(confirm,'button','barKeep'),finish=add(confirm,'button','barFinish');
      keep.textContent='Отмена';finish.textContent='Завершить показ';
      function ask(value){
        miniConfirm=value;buttons.hidden=value;confirm.hidden=!value;shield(value);updateMini();
      }
      end.onclick=()=>ask(true);
      finish.onclick=()=>stop('Показ завершён. Доступ закрыт.');
      keep.onclick=()=>ask(false);
      win.addEventListener('keydown',e=>{if(e.key==='Escape'&&miniConfirm)ask(false);});
      win.addEventListener('keydown',keys);
      win.addEventListener('pagehide',()=>{if(mini===win){mini=null;if(miniConfirm){miniConfirm=false;shield(false);}}},{once:true});
      updateMini();
    } catch {if(id===epoch) notice('Не удалось открыть мини-пульт. Управление доступно в основной панели.');}
  }
  function keys(e) {
    if(e.ctrlKey&&e.shiftKey&&e.code==='F10'&&stage!=='idle'){e.preventDefault();stop();return;}
    if(projection&&e.currentTarget===window)return;
    if(social?.viewing()||e.target.matches?.('input[type=text], input:not([type]), textarea, select'))return;
    if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||e.target.isContentEditable) return;
    if(e.currentTarget===window&&document.querySelector('dialog[open]')) return;
    if(e.key==='?'&&e.currentTarget===window) {$('info').showModal();return;}
    if(!active()||busy()||pending) return;
    if(e.code==='KeyP')pause();
    else if(e.code==='KeyM')toggleSound();
    else if(e.code==='KeyC')copy(e.currentTarget);
    else return;
    e.preventDefault();
  }
  for(const el of document.querySelectorAll('[data-kind]')) el.onclick=()=>{
    if(stage!=='idle'||busy())return;
    mode=el.dataset.kind;mixer.surfaceChanged(mode);$('sourceAudio').checked=false;notice('');save();render();
  };
  $('primary').onclick=()=>{
    if(pending)commit();
    else if(stage==='idle')selectSource();
    else if(stage==='ready')start();
    else if(active())copy();
  };
  $('secondary').onclick=()=>pending?back():pause();
  $('end').onclick=$('cancelX').onclick=()=>pending?back():stop();
  $('shareSheet').oncancel=e=>{e.preventDefault();$('end').click();};
  $('qualityBtn').onclick=$('adjust').onclick=()=>{
    if(liveSettings)restoreQuality(liveSettings);
    qualityError='';qualityText();$('qualityBox').showModal();
  };
  $('qualityDone').onclick=()=>{
    if(active()&&qualityChanged())applyLiveQuality();
    else $('qualityBox').close();
  };
  $('qualityBox').addEventListener('cancel',e=>{if(applying)e.preventDefault();});
  $('qualityBox').addEventListener('close',()=>{
    if(!liveSettings||$('qualityBox').open)return;
    restoreQuality(liveSettings);qualityError='';qualityText();
  });
  $('liveFull').onclick=()=>{
    (document.fullscreenElement?document.exitFullscreen():$('preview').requestFullscreen()).catch(()=>{});
  };
  // Blank the outgoing media before showing local window titles or prompts.
  function shield(on){
    clearTimeout(privacyTimer);
    if(on&&active()){privacyGuard=true;applyGate();render();}
    else if(!on&&privacyGuard)privacyTimer=setTimeout(()=>{
      if(!shareReview&&!miniConfirm&&!$('switchSheet').open&&!$('finishBox').open){privacyGuard=false;applyGate();render();}
    },240);
  }
  $('switchSheet').addEventListener('close',()=>shield(false));
  function confirmStop(){
    if(!active())return stop();
    if($('finishBox').open)return;
    shield(true);
    say('finishDetail','Передача видео и звука приостановлена. Если завершить показ, все зрители отключатся.');
    say('keepLive',stage==='paused'?'Оставить на паузе':'Продолжить показ');
    $('finishBox').showModal();
  }
  $('keepLive').onclick=()=>$('finishBox').close();
  $('finishBox').addEventListener('close',()=>shield(false));
  $('finishLive').onclick=()=>stop('Показ завершён. Доступ закрыт.');
  $('liveSwap').onclick=$('replaceBtn').onclick=$('swapSource').onclick=()=>{
    if(busy()||pending)return;
    $('qualityBox').close();$('switchAudio').checked=false;
    $('switchWindow').checked=$('autoWindow').checked;
    $('switchScreen').checked=$('screenAudio').checked;
    show('switchScreenLabel',!mixer.manual());
    show('switchAudioLabel',!mixer.manual());show('switchWindowLabel',!mixer.manual());
    show('mixKeep',mixer.manual()||mixer.excluding());
    say('mixKeep',mixer.excluding()?'Список исключений сохранится для показа монитора. Звук нового окна или сайта выбирается отдельно.':
      'Микшер сохранит выбранный вручную звук. Изменить его можно в плеере.');
    shield(true);
    $('switchSheet').dataset.manual=String(mixer.manual());
    say('swapStatus',active()?'Показ на паузе':'Только у вас');
    $('switchSheet').showModal();gallery.swap(kind(source)==='phone'?'window':kind(source)||mode);
  };
  $('tryGames').onclick=()=>{check('videoMode','games');offerGames=false;tune();};
  $('useProfileRate').onclick=()=>{
    if(node||busy()||$('videoRate').disabled)return;
    $('videoRate').value='profile';
    $('videoRate').dispatchEvent(new Event('change',{bubbles:true}));
  };
  $('quickQuality').onchange=()=>{
    offerGames=false;
    const selected=$('quickQuality').value;
    if(selected==='games-fixed'||selected==='games'){
      $('fixedGame').checked=selected==='games-fixed';check('videoMode','games');return tune();
    }
    if(Object.hasOwn(videoModes,selected)){check('videoMode',selected);return tune();}
    check('videoMode','manual');
    const [height,fps]=selected.split('-');
    if(fps!=='60'&&$('priority60').checked)priorityMode(false,'fps');
    check('height',height);check('fps',fps);tune();
  };
  $('webForm').onsubmit=e=>{
    e.preventDefault();
    const input=$('webURL').value.trim();
    if(!input){$('webURL').focus();return;}
    try{
      const u=new URL(/^[a-z][a-z0-9+.-]*:/i.test(input)?input:'https://'+input);
      if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new TypeError();
      window.open(u.href,'_blank','noopener,noreferrer');
      $('webURL').value='';notice('');
    }catch{notice('Укажите адрес сайта, который начинается с https:// или http://');}
  };
  $('liveSound').onclick=toggleSound;
  $('reveal').onclick=()=>held()?pause():$('hidePreview').click();
  $('autoWindow').onchange=$('sourceAudio').onchange=()=>{notice('');render();};
  $('sound').onclick=toggleSound;
  $('gain').oninput=()=>{muted=false;applyGate();updateSource();};
  $('hidePreview').onclick=()=>{hiddenPreview=!hiddenPreview;render();};
  $('mini').onclick=openMini;
  $('relayCast').addEventListener('hostchange',render);
  $('options').onchange=e=>{
    if(liveSettings){
      if(!active()||busy()||pending){restoreQuality(liveSettings);return;}
      qualityError='';
      if(e.target.id==='priority60')priorityMode(e.target.checked);
      if(e.target.name==='fps'&&chosen('fps')!==60&&$('priority60').checked)priorityMode(false,'fps');
      if(selectedMode()==='manual'){
        // Reuse the negotiated media path and codec for the whole room.
        if(node.distributed){
          $('adaptive').checked=false;$('steadyRate').checked=true;
          codecPicker.value=liveSettings.videoCodec;
          if(!node.directOnly)$('videoRate').value=String(node.profile.kbits);
        }else{
          $('priority60').checked=false;previousQuality=null;
          $('steadyRate').checked=false;codecPicker.value='auto';
        }
      }
      if(selectedMode()==='games')$('fixedGame').checked=!!node.directOnly;
      qualityText();return;
    }
    if(e.target.name==='videoMode'){offerGames=false;return tune();}
    if(e.target===codecPicker){
      if(codecPicker.value!=='auto'){
        $('adaptive').checked=false;
        $('steadyRate').checked=true;
      }
      save();rebalance();listStats();return;
    }
    if(['adaptive','steadyRate'].includes(e.target.id))syncCodec();
    if(e.target.id==='priority60'){
      priorityMode(e.target.checked);
      return tune();
    }
    if($('priority60').checked&&(e.target.id==='adaptive'||e.target.id==='steadyRate'||e.target.name==='fps'&&chosen('fps')!==60)){
      priorityMode(false,e.target.name||e.target.id);
      return tune();
    }
    if(!['videoBudget','videoRate','steadyRate'].includes(e.target.id))return tune();
    // A bandwidth change must not restart capture or change the phone's local preview.
    save();rebalance();listStats();
  };
  $('stats').onclick=()=>{$('details').showModal();drawLiveQuality();listStats();};
  $('done').onclick=()=>$('details').close();
  $('help').onclick=()=>$('info').showModal();
  $('keys').onclick=()=>{
    $('keyAvailability').textContent=hasHost&&!active()?'Эти сочетания включаются при запуске эфира.':$('globalInfo').textContent;
    $('keysHelp').showModal();
  };
  $('keysDone').onclick=()=>$('keysHelp').close();
  $('splash').onclick=()=>{if(stage==='idle'&&!busy())selectSource();};
  $('splash').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('splash').click();}};
  $('dismiss').onclick=()=>$('info').close();
  for(const event of ['resize','playing','loadeddata']) $('video').addEventListener(event,checkPreview);
  window.addEventListener('keydown',keys);
  window.addEventListener('pagehide',()=>{stop();localSession?.close();localSession=null;});
  window.addEventListener('pageshow',hotkeys);

  // Restrict frames at capture time. Never substitute the full source on a crop failure.
  const areas=new Map();
  const canCrop=['VideoFrame','MediaStreamTrackProcessor','MediaStreamTrackGenerator'].every(n=>n in window);
  const display=s=>areas.get(s)?.stream||s;
  function dropCrop(s){
    const item=areas.get(s);
    if(item){areas.delete(s);item.close();}
  }
  function release(s) {
    if(!s)return;
    if(browserChange===vt(s))browserChange=null;
    phone?.release(vt(s));mixer.releaseWindow(vt(s));dropCrop(s);stopTracks(s);
  }
  let shot=null,chosenRect=null,anchor=null,selecting=null;
  function drawSlice() {
    const c=$('slice'),g=c.getContext('2d'),r=chosenRect;
    g.drawImage(shot,0,0,c.width,c.height);
    const ok=!!r&&r.w>=64&&r.h>=64;
    $('applyCrop').disabled=!ok;
    say('rectSize',!r?'Протяните мышью по кадру':fmt(r.w,r.h)+(ok?'':' · минимум 64×64'));
    if(!r)return;
    g.beginPath();g.rect(0,0,c.width,c.height);g.rect(r.x,r.y,r.w,r.h);
    g.fillStyle='rgba(4,8,19,.68)';g.fill('evenodd');
    g.strokeStyle=ok?'#97f3da':'#ff959a';g.lineWidth=Math.max(2,c.width/460);
    g.strokeRect(r.x,r.y,r.w,r.h);
  }
  function point(e){
    const c=$('slice'),r=c.getBoundingClientRect();
    const even=(x,max)=>Math.floor(Math.max(0,Math.min(max,x))/2)*2;
    return {x:even((e.clientX-r.left)*c.width/r.width,c.width),y:even((e.clientY-r.top)*c.height/r.height,c.height)};
  }
  function drag(e){
    if(!anchor||anchor.id!==e.pointerId)return;
    const b=point(e),a=anchor;
    chosenRect={x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};
    drawSlice();
  }
  $('slice').onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    e.currentTarget.setPointerCapture(e.pointerId);anchor={...point(e),id:e.pointerId};drag(e);
  };
  $('slice').onpointermove=drag;
  $('slice').onpointerup=e=>{drag(e);anchor=null;};
  $('slice').onpointercancel=()=>{anchor=null;};
  function forgetShot(){
    anchor=shot=chosenRect=selecting=null;
    $('slice').width=1;$('slice').height=1;
  }
  async function areaEditor(){
    if(busy()||!current()||!pictureOK||(active()&&!pending))return;
    const s=current(),id=epoch;
    const v=document.createElement('video');
    editing=true;render();notice('');
    try {
      v.muted=true;v.srcObject=s;
      await limit(v.play(),3500);
      if(id!==epoch||s!==current())return;
      selecting=s;shot=document.createElement('canvas');
      const c=$('slice');shot.width=c.width=v.videoWidth;shot.height=c.height=v.videoHeight;
      if(!c.width||!c.height)throw new Error('no image');
      shot.getContext('2d').drawImage(v,0,0);
      chosenRect=areas.get(s)?.rect||null;
      drawSlice();$('region').showModal();
    } catch {if(id===epoch)notice('Не удалось получить кадр. Разверните источник и повторите выбор области.');}
    finally {v.srcObject=null;if(id===epoch){editing=false;render();}}
  }
  function cropStream(s,rect,baseWidth,baseHeight){
    const input=new MediaStreamTrackProcessor({track:vt(s),maxBufferSize:1}).readable.getReader();
    const track=new MediaStreamTrackGenerator({kind:'video'});
    track.contentHint=videoHint();
    const writer=track.writable.getWriter();
    let closed=false;
    const item={stream:new MediaStream([track]),rect,baseWidth,baseHeight,close(){
      if(closed)return;
      closed=true;input.cancel().catch(()=>{});writer.abort().catch(()=>{});track.stop();
    }};
    const x0=rect.x/baseWidth,y0=rect.y/baseHeight,x1=(rect.x+rect.w)/baseWidth,y1=(rect.y+rect.h)/baseHeight;
    (async()=>{
      try {
        while(!closed){
          const {done,value:frame}=await input.read();
          if(done)break;
          let cropped;
          try {
            if(closed)break;
            const v=frame.visibleRect;
            if(Math.abs((frame.displayWidth/frame.displayHeight)/(baseWidth/baseHeight)-1)>.012) throw new Error('aspect changed');
            const x=2*Math.ceil((v.x+x0*v.width)/2),y=2*Math.ceil((v.y+y0*v.height)/2);
            const width=2*Math.floor((v.x+x1*v.width+.0001)/2)-x,height=2*Math.floor((v.y+y1*v.height+.0001)/2)-y;
            if(width<2||height<2)throw new Error('empty');
            cropped=new VideoFrame(frame,{visibleRect:{x,y,width,height},displayWidth:width,displayHeight:height});
          }finally{frame.close();}
          try{await writer.write(cropped);}finally{cropped.close();}
        }
      }catch{}finally{
        if(!closed&&areas.get(s)===item) {
          if(s===pending){back();notice('Не удалось сохранить область. Возвращён прежний источник.');}
          else if(s===source)stop('Источник закрыт или изменились пропорции кадра. Для защиты области показ остановлен. Выберите её заново.');
        }
      }
    })();
    return item;
  }
  function setArea(use){
    const s=selecting;
    if(s!==current()||!s||busy()||(active()&&!pending))return;
    const r=chosenRect;
    if(use&&(!r||r.w<64||r.h<64))return;
    try {
      const item=use?cropStream(s,r,shot.width,shot.height):null;
      dropCrop(s);if(item)areas.set(s,item);
      preview(s);notice('');
    }catch {notice('Браузер не смог выделить область. Проверьте предпросмотр перед показом.');}
    $('region').close();forgetShot();render();
  }
  $('region').oncancel=forgetShot;
  $('noCrop').onclick=()=>setArea(false);
  $('backCrop').onclick=()=>{$('region').close();forgetShot();};
  $('applyCrop').onclick=()=>setArea(true);
  $('cropBtn').onclick=areaEditor;

  // Divide the video budget among active viewers. Network/CPU backoff stays
  // individual and can only lower that share. Neither changes source capture.
  const adaptive=(q=settings())=>q.videoMode!=='manual'||q.auto;
  const steadyRoom=()=>!window.frameRoomAndroid&&(adaptiveDirect()||fixedGame()||(!adaptive()&&!distribute()&&$('steadyRate').checked));
  const videoHint=()=>{const {fps,mode}=prefs();return FrameMedia.videoHint(adaptive(),fps,mode);};
  let policyVersion=0;
  const activeCount=()=>[...peers.values()].filter(p=>!p.paused).length;
  const mbps=bps=>(bps/1e6).toLocaleString('ru-RU',{maximumFractionDigits:2})+' Мбит/с';
  function autoBudget(kbits,q=settings()){
    if(adaptiveDirect(q)||fixedGame(q))return Math.ceil(FrameRelayPlan.required(kbits/1000)*2)*1e6;
    return adaptive(q)?2*kbits*1000:Infinity;
  }
  function budget(kbits,q=settings()) {
    const choice=q.videoBudget;
    if(choice==='auto')return autoBudget(kbits,q);
    return choice==='off'?Infinity:Number(choice)*1e6;
  }
  function budgetText(q){
    const {kbits}=prefs(q),total=budget(kbits,q),count=activeCount();
    if(node?node.directOnly:steadyRoom()&&$('target').value!=='link'){
      const need=FrameRelayPlan.required(kbits/1000);
      const slots=Math.floor(total/1e6/need+1e-9);
      return 'С запасом на звук и передачу нужно '+mbps(need*1e6)+' на зрителя.'+
        (slots===Infinity?'':slots?' Мест при этом лимите — '+slots+'.':' Увеличьте лимит или снизьте битрейт.');
    }
    if(!count&&peers.size)return 'Все зрители на паузе.';
    if(!count){
      if(total===Infinity)return 'У каждого зрителя до '+mbps(kbits*1000)+'. Общая скорость растёт с числом зрителей.';
      return 'Лимит делится между активными зрителями. Звук и служебный трафик идут отдельно.';
    }
    return 'Смотрят '+count+' из '+peers.size+' · до '+mbps(profile(0,count,q).maxBitrate)+' каждому · до '+
      mbps(Math.min(count*kbits*1000,total))+' всего по видео.';
  }
  let codecProfile='';
  function describeCodec(p){
    const name=p.videoCodec;
    codecPicker.disabled=!!node||!FrameRelay.supported();
    show('codecChoice',!node);
    if(node){
      codecProfile='';
      const activeCodec=node.lastMeta?.codec;
      say('codecHint',(activeCodec?'В эфире · '+FrameRelayCodec.label(activeCodec)+'. ':'')+
        'Сменить кодек и режим задержки можно перед следующим показом.');
      return;
    }
    const hint={
      auto:'В комнатах используем совместимый формат. Ручной выбор включает стабильный битрейт и отключает автокачество. По ссылке кодек выбирает браузер.',
      h264:'Для разных компьютеров и версий FrameRoom. При отказе видеокарты попробуем программное кодирование.',
      hevc:'На ПК ведущего нужен кодировщик HEVC. Если у зрителя нет поддержки, весь эфир перейдёт на H.264.',
      av1:'Для современных видеокарт. Если у зрителя нет поддержки AV1, весь эфир перейдёт на H.264.',
      vp9:'Может заметно загрузить процессор. Если у зрителя нет поддержки VP9, весь эфир перейдёт на H.264.'
    }[name];
    const key=[name,p.width,p.height,p.fps,p.kbits].join('/');
    if(key===codecProfile)return;
    codecProfile=key;
    say('codecHint',hint);
    if(!['hevc','av1','vp9'].includes(name))return;
    const native=name==='hevc'&&!!window.FrameHevc;
    Promise.all([native||FrameRelayCodec.canSend(name,p),FrameRelayCodec.canReceive(name,p.width,p.height,p.fps)])
      .then(([send,receive])=>{
        if(key!==codecProfile)return;
        const encoder=native?'Кодирование через Windows. Запустите тест для проверки.':
          send?'Кодирование доступно.':'Кодирование недоступно, выберем H.264.';
        say('codecHint',encoder+' '+(receive?'': 'На этом ПК нет декодера для просмотра. ')+
          (send?hint:''));
      });
  }
  function qualityText() {
    const q=readQuality(),p=prefs(q);
    describeCodec(p);
    const reduced=Array.from(peers.values()).filter(p=>!p.paused&&p.level>0).length;
    say('autoLabel',adaptive(q)&&reduced?'Авто · снижено для '+reduced:'Автокачество');
    const {height,width,fps,kbits,mode,adaptiveQuality}=p;
    const relay=distribute(),manual=relay||!adaptive(q);
    const custom=mode==='manual';
    const fixed=fixedGame(q);
    show('fixedGameBox',q.videoMode==='games'&&canFixGame()&&(!node||node.directOnly));
    $('fixedGame').disabled=!!node||!!social?.viewing();
    show('manualVideo',custom);show('fastBox',custom&&!node);
    say('manualSummary',chosen('height')+'p · '+chosen('fps')+' FPS');
    const summary=custom?(node?'Выберите разрешение, частоту кадров и битрейт.':'Выберите разрешение, частоту кадров и кодек.')+
      (!relay&&adaptive(q)?' Отключите автокачество, чтобы задать битрейт.':''):
      'До '+width+'×'+height+' · '+fps+' FPS · '+mbps(relay||node?.directOnly||fixed||adaptiveQuality?kbits*1000:profile(0,activeCount(),q).maxBitrate)+'. '+
      (adaptiveQuality?'Один поток для всех зрителей. При длительных задержках снижаем битрейт и разрешение. Когда связь улучшится, вернём качество.':
        relay?'Один поток для всех зрителей. Нужен запас скорости для раздачи.':
        fixed||node?.directOnly?'Один кодировщик на всех. Каждый зритель получает видео напрямую от вас.':
        mode==='games'?'При нагрузке сначала снизим битрейт, потом разрешение, чтобы сохранить плавность.':
        'Сохраняем чёткость мелких деталей и субтитров.');
    say('modeSummary',summary+(social?.viewing()?' Режим можно сменить до начала показа.':''));
    const steady=node?!!node.distributed:relay||steadyRoom()&&$('target').value!=='link';
    const savedRate=custom&&manual&&Number($('videoRate').value);
    const recommended=custom?profileRate(height,fps):kbits;
    show('quickRate',!!savedRate);
    if(savedRate){
      $('quickRate').classList.toggle('warn',kbits<recommended);
      say('quickRateText',(steady?'Цель':'Лимит на зрителя')+' · '+mbps(kbits*1000)+' (вручную)');
      show('useProfileRate',!node&&recommended!==kbits);
      say('useProfileRate','По профилю · '+mbps(recommended*1000));
    }
    $('priority60').disabled=!!(node&&!node.distributed)||!!social?.viewing()||!FrameRelay.supported();
    show('codecCheck',desktop&&!source&&!node&&!social?.viewing()&&FrameRelay.supported());
    if(!FrameRelay.supported())say('priorityHint','В этой системе недоступен видеорежим WebCodecs.');
    show('steadyBox',!relay&&!adaptive(q)&&(!node||node.directOnly));
    $('steadyRate').disabled=!!node;
    $('videoRate').disabled=$('videoBudget').disabled=!!node?.distributed&&!node.directOnly;
    show('rateBox',manual);show('rateHint',manual);
    say('rateLabel',steady?'Целевой битрейт':'Предел на зрителя');
    say('profileRate','По профилю · '+mbps(recommended*1000));
    say('rateHint',relay&&node?'При раздаче через зрителей сохраняется битрейт текущего эфира.':steady?
      'На статичном экране трафик может быть ниже. При перегрузке возможны пропуски кадров.':
      'WebRTC может снизить скорость. Стабильный битрейт доступен при запуске нового показа в комнате или для друзей.');
    say('budgetAuto',adaptive(q)?'Авто · '+mbps(autoBudget(FrameQuality.presets[q.videoMode]?.kbits??kbits,q)):'Авто · без лимита');
    say('budgetHint',budgetText(q));
    say('qualityModeHint',node?.directOnly?'Для автокачества выберите «Игры» 1080p, «Видео» или «Экономный».':adaptive(q)
      ?(fps===60?'При нагрузке сначала снизим битрейт или разрешение, сохраняя цель 60 FPS.':'Если связь ухудшится, качество снизится только у этого зрителя.')
      :'Ручной режим · '+height+'p, '+fps+' кадр/с.');
    liveQualityControls(q);
  }
  function profile(level,count=activeCount(),q=settings()) {
    const selected=prefs(q),share=Math.floor(budget(selected.kbits,q)/Math.max(1,count));
    return FrameMedia.videoProfile(selected,level,share);
  }
  function rebalance(){
    policyVersion++;
    for(const [id,p] of peers){
      p.bad=p.good=0;delete p.feedback;
      p.after=Date.now()+3600;
      syncPeer(node,id,p);
    }
    qualityText();drawLiveQuality();
  }
  async function syncPeer(sdk,id,p){
    if(sdk?.distributed)return;
    const version=policyVersion;
    p.checkAt=Date.now()+3500;
    try {
      const sender=sdk.connections.get(id)?.publisher?.pc?.getSenders().find(s=>s.track?.kind==='video');
      if(!sender)return;
      const params=profile(adaptive()?p.level:0);
      if(sdk instanceof FrameMedia.Publisher)params.active=!p.paused;
      const mode=await FrameMedia.setVideo(sender,params,adaptive(),prefs().mode);
      if(version===policyVersion&&sdk===node&&peers.get(id)===p)p.mode=mode;
    }catch {if(version===policyVersion&&sdk===node&&peers.get(id)===p)p.mode=null;}
  }
  async function renewMedia(sdk){
    const version=policyVersion;
    try {await sdk.updatePublisherMedia({media:encoding(),adaptive:adaptive(),profile:prefs()});}
    finally {
      if(sdk===node&&policyVersion===version)
        await Promise.all([...peers].map(([id,p])=>syncPeer(sdk,id,p)));
    }
  }
  function resetAdaptation(){
    policyVersion++;
    for(const p of peers.values()) {
      p.level=0;p.bad=p.good=0;p.after=Date.now()+5700;p.checkAt=0;delete p.mode;delete p.feedback;
    }
    qualityText();
  }
  async function adapt(id,p,report) {
    if(!adaptive()||p.adjusting||!active()||held()||editing||p.after>Date.now())return;
    const v=report.find(x=>x.type==='outbound-rtp'&&x.kind==='video'&&x.connectionType==='publisher');
    const last=prior.get(id);
    const source=report.find(x=>x.type==='media-source'&&x.kind==='video'&&(!v?.mediaSourceId||v.mediaSourceId===x.id));
    const load=FrameMedia.videoLoad(v,last,source,profile(p.level).maxFramerate);
    if(!load||(!load.encoded&&!load.stalled)||p.recovering||v.timestamp-last.timestamp>3000){
      p.bad=p.good=0;return;
    }
    const r=report.find(x=>x.type==='remote-inbound-rtp'&&x.kind==='video'&&(!x.localId||x.localId===v.id));
    const next=FrameMedia.adaptVideo({profile:prefs(),peer:p,video:v,last,load,remote:r,report});
    if(p.level===next) return;
    const sdk=node,pc=sdk.connections.get(id)?.publisher?.pc;
    const sender=pc?.getSenders().find(s=>s.track?.kind==='video');
    if(!sender)return;
    const version=policyVersion;
    p.adjusting=true;
    try {
      const mode=prefs().mode;
      await FrameMedia.setVideo(sender,profile(next),true,mode);
      if(version===policyVersion&&sdk===node&&peers.get(id)===p&&adaptive()&&!editing){
        // Give bitrate reduction a full sample to take effect, but avoid
        // waiting four extra seconds on each step during a game freeze.
        const settle=next>p.level&&mode==='games'?1500:4000;
        p.level=next;p.bad=p.good=0;p.after=Date.now()+settle;qualityText();
      }
    }catch {if(version===policyVersion)p.after=Date.now()+6000;}
    finally {p.adjusting=false;}
  }

  let localKeys=null,localSession=null;
  const hasHost=!window.frameRoomPwa&&location.hostname==='127.0.0.1'&&location.protocol==='http:';
  function hotkeys(){
    if(!hasHost) {
      say('globalInfo','Для клавиш поверх игры откройте «FrameRoom.exe» из папки приложения.');
      return;
    }
    if(!localSession){
      localSession=new EventSource('./session');
      localSession.onerror=()=>say('globalInfo','Помощник Windows недоступен. Перезапустите «FrameRoom.exe» после эфира.');
    }
    if(!active()){
      localKeys?.close();localKeys=null;
      say('globalInfo','Во время эфира по всей Windows работают Ctrl + Shift + F8 для звука, F9 для паузы и F10 для завершения. Для всех трёх удерживайте Ctrl + Shift.');
      return;
    }
    if(localKeys)return;
    const events=localKeys=new EventSource('./hotkeys');
    events.onerror=()=>{if(localKeys===events)say('globalInfo','Нет связи с глобальными клавишами. Управляйте показом из панели.');};
    events.onmessage=e=>{
      if(localKeys!==events||!active())return;
      if(e.data.startsWith('ready=')){
        const keys=e.data.slice(6);
        const names=['F8 — звук','F9 — пауза','F10 — завершить'];
        const actions=names.map((name,i)=>name+(keys[i]==='1'?'':' (занято)'));
        say('globalInfo','Глобальные сочетания с Ctrl + Shift. '+actions.join(', ')+'.');
        if(keys!=='111')notice('Часть глобальных клавиш занята. Проверьте доступные сочетания в справке.');
      }else if(e.data==='stop')stop();
      else if(!busy()&&!pending){
        if(e.data==='pause')pause();
        if(e.data==='audio')toggleSound();
      }
    };
  }
  $('playerInfo').onclick=()=>$('playerHelp').showModal();
  $('closePlayerHelp').onclick=()=>$('playerHelp').close();

  gallery=FrameSources.setup(selectSource,render,()=>areas.has(current()));
  mixer=window.createFrameMixer({
    context:()=>{createAudio();return audio;},
    surface:()=>kind(source)||mode,
    hasSource:()=>!!source,redraw:render,
    embedded:()=>!!at(source)||(!source&&mode==='browser'&&$('sourceAudio').checked),
    dropEmbedded:()=>{
      if(source)for(const t of source.getAudioTracks()){t.stop();source.removeTrack(t);}
      audio?.input?.disconnect();
    },
    blocked:()=>busy()||!!pending||!!social?.viewing(),
    change:()=>{notice('');routeAudio(source);render();},
    notify:notice,guarded:()=>mixGuard,
    review:open=>{
      clearTimeout(guardTimer);
      if(open&&active()&&kind(source)==='monitor'){
        mixGuard=true;applyGate();render();
      }else if(!open&&mixGuard){
        // The window list must be gone before the next shared monitor frame.
        guardTimer=setTimeout(()=>{mixGuard=false;applyGate();render();},200);
      }
    }
  });
  phone=window.createPhone({
    refresh:updateSource,
    allowed:picker=>hasHost&&!busy()&&!social.joining()&&(
      picker&&projection?shareReview&&!pending&&(active()?privacyGuard&&kind(source)!=='phone':stage==='idle'):
      stage==='idle'&&!social.viewing()),
    share:picker=>projection?projection.phoneReady(picker):picker?selectSource('phone'):social.sharePhone(),
    receiver:picker=>{
      if(projection)return projection.phoneWindow(picker);
      if(!picker)return social.shareReceiver();
      mode='window';mixer.surfaceChanged(mode);$('sourceAudio').checked=false;notice('');render();
    }
  });
  // A second set of controls for the same capture session. Only the panel
  // owns tracks, the privacy gate, the audio graph and the publisher. The
  // messenger never receives a MediaStream or a desktop capture capability.
  function shareState(){
    const cur=current(),q=settings(),p=node?.currentQuality??prefs(q);
    return {desktop,stage,kind:kind(cur),active:active(),pending:!!pending,busy:busy(),byLink:!!invite&&active()&&!social?.active(),
      phoneAvailable:hasHost,phoneSource:phone.has(vt(source)),
      phoneName:phone.has(vt(cur))?phone.platform():'',phoneListening:phone.listening(),
      paused:stage==='paused',held:held(),hidden:hiddenPreview,ready:pictureOK,
      sound:soundEnabled(),hasSound:hasSound(cur),browser:cur&&mixer.browserChoice(vt(cur),!!pending),
      quality:q.videoMode,height:p.height,fps:p.fps,rate:node?.distributed?p.kbits:0,since:liveSince,viewers:peers.size,
      error:$('alert').hidden?'':$('alert').textContent};
  }
  // Read-only planning for the Lumo editor. Use the same budget, supported
  // rates and encoder validation as the classic panel, without writing its DOM.
  function shareQualityInfo(value=settings()){
    const before=settings(),manual=typeof value!=='string',q={...before};
    const relay=node?!!node.distributed&&!node.directOnly:distribute();
    const supported=FrameRelay.supported(),rtp=supported&&!!window.FrameRelayRtp?.supported();
    const accept=(id,v)=>Array.from($(id).options).some(o=>o.value===v);
    if(!manual){
      if(!Object.hasOwn(videoModes,value)||value==='manual')throw Error('Выберите профиль качества.');
      q.videoMode=value;
      if(value==='games'&&node)q.fixedGame=!!node.directOnly;
    }else{
      if(!value||!Object.hasOwn(videoModes,value.videoMode)||!accept('videoBudget',value.videoBudget))
        throw Error('Проверьте режим и общую скорость отдачи.');
      q.videoMode=value.videoMode;
      if(!relay)q.videoBudget=value.videoBudget;
      if(value.videoMode==='manual'){
        if(!(window.FrameAndroid?[480,720,1080]:[720,1080,1440]).includes(value.height)||
           !(window.FrameAndroid?[15,30,60]:[30,60]).includes(value.fps)||
           !accept('videoRate',value.videoRate)||!accept('videoCodec',value.videoCodec))throw Error('Проверьте параметры видео.');
        q.height=value.height;q.fps=value.fps;
        q.auto=!relay&&!node?.directOnly&&!!value.auto;
        q.steady=node?!!node.distributed:relay||supported&&!q.auto&&!!value.steady;
        q.videoRate=relay&&node?String(node.profile.kbits):value.videoRate;
        q.priority60=!!value.priority60&&q.steady&&q.fps===60;
        q.previousQuality=null;
        if(!node){
          q.fast=!!value.fast;
          q.videoCodec=q.steady?value.videoCodec:'auto';
        }
      }
    }
    const p=prefs(q),target=captureProfile(q);
    const encoded=node?!!node.distributed:relay||adaptiveDirect(q)||fixedGame(q)||q.videoMode==='manual'&&!q.auto&&q.steady;
    const total=relay?(node?.limit??FrameRelaySettings.hostLimit()):budget(p.kbits,q)/1e6;
    let problem='';
    if(node&&active()&&qualityChanged(q)&&!applying)problem=livePlan(draftSettings(q)).problem;
    else if(!node&&encoded){
      const need=FrameRelayPlan.required(p.kbits/1000);
      if(!supported)problem='Кодирование WebCodecs недоступно. Выберите обычный режим WebRTC.';
      else if(total<need)problem='Для одного зрителя нужно от '+mbps(Math.ceil(need*100)*10000)+'. Увеличьте отдачу или уменьшите битрейт.';
    }
    const rate=encoded?p.kbits:profile(0,activeCount(),q).maxBitrate/1000;
    return {q,problem,encoded,relay,supported,rtp,live:active(),total,rate,
      codec:node?.lastMeta?.codec?FrameRelayCodec.label(node.lastMeta.codec):'',
      height:target.height,fps:target.fps,goal:p.kbits,actualHeight:p.height,
      automatic:!!p.adaptiveQuality||!encoded&&adaptive(q),fast:p.fast,priority:p.priority60,
      recommended:profileRate(target.height,target.fps)};
  }
  async function shareQuality(value){
    if(busy()||pending||node&&!active())throw Error('Дождитесь завершения выбора источника.');
    if(!active()&&!shareReview)throw Error('Откройте выбор источника.');
    const plan=shareQualityInfo(value);
    if(plan.problem)throw Error(plan.problem);
    const before=settings(),q=plan.q;
    if(JSON.stringify(q)===JSON.stringify(before))return plan;
    if(active()){
      const sdk=node,ticket=epoch;
      restoreQuality(q);
      try{await applyLiveQuality();}
      finally{if(liveSettings)restoreQuality(liveSettings);}
      if(sdk!==node||ticket!==epoch||!active())throw Error('Показ уже завершён.');
      if(qualityError||qualityChanged(q))throw Error(qualityError||'Не удалось изменить качество.');
    }else{
      const id=epoch,old=captureProfile(before),next=captureProfile(q);
      if(source&&(old.height!==next.height||old.fps!==next.fps)){
        editing=true;render();
        try{await tuneCapture(q);}
        catch{
          if(id===epoch&&source)try{await tuneCapture(before);}catch{}
          throw Error('Источник не принял параметры. Проверьте разрешение и частоту кадров.');
        }finally{if(id===epoch){editing=false;render();}}
      }
      if(id!==epoch||!shareReview)throw Error('Выбор источника закрыт.');
      if(source)hintTracks(q);
      restoreQuality(q);save();render();
    }
    return shareQualityInfo();
  }
  async function resetSelection(){
    if(!shareReview||busy())return;
    if(pending)return back();
    if(stage!=='ready')return;
    epoch++;window.FrameNativePreview?.clear();
    mixer.reset();release(source);source=null;destroyAudio();
    $('video').srcObject=null;pictureOK=false;stage='idle';notice('');render();
  }
  function cancelSelection(){
    if(!shareReview)return;
    shareReview=false;shareRequest++;
    if($('phoneBox').open)phone.close();
    if(!active()||pending&&replacing||window.FrameAndroid&&vt(source)?.readyState==='ended'){stop();return;}
    if(picking)opening?.abort();
    if(pending&&!replacing)back();
    shield(false);
  }
  window.FrameLumoShare={
    state:shareState,
    project(ui){
      projection=ui;
      window.FrameNativePreview?.project(ui);
      window.FrameLumoWatch?.project(ui);
    },
    openPhone:()=>phone.openPicker(),
    phoneMonitor:on=>{phone.monitor(on);projection?.changed();},
    begin(callSid,fromPhone=false){
      if(shareReview||busy()||social.viewing()&&!social.sameCallViewer(callSid)||social.joining()||
          (fromPhone?!phone.approved():phone.active()&&!(active()&&phone.has(vt(source))))||
          !active()&&stage!=='idle')return false;
      shareReview=true;notice('');
      if(active())shield(true);
      else{mixer.reset();muted=true;}
      return true;
    },
    protect:shield,reset:resetSelection,cancel:cancelSelection,
    async pick(requested,item,audioOn,quality,screenOptions){
      if(!shareReview||busy()||pending||!['window','monitor','browser','phone'].includes(requested))return false;
      const ticket=shareRequest;
      if(requested==='phone'){
        // Transfer synchronously from the preview that was just confirmed.
        // Retuning comes later, after the recipient has been selected.
        if(!phone.approved())return false;
      }else if(!active()){
        if(stage!=='idle')return false;
        mode=requested;mixer.surfaceChanged(mode);
        if(quality!==videoMode())await shareQuality(quality);
        if(ticket!==shareRequest||!shareReview)return false;
      }
      await selectSource(requested,item,audioOn===true,screenOptions);
      return ticket===shareRequest&&!!(active()?pending:source);
    },
    async browserSound(){
      if(!shareReview||busy()||!(pending||stage==='ready'))return;
      await chooseBrowserSound('all');
    },
    async configureSound(on){
      if(!shareReview||busy()||!(pending||stage==='ready'))return;
      const s=current(),track=vt(s),surface=kind(s),ticket=shareRequest,id=epoch;
      if(surface==='browser')return;
      editing=true;render();
      try{
        mixer.releaseWindow(track);
        if(surface==='monitor')mixer.prepareScreen(track,on,false);
        if(surface==='window'&&on){
          const warning=await mixer.prepareWindow(track);
          if(ticket!==shareRequest||s!==current())return;
          if(warning)notice(warning);
        }
        if(s===source){
          await mixer.follow(track);
          if(ticket===shareRequest&&s===source)routeAudio(s);
        }
      }finally{
        if(id===epoch){editing=false;render();}
      }
    },
    copyShareLink(since){
      if(!invite||since!==liveSince||!active()||pending||busy()||social.active()||social.private())return;
      return copy();
    },
    async publishLink(key,quality,sound){
      if(!shareReview||busy()||active()||stage!=='ready'||!pictureOK||!social.selectedLink(key))return false;
      const ticket=shareRequest;
      if(videoMode()!==quality)await shareQuality(quality);
      if(ticket!==shareRequest||!shareReview||busy()||active()||!social.selectedLink(key))return false;
      muted=!sound||!hasSound(source);
      await start();
      if(ticket!==shareRequest||!active()||!invite||social.active())return false;
      shareReview=false;shield(false);render();return true;
    },
    async publish(key,quality,sound,callSid){
      if(!shareReview||busy())return false;
      const ticket=shareRequest;
      if(!active()){
        if(stage!=='ready'||!pictureOK)return false;
        if(videoMode()!==quality)await shareQuality(quality);
        if(ticket!==shareRequest)return false;
        // Re-check the authenticated target after any asynchronous retune.
        // An invite-only show must never fall back to a link or public room.
        const selected=social.selected();
        const expected=callSid?selected?.id==='voice'&&selected.voiceSid===callSid:selected?.id==='personal';
        if(!expected||selected.roomKey!==key||selected.open)
          throw Error('Проверьте получателей показа.');
        muted=!sound||!hasSound(source);
        await start();
      }else{
        if(!pending||!pictureOK)return false;
        // Keep the replacement silent until the previously approved input
        // has been detached and the new source's audio plan is in force.
        muted=true;
        await commit();
        if(ticket!==shareRequest||pending||!active())return false;
        muted=!sound||!hasSound(source);
        applyGate();
        if(videoMode()!==quality)await shareQuality(quality);
      }
      if(ticket!==shareRequest||!active())return false;
      shareReview=false;shield(false);render();return true;
    },
    quality:shareQuality,qualityInfo:shareQualityInfo,
    stop:()=>stop(),pause,
    reveal(){if(active()&&!pending){hiddenPreview=!hiddenPreview;render();}},
    sound:toggleSound
  };
  social=window.setupCircle({render,busy,copy,
    voiceActive:on=>{
      if(window.frameRoomVoice&&window.chrome?.webview)return;
      externalVoice=on;applyGate();updateSource();
    },kind:()=>kind(source)||mode,phoneReady:phone.ready,
    configure:m=>{
      if(m==='phone'){selectSource('phone');return;}
      mode=m;if(!source)mixer.surfaceChanged(m);notice('');render();
    },confirmStop,stop:()=>stop('Показ остановлен. Доступ закрыт.')});
  const updateIdle=()=>stage==='idle'&&!busy()&&!phone.active()&&!shareReview&&!$('shareSheet').open&&!$('mixBox').open&&
    !social.viewing()&&!social.joining()&&!social.talking();
  // Take the final snapshot only after the signed package is ready. No
  // capture, tokens, or screen identifiers are written to browser storage.
  function updateSnapshot(){
    if(busy()||pending||social.talking()||$('mixBox').open||mixGuard||privacyGuard)return null;
    if(social.viewing())return social.updateSnapshot();
    if(!active())return null;
    const room=social.updateSnapshot(),native=FrameSources.info(vt(source));
    if(social.active()&&!room)return null;
    const surface=kind(source);
    if(!room||!native?.continuity||!['monitor','window'].includes(surface)){
      return {role:'manual',surface,link:!room,expires:Date.now()+75000};
    }
    const area=areas.get(source);
    return {...room,media:{surface,continuity:native.continuity,paused:stage==='paused',
      gain:Number($('gain').value),muted,audio:mixer.updateAudio(),quality:prefs(),
      area:area?{rect:area.rect,w:area.baseWidth,h:area.baseHeight}:null}};
  }
  async function interruptUpdate(saved){
    const before=epoch;
    if(saved.role!=='manual')await social.interruptUpdate();
    // Ending a broadcast manually (including the emergency hotkey) always
    // wins over an in-flight attempt to resume it.
    if(before!==epoch||busy()||pending||saved.role!=='viewer'&&!active())throw Error('changed');
    if(active())stop();
  }
  async function restoreUpdate(saved){
    if(!saved||saved.expires<=Date.now()||saved.role==='manual'){
      social.flash('Обновление установлено',saved?.link?'Создайте новый показ по ссылке.':
        'Подключите телефон или выберите источник заново. Экран пока не передаётся.');
      return false;
    }
    if(saved.role==='viewer')return social.restoreUpdate(saved);
    const m=saved.media;
    let ownsSource=false;
    try{
      if(saved.role!=='host'||!['monitor','window'].includes(m?.surface)||!m.continuity||
        !await social.restoreUpdate(saved))throw Error('room');
      const valid=()=>Date.now()<saved.expires&&!social.viewing()&&!busy()&&!phone.active()&&
        social.preparingUpdate(saved.session)&&!$('shareSheet').open&&!$('pinBox').open;
      if(stage!=='idle'||!valid())throw Error('changed');
      const item=await FrameSources.restore(m.surface,m.continuity);
      if(stage!=='idle'||!valid()||!item)throw Error('source');
      const quality=prefs();
      if(quality.mode!==(m.quality.mode??'manual')||
        ['height','fps','kbits','fast','priority60','videoCodec'].some(k=>quality[k]!==m.quality[k]))throw Error('profile');
      mode=m.surface;
      $('autoWindow').checked=m.audio.type==='window';
      if(mode==='monitor')$('screenAudio').checked=m.audio.type==='screen'&&$('screenAudio').checked;
      muted=!!m.muted;$('gain').value=String(m.gain);
      ownsSource=true;
      await selectSource(mode,item);
      if(stage!=='ready'||!valid()||FrameSources.info(vt(source))?.continuity!==m.continuity)throw Error('capture');
      const audioRestored=mixer.restoreAudio(m.audio);
      if(!audioRestored)muted=true;
      if(m.area){
        const {rect,w,h}=m.area;
        if(!canCrop||!(w>0&&h>0&&rect.x>=0&&rect.y>=0&&rect.w>=64&&rect.h>=64&&
          rect.x+rect.w<=w&&rect.y+rect.h<=h))throw Error('crop');
        areas.set(source,cropStream(source,rect,w,h));
        preview(source);
      }
      for(let n=0;n<100&&!pictureOK&&stage==='ready';n++)await delay(50);
      if(!valid()||stage!=='ready'||!pictureOK||!!m.area!==areas.has(source))throw Error('preview');
      await start(m.paused===true);
      if(!active())throw Error('start');
      social.flash('Показ восстановлен',!audioRestored?'Звук выключен. Проверьте источник в микшере.':
        m.paused?'Показ остаётся на паузе.':'Зрители подключаются повторно.');
      return true;
    }catch{
      social.cancelRestore();
      if(ownsSource&&stage==='ready')stop();
      social.flash('Показ не возобновлён','Проверьте комнату и выберите прежний источник заново. Экран не передаётся.');
      return false;
    }
  }
  const restartSafe=()=>window.FrameLumoCanRestart?.()!==false;
  if(hasHost)window.setupUpdates({
    idle:()=>updateIdle()&&restartSafe(),inCall:()=>social.talking(),
    snapshot:()=>restartSafe()?updateSnapshot():null,interrupt:interruptUpdate,restore:restoreUpdate,
    notify:social.notifyUpdate,flash:social.flash
  });
  hotkeys();
  render();
})();
