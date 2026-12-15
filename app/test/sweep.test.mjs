// The first-start sweep (sweep.mjs): one canary round trip on each place, classified by the failure vocabulary the engine acts on.
// Everything here runs against in-process stand-ins on a fake clock (nothing real is called, nothing real is measured: every number below is DEV, a stand-in world, seeds fixed).
//
// Falsifiers, each with its test: a lying place passes (tests 1 and 3); a canary object survives where the place can delete it (test 2 and 8); a place sees more than one
// request pattern per sweep (test 4); a burst, or two probes at once (test 5); the canary is not sealed as a segment is, or is mistaken for one by the space (test 6).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweep, canary, verdict, sweepMemory, placesFrom, gapMs, asPlace, CLASSES, SWEPT, LEFT_ALONE, GAPS, CAPS } from '../sweep.mjs';
import { BUCKETS, BASE_MS, JITTER_MS } from '../commons-cover.mjs';
import { OVERHEAD } from '../keys/ins-figure/envelope.mjs';
import { mulberry32 } from '../commons-dmd.mjs';
import * as N from '../net.mjs';
import { ROUTES } from '../installs.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const PASS = 2500;   // one sync pass: the engine's own syncMs default
const clock = () => { let t = 1_000_000; const c = () => t; c.tick = (ms) => { t += ms; }; return c; };

// ---- the stand-in world: shelves that keep to the contract (list, get, putNew create-only, del where they have it), each call costing `ms` on the fake clock ----
function world() {
  const now = clock(), log = [], flight = { now: 0, max: 0 };
  const shelf = (label, { ms = 40, del = true, putFails = null, down = false, keep = (b) => b, getAs = null, delFails = null } = {}) => {
    const store = new Map(), history = new Map();   // history: every put ever made, even one taken away later
    const enter = async (op, name, size) => {
      flight.now++; flight.max = Math.max(flight.max, flight.now);
      log.push({ place: label, op, name, size, at: now() });
      await Promise.resolve();   // a chance for another call to overlap this one, if the sweep ever allowed it
      now.tick(ms); flight.now--;
    };
    const s = {
      async list() { await enter('list'); if (down) throw new TypeError('fetch failed'); return [...store.keys()]; },
      async get(n) { await enter('get', n); if (down) throw new TypeError('fetch failed'); return getAs ? getAs(store.get(n), n) : store.get(n) ?? null; },
      async putNew(n, b) {
        await enter('putNew', n, b.length);
        if (down) throw new TypeError('fetch failed'); if (putFails) throw putFails();
        if (store.has(n)) { const same = store.get(n).length === b.length && store.get(n).every((x, i) => x === keep(b)[i]); if (same) return; throw Object.assign(new Error('exists'), { status: 409 }); }
        store.set(n, keep(b)); history.set(n, b);
      },
    };
    if (del) s.del = async (n) => { await enter('del', n); if (down) throw new TypeError('fetch failed'); if (delFails) throw delFails(); store.delete(n); };
    return { label, shelf: s, store, history };
  };
  const status = (code) => () => Object.assign(new Error(`status ${code}`), { status: code });
  const six = {
    fast: shelf('fast', { ms: 40 }),
    slow: shelf('slow', { ms: 2000 }),
    refusing: shelf('refusing', { putFails: status(403) }),
    full: shelf('full', { putFails: status(507) }),
    lying: shelf('lying', { keep: (b) => b.map((x) => x ^ 0xff) }),   // returns flipped bytes
    down: shelf('down', { down: true }),
  };
  const places = Object.values(six).map((w) => ({ name: w.label, carrier: w.shelf }));
  const gaps = [], sleep = async (ms) => { gaps.push(ms); now.tick(ms); };
  return { now, log, flight, six, places, gaps, sleep, shelf, status };
}
const run = (w, o = {}) => sweep({ places: w.places, now: w.now, rand: mulberry32(7), sleep: w.sleep, passMs: PASS, ...o });
const byLabel = (r) => Object.fromEntries(r.readings.map((x) => [x.label, x]));

