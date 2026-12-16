// veil.mjs and the salt of a route that has no account (net.mjs saltOf). Two things the owner asked of the wrapper, each with the way it would be shown wrong:
//   - every object a shelf holds is one of the sizes of the ladder (commons-cover BUCKETS), whatever it held; one too big for the top is cut, never sized by its length; and nothing breaks
//     the carrier contract (list / get / putNew / del) that every other carrier keeps;
//   - two places never hold one sealed name for one segment (a relay and a drive that did were joined by it); members of one place still meet; what was written under the old salt still reads.
// Numbers printed here are EXPLORATORY: stand-in shelves, one machine, one run (no stamp, no held-out set); they are the sizes of what these tests wrote, not a measure of any real route.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { veil, unframe, roomIn, HEAD, SEALED_OVERHEAD } from '../veil.mjs';
import { BUCKETS } from '../commons-cover.mjs';
import { OVERHEAD } from '../keys/ins-figure/envelope.mjs';
import { shardMessage, readShard, subjectOf, senderOf, sha } from '../mailstore.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const TOP = Math.max(...BUCKETS), NAME = 'c2f1a9d3.7b44/000012-17-9f3a0c11.seg', segName = (i) => `c2f1a9d3.7b44/${String(i).padStart(6, '0')}-1-${i.toString(16).padStart(8, '0')}.seg`;
const random = (n) => { const o = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(o.subarray(i, Math.min(n, i + 65536))); return o; };
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const note = (...a) => console.log('   #', ...a);

/** a create-only in-memory shelf, as a real one is. `account` makes it a route one person owns; `maxObject` is the most one object may hold. `store` is what it holds. */
const shelf = ({ account, maxObject = Infinity, del = true, version = true } = {}) => {
  const store = new Map(), s = {
    store,
    async list() { return [...store.keys()]; },
    async get(n) { return store.get(n) || null; },
    async putNew(n, b) { if (b.length > maxObject) throw Object.assign(new Error('too big'), { status: 413 }); if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, b); },
  };
  if (del) s.del = async (n) => { store.delete(n); };
  if (version) s.version = async (n) => (store.has(n) ? `v${store.get(n).length}:${n.length}` : undefined);
  if (account !== undefined) s.account = async () => account;
  return s;
};
/** what the engine does to a route it has made (engine.mjs guard): it knows its own address */
const at = (raw, uri) => { const g = Object.create(raw); g.routeUri = uri; return g; };
const sizes = (s) => [...s.store.values()].map((b) => b.length);
const onLadder = (n) => BUCKETS.includes(n);
const seg = async (raw, hex, { sealer = true, tag = 'tag-' + hex.slice(0, 4) } = {}) => N.segmentCarrier(raw, await N.importKey(hex), tag, sealer ? N.nameSealer(hex) : null);

// ---- the carrier contract ------------------------------------------------------------------------------------------------------------------------------
/** the checks every carrier passes: put, list, get, a name taken is refused (409), nothing there is null, and removal where the carrier has it */
async function conforms(c, { hasDel }) {
  assert.deepEqual(await c.list(), [], 'empty to begin with'); assert.equal(await c.get('w1/000001-1-aaaa1111.seg'), null, 'nothing there is null');
  const a = random(1), b = random(700), big = random(40_000);
  await c.putNew('w1/000001-1-aaaa1111.seg', a); await c.putNew('w1/000002-1-bbbb2222.seg', b); await c.putNew('w1/000003-1-cccc3333.seg', big);
  assert.deepEqual((await c.list()).sort(), ['w1/000001-1-aaaa1111.seg', 'w1/000002-1-bbbb2222.seg', 'w1/000003-1-cccc3333.seg']);
  assert.ok(same(await c.get('w1/000001-1-aaaa1111.seg'), a)); assert.ok(same(await c.get('w1/000002-1-bbbb2222.seg'), b)); assert.ok(same(await c.get('w1/000003-1-cccc3333.seg'), big));
  await assert.rejects(c.putNew('w1/000002-1-bbbb2222.seg', random(700)), (e) => e.status === 409, 'a name is never written twice');
  assert.ok(same(await c.get('w1/000002-1-bbbb2222.seg'), b), 'and what is there stayed');
  assert.equal(typeof c.del, hasDel ? 'function' : 'undefined', hasDel ? 'it removes' : 'and no removal is invented');
  if (hasDel) { await c.del('w1/000002-1-bbbb2222.seg'); assert.equal(await c.get('w1/000002-1-bbbb2222.seg'), null); assert.deepEqual((await c.list()).sort(), ['w1/000001-1-aaaa1111.seg', 'w1/000003-1-cccc3333.seg']); }
}

