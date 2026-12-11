// prepare-page.js: the page's side of handing an imported video to this computer's server: one at a time, never re-sent, waits when busy, says why when it cannot, never throws
import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import vm from 'node:vm';
const src = fs.readFileSync(new URL('../prepare-page.js', import.meta.url), 'utf8');
const deq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);      // objects made inside the vm have another Object prototype: compare what they say, not where they came from
const file = (name = 'clip.mp4', size = 5000, lastModified = 1700000000000) => ({ name, size, lastModified });
function world({ status = { status: 200, body: { available: true } }, have = { known: false }, uploads = [], reply = () => ({}) } = {}) {
  const log = { fetches: [], xhrs: [], waits: [] }; const queue = [...uploads];
  class XHR { constructor() { this.headers = {}; this.upload = {}; log.xhrs.push(this); } open(m, u) { this.method = m; this.url = u; } setRequestHeader(k, v) { this.headers[k] = v; } getResponseHeader(k) { return this.retry && k.toLowerCase() === 'retry-after' ? this.retry : null; } abort() { this.aborted = true; this.onabort && this.onabort(); }
    send(body) { this.sent = body; const next = queue.shift(); if (!next || next.hold) { this.held = next; return; } this.finish(next); }
    finish(n) { if (n.progress) for (const f of n.progress) this.upload.onprogress && this.upload.onprogress({ lengthComputable: true, loaded: f, total: 1 }); if (n.error) return this.onerror(); this.status = n.status; this.responseText = JSON.stringify(n.body || {}); this.retry = n.retry; this.onload(); } }
  const fetchFn = async (url, o = {}) => { log.fetches.push({ url, o }); if (typeof status === 'function') status = status(); if (url === '/prepare/status') { if (status.throws) throw new Error('down'); return { status: status.status, ok: status.status === 200, json: async () => status.body }; }
    if (url.startsWith('/prepare/have')) return { status: 200, ok: true, json: async () => have }; const r = reply(url, o); const code = r.status ?? 200; if (r.throws) throw new Error('down'); return { status: code, ok: code < 400, json: async () => r.body ?? {} }; };
  const ctx = vm.createContext({ fetch: fetchFn, XMLHttpRequest: XHR, Promise, Date, JSON, Math, Number, String, encodeURIComponent, setTimeout: (f, ms) => { log.waits.push(ms); f(); return 0; }, clearTimeout() {}, console });
  vm.runInContext(src + '\n;globalThis.api = { EODB_PREPARE };', ctx); return { api: ctx.api.EODB_PREPARE, log, queue };
}
test('only a video with something in it is sent; anything else is skipped without a request', async () => {
  const w = world(); for (const f of [file('notes.txt'), file('a.mp4', 0), null, { name: 'x.mp4' }]) assert.equal((await w.api.send(f)).state, 'skipped'); assert.equal(w.log.fetches.length, 0); assert.equal(w.log.xhrs.length, 0);
});
test('it says why it cannot: not paired, not turned on, no server, not here', async () => {
  let w = world({ status: { status: 401, body: {} } }); deq(await w.api.send(file()), { state: 'unpaired', why: 'unpaired' });
  w = world({ status: { status: 200, body: { available: false, why: 'off: set FOLDBASE_PREPARE=1' } } }); deq(await w.api.send(file()), { state: 'unavailable', why: 'off: set FOLDBASE_PREPARE=1' });
  w = world({ status: { status: 404, body: {} } }); deq(await w.api.send(file()), { state: 'unavailable', why: 'not here' }); w = world({ status: { throws: true } }); deq(await w.api.send(file()), { state: 'unavailable', why: 'no server' }); assert.equal(w.log.xhrs.length, 0, 'nothing is sent when it cannot be received');
});
test('a file the server already holds ready is not sent again', async () => { const w = world({ have: { known: true, state: 'ready', sha256: 'ab'.repeat(32) } }); deq(await w.api.send(file()), { state: 'already', sha256: 'ab'.repeat(32) }); assert.equal(w.log.xhrs.length, 0); assert.ok(w.log.fetches.some((f) => f.url.includes('/prepare/have?name=clip.mp4&size=5000&mtime=1700000000000'))); });
test('an upload carries the name (percent-encoded), the size and the time, the pairing cookie, and reports progress', async () => {
  const w = world({ uploads: [{ status: 202, body: { state: 'queued', sha256: 'cd'.repeat(32) }, progress: [0.5, 1] }] }); const seen = [], f = file('Holiday 2026 é.mp4', 777);
  deq(await w.api.send(f, { onProgress: (p) => seen.push(p) }), { state: 'queued', sha256: 'cd'.repeat(32) }); const x = w.log.xhrs[0];
  assert.equal(x.method, 'POST'); assert.equal(x.url, '/prepare/upload'); assert.equal(x.withCredentials, true); assert.equal(decodeURIComponent(x.headers['x-fb-name']), 'Holiday 2026 é.mp4'); assert.equal(x.headers['x-fb-size'], '777'); assert.equal(x.headers['x-fb-mtime'], '1700000000000'); assert.equal(x.sent, f); deq(seen, [0.5, 1]);
  const r = await world({ uploads: [{ status: 200, body: { state: 'already', sha256: 'ee'.repeat(32) } }] }).api.send(file()); deq(r, { state: 'already', sha256: 'ee'.repeat(32) });
});
test('a busy server is waited for (the time it names, at most thirty seconds) and then the video is sent', async () => {
  const w = world({ uploads: [{ status: 429, body: {}, retry: '5' }, { status: 429, body: {}, retry: '900' }, { status: 202, body: { state: 'queued', sha256: 'aa'.repeat(32) } }] }); assert.equal((await w.api.send(file())).state, 'queued'); deq(w.log.waits, [5000, 30000]); assert.equal(w.log.xhrs.length, 3);
  const forever = world({ uploads: Array.from({ length: 60 }, () => ({ status: 429, body: {}, retry: '1' })) }); deq(await forever.api.send(file()), { state: 'failed', why: 'the server stayed busy' }); assert.equal(forever.log.xhrs.length, 40, 'it gives up after a fixed number of tries');
});
test('what the server refuses is named: no room, turned off, not paired, a failure', async () => {
  const r = async (status, body = {}) => world({ uploads: [{ status, body }] }).api.send(file());
  deq(await r(507), { state: 'no-room', why: 'not enough free disk' }); deq(await r(503, { why: 'missing roienc' }), { state: 'unavailable', why: 'missing roienc' }); deq(await r(401), { state: 'unpaired', why: 'unpaired' });
  deq(await r(400, { error: 'the size received is not the size declared' }), { state: 'failed', why: 'the size received is not the size declared' }); deq(await r(500), { state: 'failed', why: 'status 500' });
  deq(await world({ uploads: [{ error: true }] }).api.send(file()), { state: 'failed', why: 'status 0' });
});
test('cancelling stops the upload and says so; a signal already aborted sends nothing', async () => {
  const c = new AbortController(); c.abort(); const w0 = world(); deq(await w0.api.send(file(), { signal: c.signal }), { state: 'cancelled' }); assert.equal(w0.log.xhrs.length, 0);
  const ac = new AbortController(), w = world({ uploads: [{ hold: true }] }); const p = w.api.send(file(), { signal: ac.signal }); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); ac.abort(); deq(await p, { state: 'cancelled' }); assert.equal(w.log.xhrs[0].aborted, true);
});
test('videos go one at a time, in the order they were handed over, and a failure does not stop the line', async () => {
  const w = world({ uploads: [{ hold: true }, { status: 202, body: { state: 'queued', sha256: '22'.repeat(32) } }, { status: 202, body: { state: 'queued', sha256: '33'.repeat(32) } }] });
  const a = w.api.send(file('a.mp4', 1)), b = w.api.send(file('b.mp4', 2)), c = w.api.send(file('c.mp4', 3)); for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); assert.equal(w.log.xhrs.length, 1, 'only the first is being sent'); assert.equal(w.log.xhrs[0].headers['x-fb-size'], '1');
  w.log.xhrs[0].finish({ status: 500, body: {} }); assert.equal((await a).state, 'failed'); assert.equal((await b).sha256, '22'.repeat(32)); assert.equal((await c).sha256, '33'.repeat(32)); deq(w.log.xhrs.map((x) => x.headers['x-fb-size']), ['1', '2', '3']);
});
test('asking and removing by hash never throw, and a missing answer is none', async () => { const w = world(); deq(await w.api.video('ab'.repeat(32)), {}); const ctx = vm.createContext({ fetch: async () => { throw new Error('x'); }, XMLHttpRequest: class {}, Promise, Date, JSON, encodeURIComponent, setTimeout, clearTimeout }); vm.runInContext(src + '\n;globalThis.api = { EODB_PREPARE };', ctx); deq(await ctx.api.EODB_PREPARE.video('x'), { state: 'none', readySegments: 0 }); deq(await ctx.api.EODB_PREPARE.remove('x'), { freed: 0 }); });
test('a video the server already holds, is preparing, or has failed on is not sent again, and each says so', async () => {
  let w = world({ have: { known: true, sha256: 'ab'.repeat(32), state: 'none', waiting: true } }); deq(await w.api.send(file()), { state: 'queued', sha256: 'ab'.repeat(32) }); assert.equal(w.log.xhrs.length, 0);
  w = world({ have: { known: true, sha256: 'cd'.repeat(32), state: 'none', failed: true, why: 'encode: not a video' } }); deq(await w.api.send(file()), { state: 'failed', why: 'encode: not a video', sha256: 'cd'.repeat(32) }); assert.equal(w.log.xhrs.length, 0);
  w = world({ have: { known: true, sha256: 'ef'.repeat(32), state: 'partial' }, uploads: [{ status: 202, body: { state: 'queued', sha256: 'ef'.repeat(32) } }] }); assert.equal((await w.api.send(file())).state, 'queued'); assert.equal(w.log.xhrs.length, 1, 'known but neither ready, waiting nor failed: it is sent');
});

