// ORACLE for the third local patch to the vendored core (app/vendor/README.txt, tools/upstream/lazy-conflicts): fold() and status() find the log's conflicts WHEN ASKED, not on every call.
// MEASURED first (tools/measure-read-cost.mjs, app/hyphae/PHAROS.md section 1c): opening a stored log of 8,000 entries took 2.6 s of CPU and 32,000 took 48 s, over 90% of it in findConflicts (walkBack, preds), reached by the
// `core.fold(h).entries.some(...)` the engine runs when it opens a space, and by every later call of people(), profile() and deviceNames(). Walking back from the newest entry of every address whose bodies differ costs the length
// of the log for each, so the cost of one fold() followed the SQUARE of the log.
// The oracle is the core as it was (the fixture, eager) run beside the vendored core (lazy) through the same random operations as app/test/kept-view.test.mjs (writes by another writer between mine, a merge, a foreign
// stream, retractions and retractions of retractions, duplicates, a reopened handle), and after every step everything either can say is compared. What is NEW here is that results of fold() and status() are HELD while the
// log goes on, and read later: the lazy one must say what the eager one said AT THE TIME OF THE CALL, not what is true now. Each break of the patch (a text change to the vendored core, made here, loaded as a module of its own)
// must turn this red. The floors are typed in below the values of the first run (a declared gap, not a measure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as NEW from '../vendor/pharos/core.mjs';
import * as OLD from '../../tools/upstream/lazy-conflicts/fixtures/core-before-lazy-conflicts.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const CORE_SRC = fs.readFileSync(new URL('../vendor/pharos/core.mjs', import.meta.url), 'utf8');
NEW.configure({ cells }); OLD.configure({ cells });

const RealDate = Date; let tick = 0;
const fakeClock = () => { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [1_700_000_000_000 + (++tick) * 1000])); } static now() { return 1_700_000_000_000 + (++tick) * 1000; } }; };
const realClock = () => { globalThis.Date = RealDate; };
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const norm = (x) => JSON.stringify(x, (k, v) => (v instanceof Uint8Array ? { $b: Buffer.from(v).toString('hex') } : v));
const cpu = (fn) => { const c0 = process.cpuUsage(); const r = fn(); const c = process.cpuUsage(c0); return { ms: (c.user + c.system) / 1000, r }; };

/** the last `n` entries of another log and everything they came after: a part of it with nothing missing. A part with entries missing is ordered differently on purpose (tools/upstream/held-order), and held-order.test.mjs holds those. */
const withPast = (ents, n) => { const want = new Set(ents.slice(-n).map((e) => e.id)); for (let i = ents.length - 1; i >= 0; i--) if (want.has(ents[i].id)) for (const id of [...ents[i].seen, ...ents[i].of]) want.add(id); return ents.filter((e) => want.has(e.id)); };
const SEEDS = 40, STEPS = 70, CELL = 'INS·Figure', DEF = 'DEF·Figure';
const FILTERS = [undefined, { addr: 'a1' }, { cell: CELL }, { kind: 'k1' }, { addr: 'a3', cell: CELL }];

/** one random session on `core`: what it observed, in order. `seen` counts what the floors need. */
function session(seed, core, seen) {
  const rnd = seeded(seed), pick = (a) => a[Math.floor(rnd() * a.length)], int = (n) => Math.floor(rnd() * n);
  const store = core.memoryStore(), store2 = core.memoryStore();
  tick = 0; fakeClock();
  try {
    const mine = core.open('oracle', { store, writer: 'me' }), peer = core.open('oracle', { store, writer: 'you' }), other = core.open('oracle', { store: store2, writer: 'them' });
    for (const h of [mine, peer, other]) core.weave(h, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });
    const log = [], held = [], ids = (h) => core.entries(h).map((e) => e.id);
    const weave = (h, input) => { try { return core.weave(h, input); } catch (e) { log.push(['threw', e.code || e.message]); return null; } };
    for (let i = 0; i < STEPS; i++) {
      const r = rnd();
      try {
        if (r < 0.34) weave(mine, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });
        else if (r < 0.46) { const all = ids(mine); weave(mine, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: i }, of: all.length ? [pick(all)] : [] }); }
        else if (r < 0.54) { const all = ids(mine); weave(mine, { cell: 'NUL·Figure', kind: 'retract', addr: `r${i}`, body: { why: 'x' }, of: [pick(all)] }); }
        else if (r < 0.64) weave(peer, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });
        else if (r < 0.72) weave(other, { cell: CELL, kind: 'k1', addr: `a${int(5)}`, body: { v: int(3) } });
        else if (r < 0.78) core.merge(mine, other);
        else if (r < 0.84) core.appendTo(mine, 'them.phr', withPast(core.entries(other), 3));
        else if (r < 0.92) { const body = { v: int(2) }; weave(mine, { cell: CELL, kind: 'k1', addr: 'a0', body }); weave(mine, { cell: CELL, kind: 'k1', addr: 'a0', body }); }
        else { const again = core.open('oracle', { store, writer: 'me' }); log.push(['reopen', norm(core.fold(again)), norm(core.status(again))]); }
      } catch (e) { log.push(['threw', e.code || e.message]); }
      // taken now, READ LATER: a fold and a status held across the writes that follow
      if (rnd() < 0.5) held.push({ at: i, f: core.fold(mine, pick(FILTERS)), s: core.status(mine), logLen: ids(mine).length });
      if (held.length > 8) held.shift();
      for (const x of held) {
        if (rnd() < 0.45) {
          const c = x.f.conflicts, c2 = x.f.conflicts, st = x.s.conflicts;
          log.push(['held', x.at, i, norm(c), c === c2, st]);
          if (x.logLen !== ids(mine).length) { seen.afterWrites++; if (c.length) seen.afterWritesNonEmpty++; }
          if (c.length) seen.nonEmpty++;
          seen.reads++;
        }
      }
      // read at once, with every filter, as everything else says it
      const f = core.fold(mine, pick(FILTERS)), st = core.status(mine);
      if (f.conflicts.length) seen.liveNonEmpty++;
      log.push([i, norm(f), norm(core.toJSON(mine)), norm({ ...st, dir: null }), Object.keys(f).join(','), Object.keys(st).join(','), norm(core.fold(mine).conflicts)]);
    }
    log.push(['end', norm(core.fold(mine)), norm(core.toJSONL(mine))]);
    return log;
  } finally { realClock(); }
}

