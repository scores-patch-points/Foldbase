// A computer's browser through another of the person's computers: the relay first, IPFS when the relay is away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import { createRequire } from 'node:module';
import { usePure, generateKey, signBytes } from '../vendor/pharos/identity-pure.mjs';
import { homeEnd, homeTag } from '../home-line.mjs';
import { ipfsHome, ipfsAway } from '../ipfs-line.mjs';
import { ownWay } from '../own-way.mjs';
import { serve } from '../pipe/server.mjs';

usePure();
const closers = []; test.after(async () => { for (const c of closers.reverse()) await c(); });
const enc = (s) => new TextEncoder().encode(s), person = () => { const k = generateKey(); return { pub: k.pub, sign: async (t) => signBytes(k.priv, enc(t)) }; };
const acct = 'b'.repeat(64), laptop = person(), home = person(), own = [laptop.pub, home.pub], PEER = '12D3KooWQJ5wVTkjTsdSBnYfTFvJHd4bQLEhnRmkVyXPFrpsMMSp', portOf = (at) => Number(at.split('/').pop());
/** the IPFS program's part: joins two ports */
function program() {
  let target = 0; const open = [];
  closers.push(() => open.forEach((s) => s.close()));
  return async (cmd, args) => { const a = args.map((x) => x[1]); if (cmd === 'p2p/listen') target = portOf(a[1]); if (cmd === 'p2p/forward') { const s = net.createServer((c) => { const t = net.connect(target, '127.0.0.1'); for (const [x, y] of [[c, t], [t, c]]) { x.on('data', (d) => y.write(d)); x.on('close', () => y.destroy()); x.on('error', () => {}); } }); await new Promise((r) => s.listen(portOf(a[1]), '127.0.0.1', r)); open.push(s); } };
}
const dialed = [], dial = async (where, { data }) => { dialed.push(where); return { send: (u8) => data(enc('site says ' + Buffer.from(u8))), close() {} }; };
const serving = (relay, WS) => { const e = homeEnd({ relay, acct, me: home.pub, sign: home.sign, own: () => own, dial, againMs: 100, ...(WS ? { WS } : {}) }); closers.push(() => e.stop()); };
/** what a browser does: CONNECT with the word, then bytes */
const visit = (p, { word = p.word, where = 'quiet-site.example:443', words = 'hello' } = {}) => new Promise((ok) => {
  const s = net.connect(p.port, '127.0.0.1'); let got = '', up = false; s.on('error', () => {}); s.on('close', () => ok(got));
  s.write(`CONNECT ${where} HTTP/1.1\r\nHost: ${where}\r\n${word ? `Proxy-Authorization: Basic ${Buffer.from(`${p.user}:${word}`).toString('base64')}\r\n` : ''}\r\n`);
  s.on('data', (d) => { got += d; if (!up && got.includes('200 Connection')) { up = true; got = ''; s.write(words); } else if (up && got.endsWith(words)) s.destroy(); });
});
const way = async (o) => { const took = [], p = await ownWay({ acct, home: home.pub, me: laptop.pub, sign: laptop.sign, own: () => own, took: (n) => took.push(n), slowMs: 400, ms: 6000, ...o }); closers.push(() => p.stop()); return { p, took }; };

test('by the relay while it is there; by IPFS when it is not; and straight there next time', { timeout: 30000 }, async () => {
  const relay = await serve({ homes: true }), at = `ws://127.0.0.1:${relay.port}/`; closers.push(() => relay.close());
  const call = program(), tag = await homeTag(acct, home.pub), H = await ipfsHome(call, { tag }), A = await ipfsAway(call, PEER, { tag }); closers.push(() => H.stop(), () => A.stop());
  serving(at); serving('', H.WS); await new Promise((r) => setTimeout(r, 300));
  const one = await way({ relay: at, Second: () => A.WS }); assert.equal(await visit(one.p), 'site says hello'); assert.deepEqual(one.took, ['relay']);
  const two = await way({ relay: 'ws://127.0.0.1:9/', Second: () => A.WS }); assert.equal(await visit(two.p), 'site says hello'); assert.equal(await visit(two.p), 'site says hello'); assert.deepEqual(two.took, ['ipfs', 'ipfs']);
  // a network that swallows the relay: it takes the line and never answers
  const mute = net.createServer((s) => s.on('error', () => {})); await new Promise((r) => mute.listen(0, '127.0.0.1', r)); closers.push(() => mute.close());
  const three = await way({ relay: `ws://127.0.0.1:${mute.address().port}/`, Second: () => A.WS }); assert.equal(await visit(three.p), 'site says hello'); assert.deepEqual(three.took, ['ipfs']);
});

