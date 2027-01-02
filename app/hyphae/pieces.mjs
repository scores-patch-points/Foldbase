// pieces.mjs: things made of pieces, each piece kept once. Pure: it knows names, hashes and recipes, never files or places.
// THE LOG is a list of transformations; what there is now is the fold of it (`makePieces().apply` in order). Nothing in it is changed or taken out.
//   ['piece', hash, pack, at, size]                    these bytes are kept, once, there. Its number is its place in the order of pieces
//   ['packed', hash, pack, at, size, stored, how]      the same, weighed for compression: with stored < size the bytes there are these, compressed. how: a name in HOW; not there: deflate
//   ['repacked', [[number, pack, at, stored, how]]]    these pieces lie there now, compressed if stored < size
//   ['tried', [number]]                                weighed, and left as they are: compressing would give too little
//   ['made', name, { size, hash, recipe, note }]       this name is these pieces (by number), in this order; hash is of the whole
//                                                      with `same: k`, the first k pieces are those it had before
//   ['gone', name]
//   ['named', from, to]                                it, and all under it, has another name
//   ['at', when, live]                                 what follows was done then. live: by hand on the open drive, and not by taking in a folder
//   ['keeping', how]                                   how much of the past is kept: a name in KEEPING
//   ['line+', id, { name, from, at, in }]              a line of time is split off the line `from` ('': the first), as that was at `at` (ms; null: now), whole or only the folder `in`. Nothing is copied: it is names over the same pieces
//   ['on', id]                                         the names that follow are said on that line, until the next of these
//   ['line-', id, closed]                              it is let go, or (false) taken up again
//   ['merged', from, into]                             all of `from` was brought into `into` (lines.mjs): what they have in common is `from` as it is here
//   ['checked', [pack]]                                these packs were read back and every piece matched its hash
//   ['pass', when]                                     everything asked for was kept and checked
//   ['lost', [number]]                                 these pieces did not come back as they were
//   ['moved', [[number, pack, at]]]                    these pieces lie there now, whole: the same bytes under the same numbers, so no recipe changes
//   ['freed', [number]]                                no name is made of these any more and their bytes are let go, for good. The number is not used again; the same bytes, if they come back, are a new piece
//   ['read', [number]]                                 what was read, in order; only the last of it is held
//   ['soon', n, secret]                                what was done after this is in the sealed file `n` beside the drive, until the log has it too (soon.mjs)
//   ['slept', when]                                    looked after: the reads so far were weighed
// Typed gaps: the piece sizes (256 KB to 4 MB, about 1 MB) are typed in. A piece kept once is lost once for all that use it: a second copy is the owner's to keep.
import { under } from './lines.mjs';
import { Names } from './names.mjs';
export const MIN = 256 * 1024, MAX = 4 * 1024 * 1024;
/** how much of the past is kept. For a version replaced `age` ms ago: which slot of time it is in; the last version in each slot stays. null: it goes. Typed gap: the ages and slots are typed in */
const HOUR = 3600e3, DAY = 24 * HOUR;
export const KEEPING = {
  all: () => 'each',
  thin: (age, when) => (age < DAY ? 'each' : age < 7 * DAY ? `h${Math.floor(when / HOUR)}` : age < 30 * DAY ? `d${Math.floor(when / DAY)}` : `w${Math.floor(when / (7 * DAY))}`),
  now: () => null,
};
/** how a piece was made small. 'd': deflate, as all were before 2027. 'q': brotli, quickly, as it is written. 'h': brotli, hard, while the drive sleeps. One that is not known here is not guessed at */
export const HOW = { d: 'deflate', q: 'brotli 5', h: 'brotli 11' };
const howOf = (how = 'd') => { if (!HOW[how]) throw new Error(`a piece here is made small in a way this version does not know (${how}): open it with a newer one`); return how; };
/** the room a piece takes on the drive: less than its size when it lies there compressed */
export const roomOf = (p) => p.stored ?? p.size;
const READS = 20000;   // typed gap: how much of what was read is weighed
const MASK = (2 ** 20 - 1) << 12;
let x = 0x9e3779b9;
const GEAR = Int32Array.from({ length: 256 }, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x | 0; });

/** where the first piece of these bytes ends: where the content says, so that bytes put in or taken out move no other cut. Hand it MAX bytes, or all that is left. */
export function cutAt(bytes, have = bytes.length) {
  const end = Math.min(have, MAX);
  for (let i = MIN, h = 0; i < end; i++) { h = ((h << 1) + GEAR[bytes[i]]) | 0; if (!(h & MASK)) return i + 1; }
  return end;
}

