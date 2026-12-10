// Pacing must not change what a device REPORTS about itself. A pass that looks at only some of the routes has to say what the whole set of routes says, not what the few it happened to
// visit say. Found by reading the engine diff (2026-12-10), then written as tests first. Real engines, real relays. Exploratory: small invented scenarios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const BASE = [['ws+', { id: 'w1', name: 'Shared work' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: 'start' } }]];
// a relay route that answers nothing while `isDown(uri)` says so
const downable = (isDown) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); const g = () => { if (isDown(uri)) throw new TypeError('fetch failed'); }; return { list: async () => { g(); return c.list(); }, get: async (n) => { g(); return c.get(n); }, putNew: async (n, b) => { g(); return c.putNew(n, b); } }; } });

// like `downable`, and where `ownOnly(uri)` says so, a route lists to this device ONLY the names this device put there itself: whatever anyone else (the founder) put there is invisible to it
const filtered = (isDown, ownOnly) => { const mine = new Map(); return { relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }), set = mine.get(uri) || mine.set(uri, new Set()).get(uri); const g = () => { if (isDown(uri)) throw new TypeError('fetch failed'); };
  return { list: async () => { g(); const r = await c.list(); return ownOnly(uri) ? r.filter((n) => set.has(n)) : r; }, get: async (n) => { g(); return c.get(n); }, putNew: async (n, b) => { g(); const x = await c.putNew(n, b); set.add(n); return x; } }; } }; };

// two relays, a founder A and a guest G. `downFor.A` and `downFor.G` say, per device, which routes answer nothing; `ownOnlyForG(uri)` hides the founder from G on that route.
async function two({ pace, downFor = {}, ownOnlyForG = () => false }) {
  const r1 = await startRelay({}), r2 = await startRelay({}); relays.push(r1, r2);
  const u1 = `relay:${r1.url}`, u2 = `relay:${r2.url}`, popts = pace ? true : false;
  const A = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, adapters: downable((u) => !!(downFor.A && downFor.A(u))), pace: popts }); opened.push(A);
  for (const [op, body] of BASE) A.append(op, body);
  const link = await A.share({ routes: [u1, u2] }); await A.settle();
  const G = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, adapters: filtered((u) => !!(downFor.G && downFor.G(u)), (u) => ownOnlyForG(u, { u1, u2 })), join: link, pace: popts }); opened.push(G);
  return { A, G, u1, u2 };
}
const write = (sp, v) => sp.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v });

test('12. a dead route that happens to be due ALONE is not reported as "every route failed" while another route is healthy', async () => {
  let dead = false, deadUri = null;
  const w = await two({ pace: true, downFor: { A: (u) => dead && u === deadUri, G: (u) => dead && u === deadUri } }); deadUri = w.u2;
  for (let i = 0; i < 3; i++) { await w.A.syncOnce({ paced: true }); await w.G.syncOnce({ paced: true }); }
  dead = true; const errors = [];
  for (let i = 0; i < 80; i++) {
    if (i % 5 === 0) write(w.A, `e${i}`);
    await w.A.syncOnce({ paced: true }); const r = await w.G.syncOnce({ paced: true }); if (r && r.error) errors.push(r.error);
  }
  assert.deepEqual([...new Set(errors)], [], 'the healthy route is enough: no error');
  assert.equal(w.G.report().share.error, null);
});

test('13. the same scenario with FULL passes never errors (the control: the false error is pacing\'s, not the scenario\'s)', async () => {
  let dead = false, deadUri = null;
  const w = await two({ pace: false, downFor: { A: (u) => dead && u === deadUri, G: (u) => dead && u === deadUri } }); deadUri = w.u2;
  for (let i = 0; i < 3; i++) { await w.A.syncOnce(); await w.G.syncOnce(); }
  dead = true; const errors = [];
  for (let i = 0; i < 20; i++) { if (i % 5 === 0) write(w.A, `e${i}`); await w.A.syncOnce(); const r = await w.G.syncOnce(); if (r && r.error) errors.push(r.error); }
  assert.deepEqual(errors, []);
});

test('14. when EVERY route is down the error is still reported, paced or not', async () => {
  let dead = false;
  const w = await two({ pace: true, downFor: { A: () => dead, G: () => dead } });
  for (let i = 0; i < 3; i++) { await w.A.syncOnce({ paced: true }); await w.G.syncOnce({ paced: true }); }
  dead = true; let seen = false;
  for (let i = 0; i < 40 && !seen; i++) { const r = await w.G.syncOnce({ paced: true }); if (r && r.error) seen = true; }
  assert.equal(seen, true, 'a device with no working route says so');
});

test('15. a guest is not told it is "alone" because a partial pass happened to visit only a route the founder is not visible on', async () => {
  // on route 2 the guest sees none of the founder's content; on route 1 it sees it all. A FULL pass hears the founder on route 1. A pass that visits only route 2 must not conclude "alone".
  const w = await two({ pace: true, ownOnlyForG: (u, r) => u === r.u2 });
  const flags = [];
  for (let i = 0; i < 80; i++) { if (i % 3 === 0) write(w.A, `a${i}`); await w.A.syncOnce({ paced: true }); await w.G.syncOnce({ paced: true }); flags.push(!!w.G.report().share.alone); }
  assert.equal(flags.includes(true), false, `the guest was told it was alone on ${flags.filter(Boolean).length} of ${flags.length} passes`);
});

test('15b. the control: with FULL passes the same guest is never told it is alone', async () => {
  const w = await two({ pace: false, ownOnlyForG: (u, r) => u === r.u2 });
  for (let i = 0; i < 12; i++) { if (i % 3 === 0) write(w.A, `a${i}`); await w.A.syncOnce(); await w.G.syncOnce(); assert.ok(!w.G.report().share.alone, `alone at pass ${i}`); }
});

test('16. and "alone" is still said when it is TRUE: a guest that can see nothing of the founder on any route, paced or not', async () => {
  for (const pace of [false, true]) {
    let hide = false; const w = await two({ pace, ownOnlyForG: () => hide }); hide = true; let told = false;   // the guest joined while it could see the founder; now it cannot
    for (let i = 0; i < 40 && !told; i++) { await w.G.syncOnce(pace ? { paced: true } : undefined); if (w.G.report().share.alone) told = true; }
    assert.equal(told, true, `a guest with nothing of the founder's is told so (paced: ${pace})`);
  }
});
