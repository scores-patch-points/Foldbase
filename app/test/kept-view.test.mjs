// ORACLE for the vendored core's kept view (the one local patch, app/vendor/README.txt): the vendored core and upstream's own core (tools/upstream/kept-view/fixtures) are run against each other. The patched core and the original core are driven by the SAME random sequence of operations under the same fake clock, and after
// every step everything either one can say about the log must be identical: the bytes of every stream, entries, fold, toJSON, status, frame, ground, and watch's replay.
// The operations include the ones a kept view could get wrong: a write by ANOTHER writer into the same store between two weaves, a merge, appendTo of a foreign stream, a retraction (and a retraction of a
// retraction, which revives), a duplicate weave (a no-op), a reopened handle, entries woven out of causal order from a second pharos, and reads taken between every step.
// What would show the patch wrong: any one difference. A mutation of the patch (below, by the caller) must make this fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as NEW from '../vendor/pharos/core.mjs';
import * as OLD from '../../tools/upstream/kept-view/fixtures/core-before-kept-view.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
NEW.configure({ cells }); OLD.configure({ cells });

const RealDate = Date; let tick = 0;
const fakeClock = () => { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [1_700_000_000_000 + (++tick) * 1000])); } static now() { return 1_700_000_000_000 + (++tick) * 1000; } }; };
const realClock = () => { globalThis.Date = RealDate; };
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

const SEEDS = 60, RACES = 40;   // 60 logs and 40 races took 1.4 s on an idle machine; every break tried is caught within the first seed
const CELL = 'INS·Figure';
const world = (core) => ({ core, store: core.memoryStore(), store2: core.memoryStore() });
const dumpOf = (w) => JSON.stringify([...w.store.dump()].map(([n, b]) => [n, Buffer.from(b).toString('hex')]));
const norm = (x) => JSON.stringify(x, (k, v) => (v instanceof Uint8Array ? { $b: Buffer.from(v).toString('hex') } : v));

function everything(w, h) {
  const c = w.core;
  const out = { entries: c.entries(h).map((e) => e.id), fold: norm(c.fold(h)), json: norm(c.toJSON(h)), status: norm({ ...c.status(h), dir: null }), frame: norm(c.frame(h)), ground: norm(c.ground(h)) };
  const replay = []; const wt = c.watch(h, { since: 'beginning' }, (e) => replay.push(e.id)); wt.poll(); wt.stop(); out.replay = replay;
  return out;
}

/** the last `n` entries of another log and everything they came after: a part of it with nothing missing. A part with entries missing is ordered differently on purpose (tools/upstream/held-order), and held-order.test.mjs holds those. */
const withPast = (ents, n) => { const want = new Set(ents.slice(-n).map((e) => e.id)); for (let i = ents.length - 1; i >= 0; i--) if (want.has(ents[i].id)) for (const id of [...ents[i].seen, ...ents[i].of]) want.add(id); return ents.filter((e) => want.has(e.id)); };

const DEF = 'DEF·Figure';
let wovenOk = 0, wovenTried = 0;   // how many writes took effect: an oracle whose writes all throw proves nothing

function run(seed, steps, core) {
  const rnd = seeded(seed), pick = (a) => a[Math.floor(rnd() * a.length)], int = (n) => Math.floor(rnd() * n);
  const w = world(core);
  tick = 0; fakeClock();
  try {
    const mine = core.open('oracle', { store: w.store, writer: 'me' });
    const peer = core.open('oracle', { store: w.store, writer: 'you' });      // another writer in the SAME store: its bytes arrive between my writes
    const other = core.open('oracle', { store: w.store2, writer: 'them' });   // a second pharos, joined by merge or by an appended stream
    for (const h of [mine, peer, other]) core.weave(h, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });
    const log = [];
    const ids = (h) => core.entries(h).map((e) => e.id);
    const weave = (h, input) => { wovenTried++; try { const e = core.weave(h, input); wovenOk++; return e; } catch (e) { log.push(['threw', e.code || e.message]); return null; } };
    for (let i = 0; i < steps; i++) {
      const r = rnd();
      try {
        if (r < 0.34) weave(mine, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });                 // few addresses and values: duplicates, reverts, conflicts
        else if (r < 0.46) { const all = ids(mine); weave(mine, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: i }, of: all.length ? [pick(all)] : [] }); }
        else if (r < 0.54) { const all = ids(mine); weave(mine, { cell: 'NUL·Figure', kind: 'retract', addr: `r${i}`, body: { why: 'x' }, of: [pick(all)] }); }   // includes retractions of retractions
        else if (r < 0.64) weave(peer, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });             // a write by another writer between two of mine
        else if (r < 0.72) weave(other, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });
        else if (r < 0.78) core.merge(mine, other);
        else if (r < 0.84) core.appendTo(mine, 'them.phr', withPast(core.entries(other), 3));
        else if (r < 0.92) { const body = { v: int(2) }; weave(mine, { cell: CELL, kind: 'k1', addr: 'a0', body }); weave(mine, { cell: CELL, kind: 'k1', addr: 'a0', body }); }   // a duplicate
        else { const again = core.open('oracle', { store: w.store, writer: 'me' }); log.push(['reopen', norm(everything(w, again))]); }
      } catch (e) { log.push(['threw', e.code || e.message]); }
      if (rnd() < 0.5 || i === steps - 1) log.push([i, dumpOf(w), norm(everything(w, mine))]);
    }
    return log;
  } finally { realClock(); }
}

