// The recovery node (hyphae/recovery.mjs): an extra node of the account, made from a written phrase, that the person never uses day to day. If every device is lost, a new device given the
// phrase signs in as that node, adds itself, and puts every earlier device out.
// What would show it wrong, each asserted with a positive control first (a negative that fails the same way on both sides proves nothing):
//   (a) lose every device: the new device gets the account, and the old ones stay out, however they try to write themselves back;
//   (b) a wrong phrase gets nothing and writes nothing;
//   (c) the phrase, what it makes (its seed and its private key) is in no record;
//   (d) revoking the recovery node ends it, for a new device and for a record somebody made with it before;
//   (e) someone who holds every record (the link to the account's space) and not the phrase cannot add a device, by the call or by hand;
//   (f) the same phrase, however it is typed, is always the same node, and another phrase is another node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { usePure, generateKey, signBytes } from '../../vendor/pharos/identity-pure.mjs';
import * as core from '../../vendor/pharos/core.mjs';
import * as A from '../account.mjs';
import * as R from '../recovery.mjs';

usePure();
const key = () => generateKey();
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newPhrase = () => { const b = crypto.randomBytes(32); let t = ''; for (let i = 0; i < 32; i++) t += SYMBOLS[b[i] & 31]; return 'FBRK-' + [0, 1, 2, 3, 4, 5, 6, 7].map((g) => t.slice(g * 4, g * 4 + 4)).join('-'); };
const enc = (s) => new TextEncoder().encode(s);
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const join = (log, sponsor, node, extra = {}) => A.add(log, sponsor, { node: node.pub, proof: A.consent(A.fold(log).acct, sponsor.pub, node), ...extra });
const expectCode = (fn, code) => assert.throws(fn, (e) => e instanceof R.RecoveryError && e.code === code, `expected ${code}`);

/** a record signed by `signer` with no check that it may be: what someone who holds every record and no active key could write by hand (the same shape account.mjs writes) */
function byHand(log, signer, op, extra) {
  const st = A.fold(log), r = { v: 1, op, acct: st.acct, prev: st.heads, label: null, proof: null, keptThrough: null, ...extra, by: signer.pub };
  r.sig = signBytes(signer.priv, enc(`hyphae-account/1\n${r.op}\n${r.acct}\n${[...r.prev].sort().join(',')}\n${r.node}\n${r.by}\n${r.label ?? ''}\n${r.proof ?? ''}\n${r.keptThrough ?? ''}`));
  const { id, ...rest } = r; r.id = hex(core.sha256(enc(core.canonical(rest))));
  return r;
}
const addByHand = (log, signer, node) => byHand(log, signer, 'add', { node: node.pub, proof: A.consent(A.fold(log).acct, signer.pub, node) });

/** the account of a person with a phone and a laptop (the phone founded it), and a recovery phrase made on the phone */
function person() {
  const phone = key(), laptop = key(), phrase = newPhrase();
  const f = A.found(phone), a = join([f], phone, laptop), log = [f, a];
  const rec = R.addRecoveryNode(log, phone, phrase);
  return { phone, laptop, phrase, f, log: [...log, rec], rec };
}
const active = (log) => new Set(A.activeNodes(A.fold(log)));

test('1. (f) the same phrase is always the same node, however it is typed, and another phrase is another node', () => {
  const p = 'FBRK-ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789';
  const a = R.nodeFromPhrase(p), b = R.nodeFromPhrase(p);
  assert.deepEqual(a, b, 'twice, the same');
  assert.equal(a.pub, '42be76f09405a3c270ef7f56b8c9074512dd074a1bfc60d484040fa8e2868924', 'a pinned value: a change in how the node is made would lock every phrase already written out of its account (made by this code: a regression pin, not an outside check)');
  const other = R.nodeFromPhrase(newPhrase());
  assert.notEqual(other.pub, a.pub, 'control: another phrase is another node');
  assert.notEqual(R.nodeFromPhrase('FBRK-ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6788').pub, a.pub, 'one symbol changed is another node');
  // it is a real signing key: what it signs checks against the node's public key, and what it signs is not what another phrase's node signs
  const acct = A.found(key()).id, sponsor = key().pub;
  assert.equal(A.joinProofOk(acct, a.pub, sponsor, A.consent(acct, sponsor, a)), true, 'it signs a consent that checks against its public key');
  assert.equal(A.joinProofOk(acct, other.pub, sponsor, A.consent(acct, sponsor, a)), false, 'and not against another phrase\'s node');
  // the node is not the phrase: no part of the phrase is in the key it makes (as a string or as the bytes that made the seed)
  for (const bad of [p, p.slice(5).replaceAll('-', ''), p.toLowerCase()]) assert.ok(!a.pub.includes(bad) && !a.priv.includes(bad));
});

