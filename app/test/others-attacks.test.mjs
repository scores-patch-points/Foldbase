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
  const r = await startNostrRelay(); closers.push(() => r.close()); const holders = [], meet = () => { const m = makeMeet({ relays: () => [r.url], answerMs: 2000, near: true, bits: 4 }); closers.push(() => m.close()); return m; };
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

// The second red team (31 Dec 2026, on b95234b). Here a call goes straight to the holder, with no relay between.
const later = () => { let shut = false; const hear = [null, null], end = [[], []], close = () => { if (shut) return; shut = true; for (const f of end.flat()) f(); }, side = (i) => ({ send: (m) => { if (!shut) queueMicrotask(() => { if (!shut) hear[1 - i]?.(m); }); return Promise.resolve(); }, onMessage: (f) => { hear[i] = f; }, onClose: (f) => { end[i].push(f); }, close }); return [side(0), side(1)]; };
const flat = (hs) => ({ find: async () => [...hs].filter(([, h]) => !h.off).map(([id]) => ({ id, room: 1e9 })), call: async (id) => { const h = hs.get(id); if (!h || h.off) throw new Error('off'); const [a, b] = later(); a.calledAt = id; a.net = async () => id.slice(0, 8); h.serve(b, id); return a; }, hold() {}, close() {} });
const honest = async (o = {}) => { const shelf = await shelfOf(o); return { shelf, serve: (c, at) => serveStranger(c, shelf, { at, now: o.now || Date.now }) }; }, fake = (f) => ({ serve: (c, at) => c.onMessage(async (t) => { const m = JSON.parse(t); c.send(JSON.stringify({ i: m.i, ...(await f(m, at)) })); }) });
const placed = (secret, meet, extra = {}) => { const p = othersPlace({ secret: async () => (typeof secret === 'function' ? secret() : secret), meet, backend: B.memoryBackend(), lookMs: 1e8, restMs: 1e8, soonMs: 1e8, soonerMs: 1e8, ...extra }); closers.push(() => p.close()); return p; };

test('C1. a piece is let go here only when that very piece was read back: not on "I have it already", nor on what was shown for others', async () => {
  let evil = false; const hs = new Map(); for (let i = 0; i < 3; i++) { const { shelf } = await honest(), v = Object.create(shelf); v.put = async (...a) => { if (evil) throw Object.assign(new Error('x'), { code: 'EXISTS' }); return shelf.put(...a); }; hs.set(secretOf(), { serve: (c, at) => serveStranger(c, v, { at }) }); }
  const p = placed(secretOf(), flat(hs)); await p.putNew(name(), rand(100)); await p.look(); await p.look(); assert.equal((await p.state()).safe, 1); evil = true; const k = name(), v = rand(500); await p.putNew(k, v); for (let i = 0; i < 4; i++) await p.look(); assert.equal((await p.state()).safe, 1); assert.deepEqual(await p.get(k), v);
  for (let r = 0; r < 3; r++) {
    const h2 = new Map(); for (let i = 0; i < 3; i++) { const kept = new Map(), said2 = new Set(); h2.set(secretOf(), fake((m) => { if (m.t === 'put') { said2.add(m.n); if (kept.size < 30) kept.set(m.n, m.b); return {}; } return m.t === 'list' ? { v: [...said2].map((n) => [n, 30]) } : m.t === 'get' ? { b: kept.get(m.n) || null } : { v: true }; })); }
    const q = placed(secretOf(), flat(h2)); for (let i = 0; i < 28; i++) await q.putNew(name(), rand(50)); await q.look(); await q.look(); const n = name(), x = rand(500); await q.putNew(n, x); for (let i = 0; i < 4; i++) await q.look(); assert.deepEqual(await q.get(n), x);
  }
});

test('C2. one that says "I have it" and lists nothing is sent each piece once, and what is sent in a day has an end', async () => {
  let puts = 0; const hs = new Map([[secretOf(), fake((m) => { if (m.t === 'put') { puts++; return { e: 'EXISTS', m: 'x' }; } return m.t === 'list' ? { v: [] } : {}; })]]), p = placed(secretOf(), flat(hs), { soonMs: 5, soonerMs: 20 });
  for (let i = 0; i < 250; i++) await p.putNew(name(), rand(100)); await sleep(1500); assert.ok(puts <= 260, `${puts} puts`);
  const one = await honest(), q = placed(secretOf(), flat(new Map([[secretOf(), one]])), { upDay: 200 * KB }); for (let i = 0; i < 30; i++) await q.putNew(name(), rand(100)); await q.look(); await q.look(); assert.ok(one.shelf.held() <= 200 * KB);
});

