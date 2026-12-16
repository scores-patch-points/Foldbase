// THE JOIN ATTACKER AND ITS RATCHET (plan item D.1). The instrument that asks "can an observer of two places join what they received?", and keeps the answer from getting worse.
// Pre-registered in tools/netsim/join-attack-prereg.md (its sha256 is in join-attack.baseline.json; erratum 1 beside it). EXPLORATORY: stand-in shelves in one process, generated traffic.
//   1. the pre-registration and the erratum are the ones that were stamped
//   2. the stand-in shelf logs everything it is handed
//   3. the event attacker finds what is there and not what is not (controls C3: N3, P3, and the exact joins P2)
//   4. the population attacker finds what is there and not what is not (N1, N2, P1, P2)
//   5. C1: the nine population variants reproduce the 2026-12-15 exploratory run within standard error
//   6. C4: the ratchet can fail (a worsening, a missing row, another attacker version) and never rewrites
//   7. C5: the stored baseline holds: re-measured now, no variant is worse than its stored row by more than its standard error
// What this attacker does not cover is in the prereg and at the head of join-attack.mjs: a learned attacker will do better (a typed gap); these numbers are a floor, never a ceiling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as L from '../../tools/netsim/join-attack.mjs';
import { mulberry32 } from '../commons-dmd.mjs';

const baselineBefore = fs.readFileSync(L.BASELINE_PATH, 'utf8'), baseline = JSON.parse(baselineBefore);

// The two measurements that take a while are started now, so the tests below find them done (the engine waits on its own timers while the population is worked out).
const engineNow = L.runEngine({ seeds: L.SEEDS.engine.baseline });
const populationNow = Promise.resolve().then(() => L.runPopulation({ seeds: L.SEEDS.population.baseline }));
const reproduceNow = Promise.resolve().then(() => L.runPopulation({ seeds: L.SEEDS.population.reproduce }));

// ---- 1. the stamped protocol -----------------------------------------------------------------------------------------------------------------------------------------------------
test('1. the pre-registration is the one that was stamped before any run, and so is each erratum', () => {
  assert.equal(L.fileSha256(L.PREREG_PATH), baseline.prereg.sha256, 'the prereg file was changed after it was stamped: a change after data goes in an erratum, never in the prereg');
  for (const e of baseline.errata || []) assert.equal(L.fileSha256(new URL(`../../${e.file}`, import.meta.url)), e.sha256, `${e.file} was changed after it was stamped`);
  assert.ok(L.preregIntact(baseline));
});

// ---- 2. the shelf ---------------------------------------------------------------------------------------------------------------------------------------------------------------
test('2. a stand-in shelf logs everything it is handed (name, size, sha256, arrival time, pass), is create-only, and has an account() only if given one', async () => {
  let now = 0; const world = L.makeWorld({ clock: () => now }), s = L.makeShelf('A', world), withAccount = L.makeShelf('B', world, { account: 'acct' });
  assert.equal(s.api.account, undefined, 'no account() unless one is given: a place without one has none to salt a name with');
  assert.equal(await withAccount.api.account(), 'acct');
  world.pass = 3; now = 12.5; await s.api.putNew('x', new Uint8Array([1, 2, 3]));
  const e = s.log[0]; assert.deepEqual([e.name, e.size, e.pass, e.t, e.kind], ['x', 3, 3, 12.5, 'new']); assert.equal(e.sha.length, 64);
  now = 20; await s.api.putNew('x', new Uint8Array([1, 2, 3]));   // the same bytes again is fine, and the place was handed it
  assert.equal(s.log[1].kind, 'repeat');
  await assert.rejects(s.api.putNew('x', new Uint8Array([9])), (err) => err.status === 409); assert.equal(s.log[2].kind, 'refused');
  assert.deepEqual(await s.api.list(), ['x']); assert.deepEqual([...await s.api.get('x')], [1, 2, 3]); assert.equal(await s.api.get('nope'), null);
  assert.equal(s.log.length, 3, 'everything handed to it is logged, repeats and refusals too');
});

