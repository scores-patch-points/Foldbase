import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

test('a kept device still writes after two removals, and old writing still counts', async (t) => {
  const opened = [];
  t.after(() => { for (const x of opened) { try { x.close(); } catch {} } server.closeAllConnections(); server.close(); });
  const relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
  const open = async (o = {}) => { const x = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(x); return x; };
  const round = async (...xs) => { for (let n = 0; n < 2; n++) for (const x of xs) { await x.settle(); await x.syncOnce(); } };
  const F = await open(); F.append('ws+', { id: 'a', name: 'one' });
  const link = await F.share({ routes: [`relay:${relay}`] });
  const G = await open({ join: link }), H = await open({ join: link }), I2 = await open({ join: link });
  await round(F, G, H, I2);
  G.append('ws+', { id: 'g1', name: 'kept first' }); H.append('ws+', { id: 'h1', name: 'removed one' }); I2.append('ws+', { id: 'i1', name: 'removed two' });
  await round(G, H, I2, F);
  const pubFor = (text) => { const w = F.view().find((e) => e.body?.name === text).writer; return F.devices().find((d) => w.includes(d.id)).pub; };
  const g = pubFor('kept first'), h = pubFor('removed one'), i = pubFor('removed two');
  await F.removeDevices([h]); await round(F, G, I2);
  await F.removeDevices([i]); await round(F, G);      // the kept device is re-approved a second time, identically
  G.append('ws+', { id: 'g2', name: 'kept after two' }); await round(G, F);
  const names = F.view().map((e) => e.body?.name);
  for (const n of ['kept first', 'removed one', 'removed two', 'kept after two']) assert.ok(names.includes(n), n);
  assert.deepEqual(F.devices().map((d) => d.pub), [g]);
});
