// Only populate the picker while its dialog is open. Update recovery can
// re-enumerate without thumbnails. Never persist titles or send them to peers.
window.FrameSources=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const local=location.origin.startsWith('http://127.0.0.1:')&&window.MediaStreamTrackGenerator&&window.VideoFrame;
  const info=new WeakMap();
  const request=(action,key,signal)=>fetch('./video-'+action,{method:'POST',headers:{'X-Frame-Video':key},
    cache:'no-store',redirect:'error',signal});
  const borderKey='frameroom.showCaptureBorder.v1';
  const controls=[$('showCaptureBorder'),$('qualityCaptureBorder')];
  const captures=new Set();
  let legacy=false,hasCrop;
  let showBorder=false,explicit=false,canChange=null,checking=false,updating=false,unsaved=false;
  try{
    const saved=localStorage.getItem(borderKey);
    showBorder=saved==='true';explicit=showBorder||saved==='false';
  }
  catch{showBorder=true;unsaved=true;}
  // The original .off request is automatic: use WGC if the preferred
  // Windows 10 backend is unavailable. An explicit opt-out survives swaps.
  const borderToken=()=>showBorder?'on':explicit?'strict':'off';
  function borderState(id){
    const input=id&&[...captures].find(c=>c.id===id);
    return {local:!!local,legacy,supported:canChange,checking,updating,unsaved,
      mode:showBorder?'on':explicit?'off':'auto',actual:input?.border??null};
  }
  function paintBorder(){
    const mismatch=[...captures].some(input=>input.border!==showBorder);
    let note=updating?'Применяем…':!local?'Доступно в FrameRoom для Windows x64.':
      canChange===false?'Эта версия Windows требует рамку. Отключение недоступно.':
      canChange===null?checking?'Проверяем поддержку Windows…':'Не удалось проверить Windows. Откройте настройки снова.':
      mismatch&&legacy&&hasCrop?.()?'Применим со следующего источника, чтобы сохранить границы области.':
      mismatch?'Режим недоступен. Для текущего захвата Windows сохранила прежнюю рамку.':
      captures.size?(showBorder?'Рамка включена для текущего захвата.':'Рамка выключена для текущего захвата.'):
      'Видна только вам при показе окна или монитора. Выбор сохраняется на этом ПК.';
    if(legacy&&canChange&&!showBorder&&!updating&&!mismatch)
      note=explicit?'Windows 10 · без рамки. Если окно игры чёрное или тормозит, включите рамку.':
        'Авто · сначала без рамки. Если источник не поддерживает этот режим, Windows покажет рамку.';
    if(unsaved)note+=' Настройка не сохранена.';
    for(const toggle of controls){
      toggle.disabled=!canChange||updating;toggle.checked=canChange===false||showBorder;
      $(toggle.id+'Note').textContent=note;
    }
  }
  async function checkBorder(){
    if(!local||canChange!==null||checking)return paintBorder();
    checking=true;paintBorder();
    try{
      const response=await request('border','support',AbortSignal.timeout(3000));
      const status=await response.json();
      legacy=status.compatibility===true;
      canChange=status.supported===true;
    }catch{}finally{checking=false;paintBorder();}
  }
  async function setBorder(mode,id){
    if(updating||!canChange||!['auto','off','on'].includes(mode))return paintBorder();
    showBorder=mode==='on';explicit=mode!=='auto';
    try{
      if(explicit)localStorage.setItem(borderKey,String(showBorder));
      else localStorage.removeItem(borderKey);
      unsaved=false;
    }catch{unsaved=true;}
    updating=true;paintBorder();
    try{
      if(legacy&&hasCrop?.())return;
      // The replacement sheet can change the preference for the next pick
      // (id === '') or its private preview, never the held original.
      await Promise.all([...captures].filter(c=>id===undefined||id===c.id).map(async input=>{
        input.requested=showBorder;
        try{
          const res=await request('border',input.id+'.'+borderToken(),AbortSignal.timeout(3200));
          const {actual}=await res.json();
          input.border=actual===0?false:actual===1?true:null;
        }catch{input.border=null;}
      }));
    }finally{updating=false;paintBorder();if(captures.size)refreshPanel?.();}
  }
  let refreshPanel;
  for(const id of ['prefsBox','qualityBox']){
    const box=$(id);
    new MutationObserver(()=>{if(box.open)checkBorder();}).observe(box,{attributes:true,attributeFilter:['open']});
  }
  for(const toggle of controls)toggle.onchange=()=>setBorder(toggle.checked?'on':'off');
  const preset=bounds=>bounds.height.max*100+bounds.frameRate.max;
  // Use two read-only WebView2 slots in the desktop shell. A failed mapping
  // falls back before the one-shot offer is consumed. After capture begins,
  // an error ends that source, without re-opening it or changing the target.
  function readFrames(id,key,receive,end){
    const web=window.frameRoomCapture&&window.chrome?.webview;
    const stride=2560*1440*1.5,controller=new AbortController();
    let worker,buffer,timer,refresh,last,lastTime=0,lastStamp=-1,border;
    let closed=false,writing=false,waiting=false;
    function post(op){web.postMessage('fr-capture '+op+' '+id);}
    function stamp(){return lastStamp=Math.max(lastStamp+1,Math.round(performance.now()*1000));}
    function unbind(){
      clearTimeout(timer);clearInterval(refresh);
      if(!web)return;
      web.removeEventListener('sharedbufferreceived',onBuffer);
      web.removeEventListener('message',onMessage);
      try{post('close');}catch{}
      if(buffer)try{web.releaseBuffer(buffer);}catch{}
    }
    function stop(){
      if(closed)return;
      closed=true;controller.abort();
      if(worker)worker.terminate();else unbind();
      last?.close();last=null;buffer=null;
    }
    function fallback(){
      if(closed||worker||buffer)return;
      unbind();
      try{
        worker=new Worker('stream/frames.js');
        worker.onerror=end;
        worker.onmessage=async({data})=>{
          if(!data)return end();
          await receive(data);
          if(!closed&&typeof data.border!=='boolean')worker.postMessage('ready');
        };
        worker.postMessage(key);
      }catch{end();}
    }
    async function onBuffer(event){
      if(closed||worker||event.additionalData?.type!=='fr-capture'||event.additionalData.id!==id)return;
      try{
        const view=event.getBuffer();
        if(buffer||view.byteLength!==2*stride){
          web.releaseBuffer(view);
          return buffer?end():fallback();
        }
        buffer=view;clearTimeout(timer);
        // The validated HTTP session stays open until capture stops. NV12
        // bypasses network buffers and the worker's packet reconstruction.
        const response=await request('stream',key+'.shared',controller.signal);
        if(response.ok)await response.body.getReader().read();
      }catch{}
      if(!closed)end();
    }
    async function onMessage({data}){
      if(closed||worker||typeof data!=='string'||data.length>96)return;
      const [tag,op,item,s,w,h,b]=data.split(' ');
      if(tag!=='fr-capture'||item!==id)return;
      if(op==='unavailable')return fallback();
      const slot=Number(s),width=Number(w),height=Number(h);
      if(!buffer||op!=='frame'||waiting||!['0','1'].includes(s)||!['0','1'].includes(b)||
          !(width>=4&&width<=2560&&width%4===0&&height>=2&&height<=1440&&height%2===0))return end();
      try{
        waiting=true;
        if(border!==b){border=b;receive({border:b==='1',shared:true});}
        const bytes=new Uint8Array(buffer,slot*stride,width*height*1.5);
        // VideoFrame copies NV12 synchronously. Never transfer or write the
        // shared mapping. Keep only a clone for still-image refreshes.
        const frame=new VideoFrame(bytes,{format:'NV12',codedWidth:width,codedHeight:height,
          colorSpace:{matrix:'bt709',primaries:'bt709',transfer:'bt709',fullRange:false},timestamp:stamp()});
        last?.close();last=frame.clone();lastTime=performance.now();
        await receive(frame);
        waiting=false;
        if(!closed)post('ready');
      }catch{end();}
    }
    if(web?.releaseBuffer&&/^[0-9a-f]{32}$/.test(id)){
      try{
        web.addEventListener('sharedbufferreceived',onBuffer);
        web.addEventListener('message',onMessage);
        timer=setTimeout(fallback,600);
        refresh=setInterval(async()=>{
          if(!last||waiting||closed||writing||performance.now()-lastTime<=700)return;
          try{
            writing=true;lastTime=performance.now();
            await receive(new VideoFrame(last,{timestamp:stamp()}));
          }catch{end();}finally{writing=false;}
        },500);
        post('open');
      }catch{fallback();}
    }else fallback();
    return stop;
  }
  const validIdentity=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
  // Compare against a fresh enumeration. Only a new single-use offer can
  // open capture, and Windows rechecks its identity before the first frame.
  async function restore(mode,continuity){
    if(!local||!['window','monitor'].includes(mode)||!validIdentity(continuity))return null;
    try{
      const response=await request('list',mode,AbortSignal.timeout(3500));
      if(!response.ok)return null;
      const data=await response.json();
      if(data.supported!==true||!Array.isArray(data.items))return null;
      const matches=data.items.filter(item=>item?.continuity===continuity);
      if(matches.length!==1)return null;
      const item=matches[0];
      if(!/^[0-9a-f]{32}$/.test(item.id)||typeof item.title!=='string'||!item.title.trim()||
        (mode==='window'?!/^[1-9]\d{0,9}$/.test(item.window):item.window!=null))return null;
      return {...item,restoredMode:mode};
    }catch{return null;}
  }
  function open(item,mode,bounds,signal){
    return new Promise((resolve,reject)=>{
      if(item.restoredMode&&(mode!==item.restoredMode||!validIdentity(item.continuity)))return reject(Error('restore'));
      if(signal.aborted)return reject(Error('aborted'));
      const track=new MediaStreamTrackGenerator({kind:'video'}), writer=track.writable.getWriter();
      const stream=new MediaStream([track]);
      const token=borderToken();
      let closed=false,started=false,stop;
      const timeout=setTimeout(()=>close(true),6500);
      function close(ended=false){
        if(closed)return;
        closed=true;clearTimeout(timeout);
        captures.delete(info.get(track));paintBorder();
        signal.removeEventListener('abort',abort);
        stop?.();track.stop();writer.abort().catch(()=>{});
        if(!started)reject(Error(legacy&&token==='strict'?'noBorder':'native'));
        else if(ended)track.dispatchEvent(new Event('ended'));
      }
      const abort=()=>close();
      signal.addEventListener('abort',abort,{once:true});
      info.set(track,{mode,id:item.id,continuity:validIdentity(item.continuity)?item.continuity:null,
        requested:showBorder,handle:item.window,close:abort,async tune(bounds){
        const res=await request('quality',item.id+'.'+preset(bounds),AbortSignal.timeout(2300));
        if(!res.ok||await res.json()!==true)throw Error('quality');
      }});
      async function receive(frame){
        if(typeof frame?.border==='boolean'){
          if(!closed){
            const meta=info.get(track);meta.border=frame.border;meta.shared=frame.shared===true;
            captures.add(meta);paintBorder();
          }
          return;
        }
        if(!frame)return close(true);
        try{
          if(closed)return;
          await writer.write(frame);
          if(closed)return;
          if(!started){
            started=true;clearTimeout(timeout);signal.removeEventListener('abort',abort);resolve(stream);
          }
        }catch{close(true);}
        finally{frame.close();}
      }
      const key=item.id+'.'+preset(bounds)+'.'+token+(item.restoredMode?'.resume':'');
      stop=readFrames(item.id,key,receive,()=>close(true));
    });
  }
  function setup(choose,refresh,cropped){
    refreshPanel=refresh;hasCrop=cropped;
    const root=$('gallery'),cards=$('sourceCards'),input=$('sourceSearch');
    let ctx=null,swapMode=null,enabled=!!local;
    const urls=new Set();
    function clear(){
      ctx?.controller.abort();ctx?.observer?.disconnect();ctx=null;
      urls.forEach(url=>URL.revokeObjectURL(url));urls.clear();
      cards.replaceChildren();input.value='';root.hidden=true;$('systemPick').hidden=true;
      $('shareSheet').classList.remove('picking-source');
    }
    function message(text){
      $('sourceEmpty').hidden=!text;$('sourceEmpty').textContent=text;
    }
    function filter(){
      const q=input.value.toLocaleLowerCase().trim();
      let count=0;
      for(const card of cards.children){
        card.hidden=!card.textContent.toLocaleLowerCase().includes(q);
        if(!card.hidden)count++;
      }
      $('sourceCount').textContent=(ctx.mode==='window'?'Окон · ':'Экранов · ')+count;
      message(count?'':q?'Совпадений нет. Проверьте название.':ctx.mode==='window'?
        'Разверните нужное окно и обновите список.':'Нет доступных экранов. Обновите список или откройте выбор браузера.');
    }
    async function thumbnail(job,card){
      try{
        const res=await request('still',card.item.id,AbortSignal.any([job.controller.signal,AbortSignal.timeout(2500)]));
        if(!res.ok)return;
        const blob=await res.blob();
        if(job!==ctx||!card.isConnected)return;
        const image=new Image();image.alt='';
        image.onerror=()=>image.remove();
        image.src=URL.createObjectURL(blob);urls.add(image.src);
        card.querySelector('.card-shot').append(image);
      }catch{} // Some programs cannot provide a still; keep their icon and name.
    }
    async function drain(job){
      if(job.loading)return;
      job.loading=true;
      while(job===ctx&&job.queue.length){
        const card=job.queue.shift();
        if(card.hidden)continue;
        job.observer.unobserve(card);
        await thumbnail(job,card);
      }
      job.loading=false;
    }
    async function pick(item){
      const job=ctx;
      if(!job)return;
      const play=choose(job.mode,item);
      if(item?.entry)await play;
      if(job.swap)$('switchSheet').close();
    }
    function draw(job,items){
      job.queue=[];
      job.observer=new IntersectionObserver(entries=>{
        if(ctx!==job)return;
        for(const e of entries)if(e.isIntersecting&&!job.queue.includes(e.target))job.queue.push(e.target);
        drain(job);
      },{root:cards});
      for(const item of items){
        const b=document.createElement('button');
        b.type='button';b.className='source-card';b.item=item;b.title=item.title;
        b.innerHTML='<span class="card-shot"><svg><use href="'+(job.mode==='window'?'#luAppWindow':'#luMonitor')+'"/></svg></span>'+
          '<span class="card-name" dir="auto"></span><span class="card-meta" dir="auto"></span>';
        b.children[1].textContent=item.title;
        b.children[2].textContent=item.app+'  ·  '+item.width+' × '+item.height;
        b.onclick=()=>pick(item);
        cards.append(b);job.observer.observe(b);
      }
      input.disabled=false;$('refreshSources').disabled=false;
      filter();
    }
    function layout(mode,swap,visible){
      root.hidden=!visible;
      $('systemPick').hidden=!visible;
      const foot=$(swap?'switchSheet':'shareSheet').querySelector('.sheet-foot');
      if($('systemPick').parentNode!==foot)foot.insertBefore($('systemPick'),foot.querySelector('.cancelbtn'));
      $('shareSheet').classList.toggle('picking-source',visible&&!swap);
      if(!swap){
        $('previewSlot').hidden=visible||mode==='browser';
        $('primary').hidden=visible;
        if(mode==='browser'&&!$('primary').disabled)$('primaryText').textContent='Выбрать в браузере';
        if(visible)$('scopeHint').textContent='Нажмите на карточку для предпросмотра';
      }else{
        $('swapSystem').hidden=visible;
        $('swapSystem').textContent=mode==='browser'?'Выбрать в браузере':mode==='window'?'Выбрать окно':'Выбрать экран';
        for(const b of document.querySelectorAll('[data-swap]')){
          b.classList.toggle('on',mode===b.dataset.swap);
          b.setAttribute('aria-pressed',String(mode===b.dataset.swap));
        }
        for(const [id,type] of [['Window','window'],['Audio','browser'],['Screen','monitor']])
          $('switch'+id+'Label').hidden=$('switchSheet').dataset.manual==='true'||enabled&&mode!==type;
      }
    }
    async function show(mode,swap){
      const visible=enabled&&mode!=='browser';
      if(ctx&&ctx.mode===mode&&ctx.swap===swap){layout(mode,swap,visible);return;}
      clear();
      const job=ctx={mode,swap,controller:new AbortController()};
      $(swap?'sourcesSwap':'sourcesStart').append(root);
      layout(mode,swap,visible);
      if(!visible)return;
      if(explicit&&!showBorder)checkBorder();
      root.dataset.mode=mode;
      $('sourceCount').textContent='';input.disabled=true;$('refreshSources').disabled=true;
      message('Ищем доступные источники…');
      try{
        const res=await request('list',mode,AbortSignal.any([job.controller.signal,AbortSignal.timeout(3500)]));
        const data=await res.json();
        if(ctx!==job)return;
        if(!data.supported){enabled=false;layout(mode,swap,false);return;}
        draw(job,data.items);
      }catch{
        if(ctx===job){
          message('Не удалось загрузить список. Обновите его или выберите через браузер.');
          $('refreshSources').disabled=false;
        }
      }
    }
    function sync(mode,start){
      if($('switchSheet').open&&swapMode)show(swapMode,true);
      else if(start&&$('shareSheet').open)show(mode,false);
      else{
        if(ctx)clear();
        $('primary').hidden=false;$('previewSlot').hidden=false;
      }
    }
    input.oninput=()=>{if(ctx)filter();};
    $('refreshSources').onclick=()=>{if(ctx){const {mode,swap}=ctx;clear();show(mode,swap);}};
    $('swapSystem').onclick=$('systemPick').onclick=()=>pick();
    $('shareSheet').addEventListener('close',()=>{if(!ctx?.swap&&!$('shareSheet').open)clear();});
    $('switchSheet').addEventListener('close',()=>{if(!$('switchSheet').open){swapMode=null;if(ctx?.swap)clear();}});
    for(const b of document.querySelectorAll('[data-swap]'))b.onclick=()=>{
      swapMode=b.dataset.swap;show(swapMode,true);
      if(!enabled&&swapMode!=='browser')pick();
    };
    return {sync,clear,swap(mode){swapMode=mode;show(mode,true);}};
  }
  return {setup,open,restore,border:{state:borderState,check:checkBorder,set:setBorder},
    info:t=>info.get(t),kind:t=>info.get(t)?.mode||t?.getSettings().displaySurface};
})();
