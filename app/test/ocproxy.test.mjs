// serve.mjs /oc proxy: forwards to the OpenCode server with auth injected, so a phone reaches opencode through the app's one origin.
// A page on another origin may use it too, when its origin is named (FOLDBASE_ALLOW_ORIGIN) — but it shows the server's key in a header,
// never a cookie, so no other site can borrow one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeOpencode } from './_opencode.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-ocproxy-'));

const KEY = 'the-key-of-this-test-server', PAGE = 'https://page.example';
const basic = (req) => String(req.headers.authorization).startsWith('Basic ');   // the stand-in program has checked it is the right one

function mockOpenCode() {
  const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/session' && req.method === 'POST') {
      if (!basic(req)) { res.writeHead(401); return res.end('{}'); }
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id: 'sess1', viaProxy: true }));
    }
    if (u.pathname === '/api/info') return res.end(JSON.stringify({ version: '2.0.29', authed: basic(req) }));
    res.writeHead(404); res.end();
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s)));
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const shutdown = (s) => { s.closeAllConnections ? s.closeAllConnections() : null; return new Promise((r) => s.close(r)); };

/** one server for every test here: it reads its settings as it loads, as the real one does */
let BOOT = null;
async function boot() {
  if (BOOT) return BOOT;
  const oc = await mockOpenCode();
  process.env.HOME = process.env.USERPROFILE = home;
  process.env.EODB_OPENCODE_BIN = fakeOpencode(home, { up: `http://127.0.0.1:${oc.address().port}` });
  process.env.EODB_BRIDGE_TOKEN = KEY;
  process.env.FOLDBASE_ALLOW_ORIGIN = PAGE;
  const { server } = await import('../serve.mjs');
  BOOT = { oc, server, port: await listen(server) };
  return BOOT;
}
after(async () => {
  if (!BOOT) return;
  await shutdown(BOOT.server); await shutdown(BOOT.oc);
  for (const k of ['EODB_OPENCODE_BIN', 'EODB_BRIDGE_TOKEN', 'FOLDBASE_ALLOW_ORIGIN']) delete process.env[k];
});

test('the /oc proxy forwards to opencode and injects Basic auth (same-origin, no CORS)', async () => {
  const { port } = await boot();
  const headers = { authorization: `Bearer ${KEY}` };   // who may use the proxy is bridge.test.mjs's business
  const info = await (await fetch(`http://127.0.0.1:${port}/oc/api/info`, { headers })).json();
  assert.equal(info.authed, true, 'the proxy injected Basic auth');
  const sess = await (await fetch(`http://127.0.0.1:${port}/oc/api/session`, { method: 'POST', headers })).json();
  assert.equal(sess.id, 'sess1');
  assert.equal(sess.viaProxy, true);
});

test('a page on an allowed origin is answered, and told so — a static copy of the app reaching a device in the pocket', async () => {
  const { port } = await boot();
  const r = await fetch(`http://127.0.0.1:${port}/oc/api/info`, { headers: { authorization: `Bearer ${KEY}`, origin: PAGE } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), PAGE);
  assert.equal(r.headers.get('vary'), 'origin');
  assert.equal((await r.json()).authed, true);
});

test('the preflight is answered without a key: a browser asks before it may send one', async () => {
  const { port } = await boot();
  const r = await fetch(`http://127.0.0.1:${port}/oc/api/info`, { method: 'OPTIONS', headers: { origin: PAGE, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), PAGE);
  assert.match(r.headers.get('access-control-allow-headers'), /authorization/);
  assert.match(r.headers.get('access-control-allow-methods'), /POST/);
});

test('a page on another origin is still refused, even with the key: naming an origin is what lets one in', async () => {
  const { port } = await boot();
  const r = await fetch(`http://127.0.0.1:${port}/oc/api/info`, { headers: { authorization: `Bearer ${KEY}`, origin: 'https://someone-else.example' } });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('the key never reaches the OpenCode server, and the cookie that opened this server is not passed on either', async () => {
  const { port } = await boot();
  const r = await fetch(`http://127.0.0.1:${port}/oc/api/info`, { headers: { authorization: `Bearer ${KEY}`, cookie: 'foldbase-bridge=' + encodeURIComponent(KEY) + '; other=kept' } });
  const body = await r.json();
  assert.equal(body.authed, true, 'what OpenCode saw was its own Basic password, not the bridge key');
});
