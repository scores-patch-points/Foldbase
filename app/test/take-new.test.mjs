// The worker takes a new version whole or not at all (sw.js): against hosts that are half published, lie, or answer with something else, with no room left, and cut off at every single step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const FILES = ['./index.html', './a.mjs', './b.mjs', './c.css'], SHA = { v1: '1'.repeat(40), v2: '2'.repeat(40), v3: '3'.repeat(40) };
// the real worker with a short list, so that every step can be cut
const src = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').replace(/const SHELL = .*\n/, () => `const SHELL = ${JSON.stringify(['./', ...FILES])};\n`).replace(/const LATER = .*\n/, () => "const LATER = ['./big.js'];\n");
const type = (p) => (/\.m?js$/.test(p) ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.txt') ? 'text/plain' : 'text/html');

/** a phone: what it keeps outlives its worker. `cut`: after so many writes the app is killed, and nothing more happens; `room`: writes fail after so many */
function phone() {
  const disk = new Map(), key = (r) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test/').href;
  const p = { disk, host: null, asked: [], cut: Infinity, room: Infinity, writes: 0 };
  p.worker = () => {
    const life = { dead: false }, handlers = {}, stop = () => new Promise(() => {});
    const step = async () => { if (life.dead) return stop(); if (++p.writes > p.cut) { life.dead = true; p.killed?.(); return stop(); } if (p.writes > p.room) throw new Error('QuotaExceededError'); };
    const cache = (n) => ({ match: async (r) => { const x = disk.get(n)?.get(key(r)); return x && new Response(x.body, { headers: x.headers }); }, keys: async () => [...(disk.get(n)?.keys() || [])].map((url) => ({ url })),
      put: async (r, res) => { const body = Buffer.from(await res.arrayBuffer()), headers = [...res.headers]; await step(); if (!disk.has(n)) disk.set(n, new Map()); disk.get(n).set(key(r), { body, headers }); },
      delete: async (r) => { await step(); return !!disk.get(n)?.delete(key(r)); } });
    const caches = { has: async (n) => disk.has(n), open: async (n) => cache(n), keys: async () => [...disk.keys()], delete: async (n) => { await step(); return disk.delete(n); }, match: async (r) => { for (const n of disk.keys()) { const x = await cache(n).match(r); if (x) return x; } } };
    const self = { location: { origin: 'https://app.test', href: 'https://app.test/sw.js' }, addEventListener: (k, f) => { const was = handlers[k]; handlers[k] = was ? (e) => { was(e); f(e); } : f; }, skipWaiting() {} };
    vm.runInNewContext(src, { self, caches, crypto: globalThis.crypto, URL, Response, Headers, Uint8Array, AbortController, setTimeout, clearTimeout, fetch: async (r) => {
      if (life.dead) return stop(); const path = new URL(typeof r === 'string' ? r : r.url, 'https://app.test/').pathname; p.asked.push(path); if (!p.host) throw new Error('offline'); return p.host(path);
    } });
    return { take: (sha) => new Promise((done) => handlers.message({ data: { type: 'take-new', sha }, source: { id: 'x', postMessage() {} }, ports: [{ postMessage: done }], waitUntil() {} })),
      kept: (id) => new Promise((done) => handlers.message({ data: { type: 'served-kept' }, source: { id, postMessage() {} }, ports: [{ postMessage: done }], waitUntil() {} })),
      later: () => new Promise((done) => handlers.message({ data: { type: 'keep-later' }, source: { id: 'x', postMessage() {} }, ports: [], waitUntil: (x) => x?.then(done, done) })),
      install: () => new Promise((done, no) => handlers.install({ waitUntil: (x) => x.then(done, no) })),
      get: async (path, clientId = 'c', mode = 'no-cors') => { let a; const w = []; handlers.fetch({ clientId, waitUntil: (x) => w.push(x.catch(() => {})), request: { method: 'GET', url: `https://app.test${path}`, mode }, respondWith: (x) => { a = x; } }); const t = await (await a).text(); await Promise.all(w); return t; } };
  };
  return p;
}
const text = (v, p) => `${v} ${p === '/' ? '/index.html' : p}`;
function site(v, { list = true, over = {}, after = null, says = SHA[v] } = {}) {
  const files = Object.fromEntries(['/', '/index.html', '/a.mjs', '/b.mjs', '/c.css'].map((p) => [p, text(p === '/c.css' ? 'same' : v, p)]));
  const rows = Object.entries(files).filter(([p]) => p !== '/').map(([p, t]) => `app ${createHash('sha256').update(t).digest('hex')} ${t.length} ${p.slice(1)}`);
  const listing = `foldbase-files 1\ncommit ${SHA[v]} 7 2026-12-25\n${rows.join('\n')}\nend ${rows.length}\n`; let n = 0;
  return (p) => {
    if (p in over) { const x = over[p]; return typeof x === 'number' ? new Response('no', { status: x, headers: { 'content-type': 'text/html' } }) : new Response(x, { headers: { 'content-type': over.html ? 'text/html' : type(p) } }); }
    if (p === '/version.json') return Response.json({ sha: after && n++ ? after : says, at: '2026-12-25T00:00:00Z' });
    if (p === '/files.txt') return list ? new Response(listing, { headers: { 'content-type': 'text/plain' } }) : new Response('no', { status: 404 });
    return p in files ? new Response(files[p], { headers: { 'content-type': type(p === '/' ? 'x.html' : p) } }) : new Response('no', { status: 404, headers: { 'content-type': 'text/html' } });
  };
}
/** what a start with no network runs: one version, whole, or the test fails */
async function offline(p) {
  const host = p.host; p.host = null; p.cut = p.room = Infinity; const w = p.worker(), got = new Set();
  for (const f of ['/index.html', '/', '/a.mjs', '/b.mjs']) got.add((await w.get(f)).split(' ')[0]); assert.equal(await w.get('/c.css'), 'same /c.css'); p.host = host;
  assert.equal(got.size, 1, `a mixture of versions: ${[...got]}`); return [...got][0];
}
async function withV1(o) { const p = phone(); p.host = site('v1', o); await p.worker().install(); assert.equal(await offline(p), 'v1'); p.writes = 0; p.asked = []; return p; }

for (const list of [true, false]) test(`cut off at every write, with${list ? '' : 'out'} a list on the host: the next start with no network is one whole version, and the version after it still comes`, async () => {
  let n = 0, done = false; const ends = new Set();
  while (!done) {
    const p = await withV1({ list }); p.host = site('v2', { list }); p.cut = n++;
    done = await Promise.race([p.worker().take(SHA.v2).then((r) => r.ok), new Promise((r) => { p.killed = () => setTimeout(r, 5, false); })]);
    ends.add(await offline(p));
    p.host = site('v3', { list }); assert.equal((await p.worker().take(SHA.v3)).ok, true); assert.equal(await offline(p), 'v3');
  }
  assert.ok(n > 8, `${n} steps`); assert.deepEqual([...ends].sort(), ['v1', 'v2']);
});

test('a host that is half published, lies, or answers with a page: the kept version stays whole', async () => {
  const wrong = { 'a file is missing': { over: { '/b.mjs': 404 } }, 'a file fails': { over: { '/b.mjs': 503 } }, 'an old file under a new list': { over: { '/b.mjs': 'v1 /b.mjs' } }, 'a file cut short': { over: { '/b.mjs': 'v2' } }, 'the version changes meanwhile': { after: SHA.v3 },
    'the list is of another version': { says: SHA.v3 }, 'the list is cut short': { over: { '/files.txt': `foldbase-files 1\ncommit ${SHA.v2} 7 x\napp 00 1 a.mjs\n` } } };
  for (const [name, o] of Object.entries(wrong)) { const p = await withV1(); p.host = site('v2', o); assert.equal((await p.worker().take(o.says || SHA.v2)).ok, false, name); assert.equal(await offline(p), 'v1', name); }
  for (const list of [true, false]) for (const o of [{ over: { '/b.mjs': 404 } }, { after: SHA.v3 }]) { const p = await withV1({ list }); p.host = site('v2', { list, ...o }); assert.equal((await p.worker().take(SHA.v2)).ok, false); assert.equal(await offline(p), 'v1'); }
  // a network that answers everything with its own sign-in page and 200
  const p = await withV1(), page = () => new Response('<h1>Sign in to the Wi-Fi</h1>', { headers: { 'content-type': 'text/html' } });
  p.host = page; assert.equal((await p.worker().take(SHA.v2)).ok, false); const w = p.worker(); assert.equal(await w.get('/a.mjs'), 'v1 /a.mjs', 'nor is it given as a script'); assert.equal(await offline(p), 'v1');
});

test('no room left: at every write, the kept version stays whole', async () => {
  for (let n = 0; n < 5; n++) { const p = await withV1(); p.host = site('v2'); p.room = n; const r = await p.worker().take(SHA.v2); if (n < 4) assert.equal(r.ok, false); await offline(p); }
});

test('with a list only what changed is fetched, names in the list that are not ours are never asked for, and the version is written down', async () => {
  const p = await withV1(), real = site('v2'); p.host = async (path) => (path === '/files.txt' ? new Response((await real(path).text()).replace('end 4', `app 00 1 ../../etc/passwd\napp 00 1 /abs\napp 00 1 A.MJS\nend 7`)) : real(path));
  assert.equal((await p.worker().take(SHA.v2)).ok, true); assert.equal(p.asked.includes('/c.css'), false);
  assert.ok(p.asked.every((x) => ['/', '/index.html', '/a.mjs', '/b.mjs', '/version.json', '/files.txt', '/config.js'].includes(x)), p.asked.join());
  assert.equal(JSON.parse(p.disk.get('eodb-pin').get('https://app.test/__have').body).sha, SHA.v2);
});

test('a page is told whether it was given kept files', async () => {
  const p = await withV1(), w = p.worker(); await w.get('/a.mjs', 'one'); assert.equal((await w.kept('one')).kept, false);
  p.host = null; await w.get('/a.mjs', 'two'); assert.equal((await w.kept('two')).kept, true);
});

// OPENING FROM WHAT IS KEPT
const open = async (p, w = p.worker()) => { p.asked = []; const got = []; for (const f of ['/', '/a.mjs', '/b.mjs', '/c.css']) got.push((await w.get(f, 'page', f === '/' ? 'navigate' : 'no-cors')).split(' ')[0]); return { got: [...new Set(got.filter((x) => x !== 'same'))].join(), asked: p.asked.filter((x) => x !== '/version.json') }; };

test('once all of a version is here and checked, a start asks the host for no file of it; before that, and where the host has no list, it asks as it always did', async () => {
  const p = await withV1(); assert.ok((await open(p)).asked.length >= 4); await p.worker().later();
  assert.deepEqual(await open(p), { got: 'v1', asked: [] }); assert.equal((await p.worker().kept('nobody')).kept, false);
  const w = p.worker(); await open(p, w); assert.equal((await w.kept('page')).kept, true, 'the page is told it may be older than the host');
  const q = await withV1({ list: false }); await q.worker().later(); assert.ok((await open(q)).asked.length >= 4);
});

test('a kept copy that is not what the list names is not opened from, until what differs has come', async () => {
  const p = phone(); p.host = site('v1', { over: { '/b.mjs': 'v0 /b.mjs' } }); await p.worker().install(); await p.worker().later(); p.host = site('v1'); assert.ok((await open(p)).asked.length >= 4);
  const q = phone(); q.host = site('v1', { over: { '/b.mjs': 'v0 /b.mjs' } }); await q.worker().install(); q.host = site('v1'); q.asked = []; await q.worker().later(); assert.equal(q.asked.includes('/a.mjs'), false); assert.deepEqual(await open(q), { got: 'v1', asked: [] });
});

test('a newer version: taken whole, the next start is all new; not taken, the start after goes to the host by itself; nobody is left on the old one', async () => {
  const p = await withV1(); await p.worker().later(); p.host = site('v2'); assert.equal((await open(p)).got, 'v1'); assert.equal((await p.worker().take(SHA.v2)).ok, true); assert.deepEqual(await open(p), { got: 'v2', asked: [] }); assert.deepEqual(await open(p), { got: 'v2', asked: [] });
  const q = await withV1(); await q.worker().later(); q.host = site('v2'); assert.equal((await open(q)).got, 'v1'); assert.equal((await open(q)).got, 'v2', 'the kept page never asked for the new one: it may be broken'); await q.worker().later(); assert.deepEqual(await open(q), { got: 'v2', asked: [] });
});

test('with no network, and with a host that never says, what is kept still opens', async () => {
  const p = await withV1(); await p.worker().later(); p.host = null; for (let i = 0; i < 3; i++) assert.equal((await open(p)).got, 'v1');
  p.host = () => new Response('no', { status: 503 }); for (let i = 0; i < 3; i++) assert.equal((await open(p)).got, 'v1');
});
