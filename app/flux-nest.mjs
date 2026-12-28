// flux-nest.mjs: which lines of time are drawn, when there are more than fit. Pure: it reads the state (app/hyphae/pieces.mjs) and gives rows.
//   makeNest(state) -> { view({ in, a, b, line }), find(q), free(name), count(), here(line), closed() }
// A picture has at most ROWS lines under the one it is of. Lines nest two ways, and both open to a picture of their own:
//   by where they split off: a line that has lines of its own says how many are inside; they are drawn too while there is room
//   by when: lines side by side that do not fit are put together with their neighbours in time, as evenly as they go, and so on inside, so n lines are log(n) steps deep
// Before that, the ones somebody may be looking for get a row of their own: the way to the chosen line, and the latest that hold changes not brought back. What is put together is counted, never left out.
import { roomOf } from './hyphae/pieces.mjs';
import { compare } from './hyphae/lines.mjs';
export const ROWS = 12;   // typed gap: how many rows a picture has
const PICKS = 5;   // typed gap: how many of them go to single lines at least when the rest is put together
const MARKS = 200;   // typed gap: the most marks on one row; more are put together, and what each holds is counted

/** [when, how many] in the order of time, what is in one second as one, neighbours put together until there are `most` */
export function thin(times, most = MARKS) {
  const per = new Map(); for (const [t, n] of times) { const s = Math.floor(t / 1000), x = per.get(s); if (x) { x[0] = Math.max(x[0], t); x[1] += n; } else per.set(s, [t, n]); }
  const l = [...per.values()].sort((a, b) => a[0] - b[0]); if (l.length <= most) return l;
  const by = Math.ceil(l.length / most), out = []; for (let i = 0; i < l.length; i += by) { const s = l.slice(i, i + by); out.push([s.at(-1)[0], s.reduce((n, x) => n + x[1], 0)]); } return out;
}