// ---- 3. the event attacker ----------------------------------------------------------------------------------------------------------------------------------------------------
const obj = (id, t, { size = 1500, name, sha, pass = 0 } = {}) => ({ id, name: name ?? `n-${id}`, size, sha: sha ?? `h-${id}`, t, pass, kind: 'new' });
/** twins `lag` ms apart, other events `gap` ms apart; sealed names and bytes differ per place unless `share` says otherwise */
function twinLogs({ n = 40, gap = 100, lag = 3, jitter = 1, seed = 1, sizeA = () => 1500, sizeB = () => 1500, share = {} } = {}) {
  const r = mulberry32(seed), A = [], B = [];
  for (let k = 0; k < n; k++) {
    const t = k * gap;
    A.push(obj(`e${k}`, t, { size: sizeA(k), name: share.name ? `s1/${k}` : `s1/a${k}`, sha: share.sha ? `h${k}` : `ha${k}`, pass: k }));
    B.push(obj(`e${k}`, t + lag + (r() * 2 - 1) * jitter, { size: sizeB(k), name: share.name ? `s1/${k}` : `s1/b${k}`, sha: share.sha ? `h${k}` : `hb${k}`, pass: k }));
  }
  return { A, B };
}

test('3a. P3: twins 3 ms apart among events 100 ms apart, one bucket: the time attacker joins them', () => {
  const { A, B } = twinLogs(), r = L.attackEvents(A, B);
  assert.equal(r.truth, 'id'); assert.equal(r.twins, 40); assert.ok(r.time.precision >= 0.95, `precision ${r.time.precision}`); assert.ok(r.time.timesChance > 20, `x chance ${r.time.timesChance}`);
  assert.ok(Math.abs(r.name.precision - 1 / 40) < 1e-9, 'sealed names differ: an exact-name join has nothing, it guesses'); assert.ok(Math.abs(r.bytes.precision - 1 / 40) < 1e-9);
});

test('3b. the same twins in different buckets from their neighbours cannot be matched across buckets: the bucket is what the padding hides', () => {
  const { A, B } = twinLogs({ sizeA: () => 1000, sizeB: () => 1100 });   // A: bucket 1024, B: bucket 16384
  const r = L.attackEvents(A, B); assert.equal(r.time.precision, 0); assert.equal(r.time.chance, 0, 'no candidate holds the twin, so a random guess cannot hit it');
  const same = L.attackEvents(...Object.values(twinLogs({ sizeA: () => 1000, sizeB: () => 1000 }))); assert.ok(same.time.precision >= 0.95, 'one bucket for both: found again');
});

test('3c. exact joins: identical sealed names are a perfect join, identical bytes too, and a size that is unique is one', () => {
  assert.equal(L.attackEvents(...Object.values(twinLogs({ share: { name: true } }))).name.precision, 1);
  assert.equal(L.attackEvents(...Object.values(twinLogs({ share: { sha: true } }))).bytes.precision, 1);
  const uniq = L.attackEvents(...Object.values(twinLogs({ sizeA: (k) => 1100 + k, sizeB: (k) => 1100 + k })));
  assert.equal(uniq.size.precision, 1); assert.equal(uniq.best, 1);
  const same = L.attackEvents(...Object.values(twinLogs()));   // all one size: nothing to tell them apart by size
  assert.ok(same.size.precision <= 1 / 40 + 1e-9);
});

test('3d. N3: logs from independent runs, truth by index: no better than chance (the attacker does not read the index or the order)', () => {
  const prec = [], chance = [];
  for (let seed = 1; seed <= 40; seed++) {
    // the truth must not be tied to time: two sorted samples have correlated ranks, so a truth by rank is NOT independent of the times (found: a first version of this control scored 0.13); a random permutation is
    const r = mulberry32(seed), times = () => Array.from({ length: 40 }, () => r() * 4000), perm = [...Array(40).keys()].sort(() => r() - 0.5);
    const A = times().map((t, i) => obj(`e${i}`, t, { pass: i })), B = times().map((t, i) => obj(`e${perm[i]}`, t, { pass: i }));
    const res = L.attackEvents(A, B, { seed }); prec.push(res.time.precision); chance.push(res.time.chance);
  }
  const p = L.summarize(prec), c = L.mean(chance);
  assert.ok(p.mean <= c + 3 * p.se + 1e-9, `precision ${p.mean} +-${p.se} against chance ${c}: above chance + 3 SE means the attacker is leaking the truth`);
});

