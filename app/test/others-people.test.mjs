// Keeping locked copies with the devices of people the person knows (others.mjs, `others:people`): only they are asked, by a key only they were told, and by the same rules as strangers'. Nostr relay and peer connections are stood in for;
// the same with real browsers is app/e2e/others-people.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from './rtc-standin.mjs';
import { startNostrRelay } from './nostr-standin.mjs';
import { makeMeet, hex } from '../others-meet.mjs';
import { makeShelf, boxOf, sha } from '../others-hold.mjs';
import { makeOthers, PEOPLE } from '../others.mjs';
import { circle, cleanSelf, cleanPeople } from '../ipfs-circle.mjs';
import { operatorOf } from '../repack.mjs';
import { vetRoute, unreachableHere } from '../route-policy.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const closers = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), K = (d, space = 'Ours', secret = 'the space') => d.O.peopleId(space, secret), rand = (n) => crypto.getRandomValues(new Uint8Array(n)), secretOf = () => hex(rand(32)), name = () => `s1/${hex(rand(30))}`, dev = (c) => c.repeat(64);
test.afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const nav = { onLine: true, userAgent: 'Macintosh', maxTouchPoints: 0, storage: { estimate: async () => ({ quota: 1e11, usage: 0 }) } };
/** devices that hold, each as the page makes it */
async function world() {
  const r = await startNostrRelay(), nets = new Map(); closers.push(() => r.close());
  const device = async ({ hold = true, out = () => true } = {}) => {
    const st = new Map(hold ? [['eodb-hold-told', '1']] : [['eodb-hold-told', '1'], ['eodb-hold', 'off']]), stores = new Map();
    const M = makeMeet({ relays: () => [r.url], near: true, bits: 8, allowed: out }), far = { ...M, call: async (id) => { const c = await M.call(id); c.net = async () => nets.get(id) || id.slice(0, 8); return c; } };   // here all have one address: each is given a network of its own
    const O = makeOthers({ near: true, meet: far, relays: () => [r.url], ice: () => [], outside: out, nav, keep: { getItem: (k) => st.get(k) ?? null, setItem: (k, v) => st.set(k, v) }, backendFor: async (n) => { if (!stores.has(n)) stores.set(n, B.memoryBackend()); return stores.get(n); } });
    closers.push(() => O.close()); await O.tick(); if (hold) { assert.equal(O.state().holding, true); await sleep(250); } return { O, st, stores };
  };
  return { r, device, nets };
}
/** hears them, and picks them by name */
const setPeople = (d, space, heard, there) => { const r = d.O.setPeople(space, heard, there); for (const [pub] of heard) d.O.pick(space, pub, true); return r; };
const keepWith = async (d, space, secret) => { const w = d.O.withPeople(space); d.O.keepWith(w, true); return d.O.place(w, async () => secret); };

test('1. pieces go to the people chosen and to nobody else, and a new device of the person with the same people gets them back', async () => {
  const w = await world(), me = await w.device(), ana = await w.device(), ben = await w.device(), stranger = await w.device(), secret = secretOf();
  assert.match(K(ana), /^[0-9a-f]{64}$/); setPeople(me, 'Ours', new Map([[dev('a'), K(ana)], [dev('b'), K(ben)]]), [dev('a'), dev('b')]); assert.equal(me.O.people(), 2);
  const p = await keepWith(me, 'Mine', secret), k = name(), v = rand(3000); await p.putNew(k, v); await p.look(); await p.look(); const s = await p.state(); assert.deepEqual([s.safe, s.want, s.holders], [1, 2, 2], s.said);
  assert.ok(ana.O.state().held > 0); assert.ok(ben.O.state().held > 0); assert.equal(stranger.O.state().held, 0);
  for (const d of [ana, ben]) for (const at of d.stores.get('eodb-holding') ? [d.stores.get('eodb-holding')] : []) for (const key of await at.metaKeys()) assert.ok(!key.includes(k.slice(3, 20)), 'no name of a piece');
  const again = await w.device({ hold: false }); setPeople(again, 'Ours', new Map([[dev('a'), K(ana)]]), [dev('a')]); const q = await keepWith(again, 'Mine', secret); await q.look(); assert.deepEqual(await q.list(), [k]); assert.deepEqual(await q.get(k), v);
});

test('2. the key people are told is in no public note, is not the public one, and is the same after a restart', async () => {
  const w = await world(), a = await w.device(), m = makeMeet({ relays: () => [w.r.url], near: true, bits: 8 }); closers.push(() => m.close());
  const ids = (await m.find()).map((x) => x.id); assert.equal(ids.length, 1); assert.notEqual(ids[0], K(a)); assert.ok(!JSON.stringify(w.r.stored()).includes(K(a)));
  const was = K(a); await a.O.set(false); assert.equal(K(a), '', 'not told while nothing is held'); await a.O.set(true); assert.equal(K(a), was);
});

