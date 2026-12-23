// bulk-places.mjs: the storage a person owns, as somewhere a large file's pieces can live. One adapter for each kind, all with the same few calls, and all of them made from the carriers that were already here:
// Dropbox and an S3 bucket (inbox-storage.mjs), a WebDAV folder such as a NAS (webdav-carrier.mjs), Google Drive (gdrive.mjs), Filen (filen.mjs), the person's own server (bulk-store.mjs), and this device.
//   put(tag, i, bytes, { signal })   one piece. Putting it again is fine: it holds the same bytes
//   get(tag, i)                      the piece, or null
//   have(tag)                        the pieces that are there, as runs [[from, to], ...], or null where asking costs more than it is worth
//   drop(tag)                        take all of one file's pieces away
//   free()                           what it can still take, or null when it cannot say
// `tag` is the file's name at that place (bulk-lane.mjs): 32 hex. In every place large files have a folder or a prefix of their own, so that the list the small lane asks for at each pass never grows with them.
// A RELAY, A MAILBOX WITHOUT A LARGE-FILE FOLDER, A MAIL FOLDER, A PUBLIC NETWORK AND ANOTHER PERSON'S DEVICE HAVE NO ADAPTER HERE, and so there is no way to name one as a place for a large file.
import { openStorage } from './inbox-storage.mjs';
import { webdavCarrier } from './webdav-carrier.mjs';
import { driveCarrier } from './gdrive.mjs';
import { filenFolder } from './filen.mjs';
import { LANES } from './limits.mjs';

const FOLDER = 'foldbase-big';
/** kind -> what it is called on screen */
export const KINDS = Object.freeze({ dropbox: 'Dropbox', gdrive: 'Google Drive', s3: 'Your bucket', webdav: 'Your network folder', filen: 'Filen', server: 'Your server', device: 'A device' });
export const isKind = (k) => Object.hasOwn(KINDS, k);

/** numbers, in any order, as runs */
export function runs(numbers) {
  const out = []; for (const n of [...numbers].sort((a, b) => a - b)) { const last = out.at(-1); if (last && n <= last[1] + 1) last[1] = Math.max(last[1], n); else out.push([n, n]); }
  return out;
}
const number = (s) => { const n = Number(s); return s !== '' && Number.isSafeInteger(n) && n >= 0 ? n : null; };
const missing = (e) => e && e.status === 404;
// only a send is ever stopped half way, and one is sent at a time (bulk-lane.mjs), so the signal of the send under way is the one a request with a body is given
const stoppable = (fetcher) => { let signal = null; return { fetch: (u, init = {}) => fetcher(u, signal && init.body instanceof Uint8Array ? { ...init, signal } : init), async under(s, work) { signal = s || null; try { return await work(); } finally { signal = null; } } }; };

