// tools/seal-drive.mjs: repeated bytes kept once, names hidden, restore from the drive alone, wrong passphrase, damage, a break, a second run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { backup, restore, sleep, drivePlace } from '../../tools/seal-drive.mjs';

const opts = { iterations: 1000 }, PASS = 'a long passphrase';
const make = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-')), src = path.join(d, 'src'), film = crypto.randomBytes(12e6);
  fs.mkdirSync(path.join(src, 'secret-folder', 'empty'), { recursive: true });
  fs.mkdirSync(path.join(src, '.Trashes'));
  fs.writeFileSync(path.join(src, 'secret-folder', 'export1'), film);
  fs.writeFileSync(path.join(src, 'secret-folder', 'export1 copy'), film);
  fs.writeFileSync(path.join(src, 'secret-folder', 'export2'), Buffer.concat([Buffer.from('a new title'), film]));   // nearly the same
  fs.writeFileSync(path.join(src, 'none'), '');
  fs.writeFileSync(path.join(src, 'note.txt'), 'very secret words');
  fs.symlinkSync('note.txt', path.join(src, 'link'));
  return { d, src, out: path.join(d, 'out'), back: path.join(d, 'back') };
};
const every = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile());
const listing = (root) => fs.readdirSync(root, { recursive: true }).filter((p) => p.split(path.sep)[0] !== '.Trashes').sort().map((p) => { const f = path.join(root, p), s = fs.lstatSync(f); return [p, s.isSymbolicLink() ? fs.readlinkSync(f) : s.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'folder']; });
const same = (a, b) => assert.deepEqual(listing(b), listing(a));

test('repeated bytes are kept once; a copy of the drive alone restores it; nothing on it can be read', async () => {
  const { d, src, out, back } = make(), r = await backup(src, out, PASS, opts);
  assert.deepEqual(r.errors, []); assert.equal(r.items, 8);
  assert.ok(r.things > 36e6); assert.ok(r.kept < 24e6, `${r.kept} kept`);
  const stored = every(path.join(out, 'pieces')).reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(stored < 25e6, `${stored} on the drive`);
  for (const f of every(out).filter((x) => !x.includes(`${path.sep}tool${path.sep}`))) { const b = fs.readFileSync(f); for (const w of ['secret-folder', 'note.txt', 'very secret words']) assert.equal(b.includes(w) || f.includes(w), false, `${w} in ${f}`); }
  const moved = path.join(d, 'moved'), kept = `${src}-kept`;
  fs.cpSync(out, moved, { recursive: true }); fs.renameSync(src, kept); fs.rmSync(out, { recursive: true });
  const tool = pathToFileURL(path.join(moved, 'tool', 'tools', 'seal-drive.mjs')).href;
  execFileSync(process.execPath, ['-e', `import(${JSON.stringify(tool)}).then(async (m) => { const r = await m.restore(${JSON.stringify(moved)}, ${JSON.stringify(back)}, ${JSON.stringify(PASS)}, { iterations: 1000 }); process.exit(r.errors.length || !r.finished ? 1 : 0); })`], { stdio: 'pipe' });
  same(kept, back);
  assert.ok(fs.statSync(path.join(back, 'secret-folder', 'empty')).isDirectory());
  assert.equal(Math.round(fs.statSync(path.join(back, 'note.txt')).mtimeMs), Math.round(fs.statSync(path.join(kept, 'note.txt')).mtimeMs));
});

test('a wrong passphrase is refused; damage is found, named, and no wrong file is left', async () => {
  const { src, out, back } = make();
  await backup(src, out, PASS, opts);
  await assert.rejects(restore(out, `${back}-x`, 'another passphrase', opts));
  const big = every(path.join(out, 'pieces')).filter((f) => fs.statSync(f).size > 4e6)[1], b = fs.readFileSync(big);
  b[1000] ^= 1; fs.writeFileSync(big, b);
  const r = await restore(out, back, PASS, opts);
  assert.ok(r.errors.length >= 1);
  for (const e of r.errors) assert.equal(fs.existsSync(path.join(back, e.split(': ')[0])), false);
  assert.equal(fs.readFileSync(path.join(back, 'note.txt'), 'utf8'), 'very secret words', 'the rest comes back');
  const gone = `${src}-away`; fs.renameSync(src, gone); assert.ok((await sleep(out, PASS, opts)).bad > 0, 'sleep finds it'); fs.renameSync(gone, src);
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, [], 'and a backup keeps it again from the folder');
  assert.equal((await sleep(out, PASS, opts)).bad, 0); assert.deepEqual((await restore(out, `${back}2`, PASS, opts)).errors, []); same(src, `${back}2`);
});

