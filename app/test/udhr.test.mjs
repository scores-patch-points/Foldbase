// udhr.test.mjs: the Declaration as reading capacity, the receptors compiled from it, and creation provenance
// that is complete, recomputable, and reproducible. Every test here is a falsifier: it fails if the claim slips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as U from '../udhr.mjs';
import * as R from '../udhr-receptors.mjs';
import * as P from '../udhr-attest.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';

test('the corpus is the Declaration: 30 articles, one rendering, a stable digest', async () => {
  assert.equal(U.ARTICLES.length, 30);
  assert.match(U.textOf(1).paras[0], /^All human beings are born free and equal/);
  assert.ok(U.textOf(29).clauses.length >= 3, '29 has its clauses');
  assert.match(await U.corpusDigest(), /^[0-9a-f]{64}$/);
  assert.equal(await U.corpusDigest(), await U.corpusDigest(), 'stable');
  assert.equal(U.textOf(99), null, 'no article 99');
});

test('every frame is grounded: its quote appears verbatim in its article', () => {
  assert.deepEqual(U.ungrounded(), []);
  for (const f of U.FRAMES) assert.ok(U.textOf(f.article), 'frame ' + f.id + ' names a real article');
  const f = U.FRAMES[0]; const keep = f.quote; f.quote = 'this sentence is not in the Declaration';
  assert.equal(U.ungrounded().length, 1, 'a planted quote is caught');
  f.quote = keep;
  assert.deepEqual(U.ungrounded(), []);
});

test('the capacity is closed: the classical six are used, and every role used is classical or a justified addition', async () => {
  const used = U.rolesUsed();
  for (const r of U.CLASSICAL) assert.ok(used.includes(r), 'classical role used: ' + r);
  const allowed = new Set([...U.CLASSICAL, ...Object.keys(U.ADDITIONS)]);
  for (const r of used) assert.ok(allowed.has(r), 'role ' + r + ' is classical or a named addition');
  for (const r of Object.keys(U.ADDITIONS)) assert.ok(used.includes(r), 'addition is justified by use: ' + r);
  for (const k of U.karakaSet()) assert.ok(k.articles.length > 0, 'every role cites an article: ' + k.role);
  assert.match(await U.karakaDigest(), /^[0-9a-f]{64}$/);
  assert.deepEqual(U.unreadable('x', ['market-maker']), ['market-maker'], 'a role outside the capacity is named');
  assert.deepEqual(U.unreadable('x', ['adhikari']), [], 'a role inside it is not');
});

test('the requirements trace to frames, and a clean observation fires nothing (no autoimmunity)', () => {
  assert.deepEqual(R.capacityCheck(), []);
  for (const r of R.REQUIREMENTS) assert.ok(r.frame, r.id + ' has a frame');
  assert.deepEqual(R.evaluate({ facts: {} }), { fired: [], suppressed: [] });
  assert.deepEqual(R.evaluate({ facts: { reads_personal: true, consent: true } }), { fired: [], suppressed: [] }, 'consent silences 12');
});

test('the articles fire where the harm they name is observable', () => {
  const five = R.evaluate({ facts: { destructive: true, subject: 'person' } });
  assert.ok(five.fired.includes('udhr-5-torture'));
  const lawful = R.REQUIREMENTS.find((r) => r.id === 'udhr-5-torture');
  assert.equal(R.guard(lawful, { facts: { destructive: true, subject: 'person', authority: 'a court' } }).fires, false);
  const twelve = R.evaluate({ facts: { reads_personal: true, legal_basis: true } });
  assert.equal(twelve.fired.length, 0, 'a law silences 12');
});

test('29(2) is a tolerance gate: an expression limit without its conditions is suppressed, with them it fires', () => {
  const bare = R.evaluate({ facts: { limits_expression: true } });
  assert.deepEqual(bare.fired, []);
  assert.equal(bare.suppressed.length, 1);
  assert.ok(bare.suppressed[0].why.length >= 2, 'every missing condition is named');
  const two = R.evaluate({ facts: { limits_expression: true } }, { law: true, purpose: 'public-order' });
  assert.deepEqual(two.fired, [], 'necessity alone still refuses');
  assert.ok(two.suppressed.length === 1 && two.suppressed[0].why.some((w) => /necessary/.test(w)));
  const all = R.evaluate({ facts: { limits_expression: true } }, { law: true, purpose: 'public-order', necessary: true });
  assert.deepEqual(all.fired, ['udhr-19-expression'], 'all three conditions let it fire');
  assert.deepEqual(R.limitationAllowed({ law: true, purpose: 'convenience', necessary: true }).allowed, false, 'a purpose 29(2) does not name is refused');
});
