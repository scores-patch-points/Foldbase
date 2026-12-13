// logins.mjs: logins as data, checked honestly. What matters here is what could mislead:
// the client is never a default (personalised or theirs, or the sign-in refuses to start), a secret is never
// drawn, and each login kind either checks itself honestly or says it cannot.
import test from 'node:test';
import assert from 'node:assert';
import { SERVICES, PRESETS, presetById, serviceById, customService, opencodeService, specFor, customId, opencodeId, activeChat, setActiveChat, clientFor, readConnection, writeConnection, forgetConnection, listConnections, authorizeUrl, exchangeCode, testConnection, boardEntries, connectionsBoard, connectionCard, pkceCheck } from '../logins.mjs';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const fakeStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
};

const fakeOk = (body = { login: 'octocat' }) => async (url, opts) => ({ ok: true, status: 200, url, opts, json: async () => body });
const fakeFail = (status = 401) => async () => ({ ok: false, status, json: async () => ({ message: 'Bad credentials' }) });
const fakeJson = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test('the client is ours, baked in, and overridable — never a placeholder', () => {
  assert.ok(SERVICES.length >= 3);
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

test('the services are exactly the ones that remain: the tombstone test holds the removal', () => {
  assert.deepEqual(SERVICES.filter((s) => !s.page).map((s) => s.id).sort(), ['custom', 'github', 'opencode']);
  assert.equal(SERVICES.filter((s) => s.page).length, 1, 'one page-only entry besides them');
  assert.ok(SERVICES.every((s) => (s.auth || []).every((a) => ['oauth2', 'token', 'basic'].includes(a))), 'only the three surviving login kinds');
});

test('a page-only login opens the page and saves nothing: no kinds, no buttons, no check', () => {
  const svc = SERVICES.find((s) => s.page);
  assert.ok(svc && svc.auth.length === 0, 'nothing to save or check with');
  assert.ok(svc.page.startsWith('https://'));
  const card = connectionCard(svc, null, { esc, ic: () => '' });
  assert.ok(card.includes(`openPageInBrowser('${svc.page}')`), 'the page decides: in-app Browser where it is real, a tab where a frame cannot show it');
  assert.ok(!card.includes('target="_blank"'), 'the markup itself hands nothing to the outside browser');
  assert.ok(!card.includes('connSave') && !card.includes('connOAuth') && !card.includes('connTest'), 'no save, sign-in or check buttons');
  const entries = boardEntries(SERVICES, []);
  assert.equal(entries.find((e) => e.id === svc.id).detail, 'Opens the page; nothing is saved');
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
  const noAddress = await testConnection(serviceById('custom'), { id: 'custom', kind: 'token', token: 'x' });
  assert.equal(noAddress.ok, false); assert.match(noAddress.error, /address.*first/, 'an address-first login says so before anything is sent');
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
  assert.equal(boardEntries(SERVICES, []).find((e) => e.id === 'github').state, 'off', 'nothing saved is off, not broken');
  assert.equal(entries.find((e) => e.id === 'opencode').state, 'bad');
  assert.equal(entries.find((e) => e.id === 'custom:work').name, 'Work');
  const html = connectionsBoard(SERVICES, saved, { esc, ic: () => '' });
  assert.ok(html.includes('CONNECTED TO') && html.includes('octocat') && html.includes('the service refused that login'));
  const bare = connectionsBoard(SERVICES, [], { esc, ic: () => '' });
  assert.ok(bare.includes('Not connected'), 'nothing saved is not connected, not broken');
  const good = connectionCard(serviceById('opencode'), saved[1], { esc, ic: () => '', active: 'opencode' });
  assert.ok(good.includes('Not working') && good.includes('the service refused that login') && good.includes('Check again') && good.includes('Used for chat &amp; coding'));
  const plain = connectionCard(serviceById('github'), saved[0], { esc, ic: () => '' });
  assert.ok(plain.includes('Checked and working as octocat') && !plain.includes('Not working'));
  const fresh = connectionCard(serviceById('opencode'), null, { esc, ic: () => '' });
  assert.ok(fresh.includes('API key') && fresh.includes('Username &amp; password'), 'both login kinds are offered before anything is saved');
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

test('config.js overrides the baked-in app id and secret', () => {
  assert.equal(clientFor('GITHUB').secret, '');
  globalThis.EODB_GITHUB_CLIENT_SECRET = 'shh';
  assert.equal(clientFor('GITHUB').secret, 'shh');
  delete globalThis.EODB_GITHUB_CLIENT_SECRET;
  assert.equal(clientFor('GITHUB').secret, '');
  assert.equal(clientFor('GITHUB').id, 'Iv23livftc7ZekSCjCvL');
});

test('the card says what is saved and what it may do, and never draws a secret', () => {
  const html = connectionCard(serviceById('github'), { id: 'github', kind: 'token', token: 'ghp_secret', ok: true, at: 1, account: 'octocat' }, { esc, ic: () => '' });
  assert.ok(html.includes('Connected as octocat'));
  assert.ok(!html.includes('ghp_secret'));
  assert.ok(html.includes('Check') && html.includes('Forget'));
  const tpl = connectionCard(serviceById('custom'), null, { esc, ic: () => '' });
  assert.ok(tpl.includes('client_id') && tpl.includes('n8n style'));
  assert.ok(!tpl.includes('ghp'));   // the template carries no example secret
});
