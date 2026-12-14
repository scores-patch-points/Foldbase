// An account's revocation reaching a pocket (account-pockets.mjs): M1's gate on real spaces, not on records alone.
// Add a second device, revoke it in the account, and the pocket takes it out: it gets nothing new, nothing it writes counts, and a device that is not the person's carries on.
// Two cases. A pocket the account's own device founded (the founder removes the node). A pocket SOMEONE ELSE founded (a node of the person asks, and the founder, who is not in
// the account and learns nothing of it, checks two signatures and removes it).
// What would show it wrong: a revoked device still receiving what the pocket writes next; an entry it writes after counting; a device that is not in the account removed with it;
// a device that did not found the pocket pretending to remove one; a revoked device acting for the account; a lost younger node able to remove the elder; an ask nobody paired
// over, or a pair one side did not sign, honoured; a stranger's node paired with the person's; a key that signs any statement it is handed; anything of the account (a device
// key, the account id) turning up in a pocket's log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as H from '../hyphae/index.mjs';
import { bindNode, revokedIn, offerPairs, completePairs, askRemovals, honorAsks, tend } from '../keys/con-figure/account-pockets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const write = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });
const kinds = (s, op) => s.view().filter((e) => e.op === op).map((e) => e.body);

/** a pocket with a founder and `n` more devices, over a relay */
async function room(n) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const founder = await open({ passphrase: 'pw', iterations: 1000 }), link = await founder.share({ routes: [`relay:${rl.url}`] }); await founder.settle();
  const others = []; for (let i = 0; i < n; i++) others.push(await open({ join: link, passphrase: `pw${i + 2}`, iterations: 1000 }));
  const all = [founder, ...others], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  return { founder, others, all, sync };
}
/** the person: a phone and a laptop (the phone let the laptop in), as an account log */
function person() {
  const phone = I.generateKey(), laptop = I.generateKey(), found = H.found(phone);
  return { phone, laptop, log: [found, H.add([found], phone, { node: laptop.pub, proof: H.consent(found.id, phone.pub, laptop) })], state() { return H.fold(this.log); } };
}

/** a pocket the person's phone founded; the laptop and a friend's device joined */
async function mine() {
  const { founder: F, others: [L, K], sync } = await room(2), a = person();
  a.log.push(bindNode(F, a.log, a.phone)); a.log.push(bindNode(L, a.log, a.laptop)); await sync();
  return { F, L, K, sync, a };
}
/** a pocket Bob founded; the person's phone P and laptop L joined, and so did Carol's device C; the account binds P and L, and L is paired under P */
async function theirs({ pair = true } = {}) {
  const { founder: B0, others: [P, L, C], sync } = await room(3), a = person();
  a.log.push(bindNode(P, a.log, a.phone)); a.log.push(bindNode(L, a.log, a.laptop)); await sync();
  if (pair) { await tend(L, a.state()); await sync(); await tend(P, a.state()); await sync(); }
  return { B0, P, L, C, sync, a };
}

test('1. THE GATE on a pocket the account founded: revoke the laptop, and the founder takes it out', async () => {
  const { F, L, K, sync, a } = await mine();
  assert.deepEqual([...a.state().pocketNodes.keys()].sort(), [F.devicePub, L.devicePub].sort());
  assert.deepEqual(revokedIn(F, a.state()), []);
  assert.deepEqual((await tend(F, a.state())).removed, [], 'nothing revoked, nothing removed');

  write(L, 'from laptop'); await sync();
  assert.ok(names(F).includes('from laptop') && names(K).includes('from laptop'), 'while it belongs, the laptop writes like any device');

  a.log.push(H.revoke(a.log, a.phone, a.laptop));                                   // the person's one step, in the account
  const r = await tend(F, a.state());
  assert.deepEqual(r.removed, [L.devicePub]);
  assert.deepEqual(F.devices().map((d) => d.pub).sort(), [K.devicePub], 'the friend\'s device is not the laptop, and stays');

  write(F, 'after revoke'); write(L, 'laptop after'); await sync();
  assert.ok(names(K).includes('after revoke'), 'those who stay receive new work');
  assert.ok(!names(L).includes('after revoke'), 'the laptop receives nothing new');
  assert.ok(!names(F).includes('laptop after') && !names(K).includes('laptop after'), 'and what it writes now counts for nobody');
  assert.ok(names(F).includes('from laptop'), 'what it wrote while it belonged stays: the pocket vouched for it');
  assert.deepEqual((await tend(F, a.state())).removed, [], 'again: nothing left to do');
});

