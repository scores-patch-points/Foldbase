// gmail.mjs: Gmail as a mailbox route (see mailstore.mjs for what an object becomes and how it is read back). The messages are inserted straight into one label
// ("Foldbase (locked)") with Gmail's insert call, which skips the inbox, spam filtering and delivery: nothing is sent, nothing reaches the inbox, nothing is unread, and
// the label is hidden from the label list. They are still in "All Mail" and in Google's search: Gmail has no private folder the way Drive has appDataFolder.
//
// A route is written   gmail:<OAuth client id>   The id is public (it names the app to Google, it is no secret). Access needs the person to sign in on each device
// with the SAME Google account. The sign-in token lasts about an hour and is held in this tab only; when it runs out the route says so and a button renews it.
//
// WHAT THIS CANNOT DO
//   - Gmail has no permission narrower than "this app can read and change the whole mailbox" (gmail.modify). Foldbase touches only its own label, but the token it holds
//     is broad. A mailbox used only for Foldbase is the careful choice.
//   - del moves messages to the trash (Google empties it after 30 days). Deleting for good needs a permission broader still, and is not asked for.
//   - Typed gaps, not measured against Gmail itself: its daily quotas for writes and reads, the largest request that insert accepts (SHARD is set well under it).
//   Tested against a stand-in for Gmail's calls (test/gmail.test.mjs, test/mailstore.test.mjs), the way gdrive.mjs is, not against Gmail.
import { CLIENT_ID, prepare } from './gdrive.mjs';
import { mailCarrier, SHARD, shardMessage, readShard, readSnippet, b64url, unb64url, withRetry } from './mailstore.mjs';

export { CLIENT_ID, prepare, SHARD, shardMessage, readShard, readSnippet };
const API = 'https://gmail.googleapis.com';
export const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
export const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';   // Google's words: "send messages only. No read or modify privileges on mailbox". A device that only DROPS needs no more.
export const LABEL = 'Foldbase (locked)';
const WAIT_MS = 30000;

const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
const slotKey = (clientId, slot) => `eodb-gmail${slot ? `-${slot}` : ''}-${clientId}`;   // the send-only token is kept apart from the broad one
export function savedToken(clientId, slot = '') { try { const t = JSON.parse(store().getItem(slotKey(clientId, slot))); return t && t.until > Date.now() ? t.token : null; } catch (e) { return null; } }
export function forgetToken(clientId, slot = '') { try { store().removeItem(slotKey(clientId, slot)); } catch (e) { /* nothing kept */ } }

