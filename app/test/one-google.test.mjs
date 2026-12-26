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
import { accountWay, whose, bringIn, addCounts, broughtLine } from '../google-one.mjs';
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
const rootOf = (w) => parseJoin(w.link).root;
const titles = (E, kind) => E.view().filter((e) => e.op === 'doc+' && (!kind || e.body.kind === kind)).map((e) => e.body.title).sort();
/** what the page does on sign-in (google-ui.js googleOne): the account's way in, or, with none, this one kept there */
async function signIn(m, E) {
  const ways = await m.ways(), way = accountWay(ways.open, rootOf);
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

test('the account\'s way in: none, the only one, or the same one from every device, whatever order they come in and whatever is in them', () => {
  const a = { link: 'k3', name: 'x' }, b = { link: 'k1', name: 'y' }, c = { link: 'k2', name: 'z' };
  assert.equal(accountWay([]), null); assert.equal(accountWay(null), null); assert.equal(accountWay([a]), a);
  for (const order of [[a, b, c], [c, a, b], [b, c, a], [c, b, a]]) assert.equal(accountWay(order), b, 'the first by its Foldbase key');
  const list = [a, b, c]; accountWay(list); assert.deepEqual(list, [a, b, c], 'the list is not reordered');
  assert.equal(accountWay([{ link: 'q', saved: '2027' }, { link: 'p', saved: '2026' }], (w) => w.link).link, 'p', 'saving one again later does not change which');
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

test('several ways in from before: one is the account\'s, and the others\' content is brought into it', async () => {
  const m = await mailbox(), a = device(m), b = device(m), two = device(m);
  const A = await a.open(); A.append('ws+', { id: 'w1', name: 'My database' }); A.append('doc+', { id: 'd101', ws: 'w1', title: 'Small', kind: 'note' }); await A.settle();
  const B2 = await b.open(); B2.append('ws+', { id: 'w1', name: 'My database' }); for (let i = 0; i < 6; i++) B2.append('doc+', { id: `d${200 + i}`, ws: 'w1', title: `Big ${i}`, kind: 'note' }); await B2.settle();
  for (const [E, label] of [[A, 'A'], [B2, 'B']]) { const id = newGmailId(); await E.setGoogle({ id, ...ME }); await E.syncOnce(); await saveWay(m.shelf(), { link: await E.ownLink({ refreshable: true }), label, place: id }); }
  const ways = await m.ways(); assert.equal(ways.open.length, 2);
  const way = accountWay(ways.open, rootOf); assert.equal(accountWay([...ways.open].reverse(), rootOf), way, 'the same whichever device asks');
  const G = await join(two, way), other = await join(device(m), ways.open.find((w) => w !== way));
  assert.equal(whose(other, ways.open.map((w) => parseJoin(w.link).root)), 'own', 'kept in this account');
  assert.equal((await bringIn(G, other, { uid })).notes, way.label === 'B' ? 1 : 6); assert.equal(titles(G).length, 7);
  assert.equal((await m.ways()).open.length, 2, 'its way in is left as it was');
});

test('whose: made here, kept in the account, or let in as one\'s own is own; a Foldbase someone else shared is theirs', async () => {
  const m = await mailbox(), mine = await device(m).open(); assert.equal(whose(mine), 'own');
  const id = newGmailId(); await mine.setGoogle({ id, ...ME }); await mine.syncOnce();
  const guest = await join(device(m), { link: await mine.share({}), place: id });
  assert.equal(guest.role, 'guest'); assert.equal(whose(guest, []), 'theirs', 'a link someone sent');
  assert.equal(whose(guest, [guest.rootPub]), 'own', 'one this account keeps');
  assert.equal(whose({ role: 'guest', rootPub: 'x', ownWay: false, members: () => [{ self: true, mine: true }] }), 'ask', 'the maker says it is theirs: the maker may be anyone, so the person is asked');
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
    currentSpace: () => 'Work', listSpaces: () => JSON.parse(store.get('eodb-spaces') || '[]'), FRAMED: null, sessionStorage: { getItem: () => '1', setItem() {} },
    pickSpace: (n) => store.set('eodb-space', n), createSpace: (n) => { store.set('eodb-space', n); return n; }, switchSpace: () => {}, location: { reload: () => opened.push({ reload: true }) },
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
  p.store.set('eodb-bring', JSON.stringify({ account: ME.address, root: G.rootPub, roots: [G.rootPub], from: ['Work', 'Old', 'Work (shared)'] }));
  await vm.runInContext('bringPending()', p.ctx);
  assert.deepEqual(p.said, ['Brought in 1 note, 1 document, 1 table, 1 file and 1 feed.']);
  assert.deepEqual(titles(G), ['Plan', 'Shopping'], 'not the shared one\'s note');
  assert.deepEqual(JSON.parse(p.store.get('eodb-theirs')), ['Work (shared)']); assert.deepEqual(JSON.parse(p.store.get('eodb-brought')), ['Old']); assert.equal(p.store.get('eodb-bring'), undefined);
  const n0 = G.view().length; p.store.set('eodb-bring', JSON.stringify({ account: ME.address, root: G.rootPub, roots: [], from: ['Old'] })); await vm.runInContext('bringPending()', p.ctx);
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

/* ---- what the first build left open (each was shown by a test written to break it) ---- */
const SCRATCH = (E) => { E.append('ws+', { id: 'w1', name: 'My database' }); };
/** stands in for a tab closed part way: T's writes (or its byte store) stop after `left` */
function cutAfter(T, left, what = 'append') {
  return new Proxy(T, { get(t, k) {
    if (what === 'append' && k === 'append') return (op, b) => { if (left-- <= 0) throw new Error('tab closed'); return t.append(op, b); };
    if (what === 'blobs' && k === 'blobs') return new Proxy(t.blobs, { get(b, kk) { if (kk === 'put') return () => { throw new Error('QuotaExceededError'); }; const v = b[kk]; return typeof v === 'function' ? v.bind(b) : v; } });
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
}
const live = (E) => { const L = E.view(), dead = new Set(L.filter((e) => e.op === 'retract').map((e) => e.body.of)); return L.filter((e) => !dead.has(e.id)); };

test('a bring-in that stopped part way goes on where it stopped: every paragraph, row and byte, once', async () => {
  const m = await mailbox(), O = await device(m).open(); SCRATCH(O);
  O.append('doc+', { id: 'd101', ws: 'w1', title: 'Long', kind: 'doc' });
  for (let i = 0; i < 5; i++) O.append('blk+', { doc: 'd101', id: 'b' + i, after: i ? 'b' + (i - 1) : null, t: 'p', x: 'para ' + i });
  O.append('tb+', { id: 't104', ws: 'w1', name: 'Books' }); O.append('fld+', { tb: 't104', id: 'f1', n: 'Title', t: 'text' });
  for (let i = 0; i < 3; i++) O.append('row+', { tb: 't104', id: 'r' + i, v: { f1: 'Book ' + i } });
  const bytes = new TextEncoder().encode('file bytes'), hash = O.sha(bytes); O.blobs.put(hash, bytes, 'text/plain'); O.append('file+', { ws: 'w1', hash, name: 'a.txt', size: bytes.length, type: 'text/plain' });
  await O.settle();
  for (const stop of [1, 3, 7, 9, 10]) {
    const T = await device(m).open(); SCRATCH(T); await T.settle();
    await assert.rejects(bringIn(cutAfter(T, stop), O, { uid }), /tab closed/);
    await bringIn(T, O, { uid }); await T.blobs.settled();
    const L = live(T), d = L.filter((e) => e.op === 'doc+' && e.body.title === 'Long'); assert.equal(d.length, 1, `one copy (stopped after ${stop})`);
    assert.deepEqual(L.filter((e) => e.op === 'blk+' && e.body.doc === d[0].body.id).map((e) => e.body.x), ['para 0', 'para 1', 'para 2', 'para 3', 'para 4'], `the whole document (stopped after ${stop})`);
    const t = L.filter((e) => e.op === 'tb+' && e.body.name === 'Books'); assert.equal(t.length, 1);
    assert.equal(L.filter((e) => e.op === 'row+' && e.body.tb === t[0].body.id).length, 3, `every row (stopped after ${stop})`);
    assert.equal(L.filter((e) => e.op === 'file+').length, 1); assert.ok(T.blobs.has(hash), 'the bytes');
    assert.equal((await bringIn(T, O, { uid })).entries, 0, 'and then nothing more');
  }
});

test('bytes that could not be written (a full disk) come on the next run', async () => {
  const m = await mailbox(), O = await device(m).open(); SCRATCH(O);
  const bytes = new TextEncoder().encode('big file'), hash = O.sha(bytes); O.blobs.put(hash, bytes, 'text/plain'); O.append('file+', { ws: 'w1', hash, name: 'a.txt', size: bytes.length, type: 'text/plain' }); await O.settle();
  const T = await device(m).open(); SCRATCH(T); await T.settle();
  await assert.rejects(bringIn(cutAfter(T, 0, 'blobs'), O, { uid }), /Quota/);
  assert.ok(!T.blobs.has(hash)); const c = await bringIn(T, O, { uid }); await T.blobs.settled();
  assert.ok(T.blobs.has(hash), 'the bytes came'); assert.equal(c.entries, 0, 'the file was not listed twice');
});

test('two bring-ins of one Foldbase at once (two tabs) make one copy', async () => {
  const m = await mailbox(), O = await device(m).open(); SCRATCH(O); O.append('doc+', { id: 'd101', ws: 'w1', title: 'Once', kind: 'note' }); await O.settle();
  const T = await device(m).open(); SCRATCH(T); await T.settle();
  await Promise.all([bringIn(T, O, { uid }), bringIn(T, O, { uid })]); assert.deepEqual(titles(T), ['Once']);
});

test('a large file, kept in the person\'s own storage under a key of its own, stays in the old one and is said so; that one stays listed', async () => {
  const m = await mailbox(), O = await device(m).open(); SCRATCH(O);
  O.append('file+', { ws: 'w1', hash: 'a'.repeat(64), name: 'film.mp4', size: 200000, type: 'video/mp4', big: { v: 1, k: 'b'.repeat(64), step: 65536 } }); await O.settle();
  const T = await device(m).open(); SCRATCH(T); await T.settle();
  const c = await bringIn(T, O, { uid }); assert.equal(c.big, 1); assert.equal(c.files, 0); assert.equal(T.view().filter((e) => e.op === 'file+').length, 0, 'not listed where it cannot open');
  assert.equal(broughtLine(c), '1 large file stays in the old one.');
});

test('whose: a Foldbase kept in another Google account is never this one\'s, even after signing out of it', async () => {
  const mA = await mailbox(), FA = await device(mA).open(); SCRATCH(FA); await FA.setGoogle({ id: newGmailId(), address: 'a@gmail.com', pass: 'aaaaaaaaaaaaaaaa' });
  assert.equal(whose(FA, ['someroot'], { account: 'b@gmail.com' }), 'elsewhere', 'its own sign-in says so');
  assert.equal(whose(FA, [], { account: 'A@Gmail.com ' }), 'own', 'the same account, written another way');
  await FA.dropGoogle(); assert.equal(whose(FA, [], { account: 'b@gmail.com' }), 'own', 'with nothing known, made here is own');
  assert.equal(whose(FA, [], { account: 'b@gmail.com', known: { [FA.rootPub]: 'a@gmail.com' } }), 'elsewhere', 'what this device noted when it was kept');
  assert.equal(whose(FA, [FA.rootPub], { account: 'b@gmail.com', known: { [FA.rootPub]: 'a@gmail.com' } }), 'own', 'this account\'s mailbox holds it: own');
  assert.equal(whose({ role: 'guest', rootPub: 'x', ownWay: true, google: () => ({ address: 'friend@gmail.com' }), members: () => [] }, [], { account: 'me@gmail.com' }), 'elsewhere', 'a friend\'s, let in by its own link, kept in the friend\'s account');
});

test('page: signing in to a second account with an empty mailbox starts a new Foldbase for it; the first account\'s is not kept there', async () => {
  let kept = 0; const E = { role: 'founder', rootPub: 'rootA', google: () => ({ id: 'x', address: 'a@gmail.com', pass: 'p' }), ownLink: async () => { kept++; return 'l'; } };
  const p = page({ ENGINE: E }); p.store.set('eodb-spaces', JSON.stringify(['My Foldbase']));
  await vm.runInContext('googleSignedIn', p.ctx)({ ...signedIn([]), address: 'b@gmail.com' });
  assert.equal(kept, 0, 'nothing written into b\'s mailbox'); const q = JSON.parse(p.store.get('eodb-google-start'));
  assert.equal(q.address, 'b@gmail.com'); assert.equal(q.space, 'My Foldbase 2'); assert.equal(p.store.get('eodb-space'), 'My Foldbase 2'); assert.ok(p.opened.some((o) => o.reload));
  const r = page({ ENGINE: { ...E, google: () => null } }); r.store.set('eodb-space-account', JSON.stringify({ rootA: 'a@gmail.com' }));
  await vm.runInContext('googleSignedIn', r.ctx)({ ...signedIn([]), address: 'b@gmail.com' }); assert.ok(r.store.get('eodb-google-start'), 'signed out of a: still a\'s');
});

test('page: signed in to another account, the first account\'s Foldbase is not brought into it, nor called someone else\'s', async () => {
  const m = await mailbox(), F = await device(m).open(); SCRATCH(F); await F.settle(); await signIn(m, F);
  const { open: [way] } = await m.ways(), G = await join(device(m), way);
  const A = await device(m).open(); SCRATCH(A); A.append('doc+', { id: 'd101', ws: 'w1', title: 'A private', kind: 'note' }); await A.setGoogle({ id: newGmailId(), address: 'a@gmail.com', pass: 'aaaaaaaaaaaaaaaa' }); await A.settle();
  const p = page({ ENGINE: G }); Object.assign(p.ctx.window.__EODB_BOOT, { keymodeFor: async (n) => (n === 'A' ? 'device' : null), readSpace: async () => A });
  p.store.set('eodb-bring', JSON.stringify({ account: ME.address, root: G.rootPub, roots: [G.rootPub], from: ['A'] }));
  await vm.runInContext('bringPending()', p.ctx);
  assert.deepEqual(titles(G), []); assert.deepEqual(JSON.parse(p.store.get('eodb-theirs')), []); assert.deepEqual(JSON.parse(p.store.get('eodb-brought')), []);
  assert.equal(vm.runInContext('googleCanBring', p.ctx)('A'), false, 'and Settings does not offer to');
  p.store.set('eodb-bring', JSON.stringify({ account: 'b@gmail.com', root: G.rootPub, roots: [], from: ['A'] })); A.dropGoogle();
  await vm.runInContext('bringPending()', p.ctx); assert.deepEqual(titles(G), [], 'a note written for another account is dropped'); assert.equal(p.store.get('eodb-bring'), undefined);
});

test('page: Mail reads a second Gmail without moving this Foldbase there', async () => {
  const src = fs.readFileSync(new URL('../gmail-ui.js', import.meta.url), 'utf8'), fn = src.slice(src.indexOf('async function gmailAppConnect'), src.indexOf('\nconst gmailSigned'));
  const run = async (E, known = {}) => {
    const calls = [], els = { gaddr: { value: 'work@gmail.com' }, gpass: { value: 'wwwwwwwwwwwwwwww' }, ggo: {}, gsay: {} }, ctx = vm.createContext({
      document: { getElementById: (k) => els[k] }, window: { EODB_GMAIL_IMAP: { mailAddress: (x) => x, appPassword: (x) => x }, EODB_GOOGLE: { sameAddress: (x) => String(x).toLowerCase(), googleShelf: () => ({ close() {} }), waysIn: async () => ({ open: [], locked: [] }) }, EODB_GOOGLE_ONE: One },
      gmailLine: () => ({ inbox: async () => [] }), keepNow: async () => true, ENGINE: E, DEFAULT_ROUTES: [], gmailForget() {}, GMAIL_LINE: null, localStorage: { setItem() {}, getItem: (k) => (k === 'eodb-space-account' ? JSON.stringify(known) : null) }, closeM() {}, goSection() {}, alert() {},
      googleSignedIn: async (s) => calls.push(s.address), googleRoot: (l) => l });
    vm.runInContext(fs.readFileSync(new URL('../google-ui.js', import.meta.url), 'utf8').match(/const googleMap[\s\S]*?\n/)[0] + "const googleSame = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();\nconst googleAccountOf = (E) => window.EODB_GOOGLE_ONE.accountOf(E, googleMap('eodb-space-account'));\n" + fn, ctx);   // regex-ok: our own source
    await vm.runInContext('gmailAppConnect()', ctx); return calls;
  };
  assert.deepEqual(await run({ rootPub: 'r', google: () => ({ id: 'x', address: 'me@gmail.com', pass: 'p' }) }), [], 'kept in another account: only read');
  assert.deepEqual(await run({ rootPub: 'r', google: () => null }, { r: 'me@gmail.com' }), [], 'signed out of another account: still only read');
  assert.deepEqual(await run({ rootPub: 'r', google: () => null }), ['work@gmail.com'], 'kept nowhere yet: this is signing in');
  assert.deepEqual(await run({ rootPub: 'r', google: () => null }, { r: 'Work@gmail.com' }), ['work@gmail.com'], 'its own account again');
});

test('two devices that kept a Foldbase each at the same moment both settle on one, and each one\'s content reaches it', async () => {
  const m = await mailbox(), one = device(m), two = device(m);
  const A = await one.open(), Bd = await two.open(); SCRATCH(A); SCRATCH(Bd);
  A.append('doc+', { id: 'd101', ws: 'w1', title: 'From A', kind: 'note' }); Bd.append('doc+', { id: 'd101', ws: 'w1', title: 'From B', kind: 'note' }); await A.settle(); await Bd.settle();
  const [a, b] = await Promise.all([signIn(m, A), signIn(m, Bd)]); assert.ok(a.kept && b.kept, 'each found it empty');
  const ways = await m.ways(); assert.equal(ways.open.length, 2);
  const win = accountWay(ways.open, rootOf), loser = rootOf(win) === A.rootPub ? Bd : A, winner = loser === A ? Bd : A;
  // the page's part: the device on the other one is sent to the winner, its own written down to bring
  const p = page({ ENGINE: { rootPub: loser.rootPub } }); p.store.set('eodb-spaces', JSON.stringify(['Work']));
  p.ctx.window.EODB_GOOGLE = { ...p.ctx.window.EODB_GOOGLE, googleShelf: () => ({ close() {} }), waysIn: async () => ways };
  assert.equal(await vm.runInContext('googleSettle', p.ctx)({ address: ME.address, pass: ME.pass }), true);
  assert.equal(p.opened[0].link, win.link); assert.deepEqual(JSON.parse(p.store.get('eodb-bring')).from, ['Work']);
  const w = page({ ENGINE: { rootPub: winner.rootPub } }); w.ctx.window.EODB_GOOGLE = p.ctx.window.EODB_GOOGLE;
  assert.equal(await vm.runInContext('googleSettle', w.ctx)({ address: ME.address, pass: ME.pass }), false, 'the winner stays');
  const G = await join(device(m), win); await bringIn(G, loser, { uid }); await G.settle(); await G.syncOnce(); await winner.syncOnce(); await winner.syncOnce();
  assert.deepEqual(titles(winner), ['From A', 'From B']);
});

test('page: a locked way in is asked for even beside an open one, and what it opens is the account\'s too', async () => {
  const lockedWay = { link: 'aaa', place: 'p1', name: 'L' }, openWay = { link: 'zzz', place: 'p2', name: 'O' };
  let asked = 0; const p = page({ askSecret: async () => { asked++; return 'extra password'; } });
  p.ctx.window.EODB_GOOGLE = { ...p.ctx.window.EODB_GOOGLE, unlockWays: async () => [lockedWay] }; p.ctx.window.__EODB_BOOT.rootOf = (l) => l;
  const s = { ...signedIn([openWay]), ways: { open: [openWay], locked: [{ name: 'L', bytes: new Uint8Array(40) }] } };
  const w = await vm.runInContext('googleWayOf', p.ctx)(s); assert.equal(asked, 1); assert.equal(w.way, lockedWay); assert.equal(s.all.length, 2); assert.ok(s.all[0] === openWay && s.all[1] === lockedWay);
  const q = page(); q.ctx.window.__EODB_BOOT.rootOf = (l) => l; assert.equal(await vm.runInContext('googleWayOf', q.ctx)(s), null, 'no password: nothing is opened');
});

test('page: a copy already on this device is opened, not joined again; a join that fails leaves nothing to bring later', async () => {
  let set = null; const p = page({ ENGINE: { rootPub: 'here' } }); p.ctx.window.__EODB_BOOT.rootOf = (l) => l;
  p.ctx.window.__EODB_BOOT.readSpace = async () => ({ setGoogle: async (g) => { set = g; }, close() {} });
  p.store.set('eodb-spaces', JSON.stringify(['Work', 'Mine'])); p.store.set('eodb-space-roots', JSON.stringify({ Mine: 'acct' }));
  assert.equal(await vm.runInContext('googleOpenAccount', p.ctx)({ link: 'acct', place: 'p9' }, signedIn([])), true);
  assert.equal(p.opened.filter((o) => o.link).length, 0, 'not joined'); assert.equal(p.store.get('eodb-space'), 'Mine'); assert.equal(set.id, 'p9');
  const q = page({ ENGINE: { rootPub: 'here' }, openKeptSpace: async () => { throw new Error('offline'); } }); q.ctx.window.__EODB_BOOT.rootOf = (l) => l;
  await assert.rejects(vm.runInContext('googleOpenAccount', q.ctx)({ link: 'acct', place: 'p9' }, signedIn([])), /offline/); assert.equal(q.store.get('eodb-bring'), undefined);
});

test('page: one that could not be read now is tried again next time, three times at most, and the line says which', async () => {
  const m = await mailbox(), F = await device(m).open(); SCRATCH(F); await F.settle(); await signIn(m, F);
  const { open: [way] } = await m.ways(), G = await join(device(m), way), O = await device(m).open(); SCRATCH(O); O.append('doc+', { id: 'd101', ws: 'w1', title: 'Later', kind: 'note' }); await O.settle();
  let fail = true; const p = page({ ENGINE: G }); Object.assign(p.ctx.window.__EODB_BOOT, { keymodeFor: async (n) => (n === 'Old' ? 'device' : null), readSpace: async () => { if (fail) throw new Error('busy in another tab'); return O; } });
  p.store.set('eodb-bring', JSON.stringify({ account: ME.address, root: G.rootPub, roots: [], from: ['Old'] }));
  await vm.runInContext('bringPending()', p.ctx); assert.deepEqual(p.said, ['1 more comes in next time.']); assert.deepEqual(JSON.parse(p.store.get('eodb-bring')).from, ['Old']);
  fail = false; await vm.runInContext('bringPending()', p.ctx); assert.deepEqual(titles(G), ['Later']); assert.equal(p.store.get('eodb-bring'), undefined);
  fail = true; p.store.set('eodb-bring', JSON.stringify({ account: ME.address, root: G.rootPub, roots: [], from: ['Old2'] })); p.ctx.window.__EODB_BOOT.keymodeFor = async () => 'device';
  for (let i = 0; i < 3; i++) await vm.runInContext('bringPending()', p.ctx);
  assert.equal(p.store.get('eodb-bring'), undefined, 'given up after three'); assert.equal(vm.runInContext('googleCanBring', p.ctx)('Old2'), true, 'Settings can still bring it');
});

test('the old ways to make another Foldbase are gone while there is one', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), people = fs.readFileSync(new URL('../people.js', import.meta.url), 'utf8');
  assert.ok(html.includes("+(ONE_SPACE?'':'<div class=\"note u-mt10\">To keep things apart"), 'Share');
  assert.ok(people.includes("ONE_SPACE ? '' : ' <button class=\"b\" onclick=\"if(confirm(\\'Open a new, empty space for mail?"), 'Mail');
});

test('page: the new Foldbase for a second account is saved and kept in that account once it opens, and only that one', async () => {
  const p = page({ UNSAVED: true }); let saved = 0; const kept = [];
  p.ctx.window.__SPACE = 'My Foldbase 2'; vm.runInContext('window.__SPACE', p.ctx); p.ctx.keepNow = async () => { saved++; return true; }; p.ctx.googleKeep = async (g) => kept.push(g.address);
  p.store.set('eodb-google-start', JSON.stringify({ space: 'Other', address: 'b@gmail.com', pass: 'p' }));
  await vm.runInContext('bringPending()', p.ctx); assert.equal(saved, 0, 'not for another'); assert.ok(p.store.get('eodb-google-start'));
  p.store.set('eodb-google-start', JSON.stringify({ space: 'My Foldbase 2', address: 'b@gmail.com', pass: 'p' }));
  await vm.runInContext('bringPending()', p.ctx); await new Promise((r) => setImmediate(r));
  assert.equal(saved, 1); assert.deepEqual(kept, ['b@gmail.com']); assert.equal(p.store.get('eodb-google-start'), undefined, 'the note, with its app password, is gone');
  assert.ok(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('await googleKeep(r.google);await googleSettle(r.google);'), 'the first screen settles a race too');
});
