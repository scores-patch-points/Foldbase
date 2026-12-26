// Sign in with Gmail for the web page, and what Mail reads with it, against a stand-in on this computer (test/google-standin.mjs). Nothing here reaches Google.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { APP_REDIRECT, signInApp, SCOPE, endpoints, isClientId, readPath, redirectUri, signInWeb, revoke, webGet, gmailReader, isFeed, mailLink } from '../gmail-read.mjs';
import { APIS, newProjectId, projectName, shellCommand, clientFrom, steps } from '../setup/own-app.mjs';
import { startStandin, consent } from './google-standin.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const google = await startStandin({ pageSize: 2 }); after(() => google.close());
const at = endpoints(google.url);

/** a popup and the callback page, without a browser: open() notes the address, answer() is what comes back after the person chooses */
function popup() {
  const p = { url: '', take: null, stopped: false };
  p.open = (u) => { p.url = u; return {}; };
  p.listen = (take) => { p.take = take; return () => { p.stopped = true; }; };
  p.answer = async (choice) => p.take(new URL(await consent(p.url, choice)).hash);
  return p;
}
const signIn = (p, more = {}) => signInWeb({ clientId: CLIENT, at, redirect: 'http://127.0.0.1:8899/google-callback.html', open: p.open, listen: p.listen, ...more });
const signedIn = async () => { const p = popup(), go = signIn(p); await p.answer('allow'); return (await go.done).token; };

