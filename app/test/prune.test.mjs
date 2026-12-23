// The Pruner (SEG·Pattern): take a person out of a pocket together with everyone they let in.
//
// The design under test is ONE LINK PER SPONSOR, MADE BY THE FOUNDER. It is not confirmed by the owner. A pocket keeps no record of who let whom in (every guest comes through a bearer
// link the founder made, and the link passes through any number of hands), so the founder says whose link each one is: `sponsorLink({ for })` makes the link for a member, the engine
// keeps `link key -> sponsor` on the founder's device, and a device that comes in by a link belongs to that link's sponsor, whoever clicked. A link made for no one is the founder's own.
//   prune(X) = X, X's other devices (nodes paired with it, hyphae/pair.mjs), and every device that came in by a link whose sponsor is among them, again and again until nothing is new.
//
// THE FALSIFIER (the first test): X gets a link from the founder and gives it to Y, Y gives it to Z; the founder let W in by the founder's own link; Y has a second device Y2; a link made
// for Y brought in V; a link made for Y2 brought in U. Pruning X must remove X, Y, Y2, Z, V and U, and must NOT remove W or the founder. If any of the six survives or W goes, the design is wrong.
//
// What would show it wrong: a device that came in by a forwarded link and survives; a closure that stops at one hop (V, or U who is only reached by pairing then a link); a device nobody
// let in through X removed with X; the founder's own entrants removed; a record that does not survive closing the founder's space, or an earlier removal (which re-grants every kept device
// from the root, so the grant no longer says which link it came through); a prune that guesses where it cannot know; a guest that can prune.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as H from '../hyphae/index.mjs';
import * as AP from '../keys/con-figure/account-pockets.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) s.close(); await relay?.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (o = {}, b = mk()) => { const s = await openSpace({ name: 'home', ...b, cells, autosync: false, ...o }); opened.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const write = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const live = (F) => F.devices().map((d) => d.pub).sort();
const pubs = (...s) => s.map((x) => x.devicePub).sort();
/** a pair both nodes signed: `elder` has authority over `younger` (what the account's own devices write when one let the other in) */
const pair = (elder, younger) => elder.append('acct-pair+', H.completePair(
  H.halfPair({ elder: elder.devicePub, younger: younger.devicePub, sigYounger: younger.signStatement(H.pairText(elder.devicePub, younger.devicePub)) }),
  elder.signStatement(H.pairText(elder.devicePub, younger.devicePub))));

/**
 * One pocket and everyone in it (the founder F; guests X W Y2 by the founder's own link; Y Z by the link made for X; V by the link made for Y; U by the link made for Y2).
 * Y2 is Y's second device (a pair). Everyone has synced, so the founder holds every device ready to take a key.
 */
async function tree(name, { fb = mk() } = {}) {
  relay ||= await startRelay({ port: 0 });
  const routes = [`relay:${relay.url}`], F = await open({ name }, fb); write(F, 'start');
  const own = await F.share({ routes }), join = (link) => open({ name, join: link });
  const X = await join(own), W = await join(own), Y2 = await join(own); await sync([F, X, W, Y2]);
  const linkX = await F.sponsorLink({ routes, for: X.devicePub });
  const Y = await join(linkX), Z = await join(linkX); await sync([F, X, W, Y2, Y, Z]);       // X gave its link to Y, and Y gave it to Z: the same bearer link, three holders
  pair(Y, Y2); await sync([F, X, W, Y2, Y, Z]);
  const linkY = await F.sponsorLink({ routes, for: Y.devicePub }), linkY2 = await F.sponsorLink({ routes, for: Y2.devicePub });
  const V = await join(linkY), U = await join(linkY2);
  const all = [F, X, W, Y2, Y, Z, V, U]; await sync(all);
  const nm = new Map([[X, 'X'], [W, 'W'], [Y, 'Y'], [Y2, 'Y2'], [Z, 'Z'], [V, 'V'], [U, 'U']].map(([s, n]) => [s.devicePub, n]));
  /** who let each device in, by name; the founder is `F` */
  const told = (Fs = F) => Object.fromEntries(Fs.lineage().map((l) => [nm.get(l.pub), l.sponsors.map((s) => (s === null ? 'F' : nm.get(s)))]));
  return { F, X, W, Y2, Y, Z, V, U, all, routes, own, linkX, linkY, linkY2, join, told, nm, fb, name };
}
const catchUp = async (all) => sync(all, 3);
const gone = (s) => s.report().share.removed === true;

