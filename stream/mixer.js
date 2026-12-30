// User-approved inputs feed the outbound WebRTC track only. There is never a
// connection to local speakers, a microphone or a system-wide fallback.
window.createFrameMixer=function(api){
  'use strict';
  const $=id=>document.getElementById(id);
  const box=$('mixBox');
  const tracks=stream=>stream?.getTracks().forEach(t=>{t.stop();});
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
      if(!c)continue;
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
    else {dispose(input);if(input?.preview)api.redraw();}
  }
  function missing(input,id){
    const c=input.rows[id];
    if(!c||c.ended)return;
    c.ended=true;c.gain.disconnect();c.node.disconnect();c.node.port.postMessage('close');c.node.port.close();
    if(input.kind==='exclude'){
      delete input.rows[id];return;
    }
    if(input.rows.every(row=>row.ended)){
      fail(input,'Звук приложения отключён. Выберите источник в микшере.');return;
    }
    if(feed===input){
      api.change();
      api.notify('Приложение закрыто. Остальные источники продолжают работать.');
    }
  }
  function liveRows(){return feed?.rows.filter(c=>!c.ended)||[];}
  function label(){
    if(feed?.kind==='tab'||feed?.kind==='windowTab')return 'Отдельная вкладка';
    const rows=liveRows();
    if(excluding())return summary(feed.names);
    if(rows.length&&feed.kind==='window')return browser(rows[0].name)?pretty(rows[0].name)+' · все вкладки':'Авто · '+pretty(rows[0].name);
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
    const filtered=input.kind==='exclude';
    const res=await local(filtered?'exclude':'stream',abort.signal,filtered?[encodeNames(input.names)]:input.rows.map(c=>c.key));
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
        let row=input.rows[id];
        if(event===1&&id===255&&!input.ready){input.ready=true;ready();}
        else if(!input.ready)throw new Error('open');
        else if(event===2&&(row||filtered))missing(input,id);
        else if(event===4&&filtered){
          api.notify('Не все активные программы доступны для захвата. Проверьте звук в микшере.');
        }else if(event===0&&n&&(row||filtered&&id<24)){
          if(filtered&&!row&&input===feed&&!input.gated){
            row=makeRow(input.context,{volume:100});
            input.rows[id]=row;row.gain.connect(input.context.gain);
          }
          if(row&&!row.ended&&row.volume>0&&input===feed&&!input.gated){
            const data=chunk.slice(at+4,end);
            row.node.port.postMessage(new Int16Array(data.buffer),[data.buffer]);
          }
        }else if(event!==3)throw new Error('protocol');
        at=end;
      }
      left=chunk.slice(at);
    }
  }
  function makeRow(context,row){
    const ctx=context.ctx;
    const node=new AudioWorkletNode(ctx,'frameroom-input',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
    const c={...row,node,gain:ctx.createGain()};
    node.connect(c.gain);setGain(c,c.volume);return c;
  }
  async function connectApplications(input,context,rows){
    await queueModule(context.ctx);
    if(input.closed)throw new Error('cancelled');
    input.context=context;
    for(const row of rows)input.rows.push(makeRow(context,row));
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
    if(!feed||feed.kind==='tab'||feed.kind==='windowTab'||feed.gated===!enabled)return;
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
    if((excluding()&&surface!=='monitor')||feed?.kind==='window'||feed?.kind==='windowTab')detach();
  }
  // Resolve the explicitly selected window locally. A generic label, a browser
  // window or a call must never result in implicit system or call audio.
  async function prepareWindow(track){
    const handle=FrameSources.info(track)?.handle;
    const match=handle?[null,handle]:/^window:([1-9]\d{0,9}):0$/.exec(track.label);
    const fallback='Не удалось определить звук окна. Выберите программу в микшере.';
    let plan={warning:fallback};
    if(match)try{
      const res=await local('window',AbortSignal.timeout(2400),null,match[1]);
      if(!res.ok)throw new Error('lookup');
      const info=await res.json();
      if(!info.supported||!window.AudioWorkletNode)plan={warning:windowsHint};
      else if(info.apps?.length===1){
        const app=info.apps[0];
        if(browser(app.name))plan={suggested:app};
        else if(risky(app))plan={warning:'Звук приложения для звонков выключен, чтобы участники не слышали себя. Изменить это можно в микшере.'};
        else plan={app};
      }
    }catch{}
    planned.set(track,plan);
    return plan.warning;
  }
  // A browser process can play other tabs, including calls. This choice
  // belongs to one video track. Keep it disconnected until the swap commits.
  function browserChoice(track,pending){
    const plan=planned.get(track);
    if(!plan?.suggested||manual())return null;
    const input=pending?plan.staged:feed;
    const state=input?.closed?'off':input?.kind==='windowTab'?'tab':input?.kind==='window'?'all':'off';
    return {state,name:pretty(plan.suggested.name)};
  }
  function releaseWindow(track){
    const plan=planned.get(track);
    if(!plan)return;
    planned.delete(track);
    dispose(plan.staged);dispose(plan.loading);
  }
  function attachBrowser(plan,input){
    detach();
    suggested=plan.suggested;
    if(!input||input.closed)return;
    input.preview=false;input.rows[0].gain.connect(api.context().gain);
    feed=input;
  }
  async function selectBrowser(track,pending,choice){
    const plan=planned.get(track);
    if(!plan?.suggested||manual()||plan.loading)return;
    const next=choice==='off'?null:newInput(choice==='tab'?'windowTab':'window');
    plan.loading=next;
    try{
      if(next){
        const context=api.context();
        if(choice==='tab')await connectTab(next,context);
        else await connectApplications(next,context,[{...plan.suggested,volume:100}]);
        if(next.closed||next.rows[0].ended||track.readyState!=='live'||planned.get(track)!==plan)
          throw Error('closed');
      }
      if(pending){
        dispose(plan.staged);plan.staged=next;
        if(next)next.preview=true;
      }else attachBrowser(plan,next);
    }catch(error){dispose(next);throw error;}
    finally{plan.loading=null;}
  }
  function prepareScreen(track,enabled,persist=true){
    planned.set(track,{screen:true,enabled,persist});
  }
  function previewLabel(track){
    if(manual())return label();
    const plan=planned.get(track);
    if(plan?.suggested){
      const choice=browserChoice(track,true);
      return choice.state==='all'?choice.name+' · все вкладки':choice.state==='tab'?'Одна вкладка':'';
    }
    if(plan?.screen)return plan.enabled?screenLabel():'';
    const app=plan?.app;
    return app?'Авто · '+pretty(app.name):'';
  }
  // During replacement the previous audio stays gated until the user accepts
  // the preview. A cancelled picker therefore leaves the original mix intact.
  async function follow(track){
    if(manual())return;
    surfaceChanged(FrameSources.kind(track));
    const plan=planned.get(track);
    if(plan?.screen){
      if(plan.enabled&&excluding())return;
      detach();
      // One-off audio consent in Lumo must not change the classic
      // panel's default or replace its locally stored exclusion list.
      if(plan.persist)remember(plan.enabled);
      if(!plan.enabled)return;
      const number=++attempt,next=connecting=newInput('exclude');
      next.names=saved.slice();
      try{
        await connectApplications(next,api.context(),[]);
        if(number!==attempt||track.readyState!=='live'){dispose(next);return;}
        if(next.closed)throw new Error('closed');
        feed=next;
      }catch{
        dispose(next);
        if(number===attempt)api.notify('Автозвук недоступен. Эфир без звука. Выберите программу или вкладку в микшере.');
      }finally{if(connecting===next)connecting=null;}
      return;
    }
    if(plan?.suggested){
      const next=plan.staged;
      plan.staged=null;
      attachBrowser(plan,next);
      if(next?.closed)api.notify('Источник звука закрыт. Выберите другой в микшере.');
      return;
    }
    suggested=null;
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
  const prefKey='frameroom.screenAudio.v1';
  const validName=name=>typeof name==='string'&&!!name.trim()&&name.length<=96&&!/[\\/:*?"<>|\x00-\x1f]/.test(name);
  const encodeNames=names=>btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(names))));
  let saved=[],rules=new Map(),preferenceError=false;
  try{
    const raw=localStorage.getItem(prefKey);
    if(raw!==null){
      const value=JSON.parse(raw);
      if(typeof value.enabled!=='boolean'||!Array.isArray(value.names)||value.names.length>64||
          !value.names.every(validName)||encodeNames(value.names).length>5000)throw new Error('invalid settings');
      saved=value.names;$('screenAudio').checked=value.enabled;
    }
  }catch{preferenceError=true;$('screenAudio').checked=false;}
  function remember(enabled,names=saved){
    saved=names.slice();$('screenAudio').checked=enabled;
    try{
      localStorage.setItem(prefKey,JSON.stringify({enabled,names:saved}));
      preferenceError=false;
    }catch{
      preferenceError=true;
      api.notify('Не удалось сохранить исключения в профиле браузера. Выбор действует в этом окне.');
    }
  }
  const summary=names=>'Без Discord'+(names.length===1?' и '+pretty(names[0]):names.length?' и ещё '+names.length:'');
  const screenLabel=()=>summary(saved);
  function fillExclusions(){
    const list=$('excludeRows');
    list.replaceChildren();
    const term=$('excludeFind').value.trim().toLowerCase();
    const live=new Map();
    for(const app of choices)if(validName(app.name)&&!discord(app))live.set(app.name.toLowerCase(),app.name);
    const apps=new Map([...rules,...live]);
    const visible=Array.from(apps).filter(([,name])=>(pretty(name)+' '+name).toLowerCase().includes(term));
    visible.sort(([k1,a],[k2,b])=>Number(rules.has(k2))-Number(rules.has(k1))||
      Number(browser(b))-Number(browser(a))||pretty(a).localeCompare(pretty(b),'ru'));
    for(const [key,name] of visible){
      const row=el('label','mix-row'),badge=el('span','mix-badge',Array.from(pretty(name))[0].toUpperCase());
      const info=el('span','mix-copy'),note=el('small','truncate'),pick=el('input','mix-check');
      info.append(el('b','truncate',pretty(name)),note);
      pick.type='checkbox';pick.setAttribute('aria-label','Исключить '+pretty(name));
      pick.checked=rules.has(key);
      const paint=()=>{
        row.classList.toggle('chosen-audio',pick.checked);
        note.textContent=!live.has(key)?(pick.checked?'Сейчас закрыто · запомнено':'Будет удалено из списка'):browser(name)?'Все окна и вкладки':
          pick.checked?'Исключено из эфира':'Звук приложения';
      };
      pick.onchange=()=>{
        if(pick.checked){
          if(rules.size>=64||encodeNames([...rules.values(),name]).length>5000){
            pick.checked=false;message('Список исключений заполнен. Уберите лишние программы.',true);return;
          }
          rules.set(key,name);
        }else rules.delete(key);
        message();paint();sync();
      };
      row.append(pick,badge,info);list.append(row);paint();
    }
    if(!visible.length)list.append(el('p','mix-empty',loading?'Ищем приложения…':
      term?'Ничего не найдено':'Откройте приложение и обновите список.'));
  }
  function sync(){
    const apps=mode==='apps',exclude=mode==='exclude';
    $('mixWindows').hidden=!apps;$('mixTabHelp').hidden=mode!=='tab';$('mixExcept').hidden=!exclude;
    $('mixExcludeTab').hidden=api.surface()!=='monitor';
    $('excludeCount').textContent='Исключено · '+(rules.size+1);
    $('excludeReset').disabled=!rules.size;
    $('mixExcept').inert=!!connecting;
    $('excludeRefresh').disabled=loading||!!connecting;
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
    $('mixApply').textContent=connecting?'Подключение…':exclude?'Сохранить':
      apps?'Применить'+(draft.size?' · '+draft.size:''):'Через браузер';
    $('mixApply').disabled=!!connecting||exclude&&(loading||api.surface()!=='monitor')||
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
      const caption=box.querySelector('.mixHeading30');
      if(caption)caption.textContent='Передавать звук программ · до '+maximum;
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
    $('excludeRows').replaceChildren();rules.clear();
  }
  function finish(){
    if(box.open)box.close();
  }
  function open(){
    if(box.open||api.blocked())return;
    api.review(true);
    $('mixShield').hidden=!api.guarded();
    const screen=api.surface()==='monitor';
    mode=excluding()||screen&&!feed&&$('screenAudio').checked?'exclude':feed?.kind==='tab'||feed?.kind==='windowTab'||api.embedded()?'tab':'apps';
    rules=new Map(saved.map(name=>[name.toLowerCase(),name]));
    $('excludeFind').value='';fillExclusions();
    $('mixWhen').textContent=api.hasSource()?'Сейчас':'При показе';
    $('mixActive').textContent=label()||(api.embedded()?'Звук показываемой вкладки':
      !api.hasSource()&&screen&&$('screenAudio').checked?screenLabel():'Без звука');
    $('mixFind').value='';$('mixConsent').checked=false;
    draft=new Map((excluding()?[]:liveRows()).filter(c=>c.key).map(c=>[c.key,{key:c.key,name:c.name,volume:c.volume}]));
    savedBefore=new Set(draft.keys());
    // Suggest the selected browser, but require separate, explicit consent
    // before sending audio from every tab. No pending suggestion is audible.
    if(suggested&&!feed&&api.surface()==='window')draft.set(suggested.key,{...suggested,volume:100});
    box.showModal();refresh();
    if(screen&&preferenceError)message('Не удалось загрузить сохранённый список. Проверьте настройки звука.',true);
  }
  async function apply(){
    if($('mixApply').disabled||connecting)return;
    const filtered=mode==='exclude';
    if(filtered&&api.surface()!=='monitor')return;
    const rows=filtered?[]:[...draft.values()];
    const names=[...rules.values()];
    if(filtered&&!api.hasSource()){
      forget();api.change();remember(true,names);finish();api.redraw();return;
    }
    if(mode==='apps'&&(feed?.kind==='apps'||feed?.kind==='window')&&rows.length===liveRows().length&&liveRows().every(c=>draft.has(c.key))){
      for(const c of liveRows())setGain(c,draft.get(c.key).volume);
      api.change();finish();return;
    }
    const number=++attempt;
    const next=connecting=newInput(mode);
    if(filtered)next.names=names;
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
      if(api.surface()==='monitor')remember(filtered,filtered?names:saved);
    }catch(err){
      dispose(next);
      if(number!==attempt||!box.open)return;
      connecting=null;
      if(filtered){forget();api.change();}
      if(!['AbortError','NotAllowedError'].includes(err.name)){
        message(mode==='tab'?'Выберите именно вкладку браузера и включите её звук. Прежние настройки сохранены.':
          mode==='exclude'?'Не удалось применить исключения. Проверьте источник звука и повторите выбор.':
          'Не удалось подключить приложение. Обновите список и попробуйте снова. Прежние настройки сохранены.',true);
      }else message('Выбор отменён. Прежние настройки сохранены.');
      sync();
    }
  }
  for(const b of box.querySelectorAll('[data-mix]'))b.onclick=()=>{mode=b.dataset.mix;sync();};
  for(const id of ['mixSetup','mixLive','mixEdit','browserMixer'])$(id).onclick=open;
  $('mixRefresh').onclick=$('excludeRefresh').onclick=refresh;
  $('excludeFind').oninput=fillExclusions;
  $('excludeReset').onclick=()=>{rules.clear();$('excludeFind').value='';fillExclusions();sync();};
  $('screenAudio').onchange=()=>{api.change();remember($('screenAudio').checked);};
  $('mixFind').oninput=displayList;
  $('mixConsent').onchange=sync;
  $('mixClear').onclick=()=>{
    forget();$('autoWindow').checked=false;api.change();finish();
    if(api.surface()==='monitor')remember(false);
    api.redraw();
  };
  $('mixApply').onclick=()=>apply();
  box.addEventListener('close',()=>{if(box.open)return;cancel();api.review(false);api.redraw();});
  return {
    updateAudio(){
      // Only resume the same automatic filter. A tab or hand-picked group
      // requires new consent, never substitution with all system audio.
      if(excluding())return {type:'screen',names:feed.names};
      if(feed?.kind==='window'&&liveRows().length===1&&!browser(liveRows()[0].name)){
        const row=liveRows()[0];return {type:'window',name:row.name,volume:row.volume};
      }
      return {type:feed?'manual':'silent'};
    },
    restoreAudio(plan){
      if(plan?.type==='screen'&&excluding()&&JSON.stringify(feed.names)===JSON.stringify(plan.names))return true;
      if(plan?.type==='window'&&feed?.kind==='window'&&liveRows().length===1&&
        liveRows()[0].name===plan.name&&Number.isFinite(plan.volume)){
        setGain(liveRows()[0],plan.volume);return true;
      }
      detach();return plan?.type==='silent';
    },
    enabled:()=>!!feed, audible:()=>excluding()||liveRows().some(c=>c.volume>0),
    browserChoice,selectBrowser,releaseWindow,
    label,screenLabel,prepareScreen,gate,open,manual,excluding,prepareWindow,previewLabel,follow,surfaceChanged,
    suggestion:()=>suggested?pretty(suggested.name):'',
    reset:()=>{cancel();detach();finish();}
  };
};
