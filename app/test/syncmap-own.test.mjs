// The Sync map lists the person's OWN devices: this one, and the mirrors the founder linked. A collaborator's device (it writes) is not listed, and a guest sees only itself.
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
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (x = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...x }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const pass = async (...ds) => { for (const d of ds) { await d.settle(); await d.syncOnce(); } };

test('the founder\'s map lists this device and its mirror, not the collaborator who writes; the collaborator\'s own map lists only itself', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const routes = [`relay:${relay.url}`];
  const A = await open(); A.append('ws+', { id: 'w0', name: 'start' });
  const link = await A.share({ routes }); await A.settle(); await A.syncOnce();
  const Z = await open({ join: link }), M = await open({ join: await A.mirrorLink({ routes }) });
  for (let i = 0; i < 3; i++) await pass(A, Z, M);
  Z.append('ws+', { id: 'wz', name: 'from the collaborator' });
  for (let i = 0; i < 3; i++) await pass(Z, A, M);

  const listed = A.devices(), mirror = listed.find((d) => d.mirror), writer = listed.find((d) => !d.mirror);
  assert.ok(mirror && writer, 'the founder has one mirror and one device that writes');
  const map = A.syncMap(), ids = map.devices.map((d) => d.device);
  assert.ok(ids.includes(map.self), 'this device');
  assert.ok(ids.includes(`guest.${mirror.id}`), 'its mirror');
  assert.ok(!ids.includes(`guest.${writer.id}`) && !JSON.stringify(map).includes(writer.id), 'the collaborator\'s device is neither a row nor named anywhere in the result');
  assert.equal(map.devices.find((d) => d.device === `guest.${mirror.id}`).level, 'mirror');
  assert.deepEqual(Z.syncMap().devices.map((d) => d.device), [Z.syncMap().self], 'a guest sees only itself');
});
