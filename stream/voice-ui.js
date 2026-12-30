// Local UI only. The call controller owns devices, permissions and peer connections.
// Both panels render the same verified model. A code is only retained
// while the dialog is open. Never put names or codes in parsed markup.
window.FrameVoicePrivacy=(()=>{
  'use strict';
  const snapshots=new WeakMap();
  const titles={empty:'Вы в канале одни',checking:'Проверяем защиту',secure:'Звонок защищён'};
  function mode(call){
    const connected=call.peers.filter(p=>p.phase==='active');
    if(call.peers.some(p=>p.phase==='connecting'))return 'checking';
    if(!connected.length)return call.channel?'empty':'checking';
    return call.privacy?.secure&&call.privacy.code&&connected.every(p=>p.secure&&p.verificationCode)?'secure':'checking';
  }
  function shield(button,call,icon){
    if(!button)return;
    const state=mode(call);
    if(button.dataset.privacy===state)return;
    const hint='Защита звонка · '+titles[state];
    button.dataset.privacy=state;
    button.setAttribute('aria-label',hint);button.setAttribute('aria-haspopup','dialog');
    if(button.hasAttribute('data-tip'))button.dataset.tip=hint;
    else button.title=hint;
    button.innerHTML=icon(state==='secure'?'ShieldCheck':'Shield',19);
  }
  function clear(box){
    if(!box)return;
    snapshots.delete(box);box.replaceChildren();delete box.dataset.privacy;
  }
  function draw(box,call){
    if(!box)return;
    if(!call)return clear(box);
    const state=mode(call),common=state==='secure'?call.privacy.code:'';
    const peers=call.peers.filter(p=>p.phase==='active'||p.phase==='connecting');
    const codes=peers.map(p=>p.phase==='active'&&p.secure&&p.verificationCode||'');
    const key=JSON.stringify([state,common,codes,peers.map(p=>[p.id,p.name])]);
    if(snapshots.get(box)===key)return;
    snapshots.set(box,key);
    box.dataset.privacy=state;
    box.innerHTML=`<section class="privacy-summary">
        <b data-privacy-status role="status"></b><p></p>
      </section>
      <section class="privacy-common"><b>Код состава</b>
        <code dir="ltr" data-call-code aria-live="polite" aria-label="Код состава"></code>
        <p>Общий код должен совпадать у всех. При входе или выходе участника сверьте его заново.</p>
      </section>
      <section class="privacy-pairs"><b>Код пары</b><div></div></section>
      <p class="privacy-help">Сверьте код пары с каждым собеседником по другому доверенному каналу. Если коды различаются, завершите звонок.</p>
      <p class="privacy-ip">Шифрование не скрывает IP-адрес. Чтобы скрыть его от участников, заранее включите «Скрывать IP от участников» в настройках безопасности. В режиме «Только через TURN» ваш IP видит сервер.</p>`;
    box.querySelector('[data-privacy-status]').textContent=titles[state];
    box.querySelector('.privacy-summary p').textContent=state==='secure'?
      'Голос и видео с камеры зашифрованы по протоколу DTLS-SRTP.':state==='empty'?
      'Коды появятся, когда к вам подключится собеседник.':
      'Проверяем соединения DTLS-SRTP для голоса и видео с камеры. Дождитесь общего кода.';
    box.querySelector('[data-call-code]').textContent=common;
    box.querySelector('.privacy-common').hidden=!common;
    box.querySelector('.privacy-pairs').hidden=!peers.length;
    box.querySelector('.privacy-help').hidden=!peers.length;
    const list=box.querySelector('.privacy-pairs div');
    peers.forEach((p,i)=>{
      const row=document.createElement('div');
      row.dataset.privacyPeer=p.id;
      const name=document.createElement('bdi');
      name.textContent=p.name;
      const code=document.createElement('code');
      code.dir='ltr';code.dataset.pairCode='';code.textContent=codes[i];
      code.setAttribute('aria-label','Код пары · '+p.name);
      row.append(name,code);
      if(!codes[i]){
        const wait=document.createElement('small');wait.textContent='Проверяем соединение…';row.append(wait);
      }
      list.append(row);
    });
  }
  return {shield,draw,clear};
})();