test('the addresses are Google\'s, or a stand-in on this computer: nothing else can be named', () => {
  assert.equal(endpoints().api, 'https://gmail.googleapis.com'); assert.equal(endpoints('').auth, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(endpoints('http://localhost:5/x').token, 'http://localhost:5/token');
  for (const no of ['https://evil.example', 'http://evil.example:80', 'https://127.0.0.1:5', 'http://127.0.0.1.evil.example', 'http://user@127.0.0.1:5']) assert.throws(() => endpoints(no), /on this computer/, no);
});

test('a link out of the unread feed is followed only back to Gmail', () => {
  assert.equal(endpoints().feed, 'https://mail.google.com/mail/u/0/feed/atom');
  assert.equal(mailLink('https://mail.google.com/mail/u/0?message_id=1'), 'https://mail.google.com/mail/u/0?message_id=1');
  assert.equal(mailLink('http://mail.google.com/mail?account_id=a'), 'https://mail.google.com/mail?account_id=a');
  for (const no of ['https://evil.example/', 'http://evil.example/', 'javascript:alert(1)', 'https://mail.google.com.evil.example/', 'https://user@evil.example/', '']) assert.equal(mailLink(no), '', no);
  assert.ok(isFeed('<?xml version="1.0"?>\n<feed version="0.3">')); assert.ok(!isFeed('<html>Sign in</html>'));
});

test('only three reads can be asked of Gmail', () => {
  for (const ok of ['/gmail/v1/users/me/profile', '/gmail/v1/users/me/messages?labelIds=INBOX', '/gmail/v1/users/me/messages/18af_-9?format=raw']) assert.equal(readPath(ok), ok, ok);
  for (const no of ['/gmail/v1/users/me/messages/send/', '/gmail/v1/users/me/messages/a/trash', '/gmail/v1/users/me/messages/a/../../drafts', '/gmail/v1/users/me/settings/filters', '/gmail/v1/users/other/profile',
    '//evil.example/gmail/v1/users/me/profile', '/gmail/v1/users/me/messages?access_token=x', '/gmail/v1/users/me/messages/a1?alt=media', 'https://evil.example/gmail/v1/users/me/profile', '/drive/v3/files', '/gmail/v1/users/me/messages/%2e%2e%2fsend', '']) assert.equal(readPath(no), null, no);
  assert.ok(isClientId(CLIENT)); for (const no of ['', 'abc', `${CLIENT}.evil.example`, 'x y.apps.googleusercontent.com']) assert.ok(!isClientId(no), no);
});

test('sign-in asks for gmail.readonly alone, with no secret, and comes back with a short-lived token', async () => {
  const p = popup(), go = signIn(p), asked = new URL(p.url).searchParams;
  assert.equal(asked.get('scope'), SCOPE); assert.equal(SCOPE, 'https://www.googleapis.com/auth/gmail.readonly');
  assert.equal(asked.get('response_type'), 'token'); assert.equal(asked.get('client_id'), CLIENT); assert.equal(asked.get('client_secret'), null); assert.ok(asked.get('state').length >= 32);
  await p.answer('allow');
  const got = await go.done; assert.ok(got.token.startsWith('access-')); assert.ok(got.until > Date.now() + 3000_000 && got.until < Date.now() + 3600_000); assert.ok(p.stopped, 'it stops listening');
  assert.equal(redirectUri('https://foldbase.org/index.html?x=1#y'), 'https://foldbase.org/google-callback.html');
});

test('a sign-in that goes wrong says so in words', async () => {
  let p = popup(), go = signIn(p); await p.answer('deny'); await assert.rejects(go.done, /did not allow/);
  p = popup(); go = signIn(p); const state = new URL(p.url).searchParams.get('state');
  p.take('#access_token=planted&state=someone-elses'); p.take(`#state=${state}&access_token=t&scope=openid`);
  await assert.rejects(go.done, /without access to your mail/, 'an answer with another state is passed over; a grant without the scope is refused');
  p = popup(); go = signIn(p); go.cancel(); await assert.rejects(go.done, (e) => e.code === 'cancelled');
  p = popup(); go = signIn(p, { wait: 5 }); await assert.rejects(go.done, /did not answer/);
  assert.throws(() => signInWeb({ clientId: CLIENT, open: () => null, redirect: 'http://127.0.0.1/x' }), /blocked the Google window/);
  assert.throws(() => signInWeb({ clientId: 'nonsense', redirect: 'http://127.0.0.1/x' }), /not a Google client ID/);
});

test('the callback page hands the answer to the app, takes it out of its own address, and closes', () => {
  const html = fs.readFileSync(new URL('../google-callback.html', import.meta.url), 'utf8'), script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const run = (hash) => { const did = []; const location = { hash, pathname: '/google-callback.html', origin: 'http://127.0.0.1:8899' };
    class BroadcastChannel { constructor(n) { this.n = n; } postMessage(m) { did.push(['channel', this.n, m.hash]); } close() {} }
    vm.runInNewContext(script, { location, history: { replaceState: (a, b, u) => did.push(['address', u]) }, window: { opener: { postMessage: (m, to) => did.push(['opener', to, m.hash]) }, BroadcastChannel, close: () => did.push(['close']) }, BroadcastChannel });
    return did; };
  assert.deepEqual(run('#access_token=t&state=s'), [['address', '/google-callback.html'], ['opener', 'http://127.0.0.1:8899', '#access_token=t&state=s'], ['channel', 'fb-google-auth', '#access_token=t&state=s'], ['close']]);
  assert.deepEqual(run(''), [['address', '/google-callback.html'], ['close']]);
  // the Android app's sign-in comes back with a code: it goes to the app through its own link, and nowhere else
  const made = [], location = { hash: '', search: '?state=app-abc&code=4%2F0Ab&scope=x', pathname: '/google-callback.html' };
  const link = { style: {} };
  vm.runInNewContext(script, { location, URLSearchParams, history: { replaceState: () => made.push('cleared') }, document: { createElement: () => link, body: { append: () => made.push('shown') } }, window: { close: () => made.push('closed') } });
  assert.equal(location.href, 'foldbase://link#google=1&state=app-abc&code=4%2F0Ab'); assert.equal(link.href, location.href); assert.deepEqual(made, ['cleared', 'shown']);
  assert.ok(!/src=|fetch\(|XMLHttpRequest|sendBeacon/.test(html), 'it loads nothing and sends nothing elsewhere');   // regex-ok: our own source
});

test('the inbox: newest first, names and words decoded, a page at a time', async () => {
  const G = gmailReader(webGet(await signedIn(), at));
  assert.equal(await G.address(), 'me@example.org');
  const one = await G.inbox();
  assert.deepEqual(one.items.map((m) => m.id), ['a1', 'b2']); assert.equal(one.next, '2');
  assert.equal(one.items[0].snippet, "Here's what the engine can weave"); assert.equal(one.items[0].unread, true); assert.equal(one.items[0].date, '2026-12-14T15:30:00.000Z');
  assert.equal(one.items[1].subject, 'Café tomorrow?'); assert.equal(one.items[1].from, 'René <rene@example.org>');
  const two = await G.inbox({ page: one.next }); assert.deepEqual(two.items.map((m) => m.id), ['c3']); assert.equal(two.next, '');
});

test('a message is words and attachment names, never markup; one that is gone is null', async () => {
  const G = gmailReader(webGet(await signedIn(), at));
  const m = await G.message('b2');
  assert.equal(m.text.trim(), 'At ten, the café by the river.'); assert.deepEqual(m.attachments.map((a) => a.name), ['menu.pdf']); assert.equal(m.subject, 'Café tomorrow?');
  assert.deepEqual((await G.message('a1')).cc, ['Charles <charles@example.org>']);
  assert.equal(await G.message('nope'), null);
});

test('a dead token asks to sign in again; other refusals carry Google\'s words and never the token', async () => {
  const token = await signedIn(), G = gmailReader(webGet(token, at));
  await revoke(token, at);
  await assert.rejects(G.inbox(), (e) => e.code === 'signed-out' && !e.message.includes(token));
  const off = gmailReader(async () => ({ status: 403, body: { error: { message: 'Gmail API has not been used in project 1 before or it is disabled.' } } }));
  await assert.rejects(off.inbox(), /403: Gmail API has not been used/);
  assert.equal(google.state.seen.filter((s) => s.path.startsWith('/gmail/') && s.method !== 'GET' && s.method !== 'OPTIONS').length, 0, 'every call to Gmail was a read');
});

test('Mail draws what Gmail sends as text, whatever it holds', () => {
  const src = fs.readFileSync(new URL('../gmail-ui.js', import.meta.url), 'utf8');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));   // regex-ok: the page's own escaping
  const page = { U: { sel: 'mail', mid: null }, ENGINE: {}, window: { EODB_GMAIL: {} }, localStorage: { getItem: () => null }, esc, ic: () => '', avatar: () => '', nameOf: (a) => String(a), bare: (a) => String(a), whenText: (d) => d, render: () => {}, document: {}, Date };
  vm.createContext(page); vm.runInContext(src, page);
  const nasty = '"><img src=x onerror=alert(1)>';
  vm.runInContext(`GMAIL.token='t';GMAIL.until=Date.now()+1e6;GMAIL.address=${JSON.stringify(nasty)};GMAIL.items=[{id:${JSON.stringify(nasty)},from:${JSON.stringify(nasty)},subject:${JSON.stringify(nasty)},snippet:${JSON.stringify(nasty)},date:'',unread:true}];GMAIL.open.set('x',{m:{subject:${JSON.stringify(nasty)},from:${JSON.stringify(nasty)},to:[${JSON.stringify(nasty)}],cc:[],date:'',text:${JSON.stringify(nasty)},attachments:[{name:${JSON.stringify(nasty)}}]}})`, page);
  const inbox = vm.runInContext('gmailSection()', page), message = vm.runInContext("gmailMessage('x')", page);
  // and the unread view of the desktop app
  Object.assign(page.window, { foldbaseHost: { gmail: { unread: async () => ({ status: 401 }) } } }); page.window.EODB_GMAIL.endpoints = () => ({ web: 'https://mail.google.com/mail/u/0/' }); page.localStorage.getItem = () => '1';
  const n = JSON.stringify(nasty);
  vm.runInContext(`GMAIL_UNREAD.asked=true;GMAIL_UNREAD.feed={address:${n},count:30,items:[{from:${n},subject:${n},snippet:${n},date:'',link:${n}}]}`, page);
  for (const html of [inbox, message, vm.runInContext('gmailUnreadSection()', page)]) assert.ok(html.includes('&lt;img') && !html.includes('<img'), html.slice(0, 200));
});

