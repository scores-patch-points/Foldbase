// Availability sharding for recovery: the same locked entry on several carriers, so any surviving copy plus the passphrase recovers.
// Falsifiers: copies on three carriers, two lost, still opens from the third (deduped to one entry); a wrong passphrase opens nothing anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveEntryOnAll, openAllOnAll, openAll, newRecoveryKey } from '../keys/ins-figure/recovery.mjs';

const carrier = () => { const m = new Map(); return { m, list: async () => [...m.keys()], get: async (n) => m.get(n) || null, putNew: async (n, b) => { if (m.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); m.set(n, b); } }; };
const entry = { link: 'eodb-join:1:abc', label: 'My space', role: 'full' };

test('1. one entry on three carriers, two lost, still recovers from the third (and is one entry, not three)', async () => {
  const [a, b, c] = [carrier(), carrier(), carrier()], key = newRecoveryKey();
  const placed = await saveEntryOnAll([a, b, c], entry, key);
  assert.equal(placed.length, 3, 'control: put on all three');
  assert.equal(new Set(placed.map((p) => p.name)).size, 3, 'control: each carrier names it afresh');
  b.m.clear(); c.m.clear();
  const { entries, locked } = await openAllOnAll([a, b, c], key);
  assert.equal(entries.length, 1, 'one entry, deduped by link');
  assert.equal(entries[0].link, entry.link);
  assert.equal(entries[0].label, entry.label);
  assert.equal(locked, 0, 'nothing locked: the surviving copy opened');
});

test('2. a wrong passphrase opens nothing anywhere, and an empty set of carriers opens nothing', async () => {
  const [a, b] = [carrier(), carrier()], key = newRecoveryKey();
  await saveEntryOnAll([a, b], entry, key);
  const wrong = await openAllOnAll([a, b], 'FBRK-' + 'A'.repeat(4) + '-' + 'B'.repeat(4) + '-' + 'C'.repeat(4) + '-' + 'D'.repeat(4) + '-' + 'E'.repeat(4) + '-' + 'F'.repeat(4) + '-' + 'G'.repeat(4) + '-' + 'H'.repeat(4));
  assert.equal(wrong.entries.length, 0);
  assert.ok(wrong.locked >= 2, 'both copies held');
  const none = await openAllOnAll([], key);
  assert.deepEqual(none.entries, []);
});

test('3. positive control: one carrier alone still works, and openAll sees only its own copy', async () => {
  const a = carrier(), key = newRecoveryKey();
  await saveEntryOnAll([a], entry, key);
  const one = await openAll(a, key);
  assert.equal(one.entries.length, 1);
  const all = await openAllOnAll([a, carrier()], key);
  assert.equal(all.entries.length, 1, 'an empty carrier adds nothing');
});

test('4. copies caps replication: three carriers, two copies, still recovers (no waste beyond redundancy)', async () => {
  const [a, b, c] = [carrier(), carrier(), carrier()], key = newRecoveryKey();
  const placed = await saveEntryOnAll([a, b, c], entry, key, { copies: 2 });
  assert.equal(placed.length, 2, 'control: only two copies put');
  assert.equal((await openAllOnAll([a, b, c], key)).entries.length, 1, 'recovers from the two');
  b.m.clear();
  assert.equal((await openAllOnAll([a, b, c], key)).entries.length, 1, 'one lost, still recovers from the other');
});
