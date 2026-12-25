// logins.mjs: the one page that says who you have logged into, and how. A platform is DATA here, not code: the registry below
// (GitHub, OpenCode, and the custom template) declares what each login needs and how it is checked, so connecting
// "virtually anything" is a new entry, not a new file.
//
// The auth kinds the page understands:
//   token         a key or token, sent as Authorization: Bearer (a GitHub PAT, an OpenCode server key)
//   basic         a username and password, sent as HTTP Basic (an OpenCode server password)
//   oauth2        sign in with the service, and the page exchanges the code for a token
//
// Foldbase registers no app of its own with any service (owner, 2026-12-23): a shared app would let the service list who uses
// Foldbase, and switch it off for everyone. Signing in with OAuth uses the person's OWN app, set up under Advanced (the custom
// template). Nothing in this file holds a client id.
//
// Secrets are stored on this device, sealed with the Foldbase they were added in (accounts.js), and a secret is only ever sent to the service it names. The person can
// forget one at any time: nothing else holds it.
// Pure strings plus small fetch helpers: no DOM, no engine, no clock.

export const AUTHKINDS = {
  token: { label: 'API key', hint: 'a key or token, sent as Authorization: Bearer' },
  basic: { label: 'Username & password', hint: 'sent as HTTP Basic auth' },
  oauth2: { label: 'Sign in', hint: 'sign in with the service; this page exchanges the answer for a token' },
};

export const SERVICES = [
  {
    id: 'github', name: 'GitHub', icon: 'git-branch', cat: 'Dev',
    note: 'Paste a fine-grained personal access token, made in your own GitHub settings.',
    auth: ['token'],
    test: { url: 'https://api.github.com/user', header: 'Bearer', accountField: 'login' },
  },
  {
    id: 'google-web', name: 'Google', icon: 'globe', cat: 'Web',
    note: 'The normal Google sign-in page, opened in the app\'s own Browser in the desktop app (where it is a real browser and stays signed in); in a browser window the page cannot be shown inside the app, so it opens in a tab. Nothing is saved here and nothing is checked: it is only a door to the page.',
    auth: [], page: 'https://accounts.google.com/',
  },
  {
    id: 'opencode', name: 'OpenCode', icon: 'terminal-window', cat: 'Dev',
    note: 'The key for the OpenCode server that drives chat and coding: its server password or a pairing token. Several servers may be saved; one is chosen for chat and coding. A pocket device is paired from the OpenCode button in the header; it lands here too.',
    auth: ['token', 'basic'],
    fields: ['url'],
    chat: true,
    defaultUrl: 'http://127.0.0.1:4096',
    test: { url: '{url}/api/info', header: 'Bearer', accountField: 'name' },
  },
  {
    id: 'custom', name: 'Another service', icon: 'plug', cat: 'Any',
    note: 'Bring your own, n8n style: your own OAuth2 app, or any API by address and auth. Name it, and the login it asks for.',
    auth: ['oauth2', 'token', 'basic'],
    fields: ['label', 'url', 'authorize', 'tokenUrl', 'client_id', 'scope'],
    template: true,
    oauth: { authorize: '', token: '', scope: '', client: 'CUSTOM' },
    test: { url: '{url}', header: 'Bearer' },
  },
];

export const serviceById = (id) => SERVICES.find((s) => s.id === id) || null;

/**
 * documented presets: the addresses nobody should have to type, taken from each service's own docs.
 * Picking one fills the custom form — the endpoints are prewritten, only the secrets are yours.
 * `test` is always a safe read: nothing here sends, posts or changes anything to check a login.
 */
