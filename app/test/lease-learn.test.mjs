// What a lease can LEARN, and what it cannot: keys/sig-pattern/lease-ablate.mjs (which opened fields made a difference to what an agent did), keys/sig-pattern/rekey-rhythm.mjs (whether the founder changes the key on a
// rhythm), and the tighten-only `narrow` and supersession in keys/def-pattern/agent-lease.mjs. Nothing here applies anything: a learned value is a proposal.
// What is attacked: a field that matters being closed; two fields that stand in for each other both being closed; a noisy outcome hiding a real effect, or passing for one; a string outcome (language) being compared by
// pattern; a learned lease that WIDENS; a file whose later line widens; a rhythm claimed where chance would do. Exploratory numbers are printed, not asserted as results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ablate, unitsOf, narrowFrom, AblateError, FIELD, FILE } from '../keys/sig-pattern/lease-ablate.mjs';
import { rhythm, changes } from '../keys/sig-pattern/rekey-rhythm.mjs';
import { want } from '../keys/sig-ground/agent-want.mjs';
import { grant, narrow, within, fromLines, revoke, live, LeaseError } from '../keys/def-pattern/agent-lease.mjs';

const NOW = Date.parse('2026-12-14T12:00:00Z'), H = 3600e3;
const mkLease = (open) => grant(want({ agent: 'helper', purpose: 'tidy the pipeline', mode: 'gated' }), { expires: NOW + 2 * H, now: NOW, open });
// a task whose outcome is made of numbers, from the cells the opened units release
const rows = [{ Amount: 10, Status: 'open', Notes: 'x' }, { Amount: 5, Status: 'done', Notes: 'y' }, { Amount: 7, Status: 'open', Notes: 'z' }];
const task = (opened) => {
  const has = (f) => opened.includes(FIELD + f);
  return { total: has('Deals.Amount') ? rows.reduce((s, r) => s + r.Amount, 0) : null, openCount: has('Deals.Status') ? rows.filter((r) => r.Status === 'open').length : null };
};

test('a field that matters is kept and a field that made no difference is closed, and what is proposed was tested together', async () => {
  const lease = mkLease({ fields: ['Deals.Amount', 'Deals.Status', 'Deals.Notes'], files: ['notes/plan.md'] });
  const r = await ablate({ units: unitsOf(lease), run: task, replicates: 3 });
  assert.deepEqual(r.close, [FIELD + 'Deals.Notes', FILE + 'notes/plan.md']);
  assert.deepEqual(r.keep, [FIELD + 'Deals.Amount', FIELD + 'Deals.Status']);
  assert.deepEqual(r.steps.find((s) => s.unit === FIELD + 'Deals.Amount').changed, ['total']);
  assert.equal(r.runs, 3 * (1 + 4), 'a baseline and one condition for each unit, each repeated');
  // the proposal as a whole: withhold what was closed together and the outcome is the baseline's
  const kept = unitsOf(lease).filter((u) => !r.close.includes(u));
  assert.deepEqual(task(kept), task(unitsOf(lease)), 'the closed set together changes nothing');
});

test('two fields that stand in for each other are NOT both closed: each alone changes nothing, together they do', async () => {
  const lease = mkLease({ fields: ['A.One', 'A.Two'] });
  const run = (opened) => ({ answer: opened.includes(FIELD + 'A.One') || opened.includes(FIELD + 'A.Two') ? 42 : null });
  const r = await ablate({ units: unitsOf(lease), run, replicates: 2 });
  assert.equal(r.close.length, 1, 'one of the two goes, the other must stay');
  assert.equal(r.keep.length, 1);
  assert.deepEqual(run(r.keep), run(unitsOf(lease)), 'what is left still gives the same answer');
  assert.equal(r.steps.find((s) => s.unit === r.keep[0]).verdict, 'needed');
});

test('the baseline\'s own variation is the null: a noisy key does not hide a real effect, and is not tested, and the result says so', async () => {
  const lease = mkLease({ fields: ['Deals.Amount', 'Deals.Notes'] });
  let tick = 0;
  const run = (opened) => ({ ...task(opened), stamp: tick++ });   // a key that differs on every run
  const r = await ablate({ units: unitsOf(lease), run, replicates: 3 });
  assert.deepEqual(r.noisy, ['stamp']); assert.ok(r.stable.includes('total'));
  assert.deepEqual(r.close, [FIELD + 'Deals.Notes'], 'the real effect is still seen, and the noise is not taken for one');
  assert.match(r.why, /noisy key\(s\) were not tested/);
  // the limit, stated: a unit whose ONLY effect is on a noisy key is closed, because that key is not tested. The result lists it so the owner can steady the outcome and ask again.
  const only = await ablate({ units: ['u:a'], run: (o) => ({ fixed: 1, jitter: o.length ? tick++ : 1000 + tick++ }), replicates: 3 });
  assert.deepEqual(only.close, ['u:a']); assert.deepEqual(only.noisy, ['jitter']);
  // and once the owner steadies the outcome, the same effect is seen
  const steady = await ablate({ units: ['u:a'], run: (o) => ({ fixed: 1, jitter: o.length ? 1 : 1000 }), replicates: 3 });
  assert.deepEqual(steady.close, []); assert.deepEqual(steady.steps[0].changed, ['jitter']);
  // every key noisy: nothing can be told apart, nothing is closed, and it says why
  let t2 = 0;
  const all = await ablate({ units: ['u:a', 'u:b'], run: () => ({ x: t2++ }), replicates: 2 });
  assert.deepEqual(all.close, []); assert.match(all.why, /varies between runs/);
});

