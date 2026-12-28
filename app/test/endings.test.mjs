// Who may end what (hyphae/endings.mjs), through the real engine and a real relay: devices that share a space, and what one of them can destroy on another.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { endings } from '../hyphae/endings.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) await s.syncOnce(); };
const put = async (s, text) => { const bytes = new TextEncoder().encode(text), hash = sha(bytes); s.blobs.put(hash, bytes, 'text/plain'); s.append('file+', { ws: 'w1', hash, name: `${text}.txt`, size: bytes.length, type: 'text/plain', at: 'now' }); await s.settle(); return hash; };
const fileIn = (s, hash) => s.viewAll().find((e) => e.op === 'file+' && e.body.hash === hash);
const end = async (s, id) => { s.append('tomb+', { of: id }); await s.settle(); await s.syncOnce(); };
const settleSweeps = async (...ss) => { for (const s of ss) await s.sweepTombstones(); };
const trio = async () => {
  const r = await startRelay(); relays.push(r);
  const routes = [`relay:${r.url}`], O = await open(), link = await O.share({ routes });
  const G = await open({ join: link }); await rounds(O, G);
  const K = await open({ join: link }); await rounds(O, G, K, O, G);
  return { O, G, K };
};

test('somebody with an edit link cannot destroy a file the owner added', async () => {
  const { O, G, K } = await trio();
  const hash = await put(O, 'the owners file'); await rounds(O, G, K);
  await end(G, fileIn(G, hash).id);
  await rounds(G, O, K); await settleSweeps(O, G, K);
  assert.ok(O.blobs.has(hash), 'the owner still has the bytes');
  assert.ok(fileIn(O, hash), 'and still sees the file');
  assert.ok(!O.viewAll().some((e) => e.op === 'tomb+'), 'the deletion is not in the owner view at all');
  assert.ok(!G.viewAll().some((e) => e.op === 'tomb+'), 'nor in the view of the device that wrote it');
  assert.ok(!K.viewAll().some((e) => e.op === 'tomb+'), 'nor in a third device');
});

test('nor anything else the owner wrote: a row is as safe as a file', async () => {
  const { O, G } = await trio();
  O.append('row+', { tb: 't1', id: 'r1', v: {} }); await O.settle(); await rounds(O, G);
  const row = G.viewAll().find((e) => e.op === 'row+');
  await end(G, row.id); await rounds(G, O);
  assert.ok(!O.viewAll().some((e) => e.op === 'tomb+'));
  assert.ok(O.viewAll().some((e) => e.op === 'row+'));
});

test('one guest cannot destroy what another guest added', async () => {
  const { O, G, K } = await trio();
  const hash = await put(K, 'the second guests file'); await rounds(K, O, G);
  await end(G, fileIn(G, hash).id); await rounds(G, O, K);
  assert.ok(!O.viewAll().some((e) => e.op === 'tomb+'));
  assert.ok(!K.viewAll().some((e) => e.op === 'tomb+'));
  await settleSweeps(O, K);
  assert.ok(K.blobs.has(hash));
});

// Since the security hardening a device let in by a link erases nothing at all (engine.mjs admission), not even what it added: endings.mjs's author rule stands behind that, and is tested on its own below.
test('a linked device cannot erase stored content, even what it added: the owner does not heed it and keeps the bytes', async () => {
  const { O, G } = await trio();
  const hash = await put(G, 'the guests own file'); await rounds(G, O);
  const id = fileIn(O, hash).id;
  await end(G, id); await rounds(G, O);
  assert.ok(!O.viewAll().some((e) => e.op === 'tomb+'), 'the owner does not heed it');
  await settleSweeps(O);
  assert.ok(O.blobs.has(hash), 'and the bytes are still there');
});

test('the owner can destroy their own file, on every device', async () => {
  const { O, G } = await trio();
  const hash = await put(O, 'owner deletes this'); await rounds(O, G);
  const id = fileIn(O, hash).id;
  await end(O, id); await rounds(O, G);
  assert.ok(G.viewAll().some((e) => e.op === 'tomb+' && e.body.of === id), 'the guest heeds it');
  await settleSweeps(O, G);
  assert.ok(!O.blobs.has(hash));
});

test('the owner can destroy what a guest added', async () => {
  const { O, G } = await trio();
  const hash = await put(G, 'the owner removes this'); await rounds(G, O);
  const id = fileIn(O, hash).id;
  await end(O, id); await rounds(O, G);
  assert.ok(G.viewAll().some((e) => e.op === 'tomb+' && e.body.of === id));
});

test('a space nobody else is in: deleting for good works at once, before anything is signed', async () => {
  const O = await open();
  const hash = await put(O, 'alone');
  O.append('tomb+', { of: fileIn(O, hash).id });
  assert.ok(O.viewAll().some((e) => e.op === 'tomb+'));
});

test('a linked device may bin what it added, which can be undone; it cannot bin what the owner added', async () => {
  const { O, G } = await trio();
  const owners = await put(O, 'the owners own'); await rounds(O, G);
  const own = await put(G, 'binned by its maker'); await rounds(G, O);
  const ownerId = fileIn(G, owners).id, ownId = fileIn(G, own).id;
  G.append('retract', { of: ownerId }); G.append('retract', { of: ownId }); await G.settle(); await rounds(G, O); await settleSweeps(O);
  const binned = new Set(O.viewAll().filter((e) => e.op === 'retract').map((e) => e.body.of));
  assert.ok(binned.has(ownId), 'its own: the owner heeds it');
  assert.ok(!binned.has(ownerId), 'the owner\'s: not taken');
  assert.ok(O.blobs.has(owners) && O.blobs.has(own), 'binning destroys nothing');
});

test('the rule on its own: unknown target, unsigned deletion and a vouching signature are all refused', () => {
  const of = { t: { id: 't' } };
  const heeded = endings({ get: (id) => of[id], authors: (e) => e.who || [], owners: () => new Map([['owner', 'o.']]) });
  const tomb = (who, target = 't') => ({ kind: 'tombstone', body: { of: target }, who });
  of.t.who = ['author'];
  assert.equal(heeded(tomb(['owner'])), true);
  assert.equal(heeded(tomb(['author'])), true);
  assert.equal(heeded(tomb(['stranger'])), false);
  assert.equal(heeded(tomb([])), false);
  assert.equal(heeded(tomb(['owner'], 'not-here-yet')), false);
  assert.equal(heeded({ kind: 'tombstone', body: {}, who: ['owner'] }), false);
  of.t.who = [];
  assert.equal(heeded(tomb(['stranger'])), false);
  assert.equal(heeded({ kind: 'row', body: {} }), true);
});
