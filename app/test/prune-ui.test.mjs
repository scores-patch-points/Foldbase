// The founder's screen for cutting a person off: the words (prune-ui.mjs), the preview that must equal what `prune` then does (account-pockets.mjs `previewOf`, `prunePreview`, `prunePersonChecked`), and the hook in
// the network window's member rows (network-ui.mjs `peopleHtml`). The page's own wiring is in witness-prune-wiring.test.mjs.
//
// What would show it wrong, each with a positive control first: a preview that leaves out the person's other device (kin), a device let in by a link made for someone who goes, or a device that goes only because
// it cannot be given a new key; a preview that is not what `prune` removes; a preview that changes something; a list of the devices that stay that drops the ones nothing can place; a cut that goes ahead after the
// list changed; a sentence with a technical word or a promise in it; a button on a row of a window that is not the founder's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, joinLink, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as H from '../hyphae/index.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as AP from '../keys/con-figure/account-pockets.mjs';
import * as PUI from '../prune-ui.mjs';
import { JARGON, peopleHtml, detailsHtml } from '../network-ui.mjs';
import { PROMISES } from '../rules-ui.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (o = {}, b = mk()) => { const s = await openSpace({ name: 'home', ...b, cells, autosync: false, syncMs: 3_600_000, ...o }); opened.push(s); return s; };
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const live = (F) => F.devices().map((d) => d.pub).sort();
const pubs = (...s) => s.map((x) => x.devicePub).sort();
const pair = (elder, younger) => elder.append('acct-pair+', H.completePair(H.halfPair({ elder: elder.devicePub, younger: younger.devicePub, sigYounger: younger.signStatement(H.pairText(elder.devicePub, younger.devicePub)) }), elder.signStatement(H.pairText(elder.devicePub, younger.devicePub))));
const rx = (bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i');   // regex-ok: a lint of our own fixed copy, not a reading of anyone's words

/** the tree of prune.test.mjs: X's link given to Y and Z, W by the founder's own link, Y's second device Y2 (paired), V by a link made for Y, U by one made for Y2 */
async function tree(name, fb = mk()) {
  relay ||= await startRelay({ port: 0 });
  const routes = [`relay:${relay.url}`], F = await open({ name }, fb); F.append('ws+', { id: 'start', name: 'start' });
  const own = await F.share({ routes }), join = (link) => open({ name, join: link });
  const X = await join(own), W = await join(own), Y2 = await join(own); await sync([F, X, W, Y2]);
  const linkX = await F.sponsorLink({ routes, for: X.devicePub });
  const Y = await join(linkX), Z = await join(linkX); await sync([F, X, W, Y2, Y, Z]);
  pair(Y, Y2); await sync([F, X, W, Y2, Y, Z]);
  const V = await join(await F.sponsorLink({ routes, for: Y.devicePub })), U = await join(await F.sponsorLink({ routes, for: Y2.devicePub }));
  const all = [F, X, W, Y2, Y, Z, V, U]; await sync(all);
  return { F, X, W, Y2, Y, Z, V, U, all, routes, join, name, fb };
}

test('1. every sentence a person can read here avoids the technical words and promises nothing about anonymity, safety or security; and the lint can fail', () => {
  const words = PUI.allWords(); assert.ok(words.length >= 25, `there is copy to check: ${words.length}`);
  for (const s of words) {
    for (const bad of JARGON) assert.ok(!rx(bad).test(s), `"${bad}" in: ${s}`);
    for (const bad of PROMISES) assert.ok(!rx(bad).test(s), `a promise ("${bad}") in: ${s}`);
    assert.ok(s.trim().length > 0 && !/undefined|\[object|NaN/.test(s), s);   // regex-ok: a lint of our own copy
  }
  assert.ok(JARGON.some((bad) => rx(bad).test('Cut off the route and the key.')), 'positive control: a technical word is found');
  assert.ok(PROMISES.some((bad) => rx(bad).test('They can no longer reach you: you are safe.')), 'positive control: a promise is found');
  assert.ok(words.some((s) => s.includes('cannot be undone')), 'it says so, in plain words');
});

test('2. previewOf, on rows alone: the person, their other device, everyone let in by a link made for any of them, and a device that cannot take a new key; not the founder\'s own entrant; and why each goes', () => {
  const dev = (pub, ready = true) => ({ pub, ready }), lin = (pub, sponsors, known = true) => ({ pub, sponsors, known }), kin = new Map([['Y', new Set(['Y2'])], ['Y2', new Set(['Y'])]]);
  const devices = [dev('X'), dev('Y'), dev('Y2'), dev('Z'), dev('W'), dev('N', false), dev('Q')], lineage = [lin('X', [null]), lin('Y', ['X']), lin('Y2', [null]), lin('Z', ['Y2']), lin('W', [null]), lin('N', [], false), lin('Q', [], false)];
  const p = AP.previewOf({ devices, lineage, kin, self: 'F' }, ['X']);
  assert.deepEqual(p.pruned, ['X', 'Y', 'Y2', 'Z'], 'X, Y that X let in, Y2 that is the same person as Y, Z that Y2 let in');
  assert.deepEqual(p.also, ['N'], 'N cannot be given a new key, so it goes with them (removeDevices takes every such device)'); assert.deepEqual(p.go, ['N', 'X', 'Y', 'Y2', 'Z']);
  assert.deepEqual(p.why, { X: 'chosen', Y: 'let-in', Y2: 'same-person', Z: 'let-in', N: 'not-ready' });
  assert.deepEqual(p.unattributed, ['N', 'Q'], 'what the engine calls unattributed: nothing places N and Q'); assert.deepEqual(p.stay, ['Q'], 'but N goes anyway, so only Q is said to stay');
  assert.ok(!p.go.includes('W'), 'the founder\'s own entrant is not reached');
  // whoever came in only on a link made for a device that goes because it cannot take a key, goes too; one that also came in by the founder's link does not
  const more = AP.previewOf({ devices: [...devices, dev('V'), dev('T')], lineage: [...lineage, lin('V', ['N']), lin('T', ['N', null])], kin, self: 'F' }, ['X']);
  assert.deepEqual(more.also, ['N', 'V']); assert.equal(more.why.V, 'let-in');
  // the same rows without what says Y2 is Y\'s: Y2 and Z are not found (what the founder cannot see, it does not guess)
  const alone = AP.previewOf({ devices, lineage, kin: new Map(), self: 'F' }, ['X']); assert.deepEqual(alone.pruned, ['X', 'Y'], 'no pair, no other device');
  // the founder\'s own key is never a person to cut, and a person who is gone still counts as a sponsor
  assert.deepEqual(AP.previewOf({ devices, lineage, kin, self: 'X' }, ['X']).pruned, [], 'naming the founder cuts nobody');
  const gone = AP.previewOf({ devices: devices.filter((d) => d.pub !== 'X'), lineage: lineage.filter((l) => l.pub !== 'X'), kin, self: 'F' }, ['X']); assert.deepEqual(gone.pruned, ['Y', 'Y2', 'Z'], 'X was taken out by hand: what X let in is still found'); assert.deepEqual(gone.why.Y, 'let-in');
  assert.deepEqual(AP.previewOf({}, []).go, [], 'nothing, nothing');
});

test('3. THE PREVIEW IS WHAT PRUNE DOES: the same devices removed, the same ones left that nothing can place, and the preview changed nothing', async () => {
  const { F, X, W, Y2, Y, Z, V, U, all } = await tree('pv-3');
  const before = { devices: F.devices(), lineage: F.lineage(), share: JSON.stringify(F.report().share), raw: F.raw().length };
  const pv = AP.prunePreview(F, X.devicePub);
  assert.deepEqual(pv.go, pubs(X, Y, Y2, Z, V, U), 'positive control: the preview is not empty, and names the whole branch');
  assert.deepEqual(pv.stay, [], 'and nothing is left that nothing can place');
  assert.deepEqual(pv.why[Y2.devicePub], 'same-person', 'Y2 is there because the pair says it is Y\'s'); assert.deepEqual(pv.why[V.devicePub], 'let-in');
  assert.deepEqual({ devices: F.devices(), lineage: F.lineage(), share: JSON.stringify(F.report().share), raw: F.raw().length }, before, 'looking changed nothing: not a device, not the record, not the key, not one entry');
  const had = new Set(live(F)), r = await AP.prunePerson(F, X.devicePub), left = new Set(live(F));
  const removed = [...had].filter((p) => !left.has(p)).sort();
  assert.deepEqual(removed, pv.go, 'what was shown is what was removed');
  assert.deepEqual([...r.pruned].sort(), pv.pruned, 'and prune names the same ones'); assert.deepEqual(r.unattributed, pv.unattributed); assert.deepEqual(live(F), pubs(W), 'W, the founder\'s own entrant, stays');
  await sync(all);
  const again = AP.prunePreview(F, X.devicePub); assert.deepEqual(again.go, [], 'nothing left to cut: the preview says so'); assert.deepEqual((await AP.prunePerson(F, X.devicePub)).pruned, []);
});

test('4. a device that cannot take a new key goes with them, and the preview says so before it happens (the real engine removes it)', async () => {
  const { F, W, Y, all, routes, X } = await tree('pv-4a'), linkX = await F.sponsorLink({ routes, for: X.devicePub });
  // a device an older copy of the app made: it holds a grant by X's link and has not published what a new key is sent to (granted by Y with X's link, as prune.test.mjs 7 does)
  const j = parseJoin(linkX), K = I.keyFromSeed(A.parseInvite(j.invite).seed), old = I.generateKey();
  A.grantCap(Y._handle, K, { subject: old.pub, writer: `guest.${old.pub.slice(0, 8)}.*`, scope: '*', rights: ['read', 'write'] }); await Y.settle(); await sync(all);
  const row = F.devices().find((d) => d.pub === old.pub); assert.ok(row && row.ready === false, 'positive control: it is a device here, and it cannot be given a new key');
  const pv = AP.prunePreview(F, W.devicePub);   // W is nobody's friend: it let in nobody. Cutting it removes the old device too, because removeDevices takes every device that cannot take a key
  assert.deepEqual(pv.pruned, [W.devicePub]); assert.deepEqual(pv.also, [old.pub], 'the preview says the old device goes too'); assert.equal(pv.why[old.pub], 'not-ready');
  const had = new Set(live(F)); const r = await AP.prunePerson(F, W.devicePub); const left = new Set(live(F));
  assert.deepEqual([...had].filter((p) => !left.has(p)).sort(), pv.go, 'and it really does'); assert.equal(r.removed, 2, 'the engine counts both');
});

test('5. the devices that stay although nothing says who let them in are the ones prune names; the others of the person are found only by a pair', async () => {
  const fb = mk(), t = await tree('pv-5', fb), { F, X, W, Y2, Y, Z, V, U, all, routes, join } = t;
  const T = await join(await F.share({ routes })); await sync([...all, T]); await F.removeDevices([T.devicePub]); await sync([...all, T], 3);
  // a pocket pruned before the record existed: the kept devices hold the root's own grants and nothing says which link each came through (prune.test.mjs 6)
  const saved = JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))); delete saved.sponsors; await F._store.putSecret('share', new TextEncoder().encode(JSON.stringify(saved))); F.close();
  const F2 = await open({ name: 'pv-5' }, fb); await sync([F2, X, W, Y2, Y, Z, V, U]);
  assert.ok(F2.lineage().every((l) => l.known === false), 'positive control: nothing can be placed');
  const pv = AP.prunePreview(F2, X.devicePub);
  assert.deepEqual(pv.go, pubs(X), 'with nothing to go on, who X let in is not guessed'); assert.deepEqual(pv.stay, pubs(W, Y2, Y, Z, V, U), 'the ones that may have come in through X are named, so the founder can look');
  const r = await AP.prunePerson(F2, X.devicePub);
  assert.deepEqual([...r.unattributed].sort(), pv.unattributed, 'they are the ones prune names'); assert.deepEqual(live(F2), pubs(W, Y2, Y, Z, V, U), 'and they are still there');
});

