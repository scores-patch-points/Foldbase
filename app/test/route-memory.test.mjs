// What a device learns about the routes it syncs through (route-memory.mjs): a route that is down stops costing a wait every pass and is found again when it is back, a route that answered
// "no" is not a route that is down, and the routes that answer well go first. Then the same through the real engine, with a route that dies and comes back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeMemory, unreachable, STREAK, MAX_DOUBLINGS } from '../route-memory.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const clock = () => { let t = 1_000_000; const c = () => t; c.tick = (ms) => { t += ms; }; return c; };

test('timing is the estimator TCP uses for its retransmit timer (RFC 6298), taken from list calls only', () => {
  const now = clock(), m = routeMemory({ now, base: 100 });
  m.answered('a', 100); assert.deepEqual(m.state('a'), { misses: 0, ms: 100, timeout: 300 }, 'the first sample: smoothed 100, variation 50, so timeout 100 + 4 x 50');
  m.answered('a', 100); assert.equal(m.state('a').timeout, 250, 'variation 37.5 once the next sample agrees');
  m.answered('a', 200); assert.deepEqual([m.state('a').ms, m.state('a').timeout], [113, 325], 'smoothed 112.5, variation 53.125');
  m.answered('a'); assert.equal(m.state('a').ms, 113, 'a call that was not a list is not timed');
});

test('a miss costs nothing; two in a row start a wait that doubles, is capped, and lets ONE call through when it is over', () => {
  const now = clock(), m = routeMemory({ now, base: 100 });
  assert.equal(STREAK, 2); m.missed('r'); assert.ok(m.allow('r'), 'one miss may be noise');
  m.missed('r'); assert.equal(m.allow('r'), false, 'two in a row: wait'); assert.equal(m.state('r').retryIn, 1);
  now.tick(99); assert.equal(m.allow('r'), false); now.tick(1);
  assert.equal(m.allow('r'), true, 'the wait is over: one call goes'); assert.equal(m.allow('r'), false, 'and not a second at the same time');
  m.missed('r'); now.tick(100); assert.equal(m.allow('r'), false, 'it missed: the wait is twice as long'); now.tick(100); assert.equal(m.allow('r'), true);
  for (let i = 0; i < 30; i++) { m.missed('r'); now.tick(10 ** 9); assert.equal(m.allow('r'), true); }
  m.missed('r'); const s = m.state('r'); assert.equal(s.retryIn, Math.ceil(100 * 2 ** MAX_DOUBLINGS / 1000), `never longer than ${2 ** MAX_DOUBLINGS} x the first wait`);
  m.answered('r'); assert.ok(m.allow('r') && m.allow('r'), 'an answer ends it'); assert.equal(m.state('r').misses, 0);
});

test('the wait starts from the route\'s own typical answer time when that is longer than the pass interval', () => {
  const now = clock(), m = routeMemory({ now, base: 100 });
  m.answered('slow', 1000); m.missed('slow'); m.missed('slow'); assert.equal(m.state('slow').retryIn, Math.ceil(3000 / 1000), 'smoothed 1000 + 4 x 500 = 3000 ms, not 100');
});

test('forget: the misses go and the timings stay; drop forgets a route that was removed', () => {
  const now = clock(), m = routeMemory({ now, base: 100 });
  m.answered('a', 50); m.missed('a'); m.missed('a'); assert.equal(m.allow('a'), false);
  m.forget(); assert.equal(m.allow('a'), true); assert.equal(m.state('a').ms, 50); m.drop('a'); assert.equal(m.state('a'), null);
});

test('only an unanswered call is a miss: a route that said no, or failed on one object, is up', () => {
  for (const down of [new TypeError('fetch failed'), Object.assign(new Error('x'), { name: 'AbortError' }), { status: 503 }, { status: 502 }, { status: 504 }, { status: 429 }, { status: 408 }, { code: 'ECONNREFUSED' }, { cause: { code: 'ENOTFOUND' } }]) assert.equal(unreachable(down), true, JSON.stringify(down) + String(down));
  for (const up of [{ status: 401 }, { status: 403 }, { status: 404 }, { status: 409 }, { status: 413 }, { status: 500 }, { status: 507 }, new Error('could not decrypt'), null, undefined]) assert.equal(unreachable(up), false, JSON.stringify(up));
});

test('order: routes that answer go first, the fastest first, a route with no timing in the middle, one that is waiting last, and a device met just now at the end as before', () => {
  const now = clock(), m = routeMemory({ now, base: 100 });
  m.answered('fast', 20); m.answered('slow', 900); m.answered('mid', 200); m.missed('down'); m.missed('down');
  const r = (uri, extra = {}) => ({ uri, ...extra }), list = [r('slow'), r('down'), r('new'), r('peer', { direct: true }), r('fast'), r('mid')];
  assert.deepEqual(m.order(list, (x) => x.direct).map((x) => x.uri), ['fast', 'new', 'mid', 'slow', 'down', 'peer'], 'new has no timing: it sits at the median (200), the same as mid, and comes first by the order given');
  now.tick(10 ** 6); assert.deepEqual(m.order(list, (x) => x.direct).slice(0, 3).map((x) => x.uri), ['fast', 'down', 'new'], 'down is tried again when its wait is over: it is no longer put last for waiting, and with no timing yet it sits at the median like new');
  assert.deepEqual(routeMemory().order([r('a'), r('b'), r('c')]).map((x) => x.uri), ['a', 'b', 'c'], 'with nothing learned the order is the one given');
});