/** the oracle: the same sessions on the eager core and on `core`; throws on the first difference. Returns what the floors need. */
function compare(core, seeds = SEEDS) {
  core.configure({ cells });
  const seen = { reads: 0, nonEmpty: 0, afterWrites: 0, afterWritesNonEmpty: 0, liveNonEmpty: 0 }, ignore = { reads: 0, nonEmpty: 0, afterWrites: 0, afterWritesNonEmpty: 0, liveNonEmpty: 0 };
  for (let seed = 1; seed <= seeds; seed++) {
    const a = session(seed, core, seen), b = session(seed, OLD, ignore);
    assert.equal(a.length, b.length, `seed ${seed}: same number of observations`);
    for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i], `seed ${seed}, observation ${i}`);
  }
  return seen;
}

test('1. fold() and status() say what the eager core said, at once and when read later (40 random logs of 70 steps, five filters)', () => {
  const seen = compare(NEW);
  // The floors are typed in below the first run (reads 8,902; with conflicts 1,519; read after the log had grown 7,962; of those with conflicts 1,347; a fold read at once with conflicts 468): a declared gap, not a measure.
  // An oracle that never meets a conflict, or never reads late, proves nothing.
  assert.ok(seen.reads >= 6000, `held results were read (${seen.reads})`);
  assert.ok(seen.nonEmpty >= 1100, `among them, conflicts were found (${seen.nonEmpty})`);
  assert.ok(seen.afterWrites >= 5500, `a held result was read after the log had grown (${seen.afterWrites})`);
  assert.ok(seen.afterWritesNonEmpty >= 1000, `and it had conflicts then (${seen.afterWritesNonEmpty})`);
  assert.ok(seen.liveNonEmpty >= 350, `a fold read at once had conflicts (${seen.liveNonEmpty})`);
});

// THE COST. A log in which many addresses have been written with different bodies at different times, as a space's cells are. fold() must not pay for the conflicts: reading `.conflicts` must be what costs.
test('2. fold() does not walk the log for conflicts: it costs a small part of reading them, and reading them twice is one walk', () => {
  const store = NEW.memoryStore(), h = NEW.open('cost', { store, writer: 'me' });
  NEW.weave(h, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });
  const ADDR = 120;
  for (let i = 0; i < 2400; i++) NEW.weave(h, { cell: CELL, kind: 'k1', addr: `a${i % ADDR}`, body: { v: i } });
  NEW.fold(h);   // warm up
  const asked = cpu(() => NEW.fold(h)), f = asked.r, read = cpu(() => f.conflicts), again = cpu(() => f.conflicts);
  assert.ok(Array.isArray(f.conflicts) && f.conflicts === f.conflicts, 'conflicts is one array, the same each time it is read');
  assert.equal(f.conflicts.length, 0, 'one writer, every write after the last: nothing contradicts anything');
  // typed in, not measured: the walk is far more than this on the code before (fold() cost what reading cost), and about 1 to 3 ms against about 400 on this machine
  assert.ok(asked.ms * 5 < read.ms, `fold() took ${asked.ms.toFixed(2)} ms of CPU and reading its conflicts ${read.ms.toFixed(2)}: asking must not do the walk (the bar is 5 times, typed in)`);
  assert.ok(again.ms * 20 < read.ms, `reading them again took ${again.ms.toFixed(3)} ms against ${read.ms.toFixed(2)}: it is kept (the bar is 20 times, typed in)`);
  const st = NEW.status(h), askedStatus = cpu(() => NEW.status(h));
  assert.ok(askedStatus.ms * 5 < read.ms, `status() took ${askedStatus.ms.toFixed(2)} ms of CPU`);
  assert.equal(st.conflicts, 0);
  assert.equal(JSON.stringify(st).includes('"conflicts":0'), true, 'a status serialises its conflicts as it always did');
  assert.ok(Object.keys(st).includes('conflicts') && Object.keys(NEW.fold(h)).join() === 'entries,retractions,conflicts,corrupt,frontier', 'the same keys, in the same order');
});

