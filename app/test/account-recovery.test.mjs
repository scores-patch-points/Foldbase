// A way back into the account when every device is lost (account-recovery.mjs on hyphae/recovery.mjs), on real spaces over a real relay, and a recovery box on the same relay.
// The account is a person with two devices (the first made the account's space, the second was marked as theirs) and a recovery phrase made on the first.
// What would show it wrong, each with a positive control first (a negative that fails the same way on both sides proves nothing):
//   (a) lose every device: a new device with the phrase gets the account back, and the old devices stay revoked, however they try to write themselves back;
//   (b) a wrong phrase gets nothing: the space is not even joined, nothing is written;
//   (c) the phrase, and what is made from it, is in no entry, store (read decrypted) or place (the relay's boxes, names and bytes), and the scan is shown to find a phrase put in each kind of place;
//   (d) revoking the recovery node ends it;
//   (e) someone who holds only the link to the account's space cannot recover, join, or add anything;
//   (f) the same phrase, typed however, is the node made when it was set up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { httpCarrier } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { signBytes, generateKey } from '../vendor/pharos/identity-pure.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as H from '../hyphae/index.mjs';
import * as K from '../keys/ins-pattern/keylogin.mjs';
import { newRecoveryKey, normalizeRecoveryKey } from '../keys/ins-figure/recovery.mjs';
import { createAccount, stateOf, offerJoin, sponsorJoins, tendAccount, records, signerOf, own, addRecords, devices } from '../keys/ins-pattern/account-store.mjs';
import { makeRecovery, endRecovery, recoverAccount, recoveryState, AccountRecoveryError, ENTRY_ROLE } from '../keys/ins-pattern/account-recovery.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) try { s.close(); } catch (e) { /* already closed */ } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}, stores = mk()) => { const s = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const enc = (s) => new TextEncoder().encode(s);
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const rejects = async (p, code) => assert.rejects(p, (e) => e instanceof AccountRecoveryError && e.code === code, `expected ${code}`);

/** the person: a first device that made the account's space, `n` more that joined it and (once marked) were added; a relay that holds the space and the recovery box */
async function world({ n = 0 } = {}) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const stores = Array.from({ length: n + 1 }, mk), D1 = await open({ passphrase: 'pw', iterations: 1000 }, stores[0]), link = await D1.share({ routes: [`relay:${rl.url}`] }); await D1.settle();
  const others = []; for (let i = 0; i < n; i++) others.push(await open({ join: link, passphrase: `pw${i + 2}`, iterations: 1000 }, stores[i + 1]));
  const all = [D1, ...others], sync = async (list = all) => { for (let r = 0; r < 3; r++) for (const s of list) await s.syncOnce(); };
  await sync(); createAccount(D1); await sync();
  for (const D of others) { offerJoin(D); await sync(); assert.equal(await D1.verifyMember(D.devicePub, await D.myCode()), true); D1.markMine(D.devicePub); sponsorJoins(D1); await sync(); }
  const probed = [], carrierFor = (seed) => { probed.push(seed); return httpCarrier(rl.url, { spaceKey: seed }); };
  let joined = 0; const newStores = mk();
  const join = async (l) => { joined++; return open({ join: l, passphrase: 'newpw', iterations: 1000 }, newStores); };
  return { rl, D1, others, all, sync, stores, link, carrierFor, probed, join, get joined() { return joined; }, newStores };
}
const addrOf = async (phrase) => (await K.accountOf(await K.secretFromKey(normalizeRecoveryKey(phrase)))).seedHex;
const lose = async (w) => { for (const D of w.all) { await D.settle(); D.close(); } };

