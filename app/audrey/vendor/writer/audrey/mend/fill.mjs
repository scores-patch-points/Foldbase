// Fills a void at one place of a function: for each time the place is met, a value is wanted; which expression made of
// what is in scope gives it? Costs are bits: the dearer, the less likely. No clock decides, only counts.
// Hand-made pieces here, all of them, all operators or built-ins of JavaScript: 14, and 5 ways to split a void.
import vm from 'node:vm';
import { canon } from './box/same.mjs';
import { data, plain, typeOf } from './watch.mjs';

export const BAD = Symbol('bad');
const num = (f) => (a, b) => (typeof a === 'number' && typeof b === 'number' ? f(a, b) : BAD);
const both = (a, b) => typeOf(a) === typeOf(b);
export const ONE = [
  ['not', (a) => !a, (a) => `!${a}`],
  ['len', (a) => (typeof a === 'string' || Array.isArray(a) ? a.length : BAD), (a) => `${a}.length`],
];
export const TWO = [
  ['add', (a, b) => (both(a, b) && ['number', 'string'].includes(typeof a) ? a + b : BAD), (a, b) => `(${a} + ${b})`],
  ['sub', num((a, b) => a - b), (a, b) => `(${a} - ${b})`],
  ['mul', num((a, b) => a * b), (a, b) => `(${a} * ${b})`],
  ['over', num((a, b) => a / b), (a, b) => `(${a} / ${b})`],
  ['mod', num((a, b) => a % b), (a, b) => `(${a} % ${b})`],
  ['max2', num(Math.max), (a, b) => `Math.max(${a}, ${b})`],
  ['min2', num(Math.min), (a, b) => `Math.min(${a}, ${b})`],
  ['eq', (a, b) => (both(a, b) && typeof a !== 'object' ? a === b : a === null || b === null || typeof a === 'object' || typeof b === 'object' ? BAD : false), (a, b) => `(${a} === ${b})`],
  ['lt', num((a, b) => a < b), (a, b) => `(${a} < ${b})`],
  ['le', num((a, b) => a <= b), (a, b) => `(${a} <= ${b})`],
  ['and', (a, b) => a && b, (a, b) => `(${a} && ${b})`],
  ['or', (a, b) => a || b, (a, b) => `(${a} || ${b})`],
];
export const SPLITS = ['field by field', 'place by place in a list', 'a text end to end', 'two cases', 'a call of what is in scope'];
const SAME = new Set(['mul', 'max2', 'min2', 'eq']); // the order of the two does not matter

const endless = new Set();
const log2 = (n) => Math.log2(Math.max(1, n));
export const literal = (v) => (v === undefined ? 'undefined' : typeof v === 'number' && (v < 0 || Object.is(v, -0)) ? `(${Object.is(v, -0) ? '-0' : v})` : JSON.stringify(v));
/** Bits to write a value out: a text 5 a letter, a number by its size. */
export const costOf = (v) => (typeof v === 'string' ? 2 + 5 * v.length : typeof v === 'number' ? 2 + 2 * log2(Math.abs(v) + 1) + (Number.isInteger(v) ? 0 : 6) : v && typeof v === 'object' ? Object.entries(v).reduce((s, [k, x]) => s + costOf(x) + (Array.isArray(v) ? 0 : 5), 3) : 1);
/** Texts and numbers the statement quotes. */
export const quoted = (say) => ({ texts: [...new Set([...say.matchAll(/["“]([^"”]{0,80})["”]/g)].map((m) => m[1]))], numbers: [...new Set((say.replace(/["“][^"”]*["”]/g, ' ').match(/(?<![\w.])\d+(\.\d+)?(?![\w])/g) ?? []).map(Number))] });

