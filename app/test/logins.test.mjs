// logins.mjs: logins as data, checked honestly. What matters here is what could mislead:
// the client is never a default (personalised or theirs, or the sign-in refuses to start), a secret is never
// drawn, and each login kind either checks itself honestly or says it cannot.
import test from 'node:test';
import assert from 'node:assert';
import { SERVICES, PRESETS, presetById, serviceById, customService, opencodeService, specFor, customId, opencodeId, activeChat, setActiveChat, clientFor, ownClientId, saveOwnClientId, readConnection, writeConnection, forgetConnection, listConnections, authorizeUrl, exchangeCode, testConnection, boardEntries, connectionsBoard, connectionCard, durableBlock, ownClientBlock, pkceCheck } from '../logins.mjs';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const fakeStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
};

const fakeOk = (body = { login: 'octocat' }) => async (url, opts) => ({ ok: true, status: 200, url, opts, json: async () => body });
const fakeFail = (status = 401) => async () => ({ ok: false, status, json: async () => ({ message: 'Bad credentials' }) });
const fakeJson = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('the client is ours, baked in, and overridable — never a placeholder', () => {
  assert.ok(SERVICES.length >= 4);
  const gh = serviceById('github');
  assert.ok(gh.oauth.authorize.includes('github.com'));
  assert.equal(clientFor('GITHUB').id, 'Iv23livftc7ZekSCjCvL');
  globalThis.EODB_GITHUB_CLIENT_ID = 'Iv1.other';
  assert.equal(clientFor('GITHUB').id, 'Iv1.other');
  delete globalThis.EODB_GITHUB_CLIENT_ID;
  assert.equal(clientFor('GITHUB').id, 'Iv23livftc7ZekSCjCvL');
  assert.throws(() => authorizeUrl(gh.oauth, { state: 's', redirect: 'https://app.example/oauth-callback.html' }), /no app of its own/);
  const url = authorizeUrl(gh.oauth, { clientId: clientFor('GITHUB').id, state: 's', redirect: 'https://app.example/oauth-callback.html' });
  assert.ok(url.includes('client_id=Iv23livftc7ZekSCjCvL') && url.includes('github.com/login/oauth/authorize'));
});

test('gmail login leads with an app password, and the OAuth flow is ours to test', () => {
  const g = serviceById('google');
  assert.equal(g.name, 'Gmail login');
  assert.equal(g.auth[0], 'app_password');
  assert.match(g.note, /app password/);
  assert.match(g.note, /helper/);
  assert.match(g.note, /ours/);
});

test('a custom login rides on what was typed, and needs a name', () => {
  const svc = customService({ id: 'custom:work', label: 'Work wiki', url: 'https://wiki.example/api', authorize: 'https://wiki.example/oauth/authorize', tokenUrl: 'https://wiki.example/oauth/token' });
  assert.ok(svc.template && svc.oauth.authorize.includes('wiki.example'));
  assert.equal(specFor(serviceById('custom'), { authorize: 'https://a.example/o', tokenUrl: 'https://a.example/t' }).oauth.token, 'https://a.example/t');
  assert.equal(customId('Work Wiki!'), 'custom:work-wiki');
  assert.throws(() => customId(''), /name the service/);
});

test('pkce: the challenge really is the verifier, sha256, base64url with no padding', async () => {
  const { verifier, challenge } = await pkceCheck();
  assert.ok(/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier));
  const { createHash } = await import('node:crypto');
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  assert.match(authorizeUrl({ authorize: 'https://a.example/o' }, { clientId: 'c', challenge, state: 's', redirect: 'https://x.example/cb' }), /code_challenge_method=S256/);
});

