// Two relays in a row, with the app's own sealed-net.mjs: a page reaches a site through both; the first never carries the site's name in the clear, the second never sees this person; and with either
// one down it fails and nothing goes out by one alone. Two pipes and a TLS site on this computer; the certificate is made here and put in the library's list in place of one of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../pipe/server.mjs';

const me = fileURLToPath(import.meta.url);
if (process.argv[2] === 'page') await page(JSON.parse(process.argv[3])); else run();

/** what the web page does, in a process of its own: the library must not take it for Node */
async function page({ pipe, second, pem, urls, relays, at = {}, kept, feeds, together }) {
  const { stdout } = process, out = (o) => stdout.write(`${JSON.stringify(o)}\n`), exit = process.exit.bind(process), ca = fs.readFileSync(pem), plain = globalThis.fetch;
  Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'RARE BROWSER 1.2.3', language: 'eu-ES', onLine: true }, configurable: true });
  Object.assign(globalThis, { document: new EventTarget(), self: globalThis, window: globalThis, location: { protocol: 'https:', hostname: 'app.example', origin: 'https://app.example', href: 'https://app.example/' }, EODB_PIPE_WIDE: pipe, EODB_PIPE_SECOND: second, EODB_RELAYS: relays });
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => kept ?? null, setItem: (_, v) => { kept = v; } }, configurable: true });
  const Socket = globalThis.WebSocket; globalThis.WebSocket = class extends Socket { constructor(u) { const x = new URL(u); super(at[x.host] ? `ws://127.0.0.1:${at[x.host]}${x.pathname.replace(/^\/pipe/, '')}` : u, { headers: { Origin: 'https://app.example' } }); } };   // names made up here
  globalThis.fetch = (u, o) => (String(u).startsWith('file:') ? Promise.resolve(new Response(fs.readFileSync(new URL(u)), { headers: { 'content-type': 'application/wasm' } })) : plain(u, o));
  const memories = new Set(), real = WebAssembly.instantiate; WebAssembly.instantiateStreaming = async (r, i) => WebAssembly.instantiate(await (await r).arrayBuffer(), i);
  WebAssembly.instantiate = async (b, i) => { const r = await real(b, i); for (const x of [...Object.values(i || {}).flatMap((o) => Object.values(o)), ...Object.values((r.instance || r).exports)]) if (x instanceof WebAssembly.Memory) memories.add(x); return r; };
  const trust = (m) => { for (let i = 0; (i = m.indexOf('-----BEGIN CERTIFICATE-----', i)) >= 0; i += 20) { const e = m.indexOf('-----END CERTIFICATE-----', i); if (e - i > ca.length && e - i < 4000) { m.fill(10, i, e + 25); ca.copy(m, i); return; } } };
  // only relays on the hand-kept list carry browsing (browse-hops.mjs): the made-up ones here are put on it, not yet in use, as a new relay is
  const { RELAYS, checked } = await import('../relays.mjs');
  for (const r of [pipe, second, ...(relays || []).map((x) => x?.at)]) { try { const u = new URL(r), e = { at: r, by: `test ${u.hostname}`, soon: true }; checked([...RELAYS, e]); RELAYS.push(e); } catch { /* not an address: left for the app to refuse */ } }
  const { sealedText, siteSession, pipes } = await import('../sealed-net.mjs'), trusted = () => { for (const m of memories) trust(Buffer.from(m.buffer)); };
  if (feeds) { (await siteSession()).close(); trusted(); for (const u of feeds) await sealedText(u).then((x) => out({ u, body: x }), (e) => out({ u, error: e.message })); return setTimeout(() => exit(0), 100); }
  if (together) { const all = []; for (const opened of urls) { all.push([opened, await siteSession()]); trusted();   // one page more each time, and those already open ask again
    for (const [u, s] of all) await s.get(`${u}?${all.length}`, { signal: AbortSignal.timeout(25000) }).then((r) => r.text()).then((body) => out({ u, body }), (e) => out({ u, error: e.message })); } return setTimeout(() => exit(0), 100); }
  for (const u of urls) { const s = await siteSession().catch((e) => ({ get() { throw e; }, close() {} })); for (const m of memories) trust(Buffer.from(m.buffer)); try { const r = await s.get(u, { signal: AbortSignal.timeout(25000) }); out({ u, kept, pipes: pipes(), status: r.status, body: await r.text(), cookie: r.headers.get('x-got-cookie') }); } catch (e) { out({ u, kept, error: e.message }); } s.close(); }
  setTimeout(() => exit(0), 100);
}