test('a second run keeps only what changed; a rename costs no bytes; what was taken out is gone', async () => {
  const { src, out, back } = make(), a = await backup(src, out, PASS, opts);
  const again = await backup(src, out, PASS, opts);
  assert.deepEqual([again.kept, again.read], [a.kept, 0]);
  fs.renameSync(path.join(src, 'secret-folder', 'export1'), path.join(src, 'renamed'));
  fs.rmSync(path.join(src, 'none'));
  fs.writeFileSync(path.join(src, 'note.txt'), 'changed');
  const b = await backup(src, out, PASS, opts);
  assert.deepEqual([b.errors, b.kept - a.kept, b.read], [[], 7, 1]);
  assert.deepEqual((await restore(out, back, PASS, opts)).errors, []);
  same(src, back);
});

test('a break at any write: run again, and it is whole, with nothing kept twice', async () => {
  const { d, src } = make(), clean = await backup(src, path.join(d, 'clean'), PASS, opts), rename = fs.promises.rename;
  for (let at = 1, ended = false; !ended; at++) {
    const out = path.join(d, `out${at}`), back = path.join(d, `back${at}`); let n = 0;
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp') && ++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...a); };
    try { await backup(src, out, PASS, opts); ended = true; } catch { /* unplugged */ } finally { fs.promises.rename = rename; }
    const r = await backup(src, out, PASS, opts);
    assert.deepEqual([r.errors, r.kept], [[], clean.kept], `after a break at ${at}`);
    assert.deepEqual((await restore(out, back, PASS, opts)).errors, []);
    same(src, back);
  }
});

test('a break at any write of a later run, then the folder changes again: it is whole', async () => {
  const { d, src } = make(), first = path.join(d, 'first'), rename = fs.promises.rename; await backup(src, first, PASS, opts);
  for (let at = 1, ended = false; !ended; at++) {
    const out = path.join(d, `out${at}`), back = path.join(d, `back${at}`); let n = 0; fs.cpSync(first, out, { recursive: true });
    fs.writeFileSync(path.join(src, 'one'), crypto.randomBytes(300e3));
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp') && ++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...a); };
    try { await backup(src, out, PASS, opts); ended = true; } catch { /* unplugged */ } finally { fs.promises.rename = rename; }
    fs.writeFileSync(path.join(src, 'two'), crypto.randomBytes(300e3));
    assert.deepEqual((await backup(src, out, PASS, opts)).errors, [], `after a break at ${at}`);
    assert.deepEqual((await restore(out, back, PASS, opts)).errors, []); same(src, back);
  }
});

test('a full drive stops the run and says so', async () => {
  const was = fs.promises.open; fs.promises.open = async () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); };
  try { await assert.rejects(drivePlace(os.tmpdir()).put('seal-drive-test', 1, new Uint8Array(1)), (e) => e.say === 'the drive is full' && e.over); } finally { fs.promises.open = was; }
});

test('it reads on while it writes, holds no more than one pack back, and a failed write stops it', async () => {
  const { d } = make(), src = path.join(d, 'much'), open = fs.promises.open; fs.mkdirSync(src);
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(src, `f${i}`), crypto.randomBytes(60e6));
  let writing = 0, together = 0, read = 0, kept = 0, ahead = 0, broken = false;
  fs.promises.open = async (f, how) => {
    const h = await open(f, how);
    if (how === 'r') { const r = h.read.bind(h); h.read = async (...a) => { if (writing) together++; const x = await r(...a); read += x.bytesRead; ahead = Math.max(ahead, read - kept); return x; }; }
    if (how === 'w') { const w = h.writeFile.bind(h); h.writeFile = async (b) => { if (broken) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); writing++; try { await new Promise((r) => setTimeout(r, 10)); await w(b); kept += b.length; } finally { writing--; } }; }
    return h;
  };
  try {
    assert.deepEqual((await backup(src, path.join(d, 'o1'), PASS, opts)).errors, []); assert.ok(together > 20, `${together} reads during a write`); assert.ok(ahead < 150e6, `${ahead} held back`);
    read = 0; broken = true; await assert.rejects(backup(src, path.join(d, 'o2'), PASS, opts), /unplugged/); assert.ok(read < 200e6, 'it does not read on for nothing');
  } finally { fs.promises.open = open; }
});

