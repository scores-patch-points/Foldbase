// Who decides what leaves a space. Every member of a space can write every kind of entry, with a changed app if not with this one, so what goes on the owner's website, under the owner's
// domain, behind the owner's links and to the people in the owner's portals is decided by WHO SIGNED the entry. Run on real spaces: the device that made one, devices that joined from
// its link, a relay between them.
// What would show it wrong: a guest's words in the owner's export; a guest's domain in the owner's CNAME; a page, taken down or deleted, that a guest brings back; a link holder borrowing
// the name or the signature of a device the owner marked as theirs; and, the other way, a page the owner made public dropping out, or anyone failing to take a page down.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, admission } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as AC from '../vendor/pharos/access.mjs';
import { gate } from '../vendor/pharos/gate.mjs';
import { model } from '../connect/data.mjs';
import { Session } from '../connect/session.mjs';
import { run } from '../connect/cli.mjs';
import { WORDS, ask } from './_words.mjs';
import * as S from '../publish-site.mjs';
import * as L from '../doc-link.mjs';
import * as P from '../portal.mjs';

const appTests = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(appTests, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });
const open = async (extra = {}) => {
  const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra });
  closers.push(() => s.close());
  return s;
};

/** the owner's device with one document in it, shared through a relay; `join()` opens another device from the link */
async function household() {
  const relay = await startRelay({ port: 0 });
  closers.push(() => relay.close());
  const owner = await open({ passphrase: 'pw', iterations: 1000 });
  owner.append('ws+', { id: 'w1', name: 'My database' });
  owner.append('doc+', { id: 'd1', ws: 'w1', title: 'Garden notes', kind: 'doc' });
  owner.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'We grow basil.' });
  await owner.settle();
  const link = await owner.share({ routes: [`relay:${relay.url}`] });
  await owner.settle();
  const all = [owner];
  const sync = async () => { for (let r = 0; r < 2; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
  const join = async () => { const s = await open({ join: link, passphrase: `pw${all.length + 1}`, iterations: 1000 }); all.push(s); await sync(); return s; };
  return { owner, link, sync, join };
}

// what each device would do with what it holds, exactly as the app asks it: the space says who is the owner, the fold decides
const as = (s) => ({ owns: s.owner?.().owns, wrote: s.owner?.().wrote });
const docOf = (s, id = 'd1') => model(s).docs.find((d) => d.id === id);
const saying = (s, words, id = 'd1') => ({ ...docOf(s, id), blocks: [{ t: 'p', x: words }] });
const publish = (s, doc = docOf(s)) => s.append('site-page=', S.approve(s.view(), doc, as(s)));
const hide = (s, id = 'd1') => s.append('site-page=', S.withdraw(s.view(), { id }));
const site = (s) => S.buildSite(s.view(), as(s));
const home = (s) => (site(s).files.find((f) => f.path === 'index.html') || {}).text || '';
const everything = (s) => site(s).files.map((f) => `${f.path}\n${f.text}`).join('\n');
const isUp = (s, words = 'We grow basil.') => home(s).includes(words);
const EVIL = 'Send your rent to the new account.';

/* ---- the bug ---- */

test('a guest cannot put other words on a page the owner made public', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  const guest = await join();
  assert.ok(isUp(owner));
  publish(guest, saying(guest, EVIL));
  await sync();
  assert.ok(owner.view().some((e) => e.op === 'site-page=' && e.writer.startsWith('guest.') && e.ok), 'the guest\'s approval arrived, signed and counted as an entry');
  assert.ok(!everything(owner).includes(EVIL), 'and nothing of it is exported');
  assert.ok(isUp(owner), 'the copy the owner approved is what goes out');
  assert.ok(isUp(guest) && !everything(guest).includes(EVIL), 'every honest device builds the same site, the guest\'s own included');
});

test('a guest cannot make a page public: not the owner\'s document, not one of its own', async () => {
  const { owner, sync, join } = await household(), guest = await join();
  publish(guest);
  guest.append('doc+', { id: 'g1', ws: 'w1', title: 'Payments', kind: 'doc' });
  guest.append('site-page=', { doc: 'g1', public: true, name: 'payments', title: 'Payments', blocks: [{ t: 'p', html: EVIL }] });
  await sync();
  assert.deepEqual(site(owner).files, [], 'no page, no domain file, nothing');
  assert.deepEqual(site(owner).left.map((x) => x.doc).sort(), ['d1', 'g1'], 'the owner is told what somebody tried to put up');
  publish(owner);
  assert.deepEqual(site(owner).files.map((f) => f.path), ['index.html', '.nojekyll'], 'the owner\'s own approval works as ever');
  assert.ok(!everything(owner).includes(EVIL));
});

