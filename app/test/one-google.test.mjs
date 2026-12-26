// One Foldbase per Google account (the owner, 26 Dec 2026: "if we login to the same google account we see the same data"). Two devices, each with its own stores, on one stand-in
// mailbox (test/mail-standins.mjs). What would show it wrong: a second device that opens an empty Foldbase of its own, a device's earlier content that the other never sees,
// a second bring-in that copies things again, a new account with two ways in, or a thing deleted on the old one that comes back on the new.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { folderOf, gmailCarrier, newGmailId } from '../gmail-store.mjs';
import { googleShelf, googlePlace, saveWay, waysIn } from '../google-login.mjs';
import { accountWay, chooseWay, whose, bringIn, addCounts, broughtLine } from '../google-one.mjs';
import * as S from './mail-standins.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const servers = [], opened = [];
after(() => { for (const s of opened) s.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } });
const ME = { address: 'me@gmail.com', pass: 'abcdefghijklmnop' };
const mailbox = async () => {
  const g = S.gmailImap(), port = await new Promise((r) => g.server.listen(0, '127.0.0.1', () => { servers.push(g.server); r(g.server.address().port); }));
  const dial = g.dial(port), sameAs = (l) => l.split('?')[0];
  return { g, dial, shelf: () => googleShelf(ME, { dial }), ways: async () => waysIn(googleShelf(ME, { dial }), { sameAs }), size: async (w) => (await googlePlace(w.place, () => ME, { dial, fresh: 0 }).list()).length };
};
/** a device: its own stores, which outlive one engine */
const device = (m) => {
  const stores = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, adapters = { gmail: (id) => gmailCarrier({ auth: () => ME, dial: m.dial, fresh: 0, folder: folderOf(id) }) };
  return { open: async (o = {}) => { const s = await openSpace({ name: 'home', ...stores, cells, autosync: false, adapters, ...o }); opened.push(s); return s; } };
};
let n = 100; const uid = (p) => `${p}q${++n}`;
const titles = (E, kind) => E.view().filter((e) => e.op === 'doc+' && (!kind || e.body.kind === kind)).map((e) => e.body.title).sort();
/** what the page does on sign-in (google-ui.js googleOne): the account's way in, or, with none, this one kept there */
async function signIn(m, E) {
  const ways = await m.ways(), way = await chooseWay(ways.open, m.size);
  if (way) return { way, ways };
  const id = newGmailId(); await E.setGoogle({ id, ...ME }); await E.syncOnce();
  const kept = await saveWay(m.shelf(), { link: await E.ownLink({ refreshable: true }), label: 'My Foldbase', place: id });
  return { kept, ways };
}
const join = async (D, way) => { const E = await D.open({ join: way.link, google: { ...ME, id: way.place } }); await E.syncOnce(); await E.syncOnce(); return E; };
/** a Foldbase with a little of everything, made on one device and never kept in Google */
async function oldContent(E) {
  E.append('ws+', { id: 'w1', name: 'My database' });
  E.append('doc+', { id: 'd101', ws: 'w1', title: 'Shopping', kind: 'note' }); E.append('blk+', { doc: 'd101', id: 'b1', after: null, t: 'p', x: 'milk' });
  const gone = E.append('blk+', { doc: 'd101', id: 'b2', after: 'b1', t: 'p', x: 'SECRET-WITHDRAWN' }); E.append('blk+', { doc: 'd101', id: 'b3', after: 'b2', t: 'p', x: 'eggs' }); E.append('retract', { of: gone.id });
  E.append('doc+', { id: 'd102', ws: 'w1', title: 'Plan', kind: 'doc' }); E.append('blk+', { doc: 'd102', id: 'b1', after: null, t: 'h1', x: 'Plan' });
  const thrown = E.append('doc+', { id: 'd103', ws: 'w1', title: 'Thrown away', kind: 'note' }); E.append('retract', { of: thrown.id });
  E.append('tb+', { id: 't104', ws: 'w1', name: 'Books' }); E.append('fld+', { tb: 't104', id: 'f1', n: 'Title', t: 'text' }); E.append('row+', { tb: 't104', id: 'r1', v: { f1: 'Emma' } }); E.append('cell=', { tb: 't104', rid: 'r1', fid: 'f1', v: 'Persuasion' });
  const bytes = new TextEncoder().encode('a file from before'), hash = E.sha(bytes); E.blobs.put(hash, bytes, 'text/plain'); E.append('file+', { ws: 'w1', hash, name: 'old.txt', size: bytes.length, type: 'text/plain', at: 'Today' });
  E.append('feed+', { id: 'f105', url: 'https://example.org/feed.xml', title: 'Example' });
  await E.settle(); return hash;
}

