// opencode.mjs: the browser driver against a real HTTP+SSE server at /oc with a key (a mock standing in for a Foldbase and its OpenCode).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { info, createSession, prompt, chat, listSessions } from '../opencode.mjs';

const USER = 'opencode', PASS = 'the-key';
const auth = (req) => req.headers.authorization === 'Bearer ' + PASS;
const sse = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

function server() {
  let prompted = false;
  const s = http.createServer((req, res) => {
    const u = new URL(req.url.replace('/oc/', '/'), 'http://x');
    if (!auth(req)) { res.writeHead(401); return res.end(JSON.stringify({ _tag: 'UnauthorizedError', message: 'Authentication required' })); }
    if (u.pathname === '/api/info') return res.end(JSON.stringify({ version: '2.0.29' }));
    if (u.pathname === '/api/session' && req.method === 'POST') return res.end(JSON.stringify({ id: 'sess1' }));
    if (u.pathname === '/api/session/sess1/prompt' && req.method === 'POST') { prompted = true; res.end(JSON.stringify({})); return; }
    if (u.pathname === '/api/event') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, { type: 'server.connected', data: {} });
      const iv = setInterval(() => {
        if (!prompted) return;
        clearInterval(iv);
        sse(res, { type: 'session.text.delta', data: { sessionID: 'sess1', assistantMessageID: 'm1', ordinal: 0, delta: 'Hello' } });
        sse(res, { type: 'session.text.delta', data: { sessionID: 'sess1', assistantMessageID: 'm1', ordinal: 1, delta: ' world' } });
        sse(res, { type: 'session.idle', data: { sessionID: 'sess1' } });
        res.end();
      }, 10);
      res.on('close', () => clearInterval(iv));
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s)));
}
const shutdown = (s) => { s.closeAllConnections ? s.closeAllConnections() : null; return new Promise((r) => s.close(r)); };

test('auth, createSession and prompt round-trip', async () => {
  const s = await server();
  const cfg = { url: `http://127.0.0.1:${s.address().port}/oc`, username: USER, password: PASS };
  const i = await info(cfg);
  assert.equal(i.version, '2.0.29');
  const sess = await createSession(cfg, { cwd: '.' });
  assert.equal(sess.id, 'sess1');
  await prompt(cfg, 'sess1', 'hi');
  await shutdown(s);
});

test('chat() streams text deltas for the session and resolves on idle', async () => {
  const s = await server();
  const cfg = { url: `http://127.0.0.1:${s.address().port}/oc`, username: USER, password: PASS };
  const deltas = [];
  const r = await chat(cfg, 'sess1', 'say hi', { onDelta: (d) => deltas.push(d) });
  assert.equal(r.text, 'Hello world');
  assert.equal(r.sessionId, 'sess1');
  assert.deepEqual(deltas, ['Hello', ' world']);
  await shutdown(s);
});

test('wrong password is rejected', async () => {
  const s = await server();
  const cfg = { url: `http://127.0.0.1:${s.address().port}/oc`, username: USER, password: 'nope' };
  await assert.rejects(createSession(cfg, { cwd: '.' }), /Authentication required/);
  await shutdown(s);
});

test('a plain address on another machine is refused before anything is sent, whoever the caller is', async (t) => {
  let asked = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => { asked++; return { ok: true, status: 200, json: async () => ({}) }; };
  t.after(() => { globalThis.fetch = real; });
  const plain = { url: 'http://10.0.0.5:8852/oc', username: 'opencode', password: 'pw' };
  for (const go of [
    () => info(plain),
    () => createSession(plain),
    () => prompt(plain, 's', 'hi'),
    () => listSessions(plain),
  ]) await assert.rejects(go, /not encrypted/);
  assert.equal(asked, 0, 'nothing left this computer');
});

test('only a Foldbase\'s own OpenCode is asked: any other address is refused before anything is sent', async (t) => {
  const seen = [], real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push([url, init.headers.Authorization]); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  t.after(() => { globalThis.fetch = real; });
  for (const url of ['http://127.0.0.1:4096', 'https://pocket.example', 'http://127.0.0.1:4096/?x=/oc', 'http://127.0.0.1:4096/#/oc']) for (const go of [() => info({ url }), () => createSession({ url }), () => prompt({ url }, 's', 'hi'), () => info({ url, bridge: true })]) await assert.rejects(go, /not a Foldbase's own OpenCode/, url);
  assert.equal(seen.length, 0);
  for (const url of ['http://127.0.0.1:8852/oc', 'https://pocket.example/oc', 'http://abc.onion/oc/']) await info({ url, password: 'k' });
  assert.deepEqual(seen.map((x) => x[1]), ['Bearer k', 'Bearer k', 'Bearer k']);
  assert.equal(seen[1][0], 'https://pocket.example/oc/api/info');
});
