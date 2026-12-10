// The direct browser-to-browser route (`webrtc:peers`), with the browser's peer connection stood in for (rtc-standin.mjs). Devices of a shared
// space that have each turned it on find each other through a sealed introduction on the space's relay and then send to each other. A real relay
// is used, and then stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, wire, mute, slow, MESSAGE_LIMIT } from './rtc-standin.mjs';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { webrtcChannel } from '../direct.mjs';
import { peerLinks } from '../peers.mjs';
import { pack } from '../media.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const FAST = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc: FAST, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay(); relays.push(r); return r; };
const stop = async (r) => { relays.splice(relays.indexOf(r), 1); await r.close(); };
/** turned on, as the person does on each device */
const on = async (s) => { await s.setDirect(true); return s; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
test.afterEach(() => { mute(false); slow(0); for (const sp of opened.splice(0)) sp.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const id = (s) => s.devicePub.slice(0, 8);
const linked = (a, b) => a.directPeers().includes(id(b));
const until = async (what, spaces, label, ms = 15000) => {
  const t = Date.now();
  for (;;) { if (what()) return; if (Date.now() - t > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(40); }
};
const putFile = (s, name, bytes) => { const h = sha(bytes); s.blobs.put(h, bytes, 'application/octet-stream'); s.append('file+', { ws: 'w1', hash: h, name, size: bytes.length, type: 'application/octet-stream', at: 'now' }); return h; };
const noise = (n, seed = 1) => { const out = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) % 2147483648; out[i] = x >> 16; } return out; };
const pair = async (extra = {}) => {
  const r = await relay(); const A = await open(extra); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, ...extra });
  await on(A); await on(G);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'the two devices connect directly');
  return { r, A, G, link };
};
/** every whole message that crossed, with the bytes inside it decoded */
const travelled = () => { let part = ''; const out = []; for (const f of wire) { part += f.slice(1); if (f[0] === '.') { out.push(part); part = ''; } } return out.map((m) => { const o = JSON.parse(m); return o.b ? `${m}\n${Buffer.from(o.b, 'base64').toString('latin1')}` : m; }).join('\n'); };

test('1. a channel carries messages far larger than one data channel message, whole and in order', async () => {
  let offer, answer; const box = { a: null, b: null };
  const one = { send: (m) => box.b(m), onMessage: (cb) => { box.a = cb; } }, two = { send: (m) => box.a(m), onMessage: (cb) => { box.b = cb; } };
  const waiting = webrtcChannel({ signaler: two, initiator: false }); [offer, answer] = await Promise.all([webrtcChannel({ signaler: one, initiator: true }), waiting]);
  const big = 'x'.repeat(MESSAGE_LIMIT * 5) + 'end', got = [];
  answer.onMessage((m) => got.push(m)); offer.send(big); offer.send('after');
  await sleep(100);
  assert.equal(got.length, 2); assert.equal(got[0], big); assert.equal(got[1], 'after');
  let closed = false; offer.onClose(() => { closed = true; }); answer.close(); await sleep(30); assert.equal(closed, true);
});

test('2. devices of a space that turned it on connect by themselves, and keep syncing both ways when the relay is gone', async () => {
  const { r, A, G } = await pair();
  assert.ok(A.routeList().some((x) => x.uri === 'webrtc:peers' && x.ok === true && x.peers === 1));
  await stop(r);
  add(A, 'from the first, no server'); await until(() => names(G).includes('from the first, no server'), [A, G], 'A to G');
  add(G, 'from the second, no server'); await until(() => names(A).includes('from the second, no server'), [G, A], 'G to A');
  assert.ok(A.view().every((e) => e.ok) && G.view().every((e) => e.ok), 'everything on both sides verifies');
  assert.equal(A.report().share.pending, 0, 'and the other device has it');
});