test('the veil passes the checks the other carriers pass: bare, with removal, without, and over a sealed carrier with and without a sealer', async () => {
  await conforms(shelf(), { hasDel: true });   // the control: the shelf itself
  await conforms(veil(shelf()), { hasDel: true });
  await conforms(veil(shelf({ del: false })), { hasDel: false });
  const hex = N.newSpaceKey();
  await conforms(await seg(shelf(), hex), { hasDel: false });   // the control above the seal
  await conforms(veil(await seg(shelf(), hex, { sealer: false }), { overhead: SEALED_OVERHEAD }), { hasDel: false });
  await conforms(veil(await seg(at(shelf(), 'relay:https://r.example'), hex), { overhead: SEALED_OVERHEAD }), { hasDel: false });
  const s = shelf(), v = veil(s); assert.equal(v.inner, s); assert.equal(typeof v.version, 'function'); assert.equal(await v.version('x'), undefined, 'a shelf that cannot say, cannot');
  await v.putNew('k', random(5)); assert.ok((await v.version('k')) !== undefined, 'and one that can, does');
  assert.throws(() => veil({ list() {} }), /lists, gets and puts/, 'it wraps a carrier and says so when it is handed something else');
});

// ---- the ladder ------------------------------------------------------------------------------------------------------------------------------------------
test('every object is exactly a bucket of the ladder, at the edges of each one, bare and above the seal', async () => {
  for (const over of [0, SEALED_OVERHEAD]) {
    const edges = new Set([0, 1, 2, 100, 5000]);   // either side of each bucket's room, for this cost of sealing; what is more than the top's room is cut, and is the next test
    for (const b of BUCKETS) for (const d of [-1, 0, 1]) { const n = roomIn(b, over) + d; if (n >= 0 && n <= roomIn(TOP, over)) edges.add(n); }
    const hex = N.newSpaceKey(), s = shelf(), c = over ? veil(await seg(s, hex, { sealer: false }), { overhead: over }) : veil(s);
    let i = 0, want = new Map();
    for (const n of [...edges].sort((a, b) => a - b)) { const name = segName(++i), data = random(n); await c.putNew(name, data); want.set(name, data); assert.ok(same(await c.get(name), data), `${n} bytes read back whole (overhead ${over})`); }
    const got = sizes(s); assert.equal(got.length, want.size);
    assert.deepEqual(got.filter((x) => !onLadder(x)), [], `every size is on the ladder (overhead ${over}): ${[...new Set(got)].join(' ')}`);
    assert.deepEqual([...new Set(got)].sort((a, b) => a - b), [...BUCKETS], 'and the edges reach every bucket');
    assert.deepEqual((await c.list()).sort(), [...want.keys()].sort());
  }
});

test('the cost of sealing is measured, not assumed: what the envelope adds to a payload is what the veil allows for', async () => {
  const hex = N.newSpaceKey(), s = shelf(), c = await seg(s, hex, { sealer: false }); await c.putNew(NAME, random(777));
  assert.equal([...s.store.values()][0].length, 777 + OVERHEAD, 'a sealed object is its payload and the envelope');
  assert.equal(SEALED_OVERHEAD, OVERHEAD); assert.equal(OVERHEAD, 96, 'typed gap: 108 until the marker and the epoch id came off the front; the veil takes the figure from the envelope, and this test fails if the envelope changes it');
});

