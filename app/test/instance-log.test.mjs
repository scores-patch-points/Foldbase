// one instance, one log of what its helpers do, and the log is a pharos
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import * as core from '../vendor/pharos/core.mjs';
import { KINDS, kindOf, logDir } from '../instance-log.mjs';

const SERVE = fileURLToPath(new URL('../serve.mjs', import.meta.url));
const KEY = 'instance-log-test-key';
const freePort = async () => { const s = net.createServer().listen(0, '127.0.0.1'); await once(s, 'listening'); const p = s.address().port; s.close(); return p; };
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-instance-' + n + '-'));
function read(dir) {
  core.configure({ cells: JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')) });
  if (!fs.existsSync(dir)) return [];
  const at = (n) => path.join(dir, n);
  const store = { id: 'test:' + dir + ':' + Math.random(), dir, ensure() {}, list: () => fs.readdirSync(dir).filter((f) => f.endsWith('.phr')).sort(),
    stat(n) { const s = fs.statSync(at(n)); return { size: s.size, gen: s.ino, stamp: s.mtimeMs }; }, read: (n, a, b) => new Uint8Array(fs.readFileSync(at(n)).subarray(a, b)), append() { throw new Error('reading only'); } };
  return core.entries(core.open('foldbase', { writer: 'test', store, frame: false }));
}
async function instance(name) {
  const home = tmp(name), port = await freePort();
  const env = { ...process.env, FOLDBASE_HOME: home, EODB_BRIDGE_TOKEN: KEY, EODB_OPENCODE_URL: 'http://127.0.0.1:1', EODB_MAIL_USER: '', EODB_MAIL_PASS: '' };
  delete env.PHAROS; delete env.PHAROS_HOME;
  const proc = spawn(process.execPath, [SERVE, String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; proc.stdout.on('data', (d) => { out += d; });
  for (let i = 0; !out.includes("this instance's log:"); i++) { if (i > 200 || proc.exitCode !== null) throw new Error('did not start with a log: ' + out); await new Promise((r) => setTimeout(r, 100)); }
  const ask = (p, body, key = KEY) => fetch('http://127.0.0.1:' + port + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body) }).then(async (r) => { await r.arrayBuffer(); return r.status; });
  return { dir: path.join(home, 'log'), ask, stop: async () => { proc.kill(); await once(proc, 'exit'); } };
}
const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
const acts = (dir) => read(dir).filter((e) => Object.hasOwn(KINDS, e.kind));

test('where the log is: in the instance\'s folder, or where it is handed', () => {
  assert.equal(logDir({ FOLDBASE_HOME: '/x/a' }), path.resolve('/x/a/log'));
  assert.equal(logDir({ FOLDBASE_HOME: '/x/a', PHAROS: '/y/log' }), path.resolve('/y/log'));
});

test('only acts are written: asking whether a helper is there is not one', () => {
  assert.equal(kindOf('POST', '/mail/send'), 'foldbase.mail.sent');
  assert.equal(kindOf('POST', '/panini/read'), 'foldbase.read');
  assert.equal(kindOf('GET', '/panini/state'), null);
  assert.equal(kindOf('GET', '/oc/event'), null);
  assert.equal(kindOf('GET', '/search/state'), null);
});

test('an instance has its pharos from the moment it starts: a frame, its kinds, and what it is', async () => {
  const a = await instance('new');
  await a.stop();
  const es = read(a.dir);
  assert.ok(es.some((e) => e.kind === 'frame'));
  const kinds = new Map(es.filter((e) => e.kind === 'kind').map((e) => [e.body.name, e.body]));
  for (const [name, [cell, why]] of Object.entries(KINDS)) assert.deepEqual(kinds.get(name), { name, cell, why });
  assert.deepEqual(es.find((e) => e.kind === 'holon').body.out, Object.keys(KINDS));
});

test('two instances keep two logs, each with only its own acts, and none of what was in them', async () => {
  const [a, b] = await Promise.all([instance('a'), instance('b')]);
  try {
    await a.ask('/tts/speak', { provider: 'nobody', text: 'Harold is the name of my cat' });
    await b.ask('/mail/send', { to: 'maude@example.invalid', subject: 'Maude is my dog' });
    await until(() => acts(a.dir).length && acts(b.dir).length);
  } finally { await Promise.all([a.stop(), b.stop()]); }
  assert.deepEqual(acts(a.dir).map((e) => e.kind), ['foldbase.spoke']);
  assert.deepEqual(acts(b.dir).map((e) => e.kind), ['foldbase.mail.sent']);
  assert.equal(typeof acts(b.dir)[0].body.status, 'number');
  const said = JSON.stringify([read(a.dir), read(b.dir)]);
  for (const secret of ['Harold', 'Maude', 'maude@', KEY]) assert.ok(!said.includes(secret), secret);
});

test('a request refused at the door is not written', async () => {
  const a = await instance('door');
  try {
    assert.equal(await a.ask('/mail/send', { to: 'x', subject: 'y' }, 'the wrong key'), 401);
    await a.ask('/tts/speak', { provider: 'nobody', text: 'hello' });
    await until(() => acts(a.dir).length);
  } finally { await a.stop(); }
  assert.deepEqual(acts(a.dir).map((e) => e.kind), ['foldbase.spoke']);
});