test('3. a large file and a large log entry cross the direct link', async () => {
  const { r, A, G } = await pair(); await stop(r);
  const big = noise(4 * 1024 * 1024 + 5), h = putFile(A, 'big.bin', big), text = 'long paste '.repeat(300_000);
  A.append('rows+', { tb: 't1', rows: [{ id: 'big', v: { f1: text } }] }); add(A, 'after the large ones');
  await until(() => G.blobs.has(h) && names(G).includes('after the large ones') && G.view().some((e) => e.op === 'rows+'), [A, G], 'the large things arrive', 60000);
  assert.deepEqual(G.blobs.get(h).bytes, big); assert.equal(G.view().find((e) => e.op === 'rows+').body.rows[0].v.f1, text);
  assert.ok(wire.every((m) => m.length <= MESSAGE_LIMIT));
});

test('4. what crosses is sealed: no names, no values, no file contents', async () => {
  wire.length = 0;
  const { r, A, G } = await pair(); await stop(r);
  add(A, 'TOP-SECRET-VALUE'); const h = putFile(A, 'SECRET-NAME.txt', new TextEncoder().encode('SECRET-CONTENTS '.repeat(40)));
  await until(() => G.blobs.has(h) && names(G).includes('TOP-SECRET-VALUE'), [A, G], 'it arrives');
  const all = travelled();
  assert.ok(all.length > 1000, 'something was seen to travel');
  for (const needle of ['TOP-SECRET', 'SECRET-NAME', 'SECRET-CONTENTS', 'ws-set', 'PHR1', h]) assert.ok(!all.includes(needle), `"${needle}" must not be readable on the wire`);
});

test('5. the same admission check as a relay: what a linked device may not write is refused over the direct link too', async () => {
  const { r, A, G } = await pair(); await stop(r);
  G.weaveRaw({ cell: 'DEF·Figure', kind: 'kind', addr: 'kind:smuggled', body: { name: 'smuggled', cell: 'INS·Figure' } });
  add(G, 'an honest change');
  await until(() => names(A).includes('an honest change'), [G, A], 'the honest one arrives');
  assert.ok(!A.raw().some((e) => e.kind === 'kind' && e.body.name === 'smuggled'), 'only the founder writes the schema');
});

test('6. holding the space key is not enough to connect: the other end must hold a grant', async () => {
  const r = await relay(); const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.unshare();
  const late = await open({ join: link });   // the link was revoked: it can still read the relay, but nothing it writes counts
  await on(A); await on(late);
  for (let i = 0; i < 40; i++) { await A.syncOnce(); await late.syncOnce(); await sleep(40); }
  assert.deepEqual(A.directPeers(), []); assert.deepEqual(late.directPeers(), []);
});

test('7. a removed device is cut off at once, and does not get back in', async () => {
  const { r, A, G, link } = await pair(); const L = await on(await open({ join: link }));
  await until(() => linked(A, L) && linked(L, A), [A, G, L], 'the third connects');
  await until(() => A.devices().every((d) => d.ready), [L, G, A], 'it can be told apart');
  await A.removeDevices([L.devicePub]);
  assert.ok(!linked(A, L), 'closed by the removal itself');
  assert.ok(!linked(A, G), 'and every connection is made afresh, under the new key');
  add(A, 'after removal');
  await until(() => names(G).includes('after removal') && L.report().share.removed, [A, G, L], 'those who stay carry on');
  await until(() => linked(A, G), [A, G], 'and reconnect under the new key');
  for (let i = 0; i < 20; i++) { await A.syncOnce(); await L.syncOnce(); await sleep(40); }
  assert.ok(!linked(A, L) && !linked(G, L)); assert.deepEqual(L.directPeers(), []); assert.ok(!names(L).includes('after removal'));
  await stop(r);
});

