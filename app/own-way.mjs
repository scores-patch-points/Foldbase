// own-way.mjs: a computer's browsing through another of the same person's computers, by whichever line is there: our relay first, and IPFS (ipfs-line.mjs) when the relay is blocked, down, or that computer is not waiting at it.
// Either way the line inside is home-line.mjs's: only devices of the person's own account, and neither the relay nor IPFS learns a site. Sites see the other computer's address.
// The browser comes to it as to an ordinary proxy on this computer, with a word that only this app knows, so another program here cannot borrow the line.
// Typed gaps, hand-set: SLOW_MS, AWAY_MS, MOST.
import http from 'node:http';
import crypto from 'node:crypto';
import { homeThrough } from './home-line.mjs';

const SLOW_MS = 4000;          // how long the relay has to bring an answer before the other line is tried
const AWAY_MS = 5 * 60_000;    // how long a relay that did not bring one is left alone
const MOST = 128;              // lines at once
const PIECE = 16_000;

/** a WebSocket that is the first of two lines to be answered. `Second()`: the class for the other line, or null while there is none. What was said before the first answer is said again on the second */
export function eitherLine(First, Second, { slowMs = SLOW_MS, awayMs = AWAY_MS, clock = Date.now, took = () => {} } = {}) {
  let away = -Infinity;
  return class Either {
    readyState = 0; binaryType = 'arraybuffer';
    constructor(url) { this.url = url; this.said = []; this.answered = false; const S = Second(); if (S && clock() - away < awayMs) this.go(S, 'ipfs'); else this.go(First, 'relay'); }
    go(Line, name) {
      this.name = name; let ws; try { ws = this.ws = new Line(this.url); } catch { this.ws = null; return this.lost(null); }
      ws.binaryType = 'arraybuffer'; clearTimeout(this.timer);
      if (name === 'relay') this.timer = setTimeout(() => { if (Second()) this.lost(ws); }, slowMs);
      ws.onopen = () => { if (this.ws !== ws) return; if (this.readyState === 0) { this.readyState = 1; this.onopen?.({}); } else for (const d of this.said) ws.send(d); };
      ws.onmessage = (e) => { if (this.ws !== ws) return; if (!this.answered) { this.answered = true; this.said = []; clearTimeout(this.timer); if (name === 'relay') away = -Infinity; took(name); } this.onmessage?.(e); };
      ws.onclose = ws.onerror = () => { if (this.ws === ws) this.lost(ws); };
    }
    /** this line is gone: on to the other, if nothing was heard on it yet */
    lost(ws) {
      if (this.readyState === 3) return; const S = this.name === 'relay' && !this.answered && Second();
      if (S) { away = clock(); this.ws = null; try { ws?.close(); } catch { /* gone */ } return this.go(S, 'ipfs'); }
      queueMicrotask(() => { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); this.onclose?.({}); });
    }
    send(d) { if (!this.answered) this.said.push(d); this.ws?.send(d); }
    close() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); try { this.ws?.close(); } catch { /* gone */ } }
  };
}

/** the proxy this computer's browser is pointed at. `line`: a homeThrough class. Only https sites by name go through; everything else is refused, never sent from here. -> { port, user, word, stop() } */
export async function ownProxy(line, { most = MOST } = {}) {
  const user = 'foldbase', word = crypto.randomBytes(32).toString('hex'), want = Buffer.from(`Basic ${Buffer.from(`${user}:${word}`).toString('base64')}`), live = new Set();
  const ours = (h) => { const b = Buffer.from(String(h || '')); return b.length === want.length && crypto.timingSafeEqual(b, want); };
  const no = (s, code, extra = '') => { s.on('error', () => {}); s.end(`HTTP/1.1 ${code}\r\n${extra}Content-Length: 0\r\nConnection: close\r\n\r\n`); }, ASK = 'Proxy-Authenticate: Basic realm="Foldbase"\r\n';
  const server = http.createServer((req, res) => { res.writeHead(ours(req.headers['proxy-authorization']) ? 403 : 407, ours(req.headers['proxy-authorization']) ? {} : { 'Proxy-Authenticate': 'Basic realm="Foldbase"' }); res.end(); });   // a plain http page: the other computer opens only https
  server.on('connect', (req, sock, head) => {
    if (!ours(req.headers['proxy-authorization'])) return no(sock, '407 Proxy Authentication Required', ASK);
    if (!/^[a-z0-9.-]+:443$/i.test(req.url)) return no(sock, '403 Forbidden');   // regex-ok: a host and port
    if (live.size >= most) return no(sock, '503 Service Unavailable');
    let h; try { h = new line(`wss://x.invalid/${req.url}`); } catch { return no(sock, '502 Bad Gateway'); }
    let up = false; live.add(sock); h.binaryType = 'arraybuffer';
    sock.on('error', () => {}); sock.on('close', () => { live.delete(sock); h.close(); });
    const give = (d) => { for (let i = 0; i < d.length; i += PIECE) h.send(d.subarray(i, i + PIECE)); };
    h.onopen = () => { up = true; sock.write('HTTP/1.1 200 Connection established\r\n\r\n'); if (head.length) give(head); sock.on('data', give); };
    h.onmessage = (e) => sock.write(Buffer.from(e.data));
    h.onerror = h.onclose = () => { if (up) sock.end(); else no(sock, '502 Bad Gateway'); };
  });
  server.on('clientError', (_e, s) => s.destroy());
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  return { port: server.address().port, user, word, stop: () => { server.close(); for (const s of live) s.destroy(); server.closeAllConnections(); } };
}

/** cfg as homeThrough's, with `Second` as eitherLine's -> ownProxy's */
export const ownWay = ({ Second = () => null, WS = globalThis.WebSocket, took, slowMs, ms = 30_000, ...cfg }) => ownProxy(homeThrough({ ...cfg, ms, WS: eitherLine(WS, Second, { ...(slowMs ? { slowMs } : {}), took }) }));