test('1. THE FALSIFIER: pruning X removes X, Y and its second device, Z, V and U, and keeps W and the founder', async () => {
  const { F, X, W, Y2, Y, Z, V, U, all, told } = await tree('prune-1');
  assert.deepEqual(told(), { X: ['F'], W: ['F'], Y2: ['F'], Y: ['X'], Z: ['X'], V: ['Y'], U: ['Y2'] }, 'a device is the sponsor\'s by the link it came through, however many hands the link passed through');
  assert.equal(F.devices().length, 7); assert.ok(F.devices().every((d) => d.ready));
  for (const [s, n] of [[X, 'from X'], [Y, 'from Y'], [Z, 'from Z'], [V, 'from V'], [W, 'from W']]) write(s, n);
  await sync(all);

  const r = await AP.prunePerson(F, X.devicePub);
  assert.deepEqual([...r.pruned].sort(), pubs(X, Y, Y2, Z, V, U), 'X, X\'s let-in Y and Z, Y\'s second device, V (let in by a link made for Y) and U (let in by a link made for Y\'s second device)');
  assert.equal(r.removed, 6); assert.deepEqual(r.unattributed, []);
  assert.deepEqual(live(F), pubs(W), 'W came in by the founder\'s own link, so it stays; the founder is not a device to remove');

  write(Z, 'Z after'); write(U, 'U after');   // removed, and not yet told: the last moment they can still write
  write(F, 'after prune'); write(W, 'W after'); await sync(all); await catchUp(all);
  assert.ok(names(W).includes('after prune') && names(F).includes('W after'), 'those who stay carry on');
  for (const [s, n] of [[X, 'X'], [Y, 'Y'], [Y2, 'Y2'], [Z, 'Z'], [V, 'V'], [U, 'U']]) { assert.ok(!names(s).includes('after prune'), `${n} receives nothing new`); assert.ok(gone(s), `${n} knows it was removed`); }
  assert.equal(gone(W), false);
  for (const n of ['from X', 'from Y', 'from Z', 'from V']) assert.ok(names(F).includes(n), `${n}: what a removed device wrote while it belonged stays`);
  for (const s of [F, W]) for (const n of ['Z after', 'U after']) assert.ok(!names(s).includes(n), `${n}: what they wrote once removed counts for nobody`);
  for (const s of [Z, U]) assert.throws(() => write(s, 'later'), { code: 'REMOVED' }, 'and once told, they are refused at their own door');
});

test('2. the old links no longer work, a fresh share gives a new one, and a fresh sponsor link is a new key', async () => {
  const { F, X, W, name, routes, own, linkX, linkY, all, join } = await tree('prune-2');
  const asked = await F.sponsorLink({ routes, for: X.devicePub });
  assert.equal(asked, linkX, 'asking again for the same sponsor gives the same link (one link per sponsor)');
  await AP.prunePerson(F, X.devicePub); await catchUp(all);
  write(F, 'after prune'); await sync([F, W]);
  for (const old of [linkX, linkY, own]) await assert.rejects(open({ name, join: old }).then((s) => { if (names(s).includes('after prune')) return s; throw new Error('old link shows nothing new'); }), /old link|shared space/);
  const own2 = await F.share({ routes }); assert.notEqual(parseJoin(own2).key, parseJoin(own).key, 'a fresh share is a new key, as after any removal');
  const forW = await F.sponsorLink({ routes, for: W.devicePub }); assert.notEqual(parseJoin(forW).invite, parseJoin(linkX).invite);
  const W2 = await join(forW); await sync([F, W, W2]); await sync([F, W, W2]);
  for (const n of ['start', 'after prune']) assert.ok(names(W2).includes(n), `a device let in afterwards gets the history: ${n}`);
  assert.equal(F.lineage().find((l) => l.pub === W2.devicePub).sponsors[0], W.devicePub, 'and is W\'s by the new link');
});

