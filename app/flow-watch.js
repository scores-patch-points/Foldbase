/* What this page itself sends and takes: every request, live line and direct line to another device, counted by address for Heimdall. The page's first script, so that nothing is opened before it.
   Only the address, how often and how much: never a page, a question or a word of what went. The call itself is passed on as it was.
   WHAT IT DOES NOT SEE, and Heimdall's screen says: a live line opened inside a background worker (none of ours opens one), other programs, and how big an answer was where the other side does not say (it is then `u`, not known). */
'use strict';
const FLOW = (() => {
  const rows = [], W = window, raw = W.fetch.bind(W), here = location.host;
  const add = (host, dir, what, bytes) => { const u = bytes == null, r = rows.find((x) => x.host === host && x.dir === dir && x.what === what); if (r) { r.n++; r.bytes += bytes || 0; if (u) r.u = true; } else rows.push({ host, dir, what, ok: true, n: 1, bytes: bytes || 0, ...(u ? { u: true } : {}) }); };
  const hostOf = (u) => { try { const x = new URL(u, document.baseURI); return ['http:', 'https:', 'ws:', 'wss:'].includes(x.protocol) ? (x.host === here ? 'Foldbase\u2019s own address' : x.host) : null; } catch (e) { return null; } };
  const sizeOf = (b) => (b == null ? 0 : typeof b === 'string' ? b.length : b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? b.byteLength : b instanceof Blob ? b.size : b instanceof URLSearchParams ? String(b).length : null);
  const said = (h) => (h == null || h === '' ? null : Number(h) || 0), safe = (f) => { try { f(); } catch (e) { /* watching never stops the call */ } };
  W.fetch = function (input, init) {
    let host = null; safe(() => { host = hostOf(input instanceof Request ? input.url : String(input)); if (host) add(host, 'Out', 'a request', init && init.body !== undefined ? sizeOf(init.body) : input instanceof Request && input.body ? null : 0); });
    const p = raw(input, init); if (host) p.then((r) => safe(() => add(host, 'In', 'an answer', said(r.headers.get('content-length')))), () => {}); return p;
  };
  const X = XMLHttpRequest.prototype, open = X.open, send = X.send, at = new WeakMap();
  X.open = function (m, u, ...more) { safe(() => at.set(this, hostOf(u))); return open.call(this, m, u, ...more); };
  X.send = function (b) { const host = at.get(this); if (host) { safe(() => add(host, 'Out', 'a request', sizeOf(b))); this.addEventListener('load', (e) => safe(() => add(host, 'In', 'an answer', e.loaded)), { once: true }); } return send.call(this, b); };
  const S = W.WebSocket; W.WebSocket = class WebSocket extends S {
    constructor(u, p) { super(u, ...(p === undefined ? [] : [p])); const host = hostOf(u); if (!host) return; safe(() => { at.set(this, host); add(host, 'Out', 'a live line opened', 0); this.addEventListener('message', (e) => safe(() => add(host, 'In', 'over a live line', sizeOf(e.data)))); }); }
    send(d) { const host = at.get(this); if (host) safe(() => add(host, 'Out', 'over a live line', sizeOf(d))); return super.send(d); }
  };
  if (W.EventSource) { const E = W.EventSource; W.EventSource = class EventSource extends E { constructor(u, o) { super(u, o); const host = hostOf(u); if (host) safe(() => add(host, 'Out', 'a live line opened', 0)); } }; }
  if (navigator.sendBeacon) { const b = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, d) => { const host = hostOf(u); if (host) safe(() => add(host, 'Out', 'a request', sizeOf(d))); return b(u, d); }; }
  const D = W.RTCDataChannel && W.RTCDataChannel.prototype; if (D) {   // straight to another device: who it is, is known to the engine and not here
    const go = D.send, peer = 'another device, directly', heard = new WeakSet(), hear = (c) => { if (heard.has(c)) return; heard.add(c); c.addEventListener('message', (e) => safe(() => add(peer, 'In', 'over a direct line', sizeOf(e.data)))); };
    D.send = function (d) { safe(() => { hear(this); add(peer, 'Out', 'over a direct line', sizeOf(d)); }); return go.call(this, d); };
    const P = W.RTCPeerConnection.prototype, make = P.createDataChannel; P.createDataChannel = function (...a) { const c = make.apply(this, a); safe(() => hear(c)); return c; };
    const Q = W.RTCPeerConnection; W.RTCPeerConnection = class RTCPeerConnection extends Q { constructor(...a) { super(...a); this.addEventListener('datachannel', (e) => safe(() => hear(e.channel))); } };
  }
  safe(() => new PerformanceObserver((l) => { for (const r of l.getEntries()) if (!['fetch', 'xmlhttprequest', 'beacon'].includes(r.initiatorType)) safe(() => { const host = hostOf(r.name); if (host) add(host, 'In', r.initiatorType === 'iframe' ? 'a page' : r.initiatorType === 'img' ? 'a picture' : 'a file', r.transferSize || (r.decodedBodySize ? 0 : null)); }); }).observe({ type: 'resource', buffered: true }));
  // what the offline helper and the background workers fetched (sw.js). One window of all that are open takes it, so that it is counted once
  safe(() => { const line = new BroadcastChannel('foldbase-flow'); navigator.locks.request('foldbase-flow', () => new Promise(() => { line.onmessage = (e) => { const m = e.data || {}; if (!Array.isArray(m.rows)) return; line.postMessage({ got: m.id }); for (const f of m.rows.slice(0, 300)) { const r = rows.find((x) => x.host === f.host && x.dir === f.dir && x.what === f.what); if (r) { r.n += f.n; r.bytes += f.bytes; if (f.u) r.u = true; } else rows.push({ ...f }); } }; line.postMessage({ ask: true }); })).catch(() => {}); });
  return { rows, raw };
})();

