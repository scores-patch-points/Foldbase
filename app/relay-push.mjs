// relay-push.mjs: the relay's side of "something new": a WebSocket a device leaves open instead of asking again and again. It carries no object, no name and no
// key: the device says which box it holds (the same pass it sends with every request, as the first message, never in the address), and the relay then says only
// "new" when something is put into or removed from that box. The device looks with the ordinary calls, so what is believed is decided exactly as before.
// It also passes a live note ("L" and sealed text, live-note.mjs) from one device in a box to the others with a socket open there, at once, and keeps nothing of it.
// Server only (node:crypto for the handshake RFC 6455 asks for). The other side is push-watch.mjs. A relay without this is polled as before.
import { createHash } from 'node:crypto';
import { boxOf } from './keys/def-ground/box.mjs';
import { allows, clientAddress } from './gate.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';   // RFC 6455
const MAX_IN = 1024;   // a device only ever sends its pass, live notes, pings and a close
export const PUSH_LIMITS = Object.freeze({ total: 1000, perBox: 64, helloMs: 10_000, beatMs: 25_000, gatherMs: 150, livePerSecond: 12, liveBurst: 30 });   // typed gaps: hand-set

const frame = (op, payload) => {
  const n = payload.length;   // never more than MAX_IN
  return Buffer.concat([n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]), payload]);
};
const text = (s) => frame(1, Buffer.from(s));

export function pushHub(limits = {}) {
  const L = { ...PUSH_LIMITS, ...limits };
  const boxes = new Map(), open = new Set(), pending = new Map();
  let beat = null;
  const drop = (c) => {
    if (!open.delete(c)) return;
    clearTimeout(c.hello);
    const set = c.box && boxes.get(c.box); if (set) { set.delete(c); if (!set.size) boxes.delete(c.box); }
    c.socket.destroy();
    if (!open.size && beat) { clearInterval(beat); beat = null; }
  };
  const write = (c, buf) => { if (c.socket.writableLength > 4096) return drop(c); c.socket.write(buf); };   // one that does not read is let go

  /** a live note goes to the others in the same box; one that comes too fast, or to one who is slow to read, is dropped and nobody is told */
  function handOn(c, payload) {
    const t = Date.now(); c.room = Math.min(L.liveBurst, (c.room ?? L.liveBurst) + ((t - (c.at || t)) * L.livePerSecond) / 1000); c.at = t; if (c.room < 1) return; c.room--;
    if (!/^L[A-Za-z0-9+/=]+$/.test(payload.toString('latin1'))) return;   // regex-ok: base64
    const f = frame(1, payload); for (const x of boxes.get(c.box) || []) if (x !== c && x.socket.writableLength < 4096) x.socket.write(f);
  }

  async function message(c, op, payload) {
    if (op === 8) return drop(c);
    if (op === 9) return write(c, frame(10, payload.subarray(0, 125)));
    if (op === 1 && c.box && payload[0] === 76) return handOn(c, payload);
    if (op !== 1 || c.box || c.asked) return;
    c.asked = true;
    let pass = null; try { pass = JSON.parse(payload.toString()).pass; } catch { /* not one */ }
    const box = typeof pass === 'string' ? await boxOf(pass) : null;
    if (!open.has(c)) return;
    const set = box && (boxes.get(box) || new Set());
    if (!box || set.size >= L.perBox) return drop(c);
    clearTimeout(c.hello); c.box = box; set.add(c); boxes.set(box, set);
    write(c, text('ok'));
  }

  function upgrade(req, socket) {
    const key = req.headers['sec-websocket-key'];
    if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket' || open.size >= L.total) return socket.destroy();
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`);
    socket.setTimeout?.(0);
    const c = { socket, box: null, asked: false, hello: null };
    open.add(c);
    c.hello = setTimeout(drop, L.helloMs, c); c.hello.unref?.();
    if (!beat) { beat = setInterval(() => { for (const x of open) if (x.box) write(x, text('hb')); }, L.beatMs); beat.unref?.(); }
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (open.has(c) && buf.length >= 2) {
        const op = buf[0] & 0x0f, fin = buf[0] & 0x80, masked = buf[1] & 0x80; let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
        if (!fin || !masked || len === 127 || len > MAX_IN) return drop(c);
        if (buf.length < off + 4 + len) break;
        const mask = buf.subarray(off, off + 4), p = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < p.length; i++) p[i] ^= mask[i % 4];
        buf = buf.subarray(off + 4 + len);
        message(c, op, p).catch(() => drop(c));
      }
      if (buf.length > MAX_IN + 16) drop(c);
    });
    socket.on('error', () => drop(c)); socket.on('close', () => drop(c)); socket.on('end', () => drop(c));
  }

  /** something in `box` changed: its watchers are told, once for a burst */
  function notify(box) {
    if (!boxes.has(box) || pending.has(box)) return;
    const t = setTimeout(() => { pending.delete(box); for (const c of boxes.get(box) || []) write(c, text('new')); }, L.gatherMs);
    t.unref?.(); pending.set(box, t);
  }
  const hangUp = () => { for (const t of pending.values()) clearTimeout(t); pending.clear(); for (const c of [...open]) drop(c); };

  /** answer /watch on a node http server, behind the same address gate as its other calls. Closing the server lets the watchers go. */
  function attach(server, { gate = [], trustProxy = false, other = null } = {}) {
    server.on('upgrade', (req, socket, head) => {
      if (other && other(req, socket)) return;   // a line that is not for this
      if (String(req.url).split('?')[0] !== '/watch' || head?.length || !allows(gate, clientAddress(req, { trustProxy }))) return socket.destroy();
      upgrade(req, socket);
    });
    const close = server.close.bind(server);
    server.close = (cb) => { hangUp(); return close(cb); };
  }
  return { attach, notify, hangUp, watching: () => open.size };
}
