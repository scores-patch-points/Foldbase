// The Resealer (reseal.mjs, REC·Figure): re-lock ONE object so that a reader whose access was withdrawn cannot open the new lock, every other reader can, and the network's key is not changed. Pure: no engine, no relay.
// What would show it wrong: a withdrawn reader that opens the new lock (with the network key, with the old lock's key, with its old wrap); a re-lock that reuses the key; an object nobody re-locked that changes by one byte, or
// one that is changed by locking its neighbour; an object key found in the log, a route's names or bytes, a card, or a device's own secrets; a wrong, damaged, borrowed or missing wrap that opens anything; two locks of the
// same object and readers whose cards are shaped differently; a card that counts when its signer may not re-lock there or then; a reader set that includes someone whose lease ended.
// Every test that says something is NOT so first shows that the same step, done the way that is supposed to work, DOES work (the controls): earlier oracles here said "refused" because everything threw.
// What is built is read from a real log of capabilities (vendor/pharos access.mjs) and sealed with the envelope (envelope.mjs) and a reader's own secret (recovery.mjs wrapLink): nothing new.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../../vendor/pharos/core.mjs';
import * as I from '../../vendor/pharos/identity-pure.mjs';
import * as A from '../../vendor/pharos/access.mjs';
import * as E from '../../keys/ins-figure/envelope.mjs';
import * as R from '../../keys/ins-figure/recovery.mjs';
import * as S from '../reseal.mjs';
import { kindTable, HYPHAE_KINDS } from '../kinds.mjs';
import { latestRuleOf } from '../latest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
core.configure({ cells: JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'vendor', 'pharos', 'cells.json'), 'utf8')) });
I.usePure();

const te = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex digits
const b64 = (u) => btoa(String.fromCharCode(...u));
const b64u = (u) => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');   // regex-ok: base64 text
const rnd = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };   // the browser's cipher gives at most 65,536 bytes a call
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const sha = async (u) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', u)));
const aes = (raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
const AAD = 'eodb-file/1', ctx = { aad: AAD }, NOW = '2026-12-11T12:00:00.000Z';
const EPOCH = new Uint8Array(16).fill(7);
const key = () => I.generateKey();

/** a reader who holds a secret only they know (the sign-in-with-a-key way, keylogin.mjs): a wrap is recovery.mjs wrapLink under it, with the 1,000 rounds keylogin uses for a 256-bit secret */
function person(name) {
  const secret = `FB-TEST-${hex(rnd(16))}`;
  return { name, secret, wrap: async (L) => R.wrapLink(hex(L), secret, { iterations: 1000 }), unwrap: async (w) => unhex(await R.unwrapLink(w, secret)) };
}
const owner = key();
/** the network's epoch key, and an object as it is sealed today */
const EK = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const epochSeal = (bytes, name) => E.seal(bytes, { key: EK, epoch: EPOCH, ...ctx, name });
const epochOpen = (obj, name) => E.open(obj, { key: EK, ...ctx, name });
/** open an object with a lock key someone holds: the key is offered the way the engine's ring offers keys, with its tag key */
const openAs = async (obj, L, name) => E.open(obj, { ring: [{ key: await aes(L), tag: E.tagKeyOf(hex(L)) }], ...ctx, name });
const lock = (plain, readers, over = {}) => S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: 'blob/0001', ...ctx, readers: readers.map((r) => r.wrap), sign: owner, at: NOW, ...over });
const open = (g, who, over = {}) => S.openLocked(g.object, g.card, { unwrap: who.unwrap, ...ctx, ...over });
const lockAgain = (g, by, readers, over = {}) => S.relock(g.object, g.card, { unwrap: by.unwrap, ...ctx, next: { name: `blob/${String(Number(g.card.name.slice(5)) + 1).padStart(4, '0')}` }, readers: readers.map((r) => r.wrap), sign: owner, at: NOW, ...over });
/** the key a reader gets out of its own wrap, as the bytes it holds in memory while it opens */
const keyOf = async (g, who) => { for (const w of S.wrapsOf(g.card)) { try { const L = await who.unwrap(w); if (L) return { L, w }; } catch (e) { /* another reader's */ } } return null; };

// ---- the headline ----------------------------------------------------------------------------------------------------------------------------------------------------

