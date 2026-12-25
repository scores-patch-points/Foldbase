// the blind pipe: where it will go, that it only moves bytes, and its limits (the sealing itself is the browser's, checked there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { publicSite, serve, sourceOf } from '../pipe/server.mjs';

const closers = [];
test.after(async () => { for (const c of closers) await c(); });
const echo = async () => { const got = [], s = net.createServer((c) => c.on('data', (d) => { got.push(d); c.write(Buffer.concat([Buffer.from('<'), d])); })); await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => s.close(r))); return { got, dial: () => net.connect(s.address().port, '127.0.0.1') }; };
const start = async (o) => { const p = await serve(o); closers.push(p.close); return `ws://127.0.0.1:${p.port}/`; };
const connect = (url, path = 'api.cloudflare.com:443') => new Promise((resolve, reject) => {
  const ws = new WebSocket(url + path); ws.binaryType = 'arraybuffer';
  const replies = []; ws.onmessage = (e) => replies.push(Buffer.from(e.data));
  ws.onopen = () => resolve({ ws, replies, closed: new Promise((r) => { ws.onclose = r; }) });
  ws.onerror = () => reject(new Error('refused'));
});
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const skip = typeof WebSocket === 'function' ? false : 'no WebSocket in this Node';

test('bytes go there and back unchanged, large ones too', { skip }, async () => {
  const e = await echo(), url = await start({ dial: e.dial }), c = await connect(url);
  const big = new Uint8Array(200_000).map((_, i) => i % 251);
  c.ws.send(Buffer.from('hello')); await wait(); c.ws.send(big); await wait(200);
  assert.equal(Buffer.concat(e.got).length, 5 + big.length);
  assert.ok(Buffer.concat(e.got).subarray(5).equals(Buffer.from(big)));
  assert.equal(c.replies[0].toString(), '<hello');
  c.ws.close(); await c.closed;
});

test('it goes to Cloudflare’s API and Gmail’s mailbox and nowhere else, and only for the allowed app', { skip }, async () => {
  const e = await echo(), url = await start({ dial: e.dial });
  for (const where of ['example.com:443', 'api.cloudflare.com:80', '127.0.0.1:22', 'api.cloudflare.com:443/../x', '']) await assert.rejects(connect(url, where), /refused/);
  const only = await start({ dial: e.dial, origins: ['https://app.example'] });
  await assert.rejects(connect(only), /refused/);
});

test('with --sites it also goes to public web sites, on 443 only, and never inside the machine or its network', { skip }, async () => {
  const at = (address) => async () => ({ address });
  assert.equal(await publicSite('a.example.com:443', at('93.184.216.34')), '93.184.216.34');
  for (const inside of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1']) assert.equal(await publicSite('a.example.com:443', at(inside)), null, inside);
  for (const bad of ['a.example.com:80', '93.184.216.34:443', 'localhost:443', 'a.example.com:443/x', '[::1]:443']) assert.equal(await publicSite(bad, at('93.184.216.34')), null, bad);
  const e = await echo(), dialled = [], dial = (where, ip) => { dialled.push([where, ip]); return e.dial(where); };
  const url = await start({ dial, sites: true, look: at('93.184.216.34') }), c = await connect(url, 'a.example.com:443'); c.ws.send(Buffer.from('x')); await wait();
  assert.deepEqual(dialled, [['a.example.com:443', '93.184.216.34']], 'the address that was checked is the one dialled'); c.ws.close(); await c.closed;
  await assert.rejects(connect(await start({ dial, sites: true, look: at('127.0.0.1') }), 'a.example.com:443'), /refused/);
});

test('too many bytes or too long, and it hangs up', { skip }, async () => {
  const e = await echo();
  const small = await connect(await start({ dial: e.dial, limits: { bytes: 100 } })); small.ws.send(new Uint8Array(200)); await small.closed;
  const brief = await connect(await start({ dial: e.dial, limits: { ms: 50 } })); await brief.closed;
  const few = await start({ dial: e.dial, limits: { openPerAddress: 1 } }); const a = await connect(few);
  await assert.rejects(connect(few), /refused/); a.ws.close(); await a.closed;
});

test('an IPv6 line is one visitor, however many of its addresses it uses; look-ups that wait take a place too', { skip }, async () => {
  assert.equal(sourceOf('2001:db8:1:2:aaaa::1'), sourceOf('2001:db8:1:2:bbbb:0:0:2')); assert.notEqual(sourceOf('2001:db8:1:2::1'), sourceOf('2001:db8:1:3::1')); assert.equal(sourceOf('::ffff:192.0.2.7'), '192.0.2.7'); assert.equal(sourceOf('192.0.2.7'), '192.0.2.7');
  const e = await echo(), never = () => new Promise(() => {}), url = await start({ dial: e.dial, sites: true, look: never, limits: { openPerAddress: 2 } });
  const waiting = [1, 2].map(() => new WebSocket(`${url}a.example.com:443`)); await wait(); await assert.rejects(connect(url), /refused/); for (const w of waiting) w.close();
});

test('a far end that does not read makes the page wait: nothing piles up in the pipe', { skip }, async () => {
  let socket; const deaf = net.createServer((c) => { socket = c; c.pause(); }); await new Promise((r) => deaf.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { socket?.destroy(); deaf.close(r); }));
  const url = await start({ dial: () => net.connect(deaf.address().port, '127.0.0.1'), limits: { bytes: 64 * 1024 * 1024 } }), c = await connect(url), piece = new Uint8Array(64 * 1024);
  for (let i = 0; i < 400; i++) c.ws.send(piece); await wait(1500);
  assert.ok(c.ws.bufferedAmount > 5 * 1024 * 1024, `the page still holds ${c.ws.bufferedAmount} of 25 MB`); c.ws.close();
});

