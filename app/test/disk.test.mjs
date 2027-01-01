// A project as a disk (desktop/disk.cjs, app/disk-ui.js): a real encrypted image, filled and read back by the page's own code
// from a real space. macOS only (hdiutil). Touch ID and Electron are stood in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const { createProjectDisk, attached, patient } = createRequire(import.meta.url)('../../desktop/disk.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mac = process.platform === 'darwin' ? false : 'hdiutil is macOS only';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 60_000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await sleep(500); return f(); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'disk-test-'));
const opened = [], disks = [], kids = [];
test.after(async () => {
  for (const c of kids) c.kill();
  await sleep(500);
  for (const d of disks) await d.closeAll('test').catch(() => {});
  for (const sp of opened) sp.close();
  fs.rmSync(root, { recursive: true, force: true });
});
/** every byte of every file under a folder */
const raw = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? raw(path.join(d, e.name)) : [fs.readFileSync(path.join(d, e.name))]));
const seal = (t) => Buffer.from(t).map((b) => b ^ 0x5a).toString('base64'), unseal = (l) => Buffer.from(l, 'base64').map((b) => b ^ 0x5a).toString();
const make = (extra) => { const d = createProjectDisk({ root, seal, unseal, size: '200m', retryMs: 500, ...extra }); disks.push(d); return d; };

/** the page: its engine, its files and projects, and disk-ui.js, talking to `disk` as the preload would */
function page(space, disk) {
  const cx = {
    ENGINE: space, U: { ws: 'w1' }, window: {}, console,
    fold() { const gone = new Set(space.viewAll().filter((e) => e.op === 'retract').map((e) => e.body.of)); return { files: space.viewAll().filter((e) => e.op === 'file+' && !gone.has(e.id)).map((e) => ({ ...e.body, eid: e.id })) }; },
    isIn: (_hash, own, pid) => own === pid, sha: async (b) => sha(Buffer.from(b)), PROJ: () => ({ name: 'Film of the otters' }),
  };
  cx.window.foldbaseHost = { disk: Object.fromEntries(['open', 'close', 'list', 'manifest', 'put', 'read', 'remove', 'status'].map((k) => [k, async (...a) => structuredClone(await disk[k](...a))])) };
  vm.createContext(cx);
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'disk-ui.js'), 'utf8') + '\nthis.DISKS = DISKS; this.diskSave = diskSave; this.diskFill = diskFill;', cx);
  cx.D = cx.fold();
  return cx;
}

