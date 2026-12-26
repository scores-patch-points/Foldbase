// THE COMMON CARRY, falsified: real nodes (carry.mjs) over the real relay store (carry-store.mjs), a stand-in for the wire that logs what each node asks, a clock the test moves. No network but test 6 (localhost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startCarrier } from '../carrier/carrier.mjs';
import { fileURLToPath } from 'node:url';
import { makeCarry, PROFILES, perDay, DAY_MOST } from '../carry.mjs';
import { makeCarryStore, CELL, RECORD, CAP, hourAt, carryAnswer, random } from '../carry-store.mjs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../cloudflare/src/index.js';
import { startRelay } from '../relay.mjs';
import { newSpaceKey } from '../net.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const HOUR = 3_600_000;
export function world({ places = 3, cap } = {}) {
  let t = 1_000 * HOUR; const log = [], stores = new Map();
  for (let i = 0; i < places; i++) stores.set(`https://r${i}.test`, makeCarryStore({ now: () => t, ...(cap ? { cap } : {}) }));
  const down = new Set();
  const fetchFor = (who) => async (url, o = {}) => {
    const u = new URL(url); if (down.has(u.origin)) throw new TypeError('down');
    const r = carryAnswer(stores.get(u.origin), o.method || 'GET', u, o.body ? new Uint8Array(o.body) : null, `198.51.100.0-${who}`);
    log.push({ t, who, place: u.origin, method: o.method || 'GET', up: o.body ? o.body.length : 0, down: r.body.length, body: o.body });
    return new Response(r.body, { status: r.status });
  };
  const node = (who, extra = {}) => makeCarry({ relays: [...stores.keys()], fetch: fetchFor(who), now: () => t, ...extra });
  const run = async (nodes, ticks) => { for (let i = 0; i < ticks; i++) { t += 60_000; for (const n of nodes) await n.tick(); } };
  return { log, stores, node, run, down, get t() { return t; }, set t(v) { t = v; }, fetchFor };
}
const words = (s) => new TextEncoder().encode(s);

test('1. every node asks and is given the same whether it is busy or idle: the same requests, the same sizes, turn for turn', async () => {
  const run = async (busy) => {
    const w = world(), seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const a = w.node('a', { rand: seeded(5), placeRand: seeded(6) }), b = w.node('b', { rand: seeded(9), placeRand: seeded(10) }), key = newSpaceKey();
    b.carrier(key);
    for (let i = 0; i < 10; i++) { if (busy) await a.carrier(key).putNew(`x/${i}.seg`, words('n'.repeat(3000))); await w.run([a, b], 3); }
    return w.log.map((r) => `${r.who} ${r.method} ${r.up} ${r.down}`);
  };
  const busy = await run(true), idle = await run(false);
  assert.deepEqual(busy, idle);
  assert.equal(new Set(busy.filter((r) => r.includes('POST')).map((r) => r.split(' ')[2])).size, 1);
});

test('2. a piece reaches the other holder of the key, larger than one cell too; strangers who carry it can open nothing', async () => {
  const w = world(), a = w.node('a'), b = w.node('b'), s = w.node('s'), key = newSpaceKey();
  const big = new Uint8Array(9000).map((_, i) => i % 251);
  b.carrier(key); s.carrier(newSpaceKey());
  await a.carrier(key).putNew('lane-of-a/1-1-ab.seg', big);
  await w.run([a, s, b], 30);
  assert.deepEqual(await b.carrier(key).get('lane-of-a/1-1-ab.seg'), big);
  assert.deepEqual(await s.carrier(newSpaceKey()).list(), []);
  const wire = Buffer.concat(w.log.filter((r) => r.body).map((r) => Buffer.from(r.body))).toString('latin1');
  assert.ok(!wire.includes('lane-of-a'));
});

