// The second signature (ML-DSA-65) on a signed batch, and the rule that binds its key to a device: keys/ins-figure/pq-sign.mjs. It is a primitive with its rules and is NOT wired into the engine (the header of the module
// says what is missing); these tests hold what it does claim.
// What is attacked: a signature lifted onto another Ed25519 signature, another batch or another purpose (context); either half forged alone; a key swapped by a binding the pinned key did not sign; a second "first" key;
// a fork (two successors of one key); a rotation chain; and the sizes (printed, exploratory: one run on this machine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ml_dsa65 } from '../vendor/pharos/vendor/noble-pq/ml-dsa.js';
import * as P from '../keys/ins-figure/pq-sign.mjs';
import { provider } from '../vendor/pharos/identity-pure.mjs';

const seed = (n) => Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) & 255);
const batch = (ids) => `pharos-sig/1\nspace\n${[...ids].sort().join('\n')}`;
const ed = provider.generate();
const edSign = (pre) => provider.sign(ed.priv, new TextEncoder().encode(pre));
const edVerify = (pub, bytes, sig) => provider.verify(pub, bytes, sig);
const mk = (n = 1) => P.keypair(seed(n));

test('a key pair comes from a seed alone, and has the sizes it is documented to have', () => {
  const a = mk(1), b = mk(1), c = mk(2);
  assert.equal(a.pk.length, P.PK_BYTES);
  assert.deepEqual(a.pk, b.pk);
  assert.notDeepEqual(a.pk, c.pk);
  assert.throws(() => P.keypair(new Uint8Array(31)), (e) => e.code === 'SEED');
  assert.throws(() => P.keypair('x'), (e) => e.code === 'SEED');
});

test('the second signature checks on the batch it was made for, and on nothing else', () => {
  const k = mk(1), pre = batch(['a', 'b']), es = edSign(pre), q = P.cosign(k.sk, pre, es);
  assert.equal(q.length, P.SIG_BYTES * 2);
  assert.equal(P.pqVerify(k.pk, pre, es, q), true);
  assert.equal(P.pqVerify(k.pk, batch(['a', 'c']), es, q), false, 'another batch');
  assert.equal(P.pqVerify(k.pk, batch(['a']), es, q), false, 'a smaller batch');
  const other = edSign(batch(['a', 'b']) + ' ');   // an Ed25519 signature on something else: lifting this signature onto it
  assert.equal(P.pqVerify(k.pk, pre, other, q), false, 'another Ed25519 signature');
  assert.equal(P.pqVerify(mk(2).pk, pre, es, q), false, 'another key');
  const flipped = q.slice(0, 40) + (q[40] === '0' ? '1' : '0') + q.slice(41);
  assert.equal(P.pqVerify(k.pk, pre, es, flipped), false, 'a flipped bit');
  for (const junk of ['', 'zz', q.slice(2), q + '00', null, undefined, 7]) assert.equal(P.pqVerify(k.pk, pre, es, junk), false, `junk ${String(junk).slice(0, 8)}`);
});

test('a signature made for another purpose does not verify here: the context is bound in', () => {
  const k = mk(1), pre = batch(['a']), es = edSign(pre);
  const msg = P.message(pre, es);
  const noCtx = P.toHex(ml_dsa65.sign(msg, k.sk));
  assert.equal(P.pqVerify(k.pk, pre, es, noCtx), false, 'signed with no context');
  const wrong = P.toHex(ml_dsa65.sign(msg, k.sk, { context: new TextEncoder().encode('something/else') }));
  assert.equal(P.pqVerify(k.pk, pre, es, wrong), false, 'signed under another context');
});

test('hybrid: BOTH halves must check; either alone is refused', () => {
  const k = mk(1), pre = batch(['a', 'b']), es = edSign(pre), q = P.cosign(k.sk, pre, es);
  const args = { edVerify, edPub: ed.pub, pqPk: k.pk, preimage: pre, edSig: es, pqSig: q };
  assert.equal(P.hybridVerify(args), true);
  assert.equal(P.hybridVerify({ ...args, pqSig: '' }), false, 'no post-quantum half');
  assert.equal(P.hybridVerify({ ...args, edSig: edSign(pre + 'x') }), false, 'an Ed25519 half for something else (also breaks the binding of the second)');
  const forgedEd = '00'.repeat(64);
  assert.equal(P.hybridVerify({ ...args, edSig: forgedEd, pqSig: P.cosign(k.sk, pre, forgedEd) }), false, 'a valid post-quantum half over a forged Ed25519 half: what a holder of the post-quantum key alone could do');
  assert.equal(P.hybridVerify({ ...args, edVerify: () => { throw new Error('boom'); } }), false, 'a throwing Ed25519 check refuses');
  const bad = mk(3);
  assert.equal(P.hybridVerify({ ...args, pqPk: bad.pk }), false, 'another post-quantum key');
});

test('the binding: the first key is pinned and a stranger cannot replace it', () => {
  const k1 = mk(1), mine = P.bindingBody({ dev: 'd1', pk: k1.pk });
  assert.equal(mine.prev, '');
  let r = P.pinned('d1', [mine]);
  assert.equal(P.toHex(r.pk), P.toHex(k1.pk));
  // an attacker with a computer binds their own key: no `prev`, or a `prev` with no signature of the pinned key
  const evil = mk(9);
  const second = P.bindingBody({ dev: 'd1', pk: evil.pk });
  r = P.pinned('d1', [mine, second]);
  assert.equal(r.hex, P.toHex(k1.pk), 'a second first binding does not replace the pinned key');
  assert.match(r.refused[0].why, /first one is pinned/);
  const claimed = P.bindingBody({ dev: 'd1', pk: evil.pk, prev: P.toHex(k1.pk) });
  r = P.pinned('d1', [mine, claimed]);
  assert.equal(r.hex, P.toHex(k1.pk), 'a rotation the pinned key did not sign');
  assert.match(r.refused[0].why, /not signed by the key it replaces/);
  const signedByAttacker = P.rotate(evil.sk, claimed);
  r = P.pinned('d1', [mine, signedByAttacker]);
  assert.equal(r.hex, P.toHex(k1.pk), 'a rotation signed by the attacker\'s own key');
  // another device's binding is not this device's
  assert.equal(P.pinned('d2', [mine]).pk, null);
  // the order the verifier saw them in matters: with the attacker's seen FIRST, the attacker is pinned. That is trust on first use, and it is the limit the header names.
  r = P.pinned('d1', [second, mine]);
  assert.equal(r.hex, P.toHex(evil.pk));
});

