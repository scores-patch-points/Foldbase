// propose/search.mjs: bottom-up search. Small expressions are composed from the target's parameters, in-scope
// functions and literals found in the tests, smallest first; two expressions with equal values on every example
// are one (the first, smallest, is kept); an expression whose values equal the expected values is offered as
// `return <expr>;`. The examples are assert.equal/deepEqual(fn(literal args), literal) read from the tests.
// IF NO EXAMPLE CAN BE READ, IT OFFERS NOTHING.
// Values are worked out by the fixed table of operations in this file on literal data; in-scope functions of
// the repo are called only in the sandbox (common.mjs probe), once per target.
// Does NOT: run tests, write loops or statements other than one return, or claim a fit beyond the examples read.
import { testTexts, examples, usedNames, canon, shapeOf, bodyEdit, bodySpan, accept, lacking, probe, readRel, interleave } from './common.mjs';
import { readThreads } from '../threads.mjs';

const num = (v) => typeof v === 'number', str = (v) => typeof v === 'string', seq = (v) => Array.isArray(v), obj = (v) => shapeOf(v) === 'obj';
const nums = (v) => seq(v) && v.length > 0 && v.every(num);
const BAD = Symbol('no value');
// [text template, guard, fn]: $a and $b are the operands' texts
const UNARY = [
  ['$a.length', (a) => str(a) || seq(a), (a) => a.length],
  ['$a[0]', (a) => (str(a) || seq(a)) && a.length > 0, (a) => a[0]],
  ['$a.at(-1)', (a) => (str(a) || seq(a)) && a.length > 0, (a) => a.at(-1)],
  ['$a.slice(1)', (a) => str(a) || seq(a), (a) => a.slice(1)],
  ['$a.slice(0, -1)', (a) => str(a) || seq(a), (a) => a.slice(0, -1)],
  ['-$a', num, (a) => -a],
  ['!$a', (a) => typeof a === 'boolean', (a) => !a],
  ['Math.abs($a)', num, Math.abs], ['Math.floor($a)', num, Math.floor], ['Math.round($a)', num, Math.round], ['Math.ceil($a)', num, Math.ceil],
  ['$a.toUpperCase()', str, (a) => a.toUpperCase()], ['$a.toLowerCase()', str, (a) => a.toLowerCase()], ['$a.trim()', str, (a) => a.trim()],
  ['String($a)', (a) => num(a) || typeof a === 'boolean', String], ['Number($a)', (a) => str(a) && a.trim() !== '', Number],
  ['[...$a].reverse()', (a) => seq(a) || str(a), (a) => [...a].reverse()],
  ['[...$a].sort()', (a) => seq(a) && a.every(str), (a) => [...a].sort()],
  ['[...$a].sort((x, y) => x - y)', nums, (a) => [...a].sort((x, y) => x - y)],
  ['Math.max(...$a)', nums, (a) => Math.max(...a)], ['Math.min(...$a)', nums, (a) => Math.min(...a)],
  ['$a.reduce((s, x) => s + x, 0)', (a) => seq(a) && a.every(num), (a) => a.reduce((s, x) => s + x, 0)],
  ['$a.join(\'\')', (a) => seq(a) && a.every((x) => str(x) || num(x)), (a) => a.join('')],
  ['$a.filter(Boolean)', seq, (a) => a.filter(Boolean)],
  ['[...new Set($a)]', seq, (a) => [...new Set(a)]],
  ['Object.keys($a)', obj, Object.keys], ['Object.values($a)', obj, Object.values],
];
const BINARY = [
  ['$a + $b', (a, b) => (num(a) && num(b)) || (str(a) && (str(b) || num(b))) || (num(a) && str(b)), (a, b) => a + b],
  ['$a - $b', (a, b) => num(a) && num(b), (a, b) => a - b],
  ['$a * $b', (a, b) => num(a) && num(b), (a, b) => a * b],
  ['$a / $b', (a, b) => num(a) && num(b) && b !== 0, (a, b) => a / b],
  ['$a % $b', (a, b) => num(a) && num(b) && b !== 0, (a, b) => a % b],
  ['$a ** $b', (a, b) => num(a) && num(b) && Math.abs(b) <= 8, (a, b) => a ** b],
  ['$a === $b', (a, b) => typeof a === typeof b && typeof a !== 'object', (a, b) => a === b],
  ['$a < $b', (a, b) => num(a) && num(b), (a, b) => a < b],
  ['$a > $b', (a, b) => num(a) && num(b), (a, b) => a > b],
  ['$a >= $b', (a, b) => num(a) && num(b), (a, b) => a >= b],
  ['Math.max($a, $b)', (a, b) => num(a) && num(b), Math.max], ['Math.min($a, $b)', (a, b) => num(a) && num(b), Math.min],
  ['$a.includes($b)', (a, b) => (str(a) && str(b)) || (seq(a) && !seq(b) && !obj(b)), (a, b) => a.includes(b)],
  ['$a.indexOf($b)', (a, b) => (str(a) && str(b)) || (seq(a) && !seq(b) && !obj(b)), (a, b) => a.indexOf(b)],
  ['$a.join($b)', (a, b) => seq(a) && a.every((x) => str(x) || num(x)) && str(b), (a, b) => a.join(b)],
  ['$a.split($b)', (a, b) => str(a) && str(b), (a, b) => a.split(b)],
  ['$a[$b]', (a, b) => (seq(a) && Number.isInteger(b) && b >= 0 && b < a.length) || (obj(a) && str(b) && Object.hasOwn(a, b)), (a, b) => a[b]],
  ['$a.concat($b)', (a, b) => seq(a) && seq(b), (a, b) => a.concat(b)],
  ['$a.repeat($b)', (a, b) => str(a) && Number.isInteger(b) && b >= 0 && b <= 16, (a, b) => a.repeat(b)],
  ['$a.slice($b)', (a, b) => (str(a) || seq(a)) && Number.isInteger(b), (a, b) => a.slice(b)],
  ['$a.slice(0, $b)', (a, b) => (str(a) || seq(a)) && Number.isInteger(b), (a, b) => a.slice(0, b)],
  ['$a.startsWith($b)', (a, b) => str(a) && str(b), (a, b) => a.startsWith(b)], ['$a.endsWith($b)', (a, b) => str(a) && str(b), (a, b) => a.endsWith(b)],
  ['$a.map((x) => x * $b)', (a, b) => nums(a) && num(b), (a, b) => a.map((x) => x * b)],
  ['$a.map((x) => x + $b)', (a, b) => nums(a) && num(b), (a, b) => a.map((x) => x + b)],
  ['$a.filter((x) => x > $b)', (a, b) => nums(a) && num(b), (a, b) => a.filter((x) => x > b)],
  ['$a.filter((x) => x < $b)', (a, b) => nums(a) && num(b), (a, b) => a.filter((x) => x < b)],
  ['$a.filter((x) => x !== $b)', (a, b) => seq(a) && !seq(b) && !obj(b), (a, b) => a.filter((x) => x !== b)],
];
const COMMUTE = new Set(['$a + $b', '$a * $b', '$a === $b', 'Math.max($a, $b)', 'Math.min($a, $b)']);
const wrap = (e) => (e.atom ? e.text : `(${e.text})`);
const ok = (v) => v !== undefined && !(typeof v === 'number' && Number.isNaN(v)) && !(str(v) && v.length > 400) && !(seq(v) && v.length > 200);

