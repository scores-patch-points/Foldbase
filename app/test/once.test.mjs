import test from 'node:test';
import assert from 'node:assert/strict';
import { claimOnce, slotOf } from '../once.mjs';

// a place that, like direct.mjs, takes the same bytes twice and refuses different ones
const place = () => { const m = new Map(); return { m, async get(n) { return m.get(n) || null; }, async putNew(n, b) { const had = m.get(n); if (had && Buffer.compare(had, b)) throw Object.assign(new Error('exists'), { status: 409 }); m.set(n, b); } }; };
const ask = (store, holder, now, extra = {}) => claimOnce({ store, key: 'k', id: 'job', slot: 's1', holder, leaseMs: 100, now: () => now, ...extra });

test('two devices at once: one wins', async () => {
  const s = place(), got = await Promise.all([ask(s, 'a', 0), ask(s, 'b', 0)]);
  assert.equal(got.filter((c) => c.ok).length, 1);
  assert.equal(got.find((c) => !c.ok).why, 'held');
});
test('done stays done; a silent holder is taken over; three turns at most', async () => {
  const s = place(), a = await ask(s, 'a', 0);
  assert.equal((await ask(s, 'b', 50)).ok, false);
  const b = await ask(s, 'b', 200); assert.equal(b.ok, true); assert.equal(b.turn, 1);
  assert.equal((await ask(s, 'c', 400)).turn, 2);
  assert.equal((await ask(s, 'd', 600)).why, 'gave up');
  await a.done();
  assert.equal((await ask(s, 'd', 600)).why, 'done');
});
test('the place learns neither job nor device', async () => {
  const s = place(); await ask(s, 'laptop-of-someone', 0, { id: 'search-caselink' });
  const seen = [...s.m].map(([n, b]) => n + Buffer.from(b).toString('latin1')).join('');
  assert.ok(!seen.includes('caselink') && !seen.includes('laptop'));
});
test('the same moment is the same turn everywhere', () => {
  assert.equal(slotOf({ type: 'poll', intervalMs: 1000 }, 5100), slotOf({ type: 'poll', intervalMs: 1000 }, 5900));
});
