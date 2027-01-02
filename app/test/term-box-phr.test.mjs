// The box kept in a .phr file (term-box.sh with tools/box-phr.mjs), on a Mac with its real sandbox and a real mount: what is installed is in the one file, comes back after it was put away or its opener was killed, and the box still holds.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('../..', import.meta.url)), SCRIPT = path.join(ROOT, 'app/term-box.sh'), skip = process.platform !== 'darwin' || process.getuid() === 0;
/** what `make` takes out of Foldbase, as the script itself says it */
const KEEPS = fs.readFileSync(SCRIPT, 'utf8').split('\n').find((l) => l.trim().startsWith('make) set')).split('for p in ')[1].split(';')[0].split(' ');
function opener(box) {
  const to = path.join(box, 'opener/Foldbase'); fs.mkdirSync(to, { recursive: true }); fs.copyFileSync(process.execPath, path.join(box, 'opener/node'));
  for (const k of KEEPS) { const star = k.indexOf('*'); if (star < 0) fs.cpSync(path.join(ROOT, k), path.join(to, k), { recursive: true }); else { const dir = k.slice(0, star), end = k.slice(star + 1); fs.mkdirSync(path.join(to, dir), { recursive: true }); for (const f of fs.readdirSync(path.join(ROOT, dir))) if (f.endsWith(end)) fs.copyFileSync(path.join(ROOT, dir, f), path.join(to, dir, f)); } }
}
const make = (t, before = () => {}) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tbp-'))), box = path.join(d, 'FoldbaseBox'); fs.mkdirSync(box); fs.copyFileSync(SCRIPT, path.join(box, 'term-box.sh')); fs.writeFileSync(path.join(d, 'diary'), 'a secret of mine'); before(box); opener(box);
  const run = (...a) => spawnSync('sh', [path.join(box, 'term-box.sh'), ...a], { encoding: 'utf8', timeout: 90000 }), pid = () => Number(fs.readFileSync(path.join(box, 'open.pid'), 'utf8')), on = () => execFileSync('mount', { encoding: 'utf8' }).includes(` on ${box}/inside (nfs`), until = async (f) => { for (let i = 0; i < 150 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
  t.after(async () => { try { process.kill(pid(), 'SIGKILL'); } catch { /* it is gone */ } if (on()) spawnSync('/sbin/umount', ['-f', `${box}/inside`]); fs.rmSync(d, { recursive: true, force: true }); });
  return { d, box, run, pid, on, until };
};
const ok = (r) => { assert.equal(r.status, 0, r.stderr); return r.stdout; };

test('what is put in the box is in its one file, packed and once, and there again after it was put away', { skip }, async (t) => {
  const { box, run, pid, on, until } = make(t, (b) => { fs.mkdirSync(path.join(b, 'inside')); fs.writeFileSync(path.join(b, 'inside/old'), 'from before the file'); });
  assert.equal(ok(run('cat ~/old; i=0; while [ $i -lt 60000 ]; do echo "line $i of a program"; i=$((i+1)); done > ~/one; cp ~/one ~/two; mkdir -p ~/lib/x; ln -s ../one ~/lib/l; printf "#!/bin/sh\\necho it runs\\n" > ~/bin/tool; chmod +x ~/bin/tool; tool')), 'from before the fileit runs\n');
  const first = pid(); process.kill(first, 'SIGTERM'); assert.ok(await until(() => !on()), 'put away'); await until(() => !fs.existsSync(path.join(box, 'open.pid')));
  assert.deepEqual(fs.existsSync(path.join(box, 'inside')) ? fs.readdirSync(path.join(box, 'inside')) : [], [], 'no plain files are left beside it');
  assert.ok(!fs.readFileSync(path.join(box, 'box.phr')).includes('of a program'), 'nor is anything readable in the file');
  assert.equal(ok(run('tool; cmp ~/one ~/two && tail -n 1 ~/lib/l')), 'it runs\nline 59999 of a program\n'); assert.notEqual(pid(), first);
  const size = Number(ok(run('cat ~/one ~/two | wc -c'))); process.kill(pid(), 'SIGTERM'); assert.ok(await until(() => !fs.existsSync(path.join(box, 'open.pid')))); await until(() => { try { process.kill(pid(), 0); return false; } catch { return true; } });
  const { sleep } = await import('../../tools/seal-drive.mjs'); await sleep(path.join(box, 'box.phr'), fs.readFileSync(path.join(box, 'box.key'), 'utf8')); const kept = fs.statSync(path.join(box, 'box.phr')).size; assert.ok(kept < size / 3, `${kept} of ${size}`);   // an open one does this by itself after a quiet minute (drive-soon.test.mjs)
});
test('its opener killed outright: the next command opens it again, with what was written', { skip }, async (t) => {
  const { run, pid } = make(t); ok(run('echo kept > ~/a; sync')); process.kill(pid(), 'SIGKILL'); await new Promise((r) => setTimeout(r, 300)); assert.equal(ok(run('cat ~/a')), 'kept\n');
});
test('while something in it runs it stays, and "remove" says so; then everything goes', { skip }, async (t) => {
  const { d, box, run, on } = make(t); ok(run('(sleep 300 >/dev/null 2>&1 & echo $! > ~/p)')); const r = run('remove'); assert.equal(r.status, 1); assert.match(r.stderr, /still running/); assert.ok(on());
  ok(run('true')); const p = Number(ok(run('cat ~/p'))); process.kill(p); await new Promise((x) => setTimeout(x, 300)); assert.match(ok(run('remove')), /gone/); assert.ok(!on()); assert.ok(!fs.existsSync(box)); assert.equal(fs.readFileSync(path.join(d, 'diary'), 'utf8'), 'a secret of mine');
});
test('from the box its own file, key and opener are out of reach, as is everything else', { skip }, (t) => {
  const { d, box, run } = make(t); ok(run('true')); const was = fs.readFileSync(path.join(box, 'box.key'));
  for (const c of [`cat ${d}/diary`, 'cat ~/../box.key', 'head -c 4 ~/../box.phr', 'echo x >> ~/../box.phr', 'echo x > ~/../opener/node', 'rm ~/../box.key', 'kill $(cat ~/../open.pid)', `ls ${os.homedir()}/.ssh`]) { const r = run(c); assert.notEqual(r.status, 0, c); assert.equal(r.stdout, '', c); }
  assert.deepEqual(fs.readFileSync(path.join(box, 'box.key')), was);
});
test('with nothing running in it, it goes away by itself', { skip }, async (t) => {
  const { box, on } = make(t); const { spawn } = await import('node:child_process'); const k = spawn(path.join(box, 'opener/node'), [path.join(box, 'opener/Foldbase/tools/box-phr.mjs'), box, '1500'], { stdio: 'ignore' }); assert.equal(await new Promise((r) => k.on('close', r)), 0); assert.ok(!on()); assert.ok(!fs.existsSync(path.join(box, 'open.pid')));
});
test('two commands at the same moment share one opener', { skip }, async (t) => {
  const { box, pid } = make(t); const { spawn } = await import('node:child_process'); const go = (c) => new Promise((done) => { const k = spawn('sh', [path.join(box, 'term-box.sh'), c]); let out = ''; k.stdout.on('data', (b) => { out += b; }); k.stderr.on('data', (b) => { out += b; }); k.on('close', (code) => done([code, out])); });
  assert.deepEqual(await Promise.all([go('echo one > ~/1; echo 1'), go('echo two > ~/2; echo 2')]), [[0, '1\n'], [0, '2\n']]); assert.ok(pid());
});