test('2. a pair is made when a node joins, and holds only when both nodes signed it', async () => {
  const { B0, P, L, sync, a } = await theirs({ pair: false });
  assert.deepEqual(offerPairs(L, a.state()), [P.devicePub], 'the laptop, let in by the phone, offers its half to the phone\'s node');
  assert.deepEqual(offerPairs(L, a.state()), [], 'once');
  await sync();
  assert.equal(H.pairs(kinds(B0, 'acct-pair+')).size, 0, 'a half is not a pair');
  assert.deepEqual(completePairs(P, a.state()), [L.devicePub]);
  await sync();
  assert.deepEqual([...H.pairs(kinds(B0, 'acct-pair+')).get(L.devicePub)], [P.devicePub], 'the founder, who is nowhere in the account, can read the pair');
  assert.deepEqual(completePairs(P, a.state()), [], 'once');
  assert.deepEqual(offerPairs(P, a.state()), [], 'the phone let the laptop in, not the other way: the elder does not offer');
});

test('3. THE GATE on a pocket someone else founded: the phone asks, the founder checks and removes the laptop', async () => {
  const { B0, P, L, C, sync, a } = await theirs();
  write(L, 'from laptop'); await sync();
  assert.deepEqual(await honorAsks(B0), { removed: [] }, 'nothing asked, nothing removed');

  a.log.push(H.revoke(a.log, a.phone, a.laptop));
  const lap = await tend(L, a.state());
  assert.deepEqual([lap.asked, lap.needsHand], [[], []], 'the laptop is revoked itself');
  assert.match(lap.refused, /itself revoked/);
  const ph = await tend(P, a.state());
  assert.deepEqual([ph.asked, ph.needsHand, ph.removed], [[L.devicePub], [], []], 'the phone has authority over the laptop here, so it asks');
  await sync();
  assert.deepEqual(await honorAsks(B0), { removed: [L.devicePub] });
  assert.deepEqual(B0.devices().map((d) => d.pub).sort(), [P.devicePub, C.devicePub].sort(), 'the phone and Carol\'s device stay');

  write(B0, 'after revoke'); write(L, 'laptop after'); await sync();
  assert.ok(names(P).includes('after revoke') && names(C).includes('after revoke'));
  assert.ok(!names(L).includes('after revoke'), 'the laptop receives nothing new');
  assert.ok(!names(B0).includes('laptop after') && !names(P).includes('laptop after'), 'and what it writes now counts for nobody');
  assert.ok(names(B0).includes('from laptop'), 'what it wrote while it belonged stays');
  assert.deepEqual(await honorAsks(B0), { removed: [] }, 'again: nothing left to do');
  assert.deepEqual((await tend(P, a.state())).asked, [], 'and the phone does not ask twice');
});

test('4. a lost younger node cannot remove the elder: authority runs one way', async () => {
  const { B0, P, L, sync, a } = await theirs();
  // a thief holding the laptop writes an ask against the phone, signed as well as its key can sign it
  L.append('acct-ask+', H.askBody({ elder: L.devicePub, node: P.devicePub, sig: L.signStatement(H.askText(L.devicePub, P.devicePub)) }));
  await sync();
  assert.deepEqual(await honorAsks(B0), { removed: [] });
  assert.deepEqual(B0.devices().map((d) => d.pub).includes(P.devicePub), true);
  assert.throws(() => L.signStatement(H.askText(P.devicePub, L.devicePub)), (e) => e.code === 'NOT_A_STATEMENT', 'and it cannot sign an ask in the phone\'s name');
});

