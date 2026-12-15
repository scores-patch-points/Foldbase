// outlook.mjs: Microsoft 365 and Outlook.com as a mailbox route, through Microsoft Graph (see mailstore.mjs for what an object becomes and how it is read back).
// Each shard is a message created in one folder ("Foldbase (locked)", under Archive when the mailbox has one). Graph's create-message call makes a DRAFT in that folder:
// nothing is sent, nobody receives it, it is never in the inbox. Drafts are not delivered, which is exactly what is wanted here.
//
// A route is written   outlook:<tenant>/<client id>   or just   outlook:<client id>   (tenant "common": any work or personal account). Both are public values (the id names
// the app to Microsoft, it is no secret). The person signs in on each device with the SAME Microsoft account, in a popup, with the authorization-code flow and PKCE
// (a public client: there is no secret to keep). The access token lasts about an hour and is held in this tab with its refresh token; neither is written to the space.
//
// WHAT THIS CANNOT DO, AND WHAT IS NOT MEASURED
//   - Mail.ReadWrite lets the app read and change the whole mailbox; Foldbase touches only its own folder. A mailbox kept just for this is the careful choice.
//   - A work tenant may need an administrator to approve the app (Mail.ReadWrite is user-consentable in some tenants and not in others), and its retention or legal-hold
//     policy keeps a copy of everything, deleted or not. A department's records officer should know these messages exist.
//   - Typed gaps, not measured against Microsoft itself: the largest attachment Graph accepts in one create call (SHARD is set under 3 MB, the documented inline limit),
//     whether `archive` exists in every mailbox (the folder falls back to the top level), Graph's throttling limits, and what a delete leaves in Recoverable Items.
//   Tested against a stand-in for Graph's calls (test/mailstore.test.mjs), not against Microsoft.
import { mailCarrier, shardFromText, textPart, subjectOf, b64, unb64, b64url, withRetry, hex } from './mailstore.mjs';

