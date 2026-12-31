// The Witness's report and the founder's way to cut a person off, as the PAGE puts them in the network window and answers a click. The modules are tested on their own (witness-ui.test.mjs, witness.test.mjs,
// witness-head.test.mjs, prune-ui.test.mjs, prune.test.mjs); this file asks about the seams between them and index.html: that the right engine is asked, that a lost piece told by a head reaches the screen,
// that a writer's name is matched to a device the way the log spells it, that nothing is said when nothing is lost, that a guest's window has no cut-off control, that the preview a person is shown is what is then
// removed, that the devices nothing can place are named as staying, that a link made for a member attributes whoever joins by it, and that every word is the modules' word, and plain.
// The page's own code is cut out of index.html (the block between its two comments, and the few functions it leans on) and run against REAL spaces (real engines, a real relay) with a small stand-in for the
// document, as devices-wiring.test.mjs does. A handler is pressed the way a person presses it: the text of its onclick, taken from the HTML the page drew, is run.
// What would show it wrong, each with a positive control first: a card that is not in the window; a writer of a guest device never matched to the device; every device listed whoever it is; a preview that is not
// what is removed; a cut that goes ahead on a list that changed; a button on a guest's window; a link that is the founder's own, not the member's; a link left on the screen after its sheet closed.
// PAGE_HTML (a path) reads another copy of the page: how the deliberate breaks were run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as N from '../net.mjs';
import * as H from '../hyphae/index.mjs';
import * as RS from '../rules-space.mjs';
import * as RUI from '../rules-ui.mjs';
import * as RCU from '../recovery-ui.mjs';
import * as RCA from '../keys/ins-pattern/account-recovery.mjs';
import * as SPP from '../splice-pockets.mjs';
import * as SPU from '../splice-ui.mjs';
import * as NETUI from '../network-ui.mjs';
import * as ACCOUNT from '../keys/ins-pattern/account-store.mjs';
import * as WUI from '../witness-ui.mjs';
import * as PUI from '../prune-ui.mjs';
import * as APK from '../keys/con-figure/account-pockets.mjs';
import * as SMP from '../syncmap.mjs';
import { APPS } from '../installs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(process.env.PAGE_HTML || path.join(app, 'index.html'), 'utf8'), nearby = fs.readFileSync(path.join(app, 'nearby-ui.js'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const RULES_BLOCK = between('/* ---- rules for a space, a recovery phrase', '/* ---- end of rules, recovery phrase');
const MINE_START = "/* ---- the Witness's report and cutting a person off", MINE_END = "/* ---- end of the Witness's report and cutting a person off";
const MINE = () => between(MINE_START, MINE_END);
const JOINURL = nearby.slice(nearby.indexOf('function joinUrl('), nearby.indexOf('\n}\n', nearby.indexOf('function joinUrl(')) + 2);
const SUPPORT = [line('const esc='), line('function openSheet('), line('function closeM('), between('async function removeNow(', 'function removeAsk('), line('function netSummary('), line('function openNetwork('), between('function accountCard(', 'async function accountOpenFrame('),
  line('function nicks('), line('const personName='), line('function onThisComputer('), between('const FILES_ONLY=', 'const DEFAULT_ROUTES='), line('const DEFAULT_ROUTES='), line('function linkBase('), line('const NO_LINK='), JOINURL].join('\n');

const relays = [], spaces = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}, stores = mk()) => { const s = await openSpace({ name: 'Foldbase', ...stores, cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup
const live = (F) => F.devices().map((d) => d.pub).sort();
const pubs = (...s) => s.map((x) => x.devicePub).sort();
const code = (s) => s.devicePub.slice(0, 8);
const codesIn = (html) => [...new Set([...text(html).matchAll(/\(([0-9a-f]{8})\)/g)].map((m) => m[1]))].sort();   // regex-ok: the short codes our own copy prints
const pair = (elder, younger) => elder.append('acct-pair+', H.completePair(H.halfPair({ elder: elder.devicePub, younger: younger.devicePub, sigYounger: younger.signStatement(H.pairText(elder.devicePub, younger.devicePub)) }), elder.signStatement(H.pairText(elder.devicePub, younger.devicePub))));

/** the tree of prune.test.mjs over one relay: X's link given to Y and Z, W by the founder's own link, Y's second device Y2 (paired), V by a link made for Y, U by one made for Y2 */
async function tree(name, rl = null, fb = mk()) {
  rl ||= await relay();
  const routes = [`relay:${rl.url}`], F = await open({ name }, fb); F.append('ws+', { id: 'start', name: 'start' });
  const own = await F.share({ routes }), join = (link) => open({ name, join: link });
  const X = await join(own), W = await join(own), Y2 = await join(own); await sync([F, X, W, Y2]);
  const linkX = await F.sponsorLink({ routes, for: X.devicePub });
  const Y = await join(linkX), Z = await join(linkX); await sync([F, X, W, Y2, Y, Z]);
  pair(Y, Y2); await sync([F, X, W, Y2, Y, Z]);
  const V = await join(await F.sponsorLink({ routes, for: Y.devicePub })), U = await join(await F.sponsorLink({ routes, for: Y2.devicePub }));
  const all = [F, X, W, Y2, Y, Z, V, U]; await sync(all);
  return { F, X, W, Y2, Y, Z, V, U, all, routes, join, name, rl, linkX, fb };
}

