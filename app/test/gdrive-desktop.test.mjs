// Google Drive as a place to keep a space, in the desktop app, without Electron: the sign-in is desktop/gmail-signin.cjs, the shelf is gdrive.mjs as the app's page loads it, the
// person's "browser" is a function that presses Allow at a stand-in on this computer (test/google-standin.mjs) and the OS key is a stand-in that marks what it sealed.
import { test, after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startStandin, consent } from './google-standin.mjs';
import { SCOPE, driveCarrier, drivePath } from '../gdrive.mjs';

const require = createRequire(import.meta.url);
const { createGmail } = require('../../desktop/gmail-signin.cjs');
const CLIENT = '1234-desk.apps.googleusercontent.com';
const WEB = '1234-web.apps.googleusercontent.com';   // the web client of the same project: a place made in a browser is named by it
const google = await startStandin(); after(() => google.close());
const dirs = []; after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-gdrive-')); dirs.push(d); return d; };
const key = (there = true) => ({ isEncryptionAvailable: () => there, encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).reverse().toString('hex')}`), decryptString: (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString() });
const disk = (dir) => fs.readFileSync(path.join(dir, 'gmail.json'), 'utf8');
const opened = [];
const browser = (choice = 'allow') => async (url) => { opened.push(url); await fetch(await consent(url, choice)); };
const make = (dir, more = {}) => createGmail({ safeStorage: key(), fs, path, dir, openExternal: browser(), standin: google.url, callbackPort: 0, ...more });   // any free port: never the real 8893
/** an app that has been given a client and signed in to Drive */
async function signedIn(dir = tmp()) {
  const G = make(dir);
  await G.answer('setup', { clientId: CLIENT });
  assert.equal((await G.answer('drivesignin')).signedIn, true);
  return G;
}
/** the page: what desktop/preload.cjs gives it, answered by this app. `said` keeps everything that was handed to it. */
let said = [];
function page(G) {
  const ask = async (what, arg) => { const r = await G.answer(what, arg); said.push(r); return r; };
  globalThis.foldbaseHost = { gmail: { drive: { call: (a) => ask('drive', a) } } };
  return (id = CLIENT) => driveCarrier(id, { fresh: 0, retries: 0 });
}
beforeEach(() => { said = []; opened.length = 0; google.state.files.length = 0; });
afterEach(() => { delete globalThis.foldbaseHost; });
const bytes = (...x) => Uint8Array.from(x);
const secrets = () => [...google.state.access, ...google.state.refresh];

test('the sign-in is Mail\'s loopback one, asking for the app folder alone, and its long-lived token is kept sealed', async () => {
  const dir = tmp(), G = make(dir);
  assert.match((await G.answer('drivesignin')).error, /client ID first/);   // regex-ok: our own message
  await G.answer('setup', { clientId: CLIENT, clientSecret: 'GOCSPX-not-really' });
  assert.deepEqual(await G.answer('drivestatus'), { configured: true, clientId: CLIENT, signedIn: false, kept: true });
  const now = await G.answer('drivesignin');
  assert.deepEqual(now, { configured: true, clientId: CLIENT, signedIn: true, kept: true }, 'no token in what the page is told');
  const asked = new URL(opened.at(-1)).searchParams;
  assert.equal(asked.get('scope'), SCOPE); assert.equal(asked.get('response_type'), 'code'); assert.equal(asked.get('code_challenge_method'), 'S256');
  assert.equal(new URL(asked.get('redirect_uri')).hostname, 'localhost'); assert.equal(asked.get('client_secret'), null, 'the secret never goes through the browser');
  assert.ok(JSON.parse(disk(dir)).drive);
  for (const s of [...secrets(), 'GOCSPX-not-really']) assert.ok(!disk(dir).includes(s), 'nothing secret in the clear on disk');
});

test('the shelf works through the app, and the page is handed bytes and never a token', async () => {
  const c = page(await signedIn())();
  assert.deepEqual(await c.list(), []);
  await c.putNew('s1/a', bytes(1, 2, 3, 0, 255));
  assert.deepEqual(await c.list(), ['s1/a']);
  assert.deepEqual([...await c.get('s1/a')], [1, 2, 3, 0, 255]);
  await assert.rejects(c.putNew('s1/a', bytes(9)), (e) => e.status === 409);
  await c.del('s1/a');
  assert.deepEqual(await c.list(), []);
  const text = JSON.stringify(said.map((r) => ({ ...r, body: r.body && Buffer.from(r.body).toString('latin1') })));
  assert.ok(secrets().length && !secrets().some((t) => text.includes(t)));
});

test('after a restart it syncs with no sign-in: the sealed token gets a new short one', async () => {
  const dir = tmp();
  await page(await signedIn(dir))().putNew('s1/before', bytes(1));
  google.state.access.clear(); opened.length = 0;   // a new day
  const before = google.state.seen.length;
  const c = page(make(dir, { openExternal: () => { throw new Error('a browser was opened'); } }))();
  assert.deepEqual(await c.list(), ['s1/before']);
  await c.putNew('s1/after', bytes(2));
  assert.deepEqual([...await c.get('s1/after')], [2]);
  assert.equal(opened.length, 0);
  assert.deepEqual(google.state.seen.slice(before).filter((s) => s.path === '/token').map((s) => s.form.grant_type), ['refresh_token']);
  assert.equal(google.state.seen.slice(before).filter((s) => s.path === '/o/oauth2/v2/auth').length, 0);
});

test('a short token that dies in use is renewed; a grant Google no longer honours is signed out', async () => {
  const dir = tmp(), G = await signedIn(dir), c = page(G)();
  await c.list();
  google.state.access.clear();
  assert.deepEqual(await c.list(), []);
  google.state.access.clear(); google.state.refresh.clear();   // revoked at Google, or a test app's seven days are up
  await assert.rejects(c.list(), (e) => e.code === 'signed-out' && e.status === undefined);
  assert.equal((await G.answer('drivestatus')).signedIn, false); assert.ok(!JSON.parse(disk(dir)).drive);
});

test('Mail and Drive are two grants: neither token does the other\'s work, and leaving Drive revokes nothing', async () => {
  const dir = tmp(), G = make(dir), before = google.state.seen.length;
  await G.answer('setup', { clientId: CLIENT });
  await G.answer('signin');
  assert.equal((await G.answer('drivestatus')).signedIn, false, 'signed in for Mail is not signed in for Drive');
  await assert.rejects(page(G)().list(), (e) => e.code === 'signed-out');
  assert.ok(!google.state.seen.slice(before).some((s) => s.path.startsWith('/drive/')), 'and Drive was not asked');
  await G.answer('drivesignin');
  const held = google.state.refresh.size, revokes = google.state.seen.filter((s) => s.path === '/revoke').length;
  assert.equal((await G.answer('driveforget')).signedIn, false);
  assert.ok(!JSON.parse(disk(dir)).drive); assert.ok(JSON.parse(disk(dir)).refresh, 'Mail is as it was'); assert.equal((await G.answer('status')).signedIn, true);
  assert.equal(google.state.refresh.size, held); assert.equal(google.state.seen.filter((s) => s.path === '/revoke').length, revokes);
  await G.answer('drivesignin');
  await G.answer('setup', { clientId: '999-another.apps.googleusercontent.com' });
  assert.deepEqual(JSON.parse(disk(dir)), { clientId: '999-another.apps.googleusercontent.com' }, 'another client has neither sign-in');
});

test('a place made with a client of another Google project is not answered from this one\'s folder', async () => {
  const at = page(await signedIn());
  assert.deepEqual(await at(WEB).list(), [], 'the web client of the same project is the same app');
  const before = google.state.seen.length;
  for (const no of ['999-abc.apps.googleusercontent.com', '12345-desk.apps.googleusercontent.com']) await assert.rejects(at(no).list(), (e) => e.code === 'signed-out', no);
  assert.equal(google.state.seen.length, before);
});

test('the page can ask for the shelf\'s four file calls and nothing else', async () => {
  for (const [m, p] of [['GET', '/drive/v3/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,createdTime)'], ['GET', '/drive/v3/files/1aB_-9?alt=media'], ['DELETE', '/drive/v3/files/1aB_-9'], ['POST', '/upload/drive/v3/files?uploadType=multipart&fields=id']]) assert.equal(drivePath(m, p), p, `${m} ${p}`);
  const no = [['GET', '/drive/v3/files'], ['GET', '/drive/v3/files?spaces=drive'], ['GET', '/drive/v3/files?spaces=appDataFolder&spaces=drive'], ['GET', '/drive/v3/files/abc'], ['GET', '/drive/v3/files/abc?alt=media&acknowledgeAbuse=true'], ['GET', '/drive/v3/files/a/permissions'], ['GET', '/drive/v3/about'],
    ['PATCH', '/drive/v3/files/abc'], ['DELETE', '/drive/v3/files/trash'.concat('/x')], ['DELETE', '/drive/v3/files/abc?supportsAllDrives=true'], ['POST', '/drive/v3/files/abc/permissions'], ['POST', '/upload/drive/v3/files?uploadType=resumable'], ['GET', 'https://evil.example/drive/v3/files?spaces=appDataFolder'], ['GET', '//evil.example/drive/v3/files?spaces=appDataFolder'], ['GET', '/gmail/v1/users/me/messages']];
  for (const [m, p] of no) assert.equal(drivePath(m, p), null, `${m} ${p}`);
  const G = await signedIn(), before = google.state.seen.length;
  for (const [method, p] of no) assert.match((await G.answer('drive', { client: CLIENT, method, path: p })).error, /not something Foldbase asks Google Drive/, `${method} ${p}`);   // regex-ok: our own message
  assert.match((await G.answer('drive', { client: CLIENT, method: 'POST', path: '/upload/drive/v3/files?uploadType=multipart&fields=id', type: 'application/json', body: bytes(1) })).error, /not something Foldbase asks/);   // regex-ok: our own message
  assert.equal(google.state.seen.length, before, 'none of it left the app');
});

test('a refused sign-in says so in Drive\'s words; with no OS key nothing secret is written', async () => {
  const no = make(tmp(), { openExternal: browser('deny') }); await no.answer('setup', { clientId: CLIENT });
  assert.equal((await no.answer('drivesignin')).error, 'You did not allow Foldbase to keep its locked data in your Google Drive.');
  const dir = tmp(), bare = make(dir, { safeStorage: key(false) }); await bare.answer('setup', { clientId: CLIENT });
  assert.deepEqual(await bare.answer('drivesignin'), { configured: true, clientId: CLIENT, signedIn: true, kept: false });
  assert.deepEqual(JSON.parse(disk(dir)), { clientId: CLIENT });
});
