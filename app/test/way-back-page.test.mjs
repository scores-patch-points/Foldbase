// The page's side of a saved way back in: where the box is kept, what is handed over and when, and what is said when it cannot be read. The page's own code, against a relay and an engine.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startRelay } from '../relay.mjs';
import { httpCarrier } from '../net.mjs';
import * as KL from '../keys/ins-pattern/keylogin.mjs';
import * as R from '../keys/ins-figure/recovery.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html no longer has ${from}`); return page.slice(a, b); };
const code = between('function onThisComputer(', '// foldbase.org is GitHub Pages') + between('const relayOfPage=', '/* a small box for a recovery key') + between('async function turnCheck(){', 'setInterval(turnCheck');
const relays = []; after(async () => { for (const r of relays) await r.close(); });
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return r; };

function browser({ routes = [], added = [], shell = null, at = 'http://localhost:1' } = {}) {
  const files = [], alerts = [], pasted = [], besides = [], boxes = []; let refreshAll = false;
  const engine = { role: 'founder', rootPub: 'ROOT', routeList: () => added.map((uri) => ({ uri })), ownLink: async () => 'link:ROOT',
    rememberKept: async (k) => { const i = boxes.findIndex((b) => b.lock === k.lock); if (i >= 0) boxes.splice(i, 1); boxes.push(k); }, lookAtKept: async (there) => { for (const k of boxes) if (!k.due && !await there(k)) k.due = true; },
    rotationState: async () => ({ refresh: refreshAll ? [...boxes] : boxes.filter((k) => k.due) }), keptRefreshed: async (left = []) => { refreshAll = false; for (const k of boxes) { if (left.includes(k)) k.due = true; else delete k.due; } } };
  const ctx = vm.createContext({ console: { warn() {} }, ENGINE: engine, D: { name: 'F' }, U: {}, DEFAULT_ROUTES: routes, location: new URL(at), EODB_HTTP: httpCarrier, EODB_KEYLOGIN: KL, EODB_RECOVERY: R,
    window: { EODB_SHELL: shell, ENGINE: engine, NEW_NAME: 'F', __EODB_BOOT: { rootOf: (l) => l.split(':')[1] } }, esc: (x) => x, handBox: (id, t) => t, handCopy: () => '', handSheet: (t, body) => files.push(body), linkBase: () => 'https://app.example/',
    URL: { createObjectURL: (b) => b, revokeObjectURL() {} }, Blob: class { constructor(p) { files.push(p[0]); } }, document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }, setTimeout() {}, alert: (m) => alerts.push(m), usePasted: (l) => { pasted.push(l); return true; }, askPick: async () => null, openKeptSpace: async (l) => { besides.push(l); } });
  vm.runInContext(code, ctx);
  return { files, alerts, pasted, besides, boxes, engine, changeKey: () => { refreshAll = true; }, run: (c) => vm.runInContext(c, ctx), open: async (secret) => { ctx.secret = secret; return vm.runInContext('klOpen(secret)', ctx); } };
}
const keyIn = (text) => R.normalizeRecoveryKey(text.split('\n').find((l) => l.startsWith('RECOVERY KEY:')).slice(13));