test('8. a device that stops answering does not hold up syncing by the other routes', async () => {
  const { A, G } = await pair();
  mute(true); add(A, 'while the other is frozen'); await A.settle();
  const t = Date.now(); const res = await A.syncOnce();
  assert.ok(Date.now() - t < 6000, 'the pass ended'); assert.ok(!res.error, res.error);
  await G.syncOnce(); assert.ok(names(G).includes('while the other is frozen'), 'by the relay');
  assert.ok(!linked(A, G), 'the silent link is dropped');
});

test('9. a file kept on one device goes to that device over the direct link, and to no other', async () => {
  const { r, A, G, link } = await pair(); const other = await on(await open({ join: link }));
  await until(() => linked(A, other) && linked(other, A), [A, G, other], 'the third connects');
  const h = sha(noise(3000, 9)); A.keepAt(h, [`d:${id(G)}`]); putFile(A, 'for-g.bin', noise(3000, 9));
  await until(() => G.blobs.has(h), [A, G, other], 'it reaches the chosen device');
  for (let i = 0; i < 5; i++) { await A.syncOnce(); await other.syncOnce(); await G.syncOnce(); }
  assert.ok(!other.blobs.has(h)); assert.equal(r.files.size, 0, 'and was never stored on the relay');
  assert.ok(!A.nodes().some((n) => n.kind === 'place' && n.type === 'webrtc'), 'a connection is not a place to keep files');
});

test('10. with the relay gone and no device connected, changes are shown as not sent', async () => {
  const { r, A, G } = await pair(); G.close(); await sleep(60); await stop(r);
  add(A, 'nobody to send to'); await A.settle(); await A.syncOnce();
  assert.ok(A.report().share.pending >= 1);
});

test('11. direct connections can be turned off, and stay off', async () => {
  const { A, G } = await pair();
  await A.setDirect(false);
  assert.deepEqual(A.directPeers(), []);
  for (let i = 0; i < 20; i++) { await A.syncOnce(); await G.syncOnce(); await sleep(40); }
  assert.deepEqual(A.directPeers(), []); assert.ok(!A.routeList().some((x) => x.uri === 'webrtc:peers'));
  assert.equal(A.directOn, false);
  await A.setDirect(true);
  await until(() => linked(A, G), [A, G], 'on again');
});

/** devices driven straight through peers.mjs, introduced by drops held in memory */
function bench() {
  I.usePure();
  const drops = new Map(), te = new TextEncoder(), all = [];
  const intro = { put: async (label, bytes) => { if (drops.has(label)) throw new Error('taken'); drops.set(label, bytes); return 'here'; }, take: async (label) => { const bytes = drops.get(label); drops.delete(label); return bytes ? { bytes, via: 'here' } : null; } };
  const device = (key, signWith, other, extra = {}) => {
    const d = peerLinks({
      self: { pub: key.pub, tab: extra.tab || 'aaaa', sign: (text) => I.signBytes(signWith.priv, te.encode(text)) },
      members: () => [{ id: other.pub.slice(0, 8), pub: other.pub }], verify: (pub, text, sig) => I.verifyBytes(pub, te.encode(text), sig),
      intro, holds: async () => [], listenMs: 0, pollMs: 20, answerMs: 300, waits: [0, 50], ...extra,
    });
    all.push(d); return d;
  };
  const tick = async (devices, times = 25) => { for (let i = 0; i < times; i++) { for (const d of devices) d.tick(); await sleep(30); } };
  return { device, tick, close: () => { for (const d of all) d.close(); drops.clear(); } };
}

test('12. an introduction counts only if it comes from a device with a grant, signed by that device', async () => {
  const b = bench(), one = I.generateKey(), two = I.generateKey(), thief = I.generateKey(), stranger = I.generateKey();
  let ever = 0;   // connections that were made at all, however briefly
  const gone = () => { ever++; };
  const meet = async (x, y) => { await b.tick([x, y]); const n = x.links().length + y.links().length; b.close(); return n; };
  assert.equal(await meet(b.device(one, one, two, { gone }), b.device(two, thief, one, { gone })), 0, 'someone naming a member without its key');
  assert.equal(await meet(b.device(one, one, two, { gone }), b.device(stranger, stranger, one, { gone })), 0, 'a device that holds no grant, signing as itself');
  await sleep(100); assert.equal(ever, 0, 'not even for a moment');
  assert.equal(await meet(b.device(one, one, two, { gone }), b.device(two, two, one, { gone })), 2, 'the member itself');
});

