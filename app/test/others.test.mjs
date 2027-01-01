// Holding sealed pieces for strangers, and placing them with strangers (others-meet.mjs, others-hold.mjs, others-place.mjs). The browser's peer connection is stood in for (rtc-standin.mjs), and so is the Nostr relay;
// the same with real browsers is app/e2e/others.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from './rtc-standin.mjs';
import { startNostrRelay } from './nostr-standin.mjs';
import { makeMeet, hex } from '../others-meet.mjs';
import { makeShelf, serveStranger, holderClient, boxOf, markOf, sha, LIMITS } from '../others-hold.mjs';
import { othersPlace, sealsFor, SIZES, MOST } from '../others-place.mjs';
import { operatorOf } from '../repack.mjs';
import { vetRoute, unreachableHere } from '../route-policy.mjs';
import { whyNot } from '../others.mjs';
import * as Nostr from '../nostr.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const MB = 1024 * 1024, EASY = { startBits: 4, sizes: null }, closers = [];
test.afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const rand = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(u.subarray(i, i + 65536)); return u; };
const secretOf = () => hex(rand(32)), name = () => `s1/${hex(rand(30))}`;
const shelfOf = (o = {}) => makeShelf({ backend: B.memoryBackend(), room: () => o.room ?? 100 * MB, limits: { ...EASY, ...o.limits }, now: o.now });
/** two ends in memory; closing one closes both */
const memoryChannelPair = () => { let shut = false; const hear = [null, null], end = [[], []], close = () => { if (shut) return; shut = true; for (const f of end.flat()) f(); }, side = (i) => ({ send: (m) => { if (!shut) hear[1 - i]?.(m); }, onMessage: (f) => { hear[i] = f; }, onClose: (f) => { end[i].push(f); }, close }); return [side(0), side(1)]; };
const speak = async (shelf, pass, back) => { const [a, b] = memoryChannelPair(); serveStranger(b, shelf); const c = holderClient(a, { waitMs: 3000 }); closers.push(() => c.close()); await c.hi(pass, back); const put = c.put, del = c.del; c.put = (n, b, k = markOf('w' + n)) => put(n, b, k); c.del = (n, w = 'w' + n) => del(n, w); return c; };
const code = (c) => (e) => e.code === c;

/** a world of strangers: `n` devices that hold, one Nostr relay between them */
async function world(n, o = {}) {
  const r = await startNostrRelay(); closers.push(() => r.close()); const holders = [];
  const meet = () => { const m = makeMeet({ relays: () => [r.url], answerMs: 3000, near: true, bits: 4 }); closers.push(() => m.close()); return m; };
  const add = async () => { const m = meet(), sk = Nostr.newKey(), shelf = await shelfOf(o), lines = new Set(); const h = m.hold({ sk, room: () => shelf.free(), took: (c, at) => { lines.add(c); serveStranger(c, shelf, { at }); } }); await h.tell(); const x = { id: h.id, shelf, off() { h.stop(); for (const c of lines) c.close(); m.close(); } }; closers.push(() => x.off()); holders.push(x); return x; };
  for (let i = 0; i < n; i++) await add();
  const place = (secret, extra = {}) => { const p = othersPlace({ secret: async () => secret, meet: meet(), backend: B.memoryBackend(), lookMs: 1e8, restMs: 1e8, soonMs: 1e8, ...extra }); closers.push(() => p.close()); return p; };
  return { r, holders, meet, add, place };
}

test('1. a stranger leaves pieces, lists them, reads them and takes them back; another stranger sees none of it', async () => {
  const s = await shelfOf(), a = await speak(s, sha('a')), b = await speak(s, sha('b')), x = rand(5000);
  await a.put('one', x); assert.deepEqual(await a.get('one'), x); assert.deepEqual([...(await a.list()).keys()], ['one']);
  assert.equal((await b.list()).size, 0); assert.equal(await b.get('one'), null); assert.equal(await b.get('one'), null);
  await assert.rejects(a.put('one', rand(5000)), code('EXISTS')); assert.equal(await a.del('one', 'another word'), 'not yours'); assert.equal(s.held(), 5000); assert.equal(await a.del('one'), ''); assert.equal(s.held(), 0);
});

