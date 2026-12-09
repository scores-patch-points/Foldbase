// test-door.mjs: the HTTP door (api.mjs) answers nothing without a key, wherever a request seems to come from. Run like the other facade tests:
//   PHAROS_SRC=<a clone of the pharos repo> node --test facade/test-door.mjs
import { test, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openLog, say } from './db.mjs';
import { defineSite } from './site.mjs';
import * as SG from './sign.mjs';
import * as AK from './apikeys.mjs';
import { serve } from './api.mjs';
import { makeClient } from './client.mjs';

delete process.env.EO_KEY; delete process.env.EO_URL; delete process.env.FOLDBASE_ALLOW_HOST;
const here = path.dirname(fileURLToPath(import.meta.url));
const TMP = process.env.TEST_TMP || path.join(here, '.test-tmp-door');
const dir = path.join(TMP, 'db');
const closers = [], children = [];
after(async () => { for (const c of children) c.kill('SIGKILL'); for (const close of closers) await close(); });

const ask = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers, agent: false }, (res) => { let text = ''; res.setEncoding('utf8'); res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text })); });
  req.on('error', reject); req.end(body);
});
/** what ssh -R, a raw TCP tunnel or an onion service does: the stranger's bytes, unchanged, arriving from this computer */
const forwarder = (to) => new Promise((resolve) => {
  const open = new Set();
  const server = net.createServer((outside) => { const inside = net.connect(to, '127.0.0.1'); open.add(outside); open.add(inside); outside.pipe(inside).pipe(outside); outside.on('error', () => inside.destroy()); inside.on('error', () => outside.destroy()); });
  server.listen(0, '127.0.0.1', () => { closers.push(() => new Promise((r) => { for (const x of open) x.destroy(); server.close(r); })); resolve(server.address().port); });
});
const signHeaders = async (port) => {
  const { nonce } = JSON.parse((await ask(port, '/challenge')).text);
  const key = crypto.createPrivateKey(fs.readFileSync(path.join(path.resolve(dir) + '.keys', 'device', 'alice.key'), 'utf8'));
  return { 'x-writer': 'alice', 'x-nonce': nonce, 'x-signature': crypto.sign(null, Buffer.from(nonce), key).toString('base64') };
};

let s, port, readKey, writeKey;
test('setup: a log with a contact in it, and a server on it', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const w = await openLog({ dir, writer: 'alice', store: 'lazy' });
  await say(w, 'add', 'contact:ana', { name: 'Ana Reyes', phone: '555-0101' });
  await defineSite(w, { title: 'Contacts', pages: [{ path: '/', title: 'Contacts', kind: 'contact' }] });
  SG.makeKey(dir, 'alice');
  writeKey = AK.issueKey(dir, { name: 'writer', writer: 'alice' }).raw;
  readKey = AK.issueKey(dir, { name: 'reader', writer: 'alice', rights: ['read'] }).raw;
  s = await serve(dir, { port: 0, site: true });
  closers.push(() => s.close());
  port = s.port;
  assert.equal(fs.statSync(s.tokenFile).mode & 0o777, 0o600, 'the server\'s key is readable by its user only');
  assert.equal(s.tokenFile, path.join(path.resolve(dir) + '.keys', 'api-token'));
  assert.ok(s.token.length >= 32);
});

const READS = [['GET', '/who'], ['GET', '/catalog'], ['GET', '/views'], ['GET', '/formats'], ['GET', '/dialects'], ['GET', '/permissions?reader=bob'], ['GET', '/disclose?reader=bob&addr=contact:ana'],
  ['GET', '/apikeys'], ['GET', '/'], ['GET', '/index.html'], ['POST', '/query'], ['POST', '/compile'], ['POST', '/say'], ['POST', '/forget'], ['POST', '/share'], ['POST', '/apikeys']];
const body = JSON.stringify({ query: 'SEG(sources; kinds: ["contact"])', to: 'x', addr: 'contact:x', verb: 'add' });

