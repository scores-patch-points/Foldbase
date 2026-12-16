// After two pockets splice (splice-keys.mjs): each pocket's devices read what the other's write, and removing a device shuts it out of both. Real engines in two pockets, each over its own real relay;
// the agreement, the handouts, the view-only copies and the key changes are all the real ones.
// What would show it wrong: a device that does not see the other pocket's writing; a removed device reading anything written afterwards in EITHER pocket; a device that stays losing either; a key handed out
// by anyone but the founder, to anyone the other pocket's own log does not show, or into a pocket that says it is for its own devices only; a handout opening on a device it was not made for.
// Every negative assertion has a positive control asserted first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { partyText, offer, answer, accept, joinedView, HANDOUT_OP } from '../splice-pockets.mjs';
import { partners, offerKey, takeKey, readsFor, reconcile, sharedView } from '../splice-keys.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
const closeAll = async () => { for (const s of spaces.splice(0)) s.close(); for (const r of relays.splice(0)) await r.close(); };
test.after(closeAll);
test.afterEach(closeAll);
const mk = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, ...extra }); spaces.push(s); return s; };
const write = (s, n) => s.append('ws+', { id: n.split(' ').join('-'), name: n });
const names = (entries) => entries.filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();

/** a device and what it can read of the pockets its own is joined to: what a page would hold */
const device = (space) => ({ space, reads: new Map(), open: (o) => mk({ name: o.name, join: o.link }) });
const look = async (d) => { d.reads = await readsFor(d.space, d.open, d.reads); return d; };
const sees = (d) => names(sharedView(d.space, d.reads));
const syncOf = async (devices) => {
  for (const d of devices) for (const s of [d.space, ...d.reads.values()]) { await s.settle(); await s.syncOnce(); }
};

/** a pocket with its founder and `n` more devices, over a relay of its own, for other people too */
async function pocket(name, n = 1, { others = true } = {}) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const founder = await mk({ name }), link = await founder.share({ routes: [`relay:${rl.url}`] }); await founder.settle();
  const members = []; for (let i = 0; i < n; i++) members.push(await mk({ join: link }));
  if (others) await founder.setAudience('others');
  const p = { founder: device(founder), members: members.map(device), link, relay: rl };
  p.all = () => [p.founder, ...p.members];
  for (let r = 0; r < 3; r++) await syncOf(p.all());
  return p;
}
function agree(a, b) {
  accept(b.founder.space, answer(a.founder.space, offer(b.founder.space, partyText(a.founder.space))));
}
/** everyone syncs, each founder does its round, each device looks for what it has been given: until it has settled */
async function settle(a, b, rounds = 4) {
  for (let r = 0; r < rounds; r++) {
    await syncOf([...a.all(), ...b.all()]);
    for (const p of [a, b]) { await look(p.founder); await syncOf([p.founder]); await reconcile(p.founder.space, p.founder.reads); }
    await syncOf([...a.all(), ...b.all()]);
    for (const p of [a, b]) for (const m of p.members) await look(m);
  }
  await syncOf([...a.all(), ...b.all()]);
}
/** two pockets that have agreed, with the first keys passed by hand between the founders */
async function joinedPair(na = 1, nb = 1) {
  const a = await pocket('Work', na), b = await pocket('Home', nb);
  agree(a, b);
  takeKey(b.founder.space, await offerKey(a.founder.space));
  takeKey(a.founder.space, await offerKey(b.founder.space));
  await settle(a, b);
  return { a, b };
}