test('2. the limits hold: size, a box, the whole, bytes a day, and a new box costs work', async () => {
  let s = await shelfOf({ limits: { box: 3000 } }), c = await speak(s, sha('a')); await c.put('a', rand(2000)); await assert.rejects(c.put('b', rand(2000)), code('FULL'));
  await assert.rejects(c.put('c', rand(MB + 1)), code('SIZE')); await assert.rejects((await speak(await shelfOf({ limits: { sizes: LIMITS.sizes } }), sha('a'))).put('c', rand(5000)), code('SIZE'), 'only the four sizes'); await assert.rejects(c.put('c', rand(5)), code('SIZE'));
  s = await shelfOf({ room: 3000 }); await (await speak(s, sha('a'))).put('a', rand(2000)); await assert.rejects((await speak(s, sha('b'))).put('a', rand(2000)), code('FULL'));
  s = await shelfOf({ limits: { dayBytes: 10_000 } }); c = await speak(s, sha('a')); await c.put('a', rand(3000)); await assert.rejects(c.get('a'), code('LATER'));
  s = await shelfOf(); const [x, y] = memoryChannelPair(); serveStranger(y, s); const got = []; x.onMessage((t) => got.push(JSON.parse(t)));
  x.send(JSON.stringify({ i: 1, t: 'hi', pass: sha('n') })); x.send(JSON.stringify({ i: 2, t: 'put', n: 'a', k: sha('k'), b: btoa('x'.repeat(100)) })); await new Promise((r) => setTimeout(r, 50));
  assert.equal(got[1].e, 'WORK'); assert.equal(s.held(), 0);
});

test('3. what a stranger sends that is not understood changes nothing, and a line that floods or talks nonsense is closed', async () => {
  const s = await shelfOf(), say = async (...m) => { const [a, b] = memoryChannelPair(); let shut = false; const got = []; a.onClose(() => { shut = true; }); a.onMessage((t) => got.push(JSON.parse(t))); serveStranger(b, s); for (const x of m) a.send(typeof x === 'string' ? x : JSON.stringify(x)); await new Promise((r) => setTimeout(r, 40)); return { shut, got }; };
  assert.equal((await say('not json')).shut, true); assert.equal((await say('null')).shut, true); assert.equal((await say({ t: 'hi' })).shut, true);
  const hi = { i: 1, t: 'hi', pass: sha('z') };
  for (const m of [{ i: 2, t: 'list' }, { i: 2, t: 'get', n: 'a' }]) assert.equal((await say(m)).got[0].e, 'BAD', 'nothing before hi');
  for (const m of [{ i: 2, t: 'get', n: '../x' }, { i: 2, t: 'get', n: { a: 1 } }, { i: 2, t: 'put', n: '__proto__ ', b: 'AAAA' }, { i: 2, t: 'constructor', n: 'a' }, { ...hi, i: 2 }]) assert.equal((await say(hi, m)).got[1].e, 'BAD', JSON.stringify(m));
  assert.equal((await say(hi, ...Array.from({ length: 500 }, (_, i) => ({ i: i + 2, t: 'list' })))).shut, true); assert.equal(s.held(), 0);
});

test('4. a piece ends after its days, and when the person needs the room the oldest go first', async () => {
  let t = Date.now(), room = 10_000; const s = await makeShelf({ backend: B.memoryBackend(), room: () => room, now: () => t, limits: EASY }), box = boxOf(sha('a'));
  await s.put(box, 'old', rand(4000)); t += 86_400_000; await s.put(box, 'new', rand(4000)); room = 5000; await s.sweep(); assert.deepEqual(s.list(box).map((x) => x[0]), ['new']);
  t += 31 * 86_400_000; await s.sweep(); assert.equal(s.held(), 0);
});

test('5. what is held is there after a restart', async () => {
  const backend = B.memoryBackend(), x = rand(900), one = await makeShelf({ backend, room: () => MB, limits: EASY }), box = boxOf(sha('a')); await one.put(box, 'a', x);
  const two = await makeShelf({ backend, room: () => MB }); assert.equal(two.held(), 900); assert.deepEqual(await two.get(box, 'a'), x);
});

test('6. strangers find each other through a public relay; pieces go to three of them, and a device with the secret alone gets all back', async () => {
  const w = await world(5), secret = secretOf(), p = w.place(secret), all = new Map(); for (const n of [10, 3000, 20_000, 200_000, MOST]) { const k = name(), v = rand(n); all.set(k, v); await p.putNew(k, v); }
  await p.look(); await p.look(); const st = await p.state(); assert.equal(st.pieces, 5); assert.equal(st.safe, 5, st.said); assert.equal(st.holders, 5);
  const q = w.place(secret); await q.look(); assert.deepEqual(new Set(await q.list()), new Set(all.keys())); for (const [k, v] of all) assert.deepEqual(await q.get(k), v);
  const other = w.place(secretOf()); await other.look(); assert.deepEqual(await other.list(), []);
});

