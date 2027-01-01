// traffic-page.js: every connection this page makes, for Heimdall's Network list. The first script of the page, so that nothing goes out before it. It stands where all of them pass: fetch, XMLHttpRequest,
// sendBeacon, WebSocket, EventSource and RTCPeerConnection, and the browser's own list of what else was loaded (pictures, sound, frames).
// Kept in this page's memory only, and never more than an address, how often and how much (traffic.mjs says the same of the server). Not seen here: what a page shown in a frame loads for itself.
'use strict';
(() => {
  let up = null; try { up = window.parent !== window && window.parent.EODB_TRAFFIC; } catch (e) { /* somebody else's page */ }
  const rows = up ? up.rows : new Map(), MOST = 1000;   // typed gap; past it the rest are counted together
  window.EODB_TRAFFIC = { rows, since: up ? up.since : Date.now() };
  const local = (h) => h === 'localhost' || h === '[::1]' || h.endsWith('.localhost') || /^127(\.\d+){3}$/.test(h);   // regex-ok: loopback addresses
  const row = (host, how, secure, dir) => {
    let key = ['page', dir || 'Out', host, how].join(' '); if (!rows.has(key) && rows.size >= MOST) { host = 'other addresses'; how = 'Several'; secure = null; key = 'page other'; }
    let r = rows.get(key); if (!r) rows.set(key, r = { key, host, who: 'Foldbase', dir: dir || 'Out', how, secure, local: local(host), n: 0, out: 0, in: 0, stopped: 0, sized: false, first: Date.now(), last: 0 }); r.last = Date.now(); return r;
  };
  const to = (url, how) => { try { const u = new URL(url, location.href); if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return null; const r = row(u.hostname, how, u.protocol === 'https:' || u.protocol === 'wss:'); r.n++; return r; } catch (e) { return null; } };
  const size = (b) => (b == null ? 0 : typeof b === 'string' ? b.length : b.byteLength || b.size || (b instanceof URLSearchParams ? String(b).length : 0));
  const moved = (r, side, n) => { if (r && n > 0) { r[side] += n; r.sized = true; r.last = Date.now(); } };
  const safe = (f) => { try { return f(); } catch (e) { return null; } };   // the record never stops what it records
  const len = (h) => Number(h) || 0;
  if (window.fetch) { const was = window.fetch; window.fetch = function (input, opts) {
    const r = safe(() => { const x = to(input && input.url ? input.url : String(input), 'Web'); moved(x, 'out', size(opts && opts.body)); return x; }), p = was.apply(this, arguments);
    p.then((a) => safe(() => moved(r, 'in', len(a.headers.get('content-length')))), () => { if (r) r.stopped++; }); return p; }; }
  if (window.XMLHttpRequest) { const P = XMLHttpRequest.prototype, open = P.open, send = P.send, at = new WeakMap();
    P.open = function (m, url) { at.set(this, String(url)); return open.apply(this, arguments); };
    P.send = function (b) { safe(() => { const r = to(at.get(this), 'Web'); moved(r, 'out', size(b)); this.addEventListener('load', (e) => moved(r, 'in', e.loaded)); this.addEventListener('error', () => { if (r) r.stopped++; }); }); return send.apply(this, arguments); }; }
  if (navigator.sendBeacon) { const was = navigator.sendBeacon; navigator.sendBeacon = function (url, b) { safe(() => moved(to(url, 'Web'), 'out', size(b))); return was.apply(navigator, arguments); }; }
  const wrap = (name, made) => { const C = window[name]; if (typeof C !== 'function') return; const P = new Proxy(C, { construct(T, a, N) { const x = Reflect.construct(T, a, N === P ? T : N); safe(() => made(x, a)); return x; } }); window[name] = P; };   // P, not window[name]: another script may wrap it again (flow-watch.js)
  wrap('WebSocket', (w, [url]) => { const r = to(url, 'WebSocket'), send = w.send; w.send = function (b) { safe(() => moved(r, 'out', size(b))); return send.apply(w, arguments); }; w.addEventListener('message', (e) => moved(r, 'in', size(e.data))); w.addEventListener('error', () => { if (r) r.stopped++; }); });
  wrap('EventSource', (_s, [url]) => to(url, 'Web'));
  wrap('RTCPeerConnection', (pc, [config]) => {
    for (const s of (config && config.iceServers) || []) for (const u of [].concat(s.urls || [])) { const h = String(u).split('?')[0].split(':'); if (h[1]) row(h[1], h[0].startsWith('turn') ? 'Relay' : 'Finding a way', null).n++; }
    let was = {}, told = false, timer = null;
    const look = async () => { const all = await pc.getStats(), by = new Map(); all.forEach((s) => by.set(s.id, s));
      for (const s of by.values()) if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') { const far = by.get(s.remoteCandidateId) || {}, r = row(far.address || far.ip || 'a device nearby', far.candidateType === 'relay' ? 'Through a relay' : 'Direct', true); if (!told) { told = true; r.n++; }
        const w = was[s.id] || { o: 0, i: 0 }; moved(r, 'out', s.bytesSent - w.o); moved(r, 'in', s.bytesReceived - w.i); was[s.id] = { o: s.bytesSent, i: s.bytesReceived }; } };
    const stop = () => { clearInterval(timer); timer = null; };
    pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'connected') { look().catch(() => {}); if (!timer) timer = setInterval(() => (pc.connectionState === 'closed' ? stop() : look().catch(() => {})), 5000); } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') stop(); });
  });
  safe(() => new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!['fetch', 'xmlhttprequest', 'beacon'].includes(e.initiatorType)) safe(() => moved(to(e.name, 'Web'), 'in', e.transferSize)); }).observe({ type: 'resource', buffered: true }));
})();
