// A vaccine is only as good as its provenance and its purity. What is attacked here: a tampered receptor, a substituted
// maker, a broken chain, a withdrawn batch, and a vaccine that fires on the patient.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as V from '../commons-vaccine.mjs';

I.usePure();

const receptor = (id) => ({ id, kind: 'entry', all: [{ fact: 'authorized', eq: false }] });
const blanket = { id: 'blanket', all: [{ fact: 'present', eq: true }] };
const SELF = [{ kind: 'entry', subject: 'e1', address: 'self', facts: { authorized: true, present: true } }];
const maker = I.generateKey(), courier = I.generateKey(), instance = I.generateKey();
const trusted = new Set([maker.pub]);
const bundle = (receptors = [receptor('unauthorized')], extra = {}) => V.makeVaccine({ maker, batch: 'batch-1', issued: '2026-12-11', receptors, note: 'served-invalid', ...extra });

test('a bundle made by a trusted maker proves itself, and an untrusted maker is refused', () => {
  const v = bundle();
  const ok = V.verifyCustody(v, { trusted });
  assert.equal(ok.ok, true, ok.why.join('; '));
  assert.equal(ok.maker, maker.pub);
  assert.equal(ok.holder, maker.pub);
  assert.equal(ok.hops, 0);
  const no = V.verifyCustody(v, { trusted: new Set() });
  assert.equal(no.ok, false);
  assert.match(no.why.join(' '), /not trusted/);
});

test('the chain of custody is a chain: maker to courier to instance, each hop signed under the same digest', () => {
  const v0 = bundle();
  const v1 = V.handoff(v0, { from: maker, to: courier.pub, at: 't1' });
  const v2 = V.handoff(v1, { from: courier, to: instance.pub, at: 't2' });
  const ok = V.verifyCustody(v2, { trusted });
  assert.equal(ok.ok, true, ok.why.join('; '));
  assert.equal(ok.holder, instance.pub);
  assert.equal(ok.hops, 2);
  assert.equal(ok.digest, V.digestOf(v0), 'the digest does not change as it travels');
  assert.equal(V.holderOf(v2), instance.pub);
});

test('only the holder can pass it on', () => {
  const v = bundle();
  assert.throws(() => V.handoff(v, { from: courier, to: instance.pub, at: 't' }), /only the current holder/);
});

test('a changed receptor breaks the maker signature, so a courier cannot add one', () => {
  const v = bundle();
  const tampered = { ...v, receptors: [...v.receptors, blanket] };
  const bad = V.verifyCustody(tampered, { trusted });
  assert.equal(bad.ok, false);
  assert.match(bad.why.join(' '), /maker signature/);
});

test('a substituted maker is refused even if the signature is internally consistent', () => {
  const thief = I.generateKey();
  const forged = V.makeVaccine({ maker: thief, batch: 'batch-1', issued: 'x', receptors: [receptor('unauthorized')], note: 'n' });
  const bad = V.verifyCustody(forged, { trusted });
  assert.equal(bad.ok, false);
  assert.match(bad.why.join(' '), /not trusted/);
});

test('a dropped or reordered hop breaks the chain', () => {
  const v0 = bundle();
  const v1 = V.handoff(v0, { from: maker, to: courier.pub, at: 't1' });
  const v2 = V.handoff(v1, { from: courier, to: instance.pub, at: 't2' });
  const dropped = { ...v2, custody: [v2.custody[1]] };
  assert.equal(V.verifyCustody(dropped, { trusted }).ok, false);
  const reordered = { ...v2, custody: [v2.custody[1], v2.custody[0]] };
  const r = V.verifyCustody(reordered, { trusted });
  assert.equal(r.ok, false);
  assert.match(r.why.join(' '), /broken/);
});

test('a hop cannot be moved to another vaccine: the signature is over the digest', () => {
  const v0 = bundle();
  const v1 = V.handoff(v0, { from: maker, to: courier.pub, at: 't1' });
  const other = bundle([receptor('forked-address')]);
  const stolen = { ...other, custody: v1.custody };
  assert.equal(V.verifyCustody(stolen, { trusted }).ok, false);
});

test('purity: a receptor that fires on self is contamination, and only that receptor is named', () => {
  const clean = V.purity({ receptors: [receptor('unauthorized')] }, SELF);
  assert.equal(clean.pure, true);
  const dirty = V.purity({ receptors: [receptor('unauthorized'), blanket] }, SELF);
  assert.equal(dirty.pure, false);
  assert.deepEqual(dirty.contaminated, ['blanket']);
  assert.equal(dirty.examples[0].receptor, 'blanket');
});

