import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PEN = process.env.PENELOPE_ORGANS ? `${process.env.PENELOPE_ORGANS}/` : '/nonexistent/';
const skip = fs.existsSync(`${PEN}beliefs.mjs`) ? false : 'penelope_absent: clone scores-patch-points/penelope';

test('only a perception with its expectation and its act counts; a belief points at what it rests on', { skip }, async () => {
  process.env.PHAROS = fs.mkdtempSync(path.join(os.tmpdir(), 'custody-'));
  const log = await import('../schoolyard/log.mjs');
  const { createRecorder } = await import('../schoolyard/cube-record.mjs');
  const { chains, beliefs, keepBeliefs } = await import('../schoolyard/custody.mjs');
  const cube = createRecorder({ log, writer: 't', run: 'r1' });
  const good = (box, value) => { const d = cube.record('DEF', { box, placeholder: '', holds: value, part: 'name' }); cube.record('CON', { box, value, took: true, part: 'name' }); cube.check(d, { part: 'name', method: 'opened-event', perceived: value, right: true }); };
  for (const v of ['a', 'b', 'c', 'd']) good('Subject', v);
  const d = cube.record('DEF', { box: 'Notes', holds: 'x', part: 'name' });   // said, but never done
  cube.check(d, { part: 'name', method: 'opened-event', perceived: 'x', right: false });
  const d2 = cube.record('DEF', { box: 'Where', holds: 'y', part: 'place' });   // done, but looked at as another part
  cube.record('CON', { box: 'Where', value: 'y', took: true, part: 'place' });
  cube.check(d2, { part: 'name', method: 'opened-event', perceived: 'y', right: true });
  const { perceptions, dropped } = chains(log, 'r1');
  assert.equal(perceptions.length, 4);
  assert.deepEqual(dropped, { 'no act between': 1, 'expectation is about another part': 1 });
  const states = beliefs(perceptions, (p) => [p.box]);
  assert.equal(states.get('name|Subject'), 'held');
  assert.equal(states.sources.get('name|Subject').length, 4);
  const changes = states.changes.filter((c) => c.key === 'name|Subject');
  assert.equal(changes[0].from, null);
  assert.equal(changes.at(-1).to, 'held');
  assert.equal(keepBeliefs(cube, states, 't'), 1);
  const h = log.open('default', { writer: 't' });
  assert.equal(log.recent(h, { kinds: ['prentice-def-ground'] })[0].of.length, 4);   // the ground rests on four perceptions
  const pattern = log.recent(h, { kinds: ['prentice-rec-pattern'] }).find((e) => e.body.claim === 'name|Subject' && e.body.to === 'held');
  assert.equal(pattern.of.length, 1);   // a change points at the one figure that made it
});
