// which two relays: never two of one operator, the first kept, the second varied, and with one operator listed all is as it was
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checked, firstOf, operators, othersThan, RELAYS, secondOf, steadyFirst } from '../relays.mjs';

const seeded = (n) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const at = (host, by) => ({ at: `wss://${host}/pipe/`, by }), LIST = [at('a1.example', 'Ann'), at('a2.example', ' ann'), at('a3.example', 'ANN'), at('b.example', 'Bo'), at('c.example', 'Cy')];
const shelf = (o = {}) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => { o[k] = String(v); }, o });

test('20,000 draws: never one operator twice; every operator is met about as often, however many relays each has', () => {
  const random = seeded(7), list = checked(LIST), firsts = {}, seconds = {}, N = 20000;
  for (let i = 0; i < N; i++) { const f = firstOf(list, { random }), s = secondOf(list, f, { random, not: new Set(i % 3 ? [] : [list[i % 5].at]) }); assert.notEqual(f.by, s.by); firsts[f.by] = (firsts[f.by] || 0) + 1; seconds[s.at] = (seconds[s.at] || 0) + 1; }
  for (const by of ['ann', 'bo', 'cy']) assert.ok(Math.abs(firsts[by] / N - 1 / 3) < 0.02, `${by} ${firsts[by]}`); assert.equal(Object.keys(seconds).length, 5);
});
test('the first stays; it is drawn again only when it is no longer listed; it is all that is kept', () => {
  const store = shelf(), list = checked(LIST), first = steadyFirst(list, { store, random: seeded(1) }); assert.deepEqual(store.o, { 'eodb-first-relay': first.at });
  for (let i = 0; i < 200; i++) assert.equal(steadyFirst(list, { store, random: seeded(i) }).at, first.at);
  const less = list.filter((r) => r.at !== first.at), next = steadyFirst(less, { store, random: seeded(2) }); assert.notEqual(next.at, first.at); assert.equal(store.o['eodb-first-relay'], next.at);
  const none = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } }, a = steadyFirst(less, { store: none, random: seeded(3) }); for (let i = 0; i < 50; i++) assert.equal(steadyFirst(less, { store: none, random: seeded(i) }).at, a.at, 'with nothing to keep it in, until the app is closed');
});
test('a second that is down is left alone while there is another; never the first\u2019s own operator, however many are down', () => {
  const list = checked(LIST), first = list[0], random = seeded(9);
  for (let i = 0; i < 500; i++) { assert.equal(secondOf(list, first, { random, not: new Set(['wss://b.example/pipe/']) }).at, 'wss://c.example/pipe/'); assert.notEqual(secondOf(list, first, { random, not: new Set(list.map((r) => r.at)) }).by, 'ann'); }
  assert.throws(() => secondOf(list.slice(0, 3), first)); assert.throws(() => firstOf(list.slice(0, 3)));
});
test('a slip in the list fails; it is never one relay fewer', () => {
  for (const bad of [{ at: 'ws://x.example/', by: 'X' }, { at: 'wss://x.example:8443/', by: 'X' }, { at: 'x', by: 'X' }, at('x.example', ' '), { by: 'X' }, null, at('b.example', 'Somebody')]) assert.throws(() => checked([...LIST, bad]), /list of relays/);
});
test('for a relay: everybody else\u2019s', () => {
  const list = checked(LIST); assert.deepEqual(othersThan(list, 'a1.example').map((r) => r.host), ['b.example', 'c.example']); assert.equal(othersThan(list, 'new.example').length, 5);
});
test('the app: what is shipped, one operator, a copy\u2019s own settings', async () => {
  checked(RELAYS); const src = fs.readFileSync(new URL('../pipe-address.js', import.meta.url), 'utf8'), wide = src.match(/EODB_PIPE_WIDE \?\?[^\n]*'(wss:[^']+)'/)[1];
  assert.ok(RELAYS.some((r) => r.at === wide), 'the relay used today is in the list: else the list would be passed over');
  Object.assign(globalThis, { window: globalThis, location: { protocol: 'https:', hostname: 'foldbase.org' } }); const { pipes, ownPipe } = await import('../sealed-net.mjs'), two = [{ at: wide, by: 'Foldbase' }, at('b.example', 'Bo')];
  if (operators(RELAYS) < 2) assert.equal(pipes(), 1, 'one operator: one relay, and the strip says no more');
  for (const [w, n] of [[{ EODB_RELAYS: [{ at: wide, by: 'Foldbase' }, at('b.example', 'foldbase ')] }, 1], [{ EODB_RELAYS: two }, 2], [{ EODB_RELAYS: [two[0], { at: 'nonsense', by: 'Bo' }] }, 2], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: 'wss://own.example/' }, 1], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: '' }, 0], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: 'ws://localhost:1/pipe/' }, 1], [{ EODB_PIPE_SECOND: 'wss://x.example/' }, 2]]) assert.equal(pipes({ EODB_PIPE_WIDE: wide, ...w }), n, JSON.stringify(w));
  assert.equal(ownPipe({ EODB_RELAYS: two, EODB_PIPE_WIDE: 'ws://localhost:1/pipe/' }), true);
});
