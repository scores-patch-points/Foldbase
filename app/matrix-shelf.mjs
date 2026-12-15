// matrix-shelf.mjs: a person's own Matrix server as one shelf for sealed backups.
// Sign in with a Matrix account (any homeserver), keep locked bytes in one
// private room, read them back on any device signed into the same account.
// The server holds only ciphertext: names and bytes are sealed above by the
// engine's segmentCarrier, exactly like a mail folder or the relay box.
// One shelf among many, never the only one. Tested against a stand-in for the
// homeserver's calls (test/matrix-shelf.test.mjs), not against a live server.
//
// A route is written   matrix:<host>   The host is public (it names the server,
// it is no secret). Access needs the person to sign in on each device with the
// SAME Matrix account: membership is per account, so every signed-in device
// reads the same private room. The access token is kept for this tab only;
// the password is never kept.
//
// Underneath it is a binary block chain, not a pile of files. Every object is
// cut into fixed 1 MiB blocks; a block is named by its own SHA-256 and uploaded
// once no matter how many names hold it (the same sealed bytes, here or in any
// space on this shelf, cross the wire once). A manifest maps names to their
// block lists; the manifest is itself a content-addressed block, and the room
// state holds only its head hash. Every read re-hashes what it got: a block
// that is not what its hash says fails the read instead of returning quietly.
// Two tabs writing at once can each rewind the other's manifest entry; the
// loser is re-put on the next pass (the engine re-sends what a listing lacks),
// so the race heals instead of corrupting.
// Deletion on the server is a request, so the wipe, not delete, is what forgets.
const SHELF_ALIAS_LOCAL = 'foldbase-shelf';
export const SHELF_STATE_TYPE = 'social.foldbase.shelf';
const SHELF_ROOM_TYPE = 'social.foldbase.shelf_room';   // the account's own note of which room is its shelf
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

/** one private room PER ACCOUNT, found on any device signed into it, created on the first. Which room it is, is kept in the account's own data, which only that account can read.
 *  It is not named by an alias: an alias is one name for the whole server, so the first person to make one would be the only person on that server to have a shelf, and anyone
 *  could ask the server whether it exists. A shelf made the old way (under the server-wide name) is still used by the account that is a member of its room, and by no other. */
export async function ensureShelfRoom(account, fetcher = (...a) => globalThis.fetch(...a), { make = true } = {}) {   // make: false only looks, and answers '' when the account has no shelf
  const auth = { authorization: `Bearer ${account.token}` };
  const ask = async (path, opts = {}) => {
    const r = await fetcher(account.hs + path, { ...opts, headers: { ...auth, ...(opts.headers || {}) }, signal: AbortSignal.timeout(WAIT_MS) });
    if (r.status === 401) { forgetMatrixSession(new URL(account.hs).host); throw new Error('sign in to your Matrix server again'); }
    return r;
  };
  const refuse = async (r, what) => { const d = await r.json().catch(() => ({})); throw new Error(d.error || `${what} (${r.status})`); };
  const mine = `/_matrix/client/v3/user/${enc(account.userId)}/account_data/${enc(SHELF_ROOM_TYPE)}`;
  const kept = async () => {
    const r = await ask(mine);
    if (r.status === 404) return '';
    if (!r.ok) await refuse(r, 'the server would not say where the shelf is');   // never made a second one on a guess: what was kept in the first would seem gone
    return (await r.json().catch(() => ({}))).room_id || '';
  };
  const remember = async (id) => { const r = await ask(mine, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room_id: id }) }); if (!r.ok) await refuse(r, 'the server would not remember the shelf'); };
  const had = await kept(); if (had) return had;
  const server = account.userId.split(':').slice(1).join(':');
  const old = await ask(`/_matrix/client/v3/directory/room/${enc(`#${SHELF_ALIAS_LOCAL}:${server}`)}`);
  if (old.ok) {
    const id = (await old.json().catch(() => ({}))).room_id;
    const j = id ? await ask('/_matrix/client/v3/joined_rooms') : null;
    if (j && j.ok && ((await j.json().catch(() => ({}))).joined_rooms || []).includes(id)) { await remember(id); return id; }   // ours, from before; anybody else's is left alone
  } else if (old.status !== 404) await refuse(old, 'the server would not look up the shelf');
  if (!make) return '';
  const r = await ask('/_matrix/client/v3/createRoom', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Foldbase shelf (locked)', preset: ROOM_PRESET, visibility: 'private' }),
  });
  if (!r.ok) await refuse(r, 'the server would not make the shelf');
  const made = (await r.json().catch(() => ({}))).room_id;
  if (!made) throw new Error('the server made no room');
  await remember(made);
  return (await kept()) || made;   // two devices making one at once: both go on with the one the account kept
}

/** the person's own Matrix server as a shelf: list / get / create-only putNew.
 *  token() names the access token or null; the shelf is per account, shared by
 *  every device signed into it (membership is the account's, not the device's).
 *  Storage underneath is a binary block chain: fixed-size content-addressed
 *  blocks, one manifest, one head hash in room state. Reads verify every hash. */
