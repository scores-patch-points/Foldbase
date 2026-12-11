// the upload route: a video the page sends is hashed as it arrives, held only whole, prepared in the background and its copy deleted; every way it can go wrong leaves nothing behind
import { test, after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import { createHash } from 'node:crypto'; import { spawnSync } from 'node:child_process';
import { makePrepareRoutes, UPLOAD } from '../prepare-routes.mjs'; import { PrepareQueue } from '../prepare-queue.mjs'; import { readSettings } from '../prepare-settings.mjs'; import { heldDir, listHeld } from '../prepare-held.mjs'; import { preparedDir, toolPaths } from '../prepare.mjs';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fb-routes-')), sha = (b) => createHash('sha256').update(b).digest('hex');
const say = (res, code, body, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(body)); };
const fakeTools = (home) => ({ FOLDBASE_PREPARE: '1', FOLDBASE_HOME: home, FOLDBASE_FFMPEG: '/usr/bin/true', FOLDBASE_FFPROBE: '/usr/bin/true', FOLDBASE_FACES: '/usr/bin/true', FOLDBASE_ROIENC: '/usr/bin/true' });
const servers = new Set(); after(() => { for (const s of servers) s.closeAllConnections?.(), s.close(); });      // a test that fails halfway must not keep the process alive
const serve = async (opts) => { const route = makePrepareRoutes(opts); const server = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); route(req, res, u, say).then((d) => { if (!d) say(res, 404, { error: 'nf' }); }); }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); servers.add(server); return { server, port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }; };
const call = (port, method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => { const r = http.request({ port, host: '127.0.0.1', method, path: url, headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => { const b = []; res.on('data', (d) => b.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: (() => { try { return JSON.parse(Buffer.concat(b).toString()); } catch { return null; } })() })); }); r.on('error', reject); if (body) r.write(body); r.end(); });
const up = (port, name, bytes, extra = {}) => call(port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': encodeURIComponent(name), 'x-fb-size': String(extra.declared ?? bytes.length), 'x-fb-mtime': '1700000000000' }, body: bytes });
const spy = (wanted = []) => { const calls = [], cancelled = [], forgot = []; return { calls, cancelled, forgot, stopped: 0, has: (sha) => wanted.includes(sha), verdictOf: () => null, forget(sha) { forgot.push(sha); }, cancel(sha) { cancelled.push(sha); }, stopAll() { this.stopped++; }, enqueue: (f, o) => { calls.push({ f, o, exists: fs.existsSync(f) }); return true; }, summary: () => ({ queued: calls.length, running: false }) }; };
const left = (home) => { try { return fs.readdirSync(path.join(home, 'held')); } catch { return []; } };      // what this device keeps of received videos (and any half-received part file)
test('off or without tools: status says so and says why, and everything else answers 503', async () => {
  const home = tmp(); const s = await serve({ env: { FOLDBASE_HOME: home, FOLDBASE_PREPARE: '0' } }); const st = await call(s.port, 'GET', '/prepare/status'); assert.equal(st.status, 200); assert.equal(st.json.available, false); assert.equal(st.json.off, true); assert.match(st.json.why, /FOLDBASE_PREPARE=0/);
  assert.equal((await up(s.port, 'a.mp4', Buffer.from('x'))).status, 503); assert.deepEqual((await call(s.port, 'GET', '/prepare/have?name=a&size=1&mtime=1')).json, { known: false }, 'what was received is true whether or not preparing is on'); assert.equal((await call(s.port, 'GET', `/prepare/video?sha=${'ab'.repeat(32)}`)).status, 503); assert.deepEqual(left(home), []); await s.close();
});
test('a video is hashed as it arrives, held only whole, named by its hash, and handed to the queue to be prepared and deleted', async () => {
  const home = tmp(), env = fakeTools(home), q = spy(), s = await serve({ env, queue: q }), bytes = Buffer.from('not really a video but the route does not care '.repeat(5000));
  const r = await up(s.port, 'Holiday.mp4.txt', bytes); assert.equal(r.status, 415, 'a name that does not END as a video is refused before anything is written'); assert.deepEqual(left(home), []);
  const ok = await up(s.port, '../../evil.MP4', bytes); assert.equal(ok.status, 202); assert.deepEqual(ok.json, { state: 'queued', sha256: sha(bytes) });
  assert.equal(q.calls.length, 1); assert.equal(q.calls[0].f, path.join(home, 'held', `${sha(bytes)}.mp4`), 'named by the hash, never by anything the page sent'); assert.ok(q.calls[0].exists); assert.deepEqual(q.calls[0].o, { sha256: sha(bytes) }, 'the copy is kept, not a temporary one'); assert.deepEqual(fs.readFileSync(q.calls[0].f), bytes);
  assert.deepEqual(left(home), [`${sha(bytes)}.mp4`], 'no part file is left'); const have = await call(s.port, 'GET', `/prepare/have?name=${encodeURIComponent('../../evil.MP4')}&size=${bytes.length}&mtime=1700000000000`); assert.equal(have.json.known, true); assert.equal(have.json.sha256, sha(bytes));
  assert.equal((await call(s.port, 'GET', '/prepare/have?name=other.mp4&size=1&mtime=1')).json.known, false); await s.close();
});
test('a video this device already holds ready is not prepared again: the answer is "already", and its copy is kept once for a player to use', async () => {
  const home = tmp(), env = fakeTools(home), q = spy(), s = await serve({ env, queue: q }), bytes = Buffer.from('ready already'); fs.mkdirSync(preparedDir(sha(bytes), { env }), { recursive: true });
  fs.writeFileSync(path.join(preparedDir(sha(bytes), { env }), 'manifest.json'), JSON.stringify({ process: 'x', complete: true, ready_segments: 1, segments: [{}] }));
  const r = await up(s.port, 'again.mp4', bytes); assert.deepEqual([r.status, r.json.state], [200, 'already']); assert.equal(q.calls.length, 0); assert.deepEqual(left(home), [`${sha(bytes)}.mp4`]); await s.close();
});
test('a file that is not the size the page declared is refused and leaves nothing', async () => {
  const home = tmp(), s = await serve({ env: fakeTools(home), queue: spy() }), bytes = Buffer.alloc(1000, 7);
  const big = await call(s.port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': 'a.mp4', 'x-fb-size': '500', 'x-fb-mtime': '1' }, body: bytes }); assert.equal(big.status, 400); assert.match(big.json.error, /larger than/);
  const small = await up(s.port, 'a.mp4', bytes, { declared: 5000 }); assert.equal(small.status, 400); assert.deepEqual([small.json.received, small.json.declared], [1000, 5000]); assert.equal((await call(s.port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': 'a.mp4' }, body: bytes })).status, 400, 'no declared size'); assert.deepEqual(left(home), []); await s.close();
});
test('a client that goes away mid-upload leaves nothing behind, and the next upload is accepted', async () => {
  const home = tmp(), q = spy(), s = await serve({ env: fakeTools(home), queue: q });
  await new Promise((resolve) => { const sock = net.connect(s.port, '127.0.0.1', () => { sock.write('POST /prepare/upload HTTP/1.1\r\nhost: x\r\nx-fb-name: gone.mp4\r\nx-fb-size: 1000000\r\nx-fb-mtime: 1\r\ncontent-length: 1000000\r\n\r\n' + 'x'.repeat(5000)); setTimeout(() => { sock.destroy(); setTimeout(resolve, 150); }, 100); }); });
  assert.deepEqual(left(home), [], 'the half-received copy is deleted'); assert.equal(q.calls.length, 0); const ok = await up(s.port, 'next.mp4', Buffer.from('next')); assert.equal(ok.status, 202); await s.close();
});
test('one upload at a time: a second is told to wait', async () => {
  const home = tmp(), s = await serve({ env: fakeTools(home), queue: spy() });
  const slow = new Promise((resolve) => { const sock = net.connect(s.port, '127.0.0.1', () => { sock.write('POST /prepare/upload HTTP/1.1\r\nhost: x\r\nx-fb-name: slow.mp4\r\nx-fb-size: 10\r\nx-fb-mtime: 1\r\ncontent-length: 10\r\n\r\nabc'); setTimeout(() => resolve(sock), 80); }); });
  const sock = await slow; const second = await up(s.port, 'second.mp4', Buffer.from('2')); assert.equal(second.status, 429); assert.equal(second.headers['retry-after'], '5'); sock.write('defghij'); await new Promise((r) => setTimeout(r, 150)); sock.destroy();
  assert.equal((await up(s.port, 'third.mp4', Buffer.from('3'))).status, 202, 'free again once the first finished'); await s.close();
});
test('not enough free disk is refused before anything is written', async () => {
  const home = tmp(), s = await serve({ env: fakeTools(home), queue: spy(), statfs: async () => ({ bavail: 1, bsize: 1000 }) }); const r = await up(s.port, 'big.mp4', Buffer.alloc(600, 1));
  assert.equal(r.status, 507); assert.equal(r.json.needed, 600 * UPLOAD.freeFactor); assert.equal(r.json.free, 1000); assert.deepEqual(left(home), []); await s.close();
});
test('a prepared video can be asked about and removed by its hash, and a bad hash is refused', async () => {
  const home = tmp(), env = fakeTools(home), s = await serve({ env, queue: spy() }), h = 'ab'.repeat(32);
  assert.equal((await call(s.port, 'GET', `/prepare/video?sha=${h}`)).json.state, 'none'); fs.mkdirSync(preparedDir(h, { env }), { recursive: true }); fs.writeFileSync(path.join(preparedDir(h, { env }), 'x.bin'), 'abcd');
  const del = await call(s.port, 'DELETE', `/prepare/video?sha=${h}`); assert.equal(del.json.freed, 4); assert.equal(fs.existsSync(preparedDir(h, { env })), false); assert.equal((await call(s.port, 'GET', '/prepare/video?sha=zz')).status, 400); await s.close();
});
const t = toolPaths({ ...process.env }); const have = process.env.FOLDBASE_PREPARE_TOOLS && t.ffmpeg && t.faces && t.roienc;
test('end to end with the real tools: a clip is uploaded, prepared by the queue, its copy deleted, and the original untouched', { skip: have ? false : 'set FOLDBASE_PREPARE_TOOLS to a Slate bin folder', timeout: 300000 }, async () => {
  const dir = tmp(), home = path.join(dir, 'home'), env = { ...process.env, FOLDBASE_PREPARE: '1', FOLDBASE_HOME: home }, src = path.join(dir, 'clip.mp4'); const s = await serve({ env });
  assert.equal(spawnSync(t.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', src]).status, 0); const bytes = fs.readFileSync(src);
  const r = await up(s.port, 'clip.mp4', bytes); assert.equal(r.status, 202); const h = r.json.sha256; assert.equal(h, sha(bytes));
  let st; for (let i = 0; i < 400; i++) { st = (await call(s.port, 'GET', `/prepare/video?sha=${h}`)).json; if (st.state === 'ready') break; await new Promise((x) => setTimeout(x, 250)); }
  assert.equal(st.state, 'ready'); assert.deepEqual(left(home), [`${h}.mp4`], 'the copy is kept once it is prepared, for a player'); assert.deepEqual(fs.readFileSync(src), bytes); const again = await up(s.port, 'clip.mp4', bytes); assert.equal(again.json.state, 'already'); await s.close();
});
test('a video that could not be prepared is said to have failed (with why), so it is not sent again; removing it lets it be tried again', async () => {
  const home = tmp(), env = fakeTools(home), calls = []; const queue = new PrepareQueue({ env, settleMs: 5, prepare: async (a) => { calls.push(a.sha256); throw Object.assign(new Error('not a video'), { code: 'encode' }); } }); const s = await serve({ env, queue }), bytes = Buffer.from('junk bytes '.repeat(500));
  const r = await up(s.port, 'junk.mp4', bytes); assert.equal(r.status, 202); await queue.idle(); const have = () => call(s.port, 'GET', `/prepare/have?name=junk.mp4&size=${bytes.length}&mtime=1700000000000`).then((x) => x.json);
  const h = await have(); assert.deepEqual([h.known, h.state, h.failed, h.why], [true, 'none', true, 'encode: not a video']); assert.equal(h.waiting, undefined);
  const again = await up(s.port, 'junk.mp4', bytes); assert.equal(again.status, 202); await queue.idle(); assert.equal(calls.length, 1, 'a second copy is not tried'); assert.deepEqual(left(home), [`${sha(bytes)}.mp4`], 'and it is the same one copy, not two');
  assert.equal((await call(s.port, 'GET', `/prepare/video?sha=${sha(bytes)}`)).json.failed, true); await call(s.port, 'DELETE', `/prepare/video?sha=${sha(bytes)}`); assert.equal((await have()).failed, undefined, 'removing forgets it'); await up(s.port, 'junk.mp4', bytes); await queue.idle(); assert.equal(calls.length, 2, 'tried again after it was removed'); await s.close();
});

const putJson = (port, url, body) => call(port, 'PUT', url, { headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
test('turning preparing off in Settings stops it: status says off, uploads are refused, the queue is stopped; turning it on again picks up copies that were never prepared; bad requests are refused', async () => {
  const home = tmp(), env = fakeTools(home), q = spy(), s = await serve({ env, queue: q }), bytes = Buffer.from('held but never prepared '.repeat(20)), put = (b) => putJson(s.port, '/prepare/settings', b);
  const g = (await call(s.port, 'GET', '/prepare/settings')).json; assert.deepEqual([g.ingest, g.available, g.excluded, g.held.count, g.process], [true, true, 0, 0, 'prepare/1']);
  const off = await put({ ingest: false }); assert.deepEqual([off.status, off.json.ingest, off.json.off, off.json.available], [200, false, true, false]); assert.equal(q.stopped, 1); assert.equal(readSettings(home).ingest, false);
  const st = (await call(s.port, 'GET', '/prepare/status')).json; assert.deepEqual([st.available, st.ingest, st.off], [false, false, true]); assert.match(st.why, /turned off in Settings/);
  const refused = await up(s.port, 'a.mp4', bytes); assert.equal(refused.status, 503); assert.equal(refused.json.off, true); assert.deepEqual(left(home), []);
  assert.equal((await call(s.port, 'GET', '/prepare/settings')).status, 200, 'the switch can always be read'); assert.equal((await call(s.port, 'GET', '/prepare/held')).status, 200);
  fs.mkdirSync(path.join(home, 'held'), { recursive: true }); fs.writeFileSync(path.join(home, 'held', `${sha(bytes)}.mp4`), bytes);
  const on = await put({ ingest: true }); assert.equal(on.json.ingest, true); assert.deepEqual(q.calls.map((c) => c.o), [{ sha256: sha(bytes) }], 'the copy that was never prepared is picked up again');
  for (const bad of [{ ingest: 'yes' }, {}, { tools: '/no/such/folder' }, { tools: 5 }, '{nope', '[1]']) assert.equal((await put(bad)).status, 400, JSON.stringify(bad)); assert.equal((await call(s.port, 'POST', '/prepare/settings')).status, 405);
  const tools = tmp(); assert.equal((await put({ tools })).json.tools, tools); assert.equal((await put({ tools: null })).json.tools, null); assert.equal(readSettings(home).ingest, true, 'one setting does not undo the other'); await s.close();
});
test('a video can be left out: by name before it is sent (its body is never read), by hash after; leaving it out stops it and removes its prepared data and kept copy; taking it back in lets it be sent again', async () => {
  const home = tmp(), env = fakeTools(home), q = spy(), s = await serve({ env, queue: q }), bytes = Buffer.from('a video to leave out '.repeat(30)), mt = '1700000000000', name = 'a b.mp4';
  const by = `name=${encodeURIComponent(name)}&size=${bytes.length}&mtime=${mt}`, sk = (m, query) => call(s.port, m, `/prepare/skip?${query}`);
  assert.equal((await sk('GET', 'name=x')).status, 400); assert.equal((await sk('PUT', '')).status, 400); assert.equal((await sk('GET', 'sha=zz')).status, 400);
  assert.deepEqual((await sk('PUT', by)).json, { excluded: true, freed: 0 }); assert.equal((await sk('GET', by)).json.excluded, true); assert.deepEqual((await call(s.port, 'GET', `/prepare/have?${by}`)).json, { known: false, excluded: true });
  const early = await up(s.port, name, bytes); assert.deepEqual([early.status, early.json.state], [200, 'excluded']); assert.deepEqual(left(home), []); assert.equal(q.calls.length, 0);
  assert.deepEqual((await sk('DELETE', by)).json, { excluded: false }); const ok = await up(s.port, name, bytes); assert.equal(ok.status, 202); const h = sha(bytes); assert.deepEqual(left(home), [`${h}.mp4`]); assert.equal((await call(s.port, 'GET', `/prepare/have?${by}`)).json.held, true);
  fs.mkdirSync(preparedDir(h, { env }), { recursive: true }); fs.writeFileSync(path.join(preparedDir(h, { env }), 'x.bin'), 'abcd'); const gone = await sk('PUT', `sha=${h}`); assert.deepEqual(gone.json, { excluded: true, freed: 4 + bytes.length }); assert.deepEqual(q.cancelled, [h]); assert.deepEqual(left(home), []); assert.equal(fs.existsSync(preparedDir(h, { env })), false);
  assert.equal((await call(s.port, 'GET', `/prepare/have?${by}`)).json.excluded, true, 'the name it was sent under is left out too, now that its hash is known');
  const again = await up(s.port, 'another name.mp4', bytes); assert.deepEqual([again.status, again.json.state, again.json.sha256], [200, 'excluded', h], 'the same bytes under another name are found out by their hash'); assert.deepEqual(left(home), [], 'and no copy is kept'); assert.equal(q.calls.length, 1);
  await sk('DELETE', `sha=${h}`); await sk('DELETE', by); assert.deepEqual(q.forgot.slice(-1), [h]); assert.equal((await up(s.port, name, bytes)).status, 202); assert.equal(q.calls.length, 2); await s.close();
});
test('kept copies are counted and can all be removed except those waiting; unused ones age out; the oldest go first when a new video needs room, and it is refused only if that is not enough', async () => {
  const home = tmp(), env = fakeTools(home), waiting = 'a1'.repeat(32), q = spy([waiting]), dir = path.join(home, 'held'), DAY = 86400000;
  const mk = (sha, n, ageDays) => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `${sha}.mp4`); fs.writeFileSync(f, Buffer.alloc(n, 1)); const t = new Date(Date.now() - ageDays * DAY); fs.utimesSync(f, t, t); return f; };
  mk(waiting, 100, 30); mk('b2'.repeat(32), 100, 2); const s = await serve({ env, queue: q }); const hs = await call(s.port, 'GET', '/prepare/held'); assert.deepEqual([hs.json.count, hs.json.bytes], [2, 200]);
  assert.deepEqual((await call(s.port, 'DELETE', '/prepare/held')).json, { freed: 100 }); assert.deepEqual(left(home), [`${waiting}.mp4`], 'the one waiting to be prepared stays, however old'); assert.equal((await call(s.port, 'DELETE', '/prepare/held', {})).status, 200); await s.close();
  const home2 = tmp(), env2 = fakeTools(home2), dir2 = path.join(home2, 'held'); fs.mkdirSync(dir2, { recursive: true }); const old = path.join(dir2, `${'c3'.repeat(32)}.mp4`), mid = path.join(dir2, `${'d4'.repeat(32)}.mp4`), fresh = path.join(dir2, `${'e5'.repeat(32)}.mp4`), stale = path.join(dir2, `${'f6'.repeat(32)}.mp4`);
  for (const [f, age] of [[old, 3], [mid, 2], [fresh, 1], [stale, 9]]) { fs.writeFileSync(f, Buffer.alloc(200, 1)); const t = new Date(Date.now() - age * DAY); fs.utimesSync(f, t, t); }
  const disk = (cap) => async () => ({ bsize: 1, bavail: Math.max(0, cap - listHeld(env2).reduce((a, h) => a + h.bytes, 0)) }); const s2 = await serve({ env: env2, queue: spy(), statfs: disk(1000) });
  const r = await up(s2.port, 'new.mp4', Buffer.alloc(400, 9)); assert.equal(r.status, 202); const names = left(home2); assert.ok(!names.includes(`${'f6'.repeat(32)}.mp4`), 'the one unused for over a week went'); assert.ok(!names.includes(`${'c3'.repeat(32)}.mp4`) && !names.includes(`${'d4'.repeat(32)}.mp4`), 'the oldest went to make room'); assert.ok(names.includes(`${'e5'.repeat(32)}.mp4`), 'the newest stayed: no more went than needed'); assert.equal(names.length, 2); await s2.close();
  const home3 = tmp(), env3 = fakeTools(home3), w3 = 'a7'.repeat(32); fs.mkdirSync(path.join(home3, 'held'), { recursive: true }); fs.writeFileSync(path.join(home3, 'held', `${w3}.mp4`), Buffer.alloc(900, 1)); const s3 = await serve({ env: env3, queue: spy([w3]), statfs: async () => ({ bsize: 1, bavail: 100 }) });
  const no = await up(s3.port, 'big.mp4', Buffer.alloc(400, 9)); assert.equal(no.status, 507); assert.deepEqual(left(home3), [`${w3}.mp4`], 'a copy that is waiting is never removed to make room'); await s3.close();
});
test('copies from an earlier run that were never prepared are picked up when the routes start, and those left out, ready, or already waiting are not', async () => {
  const home = tmp(), env = fakeTools(home), dir = path.join(home, 'held'); fs.mkdirSync(dir, { recursive: true }); const ids = ['11', '22', '33', '44'].map((c) => c.repeat(32));
  for (const id of ids) fs.writeFileSync(path.join(dir, `${id}.mp4`), id); fs.writeFileSync(path.join(dir, 'stray.part'), 'half');
  fs.writeFileSync(path.join(home, 'prepare-settings.json'), JSON.stringify({ ingest: true, tools: null, skipped: { [ids[1]]: 'then' } })); fs.mkdirSync(preparedDir(ids[2], { env }), { recursive: true }); fs.writeFileSync(path.join(preparedDir(ids[2], { env }), 'manifest.json'), JSON.stringify({ process: 'x', complete: true, ready_segments: 1, segments: [{}] }));
  const q = spy([ids[3]]); const s = await serve({ env, queue: q }); assert.deepEqual(q.calls.map((c) => c.o.sha256), [ids[0]]); assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.part')), [], 'and a part file from a crash is swept'); await s.close();
});

test('a video can be KEPT for a watch link whether or not preparing is on, and even if it was left out of preparing: it is kept, and not prepared', async () => {
  const home = tmp(), q = spy(), bytes = Buffer.from('a video to share '.repeat(40)), share = (port, name = 'share.mp4') => call(port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': name, 'x-fb-size': String(bytes.length), 'x-fb-mtime': '9', 'x-fb-purpose': 'share' }, body: bytes });
  const off = await serve({ env: { ...fakeTools(home), FOLDBASE_PREPARE: '0' }, queue: q }); assert.equal((await up(off.port, 'a.mp4', bytes)).status, 503, 'an ordinary upload is still refused while it is off');
  const r = await share(off.port); assert.deepEqual([r.status, r.json.state, r.json.sha256], [200, 'kept', sha(bytes)]); assert.deepEqual(left(home), [`${sha(bytes)}.mp4`]); assert.equal(q.calls.length, 0, 'kept, not prepared'); const have = (await call(off.port, 'GET', '/prepare/have?name=share.mp4&size=' + bytes.length + '&mtime=9')).json; assert.deepEqual([have.known, have.held], [true, true]); await off.close();
  const home2 = tmp(), q2 = spy(), on = await serve({ env: fakeTools(home2), queue: q2 }); const k = `share.mp4|${bytes.length}|9`; await call(on.port, 'PUT', `/prepare/skip?name=share.mp4&size=${bytes.length}&mtime=9`);
  const plainLeftOut = await call(on.port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': 'share.mp4', 'x-fb-size': String(bytes.length), 'x-fb-mtime': '9' }, body: bytes }); assert.equal(plainLeftOut.json.state, 'excluded', 'an ordinary upload of a video left out is refused'); const mine = await call(on.port, 'POST', '/prepare/upload', { headers: { 'x-fb-name': 'share.mp4', 'x-fb-size': String(bytes.length), 'x-fb-mtime': '9', 'x-fb-purpose': 'share' }, body: bytes });
  assert.deepEqual([mine.status, mine.json.state], [200, 'kept']); assert.equal(q2.calls.length, 0, 'left out of preparing: not prepared'); assert.ok(k); const home3 = tmp(), q3 = spy(), plain = await serve({ env: fakeTools(home3), queue: q3 }); const both = await share(plain.port, 'other.mp4'); assert.deepEqual([both.status, both.json.state], [202, 'queued']); assert.equal(q3.calls.length, 1, 'with preparing on, a shared video is prepared as well'); await on.close(); await plain.close();
});
test('links are reached through the same key-gated route, whether or not preparing is on', async () => {
  const home = tmp(), env = { ...fakeTools(home), FOLDBASE_PREPARE: '0' }, s = await serve({ env, queue: spy() }), bytes = Buffer.from('shared '.repeat(30)); fs.mkdirSync(path.join(home, 'held'), { recursive: true }); fs.writeFileSync(path.join(home, 'held', `${sha(bytes)}.mp4`), bytes);
  const j = await call(s.port, 'POST', '/prepare/link', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256: sha(bytes), title: 'T' }) }); assert.equal(j.status, 200); assert.equal(j.json.reach, 'local'); assert.match(j.json.path, /^\/w\/[A-Za-z0-9_-]{22}$/); assert.equal(j.json.url, undefined, 'no address is made up when none is known');
  assert.equal((await call(s.port, 'GET', '/prepare/links')).json.links.length, 1); await s.close();
});
