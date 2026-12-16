// The Splicer on real pockets (splice-pockets.mjs over engine.mjs): two founders agree by passing text, and what each pocket holds afterwards.
// Real spaces over real relays; the removal is the engine's own removeDevices, the signing is the engine's own signStatement. The pure rules are in hyphae/test/splice.test.mjs.
// What would show it wrong: a member able to start, answer or accept an agreement; the engine's key signing a splice for the wrong pocket or for the same pocket twice; an agreement that counts
// with one signature; a forged entry in a pocket's log that joins two pockets; a device a founder removed still in the joined view; what it wrote before it was removed lost; a clash picked for a
// founder, or a founder able to settle a note about other pockets.
// Every negative assertion has a positive control asserted first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as H from '../hyphae/index.mjs';
import { partyOf, partyText, offer, answer, accept, agreementsIn, sideOfSpace, joinedView, giveWay } from '../splice-pockets.mjs';
import { offerKey, takeKey, readsFor, sharedView } from '../splice-keys.mjs';

const S = H.splice;
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
test.after(async () => { for (const s of spaces) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, ...extra }); spaces.push(s); return s; };
const write = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

/** a pocket with a founder and `n` more devices, over a relay */
async function pocket(name, n = 1) {
  const rl = await startRelay({ port: 0 }); relays.push(rl);
  const founder = await open({ name }), link = await founder.share({ routes: [`relay:${rl.url}`] }); await founder.settle();
  const members = []; for (let i = 0; i < n; i++) members.push(await open({ join: link }));
  const all = [founder, ...members], sync = async () => { for (let r = 0; r < 3; r++) for (const s of all) await s.syncOnce(); };
  await sync();
  return { founder, members, sync, all };
}
/** both founders agree, by the text they pass */
function agree(f1, f2) {
  const details = partyText(f1), theirOffer = offer(f2, details), finished = answer(f1, theirOffer);
  accept(f2, finished);
  return { details, offer: theirOffer, finished };
}

test('1. the founders agree by passing text, and afterwards both pockets hold the same agreement, signed by both', async () => {
  const A = await pocket('Work'), Bp = await pocket('Home');
  assert.equal(joinedView([A.founder, Bp.founder]).pockets.length, 2, 'control: before, two pockets');
  const details = partyText(A.founder), theirOffer = offer(Bp.founder, details);
  assert.equal(agreementsIn(A.founder).length + agreementsIn(Bp.founder).length, 0, 'control: an offer is not yet in either pocket');
  assert.equal(joinedView([A.founder, Bp.founder]).pockets.length, 2, 'and joins nothing');
  assert.ok(S.isHalf(S.fromText(theirOffer)), 'control: the offer is one signature');
  const finished = answer(A.founder, theirOffer);
  assert.equal(agreementsIn(A.founder).length, 1, 'the agreement is in A\'s pocket as soon as A\'s founder answers');
  assert.deepEqual(agreementsIn(Bp.founder), [], 'and B holds nothing until its founder accepts');
  accept(Bp.founder, finished);
  const a = agreementsIn(A.founder), b = agreementsIn(Bp.founder);
  assert.equal(a.length, 1); assert.deepEqual(b, a, 'the same record in both pockets');
  assert.ok(S.isSplice(a[0]));
  const j = joinedView([A.founder, Bp.founder]);
  assert.equal(j.pockets.length, 1);
  assert.deepEqual(j.pockets[0].roots, [A.founder.rootPub, Bp.founder.rootPub].sort());
  assert.deepEqual(j.links.map((l) => l.state), ['counts']);
  accept(Bp.founder, finished);
  assert.equal(agreementsIn(Bp.founder).length, 1, 'taking the same agreement twice writes it once');
});