test('a result is only as wide as the battery: an effect on a task the battery did not run is not seen, and one it did run is', async () => {
  const lease = mkLease({ fields: ['Deals.Notes'] });
  const hidden = (opened) => ({ plain: 1, rare: false ? opened.length : 0 });
  assert.deepEqual((await ablate({ units: unitsOf(lease), run: hidden, replicates: 2 })).close, [FIELD + 'Deals.Notes'], 'the limit, stated: no evidence is not no difference');
  const battery = (opened) => ({ plain: 1, rare: opened.includes(FIELD + 'Deals.Notes') ? 1 : 0 });   // the battery now includes the rare task
  assert.deepEqual((await ablate({ units: unitsOf(lease), run: battery, replicates: 2 })).close, []);
});

test('an outcome that is language is refused: it is read by the reader, not compared by a pattern; an identifier may be named and is compared exactly', async () => {
  const lease = mkLease({ fields: ['Deals.Notes'] });
  await assert.rejects(ablate({ units: unitsOf(lease), run: () => ({ summary: 'the pipeline looks healthy' }), replicates: 2 }), (e) => e instanceof AblateError && e.code === 'READER');
  await assert.rejects(ablate({ units: unitsOf(lease), run: () => ({ nested: { a: ['free text'] } }), replicates: 2 }), (e) => e.code === 'READER');
  const ids = await ablate({ units: unitsOf(lease), run: (o) => ({ chosen: o.length ? 'row-7' : 'row-9' }), replicates: 2, exact: ['chosen'] });
  assert.deepEqual(ids.close, [], 'an identifier that changes is a difference');
  await assert.rejects(ablate({ units: ['a'], run: () => 5, replicates: 2 }), (e) => e.code === 'OUTCOME');
  await assert.rejects(ablate({ units: ['a'], run: () => ({ f: () => 1 }), replicates: 2 }), (e) => e.code === 'OUTCOME');
});

test('the inputs are refused, not guessed: fewer than two replicates, repeated units, no task', async () => {
  for (const replicates of [1, 0, 2.5, undefined, '3']) await assert.rejects(ablate({ units: ['a'], run: () => ({ x: 1 }), replicates }), (e) => e.code === 'REPLICATES');
  await assert.rejects(ablate({ units: ['a', 'a'], run: () => ({ x: 1 }), replicates: 2 }), (e) => e.code === 'UNITS');
  await assert.rejects(ablate({ units: ['a'], replicates: 2 }), (e) => e.code === 'RUN');
  assert.deepEqual((await ablate({ units: [], run: () => ({ x: 1 }), replicates: 2 })).close, []);
});

test('narrowing a lease only tightens: what was closed is gone, nothing can be opened, and the old line is ended, not edited', async () => {
  const lease = mkLease({ fields: ['Deals.Amount', 'Deals.Notes'], files: ['notes/plan.md'] });
  const r = await ablate({ units: unitsOf(lease), run: task, replicates: 2 });
  const n = narrowFrom(lease, r, { now: NOW + 1000 });
  assert.deepEqual([...n.lease.open.fields], ['Deals.Amount']); assert.deepEqual([...n.lease.open.files], []);
  assert.equal(n.lease.supersedes, lease.id); assert.notEqual(n.lease.id, lease.id); assert.equal(n.lease.expires, lease.expires, 'the end does not move');
  assert.ok(within(n.lease, lease)); assert.equal(within(lease, n.lease), false, 'the old one is wider');
  assert.equal(n.ends.revoke, lease.id); assert.equal(Object.isFrozen(n.lease), true);
  assert.throws(() => narrow(lease, { fields: ['Deals.Amount', 'Deals.Secret'] }), (e) => e instanceof LeaseError && e.code === 'WIDEN');
  assert.throws(() => narrow(lease, { files: ['notes/other.md'] }), (e) => e.code === 'WIDEN');
  assert.equal(narrowFrom(lease, { close: [], replicates: 2 }), null, 'nothing closed: nothing to replace');
  // the file the door reads: old lease, its end, the new lease. The new one is in force; ending it ends the agent.
  const text = [JSON.stringify(lease), JSON.stringify(n.ends), JSON.stringify(n.lease)].join('\n');
  const read = fromLines(text);
  assert.equal(read.lease.id, n.lease.id); assert.equal(live(read.lease, { now: NOW + 2000, revoked: read.revoked }), true);
  const ended = fromLines(text + '\n' + JSON.stringify(revoke(n.lease, { now: NOW + 3000 })));
  assert.throws(() => live(ended.lease, { now: NOW + 4000, revoked: ended.revoked }), (e) => e.code === 'REVOKED');
});