const API = 'https://graph.microsoft.com/v1.0';
const LOGIN = 'https://login.microsoftonline.com';
export const SCOPE = 'Mail.ReadWrite offline_access';
export const SCOPE_ALL = 'Mail.ReadWrite Files.ReadWrite.AppFolder offline_access';   // signing in to look for, or keep, a space: the mail folder, and this app's own folder in OneDrive
export const FOLDER = 'Foldbase (locked)';
export const SHARD = 1536 * 1024;   // Graph takes a file attachment up to about 3 MB in one create call; base64 makes 1.5 MiB about 2.1 MB
const WAIT_MS = 30000;
export const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;   // regex-ok: Microsoft's application id format
const TENANT = /^(common|organizations|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i;   // regex-ok: Microsoft's tenant id or domain format

/** "<tenant>/<id>" or "<id>" -> { tenant, clientId }, or null if either is not what Microsoft's formats allow (the route is data: nothing else may name a tenant) */
export function parseRoute(rest) {
  const parts = String(rest).split('/'); if (parts.length > 2) return null;
  const [a, b] = parts.length === 2 ? parts : ['common', parts[0]];
  return TENANT.test(a) && APP_ID.test(b || '') ? { tenant: a, clientId: b } : null;
}

// ---- sign-in: authorization code with PKCE, in a popup ----
const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
const keyOf = (clientId) => `eodb-outlook-${clientId}`;
const readTokens = (clientId) => { try { return JSON.parse(store().getItem(keyOf(clientId))) || null; } catch (e) { return null; } };
export function savedToken(clientId) { const t = readTokens(clientId); return t && t.until > Date.now() ? t.token : null; }
/** can this tab use the route without the person signing in again (a live token, or a refresh token to renew it)? */
export function canResume(clientId) { const t = readTokens(clientId); return !!t && (t.until > Date.now() || !!t.refresh); }
export function forgetToken(clientId) { try { store().removeItem(keyOf(clientId)); } catch (e) { /* nothing kept */ } }
const keep = (clientId, r, scope) => { const prior = readTokens(clientId) || {}; store().setItem(keyOf(clientId), JSON.stringify({ token: r.access_token, until: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000, refresh: r.refresh_token || prior.refresh || '', scope: scope || prior.scope || SCOPE })); return r.access_token; };

/** a PKCE pair: a random verifier, and its challenge (base64url of its SHA-256) */
export async function pkce() {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(48))), challenge = b64url(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))));
  return { verifier, challenge };
}
export const redirectUri = (origin = globalThis.location?.origin) => `${origin}/ms-callback.html`;
export function authorizeUrl({ tenant, clientId, challenge, state, redirect, scope = SCOPE }) {
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirect, response_mode: 'query', scope, code_challenge: challenge, code_challenge_method: 'S256', state });
  return `${LOGIN}/${tenant}/oauth2/v2.0/authorize?${q}`;
}
async function tokenCall({ tenant, clientId }, form, fetcher, scope = SCOPE) {
  const r = await fetcher(`${LOGIN}/${tenant}/oauth2/v2.0/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, scope, ...form }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw Object.assign(new Error(j.error_description || j.error || `Microsoft would not sign in (${r.status})`), { code: j.error });
  return j;
}
export const exchangeCode = ({ tenant, clientId, code, verifier, redirect, scope }, fetcher = (...a) => fetch(...a)) => tokenCall({ tenant, clientId }, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect }, fetcher, scope);
export const refreshToken = ({ tenant, clientId, refresh, scope }, fetcher = (...a) => fetch(...a)) => tokenCall({ tenant, clientId }, { grant_type: 'refresh_token', refresh_token: refresh }, fetcher, scope);

/** the person taps; a popup opens at Microsoft; the callback page (ms-callback.html) hands the code back. Call it from the tap itself so the popup is not blocked. */
export async function signIn(tenantAndId, { fetcher, open = (u) => globalThis.open(u, 'eodb-outlook', 'width=520,height=700'), listen = (fn) => { globalThis.addEventListener('message', fn); return () => globalThis.removeEventListener('message', fn); }, redirect = redirectUri(), scope = SCOPE } = {}) {
  const route = typeof tenantAndId === 'string' ? parseRoute(tenantAndId) : tenantAndId; if (!route) throw new Error('That is not a Microsoft application id.');
  const { verifier, challenge } = await pkce(), state = hex(crypto.getRandomValues(new Uint8Array(16)));
  const win = open(authorizeUrl({ ...route, challenge, state, redirect, scope })); if (!win) throw new Error('The browser blocked the Microsoft window: allow pop-ups and try again');
  const q = await new Promise((res, rej) => {
    const stop = listen((e) => { if (e.origin !== new URL(redirect).origin || !e.data || !e.data.fbMsAuth) return; stop(); res(new URLSearchParams(e.data.search)); });
    const t = setInterval(() => { if (win.closed) { clearInterval(t); stop(); rej(new Error('The Microsoft window was closed')); } }, 500);
  });
  if (q.get('state') !== state) throw new Error('The Microsoft sign-in did not match this page: try again');
  if (q.get('error')) throw new Error(q.get('error_description') || q.get('error'));
  return keep(route.clientId, await exchangeCode({ ...route, code: q.get('code'), verifier, redirect, scope }, fetcher), scope);
}
/** a token for the carrier: the saved one, or a new one from the refresh token (kept for this tab), or null: the person must sign in again */
export function tokenFor({ tenant, clientId }, { fetcher } = {}) {
  return async () => {
    const t = savedToken(clientId); if (t) return t;
    const k = readTokens(clientId); if (!k || !k.refresh) return null;
    try { return keep(clientId, await refreshToken({ tenant, clientId, refresh: k.refresh, scope: k.scope }, fetcher)); } catch (e) { forgetToken(clientId); return null; }
  };
}

/** Graph's calls as a mailbox adapter: create a message in a folder, list the folder newest first (with the body preview), read a message and its attachment, delete */
export function outlookAdapter({ tenant, clientId }, { token = tokenFor({ tenant, clientId }), api = API, retries = 3 } = {}) {
  let folder = null;
  async function call(pathOrUrl, opts = {}) {
    if (!(await token())) throw new Error('sign in to Microsoft again');
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : api + pathOrUrl;
    if (!url.startsWith(api)) throw new Error('Microsoft pointed somewhere else: refused');   // a next-page link may only lead back to Graph
    const r = await withRetry(async () => fetch(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${await token()}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(WAIT_MS) }), { retries });
    if (r.status === 401) { forgetToken(clientId); throw new Error('sign in to Microsoft again'); }
    return r;
  }
  const find = async (path) => { const r = await call(`${path}?$filter=${encodeURIComponent(`displayName eq '${FOLDER}'`)}&$select=id`); return r.ok ? ((await r.json()).value || [])[0]?.id || null : null; };
  async function folderId() {
    if (folder) return folder;
    folder = (await find('/me/mailFolders/archive/childFolders')) || (await find('/me/mailFolders'));
    if (folder) return folder;
    for (const path of ['/me/mailFolders/archive/childFolders', '/me/mailFolders']) {   // under Archive when the mailbox has one, else at the top
      const r = await call(path, { method: 'POST', body: JSON.stringify({ displayName: FOLDER }) });
      if (r.ok) return (folder = (await r.json()).id);
    }
    throw new Error('Microsoft would not make its folder');
  }
  return {
    shard: SHARD,
    /** the id of this mailbox's own folder: it is not the same in any other mailbox, so it salts the names of what is kept here. It is not sent anywhere. */
    account: () => folderId(),
    async insert(shard) {
      const r = await call(`/me/mailFolders/${encodeURIComponent(await folderId())}/messages`, { method: 'POST', body: JSON.stringify({
        subject: subjectOf(shard), isRead: true, body: { contentType: 'text', content: textPart(shard) },
        attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: 'locked.bin', contentType: 'application/octet-stream', contentBytes: b64(shard.bytes) }] }) });
      if (!r.ok) throw new Error(`Microsoft would not save (${r.status})`);
      return (await r.json()).id;
    },
    async page(next) {
      const r = await call(next || `/me/mailFolders/${encodeURIComponent(await folderId())}/messages?$select=id,bodyPreview&$orderby=${encodeURIComponent('createdDateTime desc')}&$top=100`);
      if (!r.ok) throw new Error(`Microsoft would not list (${r.status})`);
      const j = await r.json(); return { items: (j.value || []).map((m) => ({ id: m.id, text: m.bodyPreview || '' })), next: j['@odata.nextLink'] || '' };
    },
    async read(id) {
      const r = await call(`/me/messages/${encodeURIComponent(id)}?$select=body&$expand=attachments`);
      if (r.status === 404) return null; if (!r.ok) throw new Error(`Microsoft would not read (${r.status})`);
      const m = await r.json(), att = (m.attachments || []).find((a) => a.contentBytes); if (!att) return null;
      return shardFromText((m.body && m.body.content) || '', unb64(att.contentBytes));
    },
    async trash(id) {
      const r = await call(`/me/messages/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!r.ok && r.status !== 404) throw Object.assign(new Error(`Microsoft would not delete (${r.status})`), { status: r.status });
    },
  };
}
/** Microsoft 365 / Outlook.com as a route for a space */
export function outlookCarrier(rest, { token, api, shard = SHARD, fresh = 15000, retries = 3, concurrency = 4, cacheBytes } = {}) {
  const route = typeof rest === 'string' ? parseRoute(rest) : rest; if (!route) throw new Error('That is not a Microsoft application id.');
  return mailCarrier(outlookAdapter(route, { token, api, retries }), { shard, fresh, concurrency, cacheBytes });
}

