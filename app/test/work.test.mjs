// work.mjs: devices of one person doing work for each other, over a real relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serve, serveOnce, nodesFor, recordAsks } from '../infer.mjs';
import { sharedModels } from '../agent-door.mjs';
import { offers } from '../remote-chat.mjs';
import { doer, share, nameOf } from '../work.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [], stops = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const s of stops) s(); for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const written = []; recordAsks((x) => { written.push(x); });   // what is sent to another device is written down first, as the app does (infer.mjs)
async function pair() { const r = await startRelay({ port: 0 }); relays.push(r); const A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce(); return [A, await open({ join: link })]; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), how = { pollMs: 20, claimMs: 2000, waitMs: 20000 };
const square = (ms, ran = []) => ({ name: 'square', v: 1, ran, async run(n) { ran.push(n); await wait(ms); return { n, sq: n * n }; } });
const work = [...Array(12).keys()], want = work.map((n) => ({ n, sq: n * n }));
const trusted = (space, yes = true) => { space.trustsDevice = () => yes; return space; };   // who is trusted is the engine's, tested there

test('two devices share the work: every answer is right and in order, and both did some', async () => {
  const [A, G] = await pair(), there = square(5), who = {}; await serveOnce(A, { generate: doer([there]) });
  stops.push(serve(A, { generate: doer([there]), passMs: 20 }));
  assert.deepEqual(await share(trusted(G), square(150), work, { ...how, report: (w) => { who[w] = (who[w] || 0) + 1; } }), want);
  assert.ok(who.here > 0 && Object.keys(who).length === 2, JSON.stringify(who)); assert.ok(there.ran.length > 0);
});

test('nobody trusted, another version, or no one there: all of it is done here and nothing is written', async () => {
  const [A, G] = await pair(), there = square(0); await serveOnce(A, { generate: doer([there]) }); await G.syncOnce();
  assert.deepEqual(await share(trusted(G, false), square(0), work, how), want);
  assert.deepEqual(await share(trusted(G), { ...square(0), v: 2 }, work, how), want);
  assert.equal(there.ran.length, 0); assert.equal(G.view().filter((e) => e.op === 'infer+').length, 0);
});

test('a device that vanishes, or fails, holds nothing up: what it had is done here', async () => {
  const [A, G] = await pair(); await serveOnce(A, { generate: doer([square(0)]) });   // says it can, then never looks again
  const t = Date.now(); assert.deepEqual(await share(trusted(G), square(5), work, how), want); assert.ok(Date.now() - t < 10000);
  const [C, D] = await pair(), bad = { ...square(0), run() { throw new Error('broken'); } }; await serveOnce(C, { generate: doer([bad]) }); stops.push(serve(C, { generate: doer([bad]), passMs: 20 }));
  assert.deepEqual(await share(trusted(D), square(100), work, how), want);
});

test('what fails here is said; what is too long to send is done here; a stop stops', async () => {
  const [A, G] = await pair(); await serveOnce(A, { generate: doer([square(0)]) }); trusted(G);
  await assert.rejects(share(G, { name: 'square', v: 1, run() { throw new Error('broken'); } }, work, how), /broken/);
  assert.deepEqual(await share(G, { name: 'square', v: 1, run: (s) => s.length }, ['x'.repeat(70000)], how), [70000]);
  const c = new AbortController(); setTimeout(() => c.abort(), 50); await assert.rejects(share(G, square(30), work, { ...how, signal: c.signal }), (e) => e.code === 'ABORTED');
});

test('a device that only does work is never asked a question; one that does both keeps them apart', async () => {
  const [A, G] = await pair(), k = square(0); await serveOnce(A, { generate: doer([k]) });
  await assert.rejects(ask(G, { prompt: 'hello', ...how }), (e) => e.code === 'NO_NODE');
  const model = { def: 'tiny', async models() { return ['tiny']; }, async generate(r) { return { text: `said ${r.prompt}`, model: r.model }; } }, both = doer([k], model);
  await serveOnce(A, { generate: both }); await G.syncOnce(); assert.deepEqual([nodesFor(G)[0].def, nodesFor(G, nameOf(k)).length], ['tiny', 1]); assert.deepEqual([offers(G), sharedModels(G).map((m) => m.model)], [['tiny'], ['tiny']]);
  stops.push(serve(A, { generate: both, passMs: 20 })); assert.equal((await ask(G, { prompt: 'hello', ...how })).text, 'said hello'); assert.equal(k.ran.length, 0);
});
test('with nowhere to write it down, nothing is sent: it is all done here', async () => {
  const [A, G] = await pair(), there = square(0), here = square(0); await serveOnce(A, { generate: doer([there]) }); stops.push(serve(A, { generate: doer([there]), passMs: 20 }));
  recordAsks(null); try { assert.deepEqual(await share(trusted(G), here, work, how), want); } finally { recordAsks((x) => { written.push(x); }); }
  assert.equal(there.ran.length, 0); assert.equal(here.ran.length, work.length);
});
