// User-approved inputs feed the outbound WebRTC track only. There is never a
// connection to local speakers, a microphone or a system-wide fallback.
window.createFrameMixer=function(api){
  'use strict';
  const $=id=>document.getElementById(id);
  const box=$('mixBox');
  const tracks=stream=>stream?.getTracks().forEach(t=>t.stop());
  const browser=name=>/^(chrome|msedge|firefox|brave|opera|vivaldi|browser|yandex|chromium|zen|librewolf|arc|waterfox|msedgewebview2)$/i.test(name);
  const chat=name=>/discord|vesktop|armcord|legcord|webcord|teamspeak|telegram|whatsapp|^teams$|^ms-teams$|^zoom$/i.test(name);
  const risky=app=>browser(app.name)||chat(app.name);
  const pretty=name=>({__proto__:null,chrome:'Google Chrome',msedge:'Microsoft Edge',firefox:'Firefox',vlc:'VLC',brave:'Brave',spotify:'Spotify',discord:'Discord'})[name.toLowerCase()]||name;
  const modules=new WeakMap();
  let feed=null,request=0,attempt=0,loading=false,connecting=null;
  let choices=[],maximum=6,mode='apps',draft=new Map(),savedBefore=new Set();
  function local(action,signal,keys,handle){
    const headers={'X-Frame-Audio':'1'};
    if(keys)headers['X-Frame-Sources']=keys.join(',');
    if(handle)headers['X-Frame-Window']=handle;
    return fetch('./audio-'+action,{method:'POST',signal,headers,credentials:'omit',cache:'no-store',redirect:'error'});
  }
  function message(text='',warning=false){
    $('mixError').hidden=!text;
    $('mixError').textContent=text;
    $('mixError').classList.toggle('problem',warning);
  }
  function dispose(input){
    if(!input||input.closed)return;
    input.closed=true;clearTimeout(input.timeout);
    input.abort?.abort();tracks(input.media);
    for(const c of input.rows){
      c.node?.disconnect();c.gain?.disconnect();
      if(c.node?.port){c.node.port.postMessage('close');c.node.port.close();}
    }
  }
  function forget(){
    detach();
    // Clearing a previous tab must not restore it during the next video change.
    api.dropEmbedded();
    $('sourceAudio').checked=false;
  }
  function fail(input,text){
    if(input.closed)return;
    if(feed===input){dispose(input);feed=null;api.change();api.notify(text);}
    else dispose(input);
  }
  function missing(input,id){
    const c=input.rows[id];
    if(!c||c.ended)return;
    c.ended=true;c.gain.disconnect();c.node.disconnect();c.node.port.postMessage('close');
    if(input.rows.every(row=>row.ended)){
      fail(input,input.kind==='exclude'?'Исключённая программа закрылась. Звук эфира выключен. Выберите программу заново.':
        'Звук приложения отключён. Выберите источник в микшере.');return;
    }
    if(feed===input){
      api.change();
      api.notify('Приложение закрыто. Остальные источники продолжают работать.');
    }
  }
  function liveRows(){return feed?.rows.filter(c=>!c.ended)||[];}
  function label(){
    if(feed?.kind==='tab')return 'Отдельная вкладка';
    const rows=liveRows();
    if(rows.length&&excluding())return 'Всё, кроме '+pretty(rows[0].name);
    if(rows.length&&feed.kind==='window')return 'Авто · '+pretty(rows[0].name);
    return rows.length===1?pretty(rows[0].name):rows.length?'Приложения · '+rows.length:'';
  }
  function setGain(c,amount){
    c.volume=amount;
    c.gain.gain.value=amount/100;
    if(!amount)c.node.port?.postMessage('clear');
  }
  function queueModule(ctx){
    if(!ctx.audioWorklet||ctx.sampleRate!==48000)throw new Error('format');
    if(!modules.has(ctx)){
      const promise=ctx.audioWorklet.addModule('stream/pcm.js').catch(e=>{modules.delete(ctx);throw e;});
      modules.set(ctx,promise);
    }
    return modules.get(ctx);
  }
  // Each record carries only audio for the selected input index. Bound both
  // partial-record storage and time without data, including paused sources.
  async function readStream(input,ready){
    const abort=input.abort;
    const pulse=()=>{
      clearTimeout(input.timeout);
      input.timeout=setTimeout(()=>abort.abort(),input.ready?4600:9000);
    };
    pulse();
    const res=await local(input.kind==='exclude'?'exclude':'stream',abort.signal,input.rows.map(c=>c.key));
    if(!res.ok||res.headers.get('content-type')!=='application/octet-stream')throw new Error('stream');
    const reader=res.body.getReader();
    let left=new Uint8Array();
    while(!input.closed){
      const {value,done}=await reader.read();
      if(input.closed)return;
      if(done)throw new Error('closed');
      pulse();
      let chunk=value;
      if(left.length){chunk=new Uint8Array(left.length+value.length);chunk.set(left);chunk.set(value,left.length);}
      let at=0;
      while(at+4<=chunk.length){
        const id=chunk[at],event=chunk[at+1],n=chunk[at+2]+256*chunk[at+3];
        if(n>8192)throw new Error('packet');
        const end=at+4+n*4;
        if(end>chunk.length)break;
        const row=input.rows[id];
        if(event===1&&id===255&&!input.ready){input.ready=true;ready();}
        else if(!input.ready)throw new Error('open');
        else if(event===2&&row)missing(input,id);
        else if(event===0&&row&&!row.ended&&n){
          if(row.volume>0&&input===feed&&!input.gated){
            const data=chunk.slice(at+4,end);
            row.node.port.postMessage(new Int16Array(data.buffer),[data.buffer]);
          }
        }else if(event!==3)throw new Error('protocol');
        at=end;
      }
      left=chunk.slice(at);
    }
  }
  async function connectApplications(input,context,rows){
    const {ctx}=context;
    await queueModule(ctx);
    if(input.closed)throw new Error('cancelled');
    for(const row of rows){
      const node=new AudioWorkletNode(ctx,'frameroom-input',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
      const c={...row,node,gain:ctx.createGain()};
      node.connect(c.gain);setGain(c,c.volume);input.rows.push(c);
    }
    await new Promise((ok,no)=>{
      readStream(input,ok).catch(err=>{
        if(!input.ready)no(err);
        else fail(input,'Пропала связь с микшером. Звук приложений отключён.');
      });
    });
  }
  async function connectTab(input,context){
    const stream=await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:'browser',frameRate:{max:2},width:{max:480}},
      audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,suppressLocalAudioPlayback:false},
      systemAudio:'exclude',windowAudio:'exclude',monitorTypeSurfaces:'exclude',
      selfBrowserSurface:'exclude',surfaceSwitching:'exclude'
    });
    const screen=stream.getVideoTracks()[0],track=stream.getAudioTracks()[0];
    if(input.closed||screen?.getSettings().displaySurface!=='browser'||!track||track.readyState!=='live'){
      tracks(stream);throw new Error('tab');
    }
    // Only the chosen tab's audio is retained. The browser's auxiliary video
    // never enters the preview, crop editor, or WebRTC publisher.
    input.media=stream;
    for(const t of stream.getVideoTracks()){t.stop();stream.removeTrack(t);}
    if(track.readyState!=='live')throw new Error('tab');
    const node=context.ctx.createMediaStreamSource(new MediaStream([track]));
    const gain=context.ctx.createGain();
    input.rows.push({node,gain,volume:100});node.connect(gain);
    track.addEventListener('ended',()=>fail(input,'Вкладка перестала передавать звук. Выберите другую в микшере.'),{once:true});
  }
  function gate(enabled){
    if(!feed||feed.kind==='tab'||feed.gated===!enabled)return;
    feed.gated=!enabled;
    for(const c of liveRows())c.node.port.postMessage('clear');
  }
  function el(tag,cls,text){
    const n=document.createElement(tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;
  }
  const planned=new WeakMap();
  let suggested=null;
  const manual=()=>feed?.kind==='apps'||feed?.kind==='tab';
  const excluding=()=>feed?.kind==='exclude';
  const windowsHint='Для звука приложений нужен FrameRoom.exe на Windows 10 22H2 (19045.4046) или новее. Можно выбрать вкладку.';
  const discord=app=>app.discord??/^(discord(ptb|canary|development)?|vesktop|armcord|legcord|webcord)$/i.test(app.name);
  const newInput=kind=>({kind,rows:[],abort:new AbortController(),gated:true});
  function detach(){
    dispose(feed);feed=null;suggested=null;
  }
  function surfaceChanged(surface){
    suggested=null;
    if((excluding()&&surface!=='monitor')||feed?.kind==='window')detach();
  }
  // Resolve a browser-confirmed window locally. A generic label, a browser
  // window or a call must never result in implicit system or call audio.
  async function prepareWindow(track){
    const match=/^window:([1-9]\d{0,9}):0$/.exec(track.label);
    const fallback='Не удалось определить звук окна. Выберите программу в микшере.';
    let plan={warning:fallback};
    if(match)try{
      const res=await local('window',AbortSignal.timeout(2400),null,match[1]);
      if(!res.ok)throw new Error('lookup');
      const info=await res.json();
      if(!info.supported||!window.AudioWorkletNode)plan={warning:windowsHint};
      else if(info.apps?.length===1){
        const app=info.apps[0];
        plan=risky(app)?{suggested:browser(app.name)?app:null,warning:browser(app.name)?
          'Браузер может передать и звонок. Выберите в микшере «Одна вкладка» для звука видео.':
          'Звук приложения для звонков выключен, чтобы участники не слышали себя. Изменить это можно в микшере.'}
          :{app};
      }
    }catch{}
    planned.set(track,plan);
    return plan.warning;
  }
  function previewLabel(track){
    if(manual()||excluding()&&track.getSettings().displaySurface==='monitor')return label();
    const app=planned.get(track)?.app;
    return app?'Авто · '+pretty(app.name):'';
  }
  // During replacement the previous audio stays gated until the user accepts
  // the preview. A cancelled picker therefore leaves the original mix intact.
  async function follow(track){
    if(manual())return;
    surfaceChanged(track.getSettings().displaySurface);
    suggested=planned.get(track)?.suggested||null;
    const app=planned.get(track)?.app;
    if(!app||track.readyState!=='live')return;
    const next=connecting=newInput('window'),number=++attempt;
    try{
      const context=api.context();
      await connectApplications(next,context,[{...app,volume:100}]);
      if(number!==attempt||track.readyState!=='live'){dispose(next);return;}
      if(next.closed||next.rows[0].ended)throw new Error('closed');
      next.rows[0].gain.connect(context.gain);feed=next;
    }catch{
      dispose(next);
      if(number===attempt)api.notify('Звук окна недоступен. Проверьте источник в микшере. Системный звук выключен.');
    }finally{if(connecting===next)connecting=null;}
  }
  const excluded=()=>choices.find(c=>c.key===$('excludePick').value&&c.canExclude!==false);
  function fillExclusions(){
    const pick=$('excludePick');
    const candidates=choices.filter(c=>c.canExclude!==false);
    const calls=candidates.filter(discord);
    const previous=excluding()?liveRows()[0]?.key:pick.value;
    pick.replaceChildren(new Option('Выберите программу',''));
    for(const c of candidates.slice().sort((a,b)=>Number(discord(b))-Number(discord(a))))
      pick.add(new Option(pretty(c.name),c.key));
    if(candidates.some(c=>c.key===previous))pick.value=previous;
    else if(!previous&&calls.length===1)pick.value=calls[0].key;
  }
  function explainExclusion(){
    const app=excluded();
    $('excludeHint').textContent=loading?'Ищем приложения…':!app?
      (choices.some(discord)?'Несколько процессов Discord. Оставьте один клиент и обновите список или выберите нужные программы в «Приложениях».':
       'Для звонка в Discord откройте его на ПК и обновите список. Если звонок в браузере, исключите этот браузер целиком.'):
      discord(app)?'Исключается Discord на ПК. Звонки из браузера будут слышны. Для них исключите сам браузер.':
      browser(app.name)?'Все вкладки и окна этого браузера будут без звука. Для фильма откройте его в другом браузере.':
      'Зрители услышат все звуки, включая Discord, кроме звука приложения «'+pretty(app.name)+'».';
  }
  function sync(){
    const apps=mode==='apps',exclude=mode==='exclude';
    $('mixWindows').hidden=!apps;$('mixTabHelp').hidden=mode!=='tab';$('mixExcept').hidden=!exclude;
    $('mixExcludeTab').hidden=api.surface()!=='monitor';
    if(exclude)explainExclusion();
    $('mixExcept').inert=!!connecting;
    $('excludePick').disabled=$('excludeRefresh').disabled=loading||!!connecting;
    for(const b of box.querySelectorAll('[data-mix]')){
      const on=mode===b.dataset.mix;b.classList.toggle('on',on);
      b.setAttribute('aria-pressed',String(on));b.disabled=!!connecting;
    }
    const risk=[...draft.values()].filter(c=>risky(c)&&!savedBefore.has(c.key));
    const confirm=apps&&risk.length>0;
    $('mixConsentLine').hidden=!confirm;
    $('mixConsentText').textContent=risk.some(c=>chat(c.name))?
      'Разрешаю передать звук разговора. Участники могут услышать себя.':
      'Передавать весь браузер, включая звонки в других вкладках';
    $('mixApply').textContent=connecting?'Подключение…':exclude?'Включить звук':
      apps?'Применить'+(draft.size?' · '+draft.size:''):'Выбрать вкладку';
    $('mixApply').disabled=!!connecting||exclude&&(loading||api.surface()!=='monitor'||!excluded())||
      apps&&(loading||!draft.size||draft.size>maximum||confirm&&!$('mixConsent').checked);
    $('mixRefresh').disabled=loading||!!connecting;
    $('mixWindows').inert=!!connecting;
    $('mixClear').disabled=!!connecting;
  }
  function displayList(){
    const list=$('mixRows');list.replaceChildren();
    const term=$('mixFind').value.trim().toLowerCase();
    const rows=choices.filter(a=>(pretty(a.name)+' '+a.name).toLowerCase().includes(term));
    if(!rows.length){
      list.append(el('p','mix-empty',loading?'Ищем приложения…':term?'Ничего не найдено':'Откройте окно приложения и обновите список.'));
    }
    for(const app of rows){
      const row=el('div','mix-row'),label=el('label','mix-who'),pick=el('input','mix-check');
      pick.type='checkbox';pick.checked=draft.has(app.key);pick.setAttribute('aria-label',pretty(app.name));
      const note=el('span','mix-copy'),name=pretty(app.name);
      const text=browser(app.name)?'Весь браузер, включая звонки':chat(app.name)?'Разговор может дать эхо':
        app.windows>1?'Все окна приложения · '+app.windows:'Звук приложения';
      note.append(el('b','truncate',name),el('small','truncate',text));
      const badge=el('span','mix-badge',Array.from(name)[0].toUpperCase());badge.setAttribute('aria-hidden','true');
      label.append(pick,badge,note);
      const slider=el('input','mix-volume'),level=el('output','mix-level');
      slider.type='range';slider.min='0';slider.max='100';slider.step='1';
      slider.setAttribute('aria-label','Громкость в эфире · '+name);
      slider.value=String(draft.get(app.key)?.volume??100);
      function paint(){
        row.classList.toggle('chosen-audio',pick.checked);
        row.classList.toggle('mix-sensitive',risky(app));
        slider.style.setProperty('--fraction',slider.value+'%');
        slider.disabled=!pick.checked;level.textContent=pick.checked?slider.value+'%':'Выкл.';
      }
      pick.onchange=()=>{
        if(pick.checked&&draft.size===maximum){
          pick.checked=false;message('Можно выбрать до '+maximum+' приложений одновременно.',true);return;
        }
        if(pick.checked)draft.set(app.key,{...app,volume:Number(slider.value)});
        else draft.delete(app.key);
        if(risky(app))$('mixConsent').checked=false;
        paint();message();sync();
      };
      slider.oninput=()=>{
        const item=draft.get(app.key);if(item)item.volume=Number(slider.value);
        paint();
      };
      row.append(label,slider,level);list.append(row);paint();
    }
    sync();
  }
  async function refresh(){
    const num=++request;
    choices=[];loading=true;message();displayList();
    try{
      if(location.hostname!=='127.0.0.1'||location.protocol!=='http:')throw new Error('unsupported');
      const response=await local('list',AbortSignal.timeout(5000)),info=await response.json();
      if(num!==request||!box.open)return;
      if(!info.supported||!window.AudioWorkletNode)throw new Error('unsupported');
      maximum=info.max;
      choices=info.apps.sort((a,b)=>Number(draft.has(b.key))-Number(draft.has(a.key))||
        Number(chat(a.name))-Number(chat(b.name))||pretty(a.name).localeCompare(pretty(b.name),'ru'));
      for(const key of draft.keys())if(!choices.some(c=>c.key===key))draft.delete(key);
      fillExclusions();
    }catch(err){
      if(num!==request||!box.open)return;
      draft.clear();fillExclusions();
      if(err.message==='unsupported'){
        mode='tab';
        message(windowsHint,true);
      }else message('Не удалось получить список приложений. Нажмите «Обновить» или выберите вкладку.',true);
    }finally{
      if(num===request&&box.open){loading=false;displayList();}
    }
  }
  function cancel(){
    request++;attempt++;dispose(connecting);connecting=null;loading=false;
    draft.clear();savedBefore.clear();choices=[];$('mixRows').replaceChildren();
    $('excludePick').replaceChildren();
  }
  function finish(){
    if(box.open)box.close();
  }
  function open(){
    if(box.open||api.blocked())return;
    api.review(true);
    $('mixShield').hidden=!api.guarded();
    mode=excluding()?'exclude':feed?.kind==='tab'||api.embedded()?'tab':'apps';
    $('mixActive').textContent=label()||(api.embedded()?'Звук показываемой вкладки':'Без звука');
    $('mixFind').value='';$('mixConsent').checked=false;
    draft=new Map((excluding()?[]:liveRows()).filter(c=>c.key).map(c=>[c.key,{key:c.key,name:c.name,volume:c.volume}]));
    savedBefore=new Set(draft.keys());
    // Suggest the selected browser, but require separate, explicit consent
    // before sending audio from every tab. No pending suggestion is audible.
    if(suggested&&!feed&&api.surface()==='window')draft.set(suggested.key,{...suggested,volume:100});
    box.showModal();refresh();
  }
  async function apply(){
    if($('mixApply').disabled||connecting)return;
    const filtered=mode==='exclude';
    if(filtered&&(api.surface()!=='monitor'||!excluded()))return;
    const rows=filtered?[{...excluded(),volume:100}]:[...draft.values()];
    if(mode==='apps'&&(feed?.kind==='apps'||feed?.kind==='window')&&rows.length===liveRows().length&&liveRows().every(c=>draft.has(c.key))){
      for(const c of liveRows())setGain(c,draft.get(c.key).volume);
      api.change();finish();return;
    }
    const number=++attempt;
    const next=connecting=newInput(mode);
    sync();message();
    try{
      const context=api.context();
      if(mode==='tab')await connectTab(next,context);
      else await connectApplications(next,context,rows);
      if(number!==attempt||!box.open){dispose(next);return;}
      if(next.closed||next.rows.some(row=>row.ended))throw new Error('source closed');
      forget();feed=next;connecting=null;
      for(const c of liveRows())c.gain.connect(context.gain);
      api.change();finish();
    }catch(err){
      dispose(next);
      if(number!==attempt||!box.open)return;
      connecting=null;
      if(!['AbortError','NotAllowedError'].includes(err.name)){
        message(mode==='tab'?'Выберите именно вкладку браузера и включите её звук. Прежние настройки сохранены.':
          mode==='exclude'?'Не удалось исключить приложение. Обновите список. Прежние настройки сохранены.':
          'Не удалось подключить приложение. Обновите список и попробуйте снова. Прежние настройки сохранены.',true);
      }else message('Выбор отменён. Прежние настройки сохранены.');
      sync();
    }
  }
  for(const b of box.querySelectorAll('[data-mix]'))b.onclick=()=>{mode=b.dataset.mix;sync();};
  for(const id of ['mixSetup','mixLive','mixEdit'])$(id).onclick=open;
  $('mixRefresh').onclick=$('excludeRefresh').onclick=refresh;
  $('excludePick').onchange=sync;
  $('mixFind').oninput=displayList;
  $('mixConsent').onchange=sync;
  $('mixClear').onclick=()=>{forget();$('autoWindow').checked=false;api.change();finish();};
  $('mixApply').onclick=apply;
  box.addEventListener('close',()=>{if(box.open)return;cancel();api.review(false);});
  return {
    enabled:()=>!!feed, audible:()=>liveRows().some(c=>c.volume>0),
    label,gate,open,manual,excluding,prepareWindow,previewLabel,follow,surfaceChanged,
    suggestion:()=>suggested?pretty(suggested.name):'',
    reset:()=>{cancel();detach();finish();}
  };
};
