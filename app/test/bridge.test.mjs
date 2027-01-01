// serve.mjs's OpenCode and mail bridges act with this computer's own passwords. Who may use them is decided by a key, never by where a request seems to
// come from: anything on the computer that forwards to the port makes a stranger look like the computer itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-bridge-'));
// before serve.mjs is loaded: it reads its settings as it loads, and keeps its key under HOME
process.env.HOME = process.env.USERPROFILE = home;
for (const k of Object.keys(process.env)) if (k.startsWith('EODB_') || k.startsWith('FOLDBASE_')) delete process.env[k];

const closers = [], children = [];
after(async () => { for (const c of children) c.kill('SIGKILL'); for (const close of closers) await close(); fs.rmSync(home, { recursive: true, force: true }); });
const listen = async (server) => { const open = new Set(); server.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { for (const s of open) s.destroy(); server.close(r); })); return server.address().port; };
/** a server that records what reaches it */
const recorder = async (body = '{}') => { const seen = []; const port = await listen(http.createServer((q, r) => { seen.push({ url: q.url, headers: q.headers }); r.end(body); })); return { port, seen, url: `http://127.0.0.1:${port}` }; };
/** what ssh -R, a raw TCP tunnel or an onion service does: the stranger's bytes, unchanged, arriving from this computer */
const forwarder = (to) => listen(net.createServer((outside) => { const inside = net.connect(to, '127.0.0.1'); outside.pipe(inside).pipe(outside); outside.on('error', () => inside.destroy()); inside.on('error', () => outside.destroy()); }));
const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers, agent: false }, (res) => { let text = ''; res.setEncoding('utf8'); res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text })); });
  req.on('error', reject); req.end(body);
});

const opencode = await recorder();
process.env.EODB_OPENCODE_URL = opencode.url;
process.env.EODB_OPENCODE_PASSWORD = 'this-computers-password';
const { server } = await import('../serve.mjs');
const port = await listen(server);
const host = `127.0.0.1:${port}`;
const keyFile = path.join(home, '.foldbase', 'bridge-token');
const key = () => fs.readFileSync(keyFile, 'utf8').trim();
const withKey = () => ({ cookie: `foldbase-bridge=${key()}` });

test('a stranger who comes through a forwarder on this computer gets neither bridge, whatever he says about himself', async () => {
  const outside = await forwarder(port);
  const claims = [
    { host },
    { host: 'localhost' },
    { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' },
    { host, 'sec-fetch-site': 'none' },
    { host, authorization: 'Bearer guessed-at-the-key' },
    { host, cookie: 'foldbase-bridge=guessed-at-the-key' },
    { host, cookie: 'foldbase-bridge=%zz' },
    { host, authorization: `Basic ${Buffer.from('opencode:this-computers-password').toString('base64')}` },
  ];
  for (const headers of claims) {
    for (const [p, method] of [['/oc/api/session', 'GET'], ['/oc/api/session', 'POST'], ['/mail/fetch', 'GET'], ['/mail/send', 'POST'], ['/pair/bridge', 'POST']]) {
      const r = await ask(outside, p, { method, headers });
      assert.equal(r.status, 401, `${method} ${p} ${JSON.stringify(headers)}`);
      assert.ok(!r.headers['set-cookie'] && !r.headers['access-control-allow-origin']);
    }
  }
  assert.deepEqual(opencode.seen, [], 'OpenCode was never called with this computer\'s password');
  // the page and the relay are for everyone, as before
  assert.equal((await ask(outside, '/health', { headers: { host } })).status, 200);
  assert.equal((await ask(outside, '/', { headers: { host } })).status, 200);
  assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'the key is readable by this user only');
  assert.ok(key().length >= 32);
});

