// git-drive.mjs: a repository's branches and merges as lines of time, every file as git has it at every commit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitDrive, treeOf } from '../../tools/git-drive.mjs';
import { withStore } from '../../tools/seal-drive.mjs';

test('branches, a merge settled by hand, an open branch and what is left out', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-')), repo = path.join(dir, 'r'), out = path.join(dir, 'out'), o = { iterations: 1000 }; t.after(() => fs.rmSync(dir, { recursive: true, force: true })); fs.mkdirSync(repo); let clock = 1.79e9;
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_COMMITTER_DATE: `${clock} +0000`, GIT_AUTHOR_DATE: `${clock} +0000` } }).trim();
  const put = (files, m) => { clock += 60; for (const [n, b] of Object.entries(files)) { const p = path.join(repo, n); if (b === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); } } git('add', '-A'); git('commit', '-qm', m); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main'); put({ old: '0' }, 'before'); const from = put({ 'a.txt': 'one', 'd/b': 'b' }, 'start');
  git('checkout', '-qb', 'fix/a'); put({ 'a.txt': 'branch' }, 'x'); put({ 'd/b': null, new: 'n' }, 'y'); git('checkout', '-q', 'main'); put({ 'a.txt': 'main' }, 'z');
  clock += 60; try { git('merge', '--no-ff', '-m', 'Merge fix/a', 'fix/a'); } catch { /* both changed a.txt */ } put({ 'a.txt': 'by hand' }, 'Merge fix/a');
  git('checkout', '-qb', 'one'); put({ q: 'q' }, 'only one'); git('checkout', '-q', 'main'); clock += 60; git('merge', '-q', '--no-ff', '-m', 'Merge one', 'one'); git('checkout', '-qb', 'still'); put({ s: 's' }, 's'); git('checkout', '-q', 'main'); put({ m: 'm' }, 'm'); git('checkout', '-q', 'still'); clock += 60; git('merge', '-q', '--no-ff', '-m', 'main in', 'main'); put({ s: 't' }, 't'); git('checkout', '-q', 'main'); put({ m: 'n' }, 'n');
  const h = await gitDrive(repo, out, 'a long passphrase', { ...o, from, main: 'main', open: ['still'] }); assert.deepEqual(h.lines.map((l) => l.name), ['fix/a', 'still']); assert.deepEqual(h.left, ['one: one commit', 'still: what came before main was last merged into it is one change here']);
  await withStore(out, 'a long passphrase', o, async ({ state }) => {
    const [, a, s] = [...state.lines.values()]; assert.equal(a.joins.length, 1); assert.equal(s.joins.length, 0);
    for (const c of h.commits) { const L = state.lines.get(c.line), held = [...state.asOf(c.at, L).made].filter(([, m]) => m.note.t === 'f').map(([n, m]) => [n, m.hash]).sort(), want = [...treeOf(repo, c.id)].map(([n, f]) => [n, crypto.createHash('sha256').update(execFileSync('git', ['-C', repo, 'cat-file', 'blob', f.oid])).digest('base64')]).sort(); assert.deepEqual(held, want, c.id); }
    assert.ok(!state.lines.get(a.id).made.has('d'), 'a folder with nothing in it is gone, as in git');
  });
});
