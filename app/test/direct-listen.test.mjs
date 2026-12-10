// How soon a device notices a note left for it. While a device of the space is not connected it looks on a timer of its own: soon after something changed (it started, or a new device appeared), then less and
// less often, down to the old fixed interval. Before, it looked only every 5 s, so a first link took about 6 s even when everything worked. The browser's peer connection is stood in for (rtc-standin.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { listenWait } from '../peers.mjs';
import { openSpace } from '../engine.mjs';
import { relayCalls } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [];
after(async () => { for (const sp of opened) sp.close(); for (const c of closers) await c(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const linked = (a, b) => a.directPeers().includes(id(b));

/** a relay where leaving a note takes `ms` to show: so the first look of each device, made the instant it starts, finds nothing (the real slow case). `looks` counts the looks. */
async function slowRelay(ms) {
  const calls = relayCalls(), counts = { looks: 0 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), send = (c, b, t = 'text/plain') => { res.writeHead(c, { 'content-type': t, 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS' }); res.end(b); };
    if (req.method === 'OPTIONS') return send(204, '');
    const go = () => { if (!calls.handle(req, res, u, send)) send(404, 'no'); };
    if (u.pathname.startsWith('/pair/')) { if (req.method === 'GET') counts.looks++; if (req.method === 'PUT') return void setTimeout(go, ms); }
    go();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  return { url: `http://127.0.0.1:${server.address().port}`, counts };
}
async function twoOn(rtc, relay) {
  const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc, ...extra }); opened.push(sp); return sp; };
  const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
  const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  return { A, G };
}
/** switch both on at the same instant and time how long until they are connected both ways */
async function timeToLink(rtc, relay) {
  const { A, G } = await twoOn(rtc, relay); await Promise.all([A.setDirect(true), G.setDirect(true)]);
  const t0 = Date.now();
  for (;;) { if (linked(A, G) && linked(G, A)) return { took: Date.now() - t0, A, G }; if (Date.now() - t0 > 12000) assert.fail('they did not connect'); await Promise.all([A.syncOnce(), G.syncOnce()]); await sleep(30); }
}
const base = { pollMs: 30, callMs: 1500, answerMs: 3000, waits: [0, 100, 300] };

test('the schedule: the first look soon after a change, then doubling to the old interval and staying there', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((n) => listenWait(n)), [400, 800, 1600, 3200, 5000, 5000, 5000]);
  assert.deepEqual([0, 1, 2, 3].map((n) => listenWait(n, 100, 700)), [100, 200, 400, 700]);
  assert.ok(listenWait(0) < 5000 && listenWait(0) * 2 ** 3 < 5000 * 1, 'about two more looks than before in the first six seconds: 0.4, 1.2, 2.8, 6.0 against 0 and 5');
});

test('two devices that start together and whose notes are not there at the first look connect in about a second, not after a whole listening interval', async () => {
  const fast = await timeToLink({ ...base, listenMs: 2000, listenFirstMs: 100 }, await slowRelay(600));
  assert.ok(fast.took < 1700, `with the schedule: ${fast.took} ms`);
  const slow = await timeToLink({ ...base, listenMs: 2000, listenFirstMs: 2000 }, await slowRelay(600));   // a first wait as long as the interval is the old fixed clock
  assert.ok(slow.took > 1900, `with the old fixed clock: ${slow.took} ms`); assert.ok(fast.took < slow.took - 500, `the schedule is the difference: ${fast.took} against ${slow.took} ms`);
});

test('it looks again when a new device of the space appears, and stops looking on its own once everyone is connected', async () => {
  const relay = await slowRelay(0), rtc = { ...base, listenMs: 500, listenFirstMs: 100 };
  const { A, G } = await twoOn(rtc, relay); await Promise.all([A.setDirect(true), G.setDirect(true)]);
  for (let i = 0; i < 150 && !(linked(A, G) && linked(G, A)); i++) { await Promise.all([A.syncOnce(), G.syncOnce()]); await sleep(30); }
  assert.ok(linked(A, G) && linked(G, A)); await sleep(150);
  const before = relay.counts.looks; await sleep(3000);
  const idle = relay.counts.looks - before;
  assert.ok(idle <= 8, `connected devices look rarely: ${idle} looks in 3 s (a timer left running would make well over 12)`);
});

test('a first wait as long as the interval leaves the old behaviour alone: tick alone listens', async () => {
  const { took } = await timeToLink({ ...base, listenMs: 300, listenFirstMs: 300 }, await slowRelay(0)); assert.ok(took < 4000, `still connects: ${took} ms`);
});