export function makeNest(state) {
  let tree = null, usedBy = new Map(), owns = new Map();
  /** open lines: their lines in the order they split off, how many are inside in all. A line whose own parent was let go hangs from the nearest that is there */
  const grown = () => {
    if (tree?.turn === state.turn) return tree; const up = new Map(), kids = new Map(), inside = new Map(), open = [...state.lines.values()].filter((L) => L.closed === null); usedBy = new Map(); owns = new Map();
    const top = new Map(); for (const L of state.lines.values()) if (L.parent) top.set(L.id, L.parent.closed === null ? L.parent.id : top.get(L.parent.id));   // the log names a line after the one it came from
    for (const L of open) { kids.set(L.id, []); inside.set(L.id, 0); } for (const L of open) if (L.parent) { up.set(L.id, top.get(L.id)); kids.get(top.get(L.id)).push(L); }
    for (const l of kids.values()) l.sort((a, b) => a.at - b.at); for (const L of open.reverse()) if (L.parent) { const u = up.get(L.id); inside.set(u, inside.get(u) + inside.get(L.id) + 1); }
    return tree = { turn: state.turn, up, kids, inside, n: open.length };
  };
  const times = function* (L) { for (const vs of L.past.values()) for (const v of vs) if (v.when !== null) yield [v.when, 1]; };
  const brought = (L) => L.joins.reduce((t, [w, mine]) => (mine ? Math.max(t, w) : t), -Infinity), waits = (L) => L.last !== null && L.last > brought(L);
  /** what a line has that the one it came from has not: { files, bytes }, the bytes of pieces only it uses of the two */
  const ownOf = (L) => {
    if (!L.parent || L.parent.closed !== null) return null; if (owns.has(L.id)) return owns.get(L.id); const c = compare(L, L.parent, state.acts), names = [...c.brings, ...c.clashes].filter((x) => x.t !== 'd'), mine = new Set(); let bytes = 0;
    if (names.length) { let theirs = usedBy.get(L.parent.id); if (!theirs) { theirs = new Set(); for (const m of L.parent.made.fresh(new Set())) for (const n of m.recipe) theirs.add(n); usedBy.set(L.parent.id, theirs); } for (const { name } of names) for (const n of L.made.get(name)?.recipe || []) if (!theirs.has(n)) mine.add(n); }
    for (const n of mine) bytes += roomOf(state.pieces[n]); const o = { files: names.length, bytes }; owns.set(L.id, o); return o;
  };
  const nameOf = (L) => L.name || 'main';
  return {
    count: () => grown().n,
    here(id) { const L = state.lines.get(id), p = L.parent?.closed === null ? L.parent : null; return { id, name: nameOf(L), from: p ? p.id : null, fromName: p ? nameOf(p) : '', at: L.at, in: L.in }; },
    closed: (most = 8) => [...state.lines.values()].filter((L) => L.closed !== null).sort((a, b) => b.closed - a.closed).slice(0, most).map((L) => ({ id: L.id, name: L.name })),
    /** the first name like this one that no line has: 'cut' -> 'cut 2' */
    free(name) { const used = new Set([...state.lines.values()].filter((L) => L.closed === null).map((L) => nameOf(L).toLowerCase())), w = name.split(' '); if (w.length > 1 && Number(w.at(-1))) w.pop(); let n = 2; while (used.has(`${w.join(' ')} ${n}`.toLowerCase())) n++; return `${w.join(' ')} ${n}`; },
    /** lines with this in their name, the last changed first */
    find(q, most = 20) {
      const t = grown(), s = q.trim().toLowerCase(), l = !s ? [] : [...state.lines.values()].filter((L) => L.closed === null && nameOf(L).toLowerCase().includes(s)).sort((a, b) => (b.last ?? b.at ?? 0) - (a.last ?? a.at ?? 0));
      return { n: l.length, lines: l.slice(0, most).map((L) => { const way = []; for (let u = t.up.get(L.id); u !== undefined && way.length < 4; u = t.up.get(u)) way.unshift(nameOf(state.lines.get(u))); return { id: L.id, name: nameOf(L), way, up: t.up.get(L.id) ?? '' }; }) };
    },
    /** the picture of the line `in`; with a and b, of only its lines from the one to the other. -> { way: [{ id, name }], rows }
     *  a row is a line { id, name, from, at, in, own, joins, marks, inside, shown, holds }  (shown: what is inside has rows too; holds: the chosen line is inside)
     *  or several { more, a, b, from, first, last, waiting, inside, holds, splits, joins, marks } */
    view({ in: of = '', a = null, b = null, line = '' }) {
      const t = grown(); if (!t.kids.has(of)) of = ''; let list = t.kids.get(of), whole = true; if (a !== null) { const i = list.findIndex((L) => L.id === a), j = list.findIndex((L) => L.id === b); if (i >= 0 && j >= i) { list = list.slice(i, j + 1); whole = false; } }
      const on = new Set(); for (let u = line; u !== undefined; u = t.up.get(u)) on.add(u); const way = []; for (let u = t.up.get(of); u !== undefined; u = t.up.get(u)) way.unshift({ id: u, name: nameOf(state.lines.get(u)) });
      const row = (L, shown) => ({ id: L.id, name: nameOf(L), from: t.up.get(L.id) ?? null, at: L.at, in: L.in, own: L.id === of && of === '' ? null : ownOf(L), joins: L.parent?.closed === null ? L.joins : [], marks: thin(times(L)), inside: t.inside.get(L.id), shown, holds: !shown && L.id !== line && on.has(L.id) });
      const rows = [row(state.lines.get(of), true)]; let room = ROWS;
      const all = (L) => { const todo = [L]; while (todo.length) { const x = todo.pop(); rows.push(row(x, true)); todo.push(...[...t.kids.get(x.id)].reverse()); } };
      const lay = (l) => { room -= l.length; for (const L of l) { const n = t.inside.get(L.id); if (n <= room) { room -= n; all(L); } else rows.push(row(L, false)); } };
      if (list.length <= ROWS) lay(list);
      else {
        const picks = new Set(list.filter((L) => on.has(L.id))); const most = Math.max(whole ? PICKS : 0, ROWS - Math.max(2, Math.ceil(list.length / ROWS))); for (const L of list.filter(waits).sort((x, y) => y.last - x.last)) { if (picks.size >= most) break; picks.add(L); }
        const rest = list.filter((L) => !picks.has(L)), n = Math.min(ROWS - picks.size, Math.max(2, Math.ceil(rest.length / ROWS)));   // at least two, so that what is opened is always less
        room = 0; for (const L of list) if (picks.has(L)) rows.push(row(L, false));
        for (let i = 0; i < n; i++) {
          const l = rest.slice(Math.floor(i * rest.length / n), Math.floor((i + 1) * rest.length / n)), changes = function* () { for (const L of l) yield* times(L); }, back = function* () { for (const L of l) if (L.parent.id === of) for (const [w, mine] of L.joins) if (mine) yield [w, 1]; }; if (l.length === 1) { rows.push(row(l[0], false)); continue; }
          rows.push({ more: l.length, a: l[0].id, b: l.at(-1).id, from: of, at: l[0].at, first: l[0].at, last: l.at(-1).at, waiting: l.filter(waits).length, inside: l.reduce((s, L) => s + t.inside.get(L.id), 0), holds: false, splits: thin(l.map((L) => [L.at, 1])), joins: thin(back()), marks: thin(changes()) });
        }
      }
      return { of, name: nameOf(state.lines.get(of)), way, rows, whole };
    },
  };
}
