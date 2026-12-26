// The Witness, second step (build plan M3): each writer lane, at the end of a pass that wrote, publishes its newest HEAD, signed as itself, in a piece of a lane of its own (`<writer>.head`),
// so that a FRESH device, which never read the newest data piece, can say "writer W's piece N is gone" when no place it can reach holds it.
//
// WHY A LANE OF ITS OWN (the lag this design had to get out of). A head that rode in the writer's next data piece would name piece N from inside piece N+1, so the newest piece is always the one
// nothing names yet. A head published beside the data, in another object, is what a fresh device can still see when the data object is gone. So a pass that raised the writer's newest number puts
// one more small piece at each place that keeps: the head and its signature. Everything else is the machinery that was already there (names, sealing, copying between places, the gate).
//
// WHAT THIS DOES NOT DO, pinned below (every one is a limit of the evidence, none is tuned):
//   - DETECTION, NOT A GUARANTEE. Whoever holds the space key can delete the head piece together with the data piece, and then there is nothing to tell (test 11 pins it). A place can show an old listing.
//   - A head holds the writer's newest NUMBER, not the entries inside the piece: a re-sent piece (another number) clears the claim, as for what a device read (witness.test.mjs 3).
//   - A device that cannot ask every place says nothing (test 8); a new key starts new heads (test 13).
//   - It costs one more small piece at each place for every pass that put a new data piece, and two more entries (the head and its signature) in every copy of the log, for good. What does not grow is what a
//     write costs (write-cost.test.mjs) and what the newest head of a writer costs to find: it is read backward and stops at the first one it meets for each writer (test 1).
// The log is counted as it is on the device (core.awake: every entry, read from the bytes): heads a later head has passed leave memory (app/forget.mjs), never the log.
// Real engines against a real relay; a piece is lost by taking the object out of the relay's own store (what somebody with the relay's disk, or a mailbox's owner, can do). No real provider was tried here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as Car from '../vendor/pharos/carrier.mjs';
import * as Q from '../vendor/pharos/intake.mjs';
import * as N from '../net.mjs';
import * as W from '../witness.mjs';
import { HYPHAE_KINDS, kindTable } from '../hyphae/kinds.mjs';
import { APP_KINDS } from '../kinds.mjs';
import { latestRuleOf } from '../hyphae/latest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, stores = mk()) => { const sp = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) { try { sp.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const rounds = async (n, ...sps) => { for (let i = 0; i < n; i++) for (const sp of sps) await sp.syncOnce(); };
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyId = (k) => hex(core.sha256(new TextEncoder().encode(`eodb-keyid/1|${k}`))).slice(0, 32);   // engine.mjs keyId: the epoch a head is written under
const gone = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
/** a relay route for one device that can be made unreachable, place by place */
function wire() {
  const rule = { down: new Set() };
  return { rule, adapters: { relay: (uri, spaceKey) => {
    const base = uri.slice('relay:'.length), c = N.httpCarrier(base, { spaceKey }), go = (f) => async (...a) => { if (rule.down.has(base)) throw gone(); return f(...a); };
    return { list: go(() => c.list()), get: go((n) => c.get(n)), putNew: go((n, b) => c.putNew(n, b)) };
  } } };
}
// ---- what is on a relay, by the names the pieces have (the relay holds them sealed: they are opened here with the space's key, as a member would) -----------------------------------------------
const objects = (r) => [...new Set([...r.boxes.values()].flatMap((m) => [...m.keys()]))];
/** every piece on the relay by its own name: `<writer>/<n>-<count>-<hash>.seg` for data, `<writer>.head/...` for heads */
const pieces = async (r, key) => { const sealer = N.nameSealer(key), out = []; for (const n of objects(r)) { if (!n.startsWith('s1/')) continue; const o = await sealer.open('seg', N.routeSalt(r.url), n); if (o) out.push(o); } return out; };
const dataOf = (all, w) => all.filter((n) => n.startsWith(`${w}/`)), headsOf = (all, w) => all.filter((n) => n.startsWith(`${w}.head/`));
const drop = async (r, key, ...clear) => { const sealer = N.nameSealer(key); let n = 0; for (const c of clear) { const raw = await sealer.seal('seg', N.routeSalt(r.url), c); for (const m of r.boxes.values()) if (m.delete(raw)) n++; } return n; };
const carrierFor = async (r, key) => { const sealer = N.nameSealer(key); return N.segmentCarrier(N.sealedBlobNames(Object.assign(N.httpCarrier(r.url, { spaceKey: key }), { routeUri: r.url }), sealer), await N.importKey(key), keyId(key), sealer); };
const newest = (names) => Math.max(0, ...names.map((n) => Car.parseName(n).seq));
/** a founder over one relay, a second device that has joined, and the key everything is sealed under */
async function world(extra = {}) {
  const r = await relay(), A = await open(extra), link = await A.share({ routes: [`relay:${r.url}`] }), key = parseJoin(link).key, Bee = await open({ join: link });
  await rounds(3, A, Bee);
  return { r, A, Bee, link, key, epoch: keyId(key) };
}
/** the founder writes one change and sends it; returns the data piece and the head piece that pass added (by name) */
async function writeOne(w, id) {
  const before = new Set(await pieces(w.r, w.key)); w.A.append('ws+', { id, name: id }); await w.A.settle(); await w.A.syncOnce();
  const added = (await pieces(w.r, w.key)).filter((n) => !before.has(n));
  return { data: dataOf(added, w.A.writer), head: headsOf(added, w.A.writer), added };
}
const fresh = async (w) => { const f = await open({ join: w.link }); await rounds(3, f); return f; };

