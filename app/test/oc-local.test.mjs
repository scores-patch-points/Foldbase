// oc-local.test.mjs: the server is found before it is made — a service.json whose server answers is used, one that does not is
// passed over, the bundled copy is started when nothing answers, and a failure names both ways to give it one.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serviceFiles, readService, answers, discover, resolveOc, startBundled, bundledBinary } from '../oc-local.mjs';

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const basic = (req, user, pass) => req.headers.authorization === 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

/** a server that answers /api/info with this password, and 401 to anything else */
function serve(password) {
  const s = http.createServer((req, res) => {
    if (!basic(req, 'opencode', password)) return res.writeHead(401).end('{}');
    if (req.url === '/api/info') return res.end(JSON.stringify({ version: '2.0.29' }));
    res.writeHead(404).end();
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r({ s, url: `http://127.0.0.1:${s.address().port}` })));
}
const shut = (s) => { s.closeAllConnections?.(); return new Promise((r) => s.close(r)); };
const write = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(body)); return f; };

test('a server that answers is found by its file; one that does not answer is passed over', async (t) => {
  const dir = tmp('oc-found-');
  const live = await serve('pw-found');
  t.after(() => shut(live.s));
  const dead = write(dir, 'dead.json', { url: 'http://127.0.0.1:1', password: 'x' });                 // nothing listens there
  const wrong = write(dir, 'wrong.json', { url: live.url, password: 'not-the-password' });          // answers 401
  const good = write(dir, 'good.json', { url: live.url, password: 'pw-found' });
  const at = (file) => discover({ env: { EODB_OPENCODE_SERVICE: file }, cwd: dir, home: dir });
  assert.equal(await at(dead), null, 'a closed port is passed over');
  assert.equal(await at(wrong), null, 'a wrong password is passed over');
  const found = await at(good);
  assert.equal(found.where, good);
  assert.equal(found.password, 'pw-found', 'the password comes from the file, not from a person');
  assert.equal(found.source, 'found');
});

test('when two servers answer, the one whose file was written last is the one used', async (t) => {
  const dir = tmp('oc-newest-');
  const older = await serve('pw-old'), newer = await serve('pw-new');
  t.after(async () => { await shut(older.s); await shut(newer.s); });
  const first = write(dir, 'service.json', { url: older.url, password: 'pw-old' });                                     // this folder's server, found first
  const secondFile = path.join(dir, '.local', 'state', 'opencode'); fs.mkdirSync(secondFile, { recursive: true });
  write(secondFile, 'service.json', { url: newer.url, password: 'pw-new' });                                            // this computer's own, found second
  fs.utimesSync(first, new Date(Date.now() - 60000), new Date(Date.now() - 60000));                                     // a minute older than the other
  const found = await discover({ env: {}, cwd: dir, home: dir });
  assert.equal(found?.password, 'pw-new', 'the file written last wins, not the first one looked at');
  assert.equal(found?.where, path.join(secondFile, 'service.json'));
});

test('a file that names no address is refused, and discovery says no rather than throwing', async () => {
  const dir = tmp('oc-bad-');
  fs.writeFileSync(path.join(dir, 'empty.json'), '{}');
  fs.writeFileSync(path.join(dir, 'junk.json'), 'not json');
  assert.equal(readService(path.join(dir, 'empty.json')), null);
  assert.equal(readService(path.join(dir, 'junk.json')), null);
  assert.equal(readService(path.join(dir, 'absent.json')), null);
  assert.equal(await discover({ env: {}, cwd: dir, home: dir }), null);
});

test('EODB_OPENCODE_URL is used as given, without anything being probed or started', async () => {
  const oc = await resolveOc({ env: { EODB_OPENCODE_URL: 'http://127.0.0.1:4096/', EODB_OPENCODE_PASSWORD: 'pw' }, cwd: tmp('oc-env-'), home: tmp('oc-env-home-') });
  assert.deepEqual([oc.url, oc.password, oc.source], ['http://127.0.0.1:4096', 'pw', 'EODB_OPENCODE_URL']);
});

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