test('the account\'s way in: none, the only one, or the one with most in it, the newest on a tie', async () => {
  const a = { label: 'a' }, b = { label: 'b' }, c = { label: 'c' };
  assert.equal(accountWay([]), null); assert.equal(accountWay([a]), a); assert.equal(accountWay([a, b, c], [3, 9, 9]), b); assert.equal(accountWay([a, b], [5, 5]), a);
  let asked = 0; assert.equal(await chooseWay([a], () => { asked++; return 1; }), a); assert.equal(asked, 0, 'one way in is not measured');
  assert.equal(await chooseWay([a, b], (w) => { if (w === a) throw new Error('cannot read'); return 1; }), b, 'one that cannot be read counts as nothing');
});

test('a new account makes exactly one Foldbase, and a second device opens that one and sees the first one\'s note', async () => {
  const m = await mailbox(), one = device(m), two = device(m);
  const F = await one.open(); F.append('ws+', { id: 'w1', name: 'My database' }); F.append('doc+', { id: 'd101', ws: 'w1', title: 'From the first', kind: 'note' }); await F.settle();
  const first = await signIn(m, F); assert.ok(first.kept && !first.way, 'an empty mailbox: this one is kept there'); await F.syncOnce();
  const second = await signIn(m, null); assert.ok(second.way && !second.kept, 'the second device finds a way in, so it makes none of its own');
  assert.equal((await m.ways()).open.length, 1, 'one way in for the account');
  const G = await join(two, second.way); assert.equal(G.rootPub, F.rootPub, 'the same Foldbase'); assert.deepEqual(titles(G), ['From the first']);
});

test('a device with old content signs in: its content appears on the other device; a second run adds nothing; the old one is untouched', async () => {
  const m = await mailbox(), one = device(m), two = device(m), old = device(m);
  const F = await one.open(); F.append('ws+', { id: 'w1', name: 'My database' }); F.append('doc+', { id: 'd101', ws: 'w1', title: 'Kept in Google', kind: 'note' }); await F.settle(); await signIn(m, F); await F.syncOnce();
  const O = await old.open(), hash = await oldContent(O), before = O.view().length;
  const { way } = await signIn(m, O); assert.ok(way, 'the account already holds one');
  const G = await join(two, way), c = await bringIn(G, O, { uid });
  assert.deepEqual({ notes: c.notes, docs: c.docs, tables: c.tables, files: c.files, feeds: c.feeds, away: c.away }, { notes: 1, docs: 1, tables: 1, files: 1, feeds: 1, away: 0 });
  assert.equal(broughtLine(c), 'Brought in 1 note, 1 document, 1 table, 1 file and 1 feed.');
  await G.settle(); await G.blobs.settled(); await G.syncOnce(); await F.syncOnce(); await F.syncOnce();
  assert.deepEqual(titles(F), ['Kept in Google', 'Plan', 'Shopping'], 'the other device has it; what was thrown away was not brought');
  const shop = F.view().find((e) => e.op === 'doc+' && e.body.title === 'Shopping').body;
  assert.notEqual(shop.id, 'd101', 'a new id: d101 is already a note there'); assert.equal(shop.origin, `${O.rootPub}:d101`);
  const L = F.view(), dead = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of)), blocks = L.filter((e) => e.op === 'blk+' && e.body.doc === shop.id && !dead.has(e.id)).map((e) => e.body.x);
  assert.deepEqual(blocks, ['milk', 'eggs']); assert.ok(!JSON.stringify(L).includes('SECRET-WITHDRAWN'), 'a withdrawn block holds its place, without its words');
  const t = L.find((e) => e.op === 'tb+' && e.body.name === 'Books').body; assert.equal(L.find((e) => e.op === 'cell=' && e.body.tb === t.id).body.v, 'Persuasion');
  assert.equal(L.filter((e) => e.op === 'ws+').length, 1, 'its database went into this one\'s');
  assert.ok(G.blobs.has(hash), 'the file\'s bytes came too');
  const again = await bringIn(G, O, { uid }); assert.equal(again.entries, 0, 'a second run adds nothing'); assert.equal(broughtLine(again), '');
  assert.equal(O.view().length, before, 'nothing was taken out of the old one');
  const G2 = G.view().length, viaOther = await bringIn(F, O, { uid }); assert.equal(viaOther.entries, 0, 'nor from the other device, once what was brought has reached it'); assert.equal(G.view().length, G2);
});

