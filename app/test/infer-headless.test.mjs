// `node app/headless.mjs --infer` as a real process: it joins a space over a real relay, finds a (stand-in) Ollama on its own computer, says what it serves,
// and answers a device that asks. The model is a stub HTTP server speaking Ollama's two calls, so this proves the wiring, not any model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { ask, serving, recordAsks } from '../infer.mjs';
import { run } from '../connect/cli.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const headless = path.join(here, '..', 'headless.mjs');
const cleanup = []; recordAsks(() => {});
test.after(async () => { for (const f of cleanup.reverse()) { try { await f(); } catch { /* already gone */ } } });

/** a stand-in Ollama: /api/tags and /api/chat, remembering what it was asked */
async function stubOllama() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'stub:1b' }, { name: 'other:7b' }] }));
      if (req.url === '/api/chat') { const j = JSON.parse(body); seen.push(j); return res.end(JSON.stringify({ message: { role: 'assistant', content: `stub says: ${j.messages.at(-1).content}` } })); }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); cleanup.push(() => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen };
}

test('a headless node started with --infer serves a model to another device of the space', async () => {
  const relay = await startRelay({ port: 0 }); cleanup.push(() => relay.close());
  const ollama = await stubOllama();
  const A = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); cleanup.push(() => A.close());
  const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-infer-')); cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [headless, '--dir', dir, '--join', link, '--infer', '--infer-url', ollama.url, '--infer-model', 'stub:1b', '--infer-ms', '100', '--syncMs', '200'],
    { env: { ...process.env, EODB_PASSPHRASE: 'test-passphrase' }, stdio: ['ignore', 'pipe', 'pipe'] });
  cleanup.push(() => { child.kill('SIGKILL'); });
  let out = '', err = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });

  // the node says what it serves: its own runtime's list, not anything it was told by the log
  const until = Date.now() + 60_000;
  while (Date.now() < until && !serving(A).length) { await A.syncOnce(); await new Promise((r) => setTimeout(r, 200)); }
  assert.ok(serving(A).length, `the node never said it serves a model.\nstdout: ${out}\nstderr: ${err}`);
  assert.deepEqual(serving(A)[0].models, ['other:7b', 'stub:1b']);
  assert.equal(serving(A)[0].def, 'stub:1b');

  await assert.rejects(ask(A, { prompt: 'ping', waitMs: 500 }), /no device of yours/, 'a device that came by a link is not taken to be the person\'s');
  A.trustsDevice = () => true;   // the person compared its code and said it is theirs
  const got = await ask(A, { prompt: 'ping', system: 'be short', waitMs: 30_000, pollMs: 100 });
  assert.equal(got.text, 'stub says: ping');
  assert.equal(got.model, 'stub:1b');
  assert.deepEqual(ollama.seen[0].messages, [{ role: 'system', content: 'be short' }, { role: 'user', content: 'ping' }]);
  for (let i = 0; i < 100 && !out.includes('"served"'); i++) await new Promise((r) => setTimeout(r, 100));   // the node says so after the answer has gone
  assert.ok(/"served":\[\{"req"/.test(out), `the node reported serving it: ${out}`);   // regex-ok: a line of JSON we wrote, not language
  // the node wrote it down, and the person can read that later
  await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });
  const got2 = []; await run(['audit', '--dir', dir], { env: {}, out: (v) => got2.push(v), ask: async () => 'test-passphrase' });
  assert.match(got2[0], /stub:1b {2}this device {2}ask/); assert.match(got2.at(-1), /1 of 1 rows\. The record is whole/);
});
