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
  let meter=null,recovering=false,routePending=false;
  const resolution=$('resolution'),fps=$('watchFps');
  function resetMeter(){
    meter=null;fps.textContent='';resolution.removeAttribute('title');
  }
  const measuring=()=>sdk&&playing&&!paused&&!stopped&&!recovering&&!routePending&&!sdk.waiting&&!v.paused&&v.videoWidth;
  const number=(value,digits=0)=>Number.isFinite(value)?value.toFixed(digits).replace('.',','):'—';
  // The host feedback loop runs every 1.6 s. Read independent cumulative
  // counters here so the entire row covers the same interval as the player.
  function relayTitle(state,session,screenRate){
    const now=session.videoCounters(),prev=state.last;
    state.last={...now,at:state.at};
    if(!prev||prev.generation!==now.generation||!screenRate||state.at<=prev.at){
      state.history=[];return screenRate;
    }
    const seconds=(state.at-prev.at)/1000;
    const delta=key=>now[key]-prev[key];
    const sample={fps:state.fps,received:delta('frames')/seconds,decoded:delta('decoded')/seconds,
      mbps:delta('bytes')*8/seconds/1e6,drops:state.drops,discarded:delta('discarded'),
      requests:delta('requests'),overloads:delta('overloads'),incomplete:delta('incomplete'),
      full:delta('full'),gap:delta('gap'),waiting:delta('waiting'),invalid:delta('invalid')};
    const low=FrameMedia.recentLow(state.history,state.at,sample);
    const details=s=>'До декодера отброшено '+s.discarded+' · Перегрузки декодера '+s.overloads+
      ' · Пропуски плеера '+s.drops+' · Запросы ключевого кадра '+s.requests+
      (s.discarded?'\nНеполные кадры '+s.incomplete+' · Очередь заполнена '+s.full+
        ' · Разрывы последовательности '+s.gap+' · В ожидании ключевого '+s.waiting+' · Ошибки проверки '+s.invalid:'');
    return [screenRate,'Кодек '+FrameRelayCodec.label(session.sink?.codec),'Получено '+number(sample.received)+' кадр/с',
      'Декодировано '+number(sample.decoded)+' кадр/с'+(session.priority60?
        (session.sink?.acceleration==='prefer-hardware'?' · приоритет GPU':' · автоматический выбор'):''),
      'Битрейт '+number(sample.mbps,2)+' Мбит/с','Цель '+number(session.kbits/1000,1)+' Мбит/с',
      details(sample),...(low?['','Минимум за 30 с · '+number((state.at-low.at)/1000)+' с назад',
        'Приём '+number(low.received)+' → декодировано '+number(low.decoded)+' → на экране '+number(low.fps)+' FPS',
        'Битрейт '+number(low.mbps,2)+' Мбит/с · '+details(low)]:[])].join('\n');
  }
  // Only retain video counters. No candidate pairs, addresses or raw reports.
  async function inbound(state,session){
    const at=state.at,screenRate=fps.textContent?'На экране '+fps.textContent:'';
    if(session.distributed){
      resolution.title=relayTitle(state,session,screenRate);
      return;
    }
    const pc=session.connections?.values().next().value?.viewer?.pc;
    if(state.reading||!pc||pc.connectionState==='closed'){
      if(screenRate)resolution.title=screenRate;
      return;
    }
    state.reading=true;
    let title=screenRate;
    try{
      const receiver=pc.getReceivers?.().find(r=>r.track?.kind==='video');
      const report=await (receiver?.getStats?receiver.getStats():pc.getStats());
      if(state!==meter||session!==sdk||!measuring())return;
      const video=Array.from(report.values()).find(x=>x.type==='inbound-rtp'&&x.kind==='video');
      if(!video){state.last=null;return;}
      const {id,timestamp,framesReceived,framesDecoded,framesDropped,bytesReceived,totalDecodeTime,codecId,
        jitterBufferDelay,jitterBufferEmittedCount,freezeCount,packetsLost}=video;
      const last=state.last;
      state.last={id,timestamp,framesReceived,framesDecoded,framesDropped,bytesReceived,totalDecodeTime,codecId,
        jitterBufferDelay,jitterBufferEmittedCount,freezeCount,packetsLost};
      if(!last||id!==last.id||codecId!==last.codecId||timestamp<=last.timestamp||timestamp-last.timestamp>2000){
        state.history=[];return;
      }
      if(at!==state.at||!fps.textContent)return;
      const seconds=(timestamp-last.timestamp)/1000;
      const delta=k=>state.last[k]>=last[k]?state.last[k]-last[k]:NaN;
      const decoded=delta('framesDecoded'),received=delta('framesReceived')/seconds;
      const emitted=delta('jitterBufferEmittedCount');
      const bufferMs=emitted?1000*delta('jitterBufferDelay')/emitted:NaN;
      const lowPoint=FrameMedia.recentLow(state.history,at,{fps:state.fps,received,decoded:decoded/seconds,
        drops:state.drops,loss:delta('packetsLost'),freezes:delta('freezeCount')});
      const codec=report.get(codecId)?.mimeType?.match(/^video\/(H26[45]|VP[89]|AV1X?)$/i)?.[1]?.toUpperCase();
      title=[
        screenRate,
        'Получено '+number(received)+' кадр/с',
        'Декодировано '+number(decoded/seconds)+' кадр/с',
        'Битрейт '+number(delta('bytesReceived')*8/seconds/1e6,2)+' Мбит/с',
        'Кодек '+(codec||'—'),
        'Пропущено WebRTC '+number(delta('framesDropped')/seconds,1)+' кадр/с',
        'Декодирование '+number(decoded?delta('totalDecodeTime')*1000/decoded:NaN,2)+' мс/кадр',
        'Буфер '+number(bufferMs)+' мс · Джиттер '+number(video.jitter*1000)+' мс',
        ...(lowPoint?['','Минимум за 30 с · '+number((at-lowPoint.at)/1000)+' с назад',
          'Приём '+number(lowPoint.received)+' → декодировано '+number(lowPoint.decoded)+' → на экране '+number(lowPoint.fps)+' FPS',
          'Потери пакетов '+number(lowPoint.loss)+' · Пропуски плеера '+number(lowPoint.drops)+' · Зависания '+number(lowPoint.freezes)]:[])
      ].join('\n');
    }catch{state.last=null;}finally{
      state.reading=false;
      if(title&&meter===state&&at===state.at&&measuring()&&resolution.title!==title)resolution.title=title;
    }
  }
  // Reuse the existing player clock. No frame callbacks, pixel reads or
  // additional signalling. Render rate and WebRTC reception are independent.
  function sample(){
    if(!measuring()){resetMeter();return;}
    const q=v.getVideoPlaybackQuality?.();
    if(!q)return;
    const now=performance.now(),shown=q.totalVideoFrames-q.droppedVideoFrames;
    if(meter&&(shown<meter.shown||now-meter.at>2000))resetMeter();
    const state=meter??={history:[]};
    if(state.at!==undefined){
      if(now-state.at<500)return;
      state.fps=(shown-state.shown)*1000/(now-state.at);
      state.drops=Math.max(0,q.droppedVideoFrames-state.dropped);
      fps.textContent=number(state.fps)+' FPS';
    }
    state.at=now;state.shown=shown;state.dropped=q.droppedVideoFrames;
    inbound(state,sdk);
  }

  window.setRoomCount=n=>{$('watchCount').textContent=String(n);};
  function note(msg){$('notice').hidden=!msg;$('notice').textContent=msg;}
  function controls(){
    screen.classList.remove('quiet');clearTimeout(idle);
    idle=setTimeout(()=>{if(playing&&!paused&&!stopped&&$('unlock').hidden&&!$('hud').querySelector(':hover'))screen.classList.add('quiet');},2450);
  }
  function leave(msg=''){
    const last=sdk;sdk=null;stopped=playing=paused=false;
    clearTimeout(idle);clearTimeout(fail);clearInterval(timer);
    if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    if(document.pictureInPictureElement)document.exitPictureInPicture().catch(()=>{});
    v.srcObject=null;media=null;screen.hidden=true;relay.hidden=true;
    recovering=routePending=false;resetMeter();resolution.hidden=true;$('watchSize').textContent='';$('unlock').hidden=true;
    if(last)last.disconnect().catch(()=>{});
    const cb=done;done=null;cb?.(msg);
  }
  function sound(){
    const off=v.muted||!v.volume;
    $('waves').setAttribute('d',off?'M16 9l6 6m0-6-6 6':'M16 8q4 4 0 8m3-11q7 7 0 14');
    $('volume').value=off?0:Math.round(v.volume*100);
    $('vol').textContent=$('volume').value+'%';
    if(!off)$('unlock').hidden=true;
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
      if(sdk!==session||e.name==='AbortError')return;
      v.muted=true;sound();$('unlock').hidden=false;
      v.play().catch(()=>{});
    }
  }
  function label(){
    if(!sdk)return;
    screen.dataset.state=paused?'paused':playing?'live':'loading';
    $('state').textContent=paused?'На паузе':playing?'В эфире':'Подключение';
    local.disabled=!playing&&!stopped;
    local.title=stopped?'Продолжить просмотр':'Пауза у меня';
    local.setAttribute('aria-label',local.title);
    local.innerHTML='<svg viewBox="0 0 24 24"><path d="'+(stopped?'M6 3L20 12L6 21Z':'M7 4v16m10-16v16')+'"/></svg>';
    note(stopped?'Пауза у вас':paused?'Ведущий приостановил показ':sdk.waiting?'Ждём свободную отдачу или помощника…':playing?'':'Ждём видео…');
    resolution.hidden=!playing||!v.videoWidth;
    $('watchSize').textContent=v.videoWidth?v.videoWidth+'×'+v.videoHeight:'';
    $('watchLatency').hidden=!low;
    if(!meter||!measuring())sample();
  }
  function tuneReceivers(session){
    if(!low)return;
    for(const group of session.connections.values())for(const c of Object.values(group)){
      for(const receiver of c?.pc?.getReceivers()||[]){
        try{if('jitterBufferTarget' in receiver)receiver.jitterBufferTarget=0;
            else if('playoutDelayHint' in receiver)receiver.playoutDelayHint=0;}catch{}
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
    const on=(key,fn)=>session.addEventListener(key,e=>{if(sdk===session)fn(e.detail);});
    on('track',d=>{
      if(d.track.kind==='video')resetMeter();
      for(const t of media.getTracks())if(t.kind===d.track.kind)media.removeTrack(t);
      media.addTrack(d.track);tuneReceivers(session);
      if(!stopped&&media.getVideoTracks().length)tryPlay(session);
    });
    on('peerConnected',()=>{tuneReceivers(session);label();});
    on('waiting',()=>{label();controls();});
    on('remoteVideoMuteState',d=>{
      paused=d.muted;
      if(session.distributed){session.held=paused;watchStartup();}
      label();controls();
    });
    on('route',d=>{
      routePending=!d.receiving;
      if(routePending)resetMeter();
      else if(!meter)sample();
      relay.hidden=false;decline.hidden=!d.help;
      route.textContent=stopped?'Пауза у вас':!d.receiving?'Выбор маршрута…':
        d.children?'Помогаю зрителям · '+d.children+' · до '+d.help+' Мбит/с':
        (d.direct?'От ведущего':'Через помощника')+(d.help?' · помощь включена':' · только просмотр');
    });
    on('connectionRecovering',()=>{recovering=true;resetMeter();note('Восстанавливаем связь…');});
    on('connectionRecovered',()=>{recovering=false;label();});
    const failed=receiver.relay?'Не удалось продолжить через TURN. Прямое подключение отключено.':'Связь прервалась или показ завершён.';
    on('peerDisconnected',()=>leave(failed));
    on('reconnectFailed',()=>leave('Не удалось восстановить соединение.'));
    function watchStartup(){
      clearTimeout(fail);
      if(!playing&&!stopped&&!(session.distributed&&paused))fail=setTimeout(()=>{if(session===sdk&&!playing&&!stopped)leave(failed);},32000);
    }
    watchStartup();

  }
  window.openRoomPlayer=join;
  window.roomPlayback=()=>sdk?{volume:v.volume,muted:v.muted,stopped}:null;
  window.hideRoomPlayer=()=>{if(sdk)leave();};
  v.onpause=()=>{if(v.paused)resetMeter();};
  v.onplaying=()=>{if(!sdk||!v.videoWidth)return;playing=true;clearTimeout(fail);const start=began;began=null;start?.();label();controls();};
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
    (document.fullscreenElement?document.exitFullscreen():screen.requestFullscreen()).catch(()=>{});
    controls();
  };
  screen.onpointermove=screen.onpointerdown=screen.onfocusin=controls;
  document.addEventListener('keydown',e=>{
    if(!sdk||document.querySelector("dialog[open]")||e.ctrlKey||e.altKey||e.metaKey)return;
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
