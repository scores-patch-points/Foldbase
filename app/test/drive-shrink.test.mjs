// Compression: new pieces lie compressed where that pays, old ones are compressed by sleep, and every file stays what it was, even if the drive is pulled out meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { backup, restore, sleep, shrinking, withStore } from '../../tools/seal-drive.mjs';

const opts = { iterations: 1000 }, PASS = 'a long passphrase';
const hashes = (root) => Object.fromEntries(fs.readdirSync(root).sort().map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')]));
const words = (n, seed) => Buffer.from(Array.from({ length: n / 8 }, (_, i) => `line ${(i * 7 + seed) % 977}\n`.padEnd(8)).join(''));
const kept = (out) => withStore(out, PASS, opts, async (s) => ({ kept: s.state.sizes().kept, compressed: s.state.pieces.filter((p) => !p.freed && p.stored).length }));
function make() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrink-')), src = path.join(d, 'src'), out = path.join(d, process.env.DRIVE_FORM || 'out'); fs.mkdirSync(src);
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(src, `t${i}`), words(3e6, i)); fs.writeFileSync(path.join(src, 'film'), crypto.randomBytes(8e6));
  return { d, src, out };
}
const restored = async (d, out, n) => { const back = path.join(d, `back${n}`); assert.deepEqual((await restore(out, back, PASS, opts)).errors, []); const h = hashes(back); fs.rmSync(back, { recursive: true }); return h; };

test('new pieces that shrink lie compressed, those that would not lie as they are, and both come back', async () => {
  const { d, src, out } = make(); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  const k = await kept(out); assert.ok(k.compressed > 0); assert.ok(k.kept > 8e6 && k.kept < 14e6, `${k.kept} kept`);
  assert.deepEqual(await restored(d, out, 0), hashes(src));
  const r = await sleep(out, PASS, opts), then = await kept(out); assert.equal(r.bad, 0); assert.equal(then.kept, k.kept - r.squeezed); assert.ok(then.kept <= k.kept, 'pressed harder while it sleeps, never larger'); assert.deepEqual(await restored(d, out, 1), hashes(src)); assert.equal((await sleep(out, PASS, opts)).squeezed, 0, 'once');
});
test('what an older version compressed with deflate is read as it is, and pressed anew by sleep', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrink-')), src = path.join(d, 'src'), out = path.join(d, process.env.DRIVE_FORM || 'out'), t = crypto.randomBytes(200000).toString('hex'), b = Buffer.from(t), lay = zlib.deflateRawSync(b, { level: 1 }); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a'), 'a'); await backup(src, out, PASS, opts);
  await withStore(out, PASS, opts, async (s) => { shrinking.on = false; try { await s.keep(lay); } finally { shrinking.on = true; } await s.flush(); const p = s.state.pieces.at(-1); s.say(['packed', crypto.createHash('sha256').update(b).digest('base64'), p.pack, p.at, b.length, lay.length]); s.say(['made', 'old', { size: b.length, hash: crypto.createHash('sha256').update(b).digest('base64'), recipe: [s.state.pieces.length - 1], note: { t: 'f', mtime: 1, mode: 0o644 } }]); await s.flush(); assert.equal(s.state.pieces.at(-1).how, 'd'); });
  const read = async (n) => { const back = path.join(d, `b${n}`); assert.deepEqual((await restore(out, back, PASS, opts)).errors, []); return fs.readFileSync(path.join(back, 'old'), 'utf8'); };
  assert.equal(await read(0), t); await sleep(out, PASS, opts); assert.equal(await read(1), t); await withStore(out, PASS, opts, async (s) => assert.notEqual(s.state.pieces.find((p) => p.size === b.length && p.stored)?.how, undefined)); assert.equal((await sleep(out, PASS, opts)).squeezed, 0);
});
test('a drive written without it is compressed by sleep, once; the film is left alone', async () => {
  const { d, src, out } = make(); shrinking.on = false; try { await backup(src, out, PASS, opts); } finally { shrinking.on = true; }
  const was = (await kept(out)).kept; assert.ok(was > 25e6);
  const r = await sleep(out, PASS, opts); assert.equal(r.bad, 0); assert.ok(r.squeezed > 10e6, `${r.squeezed}`); const k = await kept(out); assert.ok(k.kept < was - 10e6); assert.ok(k.compressed > 0);
  assert.deepEqual(await restored(d, out, 0), hashes(src)); assert.equal((await sleep(out, PASS, opts)).squeezed, 0);
});
test('unplugged at any write while sleep compresses: every file is whole, and the next sleep finishes', async (t) => {
  const { d, src, out } = make(); shrinking.on = false; try { await backup(src, out, PASS, opts); } finally { shrinking.on = true; }
  const want = hashes(src), rename = fs.promises.rename; let finished = false; shrinking.hard = 5; t.after(() => { shrinking.hard = 11; });   // it is about being broken off, many times over
  for (let at = 1; !finished; at++) {
    const copy = path.join(d, `c${at}`); fs.cpSync(out, copy, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); let n = 0;
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp') && ++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...a); };
    try { await sleep(copy, PASS, opts); finished = true; } catch { /* unplugged */ } finally { fs.promises.rename = rename; }
    assert.equal((await sleep(copy, PASS, opts)).bad, 0, `broken at ${at}`); assert.deepEqual(await restored(d, copy, at), want, `broken at ${at}`); assert.ok((await kept(copy)).compressed > 0);
    fs.rmSync(copy, { recursive: true });
  }
});
