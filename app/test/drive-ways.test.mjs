// A sealed drive on real disk formats, opened the best way there is, and opened by itself. Mac only: the disks are images macOS makes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { atSignIn, nameFor } from '../../tools/devices.mjs';
import { backup, restore, use, watch } from '../../tools/seal-drive.mjs';
import { firstWay } from '../hyphae/ways.mjs';

const run = promisify(execFile), opts = { iterations: 1000 }, PASS = 'a long passphrase', skip = process.platform !== 'darwin', noDisk = skip && !(process.platform === 'linux' && process.getuid() === 0);
const make = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ways-')), src = path.join(d, 'src');
  fs.mkdirSync(path.join(src, 'jobs', 'one'), { recursive: true });
  fs.writeFileSync(path.join(src, 'jobs', 'one', 'film'), crypto.randomBytes(9e6)); fs.writeFileSync(path.join(src, 'jobs', 'note: 1?.txt'), 'a name FAT does not like'); fs.writeFileSync(path.join(src, 'top.txt'), 'top');
  fs.symlinkSync('top.txt', path.join(src, 'link'));
  return { d, src };
};
const refuses = async () => { throw new Error('no disks here'); };

for (const format of ['MS-DOS FAT32', 'ExFAT', 'HFS+', 'Case-sensitive APFS']) test(`${format}: kept on it, restored from it, opened from it, and restored onto it`, { skip }, async () => {
  const { d, src } = make(), img = path.join(d, 'i.dmg'), vol = path.join(d, 'vol'); fs.mkdirSync(vol);
  await run('hdiutil', ['create', '-quiet', '-size', '200m', '-fs', format, '-volname', 'T', img]); await run('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', vol, img]);
  try {
    const out = path.join(vol, 'sealed'), at = path.join(d, 'at');
    assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
    assert.deepEqual((await restore(out, path.join(d, 'back'), PASS, opts)).errors, []);
    assert.equal((await run('diff', ['-r', src, path.join(d, 'back')])).stdout, '');
    const o = await use(out, at, PASS, opts); assert.equal(o.way, 'disk'); assert.equal((await run('diff', ['-r', src, at])).stdout, ''); await o.close();
    const onto = await restore(out, path.join(vol, 'plain'), PASS, opts); assert.equal(onto.restored + onto.errors.length, 6);
    assert.ok(fs.readFileSync(path.join(vol, 'plain', 'jobs', 'one', 'film')).equals(fs.readFileSync(path.join(src, 'jobs', 'one', 'film'))));
  } finally { await run('hdiutil', ['detach', '-quiet', '-force', vol]); }
});

test('no disk: normal files instead, if there is room; a wrong passphrase is not a reason to try another way; one part alone', async () => {
  const { d, src } = make(), out = path.join(d, 'out'), at = path.join(d, 'at'); await backup(src, out, PASS, opts);
  await assert.rejects(use(out, at, PASS, { ...opts, mounting: refuses, keepFree: 1e18 }), /no disks here.*GB free/);
  await assert.rejects(use(out, at, 'another passphrase', { ...opts, mounting: refuses }), (e) => e.final === true);
  const o = await use(out, at, PASS, { ...opts, mounting: refuses, keepFree: 0 });
  assert.deepEqual([o.way, o.tried[0].why, o.errors], ['files', 'no disks here', []]); assert.equal((await run('diff', ['-r', src, at])).stdout, '');
  assert.equal((await restore(out, path.join(d, 'part'), PASS, { ...opts, only: 'jobs/one' })).restored, 2); assert.deepEqual(fs.readdirSync(path.join(d, 'part')), ['jobs']);
});

test('plugged in, it opens by itself; pulled out, it goes; back again, it opens again; other disks are left alone', { skip: noDisk }, async () => {
  const { d, src } = make(), vols = path.join(d, 'Volumes'), stick = path.join(vols, 'STICK'), away = path.join(d, 'away'), said = [];
  fs.mkdirSync(path.join(vols, 'Other', 'photos'), { recursive: true }); await backup(src, path.join(stick, 'sealed'), PASS, opts); fs.renameSync(stick, away);
  const w = watch({ disks: () => fs.readdirSync(vols).map((v) => path.join(vols, v)), home: path.join(d, 'home'), passphrase: async () => PASS, log: (l) => said.push(l), using: (a, b, c) => use(a, b, c, opts) }), at = () => path.join(d, 'home', fs.readdirSync(path.join(d, 'home'))[0]);
  await w.look(); assert.deepEqual(said, []);
  for (let i = 0; i < 2; i++) {
    fs.renameSync(away, stick); await w.look(); assert.equal(await fs.promises.readFile(path.join(at(), 'top.txt'), 'utf8'), 'top', said.join('\n'));
    fs.renameSync(stick, away); await w.look(); assert.deepEqual(await fs.promises.readdir(at()), [], said.join('\n'));
  }
  await w.stop();
  if (skip) return;
  const p = path.join(d, 'a.plist'); fs.writeFileSync(p, atSignIn('/a & b/node', '/x <y>/seal-drive.mjs').text); await run('plutil', ['-lint', p]);
});

