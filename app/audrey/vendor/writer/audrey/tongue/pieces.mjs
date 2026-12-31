// The starting pieces: 53, declared once, all hand-made. 41 were last night's (copies for each type merged into one),
// 12 are new; the list and the reasons are in PLAN.md. No piece may be added after generation 0 of record.
//
// A piece has a name, its type forms (`sigs`), what it does (`fn`) and how it is written in JavaScript (`show`).
// `fn` gives BAD where the JavaScript would give nothing sensible. It never changes what it is handed, uses no clock
// and no chance, and always ends. Types are checked again while running, because a field of a record may hold anything.
export const BAD = Symbol('bad');

/** steps: turns of one loop. text, list: longest value. weight: parts in a value carried by a loop. fuel: all work in one run. */
export const LIMITS = Object.freeze({ steps: 1000, text: 1000, list: 1000, weight: 10_000, fuel: 100_000, depth: 200 });

export const isNum = (v) => typeof v === 'number';
export const isStr = (v) => typeof v === 'string';
export const isList = Array.isArray;
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const plain = (v) => v === null || typeof v !== 'object';
const whole = (n) => Number.isInteger(n) && n >= 0;
const seq = (v) => isStr(v) || isList(v);
const nums = (xs) => isList(xs) && xs.every(isNum);
const strs = (xs) => isList(xs) && xs.every(isStr);
/** What sort of thing a value is, as far as `cat` and `rev` need to know. */
export const sortOf = (v) => (isStr(v) ? 'str' : isList(v) ? 'list' : isObj(v) ? 'obj' : null);

/** Is the value too heavy to carry round a loop? Counts parts, and stops counting at the limit. */
export function heavy(v) {
  let n = 0;
  const walk = (x) => { if (++n > LIMITS.weight) return true; if (x === null || typeof x !== 'object') return false; for (const y of isList(x) ? x : Object.values(x)) if (walk(y)) return true; return false; };
  return typeof v === 'object' && walk(v);
}

export const PIECES = [];
const p = (name, sigs, fn, show, lazy = false) => PIECES.push({ name, sigs: sigs.map(([params, ret]) => ({ params, ret })), fn, show, lazy });
const f = (fn, ret) => ({ fn, ret });
const two = (op) => (a, b) => (isNum(a) && isNum(b) ? op(a, b) : BAD);
const text = (op) => (s) => (isStr(s) ? op(s) : BAD);
const N2 = [[['num', 'num'], 'num']];
const ORDER = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// numbers
p('add', N2, two((a, b) => a + b), ([a, b]) => `(${a} + ${b})`);
p('sub', N2, two((a, b) => a - b), ([a, b]) => `(${a} - ${b})`);
p('mul', N2, two((a, b) => a * b), ([a, b]) => `(${a} * ${b})`);
p('mod', N2, two((a, b) => (b === 0 ? BAD : a % b)), ([a, b]) => `(${a} % ${b})`);
p('max2', N2, two((a, b) => Math.max(a, b)), ([a, b]) => `Math.max(${a}, ${b})`);
p('min2', N2, two((a, b) => Math.min(a, b)), ([a, b]) => `Math.min(${a}, ${b})`);
p('toNum', [[['str'], 'num']], text((s) => (s !== '' && s.trim() === s ? Number(s) : BAD)), ([a]) => `Number(${a})`);
p('toStr', [[['num'], 'str']], (n) => (isNum(n) ? String(n) : BAD), ([a]) => `String(${a})`);

