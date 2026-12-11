// THE ORACLE OF THE KEPT LIST (app/viewkept.mjs), behind the engine's view() and viewAll(). MEASURED first (tools/measure-read-cost.mjs, app/hyphae/PHAROS.md section 1c): view() made an object for every entry on every call, 0.5
// microseconds an entry: 6 ms at 8,000 entries, 16 to 22 ms at 32,000, 50 to 66 at 64,000. The list is now kept, and extended by the entries added at the end.
// The oracle is the old pass (fixtures/view-before.mjs, verbatim) run beside the kept list over RANDOM SOURCES: after every step the two must be equal, whatever the step did to the source. The steps are the ones that could make a
// kept list wrong: entries added at the end, one taken in at the middle (a foreign entry, which shifts every place after it) and at the front, one taken out of the middle and from the end (a log shrunk), the whole source replaced by
// new objects with the same ids (a view the core built again) and by other entries, two swapped, the source emptied, signing (a few ids vouched for: `touched`), and the verification done again (who is refused and who has vouched,
// wholesale: `stale`). Whether the fast path may be taken is worked out here from a MODEL of the source (what the list last saw is still there, in the same places, and nothing is stale), never from the code under test, and the
// list's own counters must say it was taken exactly then: a list that always makes everything again fails, and so does one that extends when it must not. Lists handed out are held and compared again later (a list held across an
// await is never changed under its holder), and what a caller does to its copy (reverses it) does not reach the next call.
// Test 3 BREAKS THE CODE ON PURPOSE: each break is a text change to viewkept.mjs, loaded as a module of its own, and the oracle must turn red on every one. The floors typed in below are under the first run's values (a declared gap, not a measure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { keptList } from '../viewkept.mjs';
import { viewAllBefore } from './fixtures/view-before.mjs';

const SRC = fs.readFileSync(new URL('../viewkept.mjs', import.meta.url), 'utf8');
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const INFRA = new Set(['infra']), KIND_OP = { app: 'cell=', br: 'branch+', note: 'doc+' };   // 'unknown' has no operation: left out as the engine leaves out a kind it has no operation for

const touchedSince = [];   // the ids `touched` was given since the last check (the model of what must be made again)

