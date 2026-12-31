// The local app updates itself from GitHub on every launch (app/local/update.mjs). Against a stand-in for GitHub: it updates when main moves, does nothing when it has not, leaves the
// copy alone when anything is wrong (no network, a bad answer, a hostile or broken archive), keeps this computer's settings, and can put the previous copy back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { updateOnce, rollback, latest, LIMITS } from '../local/update.mjs';
import { startGithub, tree, tarGz, fakeSha } from './github-standin.mjs';

const made = [], servers = [];
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-update-')); made.push(d); return path.join(d, 'Foldbase'); };
const github = async () => { const g = await startGithub(); servers.push(g); return g; };
after(async () => { for (const g of servers) await g.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const version = (dir) => read(dir, 'VERSION').trim();
const quick = { ...LIMITS, askMs: 400 };
// what is in the copy: every file's name and content, so "untouched" means byte for byte
const snapshot = (dir) => JSON.stringify(['app', 'extension', 'VERSION'].map((p) => {
  const f = path.join(dir, p); if (!fs.existsSync(f)) return null; if (fs.statSync(f).isFile()) return fs.readFileSync(f, 'utf8');
  return fs.readdirSync(f, { recursive: true }).sort().map((n) => [n, fs.statSync(path.join(f, n)).isFile() ? fs.readFileSync(path.join(f, n), 'utf8') : null]);
}));

test('1. first run downloads the commit, unpacks only app/ and extension/, and records which commit it is', async () => {
  const g = await github(), dir = fresh();
  const sha = g.publish('v1', tree('v1'));
  const r = await updateOnce({ dir, source: g.source });
  assert.deepEqual([r.status, r.to], ['updated', sha]);
  assert.equal(version(dir), sha); assert.match(read(dir, 'app/engine.mjs'), /v1/);
  assert.ok(fs.existsSync(path.join(dir, 'extension', 'package.mjs')));
  assert.ok(!fs.existsSync(path.join(dir, 'README.md')) && !fs.existsSync(path.join(dir, 'app', 'README.md')) && !fs.existsSync(path.join(dir, 'desktop-notes')), 'nothing outside app/ and extension/ comes along');
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('.')), [], 'no staging folder, download or lock is left behind');
});

test('2. when main has not moved nothing is downloaded: one small question and no more', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', tree('v1'));
  await updateOnce({ dir, source: g.source }); const asked = g.state.asks, downloaded = g.state.downloads;
  const r = await updateOnce({ dir, source: g.source });
  assert.equal(r.status, 'current'); assert.equal(g.state.downloads, downloaded, 'no second download'); assert.equal(g.state.asks, asked + 1, 'one question');
});

test('3. when main moves the new copy replaces the old, files that were removed are gone, the old copy is kept as app.prev, and this computer\'s settings come along', async () => {
  const g = await github(), dir = fresh(); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.js'), "window.EODB_ROUTES = ['relay:https://relay.example'];\n");
  const v1 = g.publish('v1', tree('v1', { 'app/old-only.js': 'x\n' })); await updateOnce({ dir, source: g.source });
  assert.match(read(dir, 'app/config.js'), /relay\.example/, 'settings are in the first copy');
  const v2 = g.publish('v2', tree('v2')); const r = await updateOnce({ dir, source: g.source });
  assert.deepEqual([r.status, r.from, r.to], ['updated', v1, v2]);
  assert.match(read(dir, 'app/engine.mjs'), /v2/); assert.ok(!fs.existsSync(path.join(dir, 'app', 'old-only.js')), 'a file the new version dropped is gone');
  assert.match(read(dir, 'app/config.js'), /relay\.example/, 'settings survive the update');
  assert.match(read(dir, 'app.prev/engine.mjs'), /v1/, 'the previous copy is kept'); assert.equal(read(dir, 'VERSION.prev').trim(), v1);
});

test('4. no network, a server that never answers, or an error answer: the copy is left exactly as it was, and it does not take long', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', tree('v1')); await updateOnce({ dir, source: g.source }); const before = snapshot(dir), sha = version(dir);
  g.publish('v2', tree('v2'));
  g.state.mode = 'hang'; let t = Date.now(); let r = await updateOnce({ dir, source: g.source, limits: quick });
  assert.equal(r.status, 'offline'); assert.ok(Date.now() - t < 2500, `gave up in ${Date.now() - t} ms`);
  g.state.mode = 'down'; r = await updateOnce({ dir, source: g.source, limits: quick }); assert.equal(r.status, 'offline');
  await g.close(); servers.splice(servers.indexOf(g), 1); t = Date.now(); r = await updateOnce({ dir, source: g.source, limits: quick });
  assert.equal(r.status, 'offline'); assert.ok(Date.now() - t < 2500);
  assert.equal(snapshot(dir), before); assert.equal(version(dir), sha);
});