/**
 * compose(exs, params, { literals, calls, maxSize, maxBank, maxOut }) -> [{ text, size, uses }]
 *   exs: [{ args, value }]   calls: [{ text, values, uses }] expressions already valued elsewhere (in-scope functions, probed)
 */
export function compose(exs, params, { literals = [], calls = [], keys = [], maxSize = 5, maxBank = 4000, maxOut = 8 } = {}) {
  const want = canon(exs.map((e) => e.value)), bank = [], bySize = [[]], seen = new Set(), out = [];
  const add = (text, values, size, uses, atom = false) => {
    if (bank.length >= maxBank || !values.every(ok)) return;
    const key = canon(values), hit = key === want && (uses.size > 0 || params.length === 0);
    if (hit) { if (!out.some((o) => o.text === text)) out.push({ text, size, uses: uses.size }); return; } // every fit is kept; it does not join the bank
    if (seen.has(key)) return; seen.add(key);
    const e = { text, values, size, uses, atom, constant: uses.size === 0 };
    bank.push(e); (bySize[size] ??= []).push(e);
  };
  params.forEach((p, i) => { if (p) add(p, exs.map((e) => e.args[i]), 1, new Set([p]), true); });
  for (const l of literals) add(typeof l === 'string' ? JSON.stringify(l) : String(l), exs.map(() => l), 1, new Set(), true);
  for (const c of calls) add(c.text, c.values, 2, new Set(c.uses), true);
  const apply = (fn, guard, operands) => { const vals = []; for (let i = 0; i < exs.length; i++) { const a = operands.map((o) => o.values[i]); if (!guard(...a)) return null; let v; try { v = fn(...a); } catch { return null; } vals.push(v); } return vals; };
  const propsOf = (e) => { const ks = new Set(); for (const v of e.values) { if (obj(v)) Object.keys(v).forEach((k) => ks.add(k)); } return [...ks].filter((k) => /^[A-Za-z_$][\w$]*$/.test(k)).sort(); };
  const elemProps = (e) => { const ks = new Set(); for (const v of e.values) { if (seq(v)) for (const x of v) if (obj(x)) Object.keys(x).forEach((k) => ks.add(k)); } return [...ks].filter((k) => /^[A-Za-z_$][\w$]*$/.test(k)).sort(); };
  void keys;
  for (let size = 2; size <= maxSize && bank.length < maxBank && out.length < maxOut; size++) {
    for (const a of bySize[size - 1] ?? []) {
      if (a.constant) continue;
      for (const [tpl, guard, fn] of UNARY) { const v = apply(fn, guard, [a]); if (v) add(tpl.replace('$a', tpl.includes('($a)') ? a.text : wrap(a)), v, size, a.uses, !/^[-!]/.test(tpl)); }
      for (const k of propsOf(a)) { const v = apply((x) => x[k], (x) => obj(x) && Object.hasOwn(x, k), [a]); if (v) add(`${wrap(a)}.${k}`, v, size, a.uses, true); }
      for (const k of elemProps(a)) { const v = apply((x) => x.map((e) => e[k]), (x) => seq(x) && x.every((e) => obj(e) && Object.hasOwn(e, k)), [a]); if (v) add(`${wrap(a)}.map((x) => x.${k})`, v, size, a.uses, true); }
    }
    for (let sa = 1; sa <= size - 2; sa++) {
      const sb = size - 1 - sa;
      for (const a of bySize[sa] ?? []) for (const b of bySize[sb] ?? []) {
        if (a.constant && b.constant) continue;
        for (const [tpl, guard, fn] of BINARY) {
          if (COMMUTE.has(tpl) && a.text > b.text) continue;
          const v = apply(fn, guard, [a, b]); if (!v) continue;
          const call = tpl.startsWith('Math.');
          add(tpl.replace('$a', call ? a.text : wrap(a)).replace('$b', /\(\$b\)|\[\$b\]|, \$b\)/.test(tpl) ? b.text : wrap(b)), v, size, new Set([...a.uses, ...b.uses]), tpl.endsWith(')') || tpl.endsWith(']'));
        }
      }
    }
  }
  // one choice: `c ? a : b`, where on each example the wanted value is a's or b's and a condition in the bank tells which
  if (!out.length && exs.length >= 2) {
    const wants = exs.map((e) => canon(e.value)), small = bank.filter((e) => e.size <= 2), conds = bank.filter((e) => !e.constant && e.size <= 3 && new Set(e.values.map((v) => !!v)).size === 2);
    search: for (const a of small) {
      const am = a.values.map((v, i) => canon(v) === wants[i]); if (!am.some(Boolean) || am.every(Boolean)) continue;
      for (const b of small) {
        if (a === b || !am.every((m, i) => m || canon(b.values[i]) === wants[i])) continue;
        const bm = b.values.map((v, i) => canon(v) === wants[i]);
        const c = conds.find((x) => x.values.every((v, i) => (v ? am[i] : bm[i])));
        if (c) { const uses = new Set([...a.uses, ...b.uses, ...c.uses]); out.push({ text: `${wrap(c)} ? ${wrap(a)} : ${wrap(b)}`, size: a.size + b.size + c.size + 1, uses: uses.size }); if (out.length >= maxOut) break search; }
      }
    }
  }
  // fits that use more of the parameters first, then the smaller, then by text
  return out.sort((x, y) => y.uses - x.uses || x.size - y.size || (x.text < y.text ? -1 : x.text > y.text ? 1 : 0)).slice(0, maxOut);
}

