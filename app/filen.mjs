// filen.mjs: a small client for Filen (filen.io), for keeping sealed objects in one folder of the person's own account. Runs the same in a browser, in
// their Cloudflare Worker and in Node, with nothing but WebCrypto and fetch.
//
// The request shapes and the encryption formats are taken from Filen's TypeScript SDK (@filen/sdk 0.4.2, © Filen Cloud Dienste, AGPL-3.0,
// https://github.com/FilenCloudDienste/filen-sdk-ts). This file is therefore under the AGPL-3.0: see vendor/filen/LICENSE and vendor/filen/NOTICE.md.
//
// The password is used once, on the person's own device, to make a session (an API key and the account's encryption keys). The password is not kept and
// is not sent anywhere but as Filen's own derived sign-in value. The session still opens the WHOLE Filen account, so it is treated like the password.
// Typed gaps: only sign-in version 2 (the version Filen's SDK registers new accounts with) is supported; others are refused by name.

const te = new TextEncoder(), td = new TextDecoder();
export const FILEN = { gateway: 'https://gateway.filen.io', ingest: 'https://ingest.filen.io', egest: 'https://egest.filen.io' };
const CHUNK = 1024 * 1024;   // Filen's chunk size
const FOLDER = 'foldbase';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => LETTERS[x % LETTERS.length]).join('');
const digest = async (kind, data) => hex(await crypto.subtle.digest(kind, typeof data === 'string' ? te.encode(data) : data));
export const nameHash = async (name) => digest('SHA-1', await digest('SHA-512', name.toLowerCase()));

async function pbkdf2(password, salt, iterations, bits) {
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt: te.encode(salt), iterations }, key, bits));
}
const aes = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

/** names and details: "002" + 12-letter iv + base64(AES-GCM) */
export async function sealText(text, key) {
  const iv = random(12), k = await aes(await pbkdf2(key, key, 1, 256), 'encrypt');
  return `002${iv}${b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: te.encode(iv) }, k, te.encode(text))))}`;
}
export async function openText(sealed, key) {
  if (!String(sealed).startsWith('002')) throw new Error('an older Filen format this client does not read');
  const k = await aes(await pbkdf2(key, key, 1, 256), 'decrypt');
  return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: te.encode(sealed.slice(3, 15)) }, k, unb64(sealed.slice(15))));
}
const openJson = async (sealed, keys) => { for (const k of keys) { try { return JSON.parse(await openText(sealed, k)); } catch { /* another key */ } } return null; };

/** file bytes: 12-byte iv, then AES-GCM under the file's own 32-letter key */
async function sealChunk(bytes, key) {
  const iv = te.encode(random(12)), out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(te.encode(key), 'encrypt'), bytes));
  const all = new Uint8Array(12 + out.length); all.set(iv); all.set(out, 12);
  return all;
}
const openChunk = async (bytes, key) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await aes(te.encode(key), 'decrypt'), bytes.subarray(12)));

const SAYS = { wrong_password: 'Filen refused that email and password.', email_or_password_wrong: 'Filen refused that email and password.', enter_2fa: 'Enter the 6-digit code from your authenticator app.', wrong_2fa: 'That 6-digit code was not accepted.', api_key_not_found: 'Filen signed this connection out. Connect Filen again.', not_enough_storage: 'Your Filen storage is full.' };
async function answer(r, what) {
  const j = await r.json().catch(() => null);
  if (!j) throw new Error(`Filen: ${what} failed (${r.status}).`);
  if (j.status === false) throw Object.assign(new Error(SAYS[j.code] || `Filen: ${j.message || j.code || `${what} failed`}`), { code: j.code });
  return j.data;
}
function api(fetcher, urls, apiKey) {
  return async (endpoint, data) => {
    const headers = { Authorization: `Bearer ${apiKey || 'anonymous'}`, Accept: 'application/json' };
    if (data === undefined) return answer(await fetcher(urls.gateway + endpoint, { headers }), endpoint);
    const body = JSON.stringify(data);
    return answer(await fetcher(urls.gateway + endpoint, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Checksum: await digest('SHA-512', body) }, body }), endpoint);
  };
}

