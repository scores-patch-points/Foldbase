// fs for a worker: small files are held in memory, large ones stay in OPFS and are read by ranges; writes stay in memory. A file the list did not name is absent, and the test compares the reading with Node's.
const G = globalThis.__fs ??= { files: new Map(), big: new Map(), dirs: new Set(['/']), fds: new Map(), next: 3, missed: new Set() };
export const norm = (p) => { const s = p instanceof URL ? decodeURIComponent(p.pathname) : String(p).replace(/^https?:\/\/[^/]+/, ''); const out = []; for (const x of (s.startsWith('/') ? s : '/inst/' + s).split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); } return '/' + out.join('/'); };
export const addDirs = (p) => { for (let d = p; (d = d.slice(0, d.lastIndexOf('/')));) G.dirs.add(d); };
const gone = (p) => { G.missed.add(p); const e = new Error(`ENOENT: no such file, ${p}`); e.code = 'ENOENT'; return e; };
const enc = new TextEncoder();
const bytesOf = (d, e) => (typeof d === 'string' ? Buffer.from(d, typeof e === 'string' ? e : e?.encoding ?? 'utf8') : new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
export function readFileSync(p, o) {
  const k = typeof p === 'number' ? G.fds.get(p) : norm(p), enc_ = typeof o === 'string' ? o : o?.encoding;
  let b = G.files.get(k);
  if (!b && G.big.has(k)) { const h = G.big.get(k); b = Buffer.alloc(h.getSize()); h.read(b, { at: 0 }); }
  if (!b) throw gone(k);
  const B = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  return enc_ ? B.toString(enc_) : B;
}
export const existsSync = (p) => { const k = norm(p), y = G.files.has(k) || G.big.has(k) || G.dirs.has(k); if (!y) G.missed.add(k); return y; };
export function statSync(p, o) {
  const k = typeof p === 'number' ? G.fds.get(p) : norm(p), file = G.files.has(k) || G.big.has(k), dir = G.dirs.has(k);
  if (!file && !dir) { if (o?.throwIfNoEntry === false) return undefined; throw gone(k); }
  const size = G.big.has(k) ? G.big.get(k).getSize() : G.files.get(k)?.length ?? 0;
  return { size, mtimeMs: 0, mtime: new Date(0), ino: 0, dev: 0, isFile: () => file, isDirectory: () => !file };
}
export const fstatSync = statSync, lstatSync = statSync;
export function openSync(p, flags = 'r') { const k = norm(p); if (String(flags).includes('x') && (G.files.has(k) || G.big.has(k))) { const e = new Error(`EEXIST: file already exists, open '${k}'`); e.code = 'EEXIST'; throw e; } if (!G.files.has(k) && !G.big.has(k)) { if (!/[wa]/.test(String(flags))) throw gone(k); G.files.set(k, new Uint8Array(0)); addDirs(k); } else if (String(flags).startsWith('w')) G.files.set(k, new Uint8Array(0)); G.fds.set(G.next, k); return G.next++; }
export const closeSync = (fd) => void G.fds.delete(fd);
export function readSync(fd, buf, off = 0, len = buf.length - off, pos = 0) {
  const k = G.fds.get(fd), at = pos ?? 0, view = new Uint8Array(buf.buffer, buf.byteOffset + off, len);
  if (G.big.has(k)) return G.big.get(k).read(view, { at });
  const src = G.files.get(k).subarray(at, at + len); view.set(src); return src.length;
}
export function writeFileSync(p, data, o) { const k = typeof p === 'number' ? G.fds.get(p) : norm(p); G.files.set(k, new Uint8Array(bytesOf(data, o))); addDirs(k); }
export function appendFileSync(p, data, o) { const k = typeof p === 'number' ? G.fds.get(p) : norm(p), a = G.files.get(k) ?? new Uint8Array(0), b = bytesOf(data, o), n = new Uint8Array(a.length + b.length); n.set(a); n.set(b, a.length); G.files.set(k, n); addDirs(k); }
export function writeSync(fd, data, off, len) { const b = typeof data === 'string' ? enc.encode(data) : data.subarray(off ?? 0, len === undefined ? data.length : (off ?? 0) + len); appendFileSync(fd, b); return b.length; }
export const mkdirSync = (p) => { const k = norm(p); G.dirs.add(k); addDirs(k); };
export function readdirSync(p, o) { const k = norm(p); if (!G.dirs.has(k)) throw gone(k); const pre = k === '/' ? '/' : k + '/', names = new Map(); for (const [set, file] of [[G.files, true], [G.big, true], [G.dirs, false]]) for (const f of set.keys()) if (f.startsWith(pre) && f !== k) { const [n, rest] = [f.slice(pre.length).split('/')[0], f.slice(pre.length).includes('/')]; names.set(n, file && !rest); } return [...names].sort().map(([name, file]) => (o?.withFileTypes ? { name, isFile: () => file, isDirectory: () => !file } : name)); }
export function renameSync(a, b) { const x = norm(a), y = norm(b); if (!G.files.has(x)) throw gone(x); G.files.set(y, G.files.get(x)); G.files.delete(x); }
export const unlinkSync = (p) => void G.files.delete(norm(p)), rmSync = unlinkSync, realpathSync = (p) => norm(p), fsyncSync = () => {}, fdatasyncSync = () => {}, chmodSync = () => {}, utimesSync = () => {};
// a symlink is how the log's lock is taken: made only where nothing stands
const links = (G.links ??= new Map());
export function symlinkSync(target, p) { const k = norm(p); if (links.has(k) || G.files.has(k)) { const e = new Error(`EEXIST: file already exists, symlink '${k}'`); e.code = 'EEXIST'; throw e; } links.set(k, String(target)); addDirs(k); }
export function readlinkSync(p) { const k = norm(p); if (!links.has(k)) { const e = new Error(`${G.files.has(k) ? 'EINVAL' : 'ENOENT'}: ${k}`); e.code = G.files.has(k) ? 'EINVAL' : 'ENOENT'; throw e; } return links.get(k); }
export const isLink = (p) => links.has(norm(p)), unlinkAny = (p) => void (links.delete(norm(p)) || G.files.delete(norm(p))), renameAny = (a, b) => { const x = norm(a), y = norm(b); if (links.has(x)) { links.set(y, links.get(x)); links.delete(x); G.files.delete(y); } else renameSync(x, y); };
export const copyFileSync = (a, b) => writeFileSync(b, readFileSync(a)), linkSync = copyFileSync;
export const truncateSync = (p, n = 0) => { const k = norm(p); G.files.set(k, G.files.get(k).slice(0, n)); }, ftruncateSync = (fd, n) => truncateSync(G.fds.get(fd), n);
export const createReadStream = () => { throw new Error('createReadStream is not in this worker'); };
export const promises = { readFile: async (p, o) => readFileSync(p, o), writeFile: async (p, d, o) => writeFileSync(p, d, o), appendFile: async (p, d, o) => appendFileSync(p, d, o), readdir: async (p, o) => readdirSync(p, o), stat: async (p) => statSync(p), mkdir: async (p) => mkdirSync(p), rename: async (a, b) => renameSync(a, b), unlink: async (p) => unlinkSync(p) };
export default { readFileSync, existsSync, statSync, fstatSync, lstatSync, openSync, closeSync, readSync, writeSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, rmSync, realpathSync, fsyncSync, fdatasyncSync, chmodSync, utimesSync, copyFileSync, linkSync, truncateSync, ftruncateSync, createReadStream, promises };