test('3. one who has left every shared space is used no more; one only not heard again yet still is', async () => {
  const w = await world(), me = await w.device({ hold: false }), ana = await w.device(), ben = await w.device(), A = dev('a'), Z = dev('b');
  setPeople(me, 'Ours', new Map([[A, K(ana)], [Z, K(ben)]]), [A, Z]); const p = await keepWith(me, 'Mine', secretOf()); await p.putNew(name(), rand(500)); await p.look(); await p.look(); assert.equal((await p.state()).holders, 2);
  assert.equal(setPeople(me, 'Ours', new Map(), [A, Z]), false); assert.equal(me.O.people(), 2);
  setPeople(me, 'Ours', new Map(), [A]); assert.equal(me.O.people(), 1); const had = ben.O.state().held; await p.putNew(name(), rand(500)); await p.look(); await p.look(); const s = await p.state(); assert.deepEqual([s.holders, s.want, s.safe, s.pieces], [1, 1, 2, 2], s.said); assert.equal(ben.O.state().held, had, 'nothing new with who is gone');
  me.st.set('eodb-drop', JSON.stringify(['Ours'])); assert.equal(me.O.people(), 0, 'a space being given up names nobody'); await p.look(); assert.equal((await p.state()).holders, 0);
});

test('3b. one device met by the keys of two spaces is one copy, not two', async () => {
  const w = await world(), me = await w.device({ hold: false }), ana = await w.device(), one = K(ana), two = K(ana, 'Folder'); w.nets.set(one, 'home'); w.nets.set(two, 'home'); setPeople(me, 'Ours', new Map([[dev('a'), one]]), [dev('a')]); setPeople(me, 'Folder', new Map([[dev('c'), two]]), [dev('c')]); await sleep(300);
  const p = await keepWith(me, 'Mine', secretOf()); await p.putNew(name(), rand(500)); await p.look(); await p.look(); const s = await p.state(); assert.deepEqual([s.holders, s.want, s.safe], [2, 1, 1], s.said);
});

test('4. what strangers left makes way for what people the person knows left: when the room shrinks, when it is full, and after a restart; and only as much as is needed', async () => {
  let t = Date.now(), room = 20_000, kin = ['k1']; const backend = B.memoryBackend(), limits = { startBits: 4, sizes: null }, mk = () => makeShelf({ backend, room: () => room, now: () => t, limits, kin: () => kin }), s = await mk(), known = boxOf(sha('ana')), other = boxOf(sha('x')), full = (e) => e.code === 'FULL';
  await s.known(known, 'k1'); await s.put(known, 'old', rand(4000)); t += 86_400_000; await s.put(other, 'n1', rand(4000)); t += 1000; await s.put(other, 'n2', rand(4000)); const again = await mk(); assert.deepEqual([again.isKnown(known), again.isKnown(other)], [true, false]); room = 8500; await again.sweep();
  assert.deepEqual([again.list(known).length, again.list(other).map((x) => x[0])], [1, ['n2']]); await assert.rejects(again.put(other, 'n3', rand(4000)), full); await again.put(known, 'more', rand(4000)); assert.deepEqual([again.list(known).length, again.list(other).length], [2, 0]); await assert.rejects(again.put(known, 'yet more', rand(4000)), full, 'not one friend\'s for another\'s');
  kin = []; assert.equal(again.isKnown(known), false, 'not when that key is told no more'); room = 1000; await again.sweep(); assert.equal(again.held(), 0, 'the person\'s own use comes before both');
});

test('4b. one who was taken out cannot call any more, finds no address by the old key, and two spaces are told different keys', async () => {
  const w = await world(), a = await w.device(), m = makeMeet({ relays: () => [w.r.url], near: true, bits: 8, answerMs: 3000 }); closers.push(() => m.close()); const old = K(a), other = K(a, 'Other'); assert.match(old, /^[0-9a-f]{64}$/); assert.notEqual(old, other); await sleep(300);
  (await m.call(old)).close(); const now = K(a, 'Ours', 'the space after somebody was taken out'); assert.notEqual(now, old); await sleep(300); await assert.rejects(m.call(old)); (await m.call(now)).close(); (await m.call(other)).close();
  a.O.notPeople('Other'); await sleep(100); await assert.rejects(m.call(other), 'nor the people of a space that is shared no more'); a.O.close(); const b = makeOthers({ near: true, relays: () => [w.r.url], ice: () => [], nav, keep: { getItem: (k) => a.st.get(k) ?? null, setItem: (k, v) => a.st.set(k, v) }, backendFor: async () => B.memoryBackend() }); closers.push(() => b.close());
  await b.tick(); await sleep(300); (await m.call(now)).close();   // after a restart, before the space has been opened
});

