// The browser store keeps each stream as one Uint8Array and, until now, copied the WHOLE stream into a new array on every append (`concat`): the cost of an append followed the size of the stream, 25% of the time
// of a write at 4,000 entries (measured, a profile of the tree after the kept view). The patch (tools/upstream/store-buffer/store.patch) keeps a buffer with room to spare and fills it, doubling when it is full,
// as the in-memory store of the core already does. This drives the vendored store and upstream's own (a fixture) through the same random operations and compares everything either can say: the streams listed,
// every size, gen and stamp, every byte, reads of any range (past the end, to the end, empty), what a second tab sees after refresh, and what a store opened afresh from the same backend sees.
// What would show the patch wrong: a read that returns the spare room as data, a size that counts it, a stamp that moves differently (the kept view and the parse cache trust it), a lost byte at a doubling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as NEW from '../vendor/pharos/browser-store.mjs';
import * as OLD from '../../tools/upstream/store-buffer/fixtures/browser-store-before.mjs';

const SEEDS = 30, STEPS = 70;
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const hex = (u) => Buffer.from(u).toString('hex');
const observe = (s) => s.list().map((n) => { const st = s.stat(n); return [n, st.size, st.gen, st.stamp, hex(s.read(n, 0, st.size)), hex(s.read(n, 0))]; });

async function run(seed, mod) {
  const rnd = seeded(seed), int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)];
  const be = mod.memoryBackend();
  const tabs = [await mod.openBrowserStore({ name: 'sb', backend: be }), await mod.openBrowserStore({ name: 'sb', backend: be })];
  const own = ['one.phr', 'two.phr'];
  const bytes = (n) => Uint8Array.from({ length: n }, () => int(256));
  const log = [];
  for (let i = 0; i < STEPS; i++) {
    const r = rnd(), k = int(2);
    if (r < 0.5) tabs[k].append(own[k], bytes(pick([1, 2, 7, 40, 300, 1500, 9000])));     // sizes that straddle the doublings
    else if (r < 0.62) { await tabs[0].flush(); await tabs[1].flush(); }
    else if (r < 0.78) { await tabs[0].flush(); await tabs[1].flush(); await tabs[0].refresh(); await tabs[1].refresh(); }
    else if (r < 0.92) {                                                                          // reads of any range, whatever the stream
      const s = tabs[k], reads = [];
      for (const n of s.list()) { const size = s.stat(n).size; for (let j = 0; j < 4; j++) { const from = int(size + 6), to = rnd() < 0.25 ? undefined : from + int(size + 50); reads.push([n, from, to === undefined ? null : to, hex(s.read(n, from, to))]); } }
      log.push(['reads', reads]);
    } else { await tabs[0].flush(); await tabs[1].flush(); const again = await mod.openBrowserStore({ name: 'sb', backend: be }); log.push(['reopen', observe(again)]); }
    log.push([i, observe(tabs[0]), observe(tabs[1])]);
  }
  return { log, written: tabs.reduce((n, t) => n + t.list().reduce((m, f) => m + t.stat(f).size, 0), 0) };
}

test('1. the buffered store and upstream\'s say the same, after every step of 30 random runs of 70 operations over two tabs', async () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const A = await run(seed, NEW), B = await run(seed, OLD), a = A.log, b = B.log;
    assert.equal(a.length, b.length, `seed ${seed}`);
    for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i], `seed ${seed}, observation ${i}`);
    assert.ok(A.written > 5000, `seed ${seed}: the run wrote ${A.written} bytes: a comparison of empty streams proves nothing (an earlier version of this test appended nothing at all)`);
  }
});

test('2. an append does not copy the stream: the bytes copied by 2,000 appends of 100 bytes do not grow with the stream', async () => {
  // counts Uint8Array.prototype.set bytes, which is what both a concat and a grow do; the fill of a spare-room buffer copies only the new bytes, a doubling copies the stream rarely
  const copied = async (mod) => {
    const s = await mod.openBrowserStore({ name: 'sb', backend: mod.memoryBackend() });
    const real = Uint8Array.prototype.set; let n = 0;
    Uint8Array.prototype.set = function (src, off) { n += src.length; return real.call(this, src, off); };
    try { for (let i = 0; i < 2000; i++) s.append('w.phr', new Uint8Array(100)); } finally { Uint8Array.prototype.set = real; }
    return n;
  };
  const was = await copied(OLD), now = await copied(NEW);
  assert.ok(was > 100_000_000, `upstream's store copies the stream each time (${was} bytes for 200,000 bytes written)`);
  assert.ok(now < 2_000_000, `the buffered store copies about as much as it writes (${now} bytes for 200,000 bytes written; the bar of 10 times what is written is typed in, a gap not a measure)`);
});