/** one random session: the kept list and the old pass, over the same source, compared after every step. `K` is the module under test (the real one, or a broken copy). Returns what it did, for the floors. */
function session(seed, K, steps = 70) {
  const R = seeded(seed), int = (n) => Math.floor(R() * n), pick = (a) => a[int(a.length)];
  let n = 0, world = [], refused = new Set(), okSet = new Set(), sigOf = new Map();
  const mk = (extra = {}) => { const k = R() < 0.1 ? 'infra' : R() < 0.04 ? 'unknown' : R() < 0.06 ? 'br' : R() < 0.1 ? 'note' : 'app'; return { id: `e${++n}`, kind: k, body: { v: n }, ...extra }; };
  const shape = (e, seq) => ({ id: e.id, seq, op: KIND_OP[e.kind], body: e.body, ok: okSet.has(e.id), sig: sigOf.get(e.id) || '' });
  const kept = K.keptList({ entries: () => world.slice(), include: (e) => !INFRA.has(e.kind) && !!KIND_OP[e.kind] && !refused.has(e.id), shape, count: (x) => x.op === 'branch+' });
  const t = { steps: 0, whole: 0, incremental: 0, extended: 0, patched: 0, kinds: {}, held: 0, middle: 0, shrunk: 0, replacedSame: 0, refusedOut: 0, touchedIn: 0, copiesMutated: 0 };
  let seen = null, staleSince = false;   // the model: the ids the list last saw, and whether it has been told that everything may have changed
  const held = [];
  const names = ['append', 'append', 'append', 'many', 'middle', 'middle', 'front', 'cut', 'tail', 'same', 'other', 'swap', 'sign', 'sign', 'sign', 'recheck', 'none', 'none', 'clear'];
  const doStep = (what) => {
    if (what === 'append') world.push(mk());
    else if (what === 'many') for (let i = 0, k = 2 + int(5); i < k; i++) world.push(mk());
    else if (what === 'middle' && world.length) world.splice(int(world.length), 0, mk());
    else if (what === 'front') world.unshift(mk());
    else if (what === 'cut' && world.length) world.splice(int(world.length), 1);
    else if (what === 'tail' && world.length) world.splice(world.length - 1 - int(Math.min(3, world.length)), 1 + int(2));
    else if (what === 'same') world = world.map((e) => ({ ...e }));                                       // new objects, the same entries in the same places
    else if (what === 'other') world = world.map((e) => (R() < 0.3 ? mk() : e));                          // some entries are other entries
    else if (what === 'swap' && world.length > 1) { const i = int(world.length - 1); [world[i], world[i + 1]] = [world[i + 1], world[i]]; }
    else if (what === 'sign' && world.length) {
      const ids = []; for (let i = 0, k = 1 + int(3); i < k; i++) ids.push(pick(world).id);
      for (const id of ids) { okSet.add(id); sigOf.set(id, `s${++n}`); }
      kept.touched(ids); touchedSince.push(...ids);
    } else if (what === 'recheck') {                                                                     // verification done again: wholesale, and who is refused changes with it
      okSet = new Set(world.filter(() => R() < 0.6).map((e) => e.id)); sigOf = new Map(world.filter(() => R() < 0.4).map((e) => [e.id, `r${++n}`])); refused = new Set(world.filter(() => R() < 0.08).map((e) => e.id));
      kept.stale(); staleSince = true;
    } else if (what === 'clear') world = [];
  };
  for (let i = 0; i < steps; i++) {
    const what = pick(names); doStep(what); t.steps++; t.kinds[what] = (t.kinds[what] || 0) + 1;
    const ids = world.map((e) => e.id);
    const expect = !seen || staleSince || ids.length < seen.length || seen.some((x, j) => x !== ids[j]) ? 'whole' : 'incremental';
    const s0 = { ...kept.stats }, list = kept.list(), s1 = kept.stats;
    const want = viewAllBefore(world, INFRA, KIND_OP, refused, shape);
    const here = `seed ${seed}, step ${i} (${what})`;
    assert.deepEqual(list, want, `${here}: the kept list is not what the old pass makes`);
    assert.equal(kept.counted(), want.filter((x) => x.op === 'branch+').length, `${here}: the count of branches`);
    const did = s1.whole - s0.whole === 1 ? 'whole' : 'incremental';
    assert.equal(did, expect, `${here}: the list was made ${did === 'whole' ? 'again from nothing' : 'by extending'}, it should be ${expect === 'whole' ? 'again from nothing' : 'by extending'}`);
    if (expect === 'incremental' && ids.length > seen.length) assert.equal(s1.extended - s0.extended, 1, `${here}: extended once`);
    if (expect === 'incremental') assert.equal(s1.patched - s0.patched, [...new Set(touchedSince)].filter((id) => list.some((x) => x.id === id)).length, `${here}: every id signed, and only those, was made again`);
    touchedSince.length = 0;
    for (const h of held) assert.equal(JSON.stringify(h.list), h.json, `${here}: a list handed out earlier (at step ${h.at}) was changed under its holder`);
    assert.notEqual(kept.list(), kept.list(), `${here}: a call hands out a list of its own`);
    if (R() < 0.3) { held.push({ list, json: JSON.stringify(list), at: i }); t.held++; if (held.length > 6) held.shift(); } else if (R() < 0.3 && list.length > 1) { list.reverse(); list.pop(); t.copiesMutated++; }   // what a caller does to the copy it was given
    seen = ids; staleSince = false;
    t[did === 'whole' ? 'whole' : 'incremental']++;
    if (what === 'middle' || what === 'front') t.middle++;
    if (what === 'cut' || what === 'tail' || what === 'clear') t.shrunk++;
    if (what === 'same') t.replacedSame++;
    t.refusedOut += world.filter((e) => refused.has(e.id)).length; t.touchedIn += list.filter((x) => x.ok).length;
  }
  t.extended = kept.stats.extended; t.patched = kept.stats.patched;
  return t;
}

