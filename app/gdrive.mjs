// gdrive.mjs: a shelf in the person's own Google Drive, in the app's hidden folder. It is the same three calls as every other route (list, get, create-only put, and del for
// content keys): it stores sealed bytes by name and nothing else. Written new on 2026-12-15; it is not the Drive route of the first Google integration, which was stripped out on
// 2026-12-13 (see test/old-google-code.test.mjs).
//
// SIGN-IN IS GOOGLE'S OAUTH WITH THE PERSON'S OWN APP. The route is   gdrive:<client id>   where the id is the one Mail's own-app setup makes (setup/own-app.mjs switches Drive on
// in the same project). No client id is shared between people and none is built in, so Google cannot list the people who use Foldbase by the app they use. The one permission
// is drive.appdata: this app can see only the folder Google keeps for it, never the rest of the Drive, and the folder does not show among the person's files. In a browser the
// sign-in is gmail-read.mjs's web sign-in asked for that permission instead (signInWeb takes the scope): the token lasts about an hour and lives in this page's memory only (the
// page that holds the keys to every space is no place for a long-lived one), so a reload asks again. In the desktop app it is the loopback sign-in Mail uses for Gmail
// (desktop/gmail-signin.cjs), with the long-lived token sealed on the computer and every call made by the app.
//
// WHAT GOOGLE SEES, said plainly (exposure.mjs repeats it): the account, which of the person's own apps (the client id), when a device syncs, how many files there are, each
// one's name and size and the time it arrived. File names are the object names the space gives, which are sealed names, not words; but they are one recognisable kind of name
// and the sizes are the objects' real sizes. Nothing here pads, mixes, delays or varies them: that is the wrapper that goes in front of every shelf, not built yet.
//
// NOT MEASURED, and said so it is not read as more: this has run against a stand-in for Drive's calls (test/gdrive.test.mjs), never against Google. Whether two clients of
// one project (a web client and a desktop client) see the same app folder is not checked. Drive allows two files of one name: a create cannot be made atomic, so two devices
// that make the same object at once leave two files; list() keeps the earliest one (createdTime, then id) so every device reads the same one. Drive's own limits (rate, size,
// the person's storage quota) are met as errors, not planned for.
import { signInWeb, signInApp, isClientId, revoke, endpoints } from './gmail-read.mjs';
import { withRetry } from './mailstore.mjs';

export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const WAIT_MS = 30000;
const FOLDER = 'appDataFolder';
export const BIG = 'bk1-';   // the names of large files' pieces (bulk-places.mjs): in the same folder, and never in the list a sync asks for
const at = () => endpoints(globalThis.EODB_GOOGLE_STANDIN || '');   // Google's addresses, or those of a stand-in on this computer (tests)

/** the part of a route after `gdrive:` -> the client id, or null when it is not a Google client id (nothing else can be dialled, so a route can point a sign-in nowhere but Google) */
export const parseRoute = (rest) => (isClientId(rest) ? String(rest) : null);
/** a client id begins with its project's number. Two clients of one project are one app to Google, so a device signs in to a place with its own client when that is of the place's project. */
export const sameProject = (a, b) => isClientId(a) && isClientId(b) && String(a).split('-')[0] === String(b).split('-')[0];

// ---- the sign-in: in this page's memory only ----
const tokens = new Map();   // the place's client id -> { token, until }
export const savedToken = (clientId) => { const t = tokens.get(clientId); return t && t.until > Date.now() ? t.token : null; };
export const forgetToken = (clientId) => { tokens.delete(clientId); };
const ASK = { denied: 'You did not allow Foldbase to keep its locked data in your Google Drive.', missing: 'Google signed you in without access to the app folder in your Drive. Try again and leave the Drive box ticked.' };
/** call from the tap itself (a popup). -> { done: Promise<token>, cancel() }. The token is kept for `clientId`, the place's; `as` is the client this device signs in with,
 *  where that is another one (a place made by the desktop app names a client a web page cannot use). `more` is signInWeb's own options. */