/** the page, with a small stand-in for the document, run on one device. `engine` is this page's space. */
function world({ engine, relayUrl = '' }) {
  const seen = { alerts: [], confirms: [], snacks: [], renders: 0, warns: [], logs: [], store: new Map(), shares: 0 };
  const sheet = { _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = v; } };
  const modal = { on: false, classList: { add() { modal.on = true; }, remove() { modal.on = false; }, contains: (c) => c === 'on' && modal.on } };
  const document = { getElementById: (id) => (id === 'sheet' ? sheet : id === 'modal' ? modal : null), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  const host = { ENGINE: engine, acctEngine: () => null, document: { querySelectorAll: () => [] } };
  const cx = {
    console: { log: (...a) => seen.logs.push(a.join(' ')), info: (...a) => seen.logs.push(a.join(' ')), debug: (...a) => seen.logs.push(a.join(' ')), error: (...a) => seen.logs.push(a.join(' ')), warn: (...a) => { seen.warns.push(a.join(' ')); seen.logs.push(a.join(' ')); } },
    document, ENGINE: engine, U: { sel: 'net' }, NETC: {}, NETINV: [], D: {}, LOG: [], window: null, ACCT_KEY: 'foldbase-account-space', ACCT: {}, accountsHost: () => host,
    localStorage: { setItem: (k, v) => seen.store.set(k, String(v)), getItem: (k) => (seen.store.has(k) ? seen.store.get(k) : null), removeItem: (k) => seen.store.delete(k) },
    acctName: () => null, acctEngine: () => null, relayOfPage: () => relayUrl, EODB_ACCOUNT: ACCOUNT, EODB_NETUI: NETUI,
    location: { hostname: 'app.test', origin: 'https://app.test', pathname: '/', search: '' }, EODB_ROUTES: [`relay:${relayUrl}`], mailShareOk: () => true,
    fold: () => ({}), render: () => { seen.renders++; }, refreshInvites: () => {}, refreshLog: () => {}, ic: () => '', spaceLabel: (n) => `the space ${n}`, snack: (t) => seen.snacks.push(t), downloadText() {},
    alert: (m) => seen.alerts.push(String(m)), confirm: (m) => { seen.confirms.push(String(m)); return true; },
    navigator: { clipboard: { writeText: async () => {} } }, accountOpenFrame: async () => null, closeAccountFrame() {}, convRegister() {}, accountTick: async () => {}, seedStart: async () => {}, __BOOT: { spaceOf: () => null },
  };
  cx.window = cx; cx.window.__EODB_BOOT = cx.__BOOT;
  vm.createContext(cx);
  vm.runInContext(SUPPORT, cx);
  vm.runInContext(RULES_BLOCK.replace(/^lazyNet\(import.*$/m, '').replace(/^const lazyNet=.*$/m, ''), cx);
  vm.runInContext('RS=__m.RS;RUI=__m.RUI;RCU=__m.RCU;RCA=__m.RCA;SPP=__m.SPP;SPU=__m.SPU;', Object.assign(cx, { __m: { RS, RUI, RCU, RCA, SPP, SPU } }));
  // the page's lazy imports are its own business (test 0 reads them); here the modules are handed in
  vm.runInContext(MINE().replace(/^lazyNet\(import.*$/m, ''), cx);
  vm.runInContext('WUI=__w.WUI;PUI=__w.PUI;APK=__w.APK;SMP=__w.SMP;', Object.assign(cx, { __w: { WUI, PUI, APK, SMP } }));
  const run = (code) => vm.runInContext(code, cx);
  const handlers = (html) => [...html.matchAll(/\bon(click|change)="([^"]*)"/g)].map((m) => ({ kind: m[1], code: m[2] }));   // regex-ok: our own markup
  /** press every control in `html` whose handler text matches `want` (a RegExp over the handler); the handler's own work is waited for */
  const press = async (html, want, self = {}) => { const h = handlers(html).filter((x) => want.test(x.code)); assert.ok(h.length, `a control for ${want} is drawn`); let last; for (const x of h) last = await new vm.Script(`(function(){return ${x.code}})`).runInContext(cx).call(self); return last; };
  return { cx, seen, run, press, handlers, sheet, modal };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('0. the page loads exactly the files it needs for these screens, each exists, each is in the install list, and every handler its markup names is a function the page defines', () => {
  const names = [...MINE().matchAll(/import\('\.\/([a-z/-]+\.mjs)'\)/g)].map((m) => m[1]).sort();   // regex-ok: JavaScript source, not language
  assert.deepEqual([...new Set(names)], ['keys/con-figure/account-pockets.mjs', 'prune-ui.mjs', 'syncmap.mjs', 'witness-ui.mjs']);
  const web = APPS.find((a) => a.id === 'web-app').files.map((f) => f.replace(/^app\//, ''));
  for (const n of names) { assert.ok(fs.existsSync(path.join(app, n)), `${n} exists`); assert.ok(web.includes(n), `${n} is in the web app's files (installs.mjs)`); }
  const html = PUI.rowHtml({ pub: 'a'.repeat(64) }, { canLink: true }) + PUI.previewHtml({ node: 'a'.repeat(64), go: ['a'.repeat(64)], why: {}, stay: [] }) + PUI.doneHtml({ pruned: [] }) + PUI.linkSheetHtml('x', 'y');
  const calls = new Set([...html.matchAll(/on(?:click|change)="(?:[^"]*?;)?([A-Za-z]+)\(/g)].map((m) => m[1]));   // regex-ok: the names our own markup calls
  const defined = (n) => new RegExp(`(?:async\\s+)?function\\s+${n}\\s*\\(|(?:const|let|var)\\s+${n}\\s*=`).test(page);   // regex-ok: JavaScript source
  for (const c of calls) assert.ok(defined(c) || ['this', 'event'].includes(c), `the page defines ${c}`);
  for (const c of ['pruneAsk', 'pruneGo', 'memberLink', 'openNetwork', 'closeM']) assert.ok(calls.has(c), `${c} is among the handlers the markup names`);
});

// ================================ THE WITNESS ===================================================================================================================================================================
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyId = (k) => hex(core.sha256(new TextEncoder().encode(`eodb-keyid/1|${k}`))).slice(0, 32);
const objects = (r) => [...new Set([...r.boxes.values()].flatMap((m) => [...m.keys()]))];
const pieces = async (r, key) => { const sealer = N.nameSealer(key), out = []; for (const n of objects(r)) { if (!n.startsWith('s1/')) continue; const o = await sealer.open('seg', N.routeSalt(r.url), n); if (o) out.push(o); } return out; };
const dataOf = (all, w) => all.filter((n) => n.startsWith(`${w}/`));
const drop = async (r, key, ...clear) => { const sealer = N.nameSealer(key); let n = 0; for (const c of clear) { const raw = await sealer.seal('seg', N.routeSalt(r.url), c); for (const m of r.boxes.values()) if (m.delete(raw)) n++; } return n; };
/** the writer of `s` writes one change and sends it; returns the data piece that pass put (by name) */
async function writeOne(s, r, key, id) { const before = new Set(await pieces(r, key)); s.append('ws+', { id, name: id }); await s.settle(); await s.syncOnce(); return dataOf((await pieces(r, key)).filter((n) => !before.has(n)), s.writer); }
const wrap = (engine, witness) => Object.create(engine, { witness: { value: () => witness } });   // the same space, said to have found what we choose (the engine's own methods do not use `this`)
const ok = { judged: true, why: null, at: 1, lost: [], healed: [], read: {}, heads: {} };
/** a pocket over one relay with a founder, and two devices that joined it */
async function wpocket() { const r = await relay(), F = await open({ name: 'Work' }), link = await F.share({ routes: [`relay:${r.url}`] }), key = parseJoin(link).key, G = await open({ name: 'Work', join: link }), G2 = await open({ name: 'Work', join: link }); await sync([F, G, G2]); return { r, F, G, G2, link, key }; }

test('1. A LOST PIECE TOLD BY A HEAD is on the founder\'s screen, for a device that joined (its writer is spelled "guest.<code>.<tab>" in the log and "<code>" in the list of devices); nothing is said before', async () => {
  const w = await wpocket(), { r, F, G, key } = w, pg = world({ engine: F, relayUrl: r.url });
  assert.ok(world({ engine: wrap(F, { ...ok, lost: [{ writer: G.writer, seq: 3, listed: 2, from: 'head' }] }), relayUrl: r.url }).run('witnessCard()').length > 0, 'positive control: the same page, told of a loss of that device, has a card');
  assert.deepEqual(F.witness().lost, [], 'control: nothing is lost'); assert.equal(pg.run('witnessCard()'), '', 'and the card says nothing');
  await writeOne(G, r, key, 'g0'); await sync([F, G]);
  assert.equal(pg.run('witnessCard()'), '', 'control: a device that wrote and is read in full is still nothing to say');
  const two = await writeOne(G, r, key, 'g1'); assert.ok(two.length >= 1, 'the data piece was put');
  assert.ok((await drop(r, key, ...two)) >= 1, 'and is taken out of the only place'); await F.syncOnce();
  const s = F.witness(); assert.equal(s.judged, true); assert.deepEqual(s.lost.map((x) => [x.writer, x.from]), [[G.writer, 'head']], 'control: the engine says it, told by the head');
  assert.ok(G.writer.startsWith('guest.'), 'and the writer is a guest\'s, spelled as the log spells it');
  const card = pg.run('witnessCard()'); assert.ok(card.length > 0, 'the page puts it on the screen');
  assert.ok(text(card).includes(WUI.COPY.title) && text(card).includes(WUI.COPY.oneGone(WUI.COPY.another)) && text(card).includes(WUI.COPY.fromHead) && text(card).includes(WUI.COPY.next), 'in the module\'s words: a device it does not know by name is "another device", and how it knows');
  assert.ok(!text(card).includes(G.devicePub.slice(0, 8)), 'and no device code is printed');
  pg.cx.localStorage.setItem('eodb-nicks', JSON.stringify({ [code(G)]: 'Maria\u2019s phone' }));
  assert.ok(text(pg.run('witnessCard()')).includes(WUI.COPY.oneGone('Maria\u2019s phone')), 'a name the founder gave the device is used');
  // the lost piece comes back (the writer sends it again under a new number is the engine's own mending): the founder is not told again of what is no longer so
  await G.syncOnce(); await F.syncOnce();
});


test('2. A DEVICE THAT JOINED LATE says the founder\'s newest piece is gone, and calls the founder by the name it knows; and a guest sees it too, which the list of devices (founder only) could not give', async () => {
  const w = await wpocket(), { r, F, link, key } = w;
  await writeOne(F, r, key, 'f1'); const two = await writeOne(F, r, key, 'f2');
  const before = await open({ name: 'Work', join: link }); await sync([before]);
  assert.ok(world({ engine: wrap(before, { ...ok, lost: [{ writer: F.writer, seq: 3, listed: 2, from: 'head' }] }), relayUrl: r.url }).run('witnessCard()').length > 0, 'positive control: a guest\'s page, told of the founder\'s loss, has a card');
  assert.deepEqual(before.witness().lost, [], 'control: while the piece is there, nothing is lost'); assert.equal(world({ engine: before, relayUrl: r.url }).run('witnessCard()'), '', 'and the card is empty');
  await drop(r, key, ...two);
  const f = await open({ name: 'Work', join: link }); await sync([f]);
  const s = f.witness(); assert.deepEqual(s.lost.map((x) => [x.writer, x.from]), [[F.writer, 'head']], 'control: it never read the piece, and a head says it exists');
  assert.deepEqual(f.devices(), [], 'control: a guest has no list of devices at all');
  const pg = world({ engine: f, relayUrl: r.url }), card = pg.run('witnessCard()'), founder = f.members().find((m) => m.pub === F.devicePub);
  assert.ok(founder, 'control: the founder is a member it knows');
  assert.ok(text(card).includes(WUI.COPY.oneGone(founder.name || WUI.COPY.another)) && text(card).includes(WUI.COPY.fromHead), 'it says it, in the module\'s words, naming the founder as this device knows it');
});

test('3. a writer nobody here knows is not listed, nor counted; a known one is; and no code is printed', async () => {
  const w = await wpocket(), { r, F, G, G2 } = w;
  const stranger = { writer: 'guest.deadbeef.t1', seq: 3, listed: 2, from: 'head' }, known = { writer: G.writer, seq: 3, listed: 2, from: 'read' }, known2 = { writer: G2.writer, seq: 5, listed: 4, from: 'read' };
  const card = (state) => world({ engine: wrap(F, state), relayUrl: r.url }).run('witnessCard()');
  assert.ok(card({ ...ok, lost: [known] }).length > 0, 'positive control: a device this one lists, lost, is said');
  assert.equal(card({ ...ok, lost: [stranger] }), '', 'a device that is not one of this network\'s is not said, and nothing is said instead');
  assert.ok(text(card({ ...ok, lost: [stranger, known] })).includes(WUI.COPY.oneGone(WUI.COPY.another)), 'with one known and one stranger: one device, not two');
  assert.ok(text(card({ ...ok, lost: [known, known2, stranger] })).includes(WUI.COPY.manyGone(2)), 'and two known ones are two');
  assert.ok(!text(card({ ...ok, lost: [known] })).includes(code(G)));
  assert.deepEqual(world({ engine: wrap(F, { ...ok, judged: false, why: 'a place did not answer', lost: [known] }), relayUrl: r.url }).run('witnessCard()').includes(WUI.COPY.oneGone(WUI.COPY.another)), false, 'a pass that could not ask every place claims no loss, whatever the list says');
  assert.equal(card(null), '', 'and no state at all is no card');
});

test('4. the card is in the network window, after its details and before the rules, and on the Devices screen; empty when nothing is lost', async () => {
  const w = await wpocket(), { r, F, G } = w, lost = { ...ok, lost: [{ writer: G.writer, seq: 3, listed: 2, from: 'head' }] };
  const calm = world({ engine: F, relayUrl: r.url }); calm.run('openNetwork()');
  assert.ok(calm.sheet.innerHTML.includes(NETUI.COPY.details.title) && calm.sheet.innerHTML.includes(RUI.COPY.title.toUpperCase()), 'control: the window is drawn, with the rules');
  assert.ok(!calm.sheet.innerHTML.includes(WUI.COPY.title) && !calm.run('netMore()').includes(WUI.COPY.title), 'nothing lost: nothing said, in the window or on the Devices screen');
  const pg = world({ engine: wrap(F, lost), relayUrl: r.url }); pg.run('openNetwork()'); const html = pg.sheet.innerHTML;
  assert.ok(html.includes(WUI.COPY.title), 'something lost: the window says so');
  assert.ok(html.indexOf(NETUI.COPY.details.title) < html.indexOf(WUI.COPY.title) && html.indexOf(WUI.COPY.title) < html.indexOf(RUI.COPY.title.toUpperCase()), 'after the details, before the rules');
  assert.ok(pg.run('netMore()').includes(WUI.COPY.title), 'and the Devices screen carries it too');
  const guest = world({ engine: wrap(G, lost), relayUrl: r.url }); assert.equal(guest.run('witnessCard()'), '', 'a guest that does not know that device is told nothing about it');
});

// ================================ CUTTING A PERSON OFF ==========================================================================================================================================================
const sheetOf = (pg) => pg.sheet.innerHTML;
const noClock = (F) => JSON.stringify({ ...F.report().share, last: 0 });
const pubOf = (s) => s.devicePub;

test('5. THE FOUNDER\'S WINDOW has "Cut off this person" on each of the others\' rows, and the guest\'s has none; and a handler a guest reaches anyway cuts nobody', async () => {
  const t = await tree('w-5'), { F, X, W, Y, Z, all, rl } = t;
  const pg = world({ engine: F, relayUrl: rl.url }); pg.run('openNetwork()'); const html = sheetOf(pg);
  assert.equal((html.match(/pruneAsk\('/g) || []).length, 7, 'a button on each of the seven others');   // regex-ok: our own markup
  assert.ok(text(html).includes(PUI.COPY.cut) && text(html).includes(PUI.COPY.title.toUpperCase()), 'with its words and its short card');
  assert.ok(html.includes(`pruneAsk('${pubOf(X)}')`) && !html.includes(`pruneAsk('${pubOf(F)}')`), 'for X, and none for this device');
  const g = world({ engine: Y, relayUrl: rl.url }); g.run('openNetwork()');
  assert.ok(g.sheet.innerHTML.includes(NETUI.COPY.details.title) && g.sheet.innerHTML.includes(NETUI.COPY.people.title), 'control: the guest\'s window is drawn, with the people in it');
  assert.doesNotMatch(g.sheet.innerHTML, /pruneAsk|pruneGo|memberLink/, 'and carries no control to cut anyone off or to make a link');   // regex-ok: our own markup
  assert.ok(!g.sheet.innerHTML.includes(PUI.COPY.title.toUpperCase()) && g.run('pruneCard()') === '', 'nor the card');
  const n = live(F).length; await g.run(`pruneAsk('${pubOf(Z)}')`); await g.run(`pruneGo('${pubOf(Z)}')`); await g.run(`memberLink('${pubOf(Z)}')`);
  assert.ok(!sheetOf(g).includes(PUI.COPY.goHeading) && !/<textarea[^>]*readonly/.test(sheetOf(g)), 'a handler a guest reaches anyway shows no list and no link');   // regex-ok: our own markup
  assert.ok(g.seen.alerts.every((a) => Object.values(PUI.COPY.errors).includes(a)), 'and if it says anything, it is in plain words');
  await sync(all); assert.equal(live(F).length, n, 'and nobody was cut off');
  assert.deepEqual(F.lineage().find((l) => l.pub === pubOf(Z)).sponsors, [pubOf(X)], 'nor was any link made for anyone');
  assert.ok(W);
});

test('6. a member the founder marked as their own gets no cut-off button (the Devices screen handles the founder\'s own devices)', async () => {
  const t = await tree('w-6'), { F, X, W, rl } = t;
  const mine = Object.create(F, { members: { value: () => F.members().map((m) => (m.pub === pubOf(X) ? { ...m, mine: true } : m)) }, networkSummary: { value: () => { const s = F.networkSummary(); return { ...s, members: s.members.map((m) => (m.pub === pubOf(X) ? { ...m, mine: true } : m)) }; } } });
  const pg = world({ engine: mine, relayUrl: rl.url }); pg.run('openNetwork()');
  assert.ok(!sheetOf(pg).includes(`pruneAsk('${pubOf(X)}')`) && sheetOf(pg).includes(`pruneAsk('${pubOf(W)}')`), 'W has one, X (marked as the founder\'s) does not');
});

test('7. THE PREVIEW IS WHAT IS REMOVED, through the page: the sheet lists exactly the devices that then go, nothing is changed by looking, and what stays is left alone', async () => {
  const t = await tree('w-7'), { F, X, W, Y2, Y, Z, V, U, all, rl } = t;
  const pg = world({ engine: F, relayUrl: rl.url }); pg.run('openNetwork()');
  const before = { devices: live(F), lineage: JSON.stringify(F.lineage()), share: noClock(F), raw: F.raw().length };
  await pg.press(sheetOf(pg), new RegExp(`^pruneAsk\\('${pubOf(X)}'\\)`));
  const html = sheetOf(pg), shown = codesIn(html);
  assert.ok(text(html).includes(PUI.COPY.previewTitle('this person')) && text(html).includes(PUI.COPY.goHeading), 'the sheet asks before anything is done');
  assert.deepEqual(shown, [X, Y, Y2, Z, V, U].map(code).sort(), 'positive control: the sheet names the whole branch, by the codes the window prints');
  assert.ok(!shown.includes(code(W)), 'and not W, who came in by the founder\'s own link');
  assert.ok(text(html).includes('cannot be undone'), 'it says so'); assert.ok(html.includes(`pruneGo('${pubOf(X)}')`), 'and has the button that does it');
  assert.deepEqual({ devices: live(F), lineage: JSON.stringify(F.lineage()), share: noClock(F), raw: F.raw().length }, before, 'looking changed nothing (the places were asked once more, which is what moves the clock of the last look)');
  assert.ok(text(html).includes(PUI.COPY.why['same-person']) && text(html).includes(PUI.COPY.why['let-in']), 'each says why it goes');
  pg.cx.U.shareLink = 'https://app.test/#join=the-link-before'; const renders = pg.seen.renders;
  const had = new Set(live(F)); await pg.press(html, new RegExp(`^pruneGo\\('${pubOf(X)}'\\)`));
  const removed = [...had].filter((p) => !live(F).includes(p)).map((p) => p.slice(0, 8)).sort();
  assert.deepEqual(removed, shown, 'what the sheet named is what was removed');
  assert.deepEqual(live(F), pubs(W), 'and W stays');
  const done = sheetOf(pg); assert.ok(text(done).includes(PUI.COPY.done(6)), 'it says how many'); assert.deepEqual(codesIn(done), shown, 'and names them (from before they went)');
  assert.ok(done.includes('openNetwork()'), 'and the way back to the network window');
  assert.equal(pg.cx.U.shareLink, null, 'the link the window showed was the old one, which no longer works: it is not kept'); assert.ok(pg.seen.renders > renders, 'and the screen is drawn again');
  await sync(all);
});

test('8. a device that came in while the sheet was open is not cut off unseen: the cut says the list changed, shows it again, and cuts only when asked again', async () => {
  const t = await tree('w-8'), { F, X, W, all, rl, routes, join } = t;
  const pg = world({ engine: F, relayUrl: rl.url });
  await pg.run(`pruneAsk('${pubOf(X)}')`); const first = codesIn(sheetOf(pg)), n = live(F).length;
  const late = await join(await F.sponsorLink({ routes, for: pubOf(X) })); await sync([...all, late]);
  await pg.run(`pruneGo('${pubOf(X)}')`);
  assert.equal(live(F).length, n + 1, 'nothing was cut'); assert.ok(text(sheetOf(pg)).includes(PUI.COPY.changed), 'it says the list changed');
  assert.deepEqual(codesIn(sheetOf(pg)), [...first, code(late)].sort(), 'and shows the new one');
  await pg.run(`pruneGo('${pubOf(X)}')`); assert.deepEqual(live(F), pubs(W), 'asked again, on the list it was shown, it cuts');
  assert.ok(!live(F).includes(pubOf(late)));
});

test('9. THE DEVICES NOTHING CAN PLACE are listed as staying, before and after, and they stay', async () => {
  const fb = mk(), t = await tree('w-9', null, fb), { F, X, W, Y2, Y, Z, V, U, all, routes, join, rl } = t;
  const T = await join(await F.share({ routes })); await sync([...all, T]); await F.removeDevices([T.devicePub]); await sync([...all, T], 3);
  const saved = JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))); delete saved.sponsors; await F._store.putSecret('share', new TextEncoder().encode(JSON.stringify(saved))); F.close();
  const F2 = await open({ name: 'w-9' }, fb); await sync([F2, X, W, Y2, Y, Z, V, U]);
  assert.ok(F2.lineage().every((l) => l.known === false), 'positive control: nothing says who let anyone in');
  const pg = world({ engine: F2, relayUrl: rl.url }); await pg.run(`pruneAsk('${pubOf(X)}')`);
  const html = sheetOf(pg), [goPart, stayPart] = html.split(PUI.COPY.stayHeading);
  assert.ok(stayPart !== undefined, 'the sheet has a list of those that stay'); assert.deepEqual(codesIn(goPart), [code(X)], 'X alone would go: nothing is guessed');
  assert.deepEqual(codesIn(stayPart), [W, Y2, Y, Z, V, U].map(code).sort(), 'the six that nothing can place are named as staying'); assert.ok(text(stayPart).includes(PUI.COPY.stayNote));
  await pg.run(`pruneGo('${pubOf(X)}')`);
  assert.deepEqual(live(F2), pubs(W, Y2, Y, Z, V, U), 'and they are still here'); const done = sheetOf(pg); assert.ok(text(done).includes(PUI.COPY.doneStay) && codesIn(done.split(PUI.COPY.doneStay)[1]).length === 6, 'the answer says so too');
});

test('10. a device that cannot be given a new key goes with them, and the sheet says so before it happens', async () => {
  const t = await tree('w-10'), { F, X, W, Y, all, rl, linkX } = t;
  const j = parseJoin(linkX), K = I.keyFromSeed(A.parseInvite(j.invite).seed), old = I.generateKey();
  A.grantCap(Y._handle, K, { subject: old.pub, writer: `guest.${old.pub.slice(0, 8)}.*`, scope: '*', rights: ['read', 'write'] }); await Y.settle(); await sync(all);
  assert.equal(F.devices().find((d) => d.pub === old.pub).ready, false, 'positive control: it cannot take a key');
  const pg = world({ engine: F, relayUrl: rl.url }); await pg.run(`pruneAsk('${pubOf(W)}')`);
  assert.deepEqual(codesIn(sheetOf(pg)), [code(W), old.pub.slice(0, 8)].sort(), 'W, and the one that cannot take a key'); assert.ok(text(sheetOf(pg)).includes(PUI.COPY.why['not-ready']));
  const had = new Set(live(F)); await pg.run(`pruneGo('${pubOf(W)}')`); assert.deepEqual([...had].filter((p) => !live(F).includes(p)).map((p) => p.slice(0, 8)).sort(), [code(W), old.pub.slice(0, 8)].sort(), 'both went, as said'); assert.ok(X);
});

test('11. A LINK MADE FOR A MEMBER attributes whoever joins by it: shown once in a sheet, then gone from the screen; the person who joined is in that member\'s branch', async () => {
  const t = await tree('w-11'), { F, W, X, all, rl, name } = t;
  const pg = world({ engine: F, relayUrl: rl.url }); pg.run('openNetwork()');
  assert.equal((sheetOf(pg).match(/memberLink\('/g) || []).length, 7, 'a button on each row, while the rules let members have a link');   // regex-ok: our own markup
  await pg.press(sheetOf(pg), new RegExp(`^memberLink\\('${pubOf(W)}'\\)`));
  const box = sheetOf(pg), link = (box.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1];   // regex-ok: our own markup
  assert.ok(link && link.startsWith('https://app.test/#join='), `the sheet shows a link a person can open: ${String(link).slice(0, 40)}`);
  assert.ok(text(box).includes(PUI.COPY.link.line('this person')) && text(box).includes(PUI.COPY.link.care), 'it says whose it is, and to send it with care'); assert.ok(text(box).includes(PUI.COPY.link.once), 'and that it is shown once');
  const raw = link.slice('https://app.test/#join='.length);
  const N1 = await open({ name, join: raw }); await sync([...all, N1]); await sync([...all, N1]);
  assert.deepEqual(F.lineage().find((l) => l.pub === pubOf(N1)).sponsors, [pubOf(W)], 'the device that joined by it is W\'s: that is what the link was made for');
  await pg.run(`pruneAsk('${pubOf(W)}')`); assert.ok(codesIn(sheetOf(pg)).includes(code(N1)), 'so cutting W off would take it too');
  // shown once
  pg.run('openNetwork()'); await pg.press(sheetOf(pg), new RegExp(`^memberLink\\('${pubOf(W)}'\\)`)); assert.ok(sheetOf(pg).includes(raw.slice(0, 40)), 'control: the sheet has it while it is open');
  pg.run('closeM()');
  const everywhere = [['the sheet', sheetOf(pg)], ['page store', [...pg.seen.store.entries()].join('|')], ['console', pg.seen.logs.join('|')], ['screen state', JSON.stringify([pg.cx.U, pg.cx.NETC, pg.cx.D, pg.run('PRUNE')])], ['the window', pg.run('sheetMore()')]];
  for (const [where, what] of everywhere) assert.ok(!what.includes(raw.slice(0, 40)), `the link is not in ${where} after the sheet closed`);
});

test('12. no link is made while the rules say only the founder adds people (no button; the card says why; a click that gets through says so and makes none), and none when the founder says no to the warning', async () => {
  const t = await tree('w-12'), { F, W, rl } = t, links = async () => Object.keys(((JSON.parse(new TextDecoder().decode(await F._store.getSecret('share'))).sponsors || {}).links) || {});
  const before = await links(); assert.ok(before.length >= 3, 'control: links were made for members');
  await RS.setRule(F, 'add', 'founder'); await RS.setRule(F, 'newDevice', 'write');
  assert.deepEqual(await links(), [], 'control: that rule ended the links made for members (the engine does this when what a link gives changes), so any link made now would show');
  const pg = world({ engine: F, relayUrl: rl.url }); pg.run('openNetwork()'); const html = sheetOf(pg);
  assert.ok(html.includes('pruneAsk(') && !html.includes('memberLink('), 'the cut-off button is still there; the link button is not');
  assert.ok(text(html).includes(PUI.COPY.linksOff) && !text(html).includes(PUI.COPY.introLinks), 'and the card says why');
  await pg.run(`memberLink('${pubOf(W)}')`); assert.equal(pg.seen.alerts.at(-1), PUI.COPY.errors.MEMBER_LINKS_OFF, 'a click that gets through is told, in plain words'); assert.ok(!/<textarea[^>]*readonly/.test(sheetOf(pg)));   // regex-ok: our own markup
  assert.deepEqual(await links(), [], 'and no link was made');
  await RS.setRule(F, 'add', 'members'); const back = world({ engine: F, relayUrl: rl.url }); back.run('openNetwork()'); assert.ok(sheetOf(back).includes('memberLink('), 'positive control: with the rule changed, the button is back');
  back.cx.mailShareOk = () => false; await back.run(`memberLink('${pubOf(W)}')`); assert.ok(!/<textarea[^>]*readonly/.test(sheetOf(back)), 'the warning about mail in this space is asked first, and a "no" makes no link');
  back.cx.mailShareOk = () => true; await back.run(`memberLink('${'0'.repeat(64)}')`); assert.equal(back.seen.alerts.at(-1), PUI.COPY.errors.NO_SUCH_MEMBER, 'a device that is not here gets none');
});

test('13. every word these screens add is a word of the modules, and plain: none of the technical words, none of the promises', async () => {
  const t = await tree('w-13'), { F, X, W, Y, rl } = t, G = Y;
  const wpg = world({ engine: wrap(F, { ...ok, lost: [{ writer: G.writer, seq: 3, listed: 2, from: 'head' }, { writer: pubOf(W), seq: 1, listed: 0, from: 'read' }], healed: [{ uri: 'u', place: 'Home', copied: 2, refused: 0 }] }), relayUrl: rl.url });
  const pg = world({ engine: F, relayUrl: rl.url }); pg.run('openNetwork()'); const win = sheetOf(pg);
  await pg.run(`pruneAsk('${pubOf(X)}')`); const preview = sheetOf(pg); await pg.run(`pruneGo('${pubOf(X)}')`); const done = sheetOf(pg);
  const t2 = await tree('w-13b', rl), pg2 = world({ engine: t2.F, relayUrl: rl.url }); await pg2.run(`memberLink('${pubOf(t2.W)}')`); const linkSheet = sheetOf(pg2);
  const mine = [wpg.run('witnessCard()'), pg.run('pruneCard()'), PUI.rowHtml({ pub: pubOf(X) }, { canLink: true }), preview, done, linkSheet];
  for (const piece of mine) assert.ok(piece.length > 0);
  const words = text(mine.join(' ')).toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  const codes = new Set([...codesIn(preview), ...codesIn(done), ...codesIn(linkSheet)].flatMap((c) => c.split(/[^a-z0-9]+/))), link = ((linkSheet.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1] || '').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: a code and a link are not language
  const read = words.filter((x) => !codes.has(x) && !link.includes(x));
  assert.deepEqual(NETUI.JARGON.filter((j) => !j.includes(' ') && read.includes(j)), [], 'no technical word');
  assert.deepEqual(RUI.PROMISES.filter((p) => read.includes(p)), [], 'no promise of safety, security or anonymity');
  assert.ok(win.length > 0 && text(win).includes(PUI.COPY.cut));
});

// ================================ WHAT IS NOT BUILT (typed gaps) ================================================================================================================================================
test('typed gap: a person in a pocket someone else founded cannot be cut off from here', { todo: 'typed gap: only the device that founded a pocket can cut a person off (a guest gets NOT_FOUNDER); the ask path (acct-ask+) carries one node at a time, so a branch needs a new ask kind' }, () => { assert.fail('not built'); });
test('typed gap: the Witness card and the cut-off sheet follow what is found while they are open', { todo: 'typed gap: the card is drawn when the network window opens or the Devices screen draws; a window that is already open is not drawn again when a loss is found, and a list that was shown is only checked again when the cut is asked for (test 8)' }, () => { assert.fail('not built'); });
test('typed gap: a cut-off run by two real people on two real devices in a real browser', { todo: 'typed gap: the preview and the window were looked at in a real browser (one founder, one guest, one relay); the cut itself and the link for a member were run only against real spaces in the page-level tests above, not by a person clicking, and not on two machines' }, () => { assert.fail('not built'); });
