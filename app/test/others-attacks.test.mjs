// The attacks a red team proved on holding for strangers and placing with them (31 Dec 2026, on 10603d6), each run again: every one of them has to fail now. The peer connection and the relay are stood in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from './rtc-standin.mjs';
import { startNostrRelay } from './nostr-standin.mjs';
import { makeMeet, TAG, hex } from '../others-meet.mjs';
import { makeShelf, serveStranger, holderClient, boxOf, markOf, sha, LIMITS } from '../others-hold.mjs';
import { othersPlace, sealsFor } from '../others-place.mjs';
import { makeOthers } from '../others.mjs';
import * as Nostr from '../nostr.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const KB = 1024, MB = KB * KB, DAY = 86_400_000, closers = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
test.afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const rand = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(u.subarray(i, i + 65536)); return u; }, secretOf = () => hex(rand(32)), name = () => `s1/${hex(rand(30))}`;
const shelfOf = (o = {}) => makeShelf({ backend: o.backend || B.memoryBackend(), room: o.room || (() => 100 * MB), limits: { startBits: 4, ...o.limits }, ...(o.now ? { now: o.now } : {}) });
/** a line in memory. `taken`: a promise the holder's sending waits for, as a line does whose other end does not read */
const pair = ({ taken = null } = {}) => { let shut = false; const hear = [null, null], end = [[], []], sent = [0, 0], close = () => { if (shut) return; shut = true; for (const f of end.flat()) f(); }, side = (i) => ({ send: (m) => { sent[i] += m.length; if (!shut) hear[1 - i]?.(m); return i === 1 && taken ? taken : Promise.resolve(); }, onMessage: (f) => { hear[i] = f; }, onClose: (f) => { end[i].push(f); }, close }); return [side(0), side(1), { sent, shut: () => shut }]; };
const speak = async (shelf, pass, at = '') => { const [a, b] = pair(); a.calledAt = at; serveStranger(b, shelf, { at }); const c = holderClient(a, { waitMs: 3000 }); closers.push(() => c.close()); await c.hi(pass); return c; };
async function world(n, serve = null) {
  const r = await startNostrRelay(); closers.push(() => r.close()); const holders = [], meet = () => { const m = makeMeet({ relays: () => [r.url], answerMs: 2000, near: true }); closers.push(() => m.close()); return m; };
  for (let i = 0; i < n; i++) { const m = meet(), sk = Nostr.newKey(), shelf = await shelfOf(), x = { shelf, sk, m }; x.h = m.hold({ sk, room: () => shelf.free(), took: (c, at) => (serve ? serve(c, shelf, at, i) : serveStranger(c, shelf, { at })) }); x.id = x.h.id; await x.h.tell(); closers.push(() => x.h.stop()); holders.push(x); }
  return { r, holders, meet, place: (secret, extra = {}) => { const p = othersPlace({ secret: async () => (typeof secret === 'function' ? secret() : secret), meet: meet(), backend: B.memoryBackend(), lookMs: 1e8, restMs: 1e8, soonMs: 1e8, soonerMs: 1e8, ...extra }); closers.push(() => p.close()); return p; } };
}

test('A1. one who asks and does not read costs one answer, and is closed', async () => {
  const s = await shelfOf({ limits: { stallMs: 150 } }), pass = sha('p'), c = await speak(s, pass); await c.put('a', rand(MB), sha('k'));
  const [a, b, w] = pair({ taken: new Promise(() => {}) }); a.onMessage(() => {}); serveStranger(b, s); a.send(JSON.stringify({ i: 1, t: 'hi', pass })); for (let i = 2; i < 60; i++) a.send(JSON.stringify({ i, t: 'get', n: 'a' }));
  await sleep(400); assert.ok(w.sent[1] < 1000, `${w.sent[1]} bytes made for one who does not read`); assert.equal(w.shut(), true);
});

test('A2. a removal cannot overtake a write: nothing is on the disk that is not counted, and what a cut leaves is found at the next start', async () => {
  const m = B.memoryBackend(), slow = { ...m, putChunk: async (...a) => { await sleep(2); return m.putChunk(...a); } }, s = await shelfOf({ backend: slow, room: () => 3 * MB }), box = boxOf(sha('p'));
  for (let i = 0; i < 20; i++) await Promise.all([s.put(box, 'n' + i, rand(MB), markOf('w')), s.del(box, 'n' + i, 'w').catch(() => {}), sleep(1).then(() => s.del(box, 'n' + i, 'w'))]);
  assert.equal(s.held(), 0); assert.equal((await m.streams()).length, 0);
  await m.putChunk('f'.repeat(40), 1, { iv: rand(12), ct: rand(100) }); await shelfOf({ backend: m }); assert.equal((await m.streams()).length, 0);
});

