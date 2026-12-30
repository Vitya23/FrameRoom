// A single authenticated transport for normal FrameRoom friends, messages
// and voice. Only setup and diagnostics have UI here. The profile owns
// the friend list, delivery queue and history, even while disconnected.
(()=>{
 'use strict';
 const utf8=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
 const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
 const random=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
 const sha=async bytes=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 const decode=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 const valid=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
 const clean=name=>typeof name==='string'?name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,32).trim():'';
 const signature={name:'ECDSA',hash:'SHA-256'};
 function check(condition){if(!condition)throw Error('FrameRoom session');}

 const {invitation}=FrameMeshRoutes;
 const labels={L:'Локальная сеть',M:'Мобильная сеть',V:'VPN'};
 const reasons={
  blocked:'Android приостановил доступ FrameRoom к этой сети. Дождёмся снятия ограничения.',
  denied:'Android запретил подключение по этому пути. Проверим другие разрешённые адреса.',
  cellroute:'Мобильная сеть не подтвердила путь к этому адресу ПК.',
  cellbind:'Android не разрешил привязать соединение к мобильной сети.',
  unknownnet:'Ждём, пока Android определит активную сеть.',
  cellpending:'В мобильной сети пока нет подтверждённого маршрута IPv4 или IPv6.',
  vpnpending:'VPN обнаружен. Ждём доступного туннеля. Подключение в обход VPN отключено.',
  novpnoffer:'Приглашение не содержит адреса для VPN. Другие сети не используются.',
  vpnonly:'В приглашении есть только адреса для VPN. Нужен доступ к ним через VPN.',
  nolan:'В приглашении нет адреса для общей локальной сети.',
  nomobile:'В приглашении нет адреса для прямого подключения через мобильную сеть.',
  novpn:'Android не подтвердил активный VPN. Проверяем сеть…',
  changed:'Сеть изменилась. Проверяем пути заново…',
  vpnchanged:'Маршрут VPN изменился. Проверяем пути заново…',
  closed:'Соединение закрыто.',io:'Ошибка обмена данными. Проверяем доступность…',
  offline:'Нет сети. Ждём подключения…',vpn:'Прямой маршрут отключён, пока активен VPN.',
  lanroute:'Нет разрешённого прямого пути в общей локальной сети.',
  vpnfamily:'В VPN пока нет маршрута нужной версии IP.',vpnroute:'Нет маршрута к ПК внутри VPN. Нужен адрес, доступный в этой сети.',
  unbound:'Android не подтвердил выбор нужной сети. Соединение остановлено.',
  vpnbind:'Android не разрешил соединение через VPN.',noipv6:'Для адреса ПК нужен IPv6. В активной сети пока нет такого маршрута.',
  noipv4:'Для адреса ПК нужен IPv4. В активной сети пока нет такого маршрута.',
  cellular:'В приглашении нет подходящего адреса для этой сети.',wrongmode:'В приглашении только локальный адрес. Телефон подключится, когда появится путь к ПК в общей сети или через VPN.',
  invalid:'Приглашение не подходит. Создайте новый QR-код.',pin:'Сертификат не совпал. Соединение остановлено.',
  expired:'Срок приглашения истёк. Создайте новый QR-код.',identity:'Не удалось подтвердить собеседника. Создайте новое приглашение.',
  rejected:'ПК не принял подключение. Проверьте, открыт ли разговор на ПК.',
  nopeer:'ПК не ответил. Проверьте, что приглашение ещё действует.',
  timeout:'ПК не ответил вовремя. Проверяем доступность ПК из этой сети…',
  refused:'Соединение отклонено. Проверьте, открыто ли приглашение на ПК.',
  unreachable:'Нет пути к адресу ПК из текущей сети. Проверяем другие адреса.',
  handshake:'Не получилось установить защищённую связь с ПК. Проверьте обе версии приложения.',
  bind:'Не удалось начать приём. Проверьте сеть и создайте новое приглашение.',
  version:'Обновите оба приложения до одной версии. Это приглашение создано другой сборкой.',
  busy:'Соединение занято. Повторите попытку.',listen:'Не удалось начать приём на устройстве.'
 };
 const progress={
  binding:'Проверяем доступную сеть…',tcp:'Ждём ответа собеседника…',tls:'Есть ответ по TCP. Проверяем сертификат…',
  admission:'Проверяем приглашение…',incoming:'Входящее подключение. Проверяем защищённое соединение…',
  failed:'Подключение не прошло проверку. Ожидаем следующую попытку…'
 };
 // Display-only summary. Never stringify a native event, ticket or profile.
 // Every free-form field is replaced by an enumerated code or a count.
 const vpnIssues={
  nosource:'У VPN нет исходного адреса нужной версии IP.',
  self:'Адрес ПК совпадает с адресом самого телефона в VPN.',
  nomatch:'VPN не объявил путь к этому адресу ПК.',
  excluded:'Для этого адреса в VPN действует исключение или запрет.',
  ambiguous:'В VPN есть несколько равнозначных маршрутов. Безопасный путь не подтверждён.',
  interface:'Android не подтвердил, что маршрут проходит через интерфейс VPN.',
  unknown:'Android не подтвердил путь через VPN.'
 };
 const cellIssues={
  nosource:'Для этого пути нет адреса на телефоне.',
  self:'Адрес назначения совпал с адресом телефона.',
  nomatch:'В мобильной сети нет маршрута к этому адресу ПК.',
  excluded:'Мобильная сеть исключает этот адрес.',
  ambiguous:'Android сообщил о равнозначных маршрутах.',
  interface:'Не удалось подтвердить интерфейс мобильной сети.',
  unknown:'Android пока не подтвердил маршрут.'
 };
 const hosts={lan:'Локальная сеть ПК',vpnOnly:'Туннель ПК',public:'Публичный адрес ПК'};
 // The signed family always belongs to the invitation. Android alone knows
 // which path actually served the IPv4 socket or synthesized IPv6 address.
 const pathFamily=(family,translation)=>translation==='nat64'?'IPv6 → IPv4 (NAT64)':
  translation==='clat'?'IPv4 → IPv6 → IPv4 (464XLAT)':family;
 const issueNames={nosource:'нет адреса на телефоне',self:'совпадает с адресом телефона',
  excluded:'исключение или запрет',nomatch:'маршрут не найден',ambiguous:'несколько маршрутов',
  interface:'интерфейс не подтверждён',unknown:'путь не подтверждён'};
 function routeNotice(network,offers,issue){
  const v4Only=network.vpnV4===true&&network.vpnV6!==true;
  const v6Only=network.vpnV6===true&&network.vpnV4!==true;
  const public4=offers.some(a=>a.mode==='mobile'&&a.family==='IPv4');
  const public6=offers.some(a=>a.mode==='mobile'&&a.family==='IPv6');
  const mismatch=v4Only&&public6&&!public4?'VPN телефона даёт только IPv4. В приглашении публичный адрес ПК только IPv6. ':
   v6Only&&public4&&!public6?'VPN телефона даёт только IPv6. В приглашении публичный адрес ПК только IPv4. ':'';
  const privateCount=new Set(offers.filter(a=>a.mode==='vpn'&&a.kind!=='public'&&
   (a.family==='IPv4'?network.vpnV4:network.vpnV6)).map(a=>a.kind)).size;
  if(privateCount>1&&v4Only&&public6&&!public4)
   return 'IPv4 у ПК есть, но VPN не даёт пути к локальной сети и адресу туннеля ПК. VPN телефона поддерживает только IPv4, а публичный адрес ПК только IPv6.';
  const reason=privateCount>1?'Для локальной сети и туннеля ПК нет доступного пути через VPN.':
   Object.hasOwn(vpnIssues,issue)?vpnIssues[issue]:'Нет доступного пути к ПК внутри VPN.';
  return mismatch+reason+' При изменении сети повторим автоматически.';
 }
 function mobileNotice(network,code){
  const family=code==='noipv6'?'IPv6':'IPv4',key=family.slice(-2).toUpperCase();
  if(network['cellAddress'+key]===false)return 'Для публичного адреса ПК нужен '+family+'. В мобильной сети у телефона нет подходящего адреса '+family+'.';
  if(network['cellRoute'+key]===false)return 'На телефоне есть адрес '+family+', но Android не видит маршрута '+family+' через мобильную сеть.';
  return reasons[code];
 }
 function networkReport(desktop,network,offers,trace,localTest,hosting){
  const events=trace.read();
  const names={wifi:'Wi-Fi',ethernet:'Ethernet',vpn:'VPN',mobile:'Мобильная сеть',offline:'Нет сети',other:'Сеть не определена'};
  const paths={lan:'Локальная сеть',vpn:'VPN',mobile:'Мобильная сеть'};
  const stages={binding:'Выбор сети',tcp:'Ожидание TCP',tls:'Проверка TLS',admission:'Проверка приглашения',
   identity:'Проверка профиля',confirm:'Сверка кодов',online:'На связи',incoming:'Входящий TCP',failed:'Вход не подтверждён'};
  const label=(dict,key)=>Object.hasOwn(dict,key)?dict[key]:'—';
  const families=(a,b)=>[a===true?'IPv4':'',b===true?'IPv6':''].filter(Boolean).join(' + ')||'нет';
  const hostLabels=desktop===hosting?hosts:{lan:'Локальная сеть телефона',vpnOnly:'Туннель телефона',public:'Публичный адрес телефона'};
  const routes=Object.keys(hostLabels).flatMap(kind=>{
   const flags=offers.filter(v=>v.kind===kind);
   return flags.length?[hostLabels[kind]+' · '+families(flags.some(v=>v.family==='IPv4'),flags.some(v=>v.family==='IPv6'))]:[];
  });
  const vpnUnderlay=network.network==='vpn'&&['wifi','mobile','ethernet'].includes(network.vpnTransport)?
   label(names,network.vpnTransport):'';
  const net=vpnUnderlay?'VPN через '+(network.vpnTransport==='mobile'?'мобильную сеть':vpnUnderlay):label(names,network.network);
  const ip=network.network==='vpn'?families(network.vpnV4,network.vpnV6):
   network.network==='mobile'?families(network.mobileV4,network.mobileV6):'';
  const version=typeof window.frameRoomApkVersion==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(window.frameRoomApkVersion)?
   ' · '+window.frameRoomApkVersion:'';
  const translation=network.network==='mobile'&&network.mobileV4===true?
   [network.cellNat64===true?'NAT64':'',network.cellClat===true?'464XLAT':''].filter(Boolean).join(' + '):'';
  const heading=[desktop?'ПК · Windows':'Телефон · Android'+version,net,
   ip&&(translation?'Типы адресов назначения · ':'Маршруты IP · ')+ip].filter(Boolean);
  if(!desktop&&network.blocked===true)heading.push('Доступ к сети · ограничен Android');
  if(network.network==='mobile'&&typeof network.cellAddressV4==='boolean'){
   heading.push('Адреса телефона · '+families(network.cellAddressV4,network.cellAddressV6),
    'Маршруты оператора · '+families(network.cellRouteV4,network.cellRouteV6));
  }
  if(translation)heading.push('Возможная трансляция · '+translation);
  const lines=['FrameRoom Mesh · 2.3',...heading,'Адреса в приглашении',...(routes.length?routes:['Ещё нет адресов'])];
  const summary=[];
  const split=network.lanWithVpn===true&&(desktop?network.dialVpn===true:network.network==='vpn');
  if(split){
   if(!hosting&&network.network==='vpn'&&offers.length){
    const remote=offers.filter(a=>a.mode==='vpn'&&a.kind==='public');
    const compatible=remote.some(a=>!FrameMeshRoutes.check(network,a));
    const remoteLabel=!remote.length?'В приглашении нет публичного адреса для VPN. Нужен общий маршрут внутри туннеля.':
     compatible?'Есть совместимый публичный адрес. Проверяем доступность через VPN.':
     network.vpnV4&&!network.vpnV6&&remote.every(a=>a.family==='IPv6')?'VPN даёт только IPv4, а публичный адрес собеседника только IPv6.':
     'Нет совместимого публичного адреса через этот VPN.';
    lines.push('Связь через интернет · '+remoteLabel);
   }
   if(offers.some(e=>e.mode==='lan')||network.allowLan)lines.push('Локальная связь при VPN · '+(network.allowLan?'разрешена':'выключена'));
  }
  if(!hosting&&(!desktop||split)){
   const mode=split||network.network==='vpn'?'vpn':network.network==='mobile'?'mobile':
    ['wifi','ethernet'].includes(network.network)?'lan':'';
   const seen=new Set();
   for(const row of offers){
    const direct=split&&network.allowLan&&row.mode==='lan';
    if(row.mode!==mode&&!direct)continue;
    const key=row.kind+row.family+row.mode;
    if(seen.has(key))continue;
    seen.add(key);
    const cause=FrameMeshRoutes.check(network,row);
    const event=trace.path(row.kind,row.family,row.mode);
    const stage=event?.stage,reason=event?.reason;
    const noAddress=(cause==='noipv4'||cause==='noipv6')&&network['cellAddress'+row.family.slice(-2).toUpperCase()]===false;
    const detail=cause==='blocked'?'ограничение Android':noAddress?'нет адреса '+row.family:
     cause==='vpnfamily'||cause==='noipv4'||cause==='noipv6'?
     'нет маршрута '+row.family:cause?'сеть недоступна':
     event?.issue?label(issueNames,event.issue):reason==='timeout'?'время ожидания истекло':
     reason==='denied'?'доступ запрещён':reason==='refused'?'соединение отклонено':
     reason==='unreachable'?'нет пути':reason==='vpnbind'||reason==='cellbind'?'отказ привязки к сети':
     reason?'связь прервана':stage?label(stages,stage):'ещё не проверен';
    const path=!cause&&event?.translation?pathFamily(row.family,event.translation)+' · ':'';
    summary.push({type:row.kind,family:row.family,...(split&&network.allowLan?{via:direct?'Напрямую':'Через VPN'}:{}),detail:path+detail,ok:!cause&&stage==='online'});
   }
   if(summary.length){
    lines.push('Проверка путей · '+net);
    for(const row of summary)lines.push([row.via,hostLabels[row.type],row.family,row.detail].filter(Boolean).join(' · '));
   }
   const results=trace.results();
   if(results.length>1){
    lines.push('За этот сеанс');
    for(const result of results)lines.push([label(names,result.network),pathFamily(result.family,result.translation),
     result.stage==='online'?'На связи':result.reason,result.issue].filter(Boolean).join(' · '));
   }
  }
  if(desktop&&localTest){
   const tests={ok:'успешно',connectDenied:'отказ при подключении (10013)',listenDenied:'запрет приёма (10013)',
    acceptDenied:'запрет входящего соединения (10013)',timeout:'нет ответа',error:'ошибка',pending:'проверяем…'};
   lines.push('Внутри ПК · TCP','IPv4 · '+label(tests,localTest.ipv4),'IPv6 · '+label(tests,localTest.ipv6));
   if(localTest.ipv6==='connectDenied')lines.push('Windows отклонила локальную проверку IPv6. Доступность извне проверяется отдельно.');
  }
  const attempts=[];
  let current=null,blocked='',expired=false;
  for(const e of events){
   if(e.stage==='selection'){
    if(!e.mode){blocked=e.reason;current=null;}
    continue;
   }
   if(e.stage==='closed'&&e.reason==='expired'){expired=true;continue;}
   if(!current||current.id!==e.attempt){
    current={id:e.attempt,mode:'',stage:'',error:''};
    attempts.push(current);blocked='';
   }
   if(e.mode)current.mode=label(paths,e.mode)+' · '+pathFamily(e.family,e.translation)+(e.tunnel?' · Туннель ПК':'');
   if(e.issue)current.issue=e.issue;
   if(e.stage==='closed'){current.error=e.reason;}
   else current.stage=e.stage;
  }
  let note='';
  if(network.blocked===true)note=reasons.blocked;
  else if(blocked&&split&&!hosting&&offers.some(e=>e.mode==='lan')&&network.allowLan&&['lanroute','vpnroute','vpnfamily','novpnoffer'].includes(blocked)){
   const local=summary.find(r=>r.via==='Напрямую'&&r.detail!=='ещё не проверен');
   note='Нет подходящего пути через VPN.'+(local?' Локальная сеть · '+local.detail+'.':' Проверьте, подключены ли устройства к одной сети.')+' При изменении сети повторим автоматически.';
  }
  else if(blocked&&desktop&&!hosting)note=network.dialVpn?'Для адресов телефона нет подтверждённого пути через VPN компьютера.':'Путь к телефону недоступен. Проверьте сеть и повторите подключение.';
  else if(blocked==='vpnroute')note=routeNotice(network,offers,attempts.at(-1)?.issue);
  else if(blocked==='cellroute')note=cellIssues[attempts.at(-1)?.issue]||reasons.cellroute;
  else if(network.network==='mobile'&&['noipv4','noipv6'].includes(blocked))note=mobileNotice(network,blocked);
  else if(blocked)note=label(reasons,blocked);
  else if(hosting){
   if(!events.some(e=>['incoming','admission','identity','confirm','online'].includes(e.stage))){
    note=!routes.length?'Создайте приглашение для проверки.':desktop?'ПК пока не зафиксировал входящего TCP. Сравните с этапом на телефоне.':'Телефон ждёт входящее соединение. Оставьте приглашение открытым.';
   }else if(current?.stage==='online'&&!current.error)note='Защищённая связь с профилем подтверждена.';
   else if(!events.some(e=>['identity','confirm','online'].includes(e.stage)))note='Входящий TCP был. Профиль собеседника ещё не подтверждён.';
   else note='Устройство дошло до проверки профиля. Сравните этапы на обоих экранах.';
  }else if(current?.stage==='online'&&!current.error)note='Защищённая связь с профилем подтверждена.';
  else if(current?.stage==='tcp'&&!current.error){
   note=desktop?'ПК начал подключение по TCP. Ждём ответа телефона.':'Телефон начал подключение по TCP. Ждём ответа второго устройства.';
  }else if(current?.stage==='tcp'&&current.error==='timeout'){
   note='Нет ответа по TCP. Проверьте, зарегистрировал ли собеседник входящее подключение. По тайм-ауту место обрыва неизвестно.';
  }else if(current?.stage==='tls'&&current.error==='timeout')note='Получен ответ по TCP, проверка TLS не завершилась.';
  else if(current?.stage==='admission'&&current.error==='timeout')note='TLS установлен, но подтверждение приглашения не пришло.';
  else if(current?.error)note=label(reasons,current.error);
  else if(current?.stage&&Object.hasOwn(progress,current.stage))note=progress[current.stage];
  else note=routes.length?'Проверка маршрута продолжается.':'Откройте приглашение, чтобы проверить путь.';
  if(blocked&&split&&!network.allowLan&&network.lanAvailable===true&&!network.blocked&&!hosting&&offers.some(e=>e.mode==='lan'))
   note+=' В общей сети можно включить «Локальная связь при VPN» в окне приглашения.';
  if(expired)note='Приглашение истекло. '+note.replace(' При изменении сети повторим автоматически.','').replace(' Повторяем…','');
  lines.push('Последние попытки');
  if(!attempts.length)lines.push('Нет попыток TCP');
  for(const a of attempts.slice(-5)){
   lines.push([a.id?'№ '+a.id:'',a.mode,label(stages,a.stage),a.error].filter(Boolean).join(' · '));
   if(a.issue)lines.push((a.error==='cellroute'?'Проверка мобильной сети · ':a.error==='lanroute'?'Проверка локальной сети · ':'Проверка VPN · ')+a.issue);
  }
  if(blocked)lines.push('Отбор маршрутов · '+blocked);
  lines.push(note);
  return {note,text:lines.join('\n'),summary};
 }
 // A signed-in profile can maintain several friends. Only one automatic
 // search may bind the native UDP port. The rest use dedicated WebRTC links.
 const sessions=new Set(),networkWatchers=new Set();
 window.FrameConnectEvent=e=>{
  if(e?.type==='init'||e?.type==='network')for(const fn of networkWatchers)fn(e);
  for(const s of [...sessions])s.event(e);
 };
 window.FrameConnect=Object.freeze({network(fn){
  networkWatchers.add(fn);return ()=>networkWatchers.delete(fn);
 },open(options){
  const friend=!!(window.frameRoomFriends&&options.friendSession&&options.automatic);
  if(window.frameRoomFriends&&!friend||sessions.size&&(!friend||sessions.size>=5))return;
  const desktop=options.platform==='windows',account=options.identity;
  const hybrid=window.frameRoomHybrid===true&&window.frameRoomMeshOnly!==true;
  const meshProfiles=window.frameRoomMeshOnly===true||hybrid;
  const relayOnly=hybrid&&options.relayOnly===true;
  const rtcOnly=relayOnly||friend&&options.rtcOnly===true;
  // dialVpn guards native address selection. A tunnel adapter on Windows
  // does not imply that the user selected TURN-only for WebRTC.
  const forceTurn=()=>relayOnly||network.network==='vpn'||network.mobileState==='vpn';
  const available=()=>!closed&&!nowHidden&&!network.blocked&&network.network!=='offline'&&
   (desktop||['wifi','ethernet','mobile','vpn'].includes(network.network));
  check(account?.key?.type==='private'&&account.key.extractable===false&&valid(account.id,32));
  const me={name:clean(options.name)||'Участник',face:options.face??3,id:account.id};
  const bridge=desktop?window.chrome.webview:window.MeshAndroid;
  const freshStats=()=>({paths:[],rtt:0,sent:0,received:0,udpSent:0,udpReceived:0});
  let stats=freshStats();
  const observers=new Set();
  // The old proof transcript calls the listener 'pc' and the dialer
  // 'phone'. Keep the byte order compatible without assuming the device type.
  let hosting=desktop,epoch=0;
  const lanKey='frameroom.mesh.allowLocalWithVpn.v1';
  let consent=false;
  try{consent=window.localStorage.getItem(lanKey)==='yes';}catch{}
  const state={hybrid,relayOnly,webRTC:false,automatic:options.automatic===true,meetVersion:0,meeting:false,meetPaired:false,pathVersion:0,reverse:'off',udp:'off',lanWithVpn:false,allowLan:false,lanAvailable:false,lanTemporary:false,platform:options.platform,canListen:desktop,canJoin:!desktop,hosting,dialVpn:false,listenIssue:'',phase:'setup',candidates:[],initialized:false,me,expected:options.expected||'',
   peer:null,network:'other',route:'',ticket:'',expires:0,code:'',scan:'',error:'',notice:'',
   call:'idle',callId:'',callSince:0,muted:false,remoteMuted:false,deaf:false,volume:1,verificationCode:''};
  let closed=false,network={},sid='',qr,link,trusted,dialer,attempt;
  let trace=FrameMeshRoutes.history(),stage='',position='',translation='',offers=[];
  let localTest=null,checkId='',onCheck=null,testTimer;
  const report=()=>{
   if(state.meeting)return meetReport();
   const result=networkReport(desktop,network,offers,trace,localTest,hosting);
   if(state.reverse!=='off'||state.udp!=='off'){
    const flags={off:'выключен',checking:'проверка',ready:'готов',active:'используется',unavailable:'недоступен',lost:'связь потеряна'};
    result.text+='\nОбратный TLS · '+flags[state.reverse]+'\nПрямой UDP · '+flags[state.udp]+
     '\nЗвук по UDP · отправлено '+stats.udpSent+' · принято '+stats.udpReceived;
   }
   return result;
  };
  // Only while the user has the diagnostic dialog open. Send a projection
  // of route flags, never a report string, raw event, invitation or identity.
  function usbStatus(visible){
   if(desktop||!window.frameRoomMeshOnly&&!hybrid)return;
   const view={op:'roomUsb',visible:visible===true&&!closed&&!document.hidden};
   if(view.visible){
    Object.assign(view,{network:network.network,phase:state.phase,reverse:state.reverse,udp:state.udp,blocked:network.blocked===true,
     ...(network.lanWithVpn&&network.network==='vpn'?{allowLan:!!state.allowLan,lanAvailable:!!state.lanAvailable,
      via:['wifi','mobile','ethernet'].includes(network.vpnTransport)?network.vpnTransport:'other'}:{}),events:trace.read().slice(-16)});
    if(network.network==='mobile'){
     view.cellNat64=network.cellNat64===true;
     view.cellClat=network.cellClat===true;
    }
    for(const n of [4,6]){
     view['addr'+n]=network.network==='mobile'&&network['cellAddressV'+n]===true;
     view['route'+n]=network.network==='mobile'&&network['cellRouteV'+n]===true;
     view['vpn'+n]=network.network==='vpn'&&network['vpnV'+n]===true;
     for(const [label,kind] of [['lan','lan'],['public','public'],['tunnel','vpnOnly']]){
      view[label+n]=offers.some(a=>a.kind===kind&&a.family==='IPv'+n);
     }
    }
   }
   bridge.postMessage(JSON.stringify(view));
  }
  function checkComputer(done){
   if(!desktop||closed)return;
   if(checkId){onCheck=done;return;}
   onCheck=done;checkId=random(12);
   localTest={ipv4:'pending',ipv6:'pending'};
   testTimer=setTimeout(()=>finishCheck({ipv4:'error',ipv6:'error'}),4000);
   post('roomCheck',{sid:checkId});
  }
  function finishCheck(result){
   clearTimeout(testTimer);
   checkId='';
   localTest={ipv4:result.ipv4,ipv6:result.ipv6};
   const done=onCheck;onCheck=null;
   if(!closed)done?.();
  }
  function offered(){
   // Keep route classes after expiry, never the invitation itself.
   offers=qr.endpoints.map(({mode,family,kind})=>({mode,family,kind}));
  }
  function record(step,reason='',issue=''){
   stage=step;
   trace.add(step,network,attempt,reason,issue,translation);
  }
  function failure(reason){
   if(reason==='timeout'){
    if(stage==='tls')return 'Узел ответил, но проверка TLS не завершилась вовремя.';
    if(stage==='admission')return 'Защищённое соединение установлено. Нет ответа на проверку приглашения.';
    if(stage==='identity')return 'Нет ответа при проверке профиля.';
    if(stage==='online')return 'Устройство перестало отвечать. Восстанавливаем связь…';
   }
   return unavailable(reason);
  }
  let retryTimer,joinTimer,resumeUntil=0,nowHidden=false,callId='',voice,callTimer,prompt,cleanup,deadline=0;
  function post(op,fields={}){
   bridge.postMessage(JSON.stringify({op,sid,...(hosting&&!desktop&&epoch?{epoch}:{}),...fields}));
  }
  function update(next={}){
   Object.assign(state,next);
   if(closed)return;
   for(const fn of observers)fn({...state});
   if(trusted)options.onState?.({...state});
  }
  // A second, independently pinned TLS stream is a standby for this one
  // conversation. Only voice samples and short reachability checks use UDP.
  // Native code owns both addresses. Neither peer can supply an IP here.
  function pathSession(c){
   const path=random(16),role=hosting?1:0;
   let stopped=false,active=false,switched=false,localPort=0,remotePort=0,boundPort=0;
   let feedbackAt=0,waitingSince=0,lastVoice=0,ackVoice=0,voiceCall='';
   let reverseOpen=false,challenge='',peerChallenge='',proved=false,armed=false;
   let lastBack=Date.now(),lastKeep=0,lastAck=0,lastProbe=0,start=Date.now(),tries=0;
   let sent=0,received=0,outgoing=0,incoming=0,reversePending=0,gotPeer=false;
   let reverseQueue=Promise.resolve(),udpQueue=Promise.resolve(),sending=Promise.resolve();
   const pending=new Map(),timers=[];
   const live=()=>!closed&&!stopped&&link===c&&c.online&&trusted&&options.allowed(trusted.id);
   const emit=(op,fields={})=>{if(live())post(op,{path,...fields});};
   const byteArray=hex=>Uint8Array.from(hex.match(/../g),v=>parseInt(v,16));
   const port=n=>Number.isInteger(n)&&n>=1024&&n<=65535;
   const udpUp=()=>state.udp==='ready'||state.udp==='active';
   const backUp=()=>state.reverse==='ready'||state.reverse==='active';
   function set(key,value){
    if(live()&&state[key]!==value)update({[key]:value});
   }
   // The original invitation is already invalid. HKDF uses the replacement
   // secret sent inside TLS and a fresh, mutually signed transcript per dial.
   async function derive(){
    const salt=await sha(c.transcript);
    if(!live())return;
    const base=await crypto.subtle.importKey('raw',byteArray(qr.token),'HKDF',false,['deriveKey']);
    const key=(label,algorithm,uses)=>crypto.subtle.deriveKey(
     {name:'HKDF',hash:'SHA-256',salt,info:utf8.encode('FrameRoom paths 1/'+label)},base,algorithm,false,uses);
    const aes={name:'AES-GCM',length:256};
    const [tx,rx,auth]=await Promise.all([key('udp/'+role,aes,['encrypt']),key('udp/'+(1-role),aes,['decrypt']),
     key('reverse',{name:'HMAC',hash:'SHA-256'},['sign','verify'])]);
    return {tx,rx,auth};
   }
   const keys=derive().catch(()=>null);
   const reverseSend=data=>emit('roomPathSend',{data});
   const control=(op,extra={})=>reverseSend(encode(utf8.encode(JSON.stringify({t:'back',op,...extra}))));
   function reverseFailure(){
    if(!live()||(!backUp()&&state.reverse!=='checking'))return;
    const wasActive=active;
    emit('roomPathDrop',{kind:'reverse'});
    set('reverse',backUp()?'lost':'unavailable');
    reverseOpen=false;
    if(wasActive){
     if(hosting&&c.hostExpired)return end('Оба пути закрыты. Создайте новое приглашение.');
     if(hosting)post('roomDrop');
     again('io');
    }
   }
   function enableReserve(){
    if(!live()||!armed||!proved||!reverseOpen||active)return false;
    disableUdp(false);
    active=true;
    c.last=Date.now();
    c.pingId=null;
    if(c.audioStart)c.audioStart.pong=null;
    if(download)stopDownload('cancelled',false);
    const route='Обратный TLS · '+c.hello.family;
    stats.paths.push(route);
    if(stats.paths.length>100)stats.paths.shift();
    control('switch',{call:state.call==='active'?callId:'',muted:state.muted||state.deaf});
    update({reverse:'active',route,udp:'off',apkSupported:false,notice:'Соединение восстановлено по обратному пути.'});
    return true;
   }
   const proofBytes=(direction,a,b)=>utf8.encode(JSON.stringify(['FrameRoom return 1',direction,a,b]));
   async function reverseRead(data){
    if(!live()||!reverseOpen)return;
    check(typeof data==='string'&&data.length<=32768);
    const m=JSON.parse(decoder.decode(decode(data)));
    check(m&&typeof m.t==='string');
    if(m.t!=='back'){
     check(active&&switched&&armed&&m.t!=='path'&&m.t!=='apk');
     return acceptData(c,data);
    }
    lastBack=Date.now();
    const k=await keys;
    if(!live()||!reverseOpen)return;
    check(k);
    if(m.op==='challenge'){
     check(!peerChallenge&&valid(m.n,32)&&m.n!==challenge);
     peerChallenge=m.n;
     const mac=await crypto.subtle.sign('HMAC',k.auth,proofBytes(role,challenge,peerChallenge));
     if(live()&&reverseOpen)control('proof',{mac:encode(new Uint8Array(mac))});
     return;
    }
    if(m.op==='proof'){
     check(!proved&&peerChallenge&&typeof m.mac==='string'&&m.mac.length===43);
     check(await crypto.subtle.verify('HMAC',k.auth,decode(m.mac),proofBytes(1-role,peerChallenge,challenge)));
     if(!live()||!reverseOpen)return;
     proved=true;
     emit('roomPathConfirm');
     control('armed');
     return;
    }
    check(proved);
    if(m.op==='armed'){
     check(!armed);
     armed=true;
     set('reverse','ready');
     return;
    }
    check(armed);
    if(m.op==='switch'){
     check(!switched&&(m.call===''||valid(m.call,32))&&typeof m.muted==='boolean');
     if(!active)check(enableReserve());
     switched=true;
     // A hangup, answer or invite can be the last lost primary record.
     // Only the same still-active call on both ends may continue capture.
     if(callId&&(callId!==m.call||state.call!=='active'))hangup(false,'Звонок завершён при смене пути.');
     else if(callId)update({remoteMuted:m.muted});
     return;
    }
    check(m.op==='keep');
   }
   function disableUdp(notify=true){
    if(!live()||active||(!udpUp()&&state.udp!=='checking'))return;
    pending.clear();
    for(const timer of timers)clearTimeout(timer);
    emit('roomPathDrop',{kind:'udp'});
    if(notify)write({t:'path',kind:'udpOff'});
    set('udp',udpUp()?'lost':'unavailable');
   }
   function udpEnabled(){
    return live()&&!active&&localPort&&remotePort&&(state.udp==='checking'||udpUp());
   }
   // A new key per direction and per verified connection. Bytes 0..11 are
   // the authenticated GCM nonce. Never reuse a counter or allow wraparound.
   function transmit(kind,plain,call=''){
    if(!udpEnabled()||outgoing>=6||sent>=0xffffffff)return false;
    const header=new Uint8Array([70,82,85,49,role,kind,0,0,0,0,0,0]);
    const seq=++sent;
    new DataView(header.buffer).setUint32(8,seq);
    outgoing++;
    sending=sending.then(async()=>{
     const k=await keys;
     if(!udpEnabled())return;
     check(k);
     const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:header,additionalData:header},k.tx,plain);
     if(!udpEnabled())return;
     if(kind===3&&(!udpUp()||call!==callId||state.call!=='active'||state.muted||state.deaf))return;
     const frame=new Uint8Array(12+cipher.byteLength);
     frame.set(header);frame.set(new Uint8Array(cipher),12);
     emit('roomPathUdp',{data:encode(frame)});
     if(kind===3){
      stats.udpSent++;
      if(voiceCall!==call){voiceCall=call;waitingSince=0;}
      if(!waitingSince)waitingSince=Date.now();
      lastVoice=seq;
     }
    }).catch(()=>disableUdp()).finally(()=>{outgoing--;});
    return true;
   }
   function probe(){
    if(!udpEnabled())return;
    const nonce=crypto.getRandomValues(new Uint8Array(16));
    if(!transmit(1,nonce))return;
    lastProbe=Date.now();
    pending.set(hex(nonce),lastProbe);
    if(pending.size>8)pending.delete(pending.keys().next().value);
   }
   function punch(){
    if(!udpEnabled()||udpUp())return;
    probe();
    const delays=[280,540,1100,2100,4100,4200];
    if(tries<delays.length)timers.push(setTimeout(punch,delays[tries++]));
   }
   function udpStart(){
    if(!udpEnabled()||boundPort)return;
    boundPort=remotePort;
    emit('roomPathPeer',{kind:'udp',port:remotePort});
    punch();
   }
   async function udpRead(e){
    if(!udpEnabled()||!port(e.port)||typeof e.data!=='string'||e.data.length>1600)return;
    const frame=decode(e.data),kind=frame[5];
    if(frame.byteLength!==(kind===3?1068:44)||frame[0]!==70||frame[1]!==82||frame[2]!==85||
       frame[3]!==49||frame[4]!==1-role||![1,2,3].includes(kind)||frame[6]||frame[7])return;
    const seq=new DataView(frame.buffer).getUint32(8);
    if(seq<=received)return;
    const k=await keys;
    if(!k||!udpEnabled())return;
    const iv=frame.subarray(0,12);
    const body=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:iv},k.rx,frame.subarray(12)));
    if(!udpEnabled()||seq<=received)return;
    received=seq;
    if(kind===3){
     if(e.port!==boundPort||!udpUp()||state.call!=='active'||hex(body.subarray(0,16))!==callId)return;
     if(voice?.play(btoa(String.fromCharCode(...body.subarray(16))))){
      stats.received++;stats.udpReceived++;set('udp','active');
      // Tiny probes may get through while all large voice packets are lost.
      // Confirm actual playout periodically over the ordered connection.
      if(Date.now()-feedbackAt>=500){
       feedbackAt=Date.now();
       write({t:'path',kind:'played',call:callId,seq});
      }
     }
     return;
    }
    const now=Date.now();
    if(kind===2){
     const key=hex(body),when=pending.get(key);
     if(when===undefined||now-when>5000||now<when)return;
     pending.delete(key);
     lastAck=now;
    }
    // Use only a port observed locally with a fresh authenticated record.
    // A symmetric NAT can rewrite the advertised port. IP never comes from JS.
    if(boundPort!==e.port){
     boundPort=e.port;
     emit('roomPathPort',{port:e.port});
    }
    if(kind===1){
     gotPeer=true;
     transmit(2,body);
    }
    if(gotPeer&&lastAck&&state.udp==='checking')set('udp','ready');
   }
   return {
    start(){
     update({reverse:'checking',udp:'checking'});
     emit('roomPathStart',{allowLan:!!state.allowLan});
    },
    stop(){
     if(stopped)return;
     stopped=true;
     for(const timer of timers)clearTimeout(timer);
     pending.clear();
     post('roomPathStop',{path});
     state.udp=state.reverse='off';
    },
    peer(m){
     if(!live()||active)return;
     if(m.kind==='udpOff')return disableUdp(false);
     if(m.kind==='played'){
      if(udpUp()&&callId&&callId===voiceCall&&callId===m.call&&state.call==='active'&&
         Number.isSafeInteger(m.seq)&&m.seq>ackVoice&&m.seq<=lastVoice){
       ackVoice=m.seq;waitingSince=0;set('udp','active');
      }
      return;
     }
     if(!port(m.port))return;
     if(m.kind==='udp'&&!remotePort){
      remotePort=m.port;
      udpStart();
     }else if(m.kind==='reverse'&&hosting&&!c.reverseRequested&&valid(m.pin,64)&&valid(m.token,64)&&state.reverse==='checking'){
      c.reverseRequested=true;
      emit('roomPathPeer',{kind:'reverse',port:m.port,pin:m.pin,token:m.token});
     }
    },
    event(e){
     if(e.path!==path||!live())return;
     if(e.type==='pathDown'){
      if(e.kind==='reverse'){
       if(active&&['closed','io'].includes(e.reason)&&reversePending)
        reverseQueue=reverseQueue.then(reverseFailure);
       else reverseFailure();
      }
      else if(e.kind==='udp')disableUdp(e.reason!=='closed'&&e.reason!=='changed');
     }else if(e.type==='pathUdp'&&!localPort&&port(e.port)&&!active&&state.udp==='checking'){
      localPort=e.port;
      write({t:'path',kind:'udp',port:localPort});
      udpStart();
     }else if(e.type==='pathData'&&udpEnabled()&&incoming<24){
      incoming++;
      // Discard malformed, modified, stale and replayed datagrams without
      // dropping the authenticated TCP session or reflecting an error.
      udpQueue=udpQueue.then(()=>udpRead(e)).catch(()=>{}).finally(()=>{incoming--;});
     }else if(e.type==='pathOffer'&&!hosting&&!c.offered&&state.reverse==='checking'&&
              port(e.port)&&valid(e.pin,64)&&valid(e.token,64)){
      c.offered=true;
      write({t:'path',kind:'reverse',port:e.port,pin:e.pin,token:e.token});
     }else if(e.type==='pathOpen'&&!reverseOpen&&state.reverse==='checking'){
      reverseOpen=true;
      challenge=random(16);
      control('challenge',{n:challenge});
     }else if(e.type==='pathPacket'&&reverseOpen){
      if(++reversePending>128)return reverseFailure();
      reverseQueue=reverseQueue.then(()=>reverseRead(e.data)).catch(reverseFailure).finally(()=>{reversePending--;});
     }
    },
    write(data){
     if(!active)return false;
     reverseSend(data);
     return true;
    },
    audio(bytes){
     if(active&&!switched)return true; // Wait for the peer's call state before sending audio.
     if(!udpUp()||Date.now()-lastAck>3800||typeof bytes!=='string'||bytes.length!==1368||!valid(callId,32))return false;
     const samples=decode(bytes);
     if(samples.length!==1024)return false;
     const body=new Uint8Array(1040);
     body.set(byteArray(callId));body.set(samples,16);
     return transmit(3,body,callId);
    },
    lost(reason){
     if(!live()||!armed||!reverseOpen||['identity','invalid','pin','blocked','vpn','vpnchanged','changed','unbound'].includes(reason))return false;
     return active||enableReserve();
    },
    tick(now){
     if(!live())return;
     if(!backUp()&&state.reverse==='checking'&&now-start>22000)reverseFailure();
     if(backUp()&&!active){
      if(now-lastBack>32000)reverseFailure();
      else if(now-lastKeep>10000){lastKeep=now;control('keep');}
     }
     if(state.udp==='checking'&&now-start>16000)disableUdp();
     if(udpUp()){
      const talking=state.call==='active';
      if(!talking||state.muted||state.deaf||voiceCall!==callId)waitingSince=0;
      if(waitingSince&&now-waitingSince>2200){disableUdp();return;}
      if(!talking&&state.udp==='active')set('udp','ready');
      if(now-lastProbe>=(talking?950:9000))probe();
      if(now-lastAck>26000||talking&&now-state.callSince>4000&&now-lastAck>4000)disableUdp();
     }
    }
   };
  }

  let meeting=null,meetSummary=null;
  // Only the unlocked contact book owns a persistent grant. Never put it
  // in a view snapshot, route ticket, clipboard, native init or USB report.
  let selectedGrant=null,searchTimer=0,searchFailures=0,preference='',lastWake=0;
  const supportsReturn=()=>meshProfiles&&network.resumeVersion===1&&
   network.meetVersion===1&&window.FrameMeet?.destinations&&options.recovery?.all&&options.recovery?.save;
  function knownFriends(){
   if(!supportsReturn())return [];
   const validEntries=[];
   for(const r of options.recovery.all().slice(0,5)){
    if(!r||!valid(r.id,32)||r.id===account.id||!valid(r.secret,64)||!Number.isSafeInteger(r.at)||
       !options.allowed(r.id)||validEntries.some(t=>t.id===r.id))continue;
    try{FrameMeet.destinations(r.list);}catch{continue;}
    validEntries.push(r);
   }
   if(preference)validEntries.sort((a,b)=>Number(b.id===preference)-Number(a.id===preference));
   return validEntries;
  }
  function permits(entry){
   return !closed&&entry&&knownFriends().some(r=>r.id===entry.id&&r.secret===entry.secret);
  }
  function advertisedList(){
   const list=rtcOnly?'':network.resumeList||'';
   FrameMeet.destinations(list);
   return list;
  }
  function approve(c){
   check(c===link&&c.verified&&!c.local);
   const message={t:'approve'};
   if(c.returning){
    const list=advertisedList();
    if(hosting&&!c.grant)c.grant=random(32);
    message.addresses=list;
    c.announced=list;
    if(hosting&&!state.automatic)message.grant=c.grant;
   }
   c.local=true;
   check(write(message));
   if(!state.automatic)update({phase:'waiting'});
   finalize(c);
  }
  function resumeSearch(delay){
   if(closed||!state.automatic||sid||link||nowHidden)return;
   clearTimeout(searchTimer);
   searchTimer=setTimeout(()=>{
    if(closed||sid||link||nowHidden)return;
    searchTimer=0;
    post('roomInit');
   },delay);
  }
  function lostPath(reason){
   if(closed)return;
   // A deliberate local disconnect always calls close(), never this path.
   clearTimeout(searchTimer);
   const was=trusted;
   if(was)preference=was.id;
   qr=null;deadline=0;resumeUntil=0;state.verificationCode='';
   disconnected();
   if(closed)return;
   state.automatic=true;
   update({phase:'reconnecting',meeting:true,webRTC:false,route:'',apkSupported:false,udp:'checking',
    ticket:'',code:'',expires:0,scan:'',error:'',notice:'Восстанавливаем связь…'});
   trusted=null;selectedGrant=null;dialer=null;attempt=null;
   if(!knownFriends().length)return close();
   if(!nowHidden){
    const delay=reason==='changed'?450:Math.min(30000,1000*2**Math.min(5,searchFailures++));
    resumeSearch(delay);
   }
  }
  function autoStart(){
   if(closed||nowHidden||sid||link||searchTimer)return;
   const entries=knownFriends();
   if(!entries.length)return close();
   if(network.blocked||network.network==='offline')return resumeSearch(15000);
   beginMeet(null,{entries,mine:account.id,allows:permits,select:entry=>{selectedGrant=entry;}});
  }
  function canRestore(){
   return !!(trusted&&link?.saved&&permits(link.saved));
  }
  function refreshAddress(c){
   if(c?.online&&c.saved&&permits(c.saved)){
    const list=advertisedList();
    if(list&&list!==c.announced&&write({t:'addresses',list}))c.announced=list;
   }
  }

  const meetNote=()=>{
   const counters=meeting?.counts||meetSummary;
   if(state.phase==='online')return state.webRTC?'Канал связи · '+state.route:'Разговор идёт напрямую по защищённому UDP.';
   if(hybrid&&state.phase!=='closed'&&!link){
    if(counters?.webRTC==='channel')return 'Проверяем защищённый канал…';
    if(counters?.webRTC==='retry')return 'Повторяем подключение через VDO.Ninja…';
    if(state.automatic||state.meetPaired)return relayOnly?'Ищем друга через TURN…':'Проверяем Mesh и WebRTC…';
    return 'Покажите приглашение другу один раз.';
   }
   if(state.phase==='closed')return state.error||'Встреча завершена.';
   if(link)return 'Путь найден. Для входа нужна сверка профилей.';
   if(state.automatic)return counters?.allowed?'Ищем друга по сохранённым адресам.':'Ждём доступного маршрута к другу.';
   if(!state.meetPaired)return 'Покажите QR другу или примите его встречный код.';
   if(counters?.allowed)return 'Ждём защищённый ответ. Если его нет, передайте свой код другу.';
   if(counters?.denial==='noaddress')return 'У друга нет входящего адреса. Передайте ему свой код.';
   if(counters?.denial==='vpnroute')return 'VPN не разрешил маршрут. Ожидаем встречную пробу.';
   if(counters?.denial)return 'Нет совместимого исходящего пути. Ожидаем встречную пробу.';
   return 'Проверяем маршруты…';
  };
  function meetReport(){
   const c=meeting?.counts||meetSummary||{},note=meetNote();
   const transport=hybrid&&desktop&&network.dialVpn?'Windows · обнаружен VPN-адаптер':
    network.dialVpn||network.network==='vpn'?'VPN':
    ({wifi:'Wi-Fi',ethernet:'Ethernet',mobile:'Мобильная сеть'})[network.network]||'Сеть не определена';
   const lines=['FrameRoom Mesh · Встречное подключение',desktop?'ПК · Windows':'Телефон · Android',transport,
    ...hybrid?[state.webRTC&&state.route?state.route:'WebRTC · '+(state.webRTC?'сверка':c.webRTC==='signal'?'поиск':c.webRTC==='retry'?'повтор':state.phase==='online'?'резерв отключён':'ожидание')]:[],
    'Прямой UDP · '+(state.webRTC||relayOnly?'выключен':state.phase==='online'?'на связи':state.phase==='closed'?'закрыт':link?'сверка':'проверка'),
    'Разрешено маршрутов · '+(c.allowed||0),'Отправлено проб · '+(c.sent||0),
    'Подтверждено ответов · '+(c.replies||0),'Повторных отправок · '+(c.retried||0),note];
   return {text:lines.join('\n'),summary:[],note};
  }
  function meetOpen(path){
   if(!meeting||closed||link||!sid||Date.now()>=deadline)return;
   hosting=path.hosting;
   qr={pin:path.pin};
   deadline=Date.now()+120000;
   // Neither side assumes the same interface type or IP family at the peer.
   // Both signatures cover the pair of invitation hashes, including keys.
   const hello={t:'hello',app:'friends-v1',role:hosting?'pc':'phone',pub:account.pub,trail:account.trail,
    name:me.name,face:me.face,n:random(16),mode:path.rtc?'W':'U',family:path.rtc?'WebRTC':'UDP'};
   if(supportsReturn())hello.resumeVersion=1;
   if(state.automatic)hello.restoring=1;
   const transport=path.mode==='M'?'Интернет':labels[path.mode];
   link={hello,route:path.rtc?.route||'Защищённый UDP · '+transport+' · '+path.family,
    queue:Promise.resolve(),pending:0,started:Date.now(),last:Date.now(),ping:0,window:Date.now(),count:0};
   record('identity');
   update({hosting,webRTC:!!path.rtc,phase:state.automatic?'reconnecting':'connecting',expires:deadline,ticket:'',error:'',notice:'Проверяем подпись профиля…'});
   write(hello);
  }
  function beginMeet(ticket,recovery=null){
   if(closed||nowHidden||meeting||(!recovery&&state.phase!=='setup')||state.meetVersion!==1)return;
   trace=FrameMeshRoutes.history();offers=[];meetSummary=null;
   sid=random(12);epoch=0;hosting=true;deadline=Date.now()+120000;
   update({meeting:true,webRTC:false,hosting,meetPaired:!!recovery,phase:recovery?'reconnecting':'opening',apkSupported:false,udp:'checking',
    error:'',notice:'',ticket:'',expires:deadline,scan:''});
   const id=sid;
   meeting=window.FrameMeet.start({
    recovery,desktop,relayOnly:rtcOnly,available,forceTurn:forceTurn(),cellular:network.network==='mobile',
    preferTcp:!desktop&&(network.network==='mobile'||network.vpnTransport==='mobile'),
    vdo:hybrid&&!(friend&&options.udpOnly)&&window.FrameMeshVdo,
    post:(op,extra)=>post(op,{sid:id,...extra}),
    network:()=>network,
    ready:(code,expires,endpoints)=>{
     offers=endpoints.map(({mode,family,kind})=>({mode,family,kind}));
     deadline=expires;
     update({phase:'ticket',ticket:code,expires,notice:''});
    },
    paired:(endpoints,count,expires)=>{
     offers=endpoints.map(({mode,family,kind})=>({mode,family,kind}));
     deadline=expires;
     update({meetPaired:true,expires,notice:count?'Проверяем маршруты…':'Ожидаем встречную пробу.',error:''});
    },
    progress:()=>{
     if(!link&&state.phase==='ticket'&&state.meetPaired){
      const notice=meetNote();
      if(notice!==state.notice)update({notice});
     }
    },
    invalid:()=>update({error:'Код не подходит для этой встречи. Проверьте его или начните заново.'}),
    open:meetOpen,
    data:data=>{if(link&&id===sid)acceptData(link,data);},
    speaking:call=>id===sid&&link?.online&&call===callId&&state.call==='active'&&!state.muted&&!state.deaf&&
     trusted&&options.allowed(trusted.id),
    sent:()=>{if(!state.webRTC)stats.udpSent++;},
    audio:(call,pcm)=>{
     if(id!==sid||!link?.online||call!==callId||state.call!=='active'||!trusted||!options.allowed(trusted.id))return;
     if(voice?.play(pcm)){stats.received++;if(!state.webRTC)stats.udpReceived++;}
    },
    fail:reason=>{
     if(id!==sid||!meeting)return;
     if(state.automatic||canRestore())return lostPath(reason);
     const why={expired:'Код встречи истёк. Создайте новый код.',timeout:'Нет ответа по UDP. Создайте новую встречу.',
      bye:'Собеседник закрыл разговор.',changed:'Сеть изменилась. Обменяйтесь новыми кодами встречи.',
      blocked:'Сеть недоступна приложению.',background:'Окно скрыто. Создайте новую встречу.',
      bind:'Не удалось открыть UDP в текущей сети.',listen:'Откройте встречу снова в активном окне.',
      invalid:'Не удалось проверить код встречи. Создайте новый.',identity:reasons.identity};
     if(hybrid&&['closed','timeout','io'].includes(reason))return end('Связь прервалась. Повторите подключение.');
     end(Object.hasOwn(why,reason)?why[reason]:'Прямой UDP недоступен. Проверьте подключение и создайте новую встречу.');
    }
   });
   if(recovery){
    const ips=[...new Set(FrameMeet.destinations(advertisedList()).map(e=>e.ip))];
    meeting.start(null,{resume:true,...desktop?{ips}:{}});
   }else meeting.start(ticket,{...(desktop?{ips:state.candidates.map(a=>a.ip)}:{}),allowLan:!!state.allowLan});
  }
  function joinMeet(value){
   if(state.meetVersion!==1)return update({error:'Для встречного кода обновите оба приложения.'});
   let ticket;
   try{ticket=window.FrameMeet.parse(value);}
   catch{return update({error:'Вставьте целиком встречный код друга.',scan:''});}
   if(!window.FrameMeet.fresh(ticket))return update({error:'Код истёк или время на устройствах отличается.',scan:''});
   if(meeting){
    if(state.phase==='ticket'&&!state.meetPaired)meeting.accept(ticket);
   }else beginMeet(ticket);
  }

  function write(message){
   if(!link||!sid)return false;
   const raw=utf8.encode(JSON.stringify(message));
   if(raw.length>24576)return false;
   if(meeting)return message.t==='bye'||meeting.write(raw);
   const data=encode(raw);
   if(!link.paths?.write(data))post('roomSend',{data});
   return true;
  }

  function disconnected(){
   if(meeting){
    const old=meeting;
    meetSummary={...old.counts};
    meeting=null;
    old.stop(!!link?.online);
    sid='';state.udp='off';
   }
   link?.paths?.stop();
   if(download)stopDownload('cancelled');
   clearTimeout(joinTimer);clearTimeout(retryTimer);
   link=null;
   if(state.call!=='idle')hangup(false,'Связь прервалась. Для разговора позвоните снова.');
   if(!hosting||!qr){
    const old=sid;sid='';
    if(old)post('roomClose',{sid:old});
   }
  }
  function expired(){
   if(state.automatic)return lostPath('expired');
   if(meeting)return end('Время встречи истекло. Обменяйтесь новыми кодами.');
   record('closed','expired');
   end(report().note);
  }
  function end(error=''){
   if(!closed&&state.automatic&&!trusted)return lostPath('unavailable');
   if(trusted&&!closed)return close(error);
   resumeUntil=0;qr=null;deadline=0;trusted=null;dialer=null;attempt=null;position='';
   disconnected();stats=freshStats();epoch=0;if(!error)hosting=desktop;
   update({hosting,webRTC:false,meeting:!!error&&!!meetSummary,meetPaired:false,phase:error?'closed':'setup',waitingNetwork:false,peer:null,ticket:'',expires:0,code:'',scan:'',route:'',notice:'',error});
  }
  function unavailable(reason){
   if(desktop&&!hosting){
    const win={vpn:'Для телефона нужен путь внутри VPN компьютера.',vpnroute:'VPN компьютера не даёт пути к телефону.',
     denied:'Windows отклонила подключение к телефону.',novpn:'На ПК нет подходящего VPN для этого адреса.',
     unreachable:'Нет пути к телефону из текущей сети.',cellroute:'Нет маршрута к публичному адресу телефона.',
     refused:'Телефон отклонил подключение. Проверьте приглашение.',timeout:'Телефон не ответил вовремя.',
     rejected:'Телефон не принял приглашение.',handshake:'Телефон не подтвердил защищённое соединение.'};
    if(Object.hasOwn(win,reason))return win[reason];
   }
   return Object.hasOwn(reasons,reason)?reasons[reason]:reasons.io;
  }
  function again(reason,changed=false,issue=''){
   if(canRestore()&&!['pin','invalid','identity','version'].includes(reason))return lostPath(reason);
   if(meeting)return end('Связь по UDP прервалась. Создайте новое приглашение.');
   if(!qr||closed)return;
   if(!hosting&&attempt)dialer.exclude(attempt,reason,issue);
   const detail=failure(reason);
   const changedRoute=changed||reason==='changed'||reason==='vpnchanged';
   if(attempt||link)record('closed',reason||'changed',issue);
   if(changed)trace.resetPaths();
   if(trusted&&!resumeUntil)resumeUntil=Date.now()+300000;
   if(['pin','invalid','identity','version','expired'].includes(reason))return end(detail);
   disconnected();
   const error=hosting?'Ждём подключения собеседника…':changedRoute?unavailable('changed'):position+detail;
   update({phase:trusted?'reconnecting':hosting?'ticket':'connecting',code:'',peer:trusted||null,
    ticket:hosting&&!trusted?qr.invitation:'',route:'',error,notice:''});
   if(hosting)return;
   attempt=null;
   if(!trusted&&Date.now()>=deadline)return expired();
   // A handle can disappear while Android still reports the previous
   // network. Back off on repeated native failures. Only a fresh snapshot
   // or an explicit retry should restart the cycle immediately.
   const wait=dialer.delay(network,changed);
   if(wait===null)dial();
   else retryTimer=setTimeout(dial,wait);
  }
  function dial(){
   if(!qr||hosting||closed||sid||nowHidden)return;
   if(!trusted&&Date.now()>=deadline)return expired();
   const choice=dialer.next(network);
   // Record excluded families once per round. Never store the address or ticket.
   if(!choice.endpoint||choice.number===1){
    for(const {endpoint,reason,issue} of choice.blocked)trace.add('selection',network,endpoint,reason,issue);
   }
   if(!choice.endpoint){
    record('selection',choice.reason,choice.issue);
    const error=report().note;
    update({error,notice:'',waitingNetwork:true});
    // Wait for a native network change. Repeating the same decision would
    // only keep the phone awake without ever opening a permitted socket.
    return;
   }
   attempt=choice.endpoint;
   translation='';
   sid=random(12);
   position=labels[attempt.letter]+' · '+attempt.family+' · '+choice.number+'/'+choice.total+' · ';
   record('binding');
   update({notice:position+progress.binding,error:'',waitingNetwork:false});
   const id=sid;
   joinTimer=setTimeout(()=>{if(sid===id&&!link)again('timeout');},19500);
   post('roomJoin',{ticket:FrameMeshRoutes.ticket(qr,attempt),...(attempt.mode==='lan'&&splitLan()?{allowLan:true}:{})});
  }
  const splitLan=()=>state.lanWithVpn&&state.allowLan&&(desktop?state.dialVpn:network.network==='vpn');
  function opened(e){
   check(!link&&qr);
   clearTimeout(joinTimer);
   const mode=hosting?e.mode:attempt.letter,family=hosting?e.family:attempt.family;
   if(!hosting&&((e.lanWithVpn===true)!==(mode==='L'&&splitLan())||(e.vpnBound===true)!==(mode==='V')||(e.cellularBound===true)!==(mode==='M'))){
    record('closed','unbound');
    return end(reasons.unbound);
   }
   check(['L','M','V'].includes(mode)&&['IPv4','IPv6'].includes(family));
   if(hosting){
    if(!desktop){check(Number.isSafeInteger(e.epoch)&&e.epoch>epoch);epoch=e.epoch;}
    attempt=qr.endpoints.find(e=>e.letter===mode&&e.family===family);
    check(attempt);
   }else {
    if(desktop)check(mode===e.mode&&family===e.family);
    check(!FrameMeshRoutes.check(network,attempt));
   }
   record('identity');
   if(!trusted&&!qr.opened){deadline=Date.now()+120000;qr.opened=true;}
   const hello={t:'hello',app:'friends-v1',role:hosting?'pc':'phone',pub:account.pub,trail:account.trail,name:me.name,face:me.face,n:random(16),mode,family};
   if(supportsReturn())hello.resumeVersion=1;
   if(desktop&&hosting&&meshProfiles)hello.apk=1;
   if(state.pathVersion===1&&meshProfiles)hello.pathVersion=1;
   link={hello,queue:Promise.resolve(),pending:0,started:Date.now(),last:Date.now(),ping:0,window:Date.now(),count:0};
   update({phase:trusted?'reconnecting':'connecting',expires:trusted?0:deadline,code:'',error:'',notice:'Проверяем подпись профиля…',ticket:''});
   write(hello);
  }
  async function hello(c,m){
   if(m.app!=='friends-v1'){record('closed','version');return end(reasons.version);}
   check(!c.peer&&m.role===(hosting?'phone':'pc')&&m.mode===c.hello.mode&&m.family===c.hello.family);
   check(valid(m.n,32)&&m.name&&clean(m.name)===m.name&&typeof m.pub==='string'&&m.pub.length===88);
   check(Number.isInteger(m.face)&&m.face>=0&&m.face<=15);
   const raw=decode(m.pub);
   check(raw.length===65&&raw[0]===4&&m.pub!==account.pub);
   const [pc,phone]=hosting?[c.hello,m]:[m,c.hello];
   c.supportsPaths=c.hello.pathVersion===1&&m.pathVersion===1;
   c.returning=c.hello.resumeVersion===1&&m.resumeVersion===1;
   check((m.restoring===1)===state.automatic);
   if(state.automatic)check(c.returning&&meeting&&permits(selectedGrant));
   const transcript=utf8.encode(JSON.stringify(['FrameRoom friends 1',qr.pin,pc.n,pc.name,pc.pub,pc.face,
    phone.n,phone.name,phone.pub,phone.face,m.mode,m.family,...c.supportsPaths?['paths-v1']:[],
    ...c.returning?[state.automatic?'restore-v1':'remember-v1']:[]]));
   const id=hex(await sha(raw)).slice(0,32);
   if(state.automatic)check(id===selectedGrant.id);
   check(options.allowed(id)&&(!trusted||(trusted.id===id&&trusted.name===m.name)));
   c.apk=!meeting&&!desktop&&!hosting&&m.apk===1;
   c.peer={name:m.name,id,face:m.face};
   c.key=await options.verifier(id,m.pub,m.trail);
   if(link!==c)return;
   c.transcript=transcript;
   const proof=await crypto.subtle.sign(signature,account.key,transcript);
   if(c===link)write({t:'proof',signature:encode(new Uint8Array(proof))});
  }
  async function prove(c,m){
   check(c.key&&!c.verified&&typeof m.signature==='string'&&m.signature.length===86);
   check(await crypto.subtle.verify(signature,c.key,decode(m.signature),c.transcript));
   const digest=await sha(c.transcript);
   if(c!==link)return;
   c.verified=true;
   if(state.automatic){
    check(c.returning&&permits(selectedGrant)&&c.peer.id===selectedGrant.id);
    c.grant=selectedGrant.secret;
    return approve(c);
   }
   if(trusted){
    if(hosting)return online(c);
    return;
   }
   const code=String(new DataView(digest.buffer).getUint32(0)%1000000).padStart(6,'0');
   record('confirm');
   update({phase:'confirm',peer:c.peer,code,notice:''});
  }
  function finalize(c){
   if(hosting&&c.local&&c.remote&&!c.rotate){
    if(meeting){c.rotate=true;return online(c);}
    c.rotate=random(32);
    post('roomRotate',{token:c.rotate});
   }
  }
  async function online(c){
   if(!trusted){
    try{
     if(c.returning){
      check(c.local&&c.remote&&valid(c.grant,64)&&typeof c.remoteList==='string');
      c.saved={id:c.peer.id,secret:c.grant};
      const entry={secret:c.grant,list:c.remoteList,at:Date.now()};
      if(state.automatic){
       check(permits(c.saved));
       if(entry.list)await options.recovery.save(c.peer.id,entry);
      }else await options.remember(c.peer,entry);
      if(c!==link)return;
      check(permits(c.saved));
     }else await options.remember(c.peer,null);
    }
    catch{if(link===c){record('closed','storage');end('Не удалось сохранить друга в профиле. Повторите подключение.');}return;}
    if(link!==c)return;
    state.verificationCode=state.code;
   }
   // Confirm only after local persistence. onState may send a friend packet
   // immediately, so the peer must see resume first on this ordered channel.
   if(meeting)meeting.confirm();
   if(hosting){
    if(!meeting&&!desktop)post('roomConfirm');
    write({t:'resume'});
   }
   searchFailures=0;resumeUntil=0;trusted=c.peer;c.online=true;delete qr.invitation;
   if(!meeting&&!hosting)dialer.verified(attempt);
   deadline=0;
   record('online');
   const route=c.route||(c.hello.mode==='L'&&splitLan()?'Локальная сеть при VPN':labels[c.hello.mode])+' · '+pathFamily(c.hello.family,translation);
   stats.paths.push(route);
   if(stats.paths.length>100)stats.paths.shift();
   stats.rtt=0;
   update({phase:'online',...(meeting?{udp:state.webRTC?'off':'active'}:{}),apkSupported:c.apk,route,peer:trusted,error:'',notice:'',scan:'',expires:0,code:'',ticket:''});
   if(c===link&&c.supportsPaths&&!closed){
    c.paths=pathSession(c);
    c.paths.start();
   }
  }
  // One requested block at a time on the authenticated, ordered connection.
  // Native code on the phone owns the download, validation and installation.
  // No URLs, paths, profile messages or install intents cross the wire.
  const apkSize=12288,apkLimit=16*1024*1024;
  const apkActive=()=>!!(!meeting&&state.reverse!=='active'&&desktop===hosting&&meshProfiles&&link?.online&&trusted&&options.allowed(trusted.id));
  const offsetOK=n=>Number.isInteger(n)&&n>=0&&n<apkLimit&&n%apkSize===0;
  const versionOK=n=>Number.isInteger(n)&&n>0&&n<=2147483647;
  let download=null;
  function stopDownload(status,notify=true){
   if(!download)return;
   const {id}=download;
   download=null;
   if(notify)post('roomApkCancel',{id});
   update({apkStatus:status,apkProgress:0});
  }
  function checkUpdate(){
   if(desktop||!apkActive()||!link.apk||callId||nowHidden||download)return false;
   const id=random(12);
   download={id,offset:0,requested:false,expires:Date.now()+20000};
   update({apkStatus:'checking',apkProgress:0});
   post('roomApkStart',{id});
   return true;
  }
  function apkPart(m){
   if(['current','missing','invalid','busy'].includes(m.status))return {status:m.status};
   if(m.status!=='data'||!versionOK(m.version)||!Number.isInteger(m.size)||m.size<=m.offset||
      m.size>apkLimit||!valid(m.hash,64)||typeof m.data!=='string'||
      m.data.length!==4*Math.ceil(Math.min(m.size-m.offset,apkSize)/3)||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(m.data))return {status:'invalid'};
   return {status:'data',version:m.version,size:m.size,hash:m.hash,data:m.data};
  }
  function apkFrame(c,m){
   if(!apkActive()||!valid(m.id,24)||!offsetOK(m.offset))return;
   const {id,offset}=m;
   if(desktop){
    if(m.op!=='read'||!versionOK(m.version)||c.reading)return;
    if(callId)return write({t:'apk',op:'part',id,offset,status:'busy'});
    c.reading={id,offset};
    post('roomApk',{id,offset,version:m.version});
    return;
   }
   if(m.op!=='part'||!download?.requested||download.id!==id||download.offset!==offset)return;
   if(callId||nowHidden)return stopDownload('cancelled');
   const part=apkPart(m);
   download.requested=false;
   if(part.status==='data'){
    download.offset=Math.min(offset+apkSize,part.size);
    const percent=Math.floor(100*download.offset/part.size);
    if(percent!==state.apkProgress)update({apkStatus:'receiving',apkProgress:percent});
   }
   post('roomApkPart',{id,offset,...part});
  }
  function apkEvent(e){
   if(!apkActive()||!valid(e.id,24))return;
   const {id,offset}=e;
   if(desktop){
    if(e.type!=='apkPart'||link.reading?.id!==id||link.reading.offset!==offset)return;
    link.reading=null;
    return write({t:'apk',op:'part',id,offset,...(callId?{status:'busy'}:apkPart(e))});
   }
   if(download?.id!==id)return;
   if(e.type==='apkDone'){
    const known=['invalid','current','permission','blocked','stopped','storage','cancelled','busy','unavailable','installed','missing','timeout'];
    return stopDownload(known.includes(e.status)?e.status:'invalid',false);
   }
   if(e.type==='apkVerifying'){
    download.expires=0;
    update({apkStatus:'verifying',apkProgress:100});
    return;
   }
   if(e.type!=='apkNext'||!download.expires||download.requested||!offsetOK(offset)||
      download.offset!==offset||!versionOK(e.version))return;
   if(callId||nowHidden)return stopDownload('cancelled');
   download.requested=true;
   download.expires=Date.now()+20000;
   if(!write({t:'apk',op:'read',id,offset,version:e.version}))stopDownload('unavailable');
  }
  function send(packet){
   if(!link?.online||!trusted||!options.allowed(trusted.id)||link.saved&&!permits(link.saved))return false;
   return write({t:'friend',packet});
  }
  function portraitReady(){
   return !!(friend&&!closed&&!relayOnly&&link?.online&&trusted&&link.saved&&permits(link.saved)&&
    options.allowed(trusted.id)&&state.phase==='online'&&!state.webRTC&&state.udp==='active'&&meeting?.portraitReady?.());
  }
  function sendPortrait(data){
   if(!portraitReady())return false;
   const packet={op:'portraitHD',data};
   return meeting.writePortrait(utf8.encode(JSON.stringify({t:'friend',packet})));
  }
  let micRequest=0;
  // Lumo supports listening without input. Its mute button cancels a
  // permission request or releases input without touching remote playback.
  function silenceInput(micError=''){
   micRequest++;prompt?.(false);prompt=null;
   voice?.mute(true);voice?.dropInput();
   if(state.call==='active')write({t:'micState',id:callId,muted:true});
   update({muted:true,micBusy:false,micError});
  }
  async function openInput(){
   const session=voice;
   if(!session||!callId||state.micBusy||!state.muted||state.deaf)return;
   const request=++micRequest;
   const current=()=>session===voice&&request===micRequest;
   update({micBusy:true,micError:''});
   try{
    session.mute(true);
    await session.input();
    if(!current())return;
    if(state.deaf)return silenceInput();
    session.mute(false);
    if(state.call==='active')write({t:'micState',id:callId,muted:false});
    update({muted:false,micBusy:false});
   }catch{
    if(current())silenceInput('Нет доступа к микрофону. Можно слушать разговор и включить микрофон позже.');
   }
  }
  function hangup(notify=true,notice='Звонок завершён.'){
   if(!callId)return;
   if(notify&&link?.online)write({t:'hangup',id:callId});
   clearTimeout(callTimer);
   callId='';
   if(link)link.audioStart=null;
   prompt?.(false);prompt=null;
   voice?.stop();voice=null;
   update({call:'idle',callId:'',callSince:0,muted:false,micBusy:false,micError:'',remoteMuted:false,deaf:false,notice});
  }
  function ring(id,phase,muted=desktop){
   if(download)stopDownload('cancelled');
   callId=id;
   callTimer=setTimeout(()=>hangup(true,'Нет ответа.'),45000);
   update({call:phase,callId:id,muted,micBusy:false,micError:'',remoteMuted:false,deaf:false,notice:''});
  }
  function active(){
   clearTimeout(callTimer);
   voice.mute(state.muted||state.deaf);
   voice.volume(state.deaf?0:state.volume);
   voice.enable();
   write({t:'micState',id:callId,muted:state.muted||state.deaf});
   link.audioStart={sent:stats.sent,received:stats.received,pong:null};
   update({call:'active',callSince:Date.now(),notice:''});
  }
  const free=()=>!nowHidden&&(!options.canCall||options.canCall(!!callId));
  async function pickup(answer,mic){
   if(!link?.online||link.saved&&!permits(link.saved)||state.call!==(answer?'incoming':'idle'))return;
   if(!free()){
    if(answer)hangup();
    return update({notice:'Сначала завершите другой звонок или запись.'});
   }
   const optional=typeof mic==='boolean';
   if(answer)update({call:'starting',muted:optional||state.muted});
   else ring(random(16),'starting',optional||desktop);
   const id=callId;
   const session=voice=FrameConnectAudio({
    permit:()=>desktop||new Promise(resolve=>{prompt=resolve;post('roomMic');}),
    release:()=>{if(!desktop)post('roomMicStop');},
    ended:()=>{
     if(id!==callId)return;
     if(optional)silenceInput('Микрофон отключился. Проверьте устройство и включите его снова.');
     else hangup(true,'Микрофон отключился.');
    },
    send:bytes=>{if(link?.online&&callId===id&&state.call==='active'&&!state.muted&&!state.deaf){if(meeting)meeting.audio(id,bytes);else if(!link.paths?.audio(bytes))write({t:'audio',id,bytes});stats.sent++;}}
   });
   try{
    session.optionalInput=optional;
    const ready=session.start(!optional);
    if(optional&&mic)openInput();
    await ready;
    if(id!==callId||voice!==session)return;
    if(!link?.online||!free())return hangup();
    if(answer){write({t:'answer',id});active();}
    else{update({call:'outgoing'});write({t:'invite',id});}
   }catch{
    if(id===callId)hangup(true,'Нет доступа к микрофону. Проверьте разрешения приложения.');
   }
  }
  function handleCall(m){
   check(valid(m.id,32));
   if(m.t==='invite'){
    if(callId||!free())write({t:'hangup',id:m.id});
    else ring(m.id,'incoming');
   }else if(m.id===callId){
    if(m.t==='hangup')hangup(false,state.call==='outgoing'?'Собеседник не ответил.':'Звонок завершён.');
    else if(m.t==='answer'&&state.call==='outgoing')active();
    else if(m.t==='micState'&&state.call==='active'&&typeof m.muted==='boolean'&&m.muted!==state.remoteMuted)update({remoteMuted:m.muted});
    else if(m.t==='audio'&&state.call==='active'&&voice.play(m.bytes))stats.received++;
   }
  }
  async function read(c,data){
   if(link!==c)return;
   check(typeof data==='string'&&data.length<=32768);
   const m=JSON.parse(decoder.decode(decode(data)));
   check(m&&typeof m.t==='string');
   c.last=Date.now();
   if(m.t==='ping')return write({t:'pong',id:valid(m.id,12)?m.id:''});
   if(m.t==='pong'){
    if(c.testId&&m.id===c.testId){
     c.testMs=Math.max(1,Math.round(performance.now()-c.testStart));c.testId=null;
    }
    if(c.pingId&&c.pingId===m.id){
     stats.rtt=Math.max(1,Math.round(performance.now()-c.pingStart));c.pingId=null;
     if(c.audioStart?.ping===m.id)c.audioStart.pong=c.ping;
    }
    return;
   }
   if(!c.verified){
    if(m.t==='hello')return hello(c,m);
    check(m.t==='proof');
    return prove(c,m);
   }
   if(!c.online){
    if(m.t==='approve'){
     check(!trusted&&!c.remote);
     if(c.returning){
      FrameMeet.destinations(m.addresses);
      c.remoteList=m.addresses;
      if(!hosting&&!state.automatic){
       check(valid(m.grant,64));
       c.grant=m.grant;
      }else check(m.grant===undefined);
     }
     c.remote=true;
     return finalize(c);
    }
    if(meeting){
     check(!hosting&&m.t==='resume'&&c.local&&c.remote);
     return online(c);
    }
    // Only declare success once the phone has acknowledged the rotated
    // credential. A disrupted initial exchange expires, never reuse the QR.
    if(hosting){
     check(!trusted&&m.t==='readyAck'&&c.rotated);
    }else if(m.t==='ready'){
     check(!trusted&&!c.rotated&&c.remote&&c.local&&valid(m.token,64)&&m.token!==qr.token);
     qr.token=m.token;c.rotated=true;
     return write({t:'readyAck'});
    }else check(m.t==='resume'&&(trusted||c.rotated));
    return online(c);
   }
   if(c.saved)check(permits(c.saved));
   if(m.t==='addresses'&&c.saved){
    FrameMeet.destinations(m.list);
    if(m.list&&m.list!==c.remoteList&&(!c.revised||Date.now()-c.revised>10000)){
     c.remoteList=m.list;c.revised=Date.now();
     await options.recovery.save(c.peer.id,{secret:c.saved.secret,list:m.list,at:c.revised});
    }
    return;
   }
   if(m.t==='path'&&c.paths)return c.paths.peer(m);
   if(m.t==='apk'&&!meeting)return apkFrame(c,m);
   if(m.t==='friend'){
    check(trusted&&options.allowed(trusted.id)&&m.packet&&typeof m.packet.op==='string');
    return options.packet(trusted.id,m.packet);
   }
   if(m.t==='bye')return canRestore()?lostPath('bye'):end('Собеседник закрыл разговор.');
   check(['invite','answer','audio','hangup','micState'].includes(m.t));
   handleCall(m);
  }
  function acceptData(c,data){
   if(Date.now()-c.window>=1000){c.window=Date.now();c.count=0;}
   if(++c.pending>160||++c.count>160)return end('Слишком много данных за секунду.');
   c.queue=c.queue.then(()=>read(c,data)).catch(()=>{
    if(c===link){record('closed','identity');end(reasons.identity);}
   }).finally(()=>{c.pending--;});
   return c.queue;
  }
  function event(e){
   if(closed||!e)return;
   if(e.type==='check'&&desktop&&checkId&&e.sid===checkId){finishCheck(e);return;}
   if(e.type==='init'||e.type==='network'){
    if(state.phase==='closed'&&e.type==='network')return;
    const lanWithVpn=e.lanWithVpn===true, allowLan=lanWithVpn&&consent;
    const changed=network.network!==e.network||network.vpnTransport!==e.vpnTransport||
     network.dialVpn!==e.dialVpn||network.resumeList!==e.resumeList||network.blocked!==e.blocked||
     network.vpnV4!==e.vpnV4||network.vpnV6!==e.vpnV6||network.resumeMobile!==e.resumeMobile;
    const viaChanged=!desktop&&e.network==='vpn'&&network.network==='vpn'&&network.vpnTransport!==e.vpnTransport;
    network={...e,pcDial:desktop&&e.canJoin===true,allowLan};
    const candidates=desktop?FrameMeshRoutes.hostOffer(e.addresses):[];
    const listenIssues={blocked:'Android ограничил доступ к сети.',offline:'Ожидаем подключения к сети.',
     vpn:'У VPN нет подходящего адреса для приёма.',cellular:'В этой сети у телефона нет публичного адреса для входящей связи.',
     lan:'У телефона пока нет локального адреса для приёма.',unknown:'Android ещё не подтвердил сеть.'};
    update({candidates,initialized:true,meetVersion:e.meetVersion===1&&meshProfiles&&window.FrameMeet?1:0,pathVersion:e.pathVersion===1?1:0,lanWithVpn,allowLan,vpnTransport:network.vpnTransport,lanAvailable:e.lanAvailable===true,network:e.network,dialVpn:desktop&&e.dialVpn===true,
     canListen:desktop||e.canListen===true,canJoin:!desktop||e.canJoin===true,
     listenIssue:!desktop&&Object.hasOwn(listenIssues,e.listenIssue)&&!(e.listenIssue==='vpn'&&e.lanAvailable&&allowLan)?listenIssues[e.listenIssue]:''});
    if(hybrid&&meeting&&e.type==='network'&&changed&&(state.webRTC||!link)){
     if(state.automatic||canRestore())return lostPath('changed');
     return end('Сеть изменилась. Создайте новое приглашение.');
    }
    if(link?.online)refreshAddress(link);
    if(state.automatic){
     if(e.type==='network'&&changed&&!link?.online&&(meeting||searchTimer))return lostPath('changed');
     if(!meeting&&!link)autoStart();
     return;
    }
    // The native layer also emits closed if the bound network handle
    // changes. A new address family on the same working path is harmless.
    if(!meeting&&!hosting&&qr){
     if(!sid||FrameMeshRoutes.check(network,attempt)||viaChanged&&!link&&attempt?.mode==='vpn')again('',true);
     else {
      dialer.reset();
      if(!link?.online)trace.resetPaths();
     }
    }
    return;
   }
   if(e.type==='mic'){prompt?.(e.ok===true);prompt=null;return;}
   if(e.type==='background'){
    if(download?.expires)stopDownload('cancelled');
    nowHidden=true;hangup(true,'Телефон свёрнут. Звонок завершён.');
    if(state.automatic||canRestore())return lostPath('background');
    if(meeting)end('Встреча закрыта при сворачивании. Создайте новый код.');return;
   }
   if(e.type==='foreground'){
    nowHidden=false;
    if(state.automatic&&!sid)return resumeSearch(50);
    if(!hosting&&qr&&!sid){clearTimeout(retryTimer);dial();}
    return;
   }
   if(e.type==='scan'&&!friend&&!desktop&&(state.phase==='setup'||meeting&&state.phase==='ticket')){
    if(!e.ticket)return update({scan:'',error:'Сканирование отменено или код не подходит.'});
    // The scan button explicitly opts into connecting. An invitation
    // never authorizes adding a friend until both people compare the code.
    api.join(e.ticket);
    return;
   }
   if(!sid||e.sid!==sid)return;
   if(meeting){
    if(e.type==='copied'&&!desktop&&state.phase==='ticket')update({notice:e.ok?'Код встречи скопирован.':'Не удалось скопировать код.'});
    if(e.type==='closed')return meeting.event({...e,type:'meetClosed'});
    return meeting.event(e);
   }
   if(typeof e.type==='string'&&e.type.startsWith('path')){link?.paths?.event(e);return;}
   if(hosting&&!desktop){
    if(e.type==='open'&&epoch>0&&Number.isSafeInteger(e.epoch)&&e.epoch<=epoch)return;
    if(e.type==='copied'){
     if(state.phase==='ticket')update({notice:e.ok===true?'Код приглашения скопирован. Передавайте его только собеседнику.':'Не удалось скопировать код.'});
     return;
    }
    if(['data','rotated','lost'].includes(e.type)&&(!link||!epoch||epoch!==e.epoch))return;
   }
   if(link?.paths){
    if(e.type==='closed'&&hosting)link.hostExpired=true;
    if(state.reverse==='active'){
     if(hosting&&e.type==='open')post('roomDrop',desktop?{}:{epoch:e.epoch});
     return;
    }
    if((e.type==='lost'||e.type==='closed')&&link.paths.lost(e.reason))return;
   }
   if(['apkPart','apkNext','apkVerifying','apkDone'].includes(e.type))return apkEvent(e);
   try{
    if(!hosting&&!desktop&&!link&&attempt?.mode==='mobile'&&attempt.family==='IPv4'&&network.network==='mobile'&&
       (e.type==='open'||(e.type==='progress'&&Object.hasOwn(progress,e.stage)))&&
       (e.translation==='nat64'||e.translation==='clat'))translation=e.translation;
    if(e.type==='progress'&&!link&&Object.hasOwn(progress,e.stage)){
     if(hosting&&e.stage==='incoming')attempt=null;
     if(e.stage!=='binding')record(e.stage);
     update({notice:position+progress[e.stage],error:''});
    }else if(e.type==='ticket'&&hosting&&!qr){
     qr=invitation(e.ticket);offered();qr.invitation=e.ticket;deadline=Date.now()+120000;
     const notice=!desktop?'Оставьте это окно открытым. Покажите QR собеседнику или передайте код на ПК.':qr.endpoints.some(a=>a.mode==='mobile')?'Ждём подключения телефона…':
      qr.endpoints.every(a=>a.kind==='vpnOnly')?'Только через VPN с доступом к ПК.':
      'В приглашении нет пути для 4G без VPN. Нужна общая сеть или VPN с доступом к ПК.';
     update({phase:'ticket',ticket:e.ticket,expires:deadline,
      notice:e.skipped>0?'Часть адресов недоступна. '+notice:notice});
    }else if(e.type==='open')opened(e);
    else if(e.type==='data'&&link)acceptData(link,e.data);
    else if(e.type==='rotated'&&hosting&&link?.rotate&&!link.online){
     qr.token=link.rotate;link.rotated=true;
     write({t:'ready',token:qr.token});
    }else if(e.type==='lost'&&hosting){
     if(link?.rotate&&!link.online)return end('Подтверждение прервалось. Создайте новое приглашение.');
     again(e.reason);
    }else if(e.type==='closed'){
     if(canRestore())return lostPath(e.reason);
     if(hosting){
      record('closed',e.reason);
      const issue=!desktop&&e.reason==='background'?'Приглашение закрыто при сворачивании. Создайте новое.':
       !desktop&&['changed','vpnchanged','vpn'].includes(e.reason)?'Сеть телефона изменилась. Создайте новое приглашение.':
       e.reason==='expired'?report().note:unavailable(e.reason);
      end(issue);
     }else{
      const changed=desktop&&typeof e.dialVpn==='boolean'&&network.dialVpn!==e.dialVpn;
      if(changed){network={...network,dialVpn:e.dialVpn};update({dialVpn:e.dialVpn});}
      again(e.reason,changed,e.routeIssue);
     }
    }
   }catch{end(reasons.invalid);}
  }

  const heartbeat=setInterval(()=>{
   if(download?.expires&&Date.now()>=download.expires)stopDownload('timeout');
   if(deadline&&!trusted&&Date.now()>=deadline)return expired();
   if(resumeUntil&&Date.now()>resumeUntil)return end('За пять минут связь не восстановилась. Создайте новое приглашение.');
   if(!link)return;
   if(state.call!=='idle'&&!free())hangup();
   const now=Date.now();
   link.paths?.tick(now);
   if(!link)return;
   if(link?.saved&&link.online&&!permits(link.saved))return close();
   if(meeting&&trusted&&!options.allowed(trusted.id))return end('Нет разрешения на связь.');
   if(now-link.last>15000||!link.verified&&now-link.started>15000){
    if(state.automatic||canRestore())return lostPath('timeout');
    if(meeting)return end(state.webRTC?'Нет ответа через WebRTC. Повторите подключение.':'Нет ответа по UDP. Создайте новую встречу.');
    if(state.reverse!=='active'&&link.paths?.lost('timeout'))return;
    if(hosting){post('roomDrop');again('timeout');}
    else again('timeout');
   }else if(now-link.ping>3500){
    link.ping=now;link.pingStart=performance.now();link.pingId=random(6);
    if(link.audioStart)link.audioStart.ping=link.pingId;
    write({t:'ping',id:link.pingId});
   }
  },1000);
  const api={
   stats:()=>({...stats,paths:stats.paths.slice(-4),restores:Math.max(stats.paths.length-1,0),queued:options.queued?.()??0}),
   diagnostics:()=>trace.read(),report,checkComputer,usbStatus,
   testLink(){
    if(!friend||!link?.online||!trusted||!options.allowed(trusted.id)||!permits(link.saved))return false;
    if(link.testId&&performance.now()-link.testStart<5000)return false;
    link.testId=random(6);link.testStart=performance.now();link.testMs=0;
    return write({t:'ping',id:link.testId});
   },
   testResult(){
    if(!link?.online)return '';
    if(link.testId)return performance.now()-link.testStart<5000?'Проверяем…':'Нет ответа за 5 с';
    return link.testMs?'Ответ за '+link.testMs+' мс':'';
   },
   state:()=>({...state}),close:()=>close(),details:()=>cleanup?.details(),
   wake(id){
    if(closed||!state.automatic||nowHidden||link||Date.now()-lastWake<1500)return;
    if(id&&!knownFriends().some(r=>r.id===id))return;
    lastWake=Date.now();
    if(id)preference=id;
    if(meeting)meeting.wake();else resumeSearch(100);
   },
   observe(fn){observers.add(fn);fn({...state});return ()=>observers.delete(fn);},
   setAllowLan(value){
    if(closed||state.phase!=='setup'||!state.lanWithVpn||typeof value!=='boolean')return false;
    consent=value;
    let lanTemporary=false;
    try{
     if(consent)window.localStorage.setItem(lanKey,'yes');
     else window.localStorage.removeItem(lanKey);
    }catch{lanTemporary=true;}
    network={...network,allowLan:consent};
    const listenIssue=!desktop&&network.listenIssue==='vpn'&&state.lanAvailable?
     (consent?'':'У VPN нет подходящего адреса для приёма.'):state.listenIssue;
    update({allowLan:consent,lanTemporary,listenIssue});
    return true;
   },
   meet:()=>beginMeet(null),
   listen(){
    if(relayOnly)return;
    if(closed||!state.canListen||state.listenIssue||state.phase!=='setup'||nowHidden)return;
    const ips=(state.candidates||[]).map(a=>a.ip);
    if(desktop&&(!ips.length||ips.length>5))return;
    trace=FrameMeshRoutes.history();offers=[];
    hosting=true;epoch=0;sid=random(12);
    update({hosting,phase:'opening',error:'',notice:''});
    post('roomListen',desktop?{ips}:splitLan()?{allowLan:true}:{});
   },
   copyTicket(){
    if(meeting&&state.phase==='ticket'&&!desktop&&state.ticket&&Date.now()<deadline)return post('roomMeetCopy',{ticket:state.ticket});
    if(!desktop&&hosting&&!closed&&sid&&state.phase==='ticket'&&Date.now()<deadline)post('roomCopy');
   },
   refresh(){if(desktop&&state.phase==='setup')post('roomInit');},
   scan(){if(!desktop&&(state.phase==='setup'||meeting&&state.phase==='ticket'&&!state.meetPaired))post('roomScan');},
   clearScan(){update({scan:'',error:''});},
   join(value){
    if(closed||nowHidden)return;
    if(meeting||typeof value==='string'&&value.startsWith('FRU2|'))return joinMeet(value);
    if(relayOnly)return update({error:'Включён режим только через TURN. Нужен новый QR-код Mesh + VDO.Ninja.',scan:''});
    if(!state.canJoin||state.phase!=='setup'||closed||nowHidden)return;
    trace=FrameMeshRoutes.history();offers=[];
    hosting=false;epoch=0;
    try{qr=invitation(value);offered();dialer=FrameMeshRoutes.dialer(qr.endpoints);}
    catch{record('selection','invalid');return update({error:reasons.invalid,scan:''});}
    deadline=Date.now()+120000;
    update({hosting,phase:'connecting',error:'',scan:'',waitingNetwork:false});
    dial();
   },
   approve(){
    if(state.phase!=='confirm'||!link?.verified||Date.now()>=deadline)return;
    approve(link);
   },
   send,portraitReady,sendPortrait,checkUpdate,call:mic=>pickup(false,mic),accept:mic=>pickup(true,mic),hangup:()=>hangup(),
   // Local PCM frames submitted for transmission / accepted for playout.
   // Control RTT is sampled by the existing heartbeat, never packet loss
   // or one-way audio latency (voice may take a different UDP path).
   audioStats(id){
    const start=link?.audioStart;
    if(closed||!start||!link.online||id!==callId||state.call!=='active'||
       !trusted||!options.allowed(trusted.id)||link.saved&&!permits(link.saved))return null;
    const age=start.pong==null?Infinity:Date.now()-start.pong;
    return {rttMs:age>=0&&age<10000?stats.rtt:null,
     sent:stats.sent-start.sent,received:stats.received-start.received};
   },
   onSpeech(id,fn){
    if(id===callId&&state.call==='active'&&typeof fn==='function')voice?.onSpeech(fn);
   },
   mute(value=!state.muted){
    if(!callId||!state.micBusy&&state.muted===!!value)return;
    if(voice?.optionalInput)return value?silenceInput():openInput();
    voice?.mute(!!value||state.deaf);
    if(state.call==='active')write({t:'micState',id:callId,muted:!!value||state.deaf});
    update({muted:!!value});
   },
   deafen(value){
    if(!callId||state.deaf===!!value)return;
    if(value&&state.micBusy)silenceInput();
    voice?.mute(state.muted||!!value);
    voice?.volume(value?0:state.volume);
    if(state.call==='active')write({t:'micState',id:callId,muted:state.muted||!!value});
    update({deaf:!!value});
   },
   volume(value){
    if(!Number.isFinite(value)||value===state.volume)return;
    const volume=Math.max(0,Math.min(2,value));
    if(!state.deaf)voice?.volume(volume);
    update({volume});
   },
   retry(){
    if(!hosting&&trusted&&state.phase==='reconnecting')again('',true);
   },
   reset(){
    if(link?.online&&!trusted)write({t:'bye'});
    end();
    trace=FrameMeshRoutes.history();offers=[];meetSummary=null;
    post('roomInit');
   }
  };
  function close(reason=''){
   if(closed)return;
   if(link?.online)write({t:'bye'});
   closed=true;sessions.delete(session);
   end();
   clearInterval(heartbeat);clearTimeout(searchTimer);clearTimeout(testTimer);onCheck=null;observers.clear();
   document.removeEventListener('visibilitychange',visible);
   window.removeEventListener('pagehide',close);
   cleanup?.destroy();options.onClose?.(typeof reason==='string'?reason:'');
  }
  function visible(){
   if(desktop&&document.hidden&&callId)hangup(true,'Окно скрыто. Звонок завершён.');
  }
  const session={event};sessions.add(session);
  document.addEventListener('visibilitychange',visible);
  window.addEventListener('pagehide',close);
  if(!friend)cleanup=FrameConnectUI({api,silent:state.automatic,css:options.css,dark:!!options.dark,onClose:close});
  post('roomInit');
  return api;
 }});
})();
