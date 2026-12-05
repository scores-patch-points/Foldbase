// sw.js: the app installs, opens without a network, updates itself, and can be held on an earlier version.
// Normally: network first, so a deploy shows up on the next load; the cache is the fallback when the network fails or stalls.
// Held on a version (see versions.html): the page is served from the copy of that commit fetched from GitHub. This worker is always the
// current one, and versions.html is never held back, so there is always a way forward again.
// The relay and local bridges (/o, /health, /oc, /mail, /pair) are never cached.
const CACHE = 'eodb-shell-2', PIN = 'eodb-pin';
const SHELL = ['./', './versions.html', './versions.mjs', './manifest.webmanifest', './icon-192.png'];
// the way back is never held on a version. A host may serve versions.html as /versions (Cloudflare redirects it), so both are named.
const WAY_BACK = /^\/(versions(\.html|\.mjs)?|sw\.js)$/;   // regex-ok: path
// a response that arrived through a redirect cannot answer a page load later: keep its content without that mark
const plain = async (res) => (res.redirected ? new Response(await res.blob(), { status: res.status, headers: res.headers }) : res);
const STALL_MS = 6000;   // typed gap: how long a silent server is waited for before the cached copy opens
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map(async (p) => { const r = await fetch(p, { cache: 'no-cache' }); if (r.ok) await c.put(p, await plain(r)); })))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('eodb-shell-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
async function pinned() { try { const r = await (await caches.open(PIN)).match('/__pin'); const p = r && await r.json(); return p && /^[0-9a-f]{40}$/.test(p.sha) ? p : null; } catch (e) { return null; } }   // regex-ok: commit id
async function held(pin, path, navigate) {
  const c = await caches.open(`eodb-v-${pin.sha}`);
  const hit = await c.match(navigate || path === '/' ? '/index.html' : path);
  if (!hit) return new Response('not part of this version', { status: 404 });
  if (!navigate) return hit;
  const when = String(pin.at || '').slice(0, 10).replace(/[^0-9-]/g, '');   // regex-ok: date
  const bar = `<a href="/versions.html" style="position:fixed;left:8px;right:8px;top:env(safe-area-inset-top,0);z-index:2147483647;background:#f0b429;color:#141416;font:600 13px system-ui;text-align:center;padding:6px;border-radius:0 0 8px 8px;text-decoration:none">Earlier version (${when} ${pin.sha.slice(0, 7)}). Tap to change or return to the latest.</a>`;
  return new Response(`${await hit.text()}\n${bar}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
async function fresh(r, e) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), STALL_MS);
  const cached = async () => (await caches.match(r, { ignoreSearch: r.mode === 'navigate' })) || (new URL(r.url).pathname === '/versions' ? caches.match('./versions.html') : undefined);
  try {
    const res = await fetch(r, (await cached()) ? { signal: stop.signal } : undefined);   // give up early only when there is something to fall back to
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(async (c) => c.put(r, await plain(copy)))); }
    else if (res.status >= 500) return (await cached()) || res;
    return res;
  } catch (err) { return (await cached()) || (r.mode === 'navigate' && await caches.match('./index.html')) || Response.error(); }
  finally { clearTimeout(t); }
}
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const own = u.origin === self.location.origin;
  if (!own && u.hostname !== 'cdn.jsdelivr.net') return;
  if (own && /^\/(o|oc|mail|health|pair)(\/|$)/.test(u.pathname)) return;   // regex-ok: path
  if (own && u.pathname === '/version.json') return;
  e.respondWith((async () => {
    if (own && !WAY_BACK.test(u.pathname)) { const pin = await pinned(); if (pin) return held(pin, u.pathname, r.mode === 'navigate'); }
    return fresh(r, e);
  })());
});
