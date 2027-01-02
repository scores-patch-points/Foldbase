// bulk-places.mjs: the storage a person owns, as somewhere a large file's pieces can live. One adapter for each kind, all with the same few calls, and all of them made from the carriers that were already here:
// a folder or a drive the person picks on their computer, this device's private folder, the person's own server (bulk-store.mjs), a WebDAV folder such as a NAS (webdav-carrier.mjs), an S3 bucket with keys of
// their own (inbox-storage.mjs), and Dropbox or Google Drive through an app the person made themselves.
// THERE IS NO FOLDBASE APP AT DROPBOX, GOOGLE OR MICROSOFT, and no client id of ours here (the owner, 23 Dec 2026): what is offered first needs no registration anywhere. A folder that a cloud's own program already
// keeps in step is a folder like any other, and is how most people use that cloud here; the pieces in it are sealed. Signing in through an app of one's own is for settings (big-ui.js `advanced`).
//   put(tag, i, bytes, { signal })   one piece. Putting it again is fine: it holds the same bytes
//   get(tag, i)                      the piece, or null
//   have(tag)                        the pieces that are there, as runs [[from, to], ...], or null where asking costs more than it is worth
//   drop(tag)                        take all of one file's pieces away
//   cut(tag, i)                      take one piece away (a file out of a big folder, big-folder.mjs); one that is not there is no error
//   free()                           what it can still take, or null when it cannot say
// `tag` is the file's name at that place (bulk-lane.mjs): 32 hex. In every place large files have a folder or a prefix of their own, so that the list the small lane asks for at each pass never grows with them.
// A RELAY, A MAILBOX WITHOUT A LARGE-FILE FOLDER, A MAIL FOLDER, A PUBLIC NETWORK AND ANOTHER PERSON'S DEVICE HAVE NO ADAPTER HERE, and so there is no way to name one as a place for a large file.
import { openStorage } from './inbox-storage.mjs';
import { webdavCarrier } from './webdav-carrier.mjs';
import { driveCarrier } from './gdrive.mjs';
import { LANES } from './limits.mjs';
import * as SEAL from './keys/seg-figure/sealed.mjs';
import { inVault, largeKept } from './vault-page.mjs';

