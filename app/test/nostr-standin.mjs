// A stand-in for a Nostr relay, for tests: a small WebSocket server (RFC 6455, text frames) that holds to NIP-01 and NIP-40 where the introduction route relies on them.
//   - an event whose id or signature is wrong is refused (["OK", id, false, "invalid: ..."])
//   - ephemeral kinds (20000-29999) are forwarded to whoever is subscribed and never stored
//   - addressable kinds (30000-39999) are kept, one per (kind, pubkey, d tag), the newest
//   - an event with an `expiration` tag in the past is refused, and one that has expired since is not returned (a real relay MAY keep it; this one is the strict kind, `keepExpired` is the lax kind)
//   - REQ answers with what matches, then EOSE, and stays subscribed for what arrives next
import http from 'node:http';
import crypto from 'node:crypto';
import { verifyEvent, matches, isEphemeral, isAddressable, tagValue, expiresAt } from '../nostr.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const frame = (text) => { const p = Buffer.from(text), n = p.length, head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h; })(); return Buffer.concat([head, p]); };
function parse(b) {
  if (b.length < 2) return null;
  const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80); let len = b[1] & 0x7f, off = 2;
  if (len === 126) { if (b.length < 4) return null; len = b.readUInt16BE(2); off = 4; } else if (len === 127) { if (b.length < 10) return null; len = Number(b.readBigUInt64BE(2)); off = 10; }
  let mask = null; if (masked) { if (b.length < off + 4) return null; mask = b.subarray(off, off + 4); off += 4; }
  if (b.length < off + len) return null;
  const p = Buffer.from(b.subarray(off, off + len)); if (mask) for (let i = 0; i < p.length; i++) p[i] ^= mask[i % 4];
  return { fin, op, payload: p, used: off + len };
}

export async function startNostrRelay({ port = 0, now = () => Math.floor(Date.now() / 1000), keepExpired = false } = {}) {
  const events = new Map(), subs = new Set(), sockets = new Set(); let refusing = false, accepted = 0;
  const live = (e) => keepExpired || !expiresAt(e) || expiresAt(e) > now();
  const slot = (e) => `${e.kind}:${e.pubkey}:${tagValue(e, 'd') ?? ''}`;
  const server = http.createServer((q, s) => { s.writeHead(426); s.end('websocket only'); });
  server.on('upgrade', (req, socket) => {
    if (refusing) { socket.destroy(); return; }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64')}\r\n\r\n`);
    sockets.add(socket); const mine = new Set();
    const send = (arr) => { if (!socket.destroyed) socket.write(frame(JSON.stringify(arr))); };
    let buf = Buffer.alloc(0), text = '';
    const message = (raw) => {
      let a; try { a = JSON.parse(raw); } catch (e) { return send(['NOTICE', 'invalid: not JSON']); }
      if (!Array.isArray(a)) return send(['NOTICE', 'invalid: not an array']);
      if (a[0] === 'EVENT') {
        const e = a[1];
        if (!verifyEvent(e)) return send(['OK', e && e.id, false, 'invalid: bad id or signature']);
        if (expiresAt(e) && expiresAt(e) <= now() && !keepExpired) return send(['OK', e.id, false, 'invalid: expired']);
        if (!isEphemeral(e.kind)) {
          if (isAddressable(e.kind)) { const old = [...events.values()].find((x) => slot(x) === slot(e)); if (old) { if (old.created_at > e.created_at) return send(['OK', e.id, true, 'duplicate: a newer one is kept']); events.delete(old.id); } }
          events.set(e.id, e);
        }
        accepted++;
        for (const s of subs) if (s.filters.some((f) => matches(f, e))) s.send(['EVENT', s.id, e]);
        return send(['OK', e.id, true, '']);
      }
      if (a[0] === 'REQ') {
        const id = a[1], filters = a.slice(2); if (typeof id !== 'string' || !filters.length) return send(['CLOSED', id, 'invalid: a request needs an id and a filter']);
        const found = [...events.values()].filter((e) => live(e) && filters.some((f) => matches(f, e))).sort((x, y) => y.created_at - x.created_at);
        const limit = Math.min(...filters.map((f) => f.limit ?? Infinity));
        for (const e of found.slice(0, limit)) send(['EVENT', id, e]);
        send(['EOSE', id]); const s = { id, filters, send }; subs.add(s); mine.add(s); return;
      }
      if (a[0] === 'CLOSE') { for (const s of [...mine]) if (s.id === a[1]) { subs.delete(s); mine.delete(s); } return; }
      send(['NOTICE', 'unknown message']);
    };
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const f = parse(buf); if (!f) break; buf = buf.subarray(f.used);
        if (f.op === 8) { socket.end(); return; }
        if (f.op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, f.payload.length]), f.payload])); continue; }
        if (f.op === 1 || f.op === 0) { text += f.payload.toString('utf8'); if (f.fin) { const t = text; text = ''; message(t); } }
      }
    });
    const gone = () => { sockets.delete(socket); for (const s of mine) subs.delete(s); mine.clear(); };
    socket.on('close', gone); socket.on('error', gone);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `ws://127.0.0.1:${server.address().port}`,
    /** everything held, as a real relay could show it to anyone who asked */
    stored: () => [...events.values()],
    /** it forgets everything, as a public relay may */
    clear: () => events.clear(),
    accepted: () => accepted,
    connections: () => sockets.size,
    /** refuse new connections and drop the ones open: the relay is away */
    away() { refusing = true; for (const s of sockets) s.destroy(); },
    back() { refusing = false; },
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}
