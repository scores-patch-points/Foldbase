// The Splicer (splice.mjs, SYN·Ground): two pockets become one, as an agreement both founders sign and a view over two logs that stay two. Design: ../SPLICE.md.
// Every pocket here is a REAL pharos log with real grants and a real revocation, so a removal is the access code's own and never a list edited by hand.
// What would show it wrong: a record one founder signed counting; a record whose signature is over other pockets, or other founders, counting; a member standing in for a founder;
// a pocket joined to itself or to one that cannot show a grant; a clash that is resolved by who is older or named first; a clash that lingers once both sides agree; history that loses an
// entry of either pocket, or counts one its own pocket refuses; a device a founder removed still listed, or the other pocket's device removed by the wrong founder; pocket B's entries poured into
// A's log counting there.
// Every negative assertion has a positive control asserted first, so a test cannot pass because everything throws the same error on both sides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../../vendor/pharos/core.mjs';
import * as I from '../../vendor/pharos/identity-pure.mjs';
import * as A from '../../vendor/pharos/access.mjs';
import * as S from '../splice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
core.configure({ cells: JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'vendor', 'pharos', 'cells.json'), 'utf8')) });
I.usePure();
const enc = (s) => new TextEncoder().encode(s);

/** a pocket: one log, one root, one founder device, and members that join it with a grant the root signs */
function pocket(name, settings = {}) {
  const root = I.generateKey(), dev = I.generateKey(), store = core.memoryStore(), id = dev.pub.slice(0, 8);
  const h = core.open(name, { writer: `${id}.t`, store });
  I.ensureKinds(h); A.ensureKinds(h);
  core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:note', body: { name: 'note', cell: 'INS·Figure' } });
  const grant = A.grantCap(h, root, { subject: dev.pub, writer: `${id}.*`, scope: '*', rights: ['read', 'write', 'grant'] });
  I.signNew(h, dev);
  const p = {
    name, root, dev, h, settings, grantEntry: grant, members: [],
    party: () => ({ root: root.pub, name, founder: dev.pub, grant: grant.body }),
    sign: (text) => I.signBytes(dev.priv, enc(text)),
    note(text) { const e = core.weave(h, { cell: 'INS·Figure', kind: 'note', addr: `n:${text}`, body: { t: text } }); I.signNew(h, dev); return e; },
    join(label) {
      const key = I.generateKey(), mid = key.pub.slice(0, 8), cap = A.grantCap(h, root, { subject: key.pub, writer: `guest.${mid}.*`, scope: '*', rights: ['read', 'write'] });
      const hm = core.open(name, { writer: `guest.${mid}.t`, store, frame: false });
      const m = { label, key, cap, write(text) { const e = core.weave(hm, { cell: 'INS·Figure', kind: 'note', addr: `n:${text}`, body: { t: text } }); I.signNew(hm, key); return e; } };
      p.members.push(m); return m;
    },
    remove(m) { A.revoke(h, root, m.cap.id, 'device removed'); },
    side: () => S.sideOfLog(h, { roots: { [root.pub]: true }, settings: p.settings }),
  };
  return p;
}
/** a splice of a and b that both founders signed */
const splice = (a, b) => S.countersign(S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign }), b.party(), b.sign);
const view = (a, b, records) => S.joined([a.side(), b.side()], records);
const ids = (list) => list.map((e) => e.id).sort();

test('1. WHY TWO LOGS: pour B into A with pharos\' own merge and trust both roots, and none of B\'s entries count in A', () => {
  const a = pocket('Work'), b = pocket('Home');
  const ea = a.note('from A'), eb = b.note('from B');
  const roots = { [a.root.pub]: true, [b.root.pub]: true };
  assert.ok(A.verifyAccess(a.h, { roots }).counted.has(ea.id), 'control: A\'s own entry counts in A');
  assert.ok(A.verifyAccess(b.h, { roots }).counted.has(eb.id), 'control: B\'s own entry counts in B');
  core.merge(a.h, b.h);
  const v = A.verifyAccess(a.h, { roots });
  assert.ok(core.entries(a.h).some((e) => e.id === eb.id), 'control: the entry is in A\'s log after the pour');
  assert.ok(!v.counted.has(eb.id), 'and is not counted');
  assert.equal(v.uncounted.find((u) => u.id === eb.id).why, 'bad signature', 'because B\'s signatures name B\'s log');
});

