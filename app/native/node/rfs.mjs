// fs, as the parts see it: every call is the kernel's
import { call } from './sys.mjs';
const c = (fn, ...args) => call({ op: 'fs', fn, args });
const bytes = (d, o) => (typeof d === 'string' ? Buffer.from(d, typeof o === 'string' ? o : o?.encoding ?? 'utf8') : new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice());
const at = (p) => (p instanceof URL ? p.pathname : p);
// a large file comes by pieces into one buffer of its own size, so it is never held twice over
const PIECE = 1 << 21;
const whole = (p) => { const s = c('statSync', at(p), { throwIfNoEntry: false }); if (!s?.file || s.size <= PIECE) return c('readFileSync', at(p)); const out = Buffer.alloc(s.size), fd = c('openSync', at(p), 'r'); try { for (let n = 0; n < s.size; ) { const got = c('readSync', fd, Math.min(PIECE, s.size - n), n); if (!got.length) return out.subarray(0, n); out.set(got, n); n += got.length; } } finally { c('closeSync', fd); } return out; };
export const readFileSync = (p, o) => { const b = whole(p), e = typeof o === 'string' ? o : o?.encoding; return e ? b.toString(e) : b; };
export const existsSync = (p) => c('existsSync', at(p));
const stats = (s) => s && { isSymbolicLink: () => !!s.link, size: s.size, mtimeMs: s.mtime ?? 0, mtime: new Date(s.mtime ?? 0), ino: 0, dev: 0, mode: 0o644, nlink: 1, isFile: () => s.file, isDirectory: () => !s.file && !s.link };
export const statSync = (p, o) => stats(c('statSync', at(p), o)), lstatSync = (p, o) => stats(c('lstatSync', at(p), o)), fstatSync = (fd) => (fd < 3 ? { isFIFO: () => true, isSocket: () => false } : statSync(fd));
export const openSync = (p, f = 'r') => c('openSync', at(p), f), closeSync = (fd) => void c('closeSync', fd);
export function readSync(fd, buf, off = 0, len, pos) { if (typeof off === 'object') ({ offset: off = 0, length: len, position: pos } = off); len ??= buf.byteLength - off; const k = (S.pos ??= new Map()), from = pos ?? k.get(fd) ?? 0, got = c('readSync', fd, len, from); new Uint8Array(buf.buffer, buf.byteOffset + off, got.length).set(got); if (pos == null) k.set(fd, from + got.length); return got.length; }
const S = {};
export const symlinkSync = (t, p) => void c('symlinkSync', String(t), at(p)), readlinkSync = (p) => c('readlinkSync', at(p));
export const writeFileSync = (p, d, o) => void c('writeFileSync', at(p), bytes(d, o)), appendFileSync = (p, d, o) => void c('appendFileSync', at(p), bytes(d, o));
export const writeSync = (fd, d, off, len) => { let b = bytes(d); if (typeof d !== 'string' && off !== undefined) b = b.slice(off, len === undefined ? undefined : off + len); c('appendFileSync', fd, b); return b.length; };
export const mkdirSync = (p) => void c('mkdirSync', at(p));
export const readdirSync = (p, o) => c('readdirSync', at(p)).map(([name, file]) => (o?.withFileTypes ? { name, isFile: () => file, isDirectory: () => !file, isSymbolicLink: () => false } : name));
export const renameSync = (a, b) => void c('renameSync', at(a), at(b)), unlinkSync = (p) => void c('unlinkSync', at(p)), linkSync = (a, b) => { if (existsSync(b)) { const e = new Error(`EEXIST: ${b}`); e.code = 'EEXIST'; throw e; } c('linkSync', at(a), at(b)); }, copyFileSync = (a, b) => void c('copyFileSync', at(a), at(b));
export const rmSync = (p, o) => { if (existsSync(p) && statSync(p).isFile()) unlinkSync(p); else if (o?.recursive && existsSync(p)) for (const n of readdirSync(p)) rmSync(at(p) + '/' + n, o); else if (!o?.force) unlinkSync(p); };
export const rmdirSync = () => {}, realpathSync = (p) => at(p), fsyncSync = () => {}, fdatasyncSync = () => {}, chmodSync = () => {}, utimesSync = () => {}, chownSync = () => {}, accessSync = (p) => { if (!existsSync(p)) statSync(p); };
export const truncateSync = (p, n = 0) => void c('truncateSync', at(p), n), ftruncateSync = (fd, n) => void c('ftruncateSync', fd, n);
export const createReadStream = () => { throw new Error('createReadStream is not here'); }, createWriteStream = createReadStream, watch = () => ({ close() {}, unref() {} }), watchFile = () => {}, unwatchFile = () => {};
export const mkdtempSync = (p) => { const d = at(p) + Math.random().toString(36).slice(2, 8).padEnd(6, '0'); mkdirSync(d); return d; }, fchmodSync = () => {}, statfsSync = () => ({ bsize: 4096, blocks: 2 ** 20, bfree: 2 ** 19, bavail: 2 ** 19 }), cpSync = (a, b, o) => { if (statSync(a).isFile()) return copyFileSync(a, b); if (!o?.recursive) throw new Error('cpSync: a folder'); mkdirSync(b); for (const n of readdirSync(a)) cpSync(at(a) + '/' + n, at(b) + '/' + n, o); };
export const constants = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_APPEND: 1024, F_OK: 0, R_OK: 4, W_OK: 2 };
const p = (f) => async (...a) => f(...a);
export const promises = { readFile: p(readFileSync), writeFile: p(writeFileSync), appendFile: p(appendFileSync), readdir: p(readdirSync), stat: p(statSync), mkdir: p(mkdirSync), rename: p(renameSync), unlink: p(unlinkSync), rm: p(rmSync), access: p(accessSync) };
export default { mkdtempSync, fchmodSync, statfsSync, cpSync, symlinkSync, readlinkSync, readFileSync, existsSync, statSync, lstatSync, fstatSync, openSync, closeSync, readSync, writeSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, linkSync, copyFileSync, rmSync, rmdirSync, realpathSync, fsyncSync, fdatasyncSync, chmodSync, utimesSync, chownSync, accessSync, truncateSync, ftruncateSync, createReadStream, createWriteStream, watch, watchFile, unwatchFile, constants, promises };
