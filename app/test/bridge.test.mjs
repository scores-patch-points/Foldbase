// serve.mjs's OpenCode and mail bridges act with this computer's own passwords, so only the app served from it may use them. A browser sends no Origin with
// a plain GET (an image, a script, a link), which once let any web page make them act.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const reached = [];
const opencode = http.createServer((req, res) => { reached.push(req.url); res.end('{}'); });
let server, port;
after(() => { for (const s of [server, opencode]) { s?.closeAllConnections(); s?.close(); } });

const ask = (path, headers) => new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end(); });

test('another web page cannot make the bridges act, with or without an Origin; the app\'s own requests still pass', async () => {
  await new Promise((r) => opencode.listen(0, '127.0.0.1', r));
  process.env.EODB_OPENCODE_URL = `http://127.0.0.1:${opencode.address().port}`;
  ({ server } = await import('../serve.mjs'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  const host = `127.0.0.1:${port}`;

  for (const site of ['cross-site', 'same-site']) for (const path of ['/oc/session', '/mail/fetch']) assert.equal(await ask(path, { host, 'sec-fetch-site': site }), 403, `${site} ${path}`);
  assert.equal(await ask('/oc/session', { host, origin: 'https://evil.example' }), 403);
  assert.deepEqual(reached, []);

  // the app itself (same origin), a person typing the address (none), and a program (no such header)
  for (const headers of [{ host, 'sec-fetch-site': 'same-origin' }, { host, 'sec-fetch-site': 'same-origin', origin: `http://${host}` }, { host, 'sec-fetch-site': 'none' }, { host }]) assert.equal(await ask('/oc/session', headers), 200, JSON.stringify(headers));
  assert.equal(reached.length, 4);
  // the page and the relay are for everyone, as before
  assert.equal(await ask('/health', { host, 'sec-fetch-site': 'cross-site' }), 200);

  // a sender that is not this computer
  const status = await new Promise((resolve) => server.emit('request', { method: 'GET', url: '/oc/session', headers: { host }, socket: { remoteAddress: '192.0.2.10' } }, { writeHead: resolve, end() {} }));
  assert.equal(status, 403);
});