// ================================================================================================
test('1. the rule on entries alone: the newest head of each writer is the greatest number it has said, wherever the log places it, and only a head a writer made for itself in this epoch counts', () => {
  const E = 'epoch-1', head = (by, seq, over = {}) => ({ id: `h-${by}-${seq}`, kind: 'ack', by, body: { writer: by, seq, epoch: E, ...(over.body || {}) }, ...over.entry });
  const log = [head('dev.t1', 1), { id: 'x', kind: 'ws', by: 'dev.t1', body: {} }, head('dev.t1', 4), head('other.t2', 2), head('dev.t1', 3)];   // the order here puts the biggest in the middle, and not last
  const got = W.headsOf(log, { epoch: E, self: 'me.t0' });
  assert.deepEqual([...got].sort(), [['dev.t1', 4], ['other.t2', 2]], 'positive control first: heads are read, one for each writer, and the greatest number wins, wherever the log put it');
  for (const order of [log.slice().reverse(), [log[3], log[4], log[0], log[2], log[1]], [log[2], log[4], log[3], log[1], log[0]]]) assert.deepEqual([...W.headsOf(order, { epoch: E, self: 'me.t0' })].sort(), [['dev.t1', 4], ['other.t2', 2]], 'in any order: the log places a head whose frontier names a lost piece before the older ones (test 4), so the order cannot be what decides');
  const none = (entries, why) => assert.equal(W.headsOf(entries, { epoch: E, self: 'me.t0' }).size, 0, why);
  none([head('dev.t1', 5, { body: { epoch: 'epoch-0' } })], 'a head written under another key says nothing about this one');
  none([head('dev.t1', 5, { body: { writer: 'other.t2' } })], 'a head by one writer that speaks for another is no head');
  none([head('me.t0', 5)], 'a device\'s own lane is its own to mend, not to judge');
  for (const bad of [0, -1, 1.5, '3', null, 1e7, NaN]) none([head('dev.t1', bad)], `a number that is no piece number (${String(bad)})`);
  none([{ id: 'k', kind: 'ws', by: 'dev.t1', body: { writer: 'dev.t1', seq: 3, epoch: E } }], 'only the head kind is read');
  none([head('dev.t1', 5, { entry: { body: null } })], 'a head with no body'); none([head('dev.t1', 5, { entry: { body: 'junk' } })], 'a head with a body that is not an object');
  assert.deepEqual([...W.headsOf([head('__proto__', 2)], { epoch: E, self: 'me.t0' })], [['__proto__', 2]], 'a writer\'s name is data from outside: it may be `__proto__` and is held as any other');
  assert.deepEqual(W.headsOf([], { epoch: E, self: 'x' }).size, 0);
});

test('2. what counts as latest is DECLARED by the kind (schema first), at an address that is the writer lane, in Hyphae\'s own table', () => {
  const d = HYPHAE_KINDS.find((k) => k.op === W.HEAD_OP);
  assert.ok(d, 'the head is one of Hyphae\'s own kinds (hyphae/kinds.mjs), so the engine names none of it');
  assert.deepEqual(latestRuleOf(d), { rule: 'at', how: 'declared' }, 'declared on the descriptor, not guessed from its address: newest by the writer\'s own number (not `descent`, which the log\'s order cannot give when a piece is gone: test 4)');
  assert.equal(d.addr({ writer: 'dev.t1' }), 'ack:dev.t1', 'the address is the writer lane: every head of one writer is at one address, and two writers do not share one');
  assert.notEqual(d.addr({ writer: 'dev.t1' }), d.addr({ writer: 'dev.t2' }));
  const t = kindTable(HYPHAE_KINDS, APP_KINDS); assert.deepEqual(t.ops[W.HEAD_OP], ['ack', 'EVA·Pattern'], 'the kind and the cell pharos-prepublic gives its own ack (lib/status.mjs): the Witness\'s');
  assert.equal(HYPHAE_KINDS.filter((k) => k.kind === d.kind).length, 1, 'one op writes it');
});

