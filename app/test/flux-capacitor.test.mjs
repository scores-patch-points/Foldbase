// Flux Capacitor on a drive macOS has mounted: what it shows of the past, what it puts back, and who it does not answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { backup, show, appWindow } from '../../tools/seal-drive.mjs';

const F = fs.promises, opts = { iterations: 1000 }, PASS = 'a long passphrase', can = process.platform === 'darwin' || (process.platform === 'linux' && process.getuid() === 0), pause = (n) => new Promise((r) => setTimeout(r, n));
test('the past is shown, handed over, put back and taken back again; a moment opens as a disk; a way of keeping lasts', { skip: !can }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-')), src = path.join(d, 'src'), out = path.join(d, 'out'), at = path.join(d, 'disk'), p = (f) => path.join(at, f), read = (f) => F.readFile(p(f), 'utf8');
  fs.mkdirSync(path.join(src, 'dir/deep'), { recursive: true }); for (const [f, t] of [['a.txt', 'first'], ['dir/b', 'bee'], ['dir/deep/c', 'sea'], ['x.html', '<script>alert(1)</script>']]) fs.writeFileSync(path.join(src, f), t);
  assert.deepEqual((await backup(src, out, PASS, opts)).errors, []);
  let disk = await show(out, at, PASS, { ...opts, flux: true });
  try {
    const { url, door } = disk.flux, get = async (w, q) => { const r = await fetch(`${url}api/${w}?${new URLSearchParams(q)}`); return { status: r.status, ...await r.json() }; }, post = async (w, b, h = { 'content-type': 'application/json' }) => { const r = await fetch(`${url}api/${w}`, { method: 'POST', headers: h, body: JSON.stringify(b) }); return { status: r.status, ...await r.json() }; };
    assert.equal(fs.statSync(door).mode & 0o777, 0o600); assert.match(await (await fetch(url)).text(), /DESTINATION TIME/);
    await pause(1020 - Date.now() % 1000); const t0 = Date.now(); await pause(20);   // a later second than the backup's: what changed in one second is told as one
    await F.writeFile(p('a.txt'), 'second'); await F.rm(p('dir'), { recursive: true }); await F.writeFile(p('new'), 'n'); await pause(1500);
    const then = await get('list', { when: t0 }); assert.deepEqual(then.items.map((x) => [x.name, x.is]), [['dir', ''], ['a.txt', 'changed'], ['x.html', '']]);
    assert.deepEqual((await get('list', { when: t0, dir: 'dir/deep' })).items.map((x) => [x.name, x.is]), [['c', 'gone']]);
    assert.equal(await (await fetch(`${url}file?file=a.txt&when=${t0}`)).text(), 'first'); assert.equal(await (await fetch(`${url}file?file=a.txt&when=now`, { headers: { range: 'bytes=1-3' } })).text(), 'eco');
    const h = await fetch(`${url}file?file=x.html&when=now`); assert.match(h.headers.get('content-type'), /text\/plain/); assert.match(h.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await get('versions', { file: 'a.txt' })).versions.length, 2);
    await F.rename(p('x.html'), p('y.html')); await pause(1500); const o = (await get('between', { when: t0 })).ops, names = async (op) => (await get('between', { when: t0, op })).names; assert.deepEqual(Object.keys(o).join(' '), 'NUL SIG INS SEG CON SYN DEF EVA REC');
    assert.deepEqual([await names('NUL'), await names('INS'), await names('DEF'), await names('CON')], [[['dir/b'], ['dir/deep/c']], [['new']], [['a.txt']], [['y.html', 'x.html']]]); assert.equal(o.SEG.n, 2); assert.equal(o.REC.n, 0); const rec = (await get('record', {})).moments, all = rec.flatMap((x) => x.files.map((f) => f.join(' '))); assert.equal(all[0], 'CON y.html x.html'); for (const f of ['DEF a.txt', 'NUL dir/b', 'INS new']) assert.ok(all.includes(f), f); assert.equal(rec.at(-1).n, 4); await F.rename(p('y.html'), p('x.html')); await pause(1500); assert.equal((await get('between', { when: t0 })).ops.CON.n, 0, 'back where it was is no change');
    const { folder } = await post('disk', { when: t0 }); assert.equal(await F.readFile(path.join(folder, 'dir/deep/c'), 'utf8'), 'sea'); await assert.rejects(F.writeFile(path.join(folder, 'z'), 'z'));
    const go = await post('prove', { when: t0 }); assert.deepEqual([go.files, go.done, go.read, go.away, go.whole], [3, 3, 11, 1, true]); assert.equal((await post('prove', {})).status, 400);
    const b = await post('back', { file: '', when: t0 }); assert.equal(b.status, 200, b.error); await pause(1500);
    assert.deepEqual([await read('a.txt'), await read('dir/b'), await read('dir/deep/c'), fs.existsSync(door)], ['first', 'bee', 'sea', true]); assert.deepEqual((await F.readdir(at)).sort(), ['a.txt', 'dir', 'x.html']);
    const again = await post('back', { file: '', when: b.from }); assert.equal(again.status, 200, again.error); await pause(1500); assert.deepEqual([await read('a.txt'), await read('new'), (await F.readdir(at)).includes('dir')], ['second', 'n', false]);
    await post('back', { file: 'dir/b', when: t0 }); await pause(1500); assert.deepEqual([await read('dir/b'), (await F.readdir(p('dir'))).length, await read('a.txt')], ['bee', 1, 'second'], 'one file, and nothing else');
    assert.equal((await post('back', { file: 'never', when: t0 })).status, 404); assert.equal((await post('keeping', { how: '__proto__' })).status, 400);
    assert.equal((await post('keeping', { how: 'thin' }, { 'content-type': 'text/plain' })).status, 415, 'another page cannot send it'); assert.equal((await fetch(url.replace(/\/[0-9a-f]{48}\//, `/${'0'.repeat(48)}/`))).status, 404);
    assert.equal((await post('keeping', { how: 'thin' })).keeping, 'thin'); assert.equal((await get('between', { when: t0 })).ops.REC.n, 1);
  } finally { await disk.close(); }
  assert.deepEqual(fs.readdirSync(d).filter((f) => f.startsWith('disk')), ['disk'], 'nothing is left behind');
  disk = await show(out, at, PASS, opts); try { assert.equal(disk.store.state.keeping, 'thin'); assert.equal(await read('dir/b'), 'bee'); } finally { await disk.close(); }
});

test('the window: locked until the passphrase is typed there; without a disk too; opened twice it is one; gone with the drive', async () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flux-'))), src = path.join(d, 'src'), out = path.join(d, 'out'), home = path.join(d, 'home'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'first');
  await backup(src, out, PASS, opts); let shown = 0; const o = { ...opts, home, every: 50, window: () => { shown++; }, mounting: async () => { throw new Error('no way here'); }, tell: () => {} }, w = await appWindow(out, o);
  const get = async (p) => { const r = await fetch(w.url + p); return [r.status, await r.text()]; }, post = async (p, b) => { const r = await fetch(`${w.url}api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  assert.deepEqual(JSON.parse((await get('api/drive'))[1]), { locked: true, name: 'out' }); for (const p of ['api/list?when=now', 'file?file=a.txt&when=now', 'api/versions?file=a.txt']) assert.equal((await get(p))[0], 423); assert.equal((await post('back', { file: '', when: 1 }))[0], 423);
  const no = await post('unlock', { passphrase: 'not this one' }); assert.equal(no[0], 403); assert.match(no[1].error, /not the passphrase/);
  assert.equal((await post('unlock', { passphrase: PASS }))[0], 200); assert.deepEqual(await get('file?file=a.txt&when=now'), [200, 'first']);
  const again = await appWindow(out, o); assert.equal(again.again, true); assert.equal(again.url, w.url); assert.equal(shown, 2);
  assert.equal((await post('lock', {}))[0], 200); assert.equal((await get('api/list?when=now'))[0], 423); assert.equal(fs.existsSync(path.join(out, 'in-use.json')), false); assert.equal((await post('unlock', { passphrase: PASS }))[0], 200);
  assert.equal((await post('lock', {}))[0], 200); if (can) {   // macOS is told no: the window alone. Asked and not answered: it can still be quit
    const n = await appWindow(out, { ...o, home: `${home} no`, mounting: undefined, look: async () => { throw Object.assign(new Error('Operation not permitted'), { code: 'EPERM' }); } }); const u = await fetch(`${n.url}api/unlock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: PASS }) }); assert.equal(u.status, 200); assert.equal(await (await fetch(`${n.url}file?file=a.txt&when=now`)).text(), 'first'); await n.close();
    let free = null; const q = await appWindow(out, { ...o, home: `${home} wait`, mounting: undefined, look: (at) => new Promise((_, no) => { free = setInterval(() => { try { if (fs.statSync(at).dev === fs.statSync(path.dirname(at)).dev) { clearInterval(free); no(new Error('gone')); } } catch { clearInterval(free); no(new Error('gone')); } }, 100); }) });
    fetch(`${q.url}api/unlock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: PASS }) }).catch(() => {}); while (!free) await pause(50); await q.close(); assert.equal(fs.existsSync(path.join(out, 'in-use.json')), false);
  }
  fs.renameSync(out, `${out} gone`); await w.done; await assert.rejects(fetch(w.url)); assert.deepEqual(fs.readdirSync(home).filter((f) => f.endsWith('.html')), []);
});

test('Foldbase on the desktop opens it in a window that is given nothing of its own', { skip: process.platform === 'win32' }, async () => {
  const { createHyphaeDrives } = (await import('../../desktop/hyphae-drive.cjs')).default, d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flux-'))), src = path.join(d, 'src'), out = path.join(d, 'out'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a'), 'x'); await backup(src, out, PASS, opts);
  const made = []; class Window { constructor(o) { made.push(this); this.o = o; this.webContents = { setWindowOpenHandler: (f) => { this.asks = f; }, on: (_, f) => { this.goes = f; } }; } loadURL(u) { this.url = u; } isDestroyed() { return false; } show() {} focus() { this.focused = true; } close() { this.closed = true; } }
  const env = process.env.HOME; process.env.HOME = d; const h = createHyphaeDrives({ BrowserWindow: Window, spawn, fs, path, dir: path.resolve(import.meta.dirname, '..', '..'), find: async () => [out] });
  try { await h.open(); await h.open(); } finally { process.env.HOME = env; }
  assert.equal(made.length, 1); const [w] = made; assert.ok(w.focused); assert.equal(w.o.webPreferences.preload, undefined); assert.equal(w.o.webPreferences.sandbox, true); assert.equal((await (await fetch(`${w.url}api/drive`)).json()).locked, true);
  assert.equal(w.asks({ url: 'https://example.com/' }).action, 'deny'); assert.equal(w.asks({ url: `${w.url}file?file=a` }).action, 'allow'); let stopped = false; w.goes({ preventDefault: () => { stopped = true; } }, 'https://example.com/'); assert.ok(stopped);
  h.stop(); for (let i = 0; i < 100 && !w.closed; i++) await pause(50); assert.ok(w.closed); await assert.rejects(fetch(w.url));
  await assert.rejects(createHyphaeDrives({ BrowserWindow: Window, spawn, fs, path, dir: d, find: async () => [] }).open(), /no Hyphae drive/);
});
