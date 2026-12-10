// The Convener (account.mjs): an account is a signed set of nodes, and putting a node out is one record that every reader of the records agrees on.
// M1's gate: add a second device, revoke it, and every node rejects its later events.
// What would show it wrong: a revoked device that writes itself back in by citing an old frontier, or by adding a new key; a record that counts on one reader and
// not another because they got the records in a different order; an enrolment the new key never agreed to; two nodes revoking each other leaving one of them in
// charge; a node added by a revoked one outliving the revocation that reaches it; a device name readable from the records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usePure, generateKey } from '../../app/vendor/pharos/identity-pure.mjs';
import * as A from '../account.mjs';

usePure();
const key = () => generateKey();
/** `sponsor` adds `node`: the new node signs its consent, and the sponsor (holding `log`) writes the add */
const join = (log, sponsor, node, extra = {}) => A.add(log, sponsor, { node: node.pub, proof: A.consent(A.fold(log).acct, sponsor.pub, node), ...extra });
const shuffled = (list, seed) => { const a = [...list]; let s = seed >>> 0; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const summary = (st) => JSON.stringify({ nodes: [...st.nodes.values()].map((n) => [n.pub, n.status, n.keptThrough, n.contested]).sort(), pockets: [...st.pocketNodes.values()].map((n) => [n.pub, n.device, n.status, n.contested]).sort(), counted: [...st.counted.keys()].sort(), rejected: [...st.rejected.keys()].sort(), pending: st.pending });
const expectCode = (fn, code) => assert.throws(fn, (e) => e instanceof A.AccountError && e.code === code, `expected ${code}`);

test('1. an account is founded by one node, a second is added with its own consent, and who let whom in is written down', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  const st = A.fold([f, a]);
  assert.equal(st.acct, f.id);
  assert.deepEqual(new Set(A.activeNodes(st)), new Set([phone.pub, laptop.pub]));
  assert.equal(A.sponsorOf(st, laptop.pub), phone.pub);
  assert.equal(A.sponsorOf(st, phone.pub), null);
});

test('2. THE GATE: revoke a second device and its later entries are rejected, by every node, however the records arrive', () => {
  const phone = key(), laptop = key(), tablet = key();
  const f = A.found(phone), a = join([f], phone, laptop), b = join([f, a], laptop, tablet);
  const r = A.revoke([f, a, b], phone, laptop, { keptThrough: 3 });
  const st = A.fold([f, a, b, r]);
  assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.equal(A.acceptsEvent(st, { by: laptop.pub, seq: 3 }), true, 'what the revoker had seen still counts');
  assert.equal(A.acceptsEvent(st, { by: laptop.pub, seq: 4 }), false, 'what came after does not');
  assert.equal(A.acceptsEvent(st, { by: phone.pub, seq: 400 }), true);
  assert.equal(A.acceptsEvent(st, { by: key().pub, seq: 0 }), false, 'a key that was never added counts for nothing');

  // the revoked laptop still holds the old records and writes as if nothing happened: both ways of trying to get back in fail
  const stale = [f, a, b];
  const plant = key();
  const backdated = join(stale, laptop, plant);                      // cites only what the laptop knew: no revocation
  expectCode(() => join([f, a, b, r], laptop, key()), 'NOT_ACTIVE'); // a laptop that HAS seen the revocation cannot write at all
  const full = A.fold([f, a, b, r, backdated]);
  assert.equal(full.nodes.has(plant.pub), false, 'a node the revoked device added after the revoker last saw it does not exist');
  assert.match(full.rejected.get(backdated.id), /revoked/);
  assert.deepEqual(new Set(A.activeNodes(full)), new Set([phone.pub, tablet.pub]), 'the tablet the laptop added BEFORE the revocation was seen stays; it is on the list to review');
  assert.deepEqual(A.sponsees(full, laptop.pub), [tablet.pub]);
});

test('3. a revoked device cannot add a key that then revokes the others', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop), r = A.revoke([f, a], phone, laptop);
  const evilKey = key();
  const evilAdd = join([f, a], laptop, evilKey);
  const evilRevoke = A.revoke([f, a, evilAdd], evilKey, phone);   // from where the laptop stands, evilKey is a node and may revoke the phone
  const st = A.fold([f, a, r, evilAdd, evilRevoke]);
  assert.equal(st.nodes.get(phone.pub).status, 'active');
  assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.equal(st.nodes.has(evilKey.pub), false);
  assert.ok(st.rejected.has(evilRevoke.id) && st.rejected.has(evilAdd.id));
});