test('1. THE FALSIFIER: one reader is withdrawn from one object. It still holds the network key and cannot open the new lock; every other reader can; the network key is not changed', async () => {
  const [a, b, c] = [person('a'), person('b'), person('c')], plain = rnd(3000);
  const original = await epochSeal(plain, 'blob/0001'), other = await epochSeal(rnd(500), 'blob/0009');
  assert.ok(same(await epochOpen(original, 'blob/0001'), plain), 'control: today the network key opens the object, for anyone who holds it');
  const g1 = await lock(plain, [a, b, c]);
  for (const r of [a, b, c]) assert.ok(same(await open(g1, r), plain), `control: ${r.name} opens the first lock`);
  assert.ok(E.fits(g1.object, E.tagKeyOf(hex((await keyOf(g1, a)).L))), 'the object is an ordinary envelope, marked for the lock\'s own key');
  assert.ok(!hex(g1.object).includes(g1.card.lock), 'and the lock\'s id is not on it');
  assert.notEqual(g1.card.lock, hex(EPOCH));
  assert.equal(await epochOpen(g1.object, 'blob/0002'), null, 'the network key does not open a locked object (and the same call opens the one sealed today: above)');

  const { L: L1 } = await keyOf(g1, c);                                                                  // what c holds from the first lock
  assert.ok(same(await openAs(g1.object, L1, 'blob/0002'), plain), 'control: that key opens the FIRST lock, which is what makes the lines below mean something');
  const g2 = await lockAgain(g1, a, [a, b]);
  assert.ok(g2, 'a, a reader of the first lock, locks it again for a and b');
  for (const r of [a, b]) assert.ok(same(await open(g2, r), plain), `${r.name} opens the new lock`);
  assert.equal(await open(g2, c), null, 'c, whose access was withdrawn, does not open the new lock');
  assert.equal(await E.open(g2.object, { key: EK, ...ctx, name: 'blob/0003' }), null, 'nor with the network key, which it still holds');
  assert.equal(await E.open(g2.object, { key: await aes(L1), ...ctx, name: 'blob/0003' }), null, 'nor with the first lock\'s key as a bare key');
  assert.equal(await openAs(g2.object, L1, 'blob/0003'), null, 'nor with the first lock\'s key offered as the new lock\'s');
  assert.equal(g2.card.gen, 2); assert.equal(g2.card.prev, g1.card.lock); assert.equal(g2.card.from, 'blob/0002');
  assert.notEqual(g2.card.lock, g1.card.lock, 'a fresh key, not the same one');
  assert.ok(await epochOpen(other, 'blob/0009'), 'the network key is the same one and still opens every other object: nothing else was touched, and there was no key change');
  assert.equal(await lockAgain(g2, c, [c]), null, 'a device that cannot open the lock cannot lock it again for itself');
});

test('2. an object nobody locked again is unchanged byte for byte, and locking or re-locking its neighbour does not touch it, the old lock, or the bytes handed in', async () => {
  const [a, b] = [person('a'), person('b')], route = new Map();
  for (let i = 0; i < 5; i++) route.set(`blob/00${i}0`, await epochSeal(rnd(200 + i), `blob/00${i}0`));
  const before = new Map(await Promise.all([...route].map(async ([n, o]) => [n, await sha(o)])));
  const plain = rnd(900), g1 = await lock(plain, [a, b], { name: 'blob/0100' }), g1bytes = await sha(g1.object), g1card = JSON.stringify(g1.card);
  route.set(g1.card.name, g1.object);
  const handed = new Uint8Array(g1.object), g2 = await lockAgain(g1, a, [a], { next: { name: 'blob/0101' } });
  route.set(g2.card.name, g2.object);
  assert.equal(route.size, 7, 'control: the route holds the five and the two locks, so the loop below has something to compare');
  for (const [n, h] of before) { assert.equal(await sha(route.get(n)), h, `${n} is the same bytes`); assert.ok(await epochOpen(route.get(n), n), `${n} opens under the network key as before`); }
  assert.equal(await sha(g1.object), g1bytes, 'the old lock\'s bytes are the same after the new one was made'); assert.ok(same(g1.object, handed), 'the bytes handed in were not written into');
  assert.equal(JSON.stringify(g1.card), g1card, 'nor was the old card'); assert.ok(same(await open(g1, b), plain), 'and the old lock still opens for its readers');
});

test('the ring the engine reads with: the lock this device holds maps to a key that opens the object, a withdrawn reader is not in the new lock\'s ring, and a stranger has nothing', async () => {
  const [a, b, c, x] = [person('a'), person('b'), person('c'), person('x')], plain = rnd(700);
  const g1 = await lock(plain, [a, b, c]);
  const ra = await S.lockRing([g1.card], { unwrap: a.unwrap });
  assert.equal(ra.size, 1); assert.ok(ra.has(g1.card.lock));
  assert.ok(same(await E.open(g1.object, { key: ra.get(g1.card.lock), ...ctx, name: 'blob/0002' }), plain), 'control: the ring\'s key opens the object');
  assert.equal((await S.lockRing([g1.card], { unwrap: x.unwrap })).size, 0, 'control: a stranger\'s unwrap opens no wrap, so no lock is in its ring');
  const g2 = await lockAgain(g1, a, [a, b]);
  const rc = await S.lockRing([g1.card, g2.card], { unwrap: c.unwrap });
  assert.equal(rc.size, 1, 'c still holds the first lock it had, so one lock is in its ring');
  assert.ok(rc.has(g1.card.lock) && !rc.has(g2.card.lock), 'but not the new one: a withdrawn reader is not in the new lock\'s ring');
});

test('3. the honest limit: a reader whose access was withdrawn still opens what it already has, and the old object stays until someone erases it', async () => {
  const [a, c] = [person('a'), person('c')], plain = rnd(400), g1 = await lock(plain, [a, c]), copy = new Uint8Array(g1.object);
  assert.ok(same(await open(g1, c), plain), 'control: c opens the first lock before it is withdrawn');
  const g2 = await lockAgain(g1, a, [a]);
  assert.equal(await open(g2, c), null, 'control: c does not open the new lock');
  assert.ok(same(await open({ object: copy, card: g1.card }, c), plain), 'c still opens the old lock with the old copy it holds: a re-lock takes back nothing');
  assert.ok(same(await epochOpen(await epochSeal(plain, 'blob/0001'), 'blob/0001'), plain), 'and an epoch-sealed original that is not erased opens for everyone who holds the network key: the first lock withdraws nothing until that is erased');
});

// ---- where an object key may be written ------------------------------------------------------------------------------------------------------------------------------

