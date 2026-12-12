// Proof that the organism catches pathogens, held as a regression. Every assertion below is one of the pre-registered
// claims in immune-bench.mjs; if a change makes one fail, the detection got worse, not the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../immune-bench.mjs';

const base = B.healthy();
const run = B.run();

test('the population is real: signed entries, real roots, a shared register written by turns', () => {
  assert.equal(base.people.length, B.PRE.operators);
  assert.ok(base.claim.count > B.PRE.operators * B.PRE.entries, 'grants, kinds, signatures and entries are all in it');
  assert.equal(base.claim.frontier.length >= 1, true);
});

test('C2: nothing fires on a healthy corpus', () => {
  assert.equal(run.clean.fires.length, 0, JSON.stringify(run.clean.fires));
  assert.equal(run.clean.verdicts.filter((v) => v.action === 'quarantine-object').length, 0);
});

test('C1 and C3: every pathogen is detected, and every fire lands on an injected object', () => {
  assert.equal(run.rows.length, 7);
  for (const r of run.rows) {
    assert.equal(r.detected, r.truth, r.id + ' detected ' + r.detected + ' of ' + r.truth + ' (missed ' + r.missed.join(',') + ')');
    assert.equal(r.offTarget, 0, r.id + ' fired on ' + r.offTarget + ' objects it was not given');
    assert.equal(r.precision, 1, r.id + ' precision ' + r.precision);
  }
});

test('C4: confirmation follows independent observers, not the number of reports', () => {
  for (const r of run.rows) {
    if (r.witnesses >= B.PRE.quorum.witnesses) assert.equal(r.confirmed, r.truth, r.id + ' had a quorum and did not confirm');
    else assert.equal(r.confirmed, 0, r.id + ' confirmed on a single observer');
  }
  // a pathogen that only ONE observer can see is detected but never confirmed: that is the boundary, and it is honest
  const one = run.rows.filter((r) => r.witnesses === 1).map((r) => r.id).sort();
  assert.deepEqual(one, ['corrupt', 'omission']);
});

test('C4, the ablation: a clone army would capture a headcount gate and cannot capture this one', () => {
  assert.equal(run.sybil.addresses, 1);
  assert.equal(run.sybil.witnesses, run.sybil.clones);
  assert.equal(run.sybil.effective, 1, 'eight witnesses from one operator are one voice');
  assert.equal(run.sybil.headcountWouldConfirm, true, 'the gate we did NOT build would have confirmed a lie');
  assert.equal(run.sybil.organConfirms, false, 'the gate we built did not');
  assert.equal(run.sybil.organ, 'insufficient');
});

test('C5: a legitimate fork is silent and a lagging shelf is not quarantined', () => {
  assert.equal(run.controls.honestFork.fires.length, 0, 'two writers, the same body, is agreement, not conflict');
  assert.equal(run.controls.lagging.verdicts.filter((v) => v.action === 'quarantine-object').length, 0);
  for (const v of run.controls.lagging.verdicts) assert.notEqual(v.verdict, 'confirmed');
});

test('the null: the same fire scored against a different family finds nothing, so it is not noise', () => {
  const fam = B.families(base);
  const got = B.detect(B.deploy(base, fam[0].per));
  const shifted = B.score('null', fam[1].truth, got, got.objects);
  assert.equal(shifted.detected, 0, 'a fire that lands on any object would also land here');
  assert.equal(shifted.offTarget, got.fires.length);
});

test('determinism: two runs agree on every count, so the result is not luck', () => {
  const again = B.run();
  assert.deepEqual(again.rows.map((r) => [r.id, r.truth, r.detected, r.confirmed, r.offTarget]), run.rows.map((r) => [r.id, r.truth, r.detected, r.confirmed, r.offTarget]));
  assert.equal(again.clean.fires.length, run.clean.fires.length);
});

test('a limitation, stated: withholding an interior entry is indistinguishable from a fork at the reader', () => {
  assert.ok(run.interior.withheld);
  assert.equal(run.interior.shelfFires, 1, 'the unmet claim fires');
  assert.ok(run.interior.addrs.length >= 1, 'and the address splits, which a reader cannot tell from a fork');
});

test('a finding, not a claim: revoking a device is retroactive over its whole history', () => {
  assert.ok(run.retro.history > 0);
  assert.equal(run.retro.unauthorizedAfter, run.retro.history, 'every entry that device ever wrote stops counting');
});
