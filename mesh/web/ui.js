(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const api = window.FrameMesh;
  const networks = {
    wifi:['Wi-Fi','Wifi'], mobile:['Мобильная сеть','RadioTower'], ethernet:['Ethernet','Network'],
    offline:['Нет сети','Unplug'], vpn:['VPN','LockKeyhole'], other:['Другая сеть','Network']
  };
  const phases = {
    opening:'Создаём приглашение', ticket:'Ожидание', connecting:'Подключение',
    confirm:'Сверка кода', waiting:'Ожидание', negotiating:'Проверка маршрута',
    online:'Подключено', closed:'Связь закрыта'
  };
  const time = new Intl.DateTimeFormat('ru', {hour:'2-digit', minute:'2-digit'});
  const decimals = new Intl.NumberFormat('ru', {maximumFractionDigits:1});
  const theme = matchMedia('(prefers-color-scheme: dark)');
  const drafts = new Map();
  let data = {}, current = null, screen = '', selectedIP = '', addressesKey = '', showIP = false;
  let hostMode = 'lan', adapters = [];
  let manual = false, enter = false, adding = false, lastQR = '', lastMessages = '', lastPeer = '';

  function text(id, value) {
    if ($(id).textContent !== value) $(id).textContent = value;
  }
  function visible(id, flag) { $(id).hidden = !flag; }
  function element(tag, name, value) {
    const el = document.createElement(tag);
    if (name) el.className = name;
    if (value != null) el.textContent = value;
    return el;
  }
  function svg(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  }
  function icon(name) {
    const el = svg('svg', {class:'drawing', 'aria-hidden':true});
    el.append(svg('use', {href:'#i'+name}));
    return el;
  }
  function setTheme(dark) {
    document.documentElement.classList.toggle('dark', dark);
    $('theme').setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
  }
  setTheme(theme.matches);
  theme.onchange = () => setTheme(theme.matches);
  $('theme').onclick = () => {
    theme.onchange = null;
    setTheme(!document.documentElement.classList.contains('dark'));
  };

  function guide(id, title) {
    text('guideTitle', title);
    for (const name of ['instructions','trouble','definitions']) visible(name, name === id);
    $('guide').showModal();
    $('guide').scrollTop = 0;
  }
  $('help').onclick = () => guide('instructions', 'Как проверить связь');
  $('why').onclick = () => guide('trouble', 'Почему нет связи?');
  $('aboutMetrics').onclick = () => guide('definitions', 'Как читать измерения');
  $('dismiss').onclick = () => $('guide').close();

  function address() {
    return adapters.find(row => row.ip === selectedIP);
  }
  function adapterType(item) {
    return item.tunnel ? 'Туннель' : item.kind === 'public' ? 'Публичный' : 'Частный';
  }
  function vpnRank(item) {
    const group = item.tunnel ? 0 : item.kind === 'public' ? 1 : 2;
    return group * 2 + (item.ip.includes(':') ? 0 : 1);
  }
  function updateAdapters() {
    const key = JSON.stringify([hostMode,data.addresses]);
    if (key === addressesKey) return;
    addressesKey = key;
    const vpn = hostMode === 'vpn', mobile = hostMode === 'mobile';
    adapters = data.addresses.filter(a => vpn ? a.vpn === true : mobile ? a.mobile === true :
      a.lan !== false && a.kind !== 'public');
    if (vpn) adapters.sort((a,b) => vpnRank(a) - vpnRank(b));
    else if (mobile) adapters.sort((a,b) => Number(b.ip.includes(':')) - Number(a.ip.includes(':')));
    const items = adapters;
    showIP = false;
    const selected = address() || (hostMode === 'lan' && (items.find(a => a.kind === 'lan') ||
      items.find(a => a.kind === 'loopback'))) || items[0];
    selectedIP = selected?.ip || '';
    const labels = items.map((item,index) => {
      if (item.kind === 'loopback') return 'На этом ПК';
      const label = item.label.replaceAll(item.ip,'').trim() || 'Адаптер ' + (index+1);
      const family = item.ip.includes(':') ? 'IPv6' : 'IPv4';
      const type = vpn ? family + ' · ' + adapterType(item) + ' · ' + label : label + ' · ' + family;
      return type + (item.temporary ? ' · временный' : '');
    });
    const options = items.map((item, index) => {
      // Keep the address out of option text and values, even for duplicate adapter names.
      const label = labels[index], repeated = labels.indexOf(label) !== labels.lastIndexOf(label);
      const ordinal = repeated ? '№' + labels.slice(0,index+1).filter(s => s === label).length + ' · ' : '';
      const option = new Option(ordinal + label, String(index));
      option.dataset.kind = item.kind;
      return option;
    });
    $('adapter').replaceChildren(...(options.length ? options : [new Option('Нет адаптеров', '')]));
    $('adapter').selectedIndex = Math.max(0, items.indexOf(selected));
    $('adapter').disabled = !items.length;
  }
  function renderAdapter() {
    updateAdapters();
    const item = address(), vpn = hostMode === 'vpn', mobile = hostMode === 'mobile';
    for (const id of ['lan','mobile','vpn']) $(id+'Mode').setAttribute('aria-pressed', String(hostMode === id));
    visible('mobileWarning', mobile && item);
    visible('vpnWarning', vpn && item);
    $('listen').setAttribute('aria-describedby', item && (vpn || mobile) ? hostMode+'Warning' : 'adapterHint');
    const hint = {
      lan:'Выберите адаптер той сети, к которой подключено второе устройство.',
      loopback:'Для двух окон Windows на одном ПК. Скопируйте код и вставьте его во втором окне.',
      public:'Это публичный адрес. Прямое соединение возможно, только если сеть пропускает входящие подключения.'
    };
    visible('addressRow', item);
    text('address', !item ? '' : showIP ? item.ip : vpn ? adapterType(item)+' · IP скрыт' :
      item.kind === 'loopback' ? 'Локальный адрес' :
      item.kind === 'public' ? 'Публичный IP скрыт' : 'IP-адрес скрыт');
    $('reveal').setAttribute('aria-pressed', String(showIP));
    $('reveal').setAttribute('aria-label', showIP ? 'Скрыть IP-адрес' : 'Показать IP-адрес');
    visible('adapterHint', hostMode === 'lan' || !item);
    text('adapterHint', !item && vpn ?
      'Нет подходящего адреса ПК. Проверьте подключение к сети и обновите список адаптеров.' :
      !item && mobile ?
      'У ПК нет подходящего публичного адреса. Проверьте подключение к интернету и обновите список адаптеров.' :
      item ? hint[item.kind] : 'Подключитесь к сети и обновите список адаптеров.');
    $('adapterHint').classList.toggle('warning', !item);
    $('listen').disabled = !item;
    $('listen').replaceChildren(icon(item?.kind === 'loopback' ? 'Copy' : 'Qr'),
      vpn || mobile ? 'Открыть порт и создать QR' : item?.kind === 'loopback' ? 'Создать код' : 'Создать QR-код');
  }

  function ticketMode() {
    const ticket = (data.scan || $('ticket').value).trim();
    if (ticket.startsWith('FRM3|')) return 'vpn';
    if (ticket.startsWith('FRM2|')) return 'mobile';
    return 'lan';
  }
  function joinHint() {
    const mode = ticketMode();
    $('joinHint').classList.toggle('mobile-hint',mode !== 'lan');
    text('joinHint', mode === 'vpn' ?
      'VPN · TLS. Проверяем активный VPN на Android без переключения на 4G. Тест расходует трафик.' :
      mode === 'mobile' ? '4G / 5G · TLS. Тест расходует мобильный трафик. Подключайтесь только к своему ПК.' :
      data.scan ? 'Подключайтесь, только если сами создали приглашение на ПК.' :
      'Скопируйте код из другого окна FrameRoom Mesh и вставьте его сюда.');
  }
  function phoneInfo() {
    const vpn = data.mobileState === 'vpn' || data.network === 'vpn';
    const cell = !vpn && data.mobileState === 'ready';
    const mode = ticketMode();
    const family = [vpn ? data.vpnV6 : data.mobileV6, vpn ? data.vpnV4 : data.mobileV4];
    const routes = [family[0] && 'IPv6',family[1] && 'IPv4'].filter(Boolean).join(' · ');
    let label, hint;
    if (vpn) {
      label = 'Активен VPN';
      hint = mode === 'mobile' ? 'Для строгой проверки 4G / 5G нужна мобильная сеть без VPN и Wi-Fi.' :
        routes ? 'На ПК выберите «VPN». Доступность конкретного адреса покажет проверка.' :
        'Нет подходящего маршрута IPv4 или IPv6 через VPN.';
    } else if (cell) {
      label = routes ? 'Мобильная сеть' : 'Нет подходящего маршрута';
      hint = routes ? 'Проверьте, что на ПК выбран режим «4G / 5G».' :
        'Проверьте мобильный интернет. Маршрут IPv4 или IPv6 не найден.';
    } else {
      label = data.mobileState === 'offline' ? 'Нет сети' : data.network === 'wifi' ? 'Подключён Wi-Fi' : 'Другая сеть';
      hint = 'Для проверки 4G / 5G выключите Wi-Fi и включите мобильный интернет.';
    }
    if (!vpn && mode === 'vpn') hint = 'Для этого приглашения нужен активный VPN на телефоне.';
    $('phoneNet').classList.toggle('ready', !!routes && (vpn || cell) && mode !== (vpn ? 'mobile' : 'vpn'));
    $('phoneNetworkIcon').setAttribute('href',vpn ? '#iLockKeyhole' : cell ? '#iRadioTower' :
      '#i'+(networks[data.network] || networks.other)[1]);
    text('mobileLabel', label);
    text('mobileFamilies', vpn || cell ? routes : '');
    text('mobileHint', hint);
  }
  function setup() {
    const android = data.platform === 'android', join = android || enter;
    $('setup').classList.toggle('scan', android);
    $('route').classList.toggle('entering', android && !!(data.scan || manual));
    text('setupTitle', adding ? 'Добавить устройство' : 'Новое подключение');
    visible('tabs', !android && !adding);
    $('hostTab').setAttribute('aria-pressed', String(!join));
    $('joinTab').setAttribute('aria-pressed', String(join));
    visible('hosting', !join);
    visible('backToPeers', adding);
    visible('joining', join);
    visible('camera', android && !data.scan && !manual);
    visible('enterTicket', !android || data.scan || manual);
    visible('manualEntry', !data.scan);
    visible('accepted', data.scan);
    visible('backToScan', android);
    joinHint();
    if (android) phoneInfo();
    else renderAdapter();
  }

  function phaseStyle(phase) {
    return phase === 'online' ? 'ok' : phase === 'closed' ? 'bad' : 'busy';
  }
  function setPhase(label, style) {
    text('phase', label);
    $('phase').className = 'pill ' + style;
  }
  function intro(title, summary) {
    text('title', title);
    text('summary', summary);
  }
  function showSteps(p) {
    const confirmed = p.bound && (p.verified || p.route === 'tls');
    const done = [!!p.incoming,!!p.secure,!!confirmed];
    for (const [index, id] of ['tcpStep','tlsStep','boundStep'].entries()) {
      const step = $(id), active = done[index];
      if (step.dataset.done === String(active)) continue;
      step.dataset.done = String(active);
      const badge = step.firstElementChild;
      badge.replaceChildren(active ? icon('Check') : String(index+1));
      badge.setAttribute('aria-label',active ? 'Подтверждено' : 'Не подтверждено');
    }
    text('boundLabel', p.vpn ? 'VPN на Android' : 'Сеть телефона');
    text('stepsHint', confirmed ? (p.vpn ? 'После сверки Android подтвердил VPN на телефоне.' :
      'После сверки Android подтвердил мобильную сеть.') :
      p.phase === 'closed' ? 'Подключение телефона не подтверждено. Этапы можно сохранить в отчёте.' :
      p.incoming || p.secure ? 'Входящий запрос ещё не подтверждает связь с телефоном. Нужны сверка кодов и подтверждение ' +
        (p.vpn ? 'VPN на Android.' : 'мобильной сети.') :
      'Ждём входящего подключения. Текущие этапы можно сохранить в отчёте на ПК.');
  }
  function route() {
    const android = data.platform === 'android', p = screen === 'setup' ? null : current;
    const mode = android || enter ? ticketMode() : hostMode;
    const cell = p ? p.mobile : mode === 'mobile', vpn = p ? p.vpn : mode === 'vpn';
    const local = p ? p.kind === 'loopback' : !android && !enter && address()?.kind === 'loopback';
    const kind = p?.localNet || (!android && !enter && address()?.network) || data.network;
    const [net, mark] = vpn ? [p?.route === 'tls' ? 'VPN · TLS' : 'VPN на Android','LockKeyhole'] :
      cell ? [p?.route === 'tls' ? '4G/5G · TLS' : '4G / 5G','RadioTower'] :
      local ? ['На этом ПК','Monitor'] : networks[kind] || networks.other;
    if ($('network').textContent !== net) $('network').replaceChildren(icon(mark),element('span','',net));
    const windows = local || p?.remote === 'windows' && !android || enter && !android;
    $('rightDevice').setAttribute('href', windows ? '#desktop' : '#handset');
    text('leftLabel', android ? 'Windows' : 'Этот ПК');
    text('rightLabel', android ? 'Этот телефон' : p?.remote ? p.label : windows ? 'Другое окно' : 'Android');
    text('linkLabel', p?.route === 'webrtc' ? 'WebRTC' : p?.route === 'tls' ? 'TLS' : '');
    if ((p?.mobile || p?.vpn) && !android) showSteps(p);
    $('linkIcon').setAttribute('href', '#i' + (p?.phase === 'online' ? 'ShieldCheck' :
      p?.phase === 'closed' ? 'Unplug' : p?.phase === 'confirm' ? 'LockKeyhole' : 'ArrowRightLeft'));
    $('route').classList.toggle('connected', p?.phase === 'online');
    $('route').classList.toggle('tls', p?.phase === 'online' && p.route === 'tls');
    $('route').classList.toggle('checking', p?.phase === 'confirm' || p?.phase === 'waiting');
    $('route').classList.toggle('compact', !!p);
    if (p) {
      setPhase(phases[p.phase], phaseStyle(p.phase));
      if (p.phase === 'online' && vpn) {
        const result = p.stats.received ? 'Получен ответ через VPN на Android.' : 'Ждём ответа на первую пробу через VPN на Android.';
        intro('Проверка VPN', result + ' ' + p.family + ' · TLS/TCP.');
      }
      else if (p.phase === 'online' && cell) {
        const result = p.stats.received ? 'Получен ответ через мобильную сеть.' : 'Ждём ответа на первую пробу.';
        intro('Мобильный тест',result+' '+p.family+' · прямой TLS/TCP.');
      }
      else if (p.phase === 'online') intro('Прямое соединение', p.detail || '');
      else if (p.phase === 'closed') intro('Соединение закрыто', p.detail || 'Получите новое приглашение на ПК.');
      else if (p.phase === 'ticket' && vpn) intro('Отсканируйте QR-код', 'На Android оставьте VPN включённым. Отсканируйте приглашение в FrameRoom Mesh и сверьте код на обоих экранах.');
      else if (p.phase === 'ticket' && cell) intro('Отсканируйте QR-код', 'На Android отключите Wi-Fi и включите мобильный интернет. Отсканируйте приглашение в FrameRoom Mesh.');
      else if (p.phase === 'ticket') intro(local ? 'Откройте второе окно' : 'Подключите устройство',
        local ? 'Во втором окне нажмите «Ввести код» и вставьте приглашение. Этот код действует только на данном ПК.' :
        'В FrameRoom Mesh на Android выберите «Сканировать QR-код». Для другого окна Windows скопируйте код.');
      else if (p.phase === 'confirm' || p.phase === 'waiting') intro('Проверьте оба экрана',
        'Соединение откроется, когда оба устройства подтвердят совпадение кодов.');
      else intro('Проверка связи', 'Оставьте оба окна открытыми.');
      return;
    }
    setPhase(adding ? 'Новый узел' : 'Нет подключения', '');
    if (android && vpn) intro('Проверка VPN', 'Для подключения нужен доступный через VPN адрес ПК.');
    else if (android) intro(cell ? 'Мобильное подключение' : 'Подключиться к ПК',
      cell ? 'Прямой обмен с ПК по защищённому соединению TLS.' :
      'На ПК выберите режим LAN, «4G / 5G» или VPN и создайте QR-код.');
    else if (vpn && !enter) intro('Проверка VPN на Android',
      'В общей VPN-сети выберите адрес VPN-интерфейса ПК, если участники могут связаться друг с другом. Иначе нужен публичный адрес ПК с версией IP, доступной через VPN телефона.');
    else if (vpn) intro('Приглашение для Android','Откройте FrameRoom Mesh на телефоне с активным VPN.');
    else if (cell && !enter) intro('Проверка через 4G / 5G',
      'На Android выключите Wi-Fi и включите мобильный интернет. Выберите публичный адрес ПК. Для IPv6 нужна поддержка IPv6 на телефоне.');
    else if (cell) intro('Приглашение для Android', 'Откройте FrameRoom Mesh на телефоне и подключитесь через мобильную сеть.');
    else if (local) intro('Два окна на одном ПК', 'Проверьте прямое соединение без телефона. Для подключения Android выберите сетевой адаптер Wi-Fi или Ethernet.');
    else if (enter) intro('Вход по коду', 'Получите одноразовое приглашение в другом окне Windows. Устройства должны быть в одной сети.');
    else intro('Проверка связи', 'Подключите ПК и телефон к одной локальной сети. Интернет и аккаунт не нужны.');
  }

  function drawCode(ticket) {
    const qr = $('qr');
    if (lastQR === ticket) return;
    qr.width = qr.height = 0;
    lastQR = ticket;
    if (!ticket) return;
    try {
      const code = qrcode(0,'M');
      code.addData(ticket);
      code.make();
      const count = code.getModuleCount(), scale = 5;
      qr.width = qr.height = (count + 8) * scale;
      const ctx = qr.getContext('2d', {alpha:false});
      ctx.fillStyle = '#fff';
      ctx.fillRect(0,0,qr.width,qr.height);
      ctx.fillStyle = '#111126';
      for (let y=0; y<count; y++) for (let x=0; x<count; x++) {
        if (code.isDark(y,x)) ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
      }
    } catch { qr.width = qr.height = 0; }
  }

  function countdown() {
    const expires = current?.expires;
    visible('expiry', !!expires);
    if (!expires) return;
    const remaining = Math.max(0,Math.ceil((expires - Date.now())/1000));
    text('expiry', Math.floor(remaining/60) + ':' + String(remaining%60).padStart(2,'0'));
    $('copy').disabled = !remaining;
    $('approve').disabled = !remaining;
  }
  function pairing() {
    const p = current, offer = p.phase === 'ticket', local = p.kind === 'loopback';
    const verify = p.phase === 'confirm' || p.phase === 'waiting';
    text('pairTitle', offer ? 'Приглашение' : verify ? 'Сверьте код' : phases[p.phase]);
    visible('offer', offer);
    visible('verify', verify);
    visible('pending', !offer && !verify);
    visible('approve', p.phase === 'confirm');
    drawCode(offer && !local ? p.ticket : '');
    visible('qr', offer && $('qr').width > 0);
    text('ticketHint', p.vpn ? 'QR-код содержит адрес ПК и секрет. Показывайте его только своему телефону.' :
      p.mobile ? 'QR-код содержит публичный адрес ПК. Не передавайте его другим людям.' : local ? 'Код подходит только для другого окна на этом ПК.' :
      $('qr').width ? 'Одноразовый код содержит адрес ПК. Не передавайте его посторонним.' :
      'QR-код недоступен. Скопируйте код и вставьте его на другом устройстве.');
    const code = verify && /^\d{6}$/.test(p.code) ? p.code : '';
    if ($('digits').textContent !== code) $('digits').replaceChildren(element('span','',code.slice(0,3)),element('span','',code.slice(3)));
    text('verifyHint', p.phase === 'waiting' ? 'Вы подтвердили код. Ждём подтверждения на втором устройстве.' :
      'Подтвердите совпадение на обоих экранах. Если цифры отличаются, отмените подключение.');
    text('pendingText', p.phase === 'negotiating' ? 'Выбираем маршрут между устройствами.' :
      p.phase === 'opening' ? 'Открываем доступ для одного устройства.' : 'Ждём ответа второго устройства.');
    countdown();
  }

  function drawGraph() {
    const points = [[70,33],[220,23],[370,33],[370,121],[220,131],[70,121]];
    const edges = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[0,3],[1,4],[2,5]];
    const graph = $('labVisual');
    for (const [a,b] of edges) {
      const [x1,y1] = points[a], [x2,y2] = points[b];
      graph.querySelector('.lab-edges').append(svg('line',{x1,y1,x2,y2}));
    }
    points.forEach(([cx,cy],i) => {
      const n = svg('text',{x:cx,y:cy+6});
      n.textContent = i+1;
      graph.querySelector('.lab-nodes').append(svg('circle',{cx,cy,r:20}), n);
    });
  }
  function renderLab() {
    const lab = data.lab, running = lab.state === 'running', success = lab.state === 'ok';
    $('route').classList.remove('connected','compact','checking','tls');
    $('network').replaceChildren(icon('Nodes'),element('span','','На этом ПК'));
    setPhase(running ? 'Проверяем' : success ? 'Готово' : 'Есть ошибка', running ? 'busy' : success ? 'ok' : 'bad');
    intro('Шесть виртуальных узлов', lab.detail || 'Проверяем прямые соединения WebRTC.');
    text('labLinks', lab.connected + ' из 9');
    text('labChecks', lab.passed + ' из 15');
    $('clearLab').replaceChildren(icon(running ? 'CircleStop' : 'ArrowLeft'), running ? 'Остановить тест' : 'Назад к подключению');
  }

  function nodeRow(platform, name, label, status, sid) {
    const row = element(sid ? 'button' : 'div','peer');
    if (sid) {
      row.dataset.sid = sid;
      row.setAttribute('aria-pressed', String(sid === current?.sid));
    }
    const info = element('span','',name);
    info.append(element('small','',label));
    row.append(icon(platform === 'android' ? 'Smartphone' : 'Monitor'),info,element('i','indicator '+status));
    return row;
  }
  let nodesKey = '';
  function renderNodes() {
    const open = data.peers.filter(p => p.phase !== 'closed');
    const key = JSON.stringify([data.network, current?.sid, data.peers.map(p => [p.sid,p.phase,p.label,p.network,p.route])]);
    if (key === nodesKey) return;
    nodesKey = key;
    text('count', (open.length+1) + ' из 6');
    const local = data.platform === 'windows' ? 'Этот ПК' : 'Этот телефон';
    $('self').replaceChildren(nodeRow(data.platform,local,networks[current?.localNet || data.network]?.[0] || 'Устройство','ok'));
    $('peers').replaceChildren(...data.peers.map(p => {
      const label = p.phase === 'online' && p.vpn ? 'VPN на Android · TLS' :
        p.phase === 'online' && p.mobile ? 'Мобильная сеть · TLS' :
        p.phase === 'online' ? (p.kind === 'loopback' ? 'На этом ПК' : networks[p.network]?.[0] || 'Сеть') +
        ' · ' + (p.route === 'tls' ? 'TLS' : 'WebRTC') : phases[p.phase];
      return nodeRow(p.remote,p.label || 'Устройство',label,phaseStyle(p.phase),p.sid);
    }));
    visible('add', data.platform === 'windows' && open.length < 5 && open.every(p => p.role === 'host' && p.phase === 'online'));
    visible('disconnect', screen === 'online' || screen === 'closed');
    $('disconnect').replaceChildren(icon(current?.phase === 'closed' ? 'X' : 'Unplug'),
      current?.phase === 'closed' ? 'Убрать из списка' : 'Отключить устройство');
  }

  function bytes(n) {
    return n < 1024 ? n + ' Б' : n < 1048576 ? decimals.format(n/1024) + ' КиБ' : decimals.format(n/1048576) + ' МиБ';
  }
  function timing(id, n) {
    if (n == null) text(id,'—');
    else $(id).replaceChildren(decimals.format(n),element('small','','мс'));
  }
  function measure() {
    const s = current.stats;
    timing('rtt', s.rtt);
    timing('jitter', s.jitter);
    text('missed', String(s.missed));
    text('rx', bytes(s.rx));
    text('tx', bytes(s.tx));
    text('probes', 'Проб — ' + s.sent + ' · Ответов — ' + s.received +
      (screen === 'online' ? ' · Интервал 1 с' : ''));
    const file = current.file, busy = file.state === 'running';
    $('fileTest').disabled = busy;
    visible('progress', busy);
    $('progress').value = file.progress || 0;
    text('fileStatus', busy ? 'Отправлено ' + file.progress + ' %' :
      file.state === 'ok' ? 'Контрольные суммы совпали за ' + file.ms + ' мс.' :
      file.state === 'error' ? 'Нет подтверждения. Проверьте соединение.' : 'Сравним контрольные суммы на обоих устройствах.');
  }
  function messages() {
    const key = JSON.stringify(current.messages);
    if (key === lastMessages) return;
    lastMessages = key;
    const box = $('messages');
    box.replaceChildren(...current.messages.map(m => {
      const msg = element('div',m.mine ? 'message mine' : 'message',m.text);
      msg.append(element('time','',time.format(new Date(m.at))));
      return msg;
    }));
    box.scrollTop = box.scrollHeight;
  }

  function render(next) {
    data = next;
    const lab = !!data.lab;
    const pending = data.peers.find(p => p.phase !== 'online' && p.phase !== 'closed');
    current = pending || data.peers.find(p => p.sid === data.focus) || data.peers[0];
    if (pending || !current) adding = false;
    screen = lab ? 'lab' : !current || adding ? 'setup' : pending ? 'pairing' : current.phase;
    const online = screen === 'online', closed = screen === 'closed';
    document.body.classList.toggle('measuring', online);
    document.body.classList.toggle('closed', closed);
    visible('feedback', data.error || data.notice);
    $('feedback').classList.toggle('warning', !!data.error);
    text('feedback', data.error || data.notice || '');
    visible('visual', !lab);
    visible('labVisual', lab);
    visible('labStats', lab);
    visible('labPanel', lab);
    visible('setup', screen === 'setup' && data.platform);
    visible('pairing', screen === 'pairing');
    visible('metrics', online || closed && current.stats?.sent > 0);
    visible('transfer', online);
    visible('chat', online);
    visible('devices', online || closed);
    const directTest = data.platform === 'windows' && (current?.mobile || current?.vpn);
    const offerReport = screen === 'pairing' && directTest;
    visible('results', online || closed || offerReport || lab && data.lab.state !== 'running');
    visible('local', !lab && data.platform === 'windows' && !current);
    visible('phoneNet', data.platform === 'android' && screen === 'setup');
    visible('mobileSteps', directTest && !lab && screen !== 'setup');
    visible('why', !lab);
    for (const sid of drafts.keys()) {
      if (!data.peers.some(p => p.sid === sid && p.phase === 'online')) drafts.delete(sid);
    }
    if (!online || lastPeer !== current.sid) {
      $('text').value = online ? drafts.get(current.sid) || '' : '';
      $('send').disabled = !$('text').value.trim();
      $('messages').replaceChildren();
      lastMessages = '';
      lastPeer = online ? current.sid : '';
    }
    if (screen !== 'pairing') { drawCode(''); $('digits').replaceChildren(); }
    if (screen !== 'setup') {
      $('route').classList.remove('entering');
      manual = enter = showIP = false;
      $('ticket').value = '';
      text('address','');
    }
    if (lab) { renderLab(); return; }
    if (screen === 'setup' && data.platform) setup();
    route();
    if (screen === 'pairing') pairing();
    if (online || closed) renderNodes();
    if (!$('metrics').hidden) measure();
    if (online) messages();
  }

  function mode(target) {
    if (target !== hostMode) selectedIP = '';
    hostMode = target;
    showIP = false;
    renderAdapter();
    route();
  }
  $('lanMode').onclick = () => mode('lan');
  $('mobileMode').onclick = () => mode('mobile');
  $('vpnMode').onclick = () => mode('vpn');
  $('ticket').oninput = () => { joinHint(); if (data.platform === 'android') phoneInfo(); route(); };
  $('refresh').onclick = () => { showIP = false; renderAdapter(); api.refresh(); };
  $('adapter').onchange = () => {
    selectedIP = adapters[$('adapter').selectedIndex]?.ip || '';
    showIP = false;
    renderAdapter();
    route();
  };
  $('reveal').onclick = () => { showIP = !showIP; renderAdapter(); };
  $('hostTab').onclick = () => { enter = false; $('ticket').value = ''; render(data); };
  $('joinTab').onclick = () => { showIP = false; enter = true; render(data); $('ticket').focus(); };
  $('listen').onclick = () => {
    if (address()) api.listen(selectedIP, hostMode === 'mobile', hostMode === 'vpn');
  };
  $('manual').onclick = () => { manual = true; setup(); $('ticket').focus(); };
  $('scan').onclick = () => api.scan();
  $('backToScan').onclick = () => { manual = false; $('ticket').value = ''; api.clearScan(); };
  $('join').onclick = () => api.join(data.scan || $('ticket').value.trim());
  $('copy').onclick = () => api.copy(current.sid);
  $('approve').onclick = () => api.approve(current.sid);
  $('cancel').onclick = $('disconnect').onclick = () => api.close(current.sid);
  $('peers').onclick = e => {
    const row = e.target.closest('button[data-sid]');
    if (row) api.select(row.dataset.sid);
  };
  $('add').onclick = () => { adding = true; render(data); window.scrollTo(0,0); };
  $('backToPeers').onclick = () => { adding = false; render(data); };
  $('text').oninput = () => {
    if (screen !== 'online') return;
    drafts.set(current.sid,$('text').value);
    $('send').disabled = !$('text').value.trim();
  };
  $('send').onclick = () => {
    const value = $('text').value.trim();
    if (screen === 'online' && value && api.send(current.sid,value)) {
      drafts.delete(current.sid);
      $('text').value = '';
      $('send').disabled = true;
    }
  };
  $('text').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('send').click(); };
  $('fileTest').onclick = () => api.testFile(current.sid);
  $('report').onclick = () => api.save();
  $('selfTest').onclick = () => api.selfTest();
  $('clearLab').onclick = () => api.clearLab();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && showIP) { showIP = false; renderAdapter(); }
  });
  drawGraph();
  if (api) {
    api.observe(render);
    setInterval(() => { if (screen === 'pairing') countdown(); },1000);
  } else {
    setPhase('Нет модуля связи','bad');
    intro('Откройте FrameRoom Mesh', 'Для проверки связи запустите приложение на Windows или Android.');
  }
})();
