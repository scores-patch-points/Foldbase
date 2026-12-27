// Compression: new pieces lie compressed where that pays, old ones are compressed by sleep, and every file stays what it was, even if the drive is pulled out meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { backup, restore, sleep, shrinking, withStore } from '../../tools/seal-drive.mjs';

const opts = { iterations: 1000 }, PASS = 'a long passphrase';
const hashes = (root) => Object.fromEntries(fs.readdirSync(root).sort().map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')]));
const words = (n, seed) => Buffer.from(Array.from({ length: n / 8 }, (_, i) => `line ${(i * 7 + seed) % 977}\n`.padEnd(8)).join(''));
const kept = (out) => withStore(out, PASS, opts, async (s) => ({ kept: s.state.sizes().kept, compressed: s.state.pieces.filter((p) => !p.freed && p.stored).length }));
function make() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrink-')), src = path.join(d, 'src'), out = path.join(d, 'out'); fs.mkdirSync(src);
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(src, `t${i}`), words(3e6, i)); fs.writeFileSync(path.join(src, 'film'), crypto.randomBytes(8e6));
  return { d, src, out };
}
const restored = async (d, out, n) => { const back = path.join(d, `back${n}`); assert.deepEqual((await restore(out, back, PASS, opts)).errors, []); const h = hashes(back); fs.rmSync(back, { recursive: true }); return h; };

test('new pieces that shrink lie compressed, those that would not lie as they are, and both come back', async () => {
  const { d, src, out } = make(); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  const k = await kept(out); assert.ok(k.compressed > 0); assert.ok(k.kept > 8e6 && k.kept < 14e6, `${k.kept} kept`);
  assert.deepEqual(await restored(d, out, 0), hashes(src)); assert.equal((await sleep(out, PASS, opts)).squeezed, 0);
});
test('a drive written without it is compressed by sleep, once; the film is left alone', async () => {
  const { d, src, out } = make(); shrinking.on = false; try { await backup(src, out, PASS, opts); } finally { shrinking.on = true; }
  const was = (await kept(out)).kept; assert.ok(was > 25e6);
  const r = await sleep(out, PASS, opts); assert.equal(r.bad, 0); assert.ok(r.squeezed > 10e6, `${r.squeezed}`); const k = await kept(out); assert.ok(k.kept < was - 10e6); assert.ok(k.compressed > 0);
  assert.ok(fs.readdirSync(out, { recursive: true }).length); assert.deepEqual(await restored(d, out, 0), hashes(src)); assert.equal((await sleep(out, PASS, opts)).squeezed, 0);
});
test('unplugged at any write while sleep compresses: every file is whole, and the next sleep finishes', async () => {
  const { d, src, out } = make(); shrinking.on = false; try { await backup(src, out, PASS, opts); } finally { shrinking.on = true; }
  const want = hashes(src), rename = fs.promises.rename; let finished = false;
  for (let at = 1; !finished; at++) {
    const copy = path.join(d, `c${at}`); fs.cpSync(out, copy, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); let n = 0;
    fs.promises.rename = async (...a) => { if (String(a[0]).endsWith('.tmp') && ++n >= at) throw Object.assign(new Error('unplugged'), { code: 'EIO' }); return rename(...a); };
    try { await sleep(copy, PASS, opts); finished = true; } catch { /* unplugged */ } finally { fs.promises.rename = rename; }
    assert.equal((await sleep(copy, PASS, opts)).bad, 0, `broken at ${at}`); assert.deepEqual(await restored(d, copy, at), want, `broken at ${at}`); assert.ok((await kept(copy)).compressed > 0);
    fs.rmSync(copy, { recursive: true });
  }
});