/** the whole oracle over `seeds` sessions on the module `K`; throws on the first difference. Returns the tallies. */
function compare(K, seeds = 40) {
  const sum = { steps: 0, whole: 0, incremental: 0, extended: 0, patched: 0, middle: 0, shrunk: 0, replacedSame: 0, held: 0, copiesMutated: 0, refusedOut: 0 };
  for (let seed = 1; seed <= seeds; seed++) { const t = session(seed, K); for (const k of Object.keys(sum)) sum[k] += t[k]; }
  return sum;
}

test('1. the kept list is what the old pass makes, after every step of 40 random sessions of 70 steps', () => {
  const t = compare({ keptList });
  // typed in below the first run (steps 2,800; made again from nothing 1,006; by extending 1,794 (of which with new entries 601); items made again after signing 547; entries at the middle or front 431; the source shrunk 410;
  // the same entries as new objects 161; lists held and read again 868; a caller's copy changed 385; entries refused 480): a declared gap, not a measure. An oracle that does not meet these steps proves nothing.
  const floor = (what, got, min) => assert.ok(got >= min, `${what}: ${got} (the floor is ${min})`);
  floor('steps', t.steps, 2800); floor('made again from nothing', t.whole, 800); floor('made by extending', t.incremental, 1400); floor('extended with new entries', t.extended, 450);
  floor('items made again after signing', t.patched, 400); floor('entries taken in at the middle or front', t.middle, 300); floor('steps that shrank the source', t.shrunk, 300);
  floor('the same entries as new objects', t.replacedSame, 100); floor('lists held and read again', t.held, 600); floor("a caller's copy changed", t.copiesMutated, 250); floor('entries refused', t.refusedOut, 300);
});

// THE COST: one entry added to a log of 20,000, then the list. The old pass made an object for every entry; the kept list checks the part it holds and makes one. CPU time (process.cpuUsage), the median of 30. The bar is typed in
// (a declared gap, not a measure): 5 times, where the first run on a loaded machine gave about 30.
test('2. a call after one new entry costs a small part of the old pass at 20,000 entries (CPU time)', () => {
  const INF = new Set(), OPS = { app: 'cell=' }, okSet = new Set(), sigOf = new Map(), refused = new Set(), world = [];
  const shape = (e, seq) => ({ id: e.id, seq, op: OPS[e.kind], body: e.body, ok: okSet.has(e.id), sig: sigOf.get(e.id) || '' });
  for (let i = 0; i < 20000; i++) world.push({ id: `x${i}`, kind: 'app', body: { v: i } });
  const kept = keptList({ entries: () => world.slice(), include: (e) => !INF.has(e.kind) && !!OPS[e.kind] && !refused.has(e.id), shape });
  kept.list();
  const cpu = (fn) => { const c0 = process.cpuUsage(); const r = fn(); const c = process.cpuUsage(c0); return { ms: (c.user + c.system) / 1000, r }; };
  const old = [], now = [];
  for (let i = 0; i < 30; i++) {
    world.push({ id: `y${i}`, kind: 'app', body: { v: i } });
    old.push(cpu(() => viewAllBefore(world, INF, OPS, refused, shape)).ms); now.push(cpu(() => kept.list()).ms);
  }
  const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  console.log(`  20,000 entries, CPU ms a call (median of 30): old pass ${median(old).toFixed(2)}, kept list ${median(now).toFixed(3)} (${(median(old) / median(now)).toFixed(0)} times less)`);
  assert.ok(median(now) * 5 < median(old), `the kept list took ${median(now).toFixed(3)} ms and the old pass ${median(old).toFixed(2)}: not 5 times less (typed in)`);
  assert.equal(kept.stats.whole, 1, 'made from nothing once, then only extended');
});

