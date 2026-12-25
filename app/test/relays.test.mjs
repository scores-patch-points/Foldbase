// which two relays: never two of one operator, the first kept, the second varied, and with one operator listed all is as it was
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { checked, firstOf, operators, placeOf, RELAYS, secondOf, steadyFirst } from '../relays.mjs';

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
  for (const bad of [{ at: 'ws://x.example/', by: 'X' }, { at: 'wss://x.example:8443/', by: 'X' }, { at: 'x', by: 'X' }, at('x.example', ' '), at('x.example.', 'X'), { ...at('x.example', 'X'), only: 'frist' }, { by: 'X' }, null, at('b.example', 'Somebody')]) assert.throws(() => checked([...LIST, bad]), /list of relays/);
});
test('for a relay: everybody else\u2019s', () => {
  const list = checked(LIST), a = placeOf(list, 'a1.example'); assert.deepEqual([a.listed, a.others.map((r) => r.host), a.ours], [true, ['b.example', 'c.example'], ['a1.example', 'a2.example', 'a3.example']]);
  assert.deepEqual(placeOf(list, 'a1.exmaple'), { listed: false, onlyFirst: false, others: [], ours: ['a1.exmaple'] }, 'a misspelt name has no others: it would count itself as one');
});
test('one that is only ever the first is never the second; with two operators it is everybody\u2019s first', () => {
  const two = checked([{ ...LIST[0], only: 'first' }, LIST[3]]), three = checked([{ ...LIST[0], only: 'first' }, LIST[3], LIST[4]]), random = seeded(5), firsts = new Set();
  for (let i = 0; i < 300; i++) { const f = firstOf(two, { random, kept: LIST[3].at }); assert.equal(f.host, 'a1.example'); assert.equal(secondOf(two, f, { random }).host, 'b.example'); const g = firstOf(three, { random }); firsts.add(g.host); assert.notEqual(secondOf(three, g, { random }).host, 'a1.example'); }
  assert.equal(firsts.size, 3); assert.equal(placeOf(two, 'a1.example').onlyFirst, true); assert.equal(RELAYS.find((r) => r.by === 'Foldbase').only, 'first', 'ours also carries Gmail and the mailbox');
});
test('the app: what is shipped, one operator, a copy\u2019s own settings', async () => {
  checked(RELAYS); const src = fs.readFileSync(new URL('../pipe-address.js', import.meta.url), 'utf8'), wide = src.match(/EODB_PIPE_WIDE \?\?[^\n]*'(wss:[^']+)'/)[1];
  Object.assign(globalThis, { window: globalThis, location: { protocol: 'https:', hostname: 'foldbase.org' } }); const { pipes, ownPipe } = await import('../sealed-net.mjs'), two = [{ at: wide, by: 'Foldbase' }, at('b.example', 'Bo')];
  if (operators(RELAYS) < 2) assert.equal(pipes(), 1, 'one operator: one relay, and the strip says no more');
  for (const [w, n] of [[{ EODB_RELAYS: [{ at: wide, by: 'Foldbase' }, at('b.example', 'foldbase ')] }, 1], [{ EODB_RELAYS: two }, 2], [{ EODB_RELAYS: [two[0], { at: 'nonsense', by: 'Bo' }] }, 2], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: 'wss://own.example/' }, 2], [{ EODB_RELAYS: [at('b.example', 'Bo'), at('c.example', 'Cy')] }, 2], [{ EODB_RELAYS: [{ at: 'wss://matrix.foldbase.org/pip/', by: 'Foldbase' }, two[1]] }, 2], [{ EODB_RELAYS: [] }, 1], [{ EODB_RELAYS: [two[0], { ...two[1], soon: true }] }, 1], [{ EODB_PIPE_WIDE: 'ws://localhost:1/pipe/', EODB_PIPE_SECOND: 'wss://x.example/' }, 1], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: '' }, 0], [{ EODB_RELAYS: two, EODB_PIPE_WIDE: 'ws://localhost:1/pipe/' }, 1], [{ EODB_PIPE_SECOND: 'wss://x.example/' }, 2]]) assert.equal(pipes({ EODB_PIPE_WIDE: wide, ...w }), n, JSON.stringify(w));
  assert.equal(ownPipe({ EODB_RELAYS: two, EODB_PIPE_WIDE: 'ws://localhost:1/pipe/' }), true);
  assert.equal(ownPipe({ EODB_PIPE_SECOND: 'wss://x.example/', EODB_PIPE_WIDE: 'ws://localhost:1/pipe/' }), false, 'a second set by hand does hide the address from sites');
});
test('a feed is read over the line only: no site is asked straight from this device, nor when the line fails', async () => {
  const src = fs.readFileSync(new URL('../feeds-ui.js', import.meta.url), 'utf8'), code = src.slice(src.indexOf('const FEED_LINES'), src.indexOf('async function feedLoad')), went = [];
  const world = (o) => vm.runInNewContext(`${code};feedPage`, { hostFetch: () => null, navigator: { onLine: true }, AbortSignal, fetch: async (u) => { went.push(`straight ${u}`); return { ok: true, text: async () => 'words' }; }, ...o });
  const page = world({ window: { EODB_PIPE_WIDE: 'wss://x/' }, EODB_SEALED: { sealedText: async (u) => { went.push(`line ${u}`); if (u === 'down') throw new Error('A relay did not answer.'); return 'words'; } } });
  assert.equal(await page('up'), 'words'); await assert.rejects(page('down'), /did not answer/); assert.deepEqual(went.splice(0), ['line up', 'line down']);
  assert.equal(await world({ window: {} })('up'), 'words'); assert.deepEqual(went, ['straight up'], 'a copy with no line');
});
