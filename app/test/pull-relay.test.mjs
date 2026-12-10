// Opening a shared link through a relay (pull.mjs, relay.mjs /pull), and the address gate on the relay and the app server (gate.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as P from '../pull.mjs';
import { startRelay } from '../relay.mjs';

const servers = []; after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const bytes = (n) => { const o = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(o.subarray(i, Math.min(n, i + 65536))); return o; };
const fakeFetch = (routes) => async (url, opts) => { fakeFetch.seen.push({ url, opts }); const r = routes[url]; if (!r) return new Response('no', { status: 404 }); return r instanceof Response ? r : new Response(r); };
fakeFetch.seen = [];

test('only named platforms, over https, with no sign-in details, no port and no address in place of a name', () => {
  for (const ok of ['https://drive.google.com/file/d/ABC/view', 'https://www.dropbox.com/s/x/y.bin?dl=0', 'https://1drv.ms/u/s!abc', 'https://onedrive.live.com/download?cid=1']) assert.ok(P.pullable(ok), ok);
  for (const bad of ['http://drive.google.com/x', 'https://evil.example/x', 'https://user:pw@drive.google.com/x', 'https://drive.google.com:8443/x', 'https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', 'https://drive.google.com.evil.example/x', 'https://' + 'a'.repeat(2100) + '.com']) assert.equal(P.pullable(bad), null, bad.slice(0, 50));
});

test('a link as it is copied from the platform becomes the one that downloads the file itself, and a request to a relay names it', () => {
  assert.equal(P.directLink('https://drive.google.com/file/d/1AbC_-xyz/view?usp=sharing'), 'https://drive.usercontent.google.com/download?id=1AbC_-xyz&export=download&confirm=t');
  assert.equal(P.directLink('https://drive.google.com/open?id=Q9'), 'https://drive.usercontent.google.com/download?id=Q9&export=download&confirm=t');
  assert.equal(P.directLink('https://www.dropbox.com/s/x/y.bin?dl=0'), 'https://www.dropbox.com/s/x/y.bin?dl=1'); assert.equal(P.directLink('https://evil.example/x'), null);
  assert.ok(P.directLink('https://drive.google.com/file/d/bad id!/view').startsWith('https://drive.google.com/'), 'a link it cannot read as a file id is passed as it is, and the person is told it is not a sealed file');
  assert.equal(P.viaRelay('https://relay.example/', 'https://www.dropbox.com/s/x/y.bin?dl=0'), 'https://relay.example/pull?u=' + encodeURIComponent('https://www.dropbox.com/s/x/y.bin?dl=1'));
});

test('a pull carries nothing of the person: no cookies, no sign-in; each redirect is checked against the same list; a file over the limit is stopped', async () => {
  fakeFetch.seen.length = 0; const body = bytes(1000);
  const f = fakeFetch({ 'https://www.dropbox.com/s/a/b.bin?dl=1': new Response(null, { status: 302, headers: { location: 'https://dl.dropboxusercontent.com/x/b.bin' } }), 'https://dl.dropboxusercontent.com/x/b.bin': body });
  const r = await P.pull('https://www.dropbox.com/s/a/b.bin?dl=1', { fetcher: f }); assert.equal(r.ok, true); assert.deepEqual([...r.bytes], [...body]);
  for (const { opts } of fakeFetch.seen) { assert.equal(opts.credentials, 'omit'); assert.equal(opts.redirect, 'manual'); assert.deepEqual(Object.keys(opts.headers).sort(), ['accept', 'user-agent']); }
  const out = await P.pull('https://www.dropbox.com/s/a/b.bin?dl=1', { fetcher: fakeFetch({ 'https://www.dropbox.com/s/a/b.bin?dl=1': new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }) }) });
  assert.deepEqual([out.ok, out.status], [false, 502], 'a redirect to somewhere not listed is not followed');
  const loop = await P.pull('https://www.dropbox.com/a', { fetcher: fakeFetch({ 'https://www.dropbox.com/a': new Response(null, { status: 302, headers: { location: 'https://www.dropbox.com/a' } }) }) }); assert.equal(loop.status, 508);
  const big = await P.pull('https://www.dropbox.com/s/a/big?dl=1', { fetcher: fakeFetch({ 'https://www.dropbox.com/s/a/big?dl=1': bytes(5000) }), maxBytes: 4000 }); assert.deepEqual([big.ok, big.status], [false, 413]);
  assert.equal((await P.pull('https://www.dropbox.com/gone', { fetcher: fakeFetch({}) })).status, 404); assert.equal((await P.pull('https://evil.example/x', { fetcher: fakeFetch({}) })).status, 400);
});

test('a relay fetches a link for the caller, only from a platform it names', async () => {
  const platform = await listen(http.createServer((req, res) => { if (req.url === '/file') { res.writeHead(200); return res.end(Buffer.from('LOCKED-BYTES')); } if (req.url === '/hop') { res.writeHead(302, { location: '/file' }); return res.end(); } res.writeHead(404); res.end(); }));
  const strict = await startRelay(), open = await startRelay({ pullOptions: { hosts: new Set(['127.0.0.1']), secure: false } }); servers.push(strict.server, open.server);
  const ask = (relay, link) => fetch(`${relay.url}/pull?u=${encodeURIComponent(link)}`);
  const got = await ask(open, `${platform}/file`); assert.equal(got.status, 200); assert.equal(Buffer.from(await got.arrayBuffer()).toString(), 'LOCKED-BYTES'); assert.equal(got.headers.get('access-control-allow-origin'), '*', 'a page may read it');
  assert.equal(Buffer.from(await (await ask(open, `${platform}/hop`)).arrayBuffer()).toString(), 'LOCKED-BYTES', 'through a redirect that stays on the list');
  assert.equal((await ask(open, `${platform}/none`)).status, 404);
  assert.equal((await ask(strict, `${platform}/file`)).status, 400, 'a relay as it is shipped will not fetch from a local address, or over http');
  assert.equal((await ask(strict, 'https://evil.example/x')).status, 400); assert.equal((await fetch(`${strict.url}/pull`)).status, 400); assert.equal((await fetch(`${strict.url}/pull?u=x`, { method: 'POST' })).status, 405);
});

test('the gate: a relay answers only the addresses it was told to, before it looks at anything', async () => {
  const mine = await startRelay({ allowFrom: '127.0.0.0/8' }), other = await startRelay({ allowFrom: '203.0.113.0/24' }); servers.push(mine.server, other.server);
  assert.equal((await fetch(`${mine.url}/health`)).status, 200);
  for (const [m, p] of [['GET', '/health'], ['GET', '/o'], ['OPTIONS', '/o'], ['PUT', '/o/x'], ['GET', '/pull?u=https://drive.google.com/x']]) assert.equal((await fetch(other.url + p, { method: m })).status, 403, `${m} ${p}`);
  assert.match(await (await fetch(`${other.url}/health`)).text(), /only on its own network/);
  const fake = { headers: { 'x-forwarded-for': '203.0.113.7' } };   // a stranger writing his own forwarded header gets nowhere
  assert.equal((await fetch(`${other.url}/health`, { headers: fake.headers })).status, 403); const behind = await startRelay({ allowFrom: '203.0.113.0/24', trustProxy: true }); servers.push(behind.server);
  assert.equal((await fetch(`${behind.url}/health`, { headers: fake.headers })).status, 200, 'behind a proxy you run, the address the proxy saw counts');
  assert.throws(() => startRelay({ allowFrom: '100.64.0.0/33' }), /not an address or a range/, 'a typo is an error at start, never a quiet hole');
});