test('1. six places, each classified right: fast, slow, refused (403), full (507), lying (flipped bytes), unreachable (down)', async () => {
  const w = world(), r = await run(w), got = byLabel(r);
  assert.deepEqual(Object.fromEntries(Object.entries(got).map(([k, x]) => [k, x.class])), { fast: 'fast', slow: 'slow', refusing: 'refused', full: 'full', lying: 'lying', down: 'unreachable' });
  assert.equal(got.refusing.why, 'owner-key'); assert.equal(got.full.why, 'full'); assert.equal(got.lying.why, 'other-bytes'); assert.equal(got.down.why, 'no answer');
  assert.ok(r.readings.every((x) => CLASSES.includes(x.class)), 'only the six words');
  assert.deepEqual([got.fast.rt, got.slow.rt], [80, 4000], 'a put and a get, timed on the injected clock: 2 x 40 ms and 2 x 2000 ms');
  assert.deepEqual([got.fast.ms.put, got.fast.ms.get, got.fast.ms.del], [40, 40, 40], 'each call timed');
  assert.ok(got.fast.rt <= PASS && got.slow.rt > PASS, 'slow is judged against one pass');
  assert.equal(r.readings.length, 6); assert.deepEqual(r.skipped, []);
});

test('2. nothing the canary wrote survives where the place can delete it, and a place that refused or never answered holds nothing', async () => {
  const w = world(); await run(w);
  for (const k of ['fast', 'slow', 'lying']) { assert.equal(w.six[k].history.size, 1, `${k}: it was written once`); assert.equal(w.six[k].store.size, 0, `${k}: and taken away`); }
  for (const k of ['refusing', 'full', 'down']) { assert.equal(w.six[k].history.size, 0, `${k}: never stored`); assert.equal(w.six[k].store.size, 0); }
  const none = [...Object.values(w.six)].flatMap((x) => [...x.store.keys()]); assert.deepEqual(none, [], 'no canary anywhere');
});

test('3. a lying place is never marked fine: 9 kinds of lie x 40 seeds, however long the pass is; and the honest control is never called lying', async () => {
  const lies = {
    'one byte flipped': (b, rand) => { const c = b.slice(); c[Math.floor(rand() * c.length)] ^= 1; return c; },
    'the last byte (the tag) changed': (b) => { const c = b.slice(); c[c.length - 1] ^= 0x80; return c; },
    'one byte short': (b) => b.slice(0, -1),
    'one byte more': (b) => Uint8Array.from([...b, 0]),
    'all zeros, the same length': (b) => new Uint8Array(b.length),
    'reversed': (b) => b.slice().reverse(),
    'nothing, though it said created': () => null,
    'text, not bytes': () => 'created',
    'not there (404) for what it just took': () => { throw Object.assign(new Error('gone'), { status: 404 }); },
  };
  let n = 0;
  for (const [what, lie] of Object.entries(lies)) for (let seed = 1; seed <= 40; seed++) {
    const w = world(), rand = mulberry32(seed), sh = w.shelf('liar', { getAs: (b) => lie(b, rand) });
    for (const passMs of [PASS, 1e12]) {   // with a pass so long that anything would be "fast"
      const r = await canary({ name: 'liar', carrier: sh.shelf }, { now: w.now, rand, passMs });
      assert.equal(r.class, 'lying', `${what}, seed ${seed}: ${r.class}`); assert.notEqual(r.class, 'fast'); assert.notEqual(r.class, 'slow'); n++;
    }
    assert.equal(sh.store.size, 0, `${what}: what a liar was given is still taken away`);
  }
  for (let seed = 1; seed <= 40; seed++) { const w = world(), sh = w.shelf('honest'); const r = await canary({ name: 'honest', carrier: sh.shelf }, { now: w.now, rand: mulberry32(seed), passMs: PASS }); assert.equal(r.class, 'fast', 'the control: an honest place is not called lying'); }
  assert.equal(n, 9 * 40 * 2);
});