test('4. the answer depends on the set of records and never on the order they came in', () => {
  const phone = key(), laptop = key(), tablet = key(), watch = key();
  const f = A.found(phone), a = join([f], phone, laptop), b = join([f, a], laptop, tablet);
  const r = A.revoke([f, a, b], phone, laptop, { keptThrough: 9 });
  const stale = [f, a, b];
  const evil = join(stale, laptop, watch), evilRevoke = A.revoke([...stale, evil], watch, phone);
  const c = join([f, a, b, r], phone, key());
  const everything = [f, a, b, r, evil, evilRevoke, c];
  const want = summary(A.fold(everything));
  for (let seed = 1; seed <= 120; seed++) assert.equal(summary(A.fold(shuffled(everything, seed))), want, `order ${seed}`);
  // and a reader who holds only part of it still folds, with the rest pending or not yet there
  assert.equal(A.fold([f, a, b]).nodes.get(laptop.pub).status, 'active');
});

test('5. two nodes that revoke each other at once are BOTH out: nobody can tell which was right', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  const r1 = A.revoke([f, a], phone, laptop), r2 = A.revoke([f, a], laptop, phone);
  const want = summary(A.fold([f, a, r1, r2]));
  const st = A.fold([f, a, r1, r2]);
  assert.equal(st.nodes.get(phone.pub).status, 'revoked'); assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.ok(st.nodes.get(phone.pub).contested && st.nodes.get(laptop.pub).contested);
  assert.deepEqual(A.activeNodes(st), []);
  for (const n of [phone, laptop]) assert.equal(A.acceptsEvent(st, { by: n.pub, seq: 0 }), false);
  for (let seed = 1; seed <= 20; seed++) assert.equal(summary(A.fold(shuffled([f, a, r1, r2], seed))), want);
});

test('6. a key that was revoked stays revoked: adding it again does not bring it back', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop), r = A.revoke([f, a], phone, laptop);
  expectCode(() => join([f, a, r], phone, laptop), 'KNOWN_NODE');
  const again = join([f], phone, laptop);                                  // phone, on a copy that never saw the add or the revocation, adds the same key
  const back = join([f, again], laptop, key());                            // and the laptop, on that copy, is a node and writes
  const st = A.fold([f, a, r, again, back]);
  assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.ok(st.rejected.has(back.id));
});

test('7. a node cannot be put in an account it did not agree to join', () => {
  const phone = key(), laptop = key(), other = key();
  const f = A.found(phone);
  expectCode(() => A.add([f], phone, { node: laptop.pub, proof: A.consent(f.id, phone.pub, other) }), 'BAD_RECORD');           // someone else's proof
  expectCode(() => A.add([f], phone, { node: laptop.pub, proof: A.consent(f.id, other.pub, laptop) }), 'BAD_RECORD');          // consent to a different sponsor
  expectCode(() => A.add([f], phone, { node: laptop.pub, proof: A.consent(key().pub, phone.pub, laptop) }), 'BAD_RECORD');     // consent to a different account
});

test('8. a changed record, a forged id and another account\'s records count for nothing', () => {
  const phone = key(), laptop = key(), stranger = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  const swapped = { ...a, node: stranger.pub };                       // the real record's id on changed content
  const fakeId = { ...a, node: stranger.pub, id: 'f'.repeat(64) };    // changed content under an id of its own
  const g = A.found(stranger), h = join([g], stranger, key());
  const want = summary(A.fold([f, a], { acct: f.id }));
  for (const order of [[f, a, swapped, fakeId, g, h], [swapped, fakeId, h, g, a, f]]) {
    const st = A.fold(order, { acct: f.id });
    assert.equal(summary(st), want.replace('"rejected":[]', `"rejected":["${fakeId.id}"]`), 'forgeries change nothing but the list of what was refused');
    assert.equal(st.rejected.get(fakeId.id), 'id does not match content');
    assert.equal(st.nodes.has(stranger.pub), false);
    assert.equal(st.nodes.get(laptop.pub).status, 'active', 'the real record was not displaced by a forged copy of it');
    assert.equal(st.counted.has(h.id), false);
  }
  expectCode(() => A.fold([f, g]), 'NO_ACCOUNT');   // two accounts and no way to know which one is meant
});

test('9. a record whose citations have not arrived waits, and counts once they do', () => {
  const phone = key(), laptop = key(), tablet = key();
  const f = A.found(phone), a = join([f], phone, laptop), b = join([f, a], laptop, tablet);
  const early = A.fold([f, b]);
  assert.deepEqual(early.pending, [b.id]);
  assert.equal(early.nodes.has(tablet.pub), false);
  assert.equal(A.fold([f, a, b]).nodes.has(tablet.pub), true);
});

