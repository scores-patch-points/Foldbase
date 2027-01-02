// sw.js (scope native/): what her workers ask, and only that. It gives them her program files from this device, carries their waiting calls (__sys) to the one kernel worker, and keeps the app's own files they load.
let port = null, n = 0, asked = null; const wait = new Map(), queue = [];
addEventListener('install', () => skipWaiting()); addEventListener('activate', (e) => e.waitUntil(clients.claim()));
addEventListener('message', (e) => { if (!e.data.port) return; port = e.data.port; port.onmessage = ({ data }) => { wait.get(data.id)?.(data.body); wait.delete(data.id); }; for (const q of queue.splice(0)) q(); asked = null; });
// a worker that is stopped between sayings forgets its line to the kernel: the page is asked for it again
async function line() {
  if (port) return;
  asked ??= clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((all) => all.forEach((c) => c.postMessage({ elinor: 'line' })));
  await new Promise((ok) => queue.push(ok));
}
const BASE = new URL('./', location.href).pathname;
// the headers a page whose workers share memory asks of every worker it starts (elinor/sw.js says why)
const own = (r) => { const h = new Headers(r.headers); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
async function code(p) {
  const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('elinor'), h = await (await top.getDirectoryHandle('code')).getFileHandle(encodeURIComponent(p));
  return new Response(await h.getFile(), { headers: { 'content-type': 'text/javascript' } });
}
addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (u.origin !== location.origin) return;
  if (u.pathname === BASE + '__sys') return e.respondWith((async () => { const id = ++n, body = await r.arrayBuffer(); await line(); const back = new Promise((ok) => wait.set(id, ok)); port.postMessage({ id, body }, [body]); return new Response(await back); })());
  if (r.method !== 'GET') return;
  if (u.pathname.startsWith(BASE + 'inst/')) return e.respondWith(code('/inst/' + decodeURIComponent(u.pathname.slice(BASE.length + 5))).then(own, () => new Response(null, { status: 404 })));
  e.respondWith((async () => { let got; try { got = await fetch(r, { cache: 'no-cache' }); } catch (err) { const kept = await caches.open('elinor-native').then((c) => c.match(r)).catch(() => null); if (kept) return own(kept); throw err; } if (got.ok) { const copy = got.clone(); e.waitUntil(caches.open('elinor-native').then((c) => c.put(r, copy)).catch(() => {})); /* no room is no reason to fail */ } return got.status === 200 ? own(got) : got; })());
});
