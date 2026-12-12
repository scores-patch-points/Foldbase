// logins.mjs: the one page that says who you have logged into, and how. A platform is DATA here, not code: the registry below
// (GitHub, Google, OpenCode, and the custom template) declares what each login needs and how it is checked, so connecting
// "virtually anything" is a new entry, not a new file.
//
// The auth kinds the page understands:
//   app_password  an address and an app-specific password (Google's main way in: no project, no OAuth setup)
//   token         a key or token, sent as Authorization: Bearer (a GitHub PAT, an OpenCode server key)
//   basic         a username and password, sent as HTTP Basic (an OpenCode server password)
//   oauth2        sign in with the service, and the page exchanges the code for a token
//
// The OAuth client is personalised, never a default: a service's client id and secret come from the setup
// (`EODB_GITHUB_CLIENT_ID`, `EODB_GITHUB_CLIENT_SECRET`, ours; or the person's own console for the custom
// template — bring your own, n8n style). Nothing in this file bakes a client in.
//
// Secrets are stored on this device (the keys are shared like the Google tokens gdrive.mjs already keeps), and a secret
// is only ever sent to the service it names. The person can forget one at any time: nothing else holds it.
// Pure strings plus small fetch helpers: no DOM, no engine, no clock.
import { plainAddress } from './google-account.mjs';

export const AUTHKINDS = {
  app_password: { label: 'App password', hint: 'your address and an app-specific password — not your normal password' },
  token: { label: 'API key', hint: 'a key or token, sent as Authorization: Bearer' },
  basic: { label: 'Username & password', hint: 'sent as HTTP Basic auth' },
  oauth2: { label: 'Sign in', hint: 'sign in with the service; this page exchanges the answer for a token' },
};

/** the personalised client for a service, or nothing: `EODB_GITHUB_CLIENT_ID` / `EODB_GITHUB_CLIENT_SECRET` win. */
export function clientFor(key) {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  const up = String(key || '').toUpperCase();
  return { id: g[`EODB_${up}_CLIENT_ID`] || '', secret: g[`EODB_${up}_CLIENT_SECRET`] || '' };
}