// ---- the scan: every place something was written, read as it is read ----
/** every text a device's space holds, as it would be read: its entries (any kind), and its own storage opened with its passphrase (every stream and every secret) */
async function placesOf(space, store, passphrase, label) {
  const out = [[`${label} entries`, JSON.stringify(space.raw())], [`${label} summary`, JSON.stringify(space.networkSummary())]];
  for (const suffix of ['', '-blobs']) {
    const backend = suffix ? store.blobBackend : store.backend, s = await B.openBrowserStore({ name: `Foldbase${suffix}`, backend, passphrase, iterations: 1000 });
    for (const n of s.list()) out.push([`${label} store ${n}`, Buffer.from(s.read(n, 0)).toString('latin1')]);
    for (const k of Object.keys(backend.metaSync()).filter((x) => x.startsWith('secret:'))) out.push([`${label} secret ${k}`, Buffer.from(await s.getSecret(k.slice(7)) || []).toString('latin1')]);
    s.close();
  }
  return out;
}
/** every name and every byte a relay holds, in every box */
const relayPlaces = (rl) => [...rl.boxes].flatMap(([box, m]) => [...m].flatMap(([name, bytes]) => [[`relay ${box.slice(0, 6)} name`, name], [`relay ${box.slice(0, 6)} ${name}`, Buffer.from(bytes).toString('latin1')]]));
/** what a phrase makes, in every form it could be written: the phrase as typed, without its prefix, dashes or capitals, the node's private key and its seed, and the secret and lock the box is made from */
async function needlesOf(phrase) {
  const p = normalizeRecoveryKey(phrase), node = H.nodeFromPhrase(p), secret = await K.secretFromKey(p), { lock } = await K.accountOf(secret);
  return [p, p.slice(5), p.replaceAll('-', ''), p.slice(5).replaceAll('-', ''), p.toLowerCase(), p.slice(5).replaceAll('-', '').toLowerCase(), node.priv, node.priv.slice(0, 64), hex(secret), lock, lock.slice(4)];
}
const found = (places, needles) => places.flatMap(([where, text]) => needles.filter((n) => text.includes(n)).map((n) => `${where}: ${n.slice(0, 10)}…`));

/** the first device's hand-made records, the way someone holding every record and no active key could write them */
function byHand(log, signer, op, extra) {
  const st = H.fold(log), r = { v: 1, op, acct: st.acct, prev: st.heads, label: null, proof: null, keptThrough: null, ...extra, by: signer.pub };
  const bytes = enc(`hyphae-account/1\n${r.op}\n${r.acct}\n${[...r.prev].sort().join(',')}\n${r.node}\n${r.by}\n${r.label ?? ''}\n${r.proof ?? ''}\n${r.keptThrough ?? ''}`);
  r.sig = typeof signer.sign === 'function' ? signer.sign(bytes) : signBytes(signer.priv, bytes);
  const { id, ...rest } = r; r.id = hex(core.sha256(enc(core.canonical(rest))));
  return r;
}

// ---- the journey: two devices, a phrase, every device lost, a new device. Shared by (a), (c) and (f) ----
let journeyOnce = null;
const journey = () => journeyOnce ||= (async () => {
  const w = await world({ n: 1 }), [D2] = w.others;
  const { phrase, node } = await makeRecovery(w.D1, w.carrierFor);
  await w.sync();
  // a space the person kept under the same phrase (another pocket), so recovery can say what else it found
  const { seedHex, lock } = await K.accountOf(await K.secretFromKey(phrase));
  await K.saveSpace(w.carrierFor(seedHex), { link: 'eodb-join:1:POCKETLINK', label: 'Grants', role: 'Member' }, lock);
  const stateBefore = H.fold(own(w.D1));
  const planned = { D1: w.D1.devicePub, D2: D2.devicePub, nodes: [...H.activeNodes(stateBefore)] };
  await lose(w);                                              // every device is gone
  const loose = phrase.toLowerCase().replaceAll('-', ' ');    // and the phrase is typed the way a person types it
  w.joined0 = w.joined; w.probed.length = 0;
  const result = await recoverAccount({ phrase: loose, carrierFor: w.carrierFor, join: w.join });
  return { w, phrase, node, loose, result, planned, probedAfter: [...w.probed] };
})();