test('6b. the two ends of a call agree whatever their keys (a Nostr key leaves out its sign, so half of all pairs differ in it)', async () => {
  const w = await world(0), m = w.meet(); for (let i = 0; i < 12; i++) { const h = await w.add(), c = await m.call(h.id); c.close(); h.off(); }
});

test('6c. a device that holds answers under a key of its own for each box it has elsewhere, which no note names', async () => {
  const w = await world(0), a = w.meet(), b = w.meet(), own = Nostr.newKey(), k = Nostr.newKey(), took = []; const h = a.hold({ sk: own, room: async () => MB, took: (c, at) => took.push(at) }); closers.push(() => h.stop()); await h.tell();
  const id = h.also(k); await new Promise((r) => setTimeout(r, 400)); (await b.call(id)).close(); (await b.call(h.id)).close(); assert.deepEqual(took, [id, h.id]); assert.deepEqual((await b.find()).map((x) => x.id), [h.id]);
});

test('6d. a box with more names than one message may hold is listed whole', async () => {
  const s = await shelfOf({ limits: { page: 7 } }), c = await speak(s, sha('a')); for (let i = 0; i < 20; i++) await c.put('n' + i, rand(40)); assert.equal((await c.list()).size, 20);
});

test('7. what the holders have cannot be matched: no name, no box and no bytes in common, only the four sizes; nor does the relay see any of it', async () => {
  const w = await world(3), p = w.place(secretOf()), v = rand(5000), k = name(); await p.putNew(k, v); await p.putNew(name(), rand(100)); await p.look();
  const seen = []; for (const h of w.holders) for (const box of new Set((await h.shelf.dump()).map((x) => x.box))) for (const [n] of h.shelf.list(box)) seen.push({ h: h.id, box, n, b: await h.shelf.get(box, n) });
  assert.ok(seen.length >= 9); assert.equal(new Set(seen.map((x) => x.n)).size, seen.length); assert.equal(new Set(seen.map((x) => x.box)).size, 3); assert.equal(new Set(seen.map((x) => sha(x.b))).size, seen.length);
  for (const x of seen) { assert.ok(SIZES.includes(x.b.length)); assert.ok(!Buffer.from(x.b).includes(Buffer.from(v.subarray(0, 16)))); assert.ok(!x.n.includes(k.slice(3, 20))); }
});

test('8. a holder that goes is replaced from the copies that are left', async () => {
  let t = Date.now(); const w = await world(3), p = w.place(secretOf(), { now: () => t, restMs: 0 }), k = name(), v = rand(9000); await p.putNew(k, v); await p.look(); t += 1000; await p.look(); assert.equal((await p.state()).safe, 1);
  w.holders[0].off(); w.holders[1].off(); await w.add(); await w.add(); t += 60_000; await p.look(); t += 4 * 86_400_000; await p.look(); t += 1000; await p.look();
  const st = await p.state(); assert.equal(st.safe, 1, st.said); w.holders[2].off(); assert.deepEqual(await p.get(k), v);
});

test('8b. a device that was off, or cut off, for days gives up none of its holders', async () => {
  let t = Date.now(), cut = false; const w = await world(3), m = w.meet(), k = name(); const shaky = { find: async () => { if (cut) throw new Error('offline'); return m.find(); }, call: async (id) => { if (cut) throw new Error('offline'); return m.call(id); } };
  const p = w.place(secretOf(), { now: () => t, restMs: 0, meet: shaky }); await p.putNew(k, rand(500)); await p.look(); t += 1000; await p.look(); t += 6 * 86_400_000; await p.look(); assert.deepEqual([(await p.state()).holders, (await p.state()).safe], [3, 1]);
  cut = true; await p.look(); t += 6 * 86_400_000; await p.look(); await p.look(); cut = false; await p.look(); t += 1000; await p.look(); assert.deepEqual([(await p.state()).holders, (await p.state()).safe], [3, 1]);
});

test('9. a holder that loses or changes what it holds is found out and left', async () => {
  const w = await world(4), p = w.place(secretOf(), { restMs: 0 }), k = name(), v = rand(9000); await p.putNew(k, v); await p.look();
  const bad = []; for (const h of w.holders) if (h.shelf.count() > 1) {   // a piece, and not the list of holders alone, which all four have
    h.shelf.get = async () => rand(16384); bad.push(h); if (bad.length === 1) break; }
  for (let i = 0; i < 4; i++) await p.look(); const st = await p.state(); assert.equal(st.holders, 3); assert.equal(st.safe, 1, st.said); assert.deepEqual(await p.get(k), v);
});

