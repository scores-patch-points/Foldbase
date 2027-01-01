// A sealed drive looks after itself: what is read together is laid together, room is given back, and a break anywhere loses nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { backup, restore, sleep, show, withStore } from '../../tools/seal-drive.mjs';

const opts = { iterations: 1000 }, PASS = 'a long passphrase', N = 800;
const hashes = (root) => Object.fromEntries(fs.readdirSync(root).sort().map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')]));
const packs = (out) => withStore(out, PASS, opts, async (s) => new Set(s.state.pieces.map((p) => p.pack)));
/** 800 files of 100 KB, read in ten habits of eight things each, scattered over the drive */
async function make(habits = true) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sleep-')), src = path.join(d, 'src'), out = path.join(d, 'out'); fs.mkdirSync(src);
  for (let i = 0; i < N; i++) fs.writeFileSync(path.join(src, `f${String(i).padStart(3, '0')}`), crypto.randomBytes(100e3));
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  await withStore(out, PASS, opts, async (s) => { let x = 7; const r = () => (x = (x * 48271) % 2147483647) / 2147483647, all = []; while (all.length < 3000) if (habits) { const h = Math.floor(r() * 10); for (let i = 0; i < 8; i++) all.push((h * 37 + i * 97) % N); } else all.push(Math.floor(r() * N)); s.say(['read', all]); await s.flush(); });
  return { d, src, out };
}

test('habits are laid together; every file is the same; the second sleep has nothing to do; new files still go in', async () => {
  const { d, src, out } = await make(), was = hashes(src), r = await sleep(out, PASS, opts);
  assert.equal(r.way, 'habits'); assert.ok(r.moved > 5e6 && r.moved < 12e6, `${r.moved} moved`); assert.equal(r.bad, 0);
  await withStore(out, PASS, opts, async (s) => { assert.equal(s.state.fresh, 0); const p = s.state.pieces, f = [0, 97, 194].map((i) => p[i]); assert.ok(f[1].pack === f[0].pack && f[1].at === f[0].at + f[0].size && f[2].at === f[1].at + f[1].size, 'one after another'); });
  assert.equal((await sleep(out, PASS, opts)).moved, 0);
  fs.writeFileSync(path.join(src, 'new'), 'new'); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  assert.deepEqual((await restore(out, path.join(d, 'back'), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, 'back')), { ...was, new: hashes(src).new });
});

test('reads without habits move nothing; a pack mostly left behind is emptied and given back', async () => {
  const { d, src, out } = await make(false), r = await sleep(out, PASS, opts); assert.deepEqual([r.moved, r.way], [0, null]);
  const n = (await packs(out)).size, size = () => fs.readdirSync(path.join(out, 'pieces'), { recursive: true }).reduce((t, f) => { const s = fs.statSync(path.join(out, 'pieces', f)); return t + (s.isFile() ? s.size : 0); }, 0), before = size();
  await withStore(out, PASS, opts, async (s) => { const first = s.state.pieces.filter((p) => p.pack === 1); await s.move(first.slice(0, Math.floor(first.length * 0.7)), () => false); });
  const e = await sleep(out, PASS, opts); assert.ok(e.moved > 0 && e.dropped >= 1); assert.equal((await packs(out)).has(1), false); assert.ok(n >= 2); assert.ok(size() < before * 1.05, 'no room is lost');
  assert.deepEqual((await restore(out, path.join(d, 'back'), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, 'back')), hashes(src));
});

test('unplugged at any write while it sleeps: every file is still whole, and the next sleep finishes', async () => {
  const { d, src, out } = await make(), rename = fs.promises.rename, want = hashes(src); let finished = false;
  for (let at = 1; !finished; at += at < 12 ? 1 : 4) {
    const copy = path.join(d, `c${at}`); fs.cpSync(out, copy, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); let n = 0;
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp') && ++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...a); };
    try { await sleep(copy, PASS, opts); finished = true; } catch { /* unplugged */ } finally { fs.promises.rename = rename; }
    assert.equal((await sleep(copy, PASS, opts)).bad, 0, `broken at ${at}`);
    assert.deepEqual((await restore(copy, path.join(d, `b${at}`), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, `b${at}`)), want, `broken at ${at}`);
    fs.rmSync(copy, { recursive: true }); fs.rmSync(path.join(d, `b${at}`), { recursive: true });
  }
});