/** sign in once, on the person's own device -> the session to keep. Nothing in it is the password. */
export async function filenLogin({ email, password, code = '' }, { fetcher = (...a) => fetch(...a), urls = FILEN } = {}) {
  if (!String(email || '').trim() || !password) throw new Error('Enter your Filen email and password.');
  const anon = api(fetcher, urls), who = String(email).trim();
  const info = await anon('/v3/auth/info', { email: who });
  if (info.authVersion !== 2) throw new Error(`This Filen account uses sign-in version ${info.authVersion}, which Foldbase cannot do yet.`);
  const derived = hex(await pbkdf2(password, info.salt, 200_000, 512));
  const master = derived.slice(0, 64), proof = await digest('SHA-512', derived.slice(64));
  const { apiKey } = await anon('/v3/login', { email: who, password: proof, twoFactorCode: String(code).trim() || 'XXXXXX', authVersion: 2 });
  const call = api(fetcher, urls, apiKey), keys = [master];
  // as every Filen client does at sign-in: offer this key, receive all the account's keys (older ones open things saved before a password change)
  const back = await call('/v3/user/masterKeys', { masterKeys: await sealText(master, master) });
  try { for (const k of (await openText(back.keys, master)).split('|')) if (k && !keys.includes(k)) keys.push(k); } catch { /* only this key */ }
  return { apiKey, masterKeys: [...keys.filter((k) => k !== master), master] };   // the newest key last: it is the one new things are sealed under
}

/** one folder of the account as a plain object store: put / get / del / list by name */
export function filenFolder(session, { fetcher = (...a) => fetch(...a), urls = FILEN, fresh = 15000, folderName = FOLDER, remember = true } = {}) {   // `remember: false` for a folder of large files: a million names are not kept
  const call = api(fetcher, urls, session.apiKey), keys = [...session.masterKeys].reverse(), master = session.masterKeys.at(-1);
  let folder = null, files = new Map(), listedAt = 0, listed = new Set();
  const known = new Map();   // uuid -> name, so a listing opens each file's details once

  async function home() {
    if (folder) return folder;
    const base = (await call('/v3/user/baseFolder')).uuid;
    for (const f of (await call('/v3/dir/content', { uuid: base, foldersOnly: true })).folders) {
      if (f.parent === base && (await openJson(f.name, keys))?.name === folderName) return (folder = f.uuid);
    }
    const made = await call('/v3/dir/create', { uuid: crypto.randomUUID(), name: await sealText(JSON.stringify({ name: folderName }), master), nameHashed: await nameHash(folderName), parent: base });
    return (folder = made.uuid);
  }
  async function list() {
    if (listedAt && Date.now() - listedAt < fresh) return [...listed];
    const found = new Set();
    for (const u of (await call('/v3/dir/content', { uuid: await home() })).uploads) {
      if (!known.has(u.uuid)) { const m = await openJson(u.metadata, keys); if (m?.name) known.set(u.uuid, m.name); }
      if (known.has(u.uuid)) found.add(known.get(u.uuid));
    }
    listedAt = Date.now();
    return [...(listed = found)];
  }
  /** one file by name, without opening every other file's details (a Worker has little processor time) */
  async function find(name) {
    if (files.has(name)) return files.get(name);
    const had = await call('/v3/file/exists', { parent: await home(), nameHashed: await nameHash(name) });
    if (!had.exists) return null;
    const info = await call('/v3/file', { uuid: had.uuid }), m = await openJson(info.metadata, keys);
    if (m?.name !== name || info.trash) return null;
    const f = { uuid: had.uuid, bucket: info.bucket, region: info.region, chunks: Math.ceil(Number(m.size) / CHUNK), key: m.key };
    if (remember) files.set(name, f);
    return f;
  }

  /** the bytes, or null when there is no such object */
  async function get(name) {
    const f = await find(name);
    if (!f) return null;
    const parts = [];
    for (let i = 0; i < f.chunks; i++) {
      const r = await fetcher(`${urls.egest}/${f.region}/${f.bucket}/${f.uuid}/${i}`);
      if (!r.ok) throw new Error(`Filen: reading failed (${r.status}).`);
      parts.push(await openChunk(new Uint8Array(await r.arrayBuffer()), f.key));
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0);
    return out;
  }
  async function put(name, bytes) {
    const parent = await home(), uuid = crypto.randomUUID(), key = random(32), uploadKey = random(32), chunks = Math.ceil(bytes.length / CHUNK);
    let at = {};
    for (let index = 0; index < chunks; index++) {
      const body = await sealChunk(bytes.subarray(index * CHUNK, (index + 1) * CHUNK), key);
      const params = { uuid, index: String(index), parent, uploadKey, hash: await digest('SHA-512', body) };
      at = await answer(await fetcher(`${urls.ingest}/v3/upload?${new URLSearchParams(params)}`, { method: 'POST', headers: { Authorization: `Bearer ${session.apiKey}`, Checksum: await digest('SHA-512', JSON.stringify(params)) }, body }), 'saving');
    }
    const about = { uuid, name: await sealText(name, key), nameHashed: await nameHash(name), size: await sealText(String(bytes.length), key), mime: await sealText('application/octet-stream', key),
      metadata: await sealText(JSON.stringify({ name, size: bytes.length, mime: 'application/octet-stream', key, lastModified: Date.now() }), master), version: 2 };
    if (chunks) await call('/v3/upload/done', { ...about, chunks, rm: random(32), uploadKey });
    else await call('/v3/upload/empty', { ...about, parent });
    if (remember) files.set(name, { uuid, bucket: at.bucket, region: at.region, chunks, key }); if (remember) { known.set(uuid, name); listed.add(name); }
  }
  /** only ever a file this client put in its own folder. True when there was one: the same name put twice may be there twice */
  async function del(name) {
    const f = await find(name);
    if (!f) return;
    await call('/v3/file/delete/permanent', { uuid: f.uuid });
    files.delete(name); known.delete(f.uuid); listed.delete(name); return true;
  }
  return { get, put, del, list };
}

