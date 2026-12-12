// udhr-frontier.test.mjs: frontier work is exempt from REPLAY and from nothing else.
// The exemption is a declared link inside the chain, so it cannot be added after the fact, cannot be
// given without a reason, and cannot waive grounding, attribution, or the correctness of a manifest offered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../udhr-attest.mjs';

const files = [{ path: 'src/a.js', text: 'x' }];
const base = { task: 'invent a thing', generator: 'mouth:test', edits: [{ path: 'src/a.js', before: null, after: 'x' }], artifact: { files } };
const FRONTIER = { why: 'first of its kind: no prior art to reproduce', bounds: 'the trace is partial', successor: 'a reproducible pass when the shape settles' };

test('without the declaration, a missing trace is still a named failure', async () => {
  const s = await P.provenance(base);
  const v = await P.verifyProvenance({ ...s, manifest: null }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.equal(v.standing, 'unprovenanced');
  assert.match(v.why.join(' '), /not reproducible/);
});

test('with the declaration, standing is frontier and the replay is reported, not required', async () => {
  const s = await P.provenance({ ...base, frontier: FRONTIER });
  assert.deepEqual(s.steps.map((x) => x.link), ['source', 'capacity', 'requirements', 'task', 'generator', 'edits', 'frontier', 'gates', 'artifact']);
  const v = await P.verifyProvenance({ ...s, manifest: null }, { artifact: { files } });
  assert.equal(v.ok, true);
  assert.equal(v.standing, 'frontier');
  assert.deepEqual(v.why, []);
  assert.equal(v.replay.ok, false, 'not replayable, and said so');
  assert.equal(v.frontier.bounds, FRONTIER.bounds);
});

test('a frontier claim needs a reason, and the reason is inside the chain', async () => {
  await assert.rejects(P.provenance({ ...base, frontier: {} }), /needs why/);
  await assert.rejects(P.provenance({ ...base, frontier: { why: '' } }), /needs why/);
  const s = await P.provenance({ ...base, frontier: FRONTIER });
  const tampered = s.steps.map((x) => x.link === 'frontier' ? { ...x, value: { ...x.value, why: 'because I want to skip it' } } : x);
  const v = await P.verifyProvenance({ ...s, steps: tampered }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /frontier.*changed|changed.*frontier/);
});

test('frontier waives replay, never grounding: a forged corpus still fails', async () => {
  const s = await P.provenance({ ...base, frontier: FRONTIER });
  const forged = await P.chain(s.steps.map((x) => x.link === 'source' ? { link: 'source', value: { corpus: 'a'.repeat(64) } } : { link: x.link, value: x.value }));
  const v = await P.verifyProvenance({ ...s, steps: forged.steps, head: forged.head, manifest: null }, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /source is not this rendering/);
});

test('a manifest that is offered and does not replay is a broken trace, not an exemption', async () => {
  const s = await P.provenance({ ...base, frontier: FRONTIER });
  const broken = { ...s, manifest: { ...s.manifest, edits: [{ path: 'src/a.js', before: 'other bytes', after: 'x' }] } };
  const v = await P.verifyProvenance(broken, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.match(v.why.join(' '), /manifest is not the one chained/);
});

test('frontier still needs every required link and still checks the artifact in hand', async () => {
  const s = await P.provenance({ ...base, frontier: FRONTIER });
  const noGates = { ...s, steps: s.steps.filter((x) => x.link !== 'gates' && x.link !== 'artifact'), manifest: null };
  const v = await P.verifyProvenance(noGates, { artifact: { files } });
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing, ['gates', 'artifact']);
  const wrong = await P.verifyProvenance(s, { artifact: { files: [{ path: 'src/a.js', text: 'y' }] } });
  assert.equal(wrong.ok, false);
  assert.match(wrong.why.join(' '), /not the one this chain ends with/);
});