/** Everything small that can be said at a place, with its value each time the place is met. */
export function bank(place, read, rows, said, purse) {
  const ids = new Map(), nodes = [], byKey = new Map(), R = rows.length;
  const id = (v) => { if (v === BAD) return -1; if (typeof v === 'function') return -1; const k = data(v) ? canon(v) : BAD; if (k === BAD || k.length > 3000) return -1; let i = ids.get(k); if (i === undefined) ids.set(k, i = ids.size); return i; };
  const add = (src, bits, vals, level) => {
    const keys = Int32Array.from(vals, id);
    if (keys.every((k) => k < 0)) return null;
    const k = keys.join(), old = byKey.get(k);
    if (old && old.bits <= bits) return null;
    const node = { src, bits, vals, keys, truth: vals.map((v, i) => (keys[i] < 0 ? -1 : v ? 1 : 0)), level };
    byKey.set(k, node); if (old) old.gone = true; nodes.push(node);
    return node;
  };
  const sources = [...place.names, ...read.module, ...place.subs], near = new Set(place.near), used = new Set(read.used), names = place.names.length, mods = names + read.module.length;
  const group = (s, i) => (i >= mods ? 1 : near.has(s) ? 0 : i < names || used.has(s) ? 1 : 2);
  const leaves = [[], [], []], calls = [];
  sources.forEach((s, i) => {
    const vals = rows.map((r) => (r.env[i] ? r.env[i].v : BAD)), g = group(s, i);
    const f = vals.find((v) => typeof v === 'function'); // a function of the file: may be called, if it is always the same one
    if (f) { const says = Function.prototype.toString.call(f); if (i < mods && f.length >= 1 && f.length <= 2 && !endless.has(f) && vals.every((v) => v === f || v === BAD) && !/^(class|async)\b/.test(says) && (used.has(s) || !/\b(for|while)\b/.test(says))) calls.push({ s, f, g }); return; } // one she does not use yet is only tried if it has no loop
    leaves[g].push([i >= mods ? `(${s})` : s, vals]);
    const keys = i < mods ? [...new Set(vals.flatMap((v) => (plain(v) ? Object.keys(v) : [])))] : [];
    if (keys.length <= 24) for (const k of keys) {
      const safe = read.added?.includes(s) || vals.some((v) => v === null || v === undefined), name = /^[A-Za-z_$][\w$]*$/.test(k);
      leaves[g].push([`${s}${safe ? '?.' : ''}${name ? `${safe ? '' : '.'}${k}` : `[${JSON.stringify(k)}]`}`, vals.map((v) => (v === BAD ? BAD : v?.[k]))]);
    }
  });
  const was = place.chunk ? literal(place.value) : `(${place.text})`;
  add(was, 1, rows.map((r) => (r.threw ? BAD : r.old)), 0);
  leaves.forEach((list, g) => list.forEach(([s, vals]) => add(s, 1 + g + log2(list.length), vals, 0)));
  const constants = (list, cost) => list.forEach((v) => add(literal(v), cost + log2(list.length), rows.map(() => v), 0));
  constants([...said.texts, ...said.numbers], 2);
  constants([0, 1, 2, '', ' ', true, false, null, ...read.literals], 3);
  // cheapest first: everything of c bits is made from things already made, before anything of c + 1 bits
  const op = Math.round(log2(ONE.length + TWO.length + calls.length)), round = (n) => Math.max(1, Math.round(n.bits)), shelf = [];
  const put = (n) => { if (n) (shelf[round(n)] ??= []).push(n); };
  nodes.filter((n) => !n.gone).forEach(put);
  const kind = (n) => (n.kind ??= typeOf(n.vals[n.keys.findIndex((k) => k >= 0)]));
  const step = (f, args) => { const vals = new Array(R); let any = false; for (let r = 0; r < R; r++) { const xs = args.map((a) => a.vals[r]); let v = BAD; if (!xs.includes(BAD)) { try { v = f(...xs); } catch { v = BAD; } } if ((typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && v.length > 2000)) v = BAD; if (v !== BAD) any = true; vals[r] = v; } return any ? vals : null; };
  const make = (f, print, args, c) => { if (!purse.take()) return false; const vals = step(f, args); if (vals) put(add(print(...args.map((a) => a.src)), c, vals, 1)); return true; };
  const fits = { add: (a, b) => a === b && (a === 'number' || a === 'string'), eq: (a, b) => a === b && a !== 'list' && a !== 'object', and: (a) => a !== 'number', or: (a) => a !== 'number' };
  // calls run under a clock, only against a call that never ends
  const context = vm.createContext({ go: null }), go = new vm.Script('go()');
  const call = ({ s, f, g }, c) => {
    const i = c - op - g;
    context.go = () => { if (f.length === 1) { for (const a of shelf[i] ?? []) if (!make(f, (x) => `${s}(${x})`, [a], c)) return; } else for (let j = 1; j < i; j++) for (const a of shelf[j] ?? []) for (const b of shelf[i - j] ?? []) if (!make(f, (x, y) => `${s}(${x}, ${y})`, [a, b], c)) return; };
    try { go.runInContext(context, { timeout: 30_000 }); } catch { endless.add(f); /* it never ended: it is not used again */ }
  };
  for (let c = op + 1; c < 40 && purse.spent < purse.limit; c++) {
    for (const a of shelf[c - op] ?? []) { if (!make(ONE[0][1], ONE[0][2], [a], c)) break; if (['string', 'list'].includes(kind(a))) make(ONE[1][1], ONE[1][2], [a], c); }
    for (const x of calls) if (!endless.has(x.f)) call(x, c);
    for (let i = 1; i < c - op; i++) for (const a of (shelf[i] ?? [])) for (const b of shelf[c - op - i] ?? []) for (const [name, f, p] of TWO) {
      if (a === b || (SAME.has(name) && b.src < a.src) || !(fits[name] ?? ((x, y) => x === 'number' && y === 'number'))(kind(a), kind(b))) continue;
      if (!make(f, p, [a, b], c)) break;
    }
  }
  const kept = nodes.filter((n) => !n.gone).sort((a, b) => a.bits - b.bits || (a.src < b.src ? -1 : 1));
  return { nodes: kept, id, rows };
}

