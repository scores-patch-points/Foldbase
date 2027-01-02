// vault-page.mjs: where the page keeps things when Foldbase is kept in the Mac's vault (desktop/vault/): each place the browser's own storage would have held, as sealed pieces instead.
// Used only there: globalThis.EODB_KEEP is set by accounts.js, from the desktop app. On the web, on a phone, and on a Mac with no vault it is not set and nothing here runs.
//
//   ask(op, name, body, fresh) -> { ok, code, message, there, names, body }     op: list | get | put | remove
//   s/<store>/c/<stream>/<seq>, s/<store>/m/<key>   a space's log and files      m/<id>/…  videos and podcasts kept here      b/<space>/<file>/<n>  large files
//   w/<folder>/<path>   the AI workspace and voices                              k/<name>  a sign-in key                      l/<key>  settings (written by the app, not here)
const te = new TextEncoder(), td = new TextDecoder(), subtle = () => globalThis.crypto.subtle, e = encodeURIComponent, d = decodeURIComponent;
const fail = (code, message) => Object.assign(new Error(message), { code });

// a value as bytes: [4: length of the text][text: JSON, where bytes are { $b: [from, length] }][the bytes]
export function encode(value) {
  const parts = []; let at = 0;
  const text = te.encode(JSON.stringify(value, function put(k, x) {
    const v = this[k];   // before JSON turned it into something else
    if (typeof CryptoKey !== 'undefined' && v instanceof CryptoKey) throw fail('KEY', 'a key that cannot be written out');
    const b = v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null; if (!b) return x;
    parts.push(b); at += b.length; return { $b: [at - b.length, b.length] };
  }) ?? 'null');
  const out = new Uint8Array(4 + text.length + at); new DataView(out.buffer).setUint32(0, text.length); out.set(text, 4); let to = 4 + text.length; for (const p of parts) { out.set(p, to); to += p.length; } return out;
}
export function decode(bytes) {
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0), body = bytes.subarray(4 + n);
  return JSON.parse(td.decode(bytes.subarray(4, 4 + n)), (_k, x) => (x && typeof x === 'object' && Array.isArray(x.$b) ? body.slice(x.$b[0], x.$b[0] + x.$b[1]) : x));
}

const asked = (ask) => async (...a) => { const r = await ask(...a); if (!r.ok) throw fail(r.code, r.message); return r; };
const MANY = 24;   // typed gap: how many are asked for at once
export async function each(list, f) { const out = new Array(list.length); let i = 0; await Promise.all(Array.from({ length: Math.min(MANY, list.length) }, async () => { while (i < list.length) { const n = i++; out[n] = await f(list[n], n); } })); return out; }

// a device key: the browser keeps one it will not give out, and the vault cannot hold such a thing. The vault is what guards it here: it is kept as bytes, and used as a key that cannot be written out
const AES = { name: 'AES-GCM', length: 256 }, MAC = { name: 'HMAC', hash: 'SHA-256' };
const newRaw = () => ({ raw: { aes: globalThis.crypto.getRandomValues(new Uint8Array(32)), mac: globalThis.crypto.getRandomValues(new Uint8Array(64)) } });
const keysOf = async (v) => (v && v.raw ? { aes: await subtle().importKey('raw', v.raw.aes, AES, false, ['encrypt', 'decrypt']), mac: await subtle().importKey('raw', v.raw.mac, MAC, false, ['sign']) } : v);

/** a store's place, with what vendor/pharos/browser-store.mjs asks of any (memoryBackend) */
export function vaultPlace(ask, store) {
  const q = asked(ask), at = `s/${e(store)}/`, C = (s) => `${at}c/${e(s)}/`, M = (k) => `${at}m/${e(k)}`;
  const names = async (under) => (await q('list', under)).names.map((x) => x.slice(under.length));
  const get = async (name) => { const r = await q('get', name); return r.there ? decode(r.body) : undefined; }, put = (name, x, fresh) => q('put', name, encode(x), !!fresh);
  const meta = async (k) => (k === 'devicekeys' ? keysOf(await get(M(k))) : get(M(k)));
  return {
    kind: 'vault', sealed: true,
    async streams() { return [...new Set((await names(`${at}c/`)).map((x) => d(x.split('/')[0])))]; },
    async chunks(stream, fromSeq = 1) { const seqs = (await names(C(stream))).map(Number).filter((x) => x >= fromSeq).sort((a, b) => a - b); return (await each(seqs, async (seq) => ({ seq, record: await get(C(stream) + seq) }))).filter((c) => c.record !== undefined); },
    async putChunk(stream, seq, record, { replace = false } = {}) { await put(C(stream) + seq, record, !replace); },
    getMeta: meta,
    async getOrCreateMeta(k, make) { const had = await meta(k); if (had !== undefined) return had; try { await put(M(k), k === 'devicekeys' ? newRaw() : await make(), true); } catch (err) { if (err.code !== 'EXISTS') throw err; } return meta(k); },
    async putMeta(k, x) { if (x === undefined) await q('remove', M(k)); else await put(M(k), x); },
    async deleteStream(stream) { await each(await names(C(stream)), (x) => q('remove', C(stream) + x)); },
    async deleteMeta(k) { await q('remove', M(k)); },
    async metaKeys() { return (await names(`${at}m/`)).map(d); },
  };
}
export const inVault = () => globalThis.EODB_KEEP || null;
const mine = () => (inVault()?.account ? inVault().account() : '');   // which account's: accounts here do not share videos or keys (accounts.js)
/** in place of autoBackend: every space's stores are in the vault */
export const autoBackend = async (store) => ({ backend: vaultPlace(inVault().ask, store), kind: 'vault' });
/** a space was removed from this Mac */
export async function dropSpace(space, ask = inVault().ask) {
  const q = asked(ask), first = globalThis.localStorage?.getItem('eodb-first') === space, theirs = (n, head) => (first ? !n.startsWith(head + e('acct:')) : n.startsWith(head + e(`acct:${space}:`)));
  for (const head of ['m/', 'k/']) await each((await q('list', head)).names.filter((n) => theirs(n, head)), (n) => q('remove', n));
  for (const under of [...['eodb-log-', 'eodb-blobs-'].map((b) => `s/${e(b + space)}/`), `b/${e(space)}/`]) await each((await q('list', under)).names, (n) => q('remove', n));
}