test('10. only an active node may write, the last one cannot be revoked, and a revoked one cannot be revoked twice', () => {
  const phone = key(), laptop = key(), stranger = key();
  const f = A.found(phone);
  expectCode(() => join([f], stranger, key()), 'NOT_ACTIVE');
  expectCode(() => A.revoke([f], phone, phone.pub), 'LAST_NODE');
  const a = join([f], phone, laptop), r = A.revoke([f, a], phone, laptop);
  expectCode(() => A.revoke([f, a, r], phone, laptop), 'ALREADY_REVOKED');
  expectCode(() => A.revoke([f, a], phone, stranger.pub), 'NO_SUCH_NODE');
  expectCode(() => join([f, a, r], laptop, key()), 'NOT_ACTIVE');   // the revoked device's own copy, once it has seen the revocation, refuses too
});

test('11. a node may leave on its own: revoking itself ends it the same way', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop), r = A.revoke([f, a], laptop, laptop.pub, { keptThrough: 5 });
  const st = A.fold([f, a, r]);
  assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.equal(A.acceptsEvent(st, { by: laptop.pub, seq: 5 }), true);
  assert.equal(A.acceptsEvent(st, { by: laptop.pub, seq: 6 }), false);
});

test('12. two nodes revoking the same node at once: the smaller keptThrough is used', () => {
  const phone = key(), laptop = key(), tablet = key();
  const f = A.found(phone), a = join([f], phone, laptop), b = join([f, a], phone, tablet);
  const r1 = A.revoke([f, a, b], phone, tablet, { keptThrough: 10 }), r2 = A.revoke([f, a, b], laptop, tablet, { keptThrough: 5 });
  const st = A.fold([f, a, b, r1, r2]);
  assert.equal(A.acceptsEvent(st, { by: tablet.pub, seq: 5 }), true);
  assert.equal(A.acceptsEvent(st, { by: tablet.pub, seq: 6 }), false);
  const none = A.fold([f, a, b, r1, A.revoke([f, a, b], laptop, tablet)]);   // one revoker kept nothing: nothing counts
  assert.equal(A.acceptsEvent(none, { by: tablet.pub, seq: 0 }), false);
});

test('13. a device\'s label is whatever sealed string it was given: the records never hold a name', () => {
  const phone = key(), laptop = key();
  const seal = (s) => Buffer.from([...s].reverse().join('')).toString('base64');   // a stand-in for the account's own sealing, which is not hyphae's job
  const f = A.found(phone, { label: seal('the phone in my pocket') }), a = join([f], phone, laptop, { label: seal('work laptop') });
  const st = A.fold([f, a]);
  assert.equal(st.nodes.get(laptop.pub).label, seal('work laptop'));
  const dump = JSON.stringify([f, a]);
  assert.equal(dump.includes('work laptop'), false); assert.equal(dump.includes('pocket'), false);
  expectCode(() => join([f], phone, key(), { label: 'two\nlines' }), 'BAD_RECORD');
  expectCode(() => join([f], phone, key(), { label: 'x'.repeat(401) }), 'BAD_RECORD');
});

test('14. who let whom in is a record a later pruning can follow, one step or all the way down', () => {
  const phone = key(), laptop = key(), tablet = key(), watch = key();
  const f = A.found(phone), a = join([f], phone, laptop), b = join([f, a], laptop, tablet), c = join([f, a, b], tablet, watch);
  const st = A.fold([f, a, b, c]);
  assert.deepEqual(new Set(A.sponsees(st, phone.pub)), new Set([laptop.pub, tablet.pub, watch.pub]));
  assert.deepEqual(A.sponsees(st, laptop.pub, { deep: false }), [tablet.pub]);
  assert.deepEqual(A.sponsees(st, watch.pub), []);
});

// ---- pocket nodes: one device, many pockets, one revoke ----
const bindTo = (log, device, pocket = key()) => { const st = A.fold(log); return { pocket, rec: A.bind(log, device, { pocketNode: pocket.pub, proof: A.bindProof(st.acct, device.pub, pocket) }) }; };

