// lines.mjs: two lines of time brought together. Pure: it compares names and recipes, never bytes, and of the names only those the two do not share (names.mjs). A line is split off another in the log (pieces.mjs 'line+'), and may be split again.
//   compare(from, into) -> { brings: [{ name, op, t }], clashes: [{ name, from, into, t }], stays: [{ name, op, t }] }
//   together(from, into, chosen, label) -> { goal, only }     goal: what `into` holds afterwards; only: the names that change
// A line is brought together with the one it was split from, either way round. Against what they last had in common: what one side changed is taken, what both changed differently is asked, never guessed.
const alike = (a, b) => a === b || (!!a && !!b && a.note.t === b.note.t && (a.note.t === 'd' || (a.size === b.size && a.note.link === b.note.link && a.note.mode === b.note.mode && a.recipe.length === b.recipe.length && a.recipe.every((n, i) => n === b.recipe[i]))));
const opOf = (now, was) => (!now ? 'NUL' : !was ? 'INS' : 'DEF');
export const under = (p, dir) => !dir || p === dir || p.startsWith(`${dir}/`);

export function compare(from, into) {
  const child = from.parent === into ? from : into.parent === from ? into : null; if (!child) throw new Error('only a line and the one it was split from can be brought together');
  const o = { brings: [], clashes: [], stays: [] };
  for (const name of from.made.diff(into.made).filter((p) => under(p, child.in)).sort()) {   // names both hold alike need no look
    const f = from.made.get(name), i = into.made.get(name), b = child.base.get(name), t = (f || i || b).note.t; if (alike(f, i)) continue;
    if (alike(f, b)) o.stays.push({ name, op: opOf(i, f), t }); else if (alike(i, b)) o.brings.push({ name, op: opOf(f, i), t }); else o.clashes.push({ name, from: opOf(f, b), into: opOf(i, b), t });
  }
  return o;
}

/** chosen: name -> 'from' | 'into' | 'both'. Every clash needs one; it may also name what would stay ('from': take it after all) or be brought ('into': leave it) */
export function together(from, into, chosen = {}, label = 'other') {
  const { brings, clashes, stays } = compare(from, into), pick = new Map(Object.entries(chosen)), open = clashes.filter((c) => !['from', 'into', 'both'].includes(pick.get(c.name)));
  if (open.length) throw Object.assign(new Error(`${open.length} ${open.length === 1 ? 'thing was' : 'things were'} changed on both sides: choose for each`), { clashes: open });
  const goal = new Map(into.made), only = new Set(), put = (name, m) => { only.add(name); if (m) goal.set(name, m); else goal.delete(name); };
  for (const { name } of brings) if (pick.get(name) !== 'into') put(name, from.made.get(name));
  for (const { name } of stays) if (pick.get(name) === 'from') put(name, from.made.get(name));
  for (const { name } of clashes) {
    const how = pick.get(name), f = from.made.get(name), i = into.made.get(name); if (how === 'into') continue; if (how === 'from' || !i) { put(name, f); continue; } if (!f) continue;
    const cut = name.lastIndexOf('.'), dot = cut > name.lastIndexOf('/') + 1 ? cut : name.length; let to, n = 1; do to = `${name.slice(0, dot)} (${label}${n > 1 ? ` ${n}` : ''})${name.slice(dot)}`; while ((goal.has(to) || from.made.has(to)) && ++n); put(to, f);
  }
  for (const p of goal.keys()) for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1)) { const up = goal.get(p.slice(0, i)); if (up && up.note.t !== 'd') throw new Error(`${p.slice(0, i)} is a file on one side and a folder on the other: give one of them another name first`); }
  return { goal, only };
}
