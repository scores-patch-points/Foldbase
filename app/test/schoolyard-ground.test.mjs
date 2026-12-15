import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PEN = process.env.PENELOPE_ORGANS || `${os.homedir()}/Downloads/workspace/penelope/organs/`;
test('a button that keeps losing the form stops being offered', { skip: fs.existsSync(`${PEN}beliefs.mjs`) ? false : 'penelope_absent: clone scores-patch-points/penelope' }, async () => {
  const { createGround } = await import('../schoolyard/ground.mjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ground-')), 'steps.jsonl');
  fs.writeFileSync(file, '');
  const g = createGround({ steps: file, otherwise: async () => null });
  assert.equal(g.belief('Abandon'), null);
  for (let i = 0; i < 6; i++) g.met('Abandon', false);
  assert.equal(g.belief('Abandon'), false);
  for (let i = 0; i < 6; i++) g.met('Keep', true);
  assert.equal(g.belief('Keep'), true);
});