// THE BREAKS. Each is a text change to the vendored core, loaded as a module of its own, and each must turn test 1 (or 2) red.
const BREAKS = [
  ['a getter that finds them again on every read (nothing kept)', 'get conflicts() { return conflicts || (conflicts =', 'get conflicts() { return (conflicts =', 'identity'],
  ['conflicts found from the live entries as they are at READ time, not the ones fold() took', 'findConflicts(v, live).filter((c) => (!filter.cell', 'findConflicts(v, v.order.filter((e) => e.kind !== \'retract\' && !v.retracted.has(e.id))).filter((c) => (!filter.cell', 'oracle'],
  ['conflicts found over every entry, the retracted ones too', 'findConflicts(v, live).filter((c) => (!filter.cell', 'findConflicts(v, v.order).filter((c) => (!filter.cell', 'oracle'],
  ['the filter of fold() dropped', ".filter((c) => (!filter.cell || c.cell === filter.cell) && (!filter.addr || c.addr === filter.addr))); },", '); },', 'oracle'],
  ['conflicts never found (found over no entries)', 'findConflicts(v, live).filter((c) => (!filter.cell', 'findConflicts(v, []).filter((c) => (!filter.cell', 'oracle'],
  ['status says none', "get conflicts() { return conflicts === null ? (conflicts = findConflicts(v, live).length) : conflicts; }", 'get conflicts() { return 0; }', 'oracle'],
  ['status counts them at read time over the entries then live', "(conflicts = findConflicts(v, live).length)", "(conflicts = findConflicts(v, v.order.filter((e) => e.kind !== 'retract' && !v.retracted.has(e.id))).length)", 'oracle'],
  ['the answer kept in the view itself, whatever the moment or the filter', 'findConflicts(v, live).filter((c) => (!filter.cell', '(v.kc || (v.kc = findConflicts(v, live))).filter((c) => (!filter.cell', 'oracle'],
  ['the property under another name: toJSON and JSON.stringify lose conflicts', 'get conflicts() { return conflicts || (conflicts =', 'get ["conflicts "]() { return conflicts || (conflicts =', 'oracle'],
  ['found at once again (the patch undone)', 'get conflicts() { return conflicts || (conflicts = findConflicts(v, live).filter((c) => (!filter.cell || c.cell === filter.cell) && (!filter.addr || c.addr === filter.addr))); },', 'conflicts: findConflicts(v, live).filter((c) => (!filter.cell || c.cell === filter.cell) && (!filter.addr || c.addr === filter.addr)),', 'cost'],
];

let loaded = 0;
async function mutant(from, to) {
  assert.equal(CORE_SRC.split(from).length - 1, 1, `the break's text is in the core exactly once: ${from.slice(0, 50)}`);
  const src = CORE_SRC.replace(from, () => to), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazy-conflicts-')), file = path.join(dir, `core-${++loaded}.mjs`);
  fs.writeFileSync(file, src);
  try { return await import(`${pathToFileURL(file).href}?n=${loaded}`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('3. each break of the patch, made on purpose, turns the oracle red (and the unbroken core does not)', async () => {
  assert.doesNotThrow(() => compare(NEW, 12), 'the unbroken core passes the same oracle');
  const caught = [];
  for (const [what, from, to, by] of BREAKS) {
    const M = await mutant(from, to);
    let red = null;   // what turned it red
    try {
      const seen = compare(M, 12);
      if (by === 'cost') { // a break that only costs: the same answers, found at once
        const store = M.memoryStore(), h = M.open('cost', { store, writer: 'me' }); M.weave(h, { cell: DEF, kind: 'kind', addr: 'kind:k1', body: { name: 'k1', cell: CELL } });
        for (let i = 0; i < 1200; i++) M.weave(h, { cell: CELL, kind: 'k1', addr: `a${i % 60}`, body: { v: i } });
        M.fold(h); const asked = cpu(() => M.fold(h)), read = cpu(() => asked.r.conflicts);
        assert.ok(asked.ms * 5 < read.ms, `fold() took ${asked.ms.toFixed(2)} ms against ${read.ms.toFixed(2)} for the conflicts`);
      }
    } catch (e) { red = e; }
    if (red && process.env.SHOW_BREAKS) console.log('   break:', what, '=>', String(red.message).split('\n')[0].slice(0, 110));
    if (red) caught.push(what); else assert.fail(`the oracle did not notice: ${what}`);
  }
  assert.ok(caught.length >= 8, `eight breaks or more were caught (${caught.length} of ${BREAKS.length})`);
});
