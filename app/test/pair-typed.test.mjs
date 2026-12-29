// add a device by a code typed one way (keys/ins-figure/pair-typed.mjs): over a real relay
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from '../relay.mjs';
import { arrive, welcome, newSecret, marksOf } from '../keys/ins-figure/pair-typed.mjs';

const LINK = 'eodb-join:2:' + 'A'.repeat(1500), held = [{ id: 'one' }, { id: 'two' }];
async function meet({ type = (f) => f, join = async () => held, want = held } = {}) {
  const relay = await startRelay({ port: 0 }), secret = newSecret(); let asked = 0, joined = null, show;
  const shown = new Promise((r) => { show = r; }), o = { lookMs: 30, waitMs: 20_000 };
  try {
    const phone = arrive(secret, [relay.url], { ...o, show, join: async (l) => { joined = l; return join(l); } }).then(() => 'in', (e) => e.code);
    const mine = await welcome(secret, [relay.url], { ...o, typed: async () => type(await shown), way: async () => { asked++; return LINK; }, want: await marksOf(want) }).catch((e) => e.code);
    return { mine, phone: await phone, asked, joined };
  } finally { await relay.close(); }
}
test('the right code: the way in arrives, and mine hears that it worked', async () => {
  const r = await meet();
  assert.deepEqual(r.mine, { ok: true, records: 2, missing: 0 }); assert.equal(r.phone, 'in'); assert.equal(r.joined, LINK);
});
test('a wrong code: the way in is never made, and both say so', async () => {
  const r = await meet({ type: (f) => String((Number(f) + 1) % 1000000).padStart(6, '0') });
  assert.equal(r.mine, 'WRONG'); assert.equal(r.phone, 'WRONG'); assert.equal(r.asked, 0); assert.equal(r.joined, null);
});
test('a join that fails, or comes up short, is not called a success', async () => {
  const a = await meet({ join: async () => { throw new Error('no room'); } });
  assert.deepEqual(a.mine, { ok: false, why: 'no room' });
  const b = await meet({ join: async () => held.slice(0, 1) });
  assert.deepEqual(b.mine, { ok: false, records: 2, missing: 1 });
});
