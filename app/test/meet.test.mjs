// Inviting by voice (keys/ins-figure/meet.mjs) over a real relay. What is attacked: the number guessed, overheard, worked out by the relay, and figures read back that are not that device's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { openSpace } from '../engine.mjs';
import { pairs } from '../pairs.mjs';
import { host, guest, hostScan, guestScan, newCode, newNumber, readNumber, spoken, TRIES } from '../keys/ins-figure/meet.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const o = { lookMs: 30, soonMs: 20_000, waitMs: 20_000, numberMs: 40_000 }, other = (n) => n.slice(0, 6) + String((Number(n.slice(6)) + 1) % 1e6).padStart(6, '0'), later = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const code = (p) => p.then((v) => v, (e) => e.code);
/** mine, with a number; `typed` gives what is typed into it */
async function open(t, typed, more = {}) { const relay = await startRelay({ port: 0 }); t.after(() => relay.close()); const number = newNumber(), ways = []; return { relay, R: [relay.url], number, ways, mine: code(host(number, [relay.url], { ...o, typed, way: async () => { ways.push(1); return 'THE WAY IN'; }, ...more })) }; }
const come = (w, number, x = {}) => { const s = later(), got = []; return { got, figures: s.p, end: code(guest(number, w.R, { ...o, show: s.go, take: async (way) => { got.push(way); return { back: 'hello back', result: 'in' }; }, ...x })) }; };

