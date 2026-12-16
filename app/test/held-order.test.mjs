// ORACLE for a local patch to the vendored core (app/vendor/README.txt, tools/upstream/held-order): what a log says when SOME OF IT IS NOT HERE.
// THE BUG. An entry names what it came after by id. The core dropped the ids it does not hold and sorted what was left, so an entry whose link to an older one went through a missing entry became ready early and sorted in FRONT of it:
// A sets x, an unrelated M comes after A, B sets x after M; hold A and B without M and latest-wins showed A. One object withheld by a storage place or a relay was enough, and nothing about the writes was concurrent.
// WHAT IS HELD HERE, for random logs written by several devices that sync now and then, and for random PARTS of them (any entries taken out, not only a tail):
//   - an entry that came after another in the whole log is placed after it in the part (the clock of these logs only goes forward; two entries that BOTH have a gap behind them are told apart by their own `at`);
//   - the entries whose whole history is held are exactly where the whole log has them;
//   - wherever the part shows something else than the whole log does, unsettled() names the place;
//   - with nothing missing, everything the core as this patch left it says is what the core before the patch said (the two fixtures, run beside each other), byte for byte;
//   - a space with entries missing still opens, folds, takes writes, and is the whole log again once they arrive.
// NOT held, and pinned as a test below: the newest entries withheld with nothing after them held. That is exactly what the log looked like a moment earlier, and no reader of it alone can tell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as NEW from '../vendor/pharos/core.mjs';
import * as OLD from '../../tools/upstream/held-order/fixtures/core-before-held-order.mjs';
import * as AS_PATCHED from '../../tools/upstream/said-again/fixtures/core-before-said-again.mjs';   // the core as this patch left it, before the later one that changes when a write is a new entry

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const CORE_SRC = fs.readFileSync(new URL('../vendor/pharos/core.mjs', import.meta.url), 'utf8');
NEW.configure({ cells }); OLD.configure({ cells }); AS_PATCHED.configure({ cells });

const RealDate = Date; let tick = 0;
const fakeClock = () => { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [1_700_000_000_000 + (++tick) * 1000])); } static now() { return 1_700_000_000_000 + (++tick) * 1000; } }; };
const realClock = () => { globalThis.Date = RealDate; };
const clocked = (fn) => { fakeClock(); try { return fn(); } finally { realClock(); } };
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const norm = (x) => JSON.stringify(x, (k, v) => (v instanceof Uint8Array ? { $b: Buffer.from(v).toString('hex') } : v));
const ids = (es) => es.map((e) => e.id);

const CELL = 'DEF·Figure', NUL = 'NUL·Figure';
const set = (core, h, addr, body) => core.weave(h, { cell: CELL, kind: 'k', addr, body });
/** a handle over exactly these entries */
const holding = (core, ents, writer = 'reader') => { const h = core.open('t', { store: core.memoryStore(), writer, frame: false }); core.appendTo(h, 'held.phr', ents); return h; };
/** what latest-wins shows: the last live entry at each address and cell */
function shownBy(core, h) {
  const out = new Map();
  for (const e of core.fold(h).entries) if (e.kind !== 'frame') out.set(`${e.addr}\u0000${e.cell}`, e);
  return out;
}

// ---- random whole logs, and parts of them ------------------------------------------------------------------------------------------------------------------------------------------------------
/** a whole log, written by three devices that each know only what they have synced: sequential edits, concurrent edits, unrelated entries in between, withdrawals and withdrawals of withdrawals */
function wholeLog(core, seed, steps = 70) {
  tick = 0;
  return clocked(() => {
    const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)];
    const first = core.open('t', { store: core.memoryStore(), writer: 'w0' });
    core.weave(first, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
    const hs = [first];
    for (let i = 1; i < 3; i++) { const h = core.open('t', { store: core.memoryStore(), writer: `w${i}`, frame: false }); core.merge(h, first); hs.push(h); }
    for (let s = 0; s < steps; s++) {
      const h = pick(hs), r = rnd();
      if (r < 0.22) core.merge(h, pick(hs));
      else if (r < 0.32) { const can = core.entries(h).filter((e) => e.kind === 'k' || e.kind === 'retract'); if (can.length) core.weave(h, { cell: NUL, kind: 'retract', addr: `r${s}`, body: { why: s }, of: [pick(can).id] }); }
      else if (r < 0.70) set(core, h, `x${int(4)}`, { v: s });
      else set(core, h, `other${s}`, { s });
    }
    const all = core.open('t', { store: core.memoryStore(), writer: 'all', frame: false });
    for (const h of hs) core.merge(all, h);
    return core.entries(all);
  });
}
/** for each entry of a whole log (in order), everything it came after */
function ancestry(whole) {
  const anc = new Map();
  for (const e of whole) {
    const a = new Set();
    for (const p of [...e.seen, ...e.of]) { a.add(p); for (const q of anc.get(p)) a.add(q); }
    anc.set(e.id, a);
  }
  return anc;
}
/** parts of a whole log: one entry taken out, a few, many */
function partsOf(whole, seed, each = 12) {
  const rnd = seeded(seed * 7919 + 1), out = [];
  const shares = [0, 0.05, 0.15, 0.4];
  for (let k = 0; k < each; k++) {
    const share = shares[k % shares.length];
    let held;
    if (share === 0) { const i = Math.floor(rnd() * whole.length); held = whole.filter((_, j) => j !== i); }
    else held = whole.filter(() => rnd() > share);
    out.push(held);
  }
  return out;
}