test('2. a splice counts only with BOTH founders: each half alone is a half, and the pockets stay two', () => {
  const a = pocket('Work'), b = pocket('Home');
  const whole = splice(a, b);
  assert.ok(S.isSplice(whole), 'control: both signed');
  assert.deepEqual(view(a, b, [whole]).pockets.map((p) => p.roots.length), [2], 'control: one pocket of two roots');
  const half = S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign });
  assert.ok(S.isHalf(half) && !S.isSplice(half), 'a half is a half');
  const j = view(a, b, [half]);
  assert.equal(j.pockets.length, 2, 'one founder alone does not join them');
  assert.equal(j.links[0].state, 'refused');
  const other = S.propose({ mine: b.party(), theirs: a.party(), sign: b.sign });
  assert.equal(view(a, b, [other]).pockets.length, 2, 'nor does the other founder alone');
  assert.equal(view(a, b, [half, other]).pockets.length, 2, 'two halves are not a whole (each is for the other to complete)');
  assert.equal(view(a, b, [{ ...whole, sigs: [whole.sigs[0], whole.sigs[0]] }]).pockets.length, 2, 'one signature written twice is not two');
});

test('3. a member cannot sign for a founder, and a signature over other pockets or other founders does not carry', () => {
  const a = pocket('Work'), b = pocket('Home'), c = pocket('Third');
  const m = a.join('phone');
  const whole = splice(a, b);
  assert.equal(view(a, b, [whole]).pockets.length, 1, 'control: the real record counts');
  const asMember = { ...whole, sigs: whole.parties.map((x, i) => (x.root === a.root.pub ? I.signBytes(m.key.priv, enc(S.spliceText(whole.parties))) : whole.sigs[i])) };
  assert.ok(!S.isSplice(asMember), 'a member\'s signature in the founder\'s place is no signature of the founder');
  assert.equal(view(a, b, [asMember]).pockets.length, 2);
  const wholeAC = splice(a, c), mixed = { ...whole, parties: whole.parties.map((x) => (x.root === b.root.pub ? c.party() : x)) };
  assert.ok(S.isSplice(wholeAC), 'control: A with C is a real record');
  assert.ok(!S.isSplice(mixed), 'B\'s signature does not carry to a record that names C instead');
  assert.equal(S.problem(mixed).code, 'BAD_SIGNATURE');
});

test('4. a pocket cannot be joined to itself, nor to one that cannot show a grant from its own root', () => {
  const a = pocket('Work'), b = pocket('Home');
  assert.doesNotThrow(() => S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign }), 'control: a real pocket');
  assert.throws(() => S.propose({ mine: a.party(), theirs: a.party(), sign: a.sign }), { code: 'SAME_POCKET' });
  const twin = { ...a.party(), name: 'Work' };
  assert.throws(() => S.propose({ mine: a.party(), theirs: twin, sign: a.sign }), { code: 'SAME_POCKET' }, 'the same root under any wording is the same pocket');
  const ghost = { root: I.generateKey().pub, name: 'Ghost', founder: I.generateKey().pub, grant: b.party().grant };
  assert.throws(() => S.propose({ mine: a.party(), theirs: ghost, sign: a.sign }), { code: 'NO_SUCH_POCKET' }, 'a pocket that shows no grant of its own');
  assert.throws(() => S.propose({ mine: a.party(), theirs: { ...ghost, grant: null }, sign: a.sign }), { code: 'NO_SUCH_POCKET' });
  assert.throws(() => S.propose({ mine: a.party(), theirs: { ...b.party(), name: 'Other name' }, sign: a.sign }), { code: 'NO_SUCH_POCKET' }, 'the grant names the log: another name does not prove it');
  const m = b.join('phone');
  assert.throws(() => S.propose({ mine: a.party(), theirs: { ...b.party(), founder: m.key.pub, grant: m.cap.body }, sign: a.sign }), { code: 'NO_SUCH_POCKET' }, 'a member\'s grant is not a founder\'s');
  const k2 = I.generateKey(), withGrant = A.grantCap(b.h, b.root, { subject: k2.pub, writer: `guest.${k2.pub.slice(0, 8)}.*`, scope: '*', rights: ['read', 'write', 'grant'] });
  assert.throws(() => S.propose({ mine: a.party(), theirs: { ...b.party(), founder: k2.pub, grant: withGrant.body }, sign: a.sign }), { code: 'NO_SUCH_POCKET' }, 'even a member who may pass rights on is a guest of the pocket, not its founder');
  assert.throws(() => S.propose({ mine: a.party(), theirs: b.party(), sign: () => 'nope' }), { code: 'BAD_SIGNATURE' }, 'a signer that is not the founder\'s key is caught before anything is sent');
  assert.throws(() => S.countersign(S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign }), a.party(), a.sign), { code: 'NOT_FOR_YOU' }, 'a founder cannot answer their own offer');
  assert.throws(() => S.countersign(S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign }), pocket('X').party(), b.sign), { code: 'NOT_FOR_YOU' }, 'nor can a third pocket');
});