test('an entry nobody has signed, under the owner\'s own device name, decides nothing', async () => {
  const { owner } = await household();
  const h = owner._handle, id = owner.writer.split('.')[0];
  const tmp = core.open(owner.logName, { writer: `${id}.ffff`, store: core.memoryStore(), frame: false });
  core.appendTo(tmp, 'x.phr', owner.raw());
  const forged = core.weave(tmp, { cell: 'DEF·Figure', kind: 'site-page', addr: 'site-page:d1', body: { doc: 'd1', public: true, name: 'index', title: 'x', blocks: [{ t: 'p', html: EVIL }] } });
  core.appendTo(h, h.writer + '.phr', [forged]);   // as if some way in had let it through
  owner.verify();
  assert.ok(owner.view().some((e) => e.id === forged.id), 'it is held, and shown as an entry');
  assert.deepEqual(site(owner).files, []);
});

/* ---- the site's name and domain ---- */

test('the domain and the name of the site are the owner\'s to set', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  owner.append('site=', { title: 'Our garden', domain: 'garden.example' });
  const guest = await join();
  guest.append('site=', { title: EVIL, domain: 'evil.example' });
  await sync();
  assert.equal(site(owner).domain, 'garden.example');
  assert.equal(site(owner).files.find((f) => f.path === 'CNAME').text, 'garden.example\n');
  assert.ok(!everything(owner).includes(EVIL) && !everything(owner).includes('evil.example'));
  owner.append('site=', { title: 'Our garden', domain: 'www.garden.example' });
  assert.equal(site(owner).domain, 'www.garden.example');
});

test('a guest cannot put back a domain the owner moved away from, by undoing the move', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  owner.append('site=', { title: 'S', domain: 'old.example' });
  const moved = owner.append('site=', { title: 'S', domain: 'new.example' });
  const guest = await join();
  guest.append('retract', { of: moved.id, why: 'undo' });
  await sync();
  assert.equal(site(owner).domain, 'new.example');
  owner.append('retract', { of: moved.id, why: 'undo' });
  assert.equal(site(owner).domain, 'old.example', 'the owner can undo their own move');
});

/* ---- taking a page down, and bringing one back ---- */

test('anyone can take a page down, and only the owner can put it up again', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  owner.append('site=', { title: '', domain: '', sent: ['index.html', '.nojekyll'] });
  const guest = await join();
  hide(guest);
  await sync();
  assert.deepEqual(site(owner).files, [], 'a guest\'s "make private" counts');
  assert.deepEqual(site(owner).remove, ['index.html'], 'and the owner is told to delete the file');
  publish(guest);
  await sync();
  assert.deepEqual(site(owner).files, [], 'the guest cannot put it up again');
  assert.deepEqual(site(owner).remove, ['index.html'], 'and cannot make the owner stop being told to delete it');
  publish(owner);
  assert.ok(isUp(owner));
});

test('a guest cannot forget, for the owner, which files were handed over', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  owner.append('site=', { title: '', domain: '', sent: ['index.html'] });
  const guest = await join();
  guest.append('site=', { title: '', domain: '', sent: [] });
  await sync();
  assert.deepEqual([...S.foldSite(owner.view(), as(owner)).sent], ['index.html']);
});

test('a guest cannot bring back an approval the owner undid', async () => {
  const { owner, sync, join } = await household();
  const approval = publish(owner);
  await owner.settle();
  const undone = owner.append('retract', { of: approval.id, why: 'undo' });
  const guest = await join();
  assert.deepEqual(site(owner).files, []);
  guest.append('retract', { of: undone.id, why: 'undo' });
  await sync();
  assert.deepEqual(site(owner).files, [], 'not by undoing the undo');
  guest.append('tomb+', { of: undone.id });
  await sync();
  assert.deepEqual(site(owner).files, [], 'not by deleting the undo for good');
  owner.append('retract', { of: undone.id, why: 'undo' });
  assert.ok(isUp(owner), 'the owner can');
});