test('0. nothing changes until a person makes a phrase (opt-in), and the phrase goes by the written form the app already uses', async () => {
  const w = await world({ n: 0 });
  assert.equal(recoveryState(w.D1).have, false); assert.deepEqual(recoveryState(w.D1).nodes, []);
  assert.equal(w.rl.boxes.size, 1, 'the relay holds the account\'s space and nothing else');
  assert.equal(H.recoveryNodes(stateOf(w.D1)).length, 0);
  assert.deepEqual(w.probed, [], 'no box was looked at or written');
  // the phrase the app writes out is the form hyphae takes, however it is typed back
  for (let i = 0; i < 40; i++) { const k = newRecoveryKey(); assert.equal(H.isPhrase(k), true); assert.equal(H.isPhrase(normalizeRecoveryKey(k.toLowerCase().replaceAll('-', ' '))), true); }
  await assert.rejects(makeRecovery(w.D1, w.carrierFor, { phrase: 'a phrase of my own choosing' }), (e) => e.code === 'BAD_PHRASE');
  assert.equal(w.rl.boxes.size, 1, 'a refused phrase wrote nothing');
});

test('1. making a phrase: it is made on the device that made the account\'s space, once; the box holds one locked object; the account names the node', async () => {
  const w = await world({ n: 1 }), [D2] = w.others;
  assert.equal((await makeRecovery(w.D1, w.carrierFor)).phrase.startsWith('FBRK-'), true, 'control: the first is made');
  await rejects(makeRecovery(w.D1, w.carrierFor), 'HAS_RECOVERY');
  assert.equal(recoveryState(w.D1).have, true);
  await w.sync(); assert.equal(recoveryState(D2).have, true, 'the other device reads it from the account');
  await rejects(makeRecovery(D2, w.carrierFor), 'NOT_FOUNDER');
  const w2 = await world({ n: 1 });
  await rejects(makeRecovery(w2.others[0], w2.carrierFor), 'NOT_FOUNDER');
  assert.equal(w2.probed.length, 0, 'a device that cannot make one wrote nothing');
  assert.equal((await makeRecovery(w2.D1, w2.carrierFor)).phrase.startsWith('FBRK-'), true, 'control: the device that made the space can');
  assert.equal(w2.probed.length, 1);
  const box = [...w2.rl.boxes.values()].find((m) => [...m.keys()].some((n) => n.startsWith('recovery-')));
  assert.equal(box.size, 1, 'one locked object');
  const recs = records(w2.D1).filter((r) => r.label === H.RECOVERY_LABEL); assert.equal(recs.length, 1);
});