test('when the owner turned it off, nothing is sent and the answer is "off" (not "unavailable"), from the status and from an upload that was refused', async () => {
  let w = world({ status: { status: 200, body: { available: false, off: true, why: 'turned off in Settings' } } }); deq(await w.api.available(), { ok: false, why: 'turned off in Settings', off: true }); deq(await w.api.send(file()), { state: 'off', why: 'turned off in Settings' }); assert.equal(w.log.xhrs.length, 0);
  w = world({ uploads: [{ status: 503, body: { available: false, off: true, why: 'turned off in Settings' } }] }); deq(await w.api.send(file()), { state: 'off', why: 'turned off in Settings' });
  w = world({ status: { status: 200, body: { available: false, why: 'missing ffmpeg' } } }); deq(await w.api.send(file()), { state: 'unavailable', why: 'missing ffmpeg' });
});
test('a video the owner left out is not sent: the server says so before and after the file is known, and an upload that is told so', async () => {
  let w = world({ have: { known: false, excluded: true } }); deq(await w.api.send(file()), { state: 'excluded' }); assert.equal(w.log.xhrs.length, 0);
  w = world({ have: { known: true, sha256: 'ab'.repeat(32), state: 'ready', excluded: true } }); deq(await w.api.send(file()), { state: 'excluded', sha256: 'ab'.repeat(32) }, 'left out beats "already"'); assert.equal(w.log.xhrs.length, 0);
  w = world({ uploads: [{ status: 200, body: { state: 'excluded', sha256: 'cd'.repeat(32) } }] }); deq(await w.api.send(file()), { state: 'excluded', sha256: 'cd'.repeat(32) });
});
test('the owner\'s switches: read the settings, turn it on or off, name the tools folder; each forgets what was known about availability, and none throws', async () => {
  const sent = []; const w = world({ reply: (url, o) => { sent.push([o.method || 'GET', url, o.body && JSON.parse(o.body)]); return url === '/prepare/settings' && o.method === 'PUT' ? { body: { ingest: JSON.parse(o.body).ingest ?? true, tools: null } } : { body: { ingest: true, held: { count: 0, bytes: 0, days: 7 } } }; } });
  assert.equal((await w.api.settings()).ingest, true); await w.api.available(); const before = w.log.fetches.filter((f) => f.url === '/prepare/status').length; await w.api.available(); assert.equal(w.log.fetches.filter((f) => f.url === '/prepare/status').length, before, 'availability is kept for a while');
  deq(await w.api.setIngest(false), { ingest: false, tools: null }); await w.api.available(); assert.equal(w.log.fetches.filter((f) => f.url === '/prepare/status').length, before + 1, 'turning it off or on makes the page ask again');
  await w.api.setTools('/Users/me/slate/bin'); await w.api.setTools(''); deq(sent.filter((x) => x[0] === 'PUT').map((x) => x[2]), [{ ingest: false }, { tools: '/Users/me/slate/bin' }, { tools: null }]);
  const ctx = (reply) => world({ reply }).api; deq(await ctx(() => ({ status: 401 })).setIngest(true), { error: 'unpaired', unpaired: true }); deq(await ctx(() => ({ throws: true })).settings(), { error: 'no server' }); deq(await ctx(() => ({ status: 400, body: { error: 'that folder is not here' } })).setTools('/x'), { error: 'that folder is not here' });
});
test('a video is left out or taken back in by its hash or by what the page knew it by, and asking about it never throws', async () => {
  const sent = []; const w = world({ reply: (url, o) => { sent.push([o.method || 'GET', url]); return { body: { excluded: (o.method || 'GET') !== 'DELETE', ...(o.method === 'PUT' ? { freed: 12 } : {}) } }; } });
  deq(await w.api.exclude('ab'.repeat(32)), { excluded: true, freed: 12 }); deq(await w.api.include({ name: 'Holiday é.mp4', size: 99, lastModified: 1700000000000 }), { excluded: false }); deq(await w.api.excluded({ name: 'a.mp4', size: 1 }), { excluded: true });
  deq(sent, [['PUT', `/prepare/skip?sha=${'ab'.repeat(32)}`], ['DELETE', `/prepare/skip?name=${encodeURIComponent('Holiday é.mp4')}&size=99&mtime=1700000000000`], ['GET', '/prepare/skip?name=a.mp4&size=1&mtime=0']]);
  deq(await world({ reply: () => ({ throws: true }) }).api.excluded('x'), { excluded: false, error: 'no server' }, 'if the server cannot be asked, it is not claimed that a video is left out');
});
test('the kept copies can be counted and removed', async () => { const sent = []; const w = world({ reply: (url, o) => { sent.push([o.method || 'GET', url]); return { body: o.method === 'DELETE' ? { freed: 5 } : { count: 2, bytes: 9, days: 7 } }; } }); deq(await w.api.held(), { count: 2, bytes: 9, days: 7 }); deq(await w.api.clearHeld(), { freed: 5 }); deq(sent, [['GET', '/prepare/held'], ['DELETE', '/prepare/held']]); });

