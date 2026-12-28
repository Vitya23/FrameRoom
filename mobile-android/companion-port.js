// Loaded before the signed client's scripts. Only the top-level app document
// receives the transferred port. There is no Java object exposed to JS.
(() => {
  'use strict';
  if (window !== top || location.href !== 'https://appassets.androidplatform.net/') return;
  let port, generation = 0, lease = 0, guarded = false;
  let pendingScan, pendingMic = false;
  const pending = [], tracks = new Set();
  function stop() {
    generation++;
    lease = 0;
    pendingMic = false;
    for (const track of tracks) track.stop();
    tracks.clear();
  }

  // WebView may remember an earlier AUDIO_CAPTURE grant for this document.
  // Require one new foreground button action for every capture, including retries.
  const devices = navigator.mediaDevices;
  if (devices && typeof devices.getUserMedia === 'function') {
    const capture = devices.getUserMedia.bind(devices);
    const once = async constraints => {
      if (!lease || performance.now() > lease || document.hidden || !constraints?.audio || constraints.video)
        throw new DOMException('Microphone unavailable', 'NotAllowedError');
      lease = 0;
      const attempt = generation;
      const stream = await capture({audio:constraints.audio, video:false});
      if (attempt !== generation || document.hidden) {
        for (const track of stream.getTracks()) track.stop();
        throw new DOMException('Capture cancelled', 'AbortError');
      }
      for (const track of stream.getTracks()) {
        tracks.add(track);
        track.addEventListener('ended', () => tracks.delete(track), {once:true});
      }
      return stream;
    };
    try {
      for (const name of ['getUserMedia', 'webkitGetUserMedia']) {
        if (name in navigator) Object.defineProperty(navigator, name, {value:undefined});
      }
      Object.defineProperty(Object.getPrototypeOf(devices), 'getUserMedia', {
        value:once, writable:false, configurable:false
      });
      guarded = devices.getUserMedia === once;
    } catch { /* If the guard cannot be installed, native audio stays disabled. */ }
  }
  window.addEventListener('pagehide', () => { pendingScan = null; stop(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stop(); return; }
    // The Android activity may have focus before Chromium publishes visibility.
    if (pendingMic) {
      pendingMic = false;
      deliver({type:'mic',ok:lease > performance.now()});
    }
    if (pendingScan) {
      const result = pendingScan;
      pendingScan = null;
      deliver(result);
    }
  });

  function deliver(event) {
    if (typeof window.FrameConnectEvent === 'function') window.FrameConnectEvent(event);
  }
  Object.defineProperty(window, 'MeshAndroid', {value:Object.freeze({
    postMessage(value) {
      if (typeof value !== 'string' || value.length > 40000) return;
      let op;
      try { op = JSON.parse(value)?.op; } catch { return; }
      if (op === 'roomMicStop') stop();
      if (op === 'roomMic' && (!guarded || !navigator.userActivation?.isActive || document.hidden)) {
        queueMicrotask(() => deliver({type:'mic',ok:false}));
        return;
      }
      if (!port) {
        if (pending.length < 8) pending.push(value);
        return;
      }
      port.postMessage(value);
    }
  })});

  function attach(e) {
    if (port || e.data !== 'FrameRoomCompanion/1' || e.ports.length !== 1) return;
    port = e.ports[0];
    window.removeEventListener('message',attach);
    port.onmessage = message => {
      const event = JSON.parse(message.data);
      if (event.type === 'stopCapture') { stop(); return; }
      if (event.type === 'scan' && document.hidden) { pendingScan = event; return; }
      if (event.type === 'mic') {
        stop();
        if (event.ok && guarded) {
          lease = performance.now() + 12000;
          if (document.hidden) { pendingMic = true; return; }
        } else event.ok = false;
      }
      if (event.type === 'background') stop();
      deliver(event);
    };
    for (const request of pending.splice(0)) port.postMessage(request);
  }
  window.addEventListener('message',attach);
})();
