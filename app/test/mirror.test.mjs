// A mirror receives the space and can change nothing, even with a modified client holding everything its link gave it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

test('a mirror sees changes live, cannot write, and cannot talk its way into writing', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const F = await openSpace({ name: 'home', ...mk(), cells, autosync: false }); opened.push(F);
  F.append('ws+', { id: 'w1', name: 'first' });
  const link = await F.mirrorLink({ routes: [`relay:${base}`] });
  assert.ok(link.startsWith('eodb-join:3:'));
  const M = await openSpace({ name: 'home', ...mk(), cells, autosync: false, join: link }); opened.push(M);
  assert.equal(M.mirror, true);
  assert.deepEqual(names(M), ['first']);
  F.append('ws+', { id: 'w2', name: 'second' }); await F.settle(); await F.syncOnce(); await M.syncOnce();
  assert.deepEqual(names(M), ['first', 'second']);
  assert.throws(() => M.append('ws+', { id: 'x', name: 'nope' }), /mirror/);

  // a modified client: it tries to grant itself write rights with the invite key, then writes and publishes
  const inv = A.parseInvite(parseJoin(link).invite), key = I.keyFromSeed(inv.seed), me = I.generateKey();
  A.grantCap(M._handle, key, { subject: me.pub, writer: `${M._handle.writer}`, scope: '*', rights: ['read', 'write'] });
  core.weave(M._handle, { cell: 'INS·Figure', kind: 'ws', addr: 'ws:evil', body: { id: 'evil', name: 'forged' } });
  I.signNew(M._handle, me);
  const relay = N.sealedCarrier(N.httpCarrier(base, { spaceKey: parseJoin(link).key }), await N.importKey(parseJoin(link).key));
  const sent = await C.publish(M._handle, relay);
  assert.ok(sent.published > 0, 'the forged entries did reach the relay');
  await F.syncOnce();
  assert.ok(!names(F).includes('forged'), 'the founder refuses what a mirror wrote');
});

test('a full link still makes a device that can write', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const F = await openSpace({ name: 'two', ...mk(), cells, autosync: false }); opened.push(F);
  const G = await openSpace({ name: 'two', ...mk(), cells, autosync: false, join: await F.share({ routes: [`relay:${base}`] }) }); opened.push(G);
  assert.equal(G.mirror, false);
  G.append('ws+', { id: 'g', name: 'from guest' }); await G.settle(); await G.syncOnce(); await F.syncOnce();
  assert.ok(names(F).includes('from guest'));
});