test('the length is inside the sealed bytes: the shelf holds nothing of the frame, and two objects of different lengths in one bucket look the same', async () => {
  const hex = N.newSpaceKey(), s = shelf(), c = veil(await seg(s, hex), { overhead: SEALED_OVERHEAD }), a = random(2000), b = random(9000);
  await c.putNew(segName(1), a); await c.putNew(segName(2), b);
  const [x, y] = [...s.store.values()]; assert.equal(x.length, 16384); assert.equal(y.length, 16384, 'two lengths, one size');
  const find = (hay, needle) => { for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((v, k) => hay[i + k] === v)) return i; return -1; };
  for (const bytes of [x, y]) assert.equal(find(bytes, [0x46, 0x42, 0x56, 0x31]), -1, 'the marker of the frame is not there to be read');
  assert.ok(unframe(x) === null && unframe(y) === null, 'and what is held is not a frame: it is sealed');
});

test('an object too big for the top bucket is cut into top-sized pieces, never sized by its length, and reads back whole', async () => {
  const hex = N.newSpaceKey(), per = new Map();
  for (const n of [TOP, 2_500_000, 2 * roomIn(TOP, SEALED_OVERHEAD), 2 * roomIn(TOP, SEALED_OVERHEAD) + 1, 3_100_000]) {
    const s = shelf(), c = veil(await seg(at(s, 'relay:https://r.example'), hex), { overhead: SEALED_OVERHEAD, salt: 'route|https://r.example' }), data = random(n);
    await c.putNew(NAME, data);
    assert.deepEqual(await c.list(), [NAME], 'one object, listed once: the pieces are the veil\'s own');
    assert.ok(same(await c.get(NAME), data), `${n} bytes whole`);
    const got = sizes(s), pieces = Math.ceil(n / roomIn(TOP, SEALED_OVERHEAD));
    assert.deepEqual(got.filter((x) => !onLadder(x)), [], `on the ladder: ${got.join(' ')}`);
    if (pieces > 1) assert.equal(got.filter((x) => x === TOP).length, pieces, `${n} bytes in ${pieces} pieces of exactly the top bucket, the last too`);
    per.set(n, got.length);
    await assert.rejects(c.putNew(NAME, random(10)), (e) => e.status === 409, 'a name that is taken is refused at the list, as by any carrier');
  }
  note('pieces by length', JSON.stringify([...per]));
  // a piece missing is an object that cannot be read yet, not one that is wrong
  const s = shelf(), c = veil(await seg(s, hex), { overhead: SEALED_OVERHEAD }), data = random(2_200_000); await c.putNew(NAME, data);
  const pieceKeys = [...s.store.keys()].filter((k) => s.store.get(k).length === TOP);
  s.store.delete(pieceKeys[0]); assert.equal(await c.get(NAME), null, 'a piece is gone: null, asked for again');
});

test('removal takes the pieces with the object', async () => {
  const s = shelf(), c = veil(s), data = random(2_500_000); await c.putNew('big.seg', data); await c.putNew('small.seg', random(10));
  assert.ok(s.store.size > 2); await c.del('big.seg'); assert.deepEqual([...s.store.keys()].sort(), ['small.seg'].sort(), 'no piece of it was left behind');
});

test('what was put before the veil is returned as it was, a frame is checked whole, and a veil that does not pad still reads one that does', async () => {
  const s = shelf(), c = veil(s), old = new Uint8Array([0x50, 0x48, 0x52, 0x31, ...random(300)]);
  s.store.set('old.seg', old); assert.ok(same(await c.get('old.seg'), old), 'a segment from before: untouched');
  const lookalike = random(200); lookalike.set([0x46, 0x42, 0x56, 0x31, 0, 0, 0, 0, 9]); s.store.set('look.seg', lookalike); assert.ok(same(await c.get('look.seg'), lookalike), 'the marker alone is not a frame: its length and its zeros are checked');
  const padded = veil(shelf(), { pad: true }), plain = veil(padded.inner, { pad: false }), data = random(900);
  await padded.putNew('a.seg', data); await plain.putNew('b.seg', data);
  assert.deepEqual(padded.inner.store.get('a.seg').length, 1024); assert.equal(padded.inner.store.get('b.seg').length, 900, 'pad off writes as given');
  assert.ok(same(await plain.get('a.seg'), data) && same(await padded.get('b.seg'), data), 'and each reads what the other wrote');
});

