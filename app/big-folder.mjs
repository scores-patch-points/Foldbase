// big-folder.mjs: A BIG FOLDER. A file on its own is an entry in the shared log, and so costs memory on every device of everybody in the space. That is right for a few thousand files and wrong for a million: what a
// person's large data costs has to fall on that person. So a big folder is ONE entry (`bigfolder+`), whatever it holds. The list of what is in it lives beside the data, in the owner's own storage, in parts, and a
// device fetches a part when somebody looks at it. Somebody who never opens the folder has one entry, asks no place anything and keeps, carries and repairs nothing for it: no hash is in the entry, so nothing offers it.
//
// IN THE LOG   bigfolder+ { id, ws, name, k, step, at }          once
//              bigfolder= { id, shelf | name | at, left | files, size, h }   a device that writes in it (once each), a new name, a further copy, and how much is in it, said at most every LANES.folderSay
// AT THE PLACE every device that writes has a SHELF of its own, so that two of them never write the same object and neither can undo the other. On a shelf, all sealed and never changed once written, by number:
//              v<n>  the pieces of files, one after another, LANES.volume to a name. A file is a first number and a count
//              j     the record: what each write added and took away. THIS IS WHAT IS TRUE; the two below are made from it and can be made again
//              p     the parts of the list: LANES.pageFiles files each, in the order of their paths
//              h     the table of parts, one for each write; the highest number is the present one. The one before is kept whole until the next, in case the last was cut short
// Numbers are set aside in this device's own secrets before they are used, so that a break leaves a gap and never two things under one number.
//
// TWO DEVICES AT ONCE. Both are kept: the shelves are read as one list. Two files of one name are both shown. A deletion of another device's file is a note on one's own shelf, so it stands whichever is read first.
// THE LIST DAMAGED OR MISSING. A part that does not open is read out of the record instead; a table that does not open gives way to the one before, and then to the record alone. What the record has lost too cannot be
// named again: how many is said (list().lost, check()), and the pieces are left where they are. A device never starts an empty list over one it cannot find.
// WHAT THE STORAGE'S KEEPER CAN LEARN. No name, type or word. But: how many pieces and their sizes (so about how large each file is), how many parts the list has (so about how many files, within a thousand or so), when it
// is written and how much, how many devices write, when it is read, and which pieces go together when one file is read. Parts are filled up to LANES.padIndex; the pieces of files are not, and that is a choice of room over secrecy.
//
// Typed gaps: a piece holds one file, so a million tiny files are a million objects at the place; one piece goes at a time; a file in a folder cannot be renamed; deleting one file takes its pieces away but
// not a key of its own (the folder has one); order is by code unit (capitals first). Run against stand-ins only.
import { LANES } from './limits.mjs';
import * as SEAL from './keys/seg-figure/sealed.mjs';
import { deadSet } from './history.mjs';
import { placeOf, copiesOf, list as words } from './bulk-lane.mjs';

const te = new TextEncoder(), td = new TextDecoder();
const HEX32 = /^[0-9a-f]{32}$/, HEX64 = /^[0-9a-f]{64}$/, SHELF = /^[0-9a-f]{16}$/, BAD = /[\u0000-\u001f\\]/;   // regex-ok: a folder's id, its key's name, a shelf, what no path may hold
const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (s) => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(s)));
const random = (n) => hex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);
const less = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const inRuns = (runs, i) => runs.some(([a, b]) => i >= a && i <= b);
/** the first entry at or after `key`, in a list in order of paths */
const seat = (l, key) => { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (l[m][0] < key) a = m + 1; else b = m; } return a; };
/** the directories the files of one part are in, for the table of parts, so that a screen of directories is drawn from the table alone; nothing where they are many (then few parts make a screen) */
const outline = (l) => { const d = new Set(); for (const e of l) { d.add(e[0].slice(0, Math.max(0, e[0].lastIndexOf('/')))); if (d.size > 20) return null; } const a = [...d].sort(less); return a.join('').length > 1000 ? null : a; };   // typed gap: 20 and 1,000 are guesses
const gap = (g, why, more = {}) => Object.assign(new Error(why), { gap: g, ...more });

/** the big folders a log names: one entry read once each, whatever they hold */
export function folderIndex(view) {
  let n = 0, last = null, all = new Map();
  const add = (e) => {
    const b = e.body; if (!b || !HEX32.test(b.id)) return;
    if (e.op === 'bigfolder+') {
      if (all.has(b.id) || !HEX64.test(b.k) || !Number.isSafeInteger(b.step) || b.step < 4096 || b.step > 16 * 1024 * 1024) return;
      const f = { id: b.id, eid: e.id, ws: b.ws, name: String(b.name || 'Big folder').slice(0, 80), k: b.k, step: b.step, by: e.writer, files: 0, size: 0, places: new Map(), shelves: new Set(), hints: {} };
      for (const p of (Array.isArray(b.at) ? b.at : []).slice(0, 16)) { const x = placeOf(p); if (x) f.places.set(x.id, x); }
      all.set(b.id, f);
    } else if (e.op === 'bigfolder=' && all.has(b.id)) {
      const f = all.get(b.id);
      if (typeof b.name === 'string' && b.name.trim()) f.name = b.name.slice(0, 80);
      if (b.files !== undefined) { f.files = count(b.files); f.size = count(b.size); }
      if (SHELF.test(b.shelf) && f.shelves.size < LANES.mostShelves) f.shelves.add(b.shelf);
      if (b.h && typeof b.h === 'object') for (const s of f.shelves) if (count(b.h[s])) f.hints[s] = b.h[s];
      for (const p of (Array.isArray(b.at) ? b.at : []).slice(0, 16)) { const x = placeOf(p); if (x) f.places.set(x.id, x); }
      for (const id of Array.isArray(b.left) ? b.left : []) f.places.delete(id);
    }
  };
  const read = () => {
    const v = view(); if (n && (v.length < n || v[n - 1] !== last)) n = 0;
    let del = false, any = all.size > 0; for (let i = n; i < v.length; i++) { const op = v[i].op; if (op === 'retract' || op === 'tomb+') del = true; else if (op === 'bigfolder+') any = true; }
    if (del && any) n = 0;   // with no big folder there is nothing a deletion could change
    if (n === v.length && n) return;
    if (!n) { all = new Map(); const dead = deadSet(v); for (const e of v) if (!dead.has(e.id)) add(e); } else for (let i = n; i < v.length; i++) add(v[i]);
    n = v.length; last = v[n - 1];
  };
  return { get all() { read(); return all; } };
}

