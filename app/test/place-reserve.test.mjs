// The reserve has a caller: taking a place off a space is a host being reclaimed, and a file that would be left with one copy goes to a place held in reserve (app/redundancy.mjs, engine.mjs removeRoute).
// Over the REAL engine and in-process stand-in places; redundancy.test.mjs holds the organ's escape on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { makeReserve } from '../commons-fdic.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
test.after(() => { for (const sp of opened) { try { sp.close(); } catch (e) { /* closed */ } } });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
function place() {
  const store = new Map(), state = { refuseFiles: false };
  return { store, state, carrier: {
    async list() { return [...store.keys()]; },
    async get(n) { return store.has(n) ? store.get(n).slice() : null; },
    async putNew(n, b) { if (state.refuseFiles && n.startsWith('blob/')) throw Object.assign(new Error('full'), { status: 507 }); if (store.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); store.set(n, b.slice()); },
  } };
}
const U = (owner) => `mailbox:https://box.${owner}.example#t`;
const OWNERS = ['alpha', 'beta', 'gamma'];
async function world({ b = mk(), places = new Map(OWNERS.map((o) => [U(o), place()])) } = {}) {
  const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, syncMs: 3_600_000, redundancy: true, adapters: { mailbox: (uri) => places.get(uri)?.carrier || null } });
  opened.push(sp);
  return { sp, b, places };
}
const settle = async (sp) => { await sp.settle(); await sp.syncOnce(); await sp.redundancy.settled(); };
/** a space at three owners, holding one file the person chose to keep at alpha and beta only: two copies, and nothing at gamma */
async function chosen() {
  const w = await world(), { sp } = w;
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: OWNERS.map(U) }); await settle(sp);
  const bytes = new Uint8Array(4000).map((_, i) => (i * 3 + 1) & 255), hash = sha(bytes), id = (o) => sp.nodes().find((n) => n.uri === U(o)).id;
  sp.keepAt(hash, [sp.nodeId, id('alpha'), id('beta')]);
  sp.blobs.put(hash, bytes, 'application/octet-stream');
  sp.append('file+', { ws: 'w1', hash, name: 'deeds.pdf', size: bytes.length, type: 'application/pdf' });
  await settle(sp); await settle(sp);
  return { ...w, hash, at: async () => ((await sp.locations())[hash] || []).slice().sort() };
}

test('1. taking a place off would leave a file with one copy: the place held in reserve takes it, and the draw is on the books', async () => {
  const { sp, hash, at } = await chosen();
  assert.deepEqual(await at(), [U('alpha'), U('beta')].sort());
  await sp.redundancy.pledge(U('gamma'));
  assert.deepEqual(sp.redundancy.summary().reserve.places, [U('gamma')]);
  assert.deepEqual(await at(), [U('alpha'), U('beta')].sort(), 'holding a place in reserve copies nothing by itself');
  await sp.removeRoute(U('alpha'));
  assert.deepEqual(await at(), [U('beta'), U('gamma')].sort(), 'beta still has it, and now so does the reserve');
  const draws = sp.redundancy.audit().ledger.filter((l) => l.kind === 'draw');
  assert.deepEqual(draws.map((l) => [l.uri, l.file, l.ok, l.overrodePin]), [[U('gamma'), hash, true, true]], 'one draw, past the person\'s choice of places because one of those is gone, and it says so');
  assert.deepEqual(sp.redundancy.summary().single, []);
});

test('2. the control: with nothing in reserve the same removal leaves one copy, and the person can see that it has', async () => {
  const { sp, at } = await chosen();
  await sp.removeRoute(U('alpha'));
  assert.deepEqual(await at(), [U('beta')]);
  assert.deepEqual(sp.redundancy.summary().single.map((f) => [f.name, f.operators]), [['deeds.pdf', ['beta.example']]]);
});

test('3. a file that would still have two copies draws nothing', async () => {
  const w = await world(), { sp } = w;
  sp.append('ws+', { id: 'w1', name: 'S' });
  await sp.share({ routes: OWNERS.map(U) }); await settle(sp);
  const bytes = new Uint8Array(900).fill(7), hash = sha(bytes);
  sp.blobs.put(hash, bytes, 'x'); sp.append('file+', { ws: 'w1', hash, name: 'wide.bin', size: 900, type: 'x' });
  await settle(sp); await settle(sp);
  assert.equal((await sp.locations())[hash].length, 3);
  await sp.redundancy.pledge(U('gamma'));
  await sp.removeRoute(U('alpha'));
  assert.equal(sp.redundancy.audit().ledger.filter((l) => l.kind === 'draw').length, 0);
});

test('4. a reserve that will not take the file is said on the books, and the file is still shown as having one copy', async () => {
  const { sp, places, at } = await chosen();
  await sp.redundancy.pledge(U('gamma'));
  places.get(U('gamma')).state.refuseFiles = true;
  await sp.removeRoute(U('alpha'));
  assert.deepEqual(await at(), [U('beta')]);
  const l = sp.redundancy.audit().ledger;
  assert.ok(l.some((x) => x.kind === 'draw-failed' && x.uri === U('gamma')) && !l.some((x) => x.kind === 'draw'));
  assert.deepEqual(sp.redundancy.summary().single.map((f) => f.name), ['deeds.pdf']);
});

test('5. a place taken off and added back is no longer counted as gone', async () => {
  const { sp } = await chosen();
  await sp.removeRoute(U('alpha'));
  assert.deepEqual(sp.redundancy.summary().leaving, [U('alpha')]);
  await sp.addRoute(U('alpha')); await sp.redundancy.settled();
  assert.deepEqual(sp.redundancy.summary().leaving, []);
});

test('6. taking a place out of the reserve takes it out, across a restart too; what was drawn stays on the books', async () => {
  const saved = await chosen(), { sp } = saved;
  await sp.redundancy.pledge(U('gamma'));
  assert.equal(await sp.redundancy.unpledge(U('gamma')), true);
  assert.equal(await sp.redundancy.unpledge(U('gamma')), false);
  await sp.removeRoute(U('alpha'));
  assert.equal(sp.redundancy.audit().ledger.filter((x) => x.kind === 'draw').length, 0);
  await sp.settle(); sp.close();
  const again = await world({ b: saved.b, places: saved.places });
  await again.sp.redundancy.check();
  assert.deepEqual(again.sp.redundancy.summary().reserve.places, []);
  assert.deepEqual(again.sp.redundancy.audit().ledger.filter((x) => x.kind === 'pledge' || x.kind === 'unpledge').map((x) => x.kind), ['pledge', 'unpledge']);
  const r = makeReserve(); r.pledge('a', 'me', 100); r.draw('a', 'f', 10);
  assert.equal(r.release('a'), true); assert.deepEqual(r.audit().pledged, []); assert.equal(r.audit().draws.length, 1);
});

test('7. the page has the one control for it, out of the way with the other rare options', () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.equal(page.split('Hold a place in reserve').length - 1, 1);
  assert.ok(page.includes("h+=vReserve(L)+'</details>';}"), 'inside "More places to keep a copy"');
  assert.ok(page.includes('await R.pledge(r.uri);else await R.unpledge(r.uri)'));
});