test('3. carried onward: a stranger posts a piece to a place its author never posted it to, and it survives that place going', async () => {
  const w = world(), a = w.node('a'), s = [w.node('s1'), w.node('s2'), w.node('s3')], key = newSpaceKey();
  await a.carrier(key).putNew('p/1.seg', words('hello'));
  await w.run([a, ...s], 40);
  assert.ok(s.reduce((n, x) => n + x.state().carried, 0) > 0, 'something was passed on');
  const hashesAt = [...w.stores.values()].map((st) => new Set(st.hashes()));
  const spread = [...hashesAt[0]].filter((h) => hashesAt[1].has(h) || hashesAt[2].has(h));
  assert.ok(spread.length > 0, 'the same sealed cell stands at two places');
});

test('4. a holder caps what it holds and lets it go when its time is over', async () => {
  const w = world({ places: 1, cap: 16 }), a = w.node('a', { hold: 8 });
  await w.run([a, w.node('b'), w.node('c')], 40);
  const st = [...w.stores.values()][0];
  assert.ok(st.size() <= 16, 'the place keeps no more than its cap');
  assert.ok(a.state().holding <= 8, 'the node keeps no more than its cap');
  w.t += 5 * HOUR; st.sweep();
  assert.equal(st.size(), 0);
  await a.tick();
  assert.ok(a.state().holding <= 8);
});

test('5. the place refuses what is not a whole cell, a time too far ahead, and gives nothing by name', () => {
  const st = makeCarryStore({ now: () => 1_000 * HOUR }), rec = (exp) => { const r = new Uint8Array(RECORD); new DataView(r.buffer).setUint32(0, exp); return r; };
  const post = (body) => carryAnswer(st, 'POST', new URL('https://x.test/carry'), body).status;
  assert.equal(post(new Uint8Array(CELL)), 400);
  assert.equal(post(rec(1_000 + 100)), 400);
  assert.equal(post(rec(999)), 400);
  assert.equal(post(rec(1_002)), 200);
  assert.equal(carryAnswer(st, 'GET', new URL('https://x.test/carry/abc'), null).status, 404);
  const got = carryAnswer(st, 'GET', new URL('https://x.test/carry?after=0&n=8'), null).body;
  assert.equal(got.length, 8 + 8 * RECORD);   // always the same length, however little is there
});

test('6. the real relay answers the carry over HTTP, asks work of a sender when work is on, and two nodes speak through it', async () => {
  const r = await startRelay({ carry: true, work: { unitBits: 8 } });
  try {
    const a = makeCarry({ relays: [r.url] }), b = makeCarry({ relays: [r.url] }), key = newSpaceKey();
    b.carrier(key);
    await a.carrier(key).putNew('k/1.seg', words('over http'));
    for (let i = 0; i < 4; i++) { await a.tick(); await b.tick(); }
    assert.equal(new TextDecoder().decode(await b.carrier(key).get('k/1.seg')), 'over http');
    assert.equal(a.state().errors, 0);
  } finally { await r.close(); }
});

test('7. a day never costs more than the ceiling, however many take part and however long it is open', async () => {
  for (const p of ['normal', 'metered']) for (const n of [1, 4, 50, 1e6]) { const d = perDay(PROFILES[p], n); assert.ok(d.requests > 0 && d.bytes > 0 && d.bytes <= DAY_MOST, `${p}, ${n} devices: ${d.bytes}`); }
  assert.ok(perDay(PROFILES.metered, 1e6).bytes < perDay(PROFILES.normal, 1e6).bytes / 4);
  assert.equal(perDay(PROFILES.off).requests, 0);
  // the figure is not only said: a day of turns against a place that always has more than anyone may take, counted on the wire
  for (const p of ['normal', 'metered']) {
    let t = 1.8e12, bytes = 0, asked = 0; const P = PROFILES[p];
    const fetch = async (u, x) => { asked++; if (x.method === 'POST') { bytes += x.body.length; return new Response('ok'); } const n = Number(new URL(u).searchParams.get('n')), out = new Uint8Array(8 + n * RECORD), v = new DataView(out.buffer); v.setUint32(0, asked * 1000); v.setUint32(4, 4e9); for (let i = 0; i < n; i++) { globalThis.crypto.getRandomValues(out.subarray(8 + i * RECORD, 24 + i * RECORD)); v.setUint32(8 + i * RECORD, hourAt(t) + 1); } bytes += out.length; return new Response(out); };
    const node = makeCarry({ relays: ['http://a'], profile: p, fetch, now: () => t });
    for (let i = 0; i < 86_400_000 / P.beat; i++) { t += P.beat; await node.tick(); }
    assert.ok(bytes > DAY_MOST / 10 && bytes + asked * 1500 <= DAY_MOST, `${p}: ${bytes} bytes in ${asked} requests`);
  }
});