test('13. what only a connected device had is passed on to the routes that keep things', async () => {
  let cut = false; const r = await relay();
  const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  // this device can still be introduced through the relay, but its own sending and receiving there stops working
  const flaky = (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }), down = () => { if (cut) throw new TypeError('fetch failed'); }; return { list: async () => { down(); return c.list(); }, get: async (n) => { down(); return c.get(n); }, putNew: async (n, b) => { down(); return c.putNew(n, b); } }; };
  const G = await open({ join: link, adapters: { relay: flaky } }), onlyRelay = await open({ join: link, rtc: undefined });
  await on(A); await on(G);
  await until(() => linked(A, G) && linked(G, A), [A, G], 'connected');
  cut = true;
  add(G, 'only A can hear this'); await until(() => names(A).includes('only A can hear this'), [G, A], 'direct');
  await until(() => names(onlyRelay).includes('only A can hear this'), [A, onlyRelay], 'and on through the relay');
});

test('14. the video library still gets its one-time drop: put once by one device, taken once by another', async () => {
  const r = await relay(); const A = await open({ rtc: undefined }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); const G = await open({ join: link, rtc: undefined });
  await A.signal('media-offer|x').put(new TextEncoder().encode('an introduction'));
  assert.equal(new TextDecoder().decode(await G.signal('media-offer|x').take()), 'an introduction');
  assert.equal(await G.signal('media-offer|x').take(), null);
});

test('15. a second window, or a reload, is heard while the first connection still seems to be there', async () => {
  const b = bench(), one = I.generateKey(), two = I.generateKey();
  const first = b.device(one, one, two), second = b.device(two, two, one, { tab: 'bbbb' });
  await b.tick([first, second]); assert.equal(first.links().length, 1);
  const again = b.device(two, two, one, { tab: 'cccc' });
  await b.tick([first, second, again], 40);
  assert.equal(again.links().length, 1); b.close();
});

test('16. a slow wire is not a silent device: a short question waits its turn behind a large send', async () => {
  const b = bench(), one = I.generateKey(), two = I.generateKey();
  const x = b.device(one, one, two, { callMs: 300 }), y = b.device(two, two, one, { callMs: 300 });
  await b.tick([x, y]); assert.equal(x.links().length + y.links().length, 2);
  slow(40);   // some 30 frames of it, over a second in all, far longer than one call is given
  const sending = x.links()[0].raw.putNew(`blob/${'a'.repeat(64)}`, new Uint8Array(1_400_000));
  await sleep(50);
  const names = await y.links()[0].raw.list();   // the answer is behind the large send
  await sending;
  assert.ok(Array.isArray(names)); assert.equal(x.links().length + y.links().length, 2, 'neither end hung up');
  b.close();
});

test('17. what a connected device sends is held in memory only until it is saved, and is not sent again', async () => {
  const { r, A, G } = await pair(); await stop(r);
  const h = putFile(A, 'passing.bin', noise(2 * 1024 * 1024)); A.append('rows+', { tb: 't1', rows: [{ id: 'long', v: { f1: 'x'.repeat(2_000_000) } }] }); add(G, 'and back');
  await until(() => G.blobs.has(h) && names(A).includes('and back') && G.view().some((e) => e.op === 'rows+'), [A, G], 'it all arrives', 60000);
  await until(() => A.directBytes() === 0 && G.directBytes() === 0, [A, G], 'and is let go');
  wire.length = 0; for (let i = 0; i < 4; i++) { await A.syncOnce(); await G.syncOnce(); }
  assert.ok(!travelled().includes('"t":"put"'), 'nothing is sent a second time');
});

