// term-ui.mjs: the browser half of the Foldbase terminal — talks to term-bridge.mjs over the same bridge key as OpenCode, feeds
// output through the small Screen (term-screen.mjs), and turns keyboard and paste into bytes. Browser-safe: fetch and DOM are
// passed in (defaults are the page's own), so the protocol and key mapping are testable with no browser.
//
//   termBase(ocCfg)        where /term is: the same host as a pocket OpenCode config (/oc -> /term), else this page's /term
//   bearerFor(ocCfg)       the server's key when the config is a bridge/pocket one (cookies speak for same-origin pages)
//   keyToBytes(event)      one keydown as terminal bytes (or null: leave it to the browser)
//   new Terminal({url, key, fetchImpl, onPaint, onExit, onStatus}) -> .status(), .start({cols,rows}), .send(text), .paste(text), .resize(), .close()
import { Screen } from './term-screen.mjs';

/** normalise a term address; an /oc address on another host is the same Foldbase server, and its terminal is /term there */
export function termBase(ocCfg, origin = '') {
  const u = String((ocCfg && ocCfg.url) || '');
  if (/\/oc\/?$/.test(u)) return u.replace(/\/+$/, '').replace(/\/oc$/, '/term');
  return '/term';
}
export const bearerFor = (ocCfg) => {
  const u = String((ocCfg && ocCfg.url) || '');
  return ocCfg && ocCfg.password && (ocCfg.bridge === true || /\/oc\/?$/.test(u)) ? ocCfg.password : '';
};

/** headers for a term request: the server's key when a pocket config carries one; same-origin pages send their cookie by default */
export function termHeaders(key, extra = {}) {
  const h = { 'ngrok-skip-browser-warning': '1', ...extra };
  if (key) h.authorization = 'Bearer ' + key;
  return h;
}

const ctrlByte = (k) => {
  const c = k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0;
  if (c >= 64 && c <= 95) return String.fromCharCode(c - 64);   // @A-Z[\]^_
  if (k === ' ') return '\x00';
  return null;
};

/** one keydown event, as bytes for the shell. Nothing for shortcuts meant for the browser (Cmd on a Mac, Ctrl+Shift+C/V). */
export function keyToBytes(e = {}) {
  const key = e.key;
  if (typeof key !== 'string' || !key) return null;
  if (e.metaKey) return null;
  if (e.ctrlKey && e.shiftKey && /^[cCvV]$/.test(key)) return null;
  if (e.ctrlKey && !e.altKey) {
    const b = ctrlByte(key);
    if (b !== null) return b;
  }
  const named = {
    Enter: '\r', Backspace: '\x7f', Tab: e.shiftKey ? '\x1b[Z' : '\t', Escape: '\x1b', Delete: '\x1b[3~',
    ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D',
    Home: '\x1b[H', End: '\x1b[F', PageUp: '\x1b[5~', PageDown: '\x1b[6~', Insert: '\x1b[2~',
    F1: '\x1bOP', F2: '\x1bOQ', F3: '\x1bOR', F4: '\x1bOS', F5: '\x1b[15~', F6: '\x1b[17~', F7: '\x1b[18~', F8: '\x1b[19~',
    F9: '\x1b[20~', F10: '\x1b[21~', F11: '\x1b[23~', F12: '\x1b[24~',
  };
  if (named[key] !== undefined) return named[key];
  if (key.length >= 1 && (key.length === 1 || key.codePointAt(0) > 0xffff)) return e.altKey ? '\x1b' + key : key;
  return null;
}

/** pasted text as terminal bytes: wrapped for bracketed paste when the program asked for it, line endings made carriage returns */
export function pasteBytes(text, bracketed = false) {
  const t = String(text == null ? '' : text).replace(/\r?\n/g, '\r');
  return bracketed ? '\x1b[200~' + t + '\x1b[201~' : t;
}