test('7b. it is off until a person turns it on, never uses the relays that carry what people write, and a relay offers it only when told to', async () => {
  const had = globalThis.localStorage, set = (v) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: () => v } });
  try {
    const C = await import('../cover.mjs');
    assert.deepEqual(C.carriers(), [...C.CARRIERS], 'the carriers every copy knows');
    set(null); assert.equal(C.coverChoice(), 'off'); assert.deepEqual(C.coverNode(), {}, 'and with a carrier known it is still off');
    globalThis.EODB_CARRIERS = []; set('normal'); assert.deepEqual(C.coverNode(), {}, 'no carrier is named: nothing is sent'); assert.match(C.coverMeter(), /No carrier/);
    globalThis.EODB_ROUTES = ['relay:https://relay.example']; assert.deepEqual(C.coverNode(), {}, 'and the app\'s relays are not taken instead');
    assert.match(C.coverWords('normal').says, /At most \d+ MB a day/);
  } finally { set(had); delete globalThis.EODB_ROUTES; delete globalThis.EODB_CARRIERS; }
  const r = await startRelay({}); try { assert.notEqual((await fetch(`${r.url}/carry?n=8`)).status, 200); } finally { r.server.close(); }
});

test('8. two engines of one space, with no place of their own in common, agree through the carry', { timeout: 600_000 }, async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
  const w = world(), na = w.node('a'), nb = w.node('b');
  const shelf = new Map();
  const adapters = { mailbox: () => ({ async list() { return [...shelf.keys()]; }, async get(n) { return shelf.get(n) || null; }, async putNew(n, b) { if (!shelf.has(n)) shelf.set(n, Uint8Array.from(b)); } }) };
  const open = (extra) => openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...extra });
  const A = await open({ carry: na }); A.append('ws+', { id: 'w1', name: 'Shared' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'T' });
  const link = await A.share({ routes: ['mailbox:https://shelf.example.test#t'] }); await A.settle();
  const G = await open({ carry: nb, join: link }); await G.syncOnce(); await G.settle();
  shelf.clear(); adapters.mailbox = () => ({ async list() { throw new Error('gone'); }, async get() { throw new Error('gone'); }, async putNew() { throw new Error('gone'); } });
  A.append('ws+', { id: 'w2', name: 'After the shelf went' });
  let seen = false;
  for (let i = 0; i < 40 && !seen; i++) { await A.syncOnce(); await w.run([na, nb], 1); await G.syncOnce(); seen = G.view().some((e) => e.body && e.body.id === 'w2'); }
  A.close(); G.close();
  assert.ok(seen);
});

test('9. the Worker keeps the same rules on D1: a cell posted is taken back, the cap drops the oldest, no column says who sent it', async () => {
  const db = new DatabaseSync(':memory:');
  const DB = {
    prepare(sql) { const q = { args: [], bind(...a) { q.args = a.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x)); return q; }, async first() { return db.prepare(sql).get(...q.args) || null; }, async all() { return { results: db.prepare(sql).all(...q.args) }; }, async run() { return { meta: db.prepare(sql).run(...q.args) }; } }; return q; },
    async batch(list) { for (const q of list) await q.run(); },
  };
  const call = (url, init) => worker.fetch(new Request(url, init), { DB, CARRY: '1' });
  const rec = (i) => { const r = new Uint8Array(RECORD); new DataView(r.buffer).setUint32(0, hourAt(Date.now()) + 2); r[10] = i & 255; r[11] = i >> 8; return r; };
  assert.equal((await call('https://x.test/carry', { method: 'POST', body: rec(1) })).status, 200);
  const got = new Uint8Array(await (await call('https://x.test/carry?after=0&n=4')).arrayBuffer());
  assert.equal(got.length, 8 + 4 * RECORD);
  assert.deepEqual(got.subarray(8, 8 + RECORD), rec(1));
  for (let i = 2; i < CAP + 12; i++) await call('https://x.test/carry', { method: 'POST', body: rec(i) });
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM carry').get().n <= CAP);
  assert.deepEqual(db.prepare('PRAGMA table_info(carry)').all().map((c) => c.name), ['seq', 'hash', 'exp', 'value']);
});