test('a browser given the key once uses both bridges as before, and what they forward to never sees the key', async () => {
  const page = await ask(port, '/pair/bridge', { headers: { host } });
  assert.equal(page.status, 200);
  assert.ok(!page.text.includes(key()), 'the page holds no secret');
  assert.ok(page.headers['content-security-policy'].includes("frame-ancestors 'none'"));

  // the page's own script, with the key in the address after #, as the link serve.mjs prints has it
  const elements = new Map(), at = (id) => elements.get(id) || elements.set(id, { hidden: true, textContent: '' }).get(id);
  let jar = [], shown = '/pair/bridge#';
  vm.runInNewContext(page.text.split('<script')[1].split('</script>')[0].split('">').slice(1).join('">'), {
    document: { getElementById: at }, location: { hash: `#${key()}`, pathname: '/pair/bridge' }, history: { replaceState: (a, b, url) => { shown = url; } }, decodeURIComponent,
    fetch: async (p, o) => { const r = await fetch(`http://${host}${p}`, o); jar = r.headers.getSetCookie(); return r; },
  });
  for (let i = 0; i < 200 && !at('say').textContent; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(at('say').textContent, 'This browser can now use mail, OpenCode and the terminal here.');
  assert.equal(shown, '/pair/bridge', 'the key does not stay in the address');
  assert.equal(at('go').hidden, false);
  assert.deepEqual(jar.map((c) => c.split('; ')[1]).filter((p) => p !== 'Path=/prepare'), ['Path=/oc', 'Path=/mail', 'Path=/tts', 'Path=/panini', 'Path=/elinor', 'Path=/reader', 'Path=/search', 'Path=/canon', 'Path=/scan', 'Path=/vlc', 'Path=/box', 'Path=/ai-record', 'Path=/term'], 'the key is sent only with the bridges\' own addresses, the voice among them');
  for (const c of jar) assert.ok(c.includes('; HttpOnly; SameSite=Strict') && !c.includes('Secure'), c);

  // what the browser then sends by itself
  const cookie = `${jar[0].split(';')[0]}; eodb-api=the-key-of-another-server; other=1`;   // a browser sends a host's cookies to every port on it
  const r = await ask(port, '/oc/api/info', { headers: { host, cookie, 'sec-fetch-site': 'same-origin' } });
  assert.equal(r.status, 200);
  const got = opencode.seen.at(-1).headers;
  assert.equal(got.authorization, `Basic ${Buffer.from('opencode:this-computers-password').toString('base64')}`);
  assert.equal(got.cookie, 'other=1');
  assert.ok(!JSON.stringify(got).includes(key()) && !JSON.stringify(got).includes('the-key-of-another-server'), 'no key, of this server or another of ours, goes on to OpenCode');
  assert.equal((await ask(port, '/mail/fetch', { headers: { host, ...withKey() } })).status, 503, 'past the door: mail is not set up here');
  // a program says it in a header instead
  assert.equal((await ask(port, '/oc/api/info', { headers: { host, authorization: `Bearer ${key()}` } })).status, 200);
  assert.ok(!JSON.stringify(opencode.seen.at(-1).headers).includes(key()));
});

test('with the key, another web page and a name pointed at this computer are still refused; where the sender is does not matter', async () => {
  const before = opencode.seen.length;
  for (const site of ['cross-site', 'same-site']) for (const p of ['/oc/session', '/mail/fetch']) assert.equal((await ask(port, p, { headers: { host, ...withKey(), 'sec-fetch-site': site } })).status, 403, `${site} ${p}`);
  assert.equal((await ask(port, '/oc/session', { headers: { host, ...withKey(), origin: 'https://evil.example' } })).status, 403);
  assert.equal((await ask(port, '/oc/session', { headers: { host: 'evil.example', origin: 'http://evil.example', ...withKey() } })).status, 403, 'DNS rebinding');
  assert.equal(opencode.seen.length, before);
  // not this computer, and no key: refused for the key
  const status = await new Promise((resolve) => server.emit('request', { method: 'GET', url: '/oc/session', headers: { host }, socket: { remoteAddress: '192.0.2.10' } }, { writeHead: resolve, end() {} }));
  assert.equal(status, 401);
});

test('a tunnel: its name is allowed by setting, and the key is asked all the same', async () => {
  const tunnel = 'name.tunnel.example';
  const through = (more = {}) => ({ host: tunnel, origin: `https://${tunnel}`, 'x-forwarded-for': '203.0.113.9', ...more });
  assert.equal((await ask(port, '/oc/session', { headers: through(withKey()) })).status, 403, 'not a name this server was given');
  process.env.EODB_BRIDGE_OPEN = '1';
  try {
    assert.equal((await ask(port, '/oc/session', { headers: through() })).status, 401, 'EODB_BRIDGE_OPEN no longer opens the bridges to strangers');
    assert.equal((await ask(port, '/oc/session', { headers: through(withKey()) })).status, 200);
    assert.equal((await ask(port, '/oc/session', { headers: through({ ...withKey(), origin: 'https://evil.example' }) })).status, 403);
  } finally { delete process.env.EODB_BRIDGE_OPEN; }

  process.env.FOLDBASE_ALLOW_HOST = tunnel; process.env.EODB_OPENCODE_PASSWORD = '';
  const second = await listen((await import('../serve.mjs?tunnel')).server);
  delete process.env.FOLDBASE_ALLOW_HOST; process.env.EODB_OPENCODE_PASSWORD = 'this-computers-password';
  const paired = await ask(second, '/pair/bridge', { method: 'POST', headers: through({ authorization: `Bearer ${key()}` }) });
  assert.equal(paired.status, 204);
  assert.ok(paired.headers['set-cookie'].every((c) => c.endsWith('; Secure')), 'over HTTPS the cookie stays on HTTPS');
  assert.equal((await ask(second, '/oc/session', { headers: through() })).status, 401);
  // a proxy that rewrites Host: the browser still says the page is its own
  assert.equal((await ask(second, '/oc/session', { method: 'POST', headers: { host: `127.0.0.1:${second}`, origin: `https://${tunnel}`, 'sec-fetch-site': 'same-origin', ...withKey() } })).status, 200);
  assert.equal((await ask(second, '/oc/session', { headers: through({ authorization: `Bearer ${key()}` }) })).status, 200);
  assert.equal(opencode.seen.at(-1).headers.authorization, undefined, 'with no password of its own to put there, the key is still not forwarded');
});

test('an email automation run by a program on this computer is let through, and the key goes nowhere else', async () => {
  const { runAutomation } = await import('../automation.mjs');
  const { bridgeTokenFor } = await import('../connect/guard.mjs');
  const flow = (url) => ({ nodes: [{ id: 'm', type: 'email', fields: { server: url } }], edges: [] });
  const error = async (ctx) => (await runAutomation(flow(`http://${host}`), ctx)).results.m.error;
  assert.ok((await error({})).includes('401'));
  assert.ok((await error({ bridgeToken: bridgeTokenFor })).includes('503'), 'past the door');
  for (const url of ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://192.168.1.4:8852', 'not an address']) assert.equal(bridgeTokenFor(url), '', url);
  const sent = [];
  await runAutomation(flow('https://evil.example'), { bridgeToken: bridgeTokenFor, fetch: async (url, o) => { sent.push(o.headers); return new Response('{}'); } });
  assert.deepEqual(sent, [{}], 'a flow someone else wrote into the space cannot send the key away');
});

/** start one of the real programs and wait for it to say `ready` */
function program(args, ready, env = {}) {
  const child = spawn(process.execPath, args, { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let said = '';
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`did not say ${ready}: ${said}`)), 60000);
    const hear = (d) => { said += d; if (ready(said)) { clearTimeout(t); resolve({ child, said: () => said }); } };
    child.stdout.on('data', hear); child.stderr.on('data', hear);
  });
}

