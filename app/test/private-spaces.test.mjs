// A person's own ACCOUNT space and a private CONVERSATION between two people must not be given the founder's "only I add people" starting rule, whatever the page does for a new pocket.
// WHY: a rule of "founder only" makes the link the space gives read only, and a device that arrives on it can look and cannot write until the founder lets it in (rules.mjs, engine letIn). The account's second device
// has to WRITE its own join record, and the other person in a conversation has to write to it, so a starting rule written into either one would stop "add another of my devices" and "start a private conversation"
// from working, silently. These tests run the page's own code (the whole networks section of index.html: accountStart, accountAdd, startConversation, and the new-space branch of afterOpen with rulesStart)
// against REAL spaces over a real relay, in the order the page does it: the new space is opened in a frame of its own, the frame runs afterOpen (rulesStart), then the opener shares it, a second device opens the
// link, and that device writes. A pocket a person makes to share with others is the control: it DOES get the rule, so a skipped write is not a rule that never worked.
// What would show it wrong, each with a positive control first: the account's second device not in the account or not able to write; the other person in a conversation unable to write; a private space that holds
// a starting rule; a pocket that holds none; the Rules list drawn for either private space where the founder could press a choice that breaks it.
// PAGE_HTML (a path) reads another copy of the page: how the deliberate breaks were run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as RS from '../rules-space.mjs';
import * as RUI from '../rules-ui.mjs';
import * as RCU from '../recovery-ui.mjs';
import * as RCA from '../keys/ins-pattern/account-recovery.mjs';
import * as SPP from '../splice-pockets.mjs';
import * as SPU from '../splice-ui.mjs';
import * as NETUI from '../network-ui.mjs';
import * as ACCOUNT from '../keys/ins-pattern/account-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(process.env.PAGE_HTML || path.join(app, 'index.html'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const NETWORKS = between('/* networks: which network and which device this is', '/* a bridge on this computer: a small program');   // what conversation-screen.test.mjs runs too
const AFTER_OPEN = line("if(!LOG.length&&ENGINE.role==='solo'){await seedStart()");
const SUPPORT = line('const esc=');

const relays = [], spaces = [];
after(async () => { for (const s of spaces) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close().catch(() => {}); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, passphrase: 'pw', iterations: 1000, syncMs: 3_600_000, ...extra }); spaces.push(s); return s; };
const sync = async (all, rounds = 4) => { for (let r = 0; r < rounds; r++) for (const s of all) { await s.settle(); await s.syncOnce(); } };
const ruleEntries = (s) => s.raw().filter((e) => e.kind === 'rule-set').length;
const say = (s, id) => s.append('ws+', { id, name: id });
const counts = (s, id) => s.view().some((e) => e.op === 'ws+' && e.body.id === id && e.ok);   // the entry is in the log AND counts (a device that may not write leaves an entry that does not)
const mine = async (founder, dev) => { assert.equal(await founder.verifyMember(dev.devicePub, await dev.myCode()), true); founder.markMine(dev.devicePub); };

/**
 * ONE WINDOW OF THE PAGE (the top window, or the frame a new space is opened in): the networks section of index.html run in a vm, with a stand-in for the document, and `frames` that really boot a new space the way the
 * page does: open it, run afterOpen's new-space branch on it (rulesStart), and only then does the opener's `frameEngine` find it.
 * `parent` is the window that opened this one (null for the top window); `engine` this window's own space; `name` the space's name (window.__SPACE).
 */
