// matrix-shelf.mjs: a person's own Matrix server as one shelf for sealed backups.
// Sign in with a Matrix account (any homeserver), keep locked bytes in one
// private room, read them back on any device signed into the same account.
// The server holds only ciphertext: names and bytes are sealed above by the
// engine's segmentCarrier, exactly like the Gmail label or the relay box.
// One shelf among many, never the only one. Tested against a stand-in for the
// homeserver's calls (test/matrix-shelf.test.mjs), not against a live server.
//
// A route is written   matrix:<host>   The host is public (it names the server,
// it is no secret). Access needs the person to sign in on each device with the
// SAME Matrix account: membership is per account, so every signed-in device
// reads the same private room. The access token is kept for this tab only;
// the password is never kept. Matrix has no create-only put-by-name, so the
// shelf keeps a name→{mxc,sha256} index in the room state and enforces
// create-only itself (same bytes back: fine; different bytes: 409, carriers
// never overwrite). Deletion on the server is a request (redact + best effort),
// so the wipe, not delete, is what forgets.
const SHELF_ALIAS_LOCAL = 'foldbase-shelf';
export const SHELF_STATE_TYPE = 'social.foldbase.shelf';
const WAIT_MS = 30000;
export const ROOM_PRESET = 'private_chat';

const enc = encodeURIComponent;
const te = new TextEncoder();

/** a bare name becomes an https origin; only a localhost address may be http.
 *  No homeserver is named or preferred: the person types theirs. */
export function homeserverBase(input) {
  let s = String(input ?? '').trim().replace(/\/+$/, '');
  if (!s) throw new Error('name a homeserver');
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('that is not a web address'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol === 'http:' && !local) throw new Error('a homeserver is reached over https');
  if (!u.hostname.includes('.') && !local) throw new Error('name a homeserver');
  return u.origin;
}

async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- staying signed in for this tab only (the password is never kept) ----
const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
const slotKey = (host) => `eodb-matrix-${host}`;
export function saveMatrixSession(host, sess) { try { store().setItem(slotKey(host), JSON.stringify(sess)); } catch (e) { /* nothing kept */ } }
export function matrixSession(host) { try { const s = JSON.parse(store().getItem(slotKey(host))); return s && s.token ? s : null; } catch (e) { return null; } }
export function forgetMatrixSession(host) { try { store().removeItem(slotKey(host)); } catch (e) { /* nothing kept */ } }

