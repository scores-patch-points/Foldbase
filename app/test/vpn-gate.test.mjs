// "Only sync while my VPN is on": a gate asked before each pass. Off, nothing is sent or fetched and the pass says why; on, it syncs as it always did.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });

test('with the gate shut a pass sends and fetches nothing and says it is paused; opened, the same device syncs, and the other device gets it', async () => {
  const relay = await startRelay(); relays.push(relay);
  const A = await open(), J = await open({ join: await A.share({ routes: [`relay:${relay.url}`] }) });
  let up = false; A.setGate(async () => up); A.append('ws+', { id: 'a1', name: 'SECRET one' }); await A.settle();
  const before = relay.store.size, off = await A.syncOnce(); assert.deepEqual([off.paused, off.error], [true, 'paused: not on your VPN']); assert.equal(relay.store.size, before, 'nothing went out');
  await J.syncOnce(); assert.ok(!J.view().some((e) => e.body && e.body.name === 'SECRET one'), 'and nothing arrived');
  up = true; const on = await A.syncOnce(); assert.equal(on && on.paused, undefined); await J.syncOnce(); assert.ok(J.view().some((e) => e.body && e.body.name === 'SECRET one'), 'the gate opened, so it synced');
  A.setGate(null); up = false; A.append('ws+', { id: 'a2', name: 'two' }); await A.settle(); await A.syncOnce(); await J.syncOnce(); assert.ok(J.view().some((e) => e.body && e.body.name === 'two'), 'with the gate removed it is as it was');
});

test('a gate that fails is a shut gate, not an open one', async () => {
  const relay = await startRelay(); relays.push(relay); const A = await open(); await A.share({ routes: [`relay:${relay.url}`] });
  A.setGate(async () => { throw new Error('could not check'); }); A.append('ws+', { id: 'a1', name: 'x' }); await A.settle(); const n = relay.store.size;
  const r = await A.syncOnce(); assert.equal(r.paused, true); assert.equal(relay.store.size, n);
});
