// The mesh lab is deliberately separate from the account and chat application.
// No profile, logging endpoint, cloud discovery, media capture or browser storage.
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const nonce=()=>hex(crypto.getRandomValues(new Uint8Array(12)));
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const round=v=>Math.round(v*10)/10;
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function decode(value){
 if(typeof value!=='string'||value.length>32768||!/^[\w-]+$/.test(value))throw Error('Bad frame');
 return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0));
}
const utf8=new TextEncoder(),reader=new TextDecoder('utf-8',{fatal:true});
const networkLabels={vpn:'VPN',mobile:'Мобильная сеть',wifi:'Wi-Fi',ethernet:'Ethernet',offline:'Нет сети',other:'Другая сеть'};
const net=v=>Object.hasOwn(networkLabels,v)?v:'other';
const platforms={android:'Android',windows:'Windows'};
const stages={opening:'Создание кода',connecting:'Подключение',ticket:'Ожидание',confirm:'Сверка',waiting:'Ожидание подтверждения',negotiating:'Проверка маршрута',online:'Подключено',closed:'Завершено'};
const failures={
 unknownnet:'Android ещё не определил активную сеть. Дождитесь подключения и повторите проверку.',
 wrongmode:'Для подключения через мобильную сеть выберите на ПК «4G / 5G» и создайте новый QR-код. Сейчас приглашение предназначено для локальной сети.',
 cellular:'Нужен мобильный интернет. Выключите Wi-Fi на телефоне, включите передачу данных и повторите проверку.',
 vpn:'Android использует VPN. Выберите на ПК «VPN» и создайте новое приглашение. Mesh не переключится на другую сеть.',
 novpn:'У FrameRoom Mesh нет активной сети VPN на Android. Проверьте, что приложение включено в VPN. Для прямой связи нужен другой режим.',
 vpnroute:'В VPN нет подходящего маршрута до выбранного адреса ПК. Проверьте, входят ли оба устройства в одну сеть и разрешена ли связь между ними.',
 vpnbind:'Не удалось закрепить соединение за действующим VPN. Тест остановлен без перехода на другую сеть.',
 vpnchanged:'VPN или его маршрут изменился. Тест остановлен. После восстановления VPN создайте новый QR-код.',
 vpnfamily:'В VPN не найдено маршрута нужной версии IP. Выберите совместимый адрес ПК или адрес из общей VPN-сети.',
 noipv6:'Для этого QR нужен IPv6. В мобильной сети телефона нет подходящего маршрута IPv6. Если у ПК есть внешний IPv4, создайте код для него.',
 noipv4:'На телефоне нет маршрута IPv4. Если у ПК есть глобальный IPv6, создайте код для него.',
 changed:'Сеть телефона изменилась. Тест остановлен без перехода на другой канал. Для повтора нужен новый QR-код.',
 unreachable:'Телефон не нашёл маршрут до ПК. Сравните версию IP на обоих устройствах.',
 refused:'Получен отказ при подключении. Проверьте, что приглашение открыто на ПК и ещё действует.',
 handshake:'Не удалось установить TLS с ПК. Проверьте время на обоих устройствах и создайте новый QR-код.',
 attempts:'Слишком много неподтверждённых попыток. Приём соединений остановлен. Создайте новое приглашение.',
 unbound:'Нет подтверждения привязки к сотовой сети. Тест остановлен.',
 closed:'Соединение закрыто.',expired:'Время истекло. Создайте новый QR-код на ПК.',
 pin:'Сертификат ПК не совпал с кодом. Соединение отклонено.',
 invalid:'Проверьте код и выбранный сетевой адаптер.',
 timeout:'Нет ответа от ПК. Проверьте, что устройства в одной сети и порт доступен.',
 io:'Соединение прервано. Создайте новый код и проверьте доступность ПК.',
 busy:'Слишком много подключений. Завершите один из тестов.',
 rejected:'ПК отклонил приглашение. Получите новый код.',
 bind:'Не удалось открыть соединение на этом адресе. Обновите список сетей.',
 offline:'Устройство вне сети. Подключитесь и повторите проверку.',
 auth:'Не удалось подтвердить собеседника. Сеанс закрыт.',
 rtc:'Не удалось проверить сертификат WebRTC. Сеанс закрыт.',
 packet:'Получены несовместимые данные. Обновите обе тестовые сборки.',
 lost:'Устройство перестало отвечать. Проверьте сеть и создайте новый QR-код.'
};
const app={platform:'',network:'other',mobileState:'other',mobileV6:false,mobileV4:false,vpnV6:false,vpnV4:false,addresses:[],peers:[],focus:'',notice:'',error:'',scan:'',lab:null};
const observers=new Set(),sessions=new Map();
let sequence=0,labRun=null,readyTimer;
function publish(){
 app.peers=Array.from(sessions.values(),s=>s.view);
 for(const fn of observers)fn({...app});
}
function clearNotice(){app.error='';app.notice='';}
function warn(error){clearNotice();app.error=error;publish();return false;}
function native(obj){
 const bridge=window.MeshAndroid||window.chrome?.webview;
 if(!bridge)return false;
 try{bridge.postMessage(JSON.stringify(obj));return true;}catch{return false;}
}
function init(){native({op:'init'});}
function updateNetwork(e){
 app.network=net(e.network);
 app.mobileState=['ready','offline','vpn'].includes(e.mobileState)?e.mobileState:'other';
 app.mobileV6=e.mobileV6===true;app.mobileV4=e.mobileV4===true;
 app.vpnV6=e.vpnV6===true;app.vpnV4=e.vpnV4===true;
}
function routeFailure(v,why){
 if(v.vpn){
  if(why==='vpnfamily'||why==='vpnroute')return 'Адрес ПК · '+v.family+'. '+failures[why];
  if(why==='timeout'||(why==='io'&&!v.opened))return 'Нет ответа через VPN. Нужен доступ к выбранному адресу ПК по '+v.family+'. Проверьте маршрут VPN и доступ между устройствами.';
  if(why==='unbound')return failures.vpnbind;
 }
 if(v.mobile&&(why==='noipv4'||why==='noipv6')){
  const other=why==='noipv6'?v.mobileV4:v.mobileV6;
  if(other)return 'На телефоне доступен только '+(v.mobileV4?'IPv4':'IPv6')+', а в коде ПК указан '+v.family+'. Выберите на ПК адрес той же версии или используйте общую VPN-сеть. Прямого пути по этому коду нет.';
 }
 if(why==='expired'&&v.phase==='ticket'){
  if(!v.incoming)return 'За две минуты ПК не получил входящего TCP-соединения. Если телефон пытался подключиться, маршрут или фильтрация сети могли помешать.';
  if(!v.secure)return 'Входящее соединение было, но TLS не установлен. Приглашение истекло.';
  return 'За время действия приглашения был обмен TLS без подтверждения кода приглашения. Создайте новый QR-код.';
 }
 if(why==='timeout'&&v.role==='join'&&!v.opened)return 'Нет ответа при подключении к ПК через '+v.family+'. Проверьте на ПК, был ли входящий запрос. Фильтрация возможна у оператора, на роутере или на ПК.';
 if(why==='timeout')return 'Истекло время ожидания ответа. Создайте новое мобильное приглашение.';
 if(why==='io'&&!v.opened)return 'Соединение не установлено. Проверьте мобильный интернет и этап подключения в отчёте на ПК.';
 return failures[why]||failures.io;
}
function parseTicket(value){
 if(typeof value!=='string'||value.length>190)return null;
 const m=/^FRM[123]\|([0-9a-fA-F:.]{2,45})\|([1-9]\d{0,4})\|[0-9a-f]{64}\|[0-9a-f]{64}$/.exec(value);
 if(!m||Number(m[2])>65535)return null;
 const ip=m[1].toLowerCase();
 if(ip==='127.0.0.1')return 'loopback';
 return /^(?:192\.168\.|10\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:)/.test(ip)?'lan':'public';
}
function canAdd(role){
 const list=Array.from(sessions.values(),s=>s.view).filter(v=>v.phase!=='closed');
 return !list.length||(list.length<5&&role==='host'&&list.every(v=>v.role==='host'&&v.phase==='online'));
}
function reachabilityHint(v){
 if(v.kind==='loopback')return 'Откройте второе окно Mesh на том же ПК. Вставьте новый код.';
 if(v.kind==='lan')return app.network==='mobile'?
  'ПК не ответил. Его внутренний адрес обычно недоступен через мобильную сеть. Подключитесь к домашнему Wi-Fi и создайте новый QR-код.':
  'Устройство не отвечает. Проверьте общую сеть, адаптер на ПК и разрешение для частной сети. Создайте новый QR-код.';
 return 'Нет прямого маршрута до ПК. Причиной могут быть NAT, фильтрация входящих соединений или недоступность IPv6.';
}
function start(role,kind,params){
 if(!app.platform||!canAdd(role))return warn('Сначала завершите текущее подключение.');
 clearNotice();app.scan='';
 for(const [id,s] of sessions)if(s.view.phase==='closed')sessions.delete(id);
 const sid=nonce(),index=++sequence;
 const mobile=role==='host'?params.mobile===true:params.ticket.startsWith('FRM2|');
 const vpn=role==='host'?params.vpn===true:params.ticket.startsWith('FRM3|');
 const restricted=mobile||vpn,version=vpn?3:mobile?2:1;
 const required=vpn?'vpn':'mobile';
 const routeChanged=vpn?'vpnchanged':'changed';
 const family=(role==='host'?params.ip:params.ticket.split('|')[1]).includes(':')?'IPv6':'IPv4';
 const endpoint={family,kind,mode:vpn?'vpn':mobile?'mobile':'lan'};
 const checkRoute=()=>FrameMeshRoutes.check(app,endpoint);
 const localNet=role==='host'?app.addresses.find(a=>a.ip===params.ip)?.network:null;
 const v={sid,role,kind,mobile,vpn,family,vpnV4:app.vpnV4,vpnV6:app.vpnV6,bound:false,incoming:false,secure:false,opened:false,
  mobileState:app.mobileState,mobileV6:app.mobileV6,mobileV4:app.mobileV4,
  localNet:net(localNet||app.network),lastPhase:'',changes:0,label:role==='join'?'Компьютер':'Узел '+index,
  phase:role==='join'?'connecting':'opening',ticket:'',expires:0,code:'',remote:'',network:'other',
  route:'',verified:false,detail:'',stats:emptyStats(),file:emptyFile(),messages:[]};
 const current=()=>sessions.get(sid)===session&&v.phase!=='closed';
 const command=op=>native({sid,...op});
 const mine=nonce();
 let partner='',accepted=false,approvedThere=false,timeout,negotiation,flow,rtc,localReady=false,remoteReady=false;
 let protocol='',peerIp='',opened=false,queue=Promise.resolve(),waiting=0;
 function deadline(ms,why){
  clearTimeout(timeout);
  timeout=setTimeout(()=>end(why),ms);
 }
 function end(why='closed',notify=true){
  if(!current())return;
  clearTimeout(timeout);clearTimeout(negotiation);
  flow?.stop();flow=null;rtc?.close();rtc=null;
  if(notify)command({op:'close'});
  const early=v.phase==='connecting'||v.phase==='ticket';
  v.detail=restricted?routeFailure(v,why):early&&['io','timeout'].includes(why)?reachabilityHint(v):(failures[why]||failures.io);
  v.lastPhase=v.phase;v.phase='closed';v.ticket='';v.code='';v.expires=0;v.verified=false;v.messages=[];
  publish();
 }
 function wire(packet){
  if(!current()||!opened)return false;
  const bytes=utf8.encode(JSON.stringify(packet));
  if(bytes.length>24000)return false;
  if(!command({op:'send',data:encode(bytes)})){end('io');return false;}
  return true;
 }
 function hello({peerIp:ip,cellularBound,vpnBound}){
  if(restricted&&role==='join'){
   if(vpn?(vpnBound!==true||cellularBound===true):(cellularBound!==true||vpnBound===true))return end('unbound');
   if(checkRoute())return end(routeChanged);
   v.bound=true;
  }
  if(typeof ip!=='string'||!/^[0-9a-fA-F:.]{2,45}$/.test(ip))return end('invalid');
  peerIp=ip;
  if(opened||!['ticket','connecting'].includes(v.phase))return end('auth');
  if(v.expires&&Date.now()>v.expires)return end('expired');
  opened=v.opened=true;v.ticket='';v.phase='connecting';v.expires=0;
  deadline(12000,'timeout');
  wire({t:'hello',version,platform:app.platform,network:v.localNet,n:mine,
   ...(restricted?{family,bound:v.bound}:{})});publish();
 }
 async function identify(p){
  if(partner||!idOk(p.n)||p.n===mine||typeof p.platform!=='string'||!Object.hasOwn(platforms,p.platform)||p.version!==version||
    (role==='join'&&p.platform!=='windows'))return end('auth');
  if(restricted){
   if(p.family!==family)return end('auth');
   if(role==='host'){
    if(p.platform!=='android'||p.network!==required||p.bound!==true)return end('unbound');
    v.bound=true;
   }
  }
  partner=p.n;
  // QR pins the transport certificate. Both users additionally compare
  // a fresh session code before either side discloses SDP or test data.
  const pair=role==='host'?[mine,partner]:[partner,mine];
  const hash=await crypto.subtle.digest('SHA-256',utf8.encode(JSON.stringify([restricted?'FrameRoom Mesh '+version+' '+family:'FrameRoom Mesh 1',...pair])));
  if(!current())return;
  v.remote=p.platform;v.network=net(p.network);
  v.label=platforms[v.remote]+' · '+index;
  v.code=String(new DataView(hash).getUint32(0)%1000000).padStart(6,'0');
  v.phase='confirm';v.expires=Date.now()+120000;deadline(120000,'expired');publish();
 }
 function approve(){
  if(!current()||v.phase!=='confirm')return;
  if(v.expires<=Date.now())return end('expired');
  accepted=true;v.phase='waiting';
  if(wire({t:'approve'})){publish();begin();}
 }
 function begin(){
  if(!accepted||!approvedThere||v.phase!=='waiting'||!current())return;
  if(Date.now()>=v.expires)return end('expired');
  clearTimeout(timeout);
  v.verified=true;v.code='';v.expires=0;v.phase='negotiating';publish();
  // The TLS socket was bound to a specific Android Network. WebRTC
  // managed by the WebView could use another interface, so do not offer it.
  if(restricted){
   if(!v.bound)return end('unbound');
   if(vpn)return online('tls','VPN Android · '+family+' · TLS/TCP. Путь до ПК проверяется через выбранный VPN.');
   return online('tls','Мобильная сеть · '+family+' · прямой TLS/TCP. Проверяем передачу данных без Wi-Fi.');
  }
  if(!window.RTCPeerConnection)return fallback();
  negotiation=setTimeout(fallback,12000);
  try{
   rtc=rtcPath({peerIp,host:role==='host',signal:desc=>wire({t:'sdp',desc}),
    ready:proto=>{
     protocol=proto;localReady=true;
     if(wire({t:'rtc-ready'}))activateRtc();
    },
    receive:(text,isProbe)=>{
     if(current()&&v.route==='webrtc')flow?.receive(text,isProbe).catch(()=>end('packet'));
    },
    fallback:()=>fallback(),invalid:()=>end('rtc')});
  }catch{fallback();}
 }
 function activateRtc(){
  if(localReady&&remoteReady&&rtc&&current()&&v.phase==='negotiating'){
   online('webrtc','Прямой WebRTC'+(protocol?' · '+protocol:'')+' · DTLS. Без внешних серверов STUN и TURN.');
  }
 }
 function fallback(announce=true){
  if(!current()||!v.verified||v.route==='tls')return;
  if(announce&&!wire({t:'fallback'}))return;
  rtc?.close();rtc=null;
  const why=v.route==='webrtc'?'Канал WebRTC прервался.':!window.RTCPeerConnection?'WebRTC не поддерживается.':'WebRTC недоступен.';
  online('tls',why+' Тест идёт по прямому TLS/TCP. Возможность звонка не подтверждена.');
 }
 function online(route,detail){
  clearTimeout(negotiation);
  flow?.stop();
  if(v.route)v.file=emptyFile();
  v.phase='online';v.route=route;v.detail=detail;
  flow=diagnostics(v,(json,probe)=>{
   if(!current())return false;
   if(route==='tls')return wire({t:'direct',json});
   if(rtc?.send(json,probe))return true;
   fallback();return false;
  },()=>{if(v.route==='webrtc')fallback();else end('lost');},()=>end('packet'));
  publish();
 }
 async function receive(p){
  if(!current())return;
  if(!opened||!p||typeof p.t!=='string')return end('packet');
  if(!partner){
   if(p.t!=='hello')return end('auth');
   return identify(p);
  }
  if(p.t==='approve'&&!approvedThere&&(v.phase==='confirm'||v.phase==='waiting')){
   approvedThere=true;return begin();
  }
  if(!v.verified)return end('auth');
  if(restricted&&p.t!=='direct')return end('packet');
  if(p.t==='network'){
   if(v.network!==net(p.network)){v.network=net(p.network);v.changes++;publish();}
   return;
  }
  if(p.t==='fallback')return fallback(false);
  if(p.t==='direct'&&v.route==='tls')return flow.receive(p.json);
  if(v.route==='tls'&&['sdp','rtc-ready'].includes(p.t))return; // crossed with timeout
  if(p.t==='sdp'&&rtc&&v.phase==='negotiating')return rtc.accept(p.desc);
  if(p.t==='rtc-ready'&&rtc&&v.phase==='negotiating'&&!remoteReady){
   remoteReady=true;activateRtc();return;
  }
  end('packet');
 }
 const session={view:v,end,approve,
  network:()=>{
   if(!current())return;
   if(role==='join'&&app.platform==='android'){
    if(restricted&&checkRoute()){v.changes++;return end(routeChanged);}
    if(!restricted&&(app.mobileState==='vpn'||app.network==='vpn')){v.changes++;return end('vpn');}
   }
   if(v.localNet===app.network||restricted)return;
   v.localNet=app.network;v.changes++;
   if(v.verified)wire({t:'network',network:v.localNet});
  },
  send:value=>flow?.send(value)??false,testFile:()=>flow?.testFile(),
  event:e=>{
   if(!current())return;
   if(e.type==='closed'){
    if(restricted&&e.reason===routeChanged)v.changes++;
    return end(Object.hasOwn(failures,e.reason)?e.reason:'io',false);
   }
   if(e.type==='ticket'&&v.phase==='opening'&&role==='host'){
    if(!parseTicket(e.ticket)||e.ticket.split('|')[1]!==params.ip||
       !e.ticket.startsWith('FRM'+version+'|'))return end('invalid');
    v.ticket=e.ticket;v.phase='ticket';v.expires=Date.now()+120000;deadline(120000,'expired');publish();
   }else if(restricted&&role==='host'&&v.phase==='ticket'&&['incoming','secure'].includes(e.type)){
    v.incoming=true;if(e.type==='secure')v.secure=true;publish();
   }else if(e.type==='open')hello(e);
   else if(e.type==='data'){
    if(++waiting>80)return end('packet');
    queue=queue.then(()=>{
     waiting--;
     if(current())return receive(JSON.parse(reader.decode(decode(e.data))));
    }).catch(()=>end('packet'));
   }
  }};
 sessions.set(sid,session);app.focus=sid;
 if(role==='join'&&app.platform==='android'){
  const {blocked}=FrameMeshRoutes.plan(app,[endpoint]);
  if(blocked.length)return end(blocked[0].reason,false);
 }
 deadline(role==='host'?25000:restricted?30000:20000,'timeout');
 publish();
 if(!command({op:role==='host'?'listen':'join',...params}))end('io');
}
// Report is constructed by allowlist. Never serialize a peer, invitation,
// message, SDP, candidate, adapter name/address or arbitrary bridge error.
function report(){
 const lines=['FrameRoom Mesh 0.3.0 · Диагностика 3',new Date().toISOString(),
  'Устройство — '+platforms[app.platform],
  'Внешняя сигнализация и серверы STUN и TURN — выключены',
  'RTT — среднее последних 10 откликов. Джиттер — среднее изменение RTT.',
  'Пропуск — нет ответа за 5 секунд. Объём — байты протокола теста без транспортных заголовков.'];
 for(const {view:v} of sessions.values()){
  const s=v.stats,f=v.file;
  const yes=b=>b?'да':'нет';
  if(v.mobile||v.vpn){
   const mode=v.vpn?'VPN Android':'мобильную сеть';
   lines.push('','Проверка через '+mode+' · '+v.family);
   if(v.role==='host'){
    lines.push('Была входящая попытка TCP — '+yes(v.incoming),
     'Было рукопожатие TLS — '+yes(v.secure),
     (v.vpn?'Привязка к VPN по сообщению Android':'Привязка к сотовой сети по сообщению Android')+' после сверки — '+yes(v.bound&&!!v.route));
   }else{
    lines.push('Сеть при старте — '+({ready:'сотовая',offline:'нет сети',vpn:'VPN',other:'другая'})[v.mobileState],
     (v.vpn?'Маршруты VPN':'Маршруты сотовой сети')+' по IPv4 / IPv6 — '+yes(v.vpn?v.vpnV4:v.mobileV4)+' / '+yes(v.vpn?v.vpnV6:v.mobileV6),
     'Подтверждена привязка соединения к '+(v.vpn?'VPN':'мобильной сети')+' — '+yes(v.bound));
   }
   lines.push('Принято приглашение TLS — '+yes(v.opened),
    (v.vpn?'Был ответ на пробу через VPN — ':'Был ответ на пробу по сотовой сети — ')+yes(v.bound&&v.route==='tls'&&s.received>0));
  }
  lines.push('',(v.role==='host'?'Приглашение':'Подключение')+' · '+({lan:'Локальный адрес',loopback:'На этом ПК',public:'Внешний адрес'})[v.kind],
   'Сеть устройства — '+(v.kind==='loopback'?'На этом ПК':networkLabels[v.localNet]),
   'Собеседник — '+(v.remote?platforms[v.remote]+' · '+networkLabels[v.network]:'Не определён'),
   'Изменения сети за сеанс — '+v.changes,
   'Состояние — '+stages[v.phase]+(v.lastPhase?' · Этап перед закрытием — '+stages[v.lastPhase]:''),
   'Маршрут — '+({webrtc:'WebRTC / DTLS',tls:'TLS / TCP'}[v.route]||'Не определён'),
   'Сверка обеими сторонами — '+(v.verified||v.route?'да':'нет'),
   v.detail,'Проб отправлено / ответов / пропусков — '+[s.sent,s.received,s.missed].join(' / '),
   'RTT, мс — '+(s.rtt??'—'),'Джиттер RTT, мс — '+(s.jitter??'—'),
   'Получено / отправлено, байт — '+[s.rx,s.tx].join(' / '),
   'Блок 256 КиБ — '+({idle:'не запущен',running:'передача',ok:'SHA-256 совпал, '+f.ms+' мс',error:'не подтверждён'})[f.state]);
 }
 if(app.lab)lines.push('','Самопроверка на одном ПК · 6 виртуальных узлов',
   'Каналы — '+app.lab.connected+'/9','Пары исключённых узлов — '+app.lab.passed+'/15',app.lab.detail);
 return lines.join('\r\n')+'\r\n';
}
function close(sid){
 const s=sessions.get(sid);
 if(!s)return;
 s.end();sessions.delete(sid);
 if(app.focus===sid)app.focus=sessions.keys().next().value||'';
 clearNotice();publish();
}
function selfTest(){
 if(app.platform!=='windows'||app.lab?.state==='running')return;
 clearNotice();
 const run=labRun={};
 exerciseGraph(run,result=>{if(run===labRun){app.lab=result;publish();}});
}
function clearLab(){labRun?.cancel?.();labRun=null;app.lab=null;publish();}
function bridgeEvent(e){
 if(!e||typeof e.type!=='string')return;
 if(e.type==='init'&&Object.hasOwn(platforms,e.platform)){
  clearInterval(readyTimer);clearNotice();
  app.platform=e.platform;updateNetwork(e);
  if(e.platform==='android')for(const s of sessions.values())s.network();
  app.addresses=Array.isArray(e.addresses)?e.addresses.filter(a=>a&&['lan','loopback','public'].includes(a.kind)&&
    typeof a.ip==='string'&&/^[0-9a-fA-F:.]{2,45}$/.test(a.ip)&&typeof a.label==='string'):[];
  if(!globalThis.isSecureContext||!crypto.subtle)app.error='Нужен защищённый WebView. Обновите системные компоненты.';
  publish();return;
 }
 if(e.type==='network'){
  updateNetwork(e);
  for(const s of sessions.values())s.network();
  publish();return;
 }
 if(e.type==='scan'&&app.platform==='android'){
  clearNotice();
  app.scan=parseTicket(e.ticket)?e.ticket:'';
  if(!app.scan)app.notice='Сканирование отменено. Можно ввести код вручную.';
  publish();return;
 }
 if(e.type==='copied'||e.type==='saved'){
  clearNotice();
  app.notice=e.type==='saved'?(e.ok?'Отчёт сохранён.':'Отчёт не сохранён.'):(e.ok?'Код скопирован.':'Не удалось скопировать код.');
  publish();return;
 }
 if(idOk(e.sid))sessions.get(e.sid)?.event(e);
}
window.FrameMeshEvent=bridgeEvent;
window.FrameMesh=Object.freeze({
 observe(fn){observers.add(fn);fn({...app});return ()=>observers.delete(fn);},
 refresh:init,
 listen(ip,mobile=false,vpn=false){
  if(app.platform!=='windows')return;
  const a=app.addresses.find(row=>ip===row.ip);
  if(!a)return warn('Выберите доступный сетевой адаптер.');
  if(typeof mobile!=='boolean'||typeof vpn!=='boolean'||(mobile&&vpn))return warn('Выберите один режим проверки.');
  if(vpn){
   if(a.vpn!==true||a.kind==='loopback')return warn('Выберите адрес ПК, доступный телефону через VPN.');
  }else if(mobile){
   if(!a.mobile||a.kind!=='public')return warn('Для проверки 4G нужен доступный глобальный адрес ПК.');
  }else if(a.kind==='public'||a.lan===false)return warn('Выберите проверку 4G / 5G или VPN.');
  start('host',a.kind,{ip,mobile,vpn});
 },
 scan(){if(app.platform==='android')native({op:'scan'});},
 clearScan(){app.scan='';clearNotice();publish();},
 join(value){
  const ticket=String(value||'').trim(),kind=parseTicket(ticket);
  if(!kind)return warn('Вставьте полный код FrameRoom Mesh с экрана ПК.');
  if(ticket.startsWith('FRM3|')){
   if(app.platform!=='android')return warn('Откройте приглашение VPN на телефоне Android.');
   if(kind==='loopback')return warn('Код VPN должен содержать адрес сетевого интерфейса ПК.');
  }else if(ticket.startsWith('FRM2|')){
   if(app.platform!=='android')return warn('Используйте мобильное приглашение на телефоне Android.');
   if(kind!=='public')return warn('Для мобильного подключения нужен глобальный адрес ПК.');
  }else if(kind==='public')return warn('Создайте на ПК новое приглашение в режиме «4G / 5G» или «VPN».');
  if(kind==='loopback'&&app.platform==='android')return warn('Этот код только для двух окон Windows. На ПК выберите сетевой адаптер.');
  start('join',kind,{ticket});
 },
 copy(sid){
  const code=sessions.get(sid)?.view.ticket;
  if(code&&app.platform==='windows')native({op:'copy',text:code});
 },
 select(sid){if(sessions.has(sid)){app.focus=sid;clearNotice();publish();}},
 approve(sid){sessions.get(sid)?.approve();},
 close,send:(sid,text)=>sessions.get(sid)?.send(text)||false,
 testFile:sid=>sessions.get(sid)?.testFile(),
 save(){if(app.platform)native({op:'save',text:report()});},
 selfTest,clearLab
});
window.addEventListener('pagehide',()=>{
 labRun?.cancel?.();clearInterval(readyTimer);
 for(const s of sessions.values())s.end();
 sessions.clear();app.scan='';
});
let tries=0;
readyTimer=setInterval(()=>{
 if(++tries>=8){clearInterval(readyTimer);warn('Модуль связи не ответил. Перезапустите FrameRoom Mesh.');}
 else init();
},1500);
init();