test('5. an ask nobody paired over, a pair one side did not sign, and a stranger\'s ask are all ignored', async () => {
  const { B0, P, L, C, sync, a } = await theirs({ pair: false });
  // (a) the phone asks for the laptop's removal with no pair at all
  P.append('acct-ask+', H.askBody({ elder: P.devicePub, node: L.devicePub, sig: P.signStatement(H.askText(P.devicePub, L.devicePub)) }));
  // (b) a pair with the elder's half forged: the laptop signs both halves
  L.append('acct-pair+', H.completePair(H.halfPair({ elder: P.devicePub, younger: L.devicePub, sigYounger: L.signStatement(H.pairText(P.devicePub, L.devicePub)) }), L.signStatement(H.pairText(P.devicePub, L.devicePub))));
  // (c) Carol's device asks for the phone's removal, with a pair she made herself with no elder behind it
  C.append('acct-ask+', H.askBody({ elder: C.devicePub, node: P.devicePub, sig: C.signStatement(H.askText(C.devicePub, P.devicePub)) }));
  await sync();
  assert.equal(H.pairs(kinds(B0, 'acct-pair+')).size, 0, 'a pair both did not sign is not a pair');
  assert.deepEqual(await honorAsks(B0), { removed: [] });
  assert.equal(B0.devices().length, 3, 'nobody was removed');
});

test('6. a stranger\'s node cannot be paired under the person\'s: the elder checks the account, not the pocket', async () => {
  const { B0, P, C, sync, a } = await theirs();
  // Carol's device offers a half naming the phone as its elder
  C.append('acct-pair+', H.halfPair({ elder: P.devicePub, younger: C.devicePub, sigYounger: C.signStatement(H.pairText(P.devicePub, C.devicePub)) }));
  await sync();
  assert.deepEqual(completePairs(P, a.state()), [], 'the account has no device of the phone\'s that let Carol\'s node in');
  await sync();
  assert.equal(H.pairs(kinds(B0, 'acct-pair+')).has(C.devicePub), false);
});

test('6b. even a node that IS the person\'s cannot be paired under one whose device did not let it in: the phone is never the laptop\'s younger', async () => {
  const { B0, P, L, sync, a } = await theirs({ pair: false });
  // the phone's key (not its device) writes a half naming the laptop as its elder: backwards, since the phone let the laptop in. If the laptop completed it, a stolen laptop could
  // ask the pocket to remove the phone.
  P.append('acct-pair+', H.halfPair({ elder: L.devicePub, younger: P.devicePub, sigYounger: P.signStatement(H.pairText(L.devicePub, P.devicePub)) }));
  await sync();
  assert.ok(a.state().pocketNodes.get(P.devicePub).status === 'active' && a.state().pocketNodes.get(L.devicePub).status === 'active', 'both are the person\'s');
  assert.deepEqual(completePairs(L, a.state()), [], 'the laptop\'s device did not let the phone\'s in, so it does not complete');
  await sync();
  assert.equal(H.pairs(kinds(B0, 'acct-pair+')).has(P.devicePub), false);
});

test('7. with no pair (the phone was offline when the laptop joined) the person has to tell the founder by hand', async () => {
  const { B0, P, L, sync, a } = await theirs({ pair: false });
  a.log.push(H.revoke(a.log, a.phone, a.laptop));
  const r = await tend(P, a.state());
  assert.deepEqual([r.asked, r.needsHand], [[], [L.devicePub]]);
  await sync();
  assert.deepEqual(await honorAsks(B0), { removed: [] }, 'nothing the founder can verify, so nothing it does');
});

test('8. a revoked elder, a device that is not the person\'s, and a device that did not found the pocket all do nothing', async () => {
  const { B0, P, L, C, sync, a } = await theirs();
  a.log.push(H.revoke(a.log, a.laptop, a.phone));                                   // the laptop revokes the phone
  assert.match((await tend(P, a.state())).refused, /itself revoked/);
  assert.match((await tend(C, a.state())).refused, /not one of the account/);
  assert.match((await honorAsks(P)).refused, /only the device that founded/);
  assert.deepEqual((await tend(C, a.state())).removed, []);
  await sync();
  assert.equal(B0.devices().length, 3);
});

