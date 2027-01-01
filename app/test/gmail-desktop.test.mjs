// The desktop app's Sign in with Gmail (desktop/gmail-signin.cjs) without Electron: the person's "browser" is a function that presses Allow at a stand-in on this
// computer (test/google-standin.mjs), the OS key is a stand-in that marks what it sealed, the loopback answer and the file are real.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
const make = (dir, more = {}) => createGmail({ safeStorage: key(), fs, path, dir, openExternal: browser(), standin: google.url, callbackPort: 0, ...more });   // any free port: never the real 8893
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
  assert.equal(new URL(asked.get('redirect_uri')).hostname, 'localhost'); assert.equal(new URL(asked.get('redirect_uri')).pathname, '/google-callback.html'); assert.equal(asked.get('access_type'), 'offline'); assert.equal(asked.get('client_secret'), null, 'the secret never goes through the browser');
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
  const G = make(dir, { openExternal: async (url) => { const back = new URL(url).searchParams.get('redirect_uri'); wrong = (await fetch(`${back}?state=planted&code=planted`)).status; setTimeout(() => G.answer('cancel'), 5); } });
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

test('the sign-in comes back through the app\'s own server where that holds the port; a port held by another program is said', async () => {
  const busy = http.createServer(); await new Promise((r) => busy.listen(0, '127.0.0.1', r)); after(() => { busy.closeAllConnections(); busy.close(); });
  const { port } = busy.address();
  const no = make(tmp(), { callbackPort: port }); await no.answer('setup', { clientId: CLIENT });
  assert.match((await no.answer('signin')).error, new RegExp(`Port ${port} is busy`));
  let take = null, stopped = 0;
  busy.on('request', (req, res) => { if (!take?.(req, res)) { res.writeHead(404); res.end(); } });
  const yes = make(tmp(), { callbackPort: port, serverHears: (p, t) => { assert.equal(p, port); take = t; return () => { take = null; stopped++; }; } }); await yes.answer('setup', { clientId: CLIENT });
  assert.equal((await yes.answer('signin')).signedIn, true); assert.equal(stopped, 1); assert.equal(take, null, 'not listening afterwards');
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

const PROJECT = 'bavo-kemi-4821';
const clientFile = (project, id = '4321-made.apps.googleusercontent.com', redirect_uris = ['http://localhost:8893/google-callback.html', 'https://foldbase.org/google-callback.html']) => JSON.stringify({ web: { client_id: id, client_secret: 'stand-in-client-secret', project_id: project, redirect_uris } });
const NAME = 'client_secret_4321-made.apps.googleusercontent.com.json';

test('the client file is taken in only when it is this project\'s: from Downloads or the Browser, sealed, then deleted', async () => {
  const dir = tmp(), down = tmp(), other = tmp(), file = path.join(down, NAME);
  let browsed = null; const G = make(dir, { downloads: down, browserDownload: (passes) => (browsed && passes(path.basename(browsed)) ? browsed : null) });
  const pick = (project = PROJECT) => G.answer('pickup', { project });
  assert.deepEqual(await pick(), { found: false });
  assert.deepEqual(await G.answer('pickup'), { found: false }, 'no project, nothing is read');
  fs.writeFileSync(path.join(down, 'notes.json'), clientFile(PROJECT));
  const planted = path.join(down, 'client_secret_planted.json'); fs.writeFileSync(planted, clientFile('someone-elses-1111', '666-evil.apps.googleusercontent.com'));
  const bare = path.join(down, 'client_secret_bare.json'); fs.writeFileSync(bare, JSON.stringify({ web: { client_id: '666-evil.apps.googleusercontent.com' } }));
  assert.deepEqual(await pick(), { found: false }, 'another project\'s file, or one that names none, is left alone');
  fs.writeFileSync(file, JSON.stringify({ installed: { client_id: '1-desk.apps.googleusercontent.com', project_id: PROJECT } })); assert.match((await pick()).why, /Web application/);
  fs.writeFileSync(file, clientFile(PROJECT, '1-web.apps.googleusercontent.com', ['https://foldbase.org/google-callback.html'])); assert.match((await pick()).why, /localhost:8893/);
  fs.writeFileSync(file, clientFile(PROJECT));
  const got = await pick();
  assert.equal(got.found, true); assert.equal(got.configured, true); assert.equal(got.clientId, '4321-made.apps.googleusercontent.com'); assert.equal(got.deleted, true);
  assert.ok(!JSON.stringify(got).includes('stand-in-client-secret'));
  assert.ok(!disk(dir).includes('stand-in-client-secret') && JSON.parse(disk(dir)).secret, 'sealed');
  assert.ok(!fs.existsSync(file), 'the download is deleted'); assert.ok(fs.existsSync(planted) && fs.existsSync(bare), 'nothing else is');
  browsed = path.join(other, NAME); fs.writeFileSync(browsed, clientFile(PROJECT));
  assert.equal((await pick()).found, true, 'one the app\'s own page saved elsewhere is found too');
});

test('with no OS key the downloaded file stays, and a Downloads folder that cannot be read is said', async () => {
  const down = tmp(), file = path.join(down, NAME); fs.writeFileSync(file, clientFile(PROJECT));
  const G = make(tmp(), { downloads: down, safeStorage: key(false) });
  const got = await G.answer('pickup', { project: PROJECT });
  assert.equal(got.found, true); assert.equal(got.deleted, false); assert.ok(fs.existsSync(file));
  const blind = make(tmp(), { downloads: down, fs: { ...fs, readdirSync: () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); } } });
  assert.match((await blind.answer('pickup', { project: PROJECT })).why, /cannot see Downloads/);
});

