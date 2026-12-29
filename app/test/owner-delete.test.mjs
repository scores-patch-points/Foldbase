// The owner's marked device deletes like the maker, and nothing anybody else holds says the two are one person's; an invited person deletes only what they added, and cannot pass as the owner.
// Hide and remove touch only one's own view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRelay } from '../relay.mjs';
import { openSpace, admission } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as Acc from '../vendor/pharos/access.mjs';
import { gate } from '../vendor/pharos/gate.mjs';
import * as H from '../history.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells }); I.usePure();

async function world(relay, opened) {
  const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
  const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, retryMs: 20, ...extra }); opened.push(s); return s; };
  const A = await open(); A.append('ws+', { id: 'w1', name: 'W' });
  const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
  const G = await open({ join: link }), X = await open({ join: link });
  const all = [A, G, X];
  const sync = async () => { for (let i = 0; i < 3; i++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  await sync();
  return { A, G, X, sync, open, link, all };
}
const gone = (s, id) => H.deadSet(s.view()).has(id);
const mine = async (A, D) => { assert.equal(await A.verifyMember(D.devicePub, await D.myCode()), true); await A.markMine(D.devicePub); await A.settle(); };
const add = (s, id) => s.append('ct+', { id, name: id });
const del = (s, id) => s.append('retract', { of: id });
const byDevice = (s, D) => s.raw().filter((e) => String(e.by).startsWith(`guest.${D.devicePub.slice(0, 8)}.`)).map((e) => e.id);

test('the owner\'s marked device deletes everyone\'s; an invited person only their own; everyone sees the same', async () => {
  const relay = await startRelay({ port: 0 }), opened = [];
  try {
    const { A, G, X, sync, open, link, all } = await world(relay, opened);
    await mine(A, G);
    const a1 = add(A, 'a1').id, a2 = add(A, 'a2').id, a3 = add(A, 'a3').id, g1 = add(G, 'g1').id, x1 = add(X, 'x1').id, x2 = add(X, 'x2').id; await sync();
    assert.equal(G.ownerHere(), true); assert.equal(X.ownerHere(), false); assert.equal(A.ownerHere(), true);
    assert.equal(X.canDelete(a1), false); assert.equal(X.canDelete(g1), false); assert.equal(X.canDelete(x1), true); assert.equal(G.canDelete(a1), true); assert.equal(G.canDelete(x1), true);
    del(X, a2); del(X, g1); del(X, x1); await sync();
    for (const s of [A, G]) { assert.equal(gone(s, a2), false, 'an invited person cannot delete the owner\'s'); assert.equal(gone(s, g1), false, 'nor what the owner\'s phone added'); assert.equal(gone(s, x1), true, 'their own, they can'); }

    // the phone deletes: at once on its own screen, and everywhere once the maker has taken it up. The phone writes NOTHING in the log for it
    const wrote = byDevice(X, G);
    del(G, a1); del(G, x2); assert.equal(G.outOfView().all.has(a1), true); await sync();
    for (const s of all) { assert.equal(gone(s, a1), true, 'the phone\'s deletion reaches every device'); assert.equal(gone(s, x2), true); }
    assert.deepEqual(byDevice(X, G), wrote, 'what the invited person holds from the phone is what it held before');
    const maker = X.raw().filter((e) => e.kind === 'retract' && e.of.includes(a1)); assert.equal(maker.length, 1); assert.deepEqual(X.authors(maker[0]), [A.devicePub], 'signed by the maker, as its own deletions are');

    // restore, from the phone, of the maker's own deletion; taking an ask back
    const r = del(A, a3); await sync(); del(G, r.id); await sync(); for (const s of all) assert.equal(gone(s, a3), false);
    const u = del(G, a3); del(G, u.id); await sync(); for (const s of all) assert.equal(gone(s, a3), false, 'undone before the maker heard');
    const v = del(G, a3); await sync(); del(G, v.id); await sync(); for (const s of all) assert.equal(gone(s, a3), false, 'undone after');
    // delete forever
    X.append('tomb+', { of: a2, kind: 'contact' }); await sync(); for (const s of [A, G]) assert.equal(s.view().some((e) => e.op === 'tomb+' && e.body.of === a2), false);
    G.append('tomb+', { of: a1, kind: 'contact' }); await sync(); for (const s of all) assert.equal(s.view().some((e) => e.op === 'tomb+' && e.body.of === a1), true, 'the phone\'s deletion for good is heeded');
    // the invited person says they are the owner's: nothing comes of it
    X.append('dev=', { device: X.devicePub, deletes: true }); del(X, a2); await sync();
    assert.equal(X.ownerHere(), false); for (const s of [A, G]) assert.equal(gone(s, a2), false);

    // what the invited person holds: nothing in the clear names the two devices together, and no sealed saying opens for them
    const held = X.raw().filter((e) => !String(e.by).startsWith(`guest.${X.devicePub.slice(0, 8)}.`));
    for (const e of held) { const t = JSON.stringify(e.body); assert.equal(t.includes(G.devicePub) && !['capability', 'signature', 'box-key'].includes(e.kind), false, `the phone's key in a ${e.kind}`); assert.equal(t.includes('ask:'), false); }
    assert.equal(X.ownRead().size, 0, 'the sealed list does not open');

    // hide: every device of one's own, nobody else. remove: this one only
    const h = add(A, 'h1').id, k = add(A, 'h2').id; await sync();
    await A.hide(h); await X.hide(k); await G.removeHere(a3); await sync();
    assert.deepEqual([A, G, X].map((s) => s.outOfView().all.has(h)), [true, true, false]);
    assert.deepEqual([A, G, X].map((s) => s.outOfView().all.has(k)), [false, false, true]);
    assert.deepEqual([A, G, X].map((s) => s.outOfView().all.has(a3)), [false, true, false]);
    assert.equal(X.shown().some((e) => e.id === k), false); assert.equal(A.view().some((e) => e.id === k), true);
    await A.hide(h, false); await sync(); assert.equal(G.outOfView().all.has(h), false);

    // a mark in the clear, as a version of one day wrote it, cannot be unsaid; it gives nothing now
    A.append('dev=', { device: X.devicePub, deletes: true }); await sync(); assert.equal(X.ownerHere(), false); del(X, a2); await sync(); assert.equal(gone(A, a2), false);
    // the phone is no longer theirs: what it deleted stays deleted, also for a device that comes later; it deletes no more
    await A.markMine(G.devicePub, false); await sync(); assert.equal(G.ownerHere(), false); assert.equal(G.canDelete(a2), false); del(G, a2); await sync();
    assert.equal(gone(A, a1), true); assert.equal(gone(X, a1), true); assert.equal(gone(A, a2), false);
    const Y = await open({ join: link }); all.push(Y); await sync(); assert.equal(gone(Y, x2), true, 'kept'); assert.equal(gone(Y, a2), false);
  } finally { for (const s of opened) s.close(); await relay.close(); }
});

test('at the door: no guest, marked or not, withdraws the maker\'s entry or erases anything', () => {
  const store = core.memoryStore(), root = I.generateKey(), roots = { [root.pub]: true };
  const founder = core.open('eodb', { writer: 'founder.t1', store }); I.ensureKinds(founder); Acc.ensureKinds(founder);
  for (const [kind, cell] of [['note', 'INS·Figure'], ['tombstone', 'NUL·Figure']]) core.weave(founder, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
  const inv = Acc.createInvite(founder, root, { scope: '*', rights: ['read', 'write'], writer: 'guest.*' }), K = I.keyFromSeed(Acc.parseInvite(inv.link).seed);
  const key = I.generateKey(), id = key.pub.slice(0, 8), h = core.open('eodb', { writer: `guest.${id}.t1`, store }); Acc.grantCap(h, K, { subject: key.pub, writer: `guest.${id}.*`, scope: '*', rights: ['read', 'write'] });
  const signed = (e) => { I.signIds(h, key, [e.id]); return e; };
  const note = core.weave(founder, { cell: 'INS·Figure', kind: 'note', addr: 'note:1', body: {} }); I.signIds(founder, root, [note.id]);
  const es = [signed(core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: 'retract:1', of: [note.id], body: {} })), signed(core.weave(h, { cell: 'NUL·Figure', kind: 'tombstone', addr: 'tomb:1', body: { of: note.id } }))];
  const replica = core.open('eodb', { writer: 'replica', store: core.memoryStore(), frame: false }); core.appendTo(replica, 'all.phr', core.entries(founder).filter((e) => !es.includes(e)));
  const r = admission(gate(replica, { roots }), replica, null, roots).filter(replica, es); assert.deepEqual(es.map((e) => r.ok.has(e.id)), [false, false]);
});
