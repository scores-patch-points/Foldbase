// Find me (find.mjs, find/server.mjs) over a real list and a real relay. What is attacked: somebody listed who did not ask to be, an old entry said again, another person's requests read or removed,
// a request that would make a device go to a stranger's server, a list that gives out its own key, and a yes that gives more than a talk.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { pairs } from '../pairs.mjs';
import { finder, check, checkWith, readCard } from '../find.mjs';
import { startFind, LIMITS } from '../find/server.mjs';
import { host, guest, newNumber } from '../keys/ins-figure/meet.mjs';
import { wrapKey } from '../keys/con-figure/pq-wrap.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const stops = []; after(async () => { for (const s of stops.reverse()) await s(); });
const relay = await startRelay({ port: 0 }); stops.push(() => relay.close());
let clock = Date.now(); const now = () => clock, MIN = 61_000;
const list = async (x = {}) => { const dir = x.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'find-')), s = await startFind({ dir, now, ...x }); stops.push(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }); return { ...s, dir }; };
const person = async (L, x = {}) => {
  const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); const P = pairs(s, { routes: () => [`relay:${relay.url}`], base: () => 'https://foldbase.org/', now, WS: null });
  stops.push(async () => { P.close(); s.close(); }); return { s, P, F: finder(s, P, { at: () => L.url, places: () => [relay.url], now, ...x }) };
};
const code = (p) => p.then(() => 'ok', (e) => e.code || e.message);
const post = (L, at, method, body) => fetch(L.url + at, { method, body: JSON.stringify(body) }).then((r) => r.status);
const hexOf = (t) => Buffer.from(t).toString('hex');
/** Bo is on the list, Al found them and asked */
const asked = async (L) => { const al = await person(L), bo = await person(L); await bo.F.on({ name: 'Bo Ek', about: 'Choir, Malmö' }); const [who] = (await al.F.search('bo ek')).people; const inv = await al.F.ask(who, { me: 'Al', x: 'From the choir' }); clock += MIN; await bo.F.tick(); return { al, bo, who, inv }; };