test('6. cut only if the list is the one that was shown: a device that came in meanwhile makes it say so, and nothing is removed until it is shown again', async () => {
  const { F, X, W, Y, Z, all, routes, join } = await tree('pv-6');
  const shown = AP.prunePreview(F, X.devicePub), n = live(F).length;
  const late = await join(await F.sponsorLink({ routes, for: X.devicePub })); await sync([...all, late]);
  const r = await AP.prunePersonChecked(F, X.devicePub, shown);
  assert.equal(r.changed, true, 'it came in by X\'s link after the list was shown'); assert.ok(r.preview.go.includes(late.devicePub), 'and the new list has it'); assert.ok(!shown.go.includes(late.devicePub));
  assert.ok(live(F).includes(X.devicePub) && live(F).length === n + 1, 'nothing was removed');
  const ok = await AP.prunePersonChecked(F, X.devicePub, r.preview);
  assert.equal(ok.changed, false); assert.deepEqual([...ok.pruned].sort(), r.preview.pruned, 'the list that was shown again is the list that is cut'); assert.deepEqual(live(F), pubs(W));
  await assert.rejects(AP.prunePersonChecked(Y, Z.devicePub, { go: [] }), (e) => e.code === 'NOT_FOUNDER', 'a guest is refused');
  await assert.rejects(async () => AP.prunePreview(Y, Z.devicePub), (e) => e.code === 'NOT_FOUNDER', 'and cannot look either');
});