test('a stranger who comes through a forwarder on this computer reads and writes nothing, whatever he says about himself', async () => {
  const outside = await forwarder(port), host = `127.0.0.1:${port}`;
  const claims = [
    { host },
    { host: 'localhost' },
    { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' },
    { host, 'sec-fetch-site': 'none' },
    { host, authorization: 'Bearer guessed-at-the-key' },
    { host, authorization: 'Bearer eok_guessed-at-an-api-key' },
    { host, cookie: 'eodb-api=guessed-at-the-key' },
    { host, cookie: 'eodb-api=%zz' },
    { host, 'x-writer': 'alice', 'x-nonce': 'made-up', 'x-signature': 'made-up' },
  ];
  for (const headers of claims) for (const [method, p] of READS) {
    const r = await ask(outside, p, { method, headers: { ...headers, 'content-type': 'application/json' }, body: method === 'POST' ? body : undefined });
    assert.ok([401, 403].includes(r.status), `${method} ${p} ${JSON.stringify(headers)} -> ${r.status}`);
    assert.ok(!r.text.includes('Ana') && !r.text.includes('555-0101'), `${method} ${p}: nothing of the log`);
    assert.equal(r.headers['access-control-allow-origin'], undefined);
  }
  // the log did not change, and the three things that need no key give away nothing of it
  assert.equal(JSON.parse((await ask(outside, '/health', { headers: { host } })).text).ok, true);
  assert.ok(JSON.parse((await ask(outside, '/challenge', { headers: { host } })).text).nonce);
  assert.match((await ask(outside, '/pair', { headers: { host } })).text, /<form/);
  assert.ok(!(await ask(outside, '/pair', { headers: { host } })).text.includes(s.token));
});

test('a name pointed at this computer, and another web page, are refused even with the right key', async () => {
  const k = { authorization: `Bearer ${s.token}` };
  assert.equal((await ask(port, '/who', { headers: { ...k, host: `127.0.0.1:${port}` } })).status, 200, 'the key works from here');
  for (const host of ['evil.example', `evil.example:${port}`, `127.0.0.1.evil.example:${port}`]) {
    for (const [method, p] of [['GET', '/who'], ['GET', '/health'], ['GET', '/challenge'], ['GET', '/pair'], ['POST', '/query']]) {
      const r = await ask(port, p, { method, headers: { ...k, host, origin: `http://${host}` }, body: method === 'POST' ? body : undefined });
      assert.equal(r.status, 403, `${host} ${method} ${p}: DNS rebinding`);
    }
  }
  const host = `127.0.0.1:${port}`;
  for (const extra of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
    const r = await ask(port, '/who', { headers: { ...k, host, ...extra } });
    assert.equal(r.status, 403, JSON.stringify(extra));
    assert.equal(r.headers['access-control-allow-origin'], undefined, 'nothing ever says any origin');
  }
  assert.ok(![200, 204].includes((await ask(port, '/who', { method: 'OPTIONS', headers: { host, origin: 'https://evil.example', 'access-control-request-method': 'GET' } })).status));
  // a name that was given is answered, and still only for a key
  const named = await serve(dir, { port: 0, allowHosts: ['mine.example'] });
  closers.push(() => named.close());
  assert.equal((await ask(named.port, '/who', { headers: { ...k, authorization: `Bearer ${named.token}`, host: 'mine.example' } })).status, 200);
  assert.equal((await ask(named.port, '/who', { headers: { host: 'mine.example' } })).status, 401);
  assert.equal((await ask(named.port, '/who', { headers: { authorization: `Bearer ${named.token}`, host: 'other.example' } })).status, 403);
});

test('the server\'s key reads; an API key reads and writes unless it is read-only; a signature does both; each says who is asking', async () => {
  const asHere = (headers) => ({ host: `127.0.0.1:${port}`, 'content-type': 'application/json', ...headers });
  const read = (headers) => ask(port, '/query', { method: 'POST', headers: asHere(headers), body });
  const write = (headers) => ask(port, '/say', { method: 'POST', headers: asHere(headers), body: JSON.stringify({ verb: 'add', addr: `contact:${crypto.randomBytes(3).toString('hex')}`, body: { name: 'N' } }) });

  for (const headers of [{ authorization: `Bearer ${s.token}` }, { authorization: `Bearer ${readKey}` }, { authorization: `Bearer ${writeKey}` }, await signHeaders(port)]) {
    const r = await read(headers);
    assert.equal(r.status, 200, r.text); assert.match(r.text, /Ana Reyes/);
  }
  assert.equal((await write({ authorization: `Bearer ${s.token}` })).status, 403, 'the server\'s key does not name a writer');
  assert.equal((await write({ authorization: `Bearer ${readKey}` })).status, 403);
  assert.equal((await write({ authorization: `Bearer ${writeKey}` })).status, 200);
  assert.equal((await write(await signHeaders(port))).status, 200, 'a signature is good for the door and the write both');
  assert.equal((await ask(port, '/apikeys', { headers: asHere({ authorization: `Bearer ${s.token}` }) })).status, 403, 'keys are listed to a named writer only');
  assert.equal((await ask(port, '/apikeys', { headers: asHere(await signHeaders(port)) })).status, 200);
  const old = await signHeaders(port); await read(old);
  assert.equal((await read(old)).status, 401, 'a used signature is spent');
});

/** the page's own script, run as a browser runs it, with the key in the address after # */
async function pairBrowser(onPort, key, siteHost) {
  const page = (await ask(onPort, '/pair', { headers: { host: siteHost } })).text;
  assert.ok(!page.includes(key));
  const elements = new Map(), at = (id) => elements.get(id) || elements.set(id, { hidden: true, textContent: '' }).get(id);
  let jar = [], shown = '/pair#';
  vm.runInNewContext(page.split('<script')[1].split('</script>')[0].split('">').slice(1).join('">'), {
    document: { getElementById: at }, location: { hash: `#${encodeURIComponent(key)}`, pathname: '/pair' }, history: { replaceState: (a, b, url) => { shown = url; } }, decodeURIComponent,
    fetch: async (p, o) => { const r = await fetch(`http://${siteHost}${p}`, o); jar = r.headers.getSetCookie(); return r; },
  });
  for (let i = 0; i < 200 && !at('say').textContent; i++) await new Promise((r) => setTimeout(r, 10));
  return { said: at('say').textContent, shown, jar, links: at('go').hidden };
}

test('a browser is given the key once, and then reads the site; the site itself is not for a stranger', async () => {
  const host = `127.0.0.1:${port}`;
  const inBrowser = (cookie, more = {}) => ({ host, 'sec-fetch-site': 'same-origin', ...(cookie ? { cookie } : {}), ...more });
  assert.equal((await ask(port, '/', { headers: { host } })).status, 401, 'the site shows nothing to a browser that has no key');
  assert.equal((await ask(port, '/pair', { method: 'POST', headers: { host } })).status, 401);
  assert.equal((await ask(port, '/pair', { method: 'POST', headers: { host, authorization: 'Bearer wrong' } })).status, 401);

  const paired = await pairBrowser(port, s.token, host);
  assert.equal(paired.said, 'This browser can now read from this server.');
  assert.equal(paired.shown, '/pair', 'the key does not stay in the address');
  assert.equal(paired.links, false);
  assert.equal(paired.jar.length, 1);
  assert.ok(paired.jar[0].includes('; Path=/; ') && paired.jar[0].includes('; HttpOnly; SameSite=Strict') && !paired.jar[0].includes('Secure'), paired.jar[0]);
  const cookie = paired.jar[0].split(';')[0];

  const site = await ask(port, '/', { headers: inBrowser(cookie) });
  assert.equal(site.status, 200); assert.match(site.text, /Ana Reyes|contact:ana/); assert.match(site.text, /Contacts/);
  assert.equal((await ask(port, '/?as=alice', { headers: inBrowser(cookie) })).status, 200);
  assert.equal((await ask(port, '/who', { headers: inBrowser(cookie) })).status, 200);
  assert.equal((await ask(port, '/', { headers: inBrowser('eodb-api=wrong') })).status, 401);
  assert.equal((await ask(port, '/', { headers: inBrowser(cookie, { 'sec-fetch-site': 'cross-site' }) })).status, 403, 'another page cannot ride on it');
  assert.equal((await ask(port, '/', { headers: inBrowser(cookie, { 'sec-fetch-site': 'same-site' }) })).status, 403);
  assert.equal((await ask(port, '/query', { method: 'POST', headers: inBrowser(cookie, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' }), body })).status, 403);
  assert.equal((await ask(port, '/say', { method: 'POST', headers: inBrowser(cookie), body: JSON.stringify({ verb: 'add', addr: 'contact:z', body: {} }) })).status, 403, 'the cookie is the server\'s key: it does not write');
  // over HTTPS (a tunnel), the cookie stays on HTTPS
  const secure = await ask(port, '/pair', { method: 'POST', headers: { host, origin: `http://${host}`, authorization: `Bearer ${s.token}` } });
  assert.equal(secure.status, 204);
  const tunnelled = await ask(port, '/pair', { method: 'POST', headers: { host, origin: `https://${host}`, authorization: `Bearer ${s.token}` } });
  assert.ok(tunnelled.headers['set-cookie'].every((c) => c.endsWith('; Secure')));
});

test('it listens on this computer only, unless told otherwise', async () => {
  assert.equal(s.address, '127.0.0.1', 'the socket it opened');
  const wide = await serve(dir, { port: 0, host: '0.0.0.0' });
  closers.push(() => wide.close());
  assert.equal(wide.address, '0.0.0.0', 'only when asked');
  assert.equal((await ask(wide.port, '/who')).status, 401, 'and still not without a key');
});

test('a client with a key reads; one with none is told what it needs; the server\'s key is kept beside the log and shown to this computer only', async () => {
  const url = `http://127.0.0.1:${port}`;
  assert.match(JSON.stringify(await makeClient({ url, key: readKey }).who()), /alice/);
  assert.match(JSON.stringify(await makeClient({ url, key: s.token }).who()), /alice/);
  assert.match(JSON.stringify(await makeClient({ url, dir }).who()), /alice/, 'a program beside the log needs no key given');
  assert.match(JSON.stringify(await makeClient({ url, dir, writer: 'alice' }).who()), /alice/);
  await assert.rejects(makeClient({ url }).who(), (e) => e.status === 401 && /key is needed/.test(e.message));
  // the key kept for this log goes to this computer's servers, and to no other address
  const seen = [], real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { seen.push({ u: String(u), headers: o.headers }); return new Response('[]'); };
  try { await makeClient({ url: 'https://remote.example', dir }).who(); } finally { globalThis.fetch = real; }
  assert.deepEqual(seen.map((x) => x.headers.authorization), [undefined]);
});

test('a server started from the command line says where its key is kept, and in a terminal gives the link that hands it to a browser', async () => {
  const start = (extra = []) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...extra, path.join(here, 'cli.mjs'), '--dir', dir, 'serve', '--port', '0'], { env: { ...process.env, HOME: TMP }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let said = ''; const t = setTimeout(() => reject(new Error(`did not start: ${said}`)), 60000);
    child.stdout.on('data', (d) => { said += d; try { const j = JSON.parse(said); clearTimeout(t); resolve({ child, j, said }); } catch { /* not all of it yet */ } });
    child.stderr.on('data', (d) => { said += d; });
  });
  const logged = await start();
  assert.equal(logged.j.key, s.tokenFile); assert.ok(logged.j.pair.endsWith('/pair'));
  assert.ok(!logged.said.includes(s.token), 'the key is not written to a log');
  assert.equal((await ask(Number(new URL(logged.j.listening).port), '/who')).status, 401);
  logged.child.kill('SIGKILL');
  const typed = await start(['--import', 'data:text/javascript,process.stdout.isTTY=true']);
  assert.equal(typed.j.pair.slice(typed.j.pair.indexOf('/pair#')), `/pair#${encodeURIComponent(s.token)}`);
  typed.child.kill('SIGKILL');
});