test('5. a record counts only while each named founder is the founder that pocket\'s own log shows', () => {
  const a = pocket('Work'), b = pocket('Home');
  const whole = splice(a, b);
  const j = view(a, b, [whole]);
  assert.equal(j.links[0].state, 'counts', 'control: before');
  A.revoke(a.h, a.root, a.grantEntry.id, 'founder device replaced');   // the root takes the founder device's grant away
  const after = view(a, b, [whole]);
  assert.equal(after.links[0].state, 'refused', 'the founder is no longer the founder: the agreement lapses');
  assert.match(after.links[0].why, /founder/);
  assert.equal(after.pockets.length, 2);
});

test('6. a record that names a pocket this reader does not hold is shown as unseen, and joins nothing', () => {
  const a = pocket('Work'), b = pocket('Home'), whole = splice(a, b);
  assert.equal(S.joined([a.side(), b.side()], [whole]).links[0].state, 'counts', 'control: both held');
  const j = S.joined([a.side()], [whole]);
  assert.equal(j.links[0].state, 'unseen');
  assert.equal(j.pockets.length, 1);
  assert.deepEqual(j.pockets[0].roots, [a.root.pub], 'only what is held is shown');
  assert.deepEqual(j.pockets[0].clashes, [], 'nothing can clash with a pocket that is not here');
});

test('7. a disagreement is listed, open, with both sides\' words: not resolved by age, order or name', () => {
  const a = pocket('Work', { audience: 'me' }), b = pocket('Home', { audience: 'others' }), whole = splice(a, b);
  const c = view(a, b, [whole]).pockets[0].clashes;
  assert.equal(c.length, 1);
  assert.equal(c[0].key, 'audience');
  assert.equal(c[0].open, true);
  assert.deepEqual(c[0].sides.map((s) => [s.root, s.value]).sort(), [[a.root.pub, 'me'], [b.root.pub, 'others']].sort(), 'both are there, each under its own pocket');
  const swapped = S.joined([b.side(), a.side()], [whole]).pockets[0].clashes;
  assert.deepEqual(swapped, c, 'the order the pockets are handed in does not pick a winner');
  const alone = S.clashes([a.side(), pocket('Same', { audience: 'me' }).side()]);
  assert.deepEqual(alone, [], 'control: two that say the same thing do not clash');
  assert.deepEqual(S.clashes([a.side(), pocket('Silent', {}).side()]), [], 'a thing one founder never stated is not a clash');
  assert.deepEqual(S.clashes([pocket('R1', { 'members-may-add': true }).side(), pocket('R2', { 'members-may-add': false }).side()]).map((x) => x.key), ['members-may-add'], 'a rule is a clash in the same list');
});

test('8. an open clash on who the network is for holds the door; any other clash does not; it ends when a founder changes their own side', () => {
  const a = pocket('Work', { audience: 'me' }), b = pocket('Home', { audience: 'others', theme: 'dark' }), whole = splice(a, b);
  let p = view(a, b, [whole]).pockets[0];
  assert.equal(p.blocked, true); assert.equal(S.mayOpen(p), false);
  a.settings = { audience: 'others' };   // the founder of A changes their own pocket to match
  p = view(a, b, [whole]).pockets[0];
  assert.deepEqual(p.clashes, [], 'the clash is gone: it was never stored, so nothing is left to clear');
  assert.equal(S.mayOpen(p), true);
  a.settings = { audience: 'others', theme: 'light' };
  p = view(a, b, [whole]).pockets[0];
  assert.deepEqual(p.clashes.map((x) => [x.key, x.blocks]), [['theme', false]], 'a clash on something else is listed and holds nothing back');
  assert.equal(S.mayOpen(p), true);
});

