// in.js: put first in each page of an app that runs on another of the person's devices. What a worker cannot answer for is done here: the page's sockets and the cookies its script may see.
// Typed gap: a socket opened inside a web worker of the app.
(() => {
  'use strict';
  let door = window; while (door !== door.parent) { door = door.parent; try { if (door.location.pathname === '/__foldbase/') break; } catch (e) { return; } } if (door === window) return;
  const ask = (m, port) => door.postMessage(m, location.origin, [port]);
  // ---- cookies ----
  const jar = new Map(), fill = (t) => { jar.clear(); for (const p of String(t).split('; ')) { const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); } }; fill(decodeURIComponent(document.currentScript.dataset.c || ''));
  Object.defineProperty(document, 'cookie', { configurable: true, get: () => [...jar].map(([k, v]) => k + '=' + v).join('; '), set(line) { const parts = String(line).split(';'), i = parts[0].indexOf('='); if (i < 1) return; const k = parts[0].slice(0, i).trim(), v = parts[0].slice(i + 1).trim(), low = parts.slice(1).map((x) => x.trim().toLowerCase()), age = low.find((x) => x.startsWith('max-age=')), exp = low.find((x) => x.startsWith('expires=')); if (age ? Number(age.slice(8)) <= 0 : exp && Date.parse(exp.slice(8)) <= Date.now()) jar.delete(k); else jar.set(k, v); ask({ cookie: String(line) }, new MessageChannel().port2); } });
  const SW = navigator.serviceWorker; if (SW) { SW.addEventListener('message', (e) => { if (e.data && typeof e.data.cookies === 'string') { fill(e.data.cookies); e.stopImmediatePropagation(); } }); SW.startMessages(); SW.register = () => SW.getRegistration('/'); }   // the app's own worker would take this one's place
  // ---- sockets ----
  const Real = window.WebSocket;
  class Far extends EventTarget {
    constructor(u, protocols = []) {
      super(); this.url = u.href; this.protocol = ''; this.extensions = ''; this.readyState = 0; this.bufferedAmount = 0; this.binaryType = 'blob'; const ch = new MessageChannel(), say = (e) => { this.dispatchEvent(e); const f = this['on' + e.type]; if (typeof f === 'function') f.call(this, e); }; this._p = ch.port1;
      this._shut = (code) => { if (this.readyState === 3) return; const early = this.readyState === 0; this.readyState = 3; if (early) say(new Event('error')); say(new CloseEvent('close', { code, reason: '', wasClean: !early && code !== 1006 })); ch.port1.close(); };
      ch.port1.onmessage = ({ data: m }) => { if (m.open) { if (this.readyState) return; this.readyState = 1; this.protocol = m.protocol || ''; say(new Event('open')); } else if (m.message !== undefined) { if (this.readyState === 1) say(new MessageEvent('message', { data: typeof m.message === 'string' || this.binaryType === 'arraybuffer' ? m.message : new Blob([m.message]), origin: u.origin })); } else if (m.closed) this._shut(m.closed); };
      ask({ ws: { path: u.pathname + u.search, protocols: [].concat(protocols), host: u.host, secure: u.protocol === 'wss:', headers: { origin: location.origin, 'user-agent': navigator.userAgent } } }, ch.port2);
    }
    send(d) { if (this.readyState === 0) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError'); if (this.readyState !== 1) return; if (d instanceof Blob) { d.arrayBuffer().then((b) => this._p.postMessage({ message: b })); return; } this._p.postMessage({ message: typeof d === 'string' ? d : ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0) }); }
    close() { if (this.readyState > 1) return; this._p.postMessage({ close: true }); this.readyState = this.readyState || 2; setTimeout(() => this._shut(1000), 0); }
  }
  window.WebSocket = new Proxy(Real, { construct(T, [url, protocols]) { const u = new URL(url, location.href.replace(/^http/, 'ws')); if (u.protocol === 'http:') u.protocol = 'ws:'; if (u.protocol === 'https:') u.protocol = 'wss:'; return u.host === location.host ? new Far(u, protocols) : protocols === undefined ? new T(url) : new T(url, protocols); } });   // regex-ok: an address's scheme
  Object.assign(Far.prototype, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
})();
