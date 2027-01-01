// gmail-read.mjs: reading a person's own Gmail inbox, and nothing else. Sign-in is Google's OAuth (the password is typed at Google, never here) with the one
// permission gmail.readonly: nothing can be sent, changed or deleted with it. (The desktop app's opt-in "Full access" sign-in holds far more: setup/own-app.mjs.
// Even then only the reads below are ever asked.) What is read is shown in Mail and kept, sealed, on this device
// only (gmail-keep.mjs): it is never written into a space, so it is never synced or shared.
//
// TWO WAYS IN, by where the page runs (Google refuses a sign-in inside an app's own window):
//   web      a popup at Google, which sends the person back to google-callback.html with a token in the address fragment (Google's redirect flow for a page with
//            no server: there is no client secret). The token lasts about an hour and is held in this page's memory only, so a reload asks again.
//   desktop  the person's own browser does the sign-in and answers an address on this computer (desktop/gmail-signin.cjs). The tokens stay in the app's main
//            process, the long-lived one sealed with the computer's own key. The page is handed mail, never a token.
//
// NOT USED, ON PURPOSE: Google's Identity Services script, which Google recommends for web pages. It would run Google's code in the page that holds the keys to
// every space, from an address that cannot be pinned the way vendor/ is. Google calls the redirect flow used here a legacy one: if it is ever closed to this app,
// signInWeb() below is the one function to replace.
import { parseMessage, decodeWords } from './mime.mjs';   // needs Node's Buffer: the page imports buffer-shim.mjs first
import { pool, withRetry, unb64url, unescapeHtml } from './mailstore.mjs';

export const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GOOGLE = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', api: 'https://gmail.googleapis.com', people: 'https://people.googleapis.com', drive: 'https://www.googleapis.com', web: 'https://mail.google.com/mail/u/0/', feed: 'https://mail.google.com/mail/u/0/feed/atom', twoStep: 'https://myaccount.google.com/signinoptions/two-step-verification', shell: 'https://shell.cloud.google.com/?show=terminal', console: 'https://console.cloud.google.com' };
const ME = '/gmail/v1/users/me', WAIT_MS = 30000, SIGN_IN_MS = 5 * 60 * 1000;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Google's addresses, or a stand-in's on THIS computer (tests). Nothing else can be named, so no setting can send a sign-in or a token anywhere else. */
export function endpoints(standin = '') {
  if (!standin) return GOOGLE;
  const u = new URL(standin);
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname) || u.username || u.password) throw new Error('a stand-in for Google must be on this computer');
  return { auth: `${u.origin}/o/oauth2/v2/auth`, token: `${u.origin}/token`, revoke: `${u.origin}/revoke`, api: u.origin, people: u.origin, drive: u.origin, web: `${u.origin}/signin`, feed: `${u.origin}/mail/u/0/feed/atom`, twoStep: `${u.origin}/twostep`, shell: `${u.origin}/shell`, console: u.origin };
}
/** the id that names an app to Google (public, not a secret) */
export const isClientId = (s) => /^[0-9]+-[a-z0-9_]+\.apps\.googleusercontent\.com$/.test(String(s || ''));   // regex-ok: Google's client id format

const QUERY = new Set(['labelIds', 'maxResults', 'pageToken', 'format', 'metadataHeaders']);
/** the only things ever asked of Gmail, all reads: whose mailbox, the list of messages, one message. Returns the path as it will be sent, or null. */
export function readPath(path) {
  let u; try { u = new URL(String(path), 'https://gmail.invalid'); } catch { return null; }
  if (u.origin !== 'https://gmail.invalid' || !u.pathname.startsWith(`${ME}/`)) return null;
  const [kind, id, ...more] = u.pathname.slice(ME.length + 1).split('/');
  if ([...u.searchParams.keys()].some((k) => !QUERY.has(k))) return null;   // only the words the reader below uses
  const ok = !more.length && ((kind === 'profile' && id === undefined) || (kind === 'messages' && (id === undefined || /^[A-Za-z0-9_-]+$/.test(id))));   // regex-ok: a Gmail message id
  return ok ? u.pathname + u.search : null;
}