test('a project disk: only that project, only after a yes, sealed when closed, changes taken back, held files not forced', { skip: mac }, async () => {
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 }); opened.push(space);
  const mark = 'synthetic-marker-' + crypto.randomBytes(8).toString('hex');
  const add = (name, bytes, projectId) => { const hash = sha(bytes); space.blobs.put(hash, bytes, '', { again: true }); return space.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: '', projectId }); };
  const cut = Buffer.from(mark.repeat(1000)), clip = crypto.randomBytes(9_000_000);
  add('cut.prproj', cut, 'p1'); add('clip.mov', clip, 'p1'); add('not-in-it.txt', Buffer.from('other'), 'p2');
  const { id, key } = space.diskKey('p1');
  assert.ok(!key.includes(id) && space.diskKey('p2').key !== key);

  let yes = false, app;
  const disk = make({ approve: async () => { if (!yes) throw new Error('not approved'); }, beforeClose: (i) => app.diskSave(i) });
  app = page(space, disk);
  await assert.rejects(disk.open({ id, key, name: 'Film of the otters', minutes: 60 }), /not approved/);
  assert.equal(fs.readdirSync(root).length, 0, 'nothing is made before the yes');
  await assert.rejects(async () => disk.put(id, 'x', 0, Buffer.from('x')), /not open/);
  yes = true;
  const { path: at } = await disk.open({ id, key, name: 'Film of the otters', minutes: 60 });
  app.DISKS.set(id, 'p1');
  assert.equal((await app.diskFill(id)).length, 0);
  assert.deepEqual(fs.readdirSync(at).filter((f) => !f.startsWith('.')).sort(), ['Scratch', 'clip.mov', 'cut.prproj']);
  assert.ok(fs.readFileSync(path.join(at, 'clip.mov')).equals(clip));
  assert.ok(fs.readFileSync(path.join(at, 'cut.prproj')).equals(cut), 'and yes: any program can read it while it is open');
  for (const bad of ['../x', 'a/../../x', '/etc/x']) assert.throws(() => disk.put(id, bad, 0, Buffer.from('x')), /not a name/);
  fs.symlinkSync(root, path.join(at, 'out'));
  assert.throws(() => disk.put(id, 'out/x', 0, Buffer.from('x')), /link/);
  fs.unlinkSync(path.join(at, 'out'));

  // what a program does there: saves the project, makes a new file and a cache
  fs.writeFileSync(path.join(at, 'cut.prproj'), mark + ' second cut');
  fs.writeFileSync(path.join(at, 'export.mp4'), 'an export');
  fs.writeFileSync(path.join(at, 'Scratch', 'preview.cache'), 'cache');
  // a program that holds a file: not forced, and named
  const held = spawn('/usr/bin/tail', ['-f', path.join(at, 'clip.mov')], { stdio: 'ignore' }); kids.push(held);
  await sleep(1500);
  const r = await disk.close(id);
  assert.equal(r.closed, false); assert.ok(r.busy.includes('tail'), JSON.stringify(r.busy));
  assert.ok(attached(at) && held.exitCode === null, 'the program still has it');
  held.kill();
  assert.ok(await until(() => !disk.status().open.length), 'closed once it let go');
  assert.equal(attached(at), false); assert.equal(fs.existsSync(at), false);

  const now = app.fold().files.filter((f) => f.projectId === 'p1');
  assert.deepEqual(Array.from(now, (f) => f.name).sort(), ['clip.mov', 'cut.prproj', 'export.mp4']);
  assert.equal(Buffer.from(space.blobs.get(now.find((f) => f.name === 'cut.prproj').hash).bytes).toString(), mark + ' second cut');
  assert.ok(space.blobs.get(sha(cut)), 'the version before is kept');
  for (const b of raw(root)) for (const s of [mark, 'cut.prproj', 'clip.mov', 'preview.cache', 'Film of the otters']) assert.ok(!b.includes(s), `${s} is readable at rest`);
  assert.ok(!raw(root).some((b) => b.includes(key)), 'the password is nowhere');
  assert.deepEqual(disk.status().log.map((e) => e.what), ['opened', 'closed']);

  // again: scratch is still there; a file that left the project leaves the disk
  const clipNow = app.fold().files.find((f) => f.name === 'clip.mov'); space.append('retract', { of: clipNow.eid }); app.D = app.fold();
  await disk.open({ id, key, name: 'Film of the otters', minutes: 60 }); app.DISKS.set(id, 'p1');
  await app.diskFill(id);
  assert.equal(fs.existsSync(path.join(at, 'clip.mov')), false);
  assert.equal(fs.readFileSync(path.join(at, 'Scratch', 'preview.cache'), 'utf8'), 'cache');
  assert.deepEqual(await disk.closeAll('test'), []);
  await assert.rejects(disk.open({ id, key: 'wrong', name: 'Film of the otters', minutes: 60 }));
  assert.equal(attached(at), false, 'the wrong password opens nothing');
  await disk.drop(id);
  assert.equal(disk.status().images.length, 0);
});

