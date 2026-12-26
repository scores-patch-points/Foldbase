// The quick lane (lane.mjs) in real engines over real relays: three that answer in 80 ms, one that takes 1.5 s for everything, one that is dead, one that takes a request and never answers.
// What one place has must reach the other device without waiting for the rest; and with nothing happening, few requests are made.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { makeLane, wordOf, turns, readAhead } from '../lane.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const until = async (f, ms) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return Infinity; await wait(10); } return Date.now() - t; };
const open = async (x) => { const s = await openSpace({ name: 'lane', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, ...x }); opened.push(s); return s; };
const has = (s, id) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);

/** a relay behind a way of its own: `how.ms` before each answer; `how.hang`: requests are taken and never answered; `how.hide`: its lists leave out what came after that moment. No push, as on the default places. */
async function place(how = {}) {
  const r = await startRelay({ port: 0 }), seen = { n: 0, puts: 0 }, held = new Set();
  const front = http.createServer((q, a) => {
    seen.n++; if (q.method === 'PUT') seen.puts++;
    if (how.hang) { held.add(a); return; }
    const parts = []; q.on('data', (d) => parts.push(d)); q.on('end', () => setTimeout(() => {
      const go = http.request(r.url + q.url, { method: q.method, headers: q.headers }, (from) => {
        if (!(how.hide && q.method === 'GET' && q.url === '/o')) { a.writeHead(from.statusCode, from.headers); from.pipe(a); return; }
        const got = []; from.on('data', (d) => got.push(d)); from.on('end', () => { const all = JSON.parse(Buffer.concat(got)); how.shown ||= new Set(all); const b = JSON.stringify(all.filter((n) => how.shown.has(n))); a.writeHead(200, { 'content-type': 'application/json' }); a.end(b); });
      });
      go.on('error', () => a.destroy()); go.end(Buffer.concat(parts));
    }, how.ms || 0)); });
  await new Promise((ok) => front.listen(0, '127.0.0.1', ok));
  closers.push(async () => { front.closeAllConnections(); front.close(); await r.close(); });
  return { uri: `relay:http://127.0.0.1:${front.address().port}`, seen, how, relay: r };
}
async function pair(places, x = {}) {
  const A = await open(x); A.append('ws+', { id: 'first', name: 'first' });
  const link = await A.share({ routes: places.map((p) => p.uri), edit: true }); await A.settle();
  const G = await open({ join: link, ...x }); assert.ok(await until(() => has(G, 'first'), 60_000) < Infinity, 'joined');
  return { A, G };
}
const dead = async () => { const s = http.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const uri = `relay:http://127.0.0.1:${s.address().port}`; await new Promise((r) => s.close(r)); return { uri, seen: { n: 0 } }; };

test('one slow place, one dead, one that hangs: a change crosses by the others, both ways, and so does a small file; idle, few requests are made; the slow one gets everything in the end', { timeout: 300_000 }, async () => {
  const quick = [await place({ ms: 80 }), await place({ ms: 80 }), await place({ ms: 80 })], slow = await place({ ms: 80 }), gone = await dead(), hangs = await place({ ms: 80 });
  const { A, G } = await pair([slow, ...quick, gone, hangs], { holdEverything: true });
  await wait(4000); slow.how.ms = 1500; hangs.how.hang = true;
  await wait(6000);
  const times = [];
  for (let i = 0; i < 3; i++) for (const [from, to] of [[A, G], [G, A]]) { const id = `n${i}${from === A ? 'a' : 'g'}`; from.append('ws+', { id, name: id }); times.push(await until(() => has(to, id), 20_000)); console.log('   crossed in', times.at(-1)); await wait(700); }
  const bytes = new Uint8Array(3000).fill(7), hash = [...sha256(bytes)].map((b) => b.toString(16).padStart(2, '0')).join(''); G.blobs.put(hash, bytes, 'text/plain'); G.append('file+', { id: 'f1', ws: 'w', name: 'made up', hash, size: bytes.length, type: 'text/plain' });
  const file = await until(() => A.blobs.has(hash), 20_000);
  console.log('   ms to cross:', times.join(', '), '| file:', file);
  const sorted = [...times].sort((a, b) => a - b);
  assert.ok(sorted[3] < 4000, `half within 4 s: ${times}`); assert.ok(sorted[5] < 7000, `all within 7 s: ${times}`); assert.ok(file < 8000, `the file: ${file} ms`);
  assert.ok(await until(() => A.report().share.pending === 0 && G.report().share.pending === 0, 30_000) < Infinity, 'both say all is sent');
  // everything is at the slow place in the end: a device that can reach only that one has it all
  slow.how.ms = 0; await wait(8000);
  const link = await A.share({ routes: [], edit: true }), Z = await open({ join: link, autosync: false });
  for (const p of [...quick, gone, hangs]) await Z.removeRoute(p.uri).catch(() => {});
  await Z.syncOnce(); for (const id of ['n0a', 'n2g']) assert.ok(has(Z, id), `${id} is at the slow place`);
  Z.close();
  hangs.how.hang = false; await wait(25_000);
  const all = [...quick, slow, hangs], before = all.map((p) => p.seen.n); await wait(10_000);
  const idle = all.reduce((n, p, i) => n + p.seen.n - before[i], 0);
  console.log('   idle requests in 10 s, two devices:', idle);
  assert.ok(idle <= 45, `${idle} requests in 10 idle seconds`);
});