test('18. where there is no peer connection, or the app did not ask for one, the route is not there', async () => {
  const r = await relay(); const A = await open({ rtc: undefined }); add(A, 'x'); await A.share({ routes: [`relay:${r.url}`] }); await on(A);
  assert.ok(!A.routeList().some((x) => x.uri.startsWith('webrtc'))); assert.deepEqual(A.directPeers(), []);
});

/* ---- off until this device turned it on ------------------------------------------------------------------------------------------------ */

/** every peer connection made (with the ICE setting it was given, which says whose it is) and every request for a one-time drop on one relay
 *  (an earlier test's devices, closing, may still be taking their introductions back from theirs) */
function watch(t) {
  const made = [], asked = [], Real = globalThis.RTCPeerConnection, real = globalThis.fetch;
  globalThis.RTCPeerConnection = class extends Real { constructor(config) { super(config); made.push(config?.iceServers?.[0]?.urls || ''); } };
  globalThis.fetch = (u, opts = {}) => { if (String(u).includes('/pair/')) asked.push([opts.method || 'GET', String(u)]); return real(u, opts); };
  t.after(() => { globalThis.RTCPeerConnection = Real; globalThis.fetch = real; });
  return { made, drops: (r) => asked.filter(([, u]) => u.startsWith(`${r.url}/`)).map(([method, u]) => `${method} ${u.split('/pair/')[1]}`) };
}
const marked = (who) => ({ ...FAST, ice: () => [{ urls: `turn:${who}.invalid:3478` }] });
const by = (made, who) => made.filter((u) => u === `turn:${who}.invalid:3478`).length;
/** the drop another device would leave an introduction for `to` in (engine.mjs, `drop`) */
const inbox = (link, to) => sha(new TextEncoder().encode(`eodb-signal/1|${parseJoin(link).key}|direct|offer|${to}`)).slice(0, 32);
/** what the requests to the relay's drops were, by whose introduction inbox each touched: for a failing assertion to say, so that nobody has to match hashes by hand.
 *  An answer inbox is named by a one-time number, so every other inbox reads as "an answer inbox". `devices` is { A, G, ... } */
const said = (seen, r, link, devices) => {
  const name = {}; for (const [who, s] of Object.entries(devices)) name[inbox(link, id(s))] = `the introduction inbox of ${who}`;
  const n = {}; for (const d of seen.drops(r)) { const [method, h] = d.split(' '); const k = `${method} ${name[h] || 'an answer inbox'}`; n[k] = (n[k] || 0) + 1; }
  return Object.entries(n).map(([k, c]) => `${k} x${c}`).join('; ') || 'nothing at the drops';
};
const passes = async (spaces, n = 15) => { for (let i = 0; i < n; i++) { for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(30); } };

test('19. off by default: nothing is dialled and nothing is signalled until this device turns it on', async (t) => {
  const seen = watch(t);
  const r = await relay(); const A = await open({ rtc: marked('a') }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, rtc: marked('g') });
  add(G, 'by the relay'); await passes([G, A]);
  assert.ok(names(A).includes('by the relay'), 'syncing itself is as before');
  assert.equal(A.directOn, false); assert.equal(G.directOn, false);
  assert.deepEqual(seen.made, [], 'no peer connection was made');
  assert.deepEqual(seen.drops(r), [], 'no drop was asked for or left');
  assert.deepEqual(A.directPeers(), []); assert.ok(!A.routeList().some((x) => x.uri.startsWith('webrtc')));
});

