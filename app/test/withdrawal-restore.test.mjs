// A withdrawal of a withdrawal (how the bin restores a deleted thing) must bring the thing back, on every device and a fresh engine.
// The rule lives in verifyAccess (vendor/pharos/access.mjs): the target of a retraction is taken out of the counted set only by an
// EFFECTIVE retraction, newest first, as core.mjs viewOf does. This drives access.mjs directly, in one log, judged by verifyAccess,
// with a positive control (a plain withdrawal removes the entry) before each negative or restore assertion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells });
I.usePure();

function setup() {
  const store = core.memoryStore();
  const h = core.open('eodb', { writer: 'me.t1', store });
  I.ensureKinds(h);
  A.ensureKinds(h);
  core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const root = I.generateKey();
  const dev = I.generateKey();
  A.grantCap(h, root, { subject: dev.pub, writer: 'me.*', scope: '*', rights: ['read', 'write', 'grant'] });
  let n = 0;
  const write = () => { const e = core.weave(h, { cell: 'INS·Figure', kind: 'note', addr: `note:me:${++n}`, body: { text: `n${n}` } }); I.signIds(h, dev, [e.id]); return e; };
  const retract = (id) => { const e = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${id.slice(0, 12)}`, of: [id], body: { why: 'x' } }); I.signIds(h, dev, [e.id]); return e; };
  const counts = (id) => A.verifyAccess(h, { roots: { [root.pub]: true } }).counted.has(id);
  return { h, write, retract, counts };
}

test('1. positive control: a signed withdrawal takes the entry out, and the withdrawal itself counts', () => {
  const { write, retract, counts } = setup();
  const e = write();
  assert.equal(counts(e.id), true, 'the entry counts before it is withdrawn');
  const r = retract(e.id);
  assert.equal(counts(r.id), true, 'the withdrawal itself counts (it is signed by an authorised key)');
  assert.equal(counts(e.id), false, 'the withdrawn entry no longer counts');
});

test('2. a withdrawal of the withdrawal (a restore) brings the entry back', () => {
  const { write, retract, counts } = setup();
  const e = write();
  const r1 = retract(e.id);
  assert.equal(counts(e.id), false, 'control: after the withdrawal the entry is gone');
  const r2 = retract(r1.id);
  assert.equal(counts(r2.id), true, 'the restore counts');
  assert.equal(counts(r1.id), false, 'the withdrawn withdrawal no longer counts');
  assert.equal(counts(e.id), true, 'the restored entry counts again');
});

test('3. an unsigned restore does not bring it back', () => {
  const { h, write, retract, counts } = setup();
  const e = write();
  const r1 = retract(e.id);
  // an unsigned retraction of the retraction (it was never signed, so it cannot count and takes nothing)
  const r2 = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${r1.id.slice(0, 12)}`, of: [r1.id], body: { why: 'x' } });
  assert.equal(counts(r2.id), false, 'the unsigned restore does not count');
  assert.equal(counts(e.id), false, 'so the entry stays gone');
});

test('4. a chain: withdraw, restore, withdraw again leaves the entry gone', () => {
  const { write, retract, counts } = setup();
  const e = write();
  const r1 = retract(e.id);      // withdraw
  const r2 = retract(r1.id);     // restore
  assert.equal(counts(e.id), true, 'control: restored, so it counts again');
  const r3 = retract(e.id);      // withdraw again
  assert.equal(counts(r3.id), true, 'the second withdrawal counts');
  assert.equal(counts(e.id), false, 'and the entry is gone again');
});
