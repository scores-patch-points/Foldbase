// Does cover traffic make a difference here (hiding.mjs)? The owner's rule (hyphae/HIDING.md): spend it only when the network is rich enough to hide a pattern, decided from the material and not by a typed count of members.
// EXPLORATORY: the traffic below is GENERATED (syntheticTraffic), the model is one mix with a watcher who knows the delay, and the claims are about the SHAPE of the verdict, not about any real pocket.
// What would show it wrong: a gate that recommends cover when watching teaches nothing; one that hides cheaply what is not hidden; verdicts that do not move with traffic as they should; a cover level that is not the cheapest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syntheticTraffic, coverMakesADifference, coverByDelay, say, COVER_LADDER } from '../hiding.mjs';

const MIN = 2;                                                                  // the mean delay of the busy cases, in minutes
const pocket = ({ n = 20, rate, seed, messages = 500 }) => syntheticTraffic({ members: n, partners: n - 1, rate, duration: messages / (n * rate), seed });
const rank = (r) => (r.worth ? r.cover : r.gap === 'no_pattern_to_hide' ? 0 : Infinity);   // what hiding costs in cover: nothing needed, a level, or more than the ladder has

test('1. a quiet pocket at a short delay cannot be hidden by cover: the watcher is far above its prior and every level on the ladder fails', () => {
  for (const seed of [7, 8]) {
    const r = coverMakesADifference(pocket({ rate: 0.02, seed }), { members: 20, meanDelay: 2, seed });
    assert.equal(r.gap, 'not_enough_to_hide_in', `seed ${seed}`);
    assert.ok(r.advantageWithoutCover > 0.3 && r.leakFraction > 0.3, `the watcher learns a lot from timing here (${r.advantageWithoutCover.toFixed(2)} over a prior of ${r.priorAccuracy.toFixed(2)})`);
    assert.deepEqual(r.tried.map((x) => x.cover), [...COVER_LADDER], 'every level was tried, cheapest first');
  }
});

test('2. more traffic needs less cover: the same pocket, busier, costs less to hide, on both seeds', () => {
  for (const seed of [7, 8]) {
    const slow = coverMakesADifference(pocket({ rate: 0.1, seed }), { members: 20, meanDelay: MIN, seed });
    const fast = coverMakesADifference(pocket({ rate: 1, seed }), { members: 20, meanDelay: MIN, seed });
    assert.ok(rank(slow) > rank(fast), `seed ${seed}: at 0.1 a minute hiding costs ${rank(slow)}, at 1 a minute ${rank(fast)}`);
  }
});

test('3. a longer wait needs less cover, down to none: delay and cover trade against each other (the plan)', () => {
  const table = coverByDelay(pocket({ rate: 0.02, seed: 7 }), { members: 20, delays: [500, 2, 100, 20], seed: 7 });
  assert.deepEqual(table.map((x) => x.meanDelay), [2, 20, 100, 500], 'shortest wait first');
  const ranks = table.map(rank);
  for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i] <= ranks[i - 1], `waiting longer never costs more cover: ${ranks.join(', ')}`);
  assert.equal(table[0].gap, 'not_enough_to_hide_in'); assert.equal(table[3].gap, 'no_pattern_to_hide', 'at 500 minutes timing says nothing and nothing is spent');
});

test('4. CONTROL: when timing carries nothing the gate finds no pattern and recommends no cover (a gate that always said "worth" would fail here)', () => {
  const r = coverMakesADifference(pocket({ rate: 0.5, seed: 7, messages: 400 }), { members: 20, meanDelay: 1e6, seed: 7 });
  assert.equal(r.gap, 'no_pattern_to_hide'); assert.equal(r.worth, false); assert.ok(!('cover' in r));
});

test('5. a verdict of "worth" is the CHEAPEST level that brings the watcher back to its prior within its own noise, and says so', () => {
  const r = coverMakesADifference(pocket({ rate: 1, seed: 8 }), { members: 20, meanDelay: MIN, seed: 8 });
  assert.equal(r.worth, true);
  const last = r.tried.at(-1);
  assert.equal(last.cover, r.cover, 'it stopped at the level it recommends');
  assert.ok(last.advantage <= last.spread, 'the watcher left with no more than its own noise over its prior');
  assert.ok(r.tried.slice(0, -1).every((x) => x.advantage > x.spread), 'and every cheaper level left it better than that');
  assert.equal(r.cost, 1 + r.cover); assert.ok(r.tried.every((x, i, a) => i === 0 || x.cover > a[i - 1].cover), 'cheapest first');
});

test('6. the same material gives the same verdict, so it can be re-derived; too little traffic and bad arguments are refused, not guessed', () => {
  const tr = pocket({ rate: 1, seed: 7, messages: 300 });
  assert.deepEqual(coverMakesADifference(tr, { members: 20, meanDelay: MIN, seed: 3 }), coverMakesADifference(tr, { members: 20, meanDelay: MIN, seed: 3 }));
  assert.equal(coverMakesADifference(tr.slice(0, 20), { members: 20, meanDelay: MIN }).gap, 'insufficient_traffic');
  assert.throws(() => coverMakesADifference(tr, { members: 1, meanDelay: MIN }), /members/);
  assert.throws(() => coverMakesADifference(tr, { members: 20 }), /meanDelay/, 'the delay is a cost the person accepts: it has no default');
  assert.throws(() => coverByDelay(tr, { members: 20 }), /delays/);
});

test('7. what the person is told states the cost and the limit, and never says secure, safe or anonymous (the plan: never promise anonymity)', () => {
  const said = [
    say({ worth: true, cover: 2 }), say({ worth: false, gap: 'no_pattern_to_hide' }), say({ worth: false, gap: 'not_enough_to_hide_in' }), say({ worth: false, gap: 'insufficient_traffic' }),
  ];
  for (const t of said) { assert.ok(t.length > 40); assert.doesNotMatch(t, /secur|safe|anonym|untrac|invisible|undetect|protect/i, t); }   // regex-ok: our own copy, not language
  assert.match(said[0], /3\.0 times the data/); assert.match(said[0], /slower/); assert.match(said[0], /does not hide that you use Foldbase/);
  assert.match(said[2], /does not send any/);
});

test('8. the generated traffic is what it says: in time order, nobody writes to themselves, a favourite is favoured', () => {
  const tr = syntheticTraffic({ members: 6, partners: 5, rate: 1, duration: 600, seed: 3 });
  assert.ok(tr.length > 2000); assert.ok(tr.every((m, i) => i === 0 || m.t >= tr[i - 1].t)); assert.ok(tr.every((m) => m.from !== m.to));
  const to = {}; for (const m of tr.filter((x) => x.from === 0)) to[m.to] = (to[m.to] || 0) + 1;
  assert.ok(Math.max(...Object.values(to)) > 0.4 * Object.values(to).reduce((a, b) => a + b, 0), 'one partner takes about half');
});
