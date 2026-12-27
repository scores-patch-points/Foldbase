// THE GATE FOR PACING: with it on, every device ends in the same state as with full passes, a write is never delayed, no route goes unvisited for more than `ceiling` passes,
// and the calls made are fewer and never more. Real engines, real relays, every route call counted. Exploratory: small invented scenarios, no real traffic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { CEILING } from '../commons-pace.mjs';
import { memoryCarrier } from '../vendor/pharos/carrier.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];

// route calls, counted per space and per route; `down(uri)` makes a route answer nothing; `hole(uri)` makes it take writes and list none
function counting({ down = () => false, hole = () => false } = {}) {
  const calls = {};
  const adapters = { relay: (uri, spaceKey) => {
    const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }), n = (calls[uri] ||= { list: 0, get: 0, put: 0 });
    const gate = () => { if (down(uri)) throw new TypeError('fetch failed'); };
    return { list: async () => { n.list++; gate(); const r = await c.list(); return hole(uri) ? [] : r; }, get: async (x) => { n.get++; gate(); return c.get(x); }, putNew: async (x, b) => { n.put++; gate(); return c.putNew(x, b); } };
  } };
  const total = () => Object.values(calls).reduce((s, n) => s + n.list + n.get + n.put, 0);
  return { calls, adapters, total, of: (uri) => calls[uri] };
}
const values = (sp) => sp.view().filter((x) => x.op === 'cell=').map((x) => x.body.v).sort();

async function world({ pace = false, routes = 2, ceiling, down, hole, live, retryMs } = {}) {
  const rs = []; for (let i = 0; i < routes; i++) { const r = await startRelay({}); relays.push(r); rs.push(r); }
  const ca = counting({ down, hole }), cg = counting({ down, hole });
  const popts = pace ? (ceiling ? { ceiling } : true) : false;
  const A = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, adapters: ca.adapters, pace: popts, retryMs }); opened.push(A);
  for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: rs.map((r) => `relay:${r.url}`) }); await A.settle();
  const G = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, adapters: cg.adapters, join: link, pace: popts, live, retryMs }); opened.push(G);
  const uris = rs.map((r) => `relay:${r.url}`), mode = pace ? { paced: true } : undefined;
  return { A, G, rs, uris, ca, cg, mode, pass: async (sp) => sp.syncOnce(mode) };
}
const settle = async (w, n) => { for (let i = 0; i < n; i++) { await w.pass(w.A); await w.pass(w.G); } };

test('1. pacing is OFF by default: nothing to read, and a "paced" request is just a full pass', async () => {
  const w = await world({ pace: false }); assert.equal(w.A.pace(), null);
  const r = await w.A.syncOnce({ paced: true }); assert.notEqual(r.skipped, true);
});

test('2. THE GATE: with pacing on, both devices end holding exactly what they hold with full passes', async () => {
  const out = {};
  for (const pace of [false, true]) {
    const w = await world({ pace });
    for (let i = 0; i < 12; i++) { w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `A${i}` }); w.G.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `G${i}` }); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 3 * CEILING);
    out[pace] = { a: values(w.A), g: values(w.G) };
  }
  assert.deepEqual(out.true.a, out.false.a); assert.deepEqual(out.true.g, out.false.g); assert.deepEqual(out.true.a, out.true.g, 'the two devices converged');
  assert.equal(out.true.a.length, 24, '12 writes from each device');
});

test('3. A WRITE IS NEVER PACED: after a long quiet, one new entry reaches the relays in the same pass it is written', async () => {
  const w = await world({ pace: true }); await settle(w, 4 * CEILING);
  assert.ok(w.A.pace().every((r) => r.wait === CEILING), `routes at the ceiling: ${JSON.stringify(w.A.pace())}`);
  const before = w.rs.map((r) => r.store.size);
  w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: 'NEW' }); await w.A.syncOnce({ paced: true });
  assert.ok(w.rs.every((r, i) => r.store.size > before[i]), 'every relay took it in that very pass');
});

test('4. THE CEILING: a new entry reaches a quiet, paced device within `ceiling` + 1 of its passes', async () => {
  const w = await world({ pace: true }); await settle(w, 4 * CEILING);
  w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: 'LATE' }); await w.A.syncOnce({ paced: true });
  let n = 0; while (!values(w.G).includes('LATE') && n < 4 * CEILING) { await w.G.syncOnce({ paced: true }); n++; }
  assert.ok(values(w.G).includes('LATE'), 'it arrived'); assert.ok(n <= CEILING + 1, `took ${n} passes, ceiling ${CEILING}`);
});

test('5. FEWER CALLS: once quiet, a paced device makes at most a quarter of the calls a full-pass device does', async () => {
  const n = {};
  for (const pace of [false, true]) {
    const w = await world({ pace }); for (let i = 0; i < 3; i++) { w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `x${i}` }); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 2 * CEILING); const before = w.cg.total(); for (let i = 0; i < 64; i++) await w.pass(w.G); n[pace] = w.cg.total() - before;
  }
  console.log(`# quiet device, 64 passes: full ${n.false} route calls, paced ${n.true}`);
  assert.ok(n.true * 4 <= n.false, `paced ${n.true} vs full ${n.false}`);
});

