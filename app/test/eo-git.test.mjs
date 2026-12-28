// tools/eo-git.mjs: each of the nine operators, against what plain Git does with the same two branches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commit, merge, mergeTrees, history, judge, records, wrong, install } from '../../tools/eo-git.mjs';

const TOOL = fileURLToPath(new URL('../../tools/eo-git.mjs', import.meta.url));
const lines = (n, p = 'line') => Array.from({ length: n }, (_, i) => `${p} ${i}\n`).join('');
function repo(t, files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eo-git-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }; Object.assign(process.env, env);
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (set) => { for (const [n, s] of Object.entries(set)) { const p = path.join(d, n); if (s === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); } } git('add', '-A'); };
  const make = (set, ...records_) => { put(set); return commit(d, 'c', records_); };
  git('init', '-q', '-b', 'main'); make(files);
  const read = (n) => fs.readFileSync(path.join(d, n), 'utf8'), has = (n) => fs.existsSync(path.join(d, n));
  /** two branches from here: `theirs` is made first, then main goes on */
  const both = (theirs, ours) => { git('checkout', '-qb', 'side'); theirs(); git('checkout', '-q', 'main'); ours(); };
  const plain = () => { try { execFileSync('git', ['-C', d, 'merge-tree', '--write-tree', 'main', 'side'], { stdio: 'pipe' }); return 'clean'; } catch { return 'conflict'; } };
  const inTree = (tree, n) => { try { return execFileSync('git', ['-C', d, 'cat-file', 'blob', `${tree}:${n}`], { encoding: 'utf8', stdio: 'pipe' }); } catch { return null; } };
  return { d, git, make, both, plain, read, has, inTree };
}
const stops = (r) => r.findings.filter((f) => f.stop).map((f) => f.op);

test('CON: the other side\'s change follows a file that was moved and rewritten', async (t) => {
  const r = repo(t, { 'a.txt': lines(12) });
  r.both(() => r.make({ 'a.txt': lines(12).replace('line 3\n', 'line 3 changed\n') }), () => r.make({ 'a.txt': null, 'b.txt': `${lines(12)}${lines(40, 'more')}` }, ['CON', 'a.txt', 'b.txt']));
  assert.equal(r.plain(), 'conflict'); const m = await merge(r.d, 'side'); assert.ok(m.merged, JSON.stringify(m.findings)); assert.match(r.read('b.txt'), /line 3 changed[\s\S]*more 39/); assert.equal(r.has('a.txt'), false);
});

test('SEG: a change to a file that was split goes to the part that has its lines', async (t) => {
  const whole = `${lines(10, 'alpha')}${lines(10, 'beta')}`, r = repo(t, { 'all.txt': whole });
  r.both(() => r.make({ 'all.txt': whole.replace('beta 5\n', 'beta five\n') }), () => r.make({ 'all.txt': null, 'a.txt': lines(10, 'alpha'), 'b.txt': lines(10, 'beta') }, ['SEG', 'all.txt', 'a.txt', 'b.txt']));
  assert.equal(r.plain(), 'conflict'); const m = await merge(r.d, 'side'); assert.ok(m.merged, JSON.stringify(m)); assert.match(r.read('b.txt'), /beta five/); assert.equal(r.read('a.txt'), lines(10, 'alpha'));
});

test('SEG: a change with no one place stops, and nothing is touched', async (t) => {
  const r = repo(t, { 'all.txt': lines(6) });
  r.both(() => r.make({ 'all.txt': lines(6).replace('line 2\n', 'two\n') }), () => r.make({ 'all.txt': null, 'a.txt': lines(6), 'b.txt': lines(6) }, ['SEG', 'all.txt', 'a.txt', 'b.txt']));
  const head = r.git('rev-parse', 'HEAD'), m = await merge(r.d, 'side'); assert.equal(m.merged, false); assert.deepEqual(stops(m), ['SEG']); assert.equal(r.git('rev-parse', 'HEAD'), head); assert.equal(r.git('status', '--porcelain'), '');
});

