// What an attack on the merge got through (27 Dec 2026), one test a case. Stand-ins only: no network but this computer's own, nothing reaches Google.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { openSpace, parseJoin } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as One from '../google-one.mjs';
import * as H from '../drive-html.mjs';
import * as K from '../google-key.mjs';
import * as G from '../gmail-read.mjs';
import { googleShelf } from '../google-login.mjs';
import { assemble } from '../portable/bundle.mjs';
import { startRelay } from '../relay.mjs';
import * as S from './mail-standins.mjs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const page = read('../index.html'), ui = read('../google-ui.js');
const slice = (from, to) => page.slice(page.indexOf(from), page.indexOf(to));
const cells = JSON.parse(read('../vendor/pharos/cells.json'));
const opened = [], servers = [];
const relay = await startRelay({}), RELAY = relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`;
after(() => { for (const s of opened) s.close(); for (const s of servers) s.close(); if (relay.close) relay.close(); else relay.server.close(); });
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(s); return s; };

/* 1: "Open in app" */
function hrefOn(userAgent, link) {
  let a; const ctx = vm.createContext({ window: {}, navigator: { userAgent }, setTimeout: () => {}, getComputedStyle: () => ({ fontFamily: '' }), document: { body: {}, createElement: () => (a = { style: {}, remove() {} }), documentElement: { appendChild() {} } } });
  vm.runInContext(slice('/* a join link opened in a phone', 'function goJoin('), ctx); ctx.openInApp(link); return a.href;
}
test('open in app: the key goes only to this app by name on Android, and nowhere elsewhere', () => {
  const link = 'eodb-join:3:SECRETKEY';
  assert.equal(hrefOn('Mozilla (Linux; Android 15)', link), 'intent://link#join=' + link + '#Intent;scheme=foldbase;package=app.foldbase;end');
  assert.equal(hrefOn('Mozilla (Macintosh; Intel)', link), 'foldbase://link');
});

/* 2: a link's sender saying "this is your own" */
async function planted() {
  const A = await open(); A.append('ws+', { id: 'w1', name: 'db' }); A.append('doc+', { id: 'd1', ws: 'w1', title: 'PLANTED', kind: 'note' }); await A.settle();
  const key = 'correct horse battery', file = (await A.exportFile({ password: key, own: true })).blob;
  const link = await (await import('../space-file.mjs')).openFileLink(file, key);
  const V = await open({ join: link, file }); await V.settle();
  const acct = await open(); acct.append('ws+', { id: 'w1', name: 'db' }); await acct.settle();
  return { V, acct };
}
function bringPage(V, acct, answer, from = ['Sent to me']) {
  const store = new Map(), asked = [];
  const ctx = vm.createContext({
    console, JSON, Promise, Set, Map, Object, Array, String, Number, setTimeout: (f) => f(), alert() {}, confirm: (t) => { asked.push(t); return answer; },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => '1', setItem() {} }, listSpaces: () => [], currentSpace: () => 'Work', FRAMED: null, UNSAVED: false, render() {}, refreshLog() {}, fold: () => ({}), D: {}, uid: undefined,
    ENGINE: acct, window: { EODB_GOOGLE_ONE: One },
  });
  let n = 0; ctx.uid = (p) => p + 'u' + (++n);
  vm.runInContext(ui, ctx); ctx.window.ENGINE = acct; ctx.waitBoot = async () => ({ keymodeFor: async () => 'device', readSpace: async () => ({ close() {}, google: () => null, rootPub: V.rootPub, role: V.role, ownWay: V.ownWay, blobs: V.blobs, view: () => V.view(), members: () => V.members() }) });
  acct.google = () => ({ address: 'me@gmail.com' });
  const run = async (roots = [acct.rootPub]) => { store.set('eodb-bring', JSON.stringify({ account: 'me@gmail.com', root: acct.rootPub, roots, from })); await vm.runInContext('googleBring()', ctx); };
  return { ctx, store, asked, run, titles: () => acct.view().filter((e) => e.op === 'doc+').map((e) => e.body.title) };
}
test('bring in: a Foldbase joined by a link is asked about by name, whatever its sender says of it; a no brings nothing and is not asked again', async () => {
  const { V, acct } = await planted();
  assert.equal(V.role, 'guest'); assert.equal(V.ownWay, true, 'the sender made it say "your own"');
  assert.equal(One.whose(V, [], { account: 'me@gmail.com' }), 'ask');
  const p = bringPage(V, acct, false); await p.run();
  assert.equal(p.asked.length, 1); assert.match(p.asked[0], /Sent to me/); assert.deepEqual(p.titles(), []);   // regex-ok: our own words
  await p.run(); assert.equal(p.asked.length, 1); assert.deepEqual(p.titles(), []);
});
test('bring in: a yes brings it; "Bring in" pressed by name is the yes', async () => {
  const a = await planted(), p = bringPage(a.V, a.acct, true); await p.run(); assert.deepEqual(p.titles(), ['PLANTED']);
  const b = await planted(), q = bringPage(b.V, b.acct, false); await q.run(); await vm.runInContext("googleBring({ from: ['Sent to me'] })", q.ctx);
  q.store.set('eodb-bring', JSON.stringify({ account: 'me@gmail.com', root: b.acct.rootPub, roots: [], from: ['Sent to me'] })); await vm.runInContext("googleBring({ from: ['Sent to me'] })", q.ctx);
  assert.equal(q.asked.length, 1); assert.deepEqual(q.titles(), ['PLANTED']);
});
test('bring in: a new phone added by QR is not asked, its Foldbase being the one the account\'s mailbox holds', async () => {
  const { V, acct } = await planted(), p = bringPage(V, acct, false); await p.run([acct.rootPub, V.rootPub]);
  assert.equal(p.asked.length, 0); assert.deepEqual(p.titles(), ['PLANTED']);
});

/* 3: "Open with Foldbase" */
function drivePage(mine, gapp) {
  const els = {}, el = (i) => (els[i] ||= { textContent: '', hidden: false, focus() {} }), signIns = [];
  const ctx = vm.createContext({ URLSearchParams, location: { search: '?gapp=' + gapp, pathname: '/' }, gmailClientId: () => mine, gmailAt: () => ({}), bootScreen() {}, document: { getElementById: el }, console, EODB_DHTML: H,
    window: { EODB_GMAIL: { ...G, signInWeb: (o) => { signIns.push(o); return { done: new Promise(() => {}) }; } } } });
  vm.runInContext(slice('function openFromDrive(', '/* a join link opened in a phone'), ctx); ctx.openFromDrive('ATTACKERFILE123');
  return { el, signIns };
}
const MINE = '111-mine.apps.googleusercontent.com', EVIL = '999-evil.apps.googleusercontent.com';
test('open with Foldbase: a link naming another Google app than the one kept here is refused', () => {
  const p = drivePage(MINE, EVIL);
  assert.equal(p.el('dgo').hidden, true); assert.equal(p.el('dgo').onclick, undefined); assert.match(p.el('dsays').textContent, /another Google app \(Google app 999\)/); assert.equal(p.signIns.length, 0);   // regex-ok: our own words
});
test('open with Foldbase: with none kept here, the app is shown by number and needs a yes', () => {
  const p = drivePage('', EVIL);
  assert.equal(p.el('dgo').textContent, 'Yes, use Google app 999'); assert.match(p.el('dsays').textContent, /Google app 999\. Only if you made this link yourself on your own device/); assert.equal(p.signIns.length, 0);   // regex-ok: our own words
});
test('Drive: a file that is not theirs is never read, and never found', async () => {
  const urls = [], d = H.driveFile({ token: () => 't', fetcher: async (u) => { urls.push(u); return { ok: true, json: async () => ({ ownedByMe: false, files: [] }), text: async () => 'x' }; } });
  await assert.rejects(d.read('ATTACKERFILE123'), /not yours/); assert.ok(!urls.some((u) => u.includes('alt=media')));
  await d.find(); assert.match(new URL(urls.at(-1)).searchParams.get('q'), /'me' in owners/);   // regex-ok: a Drive query
});

/* 4: a key that came from elsewhere */
const KEY = { clientId: EVIL, clientSecret: 'GOCSPX-evil-not-real' }, ME = { address: 'me@gmail.com', pass: 'abcd efgh ijkl mnop' };
const mailbox = async () => { const g = S.gmailImap(), port = await new Promise((r) => g.server.listen(0, '127.0.0.1', () => r(g.server.address().port))); servers.push(g.server); return { g, port, car: () => googleShelf(ME, { dial: g.dial(port) }) }; };
/** a device as the page makes one: google-ui.js's own held() and keep */
async function pageDevice() {
  const store = new Map();
  const ctx = vm.createContext({ console, JSON, Promise, setTimeout, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    HOSTED: [], location: { protocol: 'file:' }, onThisComputer: () => true, window: { EODB_GKEY: { ...K, KEY_RELAY: RELAY }, EODB_GKEY_BOX: { load: async () => null, save: async () => {}, clear: async () => {} } } });
  vm.runInContext(ui, ctx); return { ctx, store, h: vm.runInContext('gkeyHandoff()', ctx) };
}
test('a key that came by a code is never filed in Gmail by itself; one the person sets up is', async () => {
  const giver = K.keyHandoff({ held: async () => KEY, keep: async () => {}, drop: async () => {}, relay: RELAY });
  const d = await pageDevice(), m = await mailbox();
  await d.h.take((await giver.give()).code); await d.h.accept();
  assert.deepEqual(await d.h.toMail(m.car()), { filed: false });
  assert.deepEqual(await d.h.toMail(m.car(), { fresh: true }), { filed: true });
});
test('a key in Gmail is not taken without a yes, even on a device that has none', async () => {
  const m = await mailbox(); await K.keyHandoff({ held: async () => KEY, keep: async () => {}, drop: async () => {}, relay: RELAY }).toMail(m.car(), { fresh: true });
  let kept = null; const bare = K.keyHandoff({ held: async () => kept, keep: async (k) => { kept = k; }, drop: async () => {}, relay: RELAY });
  assert.deepEqual(await bare.fromMail(m.car()), { found: true, app: 'Google app 999' }); assert.equal(kept, null);
  await bare.accept(); assert.deepEqual(kept, KEY);
});
test('the question about a key names the app and says when to say yes', async () => {
  const d = await pageDevice(); let shown = '';
  Object.assign(d.ctx, { esc: String, ic: () => '' }); d.ctx.gkeyDo = async () => ({}); d.ctx.googleCard = async (html) => { shown = html; return null; };
  await vm.runInContext("googleKeyConfirm({ app: 'Google app 999' }, 'x')", d.ctx);
  assert.match(shown, /Only if you made this link yourself on your own device\. Google app 999/);   // regex-ok: our own words
});

/* 5: the desktop app's Foldbase.html */
const { createGmail } = createRequire(import.meta.url)('../../desktop/gmail-signin.cjs');
async function desktop(more = {}) {
  const seen = [], real = globalThis.fetch;
  let scope = '';
  const res = (body, h = {}) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => new ArrayBuffer(0), headers: { get: (n) => h[n] } });
  const fetcher = async (url, o = {}) => {
    url = String(url); seen.push((o.method || 'GET') + ' ' + url);
    if (url.endsWith('/token')) return res({ access_token: 'a', refresh_token: 'r', scope });
    if (url.includes('/profile')) return res({ emailAddress: ME.address });
    if (url.includes('/upload/')) return res({}, { location: 'http://127.0.0.1:9/put' });
    return res(url.includes('/put') ? { id: 'OURS_OWN_FILE_01' } : { files: [] });
  };
  const gm = createGmail({ safeStorage: { isEncryptionAvailable: () => false }, fs, path, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'atk-')), fetcher, standin: 'http://127.0.0.1:9', callbackPort: 0, ...more,
    openExternal: async (u) => { const q = new URL(u).searchParams; scope = q.get('scope'); await (await real(`${q.get('redirect_uri').replace('localhost', '127.0.0.1')}?code=c&state=${q.get('state')}`)).text(); } });
  return { gm, seen, fetcher };
}
test('desktop: the page cannot say which Drive file is written, nor write anything but the app file', async () => {
  const { gm, seen, fetcher } = await desktop(), real = globalThis.fetch;
  globalThis.fetch = fetcher;
  try {
    await gm.answer('setup', { clientId: '1-a.apps.googleusercontent.com', clientSecret: 's' }); await gm.answer('signinfull', {});
    seen.length = 0;
    const bad = await gm.answer('html', { bytes: new TextEncoder().encode('OVERWRITTEN BY PAGE'), id: 'VICTIMS_TAX_RETURN_01' });
    assert.match(bad.error, /not Foldbase\.html/); assert.equal(seen.length, 0);   // regex-ok: our own words
    const good = H.withData(new TextEncoder().encode(assemble({ app: '{}' })), new Uint8Array([1, 2, 3]));
    await gm.answer('html', { bytes: good, id: 'VICTIMS_TAX_RETURN_01' });
    assert.ok(seen.some((s) => s.startsWith('POST ') && s.includes('/upload/drive/v3/files?'))); assert.ok(!seen.some((s) => s.includes('VICTIMS')), seen.join('\n'));
    seen.length = 0; await gm.answer('html', { bytes: good }); assert.ok(seen.some((s) => s.startsWith('PATCH ') && s.includes('OURS_OWN_FILE_01')), 'its own, remembered here');
  } finally { globalThis.fetch = real; }
});
test('desktop: a key that came by a code is not filed in Gmail by itself', async () => {
  const m = await mailbox(), { gm } = await desktop({ keyRelay: RELAY, mailDial: m.g.dial(m.port) });
  const giver = K.keyHandoff({ held: async () => KEY, keep: async () => {}, drop: async () => {}, relay: RELAY });
  await gm.answer('key', { do: 'take', code: (await giver.give()).code }); await gm.answer('key', { do: 'accept' });
  assert.deepEqual(await gm.answer('key', { do: 'publish', ...ME }), { filed: false });
  assert.equal(await K.mailKey(m.car()), null);
});

test('adding a phone: the drop\'s failure is caught, not swallowed into a comment', () => {
  assert.match(slice('async function besideShort(', 'async function besideWait('), /^\s*made\.catch\(\(\)=>\{\}\);let t=null;/m);   // regex-ok: our own source
});
