// SENDING OVER SEVERAL RELAYS (route-trails.mjs, engine sendNow): one that is full, slow or silent holds up nobody else; a full one is asked once, left alone for a while, and found again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { makeConnect } from '../connect.mjs';
import { NEAR } from '../route-trails.mjs';

install();
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));

/** a relay behind a front that can be made 'ok', 'full' (no large puts), 'slow' or 'silent' */
async function fronted() {
  const relay = await startRelay({ port: 0 }), at = new URL(relay.url), front = { mode: 'ok', refused: [] };
  const server = http.createServer((req, res) => {
    if (front.mode === 'silent') return;
    const pass = () => { const up = http.request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); up.on('error', () => res.destroy()); req.pipe(up); };
    if (front.mode === 'full' && req.method === 'PUT' && Number(req.headers['content-length']) > 100_000) { front.refused.push(Number(req.headers['content-length'])); req.resume(); res.writeHead(507, { 'access-control-allow-origin': '*' }); return res.end('it has no more room for files of this Foldbase'); }
    if (front.mode === 'slow') return setTimeout(pass, 2500);
    pass();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  front.route = `relay:http://127.0.0.1:${server.address().port}`;
  front.close = async () => { server.closeAllConnections(); server.close(); await relay.close(); };
  return front;
}

test('a send is done when one relay has it: full, slow and silent ones hold up nothing, and a full one is not sent the next file', { timeout: 120_000 }, async () => {
  const [full, slow, silent, good] = await Promise.all([fronted(), fronted(), fronted(), fronted()]), routes = [good, full, slow, silent].map((f) => f.route), opened = [], made = [];
  const open = async (o) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, rtc: { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] }, ...o }); opened.push(s); return s; };
  const device = async () => {
    const main = await open({}), stores = new Map(); let state = null;
    const openLink = async (name, more = {}) => { if (!stores.has(name)) stores.set(name, { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }); const { pass, ...rest } = more; return open({ name, ...stores.get(name), ...rest }); };
    const C = makeConnect({ main, openLink, routes, waitMs: 60_000, lookMs: 60, keep: { get: async () => state, set: async (v) => { state = JSON.parse(JSON.stringify(v)); } } }); made.push(C); return { main, C };
  };
  try {
    const a = await device(), b = await device();
    const shown = await a.C.show({}), took = b.C.take(shown.code, { shown: (t) => shown.reply(t).catch(() => {}) }), [mine, theirs] = await Promise.all([shown.done, took]);
    const file = async (n) => { const bytes = randomBytes(n), hash = createHash('sha256').update(bytes).digest('hex'); await a.main.blobs.put(hash, bytes, 'application/octet-stream'); const e = a.main.append('file+', { ws: 'w1', name: `f${hash.slice(0, 6)}.bin`, size: n, hash, type: 'application/octet-stream' }); await a.main.settle(); return { id: e.id || e, hash }; };
    full.mode = 'full'; slow.mode = 'slow'; silent.mode = 'silent';
    const one = await file(1_800_000); let from = Date.now();
    const sent = await a.C.give(mine.id, { file: one.id });
    assert.ok(Date.now() - from < 4500, `the first send waited on a bad relay: ${Date.now() - from} ms`);
    let got = null; for (let i = 0; i < 40 && !got?.file; i++) { got = await b.C.receive(theirs.id, sent.src); if (!got) await new Promise((r) => setTimeout(r, 250)); }
    assert.equal(got?.file, one.hash, 'the other end finds it');
    const refused = full.refused.slice(); assert.ok(refused.length > 0, 'the full relay was asked');
    const two = await file(1_800_000); from = Date.now(); await a.C.give(mine.id, { file: two.id });
    assert.ok(Date.now() - from < 4500, `the second send waited: ${Date.now() - from} ms`);
    await new Promise((r) => setTimeout(r, 1500));
    // where a file is cut is by chance; a piece under a quarter of what was refused may still be tried (route-trails.mjs)
    const again = full.refused.slice(refused.length).filter((n) => n >= Math.min(...refused) / NEAR); assert.deepEqual(again, [], 'a relay that just said it is full is not sent the next file');
  } finally { for (const C of made) C.close(); for (const s of opened) s.close(); await Promise.all([full, slow, silent, good].map((f) => f.close())); }
});