test('the ladder is the ladder of the cover: a different one is followed, and what the veil costs in bytes is said', async () => {
  const s = shelf(), c = veil(s, { buckets: [64, 256] }); await c.putNew('x', random(30)); await c.putNew('y', random(200)); await c.putNew('z', random(400));
  assert.deepEqual(sizes(s).filter((x) => ![64, 256].includes(x)), [], 'a ladder of its own');
  // a sample of the sizes a log writes, small ones mostly: the bytes on the shelf with and without (EXPLORATORY: invented sizes, not a measure of any space)
  const sample = [120, 340, 560, 900, 1800, 4000, 9000, 15000, 30000, 60000, 130000, 250000], hex = N.newSpaceKey(), bare = shelf(), veiled = shelf();
  const b = await seg(bare, hex, { sealer: false }), v = veil(await seg(veiled, hex, { sealer: false }), { overhead: SEALED_OVERHEAD });
  let i = 0; for (const n of sample) { await b.putNew(segName(++i), random(n)); await v.putNew(segName(i), random(n)); }
  const sum = (s2) => sizes(s2).reduce((x, y) => x + y, 0); note(`EXPLORATORY: ${sample.length} objects of invented sizes: ${sum(bare)} bytes sealed, ${sum(veiled)} bytes sealed and padded (${(sum(veiled) / sum(bare)).toFixed(2)}x)`);
  assert.ok(sum(veiled) > sum(bare));
});

test('a route that refuses the top of the ladder gets pieces off it: said as a typed gap, and reading still works', async () => {
  const hex = N.newSpaceKey(), s = shelf({ maxObject: 600_000 }), c = veil(await seg(s, hex, { sealer: false }), { overhead: SEALED_OVERHEAD }), data = random(700_000);
  await c.putNew(NAME, data); assert.ok(same(await c.get(NAME), data), 'it still reads whole');
  const off = sizes(s).filter((x) => !onLadder(x)); note(`TYPED GAP: on a route that takes at most 600000 bytes an object of 700000 left ${off.length} of ${sizes(s).length} objects off the ladder: ${sizes(s).join(' ')}`);
  assert.ok(off.length > 0, 'typed gap (net.mjs PIECE_SIZES): the pieces a route that refuses a size is offered are not ladder sizes; when this changes, this line is what to change');
});

// ---- the salt of a route with no account -----------------------------------------------------------------------------------------------------------------
const KEY = 'a'.repeat(64);

test('two places never hold one sealed name for one segment: the same space on a relay and on a drive with no account differs, and the old way did not', async () => {
  const N_SEG = 40, names = Array.from({ length: N_SEG }, (_, i) => segName(i + 1)), data = names.map(() => random(300));
  const put = async (raw) => { const c = await seg(raw, KEY); for (let i = 0; i < N_SEG; i++) await c.putNew(names[i], data[i]); return raw; };
  const shared = (a, b) => [...a.store.keys()].filter((n) => b.store.has(n)).length;
  const relay = await put(at(shelf(), 'relay:https://relay.example')), drive = await put(at(shelf(), 'drive:folder-123'));
  assert.equal(shared(relay, drive), 0, `0 of ${N_SEG} sealed names are in both`);
  // the control: with no address (what every route had) the same two places hold every name in common: this is the finding the change answers (166 of 166 in the exploratory run of 2026-12-15)
  const before = [await put(shelf()), await put(shelf())]; assert.equal(shared(before[0], before[1]), N_SEG, `and before it, ${N_SEG} of ${N_SEG}: the measure can see it`);
  note(`EXPLORATORY: ${N_SEG} segments, two stand-in places: ${shared(relay, drive)} sealed names in common now, ${shared(before[0], before[1])} before`);
  const c = await seg(relay, KEY); assert.ok(same(await c.get(names[3]), data[3]));
});

test('members of one place still meet there, whichever way its address is written; a different place or a token on it changes nothing it should not', async () => {
  const raw = shelf(), a = await seg(at(raw, 'relay:https://r.example/'), KEY), data = random(200); await a.putNew(NAME, data);
  const b = await seg(at(raw, 'relay:https://r.example'), KEY); assert.deepEqual(await b.list(), [NAME], 'a closing slash is not another place'); assert.ok(same(await b.get(NAME), data));
  const t = await seg(at(raw, 'relay:https://r.example#a-token'), KEY); assert.deepEqual(await t.list(), [NAME], 'a token that rides after # is not part of what the place is called, and is not in the name');
  const other = await seg(at(raw, 'relay:https://elsewhere.example'), KEY); assert.deepEqual(await other.list(), [], 'the same bytes under another address are not this space\'s there: no name opens');
  assert.equal(N.routeSalt('mailbox:https://m.example#secret'), N.routeSalt('mailbox:https://m.example'), 'the token is not in the salt'); assert.equal(N.routeSalt(undefined), '', 'a route that does not know its address is salted with nothing, as it was');
});

