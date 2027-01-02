// remote-term.mjs: the page's end of a terminal on another computer of the person's own (remote-end.mjs, the `term` way in). The same screen and keys as term-ui.mjs, over a sealed line
// between the two devices (home-line.mjs) in place of this computer's server. The far computer's own SSH server asks for its login; what is typed is not kept here.
import { Terminal } from './term-ui.mjs';
import { Screen } from './term-screen.mjs';
import { homeThrough } from './home-line.mjs';

export const SAID = { off: 'It did not answer. Is it on, and set to let your devices control it?', other: 'Something else answered for that computer. Nothing was sent to it.', account: 'That computer is not in your devices.' };
const plain = (u) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(u);   // regex-ok: a login name's format

/** the seconds between tries to come back, the last one again and again, until the other end has let go */
const AGAIN = [0.5, 1, 2, 4, 8, 15], GIVE_UP = 30 * 60_000;   // typed gap: hand-set; the second as long as the computer waits (remote-end.mjs KEEP)
export const newMark = () => [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A terminal there goes on when this line drops (a phone that was locked): it is come back to, and shows what was said meanwhile. Only `close` ends it. */
export class FarTerminal extends Terminal {
  /** opts: Terminal's, and { line: { relay, acct, home, me, sign, own, WS? }, user, mark? (one to come back to) } */
  constructor(opts) { super({ ...opts, fetchImpl: () => Promise.reject(new Error('no server')) }); this.line = opts.line; this.user = opts.user; this.mark = opts.mark || newMark(); this.again = opts.again || AGAIN; }
  async status() { return {}; }
  async start({ cols = this.screen.cols, rows = this.screen.rows } = {}) {
    this.screen.resize(cols, rows);
    if (!plain(this.user || '')) throw new Error('That is not a user name.');
    await this.join(); this.onStatus({ state: 'open' }); return {};
  }
  /** one line there */
  join() {
    return new Promise((resolve, reject) => {
      let why = null, buf = '', up = false; const dec = new TextDecoder();
      const Hop = homeThrough({ ...this.line, use: 'control', missed: (w, said) => { why = said || SAID[w]; } }), h = this.hop = new Hop(`x/term ${this.user}`);
      const over = (code) => { if (this.closed) return; this.closed = true; this.flush(); this.onStatus({ state: 'exit', code }); this.onExit(code); };
      h.onopen = () => { up = true; this.id = 'far'; this.closed = false; this.put({ keep: this.mark }); this.put({ sz: [this.screen.cols, this.screen.rows] }); resolve(); };
      h.onmessage = (e) => {
        buf += dec.decode(e.data, { stream: true });
        for (let i; (i = buf.indexOf('\n')) >= 0;) { let o = null; try { o = JSON.parse(buf.slice(0, i)); } catch { /* not a frame */ } buf = buf.slice(i + 1); if (o?.taken) { this.closed = true; this.onStatus({ state: 'taken' }); return; } if (o?.again) this.screen = new Screen(this.screen.cols, this.screen.rows); if (typeof o?.d === 'string') { this.screen.write(o.d); this._dirty(); } if (typeof o?.exit === 'number') over(o.exit); }
      };
      h.onerror = () => { if (!up) reject(Object.assign(new Error(why || SAID.off), { told: !!why })); }; h.onclose = () => { if (this.hop === h && !this.closed && !this.bye) this.back(); };
    });
  }
  async back() {
    if (this.backing) return; this.backing = true; this.onStatus({ state: 'lost' }); const t0 = Date.now();
    for (let n = 0; !this.closed && !this.bye; n++) {
      await new Promise((r) => { this.wake = r; const t = setTimeout(r, 1000 * this.again[Math.min(n, this.again.length - 1)]); t.unref?.(); });
      if (this.closed || this.bye) break;
      try { await this.join(); this.backing = false; this.onStatus({ state: 'open', again: true }); return; }
      catch (e) { if (Date.now() - t0 > GIVE_UP) { this.closed = true; this.onStatus({ state: 'exit', code: null }); this.onExit(null); } }
    }
    this.backing = false;
  }
  /** look at once, not at the next try: the page is in front again */
  now() { this.wake?.(); }
  put(o) { this.hop?.send(new TextEncoder().encode(JSON.stringify(o) + '\n')); }
  async send(data) { if (!this.id || this.closed || this.backing || !data) return false; this.put({ d: String(data) }); return true; }
  async resize(cols, rows) { this.screen.resize(cols, rows); this._dirty(); if (this.id && !this.closed) this.put({ sz: [cols, rows] }); }
  /** end it there, not only here. The word is sealed and sent before the line goes */
  async close() { if (this.bye) return; this.bye = true; this.wake?.(); const h = this.hop; if (this.id && !this.closed) this.put({ bye: 1 }); this.closed = true; this.id = null; if (h) { const t = setTimeout(() => h.close(), 1500); t.unref?.(); h.onclose = () => clearTimeout(t); } }
}