test('2. a member cannot start, answer or accept; the engine\'s key signs a splice only for the pocket it is founder of, and never a pocket with itself', async () => {
  const A = await pocket('Work'), Bp = await pocket('Home');
  const m = A.members[0], details = partyText(Bp.founder);
  assert.doesNotThrow(() => partyOf(A.founder), 'control: a founder can show its pocket');
  assert.throws(() => partyOf(m), { code: 'NOT_FOUNDER' });
  assert.throws(() => offer(m, details), { code: 'NOT_FOUNDER' });
  const text = offer(A.founder, details);
  assert.throws(() => answer(m, text), { code: 'NOT_FOUNDER' });
  const pa = partyOf(A.founder), pb = partyOf(Bp.founder), line = (p) => `${p.root}\n${p.name}\n${p.founder}`;
  const mine = `hyphae-splice/1\n${line(pa)}\n${line(pb)}`;
  assert.match(A.founder.signStatement(mine), /^[0-9a-f]{128}$/, 'control: the founder signs a splice naming its own pocket');
  assert.throws(() => m.signStatement(mine), { code: 'NOT_A_STATEMENT' }, 'a member\'s key is not a founder\'s');
  const third = partyOf(await open({ name: 'Third' }));
  assert.throws(() => Bp.founder.signStatement(`hyphae-splice/1\n${line(pa)}\n${third.root}\n${pb.name}\n${pb.founder}`), { code: 'NOT_A_STATEMENT' }, 'a founder\'s key standing under another pocket\'s root');
  assert.throws(() => A.founder.signStatement(`hyphae-splice/1\n${line(pa)}\n${line(pa)}`), { code: 'NOT_A_STATEMENT' }, 'a pocket joined to itself');
  assert.throws(() => A.founder.signStatement(`hyphae-splice/1\n${pa.root}\nOther name\n${pa.founder}\n${line(pb)}`), { code: 'NOT_A_STATEMENT' }, 'the log\'s name must be this pocket\'s own');
  assert.throws(() => offer(A.founder, partyText(A.founder)), { code: 'SAME_POCKET' }, 'the same pocket');
  assert.throws(() => offer(A.founder, 'hello'), { code: 'BAD_DETAILS' });
  const ghost = S.partyToText({ ...pb, root: partyOf(await open({ name: 'Ghost' })).root });
  assert.throws(() => offer(A.founder, ghost), { code: 'NO_SUCH_POCKET' }, 'details whose grant belongs to another root');
  assert.throws(() => accept(A.founder, 'hello'), { code: 'BAD_OFFER' });
  assert.throws(() => accept(A.founder, offer(Bp.founder, partyText(A.founder))), { code: 'NOT_BOTH' }, 'an offer is not an agreement');
  const C = await pocket('Third', 0);
  const other = answer(Bp.founder, offer(C.founder, partyText(Bp.founder)));
  assert.throws(() => accept(A.founder, other), { code: 'NOT_FOR_YOU' }, 'an agreement between two other pockets');
});

test('3. an agreement a member writes into the log joins nothing unless both founders signed it', async () => {
  const A = await pocket('Work', 1), Bp = await pocket('Home');
  const m = A.members[0], half = S.fromText(offer(Bp.founder, partyText(A.founder)));
  m.append('splice+', half); await A.sync();
  assert.equal(agreementsIn(A.founder).length, 1, 'control: the member\'s entry reached the founder and counts as an entry');
  assert.equal(joinedView([A.founder, Bp.founder]).pockets.length, 2, 'but one founder\'s half joins nothing');
  assert.deepEqual(joinedView([A.founder, Bp.founder]).links.map((l) => l.state), ['refused']);
  const forged = { ...half, sigs: [half.sigs[0] || half.sigs[1], half.sigs[0] || half.sigs[1]] };
  m.append('splice+', forged); await A.sync();
  assert.equal(agreementsIn(A.founder).length, 2, 'control: the second one arrived too');
  assert.equal(joinedView([A.founder, Bp.founder]).pockets.length, 2, 'one signature written twice joins nothing');
  accept(Bp.founder, answer(A.founder, offer(Bp.founder, partyText(A.founder))));
  assert.equal(joinedView([A.founder, Bp.founder]).pockets.length, 1, 'control: the founders\' own agreement joins them, with the forgeries beside it');
});
test('4. a founder\'s removal of a device still works in the joined pocket, what the device wrote before stays, and the other pocket\'s devices are untouched', async () => {
  const A = await pocket('Work', 2), Bp = await pocket('Home', 1);
  const [a1, a2] = A.members, [b1] = Bp.members;
  write(a1, 'a1 before'); write(a2, 'a2 before'); write(b1, 'b1 before'); await A.sync(); await Bp.sync();
  agree(A.founder, Bp.founder);
  const inJoined = (home, pub) => joinedView([A.founder, Bp.founder]).pockets[0].members.some((x) => x.home === home.founder.rootPub && x.pub === pub);
  assert.ok(inJoined(A, a1.devicePub) && inJoined(A, a2.devicePub) && inJoined(Bp, b1.devicePub), 'control: all three are in the joined pocket');
  const entry = (s, text) => sideOfSpace(s).entries.find((e) => e.kind === 'ws+' && s.view().find((v) => v.id === e.id).body.name === text);
  assert.equal(entry(A.founder, 'a1 before').counts, true, 'control: what a1 wrote counts');
  const r = await A.founder.removeDevices([a1.devicePub]);
  assert.equal(r.removed, 1);
  await A.sync();
  assert.ok(!inJoined(A, a1.devicePub), 'a1 is gone from the joined pocket');
  assert.ok(inJoined(A, a2.devicePub) && inJoined(Bp, b1.devicePub), 'and nobody else is');
  assert.equal(entry(A.founder, 'a1 before').counts, true, 'what a1 wrote before it was removed still counts: both histories survive');
  assert.ok(names(A.founder).includes('a1 before'));
  assert.equal(joinedView([A.founder, Bp.founder]).pockets[0].history.filter((x) => x.kind === 'ws+').length, 3, 'all three entries of both pockets are in the joined history');
  const rb = await Bp.founder.removeDevices([b1.devicePub]);
  assert.equal(rb.removed, 1);
  assert.ok(!inJoined(Bp, b1.devicePub), 'B\'s founder removes b1: gone');
  assert.ok(inJoined(A, a2.devicePub), 'and A\'s device is untouched');
  assert.equal(agreementsIn(A.founder).length, 1, 'the agreement itself is not touched by a removal');
});

