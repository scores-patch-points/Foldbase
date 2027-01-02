// A drive that is changed while it is open: through macOS itself where it can be mounted, beside a plain folder that gets the same changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { backup, restore, show, withStore, sleep } from '../../tools/seal-drive.mjs';
import { makeLive } from '../hyphae/live.mjs';

const run = promisify(execFile), F = fs.promises, opts = { iterations: 1000 }, PASS = 'a long passphrase', can = process.platform === 'darwin' || (process.platform === 'linux' && process.getuid() === 0);
const same = async (a, b) => assert.equal((await run('diff', ['-r', a, b]).catch((e) => e)).stdout, '');
async function make(files = { a: 'one', film: crypto.randomBytes(9e6) }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-')), src = path.join(d, 'src'), out = path.join(d, process.env.DRIVE_FORM || 'out'), at = path.join(d, 'disk'), twin = path.join(d, 'twin'); fs.mkdirSync(src);
  for (const [p, b] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, p)), { recursive: true }); fs.writeFileSync(path.join(src, p), b); }
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); fs.cpSync(src, twin, { recursive: true });
  return { d, src, out, at, twin };
}

test('everything a program does to files, on the disk and on a plain folder: the same after each, after closing, and in a restore', { skip: !can }, async () => {
  const { d, src, out, at, twin } = await make({ a: 'one', 'dir/film': crypto.randomBytes(9e6), 'dir/sub/x': 'x', ro: 'r' }), kept = () => withStore(out, PASS, opts, async (s) => s.state.sizes().kept);
  let disk = await show(out, at, PASS, opts);
  const both = async (go) => { for (const r of [at, twin]) await go((p) => path.join(r, p)); await same(at, twin); };
  const big = crypto.randomBytes(70e6), mid = crypto.randomBytes(3000), more = crypto.randomBytes(5e6);
  try {
    await both((p) => F.writeFile(p('new'), 'hello')); await both((p) => F.appendFile(p('new'), ' again'));
    await both((p) => F.writeFile(p('big'), big));
    await both(async (p) => { const h = await F.open(p('dir/film'), 'r+'); await h.write(mid, 0, 3000, 4000001); await h.sync(); await h.write(mid, 0, 100, 0); await h.close(); });
    await both((p) => F.appendFile(p('dir/film'), more)); await both((p) => F.truncate(p('dir/film'), 6000001)); await both((p) => F.truncate(p('dir/film'), 6500000));
    await both(async (p) => { const h = await F.open(p('holes'), 'w'); await h.write(mid, 0, 3000, 300000); await h.close(); });
    await both(async (p) => { await F.writeFile(p('a.tmp'), 'two'); await F.rename(p('a.tmp'), p('a')); });
    await both(async (p) => { await F.mkdir(p('made/in'), { recursive: true }); await F.writeFile(p('made/in/f'), 'f'); await F.rename(p('made'), p('dir/moved')); await F.symlink('f', p('dir/moved/in/l')); });
    await both((p) => F.rename(p('dir'), p('Dir two – é'))); await both((p) => F.rm(p('Dir two – é/sub'), { recursive: true }));
    await both(async (p) => { for (let i = 0; i < 300; i++) await F.mkdir(p(`m/${i}`), { recursive: true }); await F.rm(p('m'), { recursive: true }); });
    await both((p) => F.chmod(p('ro'), 0o444)); await both((p) => F.utimes(p('ro'), 1e9, 1e9)); assert.equal((await F.stat(path.join(at, 'ro'))).mtimeMs, 1e12); assert.equal((await F.stat(path.join(at, 'ro'))).mode & 0o777, 0o444);
    await assert.rejects(F.rmdir(path.join(at, 'Dir two – é')), /ENOTEMPTY/); await assert.rejects(F.writeFile(path.join(at, 'a'), 'x', { flag: 'wx' }), /EEXIST/); await assert.rejects(F.link(path.join(at, 'a'), path.join(at, 'b')));
  } finally { await disk.close(); }
  disk = await show(out, at, PASS, opts); try { assert.equal(disk.finished, true, 'a change by hand does not make the drive incomplete'); await same(at, twin); } finally { await disk.close(); }
  assert.deepEqual((await restore(out, path.join(d, 'back'), PASS, opts)).errors, []); await same(path.join(d, 'back'), twin);
  const was = await kept(); disk = await show(out, at, PASS, opts); try { const h = await F.open(path.join(at, 'big'), 'r+'); await h.write(mid, 0, 3000, 35e6); await h.close(); } finally { await disk.close(); }
  const grew = await kept() - was; assert.ok(grew > 0 && grew < 12e6, `3 KB changed in 70 MB keeps ${grew} more`);
  const r = await backup(src, out, PASS, opts); assert.deepEqual(r.errors, []); assert.ok(r.left > 0); const h = await F.open(path.join(twin, 'big'), 'r+'); await h.write(mid, 0, 3000, 35e6); await h.close();
  await restore(out, path.join(d, 'back2'), PASS, opts); await same(path.join(d, 'back2'), twin);   // the folder it once came from takes nothing back
});