test('several ways in from before: the one with most in it is the account\'s, and the others\' content is brought into it', async () => {
  const m = await mailbox(), a = device(m), b = device(m), two = device(m);
  const A = await a.open(); A.append('ws+', { id: 'w1', name: 'My database' }); A.append('doc+', { id: 'd101', ws: 'w1', title: 'Small', kind: 'note' }); await A.settle();
  const B2 = await b.open(); B2.append('ws+', { id: 'w1', name: 'My database' }); for (let i = 0; i < 6; i++) B2.append('doc+', { id: `d${200 + i}`, ws: 'w1', title: `Big ${i}`, kind: 'note' }); await B2.settle();
  for (const [E, label] of [[A, 'A'], [B2, 'B']]) { const id = newGmailId(); await E.setGoogle({ id, ...ME }); await E.syncOnce(); await saveWay(m.shelf(), { link: await E.ownLink({ refreshable: true }), label, place: id }); }
  const ways = await m.ways(); assert.equal(ways.open.length, 2);
  const way = await chooseWay(ways.open, m.size); assert.equal(way.label, 'B');
  const G = await join(two, way), other = await join(device(m), ways.open.find((w) => w !== way));
  assert.equal(whose(other, ways.open.map((w) => parseJoin(w.link).root)), 'own', 'kept in this account');
  assert.equal((await bringIn(G, other, { uid })).notes, 1); assert.equal(titles(G).length, 7);
  assert.equal((await m.ways()).open.length, 2, 'its way in is left as it was');
});

test('whose: made here, kept in the account, or let in as one\'s own is own; a Foldbase someone else shared is theirs', async () => {
  const m = await mailbox(), mine = await device(m).open(); assert.equal(whose(mine), 'own');
  const id = newGmailId(); await mine.setGoogle({ id, ...ME }); await mine.syncOnce();
  const guest = await join(device(m), { link: await mine.share({}), place: id });
  assert.equal(guest.role, 'guest'); assert.equal(whose(guest, []), 'theirs', 'a link someone sent');
  assert.equal(whose(guest, [guest.rootPub]), 'own', 'one this account keeps');
  assert.equal(whose({ role: 'guest', rootPub: 'x', ownWay: false, members: () => [{ self: true, mine: true }] }), 'own', 'a device its maker marked as theirs');
});

test('what was brought is said in one line, and what was left out too', () => {
  assert.equal(broughtLine(addCounts(addCounts({}, { notes: 2, tables: 1 }), { notes: 1, files: 2, away: 1 })), 'Brought in 3 notes, 1 table and 2 files. 1 file is not on this device.');
  assert.equal(broughtLine({}, 1), '1 locked one was left out.');
});

/* ---- the page's part (google-ui.js), with the screen and the network stood in for: what a sign-in opens, what is written down to bring in, and what is said ---- */
import vm from 'node:vm';
import * as One from '../google-one.mjs';
function page(over = {}) {
  const store = new Map(), said = [], opened = [];
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const ctx = vm.createContext({
    console, JSON, Promise, Set, Map, Object, Array, String, Number, setTimeout: (f) => f(), localStorage, alert: (t) => said.push(t), askSecret: async () => null, uid,
    esc: (t) => String(t), ic: () => '', render: () => {}, refreshLog: () => {}, fold: () => ({}), D: { name: '' }, UNSAVED: false, DEFAULT_ROUTES: [], KEEP_MIN: 12,
    currentSpace: () => 'Work', listSpaces: () => JSON.parse(store.get('eodb-spaces') || '[]'),
    openKeptSpace: async (link, google) => { opened.push({ link, google }); return true; },
    window: { EODB_GOOGLE_ONE: One, EODB_GOOGLE: { FOLDER: 'Foldbase (locked)', googlePlace: () => ({ list: async () => [], close() {} }) }, __EODB_BOOT: { rootOf: (l) => parseJoin(l).root, spaceOf: () => 'Home', keymodeFor: async () => null } },
    ...over,
  });
  vm.runInContext(fs.readFileSync(new URL('../google-ui.js', import.meta.url), 'utf8'), ctx);
  ctx.window.ENGINE = ctx.ENGINE; ctx.waitBoot = async () => ctx.window.__EODB_BOOT;
  return { ctx, store, said, opened };
}
const signedIn = (open) => ({ address: ME.address, pass: ME.pass, car: { close() {} }, ways: { open, locked: [] } });