test('5. off until said yes on this device; no is remembered; off asks the copies back; never with "no outside services"', async () => {
  let out = true; const w = await world(), me = await w.device({ hold: false, out: () => out }), ana = await w.device(), W = me.O.withPeople('Mine'); setPeople(me, 'Ours', new Map([[dev('a'), K(ana)]]), [dev('a')]);
  assert.equal(me.O.saidPeople('Mine'), undefined); await assert.rejects(me.O.place(W, async () => secretOf()), /^Error: refused:/); assert.equal(me.O.wanted(W), true); assert.equal(me.O.keeps('Mine'), false);
  const p = await keepWith(me, 'Mine', secretOf()); assert.equal(me.O.saidPeople('Mine'), 1); assert.equal(me.O.keeps('Mine'), false, 'strangers are another yes'); await p.putNew(name(), rand(500)); await p.look(); await p.look(); const full = ana.O.state().held; assert.ok(full > 0);
  await me.O.leave(W); await sleep(50); assert.ok(ana.O.state().held < full); assert.equal(me.O.saidPeople('Mine'), 0); assert.equal(me.O.keeps(W), false);
  out = false; me.O.keepWith(W, true); await assert.rejects(me.O.place(W, async () => secretOf()), /outside/);
});

test('6. the devices of a shared space tell each other their key, with or without an IPFS program; only a plain key is taken, and the program is told of nobody for it', async () => {
  const ears = new Map(), in_ = new Set(['a', 'b']), space = (me) => ({ members: () => [...in_].map((n) => ({ pub: dev(n), id: dev(n).slice(0, 8), self: n === me })), live: { send: (note) => { let n = 0; for (const [who, f] of ears) if (who !== me) { f({ peer: dev(me).slice(0, 8), tab: 't', note: structuredClone(note) }); n++; } return n; }, on: (f) => { ears.set(me, f); return () => ears.delete(me); } } });
  const got = {}, sides = ['a', 'b'].map((n) => circle(space(n), async () => ({}), { hold: () => (n === 'a' ? dev('1') : ''), heard: (m) => { got[n] = m; } })); const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  for (let i = 0; i < 2; i++) { for (const s of sides) await s.tick(); await settle(); } assert.deepEqual([...got.b], [[dev('a'), dev('1')]]); assert.deepEqual([...got.a], [], 'b holds nothing');
  in_.delete('a'); await sides[1].tick(); assert.deepEqual([...got.b], []); for (const s of sides) s.stop();
  assert.deepEqual(cleanSelf({ hold: dev('1') }), { peer: '', at: [], hold: dev('1') }); for (const hold of ['x', 7, dev('1') + '0', { a: 1 }]) assert.equal(cleanSelf({ hold }), null); assert.deepEqual(cleanPeople([{ dev: dev('a'), hold: dev('1') }]), []);
});

test('7. copies with people are never counted as sure, not used over Tor, and the log can name nobody', () => {
  assert.equal(operatorOf(PEOPLE), ''); assert.ok(unreachableHere(PEOPLE, { torOnly: true })); assert.equal(vetRoute(PEOPLE).ok, true); assert.equal(vetRoute('others:people:ana').ok, false);
});

test('8. nobody is used who was not picked by name: not one who shares the space, nor a new device; one picked no more gives the pieces back, and one picked again in the meantime keeps them', async () => {
  const w = await world(), me = await w.device({ hold: false }), ana = await w.device(), ben = await w.device(), A = dev('a'), Z = dev('b'), O = me.O, W = O.withPeople('Mine'), heard = new Map([[A, K(ana)], [Z, K(ben)]]);
  O.setPeople('Ours', heard, [A, Z]); O.seen('Ours', 'Trip', [{ pub: A, name: 'Ana' }, { pub: Z, name: 'Ben' }]); assert.equal(O.hasPicked(), false); assert.equal(O.people(), 0);
  const p = await keepWith(me, 'Mine', secretOf()), k = name(), v = rand(3000); await p.putNew(k, v); await p.look(); await p.look(); assert.deepEqual([(await p.state()).holders, ana.O.state().held, ben.O.state().held], [0, 0, 0]);
  await O.pick('Ours', A, true); await p.look(); await p.look(); assert.ok(ana.O.state().held > 0); assert.equal(ben.O.state().held, 0); assert.deepEqual(O.pickable().map((x) => [x.name, x.title, x.holds, x.picked]), [['Ana', 'Trip', true, true], ['Ben', 'Trip', true, false]]);
  assert.ok(![...me.st.values()].some((x) => x.includes('Ana')), 'no name is written down');
  await O.pick('Ours', Z, true); await p.look(); await p.look(); assert.ok(ben.O.state().held > 0); await O.pick('Ours', A, false); await p.look(); assert.equal(ana.O.state().held, 0, 'given back'); assert.equal((await p.state()).holders, 1); assert.deepEqual(await p.get(k), v);
  await O.pick('Ours', A, true); await p.look(); await p.look(); await p.look(); const s = await p.state(); assert.deepEqual([s.holders, s.want, s.safe], [2, 2, 1]); assert.ok(ana.O.state().held > 0);
  O.pick('Ours', A, false); await O.pick('Ours', A, true); for (let i = 0; i < 3; i++) await p.look(); assert.ok(ana.O.state().held > 0); assert.equal((await p.state()).safe, 1);
  const other = await w.device(); O.setPeople('Ours', new Map([...heard, [dev('c'), K(other)]]), [A, Z, dev('c')]); assert.equal(O.people(), 2); await p.look(); assert.equal(other.O.state().held, 0); assert.ok(O.keeps(W));
});
