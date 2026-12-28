// Included only in the Android APK, before the client. The native port is transferred
// directly to this top-level document. No Java objects are exposed to pages or frames.
(() => {
  'use strict';
  if (window !== top || location.href !== 'https://appassets.androidplatform.net/') return;
  let port;
  const pending = [];
  Object.defineProperty(window, 'MeshAndroid', {value: Object.freeze({
    postMessage(value) {
      if (typeof value !== 'string' || value.length > 270000) return;
      if (!port) {
        if (pending.length < 8) pending.push(value);
        return;
      }
      port.postMessage(value);
    }
  })});
  function attach(event) {
    if (port || event.data !== 'FrameRoomMesh/1' || event.ports.length !== 1) return;
    port = event.ports[0];
    window.removeEventListener('message', attach);
    for (const value of pending.splice(0)) port.postMessage(value);
  }
  window.addEventListener('message', attach);
})();