const SEEDS = 30;
/** run `check(whole, anc, held, label)` over the parts of `seeds` whole logs */
function overParts(core, seeds, check) {
  core.configure({ cells });
  for (let seed = 1; seed <= seeds; seed++) {
    const whole = wholeLog(core, seed), anc = ancestry(whole);
    partsOf(whole, seed).forEach((held, k) => check(whole, anc, held, `seed ${seed}, part ${k} (${held.length} of ${whole.length} entries held)`));
  }
}

function laterStaysLater(core, seeds = SEEDS) {
  let pairs = 0;
  overParts(core, seeds, (whole, anc, held, label) => {
    const at = new Map(core.entries(holding(core, held)).map((e, i) => [e.id, i]));
    for (const w of held) for (const y of anc.get(w.id)) if (at.has(y)) {
      pairs++;
      assert.ok(at.get(y) < at.get(w.id), `${label}: ${w.id.slice(0, 8)} was written after ${y.slice(0, 8)} and is placed before it`);
    }
  });
  return pairs;
}
function wholeHistoriesStayPut(core, seeds = SEEDS) {
  let placed = 0, cut = 0;
  overParts(core, seeds, (whole, anc, held, label) => {
    const have = new Set(ids(held)), complete = whole.filter((e) => have.has(e.id) && [...anc.get(e.id)].every((a) => have.has(a)));
    const order = ids(core.entries(holding(core, held)));
    assert.deepEqual(order.slice(0, complete.length), ids(complete), `${label}: the entries whose whole history is held come first, in the order of the whole log`);
    placed += complete.length; cut += held.length - complete.length;
  });
  return { placed, cut };
}
function differencesAreSaid(core, seeds = SEEDS) {
  const seen = { places: 0, rival: 0, behind: 0, listed: 0 };
  core.configure({ cells });
  overParts(core, seeds, (whole, anc, held, label) => {
    const have = new Set(ids(held)), followed = new Set();
    for (const e of held) for (const a of anc.get(e.id)) followed.add(a);
    const tipsHeld = whole.every((e) => have.has(e.id) || followed.has(e.id));   // every missing entry has something held that came after it: it can be known to be missing
    const h = holding(core, held), said = core.unsettled(h), at = new Map(said.map((u) => [`${u.addr}\u0000${u.cell}`, u]));
    const truth = shownBy(core, holding(core, whole)), here = shownBy(core, h), live = new Set(ids(core.fold(h).entries)), liveInWhole = new Set(ids(core.fold(holding(core, whole)).entries));
    seen.listed += said.length;
    for (const [place, e] of here) {
      const t = truth.get(place);
      if (t && norm(t.body) === norm(e.body)) continue;
      const u = at.get(place);
      if (t && live.has(t.id) && liveInWhole.has(e.id)) {   // both stand in both logs, so it is their order that differs
        assert.ok(u && u.rivals.includes(t.id), `${label}: ${e.addr} shows ${norm(e.body)}, the whole log shows ${norm(t.body)}, which is held here, and it is not named as a rival`);
        seen.rival++;
      } else if (tipsHeld) {
        assert.ok(u && u.behind, `${label}: ${e.addr} shows ${norm(e.body)}, the whole log ${t ? `shows ${norm(t.body)}` : 'shows nothing there'}, and nothing says an entry that is not here may have come later`);
        seen.behind++;
      } else continue;
      assert.equal(u.shown, e.id, `${label}: and it names the entry that is shown`);
      seen.places++;
    }
  });
  return seen;
}