test('no line at all fails, and nothing is sent from here instead', { timeout: 30000 }, async () => {
  const n = dialed.length, { p } = await way({ relay: 'ws://127.0.0.1:9/', ms: 1500 }); assert.match(await visit(p), /^HTTP\/1.1 502/); assert.equal(dialed.length, n);
});

test('another program on this computer cannot borrow it, and only https goes', { timeout: 30000 }, async () => {
  const { p } = await way({ relay: 'ws://127.0.0.1:9/', ms: 1500 }), n = dialed.length;
  for (const word of ['', 'a'.repeat(64)]) assert.match(await visit(p, { word }), /^HTTP\/1.1 407/);
  assert.match(await visit(p, { where: 'quiet-site.example:22' }), /^HTTP\/1.1 403/); assert.equal(await new Promise((ok) => http.get(`http://127.0.0.1:${p.port}/`, (r) => { r.resume(); ok(r.statusCode); })), 407); assert.equal(dialed.length, n);
});

test('two desktop apps of one person: one waits, the other browses through it, the page signs, and it ends when it is turned off', { timeout: 30000 }, async () => {
  const { createOwnWay } = createRequire(import.meta.url)('../../desktop/own-way.cjs'), program_ = program(), started = [];
  const call = async (cmd, a) => (cmd === 'id' ? Buffer.from(JSON.stringify({ ID: PEER })) : program_(cmd, a || []));
  const stand = { 'ipfs-carrier.mjs': { speak: () => call }, 'home-exit.mjs': { siteDial: () => dial }, 'relays.mjs': { RELAYS: [{ only: 'first', at: 'ws://127.0.0.1:9/' }] } };
  const app = (n) => { const w = createOwnWay({ ipfs: async () => { started.push(n); return {}; }, load: async (f) => stand[f] || import(`../${f}`) }); closers.push(() => w.end()); return w; }, A = app('home'), B = app('laptop'), idle = app('idle');
  assert.deepEqual(await idle.set({ acct, me: laptop.pub, own: [laptop.pub], serve: false, via: '', peer: '', sign: laptop.sign }), { peer: '', way: false }); assert.deepEqual(started, [], 'no IPFS where there is nothing to do');
  assert.deepEqual(await A.set({ acct, me: home.pub, own, serve: true, via: '', peer: '', sign: home.sign }), { peer: PEER, way: false });
  const c = { acct, me: laptop.pub, own, serve: false, via: home.pub, peer: PEER, always: true, sign: laptop.sign }; assert.deepEqual(await B.set(c), { peer: '', way: true }); assert.ok(B.ready && B.always);
  const { proxyRules, proxyBypassRules } = await B.proxy(), port = Number(proxyRules.split(':').pop()); assert.equal(proxyBypassRules, '<-loopback>'); assert.ok(!proxyRules.includes('direct'));
  assert.equal(await B.login({ isProxy: true, host: 'proxy.elsewhere', port }), null); assert.equal(await B.login({ isProxy: false, host: '127.0.0.1', port }), null);
  const [user, word] = await B.login({ isProxy: true, host: '127.0.0.1', port }); assert.equal(await visit({ port, user, word }), 'site says hello');
  await B.set({ ...c, own: [laptop.pub] }); assert.equal(B.ready, false, 'not one of the person\u2019s devices any more'); assert.match(await visit({ port, user, word }), /^HTTP\/1.1 502/);
});

test('the desktop side brings what it checks signatures with: in the app nothing else has', () => {
  const src = fs.readFileSync(new URL('../../desktop/own-way.cjs', import.meta.url), 'utf8'); assert.ok(src.indexOf(".usePure()") > 0 && src.indexOf(".usePure()") < src.indexOf('homeEnd({'));
});
