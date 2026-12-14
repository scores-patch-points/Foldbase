// Removing a device: it gets nothing new, nothing it sends counts, those who stay carry on, and it cannot talk its way back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = []; let base;
const open = async (o = {}, b = mk()) => { const s = await openSpace({ name: 'home', ...b, cells, autosync: false, ...o }); opened.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const sync = async (...all) => { for (const s of all) { await s.settle(); await s.syncOnce(); } };
const add = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

test('a removed device is out; the others and a later one carry on', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  const routes = [`relay:${base}`], fb = mk(), F = await open({}, fb); add(F, 'start');
  const link = await F.share({ routes }), mlink = await F.mirrorLink({ routes });
  const keepBox = mk(), K = await open({ join: link }, keepBox), L = await open({ join: link }), M = await open({ join: mlink });
  add(L, 'from lost'); await sync(K, L, M, F, K, L, M, F);
  assert.equal(F.devices().length, 3); assert.ok(F.devices().every((d) => d.ready), 'every device can receive a key');
  const lost = F.devices().find((d) => d.pub === L.devicePub);
  assert.deepEqual(await F.removeDevices([lost.pub]), { removed: 1, kept: 2, relocked: [], relockSkipped: 0 });
  add(F, 'after removal'); await sync(F); await sync(K, M, K, M); await sync(L, L);
  for (const s of [K, M]) assert.ok(names(s).includes('after removal'), 'those who stay receive new work');
  assert.ok(!names(L).includes('after removal')); assert.equal(L.report().share.removed, true);
  add(K, 'kept still writes'); await sync(K, F, M); assert.ok(names(F).includes('kept still writes') && names(M).includes('kept still writes'));
  assert.ok(names(F).includes('from lost'), 'what it wrote while it belonged stays');

  // the lost device is modified: it tries to write with its old key, and to grant a new identity with the invite it still has
  const old = parseJoin(link), inv = A.parseInvite(old.invite), me = I.generateKey(), K0 = N.sealedCarrier(N.httpCarrier(base, { spaceKey: old.key }), await N.importKey(old.key));
  A.grantCap(L._handle, I.keyFromSeed(inv.seed), { subject: me.pub, writer: L._handle.writer, scope: '*', rights: ['read', 'write'] });
  core.weave(L._handle, { cell: 'INS·Figure', kind: 'ws', addr: 'ws:evil', body: { id: 'evil', name: 'forged' } }); I.signNew(L._handle, me); await C.publish(L._handle, K0);
  await sync(F, K); assert.ok(!names(F).includes('forged') && !names(K).includes('forged'));
  const seen = []; for (const n of await K0.list()) { const b = await K0.get(n); if (b) seen.push(Buffer.from(b).toString('utf8')); }
  assert.ok(!seen.join('').includes('after removal'), 'nothing new is readable with the old key');
  await assert.rejects(open({ join: link }).then((s) => { if (names(s).includes('after removal')) return s; throw new Error('old link shows nothing new'); }), /old link|shared space/);

  // a device added afterwards gets the whole history, including what the removed one had written
  const link2 = await F.share({ routes }); assert.notEqual(parseJoin(link2).key, old.key);
  const N2 = await open({ join: link2 }); await sync(N2);
  for (const n of ['start', 'from lost', 'after removal', 'kept still writes']) assert.ok(names(N2).includes(n), n);
  assert.equal(N2.report().share.removed, false);

  // state survives a reload on both sides
  K.close(); const K2 = await open({ tab: 'again' }, keepBox); add(F, 'later'); await sync(F, K2, K2); assert.ok(names(K2).includes('later'));
});

test('a device that was offline during the change catches up, and stopping stays stopped', async () => {
  const routes = [`relay:${base}`], fb = mk(), F = await open({ name: 'two' }, fb); add(F, 'a');
  const link = await F.share({ routes }), sb = mk(), S = await open({ name: 'two', join: link }, sb), G = await open({ name: 'two', join: link }); await sync(S, G, F, S, G, F);
  await F.removeDevices([G.devicePub]); add(F, 'while away'); await sync(F);
  await sync(S, S, S); assert.ok(names(S).includes('while away'));
  assert.deepEqual(await F.stopSharing(), { removed: 1, kept: 0, relocked: [], relockSkipped: 0 }); assert.equal(F.sharing, false);
  add(F, 'private again'); await sync(F, S, S); assert.equal(S.report().share.removed, true); assert.ok(!names(S).includes('private again'));
  F.close(); const F2 = await open({ name: 'two' }, fb); assert.equal(F2.sharing, false, 'reopening does not make a new invitation');
});

test('a share link that was turned off stays off, even when its holder copies the grant back', async () => {
  const routes = [`relay:${base}`], F = await open({ name: 'off' }); add(F, 'before');
  const link = await F.share({ routes }), invite = core.entries(F._handle).find((e) => e.kind === 'capability' && e.body.writer === 'guest.*');
  await F.unshare();   // the link's grant is revoked; unlike removing a device, the space key stays, so the holder can still sync
  const L = await open({ name: 'off', join: link }); await sync(L);
  assert.ok(names(L).includes('before'), 'control: the old link still reaches the space');
  core.weave(L._handle, { cell: 'DEF·Pattern', kind: 'capability', addr: 'capability:copied', body: invite.body });   // takes no key
  add(L, 'forged'); await sync(L); await F.settle();
  const got = await F.syncOnce();
  assert.ok(!names(F).includes('forged'), 'what it writes is not accepted');
  assert.ok(got.quarantined > 0, 'control: what it wrote did arrive, and was held back');
});