test('2. (a) LOSE EVERY DEVICE: a new device with the phrase gets the account, the old devices are locked out, and the other spaces kept under the phrase are named', async () => {
  const { w, result, planned, node, probedAfter } = await journey();
  assert.equal(w.joined - w.joined0, 1, 'the new device joined the account\'s space once, from the link in the box');
  assert.equal(probedAfter.length, 1, 'and looked in one box');
  const N = result.space, st = stateOf(N);
  assert.equal(result.device, N.devicePub);
  assert.deepEqual(new Set(H.activeNodes(st)), new Set([N.devicePub, node]), 'the new device and the recovery node are what is left');
  assert.equal(st.nodes.get(planned.D1).status, 'revoked'); assert.equal(st.nodes.get(planned.D2).status, 'revoked');
  assert.deepEqual(new Set(result.retired), new Set([planned.D1, planned.D2]));
  assert.deepEqual(result.others, [{ link: 'eodb-join:1:POCKETLINK', label: 'Grants', role: 'Member' }], 'the other space kept under the phrase is named, and the account\'s own entry is not one of them');
  const list = devices(N);
  assert.deepEqual([list.filter((d) => d.status === 'active').length, list.filter((d) => d.status === 'revoked').length, list.filter((d) => d.self).length], [2, 2, 1], 'the list says who is in and who is out; this device is one of the two in');
  assert.deepEqual(list.filter((d) => d.recovery).map((d) => d.pub), [node], 'and which one is the recovery node, so a screen need not call it a device');
  assert.equal(H.nodeStatus(st, planned.D1), 'revoked');
  // the old devices come back, from their own storage, and try to write themselves back in from what they still believed
  const D1 = await open({ tab: 'again', passphrase: 'pw', iterations: 1000 }, w.stores[0]);
  const believed = H.fold(own(D1));
  assert.equal(believed.nodes.get(planned.D1).status, 'active', 'control: until it hears, the old first device still believes it is in');
  const X = generateKey();
  const stale = H.add(own(D1), signerOf(D1), { node: X.pub, proof: H.consent(believed.acct, D1.devicePub, X) });
  addRecords(D1, [stale]);
  assert.equal(H.activeNodes(H.fold(own(D1))).includes(X.pub), true, 'control: in its own eyes, the new key is in');
  for (let r = 0; r < 3; r++) { await D1.syncOnce(); await N.syncOnce(); }
  const after = stateOf(N);
  assert.equal(after.nodes.has(X.pub), false, 'the new device does not count what the old one added after it was put out');
  assert.match(after.rejected.get(stale.id), /revoked and the revoker had not seen it/);
  assert.deepEqual(new Set(H.activeNodes(after)), new Set([N.devicePub, node]));
  const heard = stateOf(D1); assert.equal(heard.nodes.get(planned.D1).status, 'revoked', 'and once it hears, it knows');
  assert.equal(H.activeNodes(heard).includes(X.pub), false);
  assert.deepEqual(await tendAccount(D1, []), { offered: [], sponsored: [], bound: [], pockets: [] }, 'a device that is out does nothing for the account');
  assert.throws(() => H.add(own(D1), signerOf(D1), { node: X.pub, proof: H.consent(heard.acct, D1.devicePub, X) }), (e) => e.code === 'NOT_ACTIVE', 'a device that is out cannot add anyone');
});

test('3. (b) a wrong phrase gets nothing: the space is not joined and nothing is written, and the right phrase on the same kind of world does work', async () => {
  const good = await world({ n: 0 }), bad = await world({ n: 0 });
  const g = await makeRecovery(good.D1, good.carrierFor), b = await makeRecovery(bad.D1, bad.carrierFor);
  await lose(good); good.probed.length = 0;
  const ok = await recoverAccount({ phrase: g.phrase, carrierFor: good.carrierFor, join: good.join });
  assert.equal(good.joined, 1, 'control: the right phrase joins, once'); assert.ok(ok.retired.length === 1);
  assert.deepEqual(good.probed, [await addrOf(g.phrase)], 'and looks in the box that phrase makes');
  const wrong = [newRecoveryKey(), b.phrase.slice(0, -1) + (b.phrase.endsWith('A') ? 'B' : 'A')];
  const before = JSON.stringify([...bad.rl.boxes].map(([k, m]) => [k, [...m.keys()]])), recs = records(bad.D1).length; bad.probed.length = 0;
  for (const phrase of wrong) await rejects(recoverAccount({ phrase, carrierFor: bad.carrierFor, join: bad.join }), 'NOT_FOUND');
  await rejects(recoverAccount({ phrase: 'not a phrase', carrierFor: bad.carrierFor, join: bad.join }), 'BAD_PHRASE');
  assert.equal(bad.joined, 0, 'the account\'s space was never joined');
  assert.ok(!bad.probed.includes(await addrOf(b.phrase)), 'and the real box was never opened by a wrong phrase');
  assert.equal(JSON.stringify([...bad.rl.boxes].map(([k, m]) => [k, [...m.keys()]])), before, 'nothing was written anywhere');
  assert.equal(records(bad.D1).length, recs);
  // the box's own phrase with another account's world is not an account: a right phrase against the wrong relay finds nothing
  const elsewhere = await world({ n: 0 });
  await rejects(recoverAccount({ phrase: b.phrase, carrierFor: elsewhere.carrierFor, join: elsewhere.join }), 'NOT_FOUND');
  assert.equal(elsewhere.joined, 0);
});

