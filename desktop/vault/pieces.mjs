// pieces.mjs: the vault's folder. Sealed pieces, and small files written whole or not at all. Reuses the app's file seal (keys/seg-figure/sealed.mjs): each piece has a key of its own.
//   data/lock.json      the daily lock      data/recovery.json   the recovery lock      data/pieces/<id>   one piece      data/audit*.log
//   A piece: [61: its key, sealed under the vault's][4: name length][its name, sealed][its bytes, sealed]. <id> is a keyed hash of the name, so the folder shows no names.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { seal, open, pack, unpack, newKey } from '../../app/keys/seg-figure/sealed.mjs';
import { hkdf, hmac } from '../../app/keys/kdf.mjs';

const te = (s) => Buffer.from(s, 'utf8'), KEY = 1 + 12 + 32 + 16;
export const NAME = 1024;

/** every folder above `p`, and `p` itself: real (no link), and nobody but its owner can change it. `owners`: who may own one */
export function solid(p, owners = [0, process.getuid()]) {
  const full = path.resolve(p);
  if (fs.realpathSync(full) !== full) return `${full} is reached through a link`;
  for (let at = full; ; at = path.dirname(at)) {
    const s = fs.lstatSync(at);
    if (!owners.includes(s.uid)) return `${at} belongs to someone else`;
    if ((s.mode & 0o022) && !((s.mode & 0o1000) && at !== full)) return `${at} can be changed by others`;   // a shared folder where nobody can move another's things (/private/tmp) will do above, not here
    if (at === path.dirname(at)) return '';
  }
}

const syncDir = async (d) => { const h = await fsp.open(d, 'r'); try { await h.sync(); } finally { await h.close(); } };
/** written beside, flushed, then put in place: a stop at any point leaves the old file or the new one */
export async function writeWhole(file, bytes, { fresh = false } = {}) {
  const dir = path.dirname(file), tmp = path.join(dir, `.new-${crypto.randomBytes(8).toString('hex')}`);
  try {
    const h = await fsp.open(tmp, 'wx', 0o600);
    try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); }
    if (fresh) { await fsp.link(tmp, file); await fsp.unlink(tmp); } else await fsp.rename(tmp, file);   // link refuses if it is there
    await syncDir(dir);
  } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
}
export const readJson = async (file) => { try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
/** what a stop half way left behind: only sealed bytes that were never put in place */
export async function sweep(dir) { for (const n of await fsp.readdir(dir)) if (n.startsWith('.new-')) await fsp.rm(path.join(dir, n), { force: true }); }

/** the pieces, opened with the data key. Forget it (close) and nothing here opens */
export async function openPieces(dir, dataKey) {
  let kek = await hkdf(dataKey, te('foldbase-vault/1'), te('piece')), naming = await hkdf(dataKey, te('foldbase-vault/1'), te('name'));
  const names = new Map(), odd = [], file = (id) => path.join(dir, id);
  const idOf = async (name) => Buffer.from(await hmac(naming, te(name))).toString('hex');
  const keyOf = async (id, buf) => open(new Uint8Array(buf.subarray(0, KEY)), kek, `vault-key:${id}`);
  async function nameIn(id) {
    const h = await fsp.open(file(id), 'r');
    try {
      const head = Buffer.alloc(KEY + 4); if ((await h.read(head, 0, head.length, 0)).bytesRead < head.length) return null;
      const len = head.readUInt32BE(KEY); if (len > NAME * 4) return null;
      const n = Buffer.alloc(len); await h.read(n, 0, len, KEY + 4);
      const key = await keyOf(id, head), p = key && await open(new Uint8Array(n), key, `vault-name:${id}`); return p ? Buffer.from(unpack(p).bytes).toString('utf8') : null;
    } finally { await h.close(); }
  }
  for (const id of await fsp.readdir(dir)) { if (id.startsWith('.')) continue; const n = await nameIn(id).catch(() => null); if (n !== null && await idOf(n) === id) names.set(n, id); else odd.push(id); }
  return {
    names: () => [...names.keys()], idOf, odd: () => odd.length,   // odd: pieces that did not open, left where they are
    async put(name, bytes, opts) {
      const id = await idOf(name), key = newKey(), n = await seal(pack('', te(name)), key, `vault-name:${id}`), len = Buffer.alloc(4); len.writeUInt32BE(n.length);
      const all = Buffer.concat([await seal(key, kek, `vault-key:${id}`), len, n, await seal(pack('', bytes), key, `vault-body:${id}`)]); key.fill(0);
      await writeWhole(file(id), all, opts); names.set(name, id); return id;
    },
    async get(name) {
      const id = names.get(name); if (!id) return null;
      const all = await fsp.readFile(file(id)), key = await keyOf(id, all), at = KEY + 4 + all.readUInt32BE(KEY);
      const p = key && await open(new Uint8Array(all.subarray(at)), key, `vault-body:${id}`); if (!p) throw Object.assign(new Error('damaged'), { code: 'DAMAGED' });
      key.fill(0); return Buffer.from(unpack(p).bytes);
    },
    async remove(name) { const id = names.get(name); if (!id) return false; await fsp.rm(file(id), { force: true }); await syncDir(dir); names.delete(name); return true; },
    close() { kek.fill(0); naming.fill(0); kek = naming = null; names.clear(); },
  };
}