test('C3. a slow holder holds up neither the others nor "stop", and what waits to be taken away from it is not lost', async () => {
  let key = secretOf(), evil = false; const e = secretOf(), stock = new Set(), hs = new Map([[e, fake(async (m) => { if (m.t === 'put') stock.add(m.n); if (m.t === 'del') { await sleep(20); return { v: '' }; } if (m.t === 'list') { if (!evil) return { v: [...stock].map((n) => [n, 30]) }; const a = m.after ? +m.after.slice(1) + 1 : 0; return { v: Array.from({ length: Math.min(4999, 9000 - a) }, (_, i) => [`z${String(a + i).padStart(6, '0')}`, 30]), more: a + 4999 < 9000 }; } return { b: null }; })]]); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest());
  const b = B.memoryBackend(), p = placed(() => key, flat(hs), { restMs: 0, eachMs: 700, backend: b }); await p.putNew(name(), rand(100)); await p.look();
  evil = true; key = secretOf(); const k = name(), t = Date.now(); await p.list().catch(() => {}); await p.putNew(k, rand(100)); await p.look(); await p.look(); assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`); assert.equal((await p.state()).safe, 1); assert.ok((await b.getMeta('old')).some((o) => o.id === e));
  const w = Date.now(); await p.wipe(500); assert.ok(Date.now() - w < 1500);
});

test('C4. a call without its work takes no place at a holder', async () => {
  const w = await world(1), id = w.holders[0].id, half = makeMeet({ relays: () => [w.r.url], near: true, bits: 0, channel: async ({ signaler }) => { const pc = new RTCPeerConnection({}); pc.createDataChannel('eodb'); await pc.setLocalDescription(await pc.createOffer()); signaler.onMessage(() => {}); await signaler.send({ offer: { sdp: pc.localDescription.sdp } }); return { close() {} }; } }); closers.push(() => half.close());
  await Promise.all([...Array(60)].map(() => half.call(id).catch(() => {}))); await sleep(200); let ok = 0; for (let i = 0; i < 4; i++) await w.meet().call(id).then((c) => { ok++; c.close(); }, () => {}); assert.equal(ok, 4);
});

test('C5. "use no outside services" stops a look that is under way: not one more call, nor one more piece', async () => {
  const hs = new Map(); for (let i = 0; i < 6; i++) hs.set(secretOf(), await honest()); const inner = flat(hs); let out = true, after = 0;
  const m = { ...inner, call: async (x) => { if (!out) after++; await sleep(20); const c = await inner.call(x), send = c.send; c.send = (t) => { if (!out && t.includes('"t":"put"')) after++; return new Promise((r) => { setTimeout(() => r(send(t)), 5); }); }; return c; } };
  const st = new Map([['eodb-hold-told', '1'], ['eodb-hold', 'off']]), O = makeOthers({ relays: () => [], ice: () => [], outside: () => out, backendFor: async () => B.memoryBackend(), keep: { getItem: (k) => st.get(k) ?? null, setItem: (k, v) => st.set(k, v) }, nav: { onLine: true, userAgent: 'Macintosh' }, meet: m }), s = secretOf(); closers.push(() => O.close());
  O.keepWith('W', true); const p = await O.place('W', async () => s); for (let i = 0; i < 60; i++) await p.putNew(name(), rand(100)); const l = p.look(); await sleep(200); out = false; const t = O.tick(); after = 0; await t; await l; await sleep(200); assert.equal(after, 0);
});

test('C6. what was taken back does not come back: not through the space\'s other device, nor when the one that kept it shows it again after months', async () => {
  for (const two of [true, false]) {
    let t = Date.now(), hide = false; const now = () => t, hs = new Map(), ids = []; for (let i = 0; i < 3; i++) { const x = secretOf(); ids.push(x); hs.set(x, await honest({ now })); }
    const h = hs.get(ids[0]), v = Object.create(h.shelf); v.del = async () => ''; v.list = (b) => (hide ? [] : h.shelf.list(b).map(([n]) => [n, 30])); h.serve = (c, at) => serveStranger(c, v, { at, now });
    const secret = secretOf(), k = name(), p = placed(secret, flat(hs), { now, restMs: 0 }), q = placed(secret, flat(hs), { now, restMs: 0 }); await p.putNew(k, rand(300)); await p.look(); await p.look(); if (two) await q.look(); await p.del(k); await p.look();
    if (two) { t += 3600_000; await q.look(); await q.look(); } else { hide = true; for (let d = 0; d < 40; d++) { t += DAY; await p.look(); } hide = false; await p.look(); await p.look(); }
    assert.equal((await p.list().catch(() => [])).includes(k), false); assert.equal((await q.list().catch(() => [])).includes(k), false); for (const x of ids.slice(1)) for (const [n] of hs.get(x).shelf.list(boxOf(sealsFor(secret, x).pass, x))) assert.notEqual(await sealsFor(secret, x).plain(n), k);
    const again = rand(300); await p.putNew(k, again); assert.equal((await p.list()).includes(k), true); assert.deepEqual(await p.get(k), again);
  }
});

test('C6b. another device\'s word that a piece was taken back does nothing to a piece this device left', async () => {
  const hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest()); const secret = secretOf(), k = name(), v = rand(300), p = placed(secret, flat(hs)), q = placed(secret, flat(hs)); await p.putNew(k, v); await p.look(); await p.look(); await q.look(); await q.del(k); await q.look(); await p.look(); await p.look(); assert.deepEqual(await p.list(), [k]); assert.deepEqual(await p.get(k), v);
});

test('C7. what is to be taken away under an old key is asked for as long as a holder may have it, also after a restart', async () => {
  let t = Date.now(), key = secretOf(); const now = () => t, old = key, hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest({ now })); const b = B.memoryBackend(), [id, off] = [...hs][0], p = placed(() => key, flat(hs), { now, backend: b }); await p.putNew(name(), rand(100)); await p.look();
  off.off = true; key = secretOf(); for (let i = 0; i < 300; i++) { t += 60_000; await p.look(); } assert.equal((await p.state()).old, 1); p.close(); t += DAY; off.off = false; const q = placed(() => key, flat(hs), { now, backend: b }); await q.look(); assert.equal((await q.state()).old, 0); assert.equal(off.shelf.list(boxOf(sealsFor(old, id).pass, id)).length, 0);
});

test('C8. one box has its share of a day and no more', async () => {
  let t = Date.now(); const s = await shelfOf({ now: () => t, limits: { dayBytes: 40 * MB, boxDay: 4 * MB } }), a = boxOf(sha('a')), b = boxOf(sha('b')); await s.put(a, 'n', rand(MB), sha('k')); await s.put(b, 'n', rand(MB), sha('k')); t += 2 * DAY; let n = 0; while (s.spend(MB, a)) n++; assert.equal(n, 4); assert.equal(s.spend(MB, b), true);
});

test('C9. a stranger\'s introduction cannot name this device\'s own network, however its lines end', async () => {
  const r = await startNostrRelay(); closers.push(() => r.close()); let got = null; const H = makeMeet({ relays: () => [r.url], bits: 4, channel: async ({ signaler }) => new Promise((_, no) => { signaler.onMessage((m) => { got = m.offer.sdp; no(new Error('x')); }); }) }), h = H.hold({ sk: Nostr.newKey(), room: () => MB, took() {} }); closers.push(() => { h.stop(true); H.close(); }); await h.tell(); await sleep(100);
  const c = (at) => `a=candidate:1 1 udp 1 ${at} 5000 typ host`, M = makeMeet({ relays: () => [r.url], bits: 4, channel: async ({ signaler }) => { signaler.onMessage(() => {}); await signaler.send({ offer: { sdp: ['v=0', c('192.168.1.1'), c('8.8.8.8'), c('127.0.0.1')].join('\n') } }); return { close() {} }; } }); closers.push(() => M.close()); await M.call(h.id).catch(() => {}); await sleep(200); assert.ok(got.includes('8.8.8.8')); assert.ok(!/192\.168|127\.0/.test(got));
});

test('C10. questions without end are answered slowly', async () => {
  const s = await shelfOf({ limits: { asks: 100 } }), c = await speak(s, sha('p')); await c.put('a', rand(16 * KB), sha('k')); const left = 60_000 - Date.now() % 60_000; if (left < 5000) await new Promise((r) => setTimeout(r, left + 50));   // they are counted by the minute: not across two
  const t = Date.now(); for (let i = 0; i < 120; i++) await c.stay('a'); assert.ok(Date.now() - t > 800);
});

test('C11. those that never answer do not keep an honest one from being tried, and trying has its share of a day', async () => {
  const s = await shelfOf({ limits: { backs: 5, probeDay: 3 * MB } }), good = await honest(), id = secretOf(), box = (x) => boxOf(sha(x)); for (const x of 'abcdef') await s.put(box(x), 'n', rand(16 * KB), sha('k')); for (const x of 'abcde') s.claim(box(x), secretOf());
  const m = flat(new Map([[id, good]])), mine = secretOf(); await good.shelf.vouch(id, box('f')); s.claim(box('f'), id); for (let i = 0; i < 20; i++) await s.tryBacks(m.call, mine); s.claim(box('f'), id); for (let i = 0; i < 12; i++) await s.tryBacks(m.call, mine); assert.ok(good.shelf.held() >= MB); assert.ok(good.shelf.held() <= 3 * MB);
});

// The third look at it (31 Dec 2026, on f70ddb2)
test('D1. in ordinary use, everybody honest, a person can always have their pieces back, and a new device too', async () => {
  for (const [n, devices, step, size] of [[1, 1, 30, MB - 80], [3, 3, 30, MB - 80], [300, 1, 10, 100]]) {
    let t = Math.floor(Date.now() / DAY) * DAY + 1000; const now = () => t, hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest({ now, room: () => 1024 * MB })); let no = 0; for (const h of hs.values()) { const sp = h.shelf.spend; h.shelf.spend = (...a) => { const r = sp(...a); if (!r) no++; return r; }; }
    const secret = secretOf(), ps = Array.from({ length: devices }, () => placed(secret, flat(hs), { now })), ks = []; for (let i = 0; i < n; i++) { const k = name(); ks.push(k); await ps[0].putNew(k, rand(size)); }
    for (let m = 0; m < 22 * 60; m += step) { for (const p of ps) await p.look(); t += step * 60_000; }
    assert.equal(no, 0, `${no} refusals with ${n} pieces and ${devices} devices`); assert.equal((await ps[0].state()).safe, n); const fresh = placed(secret, flat(hs), { now }); assert.equal((await fresh.list()).length, n); for (const k of ks.slice(0, 5)) assert.equal((await fresh.get(k)).length, size);
  }
});

test('D2. one who has the key, and left nothing, cannot make the other devices hide a piece or let it end', async () => {
  let t = Date.now(); const now = () => t, hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest({ now })); const s = secretOf(), f = flat(hs), o = { now, restMs: 1e8 }, a = placed(s, f, o), c = placed(s, f, o), x = placed(s, f, o), k = name(), v = rand(100); await a.putNew(k, v); for (let i = 0; i < 2; i++) { await a.look(); await c.look(); } await x.look();
  await x.del(k); await x.look(); x.close(); a.close(); for (let d = 0; d < 35; d++) { t += DAY; for (const h of hs.values()) await h.shelf.sweep(); await c.look(); } assert.deepEqual(await c.list(), [k]); const n = placed(s, f, o); assert.deepEqual(await n.list(), [k]); assert.deepEqual(await n.get(k), v);
});

test('D3. a piece taken away between another device\'s list and its reading is not held against the holder', async () => {
  let t = Date.now(), hook = null; const now = () => t, hs = new Map(); for (let i = 0; i < 3; i++) { const h = await honest({ now }), g = h.shelf.get; h.shelf.get = async (...x) => { if (hook) { const f = hook; hook = null; await f(); } return g(...x); }; hs.set(secretOf(), h); }
  const s = secretOf(), f = flat(hs), a = placed(s, f, { now }), b = placed(s, f, { now, auditMs: 0 }); await a.putNew(name(), rand(100)); await a.look(); await a.look(); await b.look();
  for (let r = 0; r < 4; r++) { const ks = [...Array(4)].map(() => name()); for (const k of ks) await a.putNew(k, rand(100)); await a.look(); await a.look(); hook = async () => { for (const k of ks) await a.del(k); await a.look(); }; await b.look(); hook = null; t += DAY / 4; await a.look(); } await b.look(); assert.equal((await b.state()).holders, 3);
});

test('D4. what one device took back, with its proof, the others take away too where they had placed it again', async () => {
  let t = Date.now(); const now = () => t, hs = new Map(); for (let i = 0; i < 4; i++) hs.set(secretOf(), await honest({ now })); const s = secretOf(), f = flat(hs), a = placed(s, f, { now }), b = placed(s, f, { now }), k = name(); await a.putNew(k, rand(100)); await a.look(); await a.look();
  const [id] = [...hs].find(([x, h]) => h.shelf.list(boxOf(sealsFor(s, x).pass, x)).length > 1); hs.get(id).shelf.clear && await hs.get(id).shelf.clear(); await b.look(); t += 2 * DAY; await b.look(); await a.del(k); await a.look(); await b.look(); await b.look();
  assert.equal((await b.list()).includes(k), false); for (const [x, h] of hs) for (const [n] of h.shelf.list(boxOf(sealsFor(s, x).pass, x))) assert.notEqual(await sealsFor(s, x).plain(n), k);
});

test('D5. a name that was taken back and is left again is seen by the other devices, also by one that took it back unread', async () => {
  let t = Date.now(); const now = () => t, hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest({ now })); const s = secretOf(), f = flat(hs), a = placed(s, f, { now }), b = placed(s, f, { now }), k = name(), v = rand(100), many = [...Array(30)].map(() => name());
  for (const n of [k, ...many]) await a.putNew(n, rand(100)); await a.look(); await a.look(); await b.look(); await b.get(k); await a.del(k); await a.look(); await b.look(); assert.equal((await b.list()).includes(k), false);
  await a.putNew(k, v); await a.look(); await a.look(); t += DAY + 1; await b.look(); assert.equal((await b.list()).includes(k), true); assert.deepEqual(await b.get(k), v);
  const c = placed(s, f, { now }), n = many[0], w = rand(100); await c.look(); await c.del(n); await c.look(); assert.equal((await c.list()).includes(n), false); await a.del(n); await a.look(); await a.putNew(n, w); await a.look(); await a.look(); for (let i = 0; i < 3; i++) { t += DAY + 1; await a.look(); await c.look(); } assert.deepEqual(await c.get(n), w);
});

test('D6. two devices that leave the same thing by the same name are both done with it', async () => {
  let t = Date.now(); const now = () => t, hs = new Map(); for (let i = 0; i < 3; i++) hs.set(secretOf(), await honest({ now })); const s = secretOf(), f = flat(hs), a = placed(s, f, { now }), b = placed(s, f, { now }), l = [...Array(10)].map(() => [name(), rand(100)]);
  for (const [k, v] of l) { await a.putNew(k, v); await b.putNew(k, v); } await a.look(); for (let i = 0; i < 4; i++) { await b.look(); await a.look(); } for (const p of [a, b]) { assert.equal((await p.state()).safe, 10); assert.deepEqual(await p.get(l[0][0]), l[0][1]); }
  await a.del(l[0][0]); await a.look(); t += DAY + 1; await b.look(); await b.look(); assert.equal((await b.list()).includes(l[0][0]), false);
});

test('D7. however many ask at once, there is one place for a space', async () => {
  const st = new Map(), O = makeOthers({ relays: () => [], ice: () => [], backendFor: async () => { await sleep(20); return B.memoryBackend(); }, keep: { getItem: (k) => st.get(k) ?? null, setItem: (k, v) => st.set(k, v) }, nav: { onLine: true, userAgent: 'Macintosh' }, meet: flat(new Map()) }), s = secretOf(); closers.push(() => O.close()); O.keepWith('W', true);
  const l = await Promise.all([1, 2, 3].map(() => O.place('W', async () => s))); assert.equal(new Set(l).size, 1); assert.equal(O.placeOf('W'), l[0]);
});