/** this app's own folder in the same account's OneDrive (Apps/<app name>), as list / get / create-only put. Needs the SCOPE_ALL sign-in: it sees that folder and nothing else
 *  of the drive. Tested against a stand-in for Graph's calls, not against Microsoft; whether a work account allows the app folder is not measured. */
export function oneDriveCarrier(rest, { token, api = API, fetcher = (...a) => fetch(...a) } = {}) {
  const route = typeof rest === 'string' ? parseRoute(rest) : rest; if (!route) throw new Error('That is not a Microsoft application id.');
  const bearer = token || tokenFor(route);
  async function call(pathOrUrl, opts = {}) {
    if (!(await bearer())) throw new Error('sign in to Microsoft again');
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : api + pathOrUrl;
    if (!url.startsWith(api)) throw new Error('Microsoft pointed somewhere else: refused');
    const r = await withRetry(async () => fetcher(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${await bearer()}` }, signal: AbortSignal.timeout(WAIT_MS) }), { retries: 3 });
    if (r.status === 401) { forgetToken(route.clientId); throw new Error('sign in to Microsoft again'); }
    return r;
  }
  const item = (name) => `/me/drive/special/approot:/${encodeURIComponent(name)}`;
  return {
    async list() {
      const names = [];
      for (let next = '/me/drive/special/approot/children?$select=name&$top=200'; next;) {
        const r = await call(next); if (r.status === 404) break; if (!r.ok) throw new Error(`OneDrive would not list (${r.status})`);
        const j = await r.json(); names.push(...(j.value || []).map((x) => x.name)); next = j['@odata.nextLink'] || '';
      }
      return names;
    },
    async get(name) {
      const r = await call(item(name)); if (r.status === 404) return null; if (!r.ok) throw new Error(`OneDrive would not read (${r.status})`);
      const at = (await r.json())['@microsoft.graph.downloadUrl']; if (!at) throw new Error('OneDrive gave no way to read it');
      const d = await fetcher(at, { signal: AbortSignal.timeout(WAIT_MS) });   // a short-lived address of its own: the sign-in is not sent to it
      if (!d.ok) throw new Error(`OneDrive would not read (${d.status})`);
      return new Uint8Array(await d.arrayBuffer());
    },
    async putNew(name, bytes) {
      const r = await call(`${item(name)}:/content?@microsoft.graph.conflictBehavior=fail`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes });
      if (!r.ok) throw Object.assign(new Error(`OneDrive would not save (${r.status})`), { status: r.status });
    },
  };
}