test('4. (c) the phrase and what it makes are in no entry, store or place, on any device or on the relay: after making one, after recovering, and after ending', async () => {
  const { w, phrase, result } = await journey(), N = result.space;
  const needles = await needlesOf(phrase);
  // the scan is shown to find what it looks for, in each kind of place, before it is trusted to find nothing
  const scratchStores = mk();
  const leaky = await openSpace({ name: 'Foldbase', ...scratchStores, cells, autosync: false, syncMs: 3_600_000, passphrase: 'sc', iterations: 1000 }); spaces.push(leaky);
  leaky.append('acct-rec+', { note: phrase }); leaky.append('ws+', { id: 'a', name: phrase.toLowerCase() }); await leaky.settle();
  const kept = await B.openBrowserStore({ name: 'Foldbase', backend: scratchStores.backend, passphrase: 'sc', iterations: 1000 }); await kept.putSecret('leak', enc(phrase.slice(5).replaceAll('-', ''))); kept.close();
  const inDevice = found(await placesOf(leaky, scratchStores, 'sc', 'leaky'), needles);
  assert.ok(['entries:', 'store ', 'secret '].every((where) => inDevice.some((x) => x.includes(where))), `control: a phrase put in an entry, in the storage, and in a secret is found each time: ${inDevice.join(' | ')}`);
  const rlLeaky = { boxes: new Map([['b'.repeat(64), new Map([[`note-${phrase}`, Buffer.from('x')], ['other', Buffer.from(`...${phrase.slice(5).replaceAll('-', '')}...`)]])]]) };
  const onRelay = found(relayPlaces(rlLeaky), needles);
  assert.ok(onRelay.some((x) => x.includes(' name:')) && onRelay.some((x) => x.includes(' other:')), 'control: a phrase in an object name and in an object\'s bytes is found on a relay');
  assert.ok(found([['entries', JSON.stringify(records(w.D1))]], [H.nodeFromPhrase(phrase).pub]).length === 1, 'control: the node\'s public key, which belongs in the records, is found by the same reading');
  // now every place the real journey wrote
  await N.settle();
  const places = [...await placesOf(N, w.newStores, 'newpw', 'new device'), ...await placesOf(await open({ tab: 'x1', passphrase: 'pw', iterations: 1000 }, w.stores[0]), w.stores[0], 'pw', 'first device'), ...relayPlaces(w.rl)];
  assert.ok(places.length > 20, `there is a lot to read: ${places.length}`);
  assert.deepEqual(found(places, needles), [], 'the phrase, and what it makes, is nowhere');
  // the box holds a locked object that opens only with the phrase, and what it opens to holds a link and no phrase
  const { seedHex, lock } = await K.accountOf(await K.secretFromKey(phrase)), opened = await K.openSpaces(httpCarrier(w.rl.url, { spaceKey: seedHex }), lock);
  assert.equal(opened.entries.length, 2); assert.deepEqual(found(opened.entries.map((e) => ['entry', JSON.stringify(e)]), needles), []);
  assert.ok(opened.entries.some((e) => e.role === ENTRY_ROLE && e.link.startsWith('eodb-join:')), 'control: the account\'s link is in the locked object, which is what the lock is for');
  assert.ok(!relayPlaces(w.rl).some(([, t]) => t.includes('eodb-join:')), 'and the link is not readable anywhere on the relay');
  // ending it writes no phrase either
  const ended = endRecovery(N); await N.syncOnce(); assert.equal(ended, 1);
  assert.deepEqual(found([['entries', JSON.stringify(N.raw())], ...relayPlaces(w.rl)], needles), []);
});

