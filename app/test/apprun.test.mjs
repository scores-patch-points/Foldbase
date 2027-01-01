// What apps did, as Heimdall's rows; and only an app's own published files are run. The frame itself is checked in a browser (e2e/apprun.mjs).
import test from 'node:test'; import assert from 'node:assert/strict'; import { createHash } from 'node:crypto';
import { today, shown } from '../heimdall.mjs'; import { published, load, kept, forget, addUp } from '../apprun.mjs';
const now = new Date(2026, 11, 31, 12, 30).getTime(), e = (id, ts, writer, body) => ({ id, op: 'app=', ts, writer, ok: true, body });
const flow = (rows, more) => ({ k: 'flow', app: 'o/r', name: 'Game', by: 'd:mac', rows, ...more });
test('what passed in and out of an app is a row for each address; what was stopped says nothing was sent', () => {
  const ads = { host: 'ads.example', dir: 'Out', what: 'a program', ok: false, n: 2, bytes: 0 }, log = [e('1', now - 9e4, 'mac.1', flow([ads, { host: 'api.example', dir: 'In', what: 'an answer', ok: true, n: 1, bytes: 1500 }])), e('2', now - 6e4, 'mac.1', flow([ads])), e('3', now - 5e4, 'mac.1', { k: 'keep', app: 'o/r', data: { secret: 'x' } }), e('4', now - 864e5, 'mac.1', flow([ads]))];
  const T = today({ log, me: 'mac', now }); assert.deepEqual(T.rows.map((r) => [r.who, r.what, r.count, r.status]).sort(), [['Game', 'A program, ads.example', 4, 'Stopped'], ['Game', 'An answer, api.example', 1, 'Allowed']]); assert.equal(T.stopped, 4);
  assert.equal(shown(T.rows, 'Apps').length, 2); assert.equal(shown(T.rows, 'Stopped').length, 1); assert.ok(!JSON.stringify(T.rows).includes('secret'), 'what an app saves is not shown'); assert.ok(T.rows.find((r) => r.status === 'Stopped').facts.some(([k, v]) => k === 'Sent' && v === 'nothing'));
});
test('an app on another device of the space is seen too, by that device\'s name, and is not counted as its changes', () => { const T = today({ log: [e('1', now, 'pad.1', flow([{ host: 'x.example', dir: 'Out', what: 'a request', ok: true, n: 1, bytes: 1 }]))], me: 'mac', now, nameOf: (d) => (d === 'pad' ? 'Tablet' : '') }); assert.equal(T.rows.length, 1); assert.deepEqual(T.rows[0].facts.find(([k]) => k === 'On'), ['On', 'Tablet']); });
test('rows that are broken or too many do not break the screen', () => { for (const rows of [null, 'x', [{}], Array(5000).fill({ host: 'a', n: -4, bytes: 'x' })]) assert.ok(today({ log: [e('1', now, 'mac.1', flow(rows))], me: 'mac', now }).rows.length <= 1); });
const store = () => { const m = new Map(), c = { match: async (k) => m.get(k.url || k)?.clone(), put: async (k, v) => { m.set(k, v); }, delete: async (k) => m.delete(k.url || k), keys: async () => [...m.keys()].map((k) => ({ url: k })) }; return { open: async () => c, m }; };
test('an app is its published files, each exactly; one that is gone is left out, one that is changed stops it', async () => {
  const page = '<p>hi', hash = createHash('sha256').update(page).digest('base64'), list = { files: [{ type: 'file', name: 'index.html', hash, size: page.length }, { type: 'directory', name: 'js', files: [{ type: 'file', name: 'gone.js', hash: 'x', size: 3 }, { type: 'file', name: 'a.js.map', hash: 'x', size: 3 }] }] };
  let send = page; const get = async (u) => (u.startsWith('https://data.') ? Response.json(list) : u.endsWith('index.html') ? new Response(send) : new Response('', { status: 404 })), s = store(), app = await published('o/r', { get }); assert.deepEqual(app.files.map((f) => f.name), ['index.html', 'js/gone.js']);
  send = '<p>ho'; await assert.rejects(load(app, { store: s, get }), /not the one/); assert.equal(await kept('o/r', { store: s }), null); send = page; assert.deepEqual([...(await load(app, { store: s, get })).keys()], ['index.html']);
  assert.equal((await kept('o/r', { store: s })).repo, 'o/r'); await load({ ...app, files: app.files.slice(0, 1) }, { store: s, get: async () => { throw new Error('asked'); } }); await forget('o/r', { store: s }); assert.equal(s.m.size, 0);
  assert.equal(await published('o/none', { get: async () => new Response('', { status: 404 }) }), null);
});
test('flows add up; what an app saves is as big as it is, not as often as it is saved', () => { const r = []; for (const bytes of [5, 7]) { addUp(r, { host: 'h', dir: 'Out', what: 'a request', ok: true, bytes }); addUp(r, { host: 'k', dir: 'Kept', what: 'what the app saves', ok: true, bytes }); } assert.deepEqual(r.map((x) => [x.n, x.bytes]), [[2, 12], [2, 7]]); });

