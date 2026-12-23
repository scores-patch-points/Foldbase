// Attempts to BREAK the drill: relays that hang, error, forget or lie, not ones that close politely. EXPLORATORY: one machine, loopback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
const say = (s, name) => s.append('ws+', { id: name, name });
const has = (s, name) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === name);

/** one, two: relays. `how.one` is how the first misbehaves once set. */
async function world() {
  const one = await relay(), two = await relay(), how = { one: null };
  const adapters = { relay: (uri, spaceKey) => {
    const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }), bad = () => (uri.endsWith(one.url) ? how.one : null);
    const wrap = (op) => async (...a) => {
      const b = bad();
      if (b === 'error') throw Object.assign(new Error('500'), { status: 500 });
      if (b === 'forgot' && op === 'list') return [];
      if (b === 'forgot' && op === 'get') return null;
      if (b === 'lies' && op === 'putNew') return undefined;                // says stored, stores nothing
      if (b === 'garbage' && op === 'get') return new Uint8Array(64).fill(7);
      return c[op](...a);
    };
    return { ...c, list: wrap('list'), get: wrap('get'), putNew: wrap('putNew') };
  } };
  const open = async (extra = {}) => { const s = await openSpace({ name: 'h', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, adapters, ...extra }); opened.push(s); return s; };
  const A = await open(); say(A, 'start');
  const link = await A.share({ routes: [`relay:${one.url}`, `relay:${two.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link });
  const sync = async () => { for (let i = 0; i < 4; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); } };
  await sync();
  return { A, G, how, one, two, sync, link, open };
}

for (const b of ['error', 'forgot', 'lies', 'garbage']) {
  test(`first relay misbehaves (${b}): changes still cross both ways`, { timeout: 150_000 }, async () => {
    const w = await world(); w.how.one = b;
    say(w.A, 'from-a'); say(w.G, 'from-g'); const t0 = Date.now(); await w.sync();
    assert.ok(has(w.G, 'from-a'), 'G has A'); assert.ok(has(w.A, 'from-g'), 'A has G');
    console.log(`# ${b}: 8 sync passes took ${Date.now() - t0} ms`);
  });
}

// A real server, not a stand-in carrier: the request timeout under test lives in net.mjs, which a fake carrier would skip.
test('first relay accepts and never answers: changes still arrive by the other', { timeout: 150_000 }, async () => {
  const w = await world(), port = Number(new URL(w.one.url).port); await w.one.close();
  const hole = http.createServer(() => {}); await new Promise((r) => hole.listen(port, '127.0.0.1', r));
  try {
    say(w.A, 'from-a'); await w.A.settle(); await w.A.syncOnce(); await w.G.syncOnce();
    assert.ok(has(w.G, 'from-a'));
  } finally { hole.closeAllConnections(); hole.close(); }
});

test('a memory relay restarts EMPTY and the other dies: a device that comes later still gets everything', { timeout: 150_000 }, async () => {
  const w = await world(); say(w.A, 'kept'); await w.sync();
  w.how.one = 'forgot'; await w.sync(); w.how.one = null; await w.sync();   // the empty relay is refilled by the devices
  await w.two.close();
  const late = await w.open({ join: w.link }); for (let i = 0; i < 4; i++) { await w.A.syncOnce(); await late.syncOnce(); }
  assert.ok(has(late, 'kept'));
});