test('the exchange posts the check and the secret, and refuses an answer with no token', async () => {
  let got;
  const seen = async (url, opts) => { got = { url, opts }; return { ok: true, status: 200, json: async () => ({ access_token: 'tok', token_type: 'bearer' }) }; };
  const t = await exchangeCode({ token: 'https://a.example/t' }, { code: 'C', verifier: 'v', redirect: 'https://x.example/cb', clientId: 'c', clientSecret: 'shh' }, seen);
  assert.equal(t.access_token, 'tok');
  assert.equal(got.url, 'https://a.example/t');
  assert.match(got.opts.body, /code_verifier=v/);
  assert.match(got.opts.body, /client_secret=shh/);
  await assert.rejects(exchangeCode({ token: 'https://a.example/t' }, { code: 'C' }, fakeJson({})), /no token/);
  await assert.rejects(exchangeCode({ token: 'https://a.example/t' }, { code: 'C' }, async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant', error_description: 'expired' }) })), /expired/);
});

test('the check sends the saved login as the service expects, and names who it is', async () => {
  const gh = serviceById('github');
  const r = await testConnection(gh, { id: 'github', kind: 'token', token: 'pat' }, { fetcher: fakeOk({ login: 'octocat' }) });
  assert.equal(r.account, 'octocat');
  const seen = await fakeOk({ name: 'foldcode' })('https://srv.example/api/info', {});
  void seen;
  let used;
  await testConnection(serviceById('opencode'), { id: 'opencode', kind: 'basic', username: 'opencode', password: 'pw', url: 'https://srv.example' }, { fetcher: async (u, o) => { used = { u, o }; return { ok: true, status: 200, json: async () => ({ name: 'foldcode' }) }; } });
  assert.equal(used.u, 'https://srv.example/api/info');
  assert.match(used.o.headers.Authorization, /^Basic /);
  const bad = await testConnection(gh, { id: 'github', kind: 'token', token: 'nope' }, { fetcher: fakeFail(401) });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /refused/);
  const app = await testConnection(serviceById('google'), { id: 'google', kind: 'app_password', email: 'a@b.c', password: 'x' });
  assert.equal(app.ok, null);   // uncheckable here is not a failure: nothing is persisted, nothing turns amber
  assert.match(app.note, /mail helper/);
  assert.match(app.note, /Use for mail/);
});

test('a login is kept, read back, forgotten, and listed; the OAuth note is not a login', () => {
  const s = fakeStore();
  writeConnection(s, 'github', { kind: 'token', token: 'pat' });
  assert.equal(readConnection(s, 'github').token, 'pat');
  s.setItem('eodb-conn:callback', JSON.stringify({ code: 'x' }));
  assert.equal(listConnections(s).map((c) => c.id).join(','), 'github');
  forgetConnection(s, 'github');
  assert.equal(readConnection(s, 'github'), null);
});

test('the chat choice is an OpenCode login or nothing: pointed, refused, and never a login itself', () => {
  const s = fakeStore();
  assert.equal(activeChat(s), null);
  assert.throws(() => setActiveChat(s, 'github'), /OpenCode login/);
  setActiveChat(s, 'opencode:work');
  assert.equal(activeChat(s), 'opencode:work');
  assert.equal(listConnections(s).length, 0);
  assert.equal(opencodeId('Work Server!'), 'opencode:work-server');
  assert.throws(() => opencodeId('  '), /name the server/);
  const svc = opencodeService({ id: 'opencode:work', label: 'Work Server' });
  assert.ok(svc.chat && svc.name === 'Work Server' && svc.test.url === '{url}/api/info');
});

test('an extra OpenCode server offers itself for chat, and the chosen one says so', () => {
  const saved = { id: 'opencode:work', kind: 'basic', label: 'Work Server', username: 'opencode', password: 'pw', url: 'https://srv.example' };
  const svc = opencodeService(saved);
  const off = connectionCard(svc, saved, { esc, ic: () => '' });
  assert.ok(off.includes('Use for chat &amp; coding'));
  assert.ok(off.includes('Work Server'));
  const on = connectionCard(svc, saved, { esc, ic: () => '', active: 'opencode:work' });
  assert.ok(on.includes('Used for chat &amp; coding'));
  assert.ok(!on.includes('connUseChat'));
  const gh = connectionCard(serviceById('github'), { id: 'github', kind: 'token', token: 'pat' }, { esc, ic: () => '', active: 'opencode:work' });
  assert.ok(!gh.includes('chat &amp; coding'));
});

test('a pairing token kept as the password still checks as a bearer token', async () => {
  let used;
  const r = await testConnection(serviceById('opencode'), { id: 'opencode', kind: 'token', password: 'pairing-token', url: 'https://srv.example' }, { fetcher: async (u, o) => { used = o; return { ok: true, status: 200, json: async () => ({}) }; } });
  assert.equal(r.ok, true);
  assert.equal(used.headers.Authorization, 'Bearer pairing-token');
});

test('the board maps every service at a glance, and the chip says whether it works', () => {
  const saved = [
    { id: 'github', kind: 'token', token: 'pat', ok: true, at: 1, account: 'octocat' },
    { id: 'opencode', kind: 'basic', username: 'opencode', password: 'pw', url: 'http://127.0.0.1:4096', ok: false, at: 2, error: 'the service refused that login' },
    { id: 'custom:work', kind: 'token', label: 'Work', token: 'x' },
  ];
  const entries = boardEntries(SERVICES, saved);
  assert.equal(entries.find((e) => e.id === 'github').state, 'ok');
  assert.equal(entries.find((e) => e.id === 'google').state, 'off');
  assert.equal(entries.find((e) => e.id === 'opencode').state, 'bad');
  assert.equal(entries.find((e) => e.id === 'custom:work').name, 'Work');
  const html = connectionsBoard(SERVICES, saved, { esc, ic: () => '' });
  assert.ok(html.includes('CONNECTED TO') && html.includes('octocat') && html.includes('Not connected') && html.includes('the service refused that login'));
  const good = connectionCard(serviceById('opencode'), saved[1], { esc, ic: () => '', active: 'opencode' });
  assert.ok(good.includes('Not working') && good.includes('the service refused that login') && good.includes('Check again') && good.includes('Used for chat &amp; coding'));
  const plain = connectionCard(serviceById('google'), { id: 'google', kind: 'app_password', email: 'a@b.c', password: 'x' }, { esc, ic: () => '' });
  assert.ok(plain.includes('Saved') && !plain.includes('Not working'));
  const fresh = connectionCard(serviceById('google'), null, { esc, ic: () => '' });
  assert.ok(fresh.includes('https://myaccount.google.com/apppasswords') && fresh.includes('2-Step Verification'), 'the app password says where it is made');
});

test('documented presets prewrite the endpoints, and OpenCode arrives with its address', () => {
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) assert.ok(p.authorize || p.url, p.id);
  const gh = presetById('github-app');
  assert.equal(gh.token, 'https://github.com/login/oauth/access_token');
  assert.ok(gh.docs.startsWith('https://'));
  const tpl = connectionCard(serviceById('custom'), null, { esc, ic: () => '' });
  assert.ok(tpl.includes('conn-custom-preset') && tpl.includes('GitHub (your own app)'));
  const oc = connectionCard(serviceById('opencode'), null, { esc, ic: () => '' });
  assert.ok(oc.includes('value="http://127.0.0.1:4096"') && oc.includes('Find it'));
  assert.equal(serviceById('opencode').defaultUrl, 'http://127.0.0.1:4096');
});

