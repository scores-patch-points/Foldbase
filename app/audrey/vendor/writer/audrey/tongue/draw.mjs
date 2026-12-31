// Programs and inputs drawn by lot: well made, but meaning nothing. For the random control and for tests.
import { CONSTS, dice, fits, formsFor, resolve, typeOf } from './tongue.mjs';

const isFn = (t) => t !== null && typeof t === 'object' && !Array.isArray(t);
const isOpen = (t) => (typeof t === 'string' ? t[0] === '$' : Array.isArray(t) ? isOpen(t[0]) : isFn(t) && (isOpen(t.ret) || t.fn.some(isOpen)));
const opens = (t, out = new Set()) => { if (typeof t === 'string') { if (t[0] === '$') out.add(t); } else if (Array.isArray(t)) opens(t[0], out); else if (isFn(t)) { t.fn.forEach((x) => opens(x, out)); opens(t.ret, out); } return out; };
const forms = new WeakMap(), NONE = {};
const formsOf = (type, lib) => { const k = lib ?? NONE; if (!forms.has(k)) forms.set(k, new Map()); const m = forms.get(k), id = JSON.stringify(type); if (!m.has(id)) m.set(id, formsFor(type, lib)); return m.get(id); };

/** A node of the wanted type with at most `room` nodes, or null if the lot led nowhere.
 *  cx: { rnd, lib, params: [types], signs: [k nodes], helpers: { name: {params, ret} }, ground: [types an open type may become] } */
export function draw(type, room, cx, vars = []) {
  const { rnd, lib, params = [], signs = [], helpers = {}, ground = ['num', 'str'] } = cx, pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const names = [...params.map((t, i) => [['p', i], t]), ...vars.map((t, i) => [['v', i], t])].filter(([, t]) => !isFn(t) && fits(t, type)).map(([n]) => n);
  const marks = [...CONSTS, ...signs].filter((k) => fits(k[1], type));
  const calls = room > 1 ? Object.entries(helpers).filter(([, h]) => fits(h.ret, type) && h.params.length < room) : [];
  const by = new Map(); if (room > 1) for (const f of formsOf(type, lib)) if (f.params.length < room) by.set(f.name, [...(by.get(f.name) ?? []), f]); // a piece is one choice, however many forms it has
  const choices = [...names.map((n) => ({ leaf: n })), ...(marks.length ? [{ leaf: pick(marks) }] : []), ...calls.map((call) => ({ call })), ...[...by.values()].map((form) => ({ form }))];
  if (!choices.length) return null;
  const got = pick(choices);
  if (got.leaf) return got.leaf;
  const fill = (head, wants) => {
    const s = {}; for (const w of wants) for (const o of opens(w)) s[o] ??= rnd() < 0.15 ? [pick(ground)] : pick(ground);
    const kids = []; let left = room - 1;
    for (let i = 0; i < wants.length; i++) {
      const w = resolve(wants[i], s), share = Math.max(1, Math.floor(left / (wants.length - i)));
      const kid = isFn(w) ? draw(w.ret, share, cx, [...w.fn, ...vars]) : draw(w, share, cx, vars);
      if (!kid) return null;
      kids.push(isFn(w) ? ['f', w.fn.length, kid] : kid); left -= sizeOf(kid);
    }
    return [...head, ...kids];
  };
  if (got.call) return fill(['u', got.call[0]], got.call[1].params);
  const form = pick(got.form);
  return fill(['c', form.name], form.params);
}
/** A whole program { params, ret, body }, or null. A field of a record fits anywhere, so what was drawn is typed once more. */
export function drawProgram(params, ret, room, cx) {
  const body = draw(ret, room, { ...cx, params });
  return body && typeOf({ params, ret, body }, { lib: cx.lib, helpers: cx.helpers }) !== null ? { params, ret, body } : null;
}
export const sizeOf = (n) => (n[0] === 'k' || n[0] === 'v' ? 1 : n[0] === 'f' ? sizeOf(n[2]) : 1 + n.slice(2).reduce((s, k) => s + sizeOf(k), 0));

/** A value of a type, small, with the awkward ones (empty, 0, below 0, spaces) coming up often. */
export function drawValue(type, rnd) {
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)], some = (f, most = 5) => Array.from({ length: Math.floor(rnd() * (most + 1)) }, f);
  if (type === 'num') return pick([0, 1, 2, 3, 4, 5, 7, 10, 12, 27, 100, -1, -3, 0.5, Math.floor(rnd() * 1000)]);
  if (type === 'str') return pick(['', 'a', ' ', '7', '12', 'a b', 'Ab,c', 'x=1;y=2', some(() => pick([...'abcXYZ 019.,-=é/']), 8).join('')]);
  if (type === 'bool') return rnd() < 0.5;
  if (type === 'any') return drawValue(pick(['num', 'str', 'bool', ['num'], ['str']]), rnd);
  if (type === 'obj') return Object.fromEntries(['a', 'b', 'c c'].filter(() => rnd() < 0.8).map((k) => [k, drawValue('any', rnd)]));
  return some(() => drawValue(type[0], rnd));
}
export { dice };