test('the past: every version is there by its time, and goes only when the owner says so', async () => {
  const { d, src, out } = await make({ a: 'one', b: 'b' }), t = [];
  const by = (when, live, ...es) => withStore(out, PASS, opts, async (s) => { s.say(['at', new Date(when).toISOString(), live]); for (const [p, text] of es) s.say(text === null ? ['gone', p] : ['made', p, { size: text.length, hash: '', recipe: [await s.keep(Buffer.from(text))], note: { t: 'f', mtime: when, mode: 0o644 } }]); await s.flush(); });
  const now = Date.now(), H = 3600e3; for (let i = 0; i < 6; i++) { t.push(now + 1e6 + i * 60e3); await by(t[i], true, ['a', `v${i}`]); } await by(now + 2e6, true, ['b', null]);
  const at = async (when) => { const to = path.join(d, `t${Math.random()}`), r = await restore(out, to, PASS, { ...opts, asOf: when }); return [fs.readdirSync(to).map((f) => fs.readFileSync(path.join(to, f), 'utf8')).join(), r.errors.length]; };
  assert.deepEqual(await at(t[2]), ['v2,b', 0]); assert.deepEqual(await at(t[3] + 5), ['v3,b', 0]); assert.deepEqual(await at(now + 3e6), ['v5', 0]);
  assert.equal((await sleep(out, PASS, opts)).freed, 0, 'all of it is kept'); assert.deepEqual(await at(t[0]), ['v0,b', 0]);
  await withStore(out, PASS, opts, async (s) => { const n = now + 3 * 24 * H, w = s.state.wanted('thin', n); assert.ok(w.size < s.state.wanted('all', n).size && w.size > s.state.used().size); s.say(['keeping', 'now']); await s.flush(); });
  assert.ok((await sleep(out, PASS, opts)).freed > 0); await assert.rejects(at(t[2]), /was let go/); assert.deepEqual(await at(now + 3e6), ['v5', 0]);
});

test('the program is killed while files are written: what was saved is there, what was there is whole', { skip: !can }, async () => {
  const { d, out, at } = await make(), tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'seal-drive.mjs'), code = `import { show } from ${JSON.stringify(tool)}; await show(${JSON.stringify(out)}, ${JSON.stringify(at)}, ${JSON.stringify(PASS)}, { iterations: 1000 }); console.log('open'); setInterval(() => {}, 1000);`;
  const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((ok) => p.stdout.once('data', ok));
  const saved = crypto.randomBytes(3e6); await F.writeFile(path.join(at, 'saved'), saved); const h = await F.open(path.join(at, 'film'), 'r+'); await h.write(Buffer.alloc(100, 1), 0, 100, 5e6); await h.sync();
  const half = await F.open(path.join(at, 'half'), 'w'); half.write(crypto.randomBytes(40e6)).catch(() => {}); await new Promise((r) => setTimeout(r, 150)); p.kill('SIGKILL'); await new Promise((ok) => p.once('exit', ok));
  const disk = await show(out, path.join(d, 'disk2'), PASS, opts); try { assert.ok((await F.readFile(path.join(d, 'disk2', 'saved'))).equals(saved)); const f = await F.readFile(path.join(d, 'disk2', 'film')); assert.equal(f.length, 9e6); assert.equal(f[5e6 + 50], 1); assert.equal(await F.readFile(path.join(d, 'disk2', 'a'), 'utf8'), 'one'); } finally { await disk.close(); }
  await run('/sbin/umount', ['-f', at]).catch(() => run('umount', ['-f', at])); h.close().catch(() => {}); half.close().catch(() => {});
});