test('1. two pockets, two devices each: after the splice every one of the four shows the same one view', async () => {
  const a = await pocket('Work', 1), b = await pocket('Home', 1);
  const [fa, a1, fb, b1] = [a.founder, a.members[0], b.founder, b.members[0]];
  write(a1.space, 'from a1'); write(b1.space, 'from b1');
  for (let r = 0; r < 3; r++) await syncOf([...a.all(), ...b.all()]);
  agree(a, b);
  for (let r = 0; r < 2; r++) await syncOf([...a.all(), ...b.all()]);
  assert.deepEqual(sees(a1), ['from a1'], 'control: an agreement alone moves no key, a device still reads only its own pocket');
  assert.deepEqual(sees(b1), ['from b1']);
  takeKey(fb.space, await offerKey(fa.space));
  takeKey(fa.space, await offerKey(fb.space));
  await settle(a, b);
  for (const d of [fa, a1, fb, b1]) assert.deepEqual(sees(d), ['from a1', 'from b1']);
  // and what is written from now on
  write(a1.space, 'a1 later'); write(b1.space, 'b1 later');
  for (let r = 0; r < 3; r++) await syncOf([...a.all(), ...b.all()]);
  const all = ['a1 later', 'b1 later', 'from a1', 'from b1'];
  for (const d of [fa, a1, fb, b1]) assert.deepEqual(sees(d), all);
  const view = sharedView(b1.space, b1.reads).filter((e) => e.op === 'ws+');
  assert.equal(view.find((e) => e.body.name === 'a1 later').home, fa.space.rootPub, 'each entry says which pocket it was written in');
  assert.equal(view.find((e) => e.body.name === 'b1 later').home, fb.space.rootPub);
  assert.ok(view.every((e) => e.ok), 'and every one verifies against its own pocket');
});

test('2. reading is all it gives: a device of one pocket cannot write into the other, and is not counted as one of its devices', async () => {
  const { a, b } = await joinedPair(1, 1);
  const b1 = b.members[0], inA = b1.reads.get(a.founder.space.rootPub);
  assert.ok(inA, 'control: b1 reads Work');
  assert.ok(inA.mirror, 'it is there as a view-only device');
  assert.throws(() => write(inA, 'b1 writes into Work'), { code: 'READ_ONLY' });
  const pockets = joinedView([a.founder.space, b.founder.space]).pockets[0];
  assert.equal(pockets.members.length, 4, 'the joined pocket has its four devices, and the view-only comings and goings are nobody extra');
  assert.ok(a.founder.space.devices().filter((d) => d.mirror).length >= 2, 'control: the readers really are in Work\'s log');
});

test('3. a founder removes a device: it is shut out of both pockets, and everyone who stays reads both', async () => {
  const { a, b } = await joinedPair(1, 2);
  const a1 = a.members[0], [b1, b2] = b.members, fa = a.founder, fb = b.founder;
  write(a1.space, 'before in Work'); write(b2.space, 'before in Home');
  await settle(a, b, 2);
  assert.deepEqual(sees(b1), ['before in Home', 'before in Work'], 'control: b1 reads both pockets');
  const wayIntoWork = b1.reads.get(fa.space.rootPub);
  assert.ok(!wayIntoWork.report().share.removed, 'control: and its way into Work is open');
  const key = fa.space.keyRing().current;

  const r = await fb.space.removeDevices([b1.space.devicePub]);
  assert.equal(r.removed, 1);
  b.members = [b2];
  await syncOf([fb, ...b.members, fa]);
  await look(fa); await syncOf([fa]);
  const round = await reconcile(fa.space, fa.reads);
  assert.deepEqual(round.shut, [b1.space.devicePub], 'Work\'s founder takes exactly that device out');
  assert.notEqual(fa.space.keyRing().current, key, 'by changing Work\'s key');
  await settle(a, b, 3);

  write(a1.space, 'after in Work'); write(b2.space, 'after in Home');
  await settle(a, b, 3);
  const both = ['after in Home', 'after in Work', 'before in Home', 'before in Work'];
  for (const d of [fa, a1, fb, b2]) assert.deepEqual(sees(d), both, 'those who stay read what both pockets write');
  // the removed device, with everything it has: its own pocket and its old way into the other
  for (let i = 0; i < 3; i++) for (const s of [b1.space, wayIntoWork]) await s.syncOnce();
  assert.ok(b1.space.report().share.removed, 'it is out of Home');
  assert.ok(wayIntoWork.report().share.removed, 'and it is out of Work');
  assert.ok(!names(b1.space.view()).includes('after in Home'), 'it has nothing written in Home afterwards');
  assert.ok(!names(wayIntoWork.view()).includes('after in Work'), 'nor in Work');
  const b1again = await look(b1);
  assert.ok(![...b1again.reads.values()].some((x) => !x.report().share.removed), 'and nothing it was ever given opens a way back in');
});