export const PRESETS = [
  { id: 'github-app', name: 'GitHub (your own app)', kind: 'oauth2', authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user repo', test: { url: 'https://api.github.com/user', accountField: 'login' }, docs: 'https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps' },
  { id: 'microsoft', name: 'Microsoft', kind: 'oauth2', authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'User.Read offline_access', test: { url: 'https://graph.microsoft.com/v1.0/me', accountField: 'userPrincipalName' }, docs: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow' },
  { id: 'dropbox', name: 'Dropbox', kind: 'oauth2', authorize: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropboxapi.com/oauth2/token', scope: '', test: { url: 'https://api.dropboxapi.com/2/users/get_current_account', method: 'POST', accountField: 'email' }, docs: 'https://developers.dropbox.com/oauth-guide' },
  { id: 'slack', name: 'Slack', kind: 'token', url: 'https://slack.com/api/auth.test', test: { url: 'https://slack.com/api/auth.test', accountField: 'user' }, docs: 'https://docs.slack.dev/authentication/tokens' },
  { id: 'notion', name: 'Notion', kind: 'token', url: 'https://api.notion.com/v1/search', test: { url: 'https://api.notion.com/v1/search', method: 'POST', headers: { 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' }, body: '{}', accountField: '' }, docs: 'https://developers.notion.com/reference/authentication' },
];

export const presetById = (id) => PRESETS.find((p) => p.id === id) || null;

/** the service a saved custom login rides on: its addresses and scope come from what was typed, not a default. */
export function customService(conn = {}) {
  const base = serviceById('custom');
  return {
    ...base, id: String(conn.id || 'custom'), name: conn.label || 'Another service',
    oauth: { authorize: conn.authorize || '', token: conn.tokenUrl || '', scope: conn.scope || '' },
    test: { url: (conn.url || '').trim() || '{url}', header: 'Bearer' },
  };
}

/** the working spec for a login: a known service's fixed addresses, or the saved ones for a custom template. */
export function specFor(service, conn = {}) {
  if (!service) return null;
  if (!service.template) return service;
  const id = String(service.id || 'custom');
  if (id === 'custom') return { ...service, oauth: { authorize: conn.authorize || '', token: conn.tokenUrl || '', scope: conn.scope || '' } };
  return customService(conn);
}

// ---- storage: on this device, under `eodb-conn:<id>`, one object per login ----

export const keyOf = (id) => `eodb-conn:${id}`;

export function readConnection(store, id) {
  try {
    const t = store.getItem(keyOf(id));
    if (!t) return null;
    const c = JSON.parse(t);
    return c && c.id ? c : null;
  } catch { return null; }
}

export function writeConnection(store, id, value) {
  store.setItem(keyOf(id), JSON.stringify({ ...value, id }));
  return { ...value, id };
}

export function forgetConnection(store, id) {
  try { store.removeItem(keyOf(id)); } catch { /* nothing kept */ }
}

export function listConnections(store) {
  const out = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith('eodb-conn:')) {
        const id = k.slice('eodb-conn:'.length);
        if (id === 'callback' || id === 'oauth' || id === 'active') continue;   // the OAuth note, its pending sign-in, and the chat choice: not logins
        const c = readConnection(store, id);
        if (c) out.push(c);
      }
    }
  } catch { /* no store */ }
  return out;
}

const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'service';

/** the id a custom login is stored under: `custom:<name>`. Throws until it has a name. */
export function customId(label) {
  const slug = slugify(label);
  if (!label || !String(label).trim()) throw new Error('name the service first');
  return `custom:${slug}`;
}

/** the id an extra OpenCode server is stored under: `opencode:<name>`. Throws until it has a name. */
export function opencodeId(label) {
  const slug = slugify(label);
  if (!label || !String(label).trim()) throw new Error('name the server first');
  return `opencode:${slug}`;
}

/** the service an extra saved OpenCode server rides on: the same login kinds and the same check. */
export function opencodeService(conn = {}) {
  const base = serviceById('opencode');
  return { ...base, id: String(conn.id || 'opencode'), name: conn.label || 'OpenCode', fields: ['url'] };
}

/** which login chat and coding use: the id of the OpenCode login, or null when none was chosen. */
export function activeChat(store) {
  try {
    const t = store.getItem(keyOf('active'));
    if (!t) return null;
    const c = JSON.parse(t);
    return c && c.chat ? String(c.chat) : null;
  } catch { return null; }
}

/** choose the login chat and coding use. Only an OpenCode login may be chosen. */
export function setActiveChat(store, id) {
  const sid = String(id || '');
  if (!sid.startsWith('opencode')) throw new Error('chat and coding use an OpenCode login');
  store.setItem(keyOf('active'), JSON.stringify({ id: 'active', chat: sid }));
  return sid;
}

// ---- OAuth2: one small code flow every service uses. PKCE (S256) always; the client secret goes along when it is ours. ----

const te = new TextEncoder();
const b64u = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const cryptoOf = () => (typeof globalThis !== 'undefined' && globalThis.crypto) || null;

async function pkce() {
  const c = cryptoOf();
  if (!c || !c.getRandomValues || !c.subtle) throw new Error('this browser will not make a sign-in check');
  const pool = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const raw = c.getRandomValues(new Uint8Array(48));
  const verifier = [...raw].map((x) => pool[x % pool.length]).join('');
  const challenge = b64u(new Uint8Array(await c.subtle.digest('SHA-256', te.encode(verifier))));
  return { verifier, challenge };
}

/** a random state bound to the id being signed in, so the answer that comes back is the one this device asked for. */
export function newState() {
  const c = cryptoOf();
  if (!c || !c.getRandomValues) throw new Error('this browser will not make a sign-in check');
  return [...c.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export const pkceCheck = pkce;

/**
 * the address to send the person to. `spec` names the service's authorize/token addresses (custom ones come from the
 * saved login). `clientId`/`clientSecret` are the person's own app's: Foldbase has none. Throws while the address is missing.
 */
export function authorizeUrl(spec, { challenge = '', state = '', redirect = '', clientId = '', scope } = {}) {
  const base = (spec && spec.authorize) || '';
  if (!base) throw new Error('this login has no sign-in address yet');
  if (!clientId) throw new Error('this login has no app of its own yet: give its client id (or connect with a key instead)');
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirect || '' });
  q.set('scope', scope != null ? scope : (spec.scope || ''));
  if (state) q.set('state', state);
  if (challenge) { q.set('code_challenge', challenge); q.set('code_challenge_method', 'S256'); }
  return `${base}?${q}`;
}

/** trade the answered code for tokens. The secret goes only when their own app has one. */
export async function exchangeCode(spec, { code, verifier = '', redirect = '', clientId = '', clientSecret = '', scope } = {}, fetcher = (...a) => fetch(...a)) {
  const u = (spec && spec.token) || '';
  if (!u) throw new Error('this login has no token address yet');
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId || '' });
  if (redirect) form.set('redirect_uri', redirect);
  if (verifier) form.set('code_verifier', verifier);
  if (clientSecret) form.set('client_secret', clientSecret);
  if (scope != null) form.set('scope', scope);
  const r = await fetcher(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString() });
  let data = null;
  try { data = await r.json(); } catch { /* a few services answer form-encoded */ }
  if (!r.ok || (data && data.error)) throw new Error('the sign-in did not complete (' + ((data && (data.error_description || data.error)) || ('HTTP ' + r.status)) + ')');
  if (!data || !data.access_token) throw new Error('the sign-in answered but gave no token');
  return data;
}