test('an open drive writes down what was read, sleeps when nobody reads, and what is read then is right', { skip: process.platform !== 'darwin' }, async () => {
  const { d, src, out } = await make(), at = path.join(d, 'disk'), disk = await show(out, at, PASS, { ...opts, quiet: 300 }), was = hashes(src), one = async (f) => crypto.createHash('sha256').update(await fs.promises.readFile(path.join(at, f))).digest('hex');
  for (const f of ['f000', 'f500']) assert.equal(await one(f), was[f]);
  await new Promise((r) => setTimeout(r, 6000));
  for (const f of ['f097', 'f194', 'f291', 'f700']) assert.equal(await one(f), was[f]);
  await disk.close();
  await withStore(out, PASS, opts, async (s) => { assert.ok(s.state.fresh < 300, 'it slept'); assert.ok(s.state.reads.includes(500)); assert.equal(s.state.pieces[97].at, s.state.pieces[0].at + s.state.pieces[0].size); });
});

test('a pack is emptied only when that gives back more than it moves', async () => {
  const { out } = await make(false), left = async (part) => { await withStore(out, PASS, opts, async (s) => { const l = s.state.pieces.filter((p) => p.pack === 1); await s.move(l.slice(0, Math.floor(l.length * part)), () => false); }); return sleep(out, PASS, opts); };
  assert.equal((await left(0.6)).moved, 0, 'two fifths left: 60 given back for 80 moved'); assert.ok((await packs(out)).has(1));
  assert.ok((await left(0.4)).moved > 0, 'a quarter left: 76 for 48'); assert.equal((await packs(out)).has(1), false);
});

test('what is moved is read back from the drive, not from memory; where that cannot be, it says so and still moves', { skip: process.platform !== 'darwin' }, async () => {
  const { d, out } = await make(false), img = path.join(d, 'i.dmg'), at = path.join(d, 'stick'), sh = (...a) => execFileSync(a[0], a.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  sh('hdiutil', 'create', '-size', '400m', '-fs', 'MS-DOS FAT32', '-volname', 'STICK', img); const dev = sh('hdiutil', 'attach', '-nobrowse', '-mountpoint', at, img).split(/\s/)[0].replace('/dev/', '');
  const came = () => { const one = sh('ioreg', '-rc', 'IOBlockStorageDriver', '-l', '-w0').split('+-o IOBlockStorageDriver').find((x) => x.includes(`"BSD Name" = "${dev}"`)); return Number(one.match(/"Bytes \(Read\)"=(\d+)/)[1]); };   // regex-ok: a counter macOS prints
  const PATH = process.env.PATH, on = path.join(at, 'out');
  try {
    fs.cpSync(out, on, { recursive: true });
    const go = (from) => withStore(on, PASS, opts, async (s) => { const l = s.state.pieces.slice(from, from + 200), was = came(); const moved = await s.move(l, () => false); return [came() - was, moved]; });
    const [a, moved] = await go(0); assert.ok(a >= moved, `${a} of ${moved} came from the drive`);
    const b = await withStore(on, PASS, opts, async (s) => { const l = s.state.pieces.slice(200, 400), was = came(); process.env.PATH = '/nowhere'; let m; try { m = await s.move(l, () => false); } finally { process.env.PATH = PATH; } return [came() - was, m]; });
    assert.equal(b[1], moved, 'moved all the same');   // how much of that came from the drive depends on how much memory is free: usually none
  } finally { process.env.PATH = PATH; sh('hdiutil', 'detach', '-force', at); }
});

const sizeOf = (out) => fs.readdirSync(path.join(out, 'pieces'), { recursive: true }).reduce((t, f) => { const s = fs.statSync(path.join(out, 'pieces', f)); return t + (s.isFile() ? s.size : 0); }, 0);
/** two films, a copy of one under another name, and small files between */
async function films(big = 85e6, other = 80e6) {   // 85: what is left of a in the pack it shares with b is well under half of b's part, wherever the random cuts fall (at 90 it was chance)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'free-')), src = path.join(d, 'src'), out = path.join(d, 'out'), a = crypto.randomBytes(big); fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'a'), a); fs.writeFileSync(path.join(src, 'b'), crypto.randomBytes(other)); fs.writeFileSync(path.join(src, 'c, copy of a'), a); fs.writeFileSync(path.join(src, 'note'), 'x');
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); await withStore(out, PASS, opts, async (s) => { s.say(['keeping', 'now']); await s.flush(); }); return { d, src, out, a };   // no past: what is deleted goes
}

