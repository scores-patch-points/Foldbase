// gshare.mjs: share a SEALED file through the person's own Google Drive.
//
// The file is sealed and locked with a password before it is made (the same sealed file as "Save a sealed file"), so Google holds only locked bytes. It is put in the person's own Drive and
// set to "anyone with the link can view", and the link goes to the recipient by one way and the password by another. The recipient opens it through a relay (pull.mjs), so Google sees the
// relay and not them. It needs the narrow `drive.file` permission, which lets this app touch only files it made itself, never the rest of the Drive. It uses the person's own app ID
// (google-setup-help.mjs), as everything Google here does.
//
// Nothing here has run against real Google: it is checked against a stand-in. Typed gap: Drive's wording and limits are read from Google's documentation.
const API = 'https://www.googleapis.com';
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS = 'https://accounts.google.com/gsi/client', WAIT_MS = 30000;
const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
export const savedToken = (id) => { try { const t = JSON.parse(store().getItem(`eodb-gshare-${id}`)); return t && t.until > Date.now() ? t.token : null; } catch (e) { return null; } };
export const forgetToken = (id) => { try { store().removeItem(`eodb-gshare-${id}`); } catch (e) { /* nothing kept */ } };
let loading = null;
const loadGoogle = () => (loading ||= new Promise((res, rej) => { if (globalThis.google?.accounts?.oauth2) return res(); const s = document.createElement('script'); s.src = GIS; s.onload = res; s.onerror = () => { loading = null; rej(Object.assign(new Error('Google\'s sign-in script did not load'), { code: 'no_script' })); }; document.head.appendChild(s); }));
export const prepare = () => loadGoogle();
export async function signIn(clientId) {
  await loadGoogle();
  return new Promise((res, rej) => {
    const c = globalThis.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE,
      callback: (r) => { if (r.error) return rej(Object.assign(new Error(r.error_description ? `${r.error}: ${r.error_description}` : r.error), { code: r.error })); store().setItem(`eodb-gshare-${clientId}`, JSON.stringify({ token: r.access_token, until: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 })); res(r.access_token); },
      error_callback: (e) => rej(new Error(e.type === 'popup_closed' ? 'The Google window was closed' : e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window: allow pop-ups and try again' : e.message || e.type)) });
    c.requestAccessToken();
  });
}

async function call(token, path, opts = {}, api = API) {
  const r = await fetch(api + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(WAIT_MS) });
  if (!r.ok) { let body = ''; try { body = await r.text(); } catch (e) { /* none */ } throw Object.assign(new Error(`Google Drive answered ${r.status}`), { status: r.status, body }); }
  return r;
}
/** put the sealed bytes in the person's Drive, and let anyone with the link view them. Returns { id, link } (link is the one a person copies from Drive). */
export async function share({ token, name, bytes, api = API }) {
  const edge = `eodb${[...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16)).join('')}`;
  const body = new Blob([`--${edge}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'application/octet-stream' })}\r\n--${edge}\r\ncontent-type: application/octet-stream\r\n\r\n`, bytes, `\r\n--${edge}--`]);
  const made = await (await call(token, '/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body }, api)).json();
  try { await call(token, `/drive/v3/files/${encodeURIComponent(made.id)}/permissions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }) }, api); }
  catch (e) { try { await call(token, `/drive/v3/files/${encodeURIComponent(made.id)}`, { method: 'DELETE' }, api); } catch (x) { /* it stays private: the person can delete it from Drive */ } throw e; }   // not shared means not left behind
  return { id: made.id, link: made.webViewLink || `https://drive.google.com/file/d/${made.id}/view` };
}
/** stop sharing: the file is deleted from the person's Drive (copies already downloaded stay with whoever has them) */
export async function stop({ token, id, api = API }) { try { await call(token, `/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' }, api); } catch (e) { if (e.status !== 404) throw e; } }

// the shares this device made, so they can be stopped later
const KEY = 'eodb-gshares';
export function shares() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
export function remember(entry) { const all = [entry, ...shares().filter((x) => x.id !== entry.id)].slice(0, 50); try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* not kept */ } return all; }
export function forget(id) { const all = shares().filter((x) => x.id !== id); try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* not kept */ } return all; }