/** the proposer: async (ctx) -> edits[] */
export default async function search(ctx) {
  const lists = [], tests = testTexts(ctx); let worked = 0;
  for (const target of ctx.targets ?? []) {
    if (!target.name || worked >= (ctx.maxTargets ?? 3)) continue;
    const exs = examples(tests, target.name);
    if (!exs.length) continue; // no example can be read: nothing is offered
    let text; try { text = readRel(ctx, target.file); } catch { continue; }
    if (!bodySpan(target, text)) continue;
    const edits = []; lists.push(edits); worked++;
    const parsed = readThreads(text, target.file), fn = parsed.fns.find((f) => f.name === target.name && f.start >= target.start - 20 && f.end <= target.end + 1) ?? parsed.fns.find((f) => f.name === target.name);
    const params = (target.params?.length ? target.params.map((p) => (typeof p === 'string' ? p : p?.name ?? null)) : fn?.params) ?? [];
    const usable = exs.filter((e) => e.args.length <= params.length || params.length === 0);
    if (!usable.length) continue;
    const used = usedNames(tests, target.name);
    const literals = [0, 1, ...[...used.numbers].filter((n) => n !== 0 && n !== 1 && Number.isFinite(n)).sort((a, b) => a - b).slice(0, 5), '', ...[...used.strings].filter((s) => s && s.length <= 3).sort().slice(0, 4)];
    // in-scope functions, called in the sandbox on the parameters' example values
    const inScope = [...parsed.scope.module, ...parsed.scope.imports.keys()].filter((n) => n !== target.name && /^[A-Za-z_$][\w$]*$/.test(n)).sort();
    const calls = [];
    if (inScope.length && ctx.probe !== false) {
      const tuples = [], slots = [];
      const present = params.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
      for (const i of present) { slots.push({ ps: [i], at: tuples.length }); usable.forEach((e) => tuples.push([e.args[i]])); }
      for (const i of present) for (const j of present) if (i !== j) { slots.push({ ps: [i, j], at: tuples.length }); usable.forEach((e) => tuples.push([e.args[i], e.args[j]])); }
      const got = probe(ctx, target.file, inScope, tuples);
      for (const name of inScope) for (const s of slots) {
        const values = usable.map((_, k) => (got.has(`${name}(${s.at + k})`) ? got.get(`${name}(${s.at + k})`) : BAD));
        if (!values.includes(BAD)) calls.push({ text: `${name}(${s.ps.map((i) => params[i]).join(', ')})`, values, uses: s.ps.map((i) => params[i]) });
      }
    }
    const fits = compose(usable, params, { literals, calls, maxSize: ctx.searchSize ?? 5 });
    const base = lacking(text, target, target.file);
    for (const fit of fits) {
      const edit = bodyEdit(target, text, `return ${fit.text};`, { proposer: 'search', target: target.name, score: -fit.size, why: `search: ${target.name} = ${fit.text.slice(0, 80)}, equal on ${usable.length} example(s) read from the tests` });
      if (edit && accept(text, edit, target.file, base)) edits.push(edit);
    }
  }
  return interleave(lists);
}