test('a video can be sent to be KEPT for a link even when preparing is off: no availability check, the held copy is not sent again, and the answer is kept, queued or already', async () => {
  let w = world({ status: { status: 200, body: { available: false, off: true, why: 'turned off in Settings' } }, uploads: [{ status: 200, body: { state: 'kept', sha256: 'ab'.repeat(32) } }] }); deq(await w.api.share(file()), { state: 'kept', sha256: 'ab'.repeat(32) }); assert.equal(w.log.xhrs[0].headers['x-fb-purpose'], 'share'); assert.equal(w.log.fetches.some((f) => f.url === '/prepare/status'), false, 'it does not ask whether preparing is on');
  w = world({ status: { status: 200, body: { available: false, off: true } }, have: { known: true, sha256: 'cd'.repeat(32), state: 'none', held: true } }); deq(await w.api.share(file()), { state: 'kept', sha256: 'cd'.repeat(32) }); assert.equal(w.log.xhrs.length, 0, 'already kept: not sent again');
  w = world({ have: { known: true, sha256: 'ef'.repeat(32), state: 'ready', held: true } }); deq(await w.api.share(file()), { state: 'already', sha256: 'ef'.repeat(32) });
  w = world({ uploads: [{ status: 202, body: { state: 'queued', sha256: '12'.repeat(32) } }] }); deq(await w.api.share(file()), { state: 'queued', sha256: '12'.repeat(32) }); w = world({ uploads: [{ status: 507, body: {} }] }); deq(await w.api.share(file()), { state: 'no-room', why: 'not enough free disk' });
  w = world({ have: { known: false, excluded: true }, uploads: [{ status: 200, body: { state: 'kept', sha256: '34'.repeat(32) } }] }); deq(await w.api.share(file()), { state: 'kept', sha256: '34'.repeat(32) }, 'a video left out of preparing can still be shared');
});
test('links: made from a hash or from what the page knew the video by, listed, and taken back; an answer that is an error says so and never throws', async () => {
  const sent = []; const w = world({ reply: (url, o) => { sent.push([o.method || 'GET', url, o.body && JSON.parse(o.body)]); if (o.method === 'POST') return { body: { token: 'T'.repeat(22), path: '/w/' + 'T'.repeat(22), reach: 'local' } }; if (o.method === 'DELETE') return { body: { revoked: true } }; return { body: { links: [], reach: 'local', bases: [] } }; } });
  deq(await w.api.link('ab'.repeat(32), { title: 'Holiday' }), { token: 'T'.repeat(22), path: '/w/' + 'T'.repeat(22), reach: 'local' }); await w.api.link({ name: 'a.mp4', size: 9, lastModified: 5 }); deq(await w.api.links(), { links: [], reach: 'local', bases: [] }); deq(await w.api.revokeLink('T'.repeat(22)), { revoked: true });
  deq(sent, [['POST', '/prepare/link', { sha256: 'ab'.repeat(32), title: 'Holiday' }], ['POST', '/prepare/link', { name: 'a.mp4', size: 9, mtime: 5 }], ['GET', '/prepare/links', undefined], ['DELETE', '/prepare/link?token=' + 'T'.repeat(22), undefined]]);
  deq(await world({ reply: () => ({ status: 409, body: { error: 'not-held', why: 'this computer has not received that video: send it first' } }) }).api.link('x'), { error: 'not-held', why: 'this computer has not received that video: send it first' }); deq(await world({ reply: () => ({ throws: true }) }).api.links(), { error: 'no server' });
});