// texts and lists alike
const S = '$a', L = ['$a'];
p('len', [[['str'], 'num'], [[L], 'num']], (s) => (seq(s) ? s.length : BAD), ([a]) => `${a}.length`);
p('head', [[['str'], 'str'], [[L], S]], (s) => (seq(s) && s.length ? s[0] : BAD), ([a]) => `${a}[0]`);
p('last', [[['str'], 'str'], [[L], S]], (s) => (seq(s) && s.length ? s.at(-1) : BAD), ([a]) => `${a}.at(-1)`);
p('at', [[['str', 'num'], 'str'], [[L, 'num'], S]], (s, i) => (seq(s) && whole(i) && i < s.length ? s[i] : BAD), ([a, b]) => `${a}[${b}]`);
p('drop', [[['str', 'num'], 'str'], [[L, 'num'], L]], (s, i) => (seq(s) && whole(i) ? s.slice(i) : BAD), ([a, b]) => `${a}.slice(${b})`);
p('take', [[['str', 'num'], 'str'], [[L, 'num'], L]], (s, i) => (seq(s) && whole(i) ? s.slice(0, i) : BAD), ([a, b]) => `${a}.slice(0, ${b})`);
p('rev', [[['str'], 'str'], [[L], L]], (s) => (isStr(s) ? [...s].reverse().join('') : isList(s) ? [...s].reverse() : BAD),
  ([a], q) => ({ str: `[...${a}].reverse().join('')`, list: `[...${a}].reverse()` })[q.sort(0)] ?? `((v) => typeof v === 'string' ? [...v].reverse().join('') : [...v].reverse())(${a})`);
p('cat', [[['str', 'str'], 'str'], [[L, L], L], [['obj', 'obj'], 'obj']],
  (a, b) => (sortOf(a) === null || sortOf(a) !== sortOf(b) ? BAD : isStr(a) ? a + b : isList(a) ? a.concat(b) : { ...a, ...b }),
  ([a, b], q) => ({ str: `(${a} + ${b})`, list: `${a}.concat(${b})`, obj: `({ ...${a}, ...${b} })` })[q.sort(0) ?? q.sort(1)]
    ?? `((v, w) => typeof v === 'string' ? v + w : Array.isArray(v) ? v.concat(w) : { ...v, ...w })(${a}, ${b})`);

// lists
p('sum', [[[['num']], 'num']], (xs) => (nums(xs) ? xs.reduce((a, b) => a + b, 0) : BAD), ([a]) => `${a}.reduce((a, b) => a + b, 0)`);
p('maxL', [[[['num']], 'num']], (xs) => (nums(xs) && xs.length ? Math.max(...xs) : BAD), ([a]) => `Math.max(...${a})`);
p('minL', [[[['num']], 'num']], (xs) => (nums(xs) && xs.length ? Math.min(...xs) : BAD), ([a]) => `Math.min(...${a})`);
p('tail', [[[L], L]], (xs) => (isList(xs) ? xs.slice(1) : BAD), ([a]) => `${a}.slice(1)`);
p('init', [[[L], L]], (xs) => (isList(xs) ? xs.slice(0, -1) : BAD), ([a]) => `${a}.slice(0, -1)`);
p('uniq', [[[['num']], ['num']], [[['str']], ['str']]], (xs) => (isList(xs) && xs.every(plain) ? [...new Set(xs)] : BAD), ([a]) => `[...new Set(${a})]`);
p('flat', [[[[L]], L]], (xs) => (isList(xs) && xs.every(isList) ? xs.flat() : BAD), ([a]) => `${a}.flat()`);
p('pair', [[[S, S], L]], (a, b) => { const v = [a, b]; return heavy(v) ? BAD : v; }, ([a, b]) => `[${a}, ${b}]`);
p('sort', [[[['num']], ['num']], [[['str']], ['str']]], (xs) => (nums(xs) || strs(xs) ? [...xs].sort(ORDER) : BAD),
  ([a], q) => `[...${a}].sort(${{ num: '(a, b) => a - b', str: '' }[q.element(0)] ?? '(a, b) => a < b ? -1 : a > b ? 1 : 0'})`);
