// Whose a box key is. A box-key entry is let into the log on the signature inside its body (engine admission: so a view-only device may publish one), and that
// signature covers the space, the device and the key, never the name the entry was written under. Anyone who can reach the space can therefore write one under
// any name. So nothing may be concluded from that name: not that a device belongs, and least of all that it is the maker's own, which is who is given the
// mail key and may approve helpers (pim-seal.mjs, pim-trust.mjs).
// The stranger here holds the space's link: it joined, syncs the whole log, and was never named as the maker's. Its forged entries are written with the
// log's own writer under another name and travel by the ordinary sync to the maker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity.mjs';
import * as Seal from '../keys/ins-figure/pim-seal.mjs';
import { ownedPubs, approvals, trustOf } from '../pim-trust.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) { try { s.close(); } catch { /* closed */ } } for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); spaces.push(s); return s; };
const SUBJECT = 'the severance figure';

/** the maker A, a phone N the maker named as its own, and a stranger S holding the link */
async function world() {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const A = await open(), link = await A.share({ routes: [`relay:${rl.url}`] }); await A.settle();
  const N = await open({ join: link }), at = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, S = await open({ ...at, join: link });
  const sync = async (...ss) => { for (let r = 0; r < 3; r++) for (const s of ss) await s.syncOnce(); };
  await sync(A, N, S);
  assert.equal(await A.verifyMember(N.devicePub, await N.myCode()), true); A.markMine(N.devicePub, true); await A.settle(); await sync(A, N, S);
  return { A, N, S, at, sync, link };
}
/**
 * write box-key entries into the stranger's own copy of the log under `writer`, as a changed program would, then let the stranger's app carry them: it opens
 * the space again from that copy and syncs. The app passes on only what is under its own name and what another device handed it, so the changed program marks
 * these as handed to it. -> the stranger, reopened
 */
async function forge({ S, at }, writer, bodies) {
  await S.settle(); S.close();
  const store = await B.openBrowserStore({ name: 'eodb', backend: at.backend });
  const h = core.open('eodb', { writer, store, frame: false });
  const ids = bodies.map((body) => core.weave(h, { cell: 'DEF·Figure', kind: 'box-key', addr: `box-key:${body.device.slice(0, 8)}`, body }).id);
  await store.putSecret('carried', new TextEncoder().encode(JSON.stringify(ids)));
  await store.flush(); store.close();
  return open({ ...at });
}
const boxEntryOf = (space, pub) => space.raw().find((e) => e.kind === 'box-key' && e.body.device === pub).body;
const member = (space, pub) => space.members().find((m) => m.pub === pub);
/** a box key for `pub` written as if by a device that is no guest is in `space`'s log: without this, a test that finds nothing wrong proves nothing */
const arrived = (space, pub) => space.raw().some((e) => e.kind === 'box-key' && e.body.device === pub && !String(e.by).startsWith('guest.'));
/** the person's mail comes into use (which makes the key), and only then is the thing that must stay theirs written: sealed under that key */
const mail = async (A) => {
  const keep = async () => { await A.settle(); await Seal.maintain(A); await A.settle(); };   // a wrap counts once it is signed
  await Seal.put(A, 'ct+', { id: 'c0', name: 'hello' }); await keep();
  await Seal.put(A, 'ct+', { id: 'c1', name: SUBJECT }); await keep();
  assert.ok(A.view().findLast((e) => e.op === 'ct+').body.z, 'control: it is written sealed');
};
const readsIt = async (space) => { await Seal.prime(space); return Seal.openView(space).some((e) => e.op === 'ct+' && e.body.name === SUBJECT); };
/** A's mail-key wraps, by the device each is for */
const wrappedFor = (A) => A.view().filter((e) => e.op === 'pim-key+').map((e) => e.body.to);

test('control: the maker and the phone it named are its own; the stranger is not, and is given no key', async () => {
  const w = await world();
  assert.deepEqual([...ownedPubs(w.N.members())].sort(), [w.A.devicePub, w.N.devicePub].sort(), 'a joined device sees the maker as the maker too');
  assert.deepEqual([...ownedPubs(w.A.members())].sort(), [w.A.devicePub, w.N.devicePub].sort());
  await mail(w.A); await w.sync(w.A, w.N, w.S);
  assert.ok(wrappedFor(w.A).includes(w.N.devicePub));
  assert.ok(!wrappedFor(w.A).includes(w.S.devicePub));
  assert.equal(await readsIt(w.N), true);
  assert.equal(await readsIt(w.S), false);
});

test('a stranger that writes its own box key under an unguested name is not taken for the maker\'s own device', async () => {
  const w = await world(), pub = w.S.devicePub;
  const S = await forge(w, `${pub.slice(0, 8)}.beef`, [boxEntryOf(w.S, pub)]);
  await w.sync(S, w.A, w.N);
  assert.ok(arrived(w.A, pub), 'control: the forged entry reached the maker');
  await mail(w.A); await w.sync(w.A, S, w.N);
  assert.deepEqual({ countedAsMine: ownedPubs(w.A.members()).has(pub), mailKeySealedToIt: wrappedFor(w.A).includes(pub), itReadsTheMail: await readsIt(S) },
    { countedAsMine: false, mailKeySealedToIt: false, itReadsTheMail: false });
  assert.equal(await readsIt(w.N), true, 'and the phone the maker named still reads it');
  // nor can it approve itself as a helper, which is how an account's password would be passed to it (pim.mjs)
  S.append('pim-ok=', { dev: pub, box: S.boxPublic, on: true }); await w.sync(S, w.A);
  assert.ok(w.A.view().some((e) => e.op === 'pim-ok=' && e.body.dev === pub), 'control: its approval reached the maker');
  assert.equal(approvals(w.A.view(), trustOf(w.A)).has(pub), false);
});

test('nor does writing another device\'s box key under such a name make that device the maker\'s own', async () => {
  const w = await world(), other = await open({ join: w.link }); await w.sync(other, w.A, w.S);
  const S = await forge(w, `${other.devicePub.slice(0, 8)}.beef`, [boxEntryOf(w.S, other.devicePub)]);
  await w.sync(S, w.A);
  assert.ok(arrived(w.A, other.devicePub), 'control: the forged entry reached the maker');
  assert.equal(member(w.A, other.devicePub).mine, false);
});

test('a key that was never granted anything belongs to nothing, whatever name its box key is written under', async () => {
  const w = await world(), outsider = I.generateKey();
  const box = member(w.A, w.S.devicePub).box, body = { device: outsider.pub, box };
  body.sig = I.signBytes(outsider.priv, new TextEncoder().encode(`eodb-box/1|eodb|${outsider.pub}|${box}`));
  const S = await forge(w, `${outsider.pub.slice(0, 8)}.beef`, [body]);
  await w.sync(S, w.A);
  assert.ok(arrived(S, outsider.pub) && S.report().share.pending === 0 && !arrived(w.A, outsider.pub), 'the forged entry was sent and the maker did not take it in');
  core.appendTo(w.A._handle, 'old.phr', S.raw().filter((e) => e.kind === 'box-key' && e.body.device === outsider.pub));   // as a log from before it was refused holds it
  assert.ok(arrived(w.A, outsider.pub), 'control: the maker holds it now');
  assert.equal(member(w.A, outsider.pub), undefined);
});