// ---- 1. the bug as it was found ---------------------------------------------------------------------------------------------------------------------------------------------------------------
test('1. A sets x, an unrelated M comes after A, B sets x after M: without M the value is still B\'s (120 logs, whatever their ids sort like)', () => {
  let tried = 0;
  for (let n = 0; n < 120; n++) {
    tick = 0;
    const { whole, A, M, Bee } = clocked(() => {
      const h = NEW.open('t', { store: NEW.memoryStore(), writer: 'w1' });
      NEW.weave(h, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
      const A = set(NEW, h, 'x', { v: 'old', n }), M = set(NEW, h, 'unrelated', { n }), Bee = set(NEW, h, 'x', { v: 'new', n });
      return { whole: NEW.entries(h), A, M, Bee };
    });
    assert.equal(NEW.fold(holding(NEW, whole), { addr: 'x' }).entries.at(-1).id, Bee.id, 'control: the whole log shows B');
    const part = holding(NEW, whole.filter((e) => e.id !== M.id));
    assert.deepEqual(ids(NEW.fold(part, { addr: 'x' }).entries), [A.id, Bee.id], `log ${n}: without M, B is still after A and is what latest-wins shows`);
    tried++;
  }
  assert.equal(tried, 120);
});

// ---- 2 to 4. the family: any entries missing, any number of writers ------------------------------------------------------------------------------------------------------------------------------
test('2. whichever entries are missing, an entry that was written after another is placed after it (30 random logs of three devices, 12 parts of each)', () => {
  const pairs = laterStaysLater(NEW);
  assert.ok(pairs > 60_000, `the check met pairs to check (${pairs}; the floor is typed in below the first run: a declared gap, not a measure)`);
});

test('3. the entries whose whole history is held are where the whole log has them, and the ones with a gap behind them come after', () => {
  const { placed, cut } = wholeHistoriesStayPut(NEW);
  assert.ok(placed > 1_200 && cut > 1_200, `both kinds were met (${placed} with their whole history, ${cut} without; floors typed in)`);
});

test('4. wherever a part of a log shows something else than the whole log does, unsettled() names the place: the newer value when it is held, `behind` when it is not', () => {
  const seen = differencesAreSaid(NEW);
  assert.ok(seen.rival > 8, `places where the value of the whole log was held and not shown were met (${seen.rival}; floor typed in)`);
  assert.ok(seen.behind > 60, `places where the value of the whole log was not held, or was withdrawn by an entry that is not here, were met (${seen.behind}; floor typed in)`);
});

/** both values were written after a gap, each after a different one: neither names a missing entry itself */
function valuesEachPastAGap(core) {
  core.configure({ cells });
  tick = 0;
  clocked(() => {
    const h = core.open('t', { store: core.memoryStore(), writer: 'w1' });
    core.weave(h, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
    const M1 = set(core, h, 'other1', {}); set(core, h, 'other2', {});
    const A = set(core, h, 'x', { v: 1 });
    const M2 = set(core, h, 'other3', {}); set(core, h, 'other4', {});
    const Bee = set(core, h, 'x', { v: 2 });
    const part = holding(core, core.entries(h).filter((e) => e.id !== M1.id && e.id !== M2.id)), [u] = core.unsettled(part, { addr: 'x' });
    assert.ok(u && u.shown === Bee.id, 'the later value is shown');
    assert.deepEqual(u.rivals, [A.id], 'and the earlier one is named: nothing held here proves which of the two came last');
  });
}
test('4b. two values with a different gap behind each are shown in the order they were written, and reported, because only their clocks say so', () => { valuesEachPastAGap(NEW); });

test('5. with nothing missing nothing is unsettled, and a part that is only the beginning of a log folds as that beginning', () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const whole = wholeLog(NEW, seed);
    assert.deepEqual(NEW.unsettled(holding(NEW, whole)), [], `seed ${seed}`);
    const some = whole.slice(0, Math.ceil(whole.length * 0.6)), h = holding(NEW, some);
    assert.deepEqual(ids(NEW.entries(h)), ids(some), `seed ${seed}: the order of the beginning is the beginning of the order`);
    assert.deepEqual(NEW.unsettled(h), [], `seed ${seed}`);
  }
});

