// tts-route.test.mjs: serve.mjs /tts — behind the bridge key like /oc, speechify with the server key, open voices local.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const KEY = 'tts-bridge-key', SKEY = 'tts-speechify-key';
const seen = [];
let hits = 0;
const wav = () => { const n = 160, d = new Uint8Array(44 + n * 2), v = new DataView(d.buffer); const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }; ws(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, n * 2, true); return d; };

function mockSpeechify() {
  const s = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c));
    req.on('end', () => {
      let json = {}; try { json = JSON.parse(body); } catch {}
      seen.push({ url: req.url, auth: req.headers.authorization || null, body: json });
      hits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ audio_data: Buffer.from(wav()).toString('base64'), billing: {} }));
    });
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s)));
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const shutdown = (s) => { s.closeAllConnections ? s.closeAllConnections() : null; return new Promise((r) => s.close(r)); };

let BOOT = null;
async function boot() {
  if (BOOT) return BOOT;
  const sp = await mockSpeechify();
  process.env.EODB_BRIDGE_TOKEN = KEY;
  process.env.EODB_SPEECHIFY_KEY = SKEY;
  process.env.EODB_SPEECHIFY_API = 'http://127.0.0.1:' + sp.address().port;
  const { server } = await import('../serve.mjs');
  BOOT = { sp, server, port: await listen(server) };
  return BOOT;
}
after(async () => {
  if (!BOOT) return;
  await shutdown(BOOT.server); await shutdown(BOOT.sp);
  for (const k of ['EODB_BRIDGE_TOKEN', 'EODB_SPEECHIFY_KEY', 'EODB_SPEECHIFY_API']) delete process.env[k];
});
const post = (port, body, key) => fetch('http://127.0.0.1:' + port + '/tts/speak', { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(body) });

test('without the bridge key the voice answers nobody', async () => {
  const { port } = await boot();
  const r = await post(port, { provider: 'kokoro', text: 'hi' });
  assert.equal(r.status, 401);
});

test('speechify goes out with the server key, cleaned words and voice, and comes back audio', async () => {
  const { port } = await boot();
  hits = 0;
  const r = await post(port, { provider: 'speechify', voice: 'george', text: 'hi #there ' + '```x```' }, KEY);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /mpeg/);
  assert.ok((await r.arrayBuffer()).byteLength > 44, 'audio, not an empty answer');
  assert.equal(hits, 1);
  assert.equal(seen[0].url, '/v1/audio/speech');
  assert.equal(seen[0].auth, 'Bearer ' + SKEY, 'the server key — never the bridge key');
  assert.deepEqual(seen[0].body, { input: 'hi #there (code omitted)', voice_id: 'george', audio_format: 'mp3' });
});

test('without a speechify key the server names the installer step, not a status', async () => {
  const { port } = await boot();
  delete process.env.EODB_SPEECHIFY_KEY;
  try {
    const r = await post(port, { provider: 'speechify', voice: 'george', text: 'hi' }, KEY);
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /EODB_SPEECHIFY_KEY/);
  } finally { process.env.EODB_SPEECHIFY_KEY = SKEY; }
});

test('unknown voices and empty words are refused before anything is fetched', async () => {
  const { port } = await boot();
  hits = 0;
  assert.equal((await post(port, { provider: 'nope', text: 'hi' }, KEY)).status, 400);
  assert.equal((await post(port, { provider: 'kokoro', text: '   ' }, KEY)).status, 400);
  assert.equal(hits, 0);
});

test('a local voice answers wav here, or names the installer where none is installed', async () => {
  const { port } = await boot();
  const r = await post(port, { provider: 'kokoro', voice: '6', text: 'testing the local voice' }, KEY);
  if (r.status === 200) {
    assert.match(r.headers.get('content-type'), /wav/);
    assert.ok((await r.arrayBuffer()).byteLength > 44);
  } else {
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /install.mjs/);
  }
});