test('a copy with nowhere online makes no recovery key; with a relay added it keeps the box there', async () => {
  const none = browser(); await assert.rejects(none.run("newRecoveryKeyFile('F')"), /Add a backup place first/); assert.equal(none.files.length, 0);
  assert.equal(browser({ added: ['relay:http://127.0.0.1:1', 'relay:https://added.example/relay'] }).run('keepRelay()'), 'https://added.example/relay');
});
test('a page served from elsewhere with no relay named keeps the box at its own address, where opening looks', async () => {
  const b = browser({ at: 'https://mine.example/', routes: ['mailbox:https://mail.example#t'] }); assert.equal(b.run('keepRelay()'), 'https://mine.example');
  assert.equal(browser({ at: 'file:///x/foldbase.html' }).run('keepRelay()'), null); assert.equal(browser({ at: 'https://app.assets.example/', shell: {} }).run('keepRelay()'), null);
});
test('the key file is handed over only once the key opens something', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }); await r.close(); relays.pop();
  await assert.rejects(b.run('attachKeyLogin({})')); assert.deepEqual([b.files.length, b.alerts.length, b.boxes.length], [0, 0, 0]);
  const up = await relay(), ok = browser({ routes: [`relay:${up.url}`] }); await ok.run('attachKeyLogin({})'); assert.equal(ok.files.length, 1); assert.ok(ok.files[0].includes('https://app.example/'));
  assert.equal(await ok.open(await KL.secretFromKey(keyIn(ok.files[0]))), 'opened'); assert.deepEqual(ok.pasted, ['link:ROOT']);
});
test('a passkey whose box could not be written has it written later', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }), secret = new Uint8Array(32).fill(7), save = KL.saveSpace; let down = true;
  const ctxKL = { ...KL, saveSpace: (...a) => (down ? Promise.reject(new Error('no answer')) : save(...a)) }; b.engine.kl = ctxKL; b.run('EODB_KEYLOGIN=ENGINE.kl');
  b.engine.secret = secret; await assert.rejects(b.run('attachKeyLogin({secret:ENGINE.secret})')); assert.equal(b.boxes[0].due, true); assert.equal(await b.open(secret), 'none');
  await b.run('turnCheck()'); assert.equal(b.boxes[0].due, true, 'still down: still due');
  down = false; await b.run('turnCheck()'); assert.equal(b.boxes[0].due, undefined); assert.equal(await b.open(secret), 'opened');
});
test('a box the relay let go of is written again', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }); await b.run("newRecoveryKeyFile('F')"); const secret = await KL.secretFromKey(keyIn(b.files[0]));
  r.boxes.clear(); assert.equal(await b.open(secret), 'none'); await b.run('turnCheck()'); assert.equal(await b.open(secret), 'opened');
});
test('something there that cannot be read is never taken for a first time', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }); await b.run("newRecoveryKeyFile('F')"); const secret = await KL.secretFromKey(keyIn(b.files[0]));
  b.engine.http = (...a) => ({ ...httpCarrier(...a), get: async () => { throw new Error('no answer'); } }); b.run('EODB_HTTP=ENGINE.http'); assert.equal(await b.open(secret), 'locked');
});
test('which Foldbase? left without choosing opens nothing and is not a first time', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }), secret = new Uint8Array(32).fill(3), a = await KL.accountOf(secret), car = httpCarrier(r.url, { spaceKey: a.seedHex });
  for (const x of ['A', 'B']) await KL.saveSpace(car, { link: `link:${x}`, label: x }, a.lock);
  assert.equal(await b.open(secret), 'cancelled'); assert.equal(b.pasted.length, 0); assert.match(page, /klOpen\(secret\);if\(k==='opened'\|\|k==='cancelled'\)return;/); assert.match(page, /if\(k==='locked'\)return err\(KL_LOCKED\);/);
});
test('from a Foldbase that will not unlock, its copy opens beside it', async () => {
  const r = await relay(), b = browser({ routes: [`relay:${r.url}`] }); await b.run("newRecoveryKeyFile('F')"); b.engine.secret = await KL.secretFromKey(keyIn(b.files[0]));
  assert.equal(await b.run('klOpen(ENGINE.secret,true)'), 'opened'); assert.deepEqual([b.besides, b.pasted], [['link:ROOT'], []], 'a link would be taken for the locked one, which is here already');
  assert.match(between('function askPassphrase(', 'function goJoin('), /id='brec'[\s\S]*klOpen\(s,true\)/);
});
test('the Android app offers no button that saves a file', () => {
  const src = between('function vByFile(){', '\n') + '\n' + between('function keepingCard(){', '\n') + '\n' + between('const NO_FILES=', '\n');
  for (const [shell, there] of [[null, true], [{}, false]]) {
    const ctx = vm.createContext({ window: { EODB_SHELL: shell }, U: {}, sbadge: () => '', ic: () => '', esc: (x) => x, fileState: () => '', keepingSaid: () => ({ level: 'ok', text: '' }), KEPT_BY_BROWSER: true, ENGINE: {} }); vm.runInContext(src, ctx);
    const h = vm.runInContext('vByFile()+keepingCard()', ctx); for (const id of ['savephr', 'saveapp', 'backupnow']) assert.equal(h.includes(`id="${id}"`), there, id); assert.equal(h.includes('cannot save a file yet'), !there);
  }
});
test('the Android app shows the key to be copied, and does not say it was saved', async () => {
  const r = await relay(), b = browser({ routes: ['nearby:'], added: [], shell: {} }); await assert.rejects(b.run('attachKeyLogin({})'), /Add a backup place/);
  const s = browser({ routes: [`relay:${r.url}`], shell: {} }); await s.run('attachKeyLogin({})'); assert.ok(keyIn(s.files[0])); assert.equal(s.alerts.length, 0);
});
test('the Android app with no relay never looks for a key\'s box at its own address, which only serves the app\'s files', async () => {
  const asked = [], b = browser({ routes: ['nearby:'], shell: {}, at: 'https://appassets.androidplatform.net/' });
  b.engine.http = (at, o) => { asked.push(at); return httpCarrier(at, o); }; b.run('EODB_HTTP=ENGINE.http');
  await assert.rejects(b.open(new Uint8Array(32).fill(5)), /no relay/i); assert.deepEqual(asked, []);
  assert.equal(b.run('relayOfPage()'), null);
  const r = await relay(), s = browser({ routes: ['nearby:'], added: [`relay:${r.url.replace('http:', 'https:')}`], shell: {}, at: 'https://appassets.androidplatform.net/' });
  assert.equal(s.run('keepRelay()'), r.url.replace('http:', 'https:'), 'a relay the person added is where it looks');
  const k = browser({ routes: [`relay:${r.url}`], shell: {}, at: 'https://appassets.androidplatform.net/' }); await k.run('attachKeyLogin({})'); assert.ok(k.files[0].includes(`open ${r.url},`) && !k.files[0].includes('https://app.example/'), 'the key file names where it is kept, not the app\'s own address');
  assert.ok(page.includes("if(!isSet&&window.EODB_KEYLOGIN&&!noRelayHere())"), 'the unlock screen offers no relay key it cannot look up');
  // the owner, 25 Dec 2026, keeps the recovery key in the app: with no relay it is looked for in the person's Gmail (google-ui.js keyByGoogle), never at the app's own address
  const rb = page.slice(page.indexOf('rb.onclick=async()=>{'), page.indexOf('\n', page.indexOf('rb.onclick=async()=>{')));
  assert.ok(page.includes('if(SHELL||!noRelayHere())ways.append(rb)') && rb.indexOf('if(!klRelay()){const k=await keyByGoogle(text)') >= 0 && rb.indexOf('if(!klRelay())') < rb.indexOf('KL.secretFromKey(text)'), 'and the first screen\'s recovery key, with no relay, goes to Gmail before any box is looked for');
});
test('the Android app: a recovery phrase and a shared OneDrive or Dropbox link use a relay the person added, and with none the phrase is not offered', async () => {
  const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, start); return page.slice(a, page.indexOf('\n', a)); };
  const app = 'https://appassets.androidplatform.net/', added = 'relay:https://added.example/relay';
  const s = browser({ routes: ['nearby:'], added: [added], shell: {}, at: app }), seen = [];
  s.engine.http = (at) => { seen.push(at); return {}; }; s.run('EODB_HTTP=ENGINE.http'); s.run(line('const recoveryBox='));
  s.run("recoveryBox('ab')"); assert.deepEqual(seen, ['https://added.example/relay']);
  const none = browser({ routes: ['nearby:'], shell: {}, at: app }); none.run(line('const recoveryBox='));
  assert.throws(() => none.run("recoveryBox('ab')"), /no relay/i);
  const web = browser({ at: 'https://mine.example/', added: [added] }), wseen = []; web.engine.http = (at) => { wseen.push(at); return {}; }; web.run('EODB_HTTP=ENGINE.http'); web.run(line('const recoveryBox='));
  web.run("recoveryBox('ab')"); assert.deepEqual(wseen, ['https://mine.example'], 'on the web the phrase box stays where a new device looks: the page\'s own relay');
  assert.ok(line('function recoveryCard(){').includes('||!(relayOfPage()||keepRelay()))return'), 'no card where the phrase has nowhere to be kept');
  assert.ok(line(' const via=relayOfPage()').startsWith(' const via=relayOfPage()||keepRelay();'), 'a shared link is fetched through an added relay too');
});