// THE BREAKS. Each is a text change to viewkept.mjs (every `from` is in it exactly once), loaded as a module of its own; the oracle (test 1's, on 25 sessions) must turn red on each.
const BREAKS = [
  ['the part held is not compared: an entry taken in at the middle is not noticed', [['if (a !== b && a.id !== b.id) still = false;', '']]],
  ['only the first entry held is compared', [['for (let i = 0; still && i < src.length; i++)', 'for (let i = 0; still && i < 1 && i < src.length; i++)']]],
  ['an entry is the same only if it is the same object (a view the core built again makes everything again)', [['if (a !== b && a.id !== b.id) still = false;', 'if (a !== b) still = false;']]],
  ['a shorter source is not noticed (the log shrank: what is gone stays)', [['let still = built === gen && ents.length >= src.length;', 'let still = built === gen;'], ['for (let i = 0; still && i < src.length; i++)', 'for (let i = 0; still && i < Math.min(src.length, ents.length); i++)']]],
  ['stale() is ignored: who is refused or has vouched changed, and nothing is made again', [['stale() { gen++; },', 'stale() { },']]],
  ['touched() is ignored: signing is not shown', [['touched(ids) { for (const id of ids) dirty.add(id); },', 'touched(ids) { },']]],
  ['an item made again is written over the old one (a list handed out before changes under its holder)', [['out[p] = shape(base[p], p + 1);', 'Object.assign(out[p], shape(base[p], p + 1));']]],
  ['an item made again has the wrong place', [['out[p] = shape(base[p], p + 1);', 'out[p] = shape(base[p], p);']]],
  ['a new entry has the wrong place', [['const s = shape(e, out.length + 1);', 'const s = shape(e, out.length + 2);']]],
  ['new entries are put in whether or not they are included (an entry refused, and one that is machinery, shows)', [['if (include(ents[i])) add(ents[i]);', 'add(ents[i]);']]],
  ['the list handed out is the kept one itself, not a copy', [['return out.slice();', 'return out;']]],
  ['the places of ids are not forgotten when everything is made again', [['out = []; base = []; at = new Map(); tally = 0;', 'out = []; base = []; tally = 0;']]],
  ['the count of branches is not started again', [['out = []; base = []; at = new Map(); tally = 0;', 'out = []; base = []; at = new Map();']]],
  ['the entry behind an item is not kept (an item made again is made from the wrong entry)', [['out.push(s); base.push(e);', 'out.push(s); if (!count) base.push(e);']]],
  ['the source held is not replaced after an extension (the same new entries are put in again)', [['        src = ents;\n        for (const id of dirty)', '        for (const id of dirty)']]],
];

let loaded = 0;
async function mutant(edits) {
  let src = SRC;
  for (const [from, to] of edits) { assert.equal(src.split(from).length - 1, 1, `the break's text is in viewkept.mjs exactly once: ${from.slice(0, 60)}`); src = src.replace(from, () => to); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewkept-')), file = path.join(dir, `viewkept-${++loaded}.mjs`);
  fs.writeFileSync(file, src);
  try { return await import(`${pathToFileURL(file).href}?n=${loaded}`); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('3. each break of the kept list, made on purpose, turns the oracle red (and the unbroken module does not)', async () => {
  assert.doesNotThrow(() => compare({ keptList }, 25), 'the unbroken module passes the same oracle');
  const caught = [], missed = [];
  for (const [what, edits] of BREAKS) {
    const M = await mutant(edits); let red = null;
    try { compare(M, 25); } catch (e) { red = e; }
    if (red) { caught.push(what); if (process.env.SHOW_BREAKS) console.log('   break:', what, '=>', String(red.message).split('\n')[0].slice(0, 120)); } else missed.push(what);
  }
  assert.deepEqual(missed, [], `the oracle did not notice: ${missed.join('; ')}`);
  assert.ok(caught.length >= 8, `eight breaks or more were caught (${caught.length} of ${BREAKS.length})`);
});

