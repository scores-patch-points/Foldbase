// DREAMING (dream.mjs), measured: the same nodes, places and seeds, with the upkeep and without. Depth is how many places hold what a node sent; survival is what is left after places are lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCarry } from '../carry.mjs';
import { makeCarryStore, carryAnswer, RECORD, hex } from '../carry-store.mjs';
import { makeDream } from '../dream.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
export async function run({ dreaming, seed = 1, nodes = 6, ticks = 90, dead = [] }) {
  let t = 3_600_000 * 1000;
  const urls = ['https://r0.test', 'https://r1.test', 'https://r2.test'], stores = new Map(urls.map((u) => [u, makeCarryStore({ now: () => t })])), log = [], born = new Set();
  const all = [];
  for (let i = 0; i < nodes; i++) {
    const fetch = async (url, o = {}) => { const u = new URL(url); if (dead.includes(u.origin)) throw new TypeError('down'); const body = o.body ? new Uint8Array(o.body) : null, r = carryAnswer(stores.get(u.origin), o.method, u, body); log.push(`${i} ${o.method} ${body?.length || 0} ${r.body.length}`); return new Response(r.body, { status: r.status }); };
    const upkeep = dreaming ? makeDream({ places: urls, rand: rng(seed * 101 + i) }) : null;
    const sent = (place, out) => { if (i === 0) for (const x of out) if (!x.carried && !x.again && !x.dummy) born.add(x.hash); };
    all.push({ upkeep, node: makeCarry({ relays: urls, fetch, now: () => t, rand: rng(seed * 31 + i), placeRand: rng(seed * 53 + i), read: 16, upkeep, sent }) });
  }
  const key = 'ab'.repeat(32), a = all[0].node.carrier(key);
  all[1].node.carrier(key);
  for (let m = 0; m < ticks; m++) { if (m % 3 === 0 && m < ticks - 20) await a.putNew(`p/${m}.seg`, new Uint8Array(100).fill(m)); t += 60_000; for (const n of all) await n.node.tick(); }
  const at = [...born].map((h) => urls.filter((u) => stores.get(u).hashes().includes(h)));
  const held = at.filter((l) => l.length);
  return { pieces: held.length, depth: held.reduce((s, l) => s + l.length, 0) / held.length,
    survive1: held.reduce((s, l) => s + urls.filter((u) => l.some((x) => x !== u)).length / 3, 0) / held.length,
    survive2: held.reduce((s, l) => s + urls.filter((u) => l.includes(u)).length / 3, 0) / held.length,
    got: (await all[1].node.carrier(key).list()).length, shape: log.join('\n'), dreams: all.map((n) => n.upkeep?.state()) };
}

test('1. dreaming makes the threads deeper: more places hold what a node sent, more survives losing places, and what is sent does not differ by a request or a byte', async () => {
  const sum = { a: [0, 0, 0], b: [0, 0, 0] };
  for (const seed of [1, 2, 3]) {
    const off = await run({ dreaming: false, seed }), on = await run({ dreaming: true, seed });
    // what is sent is the same, request for request. What is read back may differ by a step now and then: a place does not list a repeated cell twice, so a turn's answer can be one step shorter
    const of = (r, m) => r.shape.split('\n').map((l) => l.replace(/^\d+ /, '')).filter((l) => l.startsWith(m));
    assert.deepEqual(of(off, 'POST').sort(), of(on, 'POST').sort());
    const g0 = of(off, 'GET'), g1 = of(on, 'GET'), long = (g) => g.filter((l) => l !== g0[0]).length;
    assert.equal(g0.length, g1.length);
    assert.ok(Math.abs(long(g0) - long(g1)) / g0.length < 0.02);
    for (const [k, r] of [['a', off], ['b', on]]) { sum[k][0] += r.depth / 3; sum[k][1] += r.survive1 / 3; sum[k][2] += r.survive2 / 3; }
  }
  console.log(`# places holding a piece ${sum.a[0].toFixed(2)} -> ${sum.b[0].toFixed(2)}; survives losing one place ${(100 * sum.a[1]).toFixed(0)}% -> ${(100 * sum.b[1]).toFixed(0)}%; two ${(100 * sum.a[2]).toFixed(0)}% -> ${(100 * sum.b[2]).toFixed(0)}%`);
  assert.ok(sum.b[0] > sum.a[0]);
  assert.ok(sum.b[2] > sum.a[2]);
});

test('2. a place that gives nothing back is let fade, and is still tried now and then', () => {
  const d = makeDream({ places: ['x', 'y'], rand: rng(1) });
  for (let i = 0; i < 200; i++) { const rec = { record: new Uint8Array(RECORD), hash: `h${i}`, exp: 9e9 }; d.sent('x', [rec]); d.saw('x', `h${i}`); d.sent('y', [{ ...rec, hash: `g${i}` }]); }
  const s = d.state();
  assert.ok(s.places.x > s.places.y * 4);
});

test('3. what it learns stays in memory: the state is counts by place, never who, and it has no way to the notes or the log', async () => {
  const r = await run({ dreaming: true, seed: 4, ticks: 30 });
  for (const s of r.dreams) assert.deepEqual(Object.keys(s).sort(), ['again', 'drill', 'places', 'threads', 'watching']);
  const src = (await import('node:fs')).readFileSync(new URL('../dream.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]), ['./commons-pace.mjs']);
});