test('9. the history of both pockets survives, ids unchanged, and what a pocket refuses stays refused', () => {
  const a = pocket('Work'), b = pocket('Home');
  const m = a.join('phone'), n = b.join('tablet');
  const ea = [a.note('a1'), m.write('a2')], eb = [b.note('b1'), n.write('b2')];
  const stranger = core.open('Work', { writer: 'guest.deadbeef.t', store: a.h.store, frame: false });
  const bad = core.weave(stranger, { cell: 'INS·Figure', kind: 'note', addr: 'n:nobody', body: { t: 'no grant' } });
  I.signNew(stranger, I.generateKey());
  const own = [a.side().entries, b.side().entries];
  assert.ok(ids(ea).every((id) => ids(own[0]).includes(id)) && ids(eb).every((id) => ids(own[1]).includes(id)), 'control: each log lists its own entries');
  assert.equal(own[0].find((e) => e.id === bad.id).counts, false, 'control: A already refuses the stranger');
  const p = view(a, b, [splice(a, b)]).pockets[0];
  assert.deepEqual(ids(p.history), ids([...own[0], ...own[1]]), 'every entry of both, none added, none dropped');
  for (const e of [...ea, ...eb]) assert.ok(p.history.find((x) => x.id === e.id).counts, 'an entry its pocket counts still counts');
  assert.equal(p.history.find((x) => x.id === bad.id).counts, false, 'an entry its pocket refuses is still refused');
  assert.deepEqual(new Set(p.history.map((x) => x.home)), new Set([a.root.pub, b.root.pub]));
  assert.equal(p.history.find((x) => x.id === eb[0].id).home, b.root.pub, 'each entry is from the pocket that wrote it');
  const again = view(a, b, [splice(a, b)]).pockets[0].history;
  assert.deepEqual(again.map((x) => x.id), p.history.map((x) => x.id), 'the order is the same every time');
});

test('10. a founder\'s later removal of a device still works in the joined pocket, and reaches only that founder\'s own pocket', () => {
  const a = pocket('Work'), b = pocket('Home');
  const a1 = a.join('A phone'), a2 = a.join('A laptop'), b1 = b.join('B phone');
  const w = [a1.write('a1 before'), a2.write('a2 before'), b1.write('b1 before')];
  const whole = splice(a, b);
  const live = () => view(a, b, [whole]).pockets[0];
  const has = (home, key) => live().members.some((m) => m.home === home.root.pub && m.pub === key.pub);
  assert.ok(has(a, a1.key) && has(a, a2.key), 'control: both of A\'s devices are in the joined pocket');
  assert.ok(has(b, b1.key), 'control: and B\'s');
  assert.ok(live().history.find((x) => x.id === w[0].id).counts, 'control: a1\'s entry counts');
  a.remove(a1);
  assert.ok(!has(a, a1.key), 'A\'s founder removed a1: it is gone from the joined pocket');
  assert.ok(has(a, a2.key) && has(b, b1.key), 'and nobody else is');
  assert.equal(live().history.find((x) => x.id === w[0].id).counts, false, 'what a1 wrote under that grant stops counting, as pharos has it');
  assert.throws(() => A.revoke(a.h, a.root, b1.cap.id, 'A tries to remove B\'s device'), /unknown entry/, 'a founder reaching into the other pocket: A\'s log holds no such grant to take away (control: the same call on a1 worked above)');
  assert.ok(has(b, b1.key), 'A\'s founder cannot remove B\'s device: it holds no grant of A\'s');
  b.remove(b1);
  assert.ok(!has(b, b1.key), 'B\'s founder removes b1: gone');
  assert.ok(has(a, a2.key), 'and A\'s remaining device is untouched');
  assert.ok(live().members.some((m) => m.pub === a.dev.pub) && live().members.some((m) => m.pub === b.dev.pub), 'both founders are still there');
});