test('serve.mjs shows the link with the key to a person at a terminal, and only where the key is kept to a log', async () => {
  const lastLine = (s) => s.includes('/pair/bridge') && s.endsWith('\n');
  const logged = await program([path.join(app, 'serve.mjs'), '0'], lastLine);
  assert.ok(logged.said().includes(keyFile) && !logged.said().includes(key()));
  logged.child.kill('SIGKILL');
  const typed = await program(['--import', 'data:text/javascript,process.stdout.isTTY=true', path.join(app, 'serve.mjs'), '0'], lastLine);
  assert.ok(typed.said().includes(`/pair/bridge#${key()}`));
  typed.child.kill('SIGKILL');
});

test('server.mjs, foldbase serve and the headless worker hand an email automation the key', async () => {
  const { openSpace } = await import('../engine.mjs');
  const { fsBackend } = await import('../fs-backend.mjs');
  const read = (p) => JSON.parse(fs.readFileSync(path.join(app, 'vendor', p), 'utf8'));
  const bridge = await recorder('{"messages":[]}');
  const space = async (name, trigger) => {
    const dir = path.join(home, name);
    const s = await openSpace({ name: 'eodb', backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells: read('pharos/cells.json'), names: read('node-names.json'), passphrase: 'pw-for-this-test' });
    s.append('auto+', { name: 'mail-in', nodes: [{ id: 'm', type: 'email', fields: { server: bridge.url } }], edges: [] });
    s.registerTrigger({ id: 't1', auto: 'mail-in', ...trigger });
    await s.settle(); s.close();
    return dir;
  };
  const hook = { type: 'webhook', path: 'mail-3f9a1c' };
  const address = (s) => { const from = s.indexOf('http://127.0.0.1:'); if (from < 0) return null; let to = from + 'http://127.0.0.1:'.length; while (s[to] >= '0' && s[to] <= '9') to++; return to < s.length ? s.slice(from, to) : null; };
  const handed = () => { const got = bridge.seen.splice(0); assert.equal(got.length, 1); assert.equal(got[0].headers.authorization, `Bearer ${key()}`); };

  for (const args of [
    [path.join(app, 'server.mjs'), '--dir', await space('projection', hook), '--passphrase', 'pw-for-this-test', '--port', '0'],
    [path.join(app, 'connect', 'cli.mjs'), 'serve', '--dir', await space('cli', hook), '--port', '0', '--write'],
  ]) {
    const p = await program(args, address, { FOLDBASE_PASSPHRASE: 'pw-for-this-test' });
    assert.equal((await fetch(`${address(p.said())}/webhook/${hook.path}`, { method: 'POST', body: '{}' })).status, 200);
    handed();
    p.child.kill('SIGKILL');
  }
  const p = await program([path.join(app, 'headless.mjs'), '--dir', await space('headless', { type: 'poll', intervalMs: 3600000 }), '--passphrase', 'pw-for-this-test', '--worker'], (s) => s.includes('"pass"'));
  handed();
  p.child.kill('SIGKILL');
});