const each = (xs, fn, keep) => {
  if (!isList(xs)) return BAD;
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    const v = fn(xs[i], i, xs);
    if (v === BAD || (keep && typeof v !== 'boolean')) return BAD;
    if (!keep) out.push(v); else if (v) out.push(xs[i]);
  }
  return out;
};
p('map', [[[L, f(['$a', 'num', L], '$b')], ['$b']]], (xs, fn) => each(xs, fn, false), ([a, g]) => `${a}.map(${g.js(['x', 'i', 'all'])})`);
p('filter', [[[L, f(['$a', 'num', L], 'bool')], L]], (xs, fn) => each(xs, fn, true), ([a, g]) => `${a}.filter(${g.js(['x', 'i', 'all'])})`);

// texts
p('chars', [[['str'], ['str']]], text((s) => [...s]), ([a]) => `[...${a}]`);
p('split', [[['str', 'str'], ['str']]], (s, c) => (isStr(s) && isStr(c) ? s.split(c) : BAD), ([a, b]) => `${a}.split(${b})`);
p('join', [[[['str'], 'str'], 'str']], (xs, c) => (strs(xs) && isStr(c) ? (xs.length * c.length > LIMITS.text ? BAD : xs.join(c)) : BAD), ([a, b]) => `${a}.join(${b})`);
p('indexOf', [[['str', 'str'], 'num']], (s, c) => (isStr(s) && isStr(c) ? s.indexOf(c) : BAD), ([a, b]) => `${a}.indexOf(${b})`);
p('upper', [[['str'], 'str']], text((s) => s.toUpperCase()), ([a]) => `${a}.toUpperCase()`);
p('lower', [[['str'], 'str']], text((s) => s.toLowerCase()), ([a]) => `${a}.toLowerCase()`);
p('repeat', [[['str', 'num'], 'str']], (s, n) => (isStr(s) && whole(n) && n <= LIMITS.steps && s.length * n <= LIMITS.text ? s.repeat(n) : BAD), ([a, b]) => `${a}.repeat(${b})`);
p('startsWith', [[['str', 'str'], 'bool']], (s, c) => (isStr(s) && isStr(c) ? s.startsWith(c) : BAD), ([a, b]) => `${a}.startsWith(${b})`);

// tests. `and` and `ite` are worked by the evaluator, which does not look at the side not taken.
p('eq', [[['num', 'num'], 'bool'], [['str', 'str'], 'bool']], (a, b) => (plain(a) && plain(b) ? a === b : BAD), ([a, b]) => `(${a} === ${b})`);
p('lt', [[['num', 'num'], 'bool']], two((a, b) => a < b), ([a, b]) => `(${a} < ${b})`);
p('not', [[['bool'], 'bool']], (a) => (typeof a === 'boolean' ? !a : BAD), ([a]) => `(!${a})`);
p('and', [[['bool', 'bool'], 'bool']], (a, b) => (a === false ? false : a === true && typeof b === 'boolean' ? b : BAD), ([a, b]) => `(${a} && ${b})`, true);
p('includes', [[['str', 'str'], 'bool'], [[L, S], 'bool']], (s, c) => (isStr(s) ? (isStr(c) ? s.includes(c) : BAD) : isList(s) && plain(c) ? s.includes(c) : BAD), ([a, b]) => `${a}.includes(${b})`);
p('ite', [[['bool', S, S], S]], (c, a, b) => (c === true ? a : c === false ? b : BAD), ([c, a, b]) => `(${c} ? ${a} : ${b})`, true);

