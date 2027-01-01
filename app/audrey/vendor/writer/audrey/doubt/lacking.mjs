// What is lacking, said so that it can be tried. A lack is a void: a whole program with one hole, the values the hole must
// give for the examples, and a check. `meets` tries a stated lack: a stand-in that gives just those values is put in the
// hole, and the program is run on the shown examples. Whether any real code can do what the stand-in does is not shown.
import { BAD, bits, hashOf, kidsOf, kindOf, run, sites, typeFrom, valueBits } from '../tongue/tongue.mjs';

const canon = (v) => (v === BAD ? 'BAD' : typeof v === 'number' ? (Number.isFinite(v) ? String(v === 0 ? 0 : v) : 'no number') : Array.isArray(v) ? `[${v.map(canon).join()}]` : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join()}}` : JSON.stringify(v) ?? 'nothing');
export const same = (a, b) => canon(a) === canon(b);
const envOf = (e) => (Array.isArray(e) ? { p: e, v: [] } : { p: e.p ?? [], v: e.v ?? [] });
const keyOf = (e) => canon([e.p, e.v]);

/** the tree with the part at `path` changed; a path is the places of the nodes on the way down */
const putAt = (n, path, part) => (path.length ? n.map((x, i) => (i === path[0] ? putAt(x, path.slice(1), part) : x)) : part);
const firstKid = (n) => (n[0] === 'k' || n[0] === 'v' ? n.length : 2);
export const holeDepth = (n) => (n[0] === 'h' ? 0 : Math.max(-1, ...kidsOf(n).map(holeDepth).filter((d) => d >= 0).map((d) => d + 1)));
export const holesIn = (n) => (n[0] === 'h' ? 1 : 0) + kidsOf(n).reduce((s, k) => s + holesIn(k), 0);

/** Every part of a program below the whole, but not a function itself (its body stands for it): where, type, names in scope. */
export function partsOf(program, helpers) {
  const tree = sites({ ...program, params: program.params.map(typeFrom), ret: typeFrom(program.ret) }, { helpers, lib: program.lib }), out = [];
  const go = (t, path) => { if (path.length && t.node[0] !== 'f') out.push({ path, node: t.node, type: t.type, vars: t.vars }); t.kids.forEach((k, i) => go(k, [...path, firstKid(t.node) + i])); };
  if (tree) go(tree, []);
  return out;
}
/** What a part is handed and what it gives, over the shown examples, each different place once. null if it is lost anywhere. */
function whatItGives(program, part, fn, lib, helpers) {
  const frame = { ...program, body: putAt(program.body, part.path, ['h', 0]) }, seen = new Map(); let lost = false;
  const watch = (_, p, v) => { const env = { p: [...p], v: [...v] }, got = run(part.node, env, lib, helpers); if (got === BAD) lost = true; else seen.set(keyOf(env), { env, got }); return got; };
  for (const c of fn.visible) run(frame, { p: c.args, h: [watch] }, lib, helpers);
  return lost || !seen.size ? null : { frame, envs: [...seen.values()].map((s) => s.env), want: [...seen.values()].map((s) => s.got) };
}
const voidOf = (v) => { const kind = kindOf(v), more = { type: v.type, envs: v.envs, want: v.want, check: 'equals', kind, why: v.why, frame: v.frame }; return { id: `d${hashOf([more.frame, more.want]).slice(0, 10)}`, ...more }; };

/** The whole task as a void: true, and bare. */
export const bare = (fn) => ({ bare: true, void: voidOf({ type: typeFrom(fn.ret), envs: fn.visible.map((c) => ({ p: c.args, v: [] })), want: fn.visible.map((c) => c.want), why: 'the whole task', frame: { params: fn.params.map(([, t]) => typeFrom(t)), ret: typeFrom(fn.ret), body: ['h', 0] } }) });

/** For a guess: the part that pays worst. It costs its own bits and saves her writing its values out. */
export function worstPart(program, fn, { lib, helpers = {} }) {
  let worst = null;
  const params = program.params.map(typeFrom), tree = partsOf({ ...program, lib }, helpers);
  for (const part of tree) {
    const g = whatItGives(program, part, fn, lib, helpers); if (!g) continue;
    const cost = bits(part.node, lib, null, { params, vars: part.vars, helpers, want: part.type }), saves = valueBits(g.want), pays = saves - cost;
    if (!worst || pays < worst.pays - 1e-9 || (Math.abs(pays - worst.pays) <= 1e-9 && cost > worst.cost)) worst = { ...g, part, cost, saves, pays };
  }
  if (!worst) return bare(fn);
  const why = `this part takes ${worst.cost.toFixed(1)} bits to say, and what it gives takes ${worst.saves.toFixed(1)} to write out`;
  return { bare: false, void: voidOf({ ...worst, type: worst.part.type, why }), had: worst.part.node, pays: Number(worst.pays.toFixed(3)) };
}

/** A stand-in for the hole of a void: gives what is wanted where it is wanted, and nothing anywhere else. */
export function standIn(v) {
  const table = new Map(); let clash = false;
  v.envs.forEach((e, i) => { const k = keyOf(envOf(e)); if (table.has(k) && !same(table.get(k), v.want[i])) clash = true; table.set(k, v.want[i]); });
  return { clash, fill: (_, p, vs) => { const x = table.get(keyOf({ p, v: vs })); return x === undefined ? BAD : x; } };
}
/** another value of the same type, for a stand-in that is meant to be wrong */
const other = (v) => (typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : typeof v === 'string' ? `${v}?` : Array.isArray(v) ? [...v, ...v] : v);
/** Try a stated lack. ok: the stand-in completes the program on every shown example, and one that gives wrong values does not. */
export function meets(v, fn, { lib, helpers = {} }) {
  if (!v?.frame || !Array.isArray(v.envs) || v.envs.length !== v.want?.length) return { ok: false, why: 'the void is not written out' };
  if (v.check !== 'equals') return { ok: false, why: `no stand-in is known for the check "${v.check}"` };
  if (holesIn(v.frame.body) !== 1) return { ok: false, why: 'the program does not have just one hole' };
  const { clash, fill } = standIn(v);
  if (clash) return { ok: false, why: 'the same input would have to give two answers' };
  const slot = slotOf(v.frame.body), h = []; h[slot] = fill;
  const does = (hs) => fn.visible.every((c) => same(run(v.frame, { p: c.args, h: hs }, lib, helpers), c.want));
  if (!does(h)) return { ok: false, why: 'with what was asked for in its place, the program still does not do the examples' };
  const wrong = [v.want.map((_, i) => v.want[(i + 1) % v.want.length]), v.want.map(other)].filter((w) => !same(w, v.want));
  if (wrong.length && wrong.every((want) => { h[slot] = standIn({ ...v, want }).fill; return does(h); })) return { ok: false, why: 'the program does the examples whatever stands there' };
  return { ok: true, why: 'with what was asked for in its place, the program does every shown example' };
}
const slotOf = (n) => { if (n[0] === 'h') return n[1]; for (const k of kidsOf(n)) { const s = slotOf(k); if (s !== undefined) return s; } return undefined; };

const MOST_CHOICES = 10;
/** Where a test (true or false) was left open on some inputs because either answer might do, choose: the first set of
 *  choices, fewest trues first, with which the program does the examples. Without this the void as stated would not hold. */
export function settle(v, fn, { lib, helpers = {} }) {
  if (v.type !== 'bool' || v.check !== 'equals' || !v.frame || holesIn(v.frame.body) !== 1) return null;
  const { clash, fill } = standIn(v), open = new Map(), slot = slotOf(v.frame.body), h = [];
  if (clash) return null;
  h[slot] = (a, p, vs) => { const x = fill(a, p, vs); if (x !== BAD) return x; const e = { p: [...p], v: [...vs] }; open.set(keyOf(e), e); return false; };
  for (const c of fn.visible) run(v.frame, { p: c.args, h }, lib, helpers);
  const more = [...open.values()], n = more.length; if (!n || n > MOST_CHOICES) return null;
  const trues = (x) => { let k = 0; for (; x; x &= x - 1) k++; return k; };
  for (const pick of Array.from({ length: 2 ** n }, (_, x) => x).sort((a, b) => trues(a) - trues(b) || a - b)) {
    const whole = { ...v, envs: [...v.envs, ...more], want: [...v.want, ...more.map((_, i) => ((pick >> i) & 1) === 1)] };
    if (meets(whole, fn, { lib, helpers }).ok) return { ...whole, kind: kindOf(whole), chosen: n };
  }
  return null;
}
/** For no answer: the deepest void that was left open and that holds when tried. Voids that ask for less than the whole
 *  task (in bits to write out) come first: turning the whole task round is no step nearer. Failing all, the whole task. */
export function deepestVoid(voids, fn, { lib, helpers = {} }) {
  const all = valueBits(fn.visible.map((c) => c.want)), ways = { lib, helpers };
  const open = (voids ?? []).filter((v) => v.frame && !v.filled && v.frame.body[0] !== 'h' && holesIn(v.frame.body) === 1)
    .map((v, i) => { const left = v.want ? valueBits(v.want) : Infinity; return { v, i, left, nearer: left < all ? 0 : 1, deep: holeDepth(v.frame.body) }; })
    .sort((a, b) => a.nearer - b.nearer || b.deep - a.deep || a.left - b.left || a.i - b.i);
  let refused = 0;
  for (const { v } of open) { const w = meets(v, fn, ways).ok ? v : settle(v, fn, ways); if (w) return { bare: false, void: w, refused }; refused++; }
  return { ...bare(fn), refused };
}