test('5. two founders who say different things about who the network is for: the note is open, nothing is picked, and a founder settles it only by changing their own side', async () => {
  const A = await pocket('Work', 0), Bp = await pocket('Home', 0);
  agree(A.founder, Bp.founder);
  assert.equal(A.founder.audience(), 'me', 'control: a network nobody has said otherwise about is for its founder\'s own devices');
  assert.deepEqual(joinedView([A.founder, Bp.founder]).pockets[0].clashes, [], 'control: both say "me": no note');
  await Bp.founder.setAudience('others');
  const p = joinedView([A.founder, Bp.founder]).pockets[0];
  assert.equal(p.clashes.length, 1); assert.equal(p.clashes[0].key, 'audience'); assert.equal(p.blocked, true);
  assert.deepEqual(p.clashes[0].sides.map((s) => s.value).sort(), ['me', 'others'], 'both sides are listed');
  assert.equal(A.founder.audience(), 'me', 'nothing has been changed for either');
  assert.equal(Bp.founder.audience(), 'others');
  await assert.rejects(() => giveWay(A.founder, { ...p.clashes[0], sides: p.clashes[0].sides.filter((s) => s.root !== A.founder.rootPub) }), { code: 'NOT_YOURS' }, 'a note about other pockets');
  await assert.rejects(() => giveWay(A.founder, { ...p.clashes[0], key: 'members-may-add' }), { code: 'CANNOT_SET' }, 'only what the engine can change');
  await giveWay(A.founder, p.clashes[0]);
  assert.equal(A.founder.audience(), 'others', 'A\'s founder changed their own side');
  assert.equal(Bp.founder.audience(), 'others', 'B\'s is as it was');
  const after = joinedView([A.founder, Bp.founder]).pockets[0];
  assert.deepEqual(after.clashes, [], 'the note is gone: nothing was stored, so nothing is left to clear');
  assert.equal(after.blocked, false);
});

test('6. a founder\u2019s details bundle its devices\u2019 box keys, each signed by its own device, and they survive the trip by hand', async () => {
  const A = await pocket('Work', 1);
  const party = partyOf(A.founder);
  assert.ok(Array.isArray(party.boxes) && party.boxes.length >= 1, 'control: the log holds box keys');
  const v = S.validPartyBoxes({ name: party.name, boxes: party.boxes });
  assert.deepEqual(v.invalid, [], 'every bundled box verifies under its own device key');
  assert.ok(v.valid.some((x) => x.device === A.founder.devicePub), 'including the founder\u2019s own');
  const back = S.partyFromText(S.partyToText(party));
  assert.deepEqual(back.boxes, party.boxes, 'the boxes survive the hand-passed text');
  assert.deepEqual(S.validPartyBoxes({ name: back.name, boxes: back.boxes }).invalid, []);
});

// ---- typed gaps ----
test('7. a device of one pocket receives the other pocket\'s entries, once the founders have passed each other the first key (the rest is in splice-keys.test.mjs)', async () => {
  const A = await pocket('Work', 0), Bp = await pocket('Home', 0);
  await A.founder.setAudience('others'); await Bp.founder.setAudience('others');
  write(Bp.founder, 'b writes'); await Bp.sync(); agree(A.founder, Bp.founder);
  let reads = new Map();
  const look = async () => { reads = await readsFor(A.founder, (o) => open({ name: o.name, join: o.link }), reads); return sharedView(A.founder, reads).filter((e) => e.op === 'ws+').map((e) => e.body.name); };
  assert.ok(!(await look()).includes('b writes'), 'control: the agreement alone moves no key');
  takeKey(A.founder, await offerKey(Bp.founder)); await A.sync();
  assert.ok((await look()).includes('b writes'), 'the entry reached A\'s device');
});
test('typed gap: a founder can see that its pocket was joined while holding no copy of the other pocket', { todo: 'a device holding only its own pocket sees the agreement as unseen; showing who is in the other pocket needs that pocket\'s log, which needs the key exchange' }, async () => {
  const A = await pocket('Work', 0), Bp = await pocket('Home', 0); agree(A.founder, Bp.founder);
  const alone = S.joined([sideOfSpace(A.founder)], agreementsIn(A.founder));
  assert.ok(alone.pockets[0].roots.includes(Bp.founder.rootPub), 'the other pocket is shown');
});