test('10. a piece taken back is gone from every holder; the space\'s other devices cannot take it away, but let it end', async () => {
  const w = await world(3), secret = secretOf(), p = w.place(secret, { restMs: 0 }), k = name(); await p.putNew(k, rand(9000)); await p.look(); const before = w.holders.map((h) => h.shelf.held());
  const q = w.place(secret); await q.look(); await q.del(k); await q.look(); assert.deepEqual(await q.list(), []); w.holders.forEach((h, i) => assert.ok(h.shelf.held() >= before[i], 'not its to take away'));
  await q.wipe(); w.holders.forEach((h, i) => assert.ok(h.shelf.held() >= before[i] - 16384));
  await p.del(k); assert.deepEqual(await p.list(), []); assert.equal(await p.get(k), null); await p.look(); w.holders.forEach((h, i) => assert.ok(h.shelf.held() < before[i]));
  await p.putNew(name(), rand(10)); await p.look(); await p.wipe(); for (const h of w.holders) assert.ok(h.shelf.held() <= 16384);
});

test('11. with no stranger there, a piece waits here, is still given, and nothing hangs', async () => {
  const w = await world(0), p = w.place(secretOf()), k = name(), v = rand(700); const t = Date.now(); await p.putNew(k, v); assert.deepEqual(await p.list(), [k]); assert.deepEqual(await p.get(k), v); assert.ok(Date.now() - t < 1000);
  await p.look(); assert.equal((await p.state()).safe, 0); await assert.rejects(p.putNew(k, rand(700)), (e) => e.status === 409); await assert.rejects(p.putNew(name(), rand(MOST + 1)), (e) => e.status === 413);
});

test('11b. a device with the key and nothing else yet asks before it says what there is, and says so when nobody answers', async () => {
  const w = await world(3), secret = secretOf(), p = w.place(secret), k = name(); await p.putNew(k, rand(50)); await p.look(); assert.deepEqual(await w.place(secret).list(), [k]);
  const none = await world(0); await assert.rejects(none.place(secret).list(), (e) => e.status === 503);
});

test('12. who holds for others gets more room, in the measure of what it is seen to keep; who only says so does not', async () => {
  const w = await world(2), [H, G] = w.holders, m = w.meet(), pass = sha('mine'), box = boxOf(pass), big = 60 * 1024; H.shelf.limits.box = 40 * 1024;
  const c = await speak(H.shelf, pass, G.id); await c.put('a', rand(1000)); await assert.rejects(c.put('b', rand(big)), code('FULL'));
  const round = async () => { for (let i = 0; i < 12; i++) await H.shelf.tryBacks(m.call, H.id); }; await round(); await assert.rejects(c.put('b', rand(big)), code('FULL'), 'G does not say the box is its own');
  await G.shelf.vouch(G.id, box); await assert.rejects(c.put('b', rand(big)), code('FULL'), 'not yet seen to keep it'); for (let i = 0; i < 6; i++) await round(); await c.put('b', rand(big));
});

test('13. strangers\' copies are never counted as safe, nor used over Tor, and the log can name no stranger', () => {
  assert.equal(operatorOf('others:devices'), ''); assert.ok(unreachableHere('others:devices', { torOnly: true })); assert.equal(vetRoute('others:devices').ok, true); assert.equal(vetRoute('others:ab').ok, false);
});

test('14. a device holds only where it may', async () => {
  const pc = { onLine: true, userAgent: 'Macintosh', maxTouchPoints: 0 }, phone = { onLine: true, userAgent: 'Android Mobile' }, on = { rtc: true };
  assert.equal(await whyNot({ ...on, nav: pc }), ''); assert.ok(await whyNot({ ...on, nav: pc, outside: false })); assert.ok(await whyNot({ rtc: false, nav: pc })); assert.ok(await whyNot({ ...on, nav: { ...pc, connection: { saveData: true } } }));
  assert.ok(await whyNot({ ...on, nav: phone })); assert.equal(await whyNot({ ...on, nav: phone, asked: true }), '');
  const at = (type, charging) => ({ ...phone, connection: { type }, getBattery: async () => ({ charging }) }); assert.equal(await whyNot({ ...on, nav: at('wifi', true) }), ''); assert.ok(await whyNot({ ...on, nav: at('wifi', false), asked: true })); assert.ok(await whyNot({ ...on, nav: at('cellular', true), asked: true }));
});
