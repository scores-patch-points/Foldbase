import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PEN = process.env.PENELOPE_ORGANS ? `${process.env.PENELOPE_ORGANS}/` : '/nonexistent/';
test('a button that keeps losing the form stops being offered', { skip: fs.existsSync(`${PEN}beliefs.mjs`) ? false : 'penelope_absent: clone scores-patch-points/penelope' }, async () => {
  const { createGround } = await import('../schoolyard/ground.mjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ground-')), 'steps.jsonl');
  fs.writeFileSync(file, '');
  const g = createGround({ steps: file, otherwise: async () => null, revising: true });
  const fixed = createGround({ steps: file, otherwise: async () => null });
  for (let i = 0; i < 6; i++) fixed.met('Abandon', false);
  assert.equal(fixed.belief('Abandon'), null, 'fixed: what happened is not weighed');
  assert.equal(fixed.retest, false);
  assert.equal(g.retest, true);
  assert.equal(g.belief('Abandon'), null);
  for (let i = 0; i < 6; i++) g.met('Abandon', false);
  assert.equal(g.belief('Abandon'), false);
  for (let i = 0; i < 6; i++) g.met('Keep', true);
  assert.equal(g.belief('Keep'), true);
});

test('a button she doubts is still tried in proportion to her doubt, and one she trusts is pressed', { skip: fs.existsSync(`${PEN}beliefs.mjs`) ? false : 'penelope_absent: clone scores-patch-points/penelope' }, async () => {
  const { createGround } = await import('../schoolyard/ground.mjs');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ground-')), 'steps.jsonl');
  fs.writeFileSync(file, '');
  const g = createGround({ steps: file, otherwise: async () => null, sampling: true });
  assert.equal(g.choose(['Save', 'Cancel']), null, 'nothing known of either: the model chooses');
  assert.equal(g.belief('Save'), null, 'nothing is ruled out');
  for (let i = 0; i < 20; i++) g.met('Save', false);
  for (let i = 0; i < 10; i++) g.met('Cancel', true);
  const picks = Array.from({ length: 100 }, () => g.choose(['Save', 'Cancel']));
  assert.ok(picks.filter((p) => p === 'Cancel').length >= 95, 'she follows what the evidence now says');
  const g2 = createGround({ steps: file, otherwise: async () => null, sampling: true, seed: 9 });
  for (let i = 0; i < 3; i++) g2.met('A', true);
  for (let i = 0; i < 2; i++) g2.met('B', true);
  g2.met('B', false);
  const mix = Array.from({ length: 400 }, () => g2.choose(['A', 'B']));
  const b = mix.filter((p) => p === 'B').length;
  assert.ok(b > 20 && b < 200, `the doubted one is still tried some of the time (${b} of 400)`);
  const again = createGround({ steps: file, otherwise: async () => null, sampling: true, seed: 9 });
  for (let i = 0; i < 3; i++) again.met('A', true);
  for (let i = 0; i < 2; i++) again.met('B', true);
  again.met('B', false);
  assert.deepEqual(Array.from({ length: 400 }, () => again.choose(['A', 'B'])), mix, 'the same seed gives the same draws');
});
