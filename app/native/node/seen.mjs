// seen.mjs: WHAT A WORKER HAS SEEN OF THE DISK IS NOT ASKED AGAIN UNTIL IT CHANGES. The parts watch the shared log by looking, again and again; on a computer a look costs nothing, here each was a request to the one kernel
// (50,950 looks in six minutes, all in one line: measured 2027-01-02). So the kernel keeps a numbered list of what changed, and
//   every answer to a waiting call carries what changed since this worker's last one: whoever has just been given the log's lock sees the log as it is, as on a computer;
//   in between, the same news comes as a message, which a worker hears when it next lets go;
//   a worker that never lets go and goes on looking asks after STALE ms all the same.
import { norm } from './fs.mjs';
const STALE = 250, KEEP = 5000;
/** the kernel's side */
export class Changes {
  constructor(tell = () => {}) { this.list = []; this.base = 0; this.tell = tell; this.told = 0; }
  get to() { return this.base + this.list.length; }
  add(...names) { for (const k of names) if (k) this.list.push(k); if (this.list.length > 2 * KEEP) { this.base += this.list.length - KEEP; this.list = this.list.slice(-KEEP); } if (!this.soon) { this.soon = true; queueMicrotask(() => { this.soon = false; const n = this.since(this.told); this.told = this.to; if (n) this.tell(n); }); } }
  /** null where nothing changed; `all` where so much did, or the one who asks is new, that nothing it holds may stand */
  since(seq) { if (seq === this.to) return null; if (!(seq >= this.base)) return { from: this.to, to: this.to, all: true }; return { from: seq, to: this.to, names: [...new Set(this.list.slice(seq - this.base))] }; }
}
/** a worker's side. `ask` is the waiting call; what it gives is kept by the path it was asked for */
export class Seen {
  constructor(now = () => performance.now(), later = (f) => setTimeout(f, 0)) { this.held = new Map(); this.seq = -1; this.fresh = -Infinity; this.now = now; this.later = later; }
  hear(n) { this.fresh = this.now(); if (!n || (this.seq < 0 && !n.all)) return; if (n.all || n.from > this.seq) this.held.clear(); for (const k of n.names ?? []) { if (k[0] === '=') { this.held.delete(k.slice(1)); continue; } for (let d = k; d; d = d.slice(0, d.lastIndexOf('/'))) this.held.delete(d); this.held.delete('/'); } this.seq = Math.max(this.seq, n.to); }
  get(name, what, ask, check) {
    if (this.now() - this.fresh > STALE && this.held.size) check();
    if (!this.waits) { this.waits = true; this.later(() => { this.waits = false; this.fresh = this.now(); }); }
    const h = this.held.get(name)?.get(what); if (h) { if (h.error) throw Object.assign(new Error(h.error.message), { code: h.error.code }); return h.value; }
    let keep; try { keep = { value: ask() }; } catch (e) { if (e.code !== 'ENOENT') throw e; keep = { error: { code: e.code, message: e.message } }; }
    if (!this.held.has(name)) this.held.set(name, new Map()); this.held.get(name).set(what, keep);   // after the answer came, and with it the news of what had changed by then
    if (keep.error) throw Object.assign(new Error(keep.error.message), { code: keep.error.code }); return keep.value;
  }
}
// A FILE THAT GROWS is not a folder that changes: the kernel marks a name with = where the folder's list is as it was (the file stood and stands, or it is a lock, which is in no list), and then only what was seen of the name itself is forgotten
export const marked = (names, stood, stands) => names.map((k, i) => (stood[i] === stands[i] ? '=' + k : k));
/** how a name stands in its folder's list */
export const listed = (G, k, more = false) => `${more || G.files.has(k) || G.big.has(k) || G.dirs.has(k)} ${G.dirs.has(k.slice(0, k.lastIndexOf('/')) || '/')}`;
export const LOOKS = new Set(['existsSync', 'statSync', 'lstatSync', 'readdirSync']);
/** the names a call changes, for the kernel's list */
export const touched = (fn, args, nameOf) => (['renameSync'].includes(fn) ? [norm(args[0]), norm(args[1])] : ['copyFileSync', 'linkSync', 'symlinkSync'].includes(fn) ? [norm(args[1])] : ['appendFileSync', 'writeFileSync', 'truncateSync', 'ftruncateSync', 'unlinkSync', 'mkdirSync'].includes(fn) || (fn === 'openSync' && /[wax+]/.test(String(args[1] ?? 'r'))) ? [nameOf(args[0])] : []);