test('5. an archive that is wrong in any way is refused before anything is replaced', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', tree('v1')); await updateOnce({ dir, source: g.source }); const before = snapshot(dir), started = version(dir);
  const canary = path.join(path.dirname(dir), 'evil.txt');
  const top = (l) => `Foldbase-${fakeSha(l)}`;
  const files = (l, f) => Object.entries(f).map(([name, data]) => ({ name: `${top(l)}/${name}`, data }));
  const folder = (l) => ({ name: `${top(l)}/`, type: '5' });
  const without = (f, name) => Object.fromEntries(Object.entries(f).filter(([n]) => n !== name));
  const cases = [
    ['a name that climbs out with ..', 'a', tarGz([folder('a'), ...files('a', tree('a')), { name: `${top('a')}/../../evil.txt`, data: 'pwned' }])],
    ['a name outside the commit folder', 'b', tarGz([...files('b', tree('b')), { name: 'elsewhere/evil.txt', data: 'pwned' }])],
    ['an absolute name', 'c', tarGz([...files('c', tree('c')), { name: '/tmp/evil-from-archive.txt', data: 'pwned' }])],
    ['a symlink', 'd', tarGz([folder('d'), ...files('d', tree('d')), { name: `${top('d')}/app/link`, type: '2', link: '/etc/passwd' }])],
    ['a missing serve.mjs', 'e', tarGz([folder('e'), ...files('e', without(tree('e'), 'app/serve.mjs'))])],
    ['a serve.mjs that does not parse', 'f', tarGz([folder('f'), ...files('f', tree('f', { 'app/serve.mjs': 'this is not ( javascript' }))])],
    ['something that is not an archive', 'g', Buffer.from('<html>GitHub is having a bad day</html>')],
  ];
  for (const [what, label, archive] of cases) {
    const sha = g.publishRaw(label, archive);
    const r = await updateOnce({ dir, source: g.source });
    assert.equal(r.status, 'failed', `${what}: ${JSON.stringify(r)}`);
    assert.equal(snapshot(dir), before, `${what}: the copy is untouched`); assert.equal(version(dir), started, `${what}: still the commit it started with`); assert.notEqual(version(dir), sha);
    assert.ok(!fs.existsSync(canary) && !fs.existsSync('/tmp/evil-from-archive.txt'), `${what}: nothing was written outside`);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('.')), [], `${what}: no staging left behind`);
  }
});

test('6. an archive over the size limit is refused', async () => {
  const g = await github(), dir = fresh(); g.publish('big', tree('big', { 'app/blob.bin': crypto.randomBytes(60_000).toString('hex') }));   // random, so it does not compress away
  const r = await updateOnce({ dir, source: g.source, limits: { ...LIMITS, archiveBytes: 1000 } });
  assert.equal(r.status, 'failed'); assert.match(r.why, /larger than allowed|aborted|destroyed/i); assert.ok(!fs.existsSync(path.join(dir, 'app')));
});

test('7. a copy that will not start can be put back, and that version is not fetched again until main moves on', async () => {
  const g = await github(), dir = fresh();
  const v1 = g.publish('v1', tree('v1')); await updateOnce({ dir, source: g.source });
  const v2 = g.publish('v2', tree('v2')); await updateOnce({ dir, source: g.source });
  const r = await rollback(dir);
  assert.deepEqual([r.status, r.from, r.to], ['rolled back', v2, v1]);
  assert.match(read(dir, 'app/engine.mjs'), /v1/); assert.equal(version(dir), v1); assert.equal(read(dir, 'BAD').trim(), v2);
  const again = await updateOnce({ dir, source: g.source });
  assert.equal(again.status, 'skipped', 'the version that was put back is not fetched again'); assert.equal(version(dir), v1);
  const v3 = g.publish('v3', tree('v3')); const next = await updateOnce({ dir, source: g.source });
  assert.deepEqual([next.status, next.to], ['updated', v3]);
  assert.equal((await rollback(fresh())).status, 'nothing', 'rolling back with no earlier copy says so');
});

test('8. the updater keeps itself current: a newer one in the download replaces it, a broken one does not', async () => {
  const g = await github(), dir = fresh(); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'update.mjs'), '// the first updater\n');
  const working = '// a newer updater\nexport const updateOnce = () => {}; export const rollback = () => {};\n';
  g.publish('v1', tree('v1', { 'app/local/update.mjs': working })); await updateOnce({ dir, source: g.source });
  assert.match(read(dir, 'update.mjs'), /newer updater/);
  for (const [what, text] of [['one that does not parse', 'this is not ( javascript'], ['one that parses but does nothing', '// an empty updater\n'], ['one that loads but lacks rollback', 'export const updateOnce = () => {};\n']]) {
    g.publish(`v-${what}`, tree(`v-${what}`, { 'app/local/update.mjs': text })); const r = await updateOnce({ dir, source: g.source });
    assert.equal(r.status, 'updated'); assert.match(read(dir, 'update.mjs'), /newer updater/, `${what} is not installed`);
  }
});