test('3. a device nobody let in is removed alone, pruning twice does nothing more, and a guest cannot prune or make a sponsor link', async () => {
  const { F, X, W, Y2, Y, Z, V, U, all, routes } = await tree('prune-3');
  const r = await AP.prunePerson(F, W.devicePub);
  assert.deepEqual(r.pruned, [W.devicePub]); assert.equal(r.removed, 1);
  assert.deepEqual(live(F), pubs(X, Y2, Y, Z, V, U), 'nothing that W did not let in goes with it, and the founder\'s other entrants stay');
  await catchUp(all);
  const key = parseJoin(await F.share({ routes })).key;
  const again = await AP.prunePerson(F, W.devicePub);
  assert.deepEqual([again.pruned, again.removed], [[], 0], 'again: nothing to do');
  assert.equal(parseJoin(await F.share({ routes })).key, key, 'and no new key was made for it');
  assert.deepEqual((await F.prune([W.devicePub])).pruned, []); assert.deepEqual((await F.prune(['0'.repeat(64)])).pruned, [], 'a key that was never here removes nothing');

  await assert.rejects(Y.prune([Z.devicePub]), (e) => e.code === 'NOT_FOUNDER');
  await assert.rejects(AP.prunePerson(Y, Z.devicePub), (e) => e.code === 'NOT_FOUNDER');
  await assert.rejects(Y.sponsorLink({ routes, for: Y.devicePub }), (e) => e.code === 'NOT_FOUNDER');
  await assert.rejects(F.sponsorLink({ routes, for: W.devicePub }), (e) => e.code === 'NO_SUCH_MEMBER', 'a link is made for a member the founder can name: W is out');
  assert.equal(F.devices().length, 6);
});

test('4. the record survives closing and reopening the founder\'s space', async () => {
  const t = await tree('prune-4'), { F, X, W, Y2, Y, Z, V, U, all, name, fb } = t;
  const before = t.told(); F.close();
  const F2 = await open({ name }, fb);
  assert.deepEqual(t.told(F2), before, 'the same hands are named after the founder came back');
  await sync([F2, X, W, Y2, Y, Z, V, U]);
  const r = await AP.prunePerson(F2, X.devicePub);
  assert.deepEqual([...r.pruned].sort(), pubs(X, Y, Y2, Z, V, U)); assert.deepEqual(live(F2), pubs(W));
});

test('5. who let a device in survives an earlier removal, which re-grants every kept device from the root', async () => {
  const t = await tree('prune-5'), { F, X, W, Y2, Y, Z, V, U, all, routes, name, join } = t;
  const T = await join(await F.share({ routes })); await sync([F, ...all.slice(1), T]);
  const everyone = [...all, T];
  await F.removeDevices([T.devicePub]); await catchUp(everyone); await catchUp(everyone);
  assert.deepEqual(live(F), pubs(X, W, Y2, Y, Z, V, U));
  assert.ok(F.devices().every((d) => d.ready), 'every one that stayed can take a key again');
  assert.deepEqual(t.told(), { X: ['F'], W: ['F'], Y2: ['F'], Y: ['X'], Z: ['X'], V: ['Y'], U: ['Y2'] }, 'the grants are now the root\'s own and name no link, and the record still says whose each device is');
  const r = await AP.prunePerson(F, X.devicePub);
  assert.deepEqual([...r.pruned].sort(), pubs(X, Y, Y2, Z, V, U)); assert.deepEqual(live(F), pubs(W));
  assert.deepEqual(r.unattributed, []);
});

