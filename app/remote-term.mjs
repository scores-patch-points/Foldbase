// remote-term.mjs: the page's end of a terminal on another computer of the person's own (remote-end.mjs, the `term` way in). The same screen and keys as term-ui.mjs, over a sealed line
// between the two devices (home-line.mjs) in place of this computer's server. The far computer's own SSH server asks for its login; what is typed is not kept here.
import { Terminal } from './term-ui.mjs';
import { homeThrough } from './home-line.mjs';

export const SAID = { off: 'It did not answer. Is it on, and set to let your devices control it?', other: 'Something else answered for that computer. Nothing was sent to it.', account: 'That computer is not in your devices.' };
const plain = (u) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(u);   // regex-ok: a login name's format

export class FarTerminal extends Terminal {
  /** opts: Terminal's, and { line: { relay, acct, home, me, sign, own, WS? }, user } */
  constructor(opts) { super({ ...opts, fetchImpl: () => Promise.reject(new Error('no server')) }); this.line = opts.line; this.user = opts.user; }
  async status() { return {}; }
  start({ cols = this.screen.cols, rows = this.screen.rows } = {}) {
    this.screen.resize(cols, rows);
    if (!plain(this.user || '')) return Promise.reject(new Error('That is not a user name.'));
    return new Promise((resolve, reject) => {
      let why = null, buf = ''; const dec = new TextDecoder();
      const Hop = homeThrough({ ...this.line, use: 'control', missed: (w, said) => { why = said || SAID[w]; } }), h = this.hop = new Hop(`x/term ${this.user}`);
      const over = (code) => { if (this.closed) return; this.closed = true; this.flush(); this.onStatus({ state: 'exit', code }); this.onExit(code); };
      h.onopen = () => { this.id = 'far'; this.closed = false; this.put({ sz: [cols, rows] }); this.onStatus({ state: 'open' }); resolve({}); };
      h.onmessage = (e) => {
        buf += dec.decode(e.data, { stream: true });
        for (let i; (i = buf.indexOf('\n')) >= 0;) { let o = null; try { o = JSON.parse(buf.slice(0, i)); } catch { /* not a frame */ } buf = buf.slice(i + 1); if (typeof o?.d === 'string') { this.screen.write(o.d); this._dirty(); } else if (typeof o?.exit === 'number') over(o.exit); }
      };
      h.onerror = () => { reject(new Error(why || SAID.off)); }; h.onclose = () => over(null);
    });
  }
  put(o) { this.hop?.send(new TextEncoder().encode(JSON.stringify(o) + '\n')); }
  async send(data) { if (!this.id || this.closed || !data) return false; this.put({ d: String(data) }); return true; }
  async resize(cols, rows) { this.screen.resize(cols, rows); this._dirty(); if (this.id && !this.closed) this.put({ sz: [cols, rows] }); }
  async close() { this.closed = true; this.id = null; this.hop?.close(); }
}
