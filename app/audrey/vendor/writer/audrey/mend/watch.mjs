// Runs the function with every place watched, puts values in at one place, and lists what must be so there.
// Runs only inside the sandbox (turn/run.mjs), like everything here that runs her code or ours.
import { loadFiles } from './box/load.mjs';
import { canon, same } from './box/same.mjs';
import { watched } from './read.mjs';

const LIMIT = 200_000, KEPT = 40; // steps of one run; times a place is looked at in one run
export const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.prototype.toString.call(v) === '[object Object]' && [null, 'Object'].includes(Object.getPrototypeOf(v)?.constructor?.name ?? null);
export const data = (v, d = 0) => v === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof v) || (d < 6 && (Array.isArray(v) ? v.length <= 200 && v.every((x) => data(x, d + 1)) : plain(v) && Object.values(v).length <= 60 && Object.values(v).every((x) => data(x, d + 1))));
export const copy = (v) => (Array.isArray(v) ? Array.from(v, copy) : plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v);
export const typeOf = (v) => (v === null || v === undefined ? 'none' : Array.isArray(v) ? 'list' : typeof v);
export const keyOf = (vals) => vals.map((v) => (data(v) ? canon(v) : '?')).join('|');

/** Every value inside a wanted answer, the answer itself first. */
export const inside = (v, out = [], d = 0) => { if (out.length < 60) { out.push(v); if (d < 3 && v && typeof v === 'object') Object.values(v).forEach((x) => inside(x, out, d + 1)); } return out; };
/** Pairs of texts found at the same spot of two answers. */
const texts = (a, b, out = []) => { if (typeof a === 'string' && typeof b === 'string') { if (a !== b) out.push([a, b]); } else if (a && b && typeof a === 'object' && typeof b === 'object') Object.keys(b).forEach((k) => texts(a[k], b[k], out)); return out; };
/** If `part` went into text `got`, what should have gone in for the text to be `want`? */
const instead = (part, got, want) => { const out = []; if (!part) return out; for (let i = got.indexOf(part), n = 0; i >= 0 && n < 5; i = got.indexOf(part, i + 1), n++) { const a = got.slice(0, i), z = got.slice(i + part.length); if (want.length >= a.length + z.length && want.startsWith(a) && want.endsWith(z)) out.push(want.slice(a.length, want.length - z.length)); } return out; };

/** Loads the file and gives run(args) -> { ok, got } for whole edited files. */
export async function tryFile(task, text, cases) {
  const f = task.fns[0];
  let call; try { call = await loadFiles({ ...task.files, [task.edit]: text }, task.edit); } catch { return cases.map(() => ({ ok: false, broken: true })); }
  return cases.map((c) => { try { const got = call(f.name, c.args); return { ok: same(got, c.want), got: copy(got) }; } catch (e) { return { ok: false, threw: String(e?.message ?? e).slice(0, 120) }; } });
}

export async function watch(task, text, read) {
  const f = task.fns[0], S = { mode: 'off', place: -1, n: 0, steps: 0, ex: 0, pick: null };
  const rows = read.places.map(() => []), full = read.places.map(() => new Set());
  const step = (id, own, scope) => {
    if (S.mode === 'off') return own();
    if (++S.steps > LIMIT) throw new Error('too many steps');
    if (S.mode === 'put') return id === S.place ? S.pick(S.n++, own, scope) : own();
    if (rows[id].length && rows[id].at(-1).ex === S.ex && full[id].has(S.ex)) return own();
    S.mode = 'off';
    const env = scope().map((get) => { try { return { v: copy(get()) }; } catch { return null; } });
    S.mode = 'trace';
    const row = { ex: S.ex, env, old: undefined, threw: true }; rows[id].push(row);
    if (rows[id].filter((r) => r.ex === S.ex).length >= KEPT) full[id].add(S.ex);
    const v = own(); row.old = copy(v); row.threw = false;
    return v;
  };
  const call = await loadFiles({ ...task.files, [task.edit]: watched(text, read) }, task.edit, { __m: step });
  const go = (c) => { S.steps = 0; S.n = 0; try { const got = call(f.name, c.args); return { ok: same(got, c.want), got: copy(got) }; } catch (e) { return { ok: false, threw: String(e?.message ?? e).slice(0, 120) }; } finally { S.mode = 'off'; } };
  const seen = f.visible.map((c, ex) => { S.mode = 'trace'; S.ex = ex; return go(c); });
  /** Runs example ex with pick(n, own, scope) giving the value at a place. */
  const put = (place, ex, pick) => { S.mode = 'put'; S.place = place; S.pick = pick; return go(f.visible[ex]).ok; };
  return { rows, full, seen, put };
}