test('6. THE FLOOR: under a flood of news every pass, a paced device makes no more calls than a full one', async () => {
  const n = {};
  for (const pace of [false, true]) {
    const w = await world({ pace }); await settle(w, 2);
    const before = w.cg.total(); for (let i = 0; i < 30; i++) { w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `f${i}` }); await w.pass(w.A); await w.pass(w.G); } n[pace] = w.cg.total() - before;
    await settle(w, 2 * CEILING); assert.ok(values(w.G).includes('f29'), 'and the last of the flood arrived');
  }
  // both ask about four times a pass since a pass lists a route once (it was eighteen); whether a list lands just before or after a write moves either count by one or two
  assert.ok(n.true <= n.false + 3, `paced ${n.true} vs full ${n.false}`);
});

test('7. a pass someone ASKED for is always full, and a paced request right after a quiet is skipped without a single call', async () => {
  const w = await world({ pace: true }); await settle(w, 4 * CEILING);
  let before = w.cg.total(); const skipped = await w.G.syncOnce({ paced: true });
  assert.equal(skipped.skipped, true); assert.equal(w.cg.total(), before, 'a skipped pass touched no route');
  before = w.cg.total(); const full = await w.G.syncOnce(); assert.notEqual(full.skipped, true); assert.ok(w.cg.total() > before, 'an explicit sync looked at the routes');
  assert.equal(full.routes, 2);
});

test('8. a FULL request queued behind a paced pass is not downgraded to one', async () => {
  const w = await world({ pace: true }); await settle(w, 4 * CEILING);
  const before = w.cg.total(); const a = w.G.syncOnce({ paced: true }), b = w.G.syncOnce(); await a; const rb = await b;
  assert.notEqual(rb.skipped, true); assert.equal(rb.routes, 2); assert.ok(w.cg.total() > before);
});

test('9. a DEAD route is backed off, does not starve the live one, and is found again within the ceiling when it returns', async () => {
  // `retryMs: 1`: route-memory.mjs (on main) holds a route that did not answer for WALL-CLOCK time (its first wait is retryMs, or the pass interval), which a loop of fast passes never gets past.
  // That hold is main's own, and is not the pacer's: to test the pacer's bound (`ceiling`) alone, take it out, as main's own tests do.
  let dead = false; const w = await world({ pace: true, retryMs: 1, down: (u) => dead && u.endsWith(String(new URL(w2.url).port)) });
  const w2 = w.rs[1]; await settle(w, 2);
  dead = true; const before = w.cg.of(w.uris[1]).list;
  for (let i = 0; i < 40; i++) { if (i % 8 === 0) w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `d${i}` }); await w.pass(w.A); await w.pass(w.G); }
  assert.ok(values(w.G).includes('d32'), 'data still flowed over the live route');
  const during = w.cg.of(w.uris[1]).list - before; assert.ok(during <= 40 * 6 / 3, `the dead route was dialled ${during} times in 40 passes`);
  // main's hold is also never shorter than a few of the route's own answer times (hundreds of ms on a busy machine), so it is let run out first: a quiet pass takes almost no time by itself
  await new Promise((r) => setTimeout(r, 5000));
  dead = false; const at = w.cg.of(w.uris[1]).list; let n = 0; while (w.cg.of(w.uris[1]).list === at && n < 3 * CEILING) { await w.G.syncOnce({ paced: true }); n++; }
  assert.ok(n <= CEILING + 1, `found again after ${n} passes (ceiling ${CEILING})`);
});

test('10. a relay that takes every write and lists none stops being re-fed on every pass', async () => {
  const n = {};
  for (const pace of [false, true]) {
    let holeUri = null; const w = await world({ pace, hole: (u) => u === holeUri }); holeUri = w.uris[1];
    for (let i = 0; i < 3; i++) { w.A.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `h${i}` }); await w.pass(w.A); await w.pass(w.G); }
    await settle(w, 2 * CEILING); const before = w.ca.of(holeUri).put + w.cg.of(holeUri).put;
    for (let i = 0; i < 48; i++) { await w.pass(w.A); await w.pass(w.G); }
    n[pace] = w.ca.of(holeUri).put + w.cg.of(holeUri).put - before; assert.deepEqual(values(w.A), values(w.G));
  }
  console.log(`# silent-drop relay, 48 quiet passes on two devices: full ${n.false} re-sends, paced ${n.true}`);
  assert.ok(n.true * 4 <= n.false || n.false === 0, `paced ${n.true} vs full ${n.false}`);
});

test('11. a LIVE link (a phone beside this one) is never paced: while one is up, a paced pass is a full pass', async () => {
  const phone = memoryCarrier(); let near = false;
  const w = await world({ pace: true, live: async () => (near ? [{ uri: 'nearby:phone-1', carrier: phone }] : []) });
  await settle(w, 4 * CEILING);
  assert.equal((await w.G.syncOnce({ paced: true })).skipped, true, 'with no live link a quiet pass is skipped');
  near = true; const before = w.cg.total(); const r = await w.G.syncOnce({ paced: true });
  assert.notEqual(r.skipped, true, 'with a live link up it is not'); assert.ok(w.cg.total() > before, 'and it looked at the routes');
});