test('3. a pass that put a new piece also puts the head, in the lane `<writer>.head`, and names the number it put; the log gains the head and its signature, and a pass after that adds nothing', async () => {
  const w = await world(), o0 = (await pieces(w.r, w.key)), logBefore = core.awake(w.A._handle).filter((e) => e.by === w.A.writer).length;
  const one = await writeOne(w, 'p1');
  assert.equal(one.data.length, 1, 'one data piece'); assert.equal(one.head.length, 1, 'and one head piece, in the lane beside it');
  const n = newest(dataOf(await pieces(w.r, w.key), w.A.writer));
  const heads = core.awake(w.A._handle).filter((e) => e.kind === 'ack' && e.by === w.A.writer); assert.ok(heads.length >= 1);
  const last = heads.at(-1); assert.deepEqual(last.body, { writer: w.A.writer, seq: n, epoch: w.epoch }, 'the head names the writer, the number of its newest piece and the key it was put under');
  assert.ok(core.awake(w.A._handle).some((e) => e.kind === 'signature' && e.body.ids.includes(last.id)), 'and it is signed as the writer is');
  const got = await (await carrierFor(w.r, w.key)).get(one.head[0]); const ids = Car.segmentEntries(one.head[0], got).ents.map((e) => e.kind).sort();
  assert.deepEqual(ids, ['ack', 'signature'], 'the head piece holds the head and the signature that covers it, so it counts on its own when it arrives');
  const objs = (await pieces(w.r, w.key)).length; await rounds(3, w.A, w.Bee);
  assert.equal((await pieces(w.r, w.key)).length, objs, 'nothing is written again while nothing is new: the head does not make passes of its own');
  assert.ok(core.awake(w.A._handle).filter((e) => e.by === w.A.writer).length >= logBefore + 4, 'the change and its signature, the head and its signature'); assert.ok(o0.length < objs);
});

test('4. THE GAP: the newest data piece is deleted from the only place and a FRESH device, which never read it, says that writer\'s piece is gone', async () => {
  const w = await world(); await writeOne(w, 'f1'); const two = await writeOne(w, 'f2');
  const before = await fresh(w);   // a device that joins while everything is there: the control
  assert.ok(names(before).includes('f2'), 'control: while the newest piece is held, a new device reads it'); assert.deepEqual(before.witness().lost, [], 'and says nothing is lost');
  assert.equal(before.witness().heads[w.A.writer], newest(dataOf(await pieces(w.r, w.key), w.A.writer)), 'control: it read the head, and the head names the newest piece');
  const n = newest(two.data), removed = await drop(w.r, w.key, ...two.data); assert.ok(removed >= 1, 'the data piece is really gone from the relay'); assert.equal(headsOf(await pieces(w.r, w.key), w.A.writer).length >= 1, true, 'and its head is still there');
  const f = await fresh(w);
  assert.ok(names(f).includes('f1') && !names(f).includes('f2'), 'the fresh device sees a history one change shorter');
  const s = f.witness(); assert.equal(s.judged, true, `it asked every place and was answered (${s.why})`);
  assert.deepEqual(s.lost.map((x) => [x.writer, x.seq, x.from]), [[w.A.writer, n, 'head']], 'and says: that writer\'s newest piece is gone, and that it knows because of a head, not because it read the piece');
  assert.ok(s.lost[0].listed < n, 'the places list that writer only up to an earlier piece');
  assert.ok(f.networkSummary().missing > 0, 'and the old counter (an entry cites one that is not here) now sees it too: the head was written after the entries it names, so its frontier cites them. It could not see this before there was a head');
  await rounds(2, f); assert.equal(f.witness().lost.length, 1, 'and it goes on being said while it is true');
});