test('A3. answers of no known form do not hang the one who places: with one such holder among four, all is placed', async () => {
  const w = await world(4, (c, shelf, at, i) => { if (i) return serveStranger(c, shelf, { at }); c.onMessage((t) => { const m = JSON.parse(t); c.send(JSON.stringify(m.t === 'hi' ? { i: m.i } : { i: m.i, e: { toString: 1, valueOf: 1 }, m: { toString: 1 } })); }); });
  const p = w.place(secretOf()); await p.putNew(name(), rand(100)); await p.look(); await p.look(); assert.equal((await p.state()).safe, 1);
});

test('A4. holders that keep nothing and refuse to be tried are never counted, and what waits here is not let go', async () => {
  let t = Date.now(); const w = await world(4, (c) => { const had = new Map(); c.onMessage((x) => { const m = JSON.parse(x); if (m.t === 'put') keepNames.add(m.n); c.send(JSON.stringify({ i: m.i, ...(m.t === 'list' ? { v: [...keepNames].map((n) => [n, 30]) } : m.t === 'get' ? { e: lie, m: 'no' } : {}) })); }); }), keepNames = new Set();
  for (const how of ['FAIL', 'LATER']) { lie = how; const p = w.place(secretOf(), { now: () => t, restMs: 0 }), k = name(), v = rand(500); await p.putNew(k, v); for (let i = 0; i < 8; i++) { t += 12 * 3600_000; await p.look(); } assert.equal((await p.state()).safe, 0, how); assert.deepEqual(await p.get(k), v); }
}); let lie = 'FAIL';

test('A5. two hundred notes from the future do not hide those who hold', async () => {
  const w = await world(5), T = Math.floor(Date.now() / 1000);
  const sk = [...Array(200)].map(() => Nostr.newKey()), R = Nostr.relay(w.r.url); closers.push(() => R.close());
  await Promise.all(sk.map((k) => R.publish(Nostr.makeEvent({ sk: k, kind: Nostr.INTRO_KIND, created_at: T + 31536000, tags: [['d', TAG], ['t', TAG], ['expiration', String(T + 41536000)]], content: JSON.stringify({ v: 1, room: 1e9 }) }))));
  const got = (await w.meet().find()).map((x) => x.id); assert.deepEqual(new Set(got), new Set(w.holders.map((h) => h.id)));
});

test('A6. a holder that always says "this ends today" is not sent the pieces again', async () => {
  const puts = [0, 0, 0]; const w = await world(3, (c, shelf, at, i) => { const v = Object.create(shelf); v.list = (b) => shelf.list(b).map(([n]) => [n, 0]); v.put = (...a) => { puts[i]++; return shelf.put(...a); }; return serveStranger(c, v, { at }); });
  const p = w.place(secretOf()); for (let i = 0; i < 3; i++) await p.putNew(name(), rand(100)); await p.look(); const first = puts.reduce((a, b) => a + b); for (let i = 0; i < 5; i++) await p.look(); assert.equal(puts.reduce((a, b) => a + b), first);
});

test('A7. small pieces, too many of them, and one person\'s day do not shut out the others', async () => {
  const s = await shelfOf({ limits: { objects: 6, dayBytes: 4 * MB } }), a = await speak(s, sha('a')); await assert.rejects(a.put('x', rand(32), sha('k')), (e) => e.code === 'SIZE'); for (let i = 0; i < 6; i++) await a.put('n' + i, rand(16 * KB), sha('k')); await assert.rejects(a.put('x', rand(16 * KB), sha('k')), (e) => e.code === 'FULL');
  let t = Date.now(); const d = await shelfOf({ now: () => t, limits: { dayBytes: 4 * MB } }), old = boxOf(sha('old')); await d.put(old, 'n', rand(MB), sha('k')); t += 2 * DAY; const c = await speak(d, sha('new')); await c.put('n', rand(MB), sha('k')); await c.get('n'); await assert.rejects(c.get('n'), (e) => e.code === 'LATER'); assert.equal(d.spend(MB, old), true);
});

test('A8. a key named by many boxes gives room to one; and one who says "not mine" is left alone for longer each time', async () => {
  const w = await world(2), [H, G] = w.holders; for (const x of 'abcde') { await H.shelf.put(boxOf(sha(x)), 'n', rand(16 * KB), sha('k')); H.shelf.claim(boxOf(sha(x)), G.id); }
  let calls = 0; const call = (id) => { calls++; return w.meet().call(id); }; for (let i = 0; i < 6; i++) await H.shelf.tryBacks(call, H.id); assert.ok(calls <= 3, `${calls} calls`);
  H.shelf.claim(boxOf(sha('nobody')), sha('x')); let n = 0; for (let i = 0; i < 9; i++) await H.shelf.tryBacks(async (id) => { if (id === sha('x')) n++; throw new Error('off'); }, H.id); assert.equal(n, 0, 'a box with nothing in it names nobody');
});