test('1. the kept view and the rebuilt view say the same, after every step of 60 random logs of 80 steps', () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const a = run(seed, 80, NEW), b = run(seed, 80, OLD);
    assert.equal(a.length, b.length, `seed ${seed}: same number of observations`);
    for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i], `seed ${seed}, observation ${i}`);
  }
  assert.ok(wovenOk / wovenTried > 0.8, `the writes took effect (${wovenOk} of ${wovenTried}): an oracle whose writes throw proves nothing`);
});

// THE RACE: another writer's bytes land in the store between the view weave read and the append weave makes (two processes on one folder, or a sync pass landing mid-write). Single-threaded code cannot do
// that, so the store does it: just before my stream is appended to, the peer's next entry is appended to its own stream. Both cores see the same thing; the answer must be the same, and must include the peer.
function race(seed, core) {
  const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n);
  tick = 0; fakeClock();
  try {
    const inner = core.memoryStore(), peerStore = core.memoryStore();
    const peer = core.open('race', { store: peerStore, writer: 'you' });
    core.weave(peer, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });
    const pending = [], sent = new Set();
    const store = { ...inner, id: inner.id, append(name, bytes) {
      if (name === 'me.phr' && rnd() < 0.6) { const e = core.weave(peer, { cell: CELL, kind: 'k1', addr: `a${int(4)}`, body: { v: int(5) } }); const news = core.entries(peer).filter((x) => !sent.has(x.id)); for (const x of news) sent.add(x.id); core.appendTo({ store: inner }, 'you.phr', news); pending.push(e.id); }
      return inner.append(name, bytes);
    }, stat: (n) => inner.stat(n), list: () => inner.list(), read: (n, a, b) => inner.read(n, a, b), dump: () => inner.dump() };
    const mine = core.open('race', { store, writer: 'me', frame: true });
    core.weave(mine, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });   // a kind has to be declared in the log that writes it, or every write below throws
    const seen = []; let ok = 0;
    for (let i = 0; i < 60; i++) {
      try { core.weave(mine, { cell: CELL, kind: 'k1', addr: `a${int(4)}`, body: { v: int(5) } }); ok++; } catch (e) { seen.push(['threw', e.code]); }
      seen.push([i, norm({ ids: core.entries(mine).map((e) => e.id), frontier: core.fold(mine).frontier, st: { ...core.status(mine), dir: null } })]);
    }
    return { seen, pending, ok };
  } finally { realClock(); }
}

test('2. a writer that lands between the view and the append is never missed (40 racing logs)', () => {
  let raced = 0;
  for (let seed = 1; seed <= RACES; seed++) {
    const a = race(seed, NEW), b = race(seed, OLD);
    assert.deepEqual(a.seen, b.seen, `seed ${seed}`);
    assert.ok(a.ok >= 50, `seed ${seed}: the writes took effect (${a.ok} of 60): a race whose writes all throw proves nothing`);
    raced += a.pending.length;
  }
  assert.ok(raced > 100, `the race really happened (${raced} peer writes landed inside a write; the floor of 100 is typed in, chosen below the 124 of the first run: a declared gap, not a measure)`);
});