export function signIn(clientId, { as = clientId, app = false, keep = null, ...more } = {}) {   // `app`: the Android app's way. `keep(refresh)`: told what makes the sign-in last, where Google gave it
  const { done, cancel } = (app ? signInApp : signInWeb)({ clientId: as, scope: SCOPE, ask: ASK, at: at(), ...(app ? { lasting: true } : {}), ...more });
  return { cancel, done: done.then(({ refresh, ...t }) => { tokens.set(clientId, t); if (refresh && keep) keep(refresh); return t.token; }) };
}
/** a new hour's token for a place, got without asking anybody (gdrive-ui.js gdriveRenew) */
export const holdToken = (clientId, { token, until }) => { tokens.set(clientId, { token, until }); return token; };
/** forget the token and give the permission back to Google, best effort */
export async function signOut(clientId, at) {
  const t = tokens.get(clientId); tokens.delete(clientId);
  if (t) await (at ? revoke(t.token, at) : revoke(t.token));
}

const signedOut = () => Object.assign(new Error('Sign in to Google Drive again.'), { code: 'signed-out' });   // no `status`: the engine reads that as "no answer", which it is
const earlier = (a, b) => (a.createdTime || '') < (b.createdTime || '') || ((a.createdTime || '') === (b.createdTime || '') && String(a.id) < String(b.id));

/** the only calls made of Drive: list the app folder, read one file, make one file, delete one file. -> the path as it will be sent, or null. The desktop app holds its page to these. */
export function drivePath(method, path) {
  let u; try { u = new URL(String(path), 'https://drive.invalid'); } catch { return null; }
  if (u.origin !== 'https://drive.invalid') return null;
  const where = u.pathname, q = u.searchParams;
  const one = where.startsWith('/drive/v3/files/') && /^[A-Za-z0-9_-]+$/.test(where.slice('/drive/v3/files/'.length));   // regex-ok: a Drive file id
  const ok = method === 'GET' ? (where === '/drive/v3/files' ? q.getAll('spaces').join() === FOLDER : one && u.search === '?alt=media')
    : method === 'DELETE' ? one && !u.search
      : method === 'POST' && where === '/upload/drive/v3/files' && u.search === '?uploadType=multipart&fields=id';
  return ok ? where + u.search : null;
}
// in the desktop app's window the calls are made by the app itself, which holds the sign-in (desktop/gmail-signin.cjs): its answer, as a fetch's
const desk = () => { const h = globalThis.foldbaseHost; return (h && h.gmail && h.gmail.drive) || null; };
const deskFetcher = (host, client) => async (url, init = {}) => {
  const u = new URL(url), body = init.body === undefined ? null : new Uint8Array(await new Response(init.body).arrayBuffer());
  const r = await host.call({ client, method: init.method || 'GET', path: u.pathname + u.search, type: (init.headers || {})['content-type'] || '', body });
  if (!r || r.error || !r.status) throw new Error((r && r.error) || 'The app did not answer.');
  return new Response(r.status === 204 || !r.body ? null : r.body, { status: r.status });
};

/**
 * the shelf. `token()` gives the current token or null (asked at every call: a sign-in often comes after the route is made). `api` and `fetcher` are for tests.
 * In the desktop app's window there is no token here: every call goes through the app, which answers 401 when it is not signed in.
 * What an error means to the engine (app/engine.mjs): 409 a name taken with other bytes, 507 the person's Drive is full, 429 busy, anything with no status "no answer".
 */
