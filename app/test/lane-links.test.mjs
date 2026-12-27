// Two devices connected straight to each other, with places so slow that a full pass takes many seconds: a change crosses by the connection at once, beside the pass, and is not put at a place while
// every device has it (peers-first.mjs). Real engines, real relays behind a slow front; the browser's peer connection is stood in for (rtc-standin.mjs).
// What would show it wrong: a change that waits for the pass under way, or for the time a place is made to wait.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const until = async (f, ms) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return Infinity; await wait(10); } return Date.now() - t; };
const open = async (x) => { const s = await openSpace({ name: 'lane', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, rtc: { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] }, ...x }); opened.push(s); return s; };
const has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);
async function place() {
  const r = await startRelay({ port: 0 }), how = { ms: 0 };
  const front = http.createServer((q, a) => { const parts = []; q.on('data', (d) => parts.push(d)); q.on('end', () => setTimeout(() => { const go = http.request(r.url + q.url, { method: q.method, headers: q.headers }, (from) => { a.writeHead(from.statusCode, from.headers); from.pipe(a); }); go.on('error', () => a.destroy()); go.end(Buffer.concat(parts)); }, how.ms)); });
  await new Promise((ok) => front.listen(0, '127.0.0.1', ok)); closers.push(async () => { front.closeAllConnections(); front.close(); await r.close(); });
  return { uri: `relay:http://127.0.0.1:${front.address().port}`, how, relay: r };
}

test('connected straight, with every place slow: a change crosses at once, both ways, and everything is sent in the end', { timeout: 200_000 }, async () => {
  const places = [await place(), await place()], A = await open(); A.append('ws+', { id: 'first', name: 'first' });
  const link = await A.share({ routes: places.map((p) => p.uri), edit: true }); await A.settle(); const G = await open({ join: link });
  await A.setDirect(true); await G.setDirect(true);
  assert.ok(await until(() => has(G, 'first') && A.directPeers().length && G.directPeers().length, 60_000) < Infinity, 'joined, and connected straight');
  await wait(3000); for (const p of places) p.how.ms = 3000; await wait(3000);
  const times = [];
  for (let i = 0; i < 4; i++) for (const [from, to] of [[A, G], [G, A]]) { const id = `n${i}${from === A ? 'a' : 'g'}`; from.append('ws+', { id, name: id }); times.push(await until(() => has(to, id), 30_000)); await wait(400); }
  console.log('   ms to cross by the connection:', times.join(', '));
  const sorted = [...times].sort((a, b) => a - b); assert.ok(sorted[4] < 1500 && sorted[7] < 4000, `at once: ${times}`);
  for (const p of places) p.how.ms = 0;
  assert.ok(await until(() => A.report().share.pending === 0 && G.report().share.pending === 0, 60_000) < Infinity, 'both say all is sent');
});