test('a line in the file that says it replaces a lease but is WIDER is refused: a revision can only tighten', () => {
  const lease = mkLease({ fields: ['Deals.Amount'] });
  const wide = { ...lease, id: 'ff'.repeat(16), supersedes: lease.id, open: { fields: ['Deals.Amount', 'Deals.Notes'], files: [] } };
  assert.throws(() => fromLines([JSON.stringify(lease), JSON.stringify(wide)].join('\n')), (e) => e.code === 'WIDEN');
  const later = { ...lease, id: 'ee'.repeat(16), supersedes: lease.id, expires: lease.expires + H };
  assert.throws(() => fromLines([JSON.stringify(lease), JSON.stringify(later)].join('\n')), (e) => e.code === 'WIDEN', 'a later end is wider');
  const orphan = { ...lease, id: 'dd'.repeat(16), supersedes: 'not-in-this-file' };
  assert.throws(() => fromLines(JSON.stringify(orphan)), (e) => e.code === 'WIDEN');
  // a fresh grant by the owner (no `supersedes`) is the owner widening: allowed, and it is in force
  const fresh = mkLease({ fields: ['Deals.Amount', 'Deals.Notes'] });
  assert.equal(fromLines([JSON.stringify(lease), JSON.stringify(fresh)].join('\n')).lease.id, fresh.id);
});

// ---- the rhythm -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const day = 86400e3, T0 = Date.parse('2026-01-01T00:00:00Z');
const rek = (times) => times.map((t, i) => ({ kind: 'rekey', at: new Date(t).toISOString(), body: { from: `k${i}` } }));
const prng = (a) => () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

test('a founder who changes the key every 30 days shows a rhythm of 30 days; the same count at random times does not', () => {
  const even = rhythm(rek([...Array(10)].map((_, i) => T0 + i * 30 * day)));
  assert.equal(even.verdict, 'rhythm'); assert.equal(even.intervalMs, 30 * day); assert.equal(even.nullSpreads.fewer, 0);
  const rnd = prng(7), random = rhythm(rek([T0, ...Array.from({ length: 8 }, () => T0 + rnd() * 270 * day), T0 + 270 * day]));
  assert.equal(random.verdict, 'no-rhythm-evidenced'); assert.ok(random.nullSpreads.fewer > 0);
  // a founder who is roughly regular (30 days, give or take a week) is not "evidenced" by chance alone if that is no better than random: the test reports what it saw, not what is hoped
  const loose = rhythm(rek([...Array(10)].map((_, i) => T0 + i * 30 * day + (i % 3) * 7 * day)));
  assert.ok(['rhythm', 'no-rhythm-evidenced'].includes(loose.verdict)); console.log(`# rhythm, roughly regular founder (exploratory, one schedule): ${loose.verdict}, ${loose.nullSpreads.fewer} of ${loose.nullSpreads.draws} random schedules as regular or more`);
});

test('too few changes say so, and say why; one moment is not a rhythm; the answer does not depend on the order the entries arrive in', () => {
  assert.equal(rhythm([]).verdict, 'too-few'); assert.equal(rhythm(rek([T0])).verdict, 'too-few');
  const two = rhythm(rek([T0, T0 + day])); assert.equal(two.verdict, 'too-few'); assert.match(two.why, /two to compare/);
  assert.equal(rhythm(rek([T0, T0, T0])).verdict, 'too-few', 'the same moment three times is one change');
  const a = rek([...Array(6)].map((_, i) => T0 + i * 10 * day)), b = [...a].reverse();
  assert.deepEqual(rhythm(a), rhythm(b)); assert.deepEqual(rhythm(a), rhythm(a), 'the same log gives the same answer every time: the generator is seeded from the times');
  assert.deepEqual(changes([{ kind: 'frame', at: new Date(T0).toISOString() }, null, { kind: 'rekey', at: 'nope', body: { from: 'k' } }, { kind: 'rekey', at: new Date(T0).toISOString(), body: {} }]), []);
  assert.throws(() => rhythm(a, { draws: 0 }), RangeError);
});

test('calibration (exploratory): schedules thrown at random are called a rhythm no more often than the null allows', () => {
  const draws = 199, trials = 300, rnd = prng(2026);
  let wrong = 0;
  for (let i = 0; i < trials; i++) {
    const m = 4 + Math.floor(rnd() * 8), ts = [T0, ...Array.from({ length: m - 2 }, () => T0 + rnd() * 300 * day), T0 + 300 * day];
    if (rhythm(rek(ts), { draws }).verdict === 'rhythm') wrong++;
  }
  console.log(`# rhythm calibration (exploratory, seeded, one run): ${wrong} of ${trials} random schedules read as a rhythm; the claim bounds it near 1 in ${draws + 1} (${(trials / (draws + 1)).toFixed(1)} expected)`);
  assert.ok(wrong <= 6, `${wrong} of ${trials} random schedules were called a rhythm`);
});
