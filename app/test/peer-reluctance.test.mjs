// The engine feeds verifyAccess into per-peer reluctance on every recompute.
// Falsifier: a member writes (counts); the founder revokes just their grant (not full removal); on the next verify the member's entries stop counting
// (signer not authorized: a bad reason, not a neutral one like unsigned); the founder's reluctance for that writer rises, while a healthy peer stays eager.
// Nothing is woven for the reluctance itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close().catch(() => {}); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', backend: mk().backend, blobBackend: mk().blobBackend, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
const sync = async (...s) => { for (const x of s) { await x.settle(); await x.syncOnce(); } };

test('revoking a grant makes that writer’s entries stop counting, and reluctance rises for that writer only', async () => {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const F = await open(); F.append('ws+', { id: 'w1', name: 'W' }); await F.settle();
  const link = await F.share({ routes: [`relay:${r.url}`] }); await F.settle(); await F.syncOnce();
  const G = await open({ join: link }); const H = await open({ join: link }); await sync(F, G, H);
  G.append('ws+', { id: 'g1', name: 'G1' }); H.append('ws+', { id: 'h1', name: 'H1' }); await sync(G, H, F);
  const g1 = core.entries(F._handle).find((e) => e.kind === 'ws' && e.body.id === 'g1');
  assert.ok(g1, 'control: the entry arrived');
  assert.ok(F.viewAll().some((e) => e.id === g1.id && e.ok), 'control: the member counts before revocation');
  const Gw = g1.by;
  const cap = core.entries(F._handle).find((e) => e.kind === 'capability' && e.body && e.body.subject === G.devicePub);
  assert.ok(cap, 'control: the member holds a grant');
  assert.equal(F._peerReluctance.level(Gw), 0, 'control: no reluctance while counting');
  await F.security.revoke(cap.id, 'test revoke'); await sync(F, G, H); F.verify();
  assert.equal(F.viewAll().some((e) => e.id === g1.id), false, 'the revoked entry leaves the view (refused, not counted)');
  const why = F.verify().uncounted.find((u) => u.id === g1.id);
  assert.ok(why && /not authorized|bad signature|revoked|unauthorized/i.test(why.why), `it fails for a bad reason, not a neutral one: ${why && why.why}`);
  assert.ok(F._peerReluctance.level(Gw) > 0, 'the founder backs off from the revoked writer');
  const h1 = core.entries(F._handle).find((e) => e.kind === 'ws' && e.body.id === 'h1');
  assert.ok(h1 && F.viewAll().some((e) => e.id === h1.id && e.ok));
  assert.equal(F._peerReluctance.level(h1.by), 0, 'a healthy peer stays eager');
});