test('5. no false loss: a writer that truly has nothing newer is not reported, though its head is read; and a device is not told off for its own lane', async () => {
  const w = await world(); await writeOne(w, 'q1'); await writeOne(w, 'q2');
  const f = await fresh(w), n = newest(dataOf(await pieces(w.r, w.key), w.A.writer));
  assert.equal(f.witness().heads[w.A.writer], n, 'positive control: the head is read, and it says what the newest piece is');
  assert.equal(f.witness().judged, true); assert.deepEqual(f.witness().lost, [], 'the newest piece is listed, so nothing is gone');
  await rounds(3, f, w.A, w.Bee); assert.deepEqual(f.witness().lost, [], 'nor after more passes in which nothing changed');
  assert.equal(w.A.witness().heads[w.A.writer], undefined, 'the writer does not read its own head back as a claim about itself');
  await drop(w.r, w.key, ...dataOf(await pieces(w.r, w.key), w.A.writer).filter((p) => Car.parseName(p).seq === n));   // its own newest piece goes; it has not had a pass
  assert.deepEqual(w.A.witness().lost, [], 'a writer is the one that mends its own lane, so it does not report itself as lost');
  await w.A.syncOnce(); const back = dataOf(await pieces(w.r, w.key), w.A.writer); assert.ok(newest(back) > n, 'and its next pass sends what the place lost, under a new number');
  const g = await fresh(w); assert.deepEqual(g.witness().lost, [], 'a device that comes after the mending finds the later piece listed and says nothing'); assert.equal(g.witness().heads[w.A.writer], n, 'and the head it read is the same: sending again what was sent holds no news, and no head is made for it');
});

// ---- a head is evidence only if it counts ---------------------------------------------------------------------------------------------------------------------------------------------------
/** a device the engine has never heard of, speaking in `by`'s lane name with a key of its own: what it writes is put where the engine puts a head, in the engine's own format */
function forger(w, by) {
  const key = I.generateKey(), h = core.open(w.A._handle.name, { writer: by, store: core.memoryStore(), frame: false }); core.appendTo(h, 'seed.phr', core.entries(w.A._handle));
  return {
    key, h,
    /** a head naming `seq` for `by`, signed by `signer` (default: its own key, which no grant covers), put in the head lane of `by` at number `at` */
    async put(seq, { signer = key, at = 90, epoch = w.epoch, body = null } = {}) {
      const e = core.weave(h, { cell: 'EVA·Pattern', kind: 'ack', addr: `ack:${by}`, body: body || { writer: by, seq, epoch } }), sg = I.signIds(h, signer, [e.id]).entry, bytes = core.recordBytes([e, sg]);
      await (await carrierFor(w.r, w.key)).putNew(`${by}.head/${String(at).padStart(6, '0')}-2-${Car.hash8(bytes)}.seg`, bytes); return e;
    },
  };
}
const deviceKey = async (s) => I.keyFromSeed(hex(await s._store.getSecret('device-seed')));

test('6. a head forged by someone who holds the space key but no grant is refused: the same head signed by the writer\'s own key is believed, so the signature is what stops it', async () => {
  const w = await world(); await writeOne(w, 'g1'); const real = newest(dataOf(await pieces(w.r, w.key), w.A.writer));
  const f1 = forger(w, w.A.writer), forged = await f1.put(real + 50);   // it names a piece that never existed, as A, signed by a key nobody granted
  const f = await fresh(w);
  assert.equal(f.witness().heads[w.A.writer], real, 'the head the writer made is the one that stands');
  assert.deepEqual(f.witness().lost, [], 'and the forged number claims nothing');
  // the gate refuses a signature by a key with no grant (engine.mjs admission), so the head it signed is held as unsigned: either way it is held for want of a grant
  const q = Q.quarantined(f._handle), held = q.filter((x) => x.kind === 'ack'), noGrant = q.some((x) => x.kind === 'signature' && /holds no grant/.test(x.why));
  assert.ok(held.some((x) => x.id === forged.id) && held.every((x) => /not authorized/.test(x.why) || (x.why === 'unsigned' && noGrant)), `control: the forged head did reach this device, and was held back for want of a grant (so "nothing lost" is the answer to it and not a send that never happened): ${JSON.stringify(held)}`);
  // the control: the same object, signed with the writer's own device key, is the head the writer might have made: it counts, and the loss it claims is reported
  const f2 = forger(w, w.A.writer); await f2.put(real + 60, { signer: await deviceKey(w.A), at: 91 });
  const g = await fresh(w);
  assert.equal(g.witness().heads[w.A.writer], real + 60, 'control: signed by the writer\'s key it counts'); assert.deepEqual(g.witness().lost.map((x) => x.seq), [real + 60]);
});