window.createVoiceUI=function(actions){
  'use strict';
  const $=id=>document.getElementById(id),by=(el,q)=>el.querySelector(q);
  const text=(el,s)=>{if(el.textContent!==s)el.textContent=s;};
  const show=(el,on)=>{if(el.hidden===!!on)el.hidden=!on;};
  const attr=(el,k,v)=>{if(el.getAttribute(k)!==String(v))el.setAttribute(k,String(v));};
  const label=(el,s)=>{attr(el,'title',s);attr(el,'aria-label',s);};
  const face=(img,n)=>attr(img,'src','stream/assets/face-'+(Number.isInteger(n)&&n>=0&&n<16?n:3)+'.webp');
  const maxPeers=5;
  function inviteSpace(call){
    if(!call)return maxPeers;
    if(!call.canInvite||call.phase!=='active')return 0;
    return call.free;
  }
  const inviteHint=call=>!call.free?'Нет свободных мест. В разговоре до 6 человек':'Пригласить можно после подключения';
  // Markup below contains only local icons and fixed UI strings. Profile data
  // and device labels are assigned through the DOM, never parsed as markup.
  const paths={
    Shield:'M12 2c2 2 5 3 8 3v8c0 5-4 8-8 9-4-1-8-4-8-9V5c3 0 6-1 8-3Z',
    mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3',
    muted:'M2 2l20 20M9 9v3a3 3 0 0 0 5 2M9.5 3.4A3 3 0 0 1 15 5v5M19 10v2q0 1.3-.5 2.5M5 10v2a7 7 0 0 0 11.9 5M12 19v3',
    ears:'M3 14v-2a9 9 0 0 1 18 0v2M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM21 14h-3a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2z',
    deaf:'M2 2l20 20M3 14v-2a9 9 0 0 1 2.5-6.3M9.4 3.4A9 9 0 0 1 21 12v5M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 16v3a2 2 0 0 0 2 2h1',
    phone:'M22 16.9v3a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-17.7-17.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7q.2 1.7.9 3a2 2 0 0 1-.5 2.1L8.2 10a16 16 0 0 0 5.8 5.8l1.2-1.3a2 2 0 0 1 2.1-.5q1.3.7 3 .9a2 2 0 0 1 1.7 2Z',
    hang:'M2 22 22 2M5.8 13.4A19 19 0 0 1 2 4.2 2 2 0 0 1 4 2h3a2 2 0 0 1 2 1.7q.2 1.5.9 3A2 2 0 0 1 9.5 9L8.3 10.2M10 17.9a19 19 0 0 0 9.8 4A2 2 0 0 0 22 20v-3a2 2 0 0 0-1.7-2q-1.5-.2-3-.9a2 2 0 0 0-2.2.5l-1.2 1.2-1.8-1.2',
    volume:'M11 4 6 9H3v6h3l5 5ZM15 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12'
  };
  const icon=(name,size=19)=>`<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}">${paths[name]?'<path d="'+paths[name]+'"/>':'<use href="#lu'+name+'"/>'}</svg>`;
  const ib=(id,name,title,size)=>`<button type="button" class="ib" id="voice${id}" title="${title}" aria-label="${title}">${icon(name,size)}</button>`;
  const wave='<span class="voice-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
  const indicator=`<span class="voice-state" role="img">${icon('mic',16)}${icon('muted',16)}${icon('deaf',16)}${wave}</span>`;
  const controls=['voice','voiceMini','voiceScreen'];
  const buttons=(prefix='')=>`<div class="voice-buttons">
    ${ib(prefix+'Mic','muted','Включить микрофон')}
    ${ib(prefix+'Deaf','ears','Отключить звук звонка')}
    ${prefix?'':`<button id="voiceShare" class="btn primary" aria-label="Показать экран">${icon('ScreenShare',20)}<span>Показать экран</span></button>`}
    ${prefix?ib(prefix+'Share','ScreenShare','Показать экран'):ib('Invite','UserRoundPlus','Пригласить в разговор')}
    ${prefix==='Screen'?ib('ScreenInvite','UserRoundPlus','Пригласить в разговор'):''}
    ${ib(prefix+'Hangup','hang','Выйти из звонка')}
    ${prefix==='Screen'?ib('ScreenTiles','LayoutGrid','К участникам звонка'):''}
    ${prefix?'':ib('Settings','Settings','Настройки звука')}
  </div>`;
  const header=(id,title)=>`<div class="sheet-heading"><h2 class="grow" id="${id}Title">${title}</h2>${ib(id.slice(5)+'X','X','Закрыть',20)}</div>`;
  const dialogs=[];
  function dialog(id,title,content){
    const d=document.createElement('dialog');
    d.className='sheet voice-ui';d.id=id;d.setAttribute('aria-labelledby',id+'Title');
    d.innerHTML=(title?header(id,title):'')+content;
    if(title)by(d,'.sheet-heading button').onclick=()=>d.close();
    dialogs.push(d);document.body.append(d);
    return d;
  }
  const rail=$('rail'),app=$('app'),bar=document.createElement('section');
  bar.id='voiceBar';bar.hidden=true;bar.setAttribute('aria-label','Управление звонком');
  bar.innerHTML=`<button id="voiceJump" aria-label="Открыть звонок">${wave}<b class="truncate"></b><time></time></button>
    ${buttons('Mini')}<button class="voice-enable" id="voiceMiniResume" hidden>Включить звук</button>`;
  by(rail,'.profile').before(bar);
  // Only this footer moves. The player, video element, native surface and
  // active MediaStream stay in their original stage for the entire session.
  const studio=$('studio'),viewer=$('watchSlot'),screenBar=document.createElement('section');
  screenBar.id='voiceScreenBar';screenBar.hidden=true;
  screenBar.innerHTML=`<div class="voice-screen-head">
    <h2>${icon('ears',18)}<span>В разговоре</span><b id="voiceScreenCount"></b></h2>
    ${ib('ScreenPrivacy','Shield','Защита звонка')}
    <button id="voiceScreenResume" class="voice-enable" hidden>${icon('volume',16)}<span>Включить звук</span></button>
    ${buttons('Screen')}
    </div><div id="voiceScreenPeople" role="list" aria-label="Участники разговора"></div>`;
  by(studio,'.stage-inner').append(screenBar);
  const screenPeople=$('voiceScreenPeople');
  let videoPane=null;
  const shortcut=document.createElement('button');
  shortcut.id='voiceReturn';shortcut.className='ib';shortcut.hidden=true;shortcut.innerHTML=icon('ears');
  label(shortcut,'Открыть звонок');$('unfold').after(shortcut);
  const stage=dialog('voiceCall','',`
    <header class="voice-top">
      <img alt="" width="38" height="38"><div class="grow"><h2 class="truncate" id="voiceCallTitle"></h2><small></small></div>
      ${ib('Privacy','Shield','Защита звонка')}
      ${ib('Minimize','Minimize','Свернуть звонок (Esc)',21)}
    </header>
    <div class="voice-stage scroll">
      <div class="voice-lobby">
        <div class="voice-status">${wave}<h2></h2><b></b><time></time></div>
        <div id="voiceGrid"></div>
        <small id="voiceAlone" hidden>Вы в канале. Пригласите друзей, чтобы начать разговор и показать экран.</small>
        ${buttons()}
        <small id="voicePttHint" hidden>Удерживайте Ctrl + Пробел, чтобы говорить</small>
        <button class="btn primary voice-enable" id="voiceResume" hidden>${icon('volume')}Включить звук</button>
      </div>
    </div>`);
  app.append(stage);
  const privacy=dialog('voicePrivacyBox','Защита звонка','<div class="sheet-content scroll"></div>');
  const privacyBox=document.createElement('section'),protection=window.FrameVoicePrivacy;
  privacyBox.className='voice-privacy';
  $('voicePrivacy').onclick=$('voiceScreenPrivacy').onclick=()=>{
    if(!state.call||privacy.open)return;
    by(privacy,'.sheet-content').append(privacyBox);
    protection.draw(privacyBox,state.call);privacy.showModal();
  };
  const incoming=dialog('voiceIncoming','Входящий звонок',`
    <div class="sheet-content scroll">
      <span class="avatar"><img alt=""><i class="status online"></i></span>
      <h2 dir="auto"></h2><p></p>
      <div class="profile-buttons">
        <button class="btn halt" id="voiceDecline">${icon('hang',18)}Отклонить</button>
        <button class="btn primary" id="voiceAccept">${icon('phone',18)}Принять</button>
      </div>
    </div>`);
  const picker=dialog('voicePicker','Новый звонок',`
    <div class="sheet-content">
      <label class="voice-search">${icon('Search',18)}<input id="voiceSearch" type="search" maxlength="80" autocomplete="off" placeholder="Найти друга" aria-label="Найти друга"></label>
      <div class="picker-list scroll" id="voiceFriends"></div>
      <p class="notice">В разговоре до 6 человек вместе с вами. Каждый может пригласить своих друзей. Гостям не нужно добавлять друг друга в друзья.</p>
    </div>
    <div class="sheet-foot"><small class="grow" id="voiceCount"></small><button class="btn primary" id="voiceDial" disabled>${icon('phone',17)}<span></span></button></div>`);
  picker.classList.add('picker');
  const toggles={noise:'Шумоподавление',echo:'Подавление эха',agc:'Автогромкость микрофона',ptt:'Говорить по нажатию'};
  const toggleId=k=>'voice'+k[0].toUpperCase()+k.slice(1);
  const options=dialog('voiceOptions','Голос и звук',`
    <div class="sheet-content scroll">
      <label class="voice-device">${icon('mic',17)}Микрофон<select id="voiceInput"></select></label>
      <label class="voice-device">${icon('ears',17)}Вывод звука<select id="voiceOutput"></select></label>
      <p id="voiceDeviceHint" hidden></p>
      <div class="voice-level"><label for="voiceMicVolume">Громкость микрофона</label><output id="voiceMicLevel" for="voiceMicVolume"></output></div>
      <input type="range" id="voiceMicVolume" min="0" max="200">
      <div class="voice-mic-scale"><span>0%</span><button type="button" id="voiceMicReset" aria-label="Вернуть громкость микрофона на 100%">100%</button><span>200%</span></div>
      <div class="voice-switches">
        ${Object.entries(toggles).map(([k,title])=>`<label><span>${title}${k==='ptt'?'<small>Ctrl + Пробел</small>':''}</span><input type="checkbox" role="switch" id="${toggleId(k)}"><span class="toggle" aria-hidden="true"><i></i></span></label>`).join('')}
      </div>
      <div class="voice-level"><label for="voiceThreshold">Порог микрофона</label><output for="voiceThreshold"></output></div>
      <input type="range" id="voiceThreshold" min="0" max="100">
      <small>Ноль включает автоматический порог. Чем выше значение, тем громче нужно говорить.</small>
    </div>
    <div class="sheet-foot"><button class="btn cancelbtn" id="voiceCancel">Отмена</button><button class="btn primary" id="voiceSave">Сохранить</button></div>`);
  const error=document.createElement('div');
  error.id='voiceError';error.hidden=true;error.setAttribute('role','alert');
  error.innerHTML='<span class="grow"></span>'+ib('ClearError','X','Скрыть сообщение',16);
  document.body.append(error);
  const selected=new Set(),tiles=new Map(),covered=new Set(),abort=new AbortController();
  const {signal}=abort;
  let state={},timer,roomTitle='',inviting=false,deviceRequest=0,saving=false,localError='';
  function showError(){
    const message=localError||state.error||'';
    const d=[incoming,options,picker,stage].find(d=>d.open);
    const parent=d||document.body;
    if(error.parentNode!==parent)parent.insertBefore(error,by(parent,':scope > .sheet-foot'));
    text(error.firstElementChild,message);
    show(error,!!message);
  }
  $('voiceClearError').onclick=()=>{localError='';actions.clearError();showError();};
  function range(slider,n){
    if(slider.value!==String(n))slider.value=String(n);
    const fill=100*n/Number(slider.max||100)+'%';
    if(slider.style.getPropertyValue('--fraction')!==fill)slider.style.setProperty('--fraction',fill);
    attr(slider,'aria-valuetext',n+'%');
  }
  function tile(person,own){
    const el=document.createElement('div');
    el.className='voice-tile';
    el.dataset.voiceId=person.id;
    el.innerHTML=`<img alt="" draggable="false">
      <div class="voice-label"><b class="truncate" dir="auto"></b><small></small>
        ${indicator}
      </div>${own?'':`<button class="voice-watch btn primary" hidden>${icon('MonitorPlay',16)}Смотреть</button>
      <label class="voice-gain">${icon('volume',16)}<input type="range" min="0" max="200"><output></output></label>`}`;
    const slider=by(el,'input'),output=by(el,'output'),watch=by(el,'.voice-watch');
    if(watch)watch.onclick=()=>{
      if(!state.call?.peers.some(p=>p.id===person.id&&p.screen))return;
      minimize();actions.watch(person.id);
    };
    if(slider)slider.oninput=()=>{
      const value=Number(slider.value);
      range(slider,value);text(output,value+'%');
      actions.volume(person.id,value/100);
    };
    const mini=document.createElement('div');
    mini.className='voice-person';mini.dataset.voiceId=person.id;mini.setAttribute('role','listitem');
    mini.innerHTML=`<img alt="" draggable="false"><span class="voice-casting" hidden>${icon('ScreenShare',16)}</span>
      <div class="voice-label"><b class="truncate" dir="auto"></b>${indicator}${icon('Clock3',14)}</div>`;
    return {el,slider,output,watch,img:by(el,'img'),name:by(el,'b'),status:by(el,'small'),indicator:by(el,'.voice-state'),
      mini,pic:by(mini,'img'),caption:by(mini,'b'),activity:by(mini,'.voice-state'),
      waiting:by(mini,'.voice-label>.icon'),casting:by(mini,'.voice-casting')};
  }
  function updateTiles(call){
    const grid=$('voiceGrid'),seen=new Set(),people=[...call.peers,state.self];
    attr(grid,'data-count',people.length);
    const attending=people.filter(p=>p===state.self||p.phase==='active').length;
    text($('voiceScreenCount'),String(attending));
    for(const [i,p] of people.entries()){
      const own=p===state.self;
      seen.add(p.id);
      if(!tiles.has(p.id))tiles.set(p.id,tile(p,own));
      const t=tiles.get(p.id);
      if(grid.children[i]!==t.el)grid.insertBefore(t.el,grid.children[i]||null);
      const tone=own?'self':String(i%5),name=own?'Вы':p.name;
      attr(t.el,'data-tone',tone);
      face(t.img,p.face);text(t.name,name);
      const waiting=!own&&p.phase!=='active';
      const flags=own?state:p;
      const mode=flags.deaf?'deaf':flags.muted||own&&!state.mic?'muted':flags.speaking&&!waiting?'speaking':'mic';
      attr(t.el,'data-status',mode);
      const description=({deaf:'Звук выключен',muted:'Микрофон выключен',speaking:'Говорит',mic:'Микрофон включён'})[mode];
      attr(t.indicator,'aria-label',description);
      show(t.indicator,!waiting);
      text(t.status,waiting?(p.phase==='invited'?'Вызываем…':'Подключение…'):'');
      if(videoPane){
        if(screenPeople.children[i]!==t.mini)screenPeople.insertBefore(t.mini,screenPeople.children[i]||null);
        const casting=own?videoPane===studio:!!p.screen;
        attr(t.mini,'data-tone',tone);attr(t.mini,'data-status',mode);
        face(t.pic,p.face);text(t.caption,name);
        attr(t.activity,'aria-label',description);
        attr(t.mini,'title',name+' · '+(waiting?t.status.textContent:description)+(casting?' · Показывает экран':''));
        show(t.activity,!waiting);show(t.waiting,waiting);show(t.casting,casting);
      }
      if(t.slider){
        show(t.watch,!!p.screen);
        attr(t.watch,'aria-label','Смотреть экран · '+p.name);
        const percent=Math.round(100*(p.volume??1));
        attr(t.slider,'aria-label','Громкость · '+p.name);
        if(document.activeElement!==t.slider||!t.slider.matches(':active')){
          range(t.slider,percent);text(t.output,percent+'%');
        }
        show(t.slider.parentNode,!waiting);
      }
    }
    for(const [id,t] of tiles)if(!seen.has(id)){t.el.remove();t.mini.remove();tiles.delete(id);}
  }
  function clock(){
    const start=state.call?.startedAt;
    const seconds=start?Math.floor(Math.max(0,Date.now()-start)/1000):0;
    const time=start?[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':'):'';
    text(by(bar,'time'),time);text(by(stage,'time'),time);
  }
  function toggle(button,off,onIcon,offIcon,title){
    if(button.getAttribute('aria-pressed')!==String(off)){
      attr(button,'aria-pressed',off);
      button.innerHTML=icon(off?offIcon:onIcon);
    }
    label(button,title);
    if(button.disabled!==!!state.busy)button.disabled=!!state.busy;
  }
  for(const prefix of controls){
    $(prefix+'Mic').onclick=()=>actions.mic(!state.mic);
    $(prefix+'Deaf').onclick=()=>actions.deafen(!state.deaf);
    $(prefix+'Hangup').onclick=()=>actions.hangup();
    $(prefix+'Resume').onclick=()=>actions.resume();
  }
  function renderCall(call){
    protection.shield($('voicePrivacy'),call,icon);
    protection.shield($('voiceScreenPrivacy'),call,icon);
    if(privacy.open)protection.draw(privacyBox,call);
    const title=call.title||call.peers[0]?.name||'Голосовой звонок';
    const status=call.channel?'В канале':call.phase==='outgoing'?'Вызываем…':call.phase==='connecting'?'Подключение…':
      call.peers.length>1?'В разговоре':'Звонок';
    const active=call.peers.filter(p=>p.phase==='active').length;
    const group=call.peers.length>1;
    text($('voiceCallTitle'),title);
    face(by(stage,'.voice-top img'),(call.peers[0]||state.self).face);
    text(by(stage,'.voice-top small'),call.channel?'Голосовой канал':group?'Групповой звонок':'Голосовой звонок');
    text(by(stage,'.voice-status h2'),status);
    text(by(stage,'.voice-status b'),active||call.channel?'· '+(active+1):'');
    text(by(bar,'b'),call.channel||call.phase==='active'?title:status);
    const blocked=inviteSpace(call)===0;
    show($('voiceAlone'),call.channel&&!active&&!blocked);
    label($('voiceJump'),'Открыть звонок · '+title);
    updateTiles(call);
    for(const prefix of controls){
      toggle($(prefix+'Mic'),!state.mic,'mic','muted',state.mic?'Выключить микрофон':'Включить микрофон');
      toggle($(prefix+'Deaf'),state.deaf,'ears','deaf',state.deaf?'Включить звук звонка':'Отключить звук и микрофон в звонке');
      show($(prefix+'Resume'),state.needsResume);
    }
    show($('voicePttHint'),state.settings.ptt&&state.mic&&!state.deaf);
    for(const invite of [$('voiceInvite'),$('voiceScreenInvite')]){
      if(invite.disabled!==blocked)invite.disabled=blocked;
      label(invite,blocked?inviteHint(call):'Пригласить в разговор');
    }
    const mode=state.inCallScreen;
    const stop=mode==='host'||mode==='viewer';
    const caption=mode==='host'?'Остановить показ':mode==='viewer'?'Прекратить просмотр':
      mode==='pending'?'Подключение…':state.sharing?'К трансляции':'Показать экран';
    for(const prefix of controls){
      const share=$(prefix+'Share');
      const disabled=!stop&&(mode==='pending'||!state.canShare&&!state.sharing);
      if(share.disabled!==disabled)share.disabled=disabled;
      if(share.dataset.stop!==String(stop)){
        share.dataset.stop=stop;
        by(share,'use').setAttribute('href',stop?'#luScreenShareOff':'#luScreenShare');
      }
      attr(share,'aria-label',caption);
      attr(share,'title',disabled&&mode!=='pending'?(active?'Сейчас показ недоступен':'Для показа нужен собеседник'):caption);
    }
    text(by($('voiceShare'),'span'),caption);
    if(!timer)timer=setInterval(clock,1000);
    clock();
  }
  function minimize(){
    if(stage.open)stage.close();
    for(const el of covered)el.inert=false;
    covered.clear();
  }
  function open(){
    if(signal.aborted)return;
    if(!state.call)return choose();
    if(picker.open)picker.close();
    if(!state.incoming&&incoming.open)incoming.close();
    if(stage.open)return;
    // A nonmodal dialog keeps the sidebar usable. Hide native video surfaces
    // via the player's existing open-dialog guard. No pause or track change.
    if(app.classList.contains('drawer'))$('veil').click();
    for(const el of app.querySelectorAll(':scope > section,:scope > .topbar')){
      if(!el.inert){el.inert=true;covered.add(el);}
    }
    stage.show();showError();
  }
  $('voiceJump').onclick=shortcut.onclick=$('voiceScreenTiles').onclick=open;
  $('voiceMinimize').onclick=minimize;
  for(const prefix of controls)$(prefix+'Share').onclick=()=>{
    if(state.inCallScreen==='host')return actions.stopShare();
    if(state.inCallScreen==='viewer')return actions.stopWatch();
    if(state.inCallScreen==='pending')return;
    minimize();actions.share();
  };
  $('voiceSettings').onclick=settings;
  $('voiceInvite').onclick=$('voiceScreenInvite').onclick=()=>choose();
  rail.addEventListener('click',e=>{
    if(stage.open&&!bar.contains(e.target)&&e.target.closest('button'))minimize();
  },{capture:true,signal});
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&stage.open&&!document.querySelector('dialog:modal')){
      e.preventDefault();e.stopPropagation();minimize();
    }
  },{capture:true,signal});
  const decline=()=>{if(!state.busy&&state.incoming)actions.decline();};
  by(incoming,'.sheet-heading button').onclick=$('voiceDecline').onclick=decline;
  incoming.oncancel=e=>{e.preventDefault();decline();};
  $('voiceAccept').onclick=()=>{if(!state.busy&&state.incoming)actions.accept();};
  function renderIncoming(p){
    if(!p){if(incoming.open)incoming.close();return;}
    text($('voiceIncomingTitle'),p.group?'Вас приглашает':'Входящий звонок');
    face(by(incoming,'img'),p.face);
    text(by(incoming,'.sheet-content h2'),p.name);
    text(by(incoming,'p'),p.group?(p.title||'Групповой звонок')+' · В группе могут быть люди вне вашего списка друзей. При прямом подключении им может быть виден ваш IP-адрес.':'Голосовой звонок');
    for(const button of incoming.querySelectorAll('button'))if(button.disabled!==!!state.busy)button.disabled=!!state.busy;
    if(!incoming.open)incoming.showModal();
  }
  const search=$('voiceSearch'),list=$('voiceFriends'),dial=$('voiceDial');
  let choicesKey='';
  function choices(){
    const already=new Set(state.call?.peers.map(p=>p.id));
    const remaining=inviteSpace(state.call);
    const available=state.friends.filter(p=>p.online&&p.presence!=='offline'&&!already.has(p.id)&&p.id!==state.self.id);
    const online=new Set(available.map(p=>p.id));
    // Another caller can fill seats while this picker is open. Keep the
    // earliest selections that are still eligible, even under a search filter.
    let kept=0;
    for(const id of selected){
      if(!online.has(id)||kept>=remaining)selected.delete(id);
      else kept++;
    }
    const q=search.value.trim().toLocaleLowerCase();
    const key=JSON.stringify([q,available.map(p=>[p.id,p.name,p.face])]);
    if(key!==choicesKey){
      choicesKey=key;
      const rows=document.createDocumentFragment();
      for(const friend of available){
        if(!friend.name.toLocaleLowerCase().includes(q))continue;
        const row=document.createElement('button');
        row.className='listline';row.dataset.voiceId=friend.id;
        row.innerHTML=`<span class="avatar av36"><img alt=""><i class="status online"></i></span>
          <b class="truncate grow" dir="auto"></b><span class="checkbox">${icon('Check',15)}</span>`;
        face(by(row,'img'),friend.face);text(by(row,'b'),friend.name);
        row.onclick=()=>{
          if(selected.has(friend.id))selected.delete(friend.id);
          else selected.add(friend.id);
          choices();
        };
        rows.append(row);
      }
      if(!rows.childElementCount){
        const empty=document.createElement('p');
        empty.className='voice-empty';
        text(empty,q?'Друзей с таким именем нет':already.size?'Других друзей в сети нет':'Сейчас нет друзей в сети');
        rows.append(empty);
      }
      list.replaceChildren(rows);
    }
    for(const row of list.querySelectorAll('button')){
      const chosen=selected.has(row.dataset.voiceId);
      attr(row,'aria-pressed',chosen);
      const disabled=!chosen&&selected.size>=remaining;
      if(row.disabled!==disabled)row.disabled=disabled;
    }
    text($('voiceCount'),remaining?'Выбрано '+selected.size+' из '+remaining:
      !state.call.free?'Нет свободных мест':'Подключение…');
    const disabled=!!state.busy||!selected.size||selected.size>remaining;
    if(dial.disabled!==disabled)dial.disabled=disabled;
  }
  function choose(title=''){
    if(signal.aborted||state.incoming)return;
    inviting=!!state.call;
    if(!inviteSpace(state.call))return open();
    roomTitle=typeof title==='string'?title:'';
    selected.clear();search.value='';choicesKey='';
    text($('voicePickerTitle'),inviting?'Пригласить в разговор':roomTitle||'Новый звонок');
    text(by(dial,'span'),inviting?'Пригласить':'Позвонить');
    choices();
    if(!picker.open)picker.showModal();
    showError();search.focus();
  }
  search.oninput=choices;
  dial.onclick=()=>{
    if(!picker.open||inviting!==!!state.call||dial.disabled)return;
    choices();
    if(dial.disabled)return;
    const ids=Array.from(selected);
    const ok=inviting?actions.invite(ids):roomTitle?actions.call(ids,roomTitle):actions.call(ids);
    if(ok&&picker.open)picker.close();
  };
  const input=$('voiceInput'),output=$('voiceOutput'),threshold=$('voiceThreshold'),save=$('voiceSave');
  const micVolume=$('voiceMicVolume');
  micVolume.oninput=()=>{
    range(micVolume,+micVolume.value);
    text($('voiceMicLevel'),micVolume.value+'%');
    if(micVolume.value==='0')attr(micVolume,'aria-valuetext','0%, без звука');
  };
  $('voiceMicReset').onclick=()=>{micVolume.value=100;micVolume.oninput();};
  function deviceList(select,devices,chosen){
    const first=new Option('По умолчанию','');
    select.replaceChildren(first);
    const ids=new Set(['']);
    for(const d of devices){
      if(!d.deviceId||ids.has(d.deviceId))continue;
      const name=d.label||(select===input?'Микрофон ':'Устройство вывода ')+ids.size;
      select.add(new Option(name,d.deviceId));ids.add(d.deviceId);
    }
    if(chosen&&!ids.has(chosen))select.add(new Option('Ранее выбранное устройство',chosen));
    select.value=chosen||'';select.disabled=select.length<2;
  }
  threshold.oninput=()=>{
    range(threshold,+threshold.value);
    const level=+threshold.value?threshold.value+'%':'Авто';
    text(by(options,'output[for="voiceThreshold"]'),level);attr(threshold,'aria-valuetext',level);
  };
  async function settings(){
    if(signal.aborted||options.open)return;
    const current=state.settings,id=++deviceRequest;
    localError='';saving=false;
    for(const key in toggles)$(toggleId(key)).checked=current[key];
    threshold.value=current.threshold;threshold.oninput();
    micVolume.value=current.micVolume??100;micVolume.oninput();
    deviceList(input,[],current.input);deviceList(output,[],current.output);
    input.disabled=output.disabled=true;
    const note=$('voiceDeviceHint');
    text(note,'Ищем устройства…');show(note,true);
    save.disabled=true;
    options.showModal();showError();
    try{
      const devices=await actions.devices();
      if(signal.aborted||id!==deviceRequest||!options.open)return;
      deviceList(input,devices.inputs,current.input);deviceList(output,devices.outputs,current.output);
      text(note,'Если нужного устройства нет, проверьте разрешения на доступ к микрофону.');
      show(note,input.disabled||devices.inputs.some(d=>!d.label));
    }catch{
      if(signal.aborted||id!==deviceRequest||!options.open)return;
      text(note,'Не удалось получить список устройств. Текущий выбор сохранён.');
    }
    save.disabled=false;
  }
  $('voiceCancel').onclick=()=>options.close();
  save.onclick=async()=>{
    if(saving||save.disabled)return;
    const id=deviceRequest,next={input:input.value,output:output.value,threshold:Number(threshold.value),micVolume:Number(micVolume.value)};
    for(const key in toggles)next[key]=$(toggleId(key)).checked;
    saving=true;save.disabled=true;
    let ok=false;
    try{ok=await actions.configure(next);}catch{}
    if(signal.aborted||id!==deviceRequest||!options.open)return;
    saving=false;save.disabled=false;
    if(ok)options.close();
    else if(!state.error){localError='Не удалось применить настройки звука.';showError();}
  };
  for(const dialog of dialogs)dialog.onclose=()=>{
    if(signal.aborted||dialog.open)return;
    if(dialog===stage)minimize();
    if(dialog===privacy){protection.clear(privacyBox);privacyBox.remove();}
    if(dialog===options){deviceRequest++;localError='';input.replaceChildren();output.replaceChildren();}
    if(dialog===picker){list.replaceChildren();selected.clear();choicesKey='';}
    showError();
  };
  function syncScreen(){
    const mode=state.call&&state.inCallScreen;
    const pane=mode==='host'?studio:mode==='viewer'?viewer:null;
    const target=pane&&!pane.hidden?pane:null;
    if(videoPane===target)return;
    const returnToCall=videoPane&&!mode&&state.call&&!stage.open;
    videoPane?.classList.remove('voice-screen');
    videoPane=target;
    if(target){
      minimize();
      const parent=by(target,'.stage-inner');
      if(screenBar.parentElement!==parent)parent.append(screenBar);
      target.classList.add('voice-screen');
      app.dataset.voiceScreen=mode;
    }else{
      delete app.dataset.voiceScreen;
    }
    show(screenBar,!!target);
    if(returnToCall)open();
  }
  function draw(next){
    if(signal.aborted)return;
    const wasCalling=!!state.call;
    state=next;
    show(bar,!!state.call);show(shortcut,!!state.call);
    syncScreen();
    if(state.call)renderCall(state.call);
    else if(wasCalling){
      if(privacy.open)privacy.close();
      protection.clear(privacyBox);
      minimize();clearInterval(timer);timer=null;
      $('voiceGrid').replaceChildren();screenPeople.replaceChildren();tiles.clear();
      if(inviting&&picker.open)picker.close();
    }
    renderIncoming(state.incoming);
    if(picker.open)choices();
    showError();
  }
  function destroy(){
    abort.abort();clearInterval(timer);minimize();
    videoPane?.classList.remove('voice-screen');delete app.dataset.voiceScreen;
    screenBar.remove();
    // The shared notification follows the focused dialog but belongs to the app.
    const flash=$('flash');
    if(flash&&dialogs.some(d=>d.contains(flash)))document.body.append(flash);
    for(const dialog of dialogs){dialog.close();dialog.remove();}
    shortcut.remove();bar.remove();error.remove();
    selected.clear();tiles.clear();state={};
  }
  return {draw,open,choose,settings,destroy};
};