export function driveCarrier(clientId, { token, api = at().drive, fresh = 15000, retries = 3, wait = WAIT_MS, fetcher } = {}) {
  const host = desk();
  token ||= host ? () => 'held by the app' : async () => savedToken(clientId) || (globalThis.EODB_DRIVE_TOKEN ? await globalThis.EODB_DRIVE_TOKEN(clientId) : null);
  fetcher ||= host ? deskFetcher(host, clientId) : (...a) => fetch(...a);
  const ids = new Map();   // object name -> Drive file id
  let listedAt = 0;   // typed gap: a sync comes every few seconds; Drive is asked less often than that
  async function call(path, init = {}) {
    const t = await token(); if (!t) throw signedOut();
    const r = await withRetry(() => fetcher(api + path, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${t}` }, signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(wait * 10)]) : AbortSignal.timeout(wait) }), { retries });
    if (r.status === 401) { forgetToken(clientId); throw signedOut(); }
    return r;
  }
  /** what Drive said, as an error the engine can act on */
  async function refused(r, verb) {
    let reason = ''; try { const j = await r.json(); reason = String((((j.error || {}).errors || [])[0] || {}).reason || (j.error || {}).status || ''); } catch { /* no reason given */ }
    if (reason === 'accessNotConfigured') return new Error('The Google Drive API is off in your Google project. Turn it on there, then try again.');   // a project made by hand for Mail has only Gmail on
    const status = reason === 'storageQuotaExceeded' ? 507 : (reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded') ? 429 : r.status === 413 ? 413 : undefined;
    return Object.assign(new Error(`Google Drive would not ${verb} (${r.status}${reason ? ` ${reason}` : ''})`), status ? { status } : {});
  }
  // Google documents `contains` on a name as a match of its beginning; what it lets through is left out here again
  async function filesWhere(q) {
    const files = []; let page = '';
    do {
      const r = await call(`/drive/v3/files?spaces=${FOLDER}&pageSize=1000&fields=nextPageToken,files(id,name,createdTime)&q=${encodeURIComponent(q)}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
      if (!r.ok) throw await refused(r, 'list');
      const j = await r.json();
      files.push(...(j.files || [])); page = j.nextPageToken || '';
    } while (page);
    return files;
  }
  async function list() {
    if (listedAt && Date.now() - listedAt < fresh) return [...ids.keys()];
    const found = new Map();
    for (const f of await filesWhere(`not name contains '${BIG}'`)) { if (f.name.startsWith(BIG)) continue; const had = found.get(f.name); if (!had || earlier(f, had)) found.set(f.name, f); }
    ids.clear(); for (const [n, f] of found) ids.set(n, f.id); listedAt = Date.now();
    return [...found.keys()];
  }
  async function get(name) {
    if (!ids.has(name)) await list();
    const id = ids.get(name); if (!id) return null;
    const r = await call(`/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    if (r.status === 404) { ids.delete(name); return null; }
    if (!r.ok) throw await refused(r, 'read');
    return new Uint8Array(await r.arrayBuffer());
  }
  async function putNew(name, bytes) {
    const had = await get(name);
    if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
    ids.set(name, await create(name, bytes));
  }
  async function create(name, bytes, signal) {
    const edge = `b${[...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('')}`;   // random, so it says nothing about the app that made it
    const body = new Blob([`--${edge}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [FOLDER] })}\r\n--${edge}\r\ncontent-type: application/octet-stream\r\n\r\n`, bytes, `\r\n--${edge}--`]);
    const r = await call('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body, ...(signal ? { signal } : {}) });
    if (!r.ok) throw await refused(r, 'save');
    return (await r.json()).id;
  }
  async function del(name) {
    if (!ids.has(name)) await list();
    const id = ids.get(name); if (!id) return;
    const r = await call(`/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' });   // gone for good, not to the trash
    if (!r.ok && r.status !== 404) throw await refused(r, 'delete');
    ids.delete(name);
  }
  // a large file's pieces: each found by its own name, because the list of them can be a million long. `name` is this app's own (letters, digits, dashes), so it needs no quoting in a query
  const byId = (id, init) => call(`/drive/v3/files/${encodeURIComponent(id)}${init ? '' : '?alt=media'}`, init);
  const big = {
    async put(name, bytes, { signal } = {}) { await create(BIG + name, bytes, signal); },
    async get(name) {
      const f = (await filesWhere(`name = '${BIG}${name}'`)).filter((x) => x.name === BIG + name).sort((a, b) => (earlier(a, b) ? -1 : 1))[0]; if (!f) return null;
      const r = await byId(f.id); if (r.status === 404) return null; if (!r.ok) throw await refused(r, 'read');
      return new Uint8Array(await r.arrayBuffer());
    },
    list: async (under) => (await filesWhere(`name contains '${BIG}${under}'`)).map((f) => f.name).filter((n) => n.startsWith(BIG + under)).map((n) => n.slice(BIG.length)),
    async cut(name) { for (const f of await filesWhere(`name = '${BIG}${name}'`)) if (f.name === BIG + name) { const r = await byId(f.id, { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw await refused(r, 'delete'); } },
    async drop(under) { for (const f of await filesWhere(`name contains '${BIG}${under}'`)) if (f.name.startsWith(BIG + under)) { const r = await byId(f.id, { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw await refused(r, 'delete'); } },
  };
  return { list, get, putNew, del, big };
}
