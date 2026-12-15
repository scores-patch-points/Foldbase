import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIB = process.env.PHAROS_LIB || `${os.homedir()}/Documents/claude code/pharos/lib/pharos.mjs`;
const skip = fs.existsSync(LIB) ? false : `pharos_absent: clone scores-patch-points/pharos (branch next) or set PHAROS_LIB`;

test('each act lands in its own cell, and a check needs what was expected', { skip }, async () => {
  const log = await import('../schoolyard/log.mjs');
  const { createRecorder } = await import('../schoolyard/cube-record.mjs');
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
