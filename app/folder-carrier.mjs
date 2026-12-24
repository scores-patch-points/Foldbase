// folder-carrier.mjs: a plain folder on this computer as a place for sealed pieces: list / get / put / del, for carrier-http.mjs. Whatever already keeps a folder in step between computers then carries the space:
// Syncthing (computer to computer, no company at all), Dropbox, iCloud Drive or OneDrive through their own programs, a NAS, a memory stick that is carried. Nothing is asked of any of them, and none is signed in to.
//
// The program that syncs the folder writes in it too, so nothing found there is believed as it stands:
//   - one piece is one file, named by a hash (names differ only by letters' case nowhere), holding its own name and a hash of what is in it: a half-copied or changed file is not there until it is whole
//   - written beside and moved into place, so that no sync program picks up half a file
//   - any other file (a `.sync-conflict` copy, a program's own notes, a person's) is left alone and never read as ours
// What was put is already sealed by the caller. The folder shows how many pieces there are, their sizes and their times.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const MOST = 65 * 1024 * 1024;   // typed gap: hand-set. A piece is at most carrier-http.mjs's 64 MB; a larger file with a piece's name is somebody else's doing and is never read
const MAGIC = Buffer.from('FBP1'), OURS = /^[0-9a-f]{64}\.fbp$/;   // regex-ok: file name format
const sha = (b) => crypto.createHash('sha256').update(b).digest();
export const fileFor = (name) => `${sha(`foldbase-piece/1|${name}`).toString('hex')}.fbp`;
export function pack(name, bytes) { const n = Buffer.from(name), head = Buffer.alloc(2); head.writeUInt16BE(n.length); return Buffer.concat([MAGIC, sha(Buffer.concat([head, n, bytes])), head, n, bytes]); }
/** { name, bytes } or null for anything that is not a whole piece */
export function unpack(b) {
  if (b.length < 38 || !b.subarray(0, 4).equals(MAGIC) || !sha(b.subarray(36)).equals(b.subarray(4, 36))) return null;
  const n = b.readUInt16BE(36); return b.length < 38 + n ? null : { name: b.subarray(38, 38 + n).toString(), bytes: b.subarray(38 + n) };
}

/** `dir` must be there already: a folder that is missing (a stick not plugged in, a drive not mounted) is a place that does not answer, never an empty one that everything is sent to again */
export function folderCarrier(dir) {
  const seen = new Map();   // file -> { mtimeMs, size, name, length }: a piece is read once to be listed, and again only if it changed
  const here = async () => { const s = await fs.stat(dir).catch(() => null); if (!s || !s.isDirectory()) throw Object.assign(new Error('the folder is not there'), { say: 'the folder is not there' }); };
  const read = async (file) => { try { const s = await fs.lstat(path.join(dir, file)); if (!s.isFile() || s.size > MOST) return null; return unpack(await fs.readFile(path.join(dir, file))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  return {
    async list() {
      await here(); const out = [], now = new Set();
      for (const f of await fs.readdir(dir)) {
        if (!OURS.test(f)) continue; now.add(f);
        const s = await fs.lstat(path.join(dir, f)).catch(() => null); if (!s || !s.isFile() || s.size > MOST) continue;   // a link to another file is not a piece
        let k = seen.get(f);
        if (!k || k.mtimeMs !== s.mtimeMs || k.size !== s.size) { const p = await read(f); k = { mtimeMs: s.mtimeMs, size: s.size, name: p && fileFor(p.name) === f ? p.name : null, length: p ? p.bytes.length : 0 }; seen.set(f, k); }
        if (k.name !== null) out.push({ name: k.name, size: k.length });
      }
      for (const f of [...seen.keys()]) if (!now.has(f)) seen.delete(f);
      return out;
    },
    async get(name) { await here(); const p = await read(fileFor(name)); return p && p.name === name ? p.bytes : null; },
    async put(name, body) {
      await here(); const file = fileFor(name), bytes = Buffer.from(body), had = await read(file);
      if (had) return had.name === name && had.bytes.equals(bytes) ? 'created' : 'exists';
      const half = path.join(dir, `.${file}.${crypto.randomBytes(6).toString('hex')}.tmp`);
      try { await fs.writeFile(half, pack(name, bytes), { mode: 0o600 }); await fs.rename(half, path.join(dir, file)); } finally { await fs.rm(half, { force: true }); }   // a damaged one is replaced
      return 'created';
    },
    async del(name) { await here(); try { await fs.unlink(path.join(dir, fileFor(name))); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } },
  };
}