/** the files under a folder the person picked, in the order the list keeps, one directory of names in memory at a time: [{ path, open() }] */
export async function* walkFolder(handle, under = '') {
  const here = []; for await (const [name, h] of handle.entries()) here.push([h.kind === 'directory' ? `${name}/` : name, h]);
  for (const [name, h] of here.sort((a, b) => less(a[0], b[0]))) if (h.kind === 'directory') yield* walkFolder(h, under + name); else yield { path: under + name, open: () => h.getFile() };
}

/**
 * the big folders of one space. `gear` is the large-file lane's (bulk-lane.mjs): its places, its turns, its names.
 *   view, append, keys, secrets as there; destroy(k): this device's copy of a folder's key is wiped
 */
export function makeBigFolders({ view, append, keys, secrets, gear, destroy = async () => {}, changed = () => {}, limits = {}, now = () => Date.now(), sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); }) }) {
  const L = { ...LANES, ...limits }, index = folderIndex(view), listeners = new Set([changed]), jobs = new Map(), writers = new Map(), pages = new Map(), tables = new Map(), sizes = new Map();
  const { stop } = gear; let wakers = [];
  const tell = () => { for (const f of listeners) try { f(); } catch (e) { /* a listener must not stop a file */ } };
  const get = (id) => { const f = index.all.get(id); if (!f) throw new Error('there is no such folder here'); return f; };
  const mine = (f) => [...f.places.keys()].filter((id) => gear.places().has(id));   // the places of it this device can reach
  gear.probes.push(() => [...index.all.values()].flatMap((f) => [...f.places.values()].flatMap((place) => [...f.shelves].flatMap((s) => [0, 1].map((i) => ({ place, name: named(f, s, 'j'), i }))))));

  const loadJson = async (name) => { try { const b = await secrets.get(name); return b && b.length ? JSON.parse(td.decode(b)) : null; } catch (e) { return null; } };
  const saveJson = (name, v) => secrets.put(name, te.encode(JSON.stringify(v)));
  const keyOf = async (f) => { const raw = await keys.get(f.k); if (!raw) throw gap('no-key', 'Its key has not reached this device yet.'); return digest(`foldbase-big-folder/1|${hex(raw)}|${f.id}`); };
  const named = (f, shelf, kind) => `${f.id}|${shelf}|${kind}`, bound = (f, shelf, kind, i) => `bf|${named(f, shelf, kind)}|${i}`;
  const pack = (v) => { const b = te.encode(JSON.stringify(v)), out = new Uint8Array(Math.ceil((b.length + 1) / L.padIndex) * L.padIndex).fill(32); out.set(b); return out; };   // spaces, which JSON does not mind
  const home = (n) => [`v${Math.floor(n / L.volume)}`, n % L.volume];

  /** one object from whichever place gives one that opens: { raw, box }, or null when places answered and none has a good one. Throws 'away' when no place answered */
  async function fetchOne(f, shelf, kind, i, { not = null, key } = {}) {
    let answered = false; const at = mine(f).filter((id) => id !== not);
    for (const id of at) { try { const raw = await gear.ask(id, 'get', named(f, shelf, kind), i); answered = true; const box = raw && await SEAL.open(raw, key, bound(f, shelf, kind, i)); if (box) return { raw, box }; } catch (e) { if (gear.busy()) throw e; } }
    if (!answered) throw gap('away', whereItIs(f)); return null;
  }
  const whereItIs = (f) => (mine(f).length ? `${words(mine(f).map((id) => f.places.get(id).label))} is not answering.` : `It lives in ${words([...f.places.values()].map((p) => p.label))}, which is not connected on this device.`);
  const json = (o) => { try { return JSON.parse(td.decode(o.box)); } catch (e) { return null; } };

  // ---- reading -------------------------------------------------------------------------------------------------------------------
  const EVERY = 64;   // where a place cannot list, a table in every so many is kept, to step along by
  /** the highest number of `kind` at a place, or -1 */
  async function lastAt(f, id, shelf, kind, hint = 0) {
    const name = named(f, shelf, kind), runs = await gear.ask(id, 'have', name); if (runs) return runs.length ? runs.at(-1)[1] : -1;
    const there = async (i) => !!(await gear.ask(id, 'get', name, i)) || !!(await gear.ask(id, 'get', name, i + 1));
    let m = kind === 'h' ? Math.floor(hint / EVERY) * EVERY : 0; if (kind === 'h') while (await there(m + EVERY)) m += EVERY;
    let top = -1; for (let i = m, miss = 0; miss < 3; i++) if (await gear.ask(id, 'get', name, i)) { top = i; miss = 0; } else miss++; return top;
  }
  /** the table of one shelf as it stands now: { n, j, c, s, files, size, pages: [[first path, number, files]] | null }. `pages` null: no table opens, and the record is read instead */
  async function tableOf(f, shelf, key, { fresh = false } = {}) {
    const k = `${f.id}|${shelf}`, had = tables.get(k); if (had && !fresh) return had;
    let top = -1, answered = false; for (const id of mine(f)) try { top = Math.max(top, await lastAt(f, id, shelf, 'h', f.hints[shelf])); answered = true; } catch (e) { if (gear.busy()) throw e; }
    if (!answered) throw gap('away', whereItIs(f));
    let t = null; if (had && had.n === top && had.pages) return had;
    for (let i = top; i >= 0 && i > top - 4 && !t; i--) { const o = await fetchOne(f, shelf, 'h', i, { key }), v = o && json(o); if (v && Array.isArray(v.pages)) t = { ...v, n: i, behind: i < top }; }
    if (!t) { let j = -1; for (const id of mine(f)) try { j = Math.max(j, await lastAt(f, id, shelf, 'j')); } catch (e) { /* the others */ } t = { n: top, j, c: 0, s: 0, files: 0, size: 0, pages: null, none: j < 0 }; }
    tables.set(k, t); return t;
  }
  /** the record of one shelf, write by write: { i, c, ops }. Where the count jumps, writes are missing: `lost(n)` */
  async function* record(f, shelf, key, from, to, lost = () => {}) {
    let c = null; for (let i = from; i <= to; i++) { const o = await fetchOne(f, shelf, 'j', i, { key }), v = o && json(o); if (!v || !Array.isArray(v.ops)) continue; if (c === null ? from === 0 && v.c > 1 : v.c > c + 1) lost(v.c - (c ?? 0) - 1); c = v.c; yield { i, c, ops: v.ops }; }
    return c;
  }
  const entryOf = (op) => (op[0] === '+' ? op[1] : op[0] === 'x' ? [op[1], -1, op[2], op[3], op[4]] : null);
  /** files out of the record instead of a part: those with a path from `key` up to (not with) `end`, the first `most` of them. Twice through it, so that memory holds that many and the numbers taken away */
  async function fromRecord(f, shelf, key, t, start, end, most) {
    const gone = new Set(); let missing = 0, writes = 0; for await (const w of record(f, shelf, key, 0, t.j, (n) => { missing += n; })) { writes = w.c; for (const op of w.ops) if (op[0] === '-') gone.add(op[2]); }
    if (t.c > writes) missing += t.c - writes;
    let l = []; const keep = () => { l.sort((a, b) => less(a[0], b[0]) || a[3] - b[3]); l = l.filter((e, i) => !i || e[0] !== l[i - 1][0] || e[3] !== l[i - 1][3] || (e[1] === -1) !== (l[i - 1][1] === -1));   // a write that was made twice after a break names a file twice
      if (l.length > most) { let n = most; while (n < l.length && l[n][0] === l[n - 1][0]) n++; l = l.slice(0, n); } };
    for await (const w of record(f, shelf, key, 0, t.j)) { for (const op of w.ops) { const e = entryOf(op); if (e && e[0] >= start && (end === null || e[0] < end) && !(op[0] === '+' && gone.has(e[3]))) l.push(e); } if (l.length > most * 4) keep(); }
    keep(); return { l, more: l.length >= most, missing };
  }
  /** one part of the list: { l, lost } in order of paths. `lost`: how many of its files not even the record names */
  async function partOf(f, shelf, key, t, p) {
    const [first, slot, n] = t.pages[p], k = `${f.id}|${shelf}|${slot}`, had = pages.get(k); if (had) { pages.delete(k); pages.set(k, had); return had; }
    const o = await fetchOne(f, shelf, 'p', slot, { key }), v = o && json(o); let part;
    if (Array.isArray(v)) part = { l: v, lost: 0 }; else { const r = await fromRecord(f, shelf, key, t, p ? first : '', p + 1 < t.pages.length ? t.pages[p + 1][0] : null, n * 2); part = { l: r.l, lost: Math.max(0, n - r.l.length), mended: true }; }
    remember(k, part); return part;
  }
  const remember = (k, part) => { pages.set(k, part); while (pages.size > L.heldPages) pages.delete(pages.keys().next().value); };
  const pageAt = (t, key) => { let a = 0, b = t.pages.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (t.pages[m][0] <= key) a = m; else b = m - 1; } return a; };
  /** a place in one shelf's list, that moves forward */
  function cursor(f, shelf, key, t, note, level) {
    let l = [], i = 0, next = '', ended = false;
    const load = async (from) => {
      if (!t.pages) { const r = await fromRecord(f, shelf, key, t, from, null, L.pageFiles); l = r.l; i = 0; next = r.more && l.length ? `${l.at(-1)[0]}\u0000` : null; note({ lost: r.missing * L.commitFiles, about: true, once: shelf }); return; }
      if (!t.pages.length) { l = []; next = null; return; }
      const p = pageAt(t, from), dirs = t.pages[p][3];
      if (level !== null && dirs && !dirs.includes(level)) { l = dirs.map((d) => [`${d}/`, -2]).sort((x, y) => less(x[0], y[0])); i = l.findIndex((x) => `${x[0].slice(0, -1)}0` > from); if (i < 0) i = l.length; next = p + 1 < t.pages.length ? t.pages[p + 1][0] : null; return; }   // no file of the directory on screen is in this part: which directories are is known from the table. One that began in an earlier part counts until it is passed ('0' is the sign after '/')
      const part = await partOf(f, shelf, key, t, p); if (part.lost) note({ lost: part.lost, once: `${shelf}|${t.pages[p][1]}` }); if (part.mended) note({ mended: true });
      l = part.l; i = seat(l, from); next = p + 1 < t.pages.length ? t.pages[p + 1][0] : null;
    };
    return {
      async peek() { while (i >= l.length) { if (ended || next === null) { ended = true; return null; } await load(next); } return l[i]; },
      step() { i++; },
      async seek(to) { if (ended) return; if (i < l.length && l.at(-1)[0] >= to) { i = Math.max(i, seat(l, to)); return; } if (next === null) { ended = true; i = l.length; return; } l = []; i = 0; await load(to > next ? to : next); if (i < l.length && l[i][0] < to) i = seat(l, to); },
      start: (from) => load(from), shelf,
    };
  }
  /** the shelves as one list from `start` on. next() -> [{ path, size, mtime, s, shelf, type }] all the files of the next path (none, when it was deleted), or null at the end */
  async function reader(f, start, { fresh = false, note = () => {}, level = null } = {}) {
    const key = await keyOf(f), cs = [], ts = [];
    for (const shelf of f.shelves) { let t = await tableOf(f, shelf, key, { fresh }); if (t.none) { if (f.files) note({ none: true }); continue; } if (t.behind) { note({ mended: true }); let j = t.j; for (const id of mine(f)) try { j = Math.max(j, await lastAt(f, id, shelf, 'j')); } catch (e) { /* the others */ } t = { ...t, j, pages: null }; }   /* the newest table does not open: the record has what the one before lacks */ ts.push([shelf, t]); }
    if (ts.some(([, t]) => t.tombs)) level = null;   // one device took away files of another: only the files themselves say what is left
    for (const [shelf, t] of ts) { const c = cursor(f, shelf, key, t, note, level); await c.start(start); cs.push(c); }
    return {
      async next() {
        let path = null; for (const c of cs) { const e = await c.peek(); if (e && (path === null || e[0] < path)) path = e[0]; } if (path === null) return null;
        const here = [], gone = new Set();
        for (const c of cs) for (let e; (e = await c.peek()) && e[0] === path; c.step()) if (e[1] === -1) gone.add(`${e[4]}|${e[3]}`); else if (e[1] === -2) here.push({ path, s: -1, shelf: c.shelf }); else here.push({ path, size: e[1], mtime: e[2], s: e[3], type: e[4] || '', shelf: c.shelf });
        return Object.assign(here.filter((x) => !gone.has(`${x.shelf}|${x.s}`)), { path });
      },
      async seek(to) { for (const c of cs) await c.seek(to); },
      async path() { let p = null; for (const c of cs) { const e = await c.peek(); if (e && (p === null || e[0] < p)) p = e[0]; } return p; },
    };
  }
  /** what a reading met on the way, for the person: `lost` files that can no longer be named, `mended` when the record stood in for a part, `none` when no list was found at all */
  const notes = () => { const seen = new Set(), n = { lost: 0, about: false, mended: false, none: false }; return { n, note(x) { if (x.once) { if (seen.has(x.once)) return; seen.add(x.once); } n.lost += x.lost || 0; if (x.lost && x.about) n.about = true; n.mended ||= !!x.mended; n.none ||= !!x.none; } }; };

  // ---- writing: one device, its own shelf --------------------------------------------------------------------------------------------
  const secretOf = (f) => `big-folder:${f.id}`;
  /** this device's shelf, ready to be written on */
  async function writer(f, { again = false } = {}) {
    const had = writers.get(f.id); if (had) return had;
    let st = await loadJson(secretOf(f)); const key = await keyOf(f);
    if (!st) { const at = mine(f)[0]; if (!at) throw stop(whereItIs(f), { needsPlace: true }); st = { shelf: random(8), at, s: 0, r: 0, j: 0, p: 0, h: 0, cut: [], part: null, said: null, to: {} }; await saveJson(secretOf(f), st); }
    if (!f.shelves.has(st.shelf)) append('bigfolder=', { id: f.id, shelf: st.shelf });
    const w = { st, key, save: () => saveJson(secretOf(f), st), t: { n: -1, j: -1, c: 0, s: 0, files: 0, size: 0, tombs: 0, pages: [], old: [] } };
    st.s = st.r;   // what was set aside and not used is not used again
    let used = 0;
    if (st.h || st.j) {
      const t = await tableOf(f, st.shelf, key, { fresh: true });
      if (t.none && st.h) throw stop(`The list of this folder cannot be found in ${f.places.get(st.at)?.label || 'its place'}. Nothing is written until it is back.`, { over: true });
      if (t.pages) { w.t = { ...t, pages: t.pages.map((x) => [...x]), old: t.old || [] }; used = t.s; }
      let more = false; for await (const x of record(f, st.shelf, key, t.pages ? t.j + 1 : 0, Math.max(st.j - 1, t.j))) { await apply(f, w, x.ops); w.t.j = x.i; w.t.c = x.c; more = true; for (const op of x.ops) if (op[0] === '+') used = Math.max(used, op[1][3] + Math.max(1, Math.ceil(op[1][1] / f.step))); }   // written down and not yet in the list
      if (more || !t.pages) await table(f, w);
    }
    if (!again && st.r > used) {   // pieces of files that a break left without a line in the record: taken away, but for the file that can be gone on with
      const p = st.part, n = p ? Math.ceil(p.size / f.step) : 0; if (p && p.s >= used) st.cut.push([st.shelf, used, p.s - used], [st.shelf, p.s + n, st.r - p.s - n]); else st.cut.push([st.shelf, used, st.r - used]); st.cut = st.cut.filter((x) => x[2] > 0);
    }
    writers.set(f.id, w); await sweep(f, w); return w;
  }
  async function put(f, w, kind, i, box) {
    const raw = await SEAL.seal(box, w.key, bound(f, w.st.shelf, kind, i));
    for (let tries = 0; ; tries++) try { return await gear.put(w.st.at, named(f, w.st.shelf, kind), i, raw); } catch (e) { if (tries === 2 || e.say || e.code || e.status < 500 || e.status === 507 || gear.busy()) throw e; await sleep(L.retry[0]); }   // a hiccup: the same bytes under the same number
  }
  const take = async (w, k) => { const n = w.st[k]++; await w.save(); return n; };
  /** the parts these changes fall in, written again */
  async function apply(f, w, ops) {
    const t = w.t, by = new Map(), at = (path) => { const p = t.pages.length ? pageAt(t, path) : 0; return by.get(p) || by.set(p, { add: [], del: new Set() }).get(p); };
    for (const op of ops) { const e = entryOf(op); if (e) at(e[0]).add.push(e); else at(op[1]).del.add(op[2]); }
    for (const p of [...by.keys()].sort((a, b) => b - a)) {   // from the last, so the numbers of those before still hold
      const { add, del } = by.get(p), was = t.pages[p] ? (await partOf(f, w.st.shelf, w.key, t, p)).l : [], ids = new Set(was.map((e) => `${e[3]}|${e[1] === -1 ? e[4] : ''}`));
      const fresh = add.filter((e) => !ids.has(`${e[3]}|${e[1] === -1 ? e[4] : ''}`)), kept = was.filter((e) => e[1] === -1 || !del.has(e[3])).concat(fresh.filter((e) => e[1] === -1 || !del.has(e[3]))).sort((a, b) => less(a[0], b[0]));
      for (const e of was) if (e[1] !== -1 && del.has(e[3])) { t.files--; t.size -= e[1]; }
      for (const e of fresh) if (e[1] === -1) { t.files--; t.size -= e[2]; t.tombs = (t.tombs || 0) + 1; } else if (!del.has(e[3])) { t.files++; t.size += e[1]; }
      const parts = []; for (let a = 0; a < kept.length;) { let b = Math.min(kept.length, a + L.pageFiles); while (b < kept.length && kept[b][0] === kept[b - 1][0]) b++; const l = kept.slice(a, b), slot = await take(w, 'p'); await put(f, w, 'p', slot, pack(l)); remember(`${f.id}|${w.st.shelf}|${slot}`, { l, lost: 0 }); parts.push([l[0][0], slot, l.length, outline(l)]); a = b; }
      if (t.pages[p]) t.dropped = [...(t.dropped || []), t.pages[p][1]]; t.pages.splice(p, t.pages[p] ? 1 : 0, ...parts);
    }
  }
  /** the table, written and read back; then what the one before last needed is let go */
  async function table(f, w) {
    const t = w.t, st = w.st, n = await take(w, 'h'), let_go = t.old || [], v = { v: 1, j: t.j, c: t.c, s: st.s, files: t.files, size: t.size, tombs: t.tombs || 0, pages: t.pages, old: t.dropped || [] };
    await put(f, w, 'h', n, pack(v));
    const back = await gear.ask(st.at, 'get', named(f, st.shelf, 'h'), n); if (!back || !await SEAL.open(back, w.key, bound(f, st.shelf, 'h', n))) throw stop(`${f.places.get(st.at).label} did not give back what was put there. Trying again.`, { wait: L.retry[1] });
    w.t = { ...v, pages: t.pages, n, old: v.old }; tables.set(`${f.id}|${st.shelf}`, w.t);
    const cut = async (kind, i) => { try { await gear.ask(st.at, 'cut', named(f, st.shelf, kind), i); } catch (e) { /* only room is lost */ } };
    for (const p of let_go) await cut('p', p);
    w.lists ??= (await gear.ask(st.at, 'have', named(f, st.shelf, 'h'))) !== null;
    if (w.lists) { if (n > 1) await cut('h', n - 2); } else if (n && n % EVERY === 0) for (let i = Math.max(1, n - 2 * EVERY + 1); i < n - EVERY; i++) await cut('h', i);
  }
  /** one write: first what is true (the record), then the list made from it */
  async function commit(f, w, ops) {
    if (!ops.length) return; const j = await take(w, 'j');
    await put(f, w, 'j', j, pack({ c: w.t.c + 1, ops })); w.t.j = j; w.t.c++;
    await apply(f, w, ops); await table(f, w); tell();
  }
  /** pieces of files that were deleted, taken away; what could not be is kept in mind for the next time */
  async function sweep(f, w) {
    if (!w.st.cut.length) return; const left = [];
    for (const [shelf, s, n] of w.st.cut) for (let i = s; i < s + n; i++) { const [v, x] = home(i); try { await gear.ask(w.st.at, 'cut', named(f, shelf, v), x); } catch (e) { left.push([shelf, i, s + n - i]); break; } }
    w.st.cut = left; await w.save();
  }
  const queue = new Map();   // one write at a time on a folder
  const inTurn = (id, work) => { const p = (queue.get(id) || Promise.resolve()).catch(() => {}).then(work); queue.set(id, p); return p; };

  // ---- jobs: what is under way, and waits when it has to ------------------------------------------------------------------------------
  /** do `work`, and again until it is done: a place that does not answer is waited for, and what only the person can put right waits for the person. Nothing goes anywhere else meanwhile */
  async function persist(job, work) {
    for (let tries = 0; ;) {
      if (job.stopped || gear.busy()) throw stop('stopped', { over: true });
      try { const v = await work(); job.why = ''; job.held = job.metered = job.signIn = false; return v; }
      catch (e) {
        if (e.over || e.gap === 'no-key' || gear.busy()) throw e;
        job.why = e.say || (e.gap ? e.message : gear.plain(e, job.label)); job.metered = !!e.metered; job.signIn = !!e.needsPlace || e.status === 401 || e.status === 403 || e.code === 'signed-out'; job.held = job.signIn || e.code === 'needs-permission'; tell();
        const wait = job.held ? null : e.wait || (e.status === 507 ? L.retry.at(-1) : L.retry[Math.min(tries++, L.retry.length - 1)]);
        await Promise.race([new Promise((r) => wakers.push(r)), ...(wait === null ? [] : [sleep(wait)])]);
      }
    }
  }
  function begin(f, kind, label) { const job = { key: random(4), id: f.id, name: f.name, kind, label, files: 0, bytes: 0, skipped: [], skippedCount: 0, why: '', held: false }; jobs.set(job.key, job); tell(); return job; }
  const end = (job) => { jobs.delete(job.key); tell(); };
  const pathOf = (p) => { const s = String(p || '').split('/').filter((x) => x && x !== '.' && x !== '..').join('/'); return s && s.length <= 1024 && !BAD.test(s) ? s : null; };

  /** what the entry in the log says of how much is in it: said once at first, then now and then, however much is written */
  async function say(old, w) {
    const f = index.all.get(old.id); if (!f) return;   // as the log has it now: this device's own shelf may be new in it
    const key = w.key; let files = 0, size = 0; const h = {}; for (const shelf of f.shelves) { let t = null; try { t = await tableOf(f, shelf, key, { fresh: shelf !== w.st.shelf }); } catch (e) { return; } files += t.files; size += t.size; h[shelf] = Math.max(0, t.n); }
    sizes.set(f.id, { files, size }); const was = w.st.said; if (was && was.files === files && was.size === size) return;
    const due = was ? was.at + L.folderSay - now() : 0; if (due > 0) { if (!w.timer) { w.timer = setTimeout(() => { w.timer = null; if (!gear.busy() && index.all.has(f.id)) say(f, w).catch(() => {}); }, due); w.timer.unref?.(); } return; }
    w.st.said = { at: now(), files, size }; await w.save(); append('bigfolder=', { id: f.id, files: Math.max(0, files), size: Math.max(0, size), h });
  }

  async function addAll(f, source, job) {
    const w = await persist(job, () => writer(f)), st = w.st, step = f.step; let batch = [], began = now(), look = null;
    const byPath = new Map(), at = async (p) => { if (!look || look.at > p) look = await reader(f, p); else await look.seek(p); look.at = p; return (await look.path()) === p ? look.next() : []; };
    const free = async (path, size, mtime) => {   // the name it can have; null when this very file is here
      const dot = path.lastIndexOf('.'), cut = dot > path.lastIndexOf('/') + 1 ? dot : path.length;
      for (let k = 1; ; k++) {
        const p = k === 1 ? path : `${path.slice(0, cut)} (${k})${path.slice(cut)}`, here = await persist(job, () => at(p)), all = byPath.has(p) ? [...here, byPath.get(p)] : here;
        if (!all.length) return p; if (all.some((x) => x.size === size && x.mtime === mtime)) return null;
      }
    };
    const flush = async () => {
      if (!batch.length) return;
      // there before it is written down: each place is asked for the pieces of this batch, what it does not list is sent again, and one is read back
      await persist(job, async () => {
        const runs = new Map(); for (const x of batch) for (let i = 0; i < x.n; i++) { const [v, at] = home(x.s + i); if (!runs.has(v)) runs.set(v, await gear.ask(st.at, 'have', named(f, st.shelf, v))); const r = runs.get(v); if (r && !inRuns(r, at)) await sendPiece(f, w, x, i, step); }
        const x = batch.findLast((y) => y.n); if (x) { const [v, at] = home(x.s + x.n - 1), raw = await gear.ask(st.at, 'get', named(f, st.shelf, v), at); if (!raw || !await SEAL.open(raw, w.key, bound(f, st.shelf, v, at))) { if (raw) await gear.ask(st.at, 'cut', named(f, st.shelf, v), at); await sendPiece(f, w, x, x.n - 1, step); throw stop(`${job.label} did not give back what was put there. Trying again.`, { wait: L.retry[0] }); } }
      });
      const ops = batch.map((x) => ['+', [x.path, x.size, x.mtime, x.s, ...(x.type ? [x.type] : [])]]);
      await writeDown(f, w, job, ops); batch = []; byPath.clear(); began = now(); look = null;
    };
    try { for await (const item of source) {
      if (job.stopped) break;
      const path = pathOf(item.path); let file = null; try { file = item.file || await item.open(); } catch (e) { /* said below */ }
      if (!path || !file) { job.skippedCount++; if (job.skipped.length < 100) job.skipped.push(String(item.path)); continue; }
      if (w.t.files + batch.length >= L.mostFolderFiles) throw stop('This folder is full. Start another big folder for the rest.', { over: true });
      const size = file.size, mtime = count(file.lastModified), p = await free(path, size, mtime); if (p === null) { job.files++; job.bytes += size; continue; }
      const n = Math.ceil(size / step), room = Math.max(1, n), half = st.part && st.part.path === p && st.part.size === size && st.part.mtime === mtime ? st.part : null;
      const x = { path: p, size, mtime, n, file, type: String(file.type || '').slice(0, 80), s: half ? half.s : st.s };
      if (!half) { st.s += room; if (st.r < st.s) { st.r = st.s + L.reserve; await w.save(); } }
      try {
        for (let i = half ? half.done : 0; i < n; i++) {
          await persist(job, () => sendPiece(f, w, x, i, step)); job.bytes += Math.min(step, size - i * step);
          if (n > L.journalEvery && (i + 1) % L.journalEvery === 0) { if (st.part && st.part.s !== x.s) st.cut.push([st.shelf, st.part.s, Math.ceil(st.part.size / step)]); st.part = { path: p, size, mtime, s: x.s, done: i + 1 }; await w.save(); } tell();
        }
      } catch (e) { if (!e.unreadable) throw e; job.skippedCount++; if (job.skipped.length < 100) job.skipped.push(p); st.cut.push([st.shelf, x.s, n]); continue; }
      if (st.part && st.part.s === x.s) { st.part = null; }
      batch.push(x); byPath.set(p, x); job.files++; if (batch.length >= L.commitFiles || now() - began >= L.commitMs) await flush();
    }
    await flush();
    } catch (e) { if (!gear.busy()) for (const x of batch) st.cut.push([st.shelf, x.s, x.n]); throw e; }
    await say(f, w);
  }
  async function sendPiece(f, w, x, i, step) {
    let b; try { b = new Uint8Array(await x.file.slice(i * step, Math.min(x.size, (i + 1) * step)).arrayBuffer()); } catch (e) { b = null; }
    if (!b || b.length !== Math.min(step, x.size - i * step)) throw stop('It could not be read, or it changed while it was being copied.', { over: true, unreadable: true });
    const [v, at] = home(x.s + i); await put(f, w, v, at, b);
  }
  /** a write that waits like any other. A break in the middle is put right by reading the shelf again from what the place has */
  async function writeDown(f, w, job, ops) {
    let tried = false; await persist(job, async () => {
      if (!tried) { tried = true; return commit(f, w, ops); }
      // the record may or may not have it: the shelf is read as it is, and what is missing is written again (a file already there is not listed twice: `apply` knows it by its number)
      writers.delete(f.id); tables.delete(`${f.id}|${w.st.shelf}`); Object.assign(w, await writer(f, { again: true })); writers.set(f.id, w); await commit(f, w, ops);
    });
  }

  // ---- a further copy ---------------------------------------------------------------------------------------------------------------
  /** bring place `to` up to where the folder stands. Objects move as they are, sealed. What was deleted is taken from the copy because the record says so, never because the first place lacks it: a loss there is not copied */
  async function mirror(f, to, job) {
    const key = await keyOf(f), all = await loadJson(`big-copy:${f.id}`) || {}, mark = (all[to] ||= {});
    for (const shelf of f.shelves) {
      const m = (mark[shelf] ||= { h: -1, v: 0, s: 0, j: 0, pages: [] }), t = await persist(job, () => tableOf(f, shelf, key, { fresh: true })); if (t.none || !t.pages || m.h >= t.n) continue;
      const move = async (kind, i) => persist(job, async () => { const o = await fetchOne(f, shelf, kind, i, { not: to, key }); if (!o) return null; await gear.put(to, named(f, shelf, kind), i, o.raw); job.bytes += o.raw.length; tell(); return o; });
      for (let v = m.v; v * L.volume < t.s; v++) {
        const name = named(f, shelf, `v${v}`), can = await persist(job, () => gear.ask(to, 'have', name)), there = can || [], from = []; let blind = false;
        for (const id of mine(f)) if (id !== to) try { const r = await gear.ask(id, 'have', name); if (r) from.push(...r); else blind = true; } catch (e) { /* the others */ }
        for (let i = 0; i < L.volume && v * L.volume + i < t.s; i++) {
          const n = v * L.volume + i; if (can === null && n < m.s) continue;   // a place that cannot list: what was sent before is known from here
          if ((blind || inRuns(from, i)) && !inRuns(there, i)) await move(`v${v}`, i); m.s = Math.max(m.s, n + 1); if (can === null && n % L.journalEvery === 0) await saveJson(`big-copy:${f.id}`, all);
        }
        if ((v + 1) * L.volume <= t.s) { m.v = v + 1; await saveJson(`big-copy:${f.id}`, all); }
      }
      for (let i = m.j; i <= t.j; i++) { const o = await move('j', i), v = o && json(o); for (const op of (v && v.ops) || []) if (op[0] === '-' || op[0] === 'x') { const [s, n, on] = op[0] === '-' ? [op[2], op[3], shelf] : [op[3], op[5], op[4]]; for (let k = s; k < s + n; k++) { const [vol, at] = home(k); await persist(job, () => gear.ask(to, 'cut', named(f, on, vol), at)); } } }
      const old = new Set(m.pages); for (const [, slot] of t.pages) if (!old.delete(slot) && !await move('p', slot)) throw stop('It changed while it was being copied, or a part of its list is damaged.', { over: true });
      if (!await move('h', t.n)) throw stop('It changed while it was being copied.', { over: true });
      const back = await persist(job, () => gear.ask(to, 'get', named(f, shelf, 'h'), t.n)); if (!back || !await SEAL.open(back, key, bound(f, shelf, 'h', t.n))) throw stop(`${job.label} did not give back what was put there.`, { over: true });
      for (const slot of old) await gear.ask(to, 'cut', named(f, shelf, 'p'), slot).catch(() => {}); if (m.h >= 0) await gear.ask(to, 'cut', named(f, shelf, 'h'), m.h).catch(() => {});
      Object.assign(m, { h: t.n, j: t.j + 1, pages: t.pages.map((p) => p[1]) }); await saveJson(`big-copy:${f.id}`, all);
    }
  }
  async function copyTo(id, to) {
    const f = get(id), p = gear.places().get(to); if (!p) throw new Error('choose where the copy should live');
    const had = [...jobs.values()].find((j) => j.id === id && j.kind === 'copy' && j.to === to); if (had) return had.done;
    const job = begin(f, 'copy', p.label); job.to = to;
    return (job.done = (async () => { try { await mirror(f, to, job); if (!f.places.has(to)) append('bigfolder=', { id, at: [placeOf({ id: to, kind: p.kind, label: p.label, ...(p.on ? { on: p.on } : {}) })] }); return true; } finally { end(job); } })());
  }
  /** the further copies are brought up to date after a change, one after another; one that is away is brought up to date when somebody next changes or looks after the folder */
  const follow = (f) => { const w = writers.get(f.id); if (w) for (const id of mine(f)) if (id !== w.st.at) copyTo(f.id, id).catch(() => {}); };

  const folders = {
    limits: L, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** is this the time to offer one? A person with a few files is never asked */
    offer: (adding, loose) => adding >= L.folderBatch || (adding > 1 && loose + adding > L.looseFiles),
    placeIds: (id) => [...get(id).places.keys()], kinds: (id) => [...get(id).places.values()].map((p) => p.kind),
    /** what everybody sees, from the one entry: { id, name, files, size, by, places, here }. `here`: this device has storage of it connected */
    all: () => [...index.all.values()].map((f) => folders.info(f.id)),
    info(id) { const f = index.all.get(id); if (!f) return null; const s = sizes.get(id) || f; return { id, eid: f.eid, ws: f.ws, name: f.name, files: s.files, size: s.size, by: f.by, places: [...f.places.values()].map((p) => p.label), here: mine(f).length > 0 }; },
    async create({ name, ws, at }) {
      await gear.loaded; const p = gear.places().get(at); if (!p) throw new Error('choose where it should live');
      const id = random(16), k = random(32); await keys.make(k); append('bigfolder+', { id, ws, name: String(name || 'Big folder').slice(0, 80), k, step: L.piece, at: [placeOf(p)] }); return id;
    },
    rename(id, name) { get(id); append('bigfolder=', { id, name: String(name).slice(0, 80) }); },
    /** put files in: `source` is a list or a stream of { path, file } or { path, open() }, best in the order of paths. What is there already (path, size and time) is passed over, so after a break the same is simply added again. -> { files, skipped, skippedCount } */
    add(id, source) {
      const f = get(id); const job = begin(f, 'add', [...f.places.values()][0]?.label || 'its place');
      return inTurn(id, async () => { await gear.loaded; try { await addAll(f, source, job); return { files: job.files, skipped: job.skipped, skippedCount: job.skippedCount, stopped: !!job.stopped }; } finally { end(job); follow(f); } });
    },
    /** what is directly in one directory: { rows: [{ dir } | { path, name, size, mtime, type, shelf, s, twin }], next, lost, about, mended, none }. `next` is where to go on from */
    async list(id, dir = '', { from = null, limit = L.shownFiles, fresh = from === null } = {}) {
      await gear.loaded; const f = get(id), under = dir ? `${dir}/` : '', met = notes(), rows = []; if (!f.shelves.size) return { rows, next: null, ...met.n };
      const r = await reader(f, from ?? under, { fresh, note: met.note, level: dir }); let next = null;
      for (let g; (g = await r.next());) {
        if (!g.path.startsWith(under)) break; if (!g.length) continue; const rest = g.path.slice(under.length), cut = rest.indexOf('/');
        if (rows.length >= limit) { next = g.path; break; }
        if (cut >= 0) { rows.push({ dir: under + rest.slice(0, cut), name: rest.slice(0, cut) }); await r.seek(`${under}${rest.slice(0, cut)}0`); }   // '0' is the sign after '/': past all that is under it
        else for (const x of g) rows.push({ ...x, name: rest, ...(g.length > 1 ? { twin: true } : {}) });
      }
      return { rows, next, ...met.n };
    },
    /** files with these words in their path, read part by part: { rows, more } */
    async find(id, text, { limit = L.shownFiles, stopped = () => false } = {}) {
      await gear.loaded; const f = get(id), want = String(text).toLowerCase(), rows = [], r = await reader(f, '', { fresh: true });
      for (let g; (g = await r.next()) && !stopped();) for (const x of g) if (x.path.toLowerCase().includes(want)) { if (rows.length >= limit) return { rows, more: true }; rows.push({ ...x, name: x.path }); } return { rows, more: false };
    },
    /** read one file (a row of list or find) from where it lives: { name, type, size, read(from, to), live() }. Only the pieces that cover what is asked are fetched */
    async open(id, row) {
      await gear.loaded; const f = get(id), key = await keyOf(f), cache = new Map(), step = f.step;
      const piece = (i) => { let p = cache.get(i); if (p) return p; const [v, at] = home(row.s + i); p = fetchOne(f, row.shelf, v, at, { key }).then((o) => { if (!o || o.box.length !== Math.min(step, row.size - i * step)) throw gap('no-copy', 'Part of this file is missing where it lives.'); return o.box; }); cache.set(i, p); p.catch(() => cache.delete(i)); if (cache.size > L.heldPieces) cache.delete(cache.keys().next().value); return p; };
      return { name: row.path.split('/').at(-1), type: row.type || '', size: row.size, live: () => index.all.has(id), async read(from, to) {
        const a = Math.max(0, from), b = Math.min(row.size, to); if (b <= a) return new Uint8Array(0); const out = new Uint8Array(b - a);
        for (let i = Math.floor(a / step); i * step < b; i++) { const bytes = await piece(i), start = i * step; out.set(bytes.subarray(Math.max(0, a - start), Math.min(bytes.length, b - start)), Math.max(0, start - a)); } return out;
      } };
    },
    /** where one file (a row) lives: [{ id, label, look() -> { at, bytes, plain } | null }], its last piece exactly as the place holds it. `look` is null where this device does not reach the place */
    homes(id, row) {
      const f = get(id), n = Math.ceil(row.size / f.step); return [...f.places.values()].map((p) => ({ id: p.id, label: p.label, look: !gear.places().has(p.id) || !n ? null : async () => {
        const [v, at] = home(row.s + n - 1), name = named(f, row.shelf, v), bytes = await gear.ask(p.id, 'get', name, at); if (!bytes) return null;
        return { at: `${await gear.nameAt(p.id, name)}/${at}`, bytes, plain: await SEAL.open(bytes, await keyOf(f), bound(f, row.shelf, v, at)) };
      } }));
    },
    /** delete files (rows), or everything under a directory ({ dir }). Their pieces are taken away; a further copy follows */
    remove(id, what) {
      const f = get(id), job = begin(f, 'remove', [...f.places.values()][0]?.label || 'its place');
      return inTurn(id, async () => {
        try {
          const w = await persist(job, () => writer(f)), one = async (rows) => {
            const n = (x) => Math.ceil(x.size / f.step), ops = rows.map((x) => (x.shelf === w.st.shelf ? ['-', x.path, x.s, n(x)] : ['x', x.path, x.size, x.s, x.shelf, n(x)]));
            w.st.cut.push(...rows.filter((x) => x.size).map((x) => [x.shelf, x.s, n(x)])); await writeDown(f, w, job, ops); await sweep(f, w); job.files += rows.length; tell();
          };
          if (Array.isArray(what)) for (let i = 0; i < what.length; i += L.commitFiles) await one(what.slice(i, i + L.commitFiles));
          else for (const under = `${what.dir}/`; !job.stopped;) { const r = await persist(job, () => reader(f, under)), rows = []; for (let g; rows.length < L.commitFiles && (g = await r.next()) && g.path.startsWith(under);) rows.push(...g); if (!rows.length) break; await one(rows); }
          await say(f, w); return job.files;
        } finally { end(job); follow(f); }
      });
    },
    copyTo,
    /** what the person who looks after it sees: { places: [{ id, label, reachable, free, behind }], copies, line, action, waiting } */
    async upkeep(id) {
      await gear.loaded; const f = get(id), key = await keyOf(f).catch(() => null), places = [], top = {};
      if (key && mine(f).length && !writers.has(id) && await loadJson(secretOf(f))) await inTurn(id, () => writer(f)).catch(() => {});   // what a break left half written is finished
      for (const p of f.places.values()) { const x = { id: p.id, label: p.label, reachable: false, free: null, behind: false, h: {} }; places.push(x); if (gear.places().has(p.id)) try { for (const s of f.shelves) { x.h[s] = await lastAt(f, p.id, s, 'h', f.hints[s]); top[s] = Math.max(top[s] ?? -1, x.h[s]); } x.reachable = true; x.free = await gear.ask(p.id, 'free', '').catch(() => null); } catch (e) { /* not reachable */ } }
      for (const x of places) x.behind = x.reachable && [...f.shelves].some((s) => x.h[s] < top[s]);
      if (key && f.shelves.size) try { let files = 0, size = 0; for (const s of f.shelves) { const t = await tableOf(f, s, key, { fresh: true }); files += t.files; size += t.size; } sizes.set(id, { files, size }); } catch (e) { /* as the log says */ }
      const whole = [...f.places.values()].filter((p) => !places.find((x) => x.id === p.id).behind), copies = copiesOf(whole), names = words(whole.map((p) => p.label)), late = places.filter((x) => x.behind).map((x) => x.label);
      const line = `${copies <= 1 ? `One copy: ${names}. If that is lost, so is everything in it.` : `${copies} copies: ${names}.`}${late.length ? ` ${words(late)} ${late.length > 1 ? 'are' : 'is'} missing the latest changes.` : ''}${places.some((x) => !x.reachable) ? ` Not seen from this device: ${words(places.filter((x) => !x.reachable).map((x) => x.label))}.` : ''}`;
      return { places: places.map(({ h, ...x }) => x), copies, line, ...(copies <= 1 ? { action: 'second-copy' } : {}), waiting: folders.jobs().filter((j) => j.id === id) };
    },
    /** look at everything: is each file's every piece there? { files, missing (how many), names (some of them), unnamed (pieces no list names), lost, about, mended, sure }. `sure` false: a place could not say what it holds */
    async check(id) {
      await gear.loaded; const f = get(id), key = await keyOf(f), met = notes(), out = { files: 0, missing: 0, names: [], unnamed: 0, sure: true }, runs = new Map(), seen = new Map();
      const there = async (shelf, v) => { const k = `${shelf}|${v}`; if (!runs.has(k)) { const r = []; let any = false; for (const pid of mine(f)) try { const x = await gear.ask(pid, 'have', named(f, shelf, v)); if (x) { r.push(...x); any = true; } } catch (e) { /* the others */ } if (!any) out.sure = false; runs.set(k, any ? r : null); } return runs.get(k); };
      const r = await reader(f, '', { fresh: true, note: met.note });
      for (let g; (g = await r.next());) for (const x of g) { out.files++; let ok = true; for (let i = 0; i < Math.ceil(x.size / f.step); i++) { const [v, at] = home(x.s + i), l = await there(x.shelf, v); if (l && !inRuns(l, at)) ok = false; else seen.set(x.shelf, (seen.get(x.shelf) || 0) + 1); } if (!ok) { out.missing++; if (out.names.length < 100) out.names.push(x.path); } }
      for (const shelf of f.shelves) { const t = await tableOf(f, shelf, key); let have = 0; for (let v = 0; v * L.volume < Math.max(t.s, 1); v++) { const set = new Set(); for (const [a, b] of await there(shelf, `v${v}`) || []) for (let i = a; i <= b; i++) set.add(i); have += set.size; } out.unnamed += Math.max(0, have - (seen.get(shelf) || 0)); }
      const w = writers.get(id) || (await loadJson(secretOf(f)) ? await writer(f).catch(() => null) : null);   // a part of one's own shelf that had to be read from the record is written again
      if (w && met.n.mended) await inTurn(id, async () => { for (let p = w.t.pages.length - 1; p >= 0; p--) { const slot = w.t.pages[p][1], o = await fetchOne(f, w.st.shelf, 'p', slot, { key }); if (o && json(o)) continue; pages.delete(`${f.id}|${w.st.shelf}|${slot}`); const part = await partOf(f, w.st.shelf, key, w.t, p), n = await take(w, 'p'); await put(f, w, 'p', n, pack(part.l)); w.t.files -= part.lost; w.t.pages[p] = [w.t.pages[p][0], n, part.l.length, outline(part.l)]; w.t.dropped = [slot]; } await table(f, w); });
      return { ...out, ...met.n };
    },
    /** delete it and all that is in it, everywhere this device can reach: -> [{ name, state }] of its places */
    async erase(id) {
      await gear.loaded; const f = get(id); for (const j of jobs.values()) if (j.id === id) j.stopped = true; for (const w of wakers.splice(0)) w();
      const key = await keyOf(f).catch(() => null), out = []; let vols = {}; for (const s of f.shelves) { let t = null; if (key) try { t = await tableOf(f, s, key, { fresh: true }); } catch (e) { /* counted below */ } const st = writers.get(id)?.st; vols[s] = Math.max(t ? t.s : 0, st && st.shelf === s ? st.r : 0); }
      append('tomb+', { of: f.eid, kind: 'big folder' }); append('retract', { of: f.eid });
      for (const p of f.places.values()) { let state = 'removed'; if (!gear.places().has(p.id)) state = 'unreachable'; else try { for (const s of f.shelves) { for (const kind of ['h', 'p', 'j']) await gear.ask(p.id, 'drop', named(f, s, kind), 4096); for (let v = 0; ; v++) { const name = named(f, s, `v${v}`); if (v * L.volume >= vols[s] && !((await gear.ask(p.id, 'have', name)) || []).length) break; await gear.ask(p.id, 'drop', name, L.volume); } } } catch (e) { state = 'failed'; } out.push({ name: p.label, state }); }
      await destroy(f.k); writers.delete(id); await saveJson(secretOf(f), null); return out;
    },
    jobs: () => [...jobs.values()].map(({ done, to, key, ...j }) => ({ ...j, key })),
    stop(key) { const j = jobs.get(key); if (j) { j.stopped = true; for (const w of wakers.splice(0)) w(); } },
    carryOn() { for (const w of wakers.splice(0)) w(); },
    /** the screen that showed it is closed: nothing of its list stays in memory */
    forget() { pages.clear(); for (const k of [...tables.keys()]) if (![...writers].some(([id, w]) => k === `${id}|${w.st.shelf}`)) tables.delete(k); },
    held: () => ({ parts: pages.size, tables: tables.size }),
    close() { for (const w of writers.values()) clearTimeout(w.timer); for (const w of wakers.splice(0)) w(); },
  };
  return folders;
}