test('7. a member cannot speak for another member\'s lane: its head for someone else\'s writer is a real, counted entry, and is not read as that writer\'s', async () => {
  const w = await world(); await writeOne(w, 'm1'); const real = newest(dataOf(await pieces(w.r, w.key), w.A.writer));
  w.Bee.append('ws+', { id: 'b1', name: 'b1' }); await w.Bee.settle(); await w.Bee.syncOnce();
  w.Bee.append(W.HEAD_OP, { writer: w.A.writer, seq: real + 40, epoch: w.epoch }); await w.Bee.settle(); await rounds(2, w.Bee, w.A);   // a real member, a validly signed entry, naming A
  const f = await fresh(w);
  assert.ok(core.entries(f._handle).some((e) => e.kind === 'ack' && e.by === w.Bee.writer && e.body.writer === w.A.writer), 'control: the entry is in the log of a new device, counted: the gate has nothing against a member writing in its own lane');
  assert.equal(f.witness().heads[w.A.writer], real, 'but A\'s head is still A\'s own'); assert.deepEqual(f.witness().lost, []);
  assert.ok(f.witness().heads[w.Bee.writer] >= 1, 'control: the member\'s own head, written by its own pass, is read');
});

test('8. a place that did not answer is not a place that lost it: with the head read and the data not listed, a pass that could not ask everywhere claims nothing, and says so', async () => {
  const w = await world(), v = wire(); await writeOne(w, 'o1'); const two = await writeOne(w, 'o2');
  const f = await open({ join: w.link, adapters: v.adapters }); await rounds(3, f);
  assert.deepEqual(f.witness().lost, [], 'control: while it is all there it says nothing'); assert.ok(f.witness().heads[w.A.writer] >= 1);
  await drop(w.r, w.key, ...two.data); v.rule.down.add(w.r.url); await f.syncOnce();
  let s = f.witness(); assert.equal(s.judged, false); assert.deepEqual(s.lost, [], 'offline is not a loss'); assert.match(s.why, /did not answer/);
  v.rule.down.delete(w.r.url); await f.networkBack(); s = f.witness(); assert.equal(s.judged, true); assert.deepEqual(s.lost.map((x) => x.seq), [newest(two.data)], 'the place answers, and the piece really is gone: now it can say so');
});

test('9. with a second place that still holds the piece there is no loss to report, though the first place lost it', async () => {
  const r1 = await relay(), r2 = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }), key = parseJoin(link).key, Bee = await open({ join: link });
  await rounds(3, A, Bee); A.append('ws+', { id: 'two1', name: 'two1' }); await A.settle(); await A.syncOnce();
  const all1 = await pieces(r1, key), all2 = await pieces(r2, key); assert.deepEqual(dataOf(all1, A.writer).length, dataOf(all2, A.writer).length, 'control: the piece is in both places');
  await drop(r1, key, ...dataOf(all1, A.writer));
  const f = await open({ join: link }); await rounds(3, f);
  assert.ok(f.witness().heads[A.writer] >= 1, 'control: the head is read'); assert.equal(f.witness().judged, true); assert.deepEqual(f.witness().lost, [], 'the other place holds it');
  assert.ok(names(f).includes('two1'));
});

test('10. a piece its writer sends again under a new number is not a loss: the writer mends it, and the head that stood still stands (the mending holds no news)', async () => {
  const w = await world(); await writeOne(w, 'r1'); const two = await writeOne(w, 'r2'); const n = newest(two.data);
  await drop(w.r, w.key, ...two.data); const f = await fresh(w); assert.equal(f.witness().lost.length, 1, 'control: gone, and said');
  await w.A.syncOnce();   // the writer finds the place does not list what it sent, and sends it again
  await f.syncOnce(); const s = f.witness(); assert.deepEqual(s.lost, [], 'a later piece of the writer is listed: nothing is gone from its end'); assert.equal(s.heads[w.A.writer], n, 'the head still says the number it said: the piece sent again holds what the lost one did, so there is no new head');
  assert.ok(names(f).includes('r2'), 'and the change itself came back');
});

