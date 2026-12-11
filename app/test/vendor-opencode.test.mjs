// install.mjs: a copy of the OpenCode server placed where the app falls back to it, from a file or over https — and refused when
// what it was given will not run, because a fallback that cannot start is worse than none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const INSTALL = path.join(HERE, '..', 'vendor', 'opencode', 'install.mjs');
const tmp = (p = 'oc-install-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const run = (...a) => spawnSync(process.execPath, [INSTALL, ...a], { encoding: 'utf8' });

/** a stand-in for the binary: prints a version, and refuses to be run with anything else */
function fakeBinary(dir, version = 'opencode v9.9.9-test') {
  const file = path.join(dir, 'opencode');
  fs.writeFileSync(file, `#!/bin/sh\n[ "$1" = "--version" ] && { echo "${version}"; exit 0; }\nexit 3\n`, { mode: 0o755 });
  return file;
}

test('a copy given as a file is put where the app looks for it, made executable, and its version is printed', () => {
  const dir = tmp(), to = path.join(dir, 'bin', 'opencode');
  const src = fakeBinary(dir);
  const r = run('--from', src, '--to', to);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(to));
  assert.equal(fs.statSync(to).mode & 0o111, 0o111, 'it can be run');
  assert.match(r.stdout, /opencode v9\.9\.9-test/);
  assert.match(r.stdout, /EODB_OPENCODE_BIN/);
});

test('what it was given is checked by running it: one that will not start is refused and nothing is left behind', () => {
  const dir = tmp(), to = path.join(dir, 'bin', 'opencode');
  const bad = path.join(dir, 'not-opencode');
  fs.writeFileSync(bad, '#!/bin/sh\nexit 2\n', { mode: 0o755 });
  const r = run('--from', bad, '--to', to);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not run/);
  assert.equal(fs.existsSync(to), false);
});

test('a copy over the network is fetched, and only over https', async (t) => {
  const dir = tmp(), to = path.join(dir, 'bin', 'opencode');
  const body = '#!/bin/sh\n[ "$1" = "--version" ] && { echo "opencode v1-test"; exit 0; }\nexit 3\n';
  const s = http.createServer((req, res) => { res.writeHead(200, { 'content-length': Buffer.byteLength(body) }); res.end(body); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => s.close(r)));
  const plain = run('--from', `http://127.0.0.1:${s.address().port}/opencode`, '--to', to);
  assert.equal(plain.status, 1);
  assert.match(plain.stderr, /not https/);
  assert.equal(fs.existsSync(to), false, 'nothing is downloaded in the clear');
});

test('--check says which copy is there, and says plainly when there is none', () => {
  const dir = tmp(), to = path.join(dir, 'bin', 'opencode');
  const none = run('--check', '--to', to);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no copy at/);
  run('--from', fakeBinary(dir, 'opencode v2-test'), '--to', to);
  const yes = run('--check', '--to', to);
  assert.equal(yes.status, 0);
  assert.match(yes.stdout, /opencode v2-test/);
});

test('with nothing named it installs nothing: a binary this large is chosen, not fetched by itself', () => {
  const dir = tmp(), to = path.join(dir, 'bin', 'opencode');
  const r = run('--to', to);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Nothing is fetched by itself/);
  assert.equal(fs.existsSync(to), false);
});