test('firstWay keeps why each way failed', async () => {
  assert.deepEqual(await firstWay([{ name: 'a', go: async () => { throw new Error('no'); } }, { name: 'b', go: async () => 7 }]), { way: 'b', value: 7, tried: [{ way: 'a', why: 'no' }] });
  await assert.rejects(firstWay([{ name: 'a', go: async () => { throw new Error('no'); } }]), /a: no/);
});

test('names Windows refuses get a readable twin; elsewhere nothing changes', () => {
  assert.deepEqual(['a:b?', 'x\\..\\y', 'con.txt', 'end.', 'console', 'ok é.mp4'].map((n) => nameFor(n, 'win32')), ['a\uff1ab\uff1f', 'x\uff3c..\uff3cy', 'con.txt_', 'end._', 'console', 'ok é.mp4']);
  assert.equal(nameFor('a:b?', 'linux'), 'a:b?');
});

test('without a disk, a drive opens as normal files; plugged in again, those are left as they are', async () => {
  const { d, src } = make(), stick = path.join(d, 'STICK'), said = []; let there = [stick]; await backup(src, path.join(stick, 'sealed'), PASS, opts);
  const w = watch({ disks: () => there, home: path.join(d, 'home'), passphrase: async () => PASS, log: (l) => said.push(l), using: (a, b, c) => use(a, b, c, { ...opts, keepFree: 0, mounting: refuses }) });
  await w.look(); there = []; await w.look(); there = [stick]; await w.look(); await w.stop();
  assert.match(said.join('\n'), /as normal files[^]*is gone[^]*already holds files from before/);
});

test('where this person may not make a disk, the same call gives normal files by itself', { skip: !noDisk }, async () => {
  const { d, src } = make(), out = path.join(d, 'out'), at = path.join(d, 'at'); await backup(src, out, PASS, opts);
  const o = await use(out, at, PASS, { ...opts, keepFree: 0 }); assert.equal(o.way, 'files'); assert.equal((await run('diff', ['-r', src, at])).stdout, '');
});

test('after a crash: what it left is cleared and the drive opens again by itself; a drive still open is not touched', { skip: noDisk }, async () => {
  const { d, src } = make(), stick = path.join(d, 'stick'), home = path.join(d, 'home'), said = []; await backup(src, path.join(stick, 'sealed'), PASS, opts); await backup(src, path.join(d, 'two'), PASS, opts);
  const mod = new URL('../../tools/seal-drive.mjs', import.meta.url).href, start = () => spawn(process.execPath, ['--input-type=module', '-e', `const { watch, use } = await import(${JSON.stringify(mod)}); const w = watch({ disks: () => [${JSON.stringify(stick)}], home: ${JSON.stringify(home)}, passphrase: async () => ${JSON.stringify(PASS)}, log: console.log, using: (a, b, c) => use(a, b, c, { iterations: 1000 }) }); await w.look(); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const alive = await use(path.join(d, 'two'), path.join(home, 'still open'), PASS, opts); assert.equal(alive.way, 'disk');
  try {
    const p = start(); await new Promise((ok, no) => { p.stdout.on('data', (b) => (String(b).includes('is open at') ? ok() : 0)); p.on('exit', () => no(new Error('it stopped'))); }); p.removeAllListeners('exit');
    const ended = new Promise((r) => p.on('exit', r)); p.kill('SIGKILL'); await ended;
    const w = watch({ disks: () => [stick], home, passphrase: async () => PASS, log: (l) => said.push(l), using: (a, b, c) => use(a, b, c, opts) }); await w.look();
    try {
      assert.ok(said[0].includes('left by a crash') && said[1].includes('is open at') && !said[1].includes('normal files'), said.join('\n')); assert.equal(said.length, 2);
      assert.equal((await run('diff', ['-r', src, path.join(home, fs.readdirSync(home).find((f) => f.startsWith('sealed')))])).stdout, '');
      assert.equal(await fs.promises.readFile(path.join(home, 'still open', 'top.txt'), 'utf8'), 'top');
    } finally { await w.stop(); }
  } finally { await alive.close(); }
});

test('a program that now has the number of the one that crashed does not hold the drive; the one that has it does', { skip: process.platform === 'win32' }, async () => {
  const { d, src } = make(), out = path.join(d, 'out'), f = path.join(out, 'in-use.json'), me = { pid: process.ppid, host: os.hostname() }; await backup(src, out, PASS, opts);
  const began = (await run('ps', ['-o', 'lstart=', '-p', String(process.ppid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } })).stdout.trim();
  for (const held of [{ ...me, began }, me]) { fs.writeFileSync(f, JSON.stringify(held)); await assert.rejects(backup(src, out, PASS, opts), /already in use/); }
  fs.writeFileSync(f, JSON.stringify({ ...me, began: 'Thu Jan  1 00:00:00 1970' })); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); assert.equal(fs.existsSync(f), false);
});