test('6. THE LIMIT, pinned: the newest value withheld with nothing after it held is the log of a moment before, and nothing here can tell', () => {
  tick = 0;
  const whole = clocked(() => {
    const h = NEW.open('t', { store: NEW.memoryStore(), writer: 'w1' });
    NEW.weave(h, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
    set(NEW, h, 'x', { v: 'old' }); set(NEW, h, 'x', { v: 'new' });
    return NEW.entries(h);
  });
  const h = holding(NEW, whole.slice(0, -1));
  assert.equal(NEW.fold(h, { addr: 'x' }).entries.at(-1).body.v, 'old');
  assert.deepEqual(NEW.unsettled(h), []);
});

// ---- 7. writing while something is missing -------------------------------------------------------------------------------------------------------------------------------------------------------
function sayingItAgain(core) {
  core.configure({ cells });
  tick = 0;
  clocked(() => {
    const make = () => { const h = core.open('t', { store: core.memoryStore(), writer: 'w1' }); core.weave(h, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } }); return h; };
    const last = (h) => core.fold(h, { addr: 'x' }).entries.at(-1).body.v;
    // the older value and the newer are both held, the link between them is not: setting it back to the older value is a new write
    let h = make();
    let A = set(core, h, 'x', { v: 1 }), M = set(core, h, 'unrelated', {}); set(core, h, 'x', { v: 2 });
    let whole = core.entries(h), part = holding(core, whole.filter((e) => e.id !== M.id), 'w1');
    let again = set(core, part, 'x', { v: 1 });
    assert.notEqual(again.id, A.id, 'x was 2 since 1 was said: saying 1 again is a new entry, though the link between the two is not here');
    assert.equal(last(part), 1, 'and it is what is shown');
    core.appendTo(part, 'late.phr', [whole.find((e) => e.id === M.id)]);
    assert.equal(last(part), 1, 'and still is when the missing entry arrives');
    // the newer value is not held at all, only something that came after it: the old value looks current, and saying it must not be swallowed
    h = make();
    A = set(core, h, 'x', { v: 1 }); const Bee = set(core, h, 'x', { v: 2 }); set(core, h, 'unrelated', {});
    whole = core.entries(h); part = holding(core, whole.filter((e) => e.id !== Bee.id), 'w1');
    assert.equal(last(part), 1, 'control: 2 is not here, so 1 is what is shown');
    again = set(core, part, 'x', { v: 1 });
    assert.notEqual(again.id, A.id, 'something that is not here came after 1: saying 1 again is a new entry');
    core.appendTo(part, 'late.phr', [Bee]);
    assert.equal(last(part), 1, 'and when the 2 arrives, what the person said after it stands');
    // what has been said after everything held, and after every gap, is still said: no new entry
    h = make();
    set(core, h, 'x', { v: 1 }); M = set(core, h, 'unrelated', {}); set(core, h, 'x', { v: 2 });
    part = holding(core, core.entries(h).filter((e) => e.id !== M.id), 'w1');
    const once = set(core, part, 'x', { v: 3 }), bytes = core.entries(part).length, twice = set(core, part, 'x', { v: 3 });
    assert.equal(twice.id, once.id, 'the same thing said twice in a row is one entry, with entries missing too');
    assert.equal(core.entries(part).length, bytes);
    // said after every gap, and then another device's value arrives that it never saw and whose own history is whole: which of the two is newer is not proven, so saying it again is a new entry
    h = make();
    const beginning = core.entries(h);
    M = set(core, h, 'unrelated', {}); set(core, h, 'unrelated too', {});
    part = holding(core, core.entries(h).filter((e) => e.id !== M.id), 'w1');
    const mine = set(core, part, 'x', { v: 1 });
    const theirs = set(core, holding(core, beginning, 'w2'), 'x', { v: 9 });
    core.appendTo(part, 'theirs.phr', [theirs]);
    again = set(core, part, 'x', { v: 1 });
    assert.notEqual(again.id, mine.id, 'another value is held that is not proven older: saying 1 again is a new entry, after both');
    assert.equal(last(part), 1);
    assert.equal(core.unsettled(part, { addr: 'x' }).flatMap((u) => u.rivals).length, 0, 'and it settles the place: no held value is a rival of it');
  });
}
test('7. a value set back while entries are missing is written, not swallowed as "already said"', () => { sayingItAgain(NEW); });