test('against a plain buffer: thousands of random writes, cuts and saves; a full or failing drive refuses and loses nothing', async () => {
  const { out } = await make({ film: crypto.randomBytes(6e6) });
  await withStore(out, PASS, opts, async (s) => {
    const live = makeLive(s, { most: 2e6 }), m = s.state.made.get('film'), up = { up: null }, n = { up, name: 'film', m }; let seed = 11; const r = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
    let twin = Buffer.concat(await (async () => { const l = []; for await (const b of s.bytes(m)) l.push(Buffer.from(b)); return l; })());
    for (let i = 0; i < 1500; i++) {
      const k = r(20);
      if (k < 14) { const at = r(3) ? r(twin.length + 1) : twin.length, b = crypto.randomBytes(1 + r(r(10) ? 9000 : 900000)); if (at + b.length > twin.length) twin = Buffer.concat([twin, Buffer.alloc(at + b.length - twin.length)]); b.copy(twin, at); await live.write(n, at, b); }
      else if (k < 15) { const z = r(9e6); twin = z < twin.length ? Buffer.from(twin.subarray(0, z)) : Buffer.concat([twin, Buffer.alloc(z - twin.length)]); await live.resize(n, z); }
      else if (k < 17) await live.commit(n);
      const a = r(twin.length + 1), b = Math.min(twin.length, a + r(300000)); assert.ok((await live.read(n, a, b) || twin.subarray(a, b)).equals(twin.subarray(a, b)), `step ${i}`);
    }
    await live.commit(n); const l = []; for await (const b of s.bytes(s.state.made.get('film'))) l.push(Buffer.from(b)); assert.ok(Buffer.concat(l).equals(twin)); await live.close();
    const tight = makeLive(s, { room: () => 1e6 }); await assert.rejects(tight.write(n, 0, Buffer.alloc(10)), { code: 'ENOSPC' }); await tight.close();
  });
  await withStore(out, PASS, opts, async (s) => { const m = s.state.made.get('film'), n = { up: { up: null }, name: 'film', m }, said = [], live = makeLive(s, { tell: (l) => said.push(l) }); s.keep = async () => { throw Object.assign(new Error('gone'), { over: true }); }; await live.write(n, 0, Buffer.from('zz')); await assert.rejects(live.commit(n)); await assert.rejects(live.write(n, 0, Buffer.from('y')), { code: 'EIO' }); assert.equal(said.length, 1); await assert.rejects(live.close()); });
  await withStore(out, PASS, opts, async (s) => assert.ok(s.state.made.get('film').size > 0));
});

test('a change near the start that still waits is kept when the file is then made shorter', async () => {
  const film = crypto.randomBytes(6e6), { out } = await make({ film }); await withStore(out, PASS, opts, async (s) => {
    const live = makeLive(s), n = { up: { up: null }, name: 'film', m: s.state.made.get('film') }; let twin = film; const same = async (why) => { const l = []; for await (const b of s.bytes(s.state.made.get('film'))) l.push(Buffer.from(b)); assert.ok(Buffer.concat(l).equals(twin), why); };
    for (const [at, size] of [[300000, 5e6], [10, 4e6], [3999990, 3999995]]) { const b = crypto.randomBytes(5); b.copy(twin, at); await live.write(n, at, b); twin = twin.subarray(0, size); await live.resize(n, size); assert.ok((await live.read(n, 0, size)).equals(twin)); await live.commit(n); await same(`written at ${at}, then cut to ${size}`); }
    film.write('end', 3e6); await live.write(n, 3e6, Buffer.from('end')); twin = film.subarray(0, 3e6 + 3); await live.resize(n, 3e6 + 3); twin = Buffer.concat([twin.subarray(0, 1e6), Buffer.alloc(1e6)]); await live.resize(n, 1e6); await live.resize(n, 2e6); await live.commit(n); await same('shorter twice, then longer'); await live.close();
  });
});