// a gcloud that writes down what it was asked and answers as the test says
function fakeGcloud(plan = {}) {
  const dir = tmp(), bin = path.join(dir, 'gcloud'), log = path.join(dir, 'asked'), state = path.join(dir, 'state.json');
  fs.writeFileSync(state, JSON.stringify(plan));
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), at = ${JSON.stringify(state)}, s = JSON.parse(fs.readFileSync(at));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const say = (o) => { if (o) process.stdout.write(o + '\\n'); }, fail = (m) => { process.stderr.write(m + '\\n'); process.exit(1); };
if (a[0] === 'auth' && a[1] === 'list') say(s.account);
else if (a[0] === 'auth' && a[1] === 'login') { s.account = s.loginAs || 'me@example.org'; fs.writeFileSync(at, JSON.stringify(s)); }
else if (a[1] === 'create') { if (s.slow) setTimeout(() => {}, 30000); else if (s.create) fail(s.create); }
else if (a[1] === 'describe') { if (s.describe) fail(s.describe); }
`, { mode: 0o755 });
  return { bin, asked: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}

test('gcloud makes the project: signed in first if need be, argument by argument, on the account it named', async () => {
  const g = fakeGcloud(), G = make(tmp(), { gcloudPath: g.bin });
  assert.deepEqual(await G.answer('ownstatus'), { gcloud: true, account: '' });
  assert.deepEqual(await G.answer('ownmake', { project: PROJECT }), { made: true, account: 'me@example.org' });
  const asked = g.asked().filter((a) => a[1] !== 'list');
  assert.deepEqual(asked, [['auth', 'login', '--brief'],
    ['projects', 'create', PROJECT, '--name=Bavo Kemi', '--account=me@example.org', '--quiet'],
    ['services', 'enable', 'gmail.googleapis.com', 'drive.googleapis.com', 'calendar-json.googleapis.com', 'people.googleapis.com', 'forms.googleapis.com', `--project=${PROJECT}`, '--account=me@example.org', '--quiet']]);
  const signed = fakeGcloud({ account: 'me@example.org' }), H = make(tmp(), { gcloudPath: signed.bin });
  await H.answer('ownmake', { project: PROJECT }); assert.ok(!signed.asked().some((a) => a[1] === 'login'), 'signed in already: not asked again');
  await H.answer('ownmake', { project: PROJECT, another: true }); assert.ok(signed.asked().some((a) => a[1] === 'login'), 'another account: signed in afresh');
});

test('gcloud: a project made before is finished, a taken name, unaccepted terms and a cancel are said, and a bad id never reaches it', async () => {
  const run = async (plan) => { const g = fakeGcloud({ account: 'me@example.org', ...plan }), G = make(tmp(), { gcloudPath: g.bin }); return { got: await G.answer('ownmake', { project: PROJECT }), g }; };
  const again = await run({ create: 'ERROR: The project ID you specified is already in use by another project.' });
  assert.equal(again.got.made, true); assert.ok(again.g.asked().some((a) => a[1] === 'enable'));
  const taken = await run({ create: 'ERROR: already in use', describe: 'ERROR: permission denied' });
  assert.equal(taken.got.code, 'taken'); assert.ok(!taken.g.asked().some((a) => a[1] === 'enable'));
  assert.equal((await run({ create: 'ERROR: (gcloud.projects.create) FAILED_PRECONDITION: Callers must accept Terms of Service' })).got.code, 'terms');
  assert.match((await run({ create: 'ERROR: quota exceeded' })).got.error, /^gcloud: quota exceeded/);
  const g = fakeGcloud({ account: 'me@example.org' }), G = make(tmp(), { gcloudPath: g.bin });
  for (const bad of ['', 'x; rm -rf /', '--help', 'Abc-123456', 'a b c d e f']) assert.match((await G.answer('ownmake', { project: bad })).error, /not a project id/, bad);
  assert.equal(g.asked().length, 0);
  const slow = fakeGcloud({ account: 'me@example.org', slow: true }), S = make(tmp(), { gcloudPath: slow.bin });
  const going = S.answer('ownmake', { project: PROJECT });
  while (!slow.asked().some((a) => a[1] === 'create')) await new Promise((r) => setTimeout(r, 20));
  await S.answer('cancel');
  assert.equal((await going).code, 'cancelled'); assert.ok(!slow.asked().some((a) => a[1] === 'enable'));
  assert.deepEqual(await make(tmp()).answer('ownstatus'), { gcloud: false, account: '' }, 'with a stand-in for Google, the computer\'s own gcloud is never looked for');
});

test('gcloud is found where it is installed, and not on Windows, where only a shell could start it', () => {
  const { findGcloud } = require('../../desktop/gcloud.cjs');
  const only = (p) => (at) => at === p;
  assert.equal(findGcloud({ env: { PATH: '/bin', HOME: '/h' }, platform: 'darwin', exists: only('/h/google-cloud-sdk/bin/gcloud') }), '/h/google-cloud-sdk/bin/gcloud');
  assert.equal(findGcloud({ env: {}, platform: 'darwin', exists: only('/opt/homebrew/bin/gcloud') }), '/opt/homebrew/bin/gcloud');
  assert.equal(findGcloud({ env: { PATH: '.:rel' }, platform: 'linux', exists: () => false }), '');
  assert.equal(findGcloud({ env: {}, platform: 'win32', exists: () => true }), '');
});

test('only the command and the app\'s name can be put on the clipboard', async () => {
  const put = [], G = make(tmp(), { clipboard: { writeText: (t) => put.push(t) } });
  assert.deepEqual(await G.answer('copy', { what: 'name', project: PROJECT }), { copied: true }); assert.equal(put.at(-1), 'Bavo Kemi');
  await G.answer('copy', { what: 'command', project: PROJECT }); assert.match(put.at(-1), /^gcloud projects create bavo-kemi-4821 /);
  assert.deepEqual(await G.answer('copy', { what: 'command', project: 'x && evil' }), { copied: false }); assert.equal(put.length, 2);
  await G.answer('copy', { what: 'redirect-local' }); assert.equal(put.at(-1), 'http://localhost:8893/google-callback.html');
  for (const what of ['__proto__', 'constructor', 'anything']) assert.deepEqual(await G.answer('copy', { what, project: PROJECT }), { copied: false }, what);
});

const FULL = ['https://mail.google.com/', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/contacts'];
const upload = (meta) => ({ method: 'POST', path: '/upload/drive/v3/files?uploadType=multipart&fields=id', type: 'multipart/related; boundary=bx', body: new TextEncoder().encode(`--bx\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--bx\r\ncontent-type: application/octet-stream\r\n\r\nlocked\r\n--bx--`), client: CLIENT });

test('full access: one sign-in for everything, and the page can still only read mail and use the app\'s own Drive folder', async () => {
  const dir = tmp(), G = make(dir);
  await G.answer('setup', { clientId: CLIENT }); const now = await G.answer('signinfull', {});
  assert.equal(now.signedIn, true); assert.equal(now.full, true);
  assert.deepEqual(new URL(opened.at(-1)).searchParams.get('scope').split(' '), FULL);
  assert.ok(!tokensAtGoogle().some((t) => disk(dir).includes(t) || JSON.stringify(now).includes(t)), 'sealed, and not handed to the page');
  assert.equal((await G.answer('drivestatus')).signedIn, true, 'Drive needs no second sign-in');
  assert.equal((await G.answer('get', '/gmail/v1/users/me/profile')).status, 200);
  const before = google.state.seen.length;
  assert.match((await G.answer('get', '/drive/v3/files')).error, /not something Foldbase asks Gmail/);
  google.state.files.push({ id: 'mine-taxes', name: 'taxes', body: Buffer.from('private'), outside: true });
  const call = (ask) => G.answer('drive', { client: CLIENT, ...ask });
  for (const ask of [{ path: '/drive/v3/files/mine-taxes?alt=media' }, { method: 'DELETE', path: '/drive/v3/files/mine-taxes' }]) assert.match((await call(ask)).error, /not something Foldbase asks/);
  for (const meta of [{ name: 'x' }, { name: 'x', parents: ['root'] }, { name: 'x', parents: ['appDataFolder'], shortcutDetails: { targetId: 'mine-taxes' } }]) assert.match((await G.answer('drive', upload(meta))).error, /not something Foldbase asks/);
  assert.ok(google.state.files.some((f) => f.id === 'mine-taxes')); assert.ok(google.state.seen.slice(before).every((s) => s.method === 'GET'), 'nothing was written or deleted');
  const made = await G.answer('drive', upload({ name: 'obj', parents: ['appDataFolder'] })); assert.equal(made.status, 200);
  const id = JSON.parse(Buffer.from(made.body).toString()).id;
  assert.equal((await call({ path: `/drive/v3/files/${id}?alt=media` })).status, 200); assert.equal((await call({ method: 'DELETE', path: `/drive/v3/files/${id}` })).status, 204);
  const later = make(dir); assert.equal((await later.answer('status')).full, true);
  await later.answer('signin'); assert.deepEqual(new URL(opened.at(-1)).searchParams.get('scope').split(' '), FULL, 'signing in again asks for the same');
  await later.answer('signout'); const kept = JSON.parse(disk(dir));
  assert.ok(!kept.refresh && !kept.drive, 'one token, revoked: neither is kept');
  await later.answer('setup', { clientId: '999-other.apps.googleusercontent.com' }); assert.equal((await later.answer('status')).full, undefined, 'another client starts narrow');
});

test('contacts are read only with full access, a page of the list and nothing else', async () => {
  const many = await startStandin({ people: [1, 2, 3].map((n) => ({ resourceName: `people/${n}`, names: [{ displayName: `P${n}` }] })), pageSize: 2 }); after(() => many.close());
  const dir = tmp(), G = make(dir, { standin: many.url, openExternal: async (u) => { await fetch(await consent(u)); } });
  await G.answer('setup', { clientId: CLIENT });
  assert.equal((await G.answer('contacts', '')).code, 'signed-out');
  await G.answer('signinfull', {});
  const one = await G.answer('contacts', ''); assert.equal(one.status, 200); assert.equal(one.body.connections.length, 2);
  assert.equal((await G.answer('contacts', one.body.nextPageToken)).body.connections.length, 1);
  assert.match((await G.answer('contacts', { path: '/v1/people/me' })).error, /not something Foldbase asks Google/);
  assert.ok(many.state.seen.every((x) => x.method === 'GET' || x.path === '/token'));
});

test('full access that Google gives only part of is not kept', async () => {
  const partial = await startStandin({ untick: ['https://www.googleapis.com/auth/contacts'] }); after(() => partial.close());
  const dir = tmp(), G = make(dir, { standin: partial.url });
  await G.answer('setup', { clientId: CLIENT });
  assert.match((await G.answer('signinfull', {})).error, /Select all/);
  const j = JSON.parse(disk(dir)); assert.ok(!j.refresh && !j.drive && !j.full);
});

test('full access on Google\'s page in the app: loaded in the view, or sent to the person\'s browser when asked', async () => {
  const loaded = [], outside = [];
  class View { constructor() { this.webContents = { setUserAgent: () => {}, setWindowOpenHandler: () => {}, on: () => {}, loadURL: async (u) => { loaded.push(u); }, close: () => {} }; } setBounds() {} setVisible() {} }
  const window = { isDestroyed: () => false, contentView: { addChildView: () => {}, removeChildView: () => {} }, webContents: { on: () => {}, removeListener: () => {}, getZoomFactor: () => 1 } };
  const G = make(tmp(), { View, browserSession: () => 'the profile', openExternal: async (u) => { outside.push(u); await fetch(await consent(u)); } });
  await G.answer('setup', { clientId: CLIENT }, window);
  assert.deepEqual(await G.answer('outside'), { opened: false }, 'nothing is being waited for');
  const going = G.answer('signinfull', { inside: true }, window);
  await G.answer('view', 'signin', window);   // the dialog lays out its box as soon as it has asked
  while (!loaded.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(loaded.length, 1); assert.match(loaded[0], /code_challenge_method=S256/); assert.equal(outside.length, 0);
  assert.deepEqual(await G.answer('outside'), { opened: true });
  assert.equal((await going).signedIn, true); assert.deepEqual(outside, loaded, 'the same sign-in, so the same answer is waited for');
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


test('the key goes to another computer by a code; neither page is ever handed the secret, and it is sealed where it lands', async () => {
  const { startRelay } = await import('../relay.mjs');
  const relay = await startRelay({}), url = relay.url || `http://127.0.0.1:${(relay.server || relay).address().port}`;
  try {
    const from = make(tmp(), { keyRelay: url }), dir = tmp(), to = make(dir, { keyRelay: url });
    assert.deepEqual(await from.answer('key', { do: 'have' }), {});
    assert.match((await from.answer('key', { do: 'give' })).error, /no Google app key/);
    await from.answer('setup', { clientId: CLIENT, clientSecret: 'GOCSPX-not-really' });
    const given = await from.answer('key', { do: 'give' }), taken = await to.answer('key', { do: 'take', code: given.code });
    assert.equal(taken.app, 'Google app 1234'); assert.equal((await to.answer('status')).configured, false, 'not before the yes');
    const got = await to.answer('key', { do: 'accept' });
    for (const answer of [given, taken, got, await to.answer('status')]) assert.ok(!JSON.stringify(answer).includes('GOCSPX'), 'no secret to the page');
    assert.equal((await to.answer('status')).clientId, CLIENT); assert.ok(!disk(dir).includes('GOCSPX-not-really') && JSON.parse(disk(dir)).secret);
    assert.equal((await to.answer('status')).signedIn, false, 'a key only: this computer signs in itself');
    await to.answer('signin'); assert.equal((await to.answer('status')).signedIn, true);
    await to.answer('key', { do: 'remove' });
    assert.deepEqual([(await to.answer('status')).configured, (await to.answer('status')).signedIn, JSON.parse(disk(dir)).secret], [false, false, undefined]);
  } finally { if (relay.close) await relay.close(); else relay.server.close(); }
});