test('11. PINNED LIMIT: the head piece deleted alone loses nothing and says nothing; the head piece AND the data piece deleted together cannot be told by a device that read neither', async () => {
  const w = await world(); await writeOne(w, 's1'); const two = await writeOne(w, 's2'); await w.Bee.syncOnce();
  assert.ok(Object.keys(w.Bee.witness().read).includes(w.A.writer) && !Object.keys(w.Bee.witness().read).some((k) => k.endsWith('.head')), 'control: a device that read both has marks for the data lane, and none for a head lane (its loss is not a loss of data)');
  await drop(w.r, w.key, ...two.head); await w.Bee.syncOnce();
  assert.deepEqual(w.Bee.witness().lost, [], 'a device that READ the head piece, and finds it gone, says nothing: it is the evidence that went, not data');
  const a = await fresh(w); assert.ok(names(a).includes('s2'), 'the data is all there'); assert.deepEqual(a.witness().lost, [], 'a lost head is a lost witness, not lost data');
  const d = await drop(w.r, w.key, ...two.data); assert.ok(d >= 1);
  const b = await fresh(w); assert.ok(names(b).includes('s1') && !names(b).includes('s2'), 'control: the history really is one change shorter for it');
  assert.deepEqual(b.witness().lost, [], 'and with the head gone as well it has nothing to go by: this is the limit, said plainly: whoever deletes both leaves no trace for a device that never read either');
  assert.ok(b.witness().heads[w.A.writer] < newest(two.data), 'the newest head it can see is an earlier one');
});

test('12. the cost, said in numbers: one data piece and one head piece for each pass that wrote; two more entries in the log for each; and the newest head of a writer is one, however many there have been', async () => {
  const w = await world(), p0 = await pieces(w.r, w.key), e0 = core.awake(w.A._handle).length, passes = 12;
  for (let i = 0; i < passes; i++) await writeOne(w, `c${i}`);
  const p1 = await pieces(w.r, w.key), mine = (all) => all.filter((n) => n.startsWith(`${w.A.writer}`));
  assert.equal(mine(p1).length - mine(p0).length, 2 * passes, 'two pieces for each pass that wrote');
  assert.equal(headsOf(p1, w.A.writer).length - headsOf(p0, w.A.writer).length, passes, 'one of them a head');
  const log = core.awake(w.A._handle), heads = log.filter((e) => e.kind === 'ack' && e.by === w.A.writer);
  assert.ok(heads.length >= passes, 'the log keeps every head, as it keeps everything: it grows by the head and its signature for each pass');
  assert.equal(log.length - e0, passes * 4, 'four entries a pass in all: the change and its signature, the head and its signature (the head is the half of that which is new)');
  const f = await fresh(w); assert.equal(Object.keys(f.witness().heads).filter((k) => k === w.A.writer).length, 1, 'but what a reader keeps is one newest head for the writer');
  assert.equal(f.witness().heads[w.A.writer], newest(dataOf(p1, w.A.writer)));
  const got = W.headsOf(core.entries(f._handle), { epoch: w.epoch, self: f.writer }); assert.equal(got.get(w.A.writer), newest(dataOf(p1, w.A.writer)), 'the newest of many is the one found');
});

test('13. a new key starts new heads: heads written under the old key claim nothing about the new box', async () => {
  const r = await relay(), F = await open(), link = await F.share({ routes: [`relay:${r.url}`] }), K = await open({ join: link }), L = await open({ join: link });
  const sync = async (...all) => { for (const s of all) { await s.settle(); await s.syncOnce(); } };
  await sync(F, K, L, F, K, L); L.append('ws+', { id: 'fromL', name: 'from L' }); await sync(L, K, F);
  assert.ok(K.witness().heads[L.writer] >= 1, 'control: K reads L\'s head under the old key');
  assert.deepEqual(await F.removeDevices([L.devicePub]), { removed: 1, kept: 1, relocked: [], relockSkipped: 0 }); await sync(F, K, K, F); await sync(K, F);
  for (const [who, s] of [['the one that stayed', K], ['the founder', F]]) { const x = s.witness(); assert.equal(x.judged, true, who); assert.deepEqual(x.lost, [], `${who}: a head from before the key changed says nothing of the new box`); }
  assert.equal(K.witness().heads[L.writer], undefined, 'and it is not carried into the new key\'s record');
  const g = await open({ join: await F.share({ routes: [`relay:${r.url}`] }) }); await rounds(3, g); assert.deepEqual(g.witness().lost, [], 'a device that joins after the change says nothing either');
});

test('14. a place that lost everything is given the history again, and no head says so, since it holds nothing new; the passes after that say nothing either (no loop)', async () => {
  const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), key = parseJoin(link).key;
  A.append('ws+', { id: 'u1', name: 'u1' }); await A.settle(); await A.syncOnce();
  const logHeads = () => core.awake(A._handle).filter((e) => e.kind === 'ack' && e.by === A.writer).length, h1 = logHeads();
  assert.ok(h1 >= 1 && headsOf(await pieces(r, key), A.writer).length >= 1, 'control: the first pass made one');
  A.append('ws+', { id: 'u2', name: 'u2' }); await A.settle(); await A.syncOnce(); assert.equal(logHeads(), h1 + 1, 'control: a change that IS news makes one');
  const before = logHeads(); for (const m of r.boxes.values()) m.clear();   // the place lost everything it held
  assert.equal((await pieces(r, key)).length, 0, 'control: it holds nothing');
  await A.syncOnce();
  assert.ok(dataOf(await pieces(r, key), A.writer).length > 0, 'control: the writer sent the whole history again, in a piece');
  assert.equal(logHeads(), before, 'and no head was made for it: it holds what was already announced'); const objs = (await pieces(r, key)).length;
  await rounds(4, A); assert.equal(logHeads(), before, 'and the passes after that say nothing more'); assert.equal((await pieces(r, key)).length, objs, 'and put nothing anywhere');
});