/** sign in with Google for Gmail: the button's tap opens Google's window (call prepare() earlier so it is not blocked); the token is kept for this tab only */
export async function signIn(clientId, { scope = SCOPE, slot = '' } = {}) {
  await prepare();
  return new Promise((res, rej) => {
    const c = globalThis.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope,
      callback: (r) => { if (r.error) return rej(Object.assign(new Error(r.error_description ? `${r.error}: ${r.error_description}` : r.error), { code: r.error })); store().setItem(slotKey(clientId, slot), JSON.stringify({ token: r.access_token, until: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 })); res(r.access_token); },
      error_callback: (e) => rej(new Error(e.type === 'popup_closed' ? 'The Google window was closed' : e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window: allow pop-ups and try again' : e.message || e.type)) });
    c.requestAccessToken();
  });
}

/** Gmail's calls as a mailbox adapter: insert (raw message + label), threads.list (previews), messages.get (raw), trash */
export function gmailAdapter(clientId, { token = () => savedToken(clientId), api = API, retries = 3, drop = null } = {}) {
  let label = null;
  async function call(path, opts = {}) {
    const t = await token(); if (!t) throw new Error('sign in to Gmail again');
    const r = await withRetry(async () => { const t2 = await token(); return fetch(api + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${t2}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(WAIT_MS) }); }, { retries });
    if (r.status === 401) { forgetToken(clientId); throw new Error('sign in to Gmail again'); }
    return r;
  }
  const me = '/gmail/v1/users/me';
  async function labelId() {
    if (label) return label;
    const r = await call(`${me}/labels`); if (!r.ok) throw new Error(`Gmail would not list its labels (${r.status})`);
    const found = ((await r.json()).labels || []).find((l) => l.name === LABEL);
    if (found) return (label = found.id);
    const made = await call(`${me}/labels`, { method: 'POST', body: JSON.stringify({ name: LABEL, labelListVisibility: 'labelHide', messageListVisibility: 'hide' }) });
    if (!made.ok) throw new Error(`Gmail would not make its label (${made.status})`);
    return (label = (await made.json()).id);
  }
  return {
    shard: SHARD,
    /** who this mailbox belongs to: its address. It salts the names of what is kept here, so that they differ from one account to the next. It is not sent anywhere. */
    async account() { const r = await call(`${me}/profile`); if (!r.ok) throw new Error(`Gmail would not say whose mailbox this is (${r.status})`); const a = (await r.json()).emailAddress; if (!a) throw new Error('Gmail gave no address'); return a; },
    async insert(shard) {
      const r = await call(`${me}/messages?internalDateSource=receivedTime`, { method: 'POST', body: JSON.stringify({ raw: b64url(shardMessage(shard)), labelIds: [await labelId()] }) });
      if (!r.ok) throw new Error(`Gmail would not save (${r.status})`);
      return (await r.json()).id;
    },
    async page(pageToken) {   // each message is its own thread, so a thread's id is its message's id
      const r = await call(`${me}/threads?labelIds=${encodeURIComponent(await labelId())}&maxResults=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
      if (!r.ok) throw new Error(`Gmail would not list (${r.status})`);
      const j = await r.json(); return { items: (j.threads || []).map((t) => ({ id: t.id, text: t.snippet || '' })), next: j.nextPageToken || '' };
    },
    async read(id) {
      const r = await call(`${me}/messages/${encodeURIComponent(id)}?format=raw`);
      if (r.status === 404) return null; if (!r.ok) throw new Error(`Gmail would not read (${r.status})`);
      return readShard(unb64url((await r.json()).raw));
    },
    /** MAIL SENT TO THIS MAILBOX BY OTHER MEMBERS (maildrop.mjs): look in the inbox and the spam folder for pieces addressed to this network's drop address (the tag after the +), and file each into
     *  the label, out of the inbox, so that the listing below reads it like any other. Nothing else is touched: a message whose address does not carry the tag, or that is not one of ours, stays where it is.
     *  Typed gaps, from Google's documentation and not measured: that `subject:` finds them, that a filter of the person's own cannot hide them from both places, that a mailbox never folds them into one thread. */
    async arrive() {
      if (!drop || !drop.tag) return 0;
      const lab = await labelId(), want = `+${String(drop.tag).toLowerCase()}@`; let filed = 0;
      for (const box of ['INBOX', 'SPAM']) {
        let token = '';
        do {
          const r = await call(`${me}/threads?labelIds=${box}&q=${encodeURIComponent('subject:"Foldbase locked data"')}&includeSpamTrash=true&maxResults=100${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
          if (!r.ok) throw new Error(`Gmail would not list what arrived (${r.status})`);
          const j = await r.json(); token = j.nextPageToken || '';
          for (const t of j.threads || []) {
            if (!readSnippet(t.snippet || '')) continue;   // not one of ours: left exactly where it is
            const g = await call(`${me}/messages/${encodeURIComponent(t.id)}?format=metadata&metadataHeaders=To`); if (!g.ok) continue;
            const to = (((await g.json()).payload || {}).headers || []).filter((h) => String(h.name).toLowerCase() === 'to').map((h) => String(h.value).toLowerCase()).join(',');
            if (!to.includes(want)) continue;   // not addressed to THIS network's drop: someone else's, or sent without the tag
            const m = await call(`${me}/messages/${encodeURIComponent(t.id)}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: [lab], removeLabelIds: [box, 'UNREAD'] }) });
            if (m.ok) filed++;
          }
        } while (token);
      }
      return filed;
    },
    async trash(id) {   // to the trash, which Google empties after 30 days
      const r = await call(`${me}/messages/${encodeURIComponent(id)}/trash`, { method: 'POST' });
      if (!r.ok && r.status !== 404) throw Object.assign(new Error(`Gmail would not delete (${r.status})`), { status: r.status });
    },
  };
}

/** the sending half, on its own: one call, `messages.send`, which the send-only permission allows and which cannot read, list or change anything. raw is the whole message (To: the drop address). */
export function gmailSender(clientId, { token = () => savedToken(clientId, 'send') || savedToken(clientId), api = API, retries = 3 } = {}) {
  return {
    async send(raw) {
      const t = await token(); if (!t) throw new Error('sign in to Gmail again');
      const r = await withRetry(async () => fetch(`${api}/gmail/v1/users/me/messages/send`, { method: 'POST', headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw: b64url(raw) }), signal: AbortSignal.timeout(WAIT_MS) }), { retries });
      if (r.status === 401) { forgetToken(clientId, 'send'); throw new Error('sign in to Gmail again'); }
      if (!r.ok) throw Object.assign(new Error(`Gmail would not send (${r.status})`), { status: r.status });
      return (await r.json()).id;
    },
  };
}

/** Gmail as a route for a space: list / get / create-only putNew / del.  token () -> the access token or null; api the service's address (a stand-in in tests);
 *  shard bytes per message; fresh how long a listing is trusted, ms */
export function gmailCarrier(clientId, { token, api, shard = SHARD, fresh = 15000, retries = 3, concurrency = 4, cacheBytes, drop } = {}) {
  return mailCarrier(gmailAdapter(clientId, { token, api, retries, drop }), { shard, fresh, concurrency, cacheBytes });
}

// ---- staying signed in: one normal Google login, then the app acts on its own ----
//
// The sign-in above (signIn) is a token for this tab only: it dies within the hour and cannot come back
// without the person. A durable login is an authorization CODE (PKCE, no secret needed for a public client)
// traded for tokens with offline access: Google answers a refresh token, and any device holding it mints its
// own access tokens from then on — that is what "stays logged in" is made of. Narrow scopes on purpose:
// readonly for reading, send for sending, the app's own private Drive folder (drive.appdata: only what this
// app put there, so the same sign-in opens the person's spaces), openid+email so the app can say who signed
// in. Never gmail.modify, never the whole Drive.
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const MAIL_SCOPES = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/drive.appdata';

/** the address to send the person to for a durable grant. Offline access + consent every time, so a refresh token comes back even when one was given before. */
export function authCodeUrl({ clientId, scope = MAIL_SCOPES, challenge, state, redirect }) {
  if (!clientId) throw new Error('this login has no app of its own yet: give its client id');
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirect || '', access_type: 'offline', prompt: 'consent' });
  q.set('scope', scope || '');
  if (state) q.set('state', state);
  if (challenge) { q.set('code_challenge', challenge); q.set('code_challenge_method', 'S256'); }
  return `${AUTH_URL}?${q}`;
}

const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();

/** trade the answered code for tokens. The secret goes only when the client has one (a Desktop-type client needs none). tokenUrl names a stand-in in tests. */
export async function exchangeCodeToken({ code, verifier, redirect, clientId, clientSecret = '', tokenUrl = TOKEN_URL }, fetcher = (...a) => fetch(...a)) {
  const r = await fetcher(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form({ grant_type: 'authorization_code', code, client_id: clientId || '', code_verifier: verifier || '', redirect_uri: redirect || '', client_secret: clientSecret }), signal: AbortSignal.timeout(WAIT_MS) });
  let data = null;
  try { data = await r.json(); } catch { /* an answer without a body is no answer */ }
  if (!r.ok || (data && data.error)) throw new Error('Google would not trade the answer (' + ((data && (data.error_description || data.error)) || ('HTTP ' + r.status)) + ')');
  if (!data || !data.access_token) throw new Error('Google answered but gave no token');
  return data;
}

/** mint a fresh access token from a stored refresh token. Google sometimes rotates it: the answer carries the replacement. */
export async function refreshAccessToken({ refreshToken, clientId, clientSecret = '', tokenUrl = TOKEN_URL }, fetcher = (...a) => fetch(...a)) {
  if (!refreshToken) throw new Error('sign in with Google again');
  const r = await fetcher(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId || '', client_secret: clientSecret }), signal: AbortSignal.timeout(WAIT_MS) });
  let data = null;
  try { data = await r.json(); } catch { /* as above */ }
  if (!r.ok || (data && data.error)) throw Object.assign(new Error(`Google would not renew the sign-in (${(data && (data.error_description || data.error)) || ('HTTP ' + r.status)})`), { code: data && data.error });
  if (!data || !data.access_token) throw new Error('Google answered but gave no token');
  return data;
}

/** a live access token: the saved one while it lasts, else one minted from the refresh token and kept via saver. Throws when nobody is signed in. */
export async function freshToken(saved, { clientId = '', clientSecret = '', saver = null, fetcher, tokenUrl } = {}) {
  if (saved && saved.access_token && saved.until && saved.until > Date.now()) return saved.access_token;
  const data = await refreshAccessToken({ refreshToken: saved && saved.refresh_token, clientId: clientId || (saved && (saved.clientId || saved.client_id)) || '', clientSecret: clientSecret || (saved && saved.clientSecret) || '', tokenUrl }, fetcher);
  const next = { ...(saved || {}), access_token: data.access_token, until: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000, error: '' };
  if (data.refresh_token) next.refresh_token = data.refresh_token;
  if (saver) await saver(next);
  return next.access_token;
}

const headerOf = (headers, name) => (headers || []).filter((h) => String(h.name).toLowerCase() === String(name).toLowerCase()).map((h) => String(h.value || ''))[0] || '';
const messageIdOf = (headers) => headerOf(headers, 'Message-ID').replace(/[<>\s]/g, '');   // the same id parseMessage reads off the raw message, so listings dedupe against full reads

/** one message whole, as it arrived (RFC822 text): what a mail reader parses without a helper. Null when Gmail no longer has it. */
export async function gmailRaw(id, { token, api = API } = {}, fetcher = (...a) => fetch(...a)) {
  const t = typeof token === 'function' ? await token() : token;
  if (!t) throw new Error('sign in with Google again');
  const r = await fetcher(`${api}/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=raw&fields=raw`, { headers: { authorization: `Bearer ${typeof token === 'function' ? await token() : t}` }, signal: AbortSignal.timeout(WAIT_MS) });
  if (r.status === 404) return null;
  if (r.status === 401) throw Object.assign(new Error('sign in with Google again'), { code: 401 });
  if (!r.ok) throw new Error(`Gmail would not read a message (${r.status})`);
  const latin = unb64url((await r.json()).raw || '');   // atob gives one char per byte
  return new TextDecoder().decode(Uint8Array.from(latin, (c) => c.charCodeAt(0)));
}

/** the newest inbox mail, newest first: [{ id, threadId, mid, subject, from, date, snippet }]. Metadata only: bodies stay on Google's side until they are opened. */
export async function gmailInbox({ token, q = 'in:inbox', max = 10, api = API } = {}, fetcher = (...a) => fetch(...a)) {
  const t = typeof token === 'function' ? await token() : token;
  if (!t) throw new Error('sign in with Google again');
  const call = async (path, opts = {}) => {
    const r = await fetcher(api + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${typeof token === 'function' ? await token() : t}` }, signal: AbortSignal.timeout(WAIT_MS) });
    if (r.status === 401) throw Object.assign(new Error('sign in with Google again'), { code: 401 });
    return r;
  };
  const l = await call(`/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=${Math.max(1, Math.min(50, Number(max) || 10))}&fields=messages(id,threadId),nextPageToken,resultSizeEstimate`);
  if (!l.ok) throw new Error(`Gmail would not list the inbox (${l.status})`);
  const ids = ((await l.json()).messages || []).map((m) => ({ id: m.id, threadId: m.threadId }));
  const out = [];
  for (const m of ids) {
    const r = await call(`/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=Message-ID&fields=id,threadId,snippet,payload/headers`);
    if (r.status === 404) continue;
    if (!r.ok) throw new Error(`Gmail would not read a message (${r.status})`);
    const j = await r.json(), headers = (((j.payload || {}).headers) || []);
    out.push({ id: j.id || m.id, threadId: j.threadId || m.threadId, mid: messageIdOf(headers), subject: headerOf(headers, 'Subject'), from: headerOf(headers, 'From'), date: headerOf(headers, 'Date'), snippet: String(j.snippet || '').replace(/\s+/g, ' ').slice(0, 200) });
  }
  return out;
}