test('9. two launches at once do not both update; a lock left by a run that was killed does not block forever', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', tree('v1'));
  fs.mkdirSync(path.join(dir, '.update.lock'), { recursive: true });
  assert.equal((await updateOnce({ dir, source: g.source })).status, 'busy');
  const old = new Date(Date.now() - 60 * 60 * 1000); fs.utimesSync(path.join(dir, '.update.lock'), old, old);
  assert.equal((await updateOnce({ dir, source: g.source })).status, 'updated');
});

test('10. desktop/ comes with the update, and an installed Electron (node_modules) is kept across the swap', async () => {
  const g = await github(), dir = fresh();
  const withDesktop = (v) => tree(v, { 'desktop/main.cjs': `// ${v}\n`, 'desktop/package.json': '{}\n' });
  g.publish('v1', withDesktop('v1')); await updateOnce({ dir, source: g.source });
  assert.ok(fs.existsSync(path.join(dir, 'desktop', 'main.cjs')), 'the desktop app comes with the copy');
  fs.mkdirSync(path.join(dir, 'desktop', 'node_modules', 'electron'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'desktop', 'node_modules', 'electron', 'mark'), 'installed once');
  g.publish('v2', withDesktop('v2')); const r = await updateOnce({ dir, source: g.source });
  assert.equal(r.status, 'updated'); assert.match(read(dir, 'desktop/main.cjs'), /v2/, 'its code is replaced');
  assert.equal(read(dir, 'desktop/node_modules/electron/mark'), 'installed once', 'the Electron install survives');
  assert.ok(!fs.existsSync(path.join(dir, '.desktop-node_modules.swap')), 'nothing is left set aside');
});

test('11. latest() asks GitHub for a commit id and refuses any other answer', async () => {
  const g = await github(); g.state.head = 'not a commit id';
  await assert.rejects(latest(g.source), /commit id/);
  g.state.head = fakeSha('ok'); assert.equal(await latest(g.source), fakeSha('ok'));
  g.state.mode = 'down'; await assert.rejects(latest(g.source), /503/);
});

