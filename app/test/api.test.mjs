// The HTTP API: who it answers and who it refuses, and the whole app driven through it with no browser, using the real `foldbase` command against a local
// relay and a local inbox server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { createServer } from '../server.mjs';
import { startRelay } from '../relay.mjs';
import { serve as startInbox } from '../inbox/server.mjs';
import { sealReply, randomHex } from '../forms.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'connect', 'cli.mjs');
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-api-'));
const closers = [];
after(async () => { for (const close of closers.reverse()) await close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** one request on its own connection, with exactly the headers given (fetch would not let a test set Host or Origin) */
function ask(port, { method = 'GET', path: p, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, agent: false }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => { const raw = Buffer.concat(parts); let json; try { json = JSON.parse(raw.toString()); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text: raw.toString(), json }); });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => { closers.push(() => { server.closeAllConnections(); server.close(); }); r(server.address().port); }));
async function local(options, ctx) {
  const space = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  closers.push(() => space.close());
  space.landTable({ name: 'Contracts', columns: ['vendor', 'amount'], rows: [{ vendor: 'Acme', amount: 1500 }], ws: 'w1' });
  const server = createServer(space, ctx, options), port = await listen(server);
  return { space, server, port, token: server.apiToken };
}
const rows = (space) => space.sql('SELECT vendor FROM Contracts').rows.length;

test('no token, a wrong token, another web page or a foreign host name get nothing', async () => {
  const { space, port, token } = await local({ write: true });
  const auth = { authorization: `Bearer ${token}` };
  assert.ok(token.length >= 32);
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: token }, { authorization: `Basic ${Buffer.from(`x:${token}`).toString('base64')}` }]) {
    for (const p of ['/api/tables', '/api/export.json', '/api/automations', '/api/nothing-here', `/api/tables?token=${token}`]) {
      const r = await ask(port, { path: p, headers });
      assert.equal(r.status, 401, `${p} ${JSON.stringify(headers)}`);
      assert.ok(!r.text.includes('Contracts') && !r.text.includes('Acme'));
    }
    assert.equal((await ask(port, { method: 'POST', path: '/api/tables/Contracts/rows', headers, body: JSON.stringify({ rows: [{ vendor: 'X' }] }) })).status, 401);
  }
  assert.equal((await ask(port, { path: '/api/tables', headers: auth })).status, 200);

  // another web page, token or not
  for (const origin of ['https://evil.example', 'null', 'http://localhost:3000', `http://127.0.0.1:${port}`]) {
    const r = await ask(port, { path: '/api/tables', headers: { ...auth, origin } });
    assert.equal(r.status, 403, origin);
    assert.equal(r.headers['access-control-allow-origin'], undefined);
    const preflight = await ask(port, { method: 'OPTIONS', path: '/api/tables', headers: { origin, 'access-control-request-method': 'GET' } });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  }
  for (const site of ['cross-site', 'same-site']) assert.equal((await ask(port, { path: '/api/tables', headers: { ...auth, 'sec-fetch-site': site } })).status, 403, site);

  // a web site pointing its own name here (DNS rebinding)
  for (const host of ['evil.example', 'evil.example:80', '127.0.0.1.evil.example', 'localhost.evil.example', 'user@localhost']) {
    for (const p of ['/api/tables', '/health', '/openapi.json']) assert.equal((await ask(port, { path: p, headers: { ...auth, host } })).status, 403, `${host} ${p}`);
  }
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, '192.168.1.20:8852', 'app.localhost']) assert.equal((await ask(port, { path: '/api/tables', headers: { ...auth, host } })).status, 200, host);
  assert.equal(rows(space), 1, 'nothing was written');
});

