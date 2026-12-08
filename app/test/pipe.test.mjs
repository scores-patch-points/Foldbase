// the blind pipe: where it will go, that it only moves bytes, and its limits (the sealing itself is the browser's, checked there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { serve } from '../pipe/server.mjs';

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

test('it goes to Cloudflare’s API and nowhere else, and only for the allowed app', { skip }, async () => {
  const e = await echo(), url = await start({ dial: e.dial });
  for (const where of ['example.com:443', 'api.cloudflare.com:80', '127.0.0.1:22', 'api.cloudflare.com:443/../x', '']) await assert.rejects(connect(url, where), /refused/);
  const only = await start({ dial: e.dial, origins: ['https://app.example'] });
  await assert.rejects(connect(only), /refused/);
});

test('too many bytes or too long, and it hangs up', { skip }, async () => {
  const e = await echo();
  const small = await connect(await start({ dial: e.dial, limits: { bytes: 100 } })); small.ws.send(new Uint8Array(200)); await small.closed;
  const brief = await connect(await start({ dial: e.dial, limits: { ms: 50 } })); await brief.closed;
  const few = await start({ dial: e.dial, limits: { openPerAddress: 1 } }); const a = await connect(few);
  await assert.rejects(connect(few), /refused/); a.ws.close(); await a.closed;
});