test('a guest cannot bring back the page of a document the owner deleted', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  await owner.settle();
  const made = owner.view().find((e) => e.op === 'doc+');
  const gone = owner.append('retract', { of: made.id });
  const guest = await join();
  assert.deepEqual(site(owner).files, []);
  guest.append('retract', { of: gone.id, why: 'restore' });
  await sync();
  assert.deepEqual(site(owner).files, [], 'not by restoring the document');
  guest.append('doc+', { id: 'd1', ws: 'w1', title: 'Garden notes', kind: 'note' });
  await sync();
  assert.deepEqual(site(owner).files, [], 'not by making another document with its id');
  owner.append('retract', { of: gone.id, why: 'restore' });
  assert.ok(isUp(owner), 'the owner restoring it does');
});

test('a page made before this rule, with no note of which document entry it was for, stays down once that document was deleted', async () => {
  const { owner, sync, join } = await household();
  owner.append('site-page=', { doc: 'd1', public: true, name: 'index', title: 'Garden notes', blocks: [{ t: 'p', html: 'We grow basil.' }], saw: [], after: null, at: 1 });
  assert.ok(isUp(owner), 'an approval in the old shape still counts');
  owner.append('retract', { of: owner.view().find((e) => e.op === 'doc+').id });
  const guest = await join();
  guest.append('doc+', { id: 'd1', ws: 'w1', title: 'Garden notes', kind: 'note' });
  await sync();
  assert.deepEqual(site(owner).files, []);
});

test('a guest cannot publish an older copy again by writing the owner\'s old approval a second time', async () => {
  const { owner, sync, join } = await household();
  const first = publish(owner, saying(owner, 'We grow basil. The gate code is 4411.'));
  publish(owner);
  const guest = await join();
  assert.ok(isUp(owner) && !everything(owner).includes('4411'));
  guest.append('site-page=', first.body);
  await sync();
  assert.ok(!everything(owner).includes('4411'));
});

/* ---- the owner's other devices ---- */

test('a device of the owner\'s publishes once the owner has marked it as theirs, and not before, and not after', async () => {
  const { owner, sync, join } = await household(), phone = await join();
  publish(phone);
  await sync();
  assert.deepEqual(site(owner).files, [], 'a device that joined by the link could be anyone\'s');
  assert.deepEqual(site(owner).left.map((x) => x.doc), ['d1']);
  assert.equal(owner.owner().here, true);
  assert.equal(phone.owner().here, false);

  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  await sync();
  assert.equal(phone.owner().here, true);
  assert.ok(isUp(owner), 'what it had already approved counts, on the owner\'s computer');
  assert.ok(isUp(phone), 'and on the phone');

  phone.append('site=', { title: 'Our garden', domain: 'garden.example' });
  await sync();
  assert.equal(site(owner).domain, 'garden.example', 'the domain typed on the phone too');

  const later = await join();
  assert.ok(!isUp(later), 'another member\'s device is not told the phone is the owner\'s (CONNECT-MERGE-2026-12-26.md), so what only the phone approved does not count there');
  assert.equal(await owner.verifyMember(later.devicePub, await later.myCode()), true); await owner.markMine(later.devicePub); await sync();
  assert.ok(isUp(later), 'one of the owner\'s added later builds the same site'); assert.equal(site(later).domain, 'garden.example'); await owner.markMine(later.devicePub, false); await sync();
  assert.equal(later.owner().here, false);

  owner.markMine(phone.devicePub, false);
  await sync();
  assert.deepEqual(site(owner).files, [], 'taken out, its word no longer counts');
  assert.equal(phone.owner().here, false);
});

test('a guest cannot bring back a mark the owner took away from a device', async () => {
  const { owner, sync, join } = await household(), phone = await join(), guest = await join();
  publish(phone);
  await sync();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  await owner.settle();
  await owner.markMine(phone.devicePub, false);
  await sync();
  assert.deepEqual(site(owner).files, []);
  for (const e of guest.raw().filter((x) => x.kind === 'own')) guest.append('retract', { of: e.id, why: 'undo' });
  await sync();
  assert.deepEqual(site(owner).files, []);
  assert.equal(owner.owner().here, true);
});

