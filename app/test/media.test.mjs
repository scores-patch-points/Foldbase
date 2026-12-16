// The video library's transfer, with the browser's peer connection stood in for (node has none): ranges arrive whole and in order, only shared
// files are served, and nothing is asked for beyond a piece.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, connect, PIECE } from '../media.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';

// two devices that know each other's keys. Who is let in is media-intro.test.mjs's subject; this file is about the bytes.
I.usePure();
const te = new TextEncoder(), answered = new Set();
const device = (k) => ({ pub: k.pub, space: 'ab'.repeat(32), counts: () => true, sign: (t) => I.signBytes(k.priv, te.encode(t)), verify: (p, t, s) => I.verifyBytes(p, te.encode(t), s), once: async (n) => !answered.has(n) && !!answered.add(n) });
const server = device(I.generateKey()), viewer = device(I.generateKey());

const offers = new Map();
class Chan extends EventTarget {
  constructor() { super(); this.readyState = 'connecting'; this.bufferedAmount = 0; }
  send(d) { const to = this.other; queueMicrotask(() => to.onmessage && to.onmessage({ data: typeof d === 'string' ? d : d.slice().buffer })); }
}
class PC extends EventTarget {
  constructor() { super(); this.iceGatheringState = 'complete'; this.connectionState = 'new'; }
  createDataChannel() { this.mine = new Chan(); return this.mine; }
  async createOffer() { const id = String(Math.random()); offers.set(id, this); return { type: 'offer', sdp: id }; }
  async createAnswer() { return { type: 'answer', sdp: this.from }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) {
    if (d.type === 'offer') { this.from = d.sdp; return; }
    const caller = this, callee = offers.get(d.sdp).callee; const a = caller.mine, b = new Chan(); a.other = b; b.other = a;
    callee.ondatachannel({ channel: b }); a.readyState = b.readyState = 'open'; caller.connectionState = callee.connectionState = 'connected'; queueMicrotask(() => a.onopen && a.onopen());
  }
  close() {}
}
const real = PC.prototype.setRemoteDescription; PC.prototype.setRemoteDescription = async function (d) { if (d.type === 'offer') offers.get(d.sdp).callee = this; return real.call(this, d); };
globalThis.RTCPeerConnection = PC;
const drop = new Map(); const signal = (label) => ({ put: async (b) => { if (drop.has(label)) throw new Error('taken'); drop.set(label, b); }, take: async () => { const v = drop.get(label) || null; drop.delete(label); return v; } });

test('a viewer reads exact byte ranges of a shared video and nothing else', async () => {
  const bytes = new Uint8Array(3 * PIECE + 777).map((_, i) => (i * 31) % 251), file = new Blob([bytes], { type: 'video/mp4' });
  const stop = serve({ signal, auth: server, open: async (id) => (id === 'film' ? file : null) });
  try {
    const c = await connect({ signal, server: server.pub, auth: viewer });
    const a = await c.read('film', 0, 100), b = await c.read('film', PIECE - 5, PIECE + 5), big = await c.read('film', 10, bytes.length), tail = await c.read('film', bytes.length - 3, bytes.length + 50);
    assert.deepEqual(a.bytes, bytes.slice(0, 100)); assert.equal(a.size, bytes.length); assert.equal(a.mime, 'video/mp4');
    assert.deepEqual(b.bytes, bytes.slice(PIECE - 5, PIECE + 5));
    assert.equal(big.bytes.length, PIECE, 'one request gives at most a piece'); assert.deepEqual(big.bytes, bytes.slice(10, 10 + PIECE));
    assert.deepEqual(tail.bytes, bytes.slice(-3));
    const [p, q] = await Promise.all([c.read('film', 0, 200000), c.read('film', 500000, 700000)]);
    assert.deepEqual(p.bytes, bytes.slice(0, 200000)); assert.deepEqual(q.bytes, bytes.slice(500000, 700000));
    await assert.rejects(c.read('secret', 0, 10), /not shared/);
    c.close();
  } finally { stop(); }
});