test('5. (d) revoking the recovery node ends it: the phrase finds the link and opens nothing, and writes nothing', async () => {
  const ctl = await world({ n: 0 }), end = await world({ n: 0 });
  const a = await makeRecovery(ctl.D1, ctl.carrierFor), b = await makeRecovery(end.D1, end.carrierFor);
  await ctl.D1.settle(); ctl.D1.close();
  assert.equal((await recoverAccount({ phrase: a.phrase, carrierFor: ctl.carrierFor, join: ctl.join })).retired.length, 1, 'control: before it is ended, the phrase works');
  assert.equal(endRecovery(end.D1), 1); assert.equal(recoveryState(end.D1).have, false); assert.equal(recoveryState(end.D1).nodes[0].status, 'revoked');
  assert.equal(endRecovery(end.D1), 0, 'ending it twice does nothing more'); await end.sync();
  const boxes = JSON.stringify([...end.rl.boxes].map(([k, m]) => [k, [...m.keys()]]));
  await rejects(makeRecovery(end.D1, end.carrierFor, { phrase: b.phrase }), 'PHRASE_USED');
  assert.equal(JSON.stringify([...end.rl.boxes].map(([k, m]) => [k, [...m.keys()]])), boxes, 'an ended phrase is refused before anything is written');
  const recs = records(end.D1).length, acct = stateOf(end.D1).acct; await end.D1.settle(); end.D1.close();
  const err = await recoverAccount({ phrase: b.phrase, carrierFor: end.carrierFor, join: end.join }).catch((e) => e);
  assert.ok(err instanceof AccountRecoveryError && err.code === 'ENDED' && /ended/.test(err.message), 'the phrase was ended and says so');
  const N = err.space; assert.ok(N, 'the error hands back the space it joined, so the page can close it');
  const st = stateOf(N);
  assert.equal(H.activeNodes(st).includes(N.devicePub), false, 'the new device is not in the account');
  assert.deepEqual(H.activeNodes(st), [end.D1.devicePub], 'the account is as the person left it');
  assert.equal(records(N).length, recs, 'and the new device wrote no record');
  // a record signed with the phrase\'s node before it was ended, carried in late, counts for nothing
  const R0 = H.nodeFromPhrase(b.phrase), Z = generateKey(), sneak = byHand(own(N), R0, 'add', { node: Z.pub, proof: H.consent(acct, R0.pub, Z) });
  assert.equal(H.problem(sneak), null); assert.equal(H.fold([...own(N), sneak]).nodes.has(Z.pub), false);
});

test('6. (e) someone who holds only the link to the account\'s space cannot recover, join, or add anything', async () => {
  const w = await world({ n: 0 }), { phrase } = await makeRecovery(w.D1, w.carrierFor); await w.sync();
  const E = await open({ join: w.link, passphrase: 'e', iterations: 1000 }); await w.sync([w.D1, E]);
  assert.ok(stateOf(E), 'control: the link is enough to read the account');
  assert.equal(H.activeNodes(stateOf(E)).includes(E.devicePub), false);
  offerJoin(E); await w.sync([w.D1, E]); await tendAccount(w.D1, []); await w.sync([w.D1, E]);
  assert.equal(H.activeNodes(stateOf(w.D1)).includes(E.devicePub), false, 'asking to join adds nobody the person did not mark');
  // by the call
  assert.throws(() => H.add(own(E), signerOf(E), { node: E.devicePub, proof: H.consent(stateOf(E).acct, E.devicePub, signerOf(E)) }), (e) => e.code === 'NOT_ACTIVE');
  // by hand: the record is well made, and counts when an active device signs the same thing
  const X = generateKey(), acct = stateOf(w.D1).acct;
  const viaDevice = byHand(own(w.D1), signerOf(w.D1), 'add', { node: X.pub, proof: H.consent(acct, w.D1.devicePub, X) });
  assert.equal(H.problem(viaDevice), null); assert.equal(H.activeNodes(H.fold([...own(w.D1), viaDevice])).includes(X.pub), true, 'control: signed by an active device it counts');
  const forged = byHand(own(E), signerOf(E), 'add', { node: E.devicePub, proof: H.consent(acct, E.devicePub, signerOf(E)) });
  assert.equal(H.problem(forged), null);
  addRecords(E, [forged]); await w.sync([w.D1, E]);
  assert.equal(H.activeNodes(stateOf(w.D1)).includes(E.devicePub), false); assert.match(stateOf(w.D1).rejected.get(forged.id), /never added/);
  // by recovering: E has no phrase, and a guess opens nothing; with the phrase, from the same place, it would
  for (const guess of [newRecoveryKey(), newRecoveryKey()]) await rejects(recoverAccount({ phrase: guess, carrierFor: w.carrierFor, join: async () => { throw new Error('joined'); } }), 'NOT_FOUND');
  const withPhrase = await recoverAccount({ phrase, carrierFor: w.carrierFor, join: (l) => open({ join: l, passphrase: 'z', iterations: 1000 }) });
  assert.equal(withPhrase.retired.includes(w.D1.devicePub), true, 'control: the phrase from the same box does recover');
});

