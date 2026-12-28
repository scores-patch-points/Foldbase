// lines.mjs: two lines of time brought together. Pure: it compares names and recipes, never bytes, and of the names only those the two do not share (names.mjs). A line is split off another in the log (pieces.mjs 'line+'), and may be split again.
// A move is followed (CON, the log's own 'named'): what one side moved or renamed, the other side's changes go with, so it is one thing under its new name and not two. `acts` is the log's (pieces.mjs).
//   compare(from, into, acts) -> { brings: [{ name, op, t }], clashes: [{ name, from, into, t }], stays: [{ name, op, t }] }
//   together(from, into, chosen, label, acts) -> { goal, only }     goal: what `into` holds afterwards; only: the names that change
// A line is brought together with the one it was split from, either way round. Against what they last had in common: what one side changed is taken, what both changed differently is asked, never guessed.
const alike = (a, b) => a === b || (!!a && !!b && a.note.t === b.note.t && (a.note.t === 'd' || (a.size === b.size && a.note.link === b.note.link && a.note.mode === b.note.mode && a.recipe.length === b.recipe.length && a.recipe.every((n, i) => n === b.recipe[i]))));
const opOf = (now, was) => (!now ? 'NUL' : !was ? 'INS' : 'DEF');
export const under = (p, dir) => !dir || p === dir || p.startsWith(`${dir}/`);

/** what the two sides and what they had in common hold, once each side's moves are made on the others too */
function moved(from, into, child, acts) {
  let F = from.made, I = into.made, B = child.base; const moves = [];
  for (const a of acts) {
    if (a.op !== 'CON' || (a.on !== from.id && a.on !== into.id)) continue; const mine = a.on === from.id;
    const names = [...B.keys()].filter((n) => under(n, a.from)); if (!names.length || !a.from) continue;
    const mover = mine ? F : I; if (names.some((n) => mover.has(n))) continue;
    if (B === child.base) { F = F.snap(); I = I.snap(); B = B.snap(); }
    const other = mine ? I : F;
    for (const n of names) {
      const to = a.to + n.slice(a.from.length); if (B.has(to) || (other.has(n) && other.has(to))) continue;   // something else is there: left as two
      const had = other.get(n); if (had) { other.set(to, had); other.delete(n); if (mine) moves.push({ name: to, was: n }); }
      B.set(to, B.get(n)); B.delete(n);
    }
  }
  return { F, I, B, moves };
}

export function compare(from, into, acts = []) {
  const child = from.parent === into ? from : into.parent === from ? into : null; if (!child) throw new Error('only a line and the one it was split from can be brought together');
  const o = { brings: [], clashes: [], stays: [] }, { F, I, B, moves } = moved(from, into, child, acts);
  for (const m of moves) if (under(m.name, child.in) && alike(F.get(m.name), I.get(m.name))) o.brings.push({ name: m.name, was: m.was, op: 'CON', t: I.get(m.name).note.t });   // only moved: said, so it can be taken or left
  for (const name of F.diff(I).filter((p) => under(p, child.in)).sort()) {   // names both hold alike need no look
    const f = F.get(name), i = I.get(name), b = B.get(name), t = (f || i || b).note.t; if (alike(f, i)) continue;
    if (alike(f, b)) o.stays.push({ name, op: opOf(i, f), t }); else if (alike(i, b)) o.brings.push({ name, op: opOf(f, i), t }); else o.clashes.push({ name, from: opOf(f, b), into: opOf(i, b), t });
  }
  return o;
}

/** chosen: name -> 'from' | 'into' | 'both'. Every clash needs one; it may also name what would stay ('from': take it after all) or be brought ('into': leave it) */
export function together(from, into, chosen = {}, label = 'other', acts = []) {
  const { brings, clashes, stays } = compare(from, into, acts), pick = new Map(Object.entries(chosen)), open = clashes.filter((c) => !['from', 'into', 'both'].includes(pick.get(c.name)));
  if (open.length) throw Object.assign(new Error(`${open.length} ${open.length === 1 ? 'thing was' : 'things were'} changed on both sides: choose for each`), { clashes: open });
  const child = from.parent === into ? from : into, { F, I } = moved(from, into, child, acts);
  const goal = new Map(I), only = new Set(I === into.made ? [] : I.diff(into.made)), put = (name, m) => { only.add(name); if (m) goal.set(name, m); else goal.delete(name); };
  for (const { name, was, op } of brings) if (op === 'CON') { if (pick.get(name) === 'into') { put(was, goal.get(name)); put(name, undefined); } } else if (pick.get(name) !== 'into') put(name, F.get(name));
  for (const { name } of stays) if (pick.get(name) === 'from') put(name, F.get(name));
  for (const { name } of clashes) {
    const how = pick.get(name), f = F.get(name), i = I.get(name); if (how === 'into') continue; if (how === 'from' || !i) { put(name, f); continue; } if (!f) continue;
    const cut = name.lastIndexOf('.'), dot = cut > name.lastIndexOf('/') + 1 ? cut : name.length; let to, n = 1; do to = `${name.slice(0, dot)} (${label}${n > 1 ? ` ${n}` : ''})${name.slice(dot)}`; while ((goal.has(to) || F.has(to)) && ++n); put(to, f);
  }
  for (const p of goal.keys()) for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1)) { const up = goal.get(p.slice(0, i)); if (up && up.note.t !== 'd') throw new Error(`${p.slice(0, i)} is a file on one side and a folder on the other: give one of them another name first`); }
  return { goal, only };
}