// a run that is killed at the n-th change it makes to the disk
const killer = (n) => `import fsp from 'node:fs/promises';import fs from 'node:fs';let n=${n};for(const k of ['rename','rm','writeFile','copyFile','mkdir']){const f=fsp[k];fsp[k]=(...a)=>{if(n--<=0)process.kill(process.pid,'SIGKILL');return f(...a);};}`;
const runKilled = (args, n, env) => new Promise((r) => { const c = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(killer(n))}`, fileURLToPath(new URL('../local/update.mjs', import.meta.url)), ...args], { env: { ...process.env, ...env }, stdio: 'ignore' }); c.once('exit', (_c, signal) => r(signal === 'SIGKILL')); });
const v = (dir, f) => /v\d/.exec(read(dir, f))?.[0];
const desk = (label) => ({ ...tree(label), 'extension/package.mjs': `// ${label}\n`, 'desktop/main.cjs': `// ${label}\n` });
for (const what of ['update', 'rollback']) test(`12. ${what} killed at every step: the next run, with no network, finds one whole version, its Electron and the right number, and the one after it updates`, async () => {
  const g = await github(); let n = what === 'update' ? 4 : 0, killed = true; const ends = new Set();
  const v1 = g.publish('v1', desk('v1')), base = fresh(); await updateOnce({ dir: base, source: g.source }); fs.mkdirSync(path.join(base, 'desktop', 'node_modules')); fs.writeFileSync(path.join(base, 'desktop', 'node_modules', 'mark'), 'installed once');
  const v2 = g.publish('v2', desk('v2')); if (what === 'rollback') await updateOnce({ dir: base, source: g.source });
  while (killed) {
    const dir = fresh(); fs.cpSync(base, dir, { recursive: true }); g.state.mode = 'ok'; g.state.head = v2;
    killed = await runKilled(what === 'update' ? [dir] : [dir, '--rollback'], n++, g.env);
    g.state.mode = 'down'; const r = await updateOnce({ dir, source: g.source, limits: quick }); assert.equal(r.status, 'offline', `cut at ${n}: ${JSON.stringify(r)}`);
    const parts = ['app/engine.mjs', 'extension/package.mjs', 'desktop/main.cjs'].map((f) => v(dir, f)); assert.equal(new Set(parts).size, 1, `cut at ${n}: ${parts}`);
    assert.equal(version(dir), parts[0] === 'v1' ? v1 : v2, `cut at ${n}: the number is of what is there`); assert.equal(read(dir, 'desktop/node_modules/mark'), 'installed once', `cut at ${n}`); ends.add(parts[0]);
    if (what === 'rollback' && parts[0] === 'v1') assert.match(read(dir, 'BAD'), new RegExp(v2));
    g.state.mode = 'ok'; if (n % 5 === 0 || !killed) { const v3 = g.publish('v3', desk('v3')); const u = await updateOnce({ dir, source: g.source }); assert.equal(u.status, 'updated', JSON.stringify(u)); assert.equal(version(dir), v3); }
  }
  assert.ok(n > 10, `${n} steps`); assert.deepEqual([...ends].sort(), ['v1', 'v2']);
});
test('13. the Electron that was installed once is still there after a rollback', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', desk('v1')); await updateOnce({ dir, source: g.source }); fs.mkdirSync(path.join(dir, 'desktop', 'node_modules')); fs.writeFileSync(path.join(dir, 'desktop', 'node_modules', 'mark'), 'x');
  g.publish('v2', desk('v2')); await updateOnce({ dir, source: g.source }); await rollback(dir); assert.equal(read(dir, 'desktop/node_modules/mark'), 'x');
});
test('14. six runs at once, over a lock left by a dead run: one updates, the others wait their turn, and the copy is whole', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', desk('v1')); await updateOnce({ dir, source: g.source }); g.publish('v2', desk('v2')); g.state.downloads = 0;
  fs.mkdirSync(path.join(dir, '.update.lock')); fs.writeFileSync(path.join(dir, '.update.lock', 'pid'), '999999');
  const said = await Promise.all(Array.from({ length: 6 }, () => new Promise((r) => { let o = ''; const c = spawn(process.execPath, [path.join(dir, 'update.mjs'), dir], { env: { ...process.env, ...g.env } }); c.stdout.on('data', (d) => { o += d; }); c.once('close', () => r(JSON.parse(o).status)); })));
  assert.equal(said.filter((s) => s === 'updated').length, 1, said.join()); assert.ok(said.every((s) => ['updated', 'busy', 'current'].includes(s)), said.join()); assert.equal(g.state.downloads, 1); assert.equal(v(dir, 'app/engine.mjs'), 'v2');
});
test('15. a version that cannot be put in place is not downloaded again every ten minutes', async () => {
  const g = await github(), dir = fresh(); g.publish('v1', tree('v1')); await updateOnce({ dir, source: g.source }); g.publish('v2', { 'app/index.html': 'x' }); g.state.downloads = 0;
  for (let i = 0; i < 20; i++) await updateOnce({ dir, source: g.source }); assert.equal(g.state.downloads, 2); assert.equal(v(dir, 'app/engine.mjs'), 'v1');
  g.publish('v3', tree('v3')); assert.equal((await updateOnce({ dir, source: g.source })).status, 'updated', 'the next version is asked for at once');
});
test('16. no room left, from any write on: the copy is one whole version with its own number, and it updates once there is room', async () => {
  const full = (n) => `import fsp from 'node:fs/promises';let n=${n};for(const k of ['writeFile','copyFile','mkdir']){const f=fsp[k];fsp[k]=async(...a)=>{if(n--<=0)throw Object.assign(new Error('ENOSPC: no space left on device'),{code:'ENOSPC'});return f(...a);};}`;
  const g = await github(); g.publish('v1', desk('v1')); const base = fresh(); await updateOnce({ dir: base, source: g.source }); const v1 = version(base), v2 = g.publish('v2', desk('v2')); let last = null, n = 0;
  for (; last !== 'v2' && n < 20; n++) {
    const dir = fresh(); fs.cpSync(base, dir, { recursive: true });
    await new Promise((r) => spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(full(n))}`, fileURLToPath(new URL('../local/update.mjs', import.meta.url)), dir], { env: { ...process.env, ...g.env }, stdio: 'ignore' }).once('exit', r));
    const parts = ['app/engine.mjs', 'extension/package.mjs', 'desktop/main.cjs'].map((f) => v(dir, f)); assert.equal(new Set(parts).size, 1, `full at ${n}: ${parts}`); last = parts[0]; assert.equal(version(dir), last === 'v1' ? v1 : v2, `full at ${n}`);
    assert.ok(['updated', 'current'].includes((await updateOnce({ dir, source: g.source })).status)); assert.equal(v(dir, 'app/engine.mjs'), 'v2');
  }
  assert.equal(last, 'v2'); assert.ok(n > 4);
});