const FOLDER = 'foldbase-big';
/** kind -> what it is called on screen */
export const KINDS = Object.freeze({ folder: 'A folder', dropbox: 'Dropbox', gdrive: 'Google Drive', s3: 'Your bucket', azure: 'Your Azure container', webdav: 'Your network folder', server: 'Your server', device: 'A device' });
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
  azure: (c, o) => folderOf({ ...c, kind: 'azure' }, o, false),
  webdav(c, { fetcher }) {
    const root = String(c.url).replace(/\/*$/, '/'), made = new Set();   // regex-ok: a closing slash
    const auth = () => ({ user: c.user, password: c.password }), at = (tag) => webdavCarrier(`${root}${FOLDER}/${tag}/`, { auth }), headers = { authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${c.user}:${c.password}`)))}` };
    webdavCarrier(root);   // throws for an address it would not reach (plain http off this computer, a password in the address)
    const folders = async (tag) => { for (const p of [`${FOLDER}/`, `${FOLDER}/${tag}/`]) if (!made.has(p)) { const r = await fetcher(root + p, { method: 'MKCOL', headers, redirect: 'error' }); if (!r.ok && r.status !== 405) throw Object.assign(new Error('the folder could not be made there'), { status: r.status }); made.add(p); } };
    return {
      async put(tag, i, bytes) { await folders(tag); await at(tag).put(String(i), bytes); },
      get: (tag, i) => at(tag).get(String(i)),
      have: async (tag) => runs((await at(tag).list()).map(number).filter((n) => n !== null)),
      async drop(tag) { const r = await fetcher(`${root}${FOLDER}/${tag}/`, { method: 'DELETE', headers, redirect: 'error' }); if (!r.ok && r.status !== 404) throw Object.assign(new Error('it could not be removed there'), { status: r.status }); made.delete(`${FOLDER}/${tag}/`); },
      cut: (tag, i) => at(tag).del(String(i)),
    };
  },
  gdrive(c, { fetcher, drive }) {
    const { big } = drive || driveCarrier(c.client, { fetcher });
    return {
      put: (tag, i, bytes, o) => big.put(`${tag}-${i}`, bytes, o), get: (tag, i) => big.get(`${tag}-${i}`), drop: (tag) => big.drop(`${tag}-`), cut: (tag, i) => big.cut(`${tag}-${i}`),
      have: async (tag) => runs((await big.list(`${tag}-`)).map((n) => number(n.slice(tag.length + 1))).filter((n) => n !== null)),
    };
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
      async cut(tag, i) { await ask(`/${tag}/${i}`, { method: 'DELETE' }); },
      async free() { const r = await ask(''); if (r.status === 404) throw Object.assign(new Error('this server does not keep large files: start it with --big and a folder'), { status: 403 }); return (await r.json()).free; },
    };
  },
  folder: (c, { picked }) => deviceFolder(picked || pickedFolder(c.ref), { room: false }),   // `picked`: for tests
  device: (c, { folder }) => folder?.place || deviceFolder(folder),
};
/** Dropbox, S3 and Azure: the same calls, on names with the file's tag as a folder */
function folderOf(config, { fetcher, urls }, whole) {
  const f = stoppable(fetcher), s = openStorage(config, f.fetch, urls, FOLDER);
  return {
    put: (tag, i, bytes, { signal } = {}) => f.under(signal, () => s.put(`${tag}/${i}`, bytes)),
    async get(tag, i) { try { return await s.get(`${tag}/${i}`); } catch (e) { if (missing(e)) return null; throw e; } },
    have: async (tag) => runs((await s.list(`${tag}/`)).map((n) => number(n.slice(tag.length + 1))).filter((n) => n !== null)),
    async drop(tag) { if (whole) return s.del(tag); for (const n of await s.list(`${tag}/`)) await s.del(n); },
    cut: (tag, i) => s.del(`${tag}/${i}`),
  };
}
/** the browser's own private folder for this app (or a folder the person picked), as a place: `root()` gives a directory handle. Files here stay on disk and are never loaded with the space, as its small files are. `room: false`: a drive the person picked, of which the browser's own allowance says nothing */
export function deviceFolder(root, { room: counted = true } = {}) {
  const PER = 1000, dirs = new Map();   // the last few folders used, so a piece does not walk from the top
  const dir = async (tag, i, create) => { const k = `${tag}/${Math.floor(i / PER)}`; if (dirs.has(k)) return dirs.get(k); const d = await (await (await root()).getDirectoryHandle(tag, { create })).getDirectoryHandle(String(Math.floor(i / PER)), { create }); if (dirs.size > 8) dirs.clear(); dirs.set(k, d); return d; };
  const none = (e) => e && e.name === 'NotFoundError';
  const room = async () => { if (!counted) return null; try { const e = await globalThis.navigator.storage.estimate(); return Math.max(0, e.quota - e.usage - Math.min(LANES.keepFree, e.quota / 10)); } catch (e) { return null; } };
  // PIECES THAT LIE TOO DEEP. One release (0d75b91) put each look-up's pieces in a foldbase-big inside the last one. Where that is so they are found where they lie: read, listed and deleted there, and never moved. Where it is not, this costs one look for a folder that is not there.
  let deep = null;
  const deeper = async () => (deep ||= (async () => { const out = []; if (!root.nested) return out; for (let d = await root(); out.length < 1000;) { try { d = await d.getDirectoryHandle(FOLDER); } catch (e) { if (none(e)) break; throw e; } out.push(d); } return out; })().catch((e) => { deep = null; throw e; }));   // typed gap: 1000 levels; a computer's own limit on the length of a path comes long before
  const listed = async (top, tag, found) => { try { for await (const [, d] of (await top.getDirectoryHandle(tag)).entries()) for await (const [n] of d.entries()) { const x = number(n); if (x !== null) found.add(x); } } catch (e) { if (!none(e)) throw e; } };
  const piece = async (d, i) => new Uint8Array(await (await (await d.getFileHandle(String(i))).getFile()).arrayBuffer());
  let left = null, since = 0;
  return {
    async put(tag, i, bytes) {
      if (left === null || since++ % 64 === 0) left = await room();
      if (left !== null && (left -= bytes.length) < 0) { left = null; throw Object.assign(new Error('this device is full'), { status: 507 }); }
      const w = await (await (await dir(tag, i, true)).getFileHandle(String(i), { create: true })).createWritable();
      try { await w.write(bytes); await w.close(); } catch (e) { try { await w.abort(); } catch (x) { /* already */ } throw e && e.name === 'QuotaExceededError' ? Object.assign(new Error('this device is full'), { status: 507 }) : e; }
    },
    async get(tag, i) {
      try { return await piece(await dir(tag, i, false), i); } catch (e) { if (!none(e)) throw e; }
      for (const top of await deeper()) try { return await piece(await (await top.getDirectoryHandle(tag)).getDirectoryHandle(String(Math.floor(i / PER))), i); } catch (e) { if (!none(e)) throw e; }
      return null;
    },
    async have(tag) { const found = new Set(); for (const top of [await root(), ...await deeper()]) await listed(top, tag, found); return runs([...found]); },
    async drop(tag) { for (const k of [...dirs.keys()]) if (k.startsWith(`${tag}/`)) dirs.delete(k); for (const top of [await root(), ...await deeper()]) try { await top.removeEntry(tag, { recursive: true }); } catch (e) { if (!none(e)) throw e; } },
    async cut(tag, i) {
      try { await (await dir(tag, i, false)).removeEntry(String(i)); } catch (e) { if (!none(e)) throw e; }
      for (const top of await deeper()) try { await (await (await top.getDirectoryHandle(tag)).getDirectoryHandle(String(Math.floor(i / PER)))).removeEntry(String(i)); } catch (e) { if (!none(e)) throw e; }
    },
    free: room,
  };
}
// A FOLDER THE PERSON PICKED: only this browser holds the way to it (a handle, which cannot be written down), beside the ones for "Send copies to a place" (index.html placeDb: the same store). The log says what the folder is
// called and which device it is on. The browser asks again for leave to use it each time the app is opened, and only when the person presses something: until then a large file waits, and goes nowhere else.
const handles = (mode, run) => new Promise((ok, no) => { const o = globalThis.indexedDB.open('eodb-places', 1); o.onupgradeneeded = () => o.result.createObjectStore('h'); o.onerror = () => no(o.error); o.onsuccess = () => { const t = o.result.transaction('h', mode), r = run(t.objectStore('h')); t.oncomplete = () => { o.result.close(); ok(r.result); }; t.onerror = () => { o.result.close(); no(t.error); }; }; });
export const canPickFolder = () => typeof globalThis.showDirectoryPicker === 'function';
/** ask for a folder (call from the press itself) -> { kind, label, config }, for addPlace */
export async function pickFolder() {
  const h = await globalThis.showDirectoryPicker({ mode: 'readwrite', id: 'foldbase-large' }), ref = `big-${globalThis.crypto.randomUUID()}`;
  await handles('readwrite', (s) => s.put(h, ref)); return { kind: 'folder', label: `the folder \u201c${h.name}\u201d`, config: { ref } };
}
export const pickedFolder = (ref, read = () => handles('readonly', (s) => s.get(ref))) => { let kept = null, at = null; return Object.assign(async () => {
  const h = (kept ||= await read()); if (!h) throw Object.assign(new Error('that folder has to be chosen again'), { code: 'needs-permission' });
  if (await h.queryPermission({ mode: 'readwrite' }) !== 'granted' && !(globalThis.navigator.userActivation?.isActive && await h.requestPermission({ mode: 'readwrite' }) === 'granted')) throw Object.assign(new Error('the browser asks again before it lets this page use that folder'), { code: 'needs-permission' });
  return (at ||= await h.getDirectoryHandle(FOLDER, { create: true }));   // the one folder in it, however often it is asked for: never a folder inside that one
}, { nested: true }); };   // nested: it may hold what that release put too deep
/** the private folder of one space in this browser, or null where there is none (Node, an old browser, a private window that refuses it) */
export const privateFolder = (space) => (inVault() ? { place: largeKept(inVault().ask, space, runs) } : globalThis.navigator?.storage?.getDirectory ? async () => (await (await globalThis.navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true })).getDirectoryHandle(encodeURIComponent(space), { create: true }) : null);

/** a place, opened. `config` is the person's sign-in for it: it stays among this device's secrets and is never in the log. */
export function openPlace(kind, config, { fetcher = (...a) => fetch(...a), ...more } = {}) {
  if (!isKind(kind)) throw new Error('that is not a place for large files');
  const at = MAKE[kind](config || {}, { fetcher, ...more }), put = at.put;
  // NOTHING THAT IS NOT LOCKED GOES ANYWHERE. Every kind is held to it, a folder too: a cloud's own program may be copying that folder. Only the bytes the sealer made or opened are taken (sealed.mjs `isSealed`)
  return { ...at, async put(tag, i, bytes, how) { if (!SEAL.isSealed(bytes)) throw Object.assign(new Error('That was not locked, so it was not sent.'), { code: 'not-sealed' }); return put(tag, i, bytes, how); } };
}
/** does a place work? One small locked piece is put there, read back and taken away. Throws what went wrong, in words */
export async function checkPlace(at) {
  const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)), tag = [...random(16)].map((x) => x.toString(16).padStart(2, '0')).join(''), key = SEAL.newKey(), what = random(64);
  await at.put(tag, 0, await SEAL.seal(what, key, tag), {});
  const back = await at.get(tag, 0), open = back && await SEAL.open(back, key, tag); await at.have(tag); await at.drop(tag);
  if (!open || open.some((x, i) => x !== what[i])) throw new Error('What came back is not what was put there.');
}
/** a route of the space that is also the person's own storage: { kind, config }, else null. Every other route is a shared place, and none of them is ever given a large file. */
export function ownStorage(uri, { dav = null } = {}) {
  if (uri.startsWith('gdrive:')) return { kind: 'gdrive', config: { client: uri.slice('gdrive:'.length) } };
  if (uri.startsWith('webdav:')) return dav ? { kind: 'webdav', config: { url: uri.slice('webdav:'.length), ...dav } } : null;
  return null;
}
/** is this route one of the shared network's (a relay, a mailbox, a public network), whose room is for small things? Storage of one's own, a mail folder of one's own, a file handed over, a device connected here,
 *  and a mailbox on this very computer (a bridge to the person's own cloud, rclone-bridge.mjs) are not. */
export const isShared = (uri) => !/^mailbox:https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/#]/.test(uri) && /^(relay|http|mailbox|lora|reticulum|nostr|nostrbox|ap|atproto|matrix):/.test(uri);   // regex-ok: a route's scheme
