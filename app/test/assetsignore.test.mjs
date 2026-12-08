// app/ is published as it is (cloudflare/wrangler.toml, [assets]): what is local or secret must be named in app/.assetsignore
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, args, input) => spawnSync('git', ['-c', 'core.excludesFile=', ...args], { cwd, input, encoding: 'utf8' });
const lines = (s) => s.split('\0').filter(Boolean);

// .assetsignore has gitignore syntax, so let git itself read it, in an empty repository where it is the only ignore file
function excluded(paths) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assetsignore-'));
  try {
    assert.equal(git(tmp, ['init', '-q']).status, 0);
    fs.copyFileSync(path.join(app, '.assetsignore'), path.join(tmp, '.gitignore'));
    const r = git(tmp, ['check-ignore', '--no-index', '--stdin', '-z'], paths.join('\0'));
    assert.ok(r.status === 0 || r.status === 1, r.stderr);
    return new Set(lines(r.stdout));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const published = (paths) => { const x = excluded(paths); return paths.filter((p) => !x.has(p)); };

test('mailbox data, the route token and environment files are not published', () => {
  assert.deepEqual(published([
    'mailbox/master.key', 'mailbox/objects/name', 'mailbox/objects/a/b',
    'master.key', 'objects/name', 'mailbox/mailbox/master.key', 'data/objects/name',
    'config.js', '.env', '.env.local', '.dev.vars', 'mailbox/.env',
  ]), []);
});

test('the app itself is still published', () => {
  const need = ['index.html', 'sw.js', 'version.json', 'config.example.js', 'mailbox/mailbox.mjs', 'deploy/mailbox/install.sh'];
  assert.deepEqual(published(need), need);
});

// the real folder: anything git ignores here was kept out of the repository on purpose, so keep it off the web too
test('nothing git ignores under app/ in this checkout would be published', () => {
  const r = git(app, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']);
  assert.equal(r.status, 0, r.stderr);
  const meant = new Set(['version.json']);   // ignored by git, stamped at deploy time to be served
  assert.deepEqual(published(lines(r.stdout).filter((p) => !meant.has(p))), []);
});
