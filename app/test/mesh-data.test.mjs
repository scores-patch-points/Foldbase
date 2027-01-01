// mesh-data.mjs: a Foldbase's changes over a radio that loses, doubles and reorders, and how much of everybody's channel that takes. Two real engines; only the air is made up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { meshData, isData, airtime, SHARE, PIECE } from '../mesh-data.mjs';
import { bytesOf, roomFor } from '../meshcore.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(async () => { for (const s of stops.reverse()) await s(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'mesh', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); stops.push(() => s.close()); return s; };
const A = 'a1'.repeat(32), G = 'b2'.repeat(32), HOUR = 3_600_000, INFO = { name: 'R', sf: 7, bw: 62.5, cr: 5 };
const note = (s, id) => s.append('ws+', { id, name: `a note called ${id}` }), notes = (s) => s.viewAll().filter((e) => e.op === 'ws+').map((e) => e.body.id).sort().join();
let seed = 5; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
async function pair({ loss = 0, mix = false, hops = 1, stranger = false } = {}) {
  const relay = await startRelay({ port: 0 }); stops.push(() => relay.close()); const a = await open(); note(a, 'start'); const link = await a.share({ routes: [`relay:${relay.url}`] }); await a.settle(); await a.syncOnce(); const g = stranger ? await open() : await open({ join: link });
  if (stranger) { await g.share({ routes: [`relay:${relay.url}`] }); await g.settle(); } else for (let i = 0; i < 4; i++) for (const s of [a, g]) { await s.settle(); await s.syncOnce(); }
  const w = { t: 1e12, loss, mix, hops, air: [], a: { s: a, me: A, them: G }, g: { s: g, me: G, them: A } };
  for (const [x, y] of [[w.a, w.g], [w.g, w.a]]) { x.box = []; x.heard = { at: 0 }; x.kept = null; x.busy = false; x.start = () => { x.d = meshData(x.s, { info: INFO, closed: false, heard: x.heard, nodes: () => [{ key: x.them, hops: w.hops }], sendNode: async (key, text) => { assert.ok(bytesOf(text) <= roomFor('n:')); assert.ok(isData(text)); w.air.push([w.t, x.me, text]); const lost = rnd() < w.loss; if (!lost) { y.box.push(text); if (w.mix && rnd() < 0.3) y.box.push(text); if (w.mix) y.box.sort(() => rnd() - 0.5); } return { got: !lost && rnd() >= w.loss }; } }, { store: { get: () => x.kept && JSON.parse(x.kept), set: (o) => { x.kept = JSON.stringify(o); } }, now: () => w.t, busy: () => x.busy }); }; x.start(); }
  /** hours of it, a look every half minute while something may go (time between is skipped: nothing can happen in it) */
  w.run = async (hours, until = () => false) => { const end = w.t + hours * HOUR; while (w.t < end && !until()) { w.t += 30_000; for (const x of [w.a, w.g]) { const held = w.mix && rnd() < 0.5; while (!held && x.box.length) await x.d.take(x.them, x.box.shift()); await x.s.settle(); await x.d.tick(); } } return until(); };
  w.same = () => notes(w.a.s) === notes(w.g.s); return w;
}
const most = (w, me) => { let top = 0; for (const [t] of w.air) top = Math.max(top, w.air.filter(([u, m]) => m === me && u >= t && u < t + HOUR).reduce((n, [, , x]) => n + airtime(bytesOf(x), INFO) * (1 + w.hops), 0)); return top / HOUR; };

test('off until it is turned on, on both sides; then only what is missing goes, and the other has it', async (t) => {
  const w = await pair(); note(w.a.s, 'one'); await w.run(2); assert.equal(w.air.length, 0); w.a.d.set(G, true); await w.run(3); assert.ok(w.air.length <= 4 && w.air.length > 0, 'asked a few times, ever more rarely'); assert.equal(w.same(), false); assert.equal(w.a.d.state(A), null);
  w.g.d.set(A, true); assert.ok(await w.run(72, w.same)); await w.run(30); const n = w.air.length; note(w.a.s, 'two'); const at = w.t; assert.ok(await w.run(72, w.same)); const took = (w.t - at) / HOUR; await w.run(20); const one = w.air.length - n; t.diagnostic(`one small change: ${one} messages in all, there after ${took.toFixed(1)} hours`); assert.ok(one <= 12, `${one}`);
  const quiet = w.air.length; await w.run(48); assert.equal(w.air.length, quiet, 'nothing new, nothing sent: what came does not go back'); for (const me of [A, G]) assert.ok(most(w, me) <= SHARE, `${most(w, me)}`);
});
test('ten changes made together go together', async (t) => { const w = await pair(); w.a.d.set(G, true); w.g.d.set(A, true); await w.run(30); const n = w.air.length; for (let i = 0; i < 10; i++) note(w.a.s, `n${i}`); assert.ok(await w.run(200, w.same)); await w.run(20); t.diagnostic(`ten small changes: ${w.air.length - n} messages in all`); assert.ok(w.air.length - n < 30); });
test('a radio that loses a third, doubles and reorders; both writing; a page closed in the middle: both end the same, under the cap', async () => {
  const w = await pair({ loss: 0.33, mix: true }); w.a.d.set(G, true); w.g.d.set(A, true); note(w.a.s, 'a1'); note(w.g.s, 'g1'); await w.run(6); note(w.a.s, 'a2'); w.a.start(); w.g.start(); await w.run(5); note(w.g.s, 'g2'); w.a.start(); assert.ok(await w.run(900, w.same), `${notes(w.a.s)} | ${notes(w.g.s)}`); for (const me of [A, G]) assert.ok(most(w, me) <= SHARE);
});
test('a message goes first, a channel in use is left alone, and nothing is flooded', async () => {
  const w = await pair(); w.a.d.set(G, true); w.a.busy = true; await w.run(2); assert.equal(w.air.length, 0); w.a.busy = false; w.hops = null; await w.run(2); assert.equal(w.air.length, 0); assert.match(w.a.d.state(G).why, /route/); w.hops = 2;
  Object.defineProperty(w.a.heard, 'at', { get: () => w.t - 5000 }); await w.run(2); assert.equal(w.air.length, 0); Object.defineProperty(w.a.heard, 'at', { get: () => 0 }); await w.run(1); assert.ok(w.air.length > 0);
});
test('another Foldbase, a stranger and a broken piece change nothing; too much is not for a radio, and says so', async () => {
  const w = await pair({ stranger: true }); w.a.d.set(G, true); w.g.d.set(A, true); const was = [notes(w.a.s), notes(w.g.s)]; note(w.a.s, 'mine'); await w.run(30); assert.equal(notes(w.g.s), was[1]); for (const x of ['\x7f', '\x7fabc', '\x7f\x7f\x7f']) assert.equal(await w.a.d.take(G, x), false); assert.equal(await w.a.d.take('cc'.repeat(32), w.air[0][2]), false);
  const v = await pair(); v.a.d.set(G, true); v.g.d.set(A, true); await v.run(30); for (let i = 0; i < 400; i++) v.a.s.append('ws+', { id: `b${i}`, name: Array.from({ length: 12 }, () => rnd().toString(36)).join('') }); const n = v.air.length; await v.run(3); assert.match(v.a.d.state(G).why, /Too far behind/); assert.equal(v.air.length, n); assert.ok(PIECE > 120);
});