test('only the named origin and host name are added, and no answer ever says any origin', async () => {
  const { port, token } = await local({ allowOrigins: ['https://mine.example/'], allowHosts: ['base.example'] });
  const auth = { authorization: `Bearer ${token}` };
  const r = await ask(port, { path: '/api/tables', headers: { ...auth, origin: 'https://mine.example', host: 'base.example' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers['access-control-allow-origin'], 'https://mine.example');
  assert.equal(r.headers.vary, 'origin');
  const preflight = await ask(port, { method: 'OPTIONS', path: '/api/tables', headers: { origin: 'https://mine.example', 'access-control-request-method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-headers'], 'authorization, content-type');
  assert.equal((await ask(port, { path: '/api/tables', headers: { origin: 'https://mine.example' } })).status, 401, 'an allowed page still needs the token');
  for (const p of ['/health', '/openapi.json', '/api/tables']) assert.notEqual((await ask(port, { path: p, headers: auth })).headers['access-control-allow-origin'], '*');
});

test('without --write nothing can be changed, whatever the token; /openapi.json describes it all', async () => {
  const { space, port, token } = await local({});
  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const row = space.materialize().tables[0].rows[0].id;
  for (const [method, p, body] of [['POST', '/api/tables', { name: 'N', fields: [{ name: 'a' }] }], ['POST', '/api/tables/Contracts/fields', { fields: [{ name: 'b' }] }], ['POST', '/api/tables/Contracts/rows', { rows: [{ vendor: 'X' }] }], ['PATCH', `/api/tables/Contracts/rows/${row}`, { values: { vendor: 'X' } }], ['POST', '/api/documents', { title: 'N' }], ['POST', '/api/files', { name: 'n', text: 'n' }], ['POST', '/api/forms', { table: 'Contracts' }], ['POST', '/api/forms/collect', {}], ['POST', '/api/links', {}], ['POST', '/api/space', { name: 'N' }]]) {
    const r = await ask(port, { method, path: p, headers: auth, body: JSON.stringify(body) });
    assert.equal(r.status, 403, `${method} ${p}: ${r.text}`);
    assert.match(r.json.error, /changes are not allowed/);
  }
  const before = space.view().length;
  assert.equal((await ask(port, { path: '/api/convert?format=csv&table=Contracts', headers: auth })).status, 200);
  assert.equal(space.view().length, before, 'converting writes nothing either');
  assert.deepEqual(space.materialize().tables[0].rows.map((r) => Object.values(r.v)), [['Acme', 1500]]);
  assert.equal((await ask(port, { path: '/api/query?sql=nonsense', headers: auth })).status, 400);
  assert.equal((await ask(port, { path: '/api/tables/Nope', headers: auth })).status, 404);
  assert.equal((await ask(port, { method: 'DELETE', path: '/api/tables', headers: auth })).status, 405);

  const doc = (await ask(port, { path: '/openapi.json' })).json;
  assert.equal(doc.openapi, '3.1.0');
  assert.equal(doc.components.securitySchemes.token.scheme, 'bearer');
  for (const [p, methods] of Object.entries({ '/api/overview': ['get'], '/api/tables': ['get', 'post'], '/api/tables/{table}/rows': ['post'], '/api/tables/{table}/rows/{row_id}': ['patch'], '/api/documents': ['get', 'post'], '/api/files': ['get', 'post'], '/api/forms': ['get', 'post'], '/api/links': ['post'], '/webhook/{path}': ['post'] })) assert.deepEqual(Object.keys(doc.paths[p]).sort(), methods.sort(), p);
  assert.ok(!JSON.stringify(doc).includes('Contracts'), 'it says nothing about the space');
  for (const [p, item] of Object.entries(doc.paths)) for (const [m, op] of Object.entries(item)) { assert.ok(op.summary && op.responses[200], `${m} ${p}`); if (p.startsWith('/api/')) assert.deepEqual(op.security, [{ token: [] }], `${m} ${p}`); }
  assert.ok(!Object.values(doc.paths).some((item) => item.delete), 'nothing deletes');
});

test('--no-auth drops the token and nothing else', async () => {
  const { port } = await local({ auth: false });
  assert.equal((await ask(port, { path: '/api/tables' })).status, 200);
  assert.equal((await ask(port, { path: '/api/tables', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await ask(port, { path: '/api/tables', headers: { host: 'evil.example' } })).status, 403);
});

test('webhooks: no token, but only a path an automation listens on, never from a web page, and with the secret when one is set', async () => {
  const hook = (space) => { space.append('auto+', { name: 'in', nodes: [{ id: 'w', type: 'webhook', fields: {} }], edges: [] }); space.registerTrigger({ id: 'h1', auto: 'in', type: 'webhook', path: 'orders-9f2c' }); };
  const events = (space) => space.automationLog().filter((e) => e.op === 'auto-event+');

  const open = await local({});
  hook(open.space);
  const post = (port, p, headers = {}, body = '{"a":1}') => ask(port, { method: 'POST', path: p, headers, body });
  const taken = await post(open.port, '/webhook/orders-9f2c', { host: 'hooks.example', authorization: 'Bearer someone-elses-credential', cookie: 'session=abc', 'x-github-event': 'push' });
  assert.equal(taken.status, 200, 'an outside service reaches it under whatever name, with no token');
  assert.equal(taken.json.runs.length, 1);
  const stored = events(open.space)[0].body.headers;
  assert.equal(stored['x-github-event'], 'push');
  assert.ok(!stored.authorization && !stored.cookie, 'credentials are not kept in the space');
  assert.equal((await post(open.port, '/webhook/guess')).status, 404);
  assert.equal((await post(open.port, '/webhook/orders-9f2c', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(open.port, '/webhook/orders-9f2c', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await ask(open.port, { path: '/webhook/orders-9f2c' })).status, 405);
  assert.equal((await post(open.port, '/webhook/orders-9f2c', {}, 'x'.repeat(1024 * 1024 + 1))).status, 413);
  assert.equal(events(open.space).length, 1, 'only the good one was written');

  const kept = await local({ webhookSecret: 'shh-shared-secret' });
  hook(kept.space);
  for (const headers of [{}, { 'x-webhook-secret': 'wrong' }, { authorization: 'Bearer wrong' }, { 'x-hub-signature-256': 'sha256=00' }, { authorization: `Bearer ${kept.token}` }]) assert.equal((await post(kept.port, '/webhook/orders-9f2c', headers)).status, 401, JSON.stringify(headers));
  assert.equal((await post(kept.port, '/webhook/guess', {})).status, 401, 'without the secret, which paths exist is not said');
  assert.equal(events(kept.space).length, 0);
  for (const headers of [{ 'x-webhook-secret': 'shh-shared-secret' }, { authorization: 'Bearer shh-shared-secret' }, { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'shh-shared-secret').update('{"a":1}').digest('hex')}` }]) assert.equal((await post(kept.port, '/webhook/orders-9f2c', headers)).status, 200, JSON.stringify(headers));
  assert.ok(!JSON.stringify(events(kept.space).map((e) => e.body.headers)).includes('shh-shared-secret'));

  const off = await local({ webhooks: false });
  hook(off.space);
  assert.equal((await post(off.port, '/webhook/orders-9f2c')).status, 404);
  const any = await local({ webhookAnyPath: true });
  assert.equal((await post(any.port, '/webhook/anything')).status, 200);
});

/* ---- the whole run through the real command ---- */
const env = (more) => ({ PATH: process.env.PATH, HOME: tmp, ...more });
const cli = (args, more) => new Promise((resolve) => execFile(process.execPath, [CLI, ...args], { env: env(more), timeout: 90000 }, (error, stdout, stderr) => { let json; try { json = JSON.parse(stdout); } catch { /* words */ } resolve({ code: error ? error.code : 0, json, stdout, stderr }); }));
function serveCommand(args, more) {
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0', ...args], { env: env(more), stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => new Promise((r) => { if (child.exitCode !== null) return r(); child.on('exit', r); child.kill('SIGTERM'); });
  closers.push(stop);
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => { out += d; let said; try { said = JSON.parse(out); } catch { return; } resolve({ said, port: Number(new URL(said.listening).port), stop }); });
    child.on('exit', (code) => reject(new Error(`serve ended (${code}): ${err}`)));
  });
}
const client = (port, token) => async (method, p, body, headers = {}) => {
  const raw = Buffer.isBuffer(body);
  const r = await ask(port, { method, path: p, headers: { authorization: `Bearer ${token}`, ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  assert.equal(r.status, 200, `${method} ${p}: ${r.text}`);
  return r.json ?? r.text;
};
const pageAt = (url) => new Promise((resolve, reject) => http.get(url, { agent: false }, (res) => { const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve(Buffer.concat(parts).toString())); res.on('error', reject); }).on('error', reject));

test('from nothing through the API and the command: space, tables, rows, notes, files, a form, links, another computer, and cutting it off', async () => {
  const relay = await startRelay({ port: 0 }); closers.push(() => relay.close());
  const inbox = await startInbox({ datadir: path.join(tmp, 'inbox'), operatorToken: 'op-token' }); closers.push(() => inbox.close());
  const inboxUrl = `http://127.0.0.1:${inbox.port}`, dir = path.join(tmp, 'owner');

  const owner = await serveCommand(['--write', '--dir', dir], { FOLDBASE_RELAY: relay.url, FOLDBASE_INBOX_SERVER: inboxUrl, FOLDBASE_INBOX_TOKEN: 'op-token' });
  assert.equal(owner.said.changes_allowed, true);
  assert.match(owner.said.space, /none yet/);
  assert.equal(owner.said.token, path.join(dir, 'api-token'));
  assert.equal(fs.statSync(owner.said.token).mode & 0o077, 0, 'the token file is its owner\'s only');
  const api = client(owner.port, fs.readFileSync(owner.said.token, 'utf8').trim());

  assert.equal((await api('POST', '/api/space', { name: 'Allotment' })).created, 'Allotment');
  await api('POST', '/api/tables', { name: 'Beds', fields: [{ name: 'Bed' }, { name: 'Metres', type: 'number' }] });
  await api('POST', '/api/tables/Beds/fields', { fields: [{ name: 'Crop' }] });
  const added = await api('POST', '/api/tables/Beds/rows', { rows: [{ Bed: 'North', Metres: 4 }, { Bed: 'South', Metres: 6 }] });
  await api('PATCH', `/api/tables/Beds/rows/${added.row_ids[0]}`, { values: { Crop: 'leeks' } });
  const listed = await api('GET', '/api/tables/Beds');
  assert.deepEqual(listed.rows[0], { Bed: 'North', Metres: 4, Crop: 'leeks' });
  assert.deepEqual(listed.ids, added.row_ids);
  assert.deepEqual((await api('POST', '/api/query', { sql: 'SELECT Bed FROM Beds WHERE Metres > 5' })).rows, [{ Bed: 'South' }]);
  const note = await api('POST', '/api/documents', { title: 'Jobs', content: '- [ ] weed' });
  await api('POST', `/api/documents/${note.id}`, { content: '- [ ] water' });
  assert.equal((await api('GET', '/api/documents/Jobs')).text, '- [ ] weed\n- [ ] water');
  const bytes = Buffer.from([0, 1, 2, 250, 251]);
  const up = await api('POST', '/api/files?name=map.bin', bytes, { 'content-type': 'application/octet-stream' });
  assert.equal(up.size, 5);
  const down = await ask(owner.port, { path: `/api/files/${up.id}/content`, headers: { authorization: `Bearer ${fs.readFileSync(owner.said.token, 'utf8').trim()}` } });
  assert.equal(down.status, 200);
  assert.match(down.headers['content-disposition'], /^attachment; filename="map\.bin"/);
  const named = await api('POST', '/api/files', { name: 'Übersicht "計画".txt', text: 'x' });
  const header = (await ask(owner.port, { path: `/api/files/${named.id}/content`, headers: { authorization: `Bearer ${fs.readFileSync(owner.said.token, 'utf8').trim()}` } })).headers['content-disposition'];
  assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1]), 'Übersicht "計画".txt', 'the real name, in any script');
  await api('POST', '/api/files', { name: 'seed list.txt', text: 'leeks\nbeans\n' });
  assert.equal((await api('GET', '/api/files/seed%20list.txt')).text, 'leeks\nbeans\n');
  assert.equal((await api('GET', '/api/search?q=leeks')).total, 2);

  const form = await api('POST', '/api/forms', { table: 'Beds', fields: ['Bed', 'Crop'] });
  const page = await pageAt(form.web_address), at = page.lastIndexOf(')({"id":'), cfg = JSON.parse(page.slice(at + 2, page.indexOf(', async function sealReply', at)));
  const answers = Object.fromEntries(cfg.def.pages[0].elements.map((q) => [q.name, q.title === 'Bed' ? 'East' : 'chard']));
  assert.equal((await fetch(`${inboxUrl}${cfg.submit}`, { method: 'POST', headers: { 'content-type': 'application/x-foldbase-sealed' }, body: await sealReply(cfg.pub, cfg.id, { sid: randomHex(12), at: Date.now(), answers }) })).status, 201);
  assert.equal((await api('GET', '/api/forms')).forms[0].answers_waiting, 1);
  assert.equal((await api('POST', '/api/forms/collect', {})).added, 1);
  assert.deepEqual((await api('GET', '/api/query?sql=SELECT%20Crop%20FROM%20Beds%20WHERE%20Bed%20%3D%20%27East%27')).rows, [{ Crop: 'chard' }]);

  const view = await api('POST', '/api/links', {});
  assert.equal(view.access, 'view');
  // asking for a link cannot add a server to a space already shared
  const added2 = await ask(owner.port, { method: 'POST', path: '/api/links', headers: { authorization: `Bearer ${fs.readFileSync(owner.said.token, 'utf8').trim()}` }, body: JSON.stringify({ relay: 'https://elsewhere.example' }) });
  assert.equal(added2.status, 409);
  assert.match(added2.json.error, /already shared/);
  assert.equal((await api('POST', '/api/links', { relay: relay.url })).access, 'view', 'naming the relay it already uses is fine');

  // another computer, joined by that link through the command; it reads and cannot change
  const other = { FOLDBASE_LINK: view.link };
  const status = await cli(['status'], other);
  assert.equal(status.code, 0, status.stderr);
  assert.deepEqual([status.json.name, status.json.made_here, status.json.changes_allowed], ['Allotment', false, false]);
  const refused = await cli(['call', 'add_rows', '{"table":"Beds","rows":[{"Bed":"West"}]}', '--write'], other);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /view-only/);
  assert.equal((await cli(['call', 'query', '{"sql":"SELECT COUNT(*) AS n FROM Beds"}'], other)).json.rows[0][0], 3);
  assert.match((await cli(['devices'], other)).stderr, /only the computer or device that made/);
  await owner.stop();

  // the maker, from the command: list the devices and cut that one off
  const listedDevices = (await cli(['devices', '--dir', dir])).json.devices;
  assert.equal(listedDevices.length, 1);
  assert.equal(listedDevices[0].access, 'view only');
  assert.match((await cli(['cut-off', listedDevices[0].id, '--dir', dir])).stderr, /changes are not allowed/);
  const cut = await cli(['cut-off', listedDevices[0].id, '--write', '--dir', dir]);
  assert.equal(cut.code, 0, cut.stderr);
  assert.equal(cut.json.still_linked, 0);
  assert.equal((await cli(['call', 'add_rows', '{"table":"Beds","rows":[{"Bed":"After"}]}', '--write', '--dir', dir])).code, 0);
  const afterwards = await cli(['call', 'query', '{"table":"Beds"}'], other);
  assert.equal(afterwards.code, 1);
  assert.match(afterwards.stderr, /cut this connection off/);
});

test('server.mjs answers only this computer unless asked, and makes and keeps its token', async () => {
  const dir = path.join(tmp, 'plain-server');
  const child = spawn(process.execPath, [path.join(here, '..', 'server.mjs'), '--dir', dir, '--passphrase', 'pw-for-this-test', '--port', '0'], { env: env({}), stdio: ['ignore', 'pipe', 'pipe'] });
  closers.push(() => new Promise((r) => { if (child.exitCode !== null) return r(); child.on('exit', r); child.kill('SIGTERM'); }));
  const line = await new Promise((resolve, reject) => { let out = ''; child.stdout.on('data', (d) => { out += d; const found = out.split('\n').find((l) => l.startsWith('eodb projection server')); if (found) resolve(found); }); child.on('exit', (c) => reject(new Error(`ended ${c}`))); });
  const url = new URL(line.split(' ')[4]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(line, /read-only/);
  const token = fs.readFileSync(path.join(dir, 'api-token'), 'utf8').trim();
  assert.equal((await ask(Number(url.port), { path: '/api/tables' })).status, 401);
  assert.equal((await ask(Number(url.port), { path: '/api/tables', headers: { authorization: `Bearer ${token}` } })).status, 200);
  const outward = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal);
  if (outward) await assert.rejects(new Promise((resolve, reject) => { const req = http.request({ host: outward.address, port: Number(url.port), path: '/health', agent: false, timeout: 3000 }, resolve); req.on('error', reject); req.on('timeout', () => req.destroy(new Error('no answer'))); req.end(); }), 'not on the network address');
});