test('the gmail login offers a stay-signed-in before it, and the inbox once mail scope is held', () => {
  const g = serviceById('google');
  assert.ok(g.durable && g.durable.scope.includes('gmail.readonly'));
  const fresh = connectionCard(g, null, { esc, ic: () => '' });
  assert.ok(fresh.includes('connGoogleStay') && fresh.includes('Stay signed in with Google'));
  assert.ok(fresh.includes('Save Gmail login'), 'the app password way stays beside it');
  const mail = connectionCard(g, { id: 'google', kind: 'oauth2', scope: g.durable.scope }, { esc, ic: () => '' });
  assert.ok(mail.includes('connGmailPreview') && mail.includes('Check inbox'));
  assert.ok(!mail.includes('connGoogleStay'), 'no second sign-in once mail access is on');
  const thin = connectionCard(g, { id: 'google', kind: 'oauth2', scope: 'openid email' }, { esc, ic: () => '' });
  assert.ok(thin.includes('connGoogleStay'), 'a testing-only sign-in is asked to sign in again with mail access');
  assert.equal(durableBlock(serviceById('github'), null, { esc }), '', 'services without it show nothing');
});

test('your own client id wins over the baked-in one, and a bad one is refused', () => {
  const had = globalThis.localStorage;
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(String(k), String(v)), removeItem: (k) => m.delete(k) };
  try {
    assert.equal(ownClientId('google'), '');
    assert.equal(clientFor('GOOGLE').id, '568588995730-tghfi42lqs3kumj7vd5hbtvrimcf5d63.apps.googleusercontent.com', 'without one of your own, the baked-in app is used');
    assert.throws(() => saveOwnClientId('google', 'not-a-client'), /apps\.googleusercontent\.com/);
    assert.equal(saveOwnClientId('google', '1234-abcd.apps.googleusercontent.com'), '1234-abcd.apps.googleusercontent.com');
    assert.equal(ownClientId('google'), '1234-abcd.apps.googleusercontent.com');
    assert.equal(clientFor('GOOGLE').id, '1234-abcd.apps.googleusercontent.com', 'yours wins');
    assert.equal(saveOwnClientId('google', ''), '', 'empty clears it');
    assert.equal(ownClientId('google'), '');
  } finally {
    if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had;
  }
});

