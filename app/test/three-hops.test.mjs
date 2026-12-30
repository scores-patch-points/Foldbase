// three-hops: A and C share no place. B is on both. What A writes reaches C, and back, through B: changes and a file's bytes. Two relays on this computer; no radio, no IPFS.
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
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close().catch(() => {}); });

test('a middle node passes on what the two ends cannot give each other', async () => {
  const one = await startRelay({ port: 0 }), two = await startRelay({ port: 0 }); relays.push(one, two);
  const open = async (x = {}) => { const s = await openSpace({ name: 'hops', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
  const A = await open(); A.append('ws+', { id: 'start', name: 'start' });
  await A.share({ routes: [`relay:${one.url}`] }); await A.settle(); await A.syncOnce();
  await A.addRoute(`relay:${two.url}`); await A.settle(); await A.syncOnce(); const late = await A.share();
  const Bee = await open({ join: late }), C = await open({ join: late });
  const round = async (...who) => { for (let i = 0; i < 4; i++) for (const s of who) { await s.settle(); await s.syncOnce(); } };
  await round(A, Bee, C);
  // from here each end sees one relay only: the other is taken away from it
  const cut = (url) => { const real = globalThis.fetch; return { run: async (f) => { globalThis.fetch = (u, o) => (String(u).startsWith(url) ? Promise.reject(new TypeError('cut')) : real(u, o)); try { await f(); } finally { globalThis.fetch = real; } } }; };
  const noTwo = cut(two.url), noOne = cut(one.url);
  A.append('ws+', { id: 'a', name: 'from a' });
  const bytes = new Uint8Array([1, 2, 3, 4]), hash = 'a'.repeat(64); await A.blobs.put(hash, bytes, 'application/octet-stream'); A.append('file+', { ws: 'start', hash, name: 'x', size: 4 });
  await noTwo.run(() => round(A));
  await round(Bee);
  await noOne.run(() => round(C));
  assert.ok(C.viewAll().some((e) => e.op === 'ws+' && e.body.id === 'a'), 'the change crossed');
  assert.ok(C.viewAll().some((e) => e.op === 'file+' && e.body.hash === hash), 'the file is listed');
  C.append('ws+', { id: 'c', name: 'from c' });
  await noOne.run(() => round(C)); await round(Bee); await noTwo.run(() => round(A));
  assert.ok(A.viewAll().some((e) => e.op === 'ws+' && e.body.id === 'c'), 'and back');
});