test('one huge frame is refused', { skip }, async () => { const e = await echo(), c = await connect(await start({ dial: e.dial })); c.ws.send(new Uint8Array(400 * 1024)); await c.closed; assert.equal(e.got.length, 0); });

test('two in a row: the first goes to the second and not to sites; the second answers only the first, without counting its people as one', { skip }, async () => {
  const e = await echo(), look = async () => ({ address: '93.184.216.34' });
  const first = await start({ dial: e.dial, to: ['second.example:443'], look }), c = await connect(first, 'second.example:443'); c.ws.close(); await c.closed;
  await assert.rejects(connect(first, 'a.example.com:443'), /refused/, 'a fault in the page cannot show the first a site');
  await assert.rejects(connect(await start({ dial: e.dial, sites: true, look, from: ['198.51.100.7'] }), 'a.example.com:443'), /refused/, 'somebody who is not the first');
  const second = await start({ dial: e.dial, sites: true, look, from: ['127.0.0.1'], limits: { openPerAddress: 1, perAddress: 1 } });
  const many = await Promise.all([1, 2, 3].map(() => connect(second, 'a.example.com:443'))); for (const m of many) m.ws.close();
});

test('a relay in both parts: people go through it to a listed relay, listed relays go through it to a site, and nobody else does either', { skip }, async () => {
  const names = { 'a.example': '198.51.0.1', 'b.example': '198.51.0.2', 'c.example': '198.51.0.3', 'site.example': '93.184.216.34' }, look = async (h) => ({ address: names[h] });
  const e = await echo(), went = [], by = async (o = {}) => start({ dial: (w, ip) => { went.push([w, ip]); return e.dial(); }, look, others: ['b.example', 'c.example'].map((host) => ({ host })), ...o });
  const from = (address) => (url, where) => new Promise((resolve, reject) => { const [, port] = url.match(/:(\d+)/); const r = http.request({ host: '127.0.0.1', port, path: `/${where}`, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'x', 'x-real-ip': address } }); r.on('upgrade', (_, s) => resolve(s)); r.on('response', (q) => { q.resume(); reject(new Error(`${q.statusCode}`)); }); r.on('error', reject); r.end(); });
  const person = from('203.0.114.9'), relay = from('198.51.0.2'), url = await by();
  (await person(url, 'b.example:443')).destroy(); (await relay(url, 'site.example:443')).destroy(); assert.deepEqual(went, [['b.example:443', '198.51.0.2'], ['site.example:443', '93.184.216.34']]);
  for (const w of ['site.example:443', 'a.example:443', 'imap.gmail.com:993', 'api.cloudflare.com:443', 'b.example:80']) await assert.rejects(person(url, w), /403/, w);
  for (const w of ['b.example:443', 'C.example:443', 'imap.gmail.com:993']) await assert.rejects(relay(url, w), /403/, `never three in a row: ${w}`);
  const gmail = await by({ to: ['imap.gmail.com:993'] }); (await person(gmail, 'imap.gmail.com:993')).destroy(); await assert.rejects(relay(gmail, 'imap.gmail.com:993'), /403/);
  const few = await by({ limits: { open: 4, openPerAddress: 2, perAddress: 2 } }), lines = [];
  for (let i = 0; i < 3; i++) lines.push(await relay(few, 'site.example:443')); await assert.rejects(relay(few, 'site.example:443'), /429/, 'three quarters, and not counted as one person');
  lines.push(await person(few, 'b.example:443')); for (const s of lines) s.destroy(); await wait();
  (await person(few, 'b.example:443')).destroy(); await wait(); await assert.rejects(person(few, 'b.example:443'), /429/, 'a person is still counted');
  const lost = await by({ look: async (h) => { if (h !== 'site.example') throw new Error('no answer'); return look(h); } }); await assert.rejects(from('198.51.0.2')(lost, 'site.example:443'), /403/, 'a relay whose address is not known is nobody');
  for (const s of lines) s.destroy();
});

test('it says nothing of who asked or for what', { skip }, async () => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../pipe/server.mjs', import.meta.url)), '--port', '18794', '--sites', '--why']); let said = ''; p.stdout.on('data', (d) => { said += d; }); p.stderr.on('data', (d) => { said += d; }); closers.push(() => p.kill());
  for (let i = 0; i < 100 && !said; i++) await wait(100);
  await assert.rejects(connect('ws://127.0.0.1:18794/', 'secret-reading.invalid:443'), /refused/); await wait(200);
  assert.ok(said.includes('refused: 403')); assert.ok(!said.split('\n').slice(1).join('').match(/secret|invalid|127\.0/), said);   // regex-ok: what must not be there
});