test('4. a place sees one request pattern per sweep: one name, one size on the ladder, put then get then del, no list, no retry', async () => {
  const w = world(); await run(w);
  const seq = (k) => w.log.filter((c) => c.place === k).map((c) => c.op);
  assert.deepEqual(seq('fast'), ['putNew', 'get', 'del']); assert.deepEqual(seq('slow'), ['putNew', 'get', 'del']); assert.deepEqual(seq('lying'), ['putNew', 'get', 'del']);
  assert.deepEqual(seq('refusing'), ['putNew']); assert.deepEqual(seq('full'), ['putNew']);
  assert.deepEqual(seq('down'), ['putNew', 'del'], 'a put that got no answer may have landed: it is taken away once, not asked again');
  assert.ok(!w.log.some((c) => c.op === 'list'), 'never a list');
  const names = new Set();
  for (const k of Object.keys(w.six)) {
    const mine = w.log.filter((c) => c.place === k), n = new Set(mine.map((c) => c.name)); assert.equal(n.size, 1, `${k}: one name`); const [name] = n; assert.ok(name.startsWith('s1/'), 'a sealed segment name'); names.add(name);
    assert.equal(mine.filter((c) => c.op === 'putNew').length, 1, `${k}: one put, never a retry`);
  }
  assert.equal(names.size, 6, 'a different name at every place: nothing links two of them');
  const sizes = new Set(w.log.filter((c) => c.op === 'putNew').map((c) => c.size)); assert.equal(sizes.size, 1, 'the same size at every place in a sweep'); assert.ok(BUCKETS.includes([...sizes][0]), 'and it is a rung of the ladder');
  // two sweeps: each place sees exactly one pattern PER sweep
  const before = w.log.length; await run(w, { rand: mulberry32(8) });
  for (const k of Object.keys(w.six)) assert.equal(w.log.slice(before).filter((c) => c.place === k && c.op === 'putNew').length, 1, `${k}: one put in the second sweep`);
});