test('15. a device binds each pocket node it holds, with that pocket key\'s own consent', () => {
  const phone = key(), pocket = key(), other = key();
  const f = A.found(phone), { rec } = bindTo([f], phone, pocket);
  const st = A.fold([f, rec]);
  assert.equal(st.pocketNodes.get(pocket.pub).device, phone.pub);
  assert.equal(A.nodeStatus(st, pocket.pub), 'active');
  assert.equal(A.nodeStatus(st, phone.pub), 'active');
  assert.equal(A.nodeStatus(st, other.pub), null);
  expectCode(() => A.bind([f], phone, { pocketNode: pocket.pub, proof: A.bindProof(f.id, phone.pub, other) }), 'BAD_RECORD');            // someone else's signature
  expectCode(() => A.bind([f], phone, { pocketNode: pocket.pub, proof: A.bindProof(f.id, key().pub, pocket) }), 'BAD_RECORD');           // consent to a different device
  expectCode(() => A.bind([f], phone, { pocketNode: pocket.pub, proof: A.bindProof(key().pub, phone.pub, pocket) }), 'BAD_RECORD');      // consent to a different account
  expectCode(() => A.bind([f, rec], phone, { pocketNode: pocket.pub, proof: A.bindProof(f.id, phone.pub, pocket) }), 'KNOWN_NODE');
  expectCode(() => A.bind([f], phone, { pocketNode: phone.pub, proof: A.bindProof(f.id, phone.pub, phone) }), 'KNOWN_NODE');             // a device key is not a pocket node
});

test('16. THE GATE, one step: revoking a device ends every pocket node bound to it, in every pocket', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  let log = [f, a]; const pockets = [];
  for (let i = 0; i < 3; i++) { const { pocket, rec } = bindTo(log, laptop); pockets.push(pocket.pub); log = [...log, rec]; }
  const mine = bindTo(log, phone); log = [...log, mine.rec];
  const before = A.fold(log);
  for (const p of pockets) assert.equal(A.nodeStatus(before, p), 'active');
  const r = A.revoke(log, phone, laptop);                                  // ONE record
  const after = A.fold([...log, r]);
  for (const p of pockets) assert.equal(A.nodeStatus(after, p), 'revoked', 'every pocket node of the laptop is out');
  assert.equal(A.nodeStatus(after, mine.pocket.pub), 'active', 'the phone\'s own node is untouched');
  assert.equal(r.prev.length > 0 && JSON.stringify(r).includes(pockets[0]), false, 'the revoke does not name a pocket: no pocket learns which others the device is in');
});

test('17. a revoked device cannot bind a new pocket node, even from an old copy of the records', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop), r = A.revoke([f, a], phone, laptop);
  expectCode(() => bindTo([f, a, r], laptop), 'NOT_ACTIVE');
  const planted = bindTo([f, a], laptop);                                  // the laptop, still holding the old records, binds a node of the thief's
  const st = A.fold([f, a, r, planted.rec]);
  assert.equal(st.pocketNodes.has(planted.pocket.pub), false);
  assert.match(st.rejected.get(planted.rec.id), /revoked/);
});

test('18. a pocket node bound before the revoker saw the device out stays out too, and the answer does not depend on order', () => {
  const phone = key(), laptop = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  const early = bindTo([f, a], laptop), seen = A.revoke([f, a, early.rec], phone, laptop);   // the revoker had seen the bind
  const late = bindTo([f, a], laptop);                                                      // this one it had not
  const all = [f, a, early.rec, seen, late.rec], want = summary(A.fold(all));
  const st = A.fold(all);
  assert.equal(A.nodeStatus(st, early.pocket.pub), 'revoked', 'counted, but the device is out, so the node is');
  assert.equal(st.pocketNodes.has(late.pocket.pub), false, 'a bind the revoker had not seen does not count');
  for (let seed = 1; seed <= 60; seed++) assert.equal(summary(A.fold(shuffled(all, seed))), want, `order ${seed}`);
});

test('19. a pocket node whose key agreed to two devices is out as soon as either is', () => {
  const phone = key(), laptop = key(), pocket = key();
  const f = A.found(phone), a = join([f], phone, laptop);
  const b1 = A.bind([f, a], phone, { pocketNode: pocket.pub, proof: A.bindProof(f.id, phone.pub, pocket) });
  const b2 = A.bind([f, a], laptop, { pocketNode: pocket.pub, proof: A.bindProof(f.id, laptop.pub, pocket) });   // concurrent: neither saw the other
  const st = A.fold([f, a, b1, b2]);
  assert.equal(st.pocketNodes.get(pocket.pub).contested, true);
  const gone = A.fold([f, a, b1, b2, A.revoke([f, a, b1, b2], phone, laptop)]);
  assert.equal(A.nodeStatus(gone, pocket.pub), 'revoked');
  for (let seed = 1; seed <= 20; seed++) assert.equal(summary(A.fold(shuffled([f, a, b1, b2], seed))), summary(st));
});