const PART = 8 * 1024 * 1024, MOST = 2 * 1024 ** 3;   // typed gap: hand-set. A kept file is held whole in memory while it plays
/** videos and podcasts kept on this device (media.mjs). A file in a folder of the person's is copied in: the way to it cannot be written down */
export function mediaKept(ask, whose = mine()) {
  const q = asked(ask), at = (id) => `m/${e(whose + id)}/`, forget = async (id) => { await q('remove', `${at(id)}#`); await each((await q('list', at(id))).names, (n) => q('remove', n)); };
  return {
    forget,
    async keep(id, what) {
      const f = typeof what.getFile === 'function' ? await what.getFile() : what; if (f.size > MOST) throw new Error('Too large to keep here.'); await forget(id);
      const n = Math.ceil(f.size / PART); for (let i = 0; i < n; i++) await q('put', at(id) + i, new Uint8Array(await f.slice(i * PART, (i + 1) * PART).arrayBuffer()));
      await q('put', `${at(id)}#`, encode({ type: f.type || '', size: f.size, name: f.name || '', n }));   // last: without it there is no file
    },
    /** one that was locked in the browser is brought in as it is: its key comes in with the secrets of its Foldbase */
    async bring(id, head, piece) { await forget(id); for (let i = 0; i < head.n; i++) await q('put', at(id) + i, await piece(i)); await q('put', `${at(id)}#`, encode(head)); },
    async fileFor(id) {
      const h = await q('get', `${at(id)}#`); if (!h.there) return null; const head = decode(h.body); if (head.sealed) return { head, piece: async (i) => { const r = await q('get', at(id) + i); return r.there ? r.body : null; } };   // brought in locked (media-lock.mjs): media.mjs opens it
      const { type, size, name, n } = head, parts = [];
      for (let i = 0; i < n; i++) { const r = await q('get', at(id) + i); if (!r.there) throw new Error('A part of that file is missing.'); parts.push(r.body); }
      const f = name ? new File(parts, name, { type }) : new Blob(parts, { type }); if (f.size !== size) throw new Error('A part of that file is missing.'); return f;
    },
  };
}
/** this device's own place for large files (bulk-places.mjs): what it holds is sealed already */
export function largeKept(ask, space, runs) {
  const q = asked(ask), at = (tag) => `b/${e(space)}/${e(tag)}/`, numbers = async (tag) => (await q('list', at(tag))).names.map((n) => Number(n.slice(at(tag).length)));
  return {
    async put(tag, i, bytes) { await q('put', at(tag) + i, bytes); }, async get(tag, i) { const r = await q('get', at(tag) + i); return r.there ? r.body : null; },
    have: async (tag) => runs(await numbers(tag)), drop: async (tag) => { await each(await numbers(tag), (i) => q('remove', at(tag) + i)); }, cut: async (tag, i) => { await q('remove', at(tag) + i); }, free: async () => null,
  };
}
/** a folder of text files (agent-fs.mjs) */
export function folderKept(ask, root) {
  const q = asked(ask), at = `w/${e(root)}/`, clean = (p) => String(p).split('/').filter(Boolean).join('/');
  const file = (p) => { const c = clean(p); if (!c) throw new Error('that names a folder, not a file: ' + p); return at + c; };
  return {
    root,
    async list(dir = '') {
      const under = at + (clean(dir) ? `${clean(dir)}/` : ''), seen = new Map();
      for (const n of (await q('list', under)).names) { const [name, ...more] = n.slice(under.length).split('/'); seen.set(name, { name, dir: more.length > 0, size: 0 }); }
      await each([...seen.values()].filter((x) => !x.dir), async (x) => { const r = await q('get', under + x.name); if (r.there) x.size = r.body.length; });
      return [...seen.values()].sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    },
    async read(p) { const r = await q('get', file(p)); if (!r.there) throw Object.assign(new Error('not there: ' + p), { name: 'NotFoundError' }); return td.decode(r.body); },
    async write(p, text) { await q('put', file(p), te.encode(String(text))); },
    async remove(p) { const r = await q('remove', file(p)); if (!r.there) throw Object.assign(new Error('not there: ' + p), { name: 'NotFoundError' }); },
    async usage() { return { used: 0, quota: 0 }; },
  };
}
/** one small secret (google-key.mjs deviceBox) */
export function boxKept(ask, name, { valid, pick }, whose = mine()) {
  const q = asked(ask), at = `k/${e(whose + name)}`;
  return { async load() { try { const r = await q('get', at), k = r.there ? decode(r.body) : null; return k && valid(k) ? pick(k) : null; } catch { return null; } }, save: async (k) => { await q('put', at, encode(pick(k))); }, clear: async () => { await q('remove', at); } };
}