export const SERVICES = [
  {
    id: 'github', name: 'GitHub', icon: 'git-branch', cat: 'Dev',
    note: 'Sign in with our GitHub app, or paste a fine-grained personal access token.',
    auth: ['oauth2', 'token'],
    oauth: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user repo', client: 'GITHUB' },
    test: { url: 'https://api.github.com/user', header: 'Bearer', accountField: 'login' },
  },
  {
    id: 'google', name: 'Google', icon: 'cloud', cat: 'Cloud',
    note: 'The main way in is an app password (made in your Google account under 2-Step Verification). No project, no OAuth setup. The OAuth sign-in below is ours, for testing.',
    auth: ['app_password', 'oauth2'],
    oauth: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/userinfo.email', client: 'GOOGLE' },
    test: { url: 'https://www.googleapis.com/oauth2/v2/userinfo', header: 'Bearer', accountField: 'email' },
  },
  {
    id: 'opencode', name: 'OpenCode', icon: 'terminal-window', cat: 'Dev',
    note: 'The key for the OpenCode server that drives chat and coding: its server password or a pairing token, and the address that answers. Several servers may be saved; one is chosen for chat and coding. A pocket device is paired from the OpenCode button in the header; it lands here too.',
    auth: ['token', 'basic'],
    fields: ['url'],
    chat: true,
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

// ---- storage: on this device, under `eodb-conn:<id>` (shared like the Google tokens), one object per login ----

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
 * saved login). `clientId`/`clientSecret` are ours or theirs — never a baked-in default. Throws while the address is missing.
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

/** trade the answered code for tokens. The secret goes only when it is ours (config) or theirs (their own app): never a default. */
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

// ---- the check: ask the service who the saved login is. An app password has no web call that checks it. ----

export async function testConnection(service, conn, { fetcher = (...a) => fetch(...a) } = {}) {
  const t = service && service.test;
  if (!t) return { ok: false, error: 'nothing checks this login' };
  const kind = (conn && conn.kind) || '';
  if (kind === 'app_password') return { ok: false, error: 'an app password is checked when the mail that uses it is fetched, not here' };
  let url = String(t.url || '');
  if (url.includes('{url}')) {
    const base = String((conn && conn.url) || '').replace(/\/+$/, '');
    if (!base) return { ok: false, error: 'give the address that answers first' };
    url = url.replace('{url}', base);
  }
  const headers = {};
  if (kind === 'basic') {
    if (!conn || conn.username == null) return { ok: false, error: 'nothing saved to check with' };
    headers.Authorization = 'Basic ' + btoa(`${conn.username}:${conn.password || ''}`);
  } else if (conn && (conn.access_token || conn.token || conn.password)) {
    headers.Authorization = 'Bearer ' + (conn.access_token || conn.token || conn.password);   // a pairing token kept as the password counts too
  } else {
    return { ok: false, error: 'nothing saved to check with' };
  }
  let r;
  try { r = await fetcher(url, { method: t.method || 'GET', headers }); }
  catch (e) { return { ok: false, error: 'nothing answered (' + (e && e.message || e) + ')' }; }
  if (!r.ok) return { ok: false, error: r.status === 401 || r.status === 403 ? 'the service refused that login' : 'HTTP ' + r.status };
  let body = null;
  try { body = await r.json(); } catch { /* an answer without a body still counts */ }
  const account = body && t.accountField ? body[t.accountField] : null;
  return account ? { ok: true, account } : { ok: true, note: 'the service answered' };
}

/** fold a Google address the way Gmail itself does, so `Name@Gmail.com` and `name@gmail.com` are one login. */
export const googleAddress = (email) => plainAddress(email);

// ---- the card: one service's logins in plain words, drawn with the page's own colours and helpers ----

const DOT = { ok: 'var(--ok)', saved: 'var(--warn)' };

const row = (inner) => `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">${inner}</div>`;
const input = (id, what, placeholder, type = 'text') => `<input id="${id}" class="txt" type="${type}" aria-label="${what}" placeholder="${placeholder}" autocomplete="off" spellcheck="false" style="flex:1;min-width:180px">`;

function blocks(service, h, esc) {
  const id = service.id;
  const out = [];
  const urlRow = service.fields && service.fields.includes('url') ? row(input(`conn-${id}-url`, 'address', 'https://…')) : '';
  const labelRow = service.template ? row(input(`conn-${id}-label`, 'name', 'What is this service called?')) : '';
  for (const kind of service.auth) {
    if (kind === 'token') {
      out.push(`<div style="margin-top:10px"><div class="note" style="margin-bottom:6px"><b>API key.</b> ${esc(AUTHKINDS.token.hint)}${service.id === 'github' ? ' A fine-grained personal access token does.' : ''}</div>${urlRow}${row(input(`conn-${id}-token`, 'api key', service.id === 'github' ? 'ghp_… / github_pat_…' : 'paste the key'))}</div>${row(`<button class="b p" onclick="connSave('${id}','token')">${h.ic('key')} Connect</button>`)}`);
    } else if (kind === 'basic') {
      out.push(`<div style="margin-top:10px"><div class="note" style="margin-bottom:6px"><b>Username &amp; password.</b> ${esc(AUTHKINDS.basic.hint)}</div>${urlRow}${row(input(`conn-${id}-username`, 'username', 'username') + input(`conn-${id}-password`, 'password', 'password', 'password'))}</div>${row(`<button class="b p" onclick="connSave('${id}','basic')">${h.ic('key')} Connect</button>`)}`);
    } else if (kind === 'app_password') {
      out.push(`<div style="margin-top:10px"><div class="note" style="margin-bottom:6px"><b>App password.</b> ${esc(AUTHKINDS.app_password.hint)}</div>${row(input(`conn-${id}-email`, 'address', 'you@gmail.com') + input(`conn-${id}-password`, 'app password', 'the 16 letters Google shows', 'password'))}</div>${row(`<button class="b p" onclick="connSave('${id}','app_password')">${h.ic('key')} Connect</button>`)}`);
    } else if (kind === 'oauth2') {
      const customCfg = service.template ? row(input(`conn-${id}-authorize`, 'sign-in address', 'https://…/oauth/authorize') + input(`conn-${id}-tokenUrl`, 'token address', 'https://…/oauth/token')) + row(input(`conn-${id}-client_id`, 'client id', 'the client id from your own app console') + input(`conn-${id}-scope`, 'scope', 'scope (optional)')) : '';
      const clientNow = service.template ? '' : clientFor(service.oauth && service.oauth.client).id;
      const who = !service.template && service.oauth && service.oauth.client && service.oauth.client !== 'CUSTOM'
        ? (clientNow ? `<div class="note" style="margin-top:4px">Signs in with our ${esc(service.name)} app.</div>` : `<div class="note" style="margin-top:4px">No app is set up yet: add ours in config.js (${esc(`EODB_${service.oauth.client}_CLIENT_ID`)})${service.id === 'github' ? ', or connect with a personal access token above' : ''}.</div>`)
        : customCfg;
      out.push(service.template
        ? `<div style="margin-top:10px"><div class="note" style="margin-bottom:6px"><b>Sign in with your own OAuth app (n8n style).</b> The secret is asked for after the sign-in, never kept in code.</div>${labelRow}${urlRow}${customCfg}</div>${row(`<button class="b" onclick="connOAuth('${id}')">${h.ic('fingerprint')} Sign in</button>`)}`
        : `<div style="margin-top:10px"><div class="note" style="margin-bottom:6px"><b>Or sign in${service.id === 'google' ? ' (ours, for testing)' : ''}.</b> ${esc(AUTHKINDS.oauth2.hint)}</div>${who}</div>${clientNow ? row(`<button class="b" onclick="connOAuth('${id}')">${h.ic('fingerprint')} Sign in with ${esc(service.name)}</button>`) : ''}`);
    }
  }
  return out.join('');
}

/** one service's card: what it asks for, and what is saved. `conn` is the saved login or null. Rendered like a Settings card. */
export function connectionCard(service, conn, h = {}) {
  const esc = h.esc || ((s) => String(s == null ? '' : s));
  const ic = h.ic || (() => '');
  const id = service.id;
  const saved = !!conn;
  const chip = saved ? (conn.account ? `<span class="chip c-ok">Connected as ${esc(conn.account)}</span>` : '<span class="chip c-b">Saved, not checked</span>') : '';
  let body;
  if (!saved) {
    body = `<div class="note">${esc(service.note)}</div>` + blocks(service, { ic }, esc);
  } else {
    const what = conn.kind === 'oauth2' ? 'signed in' : conn.kind === 'app_password' ? `an app password for ${conn.email || 'its address'}` : conn.kind === 'basic' ? `a username and password${conn.url ? ' for ' + conn.url : ''}` : 'an API key';
    const extra = conn.access_token && conn.until && conn.until > Date.now() ? ' (the token runs out and is fetched again)' : '';
    const chatPick = service.chat
      ? (h.active && String(h.active) === id
        ? '<span class="chip c-ok">Used for chat &amp; coding</span>'
        : row(`<button class="b" onclick="connUseChat('${id}')">${ic('plug')} Use for chat &amp; coding</button>`))
      : '';
    body = `<div class="note">This device holds ${esc(what)}${esc(extra)}. It goes only to ${esc(service.name)}, for nothing else. Forgetting it here changes nothing there.</div>`
      + (chatPick ? `<div style="margin-top:8px">${chatPick}</div>` : '')
      + row(`<button class="b" onclick="connTest('${id}')">${ic('broadcast')} Check</button><button class="b g" onclick="connForget('${id}')">${ic('trash')} Forget</button>`);
  }
  return `<div class="gt" style="display:flex;gap:8px;align-items:center">${esc(service.name.toUpperCase())}<span class="tag">${esc(service.cat)}</span></div>`
    + `<div class="card" style="padding:12px 14px"><div class="fh" style="margin-bottom:2px"><b>${ic(service.icon)} ${esc(service.name)}</b>${chip}</div>${body}</div>`;
}
