// sw.js: lets the app install and open without a network. Network first, so a deploy shows up on the next load; the cache is only the fallback.
// The relay and local bridges (/o, /health, /oc, /mail) are never cached.
const CACHE = 'eodb-shell-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const own = u.origin === self.location.origin;
  if (!own && u.hostname !== 'cdn.jsdelivr.net') return;
  if (own && /^\/(o|oc|mail|health|pair)(\/|$)/.test(u.pathname)) return;   // regex-ok: path
  e.respondWith(fetch(r).then((res) => { if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(r, copy))); } return res; })
    .catch(async () => (await caches.match(r, { ignoreSearch: r.mode === 'navigate' })) || Response.error()));
});