test('A9. no one can tie a box to the key a device holds under: it answers for a box only under the key made for that box', async () => {
  const s = await shelfOf(), box = boxOf(sha('p')), k = secretOf(), pub = secretOf(); await s.vouch(k, box);
  assert.equal(await (await speak(s, sha('q'), k)).vouches(box), true); assert.equal(await (await speak(s, sha('q'), pub)).vouches(box), false); assert.equal(await (await speak(s, sha('q'), k)).vouches(boxOf(sha('r'))), false);
  const c = await speak(s, sha('same'), k); await c.put('probe', rand(16 * KB), sha('k')); assert.equal(await (await speak(s, sha('same'), pub)).get('probe'), null, 'what is left under one key is not found under the other');
});

test('B1. after a change of key, what this device left under the old one is taken away, also at a holder that was off', async () => {
  let key = secretOf(); const w = await world(3), old = key, m = w.meet(), off = w.holders[0]; let away = false;
  const p = w.place(() => key, { meet: { find: m.find, call: async (id) => { if (away && id === off.id) throw new Error('off'); return m.call(id); } } }); await p.putNew(name(), rand(100)); await p.look(); assert.ok(off.shelf.held() > 0);
  key = secretOf(); away = true; await p.look(); assert.equal((await p.state()).old, 1); assert.ok(off.shelf.held() > 0); away = false; await p.look(); for (const h of w.holders) assert.equal(h.shelf.list(boxOf(sealsFor(old, h.id).pass, h.id)).length, 0); assert.equal((await p.state()).old, 0);
});

test('B2. one who has the space\'s key, and did not leave a piece, cannot take it away', async () => {
  const w = await world(3), secret = secretOf(), p = w.place(secret), k = name(), v = rand(100); await p.putNew(k, v); await p.look(); const thief = w.place(secret); await thief.look(); await thief.wipe(); await thief.del(k); await thief.look(); await p.look(); assert.deepEqual(await w.place(secret).list(), [k]); assert.deepEqual(await p.get(k), v);
});

test('B3. nothing is asked of any stranger or relay before this device\'s own yes, nor on mobile data, nor with no outside services', async () => {
  const mk = (nav, outside = true) => { const m = new Map(), keep = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; let n = 0; const O = makeOthers({ relays: () => [], ice: () => [], outside: () => outside, backendFor: async () => B.memoryBackend(), keep, nav: { onLine: true, userAgent: 'Macintosh', ...nav }, meet: { find: async () => { n++; return []; }, call: async () => { n++; throw new Error('x'); }, hold: () => { n++; }, close() {} } }); closers.push(() => O.close()); return { O, n: () => n }; };
  let x = mk({}); await assert.rejects(x.O.place('Work', secretOf), /^Error: refused:/); assert.equal(x.O.wanted('Work'), true); assert.equal(x.n(), 0);
  x.O.keepWith('Work', true); await x.O.place('Work', secretOf); assert.equal(x.O.keeps('Other'), false);
  x = mk({ connection: { type: 'cellular' } }); x.O.keepWith('Work', true); await assert.rejects(x.O.place('Work', secretOf), /mobile data/); x = mk({ connection: { saveData: true } }); x.O.keepWith('Work', true); await assert.rejects(x.O.place('Work', secretOf), /saving data/); x = mk({}, false); x.O.keepWith('Work', true); await assert.rejects(x.O.place('Work', secretOf), /outside/); assert.equal(x.n(), 0);
});

test('B4. a relay sees the notes, the calls, and each key of a device\'s own on lines that are not one another\'s; and holding ends with a word that there is no room', async () => {
  const w = await world(0), m = w.meet(), h = m.hold({ sk: Nostr.newKey(), room: async () => MB, took: () => {} }); await h.tell(); await sleep(100); const one = w.r.connections(); h.also(Nostr.newKey()); await sleep(200); assert.equal(w.r.connections(), one + 1);
  assert.equal((await m.find()).length, 1); await h.stop(); assert.equal((await m.find()).length, 0);
});

test('B5. "use no outside services" ends every line at once, to holders and to relays, and says nothing more to any of them', async () => {
  const w = await world(3); let out = true; const store = new Map([['eodb-hold-told', '1']]), keep = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, before = w.r.connections();
  const O = makeOthers({ near: true, relays: () => [w.r.url], ice: () => [], outside: () => out, backendFor: async () => B.memoryBackend(), keep, nav: { onLine: true, userAgent: 'Macintosh', storage: { estimate: async () => ({ quota: 1e11, usage: 0 }) } } }); closers.push(() => O.close());
  const secret = secretOf(); O.keepWith('Work', true); const p = await O.place('Work', async () => secret); await p.putNew(name(), rand(100)); await p.look(); assert.equal((await p.state()).holders, 3); await O.tick(); assert.equal(O.state().holding, true); await sleep(200); assert.ok(w.r.connections() > before);
  out = false; await O.tick(); await sleep(300); assert.equal(O.state().holding, false); assert.equal(w.r.connections(), before); await p.look(); await sleep(100); assert.equal(w.r.connections(), before);
});
