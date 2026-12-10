// Told, not asked: the thing that makes a change tells the things connected to it, instead of waiting for them to look. A device that wrote something runs its own pass soon after (once the entry is signed),
// and a device that received something over a direct link runs its own pass at once. The periodic clock is made effectively endless here and no test calls a sync: a change can only arrive by being told.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const rtc = { pollMs: 30, callMs: 1500, answerMs: 3000, listenMs: 600, listenFirstMs: 60, waits: [0, 100, 300] };
const opened = [], relays = [];
after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const linked = (a, b) => a.directPeers().includes(id(b));
const waitFor = async (what, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (what()) return Date.now() - t; await sleep(10); } return null; };

/** two devices that synced once through a relay, then connected straight; the relay is kept or switched off. Nothing below calls a sync. */
async function pair({ autosync, keepRelay }) {
  const r = await startRelay(); relays.push(r); let gets = 0; r.server.on('request', (req) => { if (req.method === 'GET' && req.url === '/o') gets++; });
  const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync, syncMs: 3_600_000, rtc, ...extra }); opened.push(sp); return sp; };
  const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }   // once, to hold each other's grants: a person would have done this long before
  await A.setDirect(true); await G.setDirect(true);
  if (autosync) assert.ok(await waitFor(() => linked(A, G) && linked(G, A), 8000) !== null, 'they connect with nobody calling a sync');
  else for (let i = 0; i < 80 && !(linked(A, G) && linked(G, A)); i++) { await A.syncOnce(); await G.syncOnce(); await sleep(30); }
  if (!keepRelay) { await r.close(); relays.splice(relays.indexOf(r), 1); }
  return { A, G, r, gets: () => gets };
}

test('1. a change made on one device reaches the connected one in a fraction of a second, with no relay and nobody asking', async () => {
  const { A, G } = await pair({ autosync: true, keepRelay: false });
  const t0 = Date.now(); A.append('ws+', { id: 'told', name: 'told, not asked' });
  const took = await waitFor(() => names(G).includes('told, not asked'), 4000);
  assert.ok(took !== null, 'it arrived'); assert.ok(took < 1200, `in ${took} ms: the wait for the other device's next look is gone`);
  const back = Date.now(); G.append('ws+', { id: 'told2', name: 'and back' }); assert.ok((await waitFor(() => names(A).includes('and back'), 4000)) !== null, 'and the other way'); assert.ok(Date.now() - back < 1700 && t0);
  // a new entry is signed 120 ms after it is written, so a pass made in between can carry it unsigned for a moment: what has to hold is that it settles
  assert.ok(await waitFor(() => A.view().every((e) => e.ok) && G.view().every((e) => e.ok), 3000) !== null, 'everything verifies on both sides once the signatures have followed');
});

test('2. the control: with syncing off, the same edit does not arrive by itself, so it is being told that carried it', async () => {
  const { A, G } = await pair({ autosync: false, keepRelay: false });
  A.append('ws+', { id: 'quiet', name: 'nobody tells' }); await sleep(1500);
  assert.ok(!names(G).includes('nobody tells'), 'no pass ran, so nothing moved');
  await A.syncOnce(); await G.syncOnce(); assert.ok(names(G).includes('nobody tells'), 'and it moves when a pass is run by hand');
});

test('3. a burst of changes is one stream, not a storm: they all arrive, and when it is over nothing keeps passing back and forth', async () => {
  const { A, G, gets } = await pair({ autosync: true, keepRelay: true });
  for (let i = 0; i < 25; i++) A.append('ws+', { id: `b${i}`, name: `burst ${i}` });
  assert.ok(await waitFor(() => names(G).filter((n) => n.startsWith('burst')).length === 25, 6000) !== null, 'all 25 arrived');
  await sleep(1200); const quiet = gets(); await sleep(2500);
  assert.ok(gets() - quiet <= 4, `${gets() - quiet} relay listings in the 2.5 s after it was over: no ping-pong`);
  assert.ok(A.view().every((e) => e.ok) && G.view().every((e) => e.ok));
});

test('4. over a relay alone the writer tells the relay at once, and the clock is still the safety net for the one who is not connected', async () => {
  const r = await startRelay(); relays.push(r);
  const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: true, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
  const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link }); await G.syncOnce();
  const before = r.server ? [...(r.store || new Map()).keys()].length : 0;
  A.append('ws+', { id: 'rel', name: 'to the relay' }); await sleep(900);
  assert.ok([...r.store.keys()].length > before, 'the writer put it on the relay by itself, within a second, without waiting for its clock');
  assert.ok(!names(G).includes('to the relay'), 'the other device has not looked yet: with only a relay it still has to ask'); await G.syncOnce(); assert.ok(names(G).includes('to the relay'));
});