export const BLOCK_BYTES = 1024 * 1024;   // fixed block size: every upload but the manifest's is exactly this, except a short tail
export function matrixCarrier({ hs, token, userId = null, fetcher = (...a) => globalThis.fetch(...a) } = {}) {
  const base = homeserverBase(hs);
  const host = new URL(base).host;
  let roomId = null, head = null;   // head: { mxc, sha } of the manifest, or null when never written
  async function call(path, opts = {}) {
    const t = await token();
    if (!t) throw new Error('sign in to your Matrix server again');
    const r = await fetcher(base + path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(WAIT_MS) });
    if (r.status === 401) { forgetMatrixSession(host); throw new Error('sign in to your Matrix server again'); }
    return r;
  }
  async function room(make = true) {
    if (roomId) return roomId;
    const me = userId || (await whoami({ hs: base, token: await token() }, fetcher))?.userId;
    if (!me) throw new Error('sign in to your Matrix server again');
    return (roomId = await ensureShelfRoom({ hs: base, userId: me, token: await token() }, fetcher, { make }));
  }
  async function readHead() {
    if (head !== undefined && head !== null) return head;
    const id = await room(false);   // reading never makes a shelf: an account that is only being searched is left as it was
    if (!id) return (head = null);
    const r = await call(`/_matrix/client/v3/rooms/${enc(id)}/state/${enc(SHELF_STATE_TYPE)}/`);
    if (r.status === 404) return (head = null);
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not read the shelf (${r.status})`); }
    const d = await r.json().catch(() => ({}));
    return (head = d && d.head && d.headSha ? { mxc: d.head, sha: d.headSha } : null);
  }
  async function download(mxc) {
    const m = /^mxc:\/\/([^/]+)\/(.+)$/.exec(mxc || '');
    if (!m) throw new Error('the shelf names something that is not there');
    // media is served to a token at /client/v1 (current servers), or openly at /media/v3 (older ones): the first that knows the file answers
    let r = await call(`/_matrix/client/v1/media/download/${m[1]}/${m[2]}`);
    if (r.status === 404) r = await call(`/_matrix/media/v3/download/${m[1]}/${m[2]}`);
    if (r.status === 404) return null;
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not read (${r.status})`); }
    return new Uint8Array(await r.arrayBuffer());
  }
  async function checkedDownload(mxc, sha) {
    const bytes = await download(mxc);
    if (!bytes) return null;
    if ((await sha256Hex(bytes)) !== sha) throw new Error('the shelf gave back bytes that are not what their hash says: refusing them');
    return bytes;
  }
  async function readManifest() {
    head = null; // another tab may have moved the head since: read fresh or lose its files
    const h = await readHead();
    if (!h) return { v: 2, files: {}, blocks: {} };
    const raw = await checkedDownload(h.mxc, h.sha);
    if (!raw) return { v: 2, files: {}, blocks: {} };   // head names nothing there: start over, the next put rebuilds it
    let m;
    try { m = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new Error('the shelf manifest does not open: refusing it'); }
    if (!m || typeof m !== 'object' || !m.files || typeof m.files !== 'object') throw new Error('the shelf manifest is not one: refusing it');
    return { v: 2, files: m.files, blocks: (m.blocks && typeof m.blocks === 'object') ? m.blocks : {} };
  }
  async function writeManifest(manifest) {
    const raw = te.encode(JSON.stringify({ v: 2, files: manifest.files, blocks: manifest.blocks }));
    const up = await call(`/_matrix/media/v3/upload?filename=${enc('foldbase-manifest')}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: raw });
    if (!up.ok) { const d = await up.json().catch(() => ({})); throw new Error(d.error || `the server would not save (${up.status})`); }
    const mxc = (await up.json()).content_uri;
    if (!mxc) throw new Error('the server saved but named nothing');
    const sha = await sha256Hex(raw);
    const id = await room();
    const r = await call(`/_matrix/client/v3/rooms/${enc(id)}/state/${enc(SHELF_STATE_TYPE)}/`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: 2, head: mxc, headSha: sha }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `the server would not write the shelf (${r.status})`); }
    head = { mxc, sha };
  }
  return {
    async list() { return Object.keys((await readManifest()).files); },
    async get(name) {
      const f = (await readManifest()).files[name];
      if (!f) return null;
      const parts = [];
      for (const b of f.chunks || []) {
        const bytes = await checkedDownload(b.mxc, b.sha);
        if (!bytes) throw new Error('the shelf lost a block it names: refusing a short read');
        parts.push(bytes);
      }
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { out.set(p, at); at += p.length; }
      if ((await sha256Hex(out)) !== f.whole) throw new Error('the shelf gave back an object that is not what its hash says: refusing it');
      return out;
    },
    async putNew(name, bytes) {
      const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
      const manifest = await readManifest();
      const whole = await sha256Hex(u8);
      const had = manifest.files[name];
      if (had) {
        if (had.whole === whole) return;   // the same bytes again: fine (200)
        throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 });
      }
      const chunks = [];
      for (let at = 0; at < u8.length || chunks.length === 0; at += BLOCK_BYTES) {
        const piece = u8.subarray(at, at + BLOCK_BYTES);
        const sha = await sha256Hex(piece);
        let mxc = manifest.blocks[sha];
        if (!mxc) {
          const up = await call(`/_matrix/media/v3/upload?filename=${enc(sha.slice(0, 16))}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: piece });
          if (!up.ok) { const d = await up.json().catch(() => ({})); throw new Error(d.error || `the server would not save (${up.status})`); }
          mxc = (await up.json()).content_uri;
          if (!mxc) throw new Error('the server saved but named nothing');
          manifest.blocks[sha] = mxc;
        }
        chunks.push({ mxc, sha });
      }
      manifest.files[name] = { chunks, whole, size: u8.length };
      await writeManifest(manifest);
    },
  };
}