test('SYN: changes to files that were combined go into the whole', async (t) => {
  const r = repo(t, { 'a.txt': lines(8, 'alpha'), 'b.txt': lines(8, 'beta') });
  r.both(() => r.make({ 'b.txt': lines(8, 'beta').replace('beta 2\n', 'beta two\n') }), () => r.make({ 'a.txt': null, 'b.txt': null, 'all.txt': `${lines(8, 'alpha')}${lines(8, 'beta')}` }, ['SYN', 'all.txt', 'a.txt', 'b.txt']));
  assert.equal(r.plain(), 'conflict'); const m = await merge(r.d, 'side'); assert.ok(m.merged, JSON.stringify(m)); assert.match(r.read('all.txt'), /alpha 7\n[\s\S]*beta two\n/);
});

test('NUL: what was removed on purpose does not come back unnoticed', async (t) => {
  const r = repo(t, { 'secret.txt': 'x', k: '1' });
  r.both(() => r.make({ 'secret.txt': 'x, edited' }), () => r.make({ 'secret.txt': null }, ['NUL', 'secret.txt', 'held a password']));
  const m = await merge(r.d, 'side'); assert.equal(m.merged, false); assert.ok(stops(m).includes('NUL')); assert.match(m.findings[0].say, /held a password/);
});

test('NUL: made again on the other side, where plain Git merges it quietly', async (t) => {
  const r = repo(t, { k: '1' });
  r.both(() => r.make({ 'old.js': 'back again' }), () => { r.make({ 'old.js': 'first' }); r.make({ 'old.js': null }, ['NUL', 'old.js', 'replaced']); });
  assert.equal(r.plain(), 'clean'); assert.deepEqual(stops(await mergeTrees(r.d, 'main', 'side')), ['NUL']);
});

test('SIG and INS: said, without stopping', async (t) => {
  const r = repo(t, { 'pay.txt': 'a\n' });
  r.both(() => { r.make({ 'pay.txt': 'b\n' }); r.make({ 'helper2.txt': 'same new thing\n' }); }, () => { r.make({ other: '1' }, ['SIG', 'pay.txt', 'money moves here']); r.make({ 'helper1.txt': 'same new thing\n' }, ['INS', 'helper1.txt']); });
  const m = await merge(r.d, 'side'); assert.ok(m.merged); assert.deepEqual(m.findings.map((f) => [f.op, f.stop]), [['SIG', false], ['INS', false]]);
});

test('DEF: what must hold is asked of the merged result, though the lines do not clash', async (t) => {
  const r = repo(t, { 'here.json': '{"v":1}\n', 'there.json': '{"v":1}\n' }); r.make({}, ['DEF', 'two copies', 'same', 'here.json', 'there.json']);
  r.both(() => r.make({ 'here.json': '{"v":2}\n' }), () => r.make({ x: '1' }));
  assert.equal(r.plain(), 'clean'); const m = await merge(r.d, 'side'); assert.equal(m.merged, false); assert.deepEqual(stops(m), ['DEF']);
});

test('EVA: a judgement goes out of date with what it judged; an unchanged fail stops; REC def puts old judgements out of date', async (t) => {
  const r = repo(t, { 'a.txt': '1\n' }); r.make({}, ['DEF', 'reviewed', 'exists', 'a.txt'], ['EVA', 'reviewed', 'pass', 'a.txt']);
  const found = () => { const git = (a, m = {}) => execFileSync('git', ['-C', r.d, ...a], { encoding: 'utf8', stdio: 'pipe', ...m }); return judge(git, 'HEAD', records(git, 'HEAD').out); };
  assert.deepEqual(found(), []); r.make({ 'a.txt': '2\n' }); assert.match(found()[0].say, /out of date: the file changed/);
  r.make({}, ['EVA', 'reviewed', 'fail', 'a.txt']); assert.deepEqual(found().map((f) => [f.op, f.stop]), [['EVA', true]]);
  r.make({}, ['REC', 'def', 'reviewed', 'exists', 'a.txt']); assert.match(found()[0].say, /what it judged against changed/);
});

test('REC: a rename is carried into the other side\'s new code, which plain Git leaves calling a name that is gone', async (t) => {
  const r = repo(t, { 'lib.mjs': 'export const getUser = () => "u";\n', 'main.mjs': 'import { getUser } from "./lib.mjs";\nconsole.log(getUser());\n' });
  r.both(() => r.make({ 'new.mjs': 'import { getUser } from "./lib.mjs";\nexport const who = () => getUser();\n' }), () => r.make({ 'lib.mjs': 'export const fetchUser = () => "u";\n', 'main.mjs': 'import { fetchUser } from "./lib.mjs";\nconsole.log(fetchUser());\n' }, ['REC', 'rename', 'lib.mjs', 'getUser', 'fetchUser']));
  assert.equal(r.plain(), 'clean');
  const run = spawnSync(process.execPath, [TOOL, 'merge', 'side'], { cwd: r.d, encoding: 'utf8' }); assert.equal(run.status, 0, run.stdout + run.stderr); assert.match(r.read('new.mjs'), /import \{ fetchUser \}[\s\S]*fetchUser\(\)/);
});

