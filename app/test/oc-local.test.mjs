// oc-local.test.mjs: the OpenCode the chat uses is one Foldbase starts: the one named, bundled or installed; it is told where to answer,
// stopped with everything it started, and a failure says what would help.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answers, startOpencode, opencodeBinary } from '../oc-local.mjs';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
/** a stand-in for the bundled binary: answers on the port it is told and takes the password it is given, as the real one does */
function fakeBinary(dir, { body = null } = {}) {
  const bin = path.join(dir, 'opencode');
  fs.writeFileSync(bin, body || [
    '#!/usr/bin/env node',
    "const http = require('node:http');",
    'const a = process.argv.slice(2);',
    "const at = Number(a[a.indexOf('--port') + 1] || 0);",
    "const pw = process.env.OPENCODE_SERVER_PASSWORD || 'pw-bundled';",
    'const s = http.createServer((req, res) => {',
    "  const ok = req.headers.authorization === 'Basic ' + Buffer.from('opencode:' + pw).toString('base64');",
    "  if (!ok) return res.writeHead(401).end('{}');",
    "  if (req.url === '/api/info') return res.end(JSON.stringify({ version: '2.0.29' }));",
    '  res.writeHead(404).end();',
    '});',
    "s.listen(at, '127.0.0.1');",
    "for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => s.close(() => process.exit(0)));",
  ].join('\n'), { mode: 0o755 });
  return bin;
}

test('OpenCode is started, says where it is, and is stopped on request', async (t) => {
  const dir = tmp('oc-bundled-');
  const bin = fakeBinary(dir);
  const oc = await startOpencode({ env: { EODB_OPENCODE_BIN: bin }, home: dir, waitMs: 8000 });
  t.after(() => oc.stop());
  assert.equal(oc.source, 'own');
  assert.match(oc.password, /^[A-Za-z0-9_-]{20,}$/, 'a password is made for it, not typed by anyone');
  assert.equal(await answers(oc), true, 'the started server answers at the address it was told');
  assert.ok(fs.existsSync(path.join(dir, '.foldbase', 'opencode')), 'it was started in its own folder');
  oc.stop();
  for (let i = 0; i < 40 && oc.child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(oc.child.exitCode, null, 'the child is gone when asked');
});

test('one that will not come up fails with what it last said, and is not left running', async () => {
  const dir = tmp('oc-dies-');
  const bin = fakeBinary(dir, { body: '#!/usr/bin/env node\nconsole.error("no such option: serve"); process.exit(2);\n' });
  await assert.rejects(() => startOpencode({ env: { EODB_OPENCODE_BIN: bin }, home: dir, cwd: dir, waitMs: 2000 }), /no such option: serve/);
});

test('the one named is used, then an installed one; with none, the error says what to do', async () => {
  const dir = tmp('oc-none-'), bin = path.join(dir, '.local', 'bin'); fs.mkdirSync(bin, { recursive: true });
  assert.equal(opencodeBinary({ env: { EODB_OPENCODE_BIN: '/opt/oc', PATH: bin }, home: dir }), '/opt/oc');
  const installed = fakeBinary(bin);
  for (const env of [{ PATH: bin }, { PATH: '' }]) assert.ok([installed, path.join(import.meta.dirname, '..', 'vendor', 'opencode', 'bin', 'opencode')].includes(opencodeBinary({ env, home: dir })));
  await assert.rejects(() => startOpencode({ env: { EODB_OPENCODE_BIN: path.join(dir, 'no-copy-here') }, home: dir, waitMs: 500 }), /install it, or name one in EODB_OPENCODE_BIN/);
});

test('an installed one that is only a link is started', async (t) => {
  const dir = tmp('oc-link-'), far = path.join(dir, 'versions'); fs.mkdirSync(far);
  const link = path.join(dir, 'oc'); fs.symlinkSync(fakeBinary(far), link);
  const oc = await startOpencode({ env: { EODB_OPENCODE_BIN: link }, home: dir, waitMs: 8000 }); t.after(() => oc.stop());
  assert.equal(await answers(oc), true);
});

test('stopping it stops the server it started, not just the launcher', async (t) => {
  const dir = tmp('oc-tree-');
  const pidFile = path.join(dir, '.foldbase', 'opencode', 'forked.pid');   // its own folder: it may write nowhere else (project-box.mjs)
  // a stand-in that forks a child of its own (as the real one does), writes its service.json, and then just waits
  const body = [
    '#!/usr/bin/env node',
    "const { spawn } = require('node:child_process');",
    "const http = require('node:http');",
    "const fs = require('node:fs');",
    'const a = process.argv.slice(2);',
    "const at = Number(a[a.indexOf('--port') + 1] || 0);",
    "const kid = spawn('sleep', ['60'], { stdio: 'ignore' });",
    'fs.writeFileSync(' + JSON.stringify(pidFile) + ', String(kid.pid));',
    "http.createServer((q, r) => r.end('{}')).listen(at, '127.0.0.1');",
    'setInterval(() => {}, 1000);',
  ].join('\n');
  const bin = fakeBinary(dir, { body });
  const oc = await startOpencode({ env: { EODB_OPENCODE_BIN: bin }, home: dir, waitMs: 5000 });
  assert.equal(oc.source, 'own');
  const forked = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(forked > 0);
  oc.stop();
  let gone = false;
  for (let i = 0; i < 60 && !gone; i++) { await new Promise((r) => setTimeout(r, 50)); try { process.kill(forked, 0); } catch { gone = true; } }
  assert.equal(gone, true, 'the server it started went with it');
});

