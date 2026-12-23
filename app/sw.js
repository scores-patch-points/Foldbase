// sw.js: the app installs, opens without a network, updates itself, and can be held on an earlier version.
// Normally: network first, so a deploy shows up on the next load; the cache is the fallback when the network fails or stalls.
// Held on a version (see versions.html): the page is served from the copy of that commit fetched from GitHub. This worker is always the
// current one, and on a step back versions.html is not held, so there is always a way forward again. An approved copy (signed releases) holds everything,
// its versions page and release check included: the host's word alone must not change what checks the signatures.
// The relay and local bridges (/o, /health, /about, /oc, /mail, /pair) are never cached.
const CACHE = 'eodb-shell-2', PIN = 'eodb-pin';
const SHELL = ['./', './versions.html', './versions.mjs', './release.mjs', './screen.mjs', './offline.html', './offline/page.mjs', './offline/qr.mjs', './offline/base45.mjs', './offline/fountain.mjs', './offline/pack.mjs', './offline/modem.mjs', './offline/rs.mjs', './net.mjs', './relay-work.mjs', './commons-cover.mjs', './keys/def-ground/box.mjs', './keys/ins-figure/envelope.mjs', './vendor/pharos/core.mjs', './vendor/qrcode.js', './vendor/jsqr/jsQR.js', './ai-doors.mjs', './remote-chat.mjs', './commons-ledger.mjs', './manifest.webmanifest', './icon-192.png',
  './styles/00-tokens.css', './styles/01-base.css', './styles/10-shell.css', './styles/11-overlays.css', './styles/20-controls.css', './styles/21-lists.css', './styles/30-home.css', './styles/31-documents.css', './styles/32-data.css', './styles/33-notes.css', './styles/34-media.css', './styles/35-chat.css', './styles/36-mail.css', './styles/37-browse.css', './styles/38-devices.css', './styles/39-settings.css', './styles/40-website.css', './styles/41-portals.css', './styles/90-utilities.css'];