/** where the page the service sends the person back to (oauth-callback.html) leaves the answer: a code that is good once and only with what is sealed under `oauth` */
export const ANSWER = 'eodb-signin-answer';
/** finish a sign-in that was sent away: trade the answer for tokens and save the login. Returns what to say, or null when there is no answer for this Foldbase (it may be another's, so it is left) */
export async function finishSignIn(store, { fetcher = (...a) => fetch(...a) } = {}) {
  const pend = readConnection(store, 'oauth'); let answer = null; try { answer = JSON.parse(store.getItem(ANSWER)); } catch { /* not readable */ }
  if (!pend || !answer) return null;
  store.removeItem(ANSWER); forgetConnection(store, 'oauth');
  if (answer.error) return 'The sign-in did not happen: ' + answer.error;
  if (!answer.code || answer.state !== pend.state) return 'That answer was not the one this device asked for. Start again.';
  try {
    const data = await exchangeCode(pend.spec, { code: answer.code, verifier: pend.verifier || '', redirect: pend.redirect || '', clientId: pend.clientId || '', clientSecret: pend.clientSecret || '', scope: pend.scope }, fetcher);
    const conn = { id: pend.forId, kind: 'oauth2', label: pend.label || '', url: pend.url || '', authorize: pend.authorize || '', tokenUrl: pend.tokenUrl || '', scope: pend.scope || '', client_id: pend.clientId || '', clientSecret: pend.clientSecret || '',
      access_token: data.access_token, refresh_token: data.refresh_token || '', until: data.expires_in ? Date.now() + (Number(data.expires_in) - 60) * 1000 : null, account: '' };
    writeConnection(store, conn.id, conn);
    const r = await testConnection(customService(conn), conn, { fetcher });
    writeConnection(store, conn.id, { ...conn, ok: r.ok, at: Date.now(), account: r.account || '', error: r.ok ? '' : r.error || 'the check failed' });
    return 'Connected' + (r.account ? ' as ' + r.account : '') + '.';
  } catch (e) { return 'The sign-in did not complete: ' + ((e && e.message) || e); }
}