test('11. the offer travels as text and comes back whole; text that is not an offer is refused', () => {
  const a = pocket('Work'), b = pocket('Home');
  const half = S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign });
  const back = S.fromText(S.toText(half));
  assert.deepEqual(back, half);
  assert.ok(S.isHalf(back));
  const whole = S.fromText(S.toText(splice(a, b)));
  assert.ok(S.isSplice(whole), 'control: a whole one survives the trip');
  for (const bad of ['', 'hello', 'hyphae-splice/1.' + 'x', null, undefined, 42, S.toText(half).slice(0, -6)]) assert.equal(S.fromText(bad), null, String(bad));
  assert.equal(S.fromText(S.toText({ ...half, parties: [half.parties[0]] })), null, 'a record with one party is not a record');
  const party = S.partyFromText(S.partyToText(a.party()));
  assert.deepEqual(party, a.party());
  assert.equal(S.partyFromText(S.toText(half)), null, 'an offer is not a party');
});

test('12. keyPlan: with a counted splice and the door open, each side hands its key to every device of the other side', () => {
  const a = pocket('Work', { audience: 'others' }), b = pocket('Home', { audience: 'others' });
  const a1 = a.join('a1');
  const rec = splice(a, b);
  const g = view(a, b, [rec]).pockets.find((p) => p.roots.length === 2);
  assert.ok(g, 'control: both pockets joined');
  const boxes = { [a.root.pub]: Object.fromEntries([a.dev, a1.key].map((k) => [k.pub, 'box:' + k.pub.slice(0, 8)])), [b.root.pub]: { [b.dev.pub]: 'box:' + b.dev.pub.slice(0, 8) } };
  const plan = S.keyPlan(g, boxes, [a.side(), b.side()]);
  assert.equal(plan.open, true);
  const forA = plan.plans.find((p) => p.root === a.root.pub);
  const forB = plan.plans.find((p) => p.root === b.root.pub);
  assert.deepEqual(forA.to.map((t) => t.device), [b.dev.pub], "A's key goes to every device of B");
  assert.deepEqual(forA.to.map((t) => t.box), ['box:' + b.dev.pub.slice(0, 8)]);
  assert.deepEqual(forB.to.map((t) => t.device).sort(), [a.dev.pub, a1.key.pub].sort(), "B's key goes to every device of A");
  assert.deepEqual(forA.unready, [], 'everyone had a box key');
});

test('13. keyPlan: an open clash on who the network is for holds the door — nobody is handed anything', () => {
  const a = pocket('Work', { audience: 'mine' }), b = pocket('Home', { audience: 'others' });
  const rec = splice(a, b);
  const g = view(a, b, [rec]).pockets.find((p) => p.roots.length === 2);
  assert.ok(g.blocked, 'control: the clash holds the door');
  const plan = S.keyPlan(g, { [a.root.pub]: {}, [b.root.pub]: {} });
  assert.equal(plan.open, false);
  assert.match(plan.why, /audience/);
  assert.deepEqual(plan.plans, []);
});

test('14. keyPlan: a member with no known box key is named unready, never skipped silently and never handed a key', () => {
  const a = pocket('Work', { audience: 'others' }), b = pocket('Home', { audience: 'others' });
  const a1 = a.join('a1');
  const rec = splice(a, b);
  const g = view(a, b, [rec]).pockets.find((p) => p.roots.length === 2);
  const boxes = { [a.root.pub]: { [a.dev.pub]: 'box:' + a.dev.pub.slice(0, 8) }, [b.root.pub]: { [b.dev.pub]: 'box:' + b.dev.pub.slice(0, 8) } };
  const plan = S.keyPlan(g, boxes, [a.side(), b.side()]);
  const forB = plan.plans.find((p) => p.root === b.root.pub);
  assert.deepEqual(forB.unready, [a1.key.pub], 'a1 has no box key and is named');
  assert.ok(!forB.to.some((t) => t.device === a1.key.pub), 'a1 is handed nothing it cannot open');
});

