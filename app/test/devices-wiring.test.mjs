// The Devices screens' wiring: the rules list, the recovery phrase and the joining of two networks, as the PAGE puts them on the screen and answers a click. The modules are tested on their own (rules.test.mjs,
// rules-ui.test.mjs, account-recovery.test.mjs, recovery-ui.test.mjs, splice-pockets.test.mjs, splice-ui.test.mjs); this file asks about the seams between them and index.html: that the right space is handed to each
// module, that the screen a guest sees has no button only the maker may press, that a phrase is held only while its sheet is open, that a new space is given its starting rules before it is first shared, and that the
// words are the modules' words, not the page's.
// The page's own code is cut out of index.html (the block between its two comments, and the few functions it leans on) and run against REAL spaces (real engines, a real relay) with a small stand-in for the document.
// A handler is pressed the way a person presses it: the text of its onclick or onchange, taken from the HTML the page drew, is run.
// What would show it wrong, each with a positive control first: a handler the page never defined; a choice written into the wrong space (the account's log, or the pocket's); a button for the maker on a guest's screen;
// a phrase still in the page after its sheet closed; a new space with no starting rules; a sentence about what the rules do not hold missing from the screen.
// PAGE_HTML (a path) reads another copy of the page: how the deliberate breaks were run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { httpCarrier } from '../net.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import * as RUI from '../rules-ui.mjs';
import * as RCU from '../recovery-ui.mjs';
import * as RCA from '../keys/ins-pattern/account-recovery.mjs';
import * as SPP from '../splice-pockets.mjs';
import * as SPU from '../splice-ui.mjs';
import * as NETUI from '../network-ui.mjs';
import * as ACCOUNT from '../keys/ins-pattern/account-store.mjs';
import { APPS } from '../installs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(process.env.PAGE_HTML || path.join(app, 'index.html'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const BLOCK = between('/* ---- rules for a space, a recovery phrase', '/* ---- end of rules, recovery phrase');
const AFTER_OPEN = line("if(!LOG.length&&ENGINE.role==='solo'){await seedStart()");   // what afterOpen does for a space that has nothing in it
const SUPPORT = [line('const esc='), line('function openSheet('), line('function closeM('), between('async function removeNow(', 'function removeAsk('), line('function netSummary('), line('function openNetwork('), between('function accountCard(', 'async function accountOpenFrame('), between('function sumE(', 'function vLog(')].join('\n');

const relays = [], spaces = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };
const sync = async (all, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
/** the rule entries a space's log holds (a log also grows by entries of its own that say nothing about rules) */
const ruleEntries = (s) => s.raw().filter((e) => e.kind === 'rule-set').length;
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup

/** a pocket made by its founder, shared over a relay, with `n` devices that opened its link */
async function pocket(name, n = 0, rl = null) {
  rl ||= await relay();
  const F = await open({ name }), link = await F.share({ routes: [`relay:${rl.url}`] }); await F.settle();
  const members = []; for (let i = 0; i < n; i++) members.push(await open({ name, join: link }));
  await sync([F, ...members]); return { F, members, link, rl, all: [F, ...members] };
}

/** the person's account space: made on its own device, shared over a relay, with the account in it (as accountStart makes it) */
async function account(rl) { const A = await open({ name: 'My devices' }); await A.share({ routes: [`relay:${rl.url}`] }); await A.settle(); ACCOUNT.createAccount(A); return A; }