/* ---- keeping it: in the person's own account log, which nobody they share a space with can read; on this device alone until there is one. Each entry an update of the one before it ---- */
const FLOW_KEEP = 'foldbase-flow-rows', FLOW_SAID = new Map(); let FLOW_DAY = 0;
const flowHeld = () => { try { const L = JSON.parse(localStorage.getItem(FLOW_KEEP) || '[]'); return Array.isArray(L) ? L : []; } catch (e) { return []; } };
function flowKeep(app, name, rows) {
  const L = flowHeld(); L.push({ ts: Date.now(), app, name, rows }); const E = typeof acctEngine === 'function' ? acctEngine() : null;
  if (E && !E.mirror) while (L.length) { const { ts, app: a, name: nm, rows: r } = L[0]; if (!appWrite(a, 'flow', { name: nm, rows: r, when: ts }, E)) break; L.shift(); }
  try { localStorage.setItem(FLOW_KEEP, JSON.stringify(L.slice(-500))); } catch (e) { /* no room: what was seen is still on the screen today */ }   // typed gap: 500 is set by hand
}
/** Writing is itself traffic. So a count is written when it is new today, or has doubled since it was last written, and never for each call: the record cannot feed itself. */
function flowTick() {
  const day = new Date().toDateString(); if (day !== FLOW_DAY) { FLOW_DAY = day; FLOW_SAID.clear(); } const key = (r) => r.host + '\n' + r.dir + '\n' + r.what;
  if (!FLOW.rows.some((r) => r.n >= (FLOW_SAID.get(key(r)) || 1))) return; const rows = FLOW.rows.splice(0); for (const r of rows) FLOW_SAID.set(key(r), (FLOW_SAID.get(key(r)) || 0) + r.n); flowKeep('foldbase', 'Foldbase', rows);
}
/** everything Heimdall can show of it: kept in the account, waiting on this device, and counted since */
function flowEntries() {
  const E = acctEngine(), me = ENGINE.writer, one = (id, ts, body) => ({ id, op: 'app=', ts, writer: me, ok: true, body: { k: 'flow', ...body } });
  return [...(E ? E.view().filter((e) => e.op === 'app=' && e.body && e.body.k === 'flow').map((e) => (e.body.when ? { ...e, ts: Math.min(e.ts, e.body.when) } : e)) : []), ...flowHeld().map((r, i) => one('held ' + i, r.ts, r)), ...(FLOW.rows.length ? [one('now', Date.now(), { app: 'foldbase', name: 'Foldbase', rows: FLOW.rows })] : [])];
}
if (typeof setInterval === 'function') setInterval(() => { try { if (typeof ENGINE !== 'undefined' && ENGINE && typeof appWrite === 'function') flowTick(); } catch (e) { /* the next one */ } }, 5000);