export function makePieces() {
  const pieces = [], byHash = new Map(), made = new Names(), checked = new Set(), lost = new Set();
  const past = new Map(), mine = new Set(); let passed = null, reads = [], fresh = 0, top = 0, live = false, when = null, keeping = 'all', undated = [], turn = 0, freed = 0; const acts = [];   // what was done besides naming versions: { when, op, n, from?, to? }
  const root = { id: '', name: '', parent: null, at: null, in: '', made, past, closed: null, base: null, joins: [], seed: null, last: null }, lines = new Map([['', root]]); let on = root;
  const set = (name, m) => { const v = { when, m }, L = on; L.last = when; if (when === null) undated.push(v); (L.past.get(name) || L.past.set(name, []).get(name)).push(v); if (L !== root) { /* the folder taken in is the first line's */ } else if (live) mine.add(name); else passed = null; if (m) L.made.set(name, m); else L.made.delete(name); };
  /** every version on a line, and before it was split off, on the ones it came from: [name, version] */
  function* each(L) { for (let l = L, to = Infinity; l; to = Math.min(to, l.at ?? to), l = l.parent) for (const [name, vs] of l.past) if (under(name, L.in)) for (const v of vs) if (v.when === null || v.when <= to) yield [name, v]; }
  /** the versions of a name on this line alone, beginning with what it was split off with */
  const listOf = (L, name, vs) => { const m = L.seed?.get(name); return m ? [{ when: L.at, m }, ...vs] : vs; };
  const isOn = (a, L) => { for (let l = L, to = Infinity; l; to = Math.min(to, l.at ?? to), l = l.parent) if (a.on === l.id) return a.when === null || a.when <= to; return false; };
  const s = {
    pieces, made, checked, lost, soon: null,
    get reads() { return reads; },
    /** how many reads since it last slept */
    get fresh() { return fresh; },
    /** the highest pack number ever used: none is used twice */
    get top() { return top; },
    get passed() { return passed; },
    /** name -> its versions, oldest first: { when (ms, null: before times were kept), m (null: it was not there) } */
    past, acts,
    /** goes up with every entry of the log that was told */
    get turn() { return turn; },
    /** id -> a line of time: { id, name, parent, at, in, made, past, closed, base, joins: [[when, into the one it came from]], seed, last }. seed: what it was split off with; past: only what changed on it since; last: when that was. What lines have in common is held once (names.mjs) */
    lines, get on() { return on.id; },
    /** the state as one line sees it: the same pieces, its own names and past */
    line(id) { const L = lines.get(id); if (!L) throw new Error('no such line'); return Object.assign(Object.create(s), { of: L, made: L.made, past: L.past, asOf: (t) => s.asOf(t, L), between: (t) => s.between(t, L), each: () => each(L), versions: (name) => s.versions(name, L) }); },
    each: () => each(root),
    /** the versions of one name, oldest first */
    versions(name, L = root) { const out = []; for (let l = L, to = Infinity; l && under(name, L.in); to = Math.min(to, l.at ?? to), l = l.parent) out.unshift(...(l.past.get(name) || []).filter((v) => v.when === null || v.when <= to)); return out; },
    /** the names last changed by hand on the open drive */
    mine, get live() { return live; }, get keeping() { return keeping; },
    /** what kinds of change lie between `t` and now, by EO operator. Nominations, one reading of the log's own entries, not results: NUL a thing is gone, SIG pieces read, INS a thing is new, SEG bytes cut into new pieces, CON a thing has another name or place, SYN bytes made of pieces that were here already, DEF what a thing holds is another, EVA packs read back and right, REC the way the past is kept is another.
     *  -> { NUL: { n, bytes?, names? } ... } in the order of the helix */
    between(t, L = root) {
      const o = Object.fromEntries(['NUL', 'SIG', 'INS', 'SEG', 'CON', 'SYN', 'DEF', 'EVA', 'REC'].map((k) => [k, { n: 0 }])), { made } = L, then = s.asOf(t, L).made, late = (w) => w !== null && w > t, isNow = new Map();
      for (const k of ['NUL', 'INS', 'CON', 'DEF']) o[k].names = []; o.SEG.bytes = o.SYN.bytes = 0;
      const moves = acts.filter((a) => a.op === 'CON' && late(a.when) && isOn(a, L)); for (const a of acts) if (late(a.when) && a.op !== 'CON') o[a.op].n += a.n;
      for (const name of then.keys()) isNow.set(name, name);   // where each thing that was there is now, by the names it was given since
      for (const a of moves) for (const [name, at] of isNow) if (at === a.from || at.startsWith(`${a.from}/`)) isNow.set(name, a.to + at.slice(a.from.length));
      const from = new Map(); for (const [name, at] of isNow) if (at !== name && made.has(at)) from.set(at, name);
      const holds = (a, b) => a.size === b.size && a.note.t === b.note.t && a.recipe.length === b.recipe.length && a.recipe.every((n, i) => n === b.recipe[i]), wrote = (m) => { for (const n of m.recipe) if (!late(pieces[n].when)) { o.SYN.n++; o.SYN.bytes += pieces[n].size; } };
      for (const [name, m] of made) {
        const was = then.get(from.get(name) ?? name), put = (k) => { o[k].n++; if (m.note.t !== 'd') o[k].names.push(from.has(name) && k === 'CON' ? [name, from.get(name)] : [name]); };
        if (from.has(name)) put('CON'); if (!was) { put('INS'); wrote(m); } else if (!holds(was, m)) { put('DEF'); wrote(m); }
      }
      const moved = new Set(from.values()); for (const [name, m] of then) if (!moved.has(name) && !made.has(name)) { o.NUL.n++; if (m.note.t !== 'd') o.NUL.names.push([name]); }
      const cut = new Set(); for (const [, v] of each(L)) if (v.m && late(v.when)) for (const n of v.m.recipe) if (late(pieces[n].when)) cut.add(n);
      for (const n of cut) { o.SEG.n++; o.SEG.bytes += pieces[n].size; }
      return o;
    },
    whole: (m) => m.recipe.every((n) => !pieces[n].freed),
    /** what there was at `t` -> { made, gaps }. A version that was let go is answered by the one before it that is still whole; gaps: names for which that is so, or for which nothing is left */
    asOf(t, L = root) {
      if (L.parent && t < L.at) { const up = s.asOf(t, L.parent); return L.in ? { made: new Names([...up.made].filter(([p]) => under(p, L.in))), gaps: up.gaps.filter((p) => under(p, L.in)) } : up; }
      const then = L.made.snap(), gaps = [], one = (name, l) => {
        let i = l.length - 1; while (i >= 0 && l[i].when !== null && l[i].when > t) i--;
        if (i < 0 || !l[i].m) { then.delete(name); return; }
        let k = i; while (k >= 0 && !(l[k].m && s.whole(l[k].m))) k--;
        if (k !== i) gaps.push(name); if (k >= 0) then.set(name, l[k].m); else then.delete(name);
      };
      for (const [name, l] of L.past) one(name, listOf(L, name, l));
      if (freed && L.seed) for (const [name, m] of L.seed) if (!L.past.has(name) && !s.whole(m)) one(name, [{ when: L.at, m }]);   // it was let go while the line was, and the line taken up again
      return { made: then, gaps };
    },
    /** the pieces to keep so that the past is kept as `how` says */
    wanted(how = keeping, now = Date.now()) {
      const seen = new Set(), u = s.used(seen), slot = KEEPING[how];
      for (const { closed, made: m } of lines.values()) if (closed !== null && slot(now - closed, closed) !== null) for (const { recipe } of m.fresh(seen)) for (const n of recipe) u.add(n);   // a line let go is of the past
      for (const L of lines.values()) for (const [name, own] of L.past) for (let l = listOf(L, name, own), i = l.length - 2, seen = new Set(); i >= 0; i--) {   // the last is what there is now, or that it is gone
        const v = l[i], until = l[i + 1].when ?? 0, k = slot(now - until, until); if (k === null || (k !== 'each' && seen.has(k))) continue; seen.add(k);
        if (v.m) for (const n of v.m.recipe) u.add(n);
      }
      return u;
    },
    /** the number of the piece with this hash, or undefined */
    find: (hash) => byHash.get(hash),
    apply(e) {
      turn++;
      if (e[0] === 'packed') { s.apply(['piece', e[1], e[2], e[3], e[4]]); const p = pieces.at(-1); p.tried = true; if (e[5] < e[4]) { p.stored = e[5]; p.how = howOf(e[6]); } }
      else if (e[0] === 'repacked') for (const [n, pack, at, stored, how] of e[1]) { const p = pieces[n]; Object.assign(p, { pack, at, tried: true, hard: false }); if (stored < p.size) { p.stored = stored; p.how = howOf(how); } else { delete p.stored; delete p.how; } lost.delete(n); top = Math.max(top, pack); }
      else if (e[0] === 'tried') for (const n of e[1]) pieces[n].tried = pieces[n].hard = true;
      else if (e[0] === 'piece') { if (byHash.has(e[1])) throw new Error('a piece is in the log twice'); byHash.set(e[1], pieces.length); pieces.push({ when, n: pieces.length, hash: e[1], pack: e[2], at: e[3], size: e[4] }); top = Math.max(top, e[2]); if (!live) passed = null; }   // a backup is under way: until it passes, a piece without a name may be one it is still to name
      else if (e[0] === 'made') {
        let m = e[2]; if (m.same) { const was = on.made.get(e[1]); if (!was || was.recipe.length < m.same) throw new Error('a recipe goes on from one that is not in the log'); const { same, ...rest } = m; m = { ...rest, recipe: was.recipe.slice(0, same).concat(m.recipe) }; }
        if (m.recipe.some((n) => !pieces[n] || pieces[n].freed)) throw new Error('a recipe names a piece that is not in the log'); set(e[1], m);
      }
      else if (e[0] === 'gone') set(e[1], null);
      else if (e[0] === 'soon') s.soon = { n: e[1], secret: e[2] };
      else if (e[0] === 'named' && (on.made.get(e[1])?.note?.t ?? 'd') !== 'd') { const m = on.made.get(e[1]); acts.push({ when, on: on.id, op: 'CON', n: 1, from: e[1], to: e[2] }); set(e[1], null); set(e[2], m); }   // a file alone: nothing is under it
      else if (e[0] === 'named') { acts.push({ when, on: on.id, op: 'CON', n: 1, from: e[1], to: e[2] }); for (const [name, m] of [...on.made]) { if (name === e[1] || name.startsWith(`${e[1]}/`)) { set(name, null); set(e[2] + name.slice(e[1].length), m); } } }
      else if (e[0] === 'line+') {
        const [, id, { name, from, at, in: dir }] = e, parent = lines.get(from); if (!parent || lines.has(id)) throw new Error('a line is split off one that is not in the log'); const t = at ?? when, all = at === null ? parent.made : s.asOf(at, parent).made, then = dir ? new Names([...all].filter(([p]) => under(p, dir))) : all.snap();
        lines.set(id, { id, name, parent, at: t, in: dir, made: then, past: new Map(), closed: null, base: then.snap(), joins: [], seed: then.snap(), last: null });
      }
      else if (e[0] === 'on') { const L = lines.get(e[1]); if (!L) throw new Error('the log goes on on a line it does not have'); on = L; }
      else if (e[0] === 'line-') { const L = lines.get(e[1]); if (!L?.parent) throw new Error('no such line to let go'); L.closed = e[2] ? when : null; }
      else if (e[0] === 'merged') { const a = lines.get(e[1]), b = lines.get(e[2]), child = a?.parent === b ? a : b?.parent === a ? b : null; if (!child) throw new Error('lines that do not belong together'); child.joins.push([when, a === child]); child.base = child.in ? new Names([...a.made].filter(([p]) => under(p, child.in))) : a.made.snap(); }
      else if (e[0] === 'at') { when = Date.parse(e[1]); live = e[2]; }
      else if (e[0] === 'keeping') { if (!Object.hasOwn(KEEPING, e[1])) throw new Error(`the log keeps the past in a way this version does not know: ${e[1]}`); keeping = e[1]; acts.push({ when, op: 'REC', n: 1, to: e[1] }); }
      else if (e[0] === 'checked') { acts.push({ when, op: 'EVA', n: e[1].length }); for (const p of e[1]) checked.add(p); }
      else if (e[0] === 'pass') { passed = e[1]; const t = Date.parse(e[1]); for (const v of undated) v.when = t; undated = []; }
      else if (e[0] === 'lost') { for (const n of e[1]) { lost.add(n); checked.delete(pieces[n].pack); } passed = null; }
      else if (e[0] === 'moved') for (const [n, pack, at] of e[1]) { Object.assign(pieces[n], { pack, at }); lost.delete(n); top = Math.max(top, pack); }
      else if (e[0] === 'freed') { const used = s.used(); for (const n of e[1]) { const p = pieces[n]; if (!p || p.freed || used.has(n)) throw new Error('a piece still in use cannot be let go'); p.freed = true; freed++; byHash.delete(p.hash); lost.delete(n); } }
      else if (e[0] === 'read') { reads = reads.concat(e[1]).slice(-READS); fresh += e[1].length; acts.push({ when, op: 'SIG', n: e[1].length }); }
      else if (e[0] === 'slept') fresh = 0;
      else throw new Error(`the log has an entry this version does not know: ${e[0]}`);
    },
    /** the numbers of the pieces some name is made of */
    used(seen = new Set()) { const u = new Set(); for (const L of lines.values()) if (L.closed === null) for (const m of L.made.fresh(seen)) for (const n of m.recipe) u.add(n); return u; },
    /** the pieces whose bytes are kept */
    held: () => pieces.filter((p) => !p.freed),
    /** which parts of which pieces make bytes [from, to) of a thing: [{ piece, from, to }] */
    parts(m, from = 0, to = m.size) {
      const out = [];
      for (let i = 0, o = 0; i < m.recipe.length && o < to; i++) { const p = pieces[m.recipe[i]], a = Math.max(0, from - o), b = Math.min(p.size, to - o); if (a < b) out.push({ piece: p, from: a, to: b }); o += p.size; }
      return out;
    },
    /** { things: bytes as named, kept: bytes as stored } */
    sizes: () => ({ things: [...made.values()].reduce((n, m) => n + m.size, 0), kept: pieces.reduce((n, p) => n + (p.freed ? 0 : roomOf(p)), 0) }),
  };
  return s;
}
