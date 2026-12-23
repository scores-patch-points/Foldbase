// push: a relay says "something new" over a WebSocket, and a device that hears it stops asking on the clock. Real engines and a real relay, over loopback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { watchRelay } from '../push-watch.mjs';
import { httpCarrier, newSpaceKey } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [];
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return false; await wait(10); } return true; };
const relay = async () => {
  const r = await startRelay({ port: 0 }), seen = { gets: 0 };
  r.server.prependListener('request', (q) => { if (q.method === 'GET') seen.gets++; });
  closers.push(() => r.close()); return { r, seen };
};
const open = async (extra) => { const s = await openSpace({ name: 'push', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, syncMs: 300, ...extra }); opened.push(s); return s; };
const has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);

test('a watcher hears about its own box only, and only with a pass', async () => {
  const { r } = await relay(), mine = newSpaceKey(), other = newSpaceKey();
  let heard = 0; const w = watchRelay(r.url, { spaceKey: mine, onNotice: () => heard++ }); closers.push(() => w.close());
  assert.ok(await until(() => w.live())); assert.equal(heard, 1, 'one look when it opens');
  await httpCarrier(r.url, { spaceKey: other }).putNew('a', new Uint8Array(3)); await wait(400);
  assert.equal(heard, 1, 'another space’s put says nothing');
  await httpCarrier(r.url, { spaceKey: mine }).putNew('b', new Uint8Array(3));
  assert.ok(await until(() => heard === 2));
  const bare = new WebSocket(r.url.replace('http', 'ws') + '/watch'), shut = new Promise((done) => { bare.onclose = done; });
  bare.onopen = () => bare.send(JSON.stringify({ pass: 'not a pass' }));
  await shut; assert.equal(r.push.watching(), 1);
});

test('two devices on a pushing relay stop asking while idle, and a change still crosses at once', async () => {
  const { r, seen } = await relay(), A = await open(); A.append('ws+', { id: 'a', name: 'a' });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link });
  assert.ok(await until(() => has(G, 'a')));
  await wait(3000); seen.gets = 0; await wait(3000);
  assert.ok(seen.gets <= 4, `idle: ${seen.gets} GETs in 3 s (polling at 300 ms would be about 20 or more)`);
  A.append('ws+', { id: 'b', name: 'b' });
  assert.ok(await until(() => has(G, 'b'), 3000));
});

test('a relay with no /watch is polled as before', async () => {
  const { r, seen } = await relay(); r.server.removeAllListeners('upgrade'); r.server.on('upgrade', (q, s) => s.destroy());
  const A = await open(); A.append('ws+', { id: 'a', name: 'a' });
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link }); assert.ok(await until(() => has(G, 'a')));
  seen.gets = 0; await wait(2000);
  assert.ok(seen.gets >= 6, `${seen.gets} GETs`);
  A.append('ws+', { id: 'b', name: 'b' }); assert.ok(await until(() => has(G, 'b'), 3000));
});

test('when the socket is lost the clock asks again', async () => {
  const { r, seen } = await relay(), A = await open(); A.append('ws+', { id: 'a', name: 'a' });
  await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  assert.ok(await until(() => r.push.watching() === 1)); await wait(1500);
  r.server.removeAllListeners('upgrade'); r.server.on('upgrade', (q, s) => s.destroy());
  r.push.hangUp(); await wait(500); seen.gets = 0; await wait(1500);
  assert.ok(seen.gets >= 3, `${seen.gets} GETs`);
});
