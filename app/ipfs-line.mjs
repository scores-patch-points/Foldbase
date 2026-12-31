// ipfs-line.mjs: a line between two of a person's own computers over IPFS (libp2p streams), for when our relay is blocked or down. It takes the relay's place under home-line.mjs and nothing else changes there:
// the same fresh keys, the same two signatures, the same sealing. So a stranger who reaches this protocol gets no further than at the relay: the computer opens nothing for anyone but its own account's devices.
// And it is told apart before that: the way in has a name of its own for each computer, made from the tag of home-line.mjs, and whoever comes says first a word made from it. A stranger who finds the port is not answered,
// learns nothing of what is there, and keeps no line: until 31 Dec 2026 one fixed name told every node on IPFS which computers were Foldbase's, and forty silent greetings shut the person out.
// The IPFS program carries the stream to a port on this computer only. It finds the other computer by its IPFS identity (told between own devices, sealed: ipfs-carrier.mjs), directly or through a stranger's relay that sees sealed bytes.
// What it does not hide: that these two addresses talk, when, and how much. Who runs a libp2p relay in between sees that too.
// Typed gaps, hand-set: MOST_LINES, MOST_DOOR, DOOR_MS, FIRST_MS, MOST_PIECE.
import net from 'node:net';
import crypto from 'node:crypto';

const from = (what, tag) => { if (!/^[0-9a-f]{32}$/.test(tag || '')) throw new Error('the way in needs its tag'); return crypto.createHash('sha256').update(`foldbase-ipfs-${what}/2|${tag}`).digest(); };   // regex-ok: a tag's hex format
export const protocolOf = (tag) => `/x/${from('way', tag).toString('hex').slice(0, 32)}`;
export const doorWord = (tag) => from('door', tag);
const MOST_DOOR = 64, DOOR_MS = 5000, MOST_LINES = 32, FIRST_MS = 10_000, MOST_PIECE = 4 * 1024 * 1024;
const PEER = /^[1-9A-HJ-NP-Za-km-z]{40,80}$/;   // regex-ok: an IPFS identity
const loop = (port) => `/ip4/127.0.0.1/tcp/${port}`;
const later = (f) => queueMicrotask(f);

/** pieces over a stream: four bytes of length, then the piece. `on(piece)`; a length past the most ends the line */
function pieces(sock, on) {
  let had = [], n = 0;
  sock.on('data', (d) => {
    had.push(d); n += d.length;
    while (n >= 4) {
      let b = had.length === 1 ? had[0] : Buffer.concat(had); had = [b];
      const size = b.readUInt32BE(0); if (size > MOST_PIECE) return sock.destroy();
      if (n < 4 + size) return;
      const piece = b.subarray(4, 4 + size); b = b.subarray(4 + size); had = b.length ? [b] : []; n = b.length; on(piece);
      if (sock.destroyed) return;
    }
  });
  return (u8) => { const h = Buffer.alloc(4); h.writeUInt32BE(u8.byteLength); sock.write(Buffer.concat([h, Buffer.from(u8.buffer ?? u8, u8.byteOffset ?? 0, u8.byteLength)])); };
}
const plain = (p) => ({ data: p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) });
class Line {
  readyState = 0; binaryType = 'arraybuffer';
  take(sock) {
    this.sock = sock; sock.setNoDelay(true);
    const put = pieces(sock, (p) => { clearTimeout(this.timer); this.onmessage?.(plain(p)); }); this.put = put;
    sock.on('error', () => {}); sock.on('close', () => this.over());
  }
  send(d) { if (this.sock && !this.sock.destroyed) this.put(ArrayBuffer.isView(d) ? d : new Uint8Array(d)); }
  over() { if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); this.onclose?.({}); }
  close() { if (this.sock) this.sock.end(); this.over(); }
}

/** the computer's end. `call`: ipfs-carrier.mjs speak(). -> { WS (for homeEnd), stop() } */
export async function ipfsHome(call, { tag, firstMs = FIRST_MS, doorMs = DOOR_MS, most = MOST_LINES } = {}) {
  const free = new Set(), live = new Set(), door = new Set(), word = doorWord(tag), PROTOCOL = protocolOf(tag);
  const server = net.createServer((sock) => {
    sock.on('error', () => {}); if (door.size >= MOST_DOOR) door.values().next().value.destroy();   // the one who has stood there longest makes room: whoever has the word says it at once
    door.add(sock); const late = setTimeout(() => sock.destroy(), doorMs); let had = Buffer.alloc(0);
    sock.on('close', () => { clearTimeout(late); door.delete(sock); });
    const hear = (d) => {
      had = Buffer.concat([had, d]); if (had.length < word.length) return;
      sock.off('data', hear); if (!crypto.timingSafeEqual(had.subarray(0, word.length), word)) return sock.destroy();
      clearTimeout(late); door.delete(sock); const rest = had.subarray(word.length); sock.pause(); if (rest.length) sock.unshift(rest); come(sock);
    };
    sock.on('data', hear);
  });
  const come = (sock) => {
    const line = free.values().next().value;
    if (!line || live.size >= most) return sock.destroy();
    free.delete(line); live.add(sock); sock.on('close', () => live.delete(sock));
    line.timer = setTimeout(() => sock.destroy(), firstMs); line.take(sock); sock.resume();   // one who comes and says nothing does not keep a place
  };
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const at = loop(server.address().port);
  try { await call('p2p/listen', [['arg', PROTOCOL], ['arg', at]]); } catch (e) { server.close(); throw e; }
  return {
    WS: class extends Line { constructor() { super(); this.readyState = 1; free.add(this); later(() => this.onopen?.({})); } over() { free.delete(this); super.over(); } },
    async stop() { server.close(); for (const s of [...live, ...door]) s.destroy(); await call('p2p/close', [['target-address', at]]).catch(() => {}); },
  };
}

/** the other end, on a computer that runs IPFS too. `peer`: the IPFS identity of the person's own computer. `no`: asked before each line; true when there is no way it could carry one. -> { WS (for homeThrough), stop() } */
export async function ipfsAway(call, peer, { tag, no = async () => false } = {}) {
  if (!PEER.test(peer || '')) throw new Error('that is not an IPFS identity');
  const word = doorWord(tag), PROTOCOL = protocolOf(tag);
  // a port is chosen here, so that the program is never asked to listen anywhere but on this computer
  const port = await new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  await call('p2p/forward', [['arg', PROTOCOL], ['arg', loop(port)], ['arg', `/p2p/${peer}`]]);
  return {
    WS: class extends Line { constructor() { super(); no().catch(() => false).then((x) => { if (this.readyState === 3) return; if (x) return this.over(); const s = net.connect(port, '127.0.0.1'); this.take(s); s.on('connect', () => { if (this.readyState) return; this.readyState = 1; s.write(word); this.onopen?.({}); }); }); } },
    stop: () => call('p2p/close', [['listen-address', loop(port)]]).then(() => {}, () => {}),
  };
}
