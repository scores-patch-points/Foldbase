// Sync through hops: devices that can each reach only their neighbours still carry a change the whole way, because a device that holds two routes passes
// what it gets from one onto the other ("every route ends up holding everything"). Z reaches relay 1 only, B relays 1 and 2, A relays 2 and 3, G relay 3 only:
// nothing but the devices in between can take a change from Z to G. This is not internet access for Z: it is the space's sealed log crossing the chain.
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
const names = (d) => d.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

test('a change crosses a chain of devices that can each reach only their neighbours, in both directions, and not without them', async () => {
  const [R1, R2, R3] = [await startRelay({ port: 0 }), await startRelay({ port: 0 }), await startRelay({ port: 0 })]; relays.push(R1, R2, R3);
  const A = await open(); A.append('ws+', { id: 'w0', name: 'start' });
  const link = await A.share({ routes: [R1, R2, R3].map((r) => `relay:${r.url}`) }); await A.settle(); await A.syncOnce();
  const Z = await open({ join: link }), Bd = await open({ join: link }), G = await open({ join: link });
  for (let i = 0; i < 2; i++) await pass(A, Z, Bd, G);   // they all met while everything was reachable
  const drop = async (d, ...rs) => { for (const r of rs) await d.removeRoute(`relay:${r.url}`); };
  await drop(A, R1); await drop(Z, R2, R3); await drop(Bd, R3); await drop(G, R1, R2);
  const reach = (d) => d.routeList().length;
  assert.deepEqual([Z, Bd, A, G].map(reach), [1, 2, 2, 1], 'each device reaches only its neighbours');

  Z.append('ws+', { id: 'wz', name: 'written on Z' });
  await pass(Z); await pass(G);
  assert.ok(!names(G).includes('written on Z'), 'control: with no one in between it does not arrive');
  await pass(Bd); await pass(A); await pass(G);
  assert.ok(names(G).includes('written on Z'), 'B takes it from relay 1 to relay 2, A from 2 to 3, G reads 3');

  G.append('ws+', { id: 'wg', name: 'written on G' });
  await pass(G, A, Bd, Z);
  assert.ok(names(Z).includes('written on G'), 'and the way back');
});

test('without the device in the middle the two ends never meet, and when it returns they do', async () => {
  const [R1, R2] = [await startRelay({ port: 0 }), await startRelay({ port: 0 })]; relays.push(R1, R2);
  const A = await open(); const link = await A.share({ routes: [R1, R2].map((r) => `relay:${r.url}`) }); await A.settle(); await A.syncOnce();
  const Z = await open({ join: link }), Mid = await open({ join: link }), G = await open({ join: link });
  for (let i = 0; i < 2; i++) await pass(A, Z, Mid, G);
  await A.removeRoute(`relay:${R2.url}`); await Z.removeRoute(`relay:${R2.url}`); await G.removeRoute(`relay:${R1.url}`);   // Z and A reach 1, G reaches 2, Mid reaches both
  Z.append('ws+', { id: 'wz', name: 'from Z' });
  await pass(Z, A, G);
  assert.ok(!names(G).includes('from Z'), 'no hop device has passed: G cannot have it');
  await pass(Mid); await pass(G);
  assert.ok(names(G).includes('from Z'), 'the hop device passes it on');
});