// ---- the web sign-in ----
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** where Google sends a web page's sign-in back to: register exactly this as the client's redirect address */
export const redirectUri = (href = globalThis.location.href) => new URL('google-callback.html', href).href;
/** a code is worth nothing without this: the verifier stays here, its hash goes to Google */
async function pkce() { const verifier = b64url(crypto.getRandomValues(new Uint8Array(48))); return { verifier, challenge: b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))) }; }
/** a code for a token. -> { token, until, refresh? } */
async function tokenFor(form, { at, fetcher }) {
  const r = await fetcher(at.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(WAIT_MS) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw Object.assign(new Error(`Google would not finish the sign-in (${String(data.error_description || data.error || `HTTP ${r.status}`).slice(0, 200)})`), data.error === 'invalid_grant' ? { code: 'signed-out' } : {});
  return { token: data.access_token, until: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000, scope: String(data.scope || ''), ...(data.refresh_token ? { refresh: data.refresh_token } : {}) };
}
/** a sign-in that lasts: { clientId, clientSecret, refresh } gives a new hour's token, with nobody asked. One Google has ended is said as `signed-out`; a line that failed is not */
export async function renew({ clientId, clientSecret, refresh }, { at = GOOGLE, fetcher = (...a) => fetch(...a) } = {}) {
  const { token, until } = await tokenFor({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, client_secret: clientSecret }, { at, fetcher });
  return { token, until };
}
export function authorizeUrl({ clientId, redirect, state, at = GOOGLE, scope = SCOPE }) {
  return `${at.auth}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'token', scope, state, prompt: 'select_account' })}`;
}
const lastingUrl = ({ clientId, redirect, state, at, scope, challenge }) => `${at.auth}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })}`;   // Google gives the lasting one only when consent is asked
/** the callback page's answer, from either way it can arrive: the opener's message, or a channel (Google's pages may cut the popup off from its opener) */
function hear(take) {
  const read = (data) => { if (data && data.fbGoogleAuth) take(String(data.hash || '')); };
  const onMessage = (e) => { if (e.origin === globalThis.location.origin) read(e.data); };
  globalThis.addEventListener('message', onMessage);
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('fb-google-auth') : null;
  if (channel) channel.onmessage = (e) => read(e.data);
  return () => { globalThis.removeEventListener('message', onMessage); if (channel) channel.close(); };
}
/** was the permission given? Where several are asked for, the first is the one that must be: the person may untick the others */
const gave = (granted, asked) => granted.split(' ').includes(asked.split(' ')[0]);
/** call from the tap itself, so the popup is not blocked. -> { done: Promise<{ token, until }>, cancel() }. A closed popup is not noticed (see hear): cancel says so.
 *  `scope` is the one permission asked for (Gmail's read-only one unless a caller names another, as gdrive.mjs does); `ask` words the two refusals for it.
 *  With the person's own `clientSecret` the sign-in lasts: a code comes back instead of the hour's token, and `refresh` with it (see renew). */
export function signInWeb({ clientId, clientSecret = '', fetcher = (...a) => fetch(...a), scope = SCOPE, ask = {}, at = GOOGLE, redirect = redirectUri(), open = (u) => globalThis.open(u, 'fb-google', 'width=520,height=700'), listen = hear, wait = SIGN_IN_MS }) {
  if (!isClientId(clientId)) throw new Error('That is not a Google client ID: it ends in .apps.googleusercontent.com');
  const denied = ask.denied || 'You did not allow Foldbase to read your Gmail.', missing = ask.missing || 'Google signed you in without access to your mail. Try again and leave the Gmail box ticked.';
  const state = clientSecret ? `web-${random()}` : random();
  // the window opens in the tap itself; where the verifier's hash has to be made first, it opens empty and is sent on
  const win = open(clientSecret ? 'about:blank' : authorizeUrl({ clientId, redirect, state, at, scope }));
  if (!win) throw new Error('The browser blocked the Google window: allow pop-ups for this page and try again');
  let secret = null;
  let cancel;
  const done = new Promise((res, rej) => {
    let stop = () => {}, timer = null;
    const end = (err, value) => { clearTimeout(timer); stop(); if (err) rej(err); else res(value); };
    cancel = () => end(Object.assign(new Error('Sign-in cancelled'), { code: 'cancelled' }));
    timer = setTimeout(() => end(new Error('Google did not answer. Try again.')), wait);
    if (clientSecret) pkce().then((p) => { secret = p; win.location = lastingUrl({ clientId, redirect, state, at, scope, challenge: p.challenge }); }).catch(end);
    stop = listen((hash) => {
      const q = new URLSearchParams(hash.replace('#', ''));
      if (q.get('state') !== state) return;   // not the answer to this sign-in: keep waiting
      const error = q.get('error'); if (error) return end(new Error(error === 'access_denied' ? denied : `Google would not sign in (${error}).`));
      if (q.has('scope') && !gave(q.get('scope'), scope)) return end(new Error(missing));
      if (clientSecret) {
        const code = q.get('code'); if (!code || !secret) return end(new Error('Google answered but gave no code.')); stop();   // one answer is taken
        tokenFor({ grant_type: 'authorization_code', code, code_verifier: secret.verifier, redirect_uri: redirect, client_id: clientId, client_secret: clientSecret }, { at, fetcher })
          .then(({ scope: given, ...got }) => (given && !gave(given, scope) ? end(new Error(missing)) : end(null, got)), end);
        return;
      }
      const token = q.get('access_token'); if (!token) return end(new Error('Google answered but gave no token.'));
      end(null, { token, until: Date.now() + (Number(q.get('expires_in') || 3600) - 60) * 1000 });
    });
  });
  return { done, cancel };
}
/** the Android app: the sign-in happens in the phone's own browser (never in the app's window), which lands on the hosted google-callback.html; that page hands the
 *  answer back through foldbase://link, and the shell gives it to EODB_GOOGLE_ANSWER. Any app can claim or send such a link, so the answer is a code that is worth
 *  nothing without the PKCE verifier kept here, and one with another `state` is passed over. -> { done: Promise<{ token, until }>, cancel() } */
export const APP_REDIRECT = 'https://foldbase.org/google-callback.html';
function hearApp(take) { globalThis.EODB_GOOGLE_ANSWER = (fragment) => take(String(fragment || '')); return () => { delete globalThis.EODB_GOOGLE_ANSWER; }; }
export function signInApp({ clientId, clientSecret, lasting = false, scope = SCOPE, ask = {}, at = GOOGLE, open = (u) => globalThis.location.assign(u), listen = hearApp, wait = SIGN_IN_MS, fetcher = (...a) => fetch(...a) }) {
  if (!isClientId(clientId)) throw new Error('That is not a Google client ID: it ends in .apps.googleusercontent.com');
  if (!clientSecret) throw new Error('Add the client secret.');
  const denied = ask.denied || 'Nothing was allowed.', missing = ask.missing || 'Google did not give that permission.';
  const state = `app-${random()}`, verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  let cancel;
  const done = new Promise((res, rej) => {
    let stop = () => {}, timer = null, over = false;
    const end = (err, value) => { if (over) return; over = true; clearTimeout(timer); stop(); if (err) rej(err); else res(value); };
    cancel = () => end(Object.assign(new Error('Sign-in cancelled'), { code: 'cancelled' }));
    timer = setTimeout(() => end(new Error('Google did not answer. Try again.')), wait);
    stop = listen(async (fragment) => {
      const q = new URLSearchParams(fragment);
      if (q.get('state') !== state) return;
      stop();   // one answer is taken
      if (q.get('error')) return end(new Error(denied));
      try {
        const { scope: given, refresh, ...got } = await tokenFor({ grant_type: 'authorization_code', code: q.get('code') || '', code_verifier: verifier, redirect_uri: APP_REDIRECT, client_id: clientId, client_secret: clientSecret }, { at, fetcher });
        if (given && !gave(given, scope)) return end(new Error(missing));
        end(null, { ...got, ...(lasting && refresh ? { refresh } : {}) });   // the hour's token only, unless the caller keeps a lasting one
      } catch (e) { end(e); }
    });
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then((hash) => {
      if (!over) open(`${at.auth}?${new URLSearchParams({ client_id: clientId, redirect_uri: APP_REDIRECT, response_type: 'code', scope, state, code_challenge: b64url(new Uint8Array(hash)), code_challenge_method: 'S256', ...(lasting ? { access_type: 'offline', prompt: 'consent' } : { prompt: 'select_account' }) })}`);
    }).catch(end);
  });
  return { done, cancel };
}
/** give the permission back to Google, best effort */
export async function revoke(token, at = GOOGLE, fetcher = (...a) => fetch(...a)) {
  try { await fetcher(at.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(WAIT_MS) }); } catch { /* it expires on its own */ }
}
/** get(path) -> { status, body } straight to Gmail with a web page's token. The desktop page has its own get, which goes through the main process. */
export const webGet = (token, at = GOOGLE, fetcher = (...a) => fetch(...a)) => async (path) => {
  const safe = readPath(path); if (!safe) throw new Error('not something Foldbase asks Gmail');
  const r = await fetcher(at.api + safe, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(WAIT_MS) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// ---- reading ----
export function gmailReader(get) {
  async function call(path, { mayBeGone = false } = {}) {
    const r = await withRetry(() => get(path));
    if (r.status === 200) return r.body;
    if (r.status === 404 && mayBeGone) return null;
    if (r.status === 401) throw Object.assign(new Error('Sign in with Gmail again.'), { code: 'signed-out' });
    const said = r.body && r.body.error && r.body.error.message;   // Google's own words say what is missing (the Gmail API not turned on, say)
    throw new Error(`Gmail would not answer (${r.status}${said ? `: ${String(said).slice(0, 300)}` : ''})`);
  }
  const headerOf = (m, name) => decodeWords((((m.payload || {}).headers) || []).find((h) => String(h.name).toLowerCase() === name)?.value || '');
  return {
    address: async () => String((await call(`${ME}/profile`)).emailAddress || ''),
    /** the inbox, newest first, headers and preview only: { items: [{ id, from, subject, date, snippet, unread }], next } */
    async inbox({ page = '', max = 25 } = {}) {
      const list = await call(`${ME}/messages?labelIds=INBOX&maxResults=${max}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
      const items = await pool(list.messages || [], 5, async ({ id }) => {
        const m = await call(`${ME}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, { mayBeGone: true });
        if (!m) return null;
        const at = new Date(Number(m.internalDate));
        return { id: m.id, from: headerOf(m, 'from'), subject: headerOf(m, 'subject'), date: Number.isNaN(at.getTime()) ? '' : at.toISOString(), snippet: unescapeHtml(m.snippet || ''), size: Number(m.sizeEstimate || 0), unread: (m.labelIds || []).includes('UNREAD') };
      });
      return { items: items.filter(Boolean), next: list.nextPageToken || '' };
    },
    /** one message: its words, its own page where it has one (shown only through gmail-page.mjs) and attachment names, or null if it is gone. Reading it here does not mark it read. */
    async message(id) {
      const m = await call(`${ME}/messages/${encodeURIComponent(id)}?format=raw`, { mayBeGone: true });
      if (!m) return null;
      return parseMessage(Uint8Array.from(unb64url(m.raw || ''), (c) => c.charCodeAt(0)), { page: true });
    },
  };
}