// ---- through the real engine ----
const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (o = {}) => { const s = await openSpace({ holdEverything: true, name: 'home', ...mk(), cells, autosync: false, syncMs: 3_600_000, retryMs: 400, ...o }); opened.push(s); return s; };
const relay = async () => { const r = await startRelay(); relays.push(r); return r; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a relay route that can be made to go dead: after `delay` ms it fails the way a timeout does (`once`: only the next call fails, as a dropped connection does)
const flaky = (dead) => ({ flaky: (uri, spaceKey) => {
  const c = N.httpCarrier(uri.slice('flaky:'.length), { spaceKey });
  const gate = async () => { dead.calls++; if (dead.once) { dead.once = false; throw new TypeError('fetch failed'); } if (dead.on) { if (dead.delay) await wait(dead.delay); throw Object.assign(new Error('timed out'), { name: 'AbortError' }); } };
  return { list: async () => { await gate(); return c.list(); }, get: async (n) => { await gate(); return c.get(n); }, putNew: async (n, b) => { await gate(); return c.putNew(n, b); } };
} });
async function pair() {
  const good = await relay(), other = await relay(), dead = { on: false, once: false, delay: 0, calls: 0 };
  const A = await open({ adapters: flaky(dead) }), link = await A.share({ routes: [`relay:${good.url}`, `flaky:${other.url}`] }), J = await open({ join: link, adapters: flaky(dead) });
  A.append('ws+', { id: 'w1', name: 'before' }); await A.syncOnce(); await J.syncOnce(); await A.syncOnce();
  return { good, other, dead, A, J };
}

test('a route that dies stops costing a wait on every pass, the other route carries the space, and the dead one is repaired when it is back', async () => {
  const { other, dead, A, J } = await pair(); assert.deepEqual(names(J), ['before']);
  const stored = other.store.size; dead.on = true; dead.delay = 60; dead.calls = 0;
  A.append('ws+', { id: 'w2', name: 'during the outage' });
  const t0 = Date.now(); let passes = 0; for (let i = 0; i < 12; i++) { await A.syncOnce(); await J.syncOnce(); passes += 2; }
  assert.ok(names(J).includes('during the outage'), 'the other route carried it');
  assert.ok(dead.calls < passes, `the dead route was called ${dead.calls} times in ${passes} passes: not once a pass`);
  assert.ok(Date.now() - t0 < passes * dead.delay, 'and the passes did not each wait out a timeout');
  const mine = A.routeList()[1]; assert.equal(mine.ok, false); assert.ok(mine.learned.misses >= 2 && mine.learned.retryIn >= 1, JSON.stringify(mine));
  assert.equal(A.routeList()[0].ok, true, 'the good route is untouched'); assert.equal(other.store.size, stored, 'nothing reached the dead one');
  dead.on = false; for (let i = 0; i < 80 && !A.routeList()[1].ok; i++) { await A.syncOnce(); await wait(100); }
  assert.equal(A.routeList()[1].ok, true, 'found again by itself, within its wait'); assert.equal(A.routeList()[1].learned?.misses ?? 0, 0);
  await A.syncOnce(); assert.ok(other.store.size > stored, 'and it was given what it missed');
});

test('when the network comes back nothing waits out a backoff the outage caused', async () => {
  const { dead, A } = await pair();
  dead.on = true; for (let i = 0; i < 4; i++) await A.syncOnce();
  assert.ok(A.routeList()[1].learned.retryIn >= 1, 'it is waiting'); const calls = dead.calls; await A.syncOnce(); assert.equal(dead.calls, calls, 'not asked while it waits');
  dead.on = false; await A.networkBack(); assert.equal(A.routeList()[1].ok, true, 'asked at once, and it answered'); assert.ok(dead.calls > calls);
});

test('one dropped connection is not an outage: the next pass uses the route as if nothing happened', async () => {
  const { dead, A } = await pair();
  dead.once = true; A.append('ws+', { id: 'w3', name: 'after a blip' }); await A.syncOnce();
  const calls = dead.calls; await A.syncOnce(); assert.ok(dead.calls > calls, 'asked again at once'); assert.equal(A.routeList()[1].ok, true);
  assert.equal(A.routeList()[1].learned?.retryIn, undefined);
});

test('a route that answers no (one object it will not take) is not put on hold', async () => {
  const good = await relay(), calls = { n: 0 };
  const adapters = { flaky: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('flaky:'.length), { spaceKey }); return { list: async () => { calls.n++; return c.list(); }, get: (n) => c.get(n), putNew: async (n, b) => { throw Object.assign(new Error('relay put failed: 500'), { status: 500 }); } }; } };
  const A = await open({ adapters }); await A.share({ routes: [`flaky:${good.url}`] });
  for (let i = 0; i < 6; i++) { A.append('ws+', { id: `x${i}`, name: `n${i}` }); await A.syncOnce(); }
  assert.ok(calls.n >= 6, 'listed every pass: it was never put on hold'); assert.equal(A.routeList()[0].learned?.retryIn, undefined);
});

test('the timing of a route that answers slowly is learned and shown', async () => {
  const good = await relay(), other = await relay();
  const slow = { flaky: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('flaky:'.length), { spaceKey }); return { list: async () => { await wait(80); return c.list(); }, get: (n) => c.get(n), putNew: (n, b) => c.putNew(n, b) }; } };
  const A = await open({ adapters: slow }); await A.share({ routes: [`relay:${good.url}`, `flaky:${other.url}`] });
  for (let i = 0; i < 3; i++) await A.syncOnce();
  const [fast, lagging] = A.routeList(); assert.ok(lagging.learned.ms >= 70, `learned ${lagging.learned.ms} ms`); assert.ok(fast.learned.ms < lagging.learned.ms);
  assert.ok(lagging.learned.timeout >= lagging.learned.ms);
});
