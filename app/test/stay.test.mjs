// A node left running moves to the newest version by itself (local/stay.mjs): against a stand-in for GitHub, with a small program in place of the node.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { codeFor } from '../local/stay.mjs';
import { relayCalls } from '../relay.mjs';
import { startGithub, tree, fakeSha } from './github-standin.mjs';

const made = [], servers = [], running = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-stay-')); made.push(d); return d; };
after(async () => { for (const c of running) c.kill('SIGKILL'); for (const g of servers) await g.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const until = async (f, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (f()) return true; return false; };
const local = new URL('../local/', import.meta.url);
// it counts to the disk only as it ends, so a run that was cut off would leave no line
// `dies`: at once (true), or after so many ms; `hangs`: after so many ms it answers nothing any more
const program = (v, dies = false, hangs = 0) => `import fs from 'node:fs';import path from 'node:path';import { stay } from './local/stay.mjs';
const [dir] = process.argv.slice(2), log = (s) => fs.appendFileSync(path.join(dir, 'log'), s + '\\n');
await stay({ script: 'node.mjs', root: path.join(import.meta.dirname, '..'), dir, times: { lookMs: 300, endMs: 20000, proveMs: 1500, trustMs: 20000, silentMs: 3000 } });
${hangs ? `log('up ${v}'); setTimeout(() => { for (;;); }, ${hangs});` : dies > 1 ? `log('up ${v}'); setTimeout(() => process.exit(3), ${dies});` : dies ? 'process.exit(3);' : `log('up ${v}'); process.on('SIGTERM', () => setTimeout(() => { log('put away ${v}'); process.exit(0); }, 200)); setInterval(() => {}, 1000);`}`;
const files = (v, dies, hangs) => ({ ...tree(v), 'app/node.mjs': program(v, dies, hangs), 'app/local/stay.mjs': fs.readFileSync(new URL('stay.mjs', local), 'utf8') });
function lay(root, all) { for (const [f, s] of Object.entries(all)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); } }
function run(root, dir, g, more = {}) {
  const env = { ...process.env, ...g.env, ...more }; delete env.NODE_TEST_CONTEXT;
  const c = spawn(process.execPath, [path.join(root, 'app', 'node.mjs'), dir], { env, stdio: ['ignore', 'pipe', 'pipe'] }); running.push(c); c.said = ''; c.stderr.on('data', (d) => { c.said += d; }); return c;
}
const lines = (dir) => { try { return fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n'); } catch { return []; } };

test('a node moves to a new version, putting away what it holds first; a version that will not start is put back and not tried again; ending the keeper ends the node', async () => {
  const g = await startGithub(); servers.push(g); const root = temp(), dir = temp();
  lay(root, files('v1')); g.publish('v1', files('v1'));
  const c = run(root, dir, g);
  assert.ok(await until(() => lines(dir).includes('up v1')));
  g.publish('v2', files('v2'));
  assert.ok(await until(() => lines(dir).includes('up v2')), c.said);
  const seen = lines(dir); assert.ok(seen.indexOf('put away v1') >= 0 && seen.lastIndexOf('put away v1') < seen.indexOf('up v2'), seen.join());
  assert.match(fs.readFileSync(path.join(root, 'app', 'engine.mjs'), 'utf8'), /v1/, 'the folder it was started from is not touched');
  await until(() => false, 2000);
  g.publish('v3', files('v3', true));
  assert.ok(await until(() => /did not start/.test(c.said) && lines(dir).filter((l) => l === 'up v2').length === 2), c.said);
  const n = g.state.downloads; await until(() => false, 1200); assert.equal(g.state.downloads, n, 'not fetched again');
  g.publish('v4', files('v4')); assert.ok(await until(() => lines(dir).includes('up v4')), c.said);
  const code = new Promise((r) => c.once('exit', r)); c.kill('SIGTERM'); assert.equal(await code, 0); assert.equal(lines(dir).at(-1), 'put away v4');
});

test('two bad versions one after the other, one that ends only after a while and one that stops answering: the node goes back each time, is never left down, and takes the next good one', async () => {
  const g = await startGithub(); servers.push(g); const root = temp(), dir = temp(); lay(root, files('v1')); g.publish('v1', files('v1'));
  const c = run(root, dir, g), ups = (v) => lines(dir).filter((l) => l === `up ${v}`).length; assert.ok(await until(() => ups('v1') === 1));
  g.publish('v2', files('v2', true)); assert.ok(await until(() => ups('v1') === 2), `the first bad one: ${c.said}`);
  g.publish('v3', files('v3', true)); assert.ok(await until(() => ups('v1') === 3), `the second bad one, with the first as "the one before it": ${c.said}`); assert.equal(c.exitCode, null);
  g.publish('v4', files('v4', 3000)); assert.ok(await until(() => ups('v4') === 1 && ups('v1') === 4), `one that ends after it had seemed well: ${c.said}`); assert.equal(c.exitCode, null);
  g.publish('v5', files('v5', false, 2500)); assert.ok(await until(() => ups('v5') === 1 && ups('v1') === 5), `one that hangs: ${c.said}`);
  g.state.head = fakeSha('v2'); await until(() => false, 1500); assert.equal(ups('v1'), 5, 'a bad one offered again is not tried again');
  g.publish('v6', files('v6')); assert.ok(await until(() => ups('v6') === 1), c.said);
  const code = new Promise((r) => c.once('exit', r)); c.kill('SIGTERM'); assert.equal(await code, 0);
});

test('the first version it ever takes is bad, and so is the second: it runs on from where it was started', async () => {
  const g = await startGithub(); servers.push(g); const root = temp(), dir = temp(); lay(root, files('v1')); g.publish('v2', files('v2', true));
  const c = run(root, dir, g), ups = () => lines(dir).filter((l) => l === 'up v1').length; assert.ok(await until(() => ups() === 2), c.said);
  g.publish('v3', files('v3', true)); assert.ok(await until(() => ups() === 3, 20000), `${c.exitCode} ${c.said}`); assert.equal(c.exitCode, null);
  g.publish('v4', files('v4')); assert.ok(await until(() => lines(dir).includes('up v4')), c.said); c.kill('SIGTERM');
});

test('a folder of somebody\'s own where the new code would go is never touched', async () => {
  const root = temp(), dir = temp(); lay(root, files('v1')); fs.mkdirSync(path.join(dir, 'code', 'app'), { recursive: true }); fs.writeFileSync(path.join(dir, 'code', 'app', 'thesis.txt'), 'years of work');
  const g = await startGithub(); servers.push(g); g.publish('v2', files('v2')); const c = run(root, dir, g); assert.ok(await until(() => lines(dir).includes('up v2')), c.said);
  g.publish('v3', files('v3')); assert.ok(await until(() => lines(dir).includes('up v3')), c.said); c.kill('SIGTERM');
  assert.equal(fs.readFileSync(path.join(dir, 'code', 'app', 'thesis.txt'), 'utf8'), 'years of work');
  const other = temp(); fs.mkdirSync(path.join(other, '.foldbase-code')); fs.writeFileSync(path.join(other, '.foldbase-code', 'x'), ''); assert.equal(codeFor(root, other), null);
});

test('--no-update, and somebody\'s working copy, stay as they are', async () => {
  const g = await startGithub(); servers.push(g); const root = temp(), dir = temp(); lay(root, files('v1')); g.publish('v2', files('v2'));
  const c = run(root, dir, g, { FOLDBASE_UPDATE: 'off' }); assert.ok(await until(() => lines(dir).includes('up v1'))); await until(() => false, 1500);
  assert.equal(g.state.asks, 0); c.kill('SIGTERM');
  const git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  git('init', '-b', 'main'); git('add', '.'); git('commit', '-m', 'x'); assert.equal(codeFor(root, dir), path.join(dir, '.foldbase-code'), 'an unchanged main');
  fs.mkdirSync(path.join(root, 'store')); fs.writeFileSync(path.join(root, 'store', 'log'), 'x'); assert.equal(codeFor(root, dir), path.join(dir, '.foldbase-code'), 'a node\'s own store beside the code is no change to the code');
  fs.writeFileSync(path.join(root, 'app', 'mine.mjs'), ''); assert.equal(codeFor(root, dir), null, 'with changes');
  git('add', '.'); git('commit', '-m', 'y'); git('checkout', '-b', 'mine'); assert.equal(codeFor(root, dir), null, 'on a branch');
});

test('what a relay holds in memory is handed to its next run', async () => {
  const a = relayCalls(), body = Buffer.from('sealed'); a.boxes.set('b1', new Map([['o1', body]]));
  assert.equal(a.held(), null, 'nothing put, nothing to hand on');
  const { default: v8 } = await import('node:v8'), was = { boxes: a.boxes, use: new Map([['b1', { bytes: 6, last: 5 }]]), hidden: new Map(), fileBox: new Map([['o1', 'b1']]), pairs: new Map([['p1', { body, until: 1, source: 's', bits: 0 }]]) };
  const b = relayCalls(); b.hold(v8.deserialize(v8.serialize(was)));
  assert.equal(b.total, 6); assert.deepEqual(b.boxes.get('b1').get('o1'), body); assert.deepEqual(b.files.get('o1'), body); assert.equal(b.held().pairs.has('p1'), true);
});