test('4. the same the other way: the other founder removes one of theirs', async () => {
  const { a, b } = await joinedPair(2, 1);
  const [a1, a2] = a.members, b1 = b.members[0], fa = a.founder, fb = b.founder;
  write(b1.space, 'before'); await settle(a, b, 2);
  const wayIntoHome = a1.reads.get(fb.space.rootPub);
  assert.deepEqual(sees(a1), ['before'], 'control');
  await fa.space.removeDevices([a1.space.devicePub]);
  a.members = [a2];
  await settle(a, b, 3);
  write(b1.space, 'after'); await settle(a, b, 3);
  assert.deepEqual(sees(a2), ['after', 'before'], 'the device that stays reads on');
  for (let i = 0; i < 3; i++) await wayIntoHome.syncOnce();
  assert.ok(wayIntoHome.report().share.removed && !names(wayIntoHome.view()).includes('after'), 'the removed one does not');
});

test('5. a device that joins one pocket after the splice reads the other too', async () => {
  const { a, b } = await joinedPair(1, 0);
  write(a.members[0].space, 'written before it joined'); await settle(a, b, 2);
  const late = device(await mk({ join: b.link }));
  b.members.push(late);
  await settle(a, b, 4);
  assert.deepEqual(sees(late), ['written before it joined']);
});

test('6. a handout opens only on the device it was made for, and only if the founder they agreed with signed it', async () => {
  const { a, b } = await joinedPair(1, 2);
  const fb = b.founder, [b1, b2] = b.members, A = a.founder.space;
  const real = fb.space.view().filter((e) => e.op === HANDOUT_OP).map((e) => e.body).find((x) => x.from.root === A.rootPub && x.to === b1.space.devicePub);
  assert.ok(real, 'control: Work\'s founder made b1 a handout and it is in Home');
  const tried = [], openSpy = async (o) => { tried.push(o); throw new Error('not opened in this test'); };
  await readsFor(b1.space, openSpy);
  assert.ok(tried.length >= 1 && tried.every((o) => o.root === A.rootPub), 'control: b1 has something to open');
  // a copy of b1's handout, relabelled for b2: the founder never signed that
  b2.space.append(HANDOUT_OP, { ...real, to: b2.space.devicePub });
  const mine = b2.space.view().filter((e) => e.op === HANDOUT_OP).map((e) => e.body).filter((x) => x.to === b2.space.devicePub && x.from.root === A.rootPub).length;
  assert.ok(mine >= 2, 'control: the relabelled copy is in the log beside b2\'s own');
  tried.length = 0;
  await readsFor(b2.space, openSpy);
  assert.equal(tried.length, mine - 1, 'b2 opens its own and never the relabelled one');
  const text = (body) => 'hyphae-splice-key/1.' + Buffer.from(JSON.stringify(body)).toString('base64url');
  assert.doesNotThrow(() => takeKey(fb.space, text(real)), 'control: the real one is accepted');
  assert.throws(() => takeKey(fb.space, text({ ...real, invite: 'f'.repeat(64) })), { code: 'BAD_KEY' }, 'another invitation under the same signature');
  assert.throws(() => takeKey(fb.space, text({ ...real, sealed: { ...real.sealed, ct: 'AAAA' } })), { code: 'BAD_KEY' }, 'other sealed bytes under the same signature');
  assert.throws(() => takeKey(fb.space, text({ ...real, from: { ...real.from, root: 'a'.repeat(64) } })), { code: 'NO_AGREEMENT' }, 'from a network nobody agreed with');
  assert.throws(() => takeKey(fb.space, 'hello'), { code: 'BAD_KEY' });
  const C = await pocket('Third', 0);
  assert.throws(() => takeKey(C.founder.space, text(real)), { code: 'NO_AGREEMENT' }, 'another network cannot use it');
});