test('the number said and the figures read back: in, and each has what the other sent', async (t) => {
  let bo; const w = await open(t, () => bo.figures); bo = come(w, readNumber(spoken(w.number)));
  assert.equal(await w.mine, 'hello back'); assert.equal(await bo.end, 'in'); assert.deepEqual(bo.got, ['THE WAY IN']);
});
test('a wrong number gets nothing and can be typed again; after three the number is over, the right one too', async (t) => {
  let bo; const w = await open(t, () => bo.figures); const a = come(w, other(w.number)); assert.equal(await a.end, 'WRONG'); bo = come(w, w.number); assert.equal(await w.mine, 'hello back'); assert.equal(await bo.end, 'in');
  const v = await open(t, () => '000000'), ends = []; for (let i = 0; i < TRIES; i++) ends.push(await come(v, other(v.number)).end);
  assert.deepEqual(ends, ['WRONG', 'WRONG', 'TRIES']); assert.equal(await v.mine, 'TRIES'); assert.equal(v.ways.length, 0);
  assert.equal(await come(v, v.number, { soonMs: 600 }).end, 'LATE');
});
test('a guesser who never says it was wrong has used a try all the same', async (t) => {
  const w = await open(t, () => '000000', { soonMs: 300 }), { meeting } = await import('../keys/ins-figure/pair-typed.mjs'), { ask } = await import('../keys/ins-figure/merge-auth.mjs'), P = w.number.slice(0, 6);
  for (let i = 0; i < TRIES; i++) { const n = String(i).repeat(64), D = await meeting(`meet|${P}`, w.R, o), M = await meeting(`meet|${P}|${n}`, w.R, o), a = await ask('foldbase-meet/1/there/000000', { link: M.link, asker: n, keeper: n }); await D.say('knock', { n, msg: a.msg }); await M.hear('answer'); }
  assert.equal(await w.mine, 'TRIES'); assert.equal(w.ways.length, 0);
});
test('somebody who overheard the number and came first is not let in by the figures the real person reads', async (t) => {
  const real = '123456'; let thief; const w = await open(t, async () => { const f = await thief.figures; return f === real ? '654321' : real; }); thief = come(w, w.number);
  assert.equal(await w.mine, 'TRIES'); assert.equal(await thief.end, 'TRIES'); assert.equal(w.ways.length, 0); assert.deepEqual(thief.got, []);
});
test('figures typed wrong once can be typed again', async (t) => {
  let bo, n = 0; const asked = [], w = await open(t, async (x) => { asked.push(x.wrong); const f = await bo.figures; return n++ ? f : other('000000' + f).slice(6); }); bo = come(w, w.number);
  assert.equal(await w.mine, 'hello back'); assert.deepEqual(asked, [false, true]); assert.equal(await bo.end, 'in');
});
test('stopping tells the other side', async (t) => { const w = await open(t, async () => null), bo = come(w, w.number); assert.equal(await w.mine, 'GONE'); assert.equal(await bo.end, 'GONE'); });
test('what passes the relay holds neither the number, the figures nor the way in', async (t) => {
  const wire = [], real = globalThis.fetch; globalThis.fetch = (u, i = {}) => { wire.push(String(u)); if (i.body) wire.push(Buffer.from(i.body).toString('latin1')); return real(u, i); }; t.after(() => { globalThis.fetch = real; });
  let bo; const w = await open(t, () => bo.figures); bo = come(w, w.number); await w.mine; await bo.end; const all = wire.join('\n');
  assert.ok(wire.length > 10); for (const s of [w.number, w.number.slice(6), await bo.figures, 'THE WAY IN', 'hello back']) assert.ok(!all.includes(s), s);
});
test('a talk is made by it: the message goes only then, and my name for them stays', async (t) => {
  const relay = await startRelay({ port: 0 }); t.after(() => relay.close()); const R = [relay.url];
  const person = async () => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }), P = pairs(s, { routes: () => [`relay:${relay.url}`], base: () => 'https://foldbase.org/', WS: null }); t.after(() => { P.close(); s.close(); }); return P; };
  const al = await person(), bo = await person(), number = newNumber(), s = later(); let id;
  const mine = host(number, R, { ...o, typed: () => s.p, way: async () => { const x = await al.propose({ me: 'Al', name: 'Bo from work', ct: 'c1' }); id = x.id; return x.text; } });
  const his = guest(number, R, { ...o, show: s.go, take: async (way) => { const x = await bo.join(way, { me: 'Robert' }); return { back: x.text, result: x.id }; } });
  await al.learn(id ?? (await mine, id), await mine, { keep: true }); assert.equal(await his, id);
  await al.send(id, 'lunch?'); await al.tick(); await bo.tick();
  const a = al.list().pairs[0], b = bo.list().pairs[0]; assert.deepEqual([a.name, a.said, a.ct], ['Bo from work', 'Robert', 'c1']); assert.deepEqual([b.name, b.messages.map((m) => m.x)], ['Al', ['lunch?']]); assert.equal(al.list().invites.length, 0);
});
const scan = async (t) => { const relay = await startRelay({ port: 0 }); t.after(() => relay.close()); const c = newCode(), ways = []; return { c, R: [relay.url], ways, mine: code(hostScan(c, [relay.url], { ...o, way: async () => { ways.push(1); return 'THE WAY IN'; } })) }; };
const scans = (w, c = w.c, x = {}) => code(guestScan(c, w.R, { ...o, ...x, take: async (way) => ({ back: 'hello back', result: way }) }));
test('a code scanned connects with nothing typed, at once, and only one device', async (t) => {
  const w = await scan(t), t0 = Date.now(); assert.equal(await scans(w), 'THE WAY IN'); assert.equal(await w.mine, 'hello back'); assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  assert.equal(await scans(w, w.c, { soonMs: 500 }), 'LATE'); assert.equal(w.ways.length, 1);
});
test('another code gets nothing, and two that scan at once do not both get in', async (t) => {
  const w = await scan(t); assert.equal(await scans(w, newCode(), { soonMs: 500 }), 'LATE'); assert.equal(w.ways.length, 0);
  const both = await Promise.all([scans(w, w.c, { soonMs: 4000 }), scans(w, w.c, { soonMs: 4000 })]); assert.ok(both.filter((x) => x === 'THE WAY IN').length <= 1, String(both)); assert.ok(w.ways.length <= 1);
});
/** a line that loses what the relay gave out, the first time each message is asked for: the relay has it no more */
async function losing(t, relay) {
  const lost = new Set(), s = http.createServer(async (q, a) => {
    const parts = []; for await (const c of q) parts.push(c); const r = await fetch(relay.url + q.url, { method: q.method, ...(parts.length ? { body: Buffer.concat(parts) } : {}) }), body = Buffer.from(await r.arrayBuffer());
    if (q.method === 'GET' && r.ok && !lost.has(q.url)) { lost.add(q.url); return a.destroy(); } a.writeHead(r.status); a.end(body);
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); s.close(); }); return { url: `http://127.0.0.1:${s.address().port}`, lost };
}
test('a line that loses every message once: both ways of meeting still end well', { timeout: 80_000 }, async (t) => {
  const relay = await startRelay({ port: 0 }); t.after(() => relay.close()); const L = await losing(t, relay), R = [L.url], x = { ...o, again: [200, 600, 1500, 4000] };
  const number = newNumber(), s = later(), mine = code(host(number, R, { ...x, typed: () => s.p, way: async () => 'W' })), his = code(guest(number, R, { ...x, show: s.go, take: async (w) => ({ back: 'b', result: w }) })); assert.deepEqual(await Promise.all([mine, his]), ['b', 'W']);
  const c = newCode(), a = code(hostScan(c, R, { ...x, way: async () => 'W' })), b = code(guestScan(c, R, { ...x, take: async (w) => ({ back: 'b', result: w }) })); assert.deepEqual(await Promise.all([a, b]), ['b', 'W']); assert.ok(L.lost.size >= 10, `${L.lost.size} lost`);
});
test('twelve figures, however they are written', () => { assert.equal(readNumber('123 456-789.012'), '123456789012'); assert.equal(readNumber('12345'), null); assert.equal(spoken('123456789012'), '123 456 789 012'); });