test('a route that has an account is salted as before: its names are the same bytes they were, and nothing changed for them', async () => {
  const raw = shelf({ account: 'a@example.com' }), c = await seg(at(raw, 'outlook:tenant/app'), KEY); await c.putNew(NAME, random(100));
  assert.deepEqual([...raw.store.keys()], [await N.nameSealer(KEY).seal('seg', 'a@example.com', NAME)], 'sealed under the account and nothing else');
});

test('written under the old salt, read under the new: listed, read, refused when taken, removed in its own form, and what is written now sits beside it', async () => {
  const raw = shelf(), olds = Array.from({ length: 6 }, (_, i) => segName(i + 1)), data = olds.map(() => random(250));
  const before = await seg(raw, KEY);   // no address: the route as it was
  for (let i = 0; i < olds.length; i++) await before.putNew(olds[i], data[i]);
  const oldWire = [...raw.store.keys()]; assert.equal(oldWire.length, 6); assert.ok(oldWire.every((n) => n.startsWith('s1/')));
  const now = await seg(at(raw, 'relay:https://relay.example'), KEY);
  assert.deepEqual((await now.list()).sort(), [...olds].sort(), 'every old name is listed');
  for (let i = 0; i < olds.length; i++) assert.ok(same(await now.get(olds[i]), data[i]), `old ${i} reads`);
  await assert.rejects(now.putNew(olds[0], random(250)), (e) => e.status === 409, 'a name taken under the old salt is refused, not written a second time under the new'); assert.equal(raw.store.size, 6);
  const fresh = segName(50), fresher = random(250); await now.putNew(fresh, fresher);
  const added = [...raw.store.keys()].filter((k) => !oldWire.includes(k)); assert.equal(added.length, 1, 'one new object, under a name of its own'); assert.ok(oldWire.every((n) => raw.store.has(n)), 'the old were not touched');
  assert.equal(await N.nameSealer(KEY).open('seg', N.routeSalt('relay:https://relay.example') && 'route|relay:https://relay.example', added[0]), fresh, 'and it is sealed under the address of the place');
  assert.deepEqual((await now.list()).sort(), [...olds, fresh].sort()); assert.ok(same(await now.get(fresh), fresher));
  // a carrier that never listed asks for an old name and finds it
  const cold = await seg(at(raw, 'relay:https://relay.example'), KEY); assert.ok(same(await cold.get(olds[2]), data[2]), 'found by asking, without a listing first'); assert.ok((await cold.version(olds[2])) !== undefined, 'and its mark');
  assert.equal(await cold.get(segName(99)), null);
  // the same relay now seen by a second place: still no name in common with it
  const drive = shelf(), d = await seg(at(drive, 'drive:x'), KEY); for (let i = 0; i < olds.length; i++) await d.putNew(olds[i], data[i]);
  assert.deepEqual([...drive.store.keys()].filter((n) => raw.store.has(n)), [], 'and the new names share nothing with another place');
});

test('written under the old salt in pieces, a large one still reads under the new', async () => {
  const raw = shelf({ maxObject: 100_000 }), big = random(300_000), before = await seg(raw, KEY); await before.putNew(NAME, big);
  assert.ok([...raw.store.keys()].filter((n) => n.startsWith('blob/')).length >= 3, 'it was cut into pieces then');
  const now = await seg(at(raw, 'relay:https://relay.example'), KEY);
  assert.ok(same(await now.get(NAME), big), 'and reads whole now'); assert.deepEqual((await now.list()).filter((n) => n.endsWith('.seg')), [NAME]);
});