test('page: the first screen\'s Google opens the account\'s Foldbase at once, with no choice to make; an empty mailbox starts one', async () => {
  const m = await mailbox(), F = await device(m).open(); F.append('ws+', { id: 'w1', name: 'My database' }); await F.settle(); await signIn(m, F);
  const ways = await m.ways(), p = page(); p.ctx.googleAsk = async () => signedIn(ways.open);
  assert.equal(await vm.runInContext('googleStart()', p.ctx), 'opened'); assert.equal(p.opened.length, 1); assert.equal(p.opened[0].link, ways.open[0].link);
  assert.equal(JSON.parse(p.store.get('eodb-bring')).root, F.rootPub, 'what this device has is brought in once it is open');
  const q = page(); q.ctx.googleAsk = async () => signedIn([]);
  assert.deepEqual(JSON.parse(JSON.stringify(await vm.runInContext('googleStart()', q.ctx))), { address: ME.address, pass: ME.pass, lock: '', name: '' }); assert.equal(q.opened.length, 0);
  assert.ok(!fs.readFileSync(new URL('../google-ui.js', import.meta.url), 'utf8').includes('Open or start'), 'the card that asked is gone');
});

test('page: after the account\'s Foldbase opens, this device\'s own are brought in once and said in one line; someone else\'s is left alone and listed as theirs', async () => {
  const m = await mailbox(), F = await device(m).open(); F.append('ws+', { id: 'w1', name: 'My database' }); await F.settle(); await signIn(m, F);
  const { open: [way] } = await m.ways(), G = await join(device(m), way);
  const O = await device(m).open(); await oldContent(O);
  const id = newGmailId(); const other = await device(m).open(); other.append('ws+', { id: 'w1', name: 'Theirs' }); other.append('doc+', { id: 'd101', ws: 'w1', title: 'Not mine', kind: 'note' }); await other.setGoogle({ id, ...ME }); await other.syncOnce();
  const T = await join(device(m), { link: await other.share({}), place: id });
  const spaces = { Old: O, 'Work (shared)': T }, p = page({ ENGINE: G });
  Object.assign(p.ctx.window.__EODB_BOOT, { keymodeFor: async (n) => (spaces[n] ? 'device' : null), readSpace: async (n) => spaces[n] });
  p.store.set('eodb-bring', JSON.stringify({ root: G.rootPub, roots: [G.rootPub], from: ['Work', 'Old', 'Work (shared)'] }));
  await vm.runInContext('bringPending()', p.ctx);
  assert.deepEqual(p.said, ['Brought in 1 note, 1 document, 1 table, 1 file and 1 feed.']);
  assert.deepEqual(titles(G), ['Plan', 'Shopping'], 'not the shared one\'s note');
  assert.deepEqual(JSON.parse(p.store.get('eodb-theirs')), ['Work (shared)']); assert.deepEqual(JSON.parse(p.store.get('eodb-brought')), ['Old']); assert.equal(p.store.get('eodb-bring'), undefined);
  const n0 = G.view().length; p.store.set('eodb-bring', JSON.stringify({ root: G.rootPub, roots: [], from: ['Old'] })); await vm.runInContext('bringPending()', p.ctx);
  assert.equal(G.view().length, n0, 'a second run adds nothing'); assert.equal(p.said.length, 1, 'and says nothing');
});

test('page: Settings names the Gmail label the data is under', async () => {
  const p = page({ ENGINE: { google: () => ({ id: 'x', address: ME.address }), routeList: () => [], role: 'founder' } }); p.ctx.window.EODB_PIPE_WIDE = true;
  assert.match(vm.runInContext('vGoogle()', p.ctx), /In Gmail: the label \u2018Foldbase \(locked\)\u2019/);   // regex-ok: our own words
});

test('page: connecting Gmail in Mail is the same sign-in: a device with its own Foldbase opens the account\'s and brings its own in', async () => {
  const m = await mailbox(), F = await device(m).open(); F.append('ws+', { id: 'w1', name: 'My database' }); await F.settle(); await signIn(m, F);
  const mine = await device(m).open(), ways = await m.ways(), p = page({ ENGINE: mine });
  p.ctx.keepNow = async () => true; p.store.set('eodb-spaces', JSON.stringify(['Work', 'Notes']));
  await vm.runInContext('googleSignedIn', p.ctx)(signedIn(ways.open));
  assert.equal(p.opened.length, 1, 'the account\'s opens'); assert.deepEqual(JSON.parse(p.store.get('eodb-bring')).from, ['Work', 'Notes']);
  assert.match(fs.readFileSync(new URL('../gmail-ui.js', import.meta.url), 'utf8'), /async function gmailAppConnect[\s\S]*?googleSignedIn\(/, 'Mail\'s connect goes through it');   // regex-ok: our own source
});