test('3e. a tie is never broken by position: every event at one instant gives chance, not a diagonal', () => {
  const prec = [];
  for (let seed = 1; seed <= 40; seed++) { const A = Array.from({ length: 40 }, (_, i) => obj(`e${i}`, 5, { pass: i })), B = Array.from({ length: 40 }, (_, i) => obj(`e${i}`, 5, { pass: i })); prec.push(L.attackEvents(A, B, { seed }).time.precision); }
  const p = L.summarize(prec); assert.ok(p.mean <= 1 / 40 + 3 * p.se + 1e-9, `precision ${p.mean} +-${p.se}, chance 0.025`);
});

test('3f. truth: exact identity where every object has an id; the earlier run\'s ordinal-in-pass only where it does not (and it is wrong where the shelves receive a pass in a different order)', () => {
  const A = [obj('a', 0, { pass: 0 }), obj('b', 1, { pass: 0 })], B = [obj('b', 2, { pass: 0 }), obj('a', 3, { pass: 0 })];   // the same pass, received in the other order
  assert.equal(L.twinPairs(A, B).truth, 'id'); assert.deepEqual(L.twinPairs(A, B).pairs.map(([x, y]) => [x.id, y.id]), [['a', 'a'], ['b', 'b']]);
  assert.deepEqual(L.twinPairs(A, B, { truth: 'ordinal' }).pairs.map(([x, y]) => [x.id, y.id]), [['a', 'b'], ['b', 'a']], 'the ordinal rule pairs unlike objects');
  const bare = (o) => ({ ...o, id: undefined }); assert.equal(L.twinPairs(A.map(bare), B.map(bare)).truth, 'ordinal');
  assert.equal(L.twinPairs([obj('a', 0, { pass: 0 })], [obj('a', 1, { pass: 0 }), obj('z', 2, { pass: 0 })]).skippedObjects, 1, 'an object only one shelf holds is counted and left out');
});

// ---- 4. the population attacker --------------------------------------------------------------------------------------------------------------------------------------------------
test('4a. N1: B streams from a different set of devices, truth by index: no better than chance + 3 SE', () => {
  const n = L.nullPopulation(); assert.ok(n.mean <= n.chance + 3 * n.se + 1e-9, `accuracy ${n.mean} +-${n.se}, chance ${n.chance}`);
});
test('4b. N2: 40 identical streams, a tie everywhere: chance, not the diagonal that a tie broken by index would give', () => {
  const n = L.tiePopulation(); assert.ok(n.mean <= n.chance + 3 * n.se + 1e-9, `accuracy ${n.mean} +-${n.se}, chance ${n.chance}`);
});
test('4c. P1: exact sizes shared by the two places are a join; sizes padded to one value are not', () => {
  const exact = L.syntheticPopulation({ sizes: 'exact' }), padded = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => L.syntheticPopulation({ sizes: 'padded', seed }).best), p = L.summarize(padded);
  assert.ok(exact.size >= 0.9, `size attacker ${exact.size}`); assert.equal(exact.bestBy, 'size');
  assert.equal(L.syntheticPopulation({ sizes: 'padded' }).size, undefined, 'a size that is one value for everyone is not a feature: the attack is not run');
  assert.ok(p.mean <= 1 / L.PARAMS.M + 3 * p.se + 1e-9, `padded: ${p.mean} +-${p.se}`);
});
test('4d. P2: identical sealed names on the two places are a perfect join; names salted per place are not', () => {
  assert.equal(L.syntheticPopulation({ sizes: 'padded', names: 'shared' }).name, 1);
  const salted = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => L.syntheticPopulation({ sizes: 'padded', names: 'salted', seed }).best), p = L.summarize(salted);
  assert.ok(p.mean <= 1 / L.PARAMS.M + 3 * p.se + 1e-9, `salted: ${p.mean} +-${p.se}`);
});
test('4e. the attacker is credited with the best of the attacks whose feature is in the material, and says which', () => {
  const r = L.syntheticPopulation({ sizes: 'exact', names: 'shared' });
  assert.deepEqual(r.credited, ['cadence', 'shape', 'both', 'size', 'name']); assert.equal(r.best, Math.max(r.cadence, r.shape, r.both, r.size, r.name)); assert.equal(r.chance, 1 / L.PARAMS.M);
  assert.throws(() => L.attackPopulation([{ t: [1, 2] }], [{ t: [1, 2] }]), (e) => e.message.includes('duration is required'));
  assert.throws(() => L.attackPopulation([{ t: [1, 2] }], [], { duration: 10 }), (e) => e.message.includes('as many'));
});

