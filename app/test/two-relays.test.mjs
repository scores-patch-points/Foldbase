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
async function page({ pipe, second, pem, urls }) {
  const { stdout } = process, out = (o) => stdout.write(`${JSON.stringify(o)}\n`), exit = process.exit.bind(process), ca = fs.readFileSync(pem), plain = globalThis.fetch;
  Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true });
  Object.assign(globalThis, { document: new EventTarget(), self: globalThis, window: globalThis, location: { protocol: 'https:', hostname: 'app.example', origin: 'https://app.example', href: 'https://app.example/' }, EODB_PIPE_WIDE: pipe, EODB_PIPE_SECOND: second });
  globalThis.fetch = (u, o) => (String(u).startsWith('file:') ? Promise.resolve(new Response(fs.readFileSync(new URL(u)), { headers: { 'content-type': 'application/wasm' } })) : plain(u, o));
  const memories = new Set(), real = WebAssembly.instantiate; WebAssembly.instantiateStreaming = async (r, i) => WebAssembly.instantiate(await (await r).arrayBuffer(), i);
  WebAssembly.instantiate = async (b, i) => { const r = await real(b, i); for (const x of [...Object.values(i || {}).flatMap((o) => Object.values(o)), ...Object.values((r.instance || r).exports)]) if (x instanceof WebAssembly.Memory) memories.add(x); return r; };
  const trust = (m) => { for (let i = 0; (i = m.indexOf('-----BEGIN CERTIFICATE-----', i)) >= 0; i += 20) { const e = m.indexOf('-----END CERTIFICATE-----', i); if (e - i > ca.length && e - i < 4000) { m.fill(10, i, e + 25); ca.copy(m, i); return; } } };
  const { siteSession, pipes } = await import('../sealed-net.mjs');
  for (const u of urls) { const s = await siteSession().catch((e) => ({ get() { throw e; }, close() {} })); for (const m of memories) trust(Buffer.from(m.buffer)); try { const r = await s.get(u, { signal: AbortSignal.timeout(25000) }); out({ u, pipes: pipes(), status: r.status, body: await r.text(), cookie: r.headers.get('x-got-cookie') }); } catch (e) { out({ u, error: e.message }); } s.close(); }
  setTimeout(() => exit(0), 100);
}

function run() {
  let where = false; try { execFileSync('openssl', ['version']); } catch { where = 'no openssl here to make a certificate with'; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'two-relays-')), pem = path.join(dir, 'c.pem'), key = path.join(dir, 'k.pem'), closers = [() => fs.rmSync(dir, { recursive: true, force: true })];
  test.after(async () => { for (const c of closers) await c(); });
  const listen = (s) => new Promise((r) => { closers.push(() => s.close()); s.listen(0, '127.0.0.1', () => r(s.address().port)); });
  const asPage = (o) => new Promise((resolve, reject) => { const p = spawn(process.execPath, [me, 'page', JSON.stringify({ pem, ...o })]); let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', () => { try { resolve(out.trim().split('\n').map(JSON.parse)); } catch { reject(new Error(err || out)); } }); });

  test('through both relays, neither has both halves; with either down it fails and nothing goes by one', { skip: where, timeout: 150000 }, async () => {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=test', '-addext', 'subjectAltName=DNS:second.example,DNS:quiet-site.example', '-keyout', key, '-out', pem], { stdio: 'ignore' });
    const cert = { key: fs.readFileSync(key), cert: fs.readFileSync(pem) }, words = 'the words of the page '.repeat(4000);
    const site = await listen(tls.createServer(cert, (c) => { c.on('error', () => {}); c.once('data', () => c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${words.length}\r\nConnection: close\r\n\r\n${words}`)); }));
    const askedB = [], B = await serve({ sites: true, origins: ['https://app.example'], from: ['127.0.0.1'], look: async () => ({ address: '93.184.215.14' }), dial: (w) => { askedB.push(w); return net.connect(site, '127.0.0.1'); } }); closers.push(B.close);
    const front = await listen(tls.createServer(cert, (c) => { const s = net.connect(B.port, '127.0.0.1'); c.pipe(s).pipe(c); c.on('error', () => {}); s.on('error', () => {}); }));   // what Caddy or nginx does on the real one
    const askedA = [], wire = []; let up = true;
    const A = await serve({ to: ['second.example:443'], origins: undefined, dial: (w) => { askedA.push(w); const s = net.connect(up ? front : 1, '127.0.0.1'), write = s.write.bind(s); s.on('data', (d) => wire.push(d)); s.write = (d, ...a) => { wire.push(Buffer.from(d)); return write(d, ...a); }; return s; } }); closers.push(A.close);
    const pipe = `ws://127.0.0.1:${A.port}/`, second = 'wss://second.example/', urls = ['https://quiet-site.example/what-they-read'];

    const [got] = await asPage({ pipe, second, urls });
    assert.equal(got.error, undefined); assert.equal(got.pipes, 2); assert.equal(got.body, words);
    assert.deepEqual([...new Set(askedA)], ['second.example:443'], 'the first is asked only for the second'); assert.deepEqual([...new Set(askedB)], ['quiet-site.example:443']);
    const all = Buffer.concat(wire); assert.ok(all.length > words.length && all.includes('second.example'), 'the wire was watched'); for (const w of ['quiet-site', 'what-they-read', 'the words of the page']) assert.ok(!all.includes(w), `the first relay carried "${w}" in the clear`);

    up = false; askedA.length = askedB.length = 0;
    const [down] = await asPage({ pipe, second, urls }); assert.match(down.error, /second relay did not answer/); assert.deepEqual([...new Set(askedA)], ['second.example:443'], 'it did not ask the first for the site'); assert.deepEqual(askedB, []);
    const [none] = await asPage({ pipe: 'ws://127.0.0.1:1/', second, urls }); assert.ok(none.error); assert.deepEqual(askedB, []);
    const [bad] = await asPage({ pipe, second: 'not an address', urls }); assert.match(bad.error, /second relay/); assert.deepEqual(askedB, []);
  });
}
