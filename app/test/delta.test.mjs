// delta: a device says what it holds and is sent only the rest, sealed, the important part first. Two real engines that never share a route after joining.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as D from '../delta.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'delta', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(s); return s; };
const say = (s, id) => s.append('ws+', { id, name: `a note called ${id}, with a sentence or two of ordinary text in it, as notes have` });
const state = (s) => JSON.stringify(s.viewAll().filter((e) => e.op === 'ws+').map((e) => [e.id, e.body.id]).sort());
const ids = (s) => new Set(core.entries(s._handle).map((e) => e.id));

async function pair() {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const A = await open(); say(A, 'start');
  const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link });
  for (let i = 0; i < 4; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  return { A, G, link };
}
const pass = async (from, to, { reverse = false } = {}) => {
  const summary = await to.deltaSummary(), d = await from.deltaFor(summary, { most: 2000 });
  for (const b of reverse ? [...d.bundles].reverse() : d.bundles) await to.takeDelta(b);
  return { summary: summary.length, ...d, bytes: d.bundles.reduce((n, b) => n + b.length, 0) };
};

test('only what is missing is sent, and the receiver ends identical', async (t) => {
  const { A, G } = await pair();
  for (let i = 0; i < 20; i++) say(A, `n${i}`);
  await A.settle();
  const r = await pass(A, G);
  assert.equal(state(G), state(A));
  assert.ok(r.entries < 60 && r.entries >= 20, `${r.entries} entries`);
  const whole = (await A.exportFile()).size;
  t.diagnostic(`20 new notes: summary ${r.summary} B + bundles ${r.bytes} B (${r.entries} entries, unsure writers ${r.unsure.length}); the whole log as a file: ${whole} B`);
  assert.ok(r.summary + r.bytes < whole / 2);
  const again = await pass(A, G);
  assert.equal(state(G), state(A));
  t.diagnostic(`nothing new: ${again.entries} entries, ${again.summary} + ${again.bytes} B`);
});

test('both ways, and bundles taken in reverse order end the same', async () => {
  const { A, G } = await pair();
  for (let i = 0; i < 12; i++) { say(A, `a${i}`); say(G, `g${i}`); }
  await A.settle(); await G.settle();
  await pass(A, G, { reverse: true }); await pass(G, A, { reverse: true });
  assert.equal(state(G), state(A));
  assert.ok(state(A).includes('g11') && state(A).includes('a11'));
});

test('an altered, cut short, foreign or repeated bundle takes nothing wrong in', async () => {
  const { A, G } = await pair(); say(A, 'x'); await A.settle();
  const d = await A.deltaFor(await G.deltaSummary());
  assert.ok(d.bundles.length >= 1);
  const before = state(G), held = ids(G).size, b = d.bundles.at(-1);
  for (const at of [3, b.length >> 1, b.length - 1]) { const bad = b.slice(); bad[at] ^= 1; await assert.rejects(G.takeDelta(bad)); }
  await assert.rejects(G.takeDelta(b.subarray(0, b.length - 7)));
  const other = await pair(); say(other.A, 'theirs'); await other.A.settle();
  const foreign = await other.A.deltaFor(await other.G.deltaSummary());
  await assert.rejects(G.takeDelta(foreign.bundles.at(-1)));
  await assert.rejects(A.deltaFor(await other.G.deltaSummary()), /not from a device of this space/);
  assert.equal(state(G), before); assert.equal(ids(G).size, held);
  for (const x of d.bundles) { await G.takeDelta(x); await G.takeDelta(x); }
  assert.equal(state(G), state(A));
});

test('who may do what goes first; text is carried back exactly; lengths are standard', async () => {
  const e = (id, kind, body = {}) => ({ id, kind, by: 'w', at: id, body });
  const [first, rest] = D.byImportance([e('1', 'ws'), e('2', 'signature', { ids: ['1'] }), e('3', 'retract'), e('4', 'locator'), e('5', 'signature', { ids: ['3', '4'] }), e('6', 'rekey')]);
  assert.deepEqual(first.map((x) => x.id), ['3', '4', '5', '6']); assert.deepEqual(rest.map((x) => x.id), ['1', '2']);
  for (let n = 0; n < 200; n++) {
    const b = Uint8Array.from({ length: n * 7 }, (_, i) => [0xfe, 48, 49, 97, 102, 65, 0, 103][(i * n + (i >> 3)) % (n % 2 ? 8 : 5)]);
    assert.deepEqual(D.unfold(D.fold(b)), b); assert.deepEqual(await D.unsqueeze(await D.squeeze(b)), b);
  }
  for (let n = 1; n < 100_000; n += 97) { const s = D.sizeFor(n); assert.ok(s >= n && s <= Math.max(256, n * 1.5)); }
});

test('a gap is not mistaken for being up to date', () => {
  const l = [1, 2, 3, 4, 5].map((i) => ({ id: `id${i}`, by: 'w', at: `t${i}` }));
  const have = D.haveOf([l[0], l[1], l[3]]);
  const r = D.lacking(l, have);
  assert.deepEqual(r.unsure, ['w']); assert.equal(r.send.length, 5);
  assert.deepEqual(D.lacking(l, D.haveOf([l[0], l[1], l[3]], { detail: ['w'] })).send.map((e) => e.id), ['id3', 'id5']);
  assert.deepEqual(D.lacking(l, D.haveOf(l)).send, []);
});

test('a removal travels this way: the device that stays follows it, the removed one gets the change and nothing after it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const F = await open(); say(F, 'start');
  const link = await F.share({ routes: [`relay:${relay.url}`] }); await F.settle(); await F.syncOnce();
  const K = await open({ join: link }), L = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [K, L, F]) { await s.settle(); await s.syncOnce(); }
  await F.removeDevices([L.devicePub]);
  say(F, 'after removal'); await F.settle();
  await relay.close(); relays.splice(relays.indexOf(relay), 1);   // from here on, only what is carried by hand
  const texts = [];
  for (const [who, rounds] of [[K, 2], [L, 2]]) for (let i = 0; i < rounds; i++) {
    let summary; try { summary = await who.deltaSummary(); } catch (e) { texts.push(e.code); break; }   // a device that knows it was removed has nothing to say
    for (const b of (await F.deltaFor(summary)).bundles) await who.takeDelta(b);
  }
  assert.ok(state(K).includes('after removal'), 'the one who stays has the new work');
  assert.ok(!state(L).includes('after removal'), 'the removed one has nothing written since');
  assert.equal(L.report().share.removed, true);
});