test('2. a phrase is only the written form; nothing else makes a node (a short phrase a person chose could be guessed)', () => {
  const good = newPhrase();
  assert.equal(R.isPhrase(good), true, 'control: the form the app writes out');
  assert.doesNotThrow(() => R.nodeFromPhrase(good));
  for (const bad of ['', 'password', 'a long passphrase of my own choosing here', good.slice(0, -1), good + 'A', good.toLowerCase(), good.replaceAll('-', ' '), good.replace('FBRK', 'FBRX'), good.slice(0, -1) + 'O', good.slice(0, -1) + '1', null, undefined, 42]) {
    assert.equal(R.isPhrase(bad), false, String(bad));
    expectCode(() => R.nodeFromPhrase(bad), 'BAD_PHRASE');
  }
});

test('3. the recovery node is an ordinary add, signed by a device and agreed to by the phrase\'s own node, and it is found by its label', () => {
  const { phone, laptop, phrase, rec, log } = person(), R0 = R.nodeFromPhrase(phrase);
  assert.equal(A.problem(rec), null, 'the record checks like any other: shape, id, signature, and the new node\'s consent');
  assert.deepEqual([rec.op, rec.by, rec.node, rec.label], ['add', phone.pub, R0.pub, R.RECOVERY_LABEL]);
  const st = A.fold(log);
  assert.equal(st.nodes.get(R0.pub).status, 'active');
  assert.equal(A.sponsorOf(st, R0.pub), phone.pub, 'who let it in is written down');
  assert.deepEqual(R.recoveryNodes(st).map((n) => [n.pub, n.status]), [[R0.pub, 'active']]);
  assert.deepEqual([...R.recoveryNodes(A.fold(log.slice(0, 2)))], [], 'control: before it is made there is none, and the two devices are not recovery nodes');
  assert.ok(R.recoveryNodes(st).every((n) => n.pub !== laptop.pub));
  // a device cannot make one that is not active, and one phrase makes one node only
  assert.throws(() => R.addRecoveryNode(log, key(), newPhrase()), (e) => e instanceof A.AccountError && e.code === 'NOT_ACTIVE');
  assert.throws(() => R.addRecoveryNode(log, laptop, phrase), (e) => e instanceof A.AccountError && e.code === 'KNOWN_NODE', 'the same phrase twice is the same node, already in');
});

test('4. (a) LOSE EVERY DEVICE: a new device with the phrase gets the account, and the earlier devices are out for good', () => {
  const { phone, laptop, phrase, log } = person(), me = key();
  // control: before, both devices are active and a stale device could add what it likes
  assert.deepEqual(active(log), new Set([phone.pub, laptop.pub, R.nodeFromPhrase(phrase).pub]));
  const out = R.recoverRecords(log, phrase, me);
  assert.deepEqual([out.acct, out.device, out.node], [A.fold(log).acct, me.pub, R.nodeFromPhrase(phrase).pub]);
  assert.deepEqual(new Set(out.retired), new Set([phone.pub, laptop.pub]));
  const all = [...log, ...out.records], st = A.fold(all);
  assert.deepEqual(active(all), new Set([me.pub, R.nodeFromPhrase(phrase).pub]), 'the new device and the recovery node are what is left');
  assert.equal(st.nodes.get(phone.pub).status, 'revoked'); assert.equal(st.nodes.get(laptop.pub).status, 'revoked');
  assert.equal(A.sponsorOf(st, me.pub), R.nodeFromPhrase(phrase).pub, 'the record says the recovery node let it in');
  assert.deepEqual([...st.rejected.keys()], [], 'every record counted');
  assert.equal(A.acceptsEvent(st, { by: phone.pub, seq: 5 }), false, 'what the lost phone writes from now on is refused');
  // the earlier devices try to come back: from the log they had, a stale add, a stale revoke of the new device, and a new device of their own, in every order
  const stale = log;
  const comeBack = [join(stale, phone, key()), join(stale, laptop, key())];
  for (const order of [[...all, ...comeBack], [...comeBack, ...all].reverse()]) {
    const s = A.fold(order);
    assert.deepEqual(new Set(A.activeNodes(s)), new Set([me.pub, R.nodeFromPhrase(phrase).pub]), 'nobody the lost devices added after the fact counts');
    for (const r of comeBack) assert.match(s.rejected.get(r.id), /revoked and the revoker had not seen it/);
  }
  // control that the attack above is a real attack: with no recovery, the same stale adds DO count
  assert.equal(active([...log, ...comeBack]).size, 5, 'without the recovery records the stale adds are accepted: the recovery is what keeps them out');
});

