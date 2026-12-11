// The disk guard sets its flag below the reserve, clears it above the resume level, leaves it alone in between, and fails closed when it cannot read the disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'matrix', 'disk-guard.py');
const GiB = 2 ** 30, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')), flag = path.join(dir, 'flag');
const st = fs.statfsSync(dir), FREE = st.bavail * st.bsize;      // the real free space here; thresholds are set relative to it, so no disk has to be filled
const run = (reserve, resume, paths = [dir]) => spawnSync('python3', ['-I', GUARD, ...paths.flatMap((p) => ['--path', p]), '--flag', flag, '--reserve-bytes', String(Math.round(reserve)), '--resume-bytes', String(Math.round(resume))], { encoding: 'utf8' });
const reset = () => fs.rmSync(flag, { force: true });

test('below the reserve the flag is set, with a plain line saying so', () => {
  reset(); const r = run(FREE + GiB, FREE + 3 * GiB); assert.equal(r.status, 0, r.stderr); assert.equal(fs.existsSync(flag), true); assert.match(r.stdout, /transit is full: local disk has .* free, below the .* reserve/);
});
test('above the resume level a set flag is cleared', () => {
  fs.writeFileSync(flag, ''); const r = run(FREE - 3 * GiB, FREE - GiB); assert.equal(r.status, 0); assert.equal(fs.existsSync(flag), false); assert.match(r.stdout, /room again/);
});
test('between the two levels nothing changes, in either direction (no flapping)', () => {
  fs.writeFileSync(flag, ''); let r = run(FREE - 2 * GiB, FREE + 2 * GiB); assert.equal(fs.existsSync(flag), true, 'a set flag stays set'); assert.equal(r.stdout, '', 'and it says nothing');
  reset(); r = run(FREE - 2 * GiB, FREE + 2 * GiB); assert.equal(fs.existsSync(flag), false, 'a clear flag stays clear'); assert.equal(r.stdout, '');
});
test('with several folders the lowest free space counts, and an unreadable folder is skipped', () => {
  reset(); const r = run(FREE - GiB, FREE + GiB, [path.join(dir, 'does-not-exist'), dir]); assert.equal(r.status, 0); assert.equal(fs.existsSync(flag), false, 'readable folder has room');
});
test('if no folder can be read at all the guard fails closed: the flag is set', () => {
  reset(); const r = run(GiB, 2 * GiB, [path.join(dir, 'nope')]); assert.equal(fs.existsSync(flag), true); assert.match(r.stdout, /cannot be read/);
});
test('a resume level below the reserve is refused', () => { reset(); const r = run(2 * GiB, GiB); assert.equal(r.status, 2); assert.equal(fs.existsSync(flag), false); });
