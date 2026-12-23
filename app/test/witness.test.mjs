// The Witness, first step (build plan M3, "Resilience"): a device remembers, for each writer, the highest piece of its log that it VERIFIED, keeps that across restarts, and says
// "I read piece N of this writer, and no place I can reach holds it any more" when the newest piece has been deleted from every place. And the pass says which place was behind and was
// topped up, and by how many pieces (it used to be thrown away). Real engines against a real relay (two, where a test needs a second place); a place is made to lose a piece by taking
// the object out of the relay's own store, which is what somebody with the relay's disk (or a mailbox's owner) can do and the relay's own calls cannot.
//
// WHAT THIS DOES NOT DO, pinned below so nobody reads more into it:
//   - It is detection of a loss, not a guarantee. A piece's number is part of its name and a name can be forged by anyone who holds the space key; a place can show an old listing.
//   - A FRESH device that never read the newest piece could not tell it is gone: nothing it held named it. The writer's signed HEAD (the second step: witness-head.test.mjs) names it, in an object of its own,
//     so test 8 here, which pinned "it says nothing" and was written to go red the day a head was signed, now says it IS told when the head outlives the piece, and pins the limit that is left: it is not
//     when the head went with the piece.
//   - No place is told which one lost it: only that none of the places reached holds it.
// None of this ran against a real provider; every route here is a stand-in or a relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as W from '../witness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}, stores = mk()) => { const sp = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });
const rounds = async (n, ...sps) => { for (let i = 0; i < n; i++) for (const sp of sps) await sp.syncOnce(); };
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const held = (r) => new Set([...r.boxes.values()].flatMap((m) => [...m.keys()]));
const drop = (r, objects) => { for (const m of r.boxes.values()) for (const n of objects) m.delete(n); };   // the relay's own calls cannot remove a log piece; whoever holds its disk can
const segs = (objects) => objects.filter((n) => n.startsWith('s1/'));   // the objects that are log pieces (a sealed name), not files
/** the founder writes one change and sends it; returns, for each relay, the objects that one new piece added */
async function writeOne(A, rs, id) { const before = rs.map(held); A.append('ws+', { id, name: id }); await A.settle(); await A.syncOnce(); return rs.map((r, i) => [...held(r)].filter((n) => !before[i].has(n))); }
const gone = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });   // what a failed fetch throws: the engine reads it as 'nothing answered'
/** a relay route for one device that can be made unreachable, place by place */
function wire() {
  const rule = { down: new Set() };
  return { rule, adapters: { relay: (uri, spaceKey) => {
    const base = uri.slice('relay:'.length), c = N.httpCarrier(base, { spaceKey }), go = (f) => async (...a) => { if (rule.down.has(base)) throw gone(); return f(...a); };
    return { list: go(() => c.list()), get: go((n) => c.get(n)), putNew: go((n, b) => c.putNew(n, b)) };
  } } };
}

test('1. the rule, on names alone: a remembered piece is lost only when its writer is listed at no number from it onward', () => {
  const seg = (w, n) => `${w}/${String(n).padStart(6, '0')}-1-aaaaaaaa.seg`, read = new Map([['dev.t1', 5]]);
  assert.deepEqual(W.gone(read, [seg('dev.t1', 5)]), [], 'listed: held');
  assert.deepEqual(W.gone(read, [seg('dev.t1', 6)]), [], 'a later piece of the writer is listed: the writer carried on (or put it back), nothing is gone from its end');
  assert.deepEqual(W.gone(read, [seg('dev.t1', 3), seg('dev.t1', 4)]), [{ writer: 'dev.t1', seq: 5, listed: 4 }], 'the newest of what was read is the one that is not listed');
  assert.deepEqual(W.gone(read, [seg('other.t2', 9)]), [{ writer: 'dev.t1', seq: 5, listed: 0 }], 'another writer\'s pieces do not stand in for it; none left at all says 0');
  assert.deepEqual(W.gone(read, ['blob/' + 'a'.repeat(64), 'dev.t1/notapiece.seg']), [{ writer: 'dev.t1', seq: 5, listed: 0 }], 'what is not a piece\'s name counts for nothing');
  assert.deepEqual(W.gone(new Map(), [seg('dev.t1', 1)]), [], 'nothing remembered: nothing to lose');
  assert.deepEqual([...W.highest([seg('a.1', 2), seg('a.1', 7), seg('b.1', 1), 'junk'])], [['a.1', 7], ['b.1', 1]]);
});

