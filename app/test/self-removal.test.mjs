// Self-removal, from ants: a node that judges ITSELF compromised withdraws (stops syncing/serving, keeps secrets, reversible) or kills itself
// (destroys its keys, irreversible). No one decides about another; the trigger is local (selfTest fails, or a contradiction proves the key is stolen).
// Falsifiers: a withdrawn node sends nothing and receives nothing, and resumes when told; a killed node cannot sign or sync, and reopening makes a stranger;
// a healthy node is unaffected, and no entry is woven by any of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}, b = mk()) => { const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
const sync = async (...s) => { for (const x of s) { await x.settle(); await x.syncOnce(); } };

async function pair() {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'w1', name: 'W' }); await A.settle();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link }); await sync(A, G);
  return { A, G };
}
const has = (sp, id) => sp.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);
const ws = (sp, id, name = id) => sp.append('ws+', { id, name });

test('1. a withdrawn node sends nothing: it appends, withdraws, syncs to no effect, and the peer does not get it until it resumes', async () => {
  const { A, G } = await pair();
  ws(A, 'before'); await sync(A, G);
  assert.ok(has(G, 'before'), 'control: sync works before withdrawal');
  ws(A, 'held'); await A.settle();
  const w = A.withdrawSelf('sick'); assert.equal(w.ok, true);
  const r = await A.syncOnce();
  assert.equal(r.withdrawn, true, 'a withdrawn sync is a no-op that says so');
  assert.equal(r.published, 0); assert.equal(r.fetched, 0);
  await G.syncOnce();
  assert.equal(has(G, 'held'), false, 'the peer does not get what the withdrawn node never sent');
  const back = A.resumeSelf(); assert.equal(back.ok, true); assert.equal(back.resumed, true);
  await sync(A, G);
  assert.ok(has(G, 'held'), 'resumed: the held entry syncs');
});

test('2. a withdrawn node receives nothing: the peer writes and shares it, the withdrawn node syncs to no effect, and gets it after resume', async () => {
  const { A, G } = await pair();
  ws(G, 'later'); await G.settle(); await G.syncOnce();
  A.withdrawSelf('sick'); await A.syncOnce();
  assert.equal(has(A, 'later'), false, 'a withdrawn sync takes nothing in');
  A.resumeSelf(); await sync(A, G);
  assert.ok(has(A, 'later'), 'resumed: it catches up');
});

test('3. a killed node cannot sign, sync or unseal, and reopening the same store makes a stranger', async () => {
  const bA = mk();
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open({}, bA); A.append('ws+', { id: 'w1', name: 'W' }); await A.settle();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link }); await sync(A, G);
  const oldPub = A.devicePub;
  ws(A, 'mine'); await sync(A, G);
  assert.ok(has(G, 'mine'));
  const k = await A.killSelf('key stolen');
  assert.equal(k.ok, true);
  assert.throws(() => A.append('ws+', { id: 'after', name: 'x' }), (e) => e && e.code === 'DEAD', 'append refuses: a dead device writes nothing as itself');
  const s = await A.syncOnce();
  assert.equal(s.withdrawn, true, 'sync is a no-op');
  await assert.rejects(A.openSealed({ eph: '00'.repeat(65), iv: '00'.repeat(12), ct: '00' }), (e) => e && e.code === 'DEAD', 'sealed messages do not open');
  A.close(); opened.splice(opened.indexOf(A), 1);
  const A2 = await open({}, bA);
  assert.notEqual(A2.devicePub, oldPub, 'reopening the same store makes a stranger: the old keys were shredded');
  assert.ok(!A2.viewAll().some((e) => e.by === oldPub && e.op === 'ws+' && e.body.id === 'after'), 'and nothing new was written as the old identity');
});

test('4. positive control: a healthy node that never withdraws syncs both ways', async () => {
  const { A, G } = await pair();
  ws(A, 'a1'); ws(G, 'g1'); await sync(A, G); await sync(G, A);
  assert.ok(has(G, 'a1') && has(A, 'g1'));
});