test('6. a device whose entry cannot be traced is named, not guessed at: the record lost, the branch is not cut', async () => {
  const t = await tree('prune-6'), { F, X, W, Y2, Y, Z, V, U, all, routes, name, join, fb } = t;
  const T = await join(await F.share({ routes })); await sync([...all, T]);
  await F.removeDevices([T.devicePub]); await catchUp([...all, T]);
  // a pocket that was pruned before the record existed: the kept devices hold the root's own grants and nothing says which link each came through
  const saved = JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))); delete saved.sponsors;
  await F._store.putSecret('share', new TextEncoder().encode(JSON.stringify(saved))); F.close();
  const F2 = await open({ name }, fb); await sync([F2, X, W, Y2, Y, Z, V, U]);
  assert.ok(F2.lineage().every((l) => l.known === false && l.sponsors.length === 0), 'every device is said to be untraceable');
  const r = await AP.prunePerson(F2, X.devicePub);
  assert.deepEqual(r.pruned, [X.devicePub], 'X alone: with nothing to go on, who X let in is not guessed');
  assert.deepEqual([...r.unattributed].sort(), pubs(W, Y2, Y, Z, V, U), 'and the ones that may have come in through X are named so the founder can look');
});

test('7. a device that entered through a link minted from the link (a sub-link) is still the link\'s sponsor\'s', async () => {
  const { F, X, Y, W, Z, all, routes, name, linkX, join } = await tree('prune-7');
  const j = parseJoin(linkX), K = I.keyFromSeed(A.parseInvite(j.invite).seed);
  const sub = A.createInvite(Y._handle, K, { scope: '*', rights: ['read', 'write'], writer: 'guest.*' });   // Y, holding X's link, makes a link of its own from it
  await Y.settle(); await sync(all);
  const S = await join(joinLink({ ...j, invite: sub.link })); await sync([...all, S]);
  const row = F.lineage().find((l) => l.pub === S.devicePub);
  assert.ok(row, 'the founder sees the device that came in by the sub-link'); assert.deepEqual(row.sponsors, [X.devicePub], 'it is traced up to the link the founder made, and that link is X\'s');
  await AP.prunePerson(F, X.devicePub);
  assert.ok(!live(F).includes(S.devicePub) && !live(F).includes(Z.devicePub) && live(F).includes(W.devicePub));
});

test('8. turning sharing off withdraws the links made for members as it does the others: those who came in by them stop counting, and what a holder of one writes is not accepted', async () => {
  const { F, Y, Z, V, all, linkX, join } = await tree('prune-8');
  assert.equal(live(F).length, 7);
  await F.unshare(); await sync(all);
  assert.deepEqual(live(F), [], 'every link is withdrawn, the ones for members too, so nobody who came in by any of them counts');
  const forged = await join(linkX); write(forged, 'forged'); write(Y, 'Y after'); write(Z, 'Z after'); write(V, 'V after'); await sync([forged, F, Y, Z, V]);
  for (const n of ['forged', 'Y after', 'Z after', 'V after']) assert.ok(!names(F).includes(n), `${n} is not accepted`);
});

test('9. the founder\'s own node is never a person to prune, and no path of the same person runs through it', async () => {
  const { F, X, W, Y2, Y, Z, V, U, all } = await tree('prune-9');
  pair(F, X); pair(F, W); await sync(all);   // the founder's device paired with two guests (say the founder's own second devices): both are "the founder's person"
  const r = await AP.prunePerson(F, F.devicePub);
  assert.deepEqual(r.pruned, [], 'naming the founder removes nobody it is paired with');
  const r2 = await AP.prunePerson(F, X.devicePub);
  assert.deepEqual([...r2.pruned].sort(), pubs(X, Y, Y2, Z, V, U), 'X is paired with the founder, which is not a node here, so the founder\'s other pair, W, is not reached through it');
  assert.deepEqual(live(F), pubs(W));
});