test('2. a returning device that read the newest piece of a writer says so when no place holds it any more, and says nothing while nothing is lost', async () => {
  const r = await relay(), A = await open(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  assert.ok(Bee.witness().at !== null, 'the pass that opens a joined space already goes through it (it runs while the space is still being built)');
  await rounds(3, A, Bee); await writeOne(A, [r], 't1'); await writeOne(A, [r], 't2'); await Bee.syncOnce();
  const quiet = Bee.witness(), mark = quiet.read[A.writer];
  assert.ok(quiet.judged && mark >= 2, `it asked every place and remembers how far it read of the writer (${mark})`); assert.deepEqual(quiet.lost, [], 'nothing is lost yet');
  await Bee.syncOnce(); assert.deepEqual(Bee.witness().lost, [], 'a pass in which nothing changed still says nothing');
  const [tail] = await writeOne(A, [r], 't3'); await Bee.syncOnce(); const read = Bee.witness().read[A.writer]; assert.ok(read > mark, 'it read the newest piece');
  drop(r, tail);   // deleted from the only place; the writer is not heard from again
  await Bee.syncOnce();
  const w = Bee.witness(); assert.equal(w.judged, true);
  assert.equal(w.lost.length, 1); assert.equal(w.lost[0].writer, A.writer); assert.equal(w.lost[0].seq, read); assert.ok(w.lost[0].listed < read, 'the places list that writer only up to an earlier piece');
  assert.ok(names(Bee).includes('t3'), 'this device still holds what the piece said: it is the places that lost it, and the report is about them');
  await Bee.syncOnce(); assert.equal(Bee.witness().lost.length, 1, 'and it goes on being said while it is true');
});

test('3. a piece its writer puts back is not a loss: a later listing that holds the writer at that number or later says nothing', async () => {
  const r = await relay(), A = await open(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  await rounds(3, A, Bee); const [tail] = await writeOne(A, [r], 'p1'); await Bee.syncOnce(); const read = Bee.witness().read[A.writer];
  drop(r, tail); await Bee.syncOnce(); assert.equal(Bee.witness().lost.length, 1, 'gone while the writer has not looked');
  await A.syncOnce();   // its next pass sees the place does not list what it sent, and sends it again
  await Bee.syncOnce(); assert.deepEqual(Bee.witness().lost, [], 'back, and nothing is reported');
  assert.ok(Bee.witness().read[A.writer] >= read, 'what was remembered is never lowered');
});

test('4. what a device has read is kept across closing and opening it again: the loss is told, with the mark back before any pass; and reopening with nothing lost says nothing', async () => {
  const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), kept = mk(), stayed = mk();
  let Bee = await open({ join: link }, kept); const Cee = await open({ join: link }, stayed); await rounds(3, A, Bee, Cee);
  const [tail] = await writeOne(A, [r], 'k1'); await Bee.syncOnce(); await Cee.syncOnce(); const read = Bee.witness().read[A.writer]; assert.ok(read > 0);
  Bee.close(); Cee.close();
  const Cee2 = await open({ tab: 'again' }, stayed); await Cee2.syncOnce(); assert.deepEqual(Cee2.witness().lost, [], 'reopened with nothing lost: nothing said');
  drop(r, tail);
  Bee = await open({ tab: 'again' }, kept);
  assert.equal(Bee.witness().read[A.writer], read, 'the mark is in the device\'s own store: it is there before any pass has run');
  await Bee.syncOnce(); const w = Bee.witness(); assert.equal(w.judged, true);
  assert.deepEqual(w.lost.map((x) => [x.writer, x.seq]), [[A.writer, read]], 'and the piece it read before closing is the piece it says is gone');
});

test('5. with a second place that still holds the piece there is no loss to report, and the first place is reported healed, with how many pieces it was behind by', async () => {
  const r1 = await relay(), r2 = await relay(), A = await open(), Bee = await open({ join: await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }) });
  await rounds(3, A, Bee); const [t1, t2] = await writeOne(A, [r1, r2], 'h1'); await Bee.syncOnce();
  assert.ok(segs(t1).length >= 1 && segs(t2).length === segs(t1).length, 'the one piece is in both places');
  assert.deepEqual(Bee.witness().healed, [], 'both places were in step: nobody was behind, so nobody is reported'); assert.deepEqual(Bee.witness().lost, []);
  drop(r1, t1);   // the first place loses it
  await Bee.syncOnce(); const w = Bee.witness();
  assert.deepEqual(w.lost, [], 'the other place holds it: there is no loss');
  assert.deepEqual(w.healed.map((x) => [x.uri, x.copied]), [[`relay:${r1.url}`, segs(t1).length]], 'the place that was behind is named, with the count of pieces put back in it');
  assert.ok(t1.every((n) => held(r1).has(n)), 'and it does hold them again');
  await Bee.syncOnce(); assert.deepEqual(Bee.witness().healed, [], 'a pass after that has nobody to heal');
});