const MAKE = {
  dropbox: (c, o) => folderOf({ ...c, kind: 'dropbox' }, o, true),
  s3: (c, o) => folderOf({ ...c, kind: 's3' }, o, false),
  webdav(c, { fetcher }) {
    const root = String(c.url).replace(/\/*$/, '/'), made = new Set();   // regex-ok: a closing slash
    const auth = () => ({ user: c.user, password: c.password }), at = (tag) => webdavCarrier(`${root}${FOLDER}/${tag}/`, { auth }), headers = { authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${c.user}:${c.password}`)))}` };
    webdavCarrier(root);   // throws for an address it would not reach (plain http off this computer, a password in the address)
    const folders = async (tag) => { for (const p of [`${FOLDER}/`, `${FOLDER}/${tag}/`]) if (!made.has(p)) { const r = await fetcher(root + p, { method: 'MKCOL', headers, redirect: 'error' }); if (!r.ok && r.status !== 405) throw Object.assign(new Error('the folder could not be made there'), { status: r.status }); made.add(p); } };
    return {
      async put(tag, i, bytes) { await folders(tag); try { await at(tag).putNew(String(i), bytes); } catch (e) { if (e.status !== 409) throw e; } },
      get: (tag, i) => at(tag).get(String(i)),
      have: async (tag) => runs((await at(tag).list()).map(number).filter((n) => n !== null)),
      async drop(tag) { const r = await fetcher(`${root}${FOLDER}/${tag}/`, { method: 'DELETE', headers, redirect: 'error' }); if (!r.ok && r.status !== 404) throw Object.assign(new Error('it could not be removed there'), { status: r.status }); made.delete(`${FOLDER}/${tag}/`); },
    };
  },
  gdrive(c, { fetcher, drive }) {
    const { big } = drive || driveCarrier(c.client, { fetcher });
    return {
      put: (tag, i, bytes, o) => big.put(`${tag}-${i}`, bytes, o), get: (tag, i) => big.get(`${tag}-${i}`), drop: (tag) => big.drop(`${tag}-`),
      have: async (tag) => runs((await big.list(`${tag}-`)).map((n) => number(n.slice(tag.length + 1))).filter((n) => n !== null)),
    };
  },
  filen(c, { fetcher, urls }) {
    const f = filenFolder(c, { fetcher, folderName: FOLDER, remember: false, ...(urls ? { urls } : {}) });
    // there a list is of every file in the folder, each opened with a key: not asked for (have() says null). Removing one file goes piece by piece, as far as there are any
    return { put: (tag, i, bytes) => f.put(`${tag}-${i}`, bytes), get: (tag, i) => f.get(`${tag}-${i}`), have: async () => null, async drop(tag, count) { for (let i = 0; i < count; i++) for (let again = 0; again < 8 && await f.del(`${tag}-${i}`); again++); } };
  },
  // the person's own always-on computer: mailbox.mjs --big, spoken to with its token
  server(c, { fetcher }) {
    const root = `${String(c.url).replace(/\/+$/, '')}/v1/big`, auth = { authorization: `Bearer ${c.token}` };   // regex-ok: a closing slash
    const ask = async (path, init = {}) => { const r = await fetcher(root + path, { ...init, headers: auth, cache: 'no-store' }); if (!r.ok && r.status !== 404 && r.status !== 409) throw Object.assign(new Error(r.status === 401 ? 'the token was refused' : r.status === 507 ? 'its disk is full' : `it answered with error ${r.status}`), { status: r.status }); return r; };
    return {
      async put(tag, i, bytes, { signal } = {}) { const r = await ask(`/${tag}/${i}`, { method: 'PUT', body: bytes, signal }); if (r.status === 404) throw Object.assign(new Error('this server does not keep large files: start it with --big and a folder'), { status: 403 }); },
      async get(tag, i) { const r = await ask(`/${tag}/${i}`); return r.status === 404 ? null : new Uint8Array(await r.arrayBuffer()); },
      async have(tag) { const r = await ask(`/${tag}`); return r.status === 404 ? [] : (await r.json()).have; },
      async drop(tag) { await ask(`/${tag}`, { method: 'DELETE' }); },
      async free() { const r = await ask(''); if (r.status === 404) throw Object.assign(new Error('this server does not keep large files: start it with --big and a folder'), { status: 403 }); return (await r.json()).free; },
    };
  },
  device: (c, { folder }) => deviceFolder(folder),
};
/** Dropbox and S3: the same calls, on names with the file's tag as a folder */
function folderOf(config, { fetcher, urls }, whole) {
  const f = stoppable(fetcher), s = openStorage(config, f.fetch, urls, FOLDER);
  return {
    put: (tag, i, bytes, { signal } = {}) => f.under(signal, () => s.put(`${tag}/${i}`, bytes)),
    async get(tag, i) { try { return await s.get(`${tag}/${i}`); } catch (e) { if (missing(e)) return null; throw e; } },
    have: async (tag) => runs((await s.list(`${tag}/`)).map((n) => number(n.slice(tag.length + 1))).filter((n) => n !== null)),
    async drop(tag) { if (whole) return s.del(tag); for (const n of await s.list(`${tag}/`)) await s.del(n); },
  };
}
/** the browser's own private folder for this app (or a folder the person picked), as a place: `root()` gives a directory handle. Files here stay on disk and are never loaded with the space, as its small files are */
export function deviceFolder(root) {
  const PER = 1000, dirs = new Map();   // the last few folders used, so a piece does not walk from the top
  const dir = async (tag, i, create) => { const k = `${tag}/${Math.floor(i / PER)}`; if (dirs.has(k)) return dirs.get(k); const d = await (await (await root()).getDirectoryHandle(tag, { create })).getDirectoryHandle(String(Math.floor(i / PER)), { create }); if (dirs.size > 8) dirs.clear(); dirs.set(k, d); return d; };
  const none = (e) => e && e.name === 'NotFoundError';
  const room = async () => { try { const e = await globalThis.navigator.storage.estimate(); return Math.max(0, e.quota - e.usage - Math.min(LANES.keepFree, e.quota / 10)); } catch (e) { return null; } };
  let left = null, since = 0;
  return {
    async put(tag, i, bytes) {
      if (left === null || since++ % 64 === 0) left = await room();
      if (left !== null && (left -= bytes.length) < 0) { left = null; throw Object.assign(new Error('this device is full'), { status: 507 }); }
      const w = await (await (await dir(tag, i, true)).getFileHandle(String(i), { create: true })).createWritable();
      try { await w.write(bytes); await w.close(); } catch (e) { try { await w.abort(); } catch (x) { /* already */ } throw e && e.name === 'QuotaExceededError' ? Object.assign(new Error('this device is full'), { status: 507 }) : e; }
    },
    async get(tag, i) { try { return new Uint8Array(await (await (await (await dir(tag, i, false)).getFileHandle(String(i))).getFile()).arrayBuffer()); } catch (e) { if (none(e)) return null; throw e; } },
    async have(tag) { const found = []; try { for await (const [, d] of (await (await root()).getDirectoryHandle(tag)).entries()) for await (const [n] of d.entries()) { const x = number(n); if (x !== null) found.push(x); } } catch (e) { if (!none(e)) throw e; } return runs(found); },
    async drop(tag) { for (const k of [...dirs.keys()]) if (k.startsWith(`${tag}/`)) dirs.delete(k); try { await (await root()).removeEntry(tag, { recursive: true }); } catch (e) { if (!none(e)) throw e; } },
    free: room,
  };
}
/** the private folder of one space in this browser, or null where there is none (Node, an old browser, a private window that refuses it) */
export const privateFolder = (space) => (globalThis.navigator?.storage?.getDirectory ? async () => (await (await globalThis.navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true })).getDirectoryHandle(encodeURIComponent(space), { create: true }) : null);

/** a place, opened. `config` is the person's sign-in for it: it stays among this device's secrets and is never in the log. */
export function openPlace(kind, config, { fetcher = (...a) => fetch(...a), ...more } = {}) {
  if (!isKind(kind)) throw new Error('that is not a place for large files');
  return MAKE[kind](config || {}, { fetcher, ...more });
}
/** a route of the space that is also the person's own storage: { kind, config }, else null. Every other route is a shared place, and none of them is ever given a large file. */
export function ownStorage(uri, { filen = null, dav = null } = {}) {
  if (uri.startsWith('gdrive:')) return { kind: 'gdrive', config: { client: uri.slice('gdrive:'.length) } };
  if (uri.startsWith('filen:')) return filen ? { kind: 'filen', config: filen } : null;
  if (uri.startsWith('webdav:')) return dav ? { kind: 'webdav', config: { url: uri.slice('webdav:'.length), ...dav } } : null;
  return null;
}
/** is this route one of the shared network's (a relay, a mailbox, a public network), whose room is for small things? Storage of one's own, a mail folder of one's own, a file handed over, a device connected here,
 *  and a mailbox on this very computer (a bridge to the person's own cloud, rclone-bridge.mjs) are not. */
export const isShared = (uri) => !/^mailbox:https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/#]/.test(uri) && /^(relay|http|mailbox|lora|reticulum|nostr|ap|atproto|matrix):/.test(uri);   // regex-ok: a route's scheme