test('Foldbase\'s own traffic is under its own name, with a size only where one is known', () => {
  const T = today({ log: [e('1', now, 'mac.1', { k: 'flow', app: 'foldbase', name: 'Foldbase', rows: [{ host: 'relay.example', dir: 'Out', what: 'a request', ok: true, n: 3, bytes: 20 }, { host: 'relay.example', dir: 'In', what: 'an answer', ok: true, n: 3, bytes: 0, u: true }] })], me: 'mac', now });
  assert.deepEqual(T.rows.map((r) => [r.g, r.status, r.facts.find(([k]) => k === 'Size')[1]]).sort(), [['Foldbase', 'Seen', '20 bytes'], ['Foldbase', 'Seen', 'not known']]); assert.equal(shown(T.rows, 'Apps').length, 0); assert.equal(T.stopped, 0);
});
test('the record does not feed itself: a thousand more of the same calls are written a few times, not a thousand', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm'), src = fs.readFileSync(new URL('../flow-watch.js', import.meta.url), 'utf8'), rows = []; let wrote = 0;
  const ctx = vm.createContext({ FLOW: { rows }, localStorage: { getItem: () => null, setItem() {} } }); vm.runInContext(src.slice(src.indexOf('const FLOW_KEEP')).replace('function flowKeep(', 'function notUsed('), ctx); ctx.flowKeep = () => { wrote++; rows.push({ host: 'relay', dir: 'Out', what: 'a request', n: 1, bytes: 1 }); };
  for (let i = 0; i < 1000; i++) { const r = rows.find((x) => x.host === 'relay'); if (r) r.n++; else rows.push({ host: 'relay', dir: 'Out', what: 'a request', n: 1, bytes: 1 }); ctx.flowTick(); } assert.ok(wrote > 1 && wrote < 15, String(wrote));
});
test('what is in a request is said by its fields and its kinds, and a name is not claimed to be found', async () => {
  const { holds } = await import('../apprun.mjs'), b = (s) => new TextEncoder().encode(s).buffer;
  const h = holds('https://t.example/p?uid=7', b('{"who":{"mail":"bob@example.com","name":"Bob Smith"}}'), 'application/json'); assert.deepEqual(h.names.sort(), ['mail', 'name', 'uid', 'who']); assert.deepEqual(h.kinds.sort(), ['email', 'number'], 'a number is only said to be a number: not whose, or what for');
  assert.deepEqual(holds('https://t.example/p', b('mail=bob%40example.com'), 'application/x-www-form-urlencoded').kinds, ['email']); assert.deepEqual(holds('nonsense', null), { names: [], kinds: [] });
  const r = [], f = { host: 't.example', dir: 'Out', what: 'a request', ok: false, bytes: 0 }; addUp(r, { ...f, has: ['email'] }); addUp(r, { ...f, has: ['\u201cuid\u201d'] }); addUp(r, { host: 'this device', dir: 'Read', what: 'screen size', ok: true, fake: true });
  const T = today({ log: [e('1', now, 'mac.1', flow(r))], me: 'mac', now }), of = (s) => T.rows.find((x) => x.status === s); assert.deepEqual(of('Stopped').facts.find(([k]) => k === 'Would have had'), ['Would have had', 'email, \u201cuid\u201d']); assert.ok(of('Faked').facts.some(([k]) => k === 'Given'));
});
test('the offline helper tells what it fetched and what a worker fetched, and not what a page asked for; told to nobody, it is kept', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm'), on = {}, told = [], store = new Map(), plain = (v) => JSON.parse(JSON.stringify(v)); let line;
  const c = { match: async (k) => store.get(k)?.clone(), put: async (k, v) => { store.set(k, v); }, delete: async (k) => store.delete(k), keys: async () => [] }, caches = { open: async () => c, match: async () => undefined, has: async () => false, keys: async () => [] };
  const self = { location: { origin: 'https://app.test', href: 'https://app.test/sw.js' }, fetch: async () => new Response('x', { headers: { 'content-length': '1' } }), clients: { get: async (id) => ({ type: id, url: 'https://app.test/' }) }, addEventListener: (t, f) => { (on[t] ||= []).push(f); } };
  const ctx = vm.createContext({ self, caches, URL, Response, Headers, AbortController, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 30)), clearTimeout, console, WeakSet, BroadcastChannel: class { constructor() { line = this; } postMessage(m) { told.push(m); } } }); Object.defineProperty(ctx, 'fetch', { get: () => self.fetch });
  vm.runInContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), ctx); const ask = async (url, clientId) => { const w = []; for (const f of on.fetch) f({ clientId, request: { method: 'POST', url }, waitUntil: (p) => w.push(p), respondWith() {} }); await Promise.all(w); };
  await ask('https://far.example/a', 'window'); assert.equal(told.length, 0); await ask('https://far.example/a', 'worker'); assert.deepEqual(plain(told.at(-1)).rows.map((r) => [r.host, r.what]), [['far.example', 'a worker\u2019s request']]); assert.equal(store.size, 1, 'nobody took it');
  const p = ask('https://two.example/a', 'worker'); await new Promise((r) => setTimeout(r, 45)); line.onmessage({ data: { got: told.at(-1).id } }); await p; assert.deepEqual(plain(told.at(-1)).rows.map((r) => r.host), ['far.example', 'two.example']); assert.equal(store.size, 0);
  await self.fetch('https://own.example/x'); await new Promise((r) => setTimeout(r, 120)); assert.deepEqual(plain(told.at(-1)).rows.filter((r) => r.host === 'own.example').map((r) => [r.dir, r.bytes]), [['Out', 0], ['In', 1]]);
});
