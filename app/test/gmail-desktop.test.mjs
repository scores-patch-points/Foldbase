// The desktop app's Sign in with Gmail (desktop/gmail-signin.cjs) without Electron: the person's "browser" is a function that presses Allow at a stand-in on this
// computer (test/google-standin.mjs), the OS key is a stand-in that marks what it sealed, the loopback answer and the file are real.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startStandin, consent } from './google-standin.mjs';

const require = createRequire(import.meta.url);
const { createGmail, CHANNEL } = require('../../desktop/gmail-signin.cjs');
const CLIENT = '1234-desk.apps.googleusercontent.com';
const google = await startStandin(); after(() => google.close());
const dirs = []; after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-gmail-')); dirs.push(d); return d; };
const key = (there = true) => ({ isEncryptionAvailable: () => there, encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).reverse().toString('hex')}`), decryptString: (b) => Buffer.from(String(b).slice(7), 'hex').reverse().toString() });
const disk = (dir) => fs.readFileSync(path.join(dir, 'gmail.json'), 'utf8');
const opened = [];
const browser = (choice = 'allow') => async (url) => { opened.push(url); await fetch(await consent(url, choice)); };
const make = (dir, more = {}) => createGmail({ safeStorage: key(), fs, path, dir, openExternal: browser(), standin: google.url, ...more });
const tokensAtGoogle = () => [...google.state.access, ...google.state.refresh];

test('sign-in goes through the person\'s own browser with PKCE, and keeps the long-lived token sealed', async () => {
  const dir = tmp(), G = make(dir);
  const { at: pages, ...first } = await G.answer('status');
  assert.deepEqual(first, { configured: false, clientId: '', signedIn: false, kept: true }); assert.equal(pages.console, google.url);
  assert.match((await G.answer('signin')).error, /client ID first/);
  await G.answer('setup', { clientId: CLIENT, clientSecret: 'GOCSPX-not-really' });
  const now = await G.answer('signin');
  assert.equal(now.signedIn, true);
  const asked = new URL(opened.at(-1)).searchParams;
  assert.equal(asked.get('response_type'), 'code'); assert.equal(asked.get('code_challenge_method'), 'S256'); assert.equal(asked.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly');
  assert.equal(new URL(asked.get('redirect_uri')).hostname, '127.0.0.1'); assert.equal(asked.get('client_secret'), null, 'the secret never goes through the browser');
  for (const secret of [...tokensAtGoogle(), 'GOCSPX-not-really']) assert.ok(!disk(dir).includes(secret) && !JSON.stringify(now).includes(secret), 'nothing secret in the clear on disk or in the answer');
  assert.equal(fs.statSync(path.join(dir, 'gmail.json')).mode & 0o777, 0o600);
});

test('the page gets mail, never a token; after a restart, and after the short token dies, it still reads', async () => {
  const dir = tmp(), G = make(dir);
  await G.answer('setup', { clientId: CLIENT }); await G.answer('signin');
  const list = await G.answer('get', '/gmail/v1/users/me/messages?labelIds=INBOX');
  assert.equal(list.status, 200); assert.equal(list.body.messages.length, 3); assert.ok(!tokensAtGoogle().some((t) => JSON.stringify(list).includes(t)));
  google.state.access.clear();   // the hour is over
  assert.equal((await G.answer('get', '/gmail/v1/users/me/profile')).body.emailAddress, 'me@example.org');
  const later = make(dir);
  assert.equal((await later.answer('status')).signedIn, true); assert.equal((await later.answer('get', '/gmail/v1/users/me/profile')).status, 200);
  const before = google.state.seen.length;
  for (const no of ['/gmail/v1/users/me/messages/send', 'https://evil.example/gmail/v1/users/me/profile', '/gmail/v1/users/me/messages/a/../../drafts']) {
    const r = await later.answer('get', no);
    if (no.endsWith('/send')) assert.ok(r.status === 404, 'a message id called "send" is only ever read');
    else assert.match(r.error, /not something Foldbase asks/, no);
  }
  assert.ok(google.state.seen.slice(before).every((s) => s.method === 'GET'), 'reads only');
});

test('a grant Google no longer honours signs out; signing out gives the permission back and forgets it', async () => {
  const dir = tmp(), G = make(dir);
  await G.answer('setup', { clientId: CLIENT }); await G.answer('signin');
  google.state.refresh.clear(); google.state.access.clear();   // revoked at Google, or a test app's seven days are up
  assert.equal((await G.answer('get', '/gmail/v1/users/me/profile')).status, 401); assert.equal((await G.answer('status')).signedIn, false); assert.ok(!JSON.parse(disk(dir)).refresh);
  await G.answer('signin'); const [t] = google.state.refresh;
  assert.equal((await G.answer('signout')).signedIn, false); assert.ok(!google.state.refresh.has(t), 'revoked'); assert.ok(!JSON.parse(disk(dir)).refresh); assert.equal(JSON.parse(disk(dir)).clientId, CLIENT);
});

test('with no OS key nothing secret is written', async () => {
  const dir = tmp(), G = make(dir, { safeStorage: key(false) });
  await G.answer('setup', { clientId: CLIENT, clientSecret: 'GOCSPX-not-really' });
  assert.equal((await G.answer('signin')).signedIn, true); assert.equal((await G.answer('status')).kept, false);
  assert.deepEqual(JSON.parse(disk(dir)), { clientId: CLIENT });
});

test('a refused, cancelled or unanswered sign-in says so, and another page\'s answer is passed over', async () => {
  const dir = tmp();
  const no = make(dir, { openExternal: browser('deny') }); await no.answer('setup', { clientId: CLIENT });
  assert.match((await no.answer('signin')).error, /did not allow/);
  const slow = make(dir, { openExternal: () => {}, wait: 20 }); assert.match((await slow.answer('signin')).error, /did not answer/);
  let wrong;
  const G = make(dir, { openExternal: async (url) => { const back = new URL(url).searchParams.get('redirect_uri'); wrong = (await fetch(`${back}/?state=planted&code=planted`)).status; setTimeout(() => G.answer('cancel'), 5); } });
  assert.equal((await G.answer('signin')).code, 'cancelled'); assert.equal(wrong, 404);
  const needs = await startStandin({ secret: 'GOCSPX-needed' }); after(() => needs.close());
  const bare = make(tmp(), { standin: needs.url }); await bare.answer('setup', { clientId: CLIENT });
  assert.match((await bare.answer('signin')).error, /client_secret is missing.*add it in the Gmail setup/);
});

test('only the app\'s own window is answered', async () => {
  let handler; const G = make(tmp()), mine = {};
  G.register({ handle: (channel, f) => { assert.equal(channel, CHANNEL); handler = f; } }, { from: (e) => e.window, own: (url) => url.startsWith('http://127.0.0.1:8893/') });
  const ev = (url, sender = mine) => ({ sender, senderFrame: { url }, window: { webContents: mine } });
  assert.equal(await handler(ev('https://evil.example/'), 'status'), null); assert.equal(await handler(ev('http://127.0.0.1:8893/index.html', {}), 'status'), null);
  assert.equal((await handler(ev('http://127.0.0.1:8893/index.html'), 'status')).configured, false);
  assert.equal(await handler(ev('http://127.0.0.1:8893/index.html'), 'token'), null, 'there is no asking for a token');
});

test('a stand-in off this computer is refused outright', async () => {
  const G = make(tmp(), { standin: 'https://evil.example' }); await G.answer('setup', { clientId: CLIENT });
  assert.match((await G.answer('signin')).error, /on this computer/);
});

test('unread with no setup: asked with the Browser\'s own sign-in, one fixed address, and only a feed is passed on', async () => {
  let cookie = '', answer = null; const asked = [];
  const part = { fetch: (url, opts) => { asked.push([url, opts]); return answer ? answer() : fetch(url, { ...opts, headers: cookie ? { cookie } : {} }); } };
  const G = make(tmp(), { browserSession: (window) => { assert.equal(window, 'my window'); return part; } });
  const ask = () => G.answer('unread', 'https://evil.example/whatever', 'my window');
  const at = { web: `${google.url}/signin`, feed: `${google.url}/mail/u/0/feed/atom` };
  assert.deepEqual(await ask(), { status: 401, at }, 'not signed in');
  cookie = (await fetch(`${google.url}/signin`)).headers.get('set-cookie').split(';')[0];
  const got = await ask();
  assert.equal(got.status, 200); assert.ok(got.xml.includes('<fullcount>2</fullcount>') && got.xml.includes('Engine notes')); assert.ok(!JSON.stringify(got).includes('SID='), 'no cookie reaches the page');
  assert.ok(asked.every(([url, o]) => url === `${google.url}/mail/u/0/feed/atom` && o.credentials === 'include' && !o.method), 'whatever the page says, one address is read');
  answer = async () => new Response('<html>Sign in to continue</html>', { status: 200 });
  assert.deepEqual(await ask(), { status: 401, at }, 'a sign-in page is not passed on');
  answer = async () => new Response('busy', { status: 503 }); assert.deepEqual(await ask(), { status: 503, at });
  assert.match((await make(tmp()).answer('unread', undefined, 'w')).error, /no Browser/);
  assert.equal((await G.answer('status')).configured, false, 'and none of it needs a client id');
});

test('a client file downloaded in Browse is taken in and sealed, its secret kept from the page, and deleted only when asked', async () => {
  const dir = tmp(), down = tmp(), name = 'client_secret_4321-made.apps.googleusercontent.com.json', file = path.join(down, name);
  let have = null; const G = make(dir, { browserDownload: (passes) => (have && passes(path.basename(have)) ? have : null) });
  assert.deepEqual(await G.answer('pickup'), { found: false });
  have = path.join(down, 'notes.json'); fs.writeFileSync(have, '{}'); assert.deepEqual(await G.answer('pickup'), { found: false }, 'only a file named as theirs is');
  have = file; fs.writeFileSync(file, JSON.stringify({ web: { client_id: '1-web.apps.googleusercontent.com' } })); assert.match((await G.answer('pickup')).why, /Desktop app/);
  fs.writeFileSync(file, JSON.stringify({ installed: { client_id: '4321-made.apps.googleusercontent.com', client_secret: 'stand-in-client-secret' } }));
  const got = await G.answer('pickup');
  assert.equal(got.found, true); assert.equal(got.configured, true); assert.equal(got.file, name); assert.ok(!JSON.stringify(got).includes('stand-in-client-secret'));
  assert.ok(!disk(dir).includes('stand-in-client-secret') && JSON.parse(disk(dir)).secret, 'sealed'); assert.ok(fs.existsSync(file), 'not deleted by itself');
  assert.deepEqual(await G.answer('pickup'), { found: false }, 'taken in once, not again');
  await G.answer('discard'); assert.ok(!fs.existsSync(file)); await G.answer('discard');
});

test('the page in the dialog: only the pages the setup needs, only laid out, never driven, and put away', async () => {
  const made = [], outside = [];
  class View { constructor(opts) { this.opts = opts; this.bounds = null; this.visible = null; this.loaded = []; this.closed = false; const self = this; this.webContents = { setUserAgent: (u) => { self.ua = u; }, setWindowOpenHandler: (f) => { self.onWindow = f; }, on: () => {}, loadURL: async (u) => { self.loaded.push(u); }, close: () => { self.closed = true; } }; made.push(this); } setBounds(b) { this.bounds = b; } setVisible(v) { this.visible = v; } }
  const children = [], window = { isDestroyed: () => false, contentView: { addChildView: (v) => children.push(v), removeChildView: (v) => children.splice(children.indexOf(v), 1) }, webContents: { on: () => {}, removeListener: () => {}, getZoomFactor: () => 2 } };
  const G = make(tmp(), { View, userAgent: 'Foldbase/0.1 Chrome/1 Electron/45', browserSession: () => 'the profile', openExternal: (u) => outside.push(u) });
  for (const no of ['https://evil.example/', 'file:///etc/passwd', 'javascript:alert(1)', 'nonsense']) assert.match((await G.answer('view', no, window)).error, /not a page this dialog shows/, no);
  assert.equal(made.length, 0);
  await G.answer('view', `${google.url}/shell`, window); await G.answer('view', `${google.url}/shell`, window);
  const [v] = made; assert.equal(made.length, 1); assert.deepEqual(v.loaded, [`${google.url}/shell`]); assert.equal(v.ua, 'Foldbase/0.1 Chrome/1 Electron/45');
  assert.equal(v.opts.webPreferences.session, 'the profile'); assert.equal(v.opts.webPreferences.sandbox, true); assert.equal(v.opts.webPreferences.preload, undefined, 'no bridge into their page'); assert.equal(v.visible, false);
  assert.deepEqual(await G.answer('place', { x: 10, y: 20, width: 300, height: 200, visible: true }, window), { shown: true }); assert.deepEqual(v.bounds, { x: 20, y: 40, width: 600, height: 400 });
  await G.answer('place', { visible: false }, window); assert.equal(v.visible, false);
  assert.deepEqual(v.onWindow({ url: 'https://example.com/terms' }), { action: 'deny' }); assert.deepEqual(outside, ['https://example.com/terms']);
  await G.answer('hide', undefined, window); assert.equal(children.length, 0); assert.ok(v.closed);
});