test('9. a pocket key signs a binding, a pair or an ask about itself, and nothing else', async () => {
  const { B0, P } = await theirs({ pair: false }), acct = H.fold(person().log).acct, device = I.generateKey().pub, other = I.generateKey().pub;
  for (const text of [H.bindText(acct, device, P.devicePub), H.pairText(P.devicePub, other), H.pairText(other, P.devicePub), H.askText(P.devicePub, other), `hyphae-lock/1\n${'ab'.repeat(16)}\n1\n${P.devicePub}`, `hyphae-lock/1\n${'cd'.repeat(16)}\n12\n${P.devicePub}`]) assert.ok(P.signStatement(text));
  for (const [why, text] of [
    ['a lock it did not make', `hyphae-lock/1\n${'ab'.repeat(16)}\n1\n${other}`],
    ['a lock with no generation', `hyphae-lock/1\n${'ab'.repeat(16)}\n0\n${P.devicePub}`],
    ['a lock with a generation that is not a count', `hyphae-lock/1\n${'ab'.repeat(16)}\nx\n${P.devicePub}`],
    ['a lock with no lock id', `hyphae-lock/1\nnot-hex\n2\n${P.devicePub}`],
    ['a lock with an extra line', `hyphae-lock/1\n${'ab'.repeat(16)}\n2\n${P.devicePub}\nmore`],
    ['a bind that names another key', H.bindText(acct, device, other)],
    ['a pair it is not in', H.pairText(other, other)],
    ['an ask in another\'s name', H.askText(other, P.devicePub)],
    ['another tag', H.askText(P.devicePub, other).replace('hyphae-ask/1', 'pharos-sig/1')],
    ['an extra line', `${H.askText(P.devicePub, other)}\nmore`],
    ['a pharos capability text', `pharos-cap/1\nlog\n${P.devicePub}\nguest.*\n*\nread,write,grant\n\n`],
    ['a non-hex id', H.askText(P.devicePub, 'not-hex')],
    ['nothing', ''],
  ]) assert.throws(() => P.signStatement(text), (e) => e.code === 'NOT_A_STATEMENT', why);
  assert.ok(B0);
});

test('10. nothing of the account is in either pocket: no device key, no account id, no binding, only pocket nodes', async () => {
  const w = await theirs(), m = await mine();
  w.a.log.push(H.revoke(w.a.log, w.a.phone, w.a.laptop)); await tend(w.P, w.a.state()); await w.sync(); await honorAsks(w.B0); await w.sync();
  for (const [s, a] of [[w.B0, w.a], [w.P, w.a], [w.L, w.a], [w.C, w.a], [m.F, m.a], [m.L, m.a], [m.K, m.a]]) {
    const dump = JSON.stringify(s.view()) + JSON.stringify(s.viewAll());
    for (const secret of [a.phone.pub, a.laptop.pub, a.state().acct]) assert.equal(dump.includes(secret), false);
  }
  const seen = [...kinds(w.B0, 'acct-pair+'), ...kinds(w.B0, 'acct-ask+')];
  assert.ok(seen.length >= 3);
  for (const b of seen) for (const v of Object.values(b)) if (typeof v === 'string' && v.length === 64) assert.ok([w.P, w.L, w.C].some((s) => s.devicePub === v), 'every key in them is a node of this pocket');
});

test('11. a revoked device cannot bind a node to the account', async () => {
  const { F } = await mine(), a = person(), extra = await open({ passphrase: 'pw9', iterations: 1000 });
  a.log.push(H.revoke(a.log, a.phone, a.laptop));
  assert.throws(() => bindNode(extra, a.log, a.laptop), (e) => e.code === 'NOT_ACTIVE');
  assert.ok(bindNode(extra, a.log, a.phone), 'while the phone, still active, can');
  assert.ok(F);
});
