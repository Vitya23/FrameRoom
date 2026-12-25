(()=>{
  'use strict';
  const host=document.createElement('div');host.id='roomWatch';document.getElementById('watchMedia').append(host);
  const shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML=`<link rel="stylesheet" href="stream/watch.css?v=5"><section id="theater" hidden>
  <video id="film" playsinline autoplay></video>
  <div id="top"><span id="state">Подключение</span><span id="elapsed" title="Время просмотра">00:00:00</span><b id="showTitle"></b><span id="visitors" title="Зрители"><svg viewBox="0 0 24 24"><path d="M2 12Q12-4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span id="watchCount"></span></span></div>
  <div id="center"><div id="notice" role="status">Ждём видео…</div><button id="unlock" hidden>Включить звук</button></div>
  <div id="hud">
    <button id="mute" aria-label="Звук" title="Звук (M)"><svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3Z"/><path id="waves" d="M16 8q4 4 0 8m3-11q7 7 0 14"/></svg></button>
    <input type="range" id="volume" min="0" max="100" value="100" aria-label="Громкость"><output id="vol" for="volume">100%</output>
    <span id="resolution"></span><button id="leave" title="Выйти из эфира" aria-label="Выйти из эфира"><svg viewBox="0 0 24 24"><path d="M11 4H5v16h6m5-13 5 5-5 5m5-5H10"/></svg></button>
    <button id="pip" title="Поверх окон" aria-label="Поверх окон"><svg viewBox="0 0 24 24"><path d="M9 19H3V4h18v5"/><rect x="12" y="12" width="10" height="8" rx="1"/></svg></button>
    <button id="full" title="На весь экран (F)" aria-label="На весь экран"><svg viewBox="0 0 24 24"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg></button>
  </div>
</section>`;
  const local=document.createElement('button');
  local.id='localPause';local.title='Пауза у меня';
  shadow.getElementById('hud').prepend(local);
  let done=null,began=null,stopped=false;
  const $=id=>shadow.getElementById(id),v=$('film'),screen=$('theater');
  let sdk=null,media=null,timer,idle,fail,paused=false,playing=false,low=false;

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
    v.srcObject=null;media=null;screen.hidden=true;
    $('resolution').textContent='';$('unlock').hidden=true;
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
    local.disabled=!playing;
    local.title=stopped?'Продолжить просмотр':'Пауза у меня';
    local.setAttribute('aria-label',local.title);
    local.innerHTML='<svg viewBox="0 0 24 24"><path d="'+(stopped?'M6 3L20 12L6 21Z':'M7 4v16m10-16v16')+'"/></svg>';
    note(stopped?'Пауза у вас':paused?'Ведущий приостановил показ':playing?'':'Ждём видео…');
    $('resolution').textContent=v.videoWidth?v.videoWidth+'×'+v.videoHeight+(low?'  ·  Низкая задержка':''):'';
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
  async function join({receiver,fast,title,paused:initialPause},onClose,onStart){
    if(sdk)return;
    done=onClose;began=onStart;low=fast;$('showTitle').textContent=title;
    screen.hidden=false;
    const since=Date.now();
    $('elapsed').textContent='00:00:00';
    timer=setInterval(()=>{
      const seconds=Math.max(0,Math.floor((Date.now()-since)/1000));
      $('elapsed').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    },1000);
    const session=sdk=receiver;paused=initialPause;
    media=new MediaStream();v.muted=false;v.srcObject=media;sound();label();controls();
    const on=(key,fn)=>session.addEventListener(key,e=>{if(sdk===session)fn(e.detail);});
    on('track',d=>{
      for(const t of media.getTracks())if(t.kind===d.track.kind)media.removeTrack(t);
      media.addTrack(d.track);tuneReceivers(session);
      if(!stopped&&media.getVideoTracks().length)tryPlay(session);
    });
    on('peerConnected',()=>{tuneReceivers(session);label();});
    on('remoteVideoMuteState',d=>{paused=d.muted;label();controls();});
    on('connectionRecovering',()=>note('Восстанавливаем связь…'));
    on('connectionRecovered',label);
    const failed=receiver.relay?'Не удалось продолжить через TURN. Прямое подключение отключено.':'Связь прервалась или показ завершён.';
    on('peerDisconnected',()=>leave(failed));
    on('reconnectFailed',()=>leave('Не удалось восстановить соединение.'));
    fail=setTimeout(()=>{if(session===sdk&&!playing)leave(failed);},32000);

  }
  window.openRoomPlayer=join;
  window.hideRoomPlayer=()=>{if(sdk)leave();};
  v.onplaying=()=>{if(!sdk||!v.videoWidth)return;playing=true;clearTimeout(fail);const start=began;began=null;start?.();label();controls();};
  v.onresize=()=>{if(v.videoWidth&&!v.paused)v.onplaying();else label();};
  local.onclick=()=>{
    if(!playing||!sdk)return;
    stopped=!stopped;
    if(stopped)v.pause();else tryPlay(sdk);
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