test('7. (f) the node the phrase made when it was set up is the node a new device makes, however the phrase is typed; and it is the node the account names', async () => {
  const { w, phrase, node, result } = await journey();
  assert.equal(node, H.nodeFromPhrase(phrase).pub);
  const st = stateOf(result.space), n = st.nodes.get(node);
  assert.equal(n.label, H.RECOVERY_LABEL); assert.equal(n.sponsor, w.D1.devicePub);
  const addOfNew = [...st.counted.values()].find((r) => r.op === 'add' && r.node === result.device);
  assert.equal(addOfNew.by, node, 'the new device was let in by the recovery node, signed with the key the phrase makes');
  for (const typed of [phrase, phrase.toLowerCase(), phrase.replaceAll('-', ''), ` ${phrase.replaceAll('-', ' ')}\n`]) assert.equal(H.nodeFromPhrase(normalizeRecoveryKey(typed)).pub, node);
  assert.notEqual(H.nodeFromPhrase(newRecoveryKey()).pub, node);
});

test('the phrase still works long after a share link would have ended', async (t) => {
  const w = await world({ n: 0 }), { phrase } = await makeRecovery(w.D1, w.carrierFor);
  const dated = await w.D1.share({ routes: [] });               // control: an ordinary share link made the same day
  await w.D1.settle(); w.D1.close();
  const real = Date.now; const RealDate = Date, ahead = 400 * 86400e3;
  globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(real() + ahead); } static now() { return real() + ahead; } };
  t.after(() => { globalThis.Date = RealDate; });
  const late = await open({ join: dated, passphrase: 'late', iterations: 1000 }).then(async (s) => { for (let i = 0; i < 3; i++) await s.syncOnce(); s.append('ws+', { id: 'late', name: 'late' }); await s.syncOnce(); return s; }, (e) => e);
  assert.ok(late instanceof Error || !late.isActive?.() || !stateOf(late), 'control: the share link has ended by then');
  const r = await recoverAccount({ phrase, carrierFor: w.carrierFor, join: w.join });
  assert.equal(r.retired.length, 1); assert.ok(H.activeNodes(stateOf(r.space)).includes(r.device), 'the new device is in the account');
});

// What is not built, as typed gaps. Each is a test that would pass when it is; run as a todo, it fails and says so.
test('typed gap: a link made before the account\'s space got a new key still opens it (a device that holds no phrase renews the locked link)', { todo: 'typed gap: the link is kept as it was; removing a device from the account\'s space ends it' }, () => { assert.fail('not built'); });
test('typed gap: a recovered device marks another device as the person\'s (only the device that made the account\'s space can, so a further device comes in by the phrase)', { todo: 'typed gap: engine markMine is the maker\'s' }, () => { assert.fail('not built'); });
test('typed gap: a recovered device asks a pocket someone else founded to drop the lost devices\' nodes (it holds no pair over them)', { todo: 'typed gap: hyphae/pair.mjs authority runs from the device that let the other in' }, () => { assert.fail('not built'); });
test('typed gap: a phrase can be made on a device that did not make the account\'s space (only the maker can make a link to it)', { todo: 'typed gap: engine share is the founder\'s' }, () => { assert.fail('not built'); });