test('5. (a) the same recovery in any order of arrival gives the same account', () => {
  const { log, phrase } = person(), me = key(), out = R.recoverRecords(log, phrase, me), all = [...log, ...out.records];
  const sum = (recs) => JSON.stringify({ n: [...A.fold(recs).nodes.values()].map((n) => [n.pub, n.status]).sort(), c: [...A.fold(recs).counted.keys()].sort() });
  const want = sum(all);
  for (let seed = 1; seed <= 6; seed++) { const a = [...all]; let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 48271) % 2147483647; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } assert.equal(sum(a), want); }
});

test('6. (b) a wrong phrase gets nothing, and writes nothing', () => {
  const { log, phrase } = person();
  assert.ok(R.recoverRecords(log, phrase, key()).records.length >= 2, 'control: the right phrase, on the same records, does');
  const before = JSON.stringify(log);
  for (const wrong of [newPhrase(), phrase.slice(0, -1) + (phrase.endsWith('A') ? 'B' : 'A')]) expectCode(() => R.recoverRecords(log, wrong, key()), 'NO_RECOVERY');
  expectCode(() => R.recoverRecords(log, 'not a phrase', key()), 'BAD_PHRASE');
  assert.equal(JSON.stringify(log), before, 'the records are as they were');
  // an account that never made one answers a real phrase the same way
  const f = A.found(key()); expectCode(() => R.recoverRecords([f], newPhrase(), key()), 'NO_RECOVERY');
  // another account's phrase does not work here
  const other = person(); expectCode(() => R.recoverRecords(log, other.phrase, key()), 'NO_RECOVERY');
  assert.ok(R.recoverRecords(other.log, other.phrase, key()).records.length >= 2, 'control: it works on its own account');
});

test('7. (c) the phrase, its seed and the private key it makes are in no record', () => {
  const { log, phrase, rec } = person(), R0 = R.nodeFromPhrase(phrase), me = key(), out = R.recoverRecords(log, phrase, me);
  const texts = JSON.stringify([...log, ...out.records]), seed = R0.priv.slice(0, 64);
  const variants = [phrase, phrase.slice(5), phrase.slice(5).replaceAll('-', ''), phrase.toLowerCase(), phrase.slice(5).replaceAll('-', '').toLowerCase(), R0.priv, seed];
  assert.ok(texts.includes(R0.pub), 'control: the scan reads the records, and the node\'s public key, which belongs there, is found');
  assert.ok(JSON.stringify(rec).includes(R.RECOVERY_LABEL));
  assert.ok(JSON.stringify([{ ...rec, label: `${R.RECOVERY_LABEL} ${phrase}` }]).includes(phrase), 'control: the scan finds a phrase that has been put in a label');
  for (const v of variants) assert.ok(!texts.includes(v), `not in the records: ${v.slice(0, 12)}…`);
  assert.ok(!JSON.stringify(out).includes(phrase), 'nor in what recovery gives back');
});

test('8. (d) revoking the recovery node ends it: a new device cannot use it, and a record made with it afterwards counts for nothing', () => {
  const { phone, laptop, phrase, log } = person(), R0 = R.nodeFromPhrase(phrase), me = key();
  assert.ok(R.recoverRecords(log, phrase, me).records.length > 0, 'control: before it is ended, the phrase works');
  const ended = R.endRecoveryNodes(log, laptop);                   // any device of the account may end it
  assert.equal(ended.length, 1); assert.deepEqual([ended[0].op, ended[0].node, ended[0].by], ['revoke', R0.pub, laptop.pub]);
  const after = [...log, ...ended];
  assert.equal(A.fold(after).nodes.get(R0.pub).status, 'revoked');
  expectCode(() => R.recoverRecords(after, phrase, me), 'ENDED');
  assert.deepEqual(R.endRecoveryNodes(after, phone), [], 'ending it twice does nothing more');
  // someone who held the phrase writes an add with it from the records as they were before: the revocation has not seen it
  const sneak = join(log, R0, key());
  assert.equal(active([...log, sneak]).has(sneak.node), true, 'control: the same record counts when nothing has ended the node');
  const s = A.fold([...after, sneak]);
  assert.equal(s.nodes.has(sneak.node), false); assert.match(s.rejected.get(sneak.id), /revoked and the revoker had not seen it/);
  // a device that the phrase had added, and that the ending had seen, stays: ending the phrase does not undo a recovery
  const out = R.recoverRecords(log, phrase, me), done = [...log, ...out.records], fin = [...done, ...R.endRecoveryNodes(done, me)];
  assert.deepEqual(active(fin), new Set([me.pub]), 'the new device is the account, and the node is gone');
});