test('many small files do not hold up the write that is under way', async () => {
  const { d } = make(), src = path.join(d, 'many'), open = fs.promises.open; fs.mkdirSync(src);
  for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(src, `s${i}`), crypto.randomBytes(400e3));
  let began = 0, ended = 0, stat = fs.fstatSync, during = 0, now = 0; fs.fstatSync = (...a) => { if (now) during++; return stat(...a); };
  fs.promises.open = async (f, how) => { const h = await open(f, how); if (how === 'w') { const w = h.writeFile.bind(h); h.writeFile = async (b) => { began++; now++; await new Promise((r) => setTimeout(r, 10)); await w(b); now--; ended++; }; } return h; };
  try { assert.deepEqual((await backup(src, path.join(d, 'o'), PASS, opts)).errors, []); } finally { fs.promises.open = open; fs.fstatSync = stat; }
  assert.equal(began, ended); assert.ok(during > 20, `${during} small files read during a write`);
});

test('a backup in the first format is left alone', async () => {
  const { src, out } = make(); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'seal.json'), '{}');
  await assert.rejects(backup(src, out, PASS, opts), /first format/); assert.deepEqual(fs.readdirSync(out), ['seal.json']);
});

test('beside a backup: what it is and how to open it, for a computer that has nothing; no Node is fetched that is not the right one', { skip: process.platform === 'win32' }, async () => {
  const { d, src, out } = make(); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  for (const f of ['README.html', 'Start Hyphae.command', 'Start Hyphae (Windows).bat', 'tool/tools/drive-start/README.html']) assert.ok(fs.existsSync(path.join(out, f)), f);
  const from = path.join(d, 'nodejs'), home = path.join(d, 'home'), name = `node-v99-${process.platform}-${process.arch}`; fs.mkdirSync(path.join(from, name, 'bin'), { recursive: true }); fs.mkdirSync(home);
  fs.writeFileSync(path.join(from, name, 'bin', 'node'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 }); execFileSync('tar', ['-czf', path.join(from, `${name}.tar.gz`), '-C', from, name]);
  const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(from, `${name}.tar.gz`))).digest('hex'), start = fs.readFileSync(path.join(out, 'Start Hyphae.command'), 'utf8').replace('/opt/homebrew/bin/node /usr/local/bin/node', '');
  fs.writeFileSync(path.join(d, 'start.sh'), start); fs.renameSync(out, path.join(d, 'a drive')); fs.mkdirSync(path.join(d, 'disk')); fs.renameSync(path.join(d, 'a drive'), path.join(d, 'disk', 'a drive')); fs.renameSync(path.join(d, 'start.sh'), path.join(d, 'disk', 'start.sh'));   // at the top of the disk, the backup in a folder below
  const go = (input) => { try { return execFileSync('/bin/sh', [path.join(d, 'disk', 'start.sh'), 'menu'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: home, HYPHAE_NODE_FROM: `file://${from}` } }); } catch (e) { return `${e.stdout}`; } };
  fs.writeFileSync(path.join(from, 'SHASUMS256.txt'), `${'0'.repeat(64)}  ${name}.tar.gz\n`); assert.match(go('y\n\n'), /not used[\s\S]*could not be set up/); assert.equal(fs.existsSync(path.join(home, '.hyphae')), false);
  assert.match(go('n\n\n'), /Install Node/);
  fs.writeFileSync(path.join(from, 'SHASUMS256.txt'), `${sum}  ${name}.tar.gz\n`); assert.match(go('y\nq\n'), /HYPHAE \/ a drive[\s\S]*Open it as a disk/);
  assert.doesNotMatch(go('q\n'), /needs Node/, 'it is kept');
  if (process.platform !== 'darwin') return;   // the Mac's launcher: beside the drive it opens it and ends, and what it opened goes on
  const app = path.join(d, 'disk', 'a drive', 'Foldbase.app'), env = { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, HYPHAE_NO_WINDOW: '1' }, log = path.join(home, '.hyphae', 'window.log'); execFileSync('/usr/bin/plutil', ['-lint', path.join(app, 'Contents', 'Info.plist')]); assert.ok(fs.existsSync(path.join(app, 'Contents', 'Resources', 'Foldbase.icns')));
  execFileSync(path.join(app, 'Contents', 'MacOS', 'Foldbase'), { env }); const door = /open: (.*)/.exec(fs.readFileSync(log, 'utf8'))[1], url = /url=(http:[^"]+)"/.exec(fs.readFileSync(door, 'utf8'))[1]; assert.equal((await (await fetch(`${url}api/drive`)).json()).locked, true);   // regex-ok: our own files
  execFileSync(path.join(app, 'Contents', 'MacOS', 'Foldbase'), { env }); assert.match(fs.readFileSync(log, 'utf8'), /already open/, 'twice is once');
  fs.renameSync(path.join(d, 'disk'), path.join(d, 'pulled out')); let gone = false; for (let i = 0; i < 40 && !gone; i++) { await new Promise((r) => setTimeout(r, 500)); gone = await fetch(url).then(() => false, () => true); } assert.ok(gone, 'it ends when the drive is pulled out');
});