test('/ai-record: only with the key, only rows in, and locked is an answer', async () => {
  const body = JSON.stringify({ rows: [{ id: 'a', agent: 'm:1', door: 'chat' }] }), post = (headers, b = body) => ask(port, '/ai-record', { method: 'POST', headers: { host, ...headers }, body: b });
  assert.equal((await post({})).status, 401); assert.equal((await post({ cookie: 'foldbase-bridge=guess' })).status, 401);
  assert.equal((await ask(port, '/ai-record', { headers: { host, ...withKey() } })).status, 405); assert.equal((await post(withKey(), 'x')).status, 400);
  const shut = await post(withKey()); assert.equal(shut.status, 503); assert.match(shut.text, /foldbase unlock/);
  const dir = path.join(home, '.foldbase', 'spaces', 'default'); fs.mkdirSync(dir, { recursive: true });
  const got = [], { doorOf } = await import('../connect/keeper.mjs'), at = doorOf(dir); fs.mkdirSync(path.dirname(at), { recursive: true });
  const k = net.createServer((c) => { c.on('data', (d) => { got.push(JSON.parse(d)); c.write('{"id":1,"result":{"kept":1}}\n'); }); }); await new Promise((r) => k.listen(at, r)); closers.push(() => new Promise((r) => k.close(r)));
  const ok = await post(withKey()); assert.equal(ok.status, 200); assert.equal(got[0].op, 'app'); assert.equal(got[0].rows[0].id, 'a');
});
