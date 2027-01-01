// The control: programs drawn at random from the very same pieces, constants, signs and earlier functions, as many as the
// solver may try, up to 14 parts each. It keeps the cheapest that fits every shown example (last night's kept the first,
// so this one is the stronger). A draw that comes to a dead end is drawn again and not counted.
import { canon } from './same.mjs';
import { BAD, bits, CONSTS, dice, fits, formsFor, hashOf, nameOf, resolve, run, typeFrom, unify } from '../tongue/tongue.mjs';

const MOST_PARTS = 14, DEAD_ENDS = 20, AGAIN = 6; // draws in all: at most twenty for each one counted; other pieces tried at one place
const isFn = (t) => t !== null && typeof t === 'object' && !Array.isArray(t);
const openIn = (t, out = []) => { if (typeof t === 'string') { if (t[0] === '$' && !out.includes(t)) out.push(t); } else if (Array.isArray(t)) openIn(t[0], out); else { t.fn.forEach((x) => openIn(x, out)); openIn(t.ret, out); } return out; };

export function solve(fn, { lib, signs = [], helpers = {}, budget, seed }) {
  const rnd = dice(parseInt(hashOf([seed, fn.name, 'random']).slice(0, 8), 16)), pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const params = fn.params.map((p) => typeFrom(Array.isArray(p) ? p[1] : p.type ?? p)), ret = typeFrom(fn.ret), n = fn.visible.length;
  // what an open type may be: whatever is met in this task
  const kinds = new Map(); const meet = (t) => { kinds.set(nameOf(t), t); if (Array.isArray(t)) meet(t[0]); }; ['num', 'str', 'bool', ret, ...params].forEach(meet);
  const types = [...kinds.values()], consts = [...CONSTS, ...signs], others = Object.entries(helpers).map(([name, h]) => ({ u: name, params: h.params.map(typeFrom), ret: typeFrom(h.ret) }));
  const forms = new Map(), formsOf = (t) => { const id = nameOf(t); if (!forms.has(id)) forms.set(id, [...formsFor(t, lib), ...others.filter((h) => fits(h.ret, t))]); return forms.get(id); };
  let parts = 0;
  const draw = (type, vars, room) => {
    if (isFn(type)) { const body = draw(type.ret, [...type.fn, ...vars], room); return body && ['f', type.fn.length, body]; }
    parts++;
    const leaves = [...params.flatMap((t, i) => (fits(t, type) ? [['p', i]] : [])), ...vars.flatMap((t, i) => (fits(t, type) ? [['v', i]] : [])), ...consts.filter((k) => fits(k[1], type))];
    const more = room > 1 ? formsOf(type).filter((f) => f.params.length < room) : [];
    if (!leaves.length && !more.length) return null;
    const here = parts;
    for (let go = 0; go < AGAIN; go++) {
      const at = Math.floor(rnd() * (more.length + (leaves.length ? 1 : 0)));
      if (at >= more.length) return pick(leaves);
      parts = here;
      const x = built(more[at], type, vars, room);
      if (x) return x;
    }
    return leaves.length ? pick(leaves) : null;
  };
  const built = (form, type, vars, room) => {
    let s = unify(form.ret, type) ?? {};
    const out = form.u ? ['u', form.u] : ['c', form.name]; let left = room - 1;
    for (let i = 0; i < form.params.length; i++) {
      let t = resolve(form.params[i], s);
      for (const o of openIn(t)) s = { ...s, [o]: pick(types) };
      t = resolve(t, s);
      const before = parts, x = draw(t, vars, Math.max(1, Math.floor(left / (form.params.length - i))));
      if (!x) return null;
      out.push(x); left -= parts - before;
    }
    return out;
  };
  const wants = fn.visible.map((c) => canon(c.want)), turns = Array.from({ length: n - 1 }, (_, i) => i + 1).filter((k) => wants.some((w, i) => w !== wants[(i + k) % n]));
  let tried = 0, drawn = 0, shuffleBits = null; const fitting = [], seen = new Set();
  const cost = (body) => bits({ params, ret, body }, lib, null, { helpers });
  while (tried < budget && drawn < budget * DEAD_ENDS) {
    drawn++; parts = 0;
    const body = draw(ret, [], MOST_PARTS);
    if (!body) continue;
    tried++;
    let right = true, turned = turns; // is it the wanted row of answers, or that row turned round (an answer shuffled)?
    for (let i = 0; i < n && (right || turned.length); i++) {
      const v = run(body, fn.visible[i].args, lib, helpers);
      if (v === BAD) { right = false; turned = []; break; }
      const c = canon(v); right &&= c === wants[i]; turned = turned.filter((k) => c === wants[(i + k) % n]);
    }
    if (!right && !turned.length) continue;
    const b = cost(body);
    if (turned.length && (shuffleBits === null || b < shuffleBits)) shuffleBits = b;
    if (right) { const id = JSON.stringify(body); if (!seen.has(id)) { seen.add(id); fitting.push({ program: { params, ret, body }, bits: b, how: 'drawn at random' }); fitting.sort((x, y) => x.bits - y.bits); if (fitting.length > 40) fitting.pop(); } }
  }
  return { fits: fitting, shuffleBits, tried, voids: [], acts: fitting.length ? [{ op: 'INS', depth: 'Figure', body: { how: 'drawn at random', body: fitting[0].program.body } }] : [] };
}
