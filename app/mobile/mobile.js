(() => {
  'use strict';
  const integrated=window.frameRoomFriends===true;
  const meshProfiles=!integrated&&(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true);
  const $ = id => document.getElementById(id);
  const api = window.FrameMobile;
  const native = /\bFrameRoomCompanion\/1\b/.test(navigator.userAgent);
  const profiles = native && window.MeshAndroid && window.FrameLocalProfile;
  const accountKey = 'fr-mobile-account';
  let pane = profiles ? 'loading' : 'pc', local = null, face = 0, editorOrigin = '';
  let editing = false, loadingProfile = false, addingFriend = false, readVersion = 0;
  let room = {friends:[],messages:[],phase:'offline',call:'idle'}, switchAction = null, callTimer = 0;
  if (profiles) $('login').hidden = true;
  const defaultName = /Android/i.test(navigator.userAgent) ? 'Android'
    : /iPhone/i.test(navigator.userAgent) ? 'iPhone' : 'Телефон';
  const labels = {online:'В сети', away:'Отошёл', dnd:'Не беспокоить', invisible:'Невидимый', offline:'Не в сети'};
  const receipts = {
    pending:['Clock3','Отправляется'], sent:['Check','Отправлено'], delivered:['CheckCheck','Доставлено'],
    read:['CheckCheck','Прочитано'], failed:['Alert','Не отправлено']
  };
  const clock = new Intl.DateTimeFormat('ru', {hour:'2-digit', minute:'2-digit'});
  const calendar = new Intl.DateTimeFormat('ru', {day:'numeric', month:'short'});
  const drafts = new Map(), sending = new Set(), seen = new Map();
  let state = {}, linked = false, session = 0, peer = '', scanned = '';
  let messageKey = '', readFrame = 0, stickToBottom = true, messageHeight = 0;
  const incoming = [];

  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function icon(name, label) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#i' + name);
    svg.append(use);
    if (label) {
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', label);
    } else svg.setAttribute('aria-hidden', 'true');
    return svg;
  }

  function notice(id, text) {
    $(id).textContent = text || '';
    $(id).hidden = !text;
  }

  function userName(user, fallback = 'Друг') {
    return String(user?.name || '').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim() || fallback;
  }

  function dateAt(at) {
    const date = new Date(Number(at));
    return at && Number.isFinite(date.getTime()) ? date : null;
  }

  function dateText(date, short = false) {
    if (date.toDateString() === new Date().toDateString()) return short ? clock.format(date) : 'Сегодня';
    return date.getFullYear() === new Date().getFullYear() ? calendar.format(date) : date.toLocaleDateString('ru');
  }

  function presence(user) {
    return Object.hasOwn(labels, user?.presence) ? user.presence : 'offline';
  }

  function avatar(user) {
    const box = node('span', 'avatar');
    const img = node('img');
    const face = user?.face, data = user?.avatar;
    const index = Number.isInteger(face) && face >= 0 && face <= 15 ? face : 0;
    const fallback = window.FrameRoomFaces?.[index] || 'assets/face-' + index + '.webp';
    img.alt = '';
    if (typeof data === 'string' && data.length < 524288 && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      img.addEventListener('error', () => { img.src = fallback; }, {once:true});
      img.src = data;
    } else img.src = fallback;
    const dot = node('i', 'dot ' + presence(user));
    dot.setAttribute('aria-label', labels[presence(user)]);
    box.append(img, dot);
    return box;
  }

  // Local contacts and the linked desktop have separate views and lifetimes.
  function rememberAccount(value) {
    try { localStorage.setItem(accountKey,value); } catch {}
  }
  function profileCode() {
    return String(local.id).toUpperCase().match(/.{8}/g)?.join('-') || '';
  }
  function localPicture(user) {
    const photo = avatar({face:user.face});
    photo.querySelector('.dot').remove();
    return photo;
  }
  function switchLabels() {
    $('switchPC').querySelector('span').textContent = linked ? 'Перейти в профиль с ПК' : 'Войти в профиль с ПК';
    $('switchLocal').querySelector('span').textContent = local ? 'Перейти в профиль телефона' : 'Создать профиль на телефоне';
  }
  function navigate(next) {
    if(window.frameRoomLinkedPanel&&next!=='pc')next='pc';
    if (!profiles || meshProfiles && next === 'pc') return;
    const previous = pane;
    pane = next;
    readVersion++;
    if (previous === 'local' && next === 'pc') profiles.disconnect();
    switchAction = null;
    for (const id of ['settings','confirmation','localSettings','switchConnection','incomingCall']) $(id).close();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    reset();
    $('profileName').value = $('profileCode').value = $('localSearch').value = '';
    $('localSearchBox').hidden = true;
    $('localFind').setAttribute('aria-expanded','false');
    for (const id of ['contacts','localAvatar','localName','localCode','facePreview']) $(id).replaceChildren();
    for (const id of ['localNotice','copyResult','editorError']) notice(id,'');
    $('accountChoice').hidden = next !== 'choice';
    $('profileEditor').hidden = next !== 'editor';
    $('localHome').hidden = next !== 'local';
    $('accountChoice').scrollTop = $('profileEditor').scrollTop = $('login').scrollTop = 0;
    if (next === 'pc' || next === 'local') {
      if (next === 'local' || linked) rememberAccount(next);
      api?.suspendLinked?.(next === 'local');
    }
    if (next === 'local') {
      if(integrated)profiles.startFriends();
      renderLocal();
      openChat('');
    }
    render(state);
  }

  async function startAccounts() {
    if (loadingProfile) return;
    loadingProfile = true;
    const version = ++readVersion;
    $('retryLocal').disabled = true;
    try {
      const saved = await profiles.read();
      if (version !== readVersion) return;
      local = saved;
      let preference = '';
      try { preference = localStorage.getItem(accountKey); } catch {}
      $('createProfile').disabled = false;
      $('retryLocal').hidden = true;
      notice('accountError','');
      if (meshProfiles) navigate(local ? 'local' : 'choice');
      else if (local && preference !== 'pc') navigate('local');
      else if (linked || local && preference === 'pc') navigate('pc');
      else navigate('choice');
    } catch {
      if (version !== readVersion) return;
      $('createProfile').disabled = true;
      $('retryLocal').hidden = false;
      notice('accountError','Не удалось открыть профиль телефона. Проверьте хранилище и повторите попытку.');
      navigate(linked ? 'pc' : 'choice');
    } finally {
      $('retryLocal').disabled = loadingProfile = false;
    }
  }

  function selectFace(value) {
    face = value;
    $('facePreview').replaceChildren(localPicture({face}));
    for (const button of $('avatars').children) {
      button.setAttribute('aria-pressed',String(Number(button.dataset.face) === face));
    }
  }
  function editProfile() {
    if (editing) return;
    editorOrigin = pane;
    navigate('editor');
    $('editorTitle').textContent = local ? 'Изменить профиль' : 'Новый профиль';
    $('saveProfile').textContent = local ? 'Сохранить' : 'Создать профиль';
    $('profileName').value = local?.name || '';
    if (!$('avatars').childElementCount) {
      for (let i=0; i<16; i++) {
        const button = node('button');
        button.dataset.face = i;
        button.setAttribute('aria-label','Аватар '+(i+1));
        button.append(localPicture({face:i}));
        button.onclick = () => selectFace(i);
        $('avatars').append(button);
      }
    }
    selectFace(local?.face ?? 0);
  }
  async function saveLocalProfile() {
    if (editing || pane !== 'editor') return;
    const name = $('profileName').value.trim();
    if (!name || name.length>24) {
      notice('editorError','Введите имя длиной от 1 до 24 символов.');
      $('profileName').focus();
      return;
    }
    editing = $('saveProfile').disabled = $('editorBack').disabled = true;
    $('avatars').inert = true;
    $('profileName').readOnly = true;
    try {
      local = await (local ? profiles.edit(name,face) : profiles.create(name,face));
      navigate('local');
    } catch {
      notice('editorError','Не удалось сохранить профиль. Проверьте имя и свободное место на телефоне.');
    } finally {
      editing = $('saveProfile').disabled = $('editorBack').disabled = false;
      $('avatars').inert = false;
      $('profileName').readOnly = false;
    }
  }

  function localFriend(id) {
    const friend = (room.friends || []).find(f => f.id === id);
    if (!friend) return null;
    return friend.presence === 'invisible' ? {...friend,presence:'offline'} : friend;
  }

  function connectedFriend() {
    return pane === 'local' && peer && room.activeId === peer;
  }

  function renderRequests(){
    const rows=document.createDocumentFragment();
    for(const r of room.requests||[]){
      const incoming=r.state==='incoming',row=node('div','request-row'),person=node('span','person');
      person.append(node('strong','',r.name),node('small','',incoming?'Заявка в друзья':'Заявка отправлена'));
      row.append(person);
      function option(label,accept){
        const b=node('button',accept?'approve':'decline',label);
        b.onclick=async()=>{
          b.disabled=true;
          try{await profiles.decideFriend(r.id,accept);}
          catch{notice('localNotice','Не удалось сохранить решение.');b.disabled=false;}
        };
        row.append(b);
      }
      if(incoming)option('Принять',true);
      option(incoming?'Отклонить':'Отменить',false);rows.append(row);
    }
    $('friendRequests').hidden=!rows.childElementCount;
    $('friendRequests').replaceChildren(rows);
  }
  function renderPaths(){
    const v=profiles.transportSettings();
    $('pathMode').value=v.mode;
    $('pathMode').disabled=v.locked||v.busy;
    $('pathHint').textContent=v.locked?'Включено скрытие IP. Доступен только TURN.':v.busy?'Сменить режим можно после разговора.':
      'Для смены режима приложение переподключится. Поиск друзей идёт через VDO.Ninja.';
    $('pathResults').replaceChildren(...(v.rows.length?v.rows.map(r=>node('p','',r.name+' · '+r.route+(r.test?' · '+r.test:r.rtt?' · '+r.rtt+' мс':''))):
      [node('p','','Нет активных соединений')]));
  }
  function renderContacts() {
    const query = $('localSearch').value.trim().toLocaleLowerCase('ru');
    const contacts = (room.friends || []).filter(c => c.id && userName(c).toLocaleLowerCase('ru').includes(query));
    const rows = document.createDocumentFragment();
    for (const contact of contacts) {
      const button = node('button','friend');
      button.dataset.contact = contact.id;
      const person = node('span','person');
      const friend = contact.presence === 'invisible' ? {...contact,presence:'offline'} : contact;
      const reconnect = room.activeId === contact.id && room.phase === 'reconnecting';
      const preview = reconnect ? 'Восстанавливаем связь…' : contact.last || labels[presence(friend)];
      person.append(node('strong','',userName(friend)),node('span','',preview));
      const meta = node('span','meta'), date = dateAt(contact.at);
      if (date) meta.append(node('time','',dateText(date,true)));
      if (contact.unread > 0) meta.append(node('span','badge',contact.unread > 99 ? '99+' : Number(contact.unread)));
      button.append(avatar(friend),person,meta);
      rows.append(button);
    }
    if(integrated)renderRequests();
    $('contacts').replaceChildren(rows);
    $('contacts').hidden = !contacts.length;
    $('localEmpty').hidden = !!contacts.length;
    $('localEmptyTitle').textContent = query ? 'Никого не нашли' : 'Здесь будут ваши чаты';
    $('localEmptyText').textContent = query ? 'Проверьте имя друга.' : integrated ? 'Добавьте друга по коду профиля, как в FrameRoom на ПК.' : 'Создайте приглашение или примите его от друга.';
    $('localFind').hidden = !room.friends?.length && !query;
  }

  function renderLocal() {
    $('localAvatar').replaceChildren(localPicture(local));
    $('localName').textContent = userName(local);
    $('localCode').textContent = $('profileCode').value = profileCode();
    renderRoom();
  }
  function localSearch(visible) {
    $('localSearchBox').hidden = !visible;
    $('localFind').setAttribute('aria-expanded',String(visible));
    $('localSearch').value = '';
    if (visible) $('localSearch').focus();
    renderContacts();
  }

  function confirmDisconnect(action) {
    const id = room.activeId;
    switchAction = () => {
      if (id === room.activeId || !room.activeId) action();
    };
    $('localSettings').close();
    $('switchText').textContent = 'Подключение с «' + userName(localFriend(id)) + '» закроется. ' +
      (room.call !== 'idle' ? 'Звонок завершится. ' : '') + 'Переписка сохранится.';
    $('switchConnection').showModal();
  }

  async function connect(id = '') {
    if (addingFriend || pane !== 'local' || !local) return;
    if (room.activeId && room.activeId !== id) {
      confirmDisconnect(() => { profiles.disconnect(!!id); connect(id); });
      return;
    }
    const version = readVersion;
    addingFriend = $('openConversation').disabled = $('restore').disabled = true;
    const target = peer ? 'homeError' : 'localNotice';
    notice(target,'');
    try {
      if (id) await profiles.connect(id);
      else await profiles.connect();
    } catch {
      if (version === readVersion) notice(target,'Не удалось открыть приглашение. Попробуйте ещё раз.');
    } finally {
      addingFriend = $('openConversation').disabled = $('restore').disabled = false;
      checkRead();
    }
  }

  function callInfo() {
    if (room.call === 'outgoing') return 'Вызов…';
    if (room.call === 'starting') return 'Соединяем…';
    if (room.call !== 'active') return '';
    const seconds = Math.max(0,Math.floor((Date.now() - (room.callSince || Date.now()))/1000));
    const clock = Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
    return clock + (room.muted ? ' · Микрофон выключен' : room.remoteMuted ? ' · Без звука у друга' : '');
  }

  function renderCall() {
    const ring = $('incomingCall'), friend = localFriend(room.activeId);
    const incomingCall = room.call === 'incoming', active = room.call === 'active';
    const bar = $('voiceBar'), visible = active || room.call === 'outgoing' || room.call === 'starting';
    if (incomingCall && !ring.open) {
      $('callerName').textContent = userName(friend);
      $('callerAvatar').replaceChildren(localPicture(friend || {}));
      ring.showModal();
    } else if (!incomingCall && ring.open) ring.close();
    if (active && !callTimer) {
      callTimer = setInterval(() => { $('callInfo').textContent = callInfo(); },1000);
    } else if (!active && callTimer) {
      clearInterval(callTimer);
      callTimer = 0;
    }
    bar.hidden = !visible;
    if (!visible) return;
    const before = peer ? $('restoreBar') : $('openConversation');
    if (bar.nextElementSibling !== before) before.before(bar);
    $('callName').textContent = userName(friend);
    $('callInfo').textContent = callInfo();
    $('returnCall').setAttribute('aria-label','Вернуться к звонку с ' + userName(friend));
    $('mute').hidden = !active;
    $('mute').setAttribute('aria-pressed',String(!!room.muted));
    $('mute').setAttribute('aria-label',room.muted ? 'Включить микрофон' : 'Выключить микрофон');
    $('hangup').setAttribute('aria-label',room.call === 'outgoing' ? 'Отменить вызов' : 'Завершить звонок');
  }

  function renderUpdate() {
    if (window.frameRoomHybrid && profiles) {
      $('hideAddress').hidden = false;
      $('relayOnly').checked = profiles.relayOnly();
      $('relayOnly').disabled = room.call !== 'idle';
      $('relayOnly').onchange = () => profiles.setRelayOnly($('relayOnly').checked);
    }
    if(integrated&&profiles)renderPaths();
    if (!meshProfiles || !profiles) return;
    const text = {
      checking:'Проверяем версию на ПК…',
      receiving:'Получаем обновление · ' + room.apkProgress + '%',
      verifying:'Проверяем подпись и версию. Дождитесь окна установки.',
      current:'У вас последняя версия с этого ПК.',
      missing:'На ПК пока нет файла обновления.',
      unavailable:'Не удалось получить или установить обновление. Повторите попытку.',
      permission:'Android не разрешил установку. Профиль сохранён.',
      blocked:'Android заблокировал установку. Не отключайте защиту. Этот файл больше не будет предложен.',
      stopped:'Android не завершил установку. При предупреждении об угрозе не повторяйте установку.',
      storage:'На устройстве недостаточно места для обновления.',
      cancelled:'Обновление отменено.',
      invalid:'Не удалось проверить обновление. Установка остановлена.',
      installed:'Обновление установлено.',
      busy:'Обновление пока недоступно. Повторите через несколько секунд.',
      timeout:'ПК не ответил вовремя. Повторите попытку.'
    };
    const reason = room.call !== 'idle' ? 'Завершите звонок, чтобы обновить приложение.' :
      room.phase !== 'online' ? 'Подключитесь к своему ПК через FrameRoom.' :
      !room.apkSupported ? 'Для обновления подключитесь к ПК по отдельному приглашению TLS.' : '';
    const pending = ['checking','receiving','verifying'].includes(room.apkStatus);
    const source = room.friends.find(f => f.id === room.activeId);
    $('checkUpdate').disabled = !!reason || pending;
    $('apkDetails').textContent = reason || text[room.apkStatus] ||
      'Проверим версию на подключённом ПК' + (source ? ' · ' + userName(source) : '') + '.';
    $('apkMeter').hidden = room.apkStatus !== 'receiving';
    $('apkMeter').value = room.apkProgress || 0;
  }
  function renderRoom() {
    renderUpdate();
    const uid = room.peer || '';
    $('login').hidden = true;
    $('home').hidden = !uid;
    $('localHome').hidden = !!uid;
    $('offline').hidden = true;
    notice(uid ? 'homeError' : 'localNotice',room.error || room.notice);
    displayThread(uid);
    renderCall();
  }

  async function copyCode() {
    if (!local || pane !== 'local') return;
    try {
      await navigator.clipboard.writeText(profileCode());
      if (pane === 'local') notice($('localSettings').open ? 'copyResult' : 'localNotice','Код профиля скопирован.');
    } catch {
      if (pane !== 'local') return;
      if (!$('localSettings').open) $('localSettings').showModal();
      $('profileCode').select();
      notice('copyResult','Код выделен. Выберите «Копировать» в меню телефона.');
    }
  }
  if (profiles) {
    if (meshProfiles) {
      $('loginPC').hidden = $('switchPC').hidden = true;
      $('apkUpdate').hidden = false;
      $('apkVersion').textContent = window.frameRoomApkVersion || '';
      $('checkUpdate').onclick = () => {
        if (!profiles.checkUpdate()) renderUpdate();
      };
      $('accountChoice').querySelector('.intro p').textContent = 'Создайте профиль на телефоне для общения с друзьями.';
    }
    $('setupTitle').textContent = 'Войти в профиль с ПК';
    $('switchLocal').hidden = false;
    $('createProfile').onclick = editProfile;
    $('retryLocal').onclick = startAccounts;
    $('loginPC').onclick = () => navigate('pc');
    $('switchPC').onclick = () => {
      if (room.call !== 'idle') confirmDisconnect(() => navigate('pc'));
      else navigate('pc');
    };
    const returnToPhone=()=>window.MeshAndroid.postMessage(JSON.stringify({op:'switchAccount',linked:false}));
    $('accountBack').onclick = window.frameRoomLinkedPanel?returnToPhone:()=>navigate(local ? 'local' : 'choice');
    $('editorBack').onclick = () => { if (!editing) navigate(editorOrigin); };
    $('saveProfile').onclick = saveLocalProfile;
    $('profileName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) saveLocalProfile(); };
    $('localFind').onclick = () => localSearch($('localSearchBox').hidden);
    $('localClear').onclick = () => localSearch(false);
    $('localSearch').oninput = renderContacts;
    $('openConversation').onclick = () => connect();
    if(integrated){
      $('scan').hidden=true;
      $('scan').disabled=true;
      $('manual').textContent='Ввести код привязки';
      $('revoked').textContent='Доступ отозван. Для входа создайте новый код на ПК.';
      $('openConversation').querySelector('small').textContent='По коду профиля';
      $('copyResult').nextElementSibling.textContent='Поделитесь своим кодом с другом или отправьте ему заявку.';
      $('openConversation').onclick=()=>{
        notice('friendError','');$('friendCode').value='';
        $('newFriend').showModal();$('friendCode').focus();
      };
      $('sendRequest').onclick=async()=>{
        $('sendRequest').disabled=true;
        try{await profiles.requestFriend($('friendCode').value);$('newFriend').close();}
        catch(e){notice('friendError',e.message);}
        finally{$('sendRequest').disabled=false;}
      };
      $('friendCode').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('sendRequest').click();};
      $('developer').hidden=false;
      for(const [key,label] of Object.entries(FrameFriendPaths.modes))$('pathMode').add(new Option(label,key));
      $('pingFriends').onclick=()=>{profiles.testLink();renderPaths();};
      $('pathMode').onchange=()=>{
        if(!profiles.transportMode($('pathMode').value))notice('copyResult','Не удалось переключить соединение.');
        renderPaths();
      };
      setInterval(()=>{if($('localSettings').open&&$('developer').open)renderPaths();},1500);
    }
    $('restore').onclick = () => { if (peer) connect(peer); };
    $('peerStatus').onclick = () => { if (pane !== 'local')return;
      if(integrated){$('developer').open=true;$('localProfile').click();}else profiles.details(); };
    $('call').onclick = () => {
      if (connectedFriend() && room.phase === 'online' && room.call === 'idle') profiles.call();
    };
    $('accept').onclick = () => {
      const id = room.activeId;
      profiles.accept();
      if (id && peer !== id) openChat(id);
    };
    $('decline').onclick = $('hangup').onclick = () => profiles.hangup();
    $('incomingCall').oncancel = e => { e.preventDefault(); profiles.hangup(); };
    $('mute').onclick = () => profiles.mute(!room.muted);
    $('returnCall').onclick = () => { if (room.activeId && peer !== room.activeId) openChat(room.activeId); };
    $('keepConnection').onclick = () => { switchAction = null; $('switchConnection').close(); };
    $('switchConnection').oncancel = () => { switchAction = null; };
    $('confirmSwitch').onclick = () => {
      const action = switchAction;
      switchAction = null;
      $('switchConnection').close();
      if (action && pane === 'local') action();
    };
    $('contacts').onclick = e => {
      const row = e.target.closest('[data-contact]');
      if (row) openChat(row.dataset.contact);
    };
    $('localProfile').onclick = () => {
      renderUpdate();
      notice('copyResult','');
      $('localSettings').showModal();
    };
    $('copyFriendCode').onclick = $('copyProfileCode').onclick = copyCode;
    $('editProfile').onclick = editProfile;
    $('switchLocal').onclick = () => {
      if(window.frameRoomLinkedPanel)return returnToPhone();
      if (local) navigate('local');
      else if (!$('retryLocal').hidden) startAccounts();
      else editProfile();
    };
  }

  // A scan only fills in the invitation. Linking requires a separate tap.
  function method(type, value = '') {
    scanned = value;
    $('pairCode').value = '';
    $('choose').hidden = !!type;
    $('enter').hidden = !type;
    $('scanned').hidden = type !== 'scan';
    $('paste').hidden = type !== 'manual';
    notice('loginError', '');
  }

  $('deviceName').value = defaultName;
  $('manual').onclick = () => { method('manual'); $('pairCode').focus(); };
  $('changeMethod').onclick = () => method('');
  const validCode = code => /^FR1-[A-Za-z0-9_-]{43}$/.test(code);

  window.FrameRoomScan = text => {
    if (integrated || pane !== 'pc' || linked || $('setup').hidden || typeof text !== 'string') return;
    const value = text.trim();
    if (validCode(value)) method('scan', value);
    else notice('loginError', 'Не удалось распознать код FrameRoom. Отсканируйте QR-код с экрана вашего ПК.');
  };

  $('scan').onclick = async () => {
    if(integrated)return;
    notice('loginError', '');
    if (native) { location.href = 'frameroom://scan'; return; }
    $('scan').disabled = true;
    try { await window.scanFrameCode(); }
    catch (e) { notice('loginError', e.message || 'Камера недоступна. Введите код вручную.'); }
    finally { $('scan').disabled = false; }
  };

  $('pair').onclick = async () => {
    const code = scanned || $('pairCode').value.trim();
    const name = $('deviceName').value.trim() || defaultName;
    if (!validCode(code)) {
      notice('loginError', 'Вставьте полный код привязки. Он начинается с FR1- и содержит 47 символов.');
      return;
    }
    $('pair').disabled = $('accountBack').disabled = true;
    method('');
    try { await api.pair(code, name); }
    catch (e) { notice('loginError', e.message || 'Не удалось привязать устройство.'); }
    finally { $('pair').disabled = $('accountBack').disabled = false; }
  };

  $('cancel').onclick = async () => {
    try { await api.cancel(); }
    catch (e) { notice('loginError', e.message || 'Не удалось отменить привязку.'); }
  };

  function renderLogin() {
    const confirm = state.phase === 'confirm', busy = confirm || state.phase === 'connecting';
    $('setup').hidden = busy;
    $('accountBack').hidden = !profiles || busy;
    $('wait').hidden = !busy;
    $('revoked').hidden = state.phase !== 'revoked';
    $('waitTitle').textContent = confirm ? 'Сверьте код' : 'Подключаемся к ПК';
    $('checking').hidden = !confirm;
    $('connecting').hidden = confirm;
    $('compareCode').replaceChildren();
    if (confirm && /^[0-9]{6}$/.test(state.code)) {
      const code = String(state.code);
      $('compareCode').append(node('span', '', code.slice(0,3)), node('span', '', code.slice(3)));
    }
    notice('loginError', state.error);
  }

  // No message text, identifiers or invitation codes are placed in the URL or tab title.
  function search(open) {
    $('searchBox').hidden = !open;
    $('find').setAttribute('aria-expanded', String(open));
    $('search').value = '';
    if (open) $('search').focus();
    renderFriends();
  }

  $('find').onclick = () => search($('searchBox').hidden);
  $('clearSearch').onclick = () => search(false);
  $('search').oninput = renderFriends;

  function renderFriends() {
    const query = $('search').value.trim().toLocaleLowerCase('ru');
    const friends = (state.friends || []).filter(f => f.id && userName(f).toLocaleLowerCase('ru').includes(query));
    const rows = document.createDocumentFragment();
    for (const f of friends) {
      const button = node('button', 'friend');
      button.dataset.uid = f.id;
      const person = node('span', 'person');
      person.append(node('strong', '', userName(f)), node('span', '', f.last || labels[presence(f)]));
      const meta = node('span', 'meta'), date = dateAt(f.at);
      if (date) meta.append(node('time', '', dateText(date, true)));
      if (f.unread > 0) meta.append(node('span', 'badge', f.unread > 99 ? '99+' : Number(f.unread)));
      button.append(avatar(f), person, meta);
      rows.append(button);
    }
    $('friends').replaceChildren(rows);
    $('empty').hidden = !!friends.length;
    $('friends').hidden = !friends.length;
    $('emptyTitle').textContent = query ? 'Никого не нашли' : 'Здесь будут ваши чаты';
    $('emptyHint').textContent = query ? 'Проверьте имя друга.' :
      state.phase === 'online' ? 'Добавьте друзей в FrameRoom на ПК.' : 'Чаты появятся после подключения к ПК.';
  }

  async function openChat(uid) {
    const version = session;
    try {
      if (pane === 'local') await profiles.open(uid);
      else if (pane === 'pc') await api.open(uid);
    } catch {
      if (version === session) notice(pane === 'local' && !peer ? 'localNotice' : 'homeError','Не удалось открыть чат.');
    }
  }

  $('friends').onclick = event => {
    const row = event.target.closest('.friend');
    if (row) openChat(row.dataset.uid);
  };
  $('back').onclick = () => openChat('');
  window.addEventListener('popstate', () => { if (peer) openChat(''); });

  function renderProfile() {
    const me = state.me, status = presence(me);
    $('ownAvatar').replaceChildren(avatar(me));
    $('ownName').textContent = userName(me, 'Мой профиль');
    $('ownPresence').textContent = labels[status];
    $('deviceLabel').textContent = state.name || defaultName;
    for (const option of $('statuses').children) {
      option.setAttribute('aria-pressed', String(option.dataset.presence === status));
      option.disabled = state.phase !== 'online';
    }
  }

  $('retry').onclick = async () => {
    try { await api.retry(); }
    catch (e) { notice('homeError', e.message || 'Не удалось подключиться.'); }
  };
  $('profile').onclick = () => {
    notice('settingsError', '');
    $('settings').showModal();
  };
  $('statuses').onclick = async event => {
    const option = event.target.closest('button');
    if (!option || option.disabled) return;
    try { await api.presence(option.dataset.presence); $('settings').close(); }
    catch (e) { notice('settingsError', e.message || 'Не удалось изменить статус.'); }
  };
  $('unlink').onclick = () => {
    $('settings').close();
    notice('confirmationError', '');
    $('confirmation').showModal();
  };
  $('confirmUnlink').onclick = async () => {
    $('confirmUnlink').disabled = true;
    try { await api.disconnect(); $('confirmation').close(); }
    catch (e) { notice('confirmationError', e.message || 'Не удалось отвязать телефон.'); }
    finally { $('confirmUnlink').disabled = false; }
  };
  for (const close of document.querySelectorAll('dialog .close')) close.onclick = () => close.closest('dialog').close();

  // Acknowledge each unread item only after its end is visible in the open thread.
  function checkRead() {
    if (!peer || !incoming.length || readFrame) return;
    readFrame = requestAnimationFrame(() => {
      readFrame = 0;
      const personal = pane === 'local';
      const ready = personal ? !room.loading : pane === 'pc' && state.phase === 'online' && !state.loading;
      if (!ready || !peer || document.visibilityState !== 'visible' || $('thread').hidden
          || document.body.classList.contains('obscured') || document.querySelector('dialog[open]')
          || document.querySelector('#frame-connect')?.shadowRoot?.querySelector('dialog[open]')) return;
      const bounds = $('messages').getBoundingClientRect(), view = window.visualViewport;
      const top = Math.max(bounds.top, view?.offsetTop || 0);
      const bottom = Math.min(bounds.bottom, view ? view.offsetTop + view.height : innerHeight);
      const uid = peer;
      for (const {el, id} of incoming) {
        const rect = el.getBoundingClientRect();
        if (!id || seen.has(id) || rect.bottom > bottom + 1 || rect.bottom <= top + 1 || rect.height < 1) continue;
        seen.set(id, uid);
        const generation = session;
        Promise.resolve().then(() => {
          if (generation !== session || peer !== uid) return;
          return personal ? profiles.readMessage(uid,id) : api.read(uid,id);
        }).catch(() => { if (generation === session && seen.get(id) === uid) seen.delete(id); });
      }
    });
  }

  $('messages').onscroll = () => {
    const list = $('messages');
    // Keyboard, banner and composer height changes can cause a synthetic scroll.
    if (list.clientHeight === messageHeight) stickToBottom = list.scrollHeight - list.clientHeight - list.scrollTop < 24;
    checkRead();
  };

  function bottom() {
    messageHeight = $('messages').clientHeight;
    if (stickToBottom) $('messages').scrollTop = $('messages').scrollHeight;
    checkRead();
  }

  function renderMessages() {
    const view = pane === 'local' ? room : state;
    const list = $('messages'), messages = view.loading ? [] : view.messages || [];
    const key = JSON.stringify(messages);
    $('threadEmpty').hidden = !!messages.length;
    list.hidden = !messages.length;
    $('threadHint').textContent = view.loading ? 'Загружаем сообщения…' :
      pane === 'local' || state.phase === 'online' ? 'Начните переписку' : 'Для загрузки сообщений нужен ПК.';
    if (messageKey === key) { checkRead(); return; }
    messageKey = key;
    const rows = document.createDocumentFragment();
    let day = '';
    incoming.length = 0;
    const unread = new Set(messages.filter(m => !m.mine && m.unread).map(m => m.id));
    for (const id of seen.keys()) if (!unread.has(id)) seen.delete(id);
    for (const message of messages) {
      const date = dateAt(message.at);
      if (date && day !== date.toDateString()) {
        day = date.toDateString();
        rows.append(node('div', 'date', dateText(date)));
      }
      const bubble = node('div', message.mine ? 'message mine' : 'message');
      const stamp = node('time', 'stamp', date ? clock.format(date) : '');
      if (message.mine && Object.hasOwn(receipts, message.status)) {
        const [name, label] = receipts[message.status];
        stamp.classList.add(message.status);
        if (message.status === 'failed') stamp.append(' ' + label);
        stamp.append(icon(name, label));
      }
      bubble.append(node('span', '', message.text), stamp);
      rows.append(bubble);
      if (!message.mine && message.unread) incoming.push({el:bubble, id:message.id});
    }
    list.replaceChildren(rows);
    bottom();
  }

  function updateComposer() {
    const input = $('compose');
    input.disabled = !peer || (pane !== 'local' && state.phase !== 'online');
    input.placeholder = pane === 'local' && (!connectedFriend() || room.phase !== 'online') ?
      'Отправим при подключении…' : 'Написать сообщение…';
    $('send').disabled = input.disabled || sending.has(peer) || !input.value.trim();
    input.rows = 1;
    if (input.value) input.rows = Math.max(1, Math.min(5, Math.ceil((input.scrollHeight - 22) / 22)));
  }

  $('compose').oninput = () => {
    if (!peer) return;
    drafts.set(peer, $('compose').value);
    updateComposer();
  };

  $('send').onmousedown = e => e.preventDefault();
  $('send').onclick = async () => {
    const uid = peer, text = $('compose').value, generation = session;
    const personal = pane === 'local';
    if (!uid || !text.trim() || sending.has(uid) || !personal && state.phase !== 'online') return;
    sending.add(uid);
    updateComposer();
    notice('homeError', '');
    try {
      if (personal) await profiles.send(uid,text);
      else await api.send(uid,text);
      if (generation !== session) return;
      // Keep edits typed during transit. Never automatically resend a failed draft.
      if (drafts.get(uid) === text) {
        drafts.delete(uid);
        if (peer === uid) $('compose').value = '';
      }
      if (peer === uid) { stickToBottom = true; bottom(); }
    } catch (e) {
      if (generation === session && peer === uid) notice('homeError', e.message || 'Не удалось отправить сообщение.');
    } finally {
      if (generation === session) { sending.delete(uid); updateComposer(); }
    }
  };

  function displayThread(uid) {
    if (uid !== peer) {
      seen.clear();
      if (uid && !peer && !history.state?.chat && !native) history.pushState({chat:true}, '');
      if (peer && !uid && history.state?.chat) history.back();
      peer = uid;
      messageKey = '';
      incoming.length = 0;
      stickToBottom = true;
      $('compose').value = drafts.get(peer) || '';
      $('messages').replaceChildren();
      $('peerName').textContent = $('peerPresence').textContent = '';
      $('peerAvatar').replaceChildren();
    }
    const personal = pane === 'local';
    const active = connectedFriend(), online = active && room.phase === 'online';
    const reconnecting = active && room.phase === 'reconnecting';
    $('inbox').hidden = personal || !!peer;
    $('thread').hidden = !peer;
    $('call').hidden = !personal || !peer || room.call !== 'idle';
    $('call').disabled = !online;
    $('restoreBar').hidden = !personal || !peer || online;
    if (!$('restoreBar').hidden) {
      const saved = profiles.hasResume(peer), searching = saved && room.searching;
      $('restoreBar').classList.toggle('retrying',!!(reconnecting || searching));
      $('restoreHint').textContent = reconnecting ? 'Восстанавливаем связь…' : searching ? 'Ищем друга…' : 'Нет связи';
      $('restore').querySelector('use').setAttribute('href',saved ? '#iRefreshCw' : '#iQrCode');
      // Discovery runs independently of the open conversation.
      $('restore').hidden = integrated||!!(saved && (searching || reconnecting));
      if(integrated)$('restoreHint').textContent='Ожидаем соединения с другом…';
      $('restore').querySelector('span').textContent = saved ? 'Подключиться' : 'По приглашению';
    }
    $('peerStatus').disabled = !personal || !active;
    $('peerStatus').title = active ? 'О соединении' : '';
    if (!peer) {
      if (personal && local) renderContacts();
      else if (pane === 'pc') renderFriends();
      return;
    }
    const friend = personal ? localFriend(peer) : (state.friends || []).find(f => f.id === peer);
    $('peerAvatar').replaceChildren(avatar(friend));
    $('peerName').textContent = userName(friend);
    $('peerPresence').textContent = online ? room.route || 'В сети' :
      reconnecting ? 'Подключение…' : labels[presence(friend)];
    updateComposer();
    renderMessages();
  }

  function reset() {
    session++;
    drafts.clear();
    seen.clear();
    sending.clear();
    $('settings').close();
    $('confirmation').close();
    $('incomingCall').close();
    $('voiceBar').hidden = true;
    clearInterval(callTimer);
    callTimer = 0;
    for (const id of ['callName','callInfo','callerName','callerAvatar','switchText']) $(id).replaceChildren();
    $('deviceName').value = defaultName;
    $('search').value = '';
    $('searchBox').hidden = true;
    $('find').setAttribute('aria-expanded', 'false');
    displayThread('');
    for (const id of ['friends','ownName','ownPresence','ownAvatar','deviceLabel','settingsError',
      'confirmationError','homeError','compose','messages']) $(id).replaceChildren();
    $('compose').value = '';
    method('');
  }

  function render(next) {
    state = next;
    const becameLinked = !linked && !!next.linked;
    if (pane === 'pc' && linked && !state.linked) reset();
    linked = !!state.linked;
    if (profiles) {
      switchLabels();
      // A previously linked account may arrive asynchronously from IndexedDB.
      // It can replace the untouched chooser, never an explicit local selection.
      if (becameLinked && pane === 'choice' && !local) { navigate('pc'); return; }
      if (becameLinked && pane === 'pc') rememberAccount('pc');
    }
    $('login').hidden = pane !== 'pc' || linked;
    if (pane === 'local') return;
    $('home').hidden = pane !== 'pc' || !linked;
    if (pane !== 'pc') return;
    if (!linked) { renderLogin(); return; }
    $('compareCode').replaceChildren();
    method('');
    const connecting = state.phase === 'connecting';
    $('offline').hidden = state.phase === 'online';
    $('offlineTitle').textContent = connecting ? 'Подключаемся к ПК…' : 'Нет связи с ПК';
    $('offlineHint').textContent = state.error || 'Откройте FrameRoom на компьютере.';
    $('retry').disabled = connecting;
    notice('homeError', state.phase === 'online' ? state.error : '');
    renderProfile();
    displayThread(state.peer || '');
  }

  function viewport() {
    const view = window.visualViewport;
    // Safari shrinks the visual viewport when the keyboard opens.
    if (view && view.scale === 1) {
      $('app').style.height = view.height + 'px';
      $('app').style.top = view.offsetTop + 'px';
    }
    bottom();
  }

  function obscure(hidden) {
    document.body.classList.toggle('obscured', hidden);
    if (!hidden) viewport();
  }
  document.addEventListener('visibilitychange', () => obscure(document.hidden));
  window.addEventListener('pagehide', () => obscure(true));
  window.addEventListener('pageshow', () => obscure(document.hidden));
  window.addEventListener('resize', viewport);
  window.visualViewport?.addEventListener('resize', viewport);
  window.visualViewport?.addEventListener('scroll', viewport);
  new ResizeObserver(bottom).observe($('messages'));
  obscure(document.hidden);

  if (profiles) {
    profiles.observe(next => {
      room = next;
      if (pane !== 'local' || !local) return;
      if (room.me?.id === local.id) local = {...local,...room.me};
      renderRoom();
    });
    if(window.frameRoomLinkedPanel){
      $('switchLocal').querySelector('span').textContent='Профиль на телефоне';
      navigate('pc');
    }else startAccounts();
  }
  if (api) api.observe(render);
  else {
    $('choose').hidden = true;
    notice('loginError', 'Не удалось запустить FrameRoom. Откройте приложение ещё раз.');
  }
})();
