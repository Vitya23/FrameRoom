// Capabilities live in a device-local encrypted record outside chat backups.
// They are exchanged only over the existing authenticated friendship link.
const backgroundDelivery=(()=>{
 const android=window.FrameAndroid,desktop=window.FramePush;
 const enabled=()=>android?.pushCapabilities||desktop;
 const endpoint=()=>enabled()?.endpoint;
 const own=()=>people[SELF]?.uid;
 const friend=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&friends.includes(byUid.get(id));
 const short=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
 const long=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
 const toHex=buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
 const secret=()=>toHex(crypto.getRandomValues(new Uint8Array(32)));
 const enc=new TextEncoder(),dec=new TextDecoder();
 const hash=async s=>toHex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
 const key=h=>crypto.subtle.importKey('raw',Uint8Array.from(h.match(/../g),s=>parseInt(s,16)),'AES-GCM',false,['encrypt','decrypt']);
 const aad=(kind,id,grantHash,until)=>enc.encode(['fr1',kind,id,grantHash,until].join(':'));
 const fail=()=>({ok:false});
 const native=(op,fields={})=>android?.push(op,{profile:own(),...fields}).catch(fail)||Promise.resolve(fail());
 const out=request=>android?native('pushOut',{request}):desktop.request(request).catch(fail);
 const jobs=new Map(),announced=new Set(),queues=new Map();
 let inbound={},routes={},target='',ready=false,pending=false,bound='',written=Promise.resolve(),activePull=false,again=false;
 let waiting=null,handoff=null,answer=null,openThread='',reload=false,needsSync=false,syncing=false,retry=0;
 function save(){
  const bytes=enc.encode(JSON.stringify({inbound,routes}));
  written=written.catch(()=>{}).then(()=>chatStore.pushData(bytes));
  return written;
 }
 const route=id=>ready&&friend(id)&&endpoint()&&routes[id]?.endpoint===endpoint()&&routes[id];
 const can=i=>!!route(people[i]?.uid);
 function hello(id,force=false){
  if(!ready||!friend(id)||!api.pushPeer(id)||!android||!endpoint())return;
  const p=target&&inbound[id];
  if(answer?.from===id&&force)announceAnswer();
  if(!force&&announced.has(id))return;
  if(p&&!bound)return;
  if(api.pushRoute(id,p?{endpoint:endpoint(),target,grant:p.grant,key:p.key,checkVoice:true}:{off:true}))announced.add(id);
 }
 function received(id,m){
  if(signal.aborted||!friend(id)||!api.pushPeer(id))return;
  if(short(m.wakeAnswered)){
   // A fresh, exact answer over the authenticated friend link also proves
   // liveness. The phone already checked the invitation with the relay.
   const job=waiting;
   if(job?.queued&&job.id===id&&job.ref.id===m.wakeAnswered&&current(job)&&route(id)===job.cap){
    job.live=true;job.answered=true;
    if(linked(job))direct(job);
   }
   return;
  }
  if(short(m.wakeCheck)){
   if(!m.wakeReply&&api.state().me?.presence!=='invisible')api.pushRoute(id,{wakeReply:m.wakeCheck});
   return;
  }
  if(short(m.wakeReply)){
   const job=waiting;
   if(job&&job.id===id&&job.proof===m.wakeReply&&current(job)&&linked(job)){
    job.proof='';job.live=true;
    if(job.waking)advance();else direct(job);
   }
   return;
  }
  if(!ready||!endpoint())return;
  if(m.off===true)delete routes[id];
  else{
   if(m.endpoint!==endpoint()||!long(m.target)||!long(m.grant)||!long(m.key))return;
   if(routes[id]?.target===m.target&&routes[id].key===m.key&&routes[id].grant===m.grant&&routes[id].endpoint===m.endpoint&&
      !!routes[id].checkVoice===(m.checkVoice===true))return;
   routes[id]={endpoint:m.endpoint,target:m.target,grant:m.grant,key:m.key,checkVoice:m.checkVoice===true};
  }
  save().catch(()=>toast('Не удалось сохранить доступ к фоновым сообщениям.'));
  chatOnline();render();
 }
 function refresh(){
  if(!ready||signal.aborted)return;
  for(const id of announced)if(!api.pushPeer(id))announced.delete(id);
  if(waiting?.answered&&current(waiting)&&linked(waiting))direct(waiting);
  else if(waiting&&(!friend(waiting.id)||api.pushPeer(waiting.id)))advance();
  needsSync=true;
  if(syncing)return;
  syncing=true;
  (async()=>{while(needsSync&&!signal.aborted){needsSync=false;await sync();}})()
   .catch(()=>{bound='';clearTimeout(retry);retry=setTimeout(refresh,30000);})
   .finally(()=>{syncing=false;});
 }
 async function sync(){
  let dirty=false;
  for(const set of [routes,inbound])for(const id of Object.keys(set))if(!friend(id)){delete set[id];dirty=true;}
  const s=api.state(),caps=android?.pushCapabilities;
  if(caps){
   if(caps.registering&&!slowTimer){
    slowTimer=setTimeout(()=>{slowStep='Google отвечает дольше обычного. Продолжаем регистрацию.';updateSwitch();},12000);
   }else if(!caps.registering){
    clearTimeout(slowTimer);slowTimer=0;slowStep='';
   }
   const next=caps.profile===own()&&long(caps.target)?caps.target:'';
   if(next!==target){
    target=next;bound='';announced.clear();reload=false;registrationError='';
    clearAnswer();claim=null;openThread='';
   }
   if(caps.registering)registrationError='';
   else if(!target&&caps.registrationError&&caps.registrationError!=='none'&&!pending)
    registrationError=deliveryIssue(caps.registrationError);
   updateSwitch();
  }
  if(target&&!s.alerts){await disable();return;}
  if(!target||!android){
   if(dirty)await save();
   if(caps)for(const i of friends)hello(people[i].uid);
   return;
  }
  // Don't make the user's answer wait for a round trip to the mailbox.
  opened();
  const pin=api.backup.pin(),peers=[];
  for(const i of friends.slice(0,256)){
   const p=people[i],id=p.uid;if(!friend(id))continue;
   if(!inbound[id]){
    const grant=secret();
    inbound[id]={grant,grantHash:await hash(grant),key:secret()};dirty=true;
   }
   const {grantHash,key}=inbound[id];
   peers.push({grantHash,key,name:pin?'':p.display||p.name});
  }
  const payload={peers,mode:pin?'hidden':s.phoneLock,preview:!pin&&s.phonePreview,caller:!pin&&s.phoneCaller,
   silent:['dnd','invisible'].includes(s.me?.presence)};
  const fingerprint=JSON.stringify([target,payload]);
  if(dirty)await save();
  if(signal.aborted||!target)return;
  if(fingerprint!==bound){
   const before=target;
   const response=await native('pushSync',payload);
   if(signal.aborted||!target||before!==target)return;
   if(!response.ok){
    bound='';
    registrationError='Телефон зарегистрирован. Список друзей пока не синхронизирован. Повторим при восстановлении связи.';
    updateSwitch();throw Error('sync');
   }
   bound=fingerprint;announced.clear();clearTimeout(retry);
  }
  registrationError='';updateSwitch();
  for(const i of friends)hello(people[i].uid);
  if(!reload){reload=true;pull();}
  opened();
 }
 async function disable(){
  const profile=android?.pushCapabilities?.profile||own();
  target='';bound='';inbound={};announced.clear();clearAnswer();claim=null;reload=false;
  const req=native('pushDisable',{profile});
  for(const i of friends)hello(people[i].uid,true);
  await save();return (await req).ok;
 }
 let registrationError='',pendingText='',slowStep='',slowTimer=0;
 function deliveryIssue(code){
  const tips={
   alerts:'Сначала включите «Системные уведомления» в FrameRoom.',
   permission:'Разрешите уведомления FrameRoom в настройках Android и повторите попытку.',
   gesture:'Вернитесь в FrameRoom и ещё раз нажмите на переключатель.',
   profile:'Откройте свой профиль на телефоне и повторите попытку.',
   busy:'Регистрация уже идёт. Подождите несколько секунд.',
   disabled:'Включение прервано. Повторите попытку в открытом приложении.',
   storage:'Телефон не смог сохранить параметры доставки. Проверьте свободное место.',
   play:'Недоступны сервисы Google Play. Проверьте их на телефоне.',
   installation:'Google не подтвердил установку приложения. Проверьте подключение и повторите попытку.',
   throttled:'Google временно ограничил регистрацию. Повторите попытку позже.',
   fcm:'Google не выдал адрес для уведомлений. Проверьте соединение и повторите попытку.',
   fcmAuth:'Google отклонил регистрацию устройства. Повторите попытку позже.',
   config:'Параметры Firebase в этой сборке требуют проверки.',
   dns:'Не удалось найти адрес сервера. Проверьте подключение к интернету.',
   tls:'Нет защищённого соединения. Проверьте дату и время на телефоне.',
   network:'Нет связи с сервером доставки. Проверьте подключение к интернету.',
   timeout:'Сервер не ответил вовремя. Повторите попытку.',
   http403:'Сервер не разрешил регистрацию этого устройства.',
   http429:'Слишком много попыток. Подождите минуту и попробуйте ещё раз.',
   http503:'Сервис доставки временно недоступен. Повторите попытку позже.',
   relay:'Сервер доставки прислал неожиданный ответ.',
   internal:'Не удалось изменить настройку. Повторите попытку.'
  };
  if(Object.hasOwn(tips,code))return tips[code];
  if(/^http[1-5]\d\d$/.test(code))return 'Сервер доставки вернул ошибку '+code.slice(4)+'. Повторите попытку позже.';
  return tips.internal;
 }
 function enrollmentView(){
  const caps=android?.pushCapabilities;
  const active=caps?.registering===true&&caps.profile===own();
  let text=registrationError||pendingText;
  if(active){
   const labels={installation:'Регистрируем установку в Google…',token:'Получаем адрес уведомлений…',bind:'Подключаем телефон к FrameRoom…'};
   text=labels[caps.registrationStage]||'Регистрируем телефон…';
   if(slowStep&&caps.registrationStage!=='bind')text=slowStep;
   if(caps.registrationTry>1)text+=' Попытка '+caps.registrationTry+'.';
  }else if(!text&&target&&!bound)text='Синхронизируем список друзей…';
  return {busy:pending||active,text};
 }
 function updateSwitch(){
  if(signal.aborted||S.dialog!=='settings')return;
  const button=$('[data-do=pushToggle]',dialog),status=$('#pushStatus',dialog);
  if(!button||!status)return;
  const view=enrollmentView();
  button.disabled=view.busy;
  button.setAttribute('aria-busy',String(view.busy));
  button.setAttribute('aria-checked',String(!!target));
  $('.toggle',button).classList.toggle('on',!!target);
  status.classList.toggle('danger-text',!!registrationError);
  status.textContent=view.text;
  if(status.textContent)status.scrollIntoView({block:'nearest'});
 }
 async function toggle(){
  if(enrollmentView().busy||!ready||!android?.pushCapabilities)return;
  if(!target&&!api.state().alerts){registrationError=deliveryIssue('alerts');updateSwitch();return;}
  pending=true;registrationError='';
  pendingText=target?'Отключаем доставку…':'Регистрируем телефон в Firebase…';
  updateSwitch();
  try{
   if(target){if(!await disable())registrationError=deliveryIssue('internal');return;}
   const res=await native('pushEnable');
   if(!res.ok||!long(res.target)){registrationError=deliveryIssue(res.error);return;}
   target=res.target;bound='';refresh();
  }catch{registrationError=deliveryIssue('internal');}
  finally{pending=false;pendingText='';updateSwitch();}
 }
 function settingsRow(){
  if(!android?.pushCapabilities||!ready)return '';
  const button=compactRadio('BellRing','Уведомления через Firebase',
   'Личные сообщения и звонки при закрытом приложении. Очередь сообщений зашифрована.',!!target,'pushToggle');
  const view=enrollmentView();
  return (view.busy?button.replace('<button ','<button disabled aria-busy="true" '):button)+
   `<p id="pushStatus" role="status" aria-live="polite" class="hint${registrationError?' danger-text':''}">${esc(view.text)}</p>`;
 }
 async function init(){
  if(!short(own())||meshOnly||(!android&&!desktop))return;
  try{
   const bytes=await chatStore.pushData();
   if(bytes)({inbound,routes}=JSON.parse(dec.decode(bytes)));
  }catch{return;}
  if(signal.aborted)return;
  ready=true;
  if(android){
   listen(window,'frameroompush',refresh);
   listen(window,'frameroompull',()=>pull());
   listen(window,'frameroomopen',opened);
   listen(window,'focus',opened);
   listen(window,'frameroomactivity',opened);
   listen(document,'visibilitychange',opened);
   listen(window,'frameroompushcancel',e=>{
    if(claim&&claim.id===e.detail?.id&&claim.grantHash===e.detail?.grantHash)claim=null;
    if(answer&&answer.id===e.detail?.id&&answer.grantHash===e.detail?.grantHash){clearAnswer();stage('cancel');}
   });
   listen(window,'online',()=>{refresh();pull();});
  }
  refresh();chatOnline();
 }
 async function seal(r,kind,id,until,value){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(kind,id,await hash(r.grant),until)},
   await key(r.key),enc.encode(JSON.stringify(value)));
  const bytes=new Uint8Array(12+data.byteLength);
  bytes.set(iv);bytes.set(new Uint8Array(data),12);
  if(bytes.length>18432)throw Error('Large payload');
  const body=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  return {op:'send',target:r.target,grant:r.grant,kind,id,until,body};
 }
 function personal(b,from,to){
  return b?.kind==='message'&&b.a===''&&!b.file&&short(b.id)&&b.author===from&&
   Array.isArray(b.targets)&&b.targets.length===1&&b.targets[0]===to&&typeof b.text==='string'&&b.text.length<=3000;
 }
 function peer(hash){
  return Object.keys(inbound).find(id=>inbound[id].grantHash===hash&&friend(id));
 }
 async function accept(item){
  const {kind,id,grantHash,body,until}=item,from=peer(grantHash);
  if(!target||!from||!short(id)||kind!=='message'||typeof body!=='string'||body.length>24576||
     !Number.isSafeInteger(until)||until<=Date.now())return false;
  const secretKey=await key(inbound[from].key);
  let packet;
  try{
   const bytes=Uint8Array.from(atob(body.replaceAll('-','+').replaceAll('_','/')),v=>v.charCodeAt(0));
   const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:aad(kind,id,grantHash,until)},
    secretKey,bytes.slice(12));
   packet=JSON.parse(dec.decode(raw)).packet;
  }catch(e){
   if(!['OperationError','InvalidCharacterError','SyntaxError'].includes(e.name))return false;
  }
  if(signal.aborted||!target||from!==peer(grantHash))return false;
  if(packet?.op!=='begin'||!short(packet.tag)||packet.body?.id!==id||!personal(packet.body,from,own())||!packet.body.text.trim())
   return (await native('pushDiscard',{id,grantHash})).ok;
  // Never discard a direct file transfer or acknowledge an IndexedDB failure.
  const saved=await chatStore.receiveQueued(from,packet.tag,packet.body);
  return !!saved&&!signal.aborted&&(await native('pushAck',{id,grantHash})).ok;
 }
 async function pull(){
  if(!ready||!target||signal.aborted)return;
  if(activePull){again=true;return;}
  activePull=true;
  try{
   for(let n=0;n<8&&target&&!signal.aborted;n++){
    const res=await native('pushPull');
    if(!res.ok||!Array.isArray(res.items))break;
    let count=0;
    for(const item of res.items)if(await accept(item).catch(()=>false))count++;
    if(res.items.length<32||!count)break;
   }
  }finally{
   activePull=false;if(again){again=false;queueMicrotask(pull);}
  }
 }
 function forget(tag){
  const job=jobs.get(tag);
  if(job){clearTimeout(job.timer);jobs.delete(tag);if(!job.accepted&&chatStore.stillPending(job.q))chatStore.pushSending(job.q,false);}
 }
 function offer(q,connected){
  const {tag,body:b,to}=q,r=route(to);
  if(!r||!personal(b,own(),to)||jobs.has(tag)||signal.aborted)return;
  const until=b.at+7*86400000;
  if(!Number.isSafeInteger(until)||until<=Date.now())return;
  const j={attempt:0,q},current=()=>jobs.get(tag)===j&&chatStore.stillPending(q)&&!signal.aborted;
  jobs.set(tag,j);chatStore.pushSending(q,true);
  const run=async()=>{
   if(!current()||!route(to)||Date.now()>=until){forget(tag);return;}
   const r=route(to);
   let pause=0;
   try{
    if(j.route!==r){
     j.request=await seal(r,'message',b.id,until,{packet:{op:'begin',tag,body:b},preview:b.text.slice(0,160)});
     j.route=r;
    }
    const request=j.request;
    if(!current())return;
    if(route(to)!==r){forget(tag);return;}
    const result=await out(request);
    if(!current())return;
    if(route(to)!==r){forget(tag);return;}
    if(result.ok){
     j.accepted=result.state==='ack'||result.state==='pending';
     if(!j.accepted)chatStore.pushSending(q,false);
     j.request=j.route=null;
     if(result.state==='ack')chatStore.pushedAck(q);
     else if(result.state==='pending')chatStore.pushed(q);
     // No timer polling the server for each message. A normal direct ACK
     // or the next active session confirms delivery after the device saves.
     return;
    }
    if(result.retryable===false){j.request=j.route=null;chatStore.pushSending(q,false);return;}
    if(result.error==='http429')pause=60000;
   }catch{}
   if(current()&&j.attempt<5){
    const delay=Math.max(pause,[800,12300,45000,120000,300000][j.attempt++]);
    j.timer=setTimeout(enqueue,delay+Math.random()*400);
   }else{j.request=j.route=null;if(current())chatStore.pushSending(q,false);}
  };
  function enqueue(){
   const chain=(queues.get(to)||Promise.resolve()).then(run).catch(()=>{});
   queues.set(to,chain);
   chain.then(()=>{if(queues.get(to)===chain)queues.delete(to);});
  }
  j.timer=setTimeout(enqueue,connected?5200:650);
 }
 function seen(from,id){
  const p=inbound[from];
  if(target&&p&&short(id))native('pushSeen',{id,grantHash:p.grantHash});
 }
 const stage=value=>android?.pushStage?.(value);
 let claim=null;
 const mutedAnswer=()=>['dnd','invisible'].includes(api.state().me?.presence);
 function clearAnswer(){
  clearTimeout(answer?.timer);
  answer=null;
 }
 function remaining(a){
  return Math.min(a.until-Date.now(),a.deadline-performance.now());
 }
 // A cold WebView can consume the tap before connectFriends() has created
 // the network. Retry only the same friend's control link and wake receipt.
 // Never enqueue another push, open the microphone or extend the call here.
 function retryAnswer(a){
  if(answer!==a)return;
  const left=remaining(a);
  if(left<=0){
   clearAnswer();stage('late');
   if(android?.foreground&&!voiceModel?.incoming&&!S.call)toast('Время ожидания звонка истекло.');
   return;
  }
  if(signal.aborted||!target||!friend(a.from)||peer(a.grantHash)!==a.from||
     own()!==a.profile||target!==a.target||S.call||voiceModel?.call||
     mutedAnswer()){
   clearAnswer();stage('cancel');return;
  }
  a.timer=setTimeout(()=>retryAnswer(a),Math.min(1250,Math.ceil(left)));
  if(android?.foreground)announceAnswer();
 }
 function announceAnswer(){
  const a=answer;
  if(!a||remaining(a)<=0||!friend(a.from)||!android?.foreground||a.scheduled||mutedAnswer()||
     !target||target!==a.target||own()!==a.profile||peer(a.grantHash)!==a.from||signal.aborted)return;
  const now=performance.now();
  if(api.pushPeer(a.from)){
   if(a.signalled!==undefined&&now-a.signalled<1200)return;
   if(a.signalled!==undefined&&(a.presence===undefined||now-a.presence>=5000)){
    a.presence=now;api.pushPresence?.(a.from);
   }
   if(api.pushRoute(a.from,{wakeAnswered:a.id})){
    a.signalled=now;stage('signalled');
   }
  }else if(now>=(a.dialAt||0)){
   // An uninitialised SDK does not count as an outbound attempt.
   const started=api.pushConnect?.(a.from)===true;
   a.dialAt=now+(started?5000:1000);
   stage(started?'dialling':'waiting');
  }
 }
 function opened(){
  if(!ready||signal.aborted||!android)return;
  if(!target){stage('profile');return;}
  const action=android.foreground&&android.takePushOpen();
  if(action&&short(action.id)&&action.until>Date.now()){
   const from=peer(action.grantHash);
   if(!from||!friend(from)){stage('friend');return;}
   if(action.kind==='message'){openThread=from;pull();}
   if(action.kind==='call'&&action.until<=Date.now()+37000){
    clearAnswer();
    answer={from,id:action.id,grantHash:action.grantHash,until:action.until,profile:own(),target,
     deadline:performance.now()+Math.max(0,Math.min(32000,action.until-Date.now()))};
    stage('waiting');retryAnswer(answer);
    if(!voiceModel?.incoming&&!dialog.open)toast('Подключаем звонок…');
   }
  }
  if(answer&&remaining(answer)<=0){clearAnswer();stage('late');}
  if(answer)announceAnswer();
  onRing(voiceModel?.incoming);
  if(android.foreground&&openThread&&friend(openThread)&&!dialog.open&&!S.call&&!S.writing){
   const id=openThread;openThread='';room(dm(byUid.get(id)));
  }
 }
 function approved(ring){
  return !!(answer&&!mutedAnswer()&&ring?.personal&&ring.id===answer.from&&ring.sid===answer.id&&
   !signal.aborted&&android?.foreground&&target&&target===answer.target&&own()===answer.profile&&remaining(answer)>0&&
   friend(answer.from)&&peer(answer.grantHash)===answer.from);
 }
 function acceptExact(ring){
  if(!ring?.personal||voiceModel?.incoming?.sid!==ring.sid||voiceModel.incoming.id!==ring.id||
     S.call||voiceModel.call||signal.aborted||!friend(ring.id)||!target||mutedAnswer())return;
  if(phoneCallAction(ring.sid,'answer')){
   if(answer?.id===ring.sid&&answer.from===ring.id)clearAnswer();
   claim=null;stage('accepted');
  }else stage('busy');
 }
 async function claimAnswer(ring){
  // The Android activity may have focus before the WebView gets its first
  // tap. Only Android can confirm an actual, still-valid lock-screen answer.
  if(!android?.pushCapabilities?.claim||!android.visible||!ready||!target||signal.aborted||mutedAnswer()||
     !ring?.personal||!friend(ring.id)||!short(ring.sid)||S.call||voiceModel?.call||claim?.id===ring.sid)return;
  const grantHash=inbound[ring.id]?.grantHash;
  if(!long(grantHash))return;
  const check=claim={id:ring.sid,grantHash};
  const started=performance.now(),wall=Date.now(),profile=own(),recipient=target;
  const res=await native('pushClaim',{id:ring.sid,grantHash});
  if(claim!==check)return;
  claim=null;
  if(!res.ok||performance.now()-started>=500||Date.now()-wall>=500||Date.now()<wall||
     !android.visible||profile!==own()||target!==recipient||peer(grantHash)!==ring.id)return;
  acceptExact(ring);
 }
 function onRing(incoming){
  if(!incoming?.personal)return;
  if(!approved(incoming)){
   if(answer&&incoming.sid!==answer.id)stage('mismatch');
   claimAnswer(incoming);
   return;
  }
  if(answer.scheduled)return;
  const choice=answer;
  choice.scheduled=true;stage('ring');
  queueMicrotask(()=>{
   choice.scheduled=false;
   if(answer!==choice||!approved(voiceModel?.incoming))return;
   acceptExact(incoming);
  });
 }
 function linked(job){
  return api.pushPeer(job.id)&&online(job.index);
 }
 function current(job){
  return waiting===job&&!signal.aborted&&S.dialog==='pushDial'&&!S.call&&!voiceModel?.incoming&&
   rooms[job.key]?.dm===job.index&&people[job.index]?.uid===job.id&&friend(job.id);
 }
 function probe(job){
  if(!linked(job))return false;
  job.proof=chatStore.nonce();job.probed=Date.now();
  return api.pushRoute(job.id,{wakeCheck:job.proof});
 }
 function clearDial(job){
  waiting=null;clearTimeout(job.timer);clearTimeout(job.expiry);
 }
 function retire(job){
  if(!job?.queued||job.retired)return;
  job.retired=true;
  const cancelRequest={...job.ref,op:'cancel'};
  out(cancelRequest).then(r=>{
   if(!r.ok&&r.retryable!==false&&r.error!=='http429'&&job.until>Date.now()+1200)
    setTimeout(()=>{if(!signal.aborted&&job.until>Date.now())out(cancelRequest);},750);
  });
 }
 function cancel(){
  const job=waiting;if(!job)return;
  clearDial(job);retire(job);
 }
 function voiceState(call){
  if(!handoff||call?.sid===handoff.ref.id&&call.phase==='outgoing')return;
  const completed=handoff;handoff=null;retire(completed);
 }
 function finish(text){
  cancel();
  if(S.dialog==='pushDial')dismiss();
  if(text)toast(text);
 }
 function direct(job){
  if(!current(job)||!linked(job))return;
  if(Date.now()>=job.until)return finish('Нет ответа');
  // A relay cancel also revokes the phone's still-pending answer. Preserve
  // it through cold start until direct acceptance or the end of this call.
  clearDial(job);dismiss();
  if(job.video&&!job.queued){dialPreview(job.key,'out',null,[job.index]);return;}
  if(job.queued)handoff=job;
  if(!beginVoice(job.key,job.video,null,[job.index],joinWithMic(),job.ref.id)){
   voiceState(null);toast('Не удалось установить голосовую связь.');
  }
 }
 async function advance(poll=false){
  const job=waiting;
  if(!job||!job.sent)return;
  if(job.answered&&linked(job)&&current(job))return direct(job);
  if(!current(job)){cancel();return;}
  if(Date.now()>=job.until)return finish('Нет ответа');
  const connected=linked(job);
  if(!connected&&Date.now()-(job.lastDial||0)>=5500){
   job.lastDial=Date.now();api.pushConnect?.(job.id);
  }
  if(connected&&job.cap.checkVoice&&!job.live&&(!job.proof||Date.now()-job.probed>=1500))probe(job);
  if(job.checking||!poll&&(!connected||job.cap.checkVoice&&!job.live))return;
  job.checking=true;
  const state=await out({...job.ref,op:'status'});job.checking=false;
  if(!current(job)||!state.ok)return;
  if(state.state!=='pending'||Date.now()>=job.until)return finish(state.state==='ack'?'Вызов отклонён':'Вызов завершён');
  if(!job.cap.checkVoice||job.live)direct(job);
 }
 async function wake(job){
  if(!current(job))return;
  const {cap,ref}=job;
  if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
  if(Date.now()>=job.until)return finish('Нет ответа');
  job.proof='';job.waking=true;
  try{
   const request=await seal(cap,'call',ref.id,job.until,{call:true});
   if(!current(job))return;
   if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
   job.queued=true;
   // The first POST may have committed even if Windows lost the response.
   // Reuse the exact envelope. A second recovery attempt waits out the
   // relay's 12s dispatch lease without extending the invitation.
   const started=Date.now();
   let result;
   for(let attempt=0;attempt<3;attempt++){
    if(!current(job))return;
    if(route(job.id)!==cap)return finish('Настройки звонков друга изменились.');
    result=await out(request);
    if(!current(job))return;
    if(result.ok||result.retryable===false||result.error==='http429'||attempt===2)break;
    const delay=attempt===0?750:Math.max(1500,started+12800-Date.now());
    if(Date.now()+delay+2200>=job.until)break;
    await new Promise(resolve=>setTimeout(resolve,delay));
   }
   if(!result.ok){
    if(job.startedOnline&&linked(job)&&job.live)return direct(job);
    return finish(result.error==='http429'?'Много запросов. Повторите звонок через минуту.':'Не удалось оповестить телефон.');
   }
   if(result.state!=='pending')return finish(result.state==='ack'?'Вызов отклонён':'Вызов завершён');
   job.sent=true;
   const check=async()=>{
    if(waiting!==job)return;
    await advance(true);
    if(waiting===job)job.timer=setTimeout(check,3500);
   };
   await advance();
   if(waiting===job)job.timer=setTimeout(check,3500);
  }catch{if(waiting===job)finish('Нет связи с сервисом уведомлений.');}
 }
 function dial(k,video,startedOnline=false){
  const r=rooms[k],index=r?.dm,id=people[index]?.uid,cap=route(id);
  if(!cap||r.kind!=='direct'||waiting||S.call||voiceModel?.incoming)return;
  const ref={id:chatStore.nonce(),target:cap.target,grant:cap.grant};
  const job={ref,cap,key:k,id,index,video,startedOnline,until:Date.now()+32000};
  present('pushDial',video?'Видеозвонок':'Аудиозвонок',
   '<div class="outgoing">'+threadImage(k,88)+'<h2>'+esc(r.name)+'</h2><p>Вызываем телефон…</p><button class="btn halt" '+act('close')+'>'+icon('PhoneOff',18)+'Отменить</button></div>','','form-sheet');
  waiting=job;
  job.expiry=setTimeout(()=>{if(waiting===job)finish('Нет ответа');},32000);
  // Presence can outlive a dismissed WebView. Probe only a confirmed,
  // opted-in phone that advertised support. A probe never rings or opens input.
  if(startedOnline&&probe(job)){job.timer=setTimeout(()=>wake(job),1600);return;}
  wake(job);
 }
 function destroy(){
  cancel();voiceState(null);clearAnswer();claim=null;ready=false;clearTimeout(retry);clearTimeout(slowTimer);
  for(const tag of jobs.keys())forget(tag);
 }
 return {init,can,hello,received,refresh,settingsRow,toggle,offer,forget,seen,dial,cancel,onRing,approved,voiceState,destroy,
  canCheck:i=>!!route(people[i]?.uid)?.checkVoice&&api.pushPeer(people[i].uid)};
})();
