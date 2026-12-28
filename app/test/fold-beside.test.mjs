// desktop/fold-beside.cjs: what an app carries to fold with is run against the open drive and keeps everything there. A stand-in watcher: nothing of another repo is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { foldBeside } = createRequire(import.meta.url)('../../desktop/fold-beside.cjs');

test('nothing carried, nothing run; carried, it watches a log on the drive with its home there, and stops', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'beside-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); assert.equal(await foldBeside(path.join(d, 'none')), null);
  const app = path.join(d, 'fold'), drive = path.join(d, 'drive'); fs.mkdirSync(path.join(app, 'proteus', 'bin'), { recursive: true }); fs.mkdirSync(path.join(app, 'pharos', 'lib'), { recursive: true }); fs.writeFileSync(path.join(app, 'pharos', 'lib', 'pharos.mjs'), '');
  fs.writeFileSync(path.join(app, 'proteus', 'bin', 'proteus.mjs'), `import fs from 'node:fs'; fs.writeFileSync(process.env.HOME + '/said', JSON.stringify(process.argv.slice(2))); setInterval(() => {}, 1000);`);
  const f = await foldBeside(app); assert.equal(f.env.FOLD_LOG, 'drive:.foldbase/fold-log'); const child = f.start(drive), said = path.join(drive, '.foldbase', 'fold-home', 'said');
  for (let i = 0; i < 100 && !fs.existsSync(said); i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(JSON.parse(fs.readFileSync(said, 'utf8')), ['watch', '--pharos', path.join(drive, '.foldbase', 'fold-log'), '--port', f.env.PROTEUS_DOOR.split(':').at(-1)]); await f.stop(); assert.notEqual(child.exitCode === null && child.signalCode === null, true);
});
