// A person's own computer as the way out over IPFS, when our relay is not there. A stand-in for the IPFS program joins the two ports, as `p2p listen` and `p2p forward` do; IPFS_BIN=<kubo> runs it with two real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { homeEnd, homeTag, homeThrough } from '../home-line.mjs';
import { ipfsHome, ipfsAway, protocolOf } from '../ipfs-line.mjs';
import { startKubo } from '../kubo.mjs';
import { speak } from '../ipfs-carrier.mjs';

usePure();
const closers = []; test.after(async () => { for (const c of closers.reverse()) await c(); });
const enc = (s) => new TextEncoder().encode(s), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const person = () => { const k = generateKey(); return { pub: k.pub, sign: (t) => signBytes(k.priv, enc(t)) }; };
const acct = 'a'.repeat(64), laptop = person(), home = person(), stranger = person(), own = [laptop.pub, home.pub], PEER = '12D3KooWQJ5wVTkjTsdSBnYfTFvJHd4bQLEhnRmkVyXPFrpsMMSp';
const TAG = await homeTag(acct, home.pub);
const portOf = (at) => Number(at.split('/').pop());

/** the IPFS program's part, with everything that passes written down */
function program() {
  let target = 0; const wire = [], open = new Map();
  const call = async (cmd, args) => {
    const a = args.map((x) => x[1]);
    if (cmd === 'p2p/listen') { assert.equal(a[0], protocolOf(TAG)); assert.ok(!/foldbase|home/i.test(a[0]), 'the name says nothing'); target = portOf(a[1]); }
    if (cmd === 'p2p/forward') { const s = net.createServer((c) => { const t = net.connect(target, '127.0.0.1'); for (const [x, y] of [[c, t], [t, c]]) { x.on('data', (d) => { wire.push(d); y.write(d); }); x.on('close', () => y.destroy()); x.on('error', () => {}); } }); await new Promise((r) => s.listen(portOf(a[1]), '127.0.0.1', r)); open.set(a[1], s); }
    if (cmd === 'p2p/close') for (const [k, s] of open) if (a.includes(k)) { s.close(); open.delete(k); }
  };
  return { call, wire, port: () => target };
}
async function ends(H, A, o = {}) {
  const dialed = [], dial = async (where, { data }) => { dialed.push(where); return { send: (u8) => data(enc('site says ' + Buffer.from(u8))), close() {} }; };
  const end = homeEnd({ relay: '', acct, me: home.pub, sign: home.sign, own: () => own, dial, WS: H.WS, againMs: 100 }); closers.push(() => end.stop());
  const asks = (who, words = 'what they read') => new Promise((ok) => {
    const Hop = homeThrough({ relay: '', acct, home: home.pub, me: who.pub, sign: who.sign, own: () => own, WS: A.WS, ms: o.ms || 6000 }), h = new Hop('wss://x.invalid/quiet-site.example:443');
    h.onopen = () => h.send(enc(words)); h.onmessage = (e) => { h.close(); ok(Buffer.from(e.data).toString()); }; h.onerror = () => ok(null); h.onclose = () => ok(null);
  });
  return { dialed, asks };
}

test('one of my own devices goes out through my computer; the program in between sees no site and no words; a stranger gets nothing', { timeout: 60000 }, async () => {
  const p = program(), H = await ipfsHome(p.call, { tag: TAG }), A = await ipfsAway(p.call, PEER, { tag: TAG }); closers.push(() => H.stop(), () => A.stop());
  const { dialed, asks } = await ends(H, A);
  assert.equal(await asks(laptop), 'site says what they read'); assert.deepEqual(dialed, ['quiet-site.example:443']);
  const all = Buffer.concat(p.wire); for (const w of ['quiet-site', 'what they read', 'site says', laptop.pub, home.pub]) assert.ok(!all.includes(w), w);
  assert.equal(await asks(stranger), null); assert.equal(dialed.length, 1, 'nothing opened for a stranger');
  const big = 'x'.repeat(300_000); assert.equal(await asks(laptop, big), null === big ? '' : 'site says ' + big, 'a long piece arrives whole');
});