/** the page, with a small stand-in for the document, run on one device. `engine` is this page's space, `acct` the account's own space (or null), `frames` the other spaces open beside it. */
function world({ engine, acct = null, frames = [], relayUrl = '', join = null }) {
  const seen = { alerts: [], confirms: [], snacks: [], saved: [], clipboard: [], renders: 0, warns: [], logs: [], store: new Map(), opened: [], closedFrames: [], joined: [], registered: [] };
  const sheet = { _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = v; input.value = ''; box.value = ''; }, querySelector(sel) { return sel === 'textarea[readonly]' && /<textarea\b[^>]*\breadonly\b/.test(this._h) ? { value: '' } : null; } };   // regex-ok: our own markup
  const input = { value: '', focus() {} }, box = { value: '' }, modal = { on: false, classList: { add() { modal.on = true; }, remove() { modal.on = false; }, contains: (c) => c === 'on' && modal.on } };
  const listeners = [];
  const document = { getElementById: (id) => (id === 'sheet' ? sheet : id === 'modal' ? modal : id === 'recoverPhrase' ? (/id="recoverPhrase"/.test(sheet._h) ? input : null) : null), querySelector: (sel) => (sel === '[data-splice-text]' && sheet._h.includes('data-splice-text') ? box : null), querySelectorAll: () => [], addEventListener: (t, f) => listeners.push([t, f]) };   // regex-ok: our own markup
  const frameList = frames.map((E) => ({ contentWindow: { ENGINE: E } }));
  const host = { ENGINE: engine, acctEngine: () => acct, document: { querySelectorAll: (s) => (s === 'iframe.account' ? frameList : []) } };
  const cx = {
    console: { log: (...a) => seen.logs.push(a.join(' ')), info: (...a) => seen.logs.push(a.join(' ')), debug: (...a) => seen.logs.push(a.join(' ')), error: (...a) => seen.logs.push(a.join(' ')), warn: (...a) => { seen.warns.push(a.join(' ')); seen.logs.push(a.join(' ')); } },
    document, ENGINE: engine, U: { sel: 'net' }, NETC: {}, NETINV: [], D: {}, LOG: [], window: null, ACCT_KEY: 'foldbase-account-space', ACCT: {}, accountsHost: () => host,
    localStorage: { setItem: (k, v) => seen.store.set(k, String(v)), getItem: (k) => (seen.store.has(k) ? seen.store.get(k) : null), removeItem: (k) => seen.store.delete(k) },
    acctName: () => (acct ? 'My devices 1' : null), acctEngine: () => acct, relayOfPage: () => relayUrl, onThisComputer: () => false, EODB_HTTP: httpCarrier, EODB_ACCOUNT: ACCOUNT, EODB_NETUI: NETUI,
    fold: () => ({}), render: () => { seen.renders++; }, refreshInvites: () => {}, refreshLog: () => {}, ic: () => '', spaceLabel: (n) => `the space ${n}`, snack: (t) => seen.snacks.push(t), downloadText: (n, t) => seen.saved.push([n, t]),
    alert: (m) => seen.alerts.push(String(m)), confirm: (m) => { seen.confirms.push(String(m)); return cx.__confirm; }, __confirm: true,
    navigator: { clipboard: { writeText: async (t) => { seen.clipboard.push(t); } } },
    accountOpenFrame: async (name, hash) => { seen.opened.push([name, hash]); return join(String(hash).slice('#join='.length)); }, closeAccountFrame: (n) => seen.closedFrames.push(n), convRegister: (n) => seen.registered.push(n), accountTick: async () => {},
    seedStart: async () => {},
    __BOOT: { spaceOf: (l) => 'My devices 1' },
  };
  cx.window = cx; cx.window.__EODB_BOOT = cx.__BOOT;
  vm.createContext(cx);
  vm.runInContext(SUPPORT, cx);
  // the page's six lazy imports are the page's own business (a test below reads them); here the modules are handed in
  vm.runInContext(BLOCK.replace(/^lazyNet\(import.*$/m, '').replace(/^const lazyNet=.*$/m, ''), cx);   // regex-ok: our own source
  vm.runInContext('RS=__m.RS;RUI=__m.RUI;RCU=__m.RCU;RCA=__m.RCA;SPP=__m.SPP;SPU=__m.SPU;', Object.assign(cx, { __m: { RS, RUI, RCU, RCA, SPP, SPU } }));
  const run = (code) => vm.runInContext(code, cx);
  /** press every control in `html` whose handler text matches `want` (a RegExp over the handler), with `this` as `self` */
  const handlers = (html) => [...html.matchAll(/\bon(click|change)="([^"]*)"/g)].map((m) => ({ kind: m[1], code: m[2] }));   // regex-ok: our own markup
  const press = async (html, want, self = {}) => { const h = handlers(html).filter((x) => want.test(x.code)); assert.ok(h.length, `a control for ${want} is drawn`); let last; for (const x of h) last = await new vm.Script(`(function(){return ${x.code}})`).runInContext(cx).call(self); return last; };   // the handler's own work is waited for: what it does is on the screen after it
  const click = async (kind, attrs = {}) => { const b = { dataset: { splice: kind, ...attrs } }; for (const [t, f] of listeners) if (t === 'click') await f({ target: { closest: (s) => (s === '[data-splice]' ? b : null) } }); };
  return { cx, seen, run, press, handlers, click, sheet, input, box, modal, document, listeners };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('0. the page imports exactly what it needs, each file is in the install list, and each one it names exists', () => {
  const names = [...BLOCK.matchAll(/import\('\.\/([a-z/-]+\.mjs)'\)/g)].map((m) => m[1]).sort();   // regex-ok: JavaScript source, not language
  assert.deepEqual([...new Set(names)], ['keys/ins-pattern/account-recovery.mjs', 'recovery-ui.mjs', 'rules-space.mjs', 'rules-ui.mjs', 'splice-pockets.mjs', 'splice-ui.mjs']);
  const web = APPS.find((a) => a.id === 'web-app').files.map((f) => f.replace(/^app\//, ''));
  for (const n of names) { assert.ok(fs.existsSync(path.join(app, n)), `${n} exists`); assert.ok(web.includes(n), `${n} is in the web app's files (installs.mjs)`); }
  for (const dep of ['hyphae/rules.mjs', 'hyphae/recovery.mjs', 'hyphae/splice.mjs']) assert.ok(web.includes(dep), `${dep} is in the web app's files`);
});

test('1. THE RULES LIST: a founder\'s Devices screen draws the list with a choice for each rule, and the plain words, including what is not held', async () => {
  const { F } = await pocket('Work');
  const w = world({ engine: F }), card = w.run('rulesCard()');
  assert.ok(card.includes(RUI.COPY.title.toUpperCase()), 'the list has its heading');
  assert.equal((card.match(/<select\b/g) || []).length, 2, 'a choice for each of the two rules');   // regex-ok: our own markup
  assert.ok(text(card).includes(RUI.COPY.introYou), 'in the voice of the person who made the space');
  assert.ok(text(card).includes(RUI.COPY.limit), 'it says what is NOT held: anyone with a link can look until they are taken out');
  await w.press(card, /^setRule\('add'/, { value: 'approve' });
  assert.equal(w.seen.alerts.length, 0, 'the choice is a handler the page defines, and it answers without complaint');
  assert.equal(RS.effectiveOf(F).add, 'approve');
});

test('2. a choice is written into THIS space, and the screen then shows it; the account\'s log is left alone', async () => {
  const { F, rl } = await pocket('Work'); const A = await account(rl);
  const w = world({ engine: F, acct: A });
  const before = { here: RS.rulesOf(F), there: ruleEntries(A) };
  assert.deepEqual(before.here, {}, 'control: nothing chosen yet');
  await w.press(w.run('rulesCard()'), /^setRule\('add'/, { value: 'approve' });
  assert.equal(RS.effectiveOf(F).add, 'approve', 'the pocket\'s own log holds it');
  assert.equal(RS.rulesOf(F).add.value, 'approve');
  assert.equal(ruleEntries(A), before.there, 'and no rule was written into the account\'s log');
  assert.ok(w.seen.renders > 0, 'the screen is drawn again');
  assert.match(w.run('rulesCard()'), /<option value="approve" selected>/, 'and now shows it chosen');   // regex-ok: our own markup
  // the details sheet is drawn again when it is the sheet that was open
  w.run('openNetwork()'); assert.ok(w.modal.on, 'control: the sheet is open');
  await w.press(w.sheet.innerHTML, /^setRule\('newDevice'/, { value: 'read' });
  assert.equal(RS.effectiveOf(F).newDevice, 'read');
  assert.match(w.sheet.innerHTML, /<option value="read" selected>/, 'the open sheet shows the new choice');   // regex-ok: our own markup
});

test('3. A GUEST reads the list and has no choice, no "let in" and no "take out"; and a click that gets through changes nothing', async () => {
  const { F, members, all } = await pocket('Work', 1); const D = members[0];
  const w = world({ engine: D }), card = w.run('rulesCard()');
  assert.ok(text(card).includes(RUI.COPY.introMember) && !text(card).includes(RUI.COPY.introYou), 'in the voice of a member');
  assert.ok(text(card).includes(RUI.COPY.limit), 'the sentence about what is not held is there for them too');
  assert.equal(w.handlers(card).length, 0, 'no control at all');
  assert.doesNotMatch(card, /<select|letInDevice|removeDevice|<button/, 'nothing only the maker may press');   // regex-ok: our own markup
  // positive control: the founder\'s card has them
  const f = world({ engine: F }); assert.match(f.run('rulesCard()'), /<select/);   // regex-ok: our own markup
  // a modified page that calls the handler anyway: the module refuses, the page says so, nothing changes
  const before = RS.rulesOf(D); await w.run("setRule('add','members')");
  assert.equal(w.seen.alerts.length, 1, 'it is said'); assert.match(w.seen.alerts[0], /only the device that made this space/);   // regex-ok: the module's message
  await sync(all); assert.deepEqual(RS.rulesOf(F), before, 'and the founder\'s rules are what they were');
  assert.equal(D.raw().filter((e) => e.kind === 'rule-set').length, 0, 'and the guest wrote no rule entry at all');
});

test('4. devices waiting for a yes: "Let this device change things" and "Take it out" work through the page', async () => {
  const rl = await relay(), F = await open({ name: 'Work' });
  await RS.setRule(F, 'add', 'founder');                      // what a new space starts with
  const link = await F.share({ routes: [`relay:${rl.url}`] }); await F.settle();
  const D = await open({ name: 'Work', join: link }), E = await open({ name: 'Work', join: link }); await sync([F, D, E]);
  const w = world({ engine: F }); let card = w.run('rulesCard()');
  assert.equal(RS.pendingOf(F).length, 2, 'control: both devices are waiting');
  assert.ok(text(card).includes(RUI.COPY.waiting.help), 'the screen says they are waiting');
  assert.equal((card.match(/letInDevice\('/g) || []).length, 2, 'a button for each');   // regex-ok: our own markup
  const pubD = D.devicePub, pubE = E.devicePub;
  await w.press(card, new RegExp(`^letInDevice\\('${pubD}'\\)`)); await sync([F, D, E]);   // regex-ok: our own markup
  assert.deepEqual(RS.pendingOf(F).map((d) => d.pub), [pubE], 'the one that was let in is no longer waiting');
  assert.equal(F.devices().find((d) => d.pub === pubD).mirror, false, 'it writes now');
  card = w.run('rulesCard()');
  w.cx.__confirm = false; await w.press(card, new RegExp(`^removeDevice\\('${pubE}'\\)`));   // regex-ok: our own markup
  assert.equal(w.seen.confirms.length, 1); assert.ok(w.seen.confirms[0].startsWith('Take '), 'asks first, in the module\'s words');
  assert.ok(F.devices().some((d) => d.pub === pubE), 'control: a "no" takes nothing out');
  w.cx.__confirm = true; await w.press(card, new RegExp(`^removeDevice\\('${pubE}'\\)`));   // regex-ok: our own markup
  assert.ok(!F.devices().some((d) => d.pub === pubE), 'a "yes" takes it out');
  assert.ok(F.devices().some((d) => d.pub === pubD), 'and the one that was let in stays');
});

test('5. a NEW space is given the person\'s starting rules before it is first shared; the rules already there are not touched', async () => {
  const A = await account(await relay()); RS.setDefault(A, 'add', 'approve');
  const P = await open({ name: 'New space' });
  assert.deepEqual(RS.rulesOf(P), {}, 'control: nothing before');
  const w = world({ engine: P, acct: A });
  await w.run(`(async()=>{${AFTER_OPEN}})()`);
  const rules = RS.rulesOf(P);
  assert.equal(rules.add.value, 'approve', 'the person\'s own default was copied');
  assert.equal(rules.newDevice.value, 'write', 'and where a new space starts, for the one they never set');
  assert.ok(!P.report().share, 'the space has not been shared: this came first');
  const n = ruleEntries(P); await w.run('rulesStart()'); assert.equal(ruleEntries(P), n, 'again changes nothing');
  await RS.setRule(P, 'add', 'members'); await w.run('rulesStart()'); assert.equal(RS.effectiveOf(P).add, 'members', 'and what the founder chose since is never overwritten');
  // a person with no account: a new space starts where new spaces start
  const Q = await open({ name: 'Other' }); const q = world({ engine: Q }); await q.run(`(async()=>{${AFTER_OPEN}})()`);
  assert.equal(RS.effectiveOf(Q).add, 'founder'); assert.equal(RS.effectiveOf(Q).newDevice, 'write');
  // a space that already has something in it is not a new space: its log is not touched
  const R = await open({ name: 'Old' }); const r = world({ engine: R, acct: A }); r.cx.LOG = [{ id: 'x' }]; await r.run(`(async()=>{${AFTER_OPEN}})()`);
  assert.deepEqual(RS.rulesOf(R), {}, 'a space with a log is left as it was');
});

test('6. the person\'s defaults: only on a device of the person, and a choice goes into the ACCOUNT\'s log and never into the space on screen', async () => {
  const A = await account(await relay()), P = await open({ name: 'Work' });
  const w = world({ engine: P, acct: A }), card = w.run('defaultsCard()');
  assert.ok(card.includes(RUI.COPY.defaults.title.toUpperCase()), 'the maker of the account sees them');
  const before = { acct: ruleEntries(A), pocket: ruleEntries(P) };
  await w.press(card, /^setDefaultRule\('add'/, { value: 'members' });
  assert.equal(RS.defaultsOf(A).add.value, 'members', 'written in the account\'s log');
  assert.equal(ruleEntries(P), before.pocket, 'no rule was written into the space on screen');
  assert.equal(ruleEntries(A), before.acct + 1, 'one was written in the account\'s log');
  assert.match(w.run('defaultsCard()'), /<option value="members" selected>/);   // regex-ok: our own markup
  // not drawn where there is no account on this device
  assert.equal(world({ engine: P }).run('defaultsCard()'), '');
});

test('7. THE RECOVERY PHRASE: made from the card, shown once in a sheet, held only while the sheet is open, and in no place the page keeps', async () => {
  const rl = await relay(), A = await account(rl);
  const P = await open({ name: 'Work' }), w = world({ engine: P, acct: A, relayUrl: rl.url });
  const card = w.run('recoveryCard()');
  assert.ok(card.includes(RCU.COPY.recovery.title.toUpperCase()) && /recoveryMake\(\)/.test(card), 'the card offers to make one');   // regex-ok: our own markup
  await w.press(card, /^recoveryMake\(\)/);
  const phrase = (w.sheet.innerHTML.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1];   // regex-ok: our own markup
  assert.match(phrase || '', /^FBRK-([A-Z0-9]{4}-){7}[A-Z0-9]{4}$/, 'the sheet shows a phrase'); assert.ok(w.modal.on);
  assert.ok(text(w.sheet.innerHTML).includes(RCU.COPY.recovery.once), 'and says it is shown once');
  assert.ok(w.run('recoveryCard()').includes(RCU.COPY.recovery.have), 'the card now says one is set up');
  assert.equal(JSON.stringify(w.run('RCV')), '{}', 'nothing is left in the page\'s state');
  const everywhere = () => [['page store', [...w.seen.store.entries()].join('|')], ['account log', JSON.stringify(A.raw())], ['this space\'s log', JSON.stringify(P.raw())], ['console', w.seen.logs.join('|')], ['screen state', JSON.stringify([w.cx.U, w.cx.NETC, w.cx.D, w.run('RCV'), w.cx.ACCT])], ['the screen', w.run('netMore()')]];
  for (const [where, what] of everywhere()) assert.ok(!what.includes(phrase), `the phrase is not in ${where}`);
  await w.run('recoveryCopy()'); assert.deepEqual(w.seen.clipboard, [phrase], 'copy copies it'); assert.deepEqual(w.seen.snacks, [RCU.COPY.recovery.copied]);
  w.run('recoverySave()'); assert.equal(w.seen.saved.length, 1); assert.equal(w.seen.saved[0][1], RCU.phraseFile(phrase, new Date(w.seen.saved[0][1].match(/Made: (\S+)/)[1]))); assert.ok(!w.seen.saved[0][0].includes(phrase), 'the file\'s name is not the phrase');   // regex-ok: our own text
  // "I have kept it" closes the sheet, and the phrase is gone from it and from the page
  await w.press(w.sheet.innerHTML, /^recoveryKept\(\)/);
  assert.ok(!w.sheet.innerHTML.includes(phrase), 'the phrase is not in the sheet after it closed'); assert.equal(w.run('PHRASE'), null); assert.ok(!w.modal.on);
  w.run('recoveryCopy()'); assert.deepEqual(w.seen.clipboard, [phrase], 'control: a stale button copies nothing now');
  for (const [where, what] of everywhere()) assert.ok(!what.includes(phrase), `still not in ${where}`);
  // closing the sheet any other way does the same
  const again = world({ engine: P, acct: A, relayUrl: rl.url });
  RCA.endRecovery(A); assert.equal(RCA.recoveryState(A).have, false, 'control: ended');
  await again.run('recoveryMake()'); const p2 = (again.sheet.innerHTML.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1]; assert.ok(p2 && p2 !== phrase);
  again.run('closeM()'); assert.ok(!again.sheet.innerHTML.includes(p2), 'closing the sheet clears the phrase'); assert.equal(again.run('PHRASE'), null);
});

test('8. ending the phrase asks first and ends it; a failure is said in the module\'s words; the recovery node is not listed as a device', async () => {
  const rl = await relay(), A = await account(rl);
  const P = await open({ name: 'Work' }), w = world({ engine: P, acct: A, relayUrl: rl.url });
  await w.run('recoveryMake()'); w.run('recoveryKept()');
  assert.equal(RCA.recoveryState(A).have, true, 'control: one is set up');
  assert.ok(ACCOUNT.devices(A).some((d) => d.recovery), 'control: the account holds a node for it');
  assert.equal(ACCOUNT.devices(A).length, 2, 'control: the account has two nodes, this device and the phrase\'s');
  const list = w.run('accountCard()');
  assert.ok(text(list).includes(NETUI.COPY.account.count(1)), 'the list counts one device: the phrase\'s node is not a device');
  assert.ok(!text(list).includes(NETUI.COPY.account.count(2)));
  w.cx.__confirm = false; await w.press(w.run('recoveryCard()'), /^recoveryEnd\(\)/);
  assert.equal(w.seen.confirms.at(-1), RCU.COPY.recovery.endAsk); assert.equal(RCA.recoveryState(A).have, true, 'a "no" ends nothing');
  w.cx.__confirm = true; await w.press(w.run('recoveryCard()'), /^recoveryEnd\(\)/);
  assert.equal(RCA.recoveryState(A).have, false, 'a "yes" ends it');
  // a second device of the account cannot make one: the card says who can
  const B2 = await open({ name: 'second' }); const x = world({ engine: P, acct: B2, relayUrl: rl.url });
  await x.run('recoveryMake()'); assert.equal(x.run('RCV').error, RCU.COPY.recovery.errors.NO_ACCOUNT, 'an account space with no account says so, in the module\'s words');
});

test('9. "I lost all my devices": a new device with the phrase takes the account back through the page, and a wrong phrase does nothing', async () => {
  const rl = await relay(), A = await account(rl);
  const P = await open({ name: 'Work' }), old = world({ engine: P, acct: A, relayUrl: rl.url });
  await old.run('recoveryMake()'); const phrase = (old.sheet.innerHTML.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1]; old.run('recoveryKept()');   // regex-ok: our own markup
  await A.settle(); await A.syncOnce();
  // the new device: no account here
  let joined = 0; const N = await open({ name: 'Fresh' });
  const join = async (l) => { joined++; return open({ name: 'Mine', join: l }); };
  const w = world({ engine: N, acct: null, relayUrl: rl.url, join });
  const card = w.run('recoveryCard()'); assert.ok(text(card).includes(RCU.COPY.recovery.use.title), 'the Devices screen offers it');
  await w.press(card, /^recoveryAsk\(\)/); assert.ok(w.sheet.innerHTML.includes('id="recoverPhrase"'), 'the form opens in a sheet');
  w.input.value = 'FBRK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'; await w.press(w.sheet.innerHTML, /^recoveryGo\(\)/);
  assert.ok(text(w.sheet.innerHTML).includes(RCU.COPY.recovery.errors.NOT_FOUND), 'a wrong phrase is said, in the module\'s words');
  assert.equal(joined, 0, 'and nothing was joined'); assert.equal(w.seen.store.size, 0, 'nothing was remembered'); assert.equal(w.input.value, 'FBRK-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', 'what was typed is still there to fix');
  w.input.value = 'not a phrase'; await w.run('recoveryGo()'); assert.ok(text(w.sheet.innerHTML).includes(RCU.COPY.recovery.errors.BAD_PHRASE));
  w.input.value = phrase; await w.run('recoveryGo()');
  assert.equal(joined, 1, 'the right phrase joined the account\'s space once');
  assert.equal(w.seen.store.get('foldbase-account-space'), 'My devices 1', 'and this device now knows its account');
  assert.ok(text(w.sheet.innerHTML).includes(RCU.COPY.recovery.back(1)), 'it says the account is back, and that the earlier device is locked out');
  assert.ok(!w.sheet.innerHTML.includes(phrase), 'the phrase is not left on the screen');
  assert.ok(![...w.seen.store.values()].some((v) => v.includes(phrase)) && !w.seen.logs.join('|').includes(phrase), 'nor in storage or the console');
});

test('10. JOINING TWO NETWORKS: the sheet\'s buttons, pressed in turn on the two founders\' pages, join them; a member sees only who can; an unreadable paste says so and changes nothing', async () => {
  const a = await pocket('Work'), b = await pocket('Home');
  const A = world({ engine: a.F, frames: [b.F] }), Bw = world({ engine: b.F, frames: [a.F] });
  const sheetA = () => A.run('spliceCard()'), sheetB = () => Bw.run('spliceCard()');
  assert.ok(text(sheetA()).includes(SPU.COPY.none), 'control: not joined');
  for (const act of ['copy', 'offer', 'answer', 'accept']) assert.ok(sheetA().includes(`data-splice="${act}"`), `the founder's sheet has ${act}`);
  A.sheet.innerHTML = sheetA(); Bw.sheet.innerHTML = sheetB();
  await A.click('copy'); const details = A.box.value; assert.ok(details.startsWith('hyphae-splice-party/1.'), 'copy puts the details in the box'); assert.deepEqual(A.seen.clipboard, [details]);
  Bw.box.value = details; await Bw.click('offer'); const offer = Bw.box.value; assert.ok(offer && offer !== details, 'an offer');
  assert.deepEqual(SPP.agreementsIn(a.F), [], 'control: nothing is written by an offer');
  A.box.value = offer; await A.click('answer'); const finished = A.box.value;
  assert.equal(SPP.agreementsIn(a.F).length, 1, 'the maker of the first network said yes: it is in that network');
  assert.ok(finished && finished !== offer, 'and the finished agreement is in the box to send back');
  assert.ok(A.sheet.innerHTML.includes(SPU.COPY.state.unseen('the space ' + b.F.name)) || A.sheet.innerHTML.includes(SPU.COPY.state.counts('the space ' + b.F.name)), 'the sheet says "Joined with" and the name of the other network');
  Bw.box.value = finished; await Bw.click('accept'); assert.equal(SPP.agreementsIn(b.F).length, 1, 'accepted on the other side');
  assert.ok(text(Bw.sheet.innerHTML).includes('Joined with'), 'and it shows there too');
  // a note where the two disagree is shown, and "make mine say what the other says" settles it
  await b.F.setAudience('others'); Bw.sheet.innerHTML = Bw.run('spliceCard()'); A.sheet.innerHTML = A.run('spliceCard()');
  assert.ok(A.sheet.innerHTML.includes('data-splice="settle"'), 'the clash has a button on the founder\'s sheet');
  const key = (A.sheet.innerHTML.match(/data-splice="settle" data-key="([^"]+)"/) || [])[1]; await A.click('settle', { key });   // regex-ok: our own markup
  assert.equal(a.F.audience(), 'others', 'the founder\'s own network now says what the other says');
  assert.ok(!A.run('spliceCard()').includes('data-splice="settle"'), 'and the note is gone');
  // an unreadable paste: said, plainly, and nothing is written
  const C = await pocket('Third'), cw = world({ engine: C.F }); cw.sheet.innerHTML = cw.run('spliceCard()'); cw.box.value = 'this is not details';
  await cw.click('offer'); assert.equal(cw.seen.alerts.length, 1); assert.ok(cw.seen.alerts[0].length > 10 && !/undefined|\[object/.test(cw.seen.alerts[0]), 'a plain message: ' + cw.seen.alerts[0]);   // regex-ok: our own copy
  assert.equal(SPP.agreementsIn(C.F).length, 0);
  cw.box.value = ''; await cw.click('accept'); assert.equal(cw.seen.alerts.length, 2, 'an empty box is refused too');
  // a member: the line that says who can, and no button
  const m = world({ engine: a.members[0] || (await open({ name: 'Work', join: a.link })) }), card = m.run('spliceCard()');
  assert.ok(text(card).includes(SPU.COPY.onlyMaker)); assert.doesNotMatch(card, /data-splice=/, 'no button for a member');   // regex-ok: our own markup
});

test('11. the change history says a rule changed, in the module\'s words, and the Devices sheet carries the list and the joining sheet', async () => {
  const { F } = await pocket('Work'); const w = world({ engine: F });
  assert.equal(w.run("sumE({op:'rule=',body:{rule:'add',value:'founder'}})"), RUI.historyLine({ rule: 'add', value: 'founder' }));
  assert.equal(w.run("sumE({op:'rule=',body:{rule:'nonsense',value:'x'}})"), 'Rule changed', 'a body that is not a rule still says something');
  w.run('openNetwork()'); const html = w.sheet.innerHTML;
  assert.ok(html.includes(NETUI.COPY.details.title), 'control: the details sheet is still there'); assert.ok(html.includes(RUI.COPY.title.toUpperCase()), 'with the rules list'); assert.ok(html.includes(SPU.COPY.title), 'and the joining sheet');
  assert.ok(html.indexOf(NETUI.COPY.details.title) < html.indexOf(RUI.COPY.title.toUpperCase()), 'after the details, not before');
});

test('12. the page adds its cards to the Devices screen and a new space\'s starting rules to the way a space opens, where the modules say', () => {
  const body = between('function vNetwork(', '\n}\n');
  assert.ok(body.includes('accountCard()') && body.includes('netMore()'), 'control: both are on the Devices screen');
  assert.ok(body.indexOf('accountCard()') < body.indexOf('netMore()'), 'the cards come after the account card');
  assert.ok(/await seedStart\(\);if\(typeof rulesStart==='function'\)await rulesStart\(\);/.test(AFTER_OPEN), 'a new space gets its rules right after it is made, before anything shares it');   // regex-ok: JavaScript source
  assert.match(between('function accountCard(', 'async function accountOpenFrame('), /devices\(E\)\.filter\(d=>!d\.recovery\)/);   // regex-ok: JavaScript source
});

test('13. every word the page adds to these screens is a word of the modules, and plain: none of the technical words, none of the promises', async () => {
  const rl = await relay(), A = await account(rl);
  const a = await pocket('Work', 1), b = await pocket('Home');
  const founder = world({ engine: a.F, acct: A, frames: [b.F], relayUrl: rl.url }), guest = world({ engine: a.members[0] });
  await founder.run('recoveryMake()'); const sheet = founder.sheet.innerHTML; founder.run('recoveryKept()');
  const noAccount = world({ engine: b.F });
  const pieces = [founder.run('netMore()'), guest.run('netMore()'), noAccount.run('netMore()'), founder.run('spliceCard()'), guest.run('spliceCard()'), sheet, RCU.recoverFormHtml({ error: RCU.COPY.recovery.errors.NOT_FOUND }), RCU.recoveredHtml({ retired: [1], others: [1] })];
  const words = text(pieces.join(' ')).toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  const phrase = (sheet.match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1].toLowerCase().split(/[^a-z0-9]+/);   // the phrase itself is not language
  const read = words.filter((x) => !phrase.includes(x));
  assert.deepEqual(NETUI.JARGON.filter((j) => !j.includes(' ') && read.includes(j)), [], 'no technical word');
  assert.deepEqual(RUI.PROMISES.filter((p) => read.includes(p)), [], 'no promise of safety, security or anonymity');
  assert.ok(text(founder.run('netMore()')).includes(RUI.COPY.limit), 'and the advisory sentence is on the Devices screen');
});
