// Only text is sent. Resolve one URL per card locally and give the native
// player a canonical source, never arbitrary markup or the chat's address.
function createVideoResolver30(source){
 const rules=new Map(source.trim().split(/\r?\n/).map(row=>{
  const [kind,pattern,...hosts]=row.trim().split(/\s+/);
  return [kind,{pattern:new RegExp('^(?:'+pattern+')$'),hosts}];
 }));
 const names={youtube:'YouTube',vk:'VK Видео',rutube:'RUTUBE',vimeo:'Vimeo'};
 function seconds(value){
  if(!value)return 0;
  const m=/^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(\d{1,6})?s?$/i.exec(value);
  return m?Math.min(604800,Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0)):0;
 }
 function resolve(input){
  if(input.length>2048||!/^(?:https?:\/\/)?[a-z0-9.-]+\//i.test(input)||/[\\\x00-\x20\x7f<>"\u202a-\u202e\u2066-\u2069]/.test(input))return;
  let u;
  try{u=new URL(/^https?:\/\//i.test(input)?input:'https://'+input);}catch{return;}
  if(u.port||u.username||u.password||!['http:','https:'].includes(u.protocol))return;
  const host=u.hostname.replace(/^(www|m)\./,''),path=u.pathname,get=k=>u.searchParams.get(k)||'';
  let kind,src,id,time=0;
  if(['youtube.com','youtu.be','music.youtube.com','youtube-nocookie.com'].includes(host)){
   kind='youtube';
   if(host==='youtu.be')id=/^\/([\w-]{11})\/?$/.exec(path)?.[1];
   else if(path==='/watch')id=get('v');
   else id=/^\/(?:embed|shorts|live|v)\/([\w-]{11})\/?$/.exec(path)?.[1];
   if(!/^[a-zA-Z0-9_-]{11}$/.test(id||''))return;
   time=seconds(get('t')||get('start')||new URLSearchParams(u.hash.slice(1)).get('t'));
   src='https://www.youtube-nocookie.com/embed/'+id+'?playsinline=1&autoplay=1'+(time?'&start='+time:'');
  }else if(['vkvideo.ru','vk.com','vk.ru'].includes(host)){
   kind='vk';
   const pair=path==='/video_ext.php'?[null,get('oid'),get('id')]:
    /^\/?(?:video|clip)(-?\d{1,12})_(\d{1,12})\/?$/.exec(path)||
    /^(?:video|clip)(-?\d{1,12})_(\d{1,12})(?:\/|$)/.exec(get('z'));
   if(!pair||!(/^-?[1-9]\d{0,11}$/.test(pair[1])&&/^[1-9]\d{0,11}$/.test(pair[2])))return;
   const hash=get('hash');
   if(hash&&!/^[a-f0-9]{8,64}$/i.test(hash))return;
   src='https://vkvideo.ru/video_ext.php?oid='+pair[1]+'&id='+pair[2]+(hash?'&hash='+hash:'')+'&autoplay=1';
  }else if(host==='rutube.ru'){
   kind='rutube';id=/^\/(?:video|shorts|play\/embed)\/([a-f0-9]{32})\/?$/i.exec(path)?.[1];
   if(!id)return;
   time=seconds(get('t'));
   src='https://rutube.ru/play/embed/'+id.toLowerCase()+'/?autoplay=1'+(time?'&t='+time:'');
  }else if(host==='vimeo.com'||host==='player.vimeo.com'){
   kind='vimeo';
   const video=/^\/(?:video\/)?([1-9]\d{0,11})(?:\/([a-f0-9]{8,24}))?\/?$/.exec(path);
   if(!video)return;
   const h=video[2]||get('h');if(h&&!/^[a-f0-9]{8,24}$/.test(h))return;
   src='https://player.vimeo.com/video/'+video[1]+'?'+(h?'h='+h+'&':'')+'dnt=1&autoplay=1';
  }else{
   kind='file';if(u.protocol!=='https:'||!rules.get('file').hosts.includes(u.hostname))return;
   src=u.origin+u.pathname+u.search;
  }
  if(src.length>2048||!rules.get(kind)?.pattern.test(src))return;
  u.protocol='https:';
  return {kind,src,raw:input,original:/^https:\/\//i.test(input)?input:u.href,label:names[kind]||u.hostname,time};
 }
 return text=>{
  const result=[];
  if(typeof text!=='string'||text.length>3000)return result;
  // Consume complete URLs first so an embedded redirect target, an e-mail
  // address or a deceptive subdomain cannot turn into a card of its own.
  const re=/(?:^|[\s(\[«"'“])((?:https?:\/\/|(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be|vkvideo\.ru|vk\.com|vk\.ru|rutube\.ru|vimeo\.com)\/)[^\s<>"«»”]+)/gi;
  for(const match of text.matchAll(re)){
   const video=resolve(match[1].replace(/[.,!?:;)\]}'…]+$/u,''));
   if(video&&!result.some(v=>v.src===video.src))result.push(video);
   if(result.length===3)break;
  }
  return result;
 };
}

const videoLinks30=(()=>{
 const resolve=createVideoResolver30(videoRules30);
 const cache=new WeakMap();
 const bridge=frMobile?window.FrameAndroid?.chatVideo:desktop30&&window.frameRoomVideoLinks===true?
  packet=>{desktop30.postMessage('frameroom:clip:'+JSON.stringify(packet));return true;}:null;
 let active=null,frame=0;
 const skipped=new Map(),requests=new Map();
 function hint(input){
  const el=$('.lv-draft',app);
  if(!el)return;
  const v=bridge&&input.value.length>6&&!meshRoom(S.room)&&chatStore.posters?.allowed()&&publicVideo30(resolve(input.value));
  el.hidden=!v||skipped.get(S.room)===v.src;
  if(el.hidden)return;
  const text='Обложка от '+v.label+' · при отправке сайт увидит ваш IP';
  if(el.firstElementChild.textContent!==text)el.firstElementChild.textContent=text;
 }
 function canRequest(k,v){
  if(!bridge||k!==S.room||!roomOpen()||skipped.get(k)===v.src){skipped.delete(k);return false;}
  return true;
 }
 function request(v,attach){
  if(!bridge||requests.size>=3)return;
  const existing=[...requests.values()].find(r=>r.src===v.src);
  if(existing){if(existing.listeners.length<8)existing.listeners.push(attach);return;}
  const item={token:crypto.randomUUID(),src:v.src,listeners:[attach]};
  requests.set(item.token,item);
  item.timer=setTimeout(()=>requests.delete(item.token),16000);
  if(!post(item,'poster',{url:v.src,kind:v.kind})){requests.delete(item.token);clearTimeout(item.timer);}
 }
 async function receivePoster(data){
  const item=requests.get(data?.token);
  if(!item||signal.aborted)return;
  requests.delete(item.token);clearTimeout(item.timer);
  try{
   const title=posterTitle30(data.title),pic=title&&await posterImage30(data.image);
   if(pic&&!signal.aborted)for(const attach of item.listeners)attach({title,pic});
  }catch{ /* Unsupported image, keep the local artwork. */ }
 }
 const cards=m=>{
  if(!bridge||!m?.text||m.voice||m.offer?.name===m.text||meshRoom(S.room))return [];
  if(cache.get(m)?.text!==m.text)cache.set(m,{text:m.text,items:resolve(m.text)});
  return cache.get(m).items;
 };
 const format=n=>[...(n>=3600?[Math.floor(n/3600)]:[]),Math.floor(n/60)%60,n%60]
  .map((part,i)=>i?String(part).padStart(2,'0'):part).join(':');
 const glyph='<svg aria-hidden="true" width="30" height="30" viewBox="0 0 28 28"><path fill="currentColor" d="M7 5Q7 2 10 3.6L24 12Q26.5 14 24 16L10 24.4Q7 26 7 23Z"/></svg>';
 const mark=kind=>'<svg aria-hidden="true" width="21" height="16" viewBox="0 0 24 18" fill="currentColor">'+
   (kind==='youtube'?'<rect fill="#ff2345" x="0" y="1" width="24" height="16" rx="5"/><path d="M10 5.2L16.6 9 10 12.8Z"/>':
   '<rect x="1" y="1" width="22" height="16" rx="5" fill="var(--lv-accent)"/><path d="M10 5L16.5 9 10 13Z"/>')+'</svg>';
 function caption(m){
  // A single link on the last line already has its own source and copy
  // control. Leave inline links, punctuation and mention offsets intact.
  const items=cards(m),link=items[0]?.raw;
  if(items.length!==1)return m.text;
  const text=m.text.trimEnd();
  if(text===link)return '';
  return text.endsWith('\n'+link)?text.slice(0,-link.length).trimEnd():m.text;
 }
 function html(m,i){
  return cards(m).map((v,n)=>{
   const val=i+'-'+n,name=esc(v.label),playing=active?.m===m&&active.video===v;
   const poster=chatStore.posters?.forCard(m,v),title=poster?esc(poster.title):'';
   const label=v.time?'Смотреть с '+format(v.time):'Смотреть видео';
   return '<section class="linkVideo30 lv-'+v.kind+(poster?' lv-real':'')+(playing?' lv-active':'')+'" data-video="'+val+'" aria-label="Видео · '+name+'">'+
    '<div class="lv-head"><strong>'+mark(v.kind)+name+'</strong>'+(poster&&v.time?'<small>с '+format(v.time)+'</small>':'')+'<span class="grow"></span>'+
     ib('clipCopy','Copy','Скопировать ссылку',val,'lv-tool',17)+
     ib('clipWide','Maximize','Развернуть видео',val,'lv-tool lv-live',17)+ib('clipClose','X','Закрыть плеер',val,'lv-tool lv-live',18)+'</div>'+
    '<div class="lv-screen"><button type="button" class="lv-poster" '+act('clipPlay',val)+' aria-label="'+label+' · '+name+(title?' · '+title:'')+'">'+
     (poster?'<img class="lv-photo" alt="" draggable="false" src="data:image/webp;base64,'+poster.pic+'">':'')+
     '<span class="lv-play">'+glyph+'</span><span class="lv-caption" dir="auto">'+(title||label)+'</span></button>'+
     ib('clipWide','Maximize','Смотреть на большом экране',val,'lv-tool lv-expand',18)+
     '<span class="lv-live lv-loading" role="status">Открываем плеер…</span></div></section>';
  }).join('');
 }
 function post(item,command,fields={}){
  try{return !!bridge({op:'chatVideo',command,token:item.token,...fields});}catch{return false;}
 }
 function card(item){
  const r=here(),i=r?.messages.indexOf(item.m);
  if(!roomOpen()||S.room!==item.room||!r||r.retired||!(i>=0)||cards(item.m)[item.n]!==item.video)return;
  return $('.history [data-video="'+i+'-'+item.n+'"]',app);
 }
 function stop(error=false){
  const item=active;if(!item)return;
  active=null;cancelAnimationFrame(frame);frame=0;
  item.observer.disconnect();item.resize.disconnect();item.events.abort();clearTimeout(item.timeout);
  post(item,'close');
  if(S.dialog==='clipWide')dismiss();
  card(item)?.classList.remove('lv-active');
  if(error&&!signal.aborted)toast('Плеер недоступен. Можно скопировать ссылку и открыть её в браузере.');
 }
 function wide(item){
  if(active!==item||dialog.open)return;
  present('clipWide',esc(item.video.label),'<div class="lv-screen lv-large" aria-label="Видеоплеер"></div>','','lv-sheet');
  schedule();
 }
 function measure(){
  const item=active;if(!item)return;
  const node=card(item),expanded=dialog.open&&S.dialog==='clipWide';
  if(!node||!host.isConnected||host.hidden||document.hidden||!popup.hidden||dialog.open&&!expanded||voiceModel?.incoming||
     document.querySelector('dialog[open]')||document.fullscreenElement)return stop();
  const stage=expanded?$('.lv-large',dialog):$('.lv-screen',node);
  if(!stage||!stage.getClientRects().length)return stop();
  if(item.stage!==stage){
   item.stage=stage;item.resize.disconnect();item.resize.observe(stage);item.resize.observe(app);
   item.resize.observe(node.closest('.history'));
  }
  const r=stage.getBoundingClientRect(),box=(expanded?dialog:node.closest('.history')).getBoundingClientRect();
  const w=innerWidth,h=innerHeight;
  const l=Math.max(0,box.left,r.left),t=Math.max(0,box.top,r.top);
  const right=Math.min(w,box.right,r.right),bottom=Math.min(h,box.bottom,r.bottom);
  if(!w||!h||r.width<120||r.height<90||right-l<r.width*.55||bottom-t<r.height*.42)return stop();
  // Never leave an independent native surface over a menu or locked page.
  if(!expanded&&!stage.contains(root.elementFromPoint((l+right)/2,(t+bottom)/2)))return stop();
  const rect=[r.left,r.top,r.right,r.bottom,l,t,right,bottom].map((x,i)=>Math.round(10000*x/(i%2?h:w)));
  const key=rect.join(',');
  if(item.bounds===key)return;
  const open=!item.bounds;item.bounds=key;
  if(!post(item,open?'open':'place',{rect,...(open?{url:item.video.src,kind:item.video.kind}:{})}))stop(true);
 }
 function schedule(){
  if(active&&!frame)frame=requestAnimationFrame(()=>{frame=0;measure();});
 }
 function start(m,n,video,node,expand=false){
  stop();
  const item=active={m,n,video,room:S.room,token:crypto.randomUUID(),events:new AbortController(),
   observer:new MutationObserver(schedule),resize:new ResizeObserver(schedule)};
  node.classList.add('lv-active');
  item.observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['open','hidden','class']});
  item.observer.observe(host,{attributes:true,attributeFilter:['hidden']});
  item.observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','hidden']});
  const options={capture:true,passive:true,signal:item.events.signal};
  for(const event of ['scroll','transitionend','animationend'])root.addEventListener(event,schedule,options);
  window.addEventListener('resize',schedule,options);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else schedule();},options);
  document.addEventListener('fullscreenchange',schedule,options);
  item.timeout=setTimeout(()=>{if(active===item)stop(true);},20000);
  const stage=$('.lv-screen',node);
  if(expand||stage.clientWidth<205||node.offsetHeight>node.closest('.history').clientHeight)wide(item);
  else node.scrollIntoView({block:'nearest',behavior:'instant'});
  measure();
 }
 function action(a,v,button){
  if(a==='skipCover'){
   const input=$('#compose'),v=input&&publicVideo30(resolve(input.value));
   if(v){skipped.set(S.room,v.src);hint(input);input.focus({preventScroll:true});}
   return true;
  }
  if(!['clipPlay','clipCopy','clipClose','clipWide'].includes(a))return false;
  if(!bridge||!navigator.userActivation?.isActive||document.hidden||host.hidden||dialog.open)return true;
  const [i,n]=v.split('-').map(Number),m=here()?.messages[i],video=cards(m)[n];
  const node=button.closest('[data-video]');
  if(!video||!node||!node.isConnected||node.dataset.video!==v||!roomOpen()||here().retired)return true;
  if(a==='clipCopy'){
   const manual=()=>{
    if(signal.aborted||host.hidden||dialog.open||!node.isConnected)return;
    present('clipAddress','Ссылка на видео','<label class="field"><input readonly autofocus value="'+esc(video.original)+'"></label>','','form-sheet');
    $('input',dialog).select();
   };
   if(!navigator.clipboard?.writeText)manual();
   else navigator.clipboard.writeText(video.original).then(()=>toast('Ссылка скопирована'),manual);
  }else if(a==='clipPlay'||a==='clipWide'&&!node.classList.contains('lv-active'))start(m,n,video,node,a==='clipWide');
  else if(active?.m===m&&active.video===video){
   if(a==='clipClose')stop();else wide(active);
  }
  return true;
 }
 function status(token,state){
  if(!active||active.token!==token)return;
  if(state==='ready')clearTimeout(active.timeout);
  else if(state==='error'||state==='closed')stop(state==='error');
 }
 if(bridge){
  if(frMobile){
   listen(window,'frameroomclip',e=>status(e.detail?.token,e.detail?.state));
   listen(window,'frameroomposter',e=>receivePoster(e.detail));
  }
  else{
   const receive=e=>{
    if(typeof e.data==='string'&&e.data.startsWith('frameroom:poster:')){
     try{receivePoster(JSON.parse(e.data.slice('frameroom:poster:'.length)));}catch{}
     return;
    }
    if(typeof e.data==='string'&&e.data.startsWith('frameroom:clip:')){
     const [,,token,state]=e.data.split(':');status(token,state);
    }
   };
   desktop30.addEventListener('message',receive);
   signal.addEventListener('abort',()=>desktop30.removeEventListener('message',receive),{once:true});
  }
  listen(window,'pagehide',()=>stop());
  signal.addEventListener('abort',()=>{stop();for(const r of requests.values())clearTimeout(r.timer);requests.clear();},{once:true});
 }
 return {html,caption,action,schedule,hint,canRequest,resolve,request,available:!!bridge,close:()=>{if(!active)return false;stop();return true;},playing:()=>!!active};
})();