test('20. one device turning it on does not make another dial, answer or look for it', async (t) => {
  const seen = watch(t);
  // A waits a long time for an answer. After `answerMs` a caller takes its own unanswered offer back out of the other's inbox (peers.mjs, dial): a GET of G's inbox that is A's, and which this
  // test cannot tell from G looking. With the usual 3 seconds the test failed whenever its 25 passes took longer than that (a slow machine), which looked like G looking and was not.
  const r = await relay(); const A = await open({ rtc: { ...marked('a'), answerMs: 600_000 } }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, rtc: marked('g') });
  await passes([G, A], 3);
  await on(A);
  await passes([A, G], 25);
  const did = () => `the requests were: ${said(seen, r, link, { A, G })}`;
  assert.ok(by(seen.made, 'a') > 0, 'the one that turned it on is calling');
  assert.ok(seen.drops(r).includes(`PUT ${inbox(link, id(G))}`), `and has left an introduction for the other. ${did()}`);
  assert.equal(by(seen.made, 'g'), 0, 'which makes no peer connection');
  assert.ok(!seen.drops(r).includes(`GET ${inbox(link, id(G))}`), `does not look for the introduction left for it. ${did()}. Only the caller, giving up after its answer wait, can take its own offer back`);
  assert.ok(!seen.drops(r).includes(`PUT ${inbox(link, id(A))}`), `and leaves none. ${did()}`);
  assert.equal(G.directOn, false); assert.deepEqual(G.directPeers(), []); assert.deepEqual(A.directPeers(), []);
});