test('nobody is on the list until they turn it on, and off takes them away', async () => {
  const L = await list(), al = await person(L), bo = await person(L); await bo.F.tick(); assert.equal(L.size(), 0); assert.equal(bo.F.me().on, false);
  await bo.F.on({ name: 'Bo Ek', about: 'Choir, Malmö' }); const r = await al.F.search('MALMO'); assert.deepEqual(r.people.map((p) => [p.name, p.about]), [['Bo Ek', 'Choir, Malmö']]);
  assert.equal((await bo.F.search('bo ek')).people.length, 0, 'not shown to themselves');
  await bo.F.off(); assert.equal((await al.F.search('bo ek')).people.length, 0); assert.deepEqual(fs.readdirSync(L.dir), []);
  await bo.F.on({ name: 'Bo Ek' }); assert.notEqual((await al.F.search('bo ek')).people[0].id, r.people[0].id, 'a new key: not tied to the one before');
});
test('off while the list cannot be reached is finished later', async () => {
  const L = await list(); let url = L.url; const bo = await person(L, { at: () => url }); await bo.F.on({ name: 'Bo Ek' }); url = 'http://127.0.0.1:9/find';
  assert.equal(await code(bo.F.off()), 'OFFLINE'); assert.equal(bo.F.me().on, false); assert.equal(L.size(), 1); url = L.url; await bo.F.tick(); assert.equal(L.size(), 0);
});
test('wants to connect: waiting until they say yes, then a talk for both with the message in it, and nothing else', async () => {
  const L = await list(), { al, bo, inv } = await asked(L);
  assert.deepEqual(bo.F.asks().map((a) => [a.name, a.x]), [['Al', 'From the choir']]); await al.P.tick(); assert.equal(al.P.list().pairs.length, 0, 'not connected by asking'); assert.equal(al.P.list().invites[0].id, inv);
  const id = await bo.F.yes(bo.F.asks()[0].id, { me: 'Bo' }); assert.equal(bo.F.asks().length, 0); await al.P.tick();
  const a = al.P.list().pairs[0], b = bo.P.list().pairs[0]; assert.equal(a.id, id); assert.equal(al.P.list().invites.length, 0); assert.deepEqual([b.name, b.messages.map((m) => m.x)], ['Al', ['From the choir']]);
  for (const p of [a, b]) { assert.equal(p.links.length, 0); assert.ok(p.all.every((m) => !m.card), 'no way into anything'); assert.ok(p.found && !p.checked); }
  await bo.P.send(id, 'hello'); await bo.P.tick(); await al.P.tick(); assert.equal(al.P.list().pairs[0].messages.at(-1).x, 'hello');
});
test('two whose own routes are elsewhere meet at the places the list\u2019s people use', async () => {
  const L = await list(), two = []; for (let i = 0; i < 2; i++) { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }), P = pairs(s, { routes: () => [], base: () => 'https://foldbase.org/', now, WS: null }); stops.push(async () => { P.close(); s.close(); }); two.push({ P, F: finder(s, P, { at: () => L.url, places: () => [relay.url], now }) }); }
  const [al, bo] = two; await bo.F.on({ name: 'Bo Ek' }); await al.F.ask((await al.F.search('bo')).people[0], { me: 'Al' }); clock += MIN; await bo.F.tick(); const id = await bo.F.yes(bo.F.asks()[0].id, { me: 'Bo' }); await al.P.tick(); assert.equal(al.P.list().pairs[0].id, id);
});
test('no tells them nothing, and it is gone', async () => {
  const L = await list(), { al, bo } = await asked(L); await bo.F.no(bo.F.asks()[0].id); clock += MIN; await bo.F.tick(); assert.equal(bo.F.asks().length, 0);
  await al.P.tick(); assert.equal(al.P.list().invites.length, 1); assert.equal(al.P.list().invites[0].over, false);
});
test('only the one who is listed can change it, read what waits, or take it away; an old entry cannot be said again', async () => {
  const L = await list(), seen = [], real = globalThis.fetch; globalThis.fetch = (u, i) => { if (i && i.method === 'PUT') seen.push([String(u), i]); return real(u, i); };
  let w; try { w = await asked(L); } finally { globalThis.fetch = real; } const { bo, who } = w, cat = await person(L);
  const raw = JSON.parse(fs.readFileSync(path.join(L.dir, who.id + '.json'), 'utf8'));
  assert.equal(await post(L, `/me/${who.id}`, 'PUT', { card: raw.card.replace('Bo Ek', 'Bo Ok'), sig: raw.sig }), 403);
  await cat.F.on({ name: 'Cat Ray' }); const other = JSON.parse(fs.readFileSync(path.join(L.dir, fs.readdirSync(L.dir).find((n) => !n.startsWith(who.id))), 'utf8')); assert.equal(await post(L, `/me/${who.id}`, 'PUT', other), 403);
  assert.equal(await post(L, `/from/${who.id}`, 'POST', { ask: JSON.stringify({ do: 'from', at: now() }), sig: raw.sig }), 403);
  await bo.F.off(); const r = await real(...seen[0]); assert.equal(r.status, 409); assert.equal(L.size(), 1);
  clock += 2 * LIMITS.clockMs; assert.equal((await real(...seen[0])).status, 409);
});
test('a request cannot send a device to a stranger\u2019s server, and one that cannot be read is dropped', async () => {
  const L = await list(), { al, bo, who } = await asked(L), went = [], real = globalThis.fetch;
  const evil = await al.P.invite({ name: 'x', me: 'x', places: [relay.url] }), bytes = Buffer.from(evil.link.split('#i=')[1], 'base64url'), to = Buffer.from('https://evil.example'), link = 'https://foldbase.org/link.html#i=' + Buffer.concat([Buffer.from([1, 1, to.length]), to, bytes.subarray(-32)]).toString('base64url');
  await bo.F.no(bo.F.asks()[0].id);
  assert.equal(await post(L, `/to/${who.id}`, 'POST', { w: await wrapKey(who.b, hexOf(JSON.stringify({ v: 1, name: 'Nice', x: 'hi', link })), { aad: `foldbase-find/1|${who.id}` }) }), 200); assert.equal(await post(L, `/to/${who.id}`, 'POST', { w: { s: 'xw1', junk: 1 } }), 200);
  globalThis.fetch = (u, i) => { went.push(String(u)); return real(u, i); }; try { clock += MIN; await bo.F.tick(); } finally { globalThis.fetch = real; }
  assert.equal(bo.F.asks().length, 0); assert.ok(went.length); assert.ok(went.every((u) => u.startsWith(L.url)), went.join()); assert.equal(JSON.parse(fs.readFileSync(path.join(L.dir, who.id + '.json'), 'utf8')).waiting.length, 0);
});
test('the list keeps what a request says sealed, and no address', async () => {
  const L = await list(), { who } = await asked(L), t = fs.readFileSync(path.join(L.dir, who.id + '.json'), 'utf8'); assert.equal(JSON.parse(t).waiting.length, 1); for (const x of ['choir"', 'From the choir', hexOf('From the choir'), 'link.html', '127.0.0.1']) assert.ok(!t.includes(x), x);
});
test('it is there after a restart; limits hold; an id that is blocked stays off; 30 days unseen is off', async () => {
  const L = await list(), { bo, who } = await asked(L); await L.close(); fs.writeFileSync(path.join(L.dir, 'blocked'), ''); const M = await startFind({ dir: L.dir, now }); assert.equal(M.size(), 1);
  const w = { w: { s: 'x' } }, got = []; for (let i = 0; i < 3; i++) got.push(await post(M, `/to/${who.id}`, 'POST', w)); assert.deepEqual(got, [200, 200, 429]);
  assert.equal(await post(M, '/search', 'POST', { q: 'b' }), 400); assert.equal(await post(M, '/search', 'POST', { q: '' }), 400); let last; for (let i = 0; i < 61; i++) last = await post(M, '/search', 'POST', { q: 'bo' }); assert.equal(last, 429);
  await M.close(); fs.writeFileSync(path.join(L.dir, 'blocked'), who.id + '\n'); const N = await startFind({ dir: L.dir, now }); assert.equal(N.size(), 0); await N.close();
  const K = await list(), c = await person(K); await c.F.on({ name: 'Cat Ray' }); clock += LIMITS.listMs + 1; const d = await person(K); assert.equal((await d.F.search('cat')).people.length, 0); await c.F.tick(); assert.equal((await d.F.search('cat')).people.length, 1, 'seen again: back on');
});
test('a name cannot hold characters that make it look like another, and a wrong clock is put right', async () => {
  const L = await list(), bo = await person(L); assert.equal(await code(bo.F.on({ name: 'Bo\u202eoB' })), 'NO'); assert.equal(L.size(), 0);
  const late = await person(L, { now: () => clock - 5 * 86_400_000 }); await late.F.on({ name: 'Late Bo' }); assert.equal(L.size(), 1);
});
const compare = async (a, b) => { const n = newNumber(), o = { lookMs: 30, soonMs: 20_000, waitMs: 20_000, numberMs: 40_000 }; let go; const f = new Promise((r) => { go = r; }); let back = null;
  const A = host(n, [relay.url], { ...o, typed: () => f, way: async () => check(a.P.list().pairs[0].id) }), C = guest(n, [relay.url], { ...o, show: go, take: async (way) => { const p = checkWith(way, b.P.list().pairs); return { back: p ? check(p.id) : 'no', result: p }; } });
  back = await A; return [!!checkWith(back, a.P.list().pairs), !!await C]; };