// ---- the mail shelf: what a message says about itself --------------------------------------------------------------------------------------------------
test('a message of the mail shelf has no product word in its subject or its sender, each differs from the next, and nothing reads either', async () => {
  const bytes = random(500), part = await sha(bytes), shard = { name: 'w1/000001-1-aaaa1111.seg', index: 0, count: 1, total: 500, whole: part, part, bytes };
  const head = (raw, h) => raw.split('\r\n').find((l) => l.startsWith(`${h}: `)), a = shardMessage(shard), b = shardMessage(shard), sent = shardMessage({ ...shard, to: 'someone@example.com' });
  for (const m of [a, b, sent]) for (const h of ['From', 'Subject', 'Message-ID']) assert.ok(head(m, h) && !head(m, h).toLowerCase().includes('foldbase'), `${h} names no product: ${head(m, h)}`);
  assert.ok(!head(a, 'To').toLowerCase().includes('foldbase'), 'and nor does the To of a message filed by its own owner'); assert.equal(head(sent, 'To'), 'To: someone@example.com');
  assert.notEqual(head(a, 'Subject'), head(b, 'Subject')); assert.notEqual(head(a, 'From'), head(b, 'From'));   // nothing the same in every message to search a mailbox for
  assert.ok(!subjectOf().toLowerCase().includes('foldbase') && !senderOf().toLowerCase().includes('foldbase') && !subjectOf().includes('DELETE') && !/piece/.test(subjectOf()), 'nor the words that said what the message is');   // regex-ok: a word in a test
  const other = a.split('\r\n').map((l) => (l.startsWith('Subject: ') ? 'Subject: anything at all' : l.startsWith('From: ') ? 'From: nobody@nowhere.example' : l)).join('\r\n');
  const read = await readShard(other); assert.ok(read && same(read.bytes, bytes) && read.name === shard.name, 'a read does not look at the subject or the sender');
});

// ---- the real engine ---------------------------------------------------------------------------------------------------------------------------------------
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
after(() => { for (const sp of opened) sp.close(); });
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };
const R1 = 'outlook:place-one.example/11111111-2222-3333-4444-555555555555', R2 = 'outlook:place-two.example/22222222-2222-3333-4444-555555555555';
const bodies = (sp) => sp.view().filter((e) => e.body && typeof e.body.name === 'string' && e.body.name.startsWith('ENTRY ')).map((e) => e.body.name.slice(0, 14) + ':' + e.body.name.length).sort();
const write = async (sp, tag, many = 4) => {   // entries of several sizes, so that segments of several sizes are written, one big enough to be alone in one
  for (let i = 0; i < many; i++) { sp.append('ws+', { id: `${tag}-${i}`, name: `ENTRY ${tag}-${i} ${'x'.repeat(i * 3000)}` }); await sp.settle(); await sp.syncOnce(); }
  sp.append('ws+', { id: `${tag}-big`, name: `ENTRY ${tag}-big ${'y'.repeat(300_000)}` }); await sp.settle(); await sp.syncOnce();
};

test('on the real engine, two stand-in places with no account: no sealed name in common, every object on the ladder, and a device joining from either one reads it all', async () => {
  const one = shelf(), two = shelf(), adapters = { outlook: (uri) => (uri === R1 ? one : two) };
  const F = await open({ adapters, veil: true }); await F.addRoute(R1); await F.addRoute(R2);
  await write(F, 'a'); await rounds(F);
  const k1 = [...one.store.keys()], k2 = [...two.store.keys()];
  assert.ok(k1.length >= 4 && k2.length >= 4, `${k1.length} and ${k2.length} objects`);
  const common = k1.filter((n) => two.store.has(n)); assert.deepEqual(common, [], `0 of ${k1.length} and ${k2.length} names are in both`);
  assert.ok([...k1, ...k2].every((n) => n.startsWith('s1/') || n.startsWith('b1/') || n.startsWith('blob/')), `no readable name: ${[...k1, ...k2].find((n) => !/^(s1|b1|blob)\//.test(n))}`);   // regex-ok: object name format
  const all = [...sizes(one), ...sizes(two)], off = all.filter((x) => !onLadder(x));
  assert.deepEqual(off, [], `every one of ${all.length} objects is on the ladder: ${[...new Set(all)].sort((a, b) => a - b).join(' ')}`);
  note(`EXPLORATORY: ${k1.length}+${k2.length} objects on two stand-in places, ${common.length} sealed names in common, ${off.length} of ${all.length} sizes off the ladder; sizes ${JSON.stringify(Object.fromEntries([...new Set(all)].map((s) => [s, all.filter((x) => x === s).length])))}`);
  for (const [R, place] of [[R1, one], [R2, two]]) {   // a new device joins from one place alone and reads everything by its sealed, padded objects
    const link = await F.share({ routes: [R] }), G = await open({ join: link, adapters, veil: true }); await rounds(G);
    assert.deepEqual(bodies(G), bodies(F), `a device joining from ${R.split(':')[0]} reads the same space`); void place;
  }
});