// ---- 5. C1: the exploratory run's numbers --------------------------------------------------------------------------------------------------------------------------------------
test('5. C1: at seeds 1000 to 1003 the credited accuracy of each of the nine variants is within standard error of the 2026-12-15 exploratory run (split REUSED)', async () => {
  const rows = await reproduceNow; assert.equal(rows.length, 9);
  for (const r of rows) { const w = L.withinSE(r, L.EARLIER[r.variant]); assert.ok(w.ok, `${r.variant}: ${r.mean.toFixed(4)} +-${r.se.toFixed(4)} against ${L.EARLIER[r.variant].mean} +-${L.EARLIER[r.variant].se}: off by ${w.diff.toFixed(4)}, tolerance ${w.tolerance.toFixed(4)}`); }
  const by = Object.fromEntries(rows.map((r) => [r.variant, r]));
  for (const id of ['S0', 'S1', 'S2b', 'S5']) assert.equal(by[id].mean, 1, `${id} is joined every time`);
  assert.ok(by.S2.mean < 3 * by.S2.chance, 'the one common pulse with padded sizes is under 3 times chance');
});

// ---- 6. C4: the ratchet can fail ------------------------------------------------------------------------------------------------------------------------------------------------
const rowOf = (variant, mean, se = 0.01) => ({ variant, mean, se, kind: 'population' });
const fake = { rows: [{ attacker: L.ATTACKER, variant: 'V', mean: 0.2, se: 0.02 }, { attacker: L.ATTACKER, variant: 'V', mean: 0.1, se: 0.02, note: 'a later revision supersedes the earlier row' }, { attacker: 'join-attack/0', variant: 'OLD', mean: 0.5, se: 0 }] };
test('6a. C4: worse than stored by more than the SE fails, within it passes, better passes and is reported and not kept', () => {
  const frozen = JSON.stringify(fake);
  assert.equal(L.acceptedRow(fake, 'V').mean, 0.1, 'the last row for a variant under this attacker is the accepted one: a revision supersedes, the earlier stays');
  assert.ok(L.ratchetCheck(fake, [rowOf('V', 0.1)]).ok);
  assert.ok(L.ratchetCheck(fake, [rowOf('V', 0.1 + 0.9 * Math.sqrt(0.02 ** 2 + 0.01 ** 2))]).ok, 'worse, but within the standard error');
  const worse = L.ratchetCheck(fake, [rowOf('V', 0.1 + 1.1 * Math.sqrt(0.02 ** 2 + 0.01 ** 2))]);
  assert.equal(worse.ok, false); assert.equal(worse.failures[0].why, 'worse'); assert.ok(worse.failures[0].message.includes('new stamped row'));
  const better = L.ratchetCheck(fake, [rowOf('V', 0)]); assert.ok(better.ok); assert.equal(better.improved.length, 1);
  assert.equal(JSON.stringify(fake), frozen, 'the check never rewrites the baseline');
});
test('6b. C4: a variant with no accepted row fails (it cannot dodge the ratchet by being new), and a row under another attacker version does not stand in for it', () => {
  const none = L.ratchetCheck(fake, [rowOf('NEW', 0)]); assert.equal(none.ok, false); assert.equal(none.failures[0].why, 'missing');
  assert.equal(L.ratchetCheck(fake, [rowOf('OLD', 0.5)]).ok, false, 'OLD has a row only under join-attack/0');
  assert.ok(L.ratchetCheck(fake, [rowOf('OLD', 0.5)], { attacker: 'join-attack/0' }).ok);
});
test('6c. C4: recording refuses to overwrite: a variant that has a row needs --supersede, and then the old row stays', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'join-attack-')), file = path.join(dir, 'b.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ rows: [{ attacker: L.ATTACKER, variant: 'V', mean: 0.2, se: 0.01 }] }));
    const row = { attacker: L.ATTACKER, variant: 'V', mean: 0.9, se: 0.01 };
    assert.throws(() => L.recordRows([row], { path: file }), (e) => e.message.includes('already has an accepted row'));
    const after = L.recordRows([row], { path: file, supersede: true }); assert.equal(after.rows.length, 2); assert.equal(after.rows[0].mean, 0.2, 'the earlier row is still there');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('6d. C4 as a mutation: the stored S2 row fails against a measured row that behaves like S0 (the common pulse has stopped hiding), and the real S0 passes', () => {
  const s0 = L.acceptedRow(baseline, 'S0');
  assert.ok(s0 && L.acceptedRow(baseline, 'S2'), 'the baseline has both rows');
  const c = L.ratchetCheck(baseline, [{ ...rowOf('S2', s0.mean, 0), kind: 'population' }]); assert.equal(c.ok, false); assert.equal(c.failures[0].why, 'worse');
  assert.ok(L.ratchetCheck(baseline, [rowOf('S0', s0.mean, 0)]).ok);
});

// ---- 7. C5: the stored baseline holds ---------------------------------------------------------------------------------------------------------------------------------------
test('7a. the stored rows are stamped: this attacker, a split, the seeds, the parameters, the engine they were measured against, and the prereg\'s hash', () => {
  const want = [...L.VARIANTS.map((v) => v.id), ...L.ENGINE_VARIANTS.map((v) => v.id)];
  for (const id of want) {
    const r = L.acceptedRow(baseline, id); assert.ok(r, `no stored row for ${id}: a variant must be recorded (node tools/netsim/join-attack.mjs --record), it cannot be skipped`);
    assert.equal(r.attacker, L.ATTACKER); assert.ok(['fresh', 'reused', 'dev', 'exploratory'].includes(r.split), `${id}: split ${r.split}`); assert.ok(r.seeds.length >= 4, `${id}: at least 4 repetitions`);
    assert.equal(r.stamp.prereg, baseline.prereg.sha256, `${id}: measured under the stamped protocol`); assert.equal(r.stamp.engineSha256.length, 64); assert.ok(r.stamp.date && r.stamp.base);
    assert.ok(Number.isFinite(r.mean) && Number.isFinite(r.se) && r.mean >= 0 && r.mean <= 1);
  }
});
test('7b. population: re-measured now at the stored seeds, no variant is joined better than its stored row by more than its standard error', async () => {
  const rows = await populationNow, c = L.ratchetCheck(baseline, rows);
  assert.ok(c.ok, c.failures.map((f) => f.message).join('\n'));
  for (const r of rows) assert.equal(r.reps, L.SEEDS.population.baseline.length);
  for (const x of c.improved) console.log(`# better: ${x.variant} ${x.now.toFixed(4)} vs accepted ${x.stored.toFixed(4)}: record a new row to keep the gain`);
});
test('7c. engine: the real openSpace with two stand-in shelves; twins are known exactly, and no variant is joined better than its stored row by more than its standard error', async () => {
  const rows = await engineNow, c = L.ratchetCheck(baseline, rows);
  for (const r of rows) { assert.ok(r.twins > 100, `${r.variant}: ${r.twins} exact twins: the engine run gives the attacker a truth to be scored against`); assert.equal(r.reps, L.SEEDS.engine.baseline.length); }
  assert.ok(c.ok, c.failures.map((f) => f.message).join('\n'));
  const now = L.fileSha256(new URL('../engine.mjs', import.meta.url));
  for (const r of rows) if (L.acceptedRow(baseline, r.variant).stamp.engineSha256 !== now) console.log(`# ${r.variant}: engine.mjs is not the file this row was measured against (a change to what is sealed or sent shows here: if it lowered the number, record a new row)`);
});

// ---- the CLI ------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('8. the CLI prints a table', () => {
  const out = execFileSync(process.execPath, [new URL('../../tools/netsim/join-attack.mjs', import.meta.url).pathname, 'population', '--seeds', '1000'], { encoding: 'utf8' });
  assert.ok(out.includes('variant') && out.includes('accuracy +-SE') && out.includes('x chance')); for (const v of L.VARIANTS) assert.ok(out.includes(v.id), `${v.id} is in the table`);
});

test('9. nothing here changed the stored baseline', () => { assert.equal(fs.readFileSync(L.BASELINE_PATH, 'utf8'), baselineBefore); });
