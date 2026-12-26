// tools/virtual-drive.mjs: a sealed drive mounted by macOS itself and read as a disk. The server runs in this process, so everything that touches the disk is asynchronous.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { backup, show } from '../../tools/seal-drive.mjs';
import { serve } from '../../tools/virtual-drive.mjs';

const run = promisify(execFile), opts = { iterations: 1000 }, PASS = 'a long passphrase', can = process.platform === 'darwin' || (process.platform === 'linux' && process.getuid() === 0);

test('the mounted disk is the folder: every file, a big directory, links, odd names, reads in the middle; as it was at some time, nothing can be changed', { skip: !can }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-')), src = path.join(d, 'src'), out = path.join(d, 'out'), at = path.join(d, 'disk'), film = crypto.randomBytes(12e6);
  fs.mkdirSync(path.join(src, 'many'), { recursive: true }); fs.mkdirSync(path.join(src, 'empty'));
  fs.writeFileSync(path.join(src, 'film'), film); fs.writeFileSync(path.join(src, 'Caf\u00e9 – final (2).txt'), 'x'); fs.writeFileSync(path.join(src, 'none'), '');
  for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(src, 'many', `a fairly long file name number ${i}`), `file ${i}`);
  fs.symlinkSync('many/a fairly long file name number 7', path.join(src, 'link'));
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  const disk = await show(out, at, PASS, { ...opts, asOf: Date.now() });
  try {
    await assert.rejects(backup(src, out, PASS, opts), /already in use/);
    assert.equal((await run('diff', ['-r', src, at])).stdout, '');
    assert.equal((await fs.promises.readdir(path.join(at, 'many'))).length, 3000);
    assert.equal(await fs.promises.readFile(path.join(at, 'link'), 'utf8'), 'file 7');
    const f = await fs.promises.open(path.join(at, 'film'));
    for (const p of [11999000, 0, 4194300, 7777777, 1048575]) { const b = Buffer.alloc(1000); await f.read(b, 0, 1000, p); assert.ok(b.equals(film.subarray(p, p + 1000)), `at ${p}`); }
    await f.close();
    assert.equal((await fs.promises.stat(path.join(at, 'film'))).size, 12e6);
    await assert.rejects(fs.promises.writeFile(path.join(at, 'new'), 'x'), /EROFS|EACCES|EPERM/);
    await assert.rejects(fs.promises.rm(path.join(at, 'film')), /EROFS|EACCES|EPERM/);
  } finally { await disk.close(); }
  assert.deepEqual(fs.readdirSync(at), []);
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, [], 'and the drive is free again');
});

test('a program that only knows the port gets nothing, and rubbish does not stop the server', async () => {
  const s = await serve([['a', { size: 1, note: { t: 'f', mtime: 0, mode: 0o644 } }]], async () => Buffer.from('x'));
  const u = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32BE(x, 4 * i)); return b; };
  const ask = (body) => new Promise((ok, no) => { const c = net.connect(s.port, '127.0.0.1', () => c.write(Buffer.concat([u((0x80000000 | body.length) >>> 0), body]))); c.once('data', (b) => { ok(b.subarray(28)); c.destroy(); }); c.once('error', no); });
  const call = (prog, proc, args) => ask(Buffer.concat([u(1, 0, 2, prog, 3, proc, 0, 0, 0, 0), args]));
  assert.equal((await call(100005, 1, Buffer.concat([u(1), Buffer.from('/\0\0\0')]))).readUInt32BE(0), 13, 'a guessed name is refused');
  assert.equal((await call(100003, 1, Buffer.concat([u(24), Buffer.alloc(23), Buffer.from([1])]))).readUInt32BE(0), 10001, 'and a guessed handle');
  await new Promise((ok) => { const c = net.connect(s.port, '127.0.0.1', () => c.end(crypto.randomBytes(500))); c.on('error', () => {}); c.once('close', ok); });
  await call(100003, 1, u(4000));
  assert.equal((await call(100003, 0, Buffer.alloc(0))).length, 0);
  await s.close();
});

test('a drive macOS holds back until someone answers says so, then opens', { skip: !can }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-')), src = path.join(d, 'src'), out = path.join(d, 'out'), said = [];
  fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a'), 'x');
  await backup(src, out, PASS, opts);
  const slow = async (at) => { while (!said.length) await new Promise((r) => setTimeout(r, 50)); return fs.promises.readdir(at); };
  const disk = await show(out, path.join(d, 'disk'), PASS, { ...opts, look: slow, tell: (l) => said.push(l) });
  try { assert.match(said[0], /choose Allow/); assert.equal(await fs.promises.readFile(path.join(d, 'disk', 'a'), 'utf8'), 'x'); } finally { await disk.close(); }
  const quick = await show(out, path.join(d, 'disk'), PASS, { ...opts, tell: (l) => said.push(l) }); await quick.close();
  assert.equal(said.length, 1, 'nothing is said when nothing is held');
});