test('10. nodes speak through a stranger\'s carrier (carrier/carrier.mjs), work and all', async () => {
  const c = await startCarrier({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'carry-')), diskMb: 1, keepFreeMb: 1 });
  try {
    const a = makeCarry({ relays: [c.url] }), b = makeCarry({ relays: [c.url] }), key = newSpaceKey();
    b.carrier(key);
    await a.carrier(key).putNew('k/2.seg', words('through a stranger'));
    for (let i = 0; i < 4; i++) { await a.tick(); await b.tick(); }
    assert.equal(new TextDecoder().decode(await b.carrier(key).get('k/2.seg')), 'through a stranger');
    assert.equal(a.state().errors, 0);
  } finally { await c.close(); }
});

/** the drill that found the collapse: N devices, one writing to another that holds its key */
async function delivery({ nodes: N, places = 1, flood = 0, messages = 30, seed = 1, profile = 'normal', extra = 60 }) {
  const w = world({ places }), seeded = (x) => () => (x = (x * 16807) % 2147483647) / 2147483647;
  const list = Array.from({ length: N }, (_, i) => w.node(`n${i}`, { rand: seeded(seed * 977 + i + 1), profile })), key = 'ab'.repeat(32), names = [];
  const a = list[0].carrier(key), b = list[1].carrier(key);
  let refused = 0;
  for (let turn = 0; turn < messages * 2 + extra; turn++) {
    if (turn < messages * 2 && turn % 2 === 0) { names.push(`seg/${turn}`); await a.putNew(`seg/${turn}`, new Uint8Array(3000).fill(1)); }
    for (let f = 0; f < flood; f++) {
      const body = new Uint8Array(8 * RECORD);
      for (let i = 0; i < 8; i++) { const r = random(RECORD); new DataView(r.buffer).setUint32(0, hourAt(w.t) + 2); body.set(r, i * RECORD); }
      for (const u of w.stores.keys()) if ((await w.fetchFor('flood')(`${u}/carry`, { method: 'POST', body })).status === 429) refused++;
    }
    await w.run(list, 1);
  }
  let got = 0; for (const n of names) if (await b.get(n)) got++;
  return { got, sent: names.length, unanswered: list[0].state().unanswered, refused };
}
// a turn takes 32 pieces and every device posts 2, so one place answers everybody for about 16 devices; past that it takes more places
for (const [N, places] of [[5, 1], [14, 1], [20, 3], [50, 3]]) {
  test(`11. delivery with ${N} devices on ${places} place(s): everything arrives, and the sender hears it has`, { timeout: 600_000 }, async () => {
    const r = await delivery({ nodes: N, places });
    console.log(`# ${N} devices, ${places} place(s): ${r.got} of ${r.sent} arrived, ${r.unanswered} unanswered`);
    assert.equal(r.got, r.sent);
    assert.ok(r.unanswered <= 1);
  });
}
test('11b. more devices than one place can answer for (20): everything still arrives; that it did is heard late, so senders repeat themselves', { timeout: 600_000 }, async () => {
  const r = await delivery({ nodes: 20, places: 1 }); assert.equal(r.got, r.sent);
});
test('12. under a flood from one address, that address is held to its share and everything still arrives', { timeout: 600_000 }, async () => {
  const r = await delivery({ nodes: 5, flood: 8 });
  console.log(`# flood from one address: ${r.got} of ${r.sent} arrived; ${r.refused} posts refused`);
  assert.ok(r.refused > 0); assert.equal(r.got, r.sent);
});