const cheapest = (list, n) => { const seen = new Set(); return list.sort((a, b) => a.bits - b.bits || (a.src < b.src ? -1 : 1)).filter((x) => !seen.has(x.src) && seen.add(x.src)).slice(0, n); };

/** want: one value for each row. -> [{ src, bits, how }], cheapest first. */
export function fill(b, place, want, most = 12) {
  const R = b.rows.length, all = [...Array(R).keys()];
  const cases = (on, off) => { const out = []; for (const n of b.nodes) { if (on.every((r) => n.truth[r] === 1) && off.every((r) => n.truth[r] === 0)) out.push({ src: n.src, bits: n.bits }); else if (on.every((r) => n.truth[r] === 0) && off.every((r) => n.truth[r] === 1)) out.push({ src: `!${n.src}`, bits: n.bits + 1 }); if (out.length >= 8) break; } return out; };
  const solve = (rows, wants, depth, top) => {
    const keys = wants.map(b.id), out = [];
    for (const n of b.nodes) { if (rows.every((r, i) => n.keys[r] === keys[i] && keys[i] >= 0)) { out.push({ src: n.src, bits: n.bits, how: ['in scope'] }); if (out.length >= top) break; } }
    const v = wants[0];
    if (rows.length && keys.every((k) => k === keys[0]) && data(v)) out.push({ src: v && typeof v === 'object' && !Array.isArray(v) ? `(${literal(v)})` : literal(v), bits: 4 + costOf(v), how: ['written out'] });
    if (depth > 0 && wants.every(plain) && wants.length) {
      const ks = Object.keys(v);
      if (ks.length && ks.length <= 10 && wants.every((x) => Object.keys(x).length === ks.length && ks.every((k) => k in x))) {
        const parts = ks.map((k) => solve(rows, wants.map((x) => x[k]), depth - 1, 1)[0]);
        if (parts.every(Boolean)) out.push({ src: `({ ${ks.map((k, i) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${parts[i].src}`).join(', ')} })`, bits: 2 + parts.reduce((s, p) => s + p.bits, 0), how: ['field by field'] });
      }
    }
    if (depth > 0 && wants.length && wants.every((x) => Array.isArray(x) && x.length === v.length) && v.length >= 1 && v.length <= 4) {
      const parts = v.map((_, i) => solve(rows, wants.map((x) => x[i]), depth - 1, 1)[0]);
      if (parts.every(Boolean)) out.push({ src: `[${parts.map((p) => p.src).join(', ')}]`, bits: 2 + parts.reduce((s, p) => s + p.bits, 0), how: ['place by place in a list'] });
    }
    if (depth > 0 && wants.length && wants.every((x) => typeof x === 'string')) {
      let n = 0;
      for (const a of b.nodes) {
        if (n >= 8) break;
        const vals = rows.map((r) => a.vals[r]);
        if (!vals.every((x) => typeof x === 'string' && x.length > 0)) continue;
        const front = vals.every((x, i) => wants[i].startsWith(x) && wants[i] !== x), back = vals.every((x, i) => wants[i].endsWith(x) && wants[i] !== x);
        if (!front && !back) continue; n++;
        const rest = solve(rows, wants.map((x, i) => (front ? x.slice(vals[i].length) : x.slice(0, x.length - vals[i].length))), depth - 1, 1)[0];
        if (rest) out.push({ src: front ? `(${a.src} + ${rest.src})` : `(${rest.src} + ${a.src})`, bits: 4 + a.bits + rest.bits, how: ['a text end to end'] });
      }
    }
    return cheapest(out, top);
  };
  if (place.test) {
    const t = want.map((v) => (v ? 1 : 0)), out = [];
    for (const n of b.nodes) { if (n.truth.every((x, r) => x === t[r])) out.push({ src: n.src, bits: n.bits, how: ['in scope'] }); else if (n.truth.every((x, r) => x === 1 - t[r])) out.push({ src: `!${n.src}`, bits: n.bits + 1, how: ['in scope'] }); if (out.length >= most) break; }
    return cheapest(out, most);
  }
  const out = solve(all, want, 2, most);
  const keys = want.map(b.id), keep = all.filter((r) => !b.rows[r].threw && b.id(b.rows[r].old) === keys[r]), change = all.filter((r) => !keep.includes(r));
  if (keep.length && change.length) {
    const news = solve(change, change.map((r) => want[r]), 2, 4), old = place.chunk ? literal(place.value) : `(${place.text})`;
    if (news.length) for (const c of cases(change, keep)) for (const n of news) out.push({ src: `(${c.src} ? ${n.src} : ${old})`, bits: 4 + c.bits + n.bits, how: ['two cases', ...n.how] });
  }
  return cheapest(out, most);
}