test('a place that keeps back what others put there delays it by a round of the others at most', { timeout: 120_000 }, async () => {
  const liar = await place(), others = [await place({ ms: 60 }), await place({ ms: 60 }), await place({ ms: 60 })];
  const { A, G } = await pair([liar, ...others]); await wait(12_000); liar.how.hide = true; await wait(3000);
  const out = [];
  for (let i = 0; i < 3; i++) { A.append('ws+', { id: `h${i}`, name: 'h' }); out.push(await until(() => has(G, `h${i}`), 40_000)); await wait(1000); }
  console.log('   ms past a place that keeps back:', out.join(', '));
  assert.ok(Math.max(...out) < 9000, `${out}`);
});

test('one change is one object at each place, not one for each place', { timeout: 60_000 }, async () => {
  const ps = [await place(), await place(), await place(), await place()], { A, G } = await pair(ps); await wait(6000);
  const before = ps.map((p) => p.seen.puts); A.append('ws+', { id: 'once', name: 'once' }); assert.ok(await until(() => has(G, 'once'), 20_000) < Infinity); await wait(5000);
  const puts = ps.map((p, i) => p.seen.puts - before[i]); console.log('   puts at each of four places for one change:', puts.join(', '));
  assert.ok(Math.max(...puts) <= 4, `${puts}`);
});

test('a new address of a computer takes the place of an earlier one that no longer answers', { timeout: 60_000 }, async () => {
  const main = await place(), old = await place(), now = await place(), { A, G } = await pair([main]);
  await A.setReach(old.uri); assert.ok(await until(() => G.routeList().some((r) => r.uri === old.uri), 20_000) < Infinity, 'the guest knows the first');
  old.how.hang = true; const t = Date.now(); await A.setReach(now.uri); const took = Date.now() - t;
  assert.ok(await until(() => { const l = G.routeList().map((r) => r.uri); return l.includes(now.uri) && !l.includes(old.uri); }, 20_000) < Infinity, 'and then only the second');
  console.log('   ms to tell of a new address while the old one hangs:', took);
});

test('makeLane: a place under way is asked once more when it is done, never twice at once; the one that brought news is asked first, the others in turn', async () => {
  let now = 0, most = 0, n = 0, free; const calls = [], lane = makeLane({ routes: async () => ['a', 'b', 'c'].map((uri) => ({ uri })), work: async (r) => { calls.push(r.uri); if (r.uri !== 'a') return { news: r.uri === 'c' }; n++; now++; most = Math.max(most, now); await new Promise((ok) => { free = ok; }); now--; } });
  const one = lane.ask(['a']); await wait(5); lane.ask(['a']); lane.ask(['a']); await wait(5); assert.equal(n, 1); free(); await one; await wait(5); assert.equal(n, 2); free(); await lane.done(); assert.equal(most, 1);
  await lane.ask(['c']); assert.equal(lane.lead, 'c'); assert.deepEqual([await lane.look(), (await wait(5), free?.(), await lane.done(), await lane.look())], [['c', 'a'], ['c', 'b']]);
  assert.equal(wordOf(['x', 'y']), wordOf(['y', 'x'])); assert.notEqual(wordOf(['x', 'y']), wordOf(['x', 'z']));
  const inTurn = turns(), said = []; await Promise.all([inTurn('p', async () => { await wait(20); said.push(1); }), inTurn('p', async () => { said.push(2); }), inTurn('q', async () => { said.push(0); })]); assert.deepEqual(said, [0, 1, 2]);
});

test('readAhead: each piece is read once, a few at a time, in any order; a failure reaches only whoever asked for that piece', async () => {
  const asked = []; let open = 0, most = 0;
  const from = { get: async (n) => { asked.push(n); most = Math.max(most, ++open); await wait(n === 'c' ? 1 : 15); open--; if (n === 'd') throw new Error('gone'); return n + '!'; } };
  const names = [...'abcdefghij'], r = readAhead(names, from, 3), got = {};
  for (const n of [...'ajb', ...'cdefghi']) got[n] = await r.get(n).catch((e) => e.message);
  assert.deepEqual(got, { a: 'a!', j: 'j!', b: 'b!', c: 'c!', d: 'gone', e: 'e!', f: 'f!', g: 'g!', h: 'h!', i: 'i!' });
  assert.equal(asked.length, 10, 'read once each'); assert.ok(most > 1 && most <= 5, `${most} at once`);
  assert.equal(await r.get('a'), 'a!', 'asked for again, it is read again'); assert.equal(asked.length, 11);
});
