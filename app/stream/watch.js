(()=>{
  'use strict';
  const host=document.createElement('div');host.id='roomWatch';document.body.append(host);
  const shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML="<link rel=\"stylesheet\" href=\"stream/watch.css?v=5\"><section id=\"theater\" hidden>\n  <video id=\"film\" playsinline autoplay></video>\n  <div id=\"top\"><b id=\"showTitle\"></b><span id=\"state\">Подключение</span><span id=\"resolution\"></span></div>\n  <div id=\"center\"><div id=\"notice\" role=\"status\">Ждём видео…</div><button id=\"unlock\" hidden>Включить звук</button></div>\n  <div id=\"hud\">\n    <button id=\"mute\" aria-label=\"Звук\" title=\"Звук (M)\"><svg viewBox=\"0 0 24 24\"><path d=\"M3 9h4l5-4v14l-5-4H3Z\"/><path id=\"waves\" d=\"M16 8q4 4 0 8m3-11q7 7 0 14\"/></svg></button>\n    <input type=\"range\" id=\"volume\" min=\"0\" max=\"100\" value=\"100\" aria-label=\"Громкость\"><output id=\"vol\" for=\"volume\">100%</output>\n    <button id=\"leave\" title=\"Отключиться от эфира\"><svg viewBox=\"0 0 24 24\"><path d=\"M11 4H5v16h6m5-13 5 5-5 5m5-5H10\"/></svg>Выйти</button>\n    <button id=\"pip\" title=\"Поверх окон\" aria-label=\"Поверх окон\"><svg viewBox=\"0 0 24 24\"><path d=\"M9 19H3V4h18v5\"/><rect x=\"12\" y=\"12\" width=\"10\" height=\"8\" rx=\"1\"/></svg></button>\n    <button id=\"full\" title=\"На весь экран (F)\" aria-label=\"На весь экран\"><svg viewBox=\"0 0 24 24\"><path d=\"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6\"/></svg></button>\n  </div>\n</section>";
  let done=null,began=null;
  const $=id=>shadow.getElementById(id),v=$('film'),screen=$('theater');
  let sdk=null,media=null,timer,idle,fail,paused=false,playing=false,low=false;

  function note(msg){$('notice').hidden=!msg;$('notice').textContent=msg;}
  function controls(){
    screen.classList.remove('quiet');clearTimeout(idle);
    idle=setTimeout(()=>{if(playing&&!paused&&$('unlock').hidden&&!$('hud').querySelector(':hover'))screen.classList.add('quiet');},2450);
  }
  function leave(msg=''){
    const last=sdk;sdk=null;playing=paused=false;
    clearTimeout(idle);clearTimeout(fail);clearInterval(timer);
    if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    if(document.pictureInPictureElement)document.exitPictureInPicture().catch(()=>{});
    v.srcObject=null;media=null;screen.hidden=true;document.querySelector('main').inert=false;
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
    v.play().catch(()=>{$('unlock').hidden=false;});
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
    note(paused?'Ведущий приостановил показ':playing?'':'Ждём видео…');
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
  async function join({id,password,fast,title},onClose,onStart){
    if(sdk)return;
    done=onClose;began=onStart;low=fast;$('showTitle').textContent=title;
    document.querySelector('main').inert=true;
    screen.hidden=false;$('leave').focus();
    const session=sdk=new VDONinjaSDK({host:'wss://wss.vdo.ninja',salt:'vdo.ninja',password,debug:false});
    media=new MediaStream();v.muted=false;v.srcObject=media;sound();label();controls();
    const on=(key,fn)=>session.addEventListener(key,e=>{if(sdk===session)fn(e.detail);});
    on('track',d=>{
      for(const t of media.getTracks())if(t.kind===d.track.kind)media.removeTrack(t);
      media.addTrack(d.track);tuneReceivers(session);
      if(media.getVideoTracks().length)tryPlay(session);
    });
    on('peerConnected',()=>{tuneReceivers(session);label();});
    on('remoteVideoMuteState',d=>{paused=d.muted;label();controls();});
    on('connectionRecovering',()=>note('Восстанавливаем связь…'));
    on('connectionRecovered',label);
    on('peerDisconnected',()=>leave('Связь прервалась или показ завершён.'));
    on('reconnectFailed',()=>leave('Не удалось восстановить соединение.'));
    fail=setTimeout(()=>{if(session===sdk&&!playing)leave('Не удалось получить видео. Проверьте, что ведущий ещё в эфире.');},32000);
    try{await session.connect();if(sdk!==session){session.disconnect().catch(()=>{});return;}
      await session.view(id,{audio:true,video:true});
    }catch{if(sdk===session&&!playing)leave('Нет соединения. Проверьте интернет и попросите ведущего проверить эфир.');}
  }
  window.openRoomPlayer=join;
  window.hideRoomPlayer=()=>{if(sdk)leave();};
  v.onplaying=()=>{if(!sdk||!v.videoWidth)return;playing=true;clearTimeout(fail);const start=began;began=null;start?.();label();controls();};
  v.onresize=()=>{if(v.videoWidth&&!v.paused)v.onplaying();else label();};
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
    if(!sdk||e.ctrlKey||e.altKey||e.metaKey)return;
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
