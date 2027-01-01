// Keeping locked copies with the devices of people the person knows (others.mjs, `others:people`): only they are asked, by a key only they were told, and by the same rules as strangers'. Nostr relay and peer connections are stood in for;
// the same with real browsers is app/e2e/others-people.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { install } from './rtc-standin.mjs';
import { startNostrRelay } from './nostr-standin.mjs';
import { makeMeet, hex } from '../others-meet.mjs';
import { makeShelf, boxOf, sha } from '../others-hold.mjs';
import { makeOthers, PEOPLE } from '../others.mjs';
import { othersPlace, sealsFor, HEAD } from '../others-place.mjs';
import { join, readShard } from '../shards.mjs';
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
const keepWith = async (d, space, secret) => { const w = d.O.withPeople(space); d.O.keepWith(w, true); return d.O.place(w, async () => secret); };

/** `n` people who hold, heard in one space: -> their devices, and what `setPeople` takes */
const circleOf = async (w, n) => { const them = []; for (let i = 0; i < n; i++) them.push(await w.device()); const keys = new Map(them.map((d, i) => [dev('abcdef0123456789'[i]), K(d)])); return { them, keys, pubs: [...keys.keys()] }; };
const looks = async (p, n = 3) => { for (let i = 0; i < n; i++) await p.look(); return p.state(); };
/** what one holder has for `secret`, opened with the key, as somebody would who got the key later */
const openAll = async (d, secret, id) => { const s = d.stores.get('eodb-holding'), seals = sealsFor(sha(`foldbase-others/1|shards|${secret}`), id), out = []; for (const k of await s.metaKeys()) if (k.startsWith('o|')) { const w = k.slice(67), n = await seals.plain(w), [c] = await s.chunks(sha(k.slice(2)).slice(0, 40)), u = new Uint8Array([...c.record.iv, ...c.record.ct]); out.push({ n, b: await seals.open(w, u) }); } return out; };

test('1. each of the people\'s devices gets one shard and nobody else anything; any two of three give it back to a new device of the person; one of them with the key has nothing of it', async () => {
  const w = await world(), me = await w.device(), c = await circleOf(w, 3), stranger = await w.device(), secret = secretOf(); for (const x of c.keys.values()) assert.match(x, /^[0-9a-f]{64}$/); me.O.setPeople('Ours', c.keys, c.pubs); assert.equal(me.O.people(), 3);
  const p = await keepWith(me, 'Mine', secret), k = name(), v = new TextEncoder().encode('words that could be seen if any of it were. '.repeat(70)); await p.look(); await p.putNew(k, v); const s = await looks(p); assert.deepEqual([s.safe, s.want, s.holders, s.need], [1, 3, 3, 2], s.said);
  assert.equal(stranger.O.state().held, 0); const all = []; for (const [i, d] of c.them.entries()) { for (const key of await d.stores.get('eodb-holding').metaKeys()) assert.ok(!key.includes(k.slice(3, 20)), 'no name of a piece'); const l = (await openAll(d, secret, [...c.keys.values()][i])).filter((x) => x.n === k); assert.equal(l.length, 1, 'one shard each'); all.push(l[0].b.slice(HEAD)); assert.ok(!Buffer.from(l[0].b).includes('words that')); }
  assert.equal(new Set(all.map((b) => readShard(b).i)).size, 3); for (const b of all) assert.equal(await join([b]), null); assert.deepEqual(await join([all[0], all[2]]), v);
  const again = await w.device({ hold: false }); again.O.setPeople('Ours', new Map([...c.keys].slice(0, 2)), c.pubs.slice(0, 2)); const q = await keepWith(again, 'Mine', secret); await q.look(); assert.deepEqual(await q.list(), [k]); assert.deepEqual(await q.get(k), v);
  const late = await w.device({ hold: false }); late.O.setPeople('Ours', new Map([...c.keys].slice(0, 1)), c.pubs.slice(0, 1)); const r = await keepWith(late, 'Mine', secret); await r.look(); await assert.rejects(r.list(), /needs 3 different people/); assert.equal(await r.get(k), null, 'one alone gives nothing');
});