// ---- the check: ask the service who the saved login is. ----

/** the Authorization header a saved login sends, or null when it holds nothing to send with. One place, used by the check and by a device that makes a call for another (login-grant.mjs). */
export function authHeaders(conn) {
  const kind = (conn && conn.kind) || '';
  if (kind === 'basic') return conn && conn.username != null ? { Authorization: 'Basic ' + btoa(`${conn.username}:${conn.password || ''}`) } : null;
  if (conn && (conn.access_token || conn.token || conn.password)) return { Authorization: 'Bearer ' + (conn.access_token || conn.token || conn.password) };   // a pairing token kept as the password counts too
  return null;
}

export async function testConnection(service, conn, { fetcher = (...a) => fetch(...a) } = {}) {
  const t = service && service.test;
  if (!t) return { ok: false, error: 'nothing checks this login' };
  let url = String(t.url || '');
  if (url.includes('{url}')) {
    const base = String((conn && conn.url) || '').replace(/\/+$/, '');
    if (!base) return { ok: false, error: 'give the address that answers first' };
    url = url.replace('{url}', base);
  }
  const headers = authHeaders(conn);
  if (!headers) return { ok: false, error: 'nothing saved to check with' };
  const out = { method: t.method || 'GET', headers: { ...(t.headers || {}), ...headers } };
  if (t.body != null) { out.body = t.body; if (!out.headers['Content-Type']) out.headers['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetcher(url, out); }
  catch (e) { return { ok: false, error: 'nothing answered (' + (e && e.message || e) + ')' }; }
  if (!r.ok) return { ok: false, error: r.status === 401 || r.status === 403 ? 'the service refused that login' : 'HTTP ' + r.status };
  let body = null;
  try { body = await r.json(); } catch { /* an answer without a body still counts */ }
  const account = body && t.accountField ? body[t.accountField] : null;
  return account ? { ok: true, account } : { ok: true, note: 'the service answered' };
}

// ---- the cards: what each service asks for, what is saved, and whether what is saved works ----
// A saved login carries its last check: `ok` (true/false), `at` (when),
// `error` (why not), `account` (who the service says it is). The chip answers the only question that
// matters — is this connected — instead of describing what is stored.

const row = (inner) => `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">${inner}</div>`;
const input = (id, what, placeholder, type = 'text', value = '') => `<input id="${id}" class="txt u-grow u-minw180" type="${type}" aria-label="${what}" placeholder="${placeholder}"${value ? ` value="${String(value).replace(/"/g, '&quot;')}"` : ''} autocomplete="off" spellcheck="false">`;