test('5. spaced, never a burst: the cover traffic\'s own cadence between probes, one probe at a time, and no fixed order', async () => {
  const w = world(); await run(w);
  assert.equal(w.gaps.length, 5, 'six probes, five gaps');
  for (const g of w.gaps) assert.ok(g >= BASE_MS && g <= BASE_MS + JITTER_MS, `gap ${g} ms`);
  assert.equal(w.flight.max, 1, 'never two calls at once');
  const first = new Map(), last = new Map(); for (const c of w.log) { if (!first.has(c.place)) first.set(c.place, c.at); last.set(c.place, c.at); }
  const order = [...first.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  for (let i = 1; i < order.length; i++) assert.ok(first.get(order[i]) - last.get(order[i - 1]) >= BASE_MS, `${order[i]} came a whole beat after ${order[i - 1]}`);
  assert.deepEqual([gapMs(() => 0), gapMs(() => 0.9999)], [BASE_MS, BASE_MS + JITTER_MS]);
  const orders = new Set(); for (let seed = 1; seed <= 20; seed++) { const v = world(); await run(v, { rand: mulberry32(seed) }); orders.add([...new Set(v.log.map((c) => c.place))].join()); }
  assert.ok(orders.size > 1, `${orders.size} different orders in 20 sweeps`);
  const none = world(); const r = await sweep({ places: [], now: none.now, rand: mulberry32(1), sleep: none.sleep, passMs: PASS });
  assert.deepEqual([r.readings, r.gaps, none.log], [[], [], []], 'no places: nothing is called, nothing waits');
});

test('6. sealed as a segment is: the same envelope and sealed name, a name the length of a segment\'s, the whole object exactly a rung; the space does not see it', async () => {
  const w = world(), sh = w.shelf('stay', { del: false }), hexKey = N.newSpaceKey(), spaceHex = N.newSpaceKey(), spaceKey = await N.importKey(spaceHex);
  const r = await canary({ name: 'stay', carrier: sh.shelf }, { now: w.now, rand: mulberry32(3), passMs: PASS, key: hexKey, bytes: 16384 });
  const [wire, sealed] = [...sh.history.entries()][0];
  assert.equal(sealed.length, 16384, 'the whole object on the wire is the rung'); assert.equal(sealed.length - OVERHEAD, 16384 - OVERHEAD);
  // a real segment, through segmentCarrier itself, on another shelf
  const real = w.shelf('real', { del: false }), sealer = N.nameSealer(spaceHex);
  await N.segmentCarrier(real.shelf, spaceKey, 'tag', sealer).putNew('0123abcd.9f3e/000001-1-deadbeef.seg', new Uint8Array(300));
  const [realWire] = [...real.history.keys()];
  assert.ok(wire.startsWith('s1/') && realWire.startsWith('s1/')); assert.equal(wire.length, realWire.length, 'a sealed name as long as a segment\'s');
  // it opens as a segment does: segmentCarrier.get, under the canary's key, finds the same sealed object by its name
  const canarySealer = N.nameSealer(hexKey), logical = await canarySealer.open('seg', '', wire);
  assert.ok(logical && logical.endsWith('.seg') && logical.includes('/'), 'the name opens under the canary\'s key only');
  assert.match(logical, /^[0-9a-f]{8}\.[0-9a-f]{4}\/\d{6}-[1-9]-[0-9a-f]{8}\.seg$/);   // regex-ok: a name's format, not language
  assert.equal(await N.nameSealer(spaceHex).open('seg', '', wire), null, 'the space\'s own key does not open it');
  const back = await N.segmentCarrier(sh.shelf, await N.importKey(hexKey), 'tag', canarySealer).get(logical);
  assert.ok(back && back.length === 16384 - OVERHEAD && back.every((x) => x === 0), 'segmentCarrier.get reads it back: the same sealing path');
  // a device of the space listing that shelf sees nothing of its own: the canary is a name its sealer does not open
  assert.deepEqual(await N.segmentCarrier(sh.shelf, spaceKey, 'tag', sealer).list(), [], 'not listed as one of the space\'s segments');
  assert.equal(r.left, true); assert.equal(r.wire, wire); assert.equal(r.cleanup, 'no-del');
});

test('7. what a failed call means is the engine\'s own reading (addendum section 1), and a place the engine is waiting out is not asked', async () => {
  const err = (status) => Object.assign(new Error('x'), { status }), s = (status, step) => verdict(err(status), step);
  assert.deepEqual([s(401), s(403), s(404), s(409), s(413), s(507)].map((v) => [v.class, v.why]), [['refused', 'no-pass'], ['refused', 'owner-key'], ['refused', 'absent'], ['lying', 'name-taken'], ['refused', 'too-large'], ['full', 'full']]);
  assert.deepEqual(s(404, 'get'), { class: 'lying', why: 'absent-after-write' });
  for (const e of [err(408), err(429), err(502), err(503), err(504), new TypeError('fetch failed'), Object.assign(new Error('t'), { name: 'AbortError' }), Object.assign(new Error('x'), { code: 'ECONNREFUSED' })]) assert.equal(verdict(e).class, 'unreachable', String(e && e.status || e));
  for (const code of [400, 405, 500, 501, 505]) assert.deepEqual([s(code).class], ['refused'], `${code}: it answered no and is up`);
  assert.deepEqual(verdict(Object.assign(new Error('not tried'), { backoff: true })), { held: true });
  const w = world(), held = w.shelf('held', { putFails: () => Object.assign(new Error('not tried for now'), { backoff: true }) });
  const r = await sweep({ places: [{ name: 'held', carrier: held.shelf }, { name: 'fast', carrier: w.shelf('f').shelf }], now: w.now, rand: mulberry32(2), sleep: w.sleep, passMs: PASS });
  assert.deepEqual([r.readings.map((x) => x.label), r.skipped.map((x) => x.label)], [['fast'], ['held']], 'no reading for a place that was not called');
  assert.equal(w.log.filter((c) => c.place === 'held').map((c) => c.op).join(), 'putNew', 'and it was not asked a second time');
  const thin = world(), nothing = thin.shelf('nothing', { getAs: () => null }); const q = await canary({ name: 'n', carrier: nothing.shelf }, { now: thin.now, passMs: PASS });
  assert.deepEqual([q.class, q.why, nothing.store.size], ['lying', 'absent-after-write', 0], 'accepted, then "not there": it contradicts itself, and what it took is removed');
});

test('8. where a place cannot delete, the canary stays and the reading says so; where it can, it goes, whatever else happened', async () => {
  const w = world();
  const cases = {
    'no del at all': w.shelf('a', { del: false }),
    'del refused (the relay removes only key objects: 405)': w.shelf('b', { delFails: w.status(405) }),
    'del not answered': w.shelf('c', { delFails: () => new TypeError('fetch failed') }),
    'del works': w.shelf('d'),
  };
  const out = {}; for (const [k, sh] of Object.entries(cases)) out[k] = await canary({ name: k, carrier: sh.shelf }, { now: w.now, rand: mulberry32(5), passMs: PASS });
  assert.deepEqual(Object.values(out).map((x) => [x.class, x.cleanup, x.left]), [['fast', 'no-del', true], ['fast', 'refused', true], ['fast', 'no-answer', true], ['fast', 'deleted', false]], 'the class is the place\'s answer; the cleanup is said beside it');
  assert.deepEqual(Object.values(cases).map((x) => x.store.size), [1, 1, 1, 0], 'only where del works is nothing left');
  for (const [k, x] of Object.entries(out)) assert.equal(x.wire !== null, x.left, `${k}: the name it stays under is kept so it can be taken away later`);
  // a put that got no answer but landed: taken away once the place can be reached
  const landed = w.shelf('late'), put = landed.shelf.putNew; landed.shelf.putNew = async (n, b) => { await put(n, b); throw Object.assign(new Error('timed out'), { name: 'AbortError' }); };
  const l = await canary({ name: 'late', carrier: landed.shelf }, { now: w.now, rand: mulberry32(6), passMs: PASS });
  assert.deepEqual([l.class, l.cleanup, landed.store.size], ['unreachable', 'deleted', 0], 'it landed after the wait; it is removed');
  // a call that never comes back is waited for, then it is no answer
  const hung = { putNew: () => new Promise(() => {}), get: () => new Promise(() => {}), del: () => new Promise(() => {}) };
  const h = await canary({ name: 'hung', carrier: hung }, { now: w.now, rand: mulberry32(9), passMs: PASS, giveUpMs: 15 });
  assert.deepEqual([h.class, h.cleanup, h.why], ['unreachable', 'no-answer', 'no answer'], 'a place that hangs is unreachable, and the canary says it may be left');
});

test('9. kept on this device only: a sealed secret, a hash for the key, a label with no token, bounded; the first sweep is the smallest rung, later ones draw from the ladder', async () => {
  const kept = { saved: null, saves: 0 }, keep = { load: async () => kept.saved && JSON.parse(kept.saved), save: async (o) => { kept.saved = JSON.stringify(o); kept.saves++; } };
  const w = world(), secret = 'SECRET-TOKEN-do-not-store', sh = w.shelf('mb');
  const places = [{ uri: `mailbox:https://mail.example.org/v1#${secret}`, shelf: sh.shelf }];
  const r1 = await sweep({ places, now: w.now, rand: () => 0.99, sleep: w.sleep, passMs: PASS, keep });
  assert.equal(r1.bytes, BUCKETS[0], 'the first sweep a device makes is the smallest rung, whatever rand says');
  assert.ok(kept.saves >= 1 && kept.saved); assert.ok(!kept.saved.includes(secret) && !kept.saved.includes('mail.example.org/v1'), 'neither the token nor the path is kept');
  assert.equal(r1.readings[0].label, 'mailbox:mail.example.org'); assert.ok(!JSON.stringify(r1).includes(secret));
  assert.ok(!kept.saved.includes('eodb-conn') && !kept.saved.includes('"key"'), 'no sign-in and no key');
  // a new memory over the same secret knows it is not the first sweep
  const mem = sweepMemory({ keep }); await mem.hydrate(); assert.equal(mem.empty(), false); assert.equal(mem.readings(r1.readings[0].id).length, 1);
  const r2 = await sweep({ places, now: w.now, rand: () => 0.99, sleep: w.sleep, passMs: PASS, keep });
  assert.equal(r2.bytes, BUCKETS[BUCKETS.length - 1], 'later sweeps draw a rung from the ladder');
  const seen = new Set(); for (let seed = 1; seed <= 40; seed++) { const v = world(); const x = await sweep({ places: [{ name: 'p', carrier: v.shelf('p').shelf }], now: v.now, rand: mulberry32(seed), sleep: v.sleep, passMs: PASS, memory: Object.assign(sweepMemory(), { empty: () => false }) }); seen.add(x.bytes); }
  assert.deepEqual([...seen].sort((a, b) => a - b), [...BUCKETS], 'every rung is drawn, and nothing off the ladder');
  // bounded
  const small = sweepMemory({ caps: { rows: 3, places: 2 } });
  for (let i = 0; i < 10; i++) await small.remember({ id: `p${i % 4}`, label: `p${i % 4}`, n: i });
  assert.ok(small.latest().length <= 2 && small.readings('p3').length <= 3); assert.equal(CAPS.rows, 32);
  // a broken secret is a first sweep, not a failure
  const broken = sweepMemory({ keep: { load: async () => { throw new Error('bad secret'); }, save: async () => { throw new Error('read only'); } } });
  await broken.hydrate(); assert.equal(broken.empty(), true); await broken.remember({ id: 'x', label: 'x' }); assert.equal(broken.latest().length, 1, 'the memory still works when the secret does not');
});

test('10. no default is typed for what slow means or for a size: both are refused with how to get them', async () => {
  const w = world();
  await assert.rejects(() => sweep({ places: w.places, now: w.now }), (e) => e instanceof TypeError && e.message.includes('passMs') && e.message.includes('syncMs'));
  await assert.rejects(() => canary(w.places[0], { passMs: 0 }), (e) => e instanceof TypeError && e.message.includes('passMs'));
  await assert.rejects(() => sweep({ places: w.places, now: w.now, passMs: PASS, bytes: 5000 }), (e) => e instanceof TypeError && e.message.includes('rung of the ladder'));
  await assert.rejects(() => canary(w.places[0], { passMs: PASS, bytes: 100 }), (e) => e instanceof TypeError && e.message.includes('rung of the ladder'));
  assert.ok(GAPS.length >= 7 && GAPS.every((g) => typeof g === 'string' && g.length > 20), 'the typed gaps are said in words');
});

test('11. which places: every kind of route in the catalog is swept or left alone for a stated reason, and a place offered twice is asked once', async () => {
  for (const r of ROUTES) assert.ok(SWEPT.includes(r.scheme) || LEFT_ALONE[r.scheme], `${r.scheme}: not classed`);
  assert.deepEqual(SWEPT.filter((s) => LEFT_ALONE[s]), [], 'never both');
  const raw = { putNew: async () => {}, get: async () => null };
  const { places, left } = placesFrom([
    { uri: 'relay:https://a.example', raw }, { uri: 'mailbox:https://m.example#tok', raw }, { uri: 'lora:https://gw.example?mtu=200', raw },
    { uri: 'webrtc:peers', raw, direct: true }, { uri: 'nearby:', raw, live: true }, { uri: 'mystery:x', raw }, { uri: 'relay:https://nothing.example' }, { uri: 'file:by-hand', raw },
  ], [{ name: 'Microsoft mail', carrier: raw }]);
  assert.deepEqual(places.map((p) => p.uri || p.name), ['relay:https://a.example', 'mailbox:https://m.example#tok', 'Microsoft mail']);
  assert.equal(left.length, 6); assert.ok(left.every((x) => x.why.length > 10)); assert.ok(!JSON.stringify(left).includes('#tok'), 'a label, never a token');
  assert.ok(left.some((x) => x.why.includes('not been told')), 'a kind it was not told about is said, not guessed');
  const w = world(), one = w.shelf('x');
  const r = await sweep({ places: [{ uri: 'relay:https://x.example', shelf: one.shelf }, { uri: 'relay:https://x.example', shelf: one.shelf }], now: w.now, rand: mulberry32(4), sleep: w.sleep, passMs: PASS });
  assert.equal(r.readings.length, 1); assert.deepEqual(r.skipped.map((x) => x.why), ['offered twice']); assert.equal(w.log.filter((c) => c.op === 'putNew').length, 1);
  const none = await canary({ name: 'broken', carrier: { list: async () => [] } }, { passMs: PASS }); assert.deepEqual([none.class, none.why, none.ms.put], ['refused', 'not-a-shelf', null], 'nothing to call: no request');
  const s = await sweep({ places: w.places, now: w.now, rand: mulberry32(4), sleep: w.sleep, passMs: PASS, stop: (() => { let n = 0; return () => n++ >= 2; })() });
  assert.equal(s.readings.length, 2); assert.equal(s.skipped.filter((x) => x.why === 'stopped').length, 4, 'a sweep that is told to stop stops');
  assert.equal(asPlace({ uri: 'relay:https://x.example', shelf: one.shelf }).label, 'relay:x.example');
});

test('11b. a place whose last canary stayed is only ever given the smallest rung: what stays is its room; one that took it away is given any', async () => {
  const w = world(), keeps = w.shelf('keeps', { del: false }), tidy = w.shelf('tidy');
  const places = [{ name: 'keeps', carrier: keeps.shelf }, { name: 'tidy', carrier: tidy.shelf }], memory = sweepMemory();
  const first = await sweep({ places, now: w.now, rand: mulberry32(1), sleep: w.sleep, passMs: PASS, memory });
  assert.deepEqual(first.readings.map((x) => x.bytes), [BUCKETS[0], BUCKETS[0]], 'the first sweep: the smallest for both'); assert.ok(first.readings.find((x) => x.label === 'keeps').left);
  for (let seed = 1; seed <= 12; seed++) {
    const r = await sweep({ places, now: w.now, rand: mulberry32(seed), sleep: w.sleep, passMs: PASS, memory, bytes: BUCKETS[3] }), got = byLabel(r);
    assert.equal(got.keeps.bytes, BUCKETS[0], 'it keeps what it is given: 1 KiB, whatever the sweep drew'); assert.equal(got.tidy.bytes, BUCKETS[3], 'one that takes it away is given the rung drawn');
  }
  assert.equal(keeps.store.size, 13, 'what stayed is one object a sweep, each 1 KiB'); assert.ok([...keeps.store.values()].every((b) => b.length === BUCKETS[0])); assert.equal(tidy.store.size, 0);
});

// ---- through the real engine: a stand-in shelf under the name of a kind of place the sweep tries, and a real relay on this machine ----
const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (o = {}) => { const s = await openSpace({ holdEverything: true, name: 'home', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...o }); opened.push(s); return s; };
const ids = (s) => s.viewAll().map((e) => e.id).join();
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const instant = async () => {};

test('12. through the engine: space.sweep() reads the places the space holds, writes nothing to the log, keeps its readings in this device\'s secrets, and a stand-in with a del leaves nothing', async () => {
  const sh = world().shelf('stand-in');   // the world's own clock is unused: the engine's real one times the calls
  const A = await open({ adapters: { jmap: () => sh.shelf } });
  await A.share({ routes: ['jmap:standin.example'] }); A.append('ws+', { id: 'w1', name: 'before' }); await A.syncOnce();
  const stored = sh.store.size, before = ids(A);
  const r = await A.sweep({ sleep: instant });
  assert.equal(r.readings.length, 1); assert.ok(['fast', 'slow'].includes(r.readings[0].class), JSON.stringify(r.readings[0]));
  assert.equal(r.readings[0].cleanup, 'deleted'); assert.equal(sh.store.size, stored, 'the shelf holds what it held, and no canary');
  assert.equal(r.bytes, BUCKETS[0], 'the first sweep: the smallest rung');
  assert.equal(ids(A), before, 'the log is the same: a sweep is not an entry, and no fold changes');
  assert.ok(!JSON.stringify(A.viewAll()).includes(r.readings[0].id), 'its readings are not in the log');
  const second = await A.sweep({ sleep: instant, rand: () => 0.99 }); assert.equal(second.bytes, BUCKETS[BUCKETS.length - 1], 'the second sweep knew it was not the first: its memory is in this device\'s secrets');
  assert.equal(sh.store.size, stored); assert.equal(ids(A), before);
  const both = await Promise.all([A.sweep({ sleep: instant }), A.sweep({ sleep: instant })]); assert.equal(both[0], both[1], 'one sweep at a time');
  const extra = await A.sweep({ sleep: instant, places: [{ name: 'Fastmail', carrier: world().shelf('f').shelf }] }); assert.deepEqual(extra.readings.map((x) => x.label).sort(), ['Fastmail', 'jmap'], 'a place a person signed in to is offered by the caller');
});

test('13. against a real relay on this machine: it keeps the canary (it removes only key objects), says so, and the space\'s other device syncs as if nothing was there', async () => {
  const relay = await startRelay(); relays.push(relay);
  const A = await open(), link = await A.share({ routes: [`relay:${relay.url}`] }), J = await open({ join: link });
  A.append('ws+', { id: 'w1', name: 'before' }); await A.syncOnce(); await J.syncOnce(); assert.deepEqual(names(J), ['before']);
  const mine = ids(A), theirs = ids(J);
  const r = await A.sweep({ sleep: instant }), x = r.readings[0];
  assert.deepEqual([x.class, x.cleanup, x.left], ['fast', 'refused', true], JSON.stringify(x));
  assert.ok(x.wire.startsWith('s1/'), 'it stays under a sealed name');
  A.append('ws+', { id: 'w2', name: 'after the sweep' }); await A.syncOnce(); await J.syncOnce(); await A.syncOnce();
  assert.deepEqual(names(J), ['before', 'after the sweep'], 'the other device read on, past the canary');
  assert.equal(ids(A), ids(J), 'one log on both');
  assert.ok(ids(A).startsWith(mine) && ids(J).startsWith(theirs), 'what was there is untouched');
  const rep = J.report(); assert.equal(rep.share.quarantined, 0, 'nothing was refused as damaged or foreign');
  assert.equal(A.routeList()[0].ok, true);
});