test('2. the key people are told is in no public note, is not the public one, and is the same after a restart', async () => {
  const w = await world(), a = await w.device(), m = makeMeet({ relays: () => [w.r.url], near: true, bits: 8 }); closers.push(() => m.close());
  const ids = (await m.find()).map((x) => x.id); assert.equal(ids.length, 1); assert.notEqual(ids[0], K(a)); assert.ok(!JSON.stringify(w.r.stored()).includes(K(a)));
  const was = K(a); await a.O.set(false); assert.equal(K(a), '', 'not told while nothing is held'); await a.O.set(true); assert.equal(K(a), was);
});

test('3. with two people nothing is placed and it says so; when a third comes it is; who has left is used no more, and one only not heard again yet still is', async () => {
  const w = await world(), me = await w.device({ hold: false }), c = await circleOf(w, 4), [A, Z, X, Y] = c.pubs, of = (...l) => new Map(l.map((x) => [x, c.keys.get(x)])); me.O.setPeople('Ours', of(A, Z), [A, Z]); const p = await keepWith(me, 'Mine', secretOf()), k = name(), v = rand(500); await p.look();
  await assert.rejects(p.putNew(k, v), /needs 3 different people/); await assert.rejects(p.list(), /needs 3 different people/); assert.equal((await p.state()).devices, 2); for (const d of c.them) assert.ok(d.O.state().held === 0 || d.O.state().boxes === 1);
  const three = new Map(of(A, Z, X)); me.O.close(); const me2 = await w.device({ hold: false }); me2.O.setPeople('Ours', three, [A, Z, X]); const q = await keepWith(me2, 'Mine', secretOf()); await q.look(); await q.putNew(k, v); let s = await looks(q); assert.deepEqual([s.holders, s.safe], [3, 1], s.said);
  assert.equal(me2.O.setPeople('Ours', new Map(), [A, Z, X]), false); assert.equal(me2.O.people(), 3);
  me2.O.setPeople('Ours', new Map(), [A, Z]); const had = c.them[2].O.state().held; s = await looks(q); assert.deepEqual([s.holders, s.pieces, s.safe], [2, 1, 0], 'two are left: it can be had, and is not said to be safe'); assert.deepEqual(await q.get(k), v); assert.equal(c.them[2].O.state().held, had, 'nothing new with who is gone');
  me2.st.set('eodb-drop', JSON.stringify(['Ours'])); assert.equal(me2.O.people(), 0, 'a space being given up names nobody'); await q.look(); assert.equal((await q.state()).holders, 0);
});

test('3b. devices that answer from one network are one: three keys of one home are not three people', async () => {
  const w = await world(), me = await w.device({ hold: false }), c = await circleOf(w, 3); for (const x of [...c.keys.values()].slice(0, 2)) w.nets.set(x, 'home'); me.O.setPeople('Ours', c.keys, c.pubs);
  const p = await keepWith(me, 'Mine', secretOf()); await p.look(); await assert.rejects(p.putNew(name(), rand(500)), /needs 3 different people/); assert.deepEqual([(await p.state()).holders, (await p.state()).devices], [3, 2]);
});

test('3c. a shard that is lost is made again from the others, by a device that has the piece nowhere else; no holder ever has two of one piece', async () => {
  const w = await world(), me = await w.device({ hold: false }), c = await circleOf(w, 4), secret = secretOf(), ids = [...c.keys.values()]; me.O.setPeople('Ours', new Map([...c.keys].slice(0, 3)), c.pubs.slice(0, 3)); const p = await keepWith(me, 'Mine', secret), k = name(), v = rand(9000); await p.look(); await p.putNew(k, v); await looks(p); me.O.close();
  const other = await w.device({ hold: false }); other.O.setPeople('Ours', new Map([...c.keys].slice(1)), c.pubs.slice(1)); const q = await keepWith(other, 'Mine', secret); const s = await looks(q, 4); assert.deepEqual([s.holders, s.safe], [3, 1], s.said);   // the first is gone, the fourth is new
  const at = []; for (const i of [1, 2, 3]) { const l = (await openAll(c.them[i], secret, ids[i])).filter((x) => x.n === k); assert.equal(l.length, 1); at.push(readShard(l[0].b.slice(HEAD)).i); } assert.equal(new Set(at).size, 3); assert.deepEqual(await q.get(k), v);
  await q.del(k); await looks(q); assert.deepEqual(await q.list(), []);
});

