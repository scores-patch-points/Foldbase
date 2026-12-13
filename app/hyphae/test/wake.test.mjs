// wake.mjs falsifiers, from the spec §9 (the ones that need no daemon, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantFor, admits, coalesce, receiptFor, verifyReceipt, inQuiet } from '../wake.mjs';

const at = (h, m = 0) => `2026-12-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const G = (over = {}) => grantFor({ id: 'g1', space: 'net', requester: 'alice', classes: ['push'], purpose: 'sync', maxPerHour: 2, maxPerDay: 10, quiet: '22:00-07:00', ...over });
const R = (over = {}) => ({ id: 'r1', grantId: 'g1', space: 'net', requester: 'alice', class: 'push', purpose: 'sync', nonce: 'n1', expires: '2026-12-02T00:00:00.000Z', ...over });

test('1. no grant: refused, never silent', () => {
  assert.deepEqual(admits(null, R(), { at: at(12) }), { no: 'no-grant' });
});

test('2. class is exact: a push grant does not authorize lan-magic', () => {
  assert.deepEqual(admits(G(), R({ class: 'lan-magic', nonce: 'n2' }), { at: at(12) }).no, 'class');
  assert.ok(admits(G(), R({ nonce: 'n3' }), { at: at(12) }).ok);
});

test('3. purpose is exact: a sync grant does not authorize another purpose', () => {
  assert.equal(admits(G(), R({ purpose: 'egress', nonce: 'n4' }), { at: at(12) }).no, 'purpose');
});

test('4. nonce reuse is replay, spent once', () => {
  const spent = new Set();
  assert.ok(admits(G(), R({ nonce: 'n5' }), { at: at(12), spent }).ok);
  assert.equal(admits(G(), R({ nonce: 'n5' }), { at: at(12), spent }).no, 'replayed');
  assert.ok(spent.has('n5'), 'spent on first use');
});

test('5. budget exceeded throttles (with a receipt to show for it), nothing silently dropped', () => {
  assert.equal(admits(G(), R({ nonce: 'a' }), { at: at(12), usage: { hour: 2, day: 1 } }).no, 'budget');
  const r = receiptFor(R({ nonce: 'a' }), { outcome: 'throttled', why: 'budget' });
  assert.equal(r.outcome, 'throttled'); assert.equal(r.why, 'budget'); assert.equal(r.nonce, 'a');
});

test('6. quiet hours never silently wake: deferred or refused with the reason', () => {
  assert.ok(inQuiet(at(23), '22:00-07:00'));
  assert.ok(!inQuiet(at(12), '22:00-07:00'));
  assert.equal(admits(G(), R({ nonce: 'q1' }), { at: at(23) }).no, 'quiet');
  assert.ok(admits(G(), R({ nonce: 'q2' }), { at: at(12) }).ok);
});

test('7. immune suppresses and is counted: suppression is visible, never silent', () => {
  const v = admits(G(), R({ nonce: 's1' }), { at: at(12), immune: { suppress: true, reason: 'P4' } });
  assert.equal(v.no, 'suppressed'); assert.equal(v.counted, true);
});

test('12. coalescing: many requests in the window, one wake', () => {
  const rs = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, space: 'net', requester: 'a', class: 'push', at: 1000 + i * 100 }));
  const out = coalesce(rs, 60000);
  assert.equal(out.length, 1);
  assert.equal(out[0].count, 50); assert.equal(out[0].ids.length, 50);
});

test('13. governance narrows, never widens: a permissive policy cannot override a narrow grant', () => {
  const policy = { classes: ['push', 'lan-magic'] };
  assert.equal(admits(G(), R({ class: 'lan-magic', nonce: 'w1' }), { at: at(12), policy }).no, 'class');
  const narrow = { classes: ['push'] };
  assert.equal(admits(G({ classes: ['push', 'lan-magic'] }), R({ class: 'lan-magic', nonce: 'w2' }), { at: at(12), policy: narrow }).no, 'class-policy');
});

test('wired: grant to admit to wake to receipt to verify connects end to end (daemon is a test double; the contract is what is falsified)', async () => {
  const spent = new Set();
  const grant = grantFor({ id: 'g9', space: 'net', requester: 'bob', classes: ['push'], purpose: 'sync', maxPerHour: 2 });
  const req = { id: 'r9', grantId: 'g9', space: 'net', requester: 'bob', class: 'push', purpose: 'sync', nonce: 'n9', expires: '2026-12-02T00:00:00.000Z' };
  const calls = [];
  const daemon = { async wake(r) { calls.push(r.id); return { wokeAt: '2026-12-01T12:00:01.000Z' }; } };
  const v = admits(grant, req, { at: '2026-12-01T12:00:00.000Z', spent, verify: () => true });
  assert.deepEqual(v, { ok: true }, 'admitted');
  assert.ok(spent.has('n9'), 'nonce spent on admit, not on wake');
  const { wokeAt } = await daemon.wake(req);
  const rc = receiptFor(req, { wokeAt, outcome: 'woke', sig: 'sig9' });
  assert.ok(verifyReceipt(rc, req, () => true), 'receipt verifies');
  assert.deepEqual(calls, ['r9'], 'daemon saw exactly the admitted request');
  assert.equal(rc.requestId, req.id); assert.equal(rc.nonce, req.nonce);
});