// ---- the unit that writes it never breaks a pass ---------------------------------------------------------------------------------------------------------------------------------------------
/** the engine's side of the head, in miniature: a log that a head is woven into and signed in, and places that take what is put */
function fake(over = {}) {
  const log = [], put = [], n = { e: 0 };
  const full = (x) => { const e = { v: 1, cell: 'EVA·Pattern', addr: 'a', of: [], basis: {}, seen: [], at: 'x', by: 'dev.t1', ...x }; delete e.id; e.id = core.entryId(e); return e; };   // whole entries, with the id they must have: a piece of them opens
  const args = {
    writer: 'dev.t1', entries: () => log.slice(),
    weave: (op, body) => { const e = full({ kind: 'ack', addr: 'ack:dev.t1', body, at: `t${++n.e}` }); log.push(e); return e; },
    sign: () => { for (const e of log.filter((x) => x.kind === 'ack')) if (!log.some((s) => s.kind === 'signature' && s.body.ids.includes(e.id))) log.push(full({ kind: 'signature', addr: `sig:${e.id}`, body: { key: 'k', ids: [e.id], sig: 'x' } })); return 1; },
    ...over,
  };
  const place = (uri, { refusesHeads = false } = {}) => ({ uri, carrier: { list: async () => [], putNew: async (name, bytes) => { if (refusesHeads && name.includes('.head/')) throw new Error('refused'); put.push([uri, name, bytes.length]); } } });
  /** a piece that holds a change, as a delivery puts one */
  const change = (id = 'c1') => core.recordBytes([full({ cell: 'INS·Figure', kind: 'ws', addr: `ws:${id}`, body: { id, name: id } })]);
  /** the delivery writes a data piece to each place (as the engine's does, through the tap), then the head */
  const pass = async (wit, places, seq, epoch = 'e') => { const b = change(`c${seq}`); for (const p of places) await wit.tap(p, epoch).carrier.putNew(`dev.t1/${String(seq).padStart(6, '0')}-1-${Car.hash8(b)}.seg`, b); put.length = 0; return wit.head({ epoch }); };
  return { log, put, args, place, pass, change, full, open: () => W.openWitness({ get: async () => null, put: async () => {}, ...args }) };
}

