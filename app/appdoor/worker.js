// worker.js: answers every request of an app that runs on another of the person's devices. It asks the outer page (door.js), which asks Foldbase, which asks that device over the sealed line.
// The other device may be on the far side of the world, so what an app says may be kept is kept here (Cache), and what may have changed is asked about by its mark (ETag), not fetched again.
'use strict';
const KEPT = 'app-1', NONE = [204, 205, 304], CARRY = 'x-foldbase-until';
self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { const u = new URL(e.request.url); if (u.origin !== self.location.origin || u.pathname.startsWith('/__foldbase/')) return; e.respondWith(answer(e, u).catch((x) => new Response(String(x && x.message || 'No answer.'), { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } }))); });

const door = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname === '/__foldbase/');
/** how long an answer may be used without asking: ms, 0 to ask each time, -1 never to keep it */
function keepFor(h) { const c = (h.get('cache-control') || '').toLowerCase(); if (c.includes('no-store') || h.get('vary') === '*') return -1; if (c.includes('no-cache')) return 0; const m = /max-age=(\d+)/.exec(c); if (m) return Number(m[1]) * 1000; const x = Date.parse(h.get('expires') || ''); return x ? Math.max(0, x - Date.now()) : h.get('etag') || h.get('last-modified') ? 0 : -1; }   // regex-ok: a header's format

async function answer(e, u) {
  const q = e.request, page = q.mode === 'navigate' || ['document', 'iframe', 'frame'].includes(q.destination), plain = q.method === 'GET' && !page && !q.headers.has('range') && !['no-store', 'reload'].includes(q.cache), store = plain ? await caches.open(KEPT) : null, had = store && await store.match(u.href);
  if (had && Number(had.headers.get(CARRY)) > Date.now() && q.cache !== 'no-cache') return had;
  const headers = {}; for (const [k, v] of q.headers) headers[k] = v; if (had) { if (had.headers.get('etag')) headers['if-none-match'] = had.headers.get('etag'); else if (had.headers.get('last-modified')) headers['if-modified-since'] = had.headers.get('last-modified'); }
  if (!['GET', 'HEAD'].includes(q.method)) headers.origin = u.origin; if (q.referrer.startsWith('http')) headers.referer = q.referrer; if (page) headers['sec-fetch-mode'] = 'navigate';
  const body = ['GET', 'HEAD'].includes(q.method) ? null : await q.arrayBuffer(), to = await door(); if (!to) return new Response('Open this app from Foldbase.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const ch = new MessageChannel(), port = ch.port1; let first, no, pour = null, over = false; const head = new Promise((a, b) => { first = a; no = b; });
  const stream = new ReadableStream({ start(c) { pour = c; }, pull() { port.postMessage('more'); }, cancel() { over = true; port.postMessage('stop'); port.close(); } }, { highWaterMark: 4 });
  port.onmessage = ({ data: m }) => { if (m.head) first(m.head); else if (m.data) { if (!over) pour.enqueue(new Uint8Array(m.data)); } else if (m.end) { if (!over) { over = true; pour.close(); } port.close(); } else if (m.stop !== undefined) { no(new Error(m.stop || 'No answer.')); if (!over) { over = true; try { pour.error(new Error(m.stop)); } catch (x) { /* closed */ } } port.close(); } };
  q.signal.addEventListener('abort', () => { if (!over) { over = true; try { pour.error(new DOMException('Aborted', 'AbortError')); } catch (x) { /* closed */ } port.postMessage('stop'); } });
  to.postMessage({ http: { method: q.method, path: u.pathname + u.search, headers, size: body ? body.byteLength : -1, host: u.host, secure: u.protocol === 'https:' }, body }, body ? [ch.port2, body] : [ch.port2]);
  const a = await head, h = new Headers(); for (const [k, v] of a.headers) { if (['x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'content-length', 'strict-transport-security'].includes(k)) continue; try { h.append(k, v); } catch (x) { /* not a header a page can have */ } }
  const csp = a.headers.filter(([k]) => k === 'content-security-policy').map(([, v]) => v.split(';').filter((x) => !x.trim().toLowerCase().startsWith('frame-ancestors')).join(';')); for (const c of csp) h.append('content-security-policy', c);
  if (!page && a.cookies !== undefined && e.clientId) { const c = await self.clients.get(e.clientId); if (c) c.postMessage({ cookies: a.cookies }); }
  if (a.status === 304 && had) { const k = new Headers(had.headers), ms = keepFor(h); k.set(CARRY, String(Date.now() + Math.max(0, ms))); const b = await had.arrayBuffer(); e.waitUntil(store.put(u.href, new Response(b.slice(0), { status: 200, headers: k }))); return new Response(b, { status: 200, headers: k }); }
  if (a.status >= 300 && a.status < 400 && h.get('location')) { let to2 = h.get('location'); try { to2 = new URL(to2, u).href; } catch (x) { to2 = u.href; } return Response.redirect(to2, a.status === 300 || a.status > 308 ? 302 : a.status === 304 ? 302 : a.status); }
  let out = NONE.includes(a.status) ? null : stream; if (!out) port.postMessage('stop');
  if (out && (h.get('content-encoding') || '').toLowerCase() === 'gzip') { out = out.pipeThrough(new DecompressionStream('gzip')); h.delete('content-encoding'); }
  if (out && page && (h.get('content-type') || '').toLowerCase().startsWith('text/html')) { const n = csp.map((c) => /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(c)).find(Boolean); out = out.pipeThrough(within('<script src="/__foldbase/in.js"' + (n ? ' nonce="' + n[1] + '"' : '') + ' data-c="' + encodeURIComponent(a.cookies || '') + '"></script>')); }   // regex-ok: a nonce's format
  const r = new Response(out, { status: a.status, headers: h }), ms = a.status === 200 && store ? keepFor(h) : -1;
  if (ms >= 0) { const k = new Headers(h); k.set(CARRY, String(Date.now() + ms)); const c = r.clone(); e.waitUntil(store.put(u.href, new Response(c.body, { status: 200, headers: k })).catch(() => {})); }
  return r;
}
/** our line put after the page's doctype: before it, the browser would draw the page by the old rules */
function within(tag) {
  let held = new Uint8Array(0), done = false; const put = (c) => { const t = new TextDecoder('latin1').decode(held), at = /^(?:\u00ef\u00bb\u00bf)?(?:\s+|<!--[\s\S]*?-->|<!doctype[^>]*>)*/i.exec(t)[0].length; c.enqueue(held.slice(0, at)); c.enqueue(new TextEncoder().encode(tag)); c.enqueue(held.slice(at)); done = true; };   // regex-ok: the start of an HTML file
  return new TransformStream({ transform(b, c) { if (done) return c.enqueue(b); const n = new Uint8Array(held.length + b.length); n.set(held); n.set(b, held.length); held = n; if (held.length >= 1024) put(c); }, flush(c) { if (!done) put(c); } });
}
