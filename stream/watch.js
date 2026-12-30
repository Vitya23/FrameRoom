(()=>{
  'use strict';
  const host=document.createElement('div');host.id='roomWatch';document.getElementById('watchMedia').append(host);
  const shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML=`<link rel="stylesheet" href="stream/watch.css?v=7"><section id="theater" hidden>
  <video id="film" playsinline autoplay></video>
  <div id="top"><span id="state">Подключение</span><span id="elapsed" title="Время просмотра">00:00:00</span><b id="showTitle"></b><span id="visitors" title="Зрители"><svg viewBox="0 0 24 24"><path d="M2 12Q12-4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span id="watchCount"></span></span></div>
  <div id="center"><div id="notice" role="status">Ждём видео…</div><button id="unlock" hidden>Включить звук</button></div>
  <div id="hud">
    <button id="mute" aria-label="Звук" title="Звук (M)"><svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3Z"/><path id="waves" d="M16 8q4 4 0 8m3-11q7 7 0 14"/></svg></button>
    <input type="range" id="volume" min="0" max="100" value="100" aria-label="Громкость"><output id="vol" for="volume">100%</output>
    <span id="resolution" hidden><span id="watchSize"></span> <span id="watchFps"></span> <span id="watchLatency" hidden>Низкая задержка</span></span>
    <button id="engine" type="button" hidden>D3D11</button>
    <button id="leave" title="Выйти из эфира" aria-label="Выйти из эфира"><svg viewBox="0 0 24 24"><path d="M11 4H5v16h6m5-13 5 5-5 5m5-5H10"/></svg></button>
    <button id="pip" title="Поверх окон" aria-label="Поверх окон"><svg viewBox="0 0 24 24"><path d="M9 19H3V4h18v5"/><rect x="12" y="12" width="10" height="8" rx="1"/></svg></button>
    <button id="full" title="На весь экран (F)" aria-label="На весь экран"><svg viewBox="0 0 24 24"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg></button>
  </div>
</section>`;
  const local=document.createElement('button');
  local.id='localPause';local.title='Пауза у меня';
  shadow.getElementById('hud').prepend(local);
  let done=null,began=null,stopped=false;
  const $=id=>shadow.getElementById(id),v=$('film'),screen=$('theater');
  const relay=document.createElement('div'),route=document.createElement('span'),decline=document.createElement('button');
  relay.id='distribution';relay.hidden=true;decline.type='button';decline.textContent='Не раздавать';
  decline.title='Перестать помогать в этой комнате. Если свободной отдачи мало, часть зрителей может отключиться.';
  decline.onclick=()=>sdk?.stopHelping?.();
  relay.append(route,decline);screen.append(relay);
  let sdk=null,media=null,timer,idle,fail,paused=false,playing=false,low=false;
  let player=null,native=null,placement=null,layoutFrame=0,allowNative=true;
  let projection=null;
  const engine=$('engine');
  const dimensions=()=>native?native.width+'×'+native.height:v.videoWidth?v.videoWidth+'×'+v.videoHeight:'';
  // The native child stays within the theatre. Clip out the web controls
  // while visible, without resizing the swap chain or zooming the picture.
  function layout(){
    layoutFrame=0;
    if(!native||!player)return;
    const r=screen.getBoundingClientRect(),zoom=window.devicePixelRatio||1;
    if(projection){
      const area=!screen.hidden&&!paused&&!stopped&&!recovering&&!routePending&&
        !document.querySelector('dialog[open]')&&projection.viewport('watch');
      player.place(area?area.map(n=>Math.round(n*zoom)):null);
      return;
    }
    const quiet=screen.classList.contains('quiet');
    if(screen.hidden||!r.width||!r.height||paused||stopped||recovering||routePending||
        document.querySelector('dialog[open]')||
        (document.fullscreenElement&&document.fullscreenElement!==host&&shadow.fullscreenElement!==screen&&
          document.fullscreenElement!==document.documentElement))
      return player.place(null);
    const top=Math.max(0,-r.top,quiet?0:(!relay.hidden?relay:$('state')).getBoundingClientRect().bottom-r.top+6);
    const hudTop=(copyHint.textContent?copyHint:$('mute')).getBoundingClientRect().top;
    const bottom=Math.max(0,r.bottom-innerHeight,quiet?0:r.bottom-hudTop+6);
    if(r.height<=top+bottom+4)return player.place(null);
    player.place([r.left,r.top,r.width,r.height,top,bottom].map(n=>Math.round(n*zoom)));
  }
  function resize(){if(native&&!layoutFrame)layoutFrame=requestAnimationFrame(layout);}
  function bindNative(session,watchStartup){
    if(!session.distributed||!session.sink||!window.FrameNativePlayer)return;
    const watch=new ResizeObserver(resize);
    const modals=new MutationObserver(resize);
    watch.observe(screen);watch.observe(relay);
    modals.observe(document.body,{attributes:true,subtree:true,attributeFilter:['open']});
    window.addEventListener('scroll',resize,true);
    window.addEventListener('resize',resize);
    document.addEventListener('fullscreenchange',resize);
    placement=()=>{
      watch.disconnect();modals.disconnect();window.removeEventListener('scroll',resize,true);
      window.removeEventListener('resize',resize);document.removeEventListener('fullscreenchange',resize);
      cancelAnimationFrame(layoutFrame);layoutFrame=0;
    };
    function updateButton(){
      const on=!!native;
      engine.hidden=!on&&!['h264','hevc'].includes(FrameRelayCodec.family(session.sink.codec));
      engine.textContent=on?'D3D11':'Web';
      engine.setAttribute('aria-pressed',String(on));
      engine.title=on?'Direct3D 11 · перейти на обычный плеер для режима поверх окон':'Включить Direct3D 11';
      $('pip').hidden=on||!document.pictureInPictureEnabled;
      projection?.changed();
    }
    const changed=s=>{
      if(sdk!==session)return;
      if(s!==native){
        native=s;resetMeter();updateButton();
        if(s){
          if(!media.getAudioTracks().length)$('unlock').hidden=true;
          $('visitors').before($('unlock'));
        }else $('center').append($('unlock'));
        const track=session.sink.track;
        if(s&&media.getVideoTracks().includes(track))media.removeTrack(track);
        if(!s&&!media.getVideoTracks().includes(track))media.addTrack(track);
        if(!stopped&&!paused&&(!s&&!player.sleeping||media.getAudioTracks().length))tryPlay(session);
        if(!s){$('watchLatency').textContent='Низкая задержка';tuneReceivers(session,true);}
        label();resize();
      }
      if(!s||!s.shown)return;
      if(!s.started){
        s.started=true;started();resize();
      }
      if(!s.audioTarget||Math.abs(s.audioTarget-s.delay)>=4){
        s.audioTarget=s.delay;tuneReceivers(session);
      }
      $('watchLatency').textContent='Буфер '+s.delay+' мс';
    };
    player=new FrameNativePlayer(session.sink,{changed,motion:()=>projection?projection.motion():controls(),fullscreen:()=>$('full').click(),
      resume:()=>{watchStartup();if(!stopped&&!paused)session.keyframe();},
      failed:()=>{updateButton();engine.title='Direct3D 11 недоступен. Повторить попытку';session.keyframe();}});
    player.enabled=allowNative;
    engine.onclick=()=>{
      if(sdk!==session||stopped||paused||document.pictureInPictureElement)return;
      allowNative=player.enabled=!native;
      session.sink.reset();session.keyframe();controls();
    };
    player.updateButton=updateButton;
  }
  let meter=null,recovering=false,routePending=false;
  const resolution=$('resolution'),fps=$('watchFps');
  // This diagnostic stays in memory. Only a click copies a numeric summary,
  // with relative times and no IDs, addresses, frame contents or room names.
  let copiedTimer;
  const copyHint=document.createElement('span');
  copyHint.id='copyHint';copyHint.setAttribute('role','status');resolution.after(copyHint);
  function enableCopy(on){
    if(on){
      resolution.setAttribute('role','button');resolution.tabIndex=0;
      resolution.setAttribute('aria-label','Скопировать статистику за 30 секунд');
    }else{
      for(const k of ['role','tabindex','aria-label'])resolution.removeAttribute(k);
      clearTimeout(copiedTimer);copyHint.textContent='';
    }
  }
  resolution.onkeydown=e=>{
    if(['Enter',' '].includes(e.key)&&!e.repeat){e.preventDefault();resolution.click();}
  };
  function hint(text){
    copyHint.textContent=text;resize();
    if(text)projection?.tell(text);
    clearTimeout(copiedTimer);copiedTimer=setTimeout(()=>{copyHint.textContent='';resize();},2200);
  }
  function relayRows(session,h){
    const rows=['FrameRoom · '+dimensions()+' · '+FrameRelayCodec.label(session.sink?.codec)+
      (native?' · Direct3D 11 · целевое смещение '+native.delay+' мс · макс. интервал вывода '+Math.max(...h.map(x=>x.outputGap||0))+' мс':'')+
      ' · цель '+number(session.kbits/1000,1)+' Мбит/с · '+h.at(-1).transport,
      'с от конца | FPS метки/приём/декодер/'+(native?'вывод DXGI':'экран/на отрисовку')+' | Мбит/с фрагменты/видео | изменение задержки, мс | с последнего приёма, мс | пропуски номеров/неполные/из них по времени/ожидание ключа/очередь/ошибки проверки/перегрузка декодера/пропуски плеера | разрывы/кадров запрошено повторно/кадров восстановлено/запросы ключа | макс. интервал меток/приёма в JS'+(native?'/вывода DXGI':'')+', мс'+
      ' | RTP отправлено NACK/получено повторных пакетов (RTX) | джиттер/среднее время в буфере RTP/макс. интервал приёма RTP, мс | самая долгая задача главного потока зрителя (от 50 мс) | самый крупный кадр, КиБ'+
      ' | разрывы от 2 кадров/из них сверх лимита/лимит частоты/канал занят или недоступен/отказ отправителя/тайм-аут/ключевой кадр вместо повтора'];
    for(const s of h){
      const t=s.timing;
      rows.push([number((s.at-h.at(-1).at)/1000,1),
        [t?.sourceFps,s.received,s.decoded,s.compositor?0:s.fps,...(native?[]:[s.submitted])].map(n=>number(n)).join('/'),
        number(s.incoming,2)+'/'+number(s.mbps,2),number(t?.driftMs),number(t?.ageMs),
        [t?.skipped,s.incomplete,s.expired,s.waiting,s.full,s.invalid,s.overloads,s.drops].map(n=>number(n)).join('/'),
        [s.gap,s.attempts,s.recovered,s.requests].map(n=>number(n)).join('/'),
        [t?.maxSourceMs,t?.maxArrivalMs,...(native?[s.outputGap]:[])].map(n=>number(n)).join('/'),
        [s.rtp?.nack,s.rtp?.rtx].map(n=>number(n)).join('/'),
        [s.rtp?.jitterMs,s.rtp?.meanBufferMs,s.rtp?.maxReceiveMs].map(n=>number(n,1)).join('/'),
        number(s.taskMs),number(s.peakBytes/1024,1),
        [s.multiGap,s.tooWide,s.rateLimited,s.noRepair,s.cacheMiss,s.timedOut,s.keyQueued].map(n=>number(n)).join('/')].join(' | '));
    }
    return rows;
  }
  const rtcMode=()=>low?'WebRTC · режим низкой задержки':'WebRTC · обычный режим';
  function rtcRows(h){
    const rows=['FrameRoom · '+rtcMode(),
      'с от конца | размер | кодек | FPS приём/декодер/экран/на отрисовку | Мбит/с | пакеты получены/изменение потерь/NACK/повторные (RTX) | джиттер/среднее время в буфере/декодирование кадра, мс | пропуски WebRTC/плеера | зависания/длительность, мс | паузы видео/длительность, мс | самая долгая задача главного потока зрителя (от 50 мс)'];
    const group=(...values)=>values.map(n=>number(n)).join('/');
    for(const s of h){
      rows.push([number((s.at-h.at(-1).at)/1000,1),s.size,s.codec||'—',
        group(s.received,s.decoded,s.compositor?0:s.fps,s.submitted),number(s.mbps,2),
        group(s.packets,s.loss,s.nack,s.rtx),[s.jitterMs,s.bufferMs,s.decodeMs].map(n=>number(n,1)).join('/'),
        group(s.discarded,s.drops),group(s.freezes,s.freezeMs),group(s.pauses,s.pauseMs),number(s.taskMs)].join(' | '));
    }
    return rows;
  }
  resolution.onclick=async()=>{
    const session=sdk,h=meter?.history;
    if(!session||!h?.length||!measuring())return;
    const rows=session.distributed?relayRows(session,h):rtcRows(h);
    let ok=false;
    try{await navigator.clipboard.writeText(rows.join('\n'));ok=true;}catch{}
    if(sdk!==session||!measuring())return;
    hint(ok?'Статистика скопирована':'Не удалось скопировать');
  };
  function resetMeter(){
    if(meter?.callback!=null)v.cancelVideoFrameCallback?.(meter.callback);
    meter?.observer?.disconnect();
    enableCopy(false);
    meter=null;fps.textContent='';resolution.removeAttribute('title');
  }
  const measuring=()=>sdk&&playing&&!paused&&!stopped&&!recovering&&!routePending&&!sdk.waiting&&(native?native.shown:!v.paused&&v.videoWidth);
  const number=(value,digits=0)=>Number.isFinite(value)?value.toFixed(digits).replace('.',','):'—';
  function takeLongTask(state){
    if(!state.taskProbe){
      state.taskProbe=true;
      if(!window.PerformanceObserver?.supportedEntryTypes?.includes('longtask'))return;
      try{
        state.observer=new PerformanceObserver(list=>{
          for(const t of list.getEntries())state.longest=Math.max(state.longest,t.duration);
        });
        state.observer.observe({type:'longtask'});state.longest=0;
      }catch{state.observer=null;}
    }
    if(!state.observer)return;
    for(const t of state.observer.takeRecords())state.longest=Math.max(state.longest,t.duration);
    const ms=state.longest;state.longest=0;return ms;
  }
  // The host feedback loop runs every 1.6 s. Read independent cumulative
  // counters here so the entire row covers the same interval as the player.
  function relayTitle(state,session,screenRate){
    const now=session.videoCounters(),prev=state.last;
    const timing=session.timing?.sample(state.at);
    const taskMs=takeLongTask(state);
    if(!prev||prev.generation!==now.generation)state.epoch={};
    const link=(session.input==='host'?session:session.edges.get(session.input))?.video;
    const transportStats=link?.probe?.sample(state.epoch);
    state.last={...now,at:state.at};
    if(!prev||prev.generation!==now.generation||!screenRate||state.at<=prev.at){
      state.history=[];return screenRate;
    }
    const seconds=(state.at-prev.at)/1000;
    const delta=key=>now[key]-prev[key];
    const sample={fps:state.fps,compositor:state.compositor,submitted:state.submitted,outputGap:state.outputGap,
      received:delta('frames')/seconds,decoded:delta('decoded')/seconds,
      mbps:delta('bytes')*8/seconds/1e6,drops:state.drops,discarded:delta('discarded'),
      incoming:delta('payloadBytes')*8/seconds/1e6,expired:delta('expired'),timing,taskMs,rtp:transportStats,peakBytes:now.peakBytes,
      transport:now.transport,attempts:delta('attempts'),recovered:delta('recovered'),
      multiGap:delta('multiGap'),tooWide:delta('tooWide'),rateLimited:delta('rateLimited'),noRepair:delta('noRepair'),
      cacheMiss:delta('cacheMiss'),timedOut:delta('timedOut'),keyQueued:delta('keyQueued'),
      requests:delta('requests'),overloads:delta('overloads'),incomplete:delta('incomplete'),
      full:delta('full'),gap:delta('gap'),waiting:delta('waiting'),invalid:delta('invalid')};
    const low=FrameMedia.recentLow(state.history,state.at,sample);
    const timingLine=t=>!t?'':[
      Number.isFinite(t.sourceFps)?'По меткам видео ≈ '+number(t.sourceFps)+' кадр/с':'',
      Number.isFinite(t.arrivalFps)?'Поступление '+number(t.arrivalFps)+' кадр/с':'',
      Number.isFinite(t.driftMs)?'Изменение задержки '+(t.driftMs>=0?'+':'')+number(t.driftMs)+' мс':'',
      t.skipped?'Пропущено номеров '+number(t.skipped):'',
      t.ageMs>=100?'С последнего приёма '+number(t.ageMs)+' мс':''
    ].filter(Boolean).join(' · ');
    const details=s=>'Входящие фрагменты '+number(s.incoming,2)+' Мбит/с'+
      (s.expired?' · Превышений 550 мс при сборке '+s.expired:'')+'\n'+
      [timingLine(s.timing),'До декодера отброшено '+s.discarded].filter(Boolean).join('\n')+' · Перегрузки декодера '+s.overloads+
      ' · Пропуски плеера '+s.drops+' · Запросы ключевого кадра '+s.requests+
      (s.attempts||s.recovered?' · Повторно запрошено кадров '+s.attempts+' · Восстановлено кадров '+s.recovered:'')+
      (s.discarded?'\nНеполные кадры '+s.incomplete+' · Очередь заполнена '+s.full+
        ' · Разрывы последовательности '+s.gap+' · В ожидании ключевого '+s.waiting+' · Ошибки проверки '+s.invalid:'');
    const rtp=(session.input==='host'?session:session.edges.get(session.input))?.video?.ready;
    return [screenRate,'Кодек '+FrameRelayCodec.label(session.sink?.codec)+(rtp?' · RTP':' · канал данных'),'Получено '+number(sample.received)+' кадр/с',
      'Декодировано '+number(sample.decoded)+' кадр/с'+(native?' · Media Foundation':session.priority60?
        (session.sink?.acceleration==='prefer-hardware'?' · приоритет GPU':' · автоматический выбор'):''),
      'Битрейт '+number(sample.mbps,2)+' Мбит/с','Цель '+number(session.kbits/1000,1)+' Мбит/с',
      details(sample),...(low?['','Минимум за 30 с · '+number((state.at-low.at)/1000)+' с назад',
        'Приём '+number(low.received)+' → декодировано '+number(low.decoded)+(native?' → вывод DXGI ':low.compositor?' → на отрисовку ':' → на экране ')+number(low.fps)+' FPS',
        'Битрейт '+number(low.mbps,2)+' Мбит/с · '+details(low)]:[])].join('\n');
  }
  function rtcTitle(screenRate,s,lowPoint){
    const idle=s.fps!==0?'':s.decoded>0?'Декодер выдаёт кадры, на экране пока нет новых.':
      s.received>0?'Кадры поступают, декодер пока не выдал новых.':
      'Нет новых кадров. На неподвижном экране это нормально.';
    return [rtcMode(),screenRate,...(idle?[idle]:[]),
      'Получено '+number(s.received)+' кадр/с',
      'Декодировано '+number(s.decoded)+' кадр/с',
      'Битрейт '+number(s.mbps,2)+' Мбит/с',
      'Кодек '+(s.codec||'—')+' · RTP',
      'Пропущено WebRTC '+number(s.discarded)+' кадров · Потери пакетов за интервал '+number(s.loss),
      'Декодирование '+number(s.decodeMs,2)+' мс/кадр',
      'Время в буфере '+number(s.bufferMs)+' мс · Джиттер '+number(s.jitterMs)+' мс',
      ...(lowPoint?['','Минимум за 30 с · '+number((s.at-lowPoint.at)/1000)+' с назад',
        'Приём '+number(lowPoint.received)+' → декодировано '+number(lowPoint.decoded)+(lowPoint.compositor?' → на отрисовку ':' → на экране ')+number(lowPoint.fps)+' FPS',
        'Потери пакетов '+number(lowPoint.loss)+' · Пропуски плеера '+number(lowPoint.drops)+' · Зависания '+number(lowPoint.freezes)]:[]),
      'Нажмите на FPS, чтобы скопировать статистику за 30 с.'
    ].join('\n');
  }
  // Only retain video counters. No candidate pairs, addresses or raw reports.
  async function inbound(state,session){
    const at=state.at,screenRate=fps.textContent?(native?
      'Вывод Direct3D 11 (DXGI) '+fps.textContent+' · макс. интервал '+number(state.outputGap)+' мс':state.compositor?
      'На отрисовку '+fps.textContent+' · по счётчику воспроизведения 0 FPS':
      'На экране '+fps.textContent+(Number.isFinite(state.submitted)?' · на отрисовку '+number(state.submitted)+' FPS':'')):'';
    if(session.distributed){
      const title=relayTitle(state,session,screenRate);
      if(state.history.length){
        enableCopy(true);
        resolution.title=title+'\nНажмите на FPS, чтобы скопировать статистику за 30 с.';
      }else{enableCopy(false);resolution.title=title;}
      return;
    }
    // Record playback even if getStats is unavailable or has stopped advancing.
    const taskMs=takeLongTask(state);
    let s,lowPoint;
    if(screenRate){
      lowPoint=FrameMedia.recentLow(state.history,at,{fps:state.fps,compositor:state.compositor,
        submitted:state.submitted,drops:state.drops,size:dimensions(),taskMs});
      s=state.history.at(-1);
      enableCopy(true);
    }
    const pc=session.connections?.values().next().value?.viewer?.pc;
    if(state.reading||!pc||pc.connectionState==='closed'){
      if(s)resolution.title=rtcTitle(screenRate,s,lowPoint);
      state.last=null;
      return;
    }
    state.reading=true;
    try{
      const receiver=pc.getReceivers?.().find(r=>r.track?.kind==='video');
      const report=await (receiver?.getStats?receiver.getStats():pc.getStats());
      if(state!==meter||session!==sdk||!measuring()||at!==state.at)return;
      const video=Array.from(report.values()).find(x=>x.type==='inbound-rtp'&&(x.kind||x.mediaType)==='video');
      if(!video){state.last=null;return;}
      const {id,timestamp,framesReceived,framesDecoded,framesDropped,bytesReceived,totalDecodeTime,codecId,
        jitterBufferDelay,jitterBufferEmittedCount,freezeCount,totalFreezesDuration,pauseCount,totalPausesDuration,
        packetsLost,packetsReceived,nackCount,retransmittedPacketsReceived}=video;
      const last=state.last;
      state.last={id,timestamp,framesReceived,framesDecoded,framesDropped,bytesReceived,totalDecodeTime,codecId,
        jitterBufferDelay,jitterBufferEmittedCount,freezeCount,totalFreezesDuration,pauseCount,totalPausesDuration,
        packetsLost,packetsReceived,nackCount,retransmittedPacketsReceived};
      if(!s)return;
      s.codec=report.get(codecId)?.mimeType?.match(/^video\/(H26[45]|VP[89]|AV1X?)$/i)?.[1]?.toUpperCase();
      s.jitterMs=video.jitter*1000;
      if(!last||id!==last.id||codecId!==last.codecId||timestamp<=last.timestamp||timestamp-last.timestamp>2000)return;
      const seconds=(timestamp-last.timestamp)/1000;
      const delta=k=>state.last[k]>=last[k]?state.last[k]-last[k]:NaN;
      const decoded=delta('framesDecoded'),emitted=delta('jitterBufferEmittedCount');
      Object.assign(s,{received:delta('framesReceived')/seconds,decoded:decoded/seconds,
        mbps:delta('bytesReceived')*8/seconds/1e6,discarded:delta('framesDropped'),
        decodeMs:decoded?delta('totalDecodeTime')*1000/decoded:NaN,
        bufferMs:emitted?1000*delta('jitterBufferDelay')/emitted:NaN,
        packets:delta('packetsReceived'),loss:packetsLost-last.packetsLost,
        nack:delta('nackCount'),rtx:delta('retransmittedPacketsReceived'),
        freezes:delta('freezeCount'),freezeMs:1000*delta('totalFreezesDuration'),
        pauses:delta('pauseCount'),pauseMs:1000*delta('totalPausesDuration')});
    }catch{state.last=null;}finally{
      state.reading=false;
      if(s&&meter===state&&at===state.at&&measuring())resolution.title=rtcTitle(screenRate,s,lowPoint);
    }
  }
  // A WebView2 surface may report every frame as dropped even though
  // frames are reaching its compositor. Keep that observation separate
  // from both playbackQuality and decode FPS. No pixel reads or signalling.
  function observePresentation(state){
    if(!v.requestVideoFrameCallback)return;
    const update=(_,meta)=>{
      if(meter!==state)return;
      state.presented=meta.presentedFrames;
      state.previous??=state.presented-1;
      state.callback=v.requestVideoFrameCallback(update);
    };
    state.callback=v.requestVideoFrameCallback(update);
  }
  function sample(){
    if(!measuring()){resetMeter();return;}
    const q=native?{totalVideoFrames:native.shown+native.skipped,droppedVideoFrames:native.skipped}:v.getVideoPlaybackQuality?.();
    if(!q)return;
    const now=performance.now(),shown=q.totalVideoFrames-q.droppedVideoFrames;
    if(meter&&(shown<meter.shown||now-meter.at>2000))resetMeter();
    const state=meter??={history:[]};
    if(native){
      state.presented=shown;state.previous??=shown;state.outputGap=native.maxGap;
      native.maxGap=0;
    }else if(state.at===undefined)observePresentation(state);
    if(state.at!==undefined){
      if(now-state.at<500)return;
      const seconds=(now-state.at)/1000;
      state.submitted=(state.presented-state.previous)/seconds;
      state.previous=state.presented;
      state.compositor=shown===state.shown&&state.submitted>0;
      state.fps=state.compositor?state.submitted:(shown-state.shown)/seconds;
      state.drops=Math.max(0,q.droppedVideoFrames-state.dropped);
      fps.textContent=number(state.fps)+' FPS';
    }
    state.at=now;state.shown=shown;state.dropped=q.droppedVideoFrames;
    inbound(state,sdk);
  }

  window.setRoomCount=n=>{$('watchCount').textContent=String(n);};
  function note(msg){$('notice').hidden=!msg;$('notice').textContent=msg;}
  function controls(){
    // In Lumo only pointer and keyboard activity should wake the HUD.
    // Stream status updates also reach controls() and are not input.
    if(projection){resize();return;}
    screen.classList.remove('quiet');clearTimeout(idle);
    resize();
    idle=setTimeout(()=>{if(playing&&!paused&&!stopped&&$('unlock').hidden&&!$('hud').querySelector(':hover')){screen.classList.add('quiet');resize();}},2450);
  }
  function leave(msg=''){
    const last=sdk;sdk=null;stopped=playing=paused=false;
    placement?.();placement=null;player?.dispose();player=native=null;
    engine.hidden=true;engine.onclick=null;$('pip').hidden=!document.pictureInPictureEnabled;
    $('center').append($('unlock'));
    $('watchLatency').textContent='Низкая задержка';
    clearTimeout(idle);clearTimeout(fail);clearInterval(timer);
    if(!projection&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    if(document.pictureInPictureElement)document.exitPictureInPicture().catch(()=>{});
    v.srcObject=null;media=null;screen.hidden=true;relay.hidden=true;
    recovering=routePending=false;resetMeter();resolution.hidden=true;$('watchSize').textContent='';$('unlock').hidden=true;
    if(last)last.disconnect().catch(()=>{});
    const cb=done;done=null;cb?.(msg);
    projection?.changed();
  }
  function sound(){
    const off=v.muted||!v.volume;
    $('waves').setAttribute('d',off?'M16 9l6 6m0-6-6 6':'M16 8q4 4 0 8m3-11q7 7 0 14');
    $('volume').value=off?0:Math.round(v.volume*100);
    $('vol').textContent=$('volume').value+'%';
    if(!off)$('unlock').hidden=true;
    projection?.changed();
    controls();
  }
  function enable(){
    v.muted=false;if(!v.volume)v.volume=.6;
    if(!stopped)v.play().catch(()=>{$('unlock').hidden=false;});
    sound();
  }
  async function tryPlay(session){
    try{await v.play();}
    catch(e){
      if(sdk!==session||stopped||e.name==='AbortError'||(native&&!media?.getAudioTracks().length))return;
      v.muted=true;sound();$('unlock').hidden=false;
      v.play().catch(()=>{});
    }
  }
  function label(){
    if(!sdk)return;
    resize();
    screen.dataset.state=paused?'paused':playing?'live':'loading';
    $('state').textContent=paused?'На паузе':playing?'В эфире':'Подключение';
    local.disabled=!playing&&!stopped;
    local.title=stopped?'Продолжить просмотр':'Пауза у меня';
    local.setAttribute('aria-label',local.title);
    local.innerHTML='<svg viewBox="0 0 24 24"><path d="'+(stopped?'M6 3L20 12L6 21Z':'M7 4v16m10-16v16')+'"/></svg>';
    note(stopped?'Пауза у вас':paused?'Ведущий приостановил показ':sdk.waiting?'Ждём свободную отдачу или помощника…':playing?'':'Ждём видео…');
    resolution.hidden=!playing||!dimensions();
    $('watchSize').textContent=dimensions();
    const latency=$('watchLatency');
    if(!sdk.distributed){
      latency.textContent='WebRTC';
      latency.title='Обычный плеер. Для Direct3D 11 ведущий может выбрать «Игры · 1080p», «Экономный» или «Видео» до старта.';
    }else if(!native){
      latency.textContent=engine.hidden?'Web · '+FrameRelayCodec.label(sdk.sink?.codec):'Низкая задержка';
      latency.title=engine.hidden?'Воспроизведение через браузер. Нативный плеер поддерживает H.264 и HEVC.':'';
    }else latency.title='Целевая задержка вывода Direct3D 11';
    latency.hidden=!!sdk.distributed&&!low&&!native&&!engine.hidden;
    if(!meter||!measuring())sample();
    projection?.changed();
  }
  function tuneReceivers(session,restore=false){
    if(!low&&!native&&!restore)return;
    for(const group of session.connections.values())for(const c of Object.values(group)){
      for(const receiver of c?.pc?.getReceivers()||[]){
        if((native||restore)&&receiver.track?.kind!=='audio')continue;
        const ms=native?.delay||(low?0:null);
        try{if('jitterBufferTarget' in receiver)receiver.jitterBufferTarget=ms;
            else if('playoutDelayHint' in receiver)receiver.playoutDelayHint=ms===null?null:ms/1000;}catch{}
      }
    }
  }
  async function join({receiver,fast,title,paused:initialPause,playback},onClose,onStart){
    if(sdk)return;
    done=onClose;began=onStart;low=fast;$('showTitle').textContent=title;
    screen.hidden=false;
    const since=Date.now();
    $('elapsed').textContent='00:00:00';
    timer=setInterval(()=>{
      const seconds=Math.max(0,Math.floor((Date.now()-since)/1000));
      $('elapsed').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
      sample();
    },1000);
    const session=sdk=receiver;paused=initialPause;
    relay.hidden=true;
    if(session.distributed)session.held=initialPause;
    stopped=playback?.stopped===true;
    if(stopped)session.setPaused?.(true);
    if(Number.isFinite(playback?.volume))v.volume=Math.min(1,Math.max(0,playback.volume));
    media=new MediaStream();v.muted=playback?.muted===true;v.srcObject=media;sound();label();controls();
    bindNative(session,watchStartup);
    const on=(key,fn)=>session.addEventListener(key,e=>{if(sdk===session)fn(e.detail);});
    on('track',d=>{
      if(native&&d.track.kind==='video')return;
      if(d.track.kind==='video')resetMeter();
      for(const t of media.getTracks())if(t.kind===d.track.kind)media.removeTrack(t);
      media.addTrack(d.track);tuneReceivers(session);
      if(!stopped&&(native||media.getVideoTracks().length))tryPlay(session);
    });
    on('peerConnected',()=>{tuneReceivers(session);label();});
    on('waiting',()=>{label();controls();});
    on('remoteVideoMuteState',d=>{
      paused=d.muted;
      if(session.distributed){session.held=paused;watchStartup();}
      label();controls();
    });
    on('route',d=>{
      routePending=!d.receiving;resize();projection?.changed();
      if(routePending)resetMeter();
      else if(!meter)sample();
      relay.hidden=false;decline.hidden=!d.help;
      route.textContent=stopped?'Пауза у вас':!d.receiving?'Выбор маршрута…':
        d.children?'Помогаю зрителям · '+d.children+' · до '+d.help+' Мбит/с':
        (d.direct?'От ведущего':'Через помощника')+(d.help?' · помощь включена':' · только просмотр');
    });
    on('connectionRecovering',()=>{recovering=true;projection?.changed();resetMeter();note('Восстанавливаем связь…');resize();});
    on('connectionRecovered',()=>{recovering=false;label();});
    const failed=receiver.relay?'Не удалось продолжить через TURN. Прямое подключение отключено.':'Связь прервалась или показ завершён.';
    on('peerDisconnected',()=>leave(failed));
    on('reconnectFailed',()=>leave('Не удалось восстановить соединение.'));
    function watchStartup(){
      clearTimeout(fail);
      if(!playing&&!stopped&&!(session.distributed&&paused))fail=setTimeout(()=>{
        if(session===sdk&&!playing&&!stopped&&!player?.sleeping)leave(failed);
      },32000);
    }
    watchStartup();

  }
  window.openRoomPlayer=join;
  window.roomPlayback=()=>sdk?{volume:v.volume,muted:v.muted,stopped}:null;
  window.hideRoomPlayer=()=>{if(sdk)leave();};
  // Lumo projects this one theatre, including its existing audio/video node.
  // Do not clone the stream or run another decoder for the mini player.
  window.FrameLumoWatch={
    project(ui){
      projection=ui;
      for(const el of [$('top'),$('hud'),relay])el.style.display=ui?'none':'';
      screen.style.height=ui?'100%':'';
      resize();
    },
    resize,
    retryVideo(){
      if(!sdk||stopped||paused)return;
      if(sdk.keyframe)sdk.keyframe();
      if(!native&&media?.getVideoTracks().length)tryPlay(sdk);
      resize();
    },
    info:()=>sdk?{lost:recovering||routePending&&playing,retry:!recovering&&routePending&&playing,paused,stopped,playing,muted:v.muted,volume:v.volume,unlock:!$('unlock').hidden,
      engine:engine.hidden?'':engine.textContent,dimensions:dimensions(),fps:fps.textContent,delay:$('watchLatency').textContent,
      native:!!native,low,distribution:relay.hidden?'':route.textContent,helping:!relay.hidden&&!decline.hidden}:null,
    volume(n){
      if(!sdk)return;
      $('volume').value=n;$('volume').oninput();
      if(n&&v.paused&&!stopped&&media?.getAudioTracks().length)enable();
    },
    pause:()=>local.click(),
    toggleEngine:()=>{if(!engine.hidden)engine.click();},
    copy:()=>resolution.click(),
    decline:()=>{if(!relay.hidden&&!decline.hidden)decline.click();},
    latency(fast){
      if(!sdk||native)return;
      low=!!fast;tuneReceivers(sdk,!low);label();
    }
  };
  function started(){
    playing=true;clearTimeout(fail);const start=began;began=null;start?.();player?.updateButton();label();controls();
  }
  v.onpause=()=>{if(!native&&v.paused)resetMeter();};
  v.onplaying=()=>{if(sdk&&!native&&v.videoWidth)started();};
  v.onresize=()=>{if(v.videoWidth&&!v.paused)v.onplaying();else label();};
  local.onclick=()=>{
    if(!sdk||(!playing&&!stopped))return;
    stopped=!stopped;
    if(stopped)v.pause();else tryPlay(sdk);
    sdk.setPaused?.(stopped);
    label();controls();
  };
  $('mute').onclick=()=>{if(v.muted||!v.volume)enable();else {v.muted=true;$('unlock').hidden=true;sound();}};
  $('volume').oninput=()=>{v.volume=Number($('volume').value)/100;v.muted=!v.volume;sound();};
  $('unlock').onclick=enable;
  $('leave').onclick=()=>leave();
  $('pip').hidden=!document.pictureInPictureEnabled;
  $('pip').onclick=()=>{if(!v.videoWidth)return;(document.pictureInPictureElement?document.exitPictureInPicture():v.requestPictureInPicture()).catch(()=>{});};
  $('full').onclick=v.ondblclick=()=>{
    if(projection)return projection.fullscreen();
    (document.fullscreenElement?document.exitFullscreen():screen.requestFullscreen()).catch(()=>{
      if(native)hint('Для полноэкранного режима нажмите F11');
    });
    controls();
  };
  screen.onpointermove=screen.onpointerdown=screen.onfocusin=controls;
  document.addEventListener('keydown',e=>{
    if(projection||!sdk||document.querySelector("dialog[open]")||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='Escape'&&!document.fullscreenElement)leave();
    else if(e.code==='KeyF')$('full').click();
    else if(e.code==='KeyM')$('mute').click();
    else if(['ArrowUp','ArrowDown'].includes(e.code)){
      $('volume').value=Number($('volume').value)+(e.code==='ArrowUp'?5:-5);$('volume').oninput();
    }else return;
    controls();e.preventDefault();
  });
  window.addEventListener('pagehide',()=>leave());
})();