/** The values worth trying at a place for a failing example, likeliest first: [{ vals: one for each time it is met }]. */
export function choices(place, w, ex, want, others) {
  const mine = w.rows[place.id].filter((r) => r.ex === ex), n = mine.length, out = new Map(), was = keyOf(mine.map((r) => r.old));
  if (!n || w.full[place.id].has(ex)) return [];
  const add = (vals, from) => { if (vals.length !== n || !vals.every((v) => data(v))) return; const k = keyOf(vals); if (k !== was && !out.has(k)) out.set(k, { vals: copy(vals), from }); };
  const all = (v, from) => add(mine.map(() => v), from);
  if (place.test) {
    const now = mine.map((r) => !!r.old);
    all(true, 'truth'); all(false, 'truth');
    if (n > 1 && n <= 12) now.forEach((_, i) => add(now.map((v, j) => (i === j ? !v : v)), 'truth'));
    if (n > 1) add(now.map((v) => !v), 'truth');
    const truth = now.join('|'); for (const [k, c] of out) if (c.vals.join('|') === truth) out.delete(k);
    return [...out.values()];
  }
  const types = new Set([...mine, ...others].filter((r) => !r.threw).map((r) => typeOf(r.old)));
  const fits = (v) => types.has(typeOf(v)) || (types.has('none') && types.size === 1);
  if (![...types].some((t) => t !== 'function')) return [];
  // what the wanted answer holds where this text went
  if (types.has('string')) for (const [got, w2] of texts(w.seen[ex].got, want)) {
    const per = mine.map((r) => (typeof r.old === 'string' ? instead(r.old, got, w2) : []));
    if (n === 1) per[0].forEach((v) => all(v, 'wanted')); else if (per.every((p) => p.length)) add(per.map((p) => p[0]), 'wanted');
  }
  const given = new Set(inside(w.seen[ex].got).map((v) => canon(v))), parts = inside(want), lack = [...parts.filter((v) => !given.has(canon(v))), ...parts.filter((v) => given.has(canon(v)))]; // what was missing comes first
  const wanted = lack.filter(fits); wanted.forEach((v) => all(v, 'wanted'));
  if (types.has('list')) for (const v of lack) if (typeOf(v) !== 'list' && v !== undefined) all([v], 'wanted, in a list');
  // what is in scope there, whatever it was each time
  const m = mine[0].env.length;
  for (let i = 0; i < m; i++) {
    const vals = mine.map((r) => (r.env[i] ? r.env[i].v : undefined));
    if (vals.every(fits)) add(vals, 'scope');
    const keys = new Set(vals.flatMap((v) => (plain(v) ? Object.keys(v).slice(0, 16) : [])));
    for (const k of keys) { const sub = vals.map((v) => v?.[k]); if (sub.every(fits)) add(sub, 'field'); }
  }
  for (const r of others) if (!r.threw && fits(r.old)) all(r.old, 'seen'); // what this place gave elsewhere
  if (types.has('list')) all([], 'plain'); if (types.has('string')) all('', 'plain'); if (types.has('number')) { for (const r of new Set(mine.map((x) => x.old))) { if (n === 1) { all(r + 1, 'plain'); all(r - 1, 'plain'); } } all(0, 'plain'); all(1, 'plain'); }
  if (types.has('boolean')) { all(true, 'truth'); all(false, 'truth'); }
  return [...out.values()];
}
