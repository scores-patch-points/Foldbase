// When a call to another device fails, how soon it is tried again depends on WHY it failed: a device that answered and still did not open a connection is there and the network got in the way, so it is
// tried again soon; a device that never answered may be asleep or off, so it is left longer. Before, every failure waited 5 s, 15 s, 60 s, then 300 s. The browser's peer connection is stood in for (rtc-standin.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, failOpen } from './rtc-standin.mjs';
import { retryWait } from '../peers.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
test.afterEach(() => { failOpen(0); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = (s) => s.devicePub.slice(0, 8);
const linked = (a, b) => a.directPeers().includes(id(b));
// answerMs 500, so a connection that never opens is given up on after a second; the two starting waits are scaled down by the same factor as the real ones
const fast = (extra = {}) => ({ pollMs: 30, listenMs: 0, answerMs: 500, callMs: 1500, retryOpenMs: 200, retryQuietMs: 2500, retryCapMs: 5000, ...extra });
async function two(rtc) {
  const r = await startRelay(); relays.push(r);
  const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, rtc, ...extra }); opened.push(sp); return sp; };
  const A = await open(); A.append('ws+', { id: 'w1', name: 'start' }); const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle();
  const G = await open({ join: link });
  for (let i = 0; i < 3; i++) for (const s of [A, G]) { await s.settle(); await s.syncOnce(); }
  return { A, G };
}
const until = async (what, spaces, ms) => { const t = Date.now(); for (;;) { if (what()) return Date.now() - t; if (Date.now() - t > ms) return null; for (const s of spaces) { await s.settle(); await s.syncOnce(); } await sleep(30); } };

test('the schedule: an answered-but-failed call is retried from 1 s, a silent one from 5 s, both double to a ceiling, and a fixed list still overrides', () => {
  const open = (fails) => retryWait({ kind: 'open', fails }), quiet = (fails) => retryWait({ kind: 'quiet', fails });
  assert.deepEqual([1, 2, 3, 4, 5].map(open), [1000, 2000, 4000, 8000, 16000]); assert.deepEqual([1, 2, 3, 4, 5].map(quiet), [5000, 10000, 20000, 40000, 80000]);
  assert.equal(open(30), 300000); assert.equal(quiet(30), 300000, 'never past the ceiling');
  assert.ok(open(1) < 5000 && open(2) < 15000 && open(3) < 60000, 'sooner than the old 5 s, 15 s, 60 s for the kind of failure that is likely to be brief');
  assert.deepEqual([1, 2, 3, 4].map((fails) => retryWait({ kind: 'open', fails, waits: [0, 50, 100] })), [50, 100, 100, 100], 'a fixed list is used as it always was');
});

test('a device that answered but whose connection did not open is called again at the quick pace, not the slow one', async () => {
  const { A, G } = await two(fast()); failOpen(2);   // both devices call each other once at the start: both of those connections are answered and never open
  await A.setDirect(true); await sleep(200); await G.setDirect(true);
  const took = await until(() => linked(A, G) && linked(G, A), [A, G], 8000); assert.ok(took !== null, 'they connect after the failures');
  // what matters is the wait it chose and when the next call really happened, not the total time (giving up on a connection that never opens takes a second of its own). Only the device with the
  // lower id calls again after a failure (the other waits to be called), so it is that one whose retry is looked at.
  const [lo, hi] = id(A) < id(G) ? [A, G] : [G, A], log = lo.directLog(), i = log.findIndex((e) => /again in 200 ms \(it answered, so the network is the likely trouble\)/.test(e.text));
  assert.ok(i >= 0, 'the lower-id device failed after an answer and chose the quick pace: ' + log.map((e) => e.text).join(' | '));
  const who = /will call (\w+) again/.exec(log[i].text)[1], next = log.slice(i + 1).find((e) => e.text === `calling ${who}`);
  assert.ok(next, 'it called again'); const gap = next.at - log[i].at; assert.ok(gap >= 150 && gap < 1200, `the next call came ${gap} ms after, at the quick pace of 200 ms and not the slow 2500`);
  assert.ok(hi.directLog().every((e) => !/^calling /.test(e.text) || e.at < log[i].at + 100000), 'the other device only waits to be called');
});

test('control: with the quick pace made slow, the same failure takes longer, so it is the schedule that made the difference', async () => {
  const { A, G } = await two(fast({ retryOpenMs: 3000 })); failOpen(2);
  await A.setDirect(true); await sleep(200); await G.setDirect(true);
  const took = await until(() => linked(A, G) && linked(G, A), [A, G], 2200);
  assert.equal(took, null, 'not connected within the time the quick pace needed');
  assert.ok((await until(() => linked(A, G) && linked(G, A), [A, G], 9000)) !== null, 'and it does connect in the end');
});

test('a device that never answers is left at the slow pace, and says so', async () => {
  const { A, G } = await two(fast({ retryQuietMs: 1200 }));
  await A.setDirect(true);   // G has it off: nothing answers
  await until(() => A.directLog().some((e) => /will call .* again/.test(e.text)), [A, G], 12000);   // roomy: a busy machine slows this, and a failure here would be the test's, not the code's
  const says = A.directLog().map((e) => e.text); const line = says.find((t) => /will call .* again in/.test(t));
  assert.match(line, /1\.2 s \(it did not answer\)/, says.join(' | '));
  const callings = A.directLog().filter((e) => /^calling /.test(e.text)); const ended = A.directLog().find((e) => /ended: no answer/.test(e.text));
  await sleep(300); assert.equal(A.directLog().filter((e) => /^calling /.test(e.text)).length, callings.length, 'not called again at once'); assert.ok(ended);
  await G.setDirect(true); assert.ok((await until(() => linked(A, G) && linked(G, A), [A, G], 15000)) !== null, 'and it connects once the other device is looking');
});