test('15. making a head never breaks a pass: a signing or a put that fails is reported by the call and nothing else, and what it puts is two entries in a lane of its own', async () => {
  core.configure({ cells });   // as openSpace does: a piece is opened with the cells in hand
  const f = fake(), wit = await f.open();
  const r = await f.pass(wit, [f.place('relay:a'), f.place('relay:b')], 3);
  assert.equal(r.wrote, 2, 'positive control: with everything working it is put at each place that took the data'); assert.deepEqual(f.put.map((x) => x[1].split('/')[0]), ['dev.t1.head', 'dev.t1.head']);
  assert.deepEqual(f.log.filter((e) => e.kind === 'ack').map((e) => e.body), [{ writer: 'dev.t1', seq: 3, epoch: 'e' }], 'what it said: the writer, the number, the key');
  // a data piece that holds only a head and its signature (sent again to a place that lost its head piece, since an entry a place does not hold is sent) is no news, and makes no head of its own
  const headsOnly = core.recordBytes(f.log.slice(0, 2)), news = f.change('later');
  assert.deepEqual(f.log.slice(0, 2).map((e) => e.kind), ['ack', 'signature'], 'control: what is sent again is exactly a head and its signature');
  await wit.tap(f.place('relay:a'), 'e').carrier.putNew(`dev.t1/000008-2-${Car.hash8(headsOnly)}.seg`, headsOnly); assert.equal((await wit.head({ epoch: 'e' })).wrote, 0, 'sending heads again is not news: no head for it');
  const resent = f.change('c3');   // the change the first pass put, sent again (a place that lost it, one added later, one that lists nothing it is given)
  await wit.tap(f.place('relay:a'), 'e').carrier.putNew(`dev.t1/000007-1-${Car.hash8(resent)}.seg`, resent); assert.equal((await wit.head({ epoch: 'e' })).wrote, 0, 'a piece that sends again what was sent is not news either');
  await wit.tap(f.place('relay:a'), 'e').carrier.putNew(`dev.t1/000009-2-${Car.hash8(news)}.seg`, news); assert.equal((await wit.head({ epoch: 'e' })).wrote, 1, 'a piece that holds a change not sent before is');
  const two = [f.place('relay:a'), f.place('relay:b')]; for (const p of two) await wit.tap(p, 'e').carrier.putNew(`dev.t1/000011-1-${Car.hash8(f.change('c11'))}.seg`, f.change('c11')); assert.equal((await wit.head({ epoch: 'e' })).wrote, 2, 'the same news put at two places is news at both: the head goes to each');
  assert.equal((await f.pass(wit, [f.place('relay:a')], 3)).wrote, 0, 'the same number again says nothing again'); assert.equal((await f.pass(wit, [f.place('relay:a')], 2)).wrote, 0, 'nor does an older one');
  assert.equal((await f.pass(wit, [f.place('relay:a')], 11)).wrote, 0, 'nor does the number that was just said'); assert.equal((await f.pass(wit, [f.place('relay:a')], 12)).wrote, 1, 'a newer one does'); assert.equal((await f.pass(wit, [f.place('relay:a')], 12, 'e2')).wrote, 1, 'and so does the same number under a new key');
  const solo = fake(); const again = await solo.open(); await solo.pass(again, [solo.place('relay:a')], 5); const reopened = await solo.open();
  assert.equal((await solo.pass(reopened, [solo.place('relay:a')], 5)).wrote, 0, 'a device opened again does not say it twice: the log already holds it');
  const broke = async (over, why) => { const g = fake(over), w = await g.open(), x = await g.pass(w, [g.place('relay:c')], 9); assert.equal(x.wrote, 0, why); assert.equal(g.put.length, 0, `${why}: nothing was put`); return x; };
  assert.match((await broke({ weave: () => { throw new Error('undeclared kind'); } }, 'a kind this space has not declared')).why, /undeclared/);
  assert.match((await broke({ sign: () => 0 }, 'unsigned: it would not count anywhere, so it is not sent')).why, /not signed/);
  const g = fake(), w = await g.open(), x = await g.pass(w, [g.place('relay:d', { refusesHeads: true }), g.place('relay:e')], 4);
  assert.equal(x.wrote, 1, 'one place refuses it: the other still gets it'); assert.equal(x.failed.length, 1); assert.equal(x.failed[0].uri, 'relay:d');
  // head numbers carry on: past what a place lists, and past what this lane used at any place or under any key (a name used again would be taken for the old one: relay-access.test.mjs)
  const k = fake(), kw = await k.open(), listing = { uri: 'relay:l', carrier: { list: async () => ['dev.t1.head/000004-2-aaaaaaaa.seg', 'dev.t1/000009-1-bbbbbbbb.seg'], putNew: async (n, b) => { k.put.push(['relay:l', n, b.length]); } } };
  await k.pass(kw, [listing], 5); assert.equal(Car.parseName(k.put.at(-1)[1]).seq, 5, 'past what the place lists of its head lane (4), not of its data lane (9)');
  await k.pass(kw, [k.place('relay:m')], 6, 'e2'); assert.equal(Car.parseName(k.put.at(-1)[1]).seq, 6, 'and past what it used before, at another place and under another key: the place lists nothing, and the number is not 1');
  // a route that cannot be read back (a mail drop: what it is sent is in other people's mailboxes) is left as it is: a head there would be one more message to each person
  const dropped = k.place('relay:d'); dropped.carrier.verify = false;
  assert.equal(kw.tap(dropped, 'e2'), dropped, 'control: the same witness taps an ordinary place'); assert.notEqual(kw.tap(k.place('relay:o'), 'e2'), undefined);
  const before = k.put.length, d = await k.pass(kw, [dropped], 7, 'e2'); assert.equal(d.wrote, 0, 'a drop gets no head'); assert.equal(k.put.length, 0, 'and nothing at all was put there by it'); assert.ok(before > 0);
  const none = await W.openWitness({ get: async () => null, put: async () => {} }), p = f.place('relay:z');
  assert.equal(none.tap(p, 'e'), p, 'a witness opened without the means to write leaves the place as it is'); assert.deepEqual(await none.head({ epoch: 'e' }), { wrote: 0, failed: [], why: 'this device cannot make a head' });
});