test('6. a pass that could not ask every place claims nothing: a place that is down has not lost the piece', async () => {
  const r = await relay(), w = wire(), A = await open(), Bee = await open({ join: await A.share({ routes: [`relay:${r.url}`] }), adapters: w.adapters });
  await rounds(3, A, Bee); const [tail] = await writeOne(A, [r], 'o1'); await Bee.syncOnce(); const read = Bee.witness().read[A.writer];
  w.rule.down.add(r.url); await Bee.syncOnce();   // offline: every name looks gone
  let s = Bee.witness(); assert.equal(s.judged, false); assert.deepEqual(s.lost, [], 'offline is not a loss'); assert.match(s.why, /did not answer/);
  assert.equal(s.read[A.writer], read, 'and what was read is still remembered');
  drop(r, tail); w.rule.down.delete(r.url); await Bee.networkBack();   // the place answers again, and the piece really is gone
  s = Bee.witness(); assert.equal(s.judged, true); assert.deepEqual(s.lost.map((x) => x.seq), [read], 'now it can say so');
  // two places: the one that answers has lost it, the one that does not may hold it
  const r1 = await relay(), r2 = await relay(), v = wire(), A2 = await open(), B2 = await open({ join: await A2.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }), adapters: v.adapters });
  await rounds(3, A2, B2); const [a, b] = await writeOne(A2, [r1, r2], 'o2'); await B2.syncOnce();
  drop(r1, a); v.rule.down.add(r2.url); await B2.syncOnce();
  s = B2.witness(); assert.equal(s.judged, false, 'the place that may hold it was not asked'); assert.deepEqual(s.lost, []);
  v.rule.down.delete(r2.url); await B2.networkBack(); s = B2.witness();
  assert.deepEqual(s.lost, [], 'asked, it holds it'); assert.deepEqual(s.healed.map((x) => x.uri), [`relay:${r1.url}`]); assert.ok(b.length > 0);
});

test('7. a new key starts a new record: pieces the old key sealed are in another box, and their writers are not lost', async () => {
  const r = await relay(), routes = [`relay:${r.url}`], F = await open(), link = await F.share({ routes }), K = await open({ join: link }), L = await open({ join: link });
  const sync = async (...all) => { for (const s of all) { await s.settle(); await s.syncOnce(); } };
  await sync(F, K, L, F, K, L); L.append('ws+', { id: 'fromL', name: 'from L' }); await sync(L, K, F);
  const before = K.witness(); assert.ok(before.read[L.writer] > 0, 'K read the device that is about to be removed');
  assert.deepEqual(await F.removeDevices([L.devicePub]), { removed: 1, kept: 1, relocked: [], relockSkipped: 0 });
  await sync(F, K, K, F); await sync(K, F);
  for (const [who, s] of [['the one that stayed', K], ['the founder', F]]) { const w = s.witness(); assert.equal(w.judged, true, who); assert.deepEqual(w.lost, [], `${who}: the old box is not a place that lost its pieces`); }
  assert.equal(K.witness().read[L.writer], undefined, 'what was read under the old key is not carried into the new one');
});

test('8. a FRESH device that never read the newest piece IS told, since the second step: the writer\'s head names it. It is still not told when the head went with the piece (the limit, pinned)', async () => {
  const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }), Old = await open({ join: link });
  await rounds(3, A, Old); await writeOne(A, [r], 'f1'); const [tail] = await writeOne(A, [r], 'f2'); await Old.syncOnce();
  assert.equal(segs(tail).length, 2, 'the pass put two objects: the piece, and (after it) the head that names it, in a lane of its own');
  const [piece, head] = tail;   // in the order they were put: the data first
  drop(r, [piece]);
  const Fresh = await open({ join: link }); await rounds(3, Fresh);
  assert.ok(names(Fresh).includes('f1') && !names(Fresh).includes('f2'), 'it sees a history one change shorter');
  const w = Fresh.witness(); assert.equal(w.judged, true);
  assert.deepEqual(w.lost.map((x) => [x.writer, x.from]), [[A.writer, 'head']], 'and, unlike before, says the newest piece of that writer is gone, and that it was told so by a head');
  assert.ok(Fresh.networkSummary().missing > 0, 'the network window agrees: the head cites what went with the piece');
  await Old.syncOnce(); assert.equal(Old.witness().lost.length, 1, 'the device that had read it said so before, and still does');
  drop(r, [head]);   // the head goes too
  const Late = await open({ join: link }); await rounds(3, Late);
  assert.ok(names(Late).includes('f1') && !names(Late).includes('f2'), 'control: a device that comes now sees the same shorter history');
  assert.deepEqual(Late.witness().lost, [], 'and has nothing to go by: whoever deletes both leaves no trace for a device that never read either (detection, not a guarantee)');
  // (the old counter may still see it, if a device that had read the piece wrote afterwards: its entries cite what went with the piece. Here `Old` did, so it is not asserted either way: what is pinned is the witness.)
});
