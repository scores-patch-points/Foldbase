// netsim.mjs: a model, so what is tested is what its rules must guarantee, not what a deployment will do. (tools/netsim/RESULTS.md has the measurements.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, run, ARMS, T, topShelf, gini } from '../../tools/netsim/netsim.mjs';

const world = build({ nodes: 150, spaces: 12, shelves: 9, seed: 4 });
const go = (o) => run(world, { ticks: 400, seed: 9, radioCap: Infinity, ...o });

test('the same world and seed give the same numbers, and a different seed does not', () => {
  const a = go({ arm: 'S' }), b = go({ arm: 'S' }), c = go({ arm: 'S', seed: 10 });
  assert.equal(a.requestsPerNodeTick, b.requestsPerNodeTick); assert.equal(a.p95, b.p95); assert.equal(a.undelivered, b.undelivered);
  assert.notEqual(a.requestsPerNodeTick, c.requestsPerNodeTick);
});

test('every space can carry news between all its members: its members\' shelves are joined through members that reach more than one', () => {
  for (const [m, members] of world.spaces.entries()) {
    const parent = new Map(), find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    for (const id of members) for (const s of world.nodes[id].reach) parent.set(s, parent.get(s) ?? s);
    for (const id of members) { const [a, ...rest] = world.nodes[id].reach; for (const b of rest) parent.set(find(b), find(a)); }
    assert.equal(new Set([...parent.keys()].map(find)).size, 1, `space ${m}`);
  }
});

test('with nothing failing, news reaches (almost) everyone it is for, in every arm: a trail may cost polls but never answers', () => {
  for (const arm of Object.keys(ARMS)) { const r = go({ arm }); assert.ok(r.items > 20); assert.ok(r.undelivered >= 0 && r.undelivered <= 1, arm); assert.ok(r.undelivered < 0.1, `${arm}: ${r.undelivered}`); }
});

test('the budget is a ceiling: no adaptive arm polls more than its allowance, and the flat timer spends in proportion to the routes a device has', () => {
  const f = go({ arm: 'F' }), u = go({ arm: 'U' });
  for (const arm of ['A', 'P', 'S', 'S5', 'D', 'V', 'VD', 'UR', 'PR', 'SR', 'DR', 'VR']) { const r = go({ arm }); const cap = T.c; assert.ok(r.pollsPerNodeTick <= cap + 0.01, `${arm}: ${r.pollsPerNodeTick}`); }   // the ceiling is on the expected rate; a count over 60,000 decisions varies by about 0.002
  assert.ok(u.pollsPerNodeTick <= T.c + 0.02 && u.pollsPerNodeTick > T.c * 0.8, 'the null spends its budget');
  const reach = world.nodes.reduce((a, n) => a + n.reach.length, 0) / world.nodes.length;
  assert.ok(f.pollsPerNodeTick > u.pollsPerNodeTick * 1.3 && Math.abs(f.pollsPerNodeTick / T.c - reach) < 0.1, `flat polls ${f.pollsPerNodeTick}, reach ${reach}`);
});

test('self-regulation: with less happening the regulated arm spends less than the same arm without it, and its cost rises with a burst', () => {
  const quiet = (arm) => go({ arm, rate: 0.05 }).requestsPerNodeTick;
  assert.ok(quiet('DR') < quiet('D'), 'quiet: it backs off');
  assert.ok(quiet('UR') < quiet('A') && quiet('PR') < quiet('A'), 'quiet: regulation backs off whether its signal is the shared trace or only what the device found itself');
  const b = (arm) => run(world, { arm, ticks: 600, seed: 9, radioCap: Infinity, burst: [200, 400, 8] });
  const r = b('DR'); assert.ok(r.costDuring > r.costBefore, 'a burst raises its cost');
});

test('a lying shelf (the highest trace, serves nothing): a device that stops after three failed hints polls it far less than one that keeps following, and delivers no worse', () => {
  const h = topShelf(world), follow = go({ arm: 'S', hostile: h, distrust: false }), stop = go({ arm: 'S', hostile: h, distrust: true });
  assert.ok(stop.hostilePolls < follow.hostilePolls * 0.8, `${stop.hostilePolls} vs ${follow.hostilePolls}`);
  assert.ok(stop.undelivered <= follow.undelivered + 1e-9);
});

test('an ending: a shelf that winds down openly wastes far fewer requests than one that vanishes (the robust effect), and over several seeds loses no more for the devices that still have a shelf (a small, noisy one)', () => {
  const at = 200, win = 40, seeds = [9, 10, 11, 12];
  const d = (arm, mode) => seeds.map((seed) => go({ arm, seed, die: { at, mode, window: win } }));
  const mean = (rs, k) => rs.reduce((a, r) => a + r[k], 0) / rs.length;
  const abrupt = d('A', 'abrupt'), open = d('A', 'graceful');
  assert.ok(open.every((r, i) => r.failsDead < abrupt[i].failsDead * 0.1), 'in every seed: almost nothing is sent to the ended shelf');
  assert.ok(mean(open, 'handoverPuts') > 0, 'its objects were carried out');
  assert.ok(mean(open, 'undeliveredSurvivors') <= mean(abrupt, 'undeliveredSurvivors') + 0.02, `${mean(open, 'undeliveredSurvivors')} vs ${mean(abrupt, 'undeliveredSurvivors')}`);
  const f = d('F', 'graceful'); assert.ok(mean(f, 'failsDead') > mean(abrupt, 'failsDead'), 'a flat timer has no policy, ignores the mark, and goes on polling the dead shelf');
});

test('gini is 0 for equal shares and near 1 for one holder', () => { assert.equal(gini([2, 2, 2, 2]), 0); assert.ok(gini([0, 0, 0, 10]) > 0.7); });