function windowOf({ engine, name = 'Work', parent = null, relayUrl = '', boot = true }) {
  const store = new Map(), alerts = [], sheets = [], frames = new Map();
  const cx = {
    console, setTimeout, setInterval: () => 1, clearInterval: () => {}, Date, JSON, Math, Promise,
    ENGINE: engine, EODB_NETUI: NETUI, EODB_ACCOUNT: ACCOUNT, U: { sel: 'net' }, D: {}, LOG: [], NETC: {}, NETINV: [], ic: () => '', ACCOUNTS: frames, __SPACE_NAME: name,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: { getElementById: () => ({ classList: { contains: () => false, add() {}, remove() {} }, innerHTML: '' }), querySelectorAll: () => [], querySelector: () => null, addEventListener: () => {} },
    accountsHost: () => parent || cx, switchSpace: () => {}, closeM: () => {}, listSpaces: () => JSON.parse(store.get('eodb-spaces') || '[]'), currentSpace: () => 'Work', render: () => {}, fold: () => ({}), refreshLog: () => {},
    openSheet: (h) => sheets.push(h), alert: (m) => alerts.push(String(m)), qrFor: async () => 'data:image/svg+xml;charset=utf-8,PICTURE', relayOfPage: () => relayUrl, seedStart: async () => {},
    openAccountFrame: (n, hash) => {   // a new space in a frame of its own: it boots (afterOpen) before the opener can find its engine
      const f = { contentWindow: { ENGINE: null, keepNow: async () => true } };
      f.booted = (async () => {
        const E = await open({ name: n, ...(hash && hash.startsWith('#join=') ? { join: hash.slice(6) } : {}) });
        const child = windowOf({ engine: E, name: n, parent: cx, relayUrl, boot });
        if (boot) await child.run(`(async()=>{${AFTER_OPEN}})()`);   // what afterOpen does for a space with nothing in it (`boot: false` is the control: the same page without that step)
        f.contentWindow.ENGINE = E;
      })();
      frames.set(n, f); return f;
    },
    closeAccountFrame: (n) => frames.delete(n),
  };
  cx.window = cx; cx.window.__SPACE = name; cx.__EODB_BOOT = { spaceOf: (l) => 'joined' };
  // the frame's engine is looked for by the page's own frameEngine, which polls: the stand-in waits for the boot, then lets it through
  vm.createContext(cx);
  vm.runInContext(SUPPORT, cx);
  vm.runInContext(NETWORKS.replace(/^lazyNet\(import.*$/m, ''), cx);   // regex-ok: our own source
  vm.runInContext('RS=__m.RS;RUI=__m.RUI;RCU=__m.RCU;RCA=__m.RCA;SPP=__m.SPP;SPU=__m.SPU;', Object.assign(cx, { __m: { RS, RUI, RCU, RCA, SPP, SPU } }));
  const run = (code) => vm.runInContext(code, cx);
  /** the frame's own window has booted: wait for it (the page's frameEngine polls for it every 200 ms) */
  cx.frameEngine = async (f) => { await f.booted; return f.contentWindow.ENGINE; };
  return { cx, run, store, alerts, sheets, frames };
}
const rl = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };

