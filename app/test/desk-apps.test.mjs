// Which of a person's devices runs a desktop app, and how it is shut in. Docker itself is not started here.
import test from 'node:test'; import assert from 'node:assert/strict';
import { DESK_APPS, canRun, pick, runArgs, nameOf } from '../desk-apps.mjs';
const app = { ...DESK_APPS[0], digest: 'sha256:' + 'a'.repeat(64) }, mac = { id: 'mac', own: true, online: true, docker: true, freeMb: 4000, ms: 40 }, phone = { id: 'phone', own: true, here: true, online: true }, vm = { id: 'vm', own: true, online: true, docker: true, freeMb: 8000, ms: 9 };
test('it runs here if it can, else on the quickest of one\'s own that can', () => {
  assert.equal(pick([phone, mac, vm], app).id, 'vm'); assert.equal(pick([phone, { ...mac, here: true }, vm], app).id, 'mac');
  assert.deepEqual(pick([phone, { ...mac, online: false }], app), { why: 'asleep', device: 'mac' }); assert.deepEqual(pick([phone, { ...mac, freeMb: 10 }], app), { why: 'full' }); assert.deepEqual(pick([phone], app), { why: 'none' });
});
test('never on somebody else\'s computer, nor on one that did not say it can', () => { assert.ok(!canRun({ ...vm, own: false }, app)); assert.ok(!canRun({ ...vm, docker: 'yes' }, app)); assert.deepEqual(pick([phone, { ...vm, own: false }], app), { why: 'none' }); });
test('no network, no port, no more rights, one folder; and only what is pinned', () => {
  const a = runArgs(app, '/home/x/audacity'), after = (k) => a[a.indexOf(k) + 1]; assert.equal(after('--network'), 'none'); assert.equal(after('--security-opt'), 'no-new-privileges'); assert.equal(after('--pull'), 'never'); assert.ok(!a.some((x) => ['-p', '--publish', '--privileged', '--device'].includes(x)));
  assert.deepEqual(a.filter((x, i) => a[i - 1] === '--volume'), ['/home/x/audacity/settings:/config', '/home/x/audacity/files:/storage']); assert.ok(a.at(-1).endsWith('@' + app.digest));
  assert.throws(() => runArgs(DESK_APPS[0], '/x'), /not pinned/); for (const d of ['x', '', '/x:/etc', '/x,y']) assert.throws(() => runArgs(app, d)); assert.throws(() => nameOf({ id: '../x' }));
});
