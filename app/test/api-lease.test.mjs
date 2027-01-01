// On a lease, EVERY route of the HTTP API either applies the lease or is refused. The routes are read from ROUTES, so a new one is tried too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ROUTES, apiServer } from '../connect/api.mjs';
import { Session } from '../connect/session.mjs';
import { run as cli } from '../connect/cli.mjs';
import { ask } from './_words.mjs';
import { shape } from './_eot.mjs';
import { grant } from '../keys/def-pattern/agent-lease.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-api-lease-'));
const closers = [];
after(async () => { for (const close of closers.reverse()) await close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const ANN = 'ann.private@example.test', token = 'agent-token-0123456789', auth = { authorization: `Bearer ${token}` };
const leaseFile = path.join(tmp, 'lease.jsonl');
fs.writeFileSync(leaseFile, JSON.stringify(grant({ agent: 'x', purpose: 'count', mode: 'gated', tools: [] }, { expires: Date.now() + 3600e3 })) + '\n');

test('every route applies the lease or is refused', async () => {
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  closers.push(() => space.close());
  space.landTable({ name: 'People', columns: ['email'], rows: [{ email: ANN }], ws: 'w1' });
  space.append('auto-trigger+', { type: 'webhook', path: 'hook-path' });
  const server = apiServer(Session.around(space, { leaseFile }), { token });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => { server.closeAllConnections(); server.close(); });
  const ask = async (method, p) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: auth, body: method === 'GET' ? undefined : JSON.stringify({ sql: 'SELECT * FROM People', name: 'People', rows: [{ email: 'x' }] }) });
    return { status: res.status, text: await res.text() };
  };
  const events = () => space.view().length, before = events();

  const overview = await ask('GET', '/api/overview');
  assert.equal(overview.status, 200, overview.text);
  const handle = shape(JSON.parse(overview.text)).tables[0].name;
  const rows = await ask('GET', `/api/tables/${encodeURIComponent(handle)}`);
  assert.equal(rows.status, 200, rows.text);
  assert.ok(!rows.text.includes(ANN) && shape(JSON.parse(rows.text)).rows.length === 1);

  const answers = new Set(['GET /health', 'GET /openapi.json', 'GET /api/overview']);
  for (const r of ROUTES) {
    const name = `${r.method} ${r.path}`, p = r.path.replace(/\{[^}]+\}/g, 'People') + (name === 'GET /api/overview' || name === 'GET /api/tables/{table}' ? '' : '?sql=SELECT%20*%20FROM%20People&q=ann&format=csv&name=a.txt');
    const got = await ask(r.method, p);
    assert.ok(!got.text.includes(ANN), `${name} gave the address`);
    if (answers.has(name)) assert.equal(got.status, 200, name);
    // a real table name is not a handle, so the leased table route finds nothing
    else assert.equal(got.status, name === 'GET /api/tables/{table}' ? 404 : 403, `${name}: ${got.text}`);
  }
  assert.equal((await ask('POST', '/webhook/hook-path')).status, 403);
  assert.equal(events(), before, 'nothing was written');
});

test('server.mjs gives nothing out raw, whatever token its settings hold', async () => {
  const child = spawn(process.execPath, [path.join(here, '..', 'server.mjs'), '--dir', path.join(tmp, 'srv'), '--passphrase', 'p', '--port', '0'], { env: { ...process.env, FOLDBASE_TOKEN: token } });
  closers.push(() => child.kill());
  const base = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (c) => { out += c; const m = /http:\/\/127\.0\.0\.1:\d+/.exec(out); if (m) resolve(m[0]); });
    child.on('exit', () => reject(new Error(`server.mjs stopped: ${out}`)));
  });
  assert.equal((await fetch(`${base}/api/export.json`, { headers: auth })).status, 401);
});

test('foldbase serve has no --webdav and no --no-auth', async () => {
  await assert.rejects(cli(['serve', '--webdav', '--port', '0', '--dir', path.join(tmp, 'dav')], { env: {}, out: () => {} }), /no option --webdav/);
  await assert.rejects(cli(['serve', '--no-auth', '--port', '0', '--dir', path.join(tmp, 'dav')], { env: {}, ask, out: () => {} }), /--no-auth is gone/);
});