test('a rotation signed by the pinned key is followed, one step or many; a stale or looping one is not', () => {
  const k1 = mk(1), k2 = mk(2), k3 = mk(3);
  const b1 = P.bindingBody({ dev: 'd', pk: k1.pk });
  const b2 = P.rotate(k1.sk, P.bindingBody({ dev: 'd', pk: k2.pk, prev: P.toHex(k1.pk) }));
  const b3 = P.rotate(k2.sk, P.bindingBody({ dev: 'd', pk: k3.pk, prev: P.toHex(k2.pk) }));
  assert.equal(P.pinned('d', [b1, b2]).hex, P.toHex(k2.pk));
  assert.equal(P.pinned('d', [b1, b2, b3]).hex, P.toHex(k3.pk));
  assert.equal(P.pinned('d', [b1, b3, b2]).hex, P.toHex(k3.pk), 'bindings that arrive out of order still chain');
  assert.equal(P.pinned('d', [b1, b3]).hex, P.toHex(k1.pk), 'a rotation whose predecessor is not held waits');
  // back to the first key: a loop is not followed
  const b4 = P.rotate(k3.sk, P.bindingBody({ dev: 'd', pk: k1.pk, prev: P.toHex(k3.pk) }));
  assert.equal(P.pinned('d', [b1, b2, b3, b4]).hex, P.toHex(k3.pk));
  // the old key can still sign a batch, but the verifier asks the pinned key, so only the pinned one counts
  const pre = batch(['x']), es = edSign(pre), now = P.pinned('d', [b1, b2, b3]).pk;
  assert.equal(P.pqVerify(now, pre, es, P.cosign(k3.sk, pre, es)), true);
  assert.equal(P.pqVerify(now, pre, es, P.cosign(k1.sk, pre, es)), false, 'the retired key no longer speaks');
});

test('two successors of one key are a fork; nothing is chosen until the owner chooses', () => {
  const k1 = mk(1), k2 = mk(2), k3 = mk(3);
  const b1 = P.bindingBody({ dev: 'd', pk: k1.pk });
  const left = P.rotate(k1.sk, P.bindingBody({ dev: 'd', pk: k2.pk, prev: P.toHex(k1.pk) }));
  const right = P.rotate(k1.sk, P.bindingBody({ dev: 'd', pk: k3.pk, prev: P.toHex(k1.pk) }));
  let r = P.pinned('d', [b1, left, right]);
  assert.equal(r.hex, P.toHex(k1.pk), 'the key before the fork stays');
  assert.deepEqual(r.fork.sort(), [P.toHex(k2.pk), P.toHex(k3.pk)].sort());
  assert.deepEqual(r.refused, [], 'neither side is refused: both wait');
  r = P.pinned('d', [b1, left, right], { choose: P.toHex(k3.pk) });
  assert.equal(r.hex, P.toHex(k3.pk));
  assert.deepEqual(r.fork, []);
  assert.match(r.refused.map((x) => x.why).join(), /owner chose the other side/);
  r = P.pinned('d', [b1, left, right], { choose: P.toHex(mk(7).pk) });
  assert.equal(r.hex, P.toHex(k1.pk), 'a choice that is not one of the two is not taken');
  assert.equal(r.fork.length, 2);
});

test('a malformed binding is refused and never throws', () => {
  const k1 = mk(1), b1 = P.bindingBody({ dev: 'd', pk: k1.pk });
  const junk = [null, undefined, 5, {}, { v: 1 }, { ...b1, pk: 'zz' }, { ...b1, alg: 'ml-dsa-44' }, { ...b1, prev: 4 }, { ...b1, dev: 'e' }];
  const r = P.pinned('d', [...junk, b1]);
  assert.equal(r.hex, P.toHex(k1.pk));
  assert.equal(r.refused.length, junk.length);
  assert.throws(() => P.bindingBody({ dev: '', pk: k1.pk }), (e) => e.code === 'SHAPE');
  assert.throws(() => P.bindingBody({ dev: 'd', pk: new Uint8Array(3) }), (e) => e.code === 'KEY');
  assert.throws(() => P.rotate(k1.sk, b1), (e) => e.code === 'SHAPE');
  assert.equal(P.pinned('d', []).pk, null);
});

test('sizes (exploratory, one run): what a second signature costs per batch', () => {
  const k = mk(1), pre = batch(['a']), es = edSign(pre);
  let t = performance.now(); const q = P.cosign(k.sk, pre, es); const sign = performance.now() - t;
  t = performance.now(); P.pqVerify(k.pk, pre, es, q); const verify = performance.now() - t;
  console.log(`# pq-sign sizes: public key ${k.pk.length} B, signature ${q.length / 2} B (hex ${q.length}), Ed25519 signature ${es.length / 2} B; sign ${sign.toFixed(1)} ms, verify ${verify.toFixed(1)} ms (single run, this machine, exploratory)`);
  assert.equal(q.length / 2, P.SIG_BYTES);
});