test('accept runs custody first, then withdrawal, then purity, and names the stage', () => {
  const untrusted = bundle([blanket]);
  const a = V.accept(untrusted, { trusted: new Set(), self: SELF });
  assert.equal(a.stage, 'custody', 'a bad provenance is reported before a bad effect');
  const b = V.accept(bundle([blanket]), { trusted, self: SELF });
  assert.equal(b.ok, false);
  assert.equal(b.stage, 'purity');
  assert.match(b.why.join(' '), /attacks the patient/);
  const c = V.accept(bundle(), { trusted, self: SELF });
  assert.equal(c.ok, true);
  assert.equal(c.stage, 'accepted');
});

test('a maker can withdraw a batch, and only the maker can', () => {
  const v = bundle();
  const w = V.withdraw(v, { maker, why: 'contaminated lot' });
  const blocked = V.accept(v, { trusted, self: SELF, withdrawn: [w] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.stage, 'withdrawn');
  assert.throws(() => V.withdraw(v, { maker: courier, why: 'x' }), /only the maker/);
});

test('a withdrawal signed by someone else is not a withdrawal', () => {
  const v = bundle();
  const forged = { ...V.withdraw(v, { maker, why: 'x' }), sig: I.signBytes(courier.priv, new TextEncoder().encode('nope')) };
  assert.equal(V.isWithdrawn(v, [forged]).yes, false);
  assert.equal(V.accept(v, { trusted, self: SELF, withdrawn: [forged] }).ok, true);
});

test('two bundles with the same body are the same vaccine; a different batch is a different one', () => {
  const a = bundle(), b = bundle();
  assert.equal(V.digestOf(a), V.digestOf(b));
  const c = V.makeVaccine({ maker, batch: 'batch-2', issued: '2026-12-11', receptors: [receptor('unauthorized')], note: 'served-invalid' });
  assert.notEqual(V.digestOf(a), V.digestOf(c));
});

test('a bundle survives text transport: JSON out, proof on the way back in', () => {
  const v = V.handoff(bundle(), { from: maker, to: courier.pub, at: 't1' });
  const text = V.bundleToJSON(v);
  assert.equal(typeof text, 'string');
  const back = V.bundleFromJSON(text);
  assert.equal(V.digestOf(back), V.digestOf(v));
  assert.equal(V.verifyCustody(back, { trusted }).ok, true);
});

test('loading text that is not a vaccine is refused, with the reason named', () => {
  assert.throws(() => V.bundleFromJSON('not json'), /not JSON/);
  const v = bundle();
  const tampered = V.bundleToJSON({ ...v, receptors: [...v.receptors, blanket] });
  assert.throws(() => V.bundleFromJSON(tampered), /maker signature/);
  const shapeless = V.bundleToJSON({ ...v, receptors: [] });
  assert.throws(() => V.bundleFromJSON(shapeless), /at least one receptor/);
});

test('lineage: a batch continues a line only by naming an installed digest from the same maker', () => {
  const first = bundle();
  const d1 = V.digestOf(first);
  const installed = new Map([[d1, { maker: maker.pub }]]);
  const next = V.makeVaccine({ maker, batch: 'batch-2', issued: '2026-12-12', receptors: [receptor('unauthorized')], note: 'n', supersedes: d1 });
  assert.equal(V.verifyCustody(next, { trusted }).ok, true, 'a supersedes field does not break custody');
  assert.equal(V.lineageOf(next, installed).ok, true);
  assert.equal(V.lineageOf(bundle(), installed).ok, false, 'no supersedes: starts a line');
  assert.equal(V.lineageOf(next, new Map()).ok, false, 'unknown digest fails closed');
  const thief = I.generateKey();
  const forged = V.makeVaccine({ maker: thief, batch: 'batch-x', issued: 'x', receptors: [receptor('unauthorized')], note: 'n', supersedes: d1 });
  assert.equal(V.lineageOf(forged, installed).ok, false, 'naming our digest does not make it theirs');
  assert.throws(() => V.makeVaccine({ maker, batch: 'b', issued: 'x', receptors: [receptor('u')], note: 'n', supersedes: 'has\nnewline' }), /one line/);
});

test('old bundles keep their digests: supersedes is part of the body only when set', () => {
  const a = bundle();
  const b = V.makeVaccine({ maker, batch: 'batch-1', issued: a.issued, receptors: [receptor('unauthorized')], note: a.note });
  assert.equal(V.digestOf(a), V.digestOf(b), 'the same claim is the same vaccine, before and after the lineage field');
});
