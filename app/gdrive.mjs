// gdrive.mjs: a route that keeps the sealed objects in the person's own Google Drive, in the app's PRIVATE folder (appDataFolder: only this
// app can see it, and it does not show among their files). It is the same three calls as any other route (list / get / create-only put), and
// what Google holds is what any relay holds: ciphertext under the space key, with object names, sizes and times.
//
// A route is written   gdrive:<OAuth client id>   The id is public (it names the app to Google, it is no secret). Access needs the person to
// sign in on each device, with the SAME Google account: the private folder belongs to that account.
// The sign-in token lasts about an hour and is held in this tab only; when it runs out the route says so and a button renews it.

const API = 'https://www.googleapis.com';
export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const GIS = 'https://accounts.google.com/gsi/client';
export const CLIENT_ID = /^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/;   // regex-ok: Google's id format
const WAIT_MS = 15000;

const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
export function savedToken(clientId) { try { const t = JSON.parse(store().getItem(`eodb-gdrive-${clientId}`)); return t && t.until > Date.now() ? t.token : null; } catch (e) { return null; } }
export function forgetToken(clientId) { try { store().removeItem(`eodb-gdrive-${clientId}`); } catch (e) { /* nothing kept */ } }

let loading = null;
const loadGoogle = () => (loading ||= new Promise((res, rej) => { if (globalThis.google?.accounts?.oauth2) return res(); const s = document.createElement('script'); s.src = GIS; s.onload = res; s.onerror = () => { loading = null; rej(Object.assign(new Error('Google sign-in could not be loaded'), { code: 'no_script' })); }; document.head.appendChild(s); }));
/** load Google's script ahead of the tap, so the sign-in window opens from the tap itself and is not blocked */
export const prepare = () => loadGoogle();
export async function signIn(clientId) {
  await loadGoogle();
  return new Promise((res, rej) => {
    const c = globalThis.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE,
      callback: (r) => { if (r.error) return rej(Object.assign(new Error(r.error_description ? `${r.error}: ${r.error_description}` : r.error), { code: r.error })); store().setItem(`eodb-gdrive-${clientId}`, JSON.stringify({ token: r.access_token, until: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 })); res(r.access_token); },
      error_callback: (e) => rej(new Error(e.type === 'popup_closed' ? 'The Google window was closed' : e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window: allow pop-ups and try again' : e.message || e.type)) });
    c.requestAccessToken();
  });
}

export function driveCarrier(clientId, { token = () => savedToken(clientId), api = API, fresh = 15000 } = {}) {
  const ids = new Map();   // object name -> Drive file id
  let listedAt = 0;   // typed gap: a sync comes every few seconds; Drive is asked less often than that
  async function call(path, opts = {}) {
    const t = await token(); if (!t) throw new Error('sign in to Google Drive again');
    const r = await fetch(api + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
    if (r.status === 401) { forgetToken(clientId); throw new Error('sign in to Google Drive again'); }
    return r;
  }
  async function list() {
    if (listedAt && Date.now() - listedAt < fresh) return [...ids.keys()];
    const found = new Map(); let page = '';
    do {
      const r = await call(`/drive/v3/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name)${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
      if (!r.ok) throw new Error(`Google Drive would not list (${r.status})`);
      const j = await r.json(); for (const f of j.files || []) if (!found.has(f.name)) found.set(f.name, f.id); page = j.nextPageToken || '';
    } while (page);
    ids.clear(); for (const [n, i] of found) ids.set(n, i); listedAt = Date.now();
    return [...found.keys()];
  }
  async function get(name) {
    if (!ids.has(name)) await list();
    const id = ids.get(name); if (!id) return null;
    const r = await call(`/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    if (r.status === 404) { ids.delete(name); return null; }
    if (!r.ok) throw new Error(`Google Drive would not read (${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
  }
  async function putNew(name, bytes) {
    const had = await get(name);
    if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
    const edge = `eodb${[...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16)).join('')}`;
    const body = new Blob([`--${edge}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ['appDataFolder'] })}\r\n--${edge}\r\ncontent-type: application/octet-stream\r\n\r\n`, bytes, `\r\n--${edge}--`]);
    const r = await call('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body });
    if (!r.ok) throw new Error(`Google Drive would not save (${r.status})`);
    ids.set(name, (await r.json()).id);
  }
  async function del(name) {
    if (!ids.has(name)) await list();
    const id = ids.get(name); if (!id) return;
    const r = await call(`/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' });   // gone for good, not to the trash
    if (!r.ok && r.status !== 404) throw Object.assign(new Error(`Google Drive would not delete (${r.status})`), { status: r.status });
    ids.delete(name);
  }
  /** the id of this account's private folder: it is not the same in any other account, so it salts the names of what is kept here (net.mjs, sealed names). It is not sent anywhere. */
  async function account() {
    const r = await call('/drive/v3/files/appDataFolder?fields=id'); if (!r.ok) throw new Error(`Google Drive would not say whose folder this is (${r.status})`);
    const id = (await r.json()).id; if (!id) throw new Error('Google Drive gave no folder id'); return id;
  }
  return { list, get, putNew, del, account };
}