test('7. the builders: the list, what stays, and that it cannot be undone, on the sheet before anything is done; nothing to cut offers no button to cut; names are escaped', () => {
  const X = 'a'.repeat(64), Y = 'b'.repeat(64), Q = 'c'.repeat(64), names = { [X]: 'Max', [Y]: '<b>Yo</b> & "Co"', [Q]: 'Quinn' };
  const pv = { node: X, go: [X, Y], pruned: [X, Y], also: [], why: { [X]: 'chosen', [Y]: 'let-in' }, unattributed: [Q], stay: [Q] };
  const html = PUI.previewHtml(pv, { nameOf: (p) => names[p] || '' }), text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');   // regex-ok: reading our own markup
  assert.ok(text.includes(PUI.COPY.previewTitle('Max')) && text.includes(PUI.COPY.goHeading), 'the title and the list');
  assert.ok(text.includes(PUI.COPY.device('Max', 'aaaaaaaa')) && text.includes(PUI.COPY.why.chosen), 'who, with a code to read out, and why'); assert.ok(text.includes(PUI.COPY.why['let-in']));
  assert.ok(text.includes(PUI.COPY.stayHeading) && text.includes(PUI.COPY.device('Quinn', 'cccccccc')) && text.includes(PUI.COPY.stayNote), 'the one nothing can place is named as staying');
  assert.ok(PUI.COPY.limits.every((l) => text.includes(l)) && text.includes('cannot be undone') && text.includes(PUI.COPY.findsOnly), 'it cannot be undone, and what it does not find');
  assert.ok(html.includes(`pruneGo('${X}')`) && html.includes('openNetwork()'), 'a button to cut, and one to keep them');
  assert.ok(!html.includes('<b>Yo</b>') && html.includes('&lt;b&gt;Yo&lt;/b&gt; &amp; &quot;Co&quot;'), 'a name is data, and is escaped');
  const none = PUI.previewHtml({ ...pv, go: [], pruned: [], why: {}, stay: [] }, { nameOf: (p) => names[p] || '' });
  assert.ok(none.includes(PUI.COPY.nothing) && !none.includes('pruneGo('), 'nothing to cut: it says so and offers no cut');
  assert.ok(PUI.previewHtml(pv, { nameOf: (p) => names[p] || '', changed: true }).includes(PUI.COPY.changed), 'a list that changed says so');
  const done = PUI.doneHtml({ removed: 2, kept: 3, pruned: [X, Y], unattributed: [Q] }, { nameOf: (p) => names[p] || '' }); assert.ok(done.includes(PUI.COPY.done(2)) && done.includes(PUI.COPY.doneStay) && done.includes('Quinn'));
  assert.ok(PUI.doneHtml({ removed: 1, pruned: [X], unattributed: [X, Q] }, { nameOf: () => '' }).includes(PUI.COPY.done(1)), 'one is "1 device"');
  const row = PUI.rowHtml({ pub: X }, { canLink: true }), noLink = PUI.rowHtml({ pub: X }, { canLink: false });
  assert.ok(row.includes(`pruneAsk('${X}')`) && row.includes(`memberLink('${X}')`) && noLink.includes('pruneAsk(') && !noLink.includes('memberLink('), 'the link button only when members may have one');
  assert.equal(PUI.cardHtml({ others: 0, canLink: true }), '', 'nobody to cut off: no card'); assert.ok(PUI.cardHtml({ others: 1, canLink: false }).includes(PUI.COPY.linksOff) && PUI.cardHtml({ others: 1, canLink: true }).includes(PUI.COPY.introLinks));
  const link = PUI.linkSheetHtml('Max', 'https://x.test/#join=abc<d>'); assert.ok(link.includes('readonly') && link.includes('abc&lt;d&gt;') && link.includes(PUI.COPY.link.line('Max')) && link.includes(PUI.COPY.link.once));
  assert.equal(PUI.errorText({ code: 'MEMBER_LINKS_OFF' }), PUI.COPY.errors.MEMBER_LINKS_OFF); assert.ok(PUI.errorText({ code: 'X', message: 'it broke' }).endsWith(': it broke')); assert.equal(PUI.errorText(null), PUI.COPY.errors.other);
});