/** the status chip for a saved login: green while it works, amber while it does not, grey while unasked. */
function statusChip(conn, h) {
  const esc = h.esc, ic = h.ic;
  if (!conn) return '';
  if (conn.ok === true) return `<span class="chip c-ok">${ic('check')||''} Connected${conn.account ? ` as ${esc(conn.account)}` : ''}</span>`;
  if (conn.ok === false) return `<span class="chip c-w">Not working</span>`;
  return `<span class="chip c-n">Not checked</span>`;
}

/** one entry of the board: name, whether it works, and the one line that says it. */
export function boardEntries(services, conns) {
  const byId = new Map((conns || []).map((c) => [String(c.id), c]));
  const out = [];
  for (const s of services) {
    if (s.template) continue;
    const c = byId.get(s.id);
    out.push({ id: s.id, name: s.name, icon: s.icon, state: !c ? 'off' : c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'idle', detail: !c ? (s.page ? 'Opens the page; nothing is saved' : 'Not connected') : c.account || (c.ok === false ? c.error || 'Not working' : 'Not checked') });
  }
  for (const c of conns || []) {
    if (!String(c.id).includes(':')) continue;
    const base = String(c.id).startsWith('opencode:') ? opencodeService(c) : customService(c);
    out.push({ id: c.id, name: base.name, icon: base.icon, state: c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'idle', detail: c.account || (c.ok === false ? c.error || 'Not working' : 'Not checked') });
  }
  return out;
}

/** the map of what this device is connected to: every service, one dot each. Drawn above the cards. */
export function connectionsBoard(services, conns, h = {}) {
  const esc = h.esc || ((s) => String(s == null ? '' : s));
  const ic = h.ic || (() => '');
  const dot = { ok: 'var(--ok)', bad: 'var(--warn)', idle: 'var(--line2)', off: 'var(--line2)' };
  const nodes = boardEntries(services, conns).map((e) =>
    `<div class="connnode"><span class="conndot" style="background:${dot[e.state] || dot.off}"></span><div class="u-minw0 u-grow"><b>${ic(e.icon)} ${esc(e.name)}</b><small>${esc(e.detail)}</small></div></div>`).join('');
  return `<div class="gt">CONNECTED TO</div><div class="card" style="padding:12px 14px"><div class="connboard">${nodes}</div></div>`;
}

function blocks(service, h, esc) {
  const id = service.id;
  const out = [];
  // the address is prewritten wherever it is known: an OpenCode server answers here unless told otherwise
  const urlRow = service.fields && service.fields.includes('url')
    ? row(input(`conn-${id}-url`, 'address', 'https://…', 'text', service.defaultUrl || '') + (service.chat ? `<button class="b" onclick="connDetect('${id}')">${h.ic('broadcast')} Find it</button>` : ''))
    : '';
  const labelRow = service.template ? row(input(`conn-${id}-label`, 'name', 'What is this service called?')) : '';
  const presetRow = service.template
    ? row(`<select id="conn-${id}-preset" class="txt u-grow u-minw180" aria-label="Documented preset" onchange="connPreset('${id}',this.value)"><option value="">Start from a documented preset…</option>${PRESETS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`) + `<div id="conn-${id}-presetdocs"></div>`
    : '';
  for (const kind of service.auth) {
    if (kind === 'token') {
      out.push(`<div class="u-mt10"><div class="note u-mb6"><b>API key.</b> ${esc(AUTHKINDS.token.hint)}${service.id === 'github' ? ' A fine-grained personal access token does.' : ''}</div>${urlRow}${row(input(`conn-${id}-token`, 'api key', service.id === 'github' ? 'ghp_… / github_pat_…' : 'paste the key'))}</div>${row(`<button class="b p" onclick="connSave('${id}','token')">${h.ic('key')} Connect</button>`)}`);
    } else if (kind === 'basic') {
      out.push(`<div class="u-mt10"><div class="note u-mb6"><b>Username &amp; password.</b> ${esc(AUTHKINDS.basic.hint)}</div>${urlRow}${row(input(`conn-${id}-username`, 'username', 'username') + input(`conn-${id}-password`, 'password', 'password', 'password'))}</div>${row(`<button class="b p" onclick="connSave('${id}','basic')">${h.ic('key')} Connect</button>`)}`);
    } else if (kind === 'oauth2') {
      const customCfg = service.template ? presetRow + labelRow + urlRow + row(input(`conn-${id}-authorize`, 'sign-in address', 'https://…/oauth/authorize') + input(`conn-${id}-tokenUrl`, 'token address', 'https://…/oauth/token')) + row(input(`conn-${id}-client_id`, 'client id', 'the client id from your own app console') + input(`conn-${id}-scope`, 'scope', 'scope (optional)')) : '';
      out.push(`<div class="u-mt10"><div class="note u-mb6"><b>Sign in with your own OAuth app (n8n style).</b> Pick a documented preset and only the secrets are yours; the secret itself is asked for after the sign-in, never kept in code.</div>${customCfg}</div>${row(`<button class="b" onclick="connOAuth('${id}')">${h.ic('fingerprint')} Sign in</button>`)}`);
    }
  }
  return out.join('');
}