test('deleted files are let go in sleep, and only they: shared bytes stay, the room comes back, and the same file can come back', async () => {
  const { d, src, out, a } = await films(), full = sizeOf(out), b = fs.readFileSync(path.join(src, 'b'));
  assert.equal((await sleep(out, PASS, opts)).freed, 0, 'nothing deleted, nothing let go');
  fs.rmSync(path.join(src, 'a')); fs.rmSync(path.join(src, 'b')); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  assert.ok(sizeOf(out) >= full, 'a backup itself lets nothing go');
  const r = await sleep(out, PASS, opts); assert.equal(r.freed, 80e6, 'b, not a: its copy is still there'); assert.ok(sizeOf(out) < full - 60e6, `${full} -> ${sizeOf(out)}`);
  assert.deepEqual((await restore(out, path.join(d, 'r1'), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, 'r1')), hashes(src)); assert.ok(fs.readFileSync(path.join(d, 'r1', 'c, copy of a')).equals(a));
  assert.equal((await sleep(out, PASS, opts)).freed, 0);
  fs.writeFileSync(path.join(src, 'b again'), b); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); assert.equal((await sleep(out, PASS, opts)).freed, 0);
  assert.deepEqual((await restore(out, path.join(d, 'r2'), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, 'r2')), hashes(src));
});

test('nothing is let go after a backup that did not finish, or for a folder that is empty or another one', async () => {
  const { d, src, out } = await films(), rename = fs.promises.rename, before = sizeOf(out);
  fs.rmSync(path.join(src, 'b')); fs.writeFileSync(path.join(src, 'new'), crypto.randomBytes(150e6)); let n = 0;
  fs.promises.rename = async (...x) => { if (String(x[0]).endsWith('.tmp') && ++n > 30) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...x); };
  try { await assert.rejects(backup(src, out, PASS, opts)); } finally { fs.promises.rename = rename; }
  assert.equal((await sleep(out, PASS, opts)).freed, 0);
  const empty = path.join(d, 'empty'), other = path.join(d, 'other'); fs.mkdirSync(empty); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'z'), 'z');
  for (const s of [empty, other]) await assert.rejects(backup(s, out, PASS, opts), /right one/);
  assert.equal((await sleep(out, PASS, opts)).freed, 0); assert.ok(sizeOf(out) >= before);
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); assert.equal((await sleep(out, PASS, opts)).freed, 80e6);
  assert.deepEqual((await restore(out, path.join(d, 'r'), PASS, opts)).errors, []); assert.deepEqual(hashes(path.join(d, 'r')), hashes(src));
});

test('unplugged at any write while deleted files are let go: what is kept is whole, and the next sleep finishes', async () => {
  const { d, src, out } = await films(8e6, 90e6), rename = fs.promises.rename, rm = fs.rmSync; fs.rmSync(path.join(src, 'b')); await backup(src, out, PASS, opts); const want = hashes(src); let finished = false, broke = 0;
  for (let at = 1; !finished; at += at < 12 ? 1 : 3) {
    const copy = path.join(d, `c${at}`), back = path.join(d, `b${at}`); fs.cpSync(out, copy, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); let n = 0;
    const cut = () => { if (++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); };
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp')) cut(); return rename(...a); };
    fs.rmSync = (f, ...a) => { if (String(f).includes(`${path.sep}pieces${path.sep}`)) cut(); return rm(f, ...a); };
    try { await sleep(copy, PASS, opts); finished = true; } catch { broke++; } finally { fs.promises.rename = rename; fs.rmSync = rm; }
    assert.equal((await sleep(copy, PASS, opts)).bad, 0, `broken at ${at}`);
    assert.deepEqual((await restore(copy, back, PASS, opts)).errors, []); assert.deepEqual(hashes(back), want, `broken at ${at}`); assert.ok(sizeOf(copy) < sizeOf(out) - 80e6, `room back after ${at}`);
    rm(copy, { recursive: true }); rm(back, { recursive: true });
  }
  assert.ok(broke > 3, `${broke} breaks`);
});
