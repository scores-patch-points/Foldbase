// the upload route inside the real server: behind the same key as the mail and OpenCode bridges, so a stranger, another web page or a wrong key reaches nothing, and the paired page reaches the route
import { test, after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-prepare-serve-'));
process.env.HOME = process.env.USERPROFILE = home; process.env.FOLDBASE_HOME = path.join(home, '.foldbase'); process.env.FOLDBASE_PREPARE = '1';      // before serve.mjs is loaded: it reads its settings as it loads
for (const [k, v] of Object.entries({ FOLDBASE_FFMPEG: '/usr/bin/true', FOLDBASE_FFPROBE: '/usr/bin/true', FOLDBASE_FACES: '/usr/bin/true', FOLDBASE_ROIENC: '/usr/bin/true' })) process.env[k] = v;
const open = new Set(); const { server } = await import('../serve.mjs'); server.on('connection', (s) => { open.add(s); s.on('close', () => open.delete(s)); }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port, host = `127.0.0.1:${port}`; after(async () => { for (const s of open) s.destroy(); await new Promise((r) => server.close(r)); fs.rmSync(home, { recursive: true, force: true }); });
const ask = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => { const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers }, agent: false }, (res) => { let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() })); }); r.on('error', reject); r.end(body); });
const key = () => fs.readFileSync(path.join(home, '.foldbase', 'bridge-token'), 'utf8').trim();
test('without the key, from another page, or with the wrong key, /prepare/* answers nothing useful', async () => {
  for (const [p, m] of [['/prepare/status', 'GET'], ['/prepare/upload', 'POST'], ['/prepare/have?name=a.mp4&size=1&mtime=1', 'GET'], ['/prepare/video?sha=' + 'ab'.repeat(32), 'DELETE'], ['/prepare/settings', 'GET'], ['/prepare/settings', 'PUT'], ['/prepare/skip?sha=' + 'ab'.repeat(32), 'PUT'], ['/prepare/held', 'DELETE']]) {
    const r = await ask(p, { method: m, headers: { 'x-fb-name': 'a.mp4', 'x-fb-size': '1' }, body: m === 'POST' || m === 'PUT' ? '{"ingest":false}' : undefined }); assert.equal(r.status, 401, `${m} ${p} without a key`);
    assert.equal((await ask(p, { method: m, headers: { cookie: 'foldbase-bridge=guessed-at-the-key' } })).status, 401, 'a wrong key'); }
  const other = await ask('/prepare/status', { headers: { cookie: `foldbase-bridge=${key()}`, origin: 'https://some-other-site.example', 'sec-fetch-site': 'cross-site' } }); assert.equal(other.status, 403, 'another web page is refused even with the key');
  assert.equal((await ask('/prepare/status', { headers: { host: 'rebound.example', cookie: `foldbase-bridge=${key()}` } })).status, 403, 'a name that points here is refused (DNS rebinding)');
  assert.deepEqual(fs.existsSync(path.join(home, '.foldbase', 'held')) ? fs.readdirSync(path.join(home, '.foldbase', 'held')) : [], [], 'nothing was written for any of them'); assert.equal(fs.existsSync(path.join(home, '.foldbase', 'prepare-settings.json')), false, 'and no setting was changed by a stranger');
});
test('the paired page reaches the route: status, an upload, and the question "have you got it"', async () => {
  const withKey = { cookie: `foldbase-bridge=${key()}`, 'sec-fetch-site': 'same-origin' };
  const st = await ask('/prepare/status', { headers: withKey }); assert.equal(st.status, 200); assert.equal(st.json.available, true); assert.match(st.json.process, /^prepare\/\d+$/);
  const bytes = Buffer.from('a video, as far as the route is concerned '.repeat(2000)); const up = await ask('/prepare/upload', { method: 'POST', headers: { ...withKey, 'x-fb-name': encodeURIComponent('Holiday.MOV'), 'x-fb-size': String(bytes.length), 'x-fb-mtime': '1700000000000' }, body: bytes });
  assert.equal(up.status, 202); assert.equal(up.json.state, 'queued'); assert.match(up.json.sha256, /^[0-9a-f]{64}$/);
  const have = await ask(`/prepare/have?name=${encodeURIComponent('Holiday.MOV')}&size=${bytes.length}&mtime=1700000000000`, { headers: withKey }); assert.equal(have.json.known, true); assert.equal(have.json.sha256, up.json.sha256);
  assert.equal(up.headers['cache-control'], 'no-store', 'an answer from a bridge is never kept');
});
test('the cookie the pairing hands out covers /prepare, so a browser that pairs can use it', async () => {
  const r = await ask('/pair/bridge', { method: 'POST', headers: { authorization: `Bearer ${key()}` } }); assert.equal(r.status, 204); const jar = [].concat(r.headers['set-cookie'] || []).join('\n'); assert.match(jar, /Path=\/prepare/); assert.match(jar, /HttpOnly/);
});

test('the owner\'s switches work through the real server behind the key: off, back on, a video left out, the kept copies removed', async () => {
  const withKey = { cookie: `foldbase-bridge=${key()}`, 'sec-fetch-site': 'same-origin' }, json = { ...withKey, 'content-type': 'application/json' };
  const bytes = Buffer.from('a video that will be left out '.repeat(100)), name = encodeURIComponent('Leave me out.mp4'), tag = { 'x-fb-name': name, 'x-fb-size': String(bytes.length), 'x-fb-mtime': '5' };
  const off = await ask('/prepare/settings', { method: 'PUT', headers: json, body: JSON.stringify({ ingest: false }) }); assert.equal(off.status, 200); assert.equal(off.json.ingest, false); assert.equal(off.json.off, true);
  assert.equal((await ask('/prepare/upload', { method: 'POST', headers: { ...withKey, ...tag }, body: bytes })).status, 503); assert.equal((await ask('/prepare/status', { headers: withKey })).json.off, true);
  const on = await ask('/prepare/settings', { method: 'PUT', headers: json, body: JSON.stringify({ ingest: true }) }); assert.equal(on.json.ingest, true); assert.equal(on.json.available, true);
  const left = await ask('/prepare/skip?name=' + name + '&size=' + bytes.length + '&mtime=5', { method: 'PUT', headers: withKey }); assert.deepEqual(left.json, { excluded: true, freed: 0 }); const refused = await ask('/prepare/upload', { method: 'POST', headers: { ...withKey, ...tag }, body: bytes }); assert.equal(refused.json.state, 'excluded');
  assert.equal((await ask('/prepare/skip?name=' + name + '&size=' + bytes.length + '&mtime=5', { method: 'DELETE', headers: withKey })).json.excluded, false); const sent = await ask('/prepare/upload', { method: 'POST', headers: { ...withKey, ...tag }, body: bytes }); assert.equal(sent.status, 202);
  const held = await ask('/prepare/held', { headers: withKey }); assert.ok(held.json.count >= 1); await new Promise((r) => setTimeout(r, 300)); const cleared = await ask('/prepare/held', { method: 'DELETE', headers: withKey }); assert.equal(cleared.status, 200); assert.equal(typeof cleared.json.freed, 'number');
  assert.ok(fs.existsSync(path.join(home, '.foldbase', 'prepare-settings.log')), 'the changes were recorded as lines');
});