test('3d. with six people three are needed; a piece taken back is gone from all; whole pieces the version before left are asked back', async () => {
  const w = await world(), me = await w.device({ hold: false }), c = await circleOf(w, 6), secret = secretOf(), st = B.memoryBackend(), M = makeMeet({ relays: () => [w.r.url], near: true, bits: 8 }); closers.push(() => M.close()); const ids = [...c.keys.values()], meet = { find: async () => ids.map((id) => ({ id, room: 1 })), call: M.call, may: (id) => ids.includes(id) };
  const old = othersPlace({ secret: async () => secret, meet, backend: st, wants: () => 3 }); await old.putNew(name(), rand(800)); await looks(old); assert.equal((await old.state()).safe, 1); old.close(); const whole = c.them.reduce((a, d) => a + d.O.state().held, 0); assert.ok(whole > 0);
  const p = othersPlace({ secret: async () => secret, meet, backend: st, shards: true }); closers.push(() => p.close()); await p.look(); await p.look(); for (const [i, d] of c.them.entries()) for (const x of await d.stores.get('eodb-holding').metaKeys()) if (x.startsWith('o|')) assert.equal(x.slice(2, 66), boxOf(sealsFor(sha(`foldbase-others/1|shards|${secret}`), ids[i]).pass, ids[i]), 'nothing of the version before is left');
  const k = name(), v = rand(2000); await p.putNew(k, v); const s = await looks(p); assert.deepEqual([s.need, s.want, s.safe], [3, 6, 1], s.said); for (const [i, d] of c.them.entries()) assert.equal((await openAll(d, secret, ids[i])).filter((x) => x.n === k).length, 1);
  await p.del(k); await looks(p); for (const [i, d] of c.them.entries()) assert.equal((await openAll(d, secret, ids[i])).filter((x) => x.n === k).length, 0); assert.deepEqual(await p.list(), []);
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
  let out = true; const w = await world(), me = await w.device({ hold: false, out: () => out }), c = await circleOf(w, 3), [ana] = c.them, W = me.O.withPeople('Mine'); me.O.setPeople('Ours', c.keys, c.pubs);
  assert.equal(me.O.saidPeople('Mine'), undefined); await assert.rejects(me.O.place(W, async () => secretOf()), /^Error: refused:/); assert.equal(me.O.wanted(W), true); assert.equal(me.O.keeps('Mine'), false);
  me.st.set('eodb-people-on', '{"Mine":1}'); assert.equal(me.O.saidPeople('Mine'), undefined, 'what began by itself is no yes'); assert.equal(me.O.keeps(W), false);
  const p = await keepWith(me, 'Mine', secretOf()); assert.equal(me.O.saidPeople('Mine'), true); assert.equal(me.O.keeps('Mine'), false, 'strangers are another yes'); await p.look(); await p.putNew(name(), rand(500)); await looks(p); const full = ana.O.state().held; assert.ok(full > 0);
  await me.O.leave(W); await sleep(50); assert.ok(ana.O.state().held < full); assert.equal(me.O.saidPeople('Mine'), false); assert.equal(me.O.keeps(W), false);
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

const more = (l) => new Map(l.map(([d, name, x = {}]) => [d, { tags: [name && `name|${name}`], heard: true, ...x }]));
test('8. two devices of one person are one person, in one space or in two, in different networks: that person has one shard; without names in two spaces they may be one', async () => {
  const w = await world(), me = await w.device({ hold: false }), c = await circleOf(w, 4), [A, Z, X, Y] = c.pubs, ids = [...c.keys.values()], secret = secretOf(), put = (space, pubs, names) => me.O.setPeople(space, new Map(pubs.map((d) => [d, c.keys.get(d)])), pubs, more(pubs.map((d, i) => [d, names[i]])));
  put('Ours', [A, Z], ['ana', 'ben']); put('Trip', [X], ['ana']); assert.equal(me.O.persons(), 2); const p = await keepWith(me, 'Mine', secret); await p.look(); await assert.rejects(p.putNew(name(), rand(300)), /needs 3 different/);
  assert.ok(![...me.st.values()].some((x) => x.includes('ana')), 'no name is written down');
  put('Trip', [X, Y], ['ana', 'cy']); assert.equal(me.O.persons(), 3); await sleep(50); me.O.forget(me.O.withPeople('Mine')); const q = await keepWith(me, 'Mine', secret); await q.look(); const k = name(); await q.putNew(k, rand(300)); const s = await looks(q); assert.deepEqual([s.holders, s.devices, s.need, s.safe], [4, 3, 2, 1], s.said);
  const n = []; for (const [i, d] of c.them.entries()) n.push((await openAll(d, secret, ids[i])).filter((x) => x.n === k).length); assert.equal(n[0] + n[2], 1, 'ana has one, on whichever device'); assert.deepEqual([n[1], n[3]], [1, 1]);
  put('Ours', [A, Z], ['', '']); put('Trip', [X, Y], ['', '']); assert.equal(me.O.persons(), 1);
});

/** a place over real holders, where `who` says through whom each came */
const netOfFriends = async (direct, far, { now, secret = secretOf() } = {}) => {
  const w = await world(), c = await circleOf(w, direct + far.length), ids = [...c.keys.values()], out = new Set(), M = makeMeet({ relays: () => [w.r.url], near: true, bits: 8, answerMs: 1500 }); closers.push(() => M.close());
  const who = new Map(ids.map((id, i) => [id, i < direct ? { t: [`p${i}`], by: null } : { t: [], by: [].concat(far[i - direct]).map((f) => ids[f]) }])), meet = { find: async () => ids.filter((id) => !out.has(id)).map((id) => ({ id, room: 1 })), may: (id) => !out.has(id), who: (id) => who.get(id) || null, call: M.call };
  const p = othersPlace({ secret: async () => secret, meet, backend: B.memoryBackend(), shards: true, ...(now ? { now } : {}) }); closers.push(() => p.close());
  const has = async (k) => { const l = []; for (const [i, d] of c.them.entries()) for (const x of await openAll(d, secret, ids[i])) if (x.n === k) l.push({ i, b: x.b.slice(HEAD) }); return l; }; return { p, c, ids, who, out, has, w };
};

test('9. friends of friends: with three friends three shards are needed; all that came through one friend, with the friend\'s own, never give the piece back; and any friend can go with everyone they brought', async () => {
  const { p, has, out, ids } = await netOfFriends(3, [0, 0, 0, 1, 2]), k = name(), v = rand(4000); await p.look(); await p.putNew(k, v); const s = await looks(p); assert.deepEqual([s.need, s.want, s.far, s.safe], [3, 6, 3, 1], s.said);
  const l = await has(k); assert.equal(l.length, 6); const through0 = l.filter((x) => [0, 3, 4, 5].includes(x.i)); assert.equal(through0.length, 2, 'the first friend brought three: one is used'); assert.equal(await join(through0.map((x) => x.b)), null);
  for (const gone of [[0, 3, 4, 5], [1, 6], [2, 7]]) assert.deepEqual(await join(l.filter((x) => !gone.includes(x.i)).map((x) => x.b)), v);
  for (const i of [0, 3, 4, 5]) out.add(ids[i]); await looks(p); assert.deepEqual(await p.get(k), v); assert.equal((await p.state()).safe, 0, 'two friends are left: it can be had, and is not said to be safe');
});

test('10. friends of friends are not used where only two shards are needed, nor counted twice when two friends bring the same one', async () => {
  const a = await netOfFriends(2, [0, 0, 1, 1]); await a.p.look(); await assert.rejects(a.p.putNew(name(), rand(100)), /needs 3 different/);
  const b = await netOfFriends(3, [[0, 1], [0, 1]]), k = name(); await b.p.look(); await b.p.putNew(k, rand(100)); const s = await looks(b.p); assert.deepEqual([s.need, s.want, s.far, s.safe], [2, 3, 0, 1], 'one more person is not enough for three'); assert.deepEqual((await b.has(k)).map((x) => x.i), [0, 1, 2]);
});

test('11. the McCauley rule: when one has not answered for a day, another that has none takes a shard, before the first is given up', async () => {
  let t = Date.now(); const { p, has, out, ids, c, who } = await netOfFriends(6, [], { now: () => t }), k = name(), v = rand(900); out.add(ids[5]); await p.look(); await p.putNew(k, v); let s = await looks(p); assert.deepEqual([s.need, s.want], [2, 5]); assert.equal((await has(k)).length, 5);
  out.delete(ids[5]); t += 400_000; await looks(p); assert.equal((await has(k)).length, 5, 'five are enough for it'); await c.them[0].O.set(false); t += 86_400_000 * 1.5; await looks(p, 4); const l = (await has(k)).map((x) => x.i); assert.ok(l.includes(5), 'the sixth has one now'); assert.deepEqual(await p.get(k), v); assert.ok(who.size);
});

test('12. a friend passes on a key and nothing else: one made for being passed on, not of anybody who is there already or has no name; who is passed on can be called, and is a stranger to the one who calls', async () => {
  const w = await world(), F = await w.device(), X = await w.device(), Y = await w.device(), O = await w.device(), id = (d, s) => ({ hold: K(d, s), ...d.O.passOn(s) }), x = id(X, 'Work'), y = id(Y, 'Work'), f = id(F, 'Ours'), o = id(O, 'Ours'); assert.match(x.next, /^[0-9a-f]{64}$/); assert.notEqual(x.next, x.hold); assert.deepEqual(f.via, []);
  K(F, 'Work'); F.O.setPeople('Work', new Map([[dev('1'), x.hold], [dev('2'), y.hold], [dev('3'), dev('9')]]), [dev('1'), dev('2'), dev('3')], more([[dev('1'), 'xan', x], [dev('2'), 'yve', y], [dev('3'), '', { next: dev('8') }]]));
  F.O.setPeople('Ours', new Map([[dev('a'), o.hold], [dev('b'), dev('7')]]), [dev('a'), dev('b')], more([[dev('a'), 'olu', o], [dev('b'), 'yve']])); const said = F.O.passOn('Ours'); assert.deepEqual(said.via, [x.next], 'yve is there already, and one has no name');
  const note = cleanSelf({ hold: f.hold, ...said, name: 'xan', space: 'Work' }); assert.deepEqual(Object.keys(note).sort(), ['at', 'hold', 'next', 'peer', 'via']); assert.ok(!JSON.stringify(note).includes(x.hold)); assert.equal(cleanSelf({ hold: f.hold, via: Array(50).fill(0).map((_, i) => dev('abcdef'[i % 6])) }).via.length, 4);
  O.O.setPeople('Ours', new Map([[dev('f'), f.hold]]), [dev('f')], more([[dev('f'), 'fay', said]])); assert.equal(O.O.people(), 1, 'only the friend is one shared with'); assert.equal(O.O.persons(), 1); const p = await keepWith(O, 'Mine', secretOf()); const s = await looks(p, 2); assert.equal(s.holders, 2, 'both answer'); assert.equal(s.devices, 1); assert.equal(s.far, 0);
  X.O.notPeople('Work'); await sleep(100); const m = makeMeet({ relays: () => [w.r.url], near: true, bits: 8, answerMs: 1500 }); closers.push(() => m.close()); await assert.rejects(m.call(x.next), 'when the space it was told in is left, so is the key'); O.O.setPeople('Ours', new Map(), []); assert.equal(O.O.persons(), 0);
});

test('13. something new to say reaches one who was heard already, though a drop is gone in ten minutes and is looked for every thirty', async () => {
  let t = 1e12; const box = new Map(), deaf = { send: () => 0, on: () => () => {} }, space = (me) => ({ members: () => ['a', 'b'].map((n) => ({ pub: dev(n), id: dev(n).slice(0, 8), self: n === me })), live: deaf, videoAuth: () => ({ space: 's', pub: dev(me), counts: () => true, verify: () => true }), signStatement: () => 'x', signal: (k) => ({ put: async (b) => { box.set(k, { b, t }); }, take: async () => { const x = box.get(k); box.delete(k); return x && t - x.t < 600_000 ? x.b : null; } }) });
  let via = []; const got = {}, mk = (n) => circle(space(n), async () => ({}), { now: () => t, hold: () => ({ hold: dev('1'), next: dev('2'), via: n === 'a' ? via : [] }), heard: (_, m) => { got[n] = m; } }), a = mk('a'), b = mk('b'); let wait = 0;
  for (; t < 1e12 + 3 * 3600_000; t += 60_000) { await a.tick(); await b.tick(); } assert.deepEqual(got.b.get(dev('a')).via, undefined); via = [dev('5')];
  for (; wait < 60 && !got.b.get(dev('a')).via; wait++, t += 60_000) { await a.tick(); await b.tick(); } assert.deepEqual(got.b.get(dev('a')).via, [dev('5')]); assert.ok(wait <= 35, `${wait} minutes`); a.stop(); b.stop();
});