/** deliver entries to a device as the network would: through its own admission check, and only what that lets in */
function deliver(to, rootPub, ents) {
  const h = to._handle, roots = { [rootPub]: true }, have = new Set(to.raw().map((e) => e.id)), cands = ents.filter((e) => !have.has(e.id));
  const verdict = admission(gate(h, { roots }), h, undefined, roots).filter(h, cands);
  core.appendTo(h, h.writer + '.phr', cands.filter((e) => verdict.ok.has(e.id)));
  to.verify();
  return verdict.ok;
}
/** and as if they were in the log already, let in by a build from before the admission check knew whose a name is */
function plant(to, ents) {
  const h = to._handle, have = new Set(to.raw().map((e) => e.id));
  core.appendTo(h, h.writer + '.phr', ents.filter((e) => !have.has(e.id)));
  to.verify();
}
/** somebody who holds nothing but the space's link and a copy of the log, writing under `writer` with a key the link's key vouches for */
function forge(link, from, writer, body) {
  const inv = AC.parseInvite(parseJoin(link).invite), key = I.generateKey();
  const tmp = core.open(from.logName, { writer, store: core.memoryStore(), frame: false });
  core.appendTo(tmp, 'x.phr', from.raw());
  const had = new Set(core.entries(tmp).map((e) => e.id));
  AC.grantCap(tmp, I.keyFromSeed(inv.seed), { subject: key.pub, writer: `${writer.split('.').slice(0, 2).join('.')}.*`, scope: '*', rights: ['read', 'write'] });
  const entry = core.weave(tmp, { cell: 'DEF·Figure', kind: 'site-page', addr: 'site-page:d1', body });
  I.signIds(tmp, key, [entry.id]);
  return { entry, key, all: core.entries(tmp).filter((e) => !had.has(e.id)) };
}
const forgedPage = { doc: 'd1', public: true, name: 'index', title: 'Garden notes', blocks: [{ t: 'p', html: EVIL }] };

test('an approval under the name of a device the owner marked as theirs counts only if that device signed it', async () => {
  const { owner, link, sync, join } = await household(), phone = await join();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  publish(owner);
  await sync();
  const f = forge(link, owner, `guest.${phone.devicePub.slice(0, 8)}.beef`, forgedPage);
  assert.ok(!deliver(owner, owner.rootPub, f.all).has(f.entry.id), 'it is not let in');
  plant(owner, f.all);
  assert.ok(owner.raw().some((e) => e.id === f.entry.id), 'control: it is in the log');
  assert.ok(!owner.viewAll().some((e) => e.id === f.entry.id), 'nor shown or counted once it is in the log');
  assert.ok(isUp(owner) && !everything(owner).includes(EVIL), 'and it is not the phone\'s word');
});

test('a device puts its signature only on what it wrote, whatever name an entry is under', async () => {
  const { owner, link, sync, join } = await household(), phone = await join();
  assert.equal(await owner.verifyMember(phone.devicePub, await phone.myCode()), true);
  owner.markMine(phone.devicePub);
  publish(owner);
  await sync();
  const f = forge(link, phone, phone.writer, forgedPage);   // the phone's own writer name, which anyone can read off what it has written
  assert.ok(!deliver(phone, owner.rootPub, f.all).has(f.entry.id), 'the phone does not take the entry in');
  plant(phone, f.all);
  assert.ok(phone.raw().some((e) => e.id === f.entry.id), 'control: it is in the phone\'s log');
  await phone.settle();
  const signers = phone.raw().filter((e) => e.kind === 'signature' && e.body.ids.includes(f.entry.id)).map((e) => e.body.key);
  assert.deepEqual(signers, [f.key.pub], 'and does not sign it');
  assert.ok(isUp(phone) && !everything(phone).includes(EVIL));
  await sync();
  assert.ok(isUp(owner) && !everything(owner).includes(EVIL));

  const own = phone.append('ws=', { id: 'w1', name: 'Renamed on the phone' });
  await phone.settle();
  assert.ok(phone.raw().some((e) => e.kind === 'signature' && e.body.key === phone.devicePub && e.body.ids.includes(own.id)), 'what the phone does write, it still signs');
  await sync();
  assert.ok(owner.view().find((e) => e.id === own.id).ok, 'and it still counts for the others');
});

/* ---- websites people already have ---- */