test('it closes on its time, and after a crash', { skip: mac }, async () => {
  const id = 'a'.repeat(32), key = 'k'.repeat(64);
  const disk = make({ approve: async () => {} });
  const { path: at } = await disk.open({ id, key, name: 'x', minutes: 0.05 });
  assert.ok(attached(at));
  assert.ok(await until(() => !attached(at)), 'the timer closed it');

  // a Foldbase that dies with a disk open: its watcher closes it (the image is copied: making one is the slow part)
  for (const c of ['b', 'c']) fs.cpSync(path.join(root, '.sealed', id + '.sparsebundle'), path.join(root, '.sealed', c.repeat(32) + '.sparsebundle'), { recursive: true });
  const child = spawn(process.execPath, ['-e', `const d=require(${JSON.stringify(path.join(here, '..', '..', 'desktop', 'disk.cjs'))}).createProjectDisk({root:${JSON.stringify(root)},size:'200m',approve:async()=>{},seal:(t)=>t,unseal:(l)=>l});d.open({id:'${'b'.repeat(32)}',key:'${key}',name:'y',minutes:60}).then(()=>console.log('open'));setInterval(()=>{},1000)`], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, FOLDBASE_WATCH_MS: '300' } }); kids.push(child);
  await new Promise((ok, no) => { child.stdout.once('data', ok); child.once('exit', () => no(new Error('the child did not open'))); });
  const theirs = path.join(root, 'open', 'b'.repeat(32));
  assert.ok(attached(theirs));
  child.kill('SIGKILL');
  assert.ok(await until(() => !attached(theirs)), 'the watcher closed it');
  // and one left attached is closed at the next start
  const c = 'c'.repeat(32), left = make({ approve: async () => {}, watch: () => {} });
  await left.open({ id: c, key, name: 'z', minutes: 60 });
  const next = make({ approve: async () => {} });
  await next.sweep();
  assert.equal(attached(path.join(root, 'open', c)), false);
  assert.ok(next.status().log.some((e) => e.id === c && e.what === 'closed'));
});

test('told to close at once, or while it is still opening: it does not stay open', { skip: mac }, async () => {
  const id = 'a'.repeat(32), key = 'k'.repeat(64), at = path.join(root, 'open', id);
  let begun; const saving = new Promise((r) => { begun = r; }), disk = make({ approve: async () => {}, beforeClose: () => { begun(); return new Promise(() => {}); } });   // a page that never answers
  await disk.open({ id, key, name: 'x', minutes: 60 }); assert.ok(attached(at));
  const slow = disk.closeAll('the vault locked'); await saving; await sleep(300); assert.ok(attached(at), 'control: it waits for the page');
  await disk.closeNow('the vault locked'); assert.equal(attached(at), false); await slow;
  // the vault locks while the person is saying yes, or while macOS attaches it
  let yes; const late = make({ approve: () => new Promise((r) => { yes = r; }) }), opening = late.open({ id, key, name: 'x', minutes: 60 }).then(() => 'open', (e) => e.message);
  await late.closeAll('the vault locked'); yes(); assert.match(await opening, /closed while it opened/); assert.equal(attached(at), false); assert.equal(late.status().open.length, 0);
});

test('a busy Mac is asked again; any other refusal is said at once', async () => {
  let n = 0; const busy = () => { n++; throw new Error('hdiutil: attach failed - Device not configured'); };
  assert.equal(await patient(async () => (n < 2 ? busy() : 'open'), { waitMs: 1 }), 'open'); assert.equal(n, 2);
  n = 0; await assert.rejects(patient(async () => busy(), { waitMs: 1 }), /Device not configured/); assert.equal(n, 3);
  n = 0; await assert.rejects(patient(async () => { n++; throw new Error('Authentication error'); }, { waitMs: 1 }), /Authentication/); assert.equal(n, 1);
});

test('a disk that was stopped while it was made is made again, and is never listed', { skip: mac }, async () => {
  const at = path.join(root, 'half'), id = 'ab'.repeat(16), left = path.join(at, '.sealed', `${id}-half.sparsebundle`);
  fs.mkdirSync(left, { recursive: true }); fs.writeFileSync(path.join(left, 'Info.plist'), 'half of one');
  const d = make({ root: at, approve: async () => {} }); assert.deepEqual(d.status().images, []);
  const { path: here } = await d.open({ id, key: 'made up', name: 'Half', minutes: 5 }); assert.ok(attached(here)); assert.ok(!fs.existsSync(left));
  assert.equal(d.status().images.length, 1); assert.ok((await d.close(id)).closed);
});