/** password login: the homeserver's own error is what the person reads on failure. */
export async function login({ hs, user, password, deviceName = 'Foldbase (this tab)', fetcher = (...a) => globalThis.fetch(...a) } = {}) {
  const base = homeserverBase(hs);
  const u = String(user ?? '').trim().replace(/^@/, '');
  if (!u) throw new Error('name a Matrix id');
  if (!password) throw new Error('enter the password for that account');
  const r = await fetcher(`${base}/_matrix/client/v3/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'm.login.password', identifier: { type: 'm.id.user', user: u }, password, initial_device_display_name: deviceName }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `the server refused the sign-in (${r.status})`);
  if (!d.access_token || !d.user_id) throw new Error('the server signed in but gave no token');
  return { hs: base, host: new URL(base).host, userId: d.user_id, token: d.access_token, deviceId: d.device_id || '' };
}

/** is this tab's session still good (a stale or revoked token is common: signed out elsewhere, server wiped)? */
export async function whoami(account, fetcher = (...a) => globalThis.fetch(...a)) {
  const r = await fetcher(`${account.hs}/_matrix/client/v3/account/whoami`, {
    headers: { authorization: `Bearer ${account.token}` }, signal: AbortSignal.timeout(WAIT_MS),
  });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  return { userId: d.user_id || account.userId, hs: account.hs, deviceId: d.device_id || account.deviceId || '' };
}

/** one private room per server, found by alias on any device, created on the first. */
export async function ensureShelfRoom(account, fetcher = (...a) => globalThis.fetch(...a)) {
  const server = account.userId.split(':').slice(1).join(':');
  const alias = `#${SHELF_ALIAS_LOCAL}:${server}`;
  let r = await fetcher(`${account.hs}/_matrix/client/v3/directory/room/${enc(alias)}`, {
    headers: { authorization: `Bearer ${account.token}` }, signal: AbortSignal.timeout(WAIT_MS),
  });
  if (r.ok) {
    const d = await r.json().catch(() => ({}));
    if (d.room_id) return d.room_id;
  } else if (r.status !== 404) {
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { forgetMatrixSession(new URL(account.hs).host); throw new Error('sign in to your Matrix server again'); }
    throw new Error(d.error || `the server would not look up the shelf (${r.status})`);
  }
  r = await fetcher(`${account.hs}/_matrix/client/v3/createRoom`, {
    method: 'POST', headers: { authorization: `Bearer ${account.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Foldbase shelf (locked)', room_alias_name: SHELF_ALIAS_LOCAL, preset: ROOM_PRESET, visibility: 'private' }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) { forgetMatrixSession(new URL(account.hs).host); throw new Error('sign in to your Matrix server again'); }
    throw new Error(d.error || `the server would not make the shelf (${r.status})`);
  }
  if (!d.room_id) throw new Error('the server made no room');
  return d.room_id;
}

/** the person's own Matrix server as a shelf: list / get / create-only putNew.
 *  token() names the access token or null; the shelf is per account, shared by
 *  every device signed into it (membership is the account's, not the device's). */
export function matrixCarrier({ hs, token, userId = null, fetcher = (...a) => globalThis.fetch(...a) } = {}) {
  const base = homeserverBase(hs);
  const host = new URL(base).host;
  let roomId = null, index = null;
  async function call(path, opts = {}) {
    const t = await token();
    if (!t) throw new Error('sign in to your Matrix server again');
    const r = await fetcher(base + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
    if (r.status === 401) { forgetMatrixSession(host); throw new Error('sign in to your Matrix server again'); }
    return r;
  }
  async function room() {
    if (roomId) return roomId;
    const me = userId || (await whoami({ hs: base, token: await token() }, fetcher))?.userId;
    if (!me) throw new Error('sign in to your Matrix server again');
    return (roomId = await ensureShelfRoom({ hs: base, userId: me, token: await token() }, fetcher));
  }
  async function readIndex() {
    if (index) return index;
    const id = await room();
    const r = await call(`/_matrix/client/v3/rooms/${enc(id)}/state/${enc(SHELF_STATE_TYPE)}/`);
    if (r.status === 404) return (index = { v: 1, files: {} });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not read the shelf (${r.status})`); }
    const d = await r.json().catch(() => ({}));
    return (index = d && typeof d === 'object' && d.files && typeof d.files === 'object' ? { v: 1, files: d.files } : { v: 1, files: {} });
  }
  async function writeIndex(idx) {
    const id = await room();
    const r = await call(`/_matrix/client/v3/rooms/${enc(id)}/state/${enc(SHELF_STATE_TYPE)}/`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: 1, files: idx.files }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not write the shelf (${r.status})`); }
    index = idx;
  }
  return {
    async list() { return Object.keys((await readIndex()).files); },
    async get(name) {
      const f = (await readIndex()).files[name];
      if (!f) return null;
      const m = /^mxc:\/\/([^/]+)\/(.+)$/.exec(f.mxc || '');
      if (!m) throw new Error('the shelf names something that is not there');
      const r = await call(`/_matrix/media/v3/download/${m[1]}/${m[2]}`);
      if (r.status === 404) return null;
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not read (${r.status})`); }
      return new Uint8Array(await r.arrayBuffer());
    },
    async putNew(name, bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
      index = null; // another tab may have written since: read fresh or lose its entries
      const idx = await readIndex();
      const sha = await sha256Hex(u8);
      const had = idx.files[name];
      if (had) {
        if (had.sha256 === sha) return;   // the same bytes again: fine (200)
        throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 });
      }
      const up = await call(`/_matrix/media/v3/upload?filename=${enc('foldbase')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: u8 });
      if (!up.ok) { const d = await up.json().catch(() => ({})); throw new Error(d.error || `the server would not save (${up.status})`); }
      const mxc = (await up.json()).content_uri;
      if (!mxc) throw new Error('the server saved but named nothing');
      idx.files[name] = { mxc, sha256: sha };
      await writeIndex(idx);
    },
  };
}