test('the veil changes what is on a shelf and nothing that is meant by it: the same space folds to the same state with it on, off, and one device on and the other off', async () => {
  const run = async (writeOn, readOn) => {
    const s = shelf(), adapters = { outlook: () => s }, F = await open({ adapters, veil: writeOn }); await F.addRoute(R1);
    await write(F, 'z', 3); await rounds(F);
    const G = await open({ join: await F.share({ routes: [R1] }), adapters, veil: readOn }); await rounds(G); G.append('ws+', { id: 'g1', name: 'ENTRY from-G' }); await G.settle(); await rounds(F, G);
    return { F: bodies(F), G: bodies(G), sizes: sizes(s) };
  };
  const off = await run(false, false), on = await run(true, true), mixedA = await run(true, false), mixedB = await run(false, true);
  for (const r of [off, on, mixedA, mixedB]) { assert.deepEqual(r.F, r.G, 'both devices end with the same'); assert.ok(r.F.includes('ENTRY from-G:12'), 'and it has what the second wrote'); }
  assert.deepEqual(on.F, off.F, 'on and off fold to the same entries'); assert.deepEqual(mixedA.F, off.F); assert.deepEqual(mixedB.F, off.F);
  assert.ok(off.sizes.some((x) => !onLadder(x)), 'off, the sizes are the lengths of what was written'); assert.deepEqual(on.sizes.filter((x) => !onLadder(x)), [], 'on, they are not');
  assert.deepEqual(mixedA.sizes.filter((x) => !onLadder(x)).length > 0, true, 'the one that did not pad wrote objects off the ladder: a device that is off is the gap, and it is said');
});

test('on the real engine, a space written before the salt changed is read, written to beside, and no name written twice', async () => {
  // the space is written as it was: segments sealed with an empty salt on a place with no account (a carrier with no address is exactly that)
  const recent = shelf(), adapters = { outlook: () => recent }, A = await open({ adapters }); await A.addRoute(R1); await write(A, 'old', 3); await rounds(A);
  const link = await A.share({ routes: [R1] }), key = parseJoin(link).key, newForm = await seg(at(recent, R1), key);   // the engine tags a route with its address: for this one, the whole route
  const legacy = shelf(), pre = await seg(legacy, key);   // no address: what every route had
  const names = (await newForm.list()).filter((n) => n.endsWith('.seg')); assert.ok(names.length >= 3, `${names.length} segments to move`);
  for (const n of names) await pre.putNew(n, await newForm.get(n));
  const wasWire = [...legacy.store.keys()]; assert.equal(wasWire.length, names.length);
  // a device that has only the old shelf joins, reads what was written, writes, and the first reads it back
  const adapters2 = { outlook: () => legacy }, J = await open({ join: link, adapters: adapters2 }); await rounds(J);
  assert.deepEqual(bodies(J), bodies(A), 'everything written before is read, under the new salt');
  J.append('ws+', { id: 'j-new', name: 'ENTRY from-J' }); await J.settle(); await rounds(J);
  assert.ok(wasWire.every((n) => legacy.store.has(n)), 'the old names are all still there, untouched'); assert.ok(legacy.store.size > wasWire.length, 'and the new one is beside them');
  assert.equal(new Set([...legacy.store.keys()]).size, legacy.store.size);
  const A2 = await open({ join: link, adapters: adapters2 }); await rounds(A2); assert.ok(bodies(A2).some((x) => x.includes('from-J')), 'another device reads both the old and the new');
  note(`EXPLORATORY: ${wasWire.length} segments sealed under the empty salt, read under the route address by a new device; ${legacy.store.size - wasWire.length} written since`);
});
