// Friendship confirmation and connection details only. Normal chats and calls live in the existing clients.
(() => {
  'use strict';
  const networkNames = {
    wifi:'Wi-Fi', ethernet:'Ethernet', mobile:'Мобильная сеть', vpn:'VPN', offline:'Нет сети', other:'Другая сеть'
  };

  function element(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = value;
    return node;
  }
  function nameOf(user) {
    return String(user?.name || '').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,32);
  }
  function duration(ms) {
    const seconds = Math.max(0,Math.floor(ms/1000));
    const pair = n => String(n).padStart(2,'0');
    return (seconds >= 3600 ? Math.floor(seconds/3600)+':' : '') + pair(Math.floor(seconds/60)%60) + ':' + pair(seconds%60);
  }

  window.FrameConnectUI = function ({api,css,dark,onClose,silent=false}) {
    const host = element('div');
    host.id = 'frame-connect';
    host.dataset.theme = dark ? 'night' : 'light';
    const root = host.attachShadow({mode:'open'});
    const style = element('link');
    style.rel = 'stylesheet';
    style.href = css;

    // Static markup only. Every account, network label, message and invitation uses DOM data properties.
    const markup = element('template');
    markup.innerHTML = `
      <dialog id="conversation" aria-label="Добавить друга">
        <header>
          <div id="brand">
            <svg class="logo" viewBox="0 0 40 36" aria-hidden="true">
              <path fill="#7863ff" d="M10.8 3.4a5.05 5.05 0 0 1 9.24 4.07L9.96 30.2a5.05 5.05 0 1 1-9.23-4.09Z"/>
              <path fill="#b3a2ff" d="M25.57 3.36a5.06 5.06 0 0 1 9.25 4.1l-7.19 16.13H34a5.05 5.05 0 0 1 0 10.1H20.08a5.06 5.06 0 0 1-4.6-7.13Z"/>
            </svg>
            <span>FrameRoom</span>
          </div>
          <span id="heading">Добавить друга</span>
          <div class="spacer"></div>
          <div id="myStatus" class="contact">
            <div class="person"><strong class="my-name"></strong><span id="network"></span></div>
            <div class="avatar self"></div>
          </div>
          <button id="inspectNetwork" class="plain" aria-haspopup="dialog">Диагностика</button>
          <button id="reset" class="icon" aria-label="Завершить разговор" title="Завершить разговор" hidden><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="m19 5 3-3"/><path d="m2 22 3-3"/><path d="M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z"/><path d="M7.5 13.5 10 11"/><path d="M10.5 16.5 13 14"/><path d="m12 6 6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z"/></svg></button>
          <button id="close" class="icon" aria-label="Закрыть" title="Закрыть"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
        </header>

        <main>
          <div id="welcome">
            <section id="panel">
              <div id="hero">
                <div class="art" aria-hidden="true">
                  <div class="orbit"></div>
                  <div class="speech"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/></svg><i></i></div>
                  <div class="receiver"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/></svg></div>
                  <i class="spark"></i><i class="spark"></i>
                </div>
                <div class="avatar remote" id="contactPhoto" hidden></div>
                <h1 id="title">Добавить друга</h1>
                <p id="subtitle"></p>
                <div class="contact" id="ownProfile">
                  <div class="avatar self"></div>
                  <div class="person"><strong class="my-name"></strong><span>Ваш профиль на ПК</span></div>
                </div>
                <section id="lanConsent" hidden>
                  <button type="button" id="allowLan" role="switch" aria-checked="false" aria-describedby="lanHint lanStatus">
                    <span>Локальная связь при VPN</span><span class="switchTrack" aria-hidden="true"></span>
                  </button>
                  <p class="fine" id="lanHint"></p>
                  <p class="fine" id="lanStatus" aria-live="polite"></p>
                </section>
              </div>
              <div class="steps">
                <section id="pc" hidden>
                  <div id="autoHeader" class="autoHeader">
                    <span class="autoIcon"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="13" height="11" rx="2"/><path d="M5 18h7m-4-4v4M18 6h2a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-2m4 1h.01"/></svg></span>
                    <h2>Автоподключение</h2>
                  </div>
                  <p id="netHint" role="status"></p>
                  <div id="exposure" class="warning" hidden><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg><span id="exposureText"></span></div>
                  <button id="listen" class="primary wide"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M14 14h2v3m5-3v2m-7 5h2m3-2v2h2"/></svg>Создать приглашение</button>
                </section>

                <div id="directionBreak" class="fine" hidden>или</div>
                <section id="phone" hidden>
                  <p id="dialHint" class="fine">При прямом подключении собеседник увидит ваш сетевой адрес и имя профиля.</p>
                  <div id="enter">
                    <div id="manualField">
                      <label id="ticketLabel" for="ticket">Код приглашения</label>
                      <div class="input"><input id="ticket" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" enterkeyhint="go" placeholder="Вставьте код приглашения"></div>
                    </div>
                    <button id="join" class="primary wide"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13"/><path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11"/><path d="m9 15 6-6"/></svg><span id="joinLabel">Подключиться</span></button>
                  </div>
                  <div id="choose">
                    <button id="scan" class="primary wide"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M14 14h2v3m5-3v2m-7 5h2m3-2v2h2"/></svg><span id="scanLabel">Сканировать и подключиться</span></button>

                  </div>
                </section>

                <section id="meetEntry" hidden>
                  <button id="meet" class="plain wide" aria-describedby="meetCaption"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5"/></svg>Встречное подключение</button>
                  <p class="fine" id="meetCaption">Прямой UDP без работающего TCP</p>
                </section>
                <section id="invitation" hidden>
                  <div class="row"><h2 id="inviteLabel">Приглашение</h2><span id="expires"></span></div>
                  <canvas id="qr" role="img" aria-label="Одноразовый QR-код"></canvas>
                  <p id="inviteHelp" class="fine"></p>
                  <button id="copyTicket" class="primary wide" hidden><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/></svg>Скопировать код</button>
                  <button id="revealCode" class="secondary wide" aria-expanded="false" aria-controls="codeContent"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/></svg><span>Показать код</span></button>
                  <p id="copyFeedback" class="fine" role="status"></p>
                  <div id="codeBox" hidden>
                    <textarea id="codeContent" readonly rows="3" spellcheck="false" autocomplete="off" aria-label="Код для ручного ввода"></textarea>
                    <p class="fine">Выделите код и скопируйте его для ручного ввода.</p>
                  </div>
                </section>

                <section id="verification" hidden>
                  <div class="row"><h2>Сверьте цифры</h2><span id="remaining"></span></div>
                  <div id="digits"></div>
                  <p id="hint"></p>
                  <button id="approve" class="primary wide"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Коды совпадают</button>
                </section>
                <div id="busy" role="status" hidden><div class="spinner"></div><p id="busyText"></p></div>
                <div id="inviteActions30" hidden>
                  <button type="button" id="inviteOptions30" aria-expanded="false" aria-controls="revealCode codeBox copyTicket">Вручную</button>
                  <button type="button" id="newInvite30" data-id="P04.refresh"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5v5h5M3.4 10A9 9 0 1 1 5 18"/></svg>Обновить код</button>
                </div>
                <button id="cancel" class="plain wide" hidden>Отменить</button>
                <p id="setupNote" class="notice" role="alert" hidden></p>
                <p id="pathHint" class="fine" hidden></p>
              </div>
            </section>
          </div>

        </main>
      </dialog>

      <dialog id="details" aria-labelledby="detailsTitle">
        <h2 id="detailsTitle">Состояние связи</h2>
        <p id="detailsNote"></p>
        <section class="pathStatus" id="detailPaths" aria-label="Дополнительные соединения" aria-live="polite" hidden>
          <div><span>Обратный TLS</span><strong id="detailReverse"></strong></div>
          <div><span>Прямой UDP</span><strong id="detailUdp"></strong></div>
        </section>
        <dl>
          <div><dt>Маршрут</dt><dd id="routeNow"></dd></div>
          <div><dt>Время ответа</dt><dd id="roundtrip"></dd></div>
          <div><dt>Переподключения</dt><dd id="restores"></dd></div>
          <div><dt>Сообщений в очереди</dt><dd id="queued"></dd></div>
          <div><dt>Голос отправлен</dt><dd id="sentFrames"></dd></div>
          <div><dt>Голос получен</dt><dd id="receivedFrames"></dd></div>
        </dl>
        <p class="fine" id="recent"></p>
        <button id="inspectActive" class="plain wide" aria-haspopup="dialog">Диагностика сети</button>
        <button id="showPeerCode" class="plain wide" aria-expanded="false" aria-controls="peerCode">Код профиля собеседника</button>
        <p id="peerCode" hidden></p>
        <button id="dismissDetails" class="primary wide">Готово</button>
        <button id="disconnect" class="plain wide">Отключиться</button>
      </dialog>
      <dialog id="networkLog" aria-labelledby="networkLogTitle">
        <h2 id="networkLogTitle">Диагностика сети</h2>
        <p class="fine" id="netIntro">Без IP-адресов, кодов и переписки</p>
        <section class="pathStatus" id="diagnosticPaths" aria-label="Дополнительные соединения" aria-live="polite" hidden>
          <div><span>Обратный TLS</span><strong id="diagnosticReverse"></strong></div>
          <div><span>Прямой UDP</span><strong id="diagnosticUdp"></strong></div>
          <p class="fine" id="udpCounts" aria-live="off" hidden></p>
        </section>
        <div id="routeRows" hidden></div>
        <p id="networkAdvice" class="notice"></p>
        <textarea id="networkResult" rows="10" readonly spellcheck="false" aria-label="Отчёт о соединении"></textarea>
        <p id="usbHint" class="fine" hidden>Пока окно открыто, доверенному ПК с отладкой USB доступна сводка без адресов и переписки.</p>
        <p id="networkCopied" class="fine" aria-live="polite"></p>
        <div class="buttons">
          <button id="refreshLog" autofocus class="secondary">Обновить</button>
          <button id="copyLog" class="primary">Скопировать</button>
        </div>
        <button id="closeLog" class="plain wide">Готово</button>
      </dialog>
      <dialog id="leaving" aria-labelledby="leaveTitle">
        <h2 id="leaveTitle">Отключиться от друга?</h2>
        <p id="leaveText"></p>
        <div class="buttons">
          <button id="stay" class="secondary" autofocus>Остаться</button>
          <button id="confirmLeave" class="end">Отключиться</button>
        </div>
      </dialog>
    `;
    root.append(style,markup.content);
    document.body.append(host);
    const $ = id => root.getElementById(id);
    const dialog = $('conversation');
    const currentDesign = document.body.hasAttribute('data-lumo') || !!document.getElementById('frameLumo');
    if(currentDesign){
      const logo=element('img','logo');
      logo.src='stream/assets/lumo.svg';logo.alt='';
      $('brand').querySelector('svg').replaceWith(logo);
    }
    const steps = dialog.querySelector('.steps');
    let state = {}, closed = false;
    let lastTicket = '', previousPhase = '', unsubscribe, timer;
    const show = (id,visible) => { $(id).hidden = !visible; };
    const text = (id,value) => {
      if ($(id).textContent !== value) $(id).textContent = value;
    };
    const click = (id,fn) => { $(id).onclick = fn; };

    function destroy() {
      if (closed) return;
      if ($('networkLog').open) api.usbStatus(false);
      closed = true;
      clearInterval(timer);
      unsubscribe?.();
      for (const d of root.querySelectorAll('dialog[open]')) d.close();
      host.remove();
      root.replaceChildren();
      state = {};
      lastTicket = '';
    }
    dialog.oncancel = e => { e.preventDefault(); onClose(); };
    click('close', () => onClose());
    function showPaths(prefix) {
      const enabled = (state.meeting || state.pathVersion === 1) && (state.phase === 'online' || state.phase === 'reconnecting');
      const labels = {checking:'Проверяем…',unavailable:'Недоступен',lost:'Связь потеряна'};
      function status(id,value,ready,active) {
        const label = !enabled ? '' : value === 'ready' ? ready : value === 'active' ? active :
          typeof value === 'string' && Object.hasOwn(labels,value) ? labels[value] : '';
        const target = $(id);
        target.parentElement.hidden = !label;
        target.classList.toggle('ok',!!label && (value === 'ready' || value === 'active'));
        text(id,label);
        return !!label;
      }
      const reverse = status(prefix+'Reverse',state.meeting ? 'off' : state.reverse,'В резерве','Основной');
      const current = state.meeting ? (state.phase === 'online' ? 'active' : 'checking') : state.udp;
      const label = $(prefix+'Udp').previousElementSibling;
      const name = state.webRTC ? 'WebRTC' : state.hybrid && state.meeting && state.phase !== 'online' ? 'Mesh + WebRTC' : state.meeting ? 'Защищённый UDP' : 'Прямой UDP';
      if (label.textContent !== name) label.textContent = name;
      const udp = status(prefix+'Udp',current,'Готов',state.meeting ? 'На связи' : 'Передаёт звук');
      show(prefix+'Paths',reverse || udp);
      return udp;
    }
    function refreshLog(live = false) {
      // Status changes should not reset the user's selection in the copyable report.
      const udp = showPaths('diagnostic');
      const {udpSent,udpReceived} = udp ? api.stats() : {};
      const counts = [udpSent,udpReceived].every(n => Number.isSafeInteger(n) && n >= 0) && (udpSent > 0 || udpReceived > 0);
      show('udpCounts',counts);
      text('udpCounts',counts ? 'Аудиопакеты UDP · отправлено\u00a0' + udpSent + ' · получено\u00a0' + udpReceived : '');
      const report = api.report();
      const output = $('networkResult');
      if (live && (output.value === report.text || output.selectionEnd > output.selectionStart)) return;
      const scroll = live ? output.scrollTop : 0;
      const names = {lan:'Локальная сеть',vpnOnly:'Туннель VPN',public:'Публичный адрес'};
      const rows = $('routeRows');
      rows.replaceChildren();
      for (const route of report.summary) {
        const row = element('div'), name = element('strong'), detail = element('span');
        name.textContent = [route.via,names[route.type],route.family].filter(Boolean).join(' · ');
        detail.textContent = route.detail;
        row.classList.toggle('connected',route.ok);
        row.append(name,detail);
        rows.append(row);
      }
      rows.hidden = !report.summary.length;
      if (state.meeting) text('netIntro',state.hybrid ? 'Mesh + VDO.Ninja' : 'Встречное подключение · UDP');
      else if (state.platform === 'android') {
        const via = state.network === 'vpn' && ['wifi','ethernet','mobile'].includes(state.vpnTransport);
        text('netIntro','Телефон · ' + (via ? 'VPN через ' + (state.vpnTransport === 'mobile' ? 'мобильную сеть' : networkNames[state.vpnTransport]) : networkNames[state.network] || 'ожидание сети'));
      } else text('netIntro','Без IP-адресов, кодов и переписки');
      text('networkAdvice',report.note);
      $('networkAdvice').classList.toggle('pending',state.phase !== 'online');
      output.value = report.text;
      output.scrollTop = scroll;
      text('networkCopied','');
    }
    function checkAndRefresh() {
      if (!state.meeting) api.checkComputer(() => {
        if (!closed && $('networkLog').open) refreshLog();
      });
      refreshLog();
    }
    function inspect() {
      checkAndRefresh();
      show('usbHint',state.platform === 'android' && !!(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true));
      $('networkLog').showModal();
      api.usbStatus(true);
      $('refreshLog').focus();
    }
    $('networkLog').onclose = () => { if (!closed) api.usbStatus(false); };
    click('inspectNetwork',inspect);
    click('inspectActive',inspect);
    click('refreshLog',checkAndRefresh);
    click('closeLog',() => $('networkLog').close());
    click('copyLog',async () => {
      refreshLog(true);
      try {
        await navigator.clipboard.writeText($('networkResult').value);
        if (!closed) text('networkCopied','Отчёт скопирован');
      } catch {
        if (closed) return;
        $('networkResult').select();
        text('networkCopied','Текст выделен. Выберите «Копировать».');
      }
    });
    click('disconnect', () => {
      text('leaveText', (state.call === 'idle' ? '' : 'Звонок завершится. ') +
        'Друг и переписка сохранятся. Для нового соединения понадобится приглашение.');
      $('leaving').showModal();
    });
    click('stay', () => $('leaving').close());
    click('confirmLeave', () => onClose());
    function note(id, message, error) {
      $(id).classList.toggle('error', !!error);
      text(id, message || '');
      show(id, !!message);
    }
    function contact(selector, user, fallback) {
      const name = nameOf(user) || fallback;
      const initial = Array.from(name)[0].toLocaleUpperCase('ru');
      for (const el of root.querySelectorAll('.' + selector + '-name')) {
        if (el.textContent !== name) el.textContent = name;
      }
      for (const avatar of root.querySelectorAll(selector === 'my' ? '.avatar.self' : '.avatar.remote')) {
        const stamp = String(user?.face) + initial;
        if (avatar.dataset.stamp === stamp) continue;
        avatar.dataset.stamp = stamp;
        avatar.textContent = initial;
        avatar.setAttribute('aria-hidden','true');
        if (Number.isInteger(user?.face) && user.face >= 0 && user.face < 16) {
          const image = element('img');
          image.alt = '';
          image.src = (state.platform === 'windows' ? 'stream/' : '') + 'assets/face-' + user.face + '.webp';
          avatar.replaceChildren(image);
        }
      }
    }
    function vpnActive() {
      return state.network === 'vpn' || state.dialVpn === true;
    }
    function lanAllowed() {
      return state.lanWithVpn === true && state.allowLan === true;
    }
    function showLanConsent(pc,start) {
      const visible = start && !state.relayOnly && state.lanWithVpn === true && (vpnActive() || lanAllowed());
      show('lanConsent',visible);
      $('panel').classList.toggle('lan-option',visible);
      if (!visible) return;
      $('allowLan').setAttribute('aria-checked',String(lanAllowed()));
      if (!pc && $('lanConsent').parentElement !== steps) steps.append($('lanConsent'));
      text('lanHint','Только для устройств рядом в одной сети. ' +
        (pc ? 'По коду можно подключиться' : 'Можно подключиться') +
        ' напрямую вне VPN с шифрованием. Остальной трафик не изменится. Для общения через интернет включать не нужно.');
      text('lanStatus',state.lanTemporary ? 'Выбор действует до закрытия окна.' :
        !lanAllowed() ? 'Запомним выбор на этом устройстве.' :
        !vpnActive() ? 'VPN выключен. Разрешение сохранено.' : 'Разрешено на этом устройстве.');
    }
    click('allowLan', () => {
      if (state.phase === 'setup' && !$('lanConsent').hidden) api.setAllowLan(!lanAllowed());
    });
    function renderAutomatic(pc) {
      show('autoHeader',pc);
      show('netHint',pc || !state.initialized || !!state.listenIssue);
      if (!pc) {
        $('listen').disabled = !state.initialized || !!state.listenIssue;
        const mobile = state.network === 'mobile', vpn = state.network === 'vpn';
        const local = vpn && state.lanWithVpn === true && state.lanAvailable === true;
        text('netHint',!state.initialized ? 'Проверяем сеть…' :
          local && !lanAllowed() && state.listenIssue ? state.listenIssue + ' Локальная связь при VPN выключена.' :
          state.listenIssue || '');
        show('exposure',!$('listen').disabled && (mobile || vpn));
        text('exposureText',mobile ? 'На время приглашения телефон откроет приём по публичному адресу. Покажите код только другу.' :
          local && lanAllowed() ? 'Код может содержать адреса VPN и локальной сети. Покажите его только другу.' :
          vpn && lanAllowed() ? 'Сейчас приём только через VPN. Нет подходящего локального адреса.' :
          vpn ? 'Приём только через VPN. Другу нужен доступ к адресу телефона в этой сети.' : '');
        return;
      }
      const available = state.candidates || [];
      const publicPath = available.some(a => a.kind === 'public');
      text('exposureText','При создании приглашения ПК откроет приём и на публичном адресе. Покажите QR только другу.');
      $('listen').disabled = !available.length;
      show('exposure',publicPath);
      text('netHint', !state.initialized ? 'Проверяем подключение ПК…' :
        !available.length ? 'Пока нет доступной сети. Повторим проверку автоматически.' :
        available.some(a => a.mobile) ? 'Покажите QR другу. Телефон сам найдёт подходящий путь и начнёт соединение.' :
        available.every(a => a.tunnel) ? 'Сейчас доступен только путь через туннель. Телефон проверит его автоматически.' :
        'Телефон проверит связь в общей сети или через VPN с доступом к этому ПК.');
    }
    click('listen', () => state.hybrid ? api.meet() : api.listen());

    click('meet', () => {
      if (state.phase === 'setup' && state.meetVersion === 1) state.hybrid ? api.listen() : api.meet();
    });
    function acceptsCode() {
      return state.phase === 'setup' || (state.phase === 'ticket' && state.meeting &&
        !state.meetPaired && lastTicket && Date.now() < state.expires);
    }
    click('scan', () => {
      if (state.platform === 'android' && acceptsCode()) api.scan();
    });
    $('ticket').onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing && !e.repeat) {
        e.preventDefault();
        $('join').click();
      }
    };
    click('join', () => {
      if (!acceptsCode()) return;
      const code = $('ticket').value.trim();
      if (!code) {
        note('setupNote',state.meeting ? 'Вставьте встречный код друга.' : 'Вставьте код приглашения от друга.',true);
        $('ticket').focus();
        return;
      }
      api.join(code);
    });
    click('approve', () => api.approve());
    click('cancel', () => api.reset());
    click('inviteOptions30',()=>{
      if(state.phase!=='ticket'||!dialog.classList.contains('simpleMesh30'))return;
      const expanded=dialog.classList.toggle('ticketTools30');
      $('inviteOptions30').setAttribute('aria-expanded',String(expanded));
      text('inviteOptions30',expanded?'Скрыть':'Вручную');
      if(!expanded)displayTicket(false);
    });
    click('newInvite30',()=>{
      if(closed||!dialog.open||document.hidden||state.phase!=='ticket'||state.meetPaired||
        state.automatic||!dialog.classList.contains('simpleMesh30'))return;
      const meeting=state.meeting;
      api.reset();
      // A reset may also close an automatic meeting or the whole session.
      if(!closed&&dialog.open&&state.phase==='setup'&&!document.hidden){
        if(meeting)api.meet();else api.listen();
      }
    });

    function displayTicket(visible) {
      const full = visible && lastTicket;
      text('copyFeedback','');
      show('codeBox',full);
      $('codeContent').value = full || '';
      $('revealCode').setAttribute('aria-expanded',String(!!full));
      $('revealCode').querySelector('span').textContent = full ? 'Скрыть код' : 'Показать код';
      if (full) $('codeContent').select();
    }
    function qr(value) {
      if (value === lastTicket) return;
      lastTicket = value;
      displayTicket(false);
      const canvas = $('qr');
      canvas.width = canvas.height = 0;
      show('qr',false);
      if (!value) return;
      try {
        const code = window.qrcode(0,'M');
        code.addData(value);
        code.make();
        const size = code.getModuleCount(), scale = 5;
        canvas.width = canvas.height = (size+8)*scale;
        const ctx = canvas.getContext('2d',{alpha:false});
        ctx.fillStyle = '#fff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle = '#121222';
        for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
          if (code.isDark(y,x)) ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
        }
        show('qr',true);
      } catch {
        note('setupNote','QR-код недоступен. Используйте ручной ввод.',true);
      }
    }
    click('copyTicket', async () => {
      const code = lastTicket;
      const current = () => !closed && state.phase === 'ticket' && code && code === lastTicket && Date.now() < state.expires;
      if (!current()) return;
      if (state.platform === 'android') return api.copyTicket();
      if (!state.meeting) return;
      try {
        await navigator.clipboard.writeText(code);
        if (current()) text('copyFeedback','Код скопирован');
      } catch {
        if (!current()) return;
        displayTicket(true);
        text('copyFeedback','Код выделен. Скопируйте его вручную.');
      }
    });
    click('revealCode', () => displayTicket($('codeBox').hidden));

    function details() {
      showPaths('detail');
      const stats = api.stats();
      const seconds = n => (n * .032).toFixed(1).replace('.',',') + ' с';
      text('detailsNote',state.error || (state.verificationCode ? 'Код сверки · ' + state.verificationCode : ''));
      text('routeNow',state.route || 'Нет связи');
      text('roundtrip',state.route && stats.rtt ? stats.rtt + ' мс' : '—');
      text('restores',String(stats.restores));
      text('queued',String(stats.queued));
      text('sentFrames',seconds(stats.sent));
      text('receivedFrames',seconds(stats.received));
      text('recent',stats.paths.length > 1 ? stats.paths.join(' → ') : 'Здесь появится история смены маршрута.');
    }
    click('showPeerCode', () => {
      const showCode = $('peerCode').hidden;
      text('peerCode',showCode ? state.peer.id.toUpperCase().match(/.{8}/g).join('-') : '');
      show('peerCode',showCode);
      $('showPeerCode').setAttribute('aria-expanded',String(showCode));
    });
    $('details').onclose = () => {
      if (closed) return;
      text('peerCode','');
      show('peerCode',false);
      $('showPeerCode').setAttribute('aria-expanded','false');
    };
    click('dismissDetails', () => $('details').close());

    function tick() {
      if ($('details').open) details();
      if ($('networkLog').open) refreshLog(true);
      if (state.phase === 'ticket' || state.phase === 'confirm' || state.phase === 'waiting') {
        const expires = state.expires, ms = expires ? expires - Date.now() : 0;
        const left = expires ? duration(ms + 999) : '';
        text('expires',left);
        text('remaining',left);
        $('approve').disabled = !/^\d{6}$/.test(state.code) || (!!expires && ms <= 0);
        if (state.phase === 'ticket' && expires && ms <= 0) {
          qr('');
          $('revealCode').disabled = true;
          $('copyTicket').disabled = true;
          if (state.meeting) {
            $('ticket').value = '';
            show('phone',false);
          }
          note('setupNote','Приглашение истекло. Создайте новый код.',true);
        }
      }
    }

    // A single password field and scanner cover ordinary invitations and replies.
    function codeInput(pc,reply) {
      const phone = $('phone');
      if (reply) {
        if (pc && phone.parentElement !== $('hero')) $('hero').append(phone);
        if (!pc && $('invitation').nextElementSibling !== phone) $('invitation').after(phone);
      } else if (pc && phone.parentElement !== steps) $('meetEntry').before(phone);
      else if (!pc && steps.firstElementChild !== phone) {
        steps.prepend(phone,$('directionBreak'));
        $('enter').before($('choose'));
      }
      show('choose',!pc);
      show('dialHint',!reply);
      text('ticketLabel',reply ? 'Встречный код друга' : 'Код приглашения');
      text('joinLabel',reply ? 'Принять код' : 'Подключиться');
      text('scanLabel',reply ? 'Сканировать встречный код' : 'Сканировать и подключиться');
      $('ticket').placeholder = reply ? 'Вставьте встречный код' : 'Вставьте код приглашения';
    }
    function showSetup(pc) {
      codeInput(pc,false);
      const listen = state.canListen ?? pc, join = state.canJoin ?? !pc;
      show('pc',state.hybrid || listen);
      show('phone',join);
      show('directionBreak',listen && join);
      $('panel').classList.toggle('dual',listen && join);
      $('join').className = pc && !listen ? 'primary wide' : 'secondary wide';
      $('listen').className = pc || !join ? 'primary wide' : 'secondary wide';
      if (listen) renderAutomatic(pc);
      if (state.hybrid) {
        $('listen').disabled = state.meetVersion !== 1 || state.network === 'offline';
        show('netHint',true);
        show('exposure',false);
        text('title',state.expected || 'Добавить друга');
        text('subtitle','Покажите свой QR-код или примите приглашение друга.');
        text('netHint',state.relayOnly ? 'IP скрыт. Связь только через TURN.' : 'Mesh + VDO.Ninja · путь выбирается автоматически.');
        text('dialHint',state.relayOnly ? 'Нужен код Mesh + VDO.Ninja.' : 'При прямой связи друг увидит ваш сетевой адрес.');
        $('meet').lastChild.textContent = 'Прямое приглашение TLS';
        $('meet').disabled = !listen || !!state.listenIssue || pc && !state.candidates?.length;
        text('meetCaption','Для прежних версий и обновления Android с ПК');
        return;
      }
      if (pc) {
        text('dialHint',vpnActive() && lanAllowed() ? 'Проверим VPN и прямую связь с телефоном в общей сети.' :
          vpnActive() ? 'Подключение только через VPN. Нужен доступ к телефону внутри туннеля.' :
          'Есть приглашение с телефона? Вставьте код друга ниже.');
        text('title',state.expected || 'Пригласить друга');
        text('subtitle',join ? 'Создайте приглашение для друга или подключитесь по его коду.' :
          'FrameRoom сам подберёт адреса для связи и включит их в одно приглашение.');
      } else {
        text('title',state.expected || 'Добавить друга');
        text('subtitle',state.expected ? 'Подключитесь к этому контакту. FrameRoom проверит его профиль.' :
          'Вы вошли как ' + nameOf(state.me) + '. Отсканируйте QR-код друга или вставьте приглашение.');
      }
    }
    function welcome() {
      const {phase,platform,peer} = state;
      const start = phase === 'setup', pc = platform === 'windows', offer = phase === 'ticket';
      const invite = currentDesign && pc && offer;
      dialog.classList.toggle('meshInvite30',invite);
      text('heading',invite?'Привязка Mesh':'Добавить друга');
      dialog.setAttribute('aria-label',$('heading').textContent);
      const compare = phase === 'confirm' || phase === 'waiting';
      const awaiting = phase === 'connecting' && state.waitingNetwork;
      const meeting = offer && state.meeting === true;
      const reply = meeting && !state.hybrid && !state.meetPaired && !!state.ticket;
      const simple=invite&&!reply&&!state.meetPaired&&!state.automatic;
      dialog.classList.toggle('simpleMesh30',simple);
      show('inviteActions30',simple);
      if(!simple||state.ticket!==lastTicket){
        dialog.classList.remove('ticketTools30');
        $('inviteOptions30').setAttribute('aria-expanded','false');
        text('inviteOptions30','Вручную');
      }
      if(invite)$('close').dataset.id='P04.close';else delete $('close').dataset.id;
      const meetEntry = start && !state.relayOnly && state.meetVersion === 1;
      show('meetEntry',meetEntry);
      $('panel').classList.toggle('meet-entry',meetEntry);
      $('panel').classList.toggle('meeting',meeting);
      const paths = !state.hybrid && !state.meeting && state.pathVersion === 1 && (start || awaiting);
      const unavailable = awaiting || state.listenIssue || (pc && state.initialized && !state.candidates?.length);
      const hint = $('pathHint');
      if (meetEntry) {
        if (pc && hint.parentElement !== $('hero')) $('hero').append(hint);
        if (!pc && hint.nextElementSibling !== $('meetEntry')) $('meetEntry').before(hint);
      } else if (hint.previousElementSibling !== $('setupNote')) $('setupNote').after(hint);
      show('pathHint',paths);
      text('pathHint',!paths ? '' : meetEntry ?
        'После сверки профилей по обычному приглашению проверим обратное TLS-соединение и прямой UDP для голоса.' :
        (unavailable ? 'Сначала нужен доступный по TCP адрес из приглашения. ' : '') +
        'После подтверждения профилей автоматически проверим обратное TLS-соединение с другом и прямой UDP для голоса.');
      showLanConsent(pc,start);
      if (start) showSetup(pc);
      else {
        show('pc',false);
        if (meeting && state.meetPaired && !$('phone').hidden) $('welcome').scrollTop = 0;
        show('phone',reply);
        if (reply) codeInput(pc,true);
        else $('ticket').value = '';
        show('directionBreak',false);
        $('panel').classList.remove('dual');
      }
      show('ownProfile',pc && (start || offer) && !meeting);
      show('invitation',offer);
      show('copyTicket',offer && (!pc || meeting));
      show('verification',compare);
      show('approve',phase === 'confirm');
      show('cancel',!start);
      show('busy',!start && !offer && !compare);
      $('hero').querySelector('.art').hidden = compare || (offer && !pc) || (reply && pc);
      show('contactPhoto',compare);
      $('panel').classList.toggle('compact',!pc);
      if (offer) {
        text('inviteLabel',meeting ? 'Ваш код' : 'Приглашение');
        text('title',meeting ? state.hybrid ? 'Mesh + VDO.Ninja' : 'Встречное подключение' : 'Приглашение готово');
        text('subtitle',meeting && state.hybrid ? (state.meetPaired ?
          'Код принят. Оставьте оба приложения открытыми.' :
          'Попросите друга отсканировать QR или ввести этот код в FrameRoom.') : meeting ? (state.meetPaired ?
          'Код друга принят. Если связи ещё нет, передайте ему свой код в ответ.' :
          'Попросите друга отсканировать ваш QR-код. Если связи нет, примите его встречный код.') :
          pc ? 'На Android откройте «Добавить друга» и отсканируйте QR или вставьте код вручную.' :
          'Покажите QR-код другу с Android или скопируйте приглашение для ввода на ПК.');
        text('inviteHelp',meeting && state.hybrid ? 'Передайте код только другу. После сверки он больше не понадобится.' : meeting ? 'Покажите этот код только другу.' :
          pc ? 'Код содержит адреса ПК. Не публикуйте его.' :
          'Код содержит адреса телефона. Приглашение отменится, если свернуть FrameRoom.');
        if(simple)text('inviteHelp',meeting?'Только одноразовое соединение с другом. Этот код не даёт доступа к аккаунту.':'Код содержит адреса ПК. Передайте его только другу. Доступа к аккаунту он не даёт.');
        else if(invite)text('inviteHelp',$('inviteHelp').textContent+' Этот код не даёт доступа к аккаунту.');
        $('revealCode').disabled = $('copyTicket').disabled = !state.ticket;
        qr(state.ticket || '');
        if(simple&&$('qr').hidden&&state.ticket){
          dialog.classList.add('ticketTools30');
          $('inviteOptions30').setAttribute('aria-expanded','true');text('inviteOptions30','Скрыть');
        }
      } else if (compare) {
        text('title',nameOf(peer) || 'Ваш собеседник');
        text('subtitle','Убедитесь, что на обоих устройствах показаны одинаковые цифры.');
        text('hint',phase === 'waiting' ? 'Ждём подтверждения друга.' :
          'После подтверждения друг появится в списке контактов. При несовпадении цифр отмените подключение.');
        const code = /^\d{6}$/.test(state.code) ? String(state.code) : '';
        $('digits').replaceChildren(element('span','',code.slice(0,3)),element('span','',code.slice(3)));
        $('approve').disabled = !code;
      } else if (!start) {
        text('title',phase === 'closed' ? 'Соединение закрыто' : awaiting ? 'Нет подходящего пути' : 'Соединяемся');
        text('subtitle',phase === 'closed' ? 'Откройте диагностику или создайте новое приглашение.' :
          awaiting ? 'При смене сети повторим проверку, пока приглашение действует.' : 'Оставьте оба окна открытыми.');
        text('busyText',phase === 'opening' ? 'Создаём приглашение…' : phase === 'closed' || awaiting ? '' : 'Устанавливаем связь…');
        $('busy').querySelector('.spinner').hidden = phase === 'closed' || !!awaiting;
      }
      text('cancel',phase === 'closed' ? 'Вернуться' : 'Отменить');
    }
    function render(next) {
      if (closed) return;
      state = next;
      if ($('networkLog').open && (state.phase === 'confirm' || state.call === 'incoming')) $('networkLog').close();
      if (state.phase === 'online' || state.phase === 'reconnecting') {
        if (dialog.open) {
          qr('');
          $('ticket').value = '';
          $('digits').replaceChildren();
          dialog.close();
        }
        if (state.call === 'incoming') {
          $('details').close();
          $('leaving').close();
        }
        tick();
        return;
      }
      contact('my',state.me,'Мой профиль');
      contact('peer',state.peer,'Собеседник');
      text('network',state.network === 'vpn' && ['wifi','ethernet','mobile'].includes(state.vpnTransport)
        ? 'VPN · ' + networkNames[state.vpnTransport] : networkNames[state.network] || 'FrameRoom');
      const unsaved = state.phase === 'setup' && state.lanTemporary && !vpnActive() && !lanAllowed() ?
        'Не удалось сохранить выбор. Локальная связь при VPN выключена только до закрытия окна.' : '';
      note('setupNote',state.error || unsaved || state.notice,!!(state.error || unsaved));
      if (state.phase !== previousPhase) {
        if (state.phase !== 'ticket') qr('');
        if (state.phase !== 'confirm' && state.phase !== 'waiting') $('digits').replaceChildren();
        if (state.phase !== 'setup') $('ticket').value = '';
        $('welcome').scrollTop = 0;
        previousPhase = state.phase;
      }
      welcome();
      tick();
    }

    if(!silent)dialog.showModal();
    unsubscribe = api.observe(render);
    // Render calls tick too. Only poll from the timer so an offline
    // roomInit response cannot recursively trigger another request.
    let polls = 0;
    timer = setInterval(() => {
      tick();
      if ($('networkLog').open && state.platform === 'android') api.usbStatus(true);
      if (state.platform === 'windows' && state.phase === 'setup' && dialog.open && !document.hidden &&
          ++polls >= (state.candidates?.length ? 5 : 2)) {
        polls = 0;
        api.refresh();
      }
    },1000);
    return {destroy,details(){
      if (!closed && state.peer && !$('details').open) {
        details();
        $('details').showModal();
      }
    }};
  };
})();