function keptAsRebuilt(core, seeds = 12) {
  core.configure({ cells });
  for (let seed = 1; seed <= seeds; seed++) {
    const whole = wholeLog(core, seed), rnd = seeded(seed + 99), int = (n) => Math.floor(rnd() * n);
    const held = whole.filter((e) => e.kind === 'frame' || e.kind === 'kind' || rnd() > 0.2);
    tick = 1000;
    clocked(() => {
      const h = holding(core, held);
      core.entries(h);
      for (let i = 0; i < 30; i++) {
        const all = core.entries(h);
        const can = all.filter((e) => e.kind === 'k' || e.kind === 'retract');
        if (can.length && rnd() < 0.15) core.weave(h, { cell: NUL, kind: 'retract', addr: `again${i}`, body: {}, of: [can[int(can.length)].id] });
        else set(core, h, `x${int(4)}`, { mine: i });
        const fresh = core.open('t', { store: h.store, writer: 'fresh', frame: false });
        assert.deepEqual(ids(core.entries(h)), ids(core.entries(fresh)), `seed ${seed}, write ${i}: the order kept between writes is the order a rebuild gives`);
        assert.equal(norm(core.unsettled(h)), norm(core.unsettled(fresh)), `seed ${seed}, write ${i}: and what is unsettled is what a rebuild says`);
      }
    });
  }
}
test('8. the view kept between writes is the one a rebuild gives, with entries missing too', () => { keptAsRebuilt(NEW); });

test('9. nothing is bricked: a log with entries gone opens, folds and takes writes, and when the rest arrives, in any order and a few at a time, it is the whole log again', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const whole = wholeLog(NEW, seed), rnd = seeded(seed + 7);
    const held = whole.filter((e) => e.kind === 'frame' || e.kind === 'kind' || rnd() > 0.35);
    tick = 2000;
    clocked(() => {
      const h = holding(NEW, held);
      const mine = set(NEW, h, 'x0', { mine: seed });
      assert.equal(NEW.fold(h, { addr: 'x0' }).entries.at(-1).id, mine.id, `seed ${seed}: a write made with entries missing is what is shown`);
      const have = new Set(ids(held)), rest = whole.filter((e) => !have.has(e.id)).map((e) => [rnd(), e]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      while (rest.length) { NEW.appendTo(h, 'later.phr', rest.splice(0, 1 + Math.floor(rnd() * 5))); NEW.fold(h); }
      assert.equal(NEW.status(h).dangling, 0);
      assert.deepEqual(ids(NEW.entries(h)), ids(NEW.entries(holding(NEW, [...whole, mine]))), `seed ${seed}: the same order as a device that never missed anything`);
      assert.deepEqual(NEW.unsettled(h), []);
    });
  }
});