/** one service's card: what it asks for, and whether what is saved works. `conn` is the saved login or null. */
export function connectionCard(service, conn, h = {}) {
  const esc = h.esc || ((s) => String(s == null ? '' : s));
  const ic = h.ic || (() => '');
  const id = service.id;
  const saved = !!conn;
  const hh = { esc, ic: h.ic || (() => ''), active: h.active };
  let body;
  if (!saved) {
    body = `<div class="note">${esc(service.note)}</div>` + blocks(service, { ic: hh.ic }, esc)
      + (service.page ? row(`<button class="b p" onclick="openPageInBrowser('${esc(service.page)}')">${hh.ic('globe')} Open ${esc(service.name)}</button>`) : '');
  } else {
    const what = conn.kind === 'oauth2' ? 'signed in' : conn.kind === 'basic' ? `a username and password${conn.url ? ' for ' + conn.url : ''}` : 'an API key';
    const extra = conn.access_token && conn.until && conn.until > Date.now() ? ' (the token runs out and is fetched again)' : '';
    const failed = conn.ok === false ? `<div class="note" style="margin-top:6px;color:var(--warn)">${esc(conn.error || 'The last check failed.')}</div>` : '';
    const checkedLine = conn.ok === true ? `<div class="note u-mt6">Checked and working${conn.account ? ` as ${esc(conn.account)}` : ''}.</div>` : '';
    const chatPick = service.chat
      ? (h.active && String(h.active) === id
        ? '<span class="chip c-ok">Used for chat &amp; coding</span>'
        : row(`<button class="b" onclick="connUseChat('${id}')">${hh.ic('plug')} Use for chat &amp; coding</button>`))
      : '';
    body = `<div class="note">This device holds ${esc(what)}${esc(extra)}. It goes only to ${esc(service.name)}, for nothing else. Forgetting it here changes nothing there.</div>`
      + failed + checkedLine
      + (chatPick ? `<div class="u-mt8">${chatPick}</div>` : '')
      + row(`<button class="b" onclick="connTest('${id}')">${hh.ic('broadcast')} Check again</button><button class="b g" onclick="connForget('${id}')">${hh.ic('trash')} Forget</button>`);
  }
  return `<div class="gt" style="display:flex;gap:8px;align-items:center">${esc(service.name.toUpperCase())}<span class="tag">${esc(service.cat)}</span></div>`
    + `<div class="card" style="padding:12px 14px"><div class="fh u-mb2"><b>${hh.ic(service.icon)} ${esc(service.name)}</b>${statusChip(conn, hh)}</div>${body}</div>`;
}