test('checking: the same talk says yes on both sides, and it is kept', async () => {
  const L = await list(), { al, bo } = await asked(L), id = await bo.F.yes(bo.F.asks()[0].id, { me: 'Bo' }); await al.P.tick(); assert.deepEqual(await compare(al, bo), [true, true]);
  await al.P.checked(id); assert.ok(al.P.list().pairs[0].checked); await al.P.rename(id, 'Bo E'); assert.ok(al.P.list().pairs[0].checked); await al.P.block(id, false); assert.ok(al.P.list().pairs[0].checked);
});
test('a list that puts itself between two people gets a talk with each, and checking says no', async () => {
  const L = await list(), al = await person(L), bo = await person(L), mid = await person(L); await bo.F.on({ name: 'Bo Ek' }); const real = (await al.F.search('bo ek')).people[0];
  await mid.F.on({ name: 'Bo Ek', about: 'fake' }); const fake = (await al.F.search('fake')).people[0]; await al.F.ask(fake, { me: 'Al' }); await mid.F.ask(real, { me: 'Al' }); clock += MIN; await mid.F.tick(); await bo.F.tick();
  await mid.F.yes(mid.F.asks()[0].id, { me: 'Bo' }); await bo.F.yes(bo.F.asks()[0].id, { me: 'Bo' }); await al.P.tick(); assert.equal(al.P.list().pairs.length, 1); assert.equal(bo.P.list().pairs.length, 1); assert.deepEqual(await compare(al, bo), [false, false]);
});
test('an entry its own key did not sign is not shown', async () => { const L = await list(), bo = await person(L); await bo.F.on({ name: 'Bo Ek' }); const raw = JSON.parse(fs.readFileSync(path.join(L.dir, fs.readdirSync(L.dir)[0]), 'utf8')); assert.ok(await readCard(raw)); assert.equal(await readCard({ ...raw, card: raw.card.replace('Bo', 'Al') }), null); });