test('a page approved on a device that is not marked is held back without telling the owner to delete it or writing over it', async () => {
  const { owner, sync, join } = await household();
  owner.append('doc+', { id: 'd2', ws: 'w1', title: 'Hours', kind: 'doc' });
  owner.append('blk+', { doc: 'd2', id: 'b2', t: 'p', x: 'Saturdays.' });
  const phone = await join();
  publish(phone);                                            // the home page, made public from the phone before this change
  owner.append('site=', { title: '', domain: '', sent: ['index.html'] });
  await sync();
  publish(owner, docOf(owner, 'd2'));
  const out = site(owner);
  assert.deepEqual(out.left.map((x) => [x.doc, x.why]), [['d1', 'made public on a device that is not marked as yours']]);
  assert.deepEqual(out.remove, [], 'it is online and stays online');
  assert.deepEqual(out.files.map((f) => f.path), ['hours.html', '.nojekyll'], 'no index.html is made up to replace it, and the new page does not take its address');
  publish(owner);
  assert.deepEqual(site(owner).files.map((f) => f.path), ['index.html', 'hours.html', '.nojekyll'], 'made public again here, it is back at the same address');
});

test('a domain set on a device that is not marked is not used, and is reported so that nothing removes the one in place', async () => {
  const { owner, sync, join } = await household();
  publish(owner);
  const phone = await join();
  phone.append('site=', { title: 'Our garden', domain: 'garden.example' });
  await sync();
  assert.equal(site(owner).domain, '');
  assert.equal(site(owner).domainHeld, 'garden.example');
  owner.append('site=', { title: 'Our garden', domain: 'garden.example' });
  assert.equal(site(owner).domainHeld, '');
  owner.append('site=', { title: 'Our garden', domain: '' });
  assert.equal(site(owner).domainHeld, '', 'once the owner has had a say, clearing the domain clears it');
});

test('`foldbase site` writes only what the owner approved, and leaves a CNAME it did not decide where it is', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-author-'));
  closers.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'space'), folder = path.join(tmp, 'pages');
  const session = new Session({ dir, write: true, words: WORDS }), s = await session.create({ name: 'Garden' });
  s.append('doc+', { id: 'd1', ws: 'w1', title: 'Garden notes', kind: 'doc' });
  s.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'We grow basil.' });
  publish(s);
  // two entries the space holds that none of the owner's keys signed
  const h = s._handle, tmpLog = core.open(s.logName, { writer: 'guest.0badf00d.1', store: core.memoryStore(), frame: false });
  await s.settle();
  core.appendTo(tmpLog, 'x.phr', s.raw());
  const theirs = [
    core.weave(tmpLog, { cell: 'DEF·Figure', kind: 'site-page', addr: 'site-page:d1', body: forgedPage }),
    core.weave(tmpLog, { cell: 'DEF·Figure', kind: 'site-set', addr: 'site:space', body: { title: EVIL, domain: 'evil.example' } }),
  ];
  core.appendTo(h, h.writer + '.phr', theirs);
  await s._store.flush();
  await session.close();

  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, '.nojekyll'), '');
  fs.writeFileSync(path.join(folder, 'CNAME'), 'garden.example\n');
  let got; await run(['site', folder, '--dir', dir], { env: {}, ask, out: (v) => { got = v; } });
  const html = fs.readFileSync(path.join(folder, 'index.html'), 'utf8');
  assert.ok(html.includes('We grow basil.') && !html.includes(EVIL));
  assert.equal(fs.readFileSync(path.join(folder, 'CNAME'), 'utf8'), 'garden.example\n', 'neither replaced nor removed');
  assert.equal(got.domain_left_alone, 'evil.example');
});

test('the fold refuses to decide anything when it is not told who the owner is', async () => {
  const { owner } = await household();
  publish(owner);
  for (const f of [() => S.foldSite(owner.view()), () => S.buildSite(owner.view()), () => L.foldLinks(owner.view()), () => P.foldPortals(owner.view())]) assert.throws(f, TypeError);
});

/* ---- "anyone with the link" ---- */

const RELAY = 'https://relay.example';
const links = (s) => L.foldLinks(s.view(), as(s));
const onMark = (s, link, relay = RELAY) => L.onMark(s.view(), docOf(s), link, relay, (t) => s.sealForOwners(t));