/** the person's first device on a pocket of its own, shared over a relay (so it has a place to meet, as accountStart needs) */
async function firstDevice(boot = true) {
  const r = await rl(), E = await open({ name: 'Work' }); await E.share({ routes: [`relay:${r.url}`] }); await E.settle();
  return { r, E, win: windowOf({ engine: E, name: 'Work', relayUrl: r.url, boot }) };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
test('1. CONTROL: a pocket a person makes to share with others is given the founder-only rule, so that a skipped write for the private spaces is a choice and not a rule that never worked', async () => {
  const { win } = await firstDevice();
  const E = await open({ name: 'Shared pocket' }); const w = windowOf({ engine: E, name: 'Shared pocket' });
  await w.run(`(async()=>{${AFTER_OPEN}})()`);
  assert.equal(RS.effectiveOf(E).add, 'founder'); assert.equal(RS.effectiveOf(E).newDevice, 'write'); assert.ok(ruleEntries(E) >= 2, 'the starting rules are in its log');
  assert.ok(RS.viewOf(E).arrival === 'waits', 'and a device that opens its link waits for a yes: this is what would break an account or a conversation');
  assert.ok(win);
});

async function accountFlow(boot) {
  const { E: first, r, win } = await firstDevice(boot);
  await win.run('accountStart()');
  assert.equal(win.run('ACCT.error'), null, 'the account started without an error'); const A = win.run('acctEngine()'); assert.ok(A, 'the account\'s space is open here');
  assert.equal(ACCOUNT.devices(A).length, 1, 'control: one device in the account');
  await win.run('accountAdd()'); assert.equal(win.run('ACCT.error'), null, 'adding a device did not fail: ' + win.run('ACCT.error'));
  const link = (win.sheets.at(-1).match(/<textarea[^>]*>([^<]*)<\/textarea>/) || [])[1];   // regex-ok: our own markup
  assert.match(link || '', /^eodb-join:/, 'the sheet shows the link for the new device');
  const D2 = await open({ name: 'My devices 2', join: link }); await sync([A, D2]);
  // the second device offers to join (it writes its own record), the person compares its code and marks it as theirs, the first device adds it: what accountTick does on each
  await ACCOUNT.tendAccount(D2, []); await sync([A, D2]);
  await mine(A, D2); await ACCOUNT.tendAccount(A, []); await sync([A, D2]); await ACCOUNT.tendAccount(D2, []); await sync([A, D2]);
  assert.equal(ACCOUNT.devices(A).filter((d) => d.status === 'active').length, 2, 'the account lists two devices');
  assert.deepEqual(ACCOUNT.devices(D2).map((d) => d.status).sort(), ['active', 'active'], 'and the second device sees itself in it');
  say(D2, 'from-second'); await sync([A, D2]);
  assert.ok(counts(A, 'from-second'), 'the second device can write, and the first device counts what it wrote');
  assert.equal(ruleEntries(A), 0, 'and the account\'s space holds no starting rule');
  assert.ok(first && r);
}
test('2a. CONTROL: the same flow with the new-space step left out works, so the harness can add a second device and the failure below is the rule', () => accountFlow(false));
test('2. THE ACCOUNT: start it the way the page does, "Add another of my devices", and the second device is in the account, shows as a device, and can write', () => accountFlow(true));

async function conversationFlow(boot) {
  const r = await rl(), routes = [`relay:${r.url}`], dana = await open({ name: 'Net' }), link = await dana.share({ routes }); await dana.settle();
  const alice = await open({ name: 'Net', join: link }), bob = await open({ name: 'Net', join: link });
  alice.setProfile({ username: 'Alice' }); bob.setProfile({ username: 'Bob' }); await sync([dana, alice, bob, dana, alice, bob]);
  assert.equal(await alice.verifyMember(bob.devicePub, await bob.myCode()), true, 'Alice compared Bob\'s code');
  const win = windowOf({ engine: alice, name: 'Net', relayUrl: r.url, boot });
  await win.run(`startConversation('${bob.devicePub}')`);
  assert.deepEqual(win.alerts, [], 'it started without a complaint'); const name = [...win.frames.keys()][0], frame = win.frames.get(name), E = frame.contentWindow.ENGINE;
  assert.ok(E && E.report().dm, 'control: the conversation\'s space is a conversation');
  await alice.settle(); await sync([alice, bob]);
  const inv = (await bob.invitesForMe()).find((i) => i.purpose === 'dm'); assert.ok(inv, 'Bob has an invitation');
  const bobDm = await open({ name: 'Net', join: inv.link }); await sync([E, bobDm, E, bobDm]);
  say(E, 'hello-bob'); await E.settle(); await sync([E, bobDm, E, bobDm]); say(bobDm, 'hello-alice'); await bobDm.settle(); await sync([bobDm, E, bobDm, E]);
  assert.ok(counts(bobDm, 'hello-bob'), 'Bob reads what Alice wrote');
  assert.ok(counts(E, 'hello-alice'), 'and what Bob wrote counts at Alice\'s: he could write');
  assert.equal(ruleEntries(E), 0, 'and the conversation\'s space holds no starting rule');
}
test('3a. CONTROL: the same conversation with the new-space step left out works', () => conversationFlow(false));
test('3. A CONVERSATION: started the way the page does, the other person can join it and write, and both read what the other wrote', () => conversationFlow(true));

test('4. the Rules list is not drawn for the account\'s space or for a conversation, so no founder can press a choice there that stops a device joining', async () => {
  const { win } = await firstDevice();
  await win.run('accountStart()'); const A = win.run('acctEngine()');
  const inAccount = windowOf({ engine: A, name: 'My devices', parent: win.cx });
  assert.equal(inAccount.run('rulesCard()'), '', 'not for the account\'s own space'); assert.equal(inAccount.run('spliceCard()'), '', 'nor the joining of two networks');
  const P = await open({ name: 'Pocket' }), pocket = windowOf({ engine: P, name: 'Pocket' });
  assert.ok(pocket.run('rulesCard()').includes(RUI.COPY.title.toUpperCase()), 'control: the list is drawn for an ordinary pocket');
  const D = await open({ name: 'Talk', dm: { expect: 1 } }), conv = windowOf({ engine: D, name: 'Talk' });
  assert.equal(conv.run('rulesCard()'), '', 'not for a conversation');
});

test('5. the starting rules are written by the page only for a space that nothing made private: not for one a window opened for the account, not for one opened for a conversation, and not for one that is one already', async () => {
  const { win } = await firstDevice();
  const E = await open({ name: 'My devices x' }); win.run("(window.PRIVATE_FRAMES||(window.PRIVATE_FRAMES=new Set())).add('My devices x')");
  const child = windowOf({ engine: E, name: 'My devices x', parent: win.cx }); await child.run(`(async()=>{${AFTER_OPEN}})()`);
  assert.equal(ruleEntries(E), 0, 'a name the opener declared private gets nothing');
  const F = await open({ name: 'Talk', dm: { expect: 1 } }), dm = windowOf({ engine: F, name: 'Talk', parent: win.cx }); await dm.run(`(async()=>{${AFTER_OPEN}})()`);
  assert.equal(ruleEntries(F), 0, 'a space that is already a conversation gets nothing, declared or not');
});