test('8. a row in the network window gets the buttons only in the founder\'s window, never on the person\'s own row or the founder\'s own devices', () => {
  const me = { pub: 'm'.repeat(64), id: 'mmmmmmmm', name: 'Me', self: true }, a = { pub: 'a'.repeat(64), id: 'aaaaaaaa', name: 'Ann', self: false, verified: true }, b = { pub: 'b'.repeat(64), id: 'bbbbbbbb', name: 'Bo', self: false, mine: true };
  const seen = [], extra = (m) => { seen.push(m.pub); return `<i class="X-${m.id}"></i>`; };
  const html = peopleHtml([me, a, b], undefined, { founder: true, extra });
  assert.ok(html.includes('X-aaaaaaaa') && html.includes('X-bbbbbbbb') && !html.includes('X-mmmmmmmm'), 'positive control: the founder\'s rows carry it, one for each of the others and not for this device');
  seen.length = 0; const guest = peopleHtml([me, a, b], undefined, { founder: false, extra }); assert.ok(!guest.includes('X-aaaaaaaa') && seen.length === 0, 'a window that is not the founder\'s never asks for it');
  assert.equal(peopleHtml([me, a], undefined, { founder: true }), peopleHtml([me, a], undefined, { founder: true, extra: null }), 'and with none given the rows are what they were');
  const summary = { ids: { network: 'N', node: 'n', nodeShort: 'n' }, deviceName: 'x', role: 'node', plan: { dot: 'ok', places: [], next: [], headline: 'h', detail: 'd', state: 'ready' }, nodes: [], members: [me, a, b], founder: true, mirror: false };
  assert.ok(detailsHtml(summary, { extra }, undefined).includes('X-aaaaaaaa'), 'the window hands it down'); assert.ok(!detailsHtml({ ...summary, founder: false }, { extra }, undefined).includes('X-aaaaaaaa'), 'and not in a guest\'s');
});