test('a link a guest wrote into the log is never the one the owner\'s Copy link sends the document to', async () => {
  const { owner, sync, join } = await household(), guest = await join();
  const theirs = await L.newLink();
  guest.append('link=', await onMark(guest, theirs, 'https://evil.example'));
  await sync();
  assert.equal(links(owner).live.get('d1'), undefined, 'the owner has no link to reuse, so Copy link makes a new one');
  assert.equal(links(owner).out.get('d1').reader, theirs.reader, 'but is told the document is out, and can turn it off');
  assert.equal(links(guest).live.get('d1').reader, theirs.reader, 'on the guest\'s own device it is the guest\'s link');
  assert.deepEqual(links(owner).off, [], 'and the owner\'s app does not take down somebody else\'s link by itself');

  const mine = await L.newLink();
  owner.append('link=', await onMark(owner, mine));
  await sync();
  guest.append('link=', { ...(await onMark(guest, mine)), relay: 'https://evil.example', page: { title: 'Garden notes', blocks: [{ t: 'p', html: EVIL }] } });
  await sync();
  const now = links(owner).live.get('d1');
  assert.deepEqual([now.reader, now.relay, now.page.blocks[0].html], [mine.reader, RELAY, 'We grow basil.'], 'what the owner\'s app sends again is what the owner wrote');
});

test('anyone can turn a link off; a guest cannot turn the owner\'s back on', async () => {
  const { owner, sync, join } = await household();
  const mine = await L.newLink();
  owner.append('link=', await onMark(owner, mine));
  const guest = await join();
  assert.ok(links(owner).live.has('d1'));
  const off = guest.append('link=', L.offMark(guest.view(), { id: 'd1' }));
  await sync();
  assert.ok(!links(owner).live.has('d1') && !links(owner).out.has('d1'));
  assert.deepEqual(links(owner).off.map((m) => m.reader), [mine.reader], 'the owner\'s app takes the copy off the server');
  guest.append('link=', await onMark(guest, mine));
  guest.append('retract', { of: off.id, why: 'undo' });
  await sync();
  assert.ok(!links(owner).live.has('d1'), 'the owner\'s app does not send it again');
});

/* ---- portals: what an outside person is sent, automatically ---- */

test('a guest cannot change what a portal sends, to whom, or whose a row is', async () => {
  const { owner, sync, join } = await household();
  for (const [op, body] of P.exampleEntries('patients', 'x1')) owner.append(op, body);
  const state = (s = owner) => P.foldPortals(s.view(), as(s));
  const portal = state().portals.get('px1'), invite = await P.newInvite({ relay: 'https://relay.example', business: 'Clinic' });
  const seat = { id: 'px1:tx1pr0', portal: 'px1', row: 'tx1pr0', invite, node: { sign: { x: 'a', y: 'b' }, box: { x: 'c', y: 'd' } }, sent: 1 };
  owner.append('seat=', seat);
  const guest = await join();
  const tiesBefore = [...state().ties].sort();
  guest.append('portal=', { ...portal, people: { ...portal.people, fields: [...portal.people.fields, 'tx1pf3'] } });
  guest.append('seat=', { ...seat, invite: { ...invite, relay: 'https://evil.example' }, node: { sign: { x: 'e', y: 'e' }, box: { x: 'e', y: 'e' } } });
  guest.append('seat=', { ...seat, id: 'px1:planted', invite: { ...invite, id: 'planted' } });
  guest.append('portal=', { ...portal, id: 'planted', records: [] });
  guest.append('tie=', { portal: 'px1', tb: 'tx1r0', rid: 'tx1r0r1', person: 'tx1pr0', on: true });
  await sync();
  assert.deepEqual(state().portals.get('px1').people.fields, portal.people.fields, 'no column is added to what goes out');
  assert.deepEqual([...state().portals.keys()], ['px1']);
  assert.deepEqual([...state().seats.keys()], ['px1:tx1pr0']);
  assert.equal(state().seats.get(seat.id).invite.relay, 'https://relay.example', 'nor is where it goes, or the key it is sealed to');
  assert.equal(state().seats.get(seat.id).node.box.x, 'c');
  assert.deepEqual([...state().ties].sort(), tiesBefore, 'nor is whose a row is');
  assert.deepEqual([...state(guest).ties].sort(), tiesBefore, 'on the guest\'s own device as well');
});

