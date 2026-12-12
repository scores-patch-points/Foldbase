// udhr-provenance.test.mjs: creation provenance that is complete, recomputable and reproducible.
// Good here means traceable: a missing link, a changed link, a missing manifest, or an artifact that
// does not replay is a NAMED failure. These tests fail if any of that stops being true.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as U from '../udhr.mjs';
import * as P from '../udhr-attest.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
I.usePure();

const files = [{ path: 'src/a.js', text: 'export const a = 1;' }];
const gen = { name: 'agent.mjs', version: '1', deterministic: true, seed: 11 };
const edits = [{ path: 'src/a.js', before: null, after: 'export const a = 1;' }];
const make = (over) => P.provenance({ task: 'add a constant', generator: gen, edits, artifact: { files }, ...(over || {}) });

test('a good artifact shows all eight links and verifies', async () => {
  const s = await make();
  assert.deepEqual(s.steps.map((x) => x.link), P.REQUIRED);
  const v = await P.verifyProvenance(s, { artifact: { files } });
  assert.deepEqual([v.ok, v.complete, v.why], [true, true, []]);
  assert.match(s.head, /^[0-9a-f]{64}$/);
});

test('the same inputs give the same head: the provenance is reproducible, not anecdotal', async () => {
  const a = await make(); const b = await make();
  assert.equal(a.head, b.head);
  assert.equal(await P.manifestDigest(a.manifest), await P.manifestDigest(b.manifest));
});

test('replaying the trace rebuilds the artifact, and a broken precondition is named', async () => {
  const s = await make();
  const rp = await P.reproduce(s);
  assert.deepEqual([rp.ok, rp.files.length], [true, 1]);
  const existing = [{ path: 'src/a.js', text: 'export const a = 1;' }];
  const two = await P.provenance({ task: 't', generator: gen, base: existing, edits: [{ path: 'src/a.js', before: 'export const a = 1;', after: 'export const a = 2;' }], artifact: { files: [{ path: 'src/a.js', text: 'export const a = 2;' }] } });
  assert.equal((await P.reproduce(two)).ok, true, 'an edit with a real before replays');
  const wrong = { ...two, manifest: { ...two.manifest, edits: [{ path: 'src/a.js', before: 'something else', after: 'export const a = 2;' }] } };
  const bad = await P.reproduce(wrong);
  assert.equal(bad.ok, false);
  assert.ok(bad.why.some((w) => /precondition/.test(w)), JSON.stringify(bad.why));
});

test('a missing link is refused by name, not passed over', async () => {
  const s = await make();
  const noGates = { ...s, steps: s.steps.filter((x) => x.link !== 'gates') };
  const v = await P.verifyProvenance(noGates, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing, ['gates', 'artifact'], 'the link after the gap cannot be reached either');
  assert.match(v.why.join(' '), /head is not the end/);
});

test('a link changed after chaining breaks the chain at that link', async () => {
  const s = await make();
  const steps = s.steps.map((x) => x.link === 'artifact' ? { ...x, value: { artifact: 'f'.repeat(64) } } : x);
  const v = await P.verifyProvenance({ ...s, steps }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /artifact.*changed|changed.*artifact/);
});

test('a chain rebuilt under another corpus is refused, even with every link intact', async () => {
  const s = await make();
  const forged = await P.chain(s.steps.map((x) => x.link === 'source' ? { link: 'source', value: { of: 'something else', corpus: 'a'.repeat(64) } } : { link: x.link, value: x.value }));
  const v = await P.verifyProvenance({ ...s, steps: forged.steps, head: forged.head, manifest: s.manifest }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /source is not this rendering/);
});

test('without a manifest it is not reproducible, and says so', async () => {
  const s = await make();
  const v = await P.verifyProvenance({ ...s, manifest: null }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /not reproducible/);
});

test('an artifact in hand that is not the attested one fails', async () => {
  const s = await make();
  const v = await P.verifyProvenance(s, { artifact: { files: [{ path: 'src/a.js', text: 'export const a = 2;' }] } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /not the one this chain ends with/);
});

test('work is a ratchet: it covers the head, so re-labelling costs the work again', async () => {
  const cheap = await make({ bits: 6 });
  assert.equal(cheap.work.bits, 6);
  assert.ok(P.leadingZeroBits(cheap.work.digest) >= 6);
  const moved = { ...cheap, work: { ...cheap.work, nonce: cheap.work.nonce + 1 } };
  assert.equal((await P.verifyProvenance(moved, { artifact: { files } })).ok, false, 'a moved nonce fails');
  const claimed = { ...cheap, work: { ...cheap.work, bits: 30 } };
  assert.match((await P.verifyProvenance(claimed, { artifact: { files } })).why.join(' '), /less than it claims/);
  const relabelled = await P.chain(cheap.steps.map((x) => x.link === 'source' ? { link: 'source', value: { corpus: 'b'.repeat(64) } } : { link: x.link, value: x.value }));
  assert.notEqual(relabelled.head, cheap.head, 'a new corpus is a new head, so the old work does not cover it');
});

test('who made it: a signature names the signer, and a changed head does not verify under it', async () => {
  const key = I.generateKey();
  const s = await make({ key });
  assert.equal(s.by, key.pub);
  assert.equal((await P.verifyProvenance(s, { artifact: { files } })).ok, true);
  const other = I.generateKey();
  assert.match((await P.verifyProvenance({ ...s, by: other.pub }, { artifact: { files } })).why.join(' '), /signature does not cover/);
});

test('the mark is not the proof: stripping the embedded line fails the claim, the original still passes', async () => {
  const s = await make();
  const withLine = [{ path: 'src/a.js', text: 'export const a = 1;' }, { path: 'PROVENANCE', text: P.provenanceLine(s) }];
  const s2 = await P.provenance({ task: 'add a constant', generator: gen, edits: [...edits, { path: 'PROVENANCE', before: null, after: P.provenanceLine(s) }], artifact: { files: withLine } });
  assert.equal((await P.verifyProvenance(s2, { artifact: { files: withLine } })).ok, true);
  const stripped = [{ path: 'src/a.js', text: 'export const a = 1;' }];
  const v = await P.verifyProvenance(s2, { artifact: { files: stripped } });
  assert.equal(v.ok, false, 'the stripped copy cannot borrow the claim');
  assert.equal((await P.verifyProvenance(s2, { artifact: { files: withLine } })).ok, true, 'the original still passes');
});