test('9. (e) someone who holds every record but not the phrase cannot add a device: not by the call, not by hand, not by guessing', () => {
  const { phone, phrase, log } = person(), g = key(), gNode = key();
  // control for the hand-made record: the same shape, signed by a node that IS in the account, counts; so what is refused below is refused for who signed it
  const real = addByHand(log, phone, gNode);
  assert.equal(A.problem(real), null); assert.equal(active([...log, real]).has(gNode.pub), true, 'control: a hand-made add by an active device counts');
  const viaPhrase = addByHand(log, R.nodeFromPhrase(phrase), key());
  assert.equal(active([...log, viaPhrase]).has(viaPhrase.node), true, 'control: and one signed with the phrase\'s node counts (this is what the phrase is)');
  // now the holder of the records only
  assert.throws(() => A.add(log, g, { node: g.pub, proof: A.consent(A.fold(log).acct, g.pub, g) }), (e) => e instanceof A.AccountError && e.code === 'NOT_ACTIVE');
  const forged = addByHand(log, g, g);
  assert.equal(A.problem(forged), null, 'the forged record is well made: only who signed it is wrong');
  const s = A.fold([...log, forged]);
  assert.equal(s.nodes.has(g.pub), false); assert.match(s.rejected.get(forged.id), /never added/);
  for (const guess of [newPhrase(), newPhrase()]) expectCode(() => R.recoverRecords(log, guess, g), 'NO_RECOVERY');
  // knowing the node's public key (it is in the records) is not knowing its private key
  const R0 = R.nodeFromPhrase(phrase), stolen = { pub: R0.pub, priv: g.priv };
  const faked = addByHand(log, stolen, g); assert.equal(A.problem(faked), 'bad signature', 'a public key without its private key signs nothing');
});

test('10. recovery does not touch the recovery node, a recovered device is not revoked by it, and a revoked key cannot be the new device', () => {
  const { phone, laptop, phrase, log } = person(), R0 = R.nodeFromPhrase(phrase);
  const out = R.recoverRecords(log, phrase, key());
  assert.ok(!out.retired.includes(R0.pub), 'the node stays, so a second new device can use the same phrase');
  const me = key(), first = [...log, ...R.recoverRecords(log, phrase, me).records], second = R.recoverRecords(first, phrase, key());
  assert.deepEqual(second.retired, [me.pub], 'a second recovery puts the first recovered device out: whoever holds the phrase is the account');
  // a key that was put out cannot be the new device, because a revoked key is revoked for good
  expectCode(() => R.recoverRecords(first, phrase, phone), 'REVOKED_DEVICE');
  assert.equal(laptop.pub !== phone.pub, true);
  // a device already in is just recovered again: nothing to add
  const again = R.recoverRecords(first, phrase, me); assert.deepEqual(again.records, []);
});

test('11. the way back out of two devices that revoked each other at once (account.mjs puts both out): the phrase\'s node was never among them', () => {
  const { phone, laptop, phrase, log } = person();
  const a = A.revoke(log, phone, laptop), b = A.revoke(log, laptop, phone), both = [...log, a, b];
  const st = A.fold(both);
  assert.deepEqual([st.nodes.get(phone.pub).status, st.nodes.get(laptop.pub).status], ['revoked', 'revoked'], 'control: neither is left (the typed gap in account.mjs)');
  assert.deepEqual([...A.activeNodes(st)], [R.nodeFromPhrase(phrase).pub], 'only the phrase\'s node is');
  const me = key(), out = R.recoverRecords(both, phrase, me), after = A.fold([...both, ...out.records]);
  assert.deepEqual(new Set(A.activeNodes(after)), new Set([me.pub, R.nodeFromPhrase(phrase).pub]), 'a new device is the account again');
  assert.deepEqual(out.retired, [], 'there was nobody left to put out');
});