function run() {
  let where = false; try { execFileSync('openssl', ['version']); } catch { where = 'no openssl here to make a certificate with'; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'two-relays-')), pem = path.join(dir, 'c.pem'), key = path.join(dir, 'k.pem'), closers = [() => fs.rmSync(dir, { recursive: true, force: true })];
  test.after(async () => { for (const c of closers) await c(); });
  const listen = (s) => new Promise((r) => { closers.push(() => s.close()); s.listen(0, '127.0.0.1', () => r(s.address().port)); });
  const asPage = (o) => new Promise((resolve, reject) => { const p = spawn(process.execPath, [me, 'page', JSON.stringify({ pem, ...o })]); let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', () => { try { resolve(out.trim().split('\n').map(JSON.parse)); } catch { reject(new Error(err || out)); } }); });

  const certificate = () => fs.existsSync(pem) || execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=test', '-addext', `subjectAltName=DNS:second.example,DNS:a.example,DNS:b.example,DNS:c.example,DNS:quiet-site.example,${[0, 1, 2, 3, 4, 5].map((i) => `DNS:s${i}.example`)}`, '-keyout', key, '-out', pem], { stdio: 'ignore' });
  test('through both relays, neither has both halves; with either down it fails and nothing goes by one', { skip: where, timeout: 150000 }, async () => {
    certificate();
    const cert = { key: fs.readFileSync(key), cert: fs.readFileSync(pem) }, words = 'the words of the page '.repeat(4000);
    const site = await listen(tls.createServer(cert, (c) => { c.on('error', () => {}); c.once('data', () => c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${words.length}\r\nConnection: close\r\n\r\n${words}`)); }));
    const askedB = [], B = await serve({ sites: true, origins: ['https://app.example'], from: ['127.0.0.1'], look: async () => ({ address: '93.184.215.14' }), dial: (w) => { askedB.push(w); return net.connect(site, '127.0.0.1'); } }); closers.push(B.close);
    const front = await listen(tls.createServer(cert, (c) => { const s = net.connect(B.port, '127.0.0.1'); c.once('data', (d) => askedOf.push(String(d))); c.pipe(s).pipe(c); c.on('error', () => {}); s.on('error', () => {}); }));   // what Caddy or nginx does on the real one
    const askedA = [], wire = [], askedOf = []; let up = true;
    const A = await serve({ to: ['second.example:443'], origins: undefined, dial: (w) => { askedA.push(w); const s = net.connect(up ? front : 1, '127.0.0.1'), write = s.write.bind(s); s.on('data', (d) => wire.push(d)); s.write = (d, ...a) => { wire.push(Buffer.from(d)); return write(d, ...a); }; return s; } }); closers.push(A.close);
    const pipe = 'wss://first.example/', at = { 'first.example': A.port }, second = 'wss://second.example/', urls = ['https://quiet-site.example/what-they-read'];

    const [got] = await asPage({ pipe, at, second, urls });
    assert.equal(got.error, undefined); assert.equal(got.pipes, 2); assert.equal(got.body, words);
    assert.deepEqual([...new Set(askedA)], ['second.example:443'], 'the first is asked only for the second'); assert.deepEqual([...new Set(askedB)], ['quiet-site.example:443']);
    const all = Buffer.concat(wire); assert.ok(all.length > words.length && all.includes('second.example'), 'the wire was watched'); for (const w of ['quiet-site', 'what-they-read', 'the words of the page']) assert.ok(!all.includes(w), `the first relay carried "${w}" in the clear`);
    assert.ok(askedOf.length); assert.doesNotMatch(askedOf.join(''), /origin:|app\.example|user-agent|RARE|eu-ES/i, 'the second is told nothing of the person or whose copy it is');

    up = false; askedA.length = askedB.length = 0;
    const [down] = await asPage({ pipe, at, second, urls }); assert.match(down.error, /relay did not answer/); assert.deepEqual([...new Set(askedA)], ['second.example:443'], 'it did not ask the first for the site'); assert.deepEqual(askedB, []);
    const [none] = await asPage({ pipe, at: { 'first.example': 1 }, second, urls }); assert.ok(none.error); assert.deepEqual(askedB, []);
    const [bad] = await asPage({ pipe, at, second: 'not an address', urls }); assert.match(bad.error, /second relay/); assert.deepEqual(askedB, []); askedA.length = 0;
    for (const o of [{ second: pipe }, { second: 'wss://first.example/other/' }, { second, relays: [{ at: pipe, by: 'One' }, { at: second, by: 'one ' }] }]) { const [same] = await asPage({ pipe, at, urls, ...o }); assert.match(same.error, /same people/); assert.deepEqual([...askedA, ...askedB], []); }
  });

  test('from a list: each relay is first for one and second for another; the first is kept, another second is tried, and never one alone', { skip: where, timeout: 150000 }, async () => {
    certificate(); const cert = { key: fs.readFileSync(key), cert: fs.readFileSync(pem) }, words = 'words '.repeat(3000), listed = ['a', 'b', 'c'].map((n) => ({ at: `wss://${n}.example/pipe/`, by: `Operator ${n}` }));
    const site = await listen(tls.createServer(cert, (c) => { c.on('error', () => {}); c.once('data', () => c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${words.length}\r\nConnection: close\r\n\r\n${words}`)); }));
    const ip = { 'a.example': '198.51.0.1', 'b.example': '198.51.0.2', 'c.example': '198.51.0.3' }, look = async (h) => ({ address: ip[h] || '93.184.215.14' }), port = {}, front = {}, went = [], down = new Set();
    // each has a web server in front, as on a real one, that says where a line came from: the relay that dialled, since here all come from this computer
    for (const n of ['a', 'b', 'c']) {
      const me = `${n}.example`, others = listed.filter((r) => !r.at.includes(me)).map((r) => ({ host: new URL(r.at).hostname }));
      const R = await serve({ others, look, origins: ['https://app.example'], dial: (w) => { const to = w.split(':')[0]; went.push([n, to]); return net.connect(ip[to] ? (down.has(to) ? 1 : front[to][n]) : site, '127.0.0.1'); } }); closers.push(R.close); port[me] = R.port; front[me] = {};
      for (const from of ['a', 'b', 'c']) front[me][from] = await listen(tls.createServer(cert, (c) => { const s = net.connect(R.port, '127.0.0.1'); let head = Buffer.alloc(0); c.on('data', (d) => { if (!head) return s.write(d); head = Buffer.concat([head, d]); if (!head.includes('\r\n\r\n')) return; s.write(head.toString('latin1').replace(/ \/pipe\//, ' /').replace('\r\n', `\r\nX-Real-IP: ${ip[`${from}.example`]}\r\n`), 'latin1'); head = null; }); s.pipe(c); c.on('close', () => s.destroy()); c.on('error', () => {}); s.on('error', () => {}); }));
    }
    const urls = ['https://quiet-site.example/one'], ask = (o) => asPage({ pipe: listed[0].at, relays: listed.slice(0, 2), urls, at: port, ...o }), pairs = () => [...new Set(went.splice(0).map((x) => x.join('>')))];
    for (const [first, second] of [['a', 'b'], ['b', 'a']]) {
      const [got] = await ask({ kept: `wss://${first}.example/pipe/` }); assert.equal(got.error, undefined); assert.equal(got.body, words); assert.equal(got.pipes, 2);
      assert.deepEqual(pairs(), [`${first}>${second}.example`, `${second}>quiet-site.example`], 'the first goes only to the second, the second only to the site');
    }
    down.add('b.example');
    const [no] = await ask({ kept: listed[0].at }); assert.match(no.error, /relay did not answer/); assert.deepEqual(pairs(), ['a>b.example'], 'no other: it fails, and the site is asked for by nobody');
    const three = await ask({ kept: listed[0].at, relays: listed, urls: Array(6).fill(0).map((_, i) => `https://quiet-site.example/${i}`) }); assert.ok(three.every((r) => r.body === words && r.kept === listed[0].at), JSON.stringify(three.map((r) => r.error)));
    assert.ok(pairs().every((p) => ['a>b.example', 'a>c.example', 'c>quiet-site.example'].includes(p)));
    const [gone] = await ask({ kept: listed[0].at, relays: listed, at: { ...port, 'a.example': 1 } }); assert.ok(gone.error); assert.equal(gone.kept, listed[0].at, 'the first is not changed because it is down'); assert.deepEqual(pairs(), []);
    const [slip] = await ask({ relays: [listed[0], { at: 'nonsense', by: 'Operator b' }] }); assert.match(slip.error, /list of relays/); assert.deepEqual(pairs(), []);
    down.clear();
    const [off] = await ask({ pipe: listed[2].at, kept: listed[2].at }); assert.equal(off.pipes, 2); assert.equal(off.body, words); assert.ok(pairs().every((p) => ['a>b.example', 'b>a.example', 'a>quiet-site.example', 'b>quiet-site.example'].includes(p)), 'a copy whose own relay left the list goes on with two others, never by that one');
    const sites = [0, 1, 2, 3, 4, 5].map((i) => `https://s${i}.example/`), open = await ask({ kept: listed[0].at, relays: listed, urls: sites, together: true }); assert.ok(open.every((r) => r.body === words), JSON.stringify(open.map((r) => r.error)));
    const seconds = pairs().filter((p) => /^[bc]>s/.test(p)); assert.equal(seconds.length, 6, `each page keeps its second while others open: ${seconds}`);
    const [one] = await ask({ relays: [listed[0], { ...listed[1], by: 'operator A' }] }); assert.ok(one.error); assert.deepEqual(pairs(), [], 'a relay that asks for two does not go to a site for a person');
  });

  test('a site is told no more of the browser than everybody\u2019s, and cannot tell that two readings of a feed are one person\u2019s', { skip: where, timeout: 150000 }, async () => {
    certificate(); const heads = [], resumed = [], site = await listen(tls.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(pem) }, (c) => { resumed.push(c.isSessionReused()); c.on('error', () => {}); c.on('data', (d) => { heads.push(String(d)); c.write('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nwords'); }); }));
    const one = await serve({ sites: true, look: async () => ({ address: '93.184.215.14' }), dial: () => net.connect(site, '127.0.0.1') }); closers.push(one.close);
    const o = { pipe: 'wss://first.example/', relays: [], at: { 'first.example': one.port } }, feed = 'https://quiet-site.example/feed', read = await asPage({ ...o, feeds: [feed, feed, feed] }), [web] = await asPage({ ...o, urls: [feed] });
    assert.deepEqual(read.map((r) => r.body), ['words', 'words', 'words'], JSON.stringify(read)); assert.equal(web.body, 'words'); assert.equal(web.pipes, 1); assert.deepEqual(resumed, [false, false, false, false]);
    assert.ok(heads.every((h) => /user-agent: Mozilla/i.test(h) && !/RARE/.test(h))); assert.equal(new Set(heads.map((h) => h.match(/user-agent: .*/i)[0])).size, 1);
  });
}
