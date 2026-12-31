// work-keep.mjs, and jobs put in through a node that is killed. What would show it wrong: a job gone when its program was killed; an older state laid over a newer one; words of a job readable on the disk; a file name made of what another device said; something left when a job is over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { keepWork } from '../work-keep.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { holds } from '../work-run.mjs';

const shut = await holds();   // before the first test: waited for in between, the cleaning up is done too early
const ends = []; test.after(async () => { for (const f of ends.reverse()) await f(); });
const temp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keep-'))); ends.push(() => fs.rmSync(d, { recursive: true, force: true })); return d; }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const K = '5'.repeat(64), ID = 'ab'.repeat(12), H = 'c'.repeat(64), book = (o = {}) => ({ id: ID, kind: 'run@1', term: 1, until: Date.now() + 1e9, parts: [0, 1, 2].map((n) => ({ input: { n, say: 'SECRETWORD' }, state: 'waiting', by: [], failed: [] })), ...o });
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

test('what was written is there for the next program, the newest of it, sealed, for this user only; and gone when dropped', () => {
  const dir = path.join(temp(), 'jobs'), d = keepWork(dir, K); d.book('keep', book()); d.data(H, new Uint8Array([1, 2, 3])); d.asked(ID, { about: { command: 'SECRETWORD' } }); d.part(ID, 1, { state: 'done', out: 'SECRETWORD', by: [], failed: [] }); d.part(ID, 2, { state: 'out', saved: 7, by: ['x'], failed: [] });
  const name = walk(dir).find((f) => f.endsWith('.parts')); fs.appendFileSync(name, 'cut o'); for (const f of walk(dir)) { assert.equal(fs.readFileSync(f).includes('SECRETWORD'), false); assert.equal(fs.statSync(f).mode & 0o77, 0, f); }
  let e = keepWork(dir, K), a = e.all(); assert.deepEqual(a.books[0].parts.map((p) => [p.input.n, p.state, p.out, p.saved]), [[0, 'waiting', undefined, undefined], [1, 'done', 'SECRETWORD', undefined], [2, 'out', undefined, 7]]); assert.deepEqual([...a.data.get(H)], [1, 2, 3]); assert.equal(a.asked[0].about.command, 'SECRETWORD');
  const old = walk(dir).find((f) => f.endsWith('.parts')), was = fs.readFileSync(old); e.book('keep', { ...a.books[0], term: 2, parts: a.books[0].parts.map((p) => ({ ...p, state: 'done' })) }); fs.writeFileSync(old, was); a = keepWork(dir, K).all(); assert.ok(a.books[0].parts.every((p) => p.state === 'done'), 'lines of an older book are not laid over it');
  e = keepWork(dir, K); e.all(); e.answer(ID, [1]); assert.deepEqual(keepWork(dir, K).all().asked[0].answer, [1]); e.drop(ID); e.release(ID); e.undata(H); assert.deepEqual(walk(dir), []);
});
test('how far a part has come is written now and then, what became of it at once, and the file does not grow for ever', () => {
  let t = 0; const dir = temp(), d = keepWork(dir, K, { now: () => t }), size = () => walk(dir).reduce((n, f) => n + fs.statSync(f).size, 0); d.book('keep', book()); for (let i = 0; i < 2000; i++) { t += 3000; d.part(ID, 0, { state: 'out', saved: { i, x: 'y'.repeat(20_000) }, by: ['b'], failed: [] }); } assert.ok(size() < 4 << 20, `${size()} bytes after 100 minutes`);
  assert.ok(keepWork(dir, K).all().books[0].parts[0].saved.i > 1985); d.part(ID, 0, { state: 'done', out: 1, by: [], failed: [] }); assert.equal(keepWork(dir, K).all().books[0].parts[0].state, 'done');
});
test('a name from another device does not become a path; a book that cannot be read is said, and left', () => {
  const dir = temp(), said = [], d = keepWork(dir, K, { onError: (e) => said.push(e.message) }); for (const id of ['../../x', 'AB'.repeat(12), '', null]) assert.throws(() => d.book('under', book({ id }))); assert.throws(() => d.data('../x', new Uint8Array(1))); d.book('keep', book()); assert.equal(keepWork(dir, '6'.repeat(64), { onError: (e) => said.push(e.message) }).all().books.length, 0); assert.equal(said.length, 1); assert.equal(walk(dir).length, 1);
});
test('NO JOB IS LOST, with real programs: the only node is killed outright in the middle and started again; the one who asked waits through it, and another asks for the answer later', { skip: shut || false }, async () => {
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), relay = await startRelay({ port: 0 }); ends.push(() => relay.close()); const R = [`relay:${relay.url}`], me = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); ends.push(() => me.close()); await me.share({ routes: R }); await me.settle(); await me.syncOnce();
  const dir = temp(), at = path.join(dir, 'n'), app = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url)), link = await me.deviceLink({ routes: R, name: 'Node' });
  const node = async (join) => { const c = spawn(process.execPath, [app('headless.mjs'), '--dir', at, '--passphrase', 'test', ...(join ? ['--join', link] : []), '--work-run', '--work-at-once', '2', '--no-update', '--syncMs', '500'], { stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; c.stdout.on('data', (b) => { said += b; }); ends.push(() => c.kill('SIGKILL')); for (let k = 0; k < 300 && !said.includes('workRun'); k++) { await me.syncOnce(); await wait(100); } assert.match(said, /"here":true/); return c; };
  const put = (...a) => { const c = spawn(process.execPath, [app('work-put.mjs'), '--dir', at, ...a], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }), r = { out: '', err: '', c }; c.stdout.on('data', (b) => { r.out += b; }); c.stderr.on('data', (b) => { r.err += b; }); r.end = new Promise((ok) => c.on('close', ok)); ends.push(() => c.kill('SIGKILL')); return r; };
  let n = await node(true); fs.mkdirSync(path.join(dir, 't')); for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(dir, `t/${i}.mjs`), `setTimeout(() => console.log('answer ' + ${i} * 111), 2500)`);
  const one = put('--files', 't', '--each', 't/*.mjs', '--', 'node {}'), two = put('--out', 'none', '--', 'sleep 6; echo later; echo \u00e9t\u00e9 > made.txt'); for (let i = 0; i < 200 && !(one.err.includes('job ') && two.err.includes('job ')); i++) await wait(50); const id = two.err.match(/[0-9a-f]{24}/)[0]; two.c.kill('SIGKILL'); await wait(3200); n.kill('SIGKILL'); await wait(1500); n = await node(false);
  assert.equal(await one.end, 0, one.out + one.err); for (let i = 1; i <= 5; i++) assert.ok(one.out.includes(`answer ${i * 111}\n`), one.out); assert.match(one.err, /does not answer/);
  const show = put('--show'); await show.end; assert.ok(show.out.includes(id), show.out); const bare = put('--wait', id); await bare.end; assert.match(bare.err, /made files, and they are kept/); const late = put('--wait', id, '--out', 'back'); assert.equal(await late.end, 0, late.err); assert.match(late.out, /later/); assert.equal(fs.readFileSync(path.join(dir, 'back/made.txt'), 'utf8'), '\u00e9t\u00e9\n'); const none = put('--show'); await none.end; assert.match(none.out, /no jobs/); for (let i = 0; i < 100 && walk(path.join(at, 'jobs')).length; i++) await wait(100); assert.deepEqual(walk(path.join(at, 'jobs')), []);
});