// the way back is never held on a version. A host may serve versions.html as /versions (Cloudflare redirects it), so both are named.
const WAY_BACK = /^\/(versions(\.html|\.mjs)?|release\.mjs|sw\.js)$/;   // regex-ok: path
// a response that arrived through a redirect cannot answer a page load later: keep its content without that mark
const plain = async (res) => (res.redirected ? new Response(await res.blob(), { status: res.status, headers: res.headers }) : res);
const STALL_MS = 6000;   // typed gap: how long a silent server is waited for before the cached copy opens
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map(async (p) => { const r = await fetch(p, { cache: 'no-cache' }); if (r.ok) await c.put(p, await plain(r)); })))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('eodb-shell-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
const VERSIONS_PAGE = /^\/versions(\.html)?$/;   // regex-ok: path
// is this request for the way back? On a step back: the versions page, and what that page itself loads. The same files asked for by the held app stay held.
async function wayBack(e, path) {
  if (!WAY_BACK.test(path)) return false;
  if (VERSIONS_PAGE.test(path) || path === '/sw.js') return true;
  const from = e.clientId && await self.clients.get(e.clientId);
  return !!from && VERSIONS_PAGE.test(new URL(from.url).pathname);
}
async function pinned() { try { const r = await (await caches.open(PIN)).match('/__pin'); const p = r && await r.json(); return p && /^[0-9a-f]{40}$/.test(p.sha) ? p : null; } catch (e) { return null; } }   // regex-ok: commit id
async function held(pin, path, navigate) {
  const c = await caches.open(`eodb-v-${pin.sha}`);
  const hit = await c.match(VERSIONS_PAGE.test(path) ? '/versions.html' : navigate || path === '/' ? '/index.html' : path);
  if (!hit) return new Response('not part of this version', { status: 404 });
  if (!navigate || pin.kept) return hit;   // kept: the everyday held copy, not a step back, so no warning bar
  const when = String(pin.at || '').slice(0, 10).replace(/[^0-9-]/g, '');   // regex-ok: date
  const bar = `<a href="/versions.html" style="position:fixed;left:8px;right:8px;top:env(safe-area-inset-top,0);z-index:2147483647;background:#f0b429;color:#141416;font:600 13px system-ui;text-align:center;padding:6px;border-radius:0 0 8px 8px;text-decoration:none">Earlier version (${when} ${pin.sha.slice(0, 7)}). Tap to change or return to the latest.</a>`;
  return new Response(`${await hit.text()}\n${bar}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
async function fresh(r, e) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), STALL_MS);
  const cached = async () => (await caches.match(r, { ignoreSearch: r.mode === 'navigate' })) || (new URL(r.url).pathname === '/versions' ? caches.match('./versions.html') : undefined);
  try {
    // our own files are always asked about again: a host may say they stay good for some minutes (GitHub Pages says ten), and a new build must show on the next load
    const again = new URL(r.url).origin === self.location.origin ? { cache: 'no-cache' } : {};
    const res = await fetch(r, { ...again, ...((await cached()) ? { signal: stop.signal } : {}) });   // give up early only when there is something to fall back to
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(async (c) => c.put(r, await plain(copy)))); }
    else if (res.status >= 500) return (await cached()) || res;
    return res;
  } catch (err) { return (await cached()) || (r.mode === 'navigate' && await caches.match('./index.html')) || Response.error(); }
  finally { clearTimeout(t); }
}
// A video that lives on another device: /media/<device>/<id>. The player asks for byte ranges; the page that is playing fetches them over its
// connection to that device. Nothing here is ever cached.
const MEDIA = /^\/media\/([0-9a-f]{8})\/([\w-]{1,64})$/, PIECE = 1024 * 1024;   // regex-ok: path
// These bytes, and what they are said to be, come from another device, and this answer comes from the app's own address: one that a browser opened as a page (text/html, image/svg+xml,
// anything +xml) would run that device's script as the app. So they go only to a player or to code that reads bytes, never to a page load or a script, under a type from this list
// or none, and marked so that they could run nothing even if they were opened.
const PLAYABLE = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-matroska', 'video/x-m4v', 'video/x-msvideo', 'video/mpeg', 'video/mp2t', 'video/3gpp',
  'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/opus', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/flac', 'audio/x-flac', 'audio/aiff', 'audio/x-aiff', 'audio/x-caf', 'audio/3gpp',
  'application/ogg', 'application/mp4']);
const typeFor = (mime) => { if (!mime) return 'video/mp4'; const t = String(mime).split(';')[0].trim().toLowerCase(); return PLAYABLE.has(t) ? t : 'application/octet-stream'; };
const INERT = { 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" };
async function media(e, server, id) {
  if (e.request.mode === 'navigate' || !['', 'video', 'audio'].includes(e.request.destination || '')) return new Response('a video plays in the app, it does not open as a page', { status: 403, headers: INERT });
  const client = await self.clients.get(e.clientId); if (!client) return new Response('no player', { status: 502, headers: INERT });
  const m = /bytes=(\d+)-(\d*)/.exec(e.request.headers.get('range') || ''), start = m ? +m[1] : 0, end = Math.min(m && m[2] ? +m[2] + 1 : start + PIECE, start + PIECE);   // regex-ok: HTTP range
  const answer = await new Promise((res) => { const ch = new MessageChannel(), t = setTimeout(() => res({ error: 'timed out' }), 40000); ch.port1.onmessage = (x) => { clearTimeout(t); res(x.data); }; client.postMessage({ type: 'media-range', server, id, start, end }, [ch.port2]); });
  if (answer.error) return new Response(answer.error, { status: 502, headers: INERT });
  if (!Number.isSafeInteger(answer.size) || answer.size < 0) return new Response('that is not the size of anything', { status: 502, headers: INERT });
  if (start >= answer.size) return new Response(null, { status: 416, headers: { ...INERT, 'content-range': `bytes */${answer.size}` } });
  return new Response(answer.bytes, { status: 206, headers: { ...INERT, 'content-type': typeFor(answer.mime), 'content-range': `bytes ${start}-${start + answer.bytes.byteLength - 1}/${answer.size}`, 'accept-ranges': 'bytes', 'content-length': String(answer.bytes.byteLength), 'cache-control': 'no-store' } });
}
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const own = u.origin === self.location.origin;
  const video = own && MEDIA.exec(u.pathname); if (video) { e.respondWith(media(e, video[1], video[2])); return; }
  if (!own && u.hostname !== 'cdn.jsdelivr.net') return;
  if (own && /^\/(o|oc|mail|health|about|pair|reader)(\/|$)/.test(u.pathname)) return;   // regex-ok: path
  if (own && u.pathname === '/version.json') return;
  e.respondWith((async () => {
    if (own) { const pin = await pinned(); if (pin && (pin.kept || !(await wayBack(e, u.pathname)))) return held(pin, u.pathname, r.mode === 'navigate'); }
    return fresh(r, e);
  })());
});
