// door.js: the outer page at an app's own address. It holds no app and keeps nothing: it starts the worker that answers for the app, shows the app inside, and hands what the app asks for to the Foldbase page around it.
// Only Foldbase may be around it: `from` (the last is the Android app's own pages, an address no website can have). The app inside is at this same address and never at Foldbase's, so it cannot reach Foldbase's keys.
(async () => {
  'use strict';
  const here = location.hostname.endsWith('.localhost'), from = (o) => (here ? /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) && new URL(o).port === location.port : ['https://foldbase.org', 'https://www.foldbase.org', 'https://appassets.androidplatform.net'].includes(o));   // regex-ok: an origin
  if (parent === window) { document.addEventListener('DOMContentLoaded', () => { document.body.textContent = 'Open this app from Foldbase.'; }); return; }
  let out = null; const wait = [];
  const pass = (e) => { if (!e.ports[0]) return; if (out) out.postMessage(e.data, [e.ports[0]]); else wait.push(e); };
  addEventListener('message', (e) => {
    if (e.source === parent && from(e.origin) && e.data && e.data.foldbase === 'door' && e.ports[0]) {
      if (out) return; out = e.ports[0]; for (const w of wait.splice(0)) pass(w); const f = document.createElement('iframe'); f.title = String(e.data.name || ''); f.allow = 'clipboard-write; fullscreen'; f.src = new URL(String(e.data.path || '/'), location.origin).pathname; f.onload = () => out.postMessage({ shown: true }); document.body.append(f); f.focus(); return;
    }
    if (e.origin === location.origin && e.source !== parent) pass(e);   // a socket of the app's page (in.js)
  });
  navigator.serviceWorker.addEventListener('message', pass);
  try {
    const r = await navigator.serviceWorker.register('/__foldbase/worker.js', { scope: '/' }); await r.update().catch(() => {}); const w = r.installing || r.waiting;
    if (w) await new Promise((ok) => { const s = () => { if (w.state === 'activated' || w.state === 'redundant') ok(); }; w.addEventListener('statechange', s); s(); }); await navigator.serviceWorker.ready;
    parent.postMessage({ foldbase: 'ready' }, '*');   // says nothing but that this page is here
  } catch (e) { parent.postMessage({ foldbase: 'cannot', why: String(e && e.message || e).slice(0, 200) }, '*'); }
})();