const declared = (h) => { I.ensureKinds(h); A.ensureKinds(h); core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:lock', body: { name: 'lock', cell: 'REC·Figure' } }); return h; };
/** a world of every kind of place something is written: the log (entries and the raw bytes under them), a route's names and its bytes, cards kept as text, and one device's own secrets */
function world() { const store = core.memoryStore(), h = declared(core.open('net', { writer: 'owner.t1', store })); return { store, h, route: new Map(), cards: new Map(), local: new Map() }; }
const PLACES = ['log', 'names', 'objects', 'cards', 'local'];
const has = (hay, needle) => { outer: for (let i = 0; i + needle.length <= hay.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return true; } return false; };
const forms = (L) => [L, te.encode(hex(L)), te.encode(hex(L).toUpperCase()), te.encode(b64(L)), te.encode(b64u(L))];   // the bytes, hex, HEX, base64, base64url
const seen = (bytes, L) => forms(L).some((f) => has(bytes, f));
/** which kinds of place hold `L` in any of its forms */
function scan(w, L) {
  const out = new Set();
  if (seen(te.encode(JSON.stringify(core.entries(w.h))), L) || [...w.store.dump().values()].some((b) => seen(b, L))) out.add('log');
  if ([...w.route.keys()].some((n) => seen(te.encode(n), L))) out.add('names');
  if ([...w.route.values()].some((b) => seen(b, L))) out.add('objects');
  if ([...w.cards.values()].some((t) => seen(te.encode(t), L))) out.add('cards');
  if ([...w.local.values()].some((b) => seen(b, L))) out.add('local');
  return [...out].sort();
}
const plant = (w, place, L) => ({
  log: () => core.weave(w.h, { cell: 'REC·Figure', kind: 'lock', addr: 'lock:planted', body: { oops: hex(L) } }),
  names: () => w.route.set(`blob/${b64u(L)}`, rnd(10)),
  objects: () => w.route.set('blob/planted', new Uint8Array([...rnd(5), ...L, ...rnd(5)])),
  cards: () => w.cards.set('planted', JSON.stringify({ key: b64(L) })),
  local: () => w.local.set('planted', L),
})[place]();
/** everything one lock writes, the way a harness would put it: the object and its card on a route, the card as an entry in the log and as text, and the reader's own secret in its own store */
async function write(w, g, readers) {
  w.route.set(g.card.name, g.object); w.route.set(`${g.card.name}.card`, S.cardBytes(g.card)); w.cards.set(g.card.name, new TextDecoder().decode(S.cardBytes(g.card)));
  core.weave(w.h, { cell: 'REC·Figure', kind: 'lock', addr: `lock:${g.card.addr}`, body: g.card });
  for (const r of readers) w.local.set(r.name, te.encode(r.secret));
}

test('4. the scan finds a key planted in each kind of place, in every form it may be written, and nothing in a clean world', async () => {
  const L = rnd(32), clean = world();
  await write(clean, await lock(rnd(300), [person('a')]), [person('a')]);
  assert.deepEqual(scan(clean, L), [], 'control: a world with a lock written and no key planted has none');
  for (const place of PLACES) { const w = world(); plant(w, place, L); assert.deepEqual(scan(w, L), [place], `a key planted in the ${place} is found there and only there`); }
  for (const [i, f] of forms(L).entries()) { const w = world(); w.local.set('x', new Uint8Array([...rnd(3), ...f])); assert.deepEqual(scan(w, L), ['local'], `form ${i} (bytes, hex, HEX, base64, base64url) is found`); }
});

test('5. NO OBJECT KEY IN THE LOG OR ANY PLACE IN THE CLEAR: three locks of one object are written everywhere a harness would put them, and no key of any of them is found', async () => {
  const [a, b, c] = [person('a'), person('b'), person('c')], w = world(), plain = rnd(2000), keys = [];
  const g1 = await lock(plain, [a, b, c]), g2 = await lockAgain(g1, a, [a, b]), g3 = await lockAgain(g2, b, [b]);
  for (const [g, who] of [[g1, c], [g2, b], [g3, b]]) { await write(w, g, [a, b, c]); keys.push((await keyOf(g, who)).L); }
  assert.equal(keys.length, 3); assert.equal(new Set(keys.map(hex)).size, 3, 'three different keys');
  assert.ok(w.route.size >= 6 && w.cards.size === 3 && core.entries(w.h).filter((e) => e.kind === 'lock').length === 3 && [...w.local.keys()].length === 3, 'control: every kind of place was written to, so an empty scan means something');
  for (const L of keys) assert.deepEqual(scan(w, L), [], 'no lock key is in any place');
  const planted = world(); await write(planted, g2, [a, b]); plant(planted, 'cards', keys[1]);
  assert.deepEqual(scan(planted, keys[1]), ['cards'], 'control: the same world with that key put in a card is caught');
  assert.ok(!JSON.stringify(g2.card).includes(hex(keys[1])), 'the card holds no key as text');
});

test('6. a wrong or missing wrap gets nothing: a stranger, a card with the wraps cut out, a damaged wrap, another object\'s wrap, another object\'s card, a changed object, the wrong name or kind', async () => {
  const [a, b, x] = [person('a'), person('b'), person('x')], plain = rnd(300), g = await lock(plain, [a, b]), g2 = await lock(rnd(300), [a, b], { name: 'blob/0200', addr: 'docs/other' });
  assert.ok(same(await open(g, a), plain) && same(await open(g, b), plain), 'control: both readers open it');
  assert.equal(await open(g, x), null, 'someone who was never a reader opens nothing');
  assert.equal(await open({ object: g.object, card: { ...g.card, wraps: [] } }, a), null, 'a card with its wraps cut out opens nothing');
  const mine = await keyOf(g, a), at = S.wrapsOf(g.card).findIndex((w) => same(w, mine.w)); assert.ok(at >= 0, 'control: found a\'s own wrap');
  let opened = 0; for (let i = 0; i < mine.w.length; i++) { const bad = new Uint8Array(mine.w); bad[i] ^= 1; const wraps = S.wrapsOf(g.card).map((w, k) => (k === at ? bad : w)).map(b64u); if (await open({ object: g.object, card: { ...g.card, wraps } }, a)) opened++; }
  assert.equal(opened, 0, `${mine.w.length} bytes of a's wrap, each flipped: none opened`);
  assert.ok(same(await open(g, b), plain), 'control: b\'s own wrap is not hurt by damage to a\'s');
  const theirs = await keyOf(g2, a);
  assert.ok(theirs && !same(theirs.L, mine.L), 'control: a opens the other object\'s card with its own wrap, to a different key');
  const pasted = S.wrapsOf(g.card).map((w, k) => (k === at ? theirs.w : w)).map(b64u);
  assert.equal(await open({ object: g.object, card: { ...g.card, wraps: pasted } }, a), null, 'a wrap from another object\'s card put into this card gives a key that is not this lock\'s');
  assert.equal(await S.openLocked(g.object, g2.card, { unwrap: a.unwrap, ...ctx }), null, 'another object\'s card does not open this object');
  const hurt = new Uint8Array(g.object); hurt[hurt.length - 1] ^= 1; assert.equal(await open({ object: hurt, card: g.card }, a), null, 'a changed object');
  assert.equal(await open(g, a, { name: 'blob/9999' }), null, 'moved to another name'); assert.equal(await open(g, a, { aad: 'eodb-seg/1' }), null, 'read as another kind');
  assert.equal(await open(g, { unwrap: async () => { throw new Error('no key'); } }), null, 'a reader that throws gets nothing, and the throw does not escape');
  assert.equal(await open(g, { unwrap: async () => rnd(32) }), null, 'a reader that gives back some other 32 bytes gets nothing');
});

test('7. the same object and readers always give the same shape: the same number of wraps, the same lengths, sorted, whatever order the readers are given in; and the values are fresh each time', async () => {
  const rs = [person('a'), person('b'), person('c')], plain = rnd(500);
  const gs = [await lock(plain, rs), await lock(plain, rs), await lock(plain, [rs[2], rs[0], rs[1]]), await lock(plain, [rs[1], rs[2], rs[0]])];
  const shapes = gs.map((g) => JSON.stringify(S.shapeOf(g.card, g.object)));
  assert.equal(new Set(shapes).size, 1, 'four locks, one shape');
  const s = S.shapeOf(gs[0].card, gs[0].object);
  assert.equal(s.wraps, 3); assert.ok(s.wrapLengths.every((n) => n === s.wrapLengths[0]) && s.sorted === true && s.objectLength === 500 + E.OVERHEAD, 'three wraps of one length, sorted, and an object that is the payload and the envelope\'s overhead');
  assert.equal(new Set(gs.map((g) => g.card.lock)).size, 4, 'control: the values are not the same, so a same shape is not the same bytes');
  assert.equal(new Set(gs.flatMap((g) => g.card.wraps)).size, 12, 'not one wrap is repeated');
  const two = S.shapeOf((await lock(plain, [rs[0], rs[1]])).card, gs[0].object);
  assert.notDeepEqual(two, s, 'control: a different number of readers is a different shape (the number of readers is what a card shows)');
  for (const g of gs) assert.deepEqual(g.card.wraps, [...g.card.wraps].sort(), 'sorted by the wrap itself, so the order tells nothing about who was given first');
  for (const g of gs) assert.deepEqual(Object.keys(g.card).sort(), ['addr', 'at', 'by', 'from', 'gen', 'lock', 'name', 'prev', 'sig', 'space', 'v', 'wraps'], 'a card has these fields and no list of who the readers are');
});

test('8. a lock nobody can open is never made: no readers, a reader that cannot wrap, an empty wrap, bad arguments', async () => {
  const a = person('a'), plain = rnd(100);
  assert.ok(await lock(plain, [a]), 'control: one reader is enough');
  await assert.rejects(() => lock(plain, []), (e) => e.code === 'NO_READERS');
  await assert.rejects(() => lock(plain, [a, { wrap: async () => { throw new Error('no key for this reader'); } }]), (e) => e.code === 'BAD_READER', 'a reader that cannot be wrapped to is an error, not a reader dropped without a word');
  await assert.rejects(() => lock(plain, [a, { wrap: async () => new Uint8Array(0) }]), (e) => e.code === 'BAD_READER', 'an empty wrap is no wrap');
  await assert.rejects(() => lock(plain, [a], { name: '' }), (e) => e.code === 'BAD_LOCK'); await assert.rejects(() => lock(plain, [a], { addr: 'a\nb' }), (e) => e.code === 'BAD_LOCK', 'a field with a newline cannot be signed');
  await assert.rejects(() => lock(plain, [a], { sign: null }), (e) => e.code === 'BAD_LOCK'); await assert.rejects(() => lock('text', [a]), (e) => e.code === 'BAD_LOCK', 'bytes, not text');
});

test('8b. a lock that comes out broken is an error and is never handed back (the cipher is made to fail once, and the result is opened before it is returned)', async () => {
  const a = person('a'), plain = rnd(100), real = crypto.subtle.encrypt;
  assert.ok(await lock(plain, [a]), 'control: with the cipher as it is, a lock is made');
  crypto.subtle.encrypt = async function (...args) { const out = new Uint8Array(await real.apply(this, args)); out[0] ^= 1; return out.buffer; };
  try { await assert.rejects(() => lock(plain, [a]), (e) => e.code === 'NOT_OPENABLE', 'one that cannot be opened is refused'); } finally { delete crypto.subtle.encrypt; }
  assert.ok(await lock(plain, [a]), 'control: and with the cipher put back, a lock is made again');
});

// ---- who may lock, who is a reader, and a Steward's lease ------------------------------------------------------------------------------------------------------------------------

/** a log of capabilities: the owner (root), a Steward with read, write and grant on docs/ for December, a member with read and write, a helper the Steward handed a narrower grant to, and an outsider */
function leased() {
  const h = declared(core.open('net', { writer: 'owner.t1', store: core.memoryStore() })), root = key(), roots = { [root.pub]: true };
  const [steward, member, helper, outsider, greedy, fits] = [key(), key(), key(), key(), key(), key()];
  const caps = {
    steward: A.grantCap(h, root, { subject: steward.pub, writer: 'st.*', scope: ['docs/'], rights: ['read', 'write', 'grant'], from: '2026-12-01T00:00:00.000Z', until: '2026-12-31T00:00:00.000Z' }),
    member: A.grantCap(h, root, { subject: member.pub, writer: 'm.*', scope: ['docs/'], rights: ['read', 'write'] }),
    helper: A.grantCap(h, steward, { subject: helper.pub, writer: 'st.h.*', scope: ['docs/sub/'], rights: ['read', 'grant'], from: '2026-12-01T00:00:00.000Z', until: '2026-12-20T00:00:00.000Z' }),
    greedy: A.grantCap(h, steward, { subject: greedy.pub, writer: 'st.g.*', scope: ['docs/', 'private/'], rights: ['read', 'grant'], from: '2026-12-01T00:00:00.000Z', until: '2026-12-20T00:00:00.000Z' }),
    fits: A.grantCap(h, steward, { subject: fits.pub, writer: 'st.f.*', scope: ['docs/'], rights: ['read', 'grant'], from: '2026-12-01T00:00:00.000Z', until: '2026-12-20T00:00:00.000Z' }),
  };
  const may = (pub, addr, at) => S.mayRelock(h, pub, addr, { roots, at });
  return { h, root, roots, steward, member, helper, outsider, greedy, fits, caps, may };
}

test('9. a Steward\'s lease, in what access.mjs already has: the owner may lock anywhere; a Steward only inside its area and its dates; a grant only narrows; revoking it ends what it handed on', async () => {
  const L = leased(), { may, root, steward, member, helper, outsider, greedy, fits } = L, D = '2026-12-11T12:00:00.000Z';
  assert.equal(may(root.pub, 'anywhere/at/all', D), true, 'control: the owner may');
  assert.equal(may(steward.pub, 'docs/plan', D), true, 'control: the Steward may, inside its area and its dates');
  assert.equal(may(steward.pub, 'private/plan', D), false, 'not outside its area'); assert.equal(may(steward.pub, 'doc', D), false, 'a prefix of the area is not the area');
  assert.equal(may(steward.pub, 'docs/plan', '2026-11-30T23:59:59.000Z'), false, 'not before it begins'); assert.equal(may(steward.pub, 'docs/plan', '2027-01-01T00:00:00.000Z'), false, 'not after it ends');
  assert.equal(may(steward.pub, 'docs/plan', '2026-12-31T00:00:00.000Z'), true, 'on the last instant it still may: the vendored rule is "until, inclusive"');
  assert.equal(may(member.pub, 'docs/plan', D), false, 'a member who can read and write but holds no grant may not'); assert.equal(may(outsider.pub, 'docs/plan', D), false, 'nor may a stranger');
  assert.equal(may(helper.pub, 'docs/sub/x', D), true, 'control: the helper the Steward handed a narrower grant to may, in that narrower area');
  assert.equal(may(helper.pub, 'docs/other', D), false, 'not in the rest of the Steward\'s area'); assert.equal(may(helper.pub, 'docs/sub/x', '2026-12-25T00:00:00.000Z'), false, 'not after its own, shorter, end');
  assert.equal(may(fits.pub, 'docs/plan', D), true, 'control: a grant the Steward hands on that stays inside its own, with the same dates, counts');
  assert.equal(may(greedy.pub, 'docs/plan', D), false, 'the same grant with a second area the Steward does not hold does not count, not even for the part that fits: a grant only narrows');
  A.revoke(L.h, L.root, L.caps.steward.id, 'lease ended');
  assert.equal(may(steward.pub, 'docs/plan', D), false, 'revoked: the Steward may not'); assert.equal(may(helper.pub, 'docs/sub/x', D), false, 'and what it handed on stops with it');
  assert.equal(may(root.pub, 'docs/plan', D), true, 'the owner is not affected'); assert.equal(may(member.pub, 'docs/plan', D), false, 'and a member without grant still may not');
});

test('10. who is wrapped to is read from the same log: a read capability that covers the address, now; a lease that ended, was revoked, or covers another area is left out; and the owner\'s read half agrees with canRead on a battery', async () => {
  const L = leased(), { h, roots, root, steward, member, helper, outsider } = L, cands = [steward, member, helper, outsider].map((k) => ({ pub: k.pub, wrap: k.pub }));
  const who = (addr, at) => S.readersOf(h, cands, addr, { roots, at }).map((c) => c.pub).sort();
  const sorted = (...ks) => ks.map((k) => k.pub).sort();
  assert.deepEqual(who('docs/sub/x', '2026-12-11T12:00:00.000Z'), sorted(steward, member, helper), 'control: the Steward, the member and the helper can read it; the stranger cannot');
  assert.deepEqual(who('docs/sub/x', '2026-12-25T00:00:00.000Z'), sorted(steward, member), 'the helper\'s lease ended');
  assert.deepEqual(who('docs/sub/x', '2027-01-05T00:00:00.000Z'), sorted(member), 'and then the Steward\'s');
  assert.deepEqual(who('private/x', '2026-12-11T12:00:00.000Z'), [], 'another area has no reader among them');
  assert.deepEqual(S.readersOf(h, [{ pub: root.pub, wrap: 1 }], 'private/x', { roots, at: NOW }).map((c) => c.pub), [root.pub], 'control: the owner is a reader of everything');
  // the grant half of mayRelock is the only thing that differs from canRead: where the holder has grant, the two agree on every address and time of a battery; where it has none, mayRelock is never true while canRead is
  const addrs = ['docs/a', 'doc', 'docs/sub/x', 'private/x', ''], times = ['2026-11-30T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-11T12:00:00.000Z', '2026-12-20T00:00:00.001Z', '2026-12-31T00:00:00.001Z'], may = S.mayFrom(h, roots);
  let canReadTrue = 0, agreed = 0;
  for (const addr of addrs) for (const at of times) {
    for (const k of [steward, helper, root]) { assert.equal(may(k.pub, addr, at), A.canRead(h, k.pub, addr, { roots, at }), `holder of grant, ${addr || '(empty)'} at ${at}`); agreed++; }
    if (A.canRead(h, member.pub, addr, { roots, at })) canReadTrue++;
    assert.equal(may(member.pub, addr, at), false);
  }
  assert.equal(agreed, 75, 'control: every cell of the battery was compared');
  assert.ok(canReadTrue > 0, 'control: the member could read somewhere in the battery, so "never may" is not true only because it never could');
  A.revoke(h, root, L.caps.steward.id, 'lease ended');
  assert.deepEqual(who('docs/sub/x', '2026-12-11T12:00:00.000Z'), sorted(member), 'revoked: the Steward and the helper it handed a grant to are no longer readers');
});

test('10b. a withdrawal made in the log is a withdrawal in the lock: nobody types the list of readers; the helper\'s grant is revoked, the next lock is made for who can read now, and the helper is not in it', async () => {
  const L = leased(), { h, roots, root } = L, D = '2026-12-11T12:00:00.000Z', who = { steward: L.steward, member: L.member, helper: L.helper };
  const cands = Object.entries(who).map(([name, k]) => ({ ...person(name), pub: k.pub })), by = (name) => cands.find((c) => c.name === name);
  const now = () => S.readersOf(h, cands, 'docs/sub/plan', { roots, at: D });
  const g1 = await lock(rnd(700), now(), { addr: 'docs/sub/plan', at: D, sign: root });
  for (const c of cands) assert.ok(await open(g1, c), `control: ${c.name} reads the first lock, as the log says it may`);
  A.revoke(h, root, L.caps.helper.id, 'withdrawn');
  assert.deepEqual(now().map((c) => c.name).sort(), ['member', 'steward'], 'the log no longer lists the helper');
  const g2 = await lockAgain(g1, by('steward'), now(), { at: D });
  assert.ok(await open(g2, by('steward')) && await open(g2, by('member')), 'the Steward and the member read the new lock');
  assert.equal(await open(g2, by('helper')), null, 'the helper does not');
  assert.ok(await open(g1, by('helper')), 'and still opens the first, which it already had');
});

test('11. a card counts only if it is whole, signed, for this network, and signed by someone who may lock there and then; a Steward\'s card stops counting when its lease is revoked, and the lock falls back to the owner\'s', async () => {
  const L = leased(), { may, steward, member } = L, [a, b] = [person('a'), person('b')], plain = rnd(200), D = '2026-12-11T12:00:00.000Z', ok = (card, o = {}) => S.cardWhy(card, { space: 'net', may, ...o });
  const g1 = await lock(plain, [a, b], { sign: L.root, at: D });
  assert.equal(ok(g1.card), null, 'control: the owner\'s card counts');
  const g2 = await S.relock(g1.object, g1.card, { unwrap: a.unwrap, ...ctx, next: { name: 'blob/0003' }, readers: [a.wrap], sign: steward, at: D });
  assert.equal(ok(g2.card), null, 'control: so does the Steward\'s, inside its area and its dates');
  for (const [field, change] of Object.entries({ space: 'other', addr: 'docs/x', name: 'blob/0666', from: 'blob/0666', lock: '0'.repeat(32), gen: 9, prev: '1'.repeat(32), at: '2026-12-12T00:00:00.000Z', wraps: [b64u(rnd(116))], by: member.pub, sig: '00'.repeat(64) })) {
    assert.notEqual(ok({ ...g2.card, [field]: change }), null, `a card whose ${field} was changed does not count`);
  }
  assert.notEqual(ok({ ...g2.card, extra: 1 }), null, 'nor does one with a field nobody signed');
  const w = S.wrapsOf(g2.card)[0], flipped = new Uint8Array(w); flipped[5] ^= 1; assert.notEqual(ok({ ...g2.card, wraps: [b64u(flipped)] }), null, 'nor does one whose wrap was changed after it was signed');
  assert.notEqual(ok(g2.card, { space: 'another network' }), null, 'a card made for another network is not read here');
  // the one form of a card: the signed text is pinned here (it is the format), and the wraps are in order. A card signed right but with them out of order is not read.
  const text = (c) => ['eodb-lock/1', c.space, c.addr, c.name, c.from || '', c.lock, c.gen, c.prev || '', c.at, c.wraps.join(','), c.by].join('\n'), resign = (c, wraps) => { const x = { ...c, wraps }; x.sig = I.signBytes(L.root.priv, te.encode(text(x))); return x; };
  const two = await lock(plain, [a, b], { sign: L.root, at: D });
  assert.equal(two.card.wraps.length, 2); assert.equal(ok(resign(two.card, two.card.wraps)), null, 'control: a card signed again by hand, on the text this test spells out, with its wraps in order, counts');
  assert.notEqual(ok(resign(two.card, [...two.card.wraps].reverse())), null, 'the same two wraps in the other order, signed right, do not');
  const byMember = await S.relock(g1.object, g1.card, { unwrap: a.unwrap, ...ctx, next: { name: 'blob/0004' }, readers: [a.wrap], sign: member, at: D });
  assert.notEqual(ok(byMember.card), null, 'a card by a member who holds no grant does not count');
  const late = await S.relock(g1.object, g1.card, { unwrap: a.unwrap, ...ctx, next: { name: 'blob/0005' }, readers: [a.wrap], sign: steward, at: '2027-02-01T00:00:00.000Z' });
  assert.notEqual(ok(late.card), null, 'a Steward\'s card made after the lease ended does not count');
  const heads = () => S.heads([g1.card, g2.card, byMember.card, late.card], { space: 'net', may }).map((c) => c.lock);
  assert.deepEqual(heads(), [g2.card.lock], 'control: of four cards, the newest one that counts is the head');
  A.revoke(L.h, L.root, L.caps.steward.id, 'lease ended');
  assert.notEqual(ok(g2.card), null, 'the lease is revoked: what the Steward locked no longer counts, since the grant itself is taken away');
  assert.deepEqual(heads(), [g1.card.lock], 'so the lock falls back to the owner\'s, which is the safe way round: nothing a revoked Steward made is trusted');
  assert.ok(same(await open(g1, b), plain), 'and the owner\'s lock still opens');
});

test('12. the newest lock is read the way the kind says: by descent. A card nobody cites is a head; two heads are both heads; a card that claims a place in a chain it does not fit is dropped', async () => {
  const [a, b] = [person('a'), person('b')], plain = rnd(100), may = () => true, o = { space: 'net', may };
  const g1 = await lock(plain, [a, b]), g2 = await lockAgain(g1, a, [a, b]), g3 = await lockAgain(g2, a, [a]), g2b = await lockAgain(g1, b, [b]);
  const heads = (cards) => S.heads(cards, o).map((c) => c.lock);
  assert.deepEqual(heads([g1.card]), [g1.card.lock], 'control: one card is its own head');
  assert.deepEqual(heads([g1.card, g2.card, g3.card]), [g3.card.lock], 'a chain has one head, in whatever order the cards come'); assert.deepEqual(heads([g3.card, g1.card, g2.card]), [g3.card.lock]);
  assert.deepEqual(heads([g1.card, g2.card, g2b.card]).sort(), [g2.card.lock, g2b.card.lock].sort(), 'two locks made from the same one at once are two heads: nothing here picks one for the reader');
  const other = await lock(plain, [a], { addr: 'docs/other', name: 'blob/0300' });
  assert.deepEqual(heads([g1.card, g2.card, other.card]).sort(), [g2.card.lock, other.card.lock].sort(), 'each object has its own head');
  const skipped = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0999', from: g2.card.name, ...ctx, readers: [a.wrap], sign: owner, at: NOW, prev: { ...g2.card, gen: 7 } });
  assert.deepEqual(heads([g1.card, g2.card, skipped.card]), [g2.card.lock], 'a card that says it follows g2 but does not number itself after it is dropped, not believed');
  const elsewhere = await S.lockObject(plain, { space: 'net', addr: 'docs/moved', name: 'blob/0998', from: g2.card.name, ...ctx, readers: [a.wrap], sign: owner, at: NOW, prev: g2.card });
  assert.deepEqual(heads([g1.card, g2.card, elsewhere.card]), [g2.card.lock], 'nor is a card that cites a lock of another address');
  assert.deepEqual(latestRuleOf(S.LOCK_KIND), { rule: 'descent', how: 'declared' }, 'the kind says what latest means (the descriptor the engine would take; it is not in the table: see the last tests)');
});

// ---- the cost ---------------------------------------------------------------------------------------------------------------------------------------------------------------

test('14. the cost of one re-lock is that one object once, plus a wrap for each reader: the object is its payload and the envelope\'s 96 bytes, the card grows by a constant for each reader, and nothing else is read or written', async () => {
  const rs = Array.from({ length: 8 }, (_, i) => person(`r${i}`)), plain = rnd(250_000), sizes = [];
  const g1 = await lock(plain, rs);
  let written = 0; const putNew = (bytes) => { written += bytes.length; };                                // everything a harness would write for one re-lock: the object and its card
  for (const n of [1, 2, 4, 8]) { const g = await lockAgain(g1, rs[0], rs.slice(0, n)); assert.equal(g.object.length, plain.length + E.OVERHEAD, `${n} readers: the object is the payload and 96 bytes`); sizes.push([n, S.cardBytes(g.card).length]); }
  const per = (sizes[1][1] - sizes[0][1]), wrapJson = Math.ceil(116 / 3) * 4;
  for (let i = 1; i < sizes.length; i++) assert.equal(sizes[i][1] - sizes[i - 1][1], per * (sizes[i][0] - sizes[i - 1][0]), 'the card grows by the same for each reader added');
  assert.ok(Math.abs(per - (wrapJson + 3)) <= 2, `a reader costs about ${per} bytes of card (a ${116}-byte wrap as text, and a comma and two quotes)`);
  const g = await lockAgain(g1, rs[0], rs.slice(0, 3)); putNew(g.object); putNew(S.cardBytes(g.card));
  assert.equal(written, plain.length + E.OVERHEAD + S.cardBytes(g.card).length);
  assert.ok(S.cardBytes(g.card).length < 1000, 'the card of three readers is under a kilobyte');
  assert.ok(g.object.length / written > 0.99, 'a 250,000-byte object is 99% of what one re-lock writes: what it costs is the object, and not the number of readers or the size of the log');
});

// ---- nothing new ------------------------------------------------------------------------------------------------------------------------------------------------------

test('13. no second crypto and no new dependency: reseal.mjs imports only the envelope and the vendored pharos, and calls no cipher of its own', () => {
  const src = fs.readFileSync(path.join(here, '..', 'reseal.mjs'), 'utf8'), code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');   // regex-ok: comments in source text
  const imports = [...code.matchAll(/^import\s[^'"`;]*?\bfrom\s*(['"])(.+?)\1/gm)].map((m) => m[2]).sort();   // regex-ok: module syntax in source text
  assert.deepEqual(imports, ['../keys/ins-figure/envelope.mjs', '../vendor/pharos/access.mjs', '../vendor/pharos/identity.mjs', './kinds.mjs'], 'envelope.mjs is Hyphae\'s by the plan and pure; it still sits in app/, so index.mjs does not export this file (the seam test). ./kinds.mjs is Hyphae\'s own kind table, for LOCK_KIND');
  assert.deepEqual(['.encrypt(', '.decrypt(', 'deriveKey', 'deriveBits', 'generateKey', 'wrapKey', 'unwrapKey', 'createCipher', 'PBKDF2', 'ECDH'].filter((w) => code.includes(w)), [], 'every cipher is the envelope\'s or the reader\'s own wrap function');
  assert.ok(code.includes('E.seal(') && code.includes('E.open('), 'control: it does use the envelope');
  assert.equal(/\bfrom\s*['"]\.\.\/(engine|net|kinds)\.mjs/.test(code), false, 'and it does not reach into the engine');   // regex-ok: module syntax in source text
});

// ---- typed gaps: what is not built, said as tests that fail today and say why ----
test('a reader learns from the log alone that an object has a new lock: the lock kind is in the table and says what latest means', () => {
  assert.ok(kindTable(HYPHAE_KINDS).has(S.LOCK_KIND.op), 'no lock kind in the table');
  const d = kindTable(HYPHAE_KINDS).descriptor(S.LOCK_KIND.op);
  assert.deepEqual(latestRuleOf(d), { rule: 'descent', how: 'declared' }, 'the lock card is read by descent');
});
test('15. a device signs a card with its own device key: the statement path counts exactly where the hand path does', async () => {
  const L = leased(), { may, root } = L, [a, b] = [person('a'), person('b')], plain = rnd(200), D = '2026-12-11T12:00:00.000Z';
  const ok = (card, o = {}) => S.cardWhy(card, { space: 'net', may, ...o });
  assert.deepEqual(S.lockText('ab'.repeat(16), 3, root.pub).split('\n'), ['hyphae-lock/1', 'ab'.repeat(16), '3', root.pub], 'the statement names the lock, its number, and its maker');
  const byRoot = { pub: root.pub, statement: async (t) => I.signBytes(root.priv, te.encode(t)) };
  const g1 = await lock(plain, [a, b], { sign: byRoot, at: D });
  assert.equal(ok(g1.card), null, 'an engine-signed card counts');
  assert.ok(await open(g1, a) && await open(g1, b), 'and it opens for its readers');
  const forged = { ...g1.card, sig: I.signBytes(root.priv, te.encode(S.lockText('cd'.repeat(16), g1.card.gen, root.pub))) };
  assert.notEqual(ok(forged), null, 'a statement signed for another lock does not transfer to this one');
  const stranger = key();
  const alien = { ...g1.card, sig: I.signBytes(stranger.priv, te.encode(S.lockText(g1.card.lock, g1.card.gen, root.pub))) };
  assert.notEqual(ok(alien), null, 'a statement no key of this card signed does not count');
  const g2 = await lock(plain, [a, b], { sign: root, at: D });
  assert.equal(ok(g2.card), null, 'control: the hand-signed path is unchanged');
});
test('typed gap: a Beacon\'s declaration of the slice a device wants decides who is wrapped to', { todo: 'the declaration entry is not built; readersOf takes candidates from the caller' }, () => {
  assert.fail('no declaration');
});
test('typed gap: one key for a folder, wrapped once for each reader, with each object\'s lock key wrapped under it', { todo: 'a scope key over a prefix is the same card over many objects, with the nearest key above an address winning; not built' }, () => {
  assert.fail('no scope key');
});
