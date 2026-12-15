import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as log from '../schoolyard/log.mjs';
import { createRecorder } from '../schoolyard/cube-record.mjs';

test('each act lands in its own cell, and a check needs what was expected', () => {
  process.env.PHAROS = fs.mkdtempSync(path.join(os.tmpdir(), 'cube-'));
  const r = createRecorder({ log, writer: 't', run: 'x' });
  assert.throws(() => r.record('EVA', {}), /check\(\)/);
  assert.throws(() => r.check('nothing', {}), /no check without a DEF/);
  const d = r.record('DEF', { box: 'Where', holds: 'Cafe' });
  r.record('CON', { box: 'Where' });
  r.check(d, { seen: 'Cafe', right: true });
  const cells = log.recent(log.open('default', { writer: 't' }), { kinds: ['prentice-def-figure', 'prentice-con-figure', 'prentice-eva-figure'] }).sort((a, b) => Number(a.addr.split(':').pop()) - Number(b.addr.split(':').pop())).map((e) => e.cell);
  assert.deepEqual(cells, ['DEF·Figure', 'CON·Figure', 'EVA·Figure']);
  assert.throws(() => r.record('CON', {}, 'Nowhere'), /no such cell/);
});