test('it stays Git: commits without records work, guesses are marked, and nothing written is run or leaves the folder', async (t) => {
  const r = repo(t, { a: '1\n' }); r.git('commit', '--allow-empty', '-qm', 'plain'); r.make({ b: '2\n' }); r.make({ a: null }, ['NUL', 'a', 'done with']);
  const h = history(r.d); assert.deepEqual(h[0].recorded, [['NUL', 'a', 'done with']]); assert.deepEqual(h[1].guessed, [['INS', 'b']]); assert.equal(r.git('log', '-1', '--format=%s'), 'c');
  for (const bad of [['CON', '../x', 'y'], ['DEF', 'n', 'run', 'rm -rf /'], ['FOO', 'a'], ['SEG', 'a', 'b'], ['CON', 'a', '.git/config']]) assert.ok(wrong(bad), bad.join(' '));
  r.git('checkout', '-qb', 'side'); r.git('commit', '--allow-empty', '-qm', 'x\n\nEO: ["CON","../../etc","p"]'); r.git('checkout', '-q', 'main'); r.make({ c: '3\n' }); const m = await merge(r.d, 'side'); assert.ok(m.merged); assert.match(m.findings[0].say, /was not used/);
});

test('plain git: after one setting, git merge itself uses the records; a stop leaves the merge unfinished; a conflict is an ordinary one', async (t) => {
  const r = repo(t, { 'all.txt': `${lines(10, 'alpha')}${lines(10, 'beta')}`, 'here.json': '1\n', 'there.json': '1\n', 'w.txt': 'w\n' }), bin = path.join(r.d, '..', `${path.basename(r.d)}-bin`), home = `${bin}-home`; t.after(() => { fs.rmSync(bin, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); });
  const [eo] = install({ bin, home }); const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` }, run = (...a) => spawnSync('git', ['-C', r.d, ...a], { encoding: 'utf8', env });
  assert.match(run('eo', 'log').stdout, /\(guess\)/); assert.ok(fs.statSync(eo).mode & 0o100);
  run('config', 'pull.twohead', 'eo'); r.make({}, ['DEF', 'two copies', 'same', 'here.json', 'there.json']);
  r.git('branch', 'base-point');
  r.both(() => r.make({ 'all.txt': `${lines(10, 'alpha')}${lines(10, 'beta')}`.replace('beta 5\n', 'beta five\n') }), () => r.make({ 'all.txt': null, 'a.txt': lines(10, 'alpha'), 'b.txt': lines(10, 'beta') }, ['SEG', 'all.txt', 'a.txt', 'b.txt']));
  const ok = run('merge', '--no-edit', 'side'); assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(r.read('b.txt'), /beta five/); assert.equal(r.git('rev-list', '--parents', '-n1', 'HEAD').split(' ').length, 3); assert.equal(r.git('status', '--porcelain'), '');

  r.git('checkout', '-qb', 'breaks'); r.make({ 'here.json': '2\n' }); r.git('checkout', '-q', 'main'); r.make({ x: '1' });
  const stop = run('merge', '--no-edit', 'breaks'); assert.notEqual(stop.status, 0); assert.match(stop.stdout, /stops {2}DEF/); assert.equal(run('rev-parse', '-q', '--verify', 'MERGE_HEAD').status, 0); assert.equal(run('merge', '--abort').status, 0); assert.equal(r.read('here.json'), '1\n');

  r.git('checkout', '-qb', 'clash'); r.make({ 'w.txt': 'theirs\n' }); r.git('checkout', '-q', 'main'); r.make({ 'w.txt': 'ours\n' });
  const c = run('merge', '--no-edit', 'clash'); assert.notEqual(c.status, 0); assert.match(r.git('status', '--porcelain'), /^UU w\.txt/m); assert.match(r.read('w.txt'), /<<<<<<<[\s\S]*ours[\s\S]*theirs/); assert.notEqual(run('commit', '-m', 'x').status, 0);
});