test('15. keyPlan: a pocket held alone plans nothing for anyone — a key is handed across a counted link, never into the unseen', () => {
  const a = pocket('Work'), b = pocket('Home');
  const rec = splice(a, b);
  const lone = view(a, b, [rec]).pockets.find((p) => p.roots.length === 1 && p.roots[0] === a.root.pub);
  assert.ok(!lone, 'control: with both sides held there is no lone group');
  const half = S.propose({ mine: a.party(), theirs: b.party(), sign: a.sign });
  const g2 = S.joined([a.side()], [half]);
  assert.equal(g2.links[0].state, 'refused', 'control: a half joins nothing');
  const plan = S.keyPlan(g2.pockets[0], {}, [a.side()]);
  assert.equal(plan.open, true);
  assert.deepEqual(plan.plans.flatMap((p) => p.to), [], 'nobody on the other side is here, so nobody is handed a key');
  assert.match(plan.plans[0].closed || '', /own devices/, 'and with nothing stated the side stays shut');
});

test('16. keyPlan: two private pockets agree and still open to nobody — agreement is not admission', () => {
  const a = pocket('Work', { audience: 'me' }), b = pocket('Home', { audience: 'me' });
  const rec = splice(a, b);
  const g = view(a, b, [rec]).pockets.find((p) => p.roots.length === 2);
  assert.ok(g && !g.blocked, 'control: same words, no clash, the link counts');
  const boxes = { [a.root.pub]: { [a.dev.pub]: 'box:a' }, [b.root.pub]: { [b.dev.pub]: 'box:b' } };
  const plan = S.keyPlan(g, boxes, [a.side(), b.side()]);
  assert.equal(plan.open, true);
  for (const p of plan.plans) {
    assert.deepEqual(p.to, [], 'no key crosses into a pocket that said only mine');
    assert.match(p.closed || '', /own devices/);
  }
});

test('17. a party bundles its devices\u2019 box keys, each signed by its own device; a swapped or foreign box is named, never accepted', () => {
  const key = I.generateKey(), box = 'xw1.' + 'b'.repeat(2432);   // the one suite: a P-256 point is not a device key any more (PQ-FOLD-2026-12-22.md, F3)
  const body = { device: key.pub, box, sig: I.signBytes(key.priv, enc(`eodb-box/1|Work|${key.pub}|${box}`)) };
  const good = S.validPartyBoxes({ name: 'Work', boxes: [body] });
  assert.deepEqual(good, { valid: [{ device: key.pub, box }], invalid: [] });
  const swapped = S.validPartyBoxes({ name: 'Work', boxes: [{ ...body, box: 'xw1.' + 'c'.repeat(2432) }] });
  assert.deepEqual(swapped.valid, [], 'a box swapped after signing verifies against nobody');
  assert.deepEqual(swapped.invalid, [key.pub]);
  const foreign = S.validPartyBoxes({ name: 'Elsewhere', boxes: [body] });
  assert.deepEqual(foreign.valid, [], 'a box signed for another log does not verify here');
  assert.deepEqual(S.validPartyBoxes({ name: 'Work', boxes: [{ device: 'nope', box, sig: '00' }] }).invalid, ['nope']);
  const p256 = '04' + 'b'.repeat(128), old = S.validPartyBoxes({ name: 'Work', boxes: [{ device: key.pub, box: p256, sig: I.signBytes(key.priv, enc(`eodb-box/1|Work|${key.pub}|${p256}`)) }] });
  assert.deepEqual(old.valid, [], 'a correctly signed P-256 box is refused: the signature is not the question, the suite is');
  assert.deepEqual(S.validPartyBoxes({ name: 'Work' }), { valid: [], invalid: [] }, 'no boxes bundled is not an error');
});

// ---- typed gaps: what is not built, said as tests that fail today and say why ----
// A device of one pocket reading what the other pocket's devices write is built, over the engine: app/splice-keys.mjs, tested on real engines in app/test/splice-keys.test.mjs. This module stays pure and moves no key.
test('typed gap: a new entry in the joined pocket says which log it is written in, and a page shows both as one list', { todo: 'which log a new entry goes to, and a page that reads two spaces as one list, are not decided or built' }, () => {
  assert.fail('no joined write path');
});
test('typed gap: a founder\'s rule that members may add others clashes from a real pocket', { todo: 'the engine has no rules list yet, so only audience can differ in a real pocket; the clash list already takes any setting (test 7)' }, () => {
  assert.fail('no rules list to read');
});
test('typed gap: a splice can be taken apart', { todo: 'the record only grows; a record that ends one is not designed' }, () => {
  assert.fail('no end of a splice');
});