/** the same folder as a route for a space: list / get / create-only put */
export function filenCarrier(session, opts) {
  const f = filenFolder(session, opts), file = (name) => `route-${encodeURIComponent(name)}`;   // not 'sync-': the person's cloud uses that for what it keeps here
  return {
    list: async () => (await f.list()).filter((n) => n.startsWith('route-')).map((n) => decodeURIComponent(n.slice(6))),
    get: (name) => f.get(file(name)),
    del: (name) => f.del(file(name)),
    async putNew(name, bytes) {
      const had = await f.get(file(name));
      if (had) { if (had.length === bytes.length && had.every((x, i) => x === bytes[i])) return; throw Object.assign(new Error(`${name} exists with different bytes; carriers never overwrite`), { status: 409 }); }
      await f.put(file(name), bytes);
    },
  };
}

/** the Filen connection a space holds (its maker's newest word wins; an empty one means disconnected). Every device of the space can read it. A linked
 *  device's or unverified entry does not count: it would choose whose account the others send to. */
export function filenSession(entries) {
  let json = '';
  for (const e of entries) if (e.op === 'filen=' && e.ok !== false && !String(e.writer || '').startsWith('guest.')) json = String(e.body.json || '');
  try { const s = JSON.parse(json); return s && typeof s.apiKey === 'string' && Array.isArray(s.masterKeys) && s.masterKeys.length ? s : null; } catch { return null; }
}

/** a route that finds its connection in the space itself, so no secret is ever part of the route or of a share link */
export function filenRoute(entries, opts) {
  let carrier = null, was = '';
  const now = () => {
    const s = filenSession(entries());
    if (!s) throw new Error('connect Filen again: this device has no sign-in for it yet');
    if (s.apiKey !== was) { carrier = filenCarrier(s, opts); was = s.apiKey; }
    return carrier;
  };
  return { list: async () => now().list(), get: async (name) => now().get(name), putNew: async (name, bytes) => now().putNew(name, bytes) };
}
