// drive-html.mjs: Foldbase.html in the person's own Drive: the one-file app (portable/bundle.mjs) with their data inside it, sealed under a code that is
// never in the file or in Drive (portable/phr.mjs, a recovery key). One file, written over; found again by a mark only this app's Google project can see.
// Read and written with drive.file at most. Also used by the desktop app's main process, which holds the sign-in there.
export const NAME = 'Foldbase.html';
// typed gaps: the most data put in the file, how long after the last upload a change is sent, and how often a change is looked for. Chosen, not measured.
export const MAX_DATA = 30 * 1024 * 1024, BETWEEN_MS = 10 * 60_000, LOOK_MS = 60_000;
/** should the file be written again? After a change to the data, and after a new version of the app, so the file is never left on an old one. `has` is what was last sent
 *  { saved: entries, app: version, at }, `now` what there is; never sooner than BETWEEN_MS after the last try. */
export const due = (has, now, tried = 0) => !!has && (now.entries !== has.saved || (!!now.app && now.app !== has.app)) && now.at - Math.max(has.at || 0, tried) >= BETWEEN_MS;
export const FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OPEN = '<script type="text/plain" id="eodb-phr">', AT = '<script id="eodb-loader">';
export const isFileId = (s) => /^[A-Za-z0-9_-]{10,200}$/.test(String(s || ''));   // regex-ok: a Drive file id

const b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 30000) t += btoa(String.fromCharCode.apply(null, u.subarray(i, i + 30000))); return t; };   // 30000: whole threes, so the pieces join
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** the app's bytes and the sealed data -> the file's bytes. The app part is unchanged, so its version is the same with or without data */
export function withData(app, phr) {
  const html = new TextDecoder().decode(app), at = html.indexOf(AT);
  if (at < 0) throw new Error('That is not the one-file app.');
  return new TextEncoder().encode(html.slice(0, at) + OPEN + b64(phr) + '</script>' + html.slice(at));
}
/** the sealed data in a Foldbase.html, or null */
export function dataIn(html) {
  const s = typeof html === 'string' ? html : new TextDecoder().decode(html), at = s.indexOf(OPEN);
  if (at < 0) return null;
  const end = s.indexOf('</script>', at); if (end < 0) return null;
  try { return unb64(s.slice(at + OPEN.length, end)); } catch { return null; }
}
/** is this the one-file app with data in it? What the desktop app checks before it sends a page's bytes to Drive */
export function isAppFile(bytes) {
  const s = new TextDecoder().decode(bytes);
  return s.startsWith('<!doctype html>') && s.includes('<title>Foldbase</title>') && s.includes('<script type="application/json" id="eodb-app">') && s.includes(AT) && !!dataIn(s);
}
/** what Google's Drive appends to the Open URL: { id } of the file to open, or null */
export function driveState(search) {
  try { const s = JSON.parse(new URLSearchParams(search).get('state') || ''); return s && s.action === 'open' && Array.isArray(s.ids) && isFileId(s.ids[0]) ? { id: s.ids[0] } : null; } catch { return null; }
}

const said = async (r, what) => Object.assign(new Error(`Google Drive would not ${what} (${r.status}).`), { code: r.status === 401 ? 'signed-out' : undefined });
/** the calls. `token()` the current sign-in; `api` and `fetcher` for tests */
export function driveFile({ token, api = 'https://www.googleapis.com', fetcher = (...a) => fetch(...a) }) {
  const call = async (url, init = {}) => fetcher(url, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(300_000) });
  async function find() {
    const q = new URLSearchParams({ q: "appProperties has { key='foldbase' and value='html' } and 'me' in owners and trashed=false", fields: 'files(id)', orderBy: 'modifiedTime desc', pageSize: '1' });
    const r = await call(`${api}/drive/v3/files?${q}`); if (!r.ok) throw await said(r, 'look');
    return ((await r.json()).files || [])[0]?.id || null;
  }
  async function send(id, bytes) {
    const start = await call(`${api}/upload/drive/v3/files${id ? '/' + id : ''}?uploadType=resumable&fields=id`, { method: id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json; charset=utf-8', 'x-upload-content-type': 'text/html' }, body: JSON.stringify(id ? {} : { name: NAME, mimeType: 'text/html', appProperties: { foldbase: 'html' } }) });
    if (id && start.status === 404) return null;
    if (!start.ok) throw await said(start, 'take the file');
    const to = start.headers.get('location'); if (!to || !to.startsWith(api + '/')) throw new Error('Google Drive did not say where to send the file.');
    const r = await call(to, { method: 'PUT', headers: { 'content-type': 'text/html' }, body: bytes }); if (!r.ok) throw await said(r, 'keep the file');
    return (await r.json()).id;
  }
  return {
    find,
    /** write over the one file, or make it: -> its id */
    async write(bytes, known = null) {
      let id = isFileId(known) ? known : await find();
      if (id) { const done = await send(id, bytes); if (done) return done; id = await find(); }   // the one known is gone: another, or a new one
      return (id && await send(id, bytes)) || send(null, bytes);
    },
    async read(id) {
      if (!isFileId(id)) throw new Error('That is not a Drive file.');
      // only their own: a file someone else shared can carry anything
      const whose = await call(`${api}/drive/v3/files/${id}?fields=ownedByMe`); if (!whose.ok) throw await said(whose, 'give the file');
      if ((await whose.json()).ownedByMe !== true) throw new Error('That file is not yours. Not opened.');
      const r = await call(`${api}/drive/v3/files/${id}?alt=media`); if (!r.ok) throw await said(r, 'give the file');
      return r.text();
    },
  };
}
