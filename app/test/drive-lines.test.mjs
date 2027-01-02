// Lines of time on disks macOS has mounted: a line of a line, each written to as a plain folder, brought together, let go, and all there after the drive is opened again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { backup, show, restore } from '../../tools/seal-drive.mjs';

const F = fs.promises, opts = { iterations: 1000 }, PASS = 'a long passphrase', can = process.platform === 'darwin' || (process.platform === 'linux' && process.getuid() === 0), pause = (n) => new Promise((r) => setTimeout(r, n));
test('split, written to, split again, brought together, let go; and all of it after reopening', { skip: !can }, async () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-'))), src = path.join(d, 'src'), out = path.join(d, process.env.DRIVE_FORM || 'out'), at = path.join(d, 'disk'), read = (r, f) => F.readFile(path.join(r, f), 'utf8'), film = crypto.randomBytes(3e6);
  fs.mkdirSync(path.join(src, 'cut'), { recursive: true }); fs.writeFileSync(path.join(src, 'cut/film'), film); fs.writeFileSync(path.join(src, 'cut/notes.txt'), 'one'); fs.writeFileSync(path.join(src, 'other'), 'o'); await backup(src, out, PASS, opts);
  let disk = await show(out, at, PASS, { ...opts, flux: true }), A, B;
  const call = async (w, b) => { const r = await fetch(`${disk.flux.url}api/${w}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, ...await r.json() }; }, get = async (w, q) => (await fetch(`${disk.flux.url}api/${w}?${new URLSearchParams(q)}`)).json();
  try {
    await pause(20); const t0 = Date.now(); await pause(20); await F.writeFile(path.join(at, 'cut/notes.txt'), 'main'); await pause(1500); await disk.live.settled(); const kept = disk.store.state.sizes().kept;
    A = (await call('split', { from: '', when: t0, name: 'director’s cut' })).id; assert.ok(A); assert.equal(disk.store.state.sizes().kept, kept, 'a split takes no room'); assert.equal((await call('split', { from: '', when: null, name: 'Director’s cut' })).status, 409); assert.equal((await call('split', { from: '', when: null, name: '../up' })).status, 409);
    const a = (await call('disk', { line: A, when: null })).folder; assert.equal(path.dirname(a), d); assert.equal(await read(a, 'cut/notes.txt'), 'one', 'as it was then');
    await F.writeFile(path.join(a, 'cut/notes.txt'), 'mine'); await F.writeFile(path.join(a, 'new'), 'n'); const h = await F.open(path.join(a, 'cut/film'), 'r+'); await h.write(Buffer.from('CHANGED'), 0, 7, 1e6); await h.close(); await pause(1500);
    B = (await call('split', { from: A, when: null, dir: 'cut', name: 'shorter' })).id; const b = (await call('disk', { line: B, when: null })).folder; assert.deepEqual(await F.readdir(b), ['cut']); await F.writeFile(path.join(b, 'cut/notes.txt'), 'short'); await F.rm(path.join(b, 'cut/film')); await pause(1500);
    assert.deepEqual([await read(at, 'cut/notes.txt'), await read(a, 'cut/notes.txt'), await read(b, 'cut/notes.txt')], ['main', 'mine', 'short']); assert.ok((await F.readFile(path.join(at, 'cut/film'))).equals(film), 'the first line is as it was'); assert.equal((await F.readFile(path.join(a, 'cut/film'))).subarray(1e6, 1e6 + 7).toString(), 'CHANGED');
    assert.equal((await get('drive', { line: B })).count, 3); assert.deepEqual((await get('versions', { line: B, file: 'cut/notes.txt' })).versions.length, 3); assert.equal(await (await fetch(`${disk.flux.url}file?file=cut/notes.txt&when=${t0}&line=${B}`)).text(), 'one');
    const c = await get('compare', { from: A, into: '' }); assert.deepEqual([c.brings.items.map((x) => x.name), c.clashes.map((x) => x.name)], [['cut/film', 'new'], ['cut/notes.txt']]); assert.equal((await call('merge', { from: A, into: '' })).status, 409); assert.equal(await read(at, 'cut/notes.txt'), 'main', 'not chosen: nothing is done');
    assert.equal((await call('merge', { from: A, into: '', chosen: { 'cut/notes.txt': 'both' } })).changed, 3); await pause(1500); assert.deepEqual([await read(at, 'cut/notes.txt'), await read(at, 'cut/notes (director’s cut).txt'), await read(at, 'new'), await read(at, 'other')], ['main', 'mine', 'n', 'o']);
    assert.equal((await get('compare', { from: A, into: '' })).brings.n, 0); assert.equal((await call('merge', { from: B, into: '' })).status, 409, 'not the one it was split from'); await call('merge', { from: B, into: A }); await pause(1500); assert.deepEqual([await F.readdir(path.join(a, 'cut')), await read(a, 'cut/notes.txt'), await read(a, 'other')], [['notes.txt'], 'short', 'o']);
    const hold = await F.open(path.join(b, 'cut/notes.txt'), 'r'); await hold.close(); assert.equal((await call('letgo', { line: B })).closed, true); assert.equal(fs.existsSync(b), false); assert.equal((await call('letgo', { line: '' })).status, 409);
    await call('back', { file: '', when: t0, line: A }); await pause(1500); assert.equal(await read(a, 'cut/notes.txt'), 'one'); assert.equal(await read(at, 'cut/notes.txt'), 'main', 'going back on one line leaves the others');
  } finally { await disk.close(); }
  assert.deepEqual(fs.readdirSync(d).sort(), ['disk', path.basename(out), 'src'].sort());
  fs.writeFileSync(path.join(src, 'other'), 'o2'); assert.deepEqual((await backup(src, out, PASS, opts)).errors, []); await restore(out, path.join(d, 'back'), PASS, opts); assert.deepEqual([await read(path.join(d, 'back'), 'cut/notes.txt'), await read(path.join(d, 'back'), 'other')], ['main', 'o2'], 'a folder taken in goes to the first line');
  disk = await show(out, at, PASS, { ...opts, flux: true }); try { const r = await disk.store.rest({}); assert.equal(r.bad, 0); const a = (await call('disk', { line: A, when: null })).folder; assert.equal(await read(a, 'other'), 'o'); assert.ok((await F.readFile(path.join(a, 'cut/film'))).equals(film)); assert.equal((await call('letgo', { line: B, closed: false })).closed, false); assert.equal(await read((await call('disk', { line: B, when: null })).folder, 'cut/notes.txt'), 'short'); } finally { await disk.close(); }
});