// ---- unread, with no setup (desktop only) ----
// Gmail answers a signed-in browser with a feed of its unread mail: about the twenty newest, sender, subject, preview and time, never the whole message. The desktop
// app asks for it with the sign-in its own Browser keeps (desktop/gmail-signin.cjs). Google documents the feed for Workspace accounts and says to prefer OAuth;
// that it answers a personal account's browser session is reported by others and has not been tried here.
export const isFeed = (text) => String(text).slice(0, 600).includes('<feed');
/** a link out of the feed, followed only back to where the feed came from */
export function mailLink(href, at = GOOGLE) {
  let u; try { u = new URL(href); } catch { return ''; }
  const home = new URL(at.feed);
  if (u.protocol === 'http:' && home.protocol === 'https:' && u.host === home.host) u.protocol = 'https:';
  return u.origin === home.origin ? u.href : '';
}
/** the feed as text -> { address, count, items: [{ from, subject, snippet, date, link }] } (in a page: it needs DOMParser) */
export function readFeed(xml, at = GOOGLE) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Gmail answered with something Foldbase cannot read.');
  const text = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent || '';
  const items = [...doc.getElementsByTagName('entry')].map((e) => {
    const name = text(e, 'name'), email = text(e, 'email'), when = new Date(text(e, 'issued') || text(e, 'modified'));
    return { from: email ? `${name} <${email}>` : name, subject: text(e, 'title'), snippet: text(e, 'summary'), date: Number.isNaN(when.getTime()) ? '' : when.toISOString(), link: mailLink(e.getElementsByTagName('link')[0]?.getAttribute('href') || '', at) };
  });
  const head = text(doc.documentElement, 'title');   // the feed's own title names the account
  return { address: head.split(' ').find((w) => w.includes('@')) || '', count: Number(text(doc.documentElement, 'fullcount')) || items.length, items };
}