export class Terminal {
  constructor({ url = '/term', key = '', fetchImpl = (typeof fetch === 'function' ? fetch.bind(globalThis) : null), onPaint, onExit, onStatus, cursor = true } = {}) {
    this.url = String(url).replace(/\/+$/, '');
    this.pass = key || '';   // not `key`: that is what feeds it a keydown, and one of that name here hid it
    this.fetch = fetchImpl;
    this.onPaint = onPaint || (() => {});
    this.onExit = onExit || (() => {});
    this.onStatus = onStatus || (() => {});
    this.screen = new Screen(80, 24);
    this.id = null;
    this.closed = false;
    this.error = null;
    this._ctl = null;
    this._timer = null;
  }

  _dirty() {
    if (this._timer) return;
    const run = () => { this._timer = null; try { this.onPaint(this.screen.toHtml(), this.screen); } catch { /* page gone */ } };
    if (typeof setTimeout === 'function') this._timer = setTimeout(run, 16); else run();
  }
  flush() { if (this._timer) { clearTimeout(this._timer); this._timer = null; } try { this.onPaint(this.screen.toHtml(), this.screen); } catch { /* page gone */ } }

  async _json(path, init = {}) {
    const r = await this.fetch(this.url + path, { ...init, headers: termHeaders(this.pass, init.headers || {}) });
    let body = null; try { body = await r.json(); } catch { /* not json */ }
    if (!r.ok) { const err = new Error((body && body.error) || 'terminal: HTTP ' + r.status); err.status = r.status; throw err; }
    return body || {};
  }

  status() { return this._json('/status'); }

  async start({ cols = this.screen.cols, rows = this.screen.rows, cwd } = {}) {
    this.screen.resize(cols, rows);
    const info = await this._json('/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cols, rows, ...(cwd ? { cwd } : {}) }) });
    this.id = info.id;
    this.closed = false;
    this.onStatus({ ...info, state: 'open' });
    this._ctl = new AbortController();
    this._reading = this._stream(this._ctl.signal).catch((e) => { if (e && e.name !== 'AbortError') this._fail(e); });
    return info;
  }

  async _stream(signal) {
    const r = await this.fetch(this.url + '/' + encodeURIComponent(this.id) + '/stream', { headers: termHeaders(this.pass, { accept: 'text/event-stream' }), signal });
    if (!r.ok) { let msg = 'terminal: HTTP ' + r.status; try { const b = await r.json(); msg = b.error || msg; } catch { /* text */ } throw new Error(msg); }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        for (const line of chunk.split('\n')) {
          const m = /^data:\s*(.*)$/.exec(line);
          if (!m) continue;
          let ev; try { ev = JSON.parse(m[1]); } catch { continue; }
          if (ev.t === 'out' && ev.d) { this.screen.write(ev.d); this._dirty(); }
          else if (ev.t === 'hello') { this.onStatus({ state: 'connected', id: ev.id, cwd: ev.cwd, mode: ev.mode }); }
          else if (ev.t === 'exit') { this.closed = true; this.onStatus({ state: 'exit', code: ev.code }); this.onExit(ev.code); }
        }
      }
    }
    if (!this.closed) { this.closed = true; this.onStatus({ state: 'exit', code: null }); this.onExit(null); }
  }

  _fail(e) {
    this.error = String((e && e.message) || e);
    this.onStatus({ state: 'error', error: this.error });
  }

  async send(data) {
    if (!this.id || this.closed || !data) return false;
    try {
      await this._json('/' + encodeURIComponent(this.id) + '/input', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: String(data) }) });
      return true;
    } catch (e) { this._fail(e); return false; }
  }

  paste(text) { return this.send(pasteBytes(text, this.screen.bracketedPaste)); }

  async resize(cols, rows) {
    this.screen.resize(cols, rows);
    this._dirty();
    if (!this.id || this.closed) return;
    try { await this._json('/' + encodeURIComponent(this.id) + '/resize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cols, rows }) }); } catch { /* the next paint still shows it */ }
  }

  async close() {
    const id = this.id;
    try { this._ctl?.abort(); } catch { /* already gone */ }
    if (id) { try { await this._json('/' + encodeURIComponent(id) + '/close', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* already gone */ } }
    this.id = null; this.closed = true;
  }

  /** feed a keydown; returns true when the terminal used the key (the caller then prevents the browser's own action) */
  key(e) {
    const data = keyToBytes(e);
    if (data === null) return false;
    this.send(data);
    return true;
  }
}

export default Terminal;