// ---- 10. with nothing missing, nothing changed ---------------------------------------------------------------------------------------------------------------------------------------------------
const FILTERS = [undefined, { addr: 'a1' }, { cell: CELL }, { kind: 'k' }, { addr: 'a3', cell: CELL }];
/** one random session on `core` in which the store never lacks an entry that another names: everything the core can say, after every step */
function session(core, seed, seen) {
  tick = 0;
  return clocked(() => {
    const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)];
    const store = core.memoryStore(), store2 = core.memoryStore();
    const mine = core.open('oracle', { store, writer: 'me' }), peer = core.open('oracle', { store, writer: 'you' });
    core.weave(mine, { cell: CELL, kind: 'kind', addr: 'kind:k', body: { name: 'k', cell: CELL } });
    const other = core.open('oracle', { store: store2, writer: 'them', frame: false });
    core.merge(other, mine);
    const log = [], all = (h) => ids(core.entries(h));
    const weave = (h, input) => { try { const e = core.weave(h, input); log.push(['wove', e.id]); seen.wrote++; } catch (e) { log.push(['threw', e.code || e.message]); } };
    for (let i = 0; i < 80; i++) {
      const r = rnd();
      if (r < 0.32) weave(mine, { cell: CELL, kind: 'k', addr: `a${int(5)}`, body: { v: int(3) } });
      else if (r < 0.43) weave(mine, { cell: CELL, kind: 'k', addr: `a${int(5)}`, body: { v: i }, of: [pick(all(mine))] });
      else if (r < 0.53) weave(mine, { cell: NUL, kind: 'retract', addr: `r${i}`, body: { why: 'x' }, of: [pick(all(mine))] });
      else if (r < 0.63) weave(peer, { cell: CELL, kind: 'k', addr: `a${int(5)}`, body: { v: int(3) } });
      else if (r < 0.73) weave(other, { cell: CELL, kind: 'k', addr: `a${int(5)}`, body: { v: int(3) } });
      else if (r < 0.79) core.merge(mine, other);
      else if (r < 0.84) core.merge(other, mine);
      else if (r < 0.92) { const body = { v: int(2) }; weave(mine, { cell: CELL, kind: 'k', addr: 'a0', body }); weave(mine, { cell: CELL, kind: 'k', addr: 'a0', body }); }
      else { const again = core.open('oracle', { store, writer: 'me' }); log.push(['reopen', norm(core.fold(again)), norm(core.status(again))]); }
      const st = core.status(mine), f = core.fold(mine, pick(FILTERS)), replay = [];
      assert.equal(st.dangling, 0, 'this session is of whole logs');
      const wt = core.watch(mine, { since: 'beginning' }, (e) => replay.push(e.id)); wt.poll(); wt.stop();
      log.push([i, all(mine), norm(f), norm(core.toJSON(mine)), norm({ ...st, dir: null }), Object.keys(f).join(','), Object.keys(st).join(','), norm(core.frame(mine)), norm(core.ground(mine)), replay.join(), norm([...store.dump()]), core.exportLines(mine)]);
      if (f.conflicts.length) seen.conflicts++;
      seen.retracted += st.retracted ? 1 : 0;
    }
    return log;
  });
}
test('10. a log with nothing missing is exactly what it was: every entry written, every fold, status, frame, ground, replay and stored byte, against the core before the patch (30 random logs of 80 steps)', () => {
  const seen = { wrote: 0, conflicts: 0, retracted: 0 }, ignore = { wrote: 0, conflicts: 0, retracted: 0 };
  for (let seed = 1; seed <= 30; seed++) {
    const a = session(AS_PATCHED, seed, seen), b = session(OLD, seed, ignore);
    assert.equal(a.length, b.length, `seed ${seed}: same number of observations`);
    for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i], `seed ${seed}, observation ${i}`);
  }
  assert.ok(seen.wrote > 1200 && seen.conflicts > 60 && seen.retracted > 600, `writes took effect, conflicts and withdrawals were met (${JSON.stringify(seen)}; floors typed in)`);
});