test('strangers who hold lines open, or send nonsense, do not shut the person out', { timeout: 60000 }, async () => {
  const p = program(), H = await ipfsHome(p.call, { tag: TAG, firstMs: 300, doorMs: 300 }), A = await ipfsAway(p.call, PEER, { tag: TAG }); closers.push(() => H.stop(), () => A.stop());
  const { dialed, asks } = await ends(H, A), rude = [];
  for (let i = 0; i < 40; i++) { const s = net.connect(p.port(), '127.0.0.1'); s.on('error', () => {}); if (i % 2) s.write(Buffer.from([255, 255, 255, 255, 1])); rude.push(s); }
  await wait(1200); assert.equal(await asks(laptop), 'site says what they read'); assert.equal(dialed.length, 1); for (const s of rude) s.destroy();
});

test('where nothing could carry the line it is over at once, not after a long wait', { timeout: 10000 }, async () => {
  const p = program(), H = await ipfsHome(p.call, { tag: TAG }), A = await ipfsAway(p.call, PEER, { tag: TAG, no: async () => true }); closers.push(() => H.stop(), () => A.stop());
  const { dialed, asks } = await ends(H, A), t = Date.now(); assert.equal(await asks(laptop), null); assert.ok(Date.now() - t < 2000); assert.equal(dialed.length, 0);
});

test('only an IPFS identity is dialled', async () => { for (const bad of ['', '../x', 'a b', '/ip4/1.2.3.4']) await assert.rejects(ipfsAway(async () => {}, bad, { tag: TAG })); });

test('with two real IPFS programs', { skip: process.env.IPFS_BIN ? false : 'IPFS_BIN not set', timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-line-')); closers.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const go = (only) => Promise.all(['a', 'b'].map((n, i) => startKubo(path.join(dir, n), process.env.IPFS_BIN, { only: only[i] }))), first = await go([[], []]), ids = await Promise.all(first.map(async (n) => JSON.parse(await speak(n.api, n.word)('id')).ID)); await Promise.all(first.map((n) => n.stop()));
  const [a, b] = await go([[ids[1]], [ids[0]]]); closers.push(() => { a.stop(); b.stop(); return wait(1500); });
  // who they are is known once they have run; they are started again knowing each other, as the app does
  const ca = speak(a.api, a.word), cb = speak(b.api, b.word), id = JSON.parse(await ca('id'));
  await cb('swarm/connect', [['arg', id.Addresses.find((x) => x.startsWith('/ip4/127.0.0.1/tcp/'))]]);
  const H = await ipfsHome(ca, { tag: TAG }), A = await ipfsAway(cb, id.ID, { tag: TAG }); closers.push(() => H.stop(), () => A.stop());
  const { asks, dialed } = await ends(H, A, { ms: 20000 }), t = Date.now(); assert.equal(await asks(laptop), 'site says what they read'); console.log(`# over IPFS in ${Date.now() - t} ms`);
  assert.equal(await asks(stranger), null); assert.equal(dialed.length, 1);
});

test('strangers who greet properly and then say nothing do not shut the person out either', { timeout: 60000 }, async () => {
  const p = program(), H = await ipfsHome(p.call, { tag: TAG, firstMs: 300 }), A = await ipfsAway(p.call, PEER, { tag: TAG }); closers.push(() => H.stop(), () => A.stop());
  const { dialed, asks } = await ends(H, A), rude = [], hello = enc(JSON.stringify({ eph: 'ab'.repeat(32) })), head = Buffer.alloc(4); head.writeUInt32BE(hello.length); let heard = 0;
  for (let i = 0; i < 40; i++) { const s = net.connect(p.port(), '127.0.0.1'); s.on('error', () => {}); s.on('data', () => { heard++; }); s.write(Buffer.concat([head, hello])); rude.push(s); await wait(20); }
  await wait(800); assert.equal(await asks(laptop), 'site says what they read'); assert.equal(dialed.length, 1); assert.equal(heard, 0, 'and it answers no stranger, so nobody learns what it is'); for (const s of rude) s.destroy();
});