// Drive's permission is not Mail's: it is named in gdrive.mjs and asked for as a grant of its own (gdrive-desktop.test.mjs holds the desktop app to that)
test('what the screen promises: read-only, on this device (a change that widens it changes the promise too)', () => {
  const code = ['../gmail-read.mjs', '../gmail-ui.js', '../google-callback.html', '../../desktop/gmail-signin.cjs'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  assert.deepEqual([...new Set(code.match(/https:\/\/www\.googleapis\.com\/auth\/[a-z._]+/g))], [SCOPE], 'one permission, and it only reads');   // regex-ok: a URL
  assert.ok(!/gsi\/client|GOCSPX-/.test(code), 'no script of theirs in the page, no client secret in the source');   // regex-ok: our own source
  assert.ok(!/appendQ|pimPut|pimAct|putBlob|ENGINE\.(append|write|put)/.test(code), 'nothing it reads is written into a space');   // regex-ok: our own source
});

test('the client file Google hands out fills the fields, and only the right kind of it', async () => {
  const fields = { gmid: { value: '' }, gmsecret: { value: '' } };
  let desktop = true, drawn = 0;
  const page = { U: { sel: 'mail' }, ENGINE: {}, window: { EODB_GMAIL: {}, EODB_OWNAPP: { clientFrom } }, localStorage: { getItem: () => null }, render: () => { drawn++; }, document: { getElementById: (id) => (id === 'gmsecret' && !desktop ? null : fields[id]) }, Date };
  Object.defineProperty(page.window, 'foldbaseHost', { get: () => (desktop ? { gmail: {} } : undefined) });
  vm.createContext(page); vm.runInContext(fs.readFileSync(new URL('../gmail-ui.js', import.meta.url), 'utf8'), page);
  const pick = (json) => { page.input = { files: [{ text: async () => json }] }; return vm.runInContext('gmailPickFile(input)', page); };
  const file = (kind) => JSON.stringify({ [kind]: { client_id: `9-${kind}.apps.googleusercontent.com`, client_secret: 'not-a-real-secret' } });
  await pick(file('web')); assert.equal(fields.gmid.value, '9-web.apps.googleusercontent.com'); assert.equal(fields.gmsecret.value, 'not-a-real-secret');
  await pick(file('installed')); assert.match(vm.runInContext('GMAIL.error', page), /Web application/); assert.equal(fields.gmid.value, '9-web.apps.googleusercontent.com');
  desktop = false; await pick(file('web')); assert.equal(fields.gmid.value, '9-web.apps.googleusercontent.com');
  await pick('not json'); assert.match(vm.runInContext('GMAIL.error', page), /Web application/); assert.ok(drawn >= 2);
});

test('the own-app procedure: a command that can only hold a project id, the pages in order, the person pressing', () => {
  const id = newProjectId(); assert.match(id, /^[a-z]{6}-[a-z]{6}-[0-9]{4}$/); assert.notEqual(id, newProjectId());   // regex-ok: a project id
  assert.equal(projectName('tovela-ranuki-4821'), 'Tovela Ranuki');
  assert.equal(shellCommand(id), `gcloud projects create ${id} --name="${projectName(id)}" && gcloud services enable ${APIS.join(' ')} --project=${id}`);
  for (const no of ['x', 'a b', 'a;rm -rf /', '$(id)-project', 'Project', '']) assert.throws(() => shellCommand(no), /not a project id/, no);
  const at = endpoints(), list = steps({ project: id, at });
  assert.deepEqual(list.map((x) => [x.id, x.done]), [['twostep', 'person'], ['project', 'person'], ['consent', 'person'], ['client', 'file'], ['allow', 'allow']]);
  assert.equal(list[3].open, `https://console.cloud.google.com/auth/clients/create?project=${id}`); assert.equal(list[1].command, shellCommand(id));
  assert.ok(list[3].say.some((x) => x.includes('https://foldbase.org/google-callback.html') && x.includes('http://localhost:8893/google-callback.html')));
  // nothing the person is told to call the project, the app or its client says what it is for
  {
    const named = [list[1].command, list[2].say[0], list[3].say[0]].join(' ');
    assert.ok(list[2].say[0].includes(`App name: ${projectName(id)}.`) && list[3].say[0].includes(`Name: ${projectName(id)}.`), named);
    for (const no of ['foldbase', 'mail ', 'mail"', 'mail.', 'hyphae']) assert.ok(!named.toLowerCase().replaceAll('gmail.googleapis.com', '').replaceAll('support email', '').includes(no), `"${no}" in: ${named}`);
  }
  assert.equal(clientFrom(JSON.stringify({ installed: { client_id: 'd' } })), null, 'a Desktop client\'s file is not taken');
  assert.deepEqual(clientFrom(JSON.stringify({ web: { client_id: 'w' } })), { clientId: 'w', clientSecret: '', redirects: [] }); assert.equal(clientFrom('nonsense'), null);
});

// the Android app's sign-in: the phone's browser, back through a link any app could send or catch
test('the Android sign-in: PKCE and a state, one answer taken, a link from elsewhere passed over, and no long-lived token', async () => {
  const google = await startStandin({ secret: 'the-secret' });
  try {
    const at = endpoints(google.url); let take, opened = '';
    const listen = (f) => { take = f; return () => {}; };
    assert.throws(() => signInApp({ clientId: CLIENT, clientSecret: '', at }), /client secret/);
    const go = signInApp({ clientId: CLIENT, clientSecret: 'the-secret', at, listen, open: (u) => { opened = u; } });
    while (!opened) await new Promise((r) => setTimeout(r, 5));
    const q = new URL(opened).searchParams;
    assert.equal(q.get('redirect_uri'), APP_REDIRECT); assert.equal(q.get('response_type'), 'code'); assert.equal(q.get('code_challenge_method'), 'S256'); assert.ok(q.get('state').startsWith('app-'));
    assert.equal(q.get('client_secret'), null); assert.equal(q.get('access_type'), null, 'nothing long-lived is asked for');
    const back = new URL(await consent(opened)).searchParams;
    take(new URLSearchParams({ google: '1', state: 'app-planted', code: 'planted' }).toString());
    take(new URLSearchParams({ google: '1', state: back.get('state'), code: back.get('code') }).toString());
    const got = await go.done; assert.ok(got.token && got.until > Date.now()); assert.ok(!('refresh' in got));
    assert.equal(google.state.seen.filter((x) => x.path === '/token').length, 1);
    assert.equal(google.state.seen.find((x) => x.path === '/token').form.redirect_uri, APP_REDIRECT);
  } finally { await google.close(); }
});

test('nothing in the procedure or its screen reaches into a page of theirs', () => {
  const code = ['../setup/own-app.mjs', '../gmail-ui.js'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  assert.ok(!/executeJavaScript|sendInputEvent|insertText|\.debugger|contentDocument|contentWindow/.test(code), 'it opens pages and keeps the place; the person presses');   // regex-ok: our own source
});


test('several permissions asked for: the first must be given, the others may be unticked', async () => {
  const two = 'https://mail.google.com/ https://www.googleapis.com/auth/drive';
  const asked = async (granted) => {
    let take, opened;
    const go = signInWeb({ clientId: CLIENT, scope: two, redirect: 'http://127.0.0.1:8899/google-callback.html', open: (u) => { opened = new URL(u); return {}; }, listen: (f) => { take = f; return () => {}; } });
    take('#' + new URLSearchParams({ state: opened.searchParams.get('state'), scope: granted, access_token: 't' }));
    return go.done;
  };
  assert.equal((await asked(two)).token, 't');
  assert.equal((await asked('https://mail.google.com/')).token, 't');
  await assert.rejects(asked('https://www.googleapis.com/auth/drive'), /without access/);
});