test('7. only the founder gives a way in: a member cannot make one, and the founder\'s key signs a handout only for its own network', async () => {
  const { a, b } = await joinedPair(1, 1);
  const fa = a.founder.space, m = a.members[0].space;
  const link = await fa.readerLink();
  assert.ok(link.link && link.invite, 'control: the founder can');
  await assert.rejects(() => m.readerLink(), { code: 'NOT_FOUNDER' });
  await assert.rejects(() => reconcile(m, new Map()), { code: 'NOT_FOUNDER' });
  await assert.rejects(() => offerKey(m), (e) => e.code === 'NOT_FOUNDER');
  const say = (space, root, founder) => ['hyphae-splice-keys/1', root, space.logName, founder, b.founder.space.rootPub, b.members[0].space.devicePub, 'b'.repeat(64), 'c'.repeat(64), 'd'.repeat(32)].join('\n');
  assert.match(fa.signStatement(say(fa, fa.rootPub, fa.devicePub)), /^[0-9a-f]{128}$/, 'control: for its own network');   // regex-ok: signature format
  assert.throws(() => m.signStatement(say(m, fa.rootPub, m.devicePub)), { code: 'NOT_A_STATEMENT' }, 'a member\'s key');
  assert.throws(() => fa.signStatement(say(fa, b.founder.space.rootPub, fa.devicePub)), { code: 'NOT_A_STATEMENT' }, 'a founder\'s key, for somebody else\'s network');
});

test('8. a network that is for its own devices only gives nothing, and one that goes back to that takes it all back', async () => {
  const closed = await pocket('Closed', 0, { others: false }), open = await pocket('Open', 1);
  agree(closed, open);
  await assert.rejects(() => offerKey(closed.founder.space), { code: 'NOT_FOR_OTHERS' });
  const { a, b } = await joinedPair(1, 1);
  const b1 = b.members[0];
  write(a.members[0].space, 'while open'); await settle(a, b, 2);
  assert.deepEqual(sees(b1), ['while open'], 'control: it was read');
  const way = b1.reads.get(a.founder.space.rootPub);
  await a.founder.space.setAudience('me');
  await look(a.founder); await syncOf([a.founder]);
  const round = await reconcile(a.founder.space, a.founder.reads);
  assert.deepEqual(round.shut.sort(), [b.founder.space.devicePub, b1.space.devicePub].sort(), 'every device of the other network loses its way in');
  assert.deepEqual(round.given, []);
  for (let r = 0; r < 2; r++) await syncOf([a.founder, ...a.members]);   // the writer has heard of the new key before it writes (SPLICE.md, limits)
  write(a.members[0].space, 'after closing');
  for (let r = 0; r < 3; r++) { await syncOf([a.founder, ...a.members]); await way.syncOnce(); }
  assert.ok(way.report().share.removed, 'the way in is shut');
  assert.ok(!names(way.view()).includes('after closing'), 'and nothing written afterwards is read');
  assert.deepEqual((await reconcile(a.founder.space, a.founder.reads)).given, [], 'and a second round gives nothing back');
});

test('9. a network that holds somebody\'s mail is never read by another, even if it was opened to others first', async () => {
  const p = await pocket('Work', 0);
  assert.ok((await p.founder.space.readerLink()).invite, 'control: before the mail');
  p.founder.space.append('mail+', { id: 'm1' }); await p.founder.space.settle();
  await assert.rejects(() => p.founder.space.readerLink(), { code: 'HOLDS_MAIL' });
});

test('10. a round that changes nothing changes nothing: no new key and no new handout', async () => {
  const { a, b } = await joinedPair(1, 1);
  const fa = a.founder, count = () => fa.space.view().filter((e) => e.op === HANDOUT_OP).length, key = fa.space.keyRing().current, n = count();
  assert.ok(n >= 2, 'control: there are handouts');
  for (let i = 0; i < 2; i++) assert.deepEqual(await reconcile(fa.space, fa.reads), { copied: [], shut: [], given: [], waiting: [], cut: [] });
  assert.equal(fa.space.keyRing().current, key); assert.equal(count(), n);
  assert.deepEqual(partners(fa.space).map((p) => p.root), [b.founder.space.rootPub]);
});