test('21. nothing written in the log, and nothing in a share link, turns it on', async (t) => {
  const seen = watch(t);
  const r = await relay(); const A = await open({ rtc: marked('a') }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`, 'webrtc:peers'] }); await A.settle();
  assert.ok(parseJoin(link).routes.includes('webrtc:peers'), 'the link names the route');
  const G = await open({ join: link, rtc: marked('g') });
  A.announceRoute('webrtc:peers'); await A.addRoute('webrtc:everyone');
  A.append('space=', { name: 'x', direct: true }); A.append('dev=', { device: G.devicePub, direct: true });
  G.announceRoute('webrtc:peers'); G.append('space=', { name: 'y', direct: true });
  await passes([A, G]);
  assert.equal(A.directOn, false); assert.equal(G.directOn, false);
  assert.deepEqual(seen.made, []); assert.deepEqual(seen.drops(r), []);
});

test('22. the choice is this device\'s own and is kept: off at first, on after turning it on, off after turning it off', async () => {
  const r = await relay(); const b = mk(), g = mk(); const A = await open(b); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ ...g, join: link }); await G.settle();
  A.close(); G.close();
  const A2 = await open(b), G2 = await open(g);
  assert.equal(A2.directOn, false); assert.equal(G2.directOn, false);
  await on(A2); await A2.settle(); A2.close();
  const A3 = await open(b);
  assert.equal(A3.directOn, true, 'kept on this device');
  assert.equal(G2.directOn, false, 'and the other device is as it was');
  await A3.setDirect(false); await A3.settle(); A3.close();
  assert.equal((await open(b)).directOn, false);
});

test('23. removing a device, which makes a new key, leaves each device\'s own choice as it was', async () => {
  const { r, A, G, link } = await pair(); const L = await open({ join: link });
  await until(() => A.devices().length === 2 && A.devices().every((d) => d.ready), [L, G, A], 'all known');
  await A.removeDevices([L.devicePub]); add(A, 'after');
  await until(() => names(G).includes('after'), [A, G], 'the one that stays follows');
  assert.equal(A.directOn, true); assert.equal(G.directOn, true); assert.equal(L.directOn, false);
  await stop(r);
});

test('24. turned off in one window, the other windows of this device hang up too', async () => {
  const r = await relay(); const b = mk(); const A = await open(b); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const second = await open(b), G = await open({ join: link });
  await on(second); await on(G); await passes([second], 1);
  await until(() => linked(second, G), [second, G], 'one window connected');
  await A.setDirect(false);
  await passes([second], 2);
  assert.equal(second.directOn, false); assert.deepEqual(second.directPeers(), []);
  await on(second); await passes([A], 1);
  assert.equal(A.directOn, true, 'and the window that turned it off hears when it is turned on again');
});

test('24b. an "off" that cannot be saved still holds where it was said', async () => {
  const r = await relay(); const b = mk(); const real = b.backend.putMeta.bind(b.backend); let full = false;
  b.backend.putMeta = async (k, v) => { if (full && k === 'secret:direct') throw new Error('no room'); return real(k, v); };
  const A = await open(b); add(A, 'start'); await A.share({ routes: [`relay:${r.url}`] }); await on(A);
  full = true;
  await assert.rejects(A.setDirect(false), /no room/);
  await passes([A], 3);
  assert.equal(A.directOn, false);
});

test('25. turned off while an introduction is being made, nothing more is sent about this device', async (t) => {
  const seen = watch(t);
  const r = await relay(); const A = await open({ rtc: marked('a') }); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link, rtc: marked('g') });
  await passes([G, A], 3);
  await on(A);   // calling G, which will never answer
  await A.setDirect(false);
  await sleep(200); const after = seen.drops(r).length;
  await passes([A], 10);
  assert.equal(seen.drops(r).length, after, 'no more drops are asked for or left');
});

/* ---- what another device can make this one hold or do ---------------------------------------------------------------------------------- */

test('26. a connected device can put only sealed parts of the space here, and only so much', async () => {
  const b = bench(), one = I.generateKey(), two = I.generateKey();
  const limits = { box: 5000 };
  const x = b.device(one, one, two), y = b.device(two, two, one, { limits });
  await b.tick([x, y]); const to = x.links()[0].raw;
  await assert.rejects(to.putNew('anything-else', new Uint8Array(10)), /only sealed parts/);
  await assert.rejects(to.putNew('x'.repeat(5000), new Uint8Array(10)), /only sealed parts/);
  await to.putNew(`blob/${'a'.repeat(64)}`, new Uint8Array(3000));
  await assert.rejects(to.putNew(`blob/${'b'.repeat(64)}`, new Uint8Array(3000)), /no room/);
  assert.equal(y.held(), 3000);
  assert.equal(await to.get(`blob/${'c'.repeat(64)}`), null, 'the other end is not asked for what it was never sent');
  y.links()[0].raw.letGo(new Set([`blob/${'a'.repeat(64)}`])); assert.equal(y.held(), 0);
  await to.putNew(`blob/${'b'.repeat(64)}`, new Uint8Array(3000));
  x.close(); await sleep(60); assert.equal(y.held(), 0, 'what a device sent goes with its last connection');
  b.close();
});

test('27. what waits unread is let go after a while', async () => {
  const b = bench(), one = I.generateKey(), two = I.generateKey();
  const x = b.device(one, one, two), y = b.device(two, two, one, { limits: { staleMs: 50 } });
  await b.tick([x, y]);
  await x.links()[0].raw.putNew(`blob/${'a'.repeat(64)}`, new Uint8Array(100));
  await sleep(100); y.links()[0].raw.letGo(new Set());
  assert.equal(y.held(), 0); b.close();
});

test('28. many grants do not make many calls at once, and one device cannot hold many connections', async (t) => {
  const seen = watch(t);
  const b = bench(), one = I.generateKey(), two = I.generateKey();
  const crowd = Array.from({ length: 40 }, () => I.generateKey()).map((k) => ({ id: k.pub.slice(0, 8), pub: k.pub }));
  const x = b.device(one, one, two, { members: () => crowd });
  x.tick(); x.tick(); x.tick(); await sleep(50);
  assert.equal(seen.made.length, 4, 'four at a time');
  b.close();
  const y = b.device(one, one, two), windows = [];
  for (let i = 0; i < 7; i++) { windows.push(b.device(two, two, one, { tab: `w${i}` })); await b.tick([y, windows[i]], 12); }
  assert.equal(y.links().length, 4, 'no more than four windows of one device');
  b.close();
});

test('29. another device\'s introduction names only so many addresses', async (t) => {
  const given = [], Real = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Real { async setRemoteDescription(d) { given.push(d.sdp); return super.setRemoteDescription(d); } };
  t.after(() => { globalThis.RTCPeerConnection = Real; });
  I.usePure();
  const one = I.generateKey(), two = I.generateKey(), te = new TextEncoder();
  const sdp = ['v=0', ...Array.from({ length: 200 }, (_, i) => `a=candidate:${i} 1 udp 1 10.0.0.${i} 9 typ host`)].join('\r\n');
  const m = { from: two.pub, to: one.pub.slice(0, 8), nonce: '0123456789abcdef', tab: 'aaaa', sdp };
  m.sig = I.signBytes(two.priv, te.encode(`eodb-direct/1|offer|${m.from}|${m.to}|${m.nonce}|${m.tab}|${m.sdp}`));
  let drop = await pack(m);
  const x = peerLinks({ self: { pub: one.pub, tab: 'aaaa', sign: (s) => I.signBytes(one.priv, te.encode(s)) }, members: () => [{ id: two.pub.slice(0, 8), pub: two.pub }], verify: (pub, s, sig) => I.verifyBytes(pub, te.encode(s), sig),
    intro: { put: async () => 'here', take: async (label) => { if (!label.startsWith('offer|') || !drop) return null; const bytes = drop; drop = null; return { bytes, via: 'here' }; } }, holds: async () => [], listenMs: 0, answerMs: 200 });
  x.tick(); await sleep(100);
  const answered = given.find((s) => s.startsWith('v=0'));
  assert.ok(answered, 'the introduction was acted on');
  assert.equal(answered.split('a=candidate:').length - 1, 32);
  x.close();
});

test('30. frames that carry nothing cannot pile up without end', async (t) => {
  let raw = null; const proto = globalThis.RTCPeerConnection.prototype, make = proto.createDataChannel;
  proto.createDataChannel = function (...a) { raw = make.apply(this, a); return raw; };
  t.after(() => { proto.createDataChannel = make; wire.length = 0; });
  const box = { a: null, b: null };
  const one = { send: (m) => box.b(m), onMessage: (cb) => { box.a = cb; } }, two = { send: (m) => box.a(m), onMessage: (cb) => { box.b = cb; } };
  const waiting = webrtcChannel({ signaler: two, initiator: false }); const [, other] = await Promise.all([webrtcChannel({ signaler: one, initiator: true }), waiting]);
  let closed = false; other.onClose(() => { closed = true; });
  for (let i = 0; i < 600_000 && raw.readyState === 'open'; i++) { raw.send('+'); if (i % 20_000 === 0) { wire.length = 0; await sleep(1); } }
  await sleep(100);
  assert.equal(closed, true);
});

test('31. a linked device cannot set the video relay a direct connection would use, nor bring back one the maker removed', async () => {
  const r = await relay(); const A = await open(); add(A, 'start'); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link });
  A.append('ice=', { urls: ['turn:old.example:3478'], username: 'u', credential: 'c' }); const removal = A.append('ice=', { urls: [] }); await passes([A, G], 3);
  G.append('retract', { of: removal.id, why: 'bring it back' }); G.append('ice=', { urls: ['turn:theirs.example:3478'] }); add(G, 'and an ordinary change');
  await passes([G, A], 3);
  assert.ok(names(A).includes('and an ordinary change'), 'the rest of what it wrote arrives');
  assert.deepEqual(A.view().filter((e) => e.op === 'ice=').map((e) => e.body.urls), [['turn:old.example:3478'], []], 'only the maker\'s word');
  assert.ok(!A.view().some((e) => e.op === 'retract' && e.body.of === removal.id), 'and the removal stands');
});