test('the google card explains redirect_uri_mismatch before it happens, and offers your own app', () => {
  const card = connectionCard(serviceById('google'), null, { esc, ic: () => '' });
  assert.ok(card.includes('redirect_uri_mismatch'), 'names the exact error Google shows');
  assert.ok(card.includes('Desktop app'), 'says which kind of client to make');
  assert.ok(card.includes('connGoogleStay'), 'the durable sign-in is there');
  assert.ok(card.includes('conn-google-ownclient') && card.includes('connOwnClient'), 'and a place to paste your own client id');
  assert.ok(card.indexOf('Advanced: use an app password instead') > 0 && card.indexOf('Save Gmail login') > card.indexOf('Stay signed in with Google'), 'the app password is demoted to Advanced, behind the sign-in');
  assert.ok(!ownClientBlock(serviceById('github'), { esc }), 'other services are untouched');
  const savedApp = connectionCard(serviceById('google'), { id: 'google', kind: 'app_password', email: 'a@b.c', password: 'x' }, { esc, ic: () => '' });
  assert.ok(savedApp.includes('conn-google-ownclient'), 'an app-password login can still switch to OAuth');
});

test('the card says what is saved and what it may do, and never draws a secret', () => {
  const html = connectionCard(serviceById('github'), { id: 'github', kind: 'token', token: 'ghp_secret', ok: true, at: 1, account: 'octocat' }, { esc, ic: () => '' });
  assert.ok(html.includes('Connected as octocat'));
  assert.ok(!html.includes('ghp_secret'));
  assert.ok(html.includes('Check') && html.includes('Forget'));
  const plain = connectionCard(serviceById('google'), null, { esc, ic: () => '' });
  assert.ok(plain.indexOf('Gmail login') < plain.indexOf('sign in with the service'));
  const savedCard = connectionCard(serviceById('google'), { id: 'google', kind: 'app_password', email: 'a@b.c', password: 'x' }, { esc, ic: () => '' });
  assert.ok(savedCard.includes('Use for mail') && savedCard.includes('connUseGmailForMail'));
  const tpl = connectionCard(serviceById('custom'), null, { esc, ic: () => '' });
  assert.ok(tpl.includes('client_id') && tpl.includes('n8n style'));
  assert.ok(!tpl.includes('ghp'));   // the template carries no example secret
});