// ---- the 12 new ones ----
p('quot', N2, two((a, b) => (b === 0 ? BAD : Math.floor(a / b))), ([a, b]) => `Math.floor(${a} / ${b})`);
p('over', N2, two((a, b) => (b === 0 ? BAD : a / b)), ([a, b]) => `(${a} / ${b})`);
p('trim', [[['str'], 'str']], text((s) => s.trim()), ([a]) => `${a}.trim()`);
p('code', [[['str'], 'num']], (s) => (isStr(s) && s.length === 1 ? s.charCodeAt(0) : BAD), ([a]) => `${a}.charCodeAt(0)`);
p('uncode', [[['num'], 'str']], (n) => (whole(n) && n < 65536 ? String.fromCharCode(n) : BAD), ([a]) => `String.fromCharCode(${a})`);
p('range', [[['num'], ['num']]], (n) => (whole(n) && n <= LIMITS.list ? Array.from({ length: n }, (_, i) => i) : BAD), ([a]) => `[...Array(${a}).keys()]`);
p('get', [[['obj', 'str'], 'any']], (o, k) => (isObj(o) && isStr(k) && Object.hasOwn(o, k) && o[k] !== undefined ? o[k] : BAD), ([a, b], q) => `${a}${q.field(1) ?? `[${b}]`}`);
// one field; `cat` puts two records together
p('make', [[['str', 'any'], 'obj']], (k, v) => { if (!isStr(k) || k === '__proto__') return BAD; const o = { [k]: v }; return heavy(o) ? BAD : o; }, ([a, b]) => `({ [${a}]: ${b} })`);
const by = (ret) => [[L, f(['$a'], ret)], L];
p('sortBy', [by('num'), by('str')], (xs, key) => {
  if (!isList(xs)) return BAD;
  const ks = []; for (const x of xs) { const k = key(x); if (k === BAD) return BAD; ks.push(k); }
  return nums(ks) || strs(ks) ? xs.map((_, i) => i).sort((i, j) => ORDER(ks[i], ks[j]) || i - j).map((i) => xs[i]) : BAD;
}, ([a, g], q) => {
  const [m, n] = q.names(['a', 'b']), x = g.body([m]), y = g.body([n]);
  return `[...${a}].sort((${m}, ${n}) => ${q.gives(1) === 'num' ? `${x} - ${y}` : `(${x} < ${y} ? -1 : ${x} > ${y} ? 1 : 0)`})`;
});
const walk = (xs, start, fn, keep) => {
  if (!isList(xs)) return BAD;
  let c = start; const out = [];
  for (let i = 0; i < xs.length; i++) { const was = c; c = fn(c, xs[i], i); if (c === BAD || (c !== was && heavy(c))) return BAD; if (keep) out.push(c); }
  return keep ? out : c;
};
const STEP = f(['$b', '$a', 'num'], '$b');
p('fold', [[[L, '$b', STEP], '$b']], (xs, start, fn) => walk(xs, start, fn, false), ([a, b, g]) => `${a}.reduce(${g.js(['sofar', 'x', 'i'])}, ${b})`);
p('scan', [[[L, '$b', STEP], ['$b']]], (xs, start, fn) => walk(xs, start, fn, true), ([a, b, g], q) => {
  const [c, x, i] = q.names(['sofar', 'x', 'i']);
  return `((${c}) => ${a}.map((${x}, ${i}) => (${c} = ${g.body([c, x, i])})))(${b})`;
});
// the first value, each value after a step, and last the one the test holds for
p('trail', [[['$a', f(['$a'], '$a'), f(['$a'], 'bool')], L]], (start, step, until) => {
  const out = [start]; let v = start;
  for (;;) {
    const done = until(v);
    if (typeof done !== 'boolean') return BAD;
    if (done) return out;
    if (out.length >= LIMITS.steps) return BAD;
    const was = v; v = step(v); if (v === BAD || (v !== was && heavy(v))) return BAD;
    out.push(v);
  }
}, ([a, step, until], q) => {
  const [v, out] = q.names(['v', 'out']);
  return `((${v}) => { const ${out} = [${v}]; while (${out}.length < ${LIMITS.steps} && !${until.body([v])}) ${out}.push(${v} = ${step.body([v])}); return ${out}; })(${a})`;
});

/** The shared workings of the pieces, as text, so that the library's hash covers them too. */
export const WORKINGS = [plain, whole, seq, nums, strs, sortOf, heavy, two, text, each, walk, ORDER].map(String);

/** The five constants. Marks taken from the task (signs) come on top; they are not declared, they are read. */
export const CONSTS = [['k', 'num', 0], ['k', 'num', 1], ['k', 'num', 2], ['k', 'str', ''], ['k', 'str', ' ']];