// ---- 11 and 12. the real thing: a relay with one object taken out of it, and a device that joins --------------------------------------------------------------------------------------------------
const objects = (r) => [...new Set([...r.boxes.values()].flatMap((m) => [...m.keys()]))];
const pieces = async (r, key) => { const sealer = N.nameSealer(key), out = []; for (const n of objects(r)) { if (!n.startsWith('s1/')) continue; const o = await sealer.open('seg', N.routeSalt(r.url), n); if (o) out.push(o); } return out; };
const drop = async (r, key, clear) => { const sealer = N.nameSealer(key); let n = 0; for (const c of clear) { const raw = await sealer.seal('seg', N.routeSalt(r.url), c); for (const m of r.boxes.values()) if (m.delete(raw)) n++; } return n; };
/** a space on a relay: a table with one cell, then `writes` each sent as a piece of its own, then the piece of write number `withhold` is deleted from the relay, and a fresh device joins */
async function joinedWithout(writes, withhold) {
  const r = await startRelay({ port: 0 }), opened = [];
  const open = async (extra = {}) => { const sp = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
  const end = async () => { for (const sp of opened) sp.close(); await r.close(); };
  try {
    const A = await open();
    A.append('ws+', { id: 'w1', name: 'Work' }); A.append('tb+', { id: 't1', ws: 'w1', name: 'Budget' }); A.append('fld+', { tb: 't1', id: 'f1', n: 'Amount', t: 'text' }); A.append('row+', { tb: 't1', id: 'r1', v: { f1: 'start' } });
    const link = await A.share({ routes: [`relay:${r.url}`] }), key = parseJoin(link).key;
    await A.settle(); await A.syncOnce();
    const sent = [];
    for (const [op, body] of writes) {
      const before = new Set(await pieces(r, key));
      A.append(op, body); await A.settle(); await A.syncOnce();
      sent.push((await pieces(r, key)).filter((n) => !before.has(n) && !n.startsWith(`${A.writer}.head/`)));
    }
    assert.equal(sent[withhold].length, 1, 'the write is one object on the relay');
    assert.ok(await drop(r, key, sent[withhold]) >= 1, 'and it is deleted there');
    const F = await open({ join: link });
    for (let i = 0; i < 3; i++) await F.syncOnce();
    return { F, end, cells: F.view().filter((e) => e.op === 'cell=').map((e) => e.body.v), rows: F.view().filter((e) => e.op === 'ws+').map((e) => e.body.id) };
  } catch (e) { await end(); throw e; }
}
const cell = (v) => ['cell=', { tb: 't1', rid: 'r1', fid: 'f1', v }];
const unrelated = ['ws+', { id: 'w2', name: 'unrelated' }];

// the ids differ from run to run and the old order followed them (the older value was shown in about three runs of four), so it is asked four times
test('11. a relay withholds the one object between two edits of a cell: a device that joins shows the newer value (4 runs)', async () => {
  const got = [];
  for (let run = 0; run < 4; run++) {
    const s = await joinedWithout([cell('old'), unrelated, cell('new')], 1);
    try {
      assert.ok(!s.rows.includes('w2') && s.cells.length === 2, 'control: the object really did not arrive, and both edits of the cell did');
      got.push(s.cells.at(-1));
    } finally { await s.end(); }
  }
  assert.deepEqual(got, Array(4).fill('new'));
});

test('12. a relay withholds the newer edit itself, and something written after it arrives: the device can only show the older value, and space.unsettled() says the cell may have moved on', async () => {
  const s = await joinedWithout([cell('old'), cell('new'), unrelated], 1);
  try {
    assert.deepEqual(s.cells, ['old'], 'control: only the older edit is here');
    assert.ok(s.rows.includes('w2'), 'control: what was written after the withheld edit is here');
    const edit = s.F.view().find((e) => e.op === 'cell='), u = s.F.unsettled().find((x) => x.addr === edit.addr);
    assert.ok(u, 'the cell is reported');
    assert.equal(u.shown, edit.id); assert.equal(u.behind, true);
  } finally { await s.end(); }
});

// ---- 13. the breaks. Each is a text change to the vendored core, loaded as a module of its own, and each must be caught ------------------------------------------------------------------------------
const BREAKS = [
  ['an entry with a gap behind it is sorted in among the whole ones', 'if (x !== y) return x ? 1 : -1;', 'if (x !== y) return cmp(a, b);', (M) => laterStaysLater(M, 8)],
  ['two entries with a gap behind them are sorted by cell and id, not by when they were written', "if (x && a.at !== b.at) return a.at < b.at ? -1 : 1;", '', (M) => laterStaysLater(M, 8)],
  ['a gap is not inherited by what came after', 'if (!cut.has(s)) { cut.add(s); todo.push(s); }', '', valuesEachPastAGap],
  ['"already said" is believed whatever is missing', 'if (!superseded(e) && !(v.cut && unproven(e))) return e;', 'if (!superseded(e)) return e;', sayingItAgain],
  ['"already said" is believed though something that is not here may have come later', 'if (v.broken.some((id) => !anc.has(id))) return true;', '', sayingItAgain],
  ['"already said" is believed over another value that is not proven older', '!anc.has(c.id) && canonical(c.body) !== mine) return true;', 'false) return true;', sayingItAgain],
  ['held rivals are not named', 'const rivals = other.filter(', 'const rivals = [].filter(', (M) => differencesAreSaid(M, 12)],
  ['nothing is ever behind', 'const behind = v.broken.some((id) => !anc.has(id));', 'const behind = false;', (M) => differencesAreSaid(M, 12)],
];
let loaded = 0;
async function mutant(from, to) {
  assert.equal(CORE_SRC.split(from).length - 1, 1, `the break's text is in the core exactly once: ${from.slice(0, 70)}`);
  const src = CORE_SRC.replace(from, () => to), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'held-order-')), file = path.join(dir, `core-${++loaded}.mjs`);
  fs.writeFileSync(file, src);
  try { return await import(`${pathToFileURL(file).href}?n=${loaded}`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('13. each break of the patch, made on purpose, is caught', async () => {
  for (const [what, from, to, check] of BREAKS) {
    const M = await mutant(from, to);
    let red = null;
    try { check(M); } catch (e) { red = e; }
    if (red && process.env.SHOW_BREAKS) console.log('   break:', what, '=>', String(red.message).split('\n')[0].slice(0, 160));
    assert.ok(red, `nothing noticed: ${what}`);
  }
});