test('with nothing running the bundled copy is started, says where it is, and is stopped on request', async (t) => {
  const dir = tmp('oc-bundled-');
  const bin = fakeBinary(dir);
  const oc = await resolveOc({ env: { EODB_OPENCODE_BIN: bin }, home: dir, cwd: dir, waitMs: 8000 });
  t.after(() => oc.stop());
  assert.equal(oc.source, 'bundled');
  assert.match(oc.password, /^[A-Za-z0-9_-]{20,}$/, 'a password is made for it, not typed by anyone');
  assert.equal(await answers(oc), true, 'the started server answers at the address it was told');
  assert.ok(fs.existsSync(path.join(dir, '.foldbase', 'opencode')), 'it was started in its own folder');
  oc.stop();
  for (let i = 0; i < 40 && oc.child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(oc.child.exitCode, null, 'the child is gone when asked');
});

test('a bundled copy that will not come up fails with what it last said, and is not left running', async () => {
  const dir = tmp('oc-dies-');
  const bin = fakeBinary(dir, { body: '#!/usr/bin/env node\nconsole.error("no such option: serve"); process.exit(2);\n' });
  await assert.rejects(() => startBundled({ env: { EODB_OPENCODE_BIN: bin }, home: dir, cwd: dir, waitMs: 2000 }), /no such option: serve/);
});

test('nothing running and nothing bundled: the error names both ways to give it one', async () => {
  const dir = tmp('oc-none-');
  // pointed at a copy that is not there, so this holds whether or not one was installed on this computer
  const nowhere = path.join(dir, 'no-copy-here');
  await assert.rejects(() => resolveOc({ env: { EODB_OPENCODE_BIN: nowhere }, cwd: dir, home: dir, waitMs: 500 }), (e) => /EODB_OPENCODE_BIN/.test(e.message) && /EODB_OPENCODE_URL/.test(e.message));
});

test("the files looked at are the named one first, then this computer's own", () => {
  const files = serviceFiles({ env: { EODB_OPENCODE_SERVICE: '/tmp/named.json' }, cwd: '/tmp/work', home: '/home/x' });
  assert.equal(files[0], '/tmp/named.json');
  assert.ok(files.includes('/tmp/work/service.json'));
  assert.ok(files.some((f) => f.endsWith(path.join('opencode', 'service.json'))));
  assert.equal(bundledBinary({ env: { EODB_OPENCODE_BIN: '/opt/oc' } }), '/opt/oc');
});

test('a server on another machine is refused unless it is encrypted: the prompts would be readable on the way', async () => {
  await assert.rejects(() => resolveOc({ env: { EODB_OPENCODE_URL: 'http://10.0.0.5:4096' }, cwd: tmp('oc-plain-'), home: tmp('oc-plain-home-') }), /not encrypted/);
  const oc = await resolveOc({ env: { EODB_OPENCODE_URL: 'https://pocket.example', EODB_OPENCODE_PASSWORD: 'pw' }, cwd: tmp('oc-https-'), home: tmp('oc-https-home-') });
  assert.equal(oc.url, 'https://pocket.example');
});

test('a device in the pocket is preferred over an address named here, and over this computer', async () => {
  const oc = await resolveOc({ env: { EODB_OPENCODE_POCKET: 'https://pocket.example/', EODB_OPENCODE_URL: 'http://127.0.0.1:4096' }, cwd: tmp('oc-pocket-'), home: tmp('oc-pocket-home-') });
  assert.equal(oc.url, 'https://pocket.example');
  assert.equal(oc.source, 'EODB_OPENCODE_POCKET');
});

test('an .onion pocket device counts as encrypted; a plain one does not', async () => {
  const onion = await resolveOc({ env: { EODB_OPENCODE_POCKET: 'http://abc123.onion' }, cwd: tmp('oc-onion-'), home: tmp('oc-onion-home-') });
  assert.equal(onion.url, 'http://abc123.onion');
  await assert.rejects(() => resolveOc({ env: { EODB_OPENCODE_POCKET: 'http://192.168.1.9:4096' }, cwd: tmp('oc-lan-'), home: tmp('oc-lan-home-') }), /not encrypted/);
});


test('stopping the bundled copy stops the server it started, not just the launcher', async (t) => {
  const dir = tmp('oc-tree-');
  const live = await serve('pw-tree');
  t.after(() => shut(live.s));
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
  const oc = await startBundled({ env: { EODB_OPENCODE_BIN: bin }, home: dir, waitMs: 5000 });
  assert.equal(oc.source, 'bundled');
  const forked = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(forked > 0);
  oc.stop();
  let gone = false;
  for (let i = 0; i < 60 && !gone; i++) { await new Promise((r) => setTimeout(r, 50)); try { process.kill(forked, 0); } catch { gone = true; } }
  assert.equal(gone, true, 'the server it started went with it');
});