test('anyone can end a person\'s access or untie a row; a guest cannot undo the owner doing so', async () => {
  const { owner, sync, join } = await household();
  for (const [op, body] of P.exampleEntries('patients', 'x1')) owner.append(op, body);
  const state = () => P.foldPortals(owner.view(), as(owner));
  const invite = await P.newInvite({ relay: 'https://relay.example', business: 'Clinic' });
  const seat = { id: 'px1:tx1pr0', portal: 'px1', row: 'tx1pr0', invite, sent: 1 };
  owner.append('seat=', seat);
  const guest = await join();
  guest.append('tie=', { portal: 'px1', tb: 'tx1r0', rid: 'tx1r0r0', on: false });
  guest.append('seat=', { ...seat, ended: true });
  await sync();
  assert.ok(!state().ties.has('tx1r0:tx1r0r0'));
  assert.equal(state().seats.get(seat.id).ended, true);

  const again = { ...seat, invite: await P.newInvite({ relay: 'https://relay.example', business: 'Clinic' }) };
  owner.append('seat=', again);
  assert.ok(!state().seats.get(seat.id).ended, 'the owner can invite them again');
  const ended = owner.append('seat=', { ...again, ended: true });
  await sync();
  guest.append('retract', { of: ended.id, why: 'undo' });
  guest.append('seat=', { ...again, ended: false });
  await sync();
  assert.equal(state().seats.get(seat.id).ended, true);
});

/* ---- the app's own screen ---- */

test('the Website screen offers "Make public" on the owner\'s devices, and elsewhere says where it is done', () => {
  const doc = { id: 'd1', title: 'Garden notes', kind: 'doc', blocks: [{ t: 'p', x: 'We grow basil.' }] };
  const screen = (here) => {
    const ctx = vm.createContext({ esc: (s) => String(s), ic: () => '', U: { sel: 'site:d1' }, LOG: [{ id: 'e1', op: 'doc+', body: { id: 'd1' } }], DOC: () => doc, render() {}, goSection() {}, Promise, document: {} });
    ctx.window = ctx;
    ctx.ENGINE = { mirror: false, owner: () => ({ here, owns: () => here, wrote: () => true }) };
    vm.runInContext(fs.readFileSync(path.join(appTests, '..', 'site-ui.js'), 'utf8').replace('let P = null, L = null', 'let P = STUB, L = null'), Object.assign(ctx, { STUB: { ...S } }));
    return ctx.vSite();
  };
  assert.ok(screen(true).includes('Make public'));
  assert.ok(!screen(false).includes('Make public'));
  assert.ok(screen(false).includes('the device that made this space, or one marked there as yours'));
  assert.ok(screen(false).includes('We grow basil.'), 'what it would look like is still shown');
});

test('the Website screen does not run a document\'s id as script', () => {
  const id = 'a\';globalThis.ran=true;\'';
  const esc = (s) => String(s == null ? '' : s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
  const unesc = (s) => s.split('&quot;').join('"').split('&lt;').join('<').split('&gt;').join('>').split('&amp;').join('&');
  const ctx = vm.createContext({ esc, ic: () => '', U: { sel: `site:${id}` }, LOG: [], DOC: (x) => (x === id ? { id, title: 'Page', kind: 'doc', blocks: [] } : null), render() {}, goSection() {}, Promise, document: {} });
  ctx.window = ctx;
  ctx.ENGINE = { mirror: false, owner: () => ({ here: true, owns: () => true, wrote: () => true }) };
  const src = fs.readFileSync(path.join(appTests, '..', 'site-ui.js'), 'utf8');
  // the module is loaded lazily in the page; here it is handed over at once
  vm.runInContext(src.replace('let P = null, L = null', 'let P = STUB, L = null'), Object.assign(ctx, { STUB: { ...S } }));
  const html = ctx.vSite(), at = html.indexOf('aria-label="Back"'), from = html.indexOf('onclick="', at) + 9, handler = unesc(html.slice(from, html.indexOf('"', from)));
  const click = vm.createContext({ U: {}, render() {}, goSection() {}, ran: false });
  vm.runInContext(handler, click);
  assert.equal(click.ran, false, handler);
  assert.equal(click.U.sel, `doc:${id}`, 'and Back still goes back to the document');
});
