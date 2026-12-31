// propose/compose.mjs: bodies built statement by statement along the data-flow paths of the repo's own code.
//   learn   (compose-paths.mjs) which statement shape takes in what another produces; recurring paths are steps too
//   build   a beam search from the target's parameters to a return: each step's holes are bound to values in scope,
//           scored by the support of the link used and by how much the step's words are about the target (its name,
//           parameters, the comment above it, the property names and strings its tests use). A value built and never
//           used drops the body. Property names the tests do not know are also tried as ones they do.
//   extend  when a kept edit already gives the target a body, that body with one statement added or replaced
// composeRandom is the control: the same search and the same number of candidates, the links dealt at random.
// In the loop it offers a quarter of the run budget (20 of 80): weave offers 60, and 40 more from here would take
// the runs weave's last 20 are tried with.
// Every candidate parses and uses no undefined name. No clock, no Math.random: the seed only orders ties.
// Does NOT: run anything, use a language model, bring imports along, or read the blanked function's statements
// (the one exception is `extend`, which starts from a body this proposer or another had kept).
import { ts, hash } from '../threads.mjs';
import { testTexts, examples, usedNames, shapeOf, bodyEdit, bodySpan, accept, lacking, normal, readRel, interleave } from './common.mjs';
import { learn, count, stepsOf, shuffleEdges, shuffleChains, readFns, wordsOf, edgeKey, backKey, PARAM } from './compose-paths.mjs';

export const CAP = 60, POOL = 220, BEAM = 100, MAX_STATEMENTS = 5, PER_RETURN = 8, MAX_TARGETS = 2, MAX_CHECKS = 240;

/** a seeded generator, the same kind as the loop's */
function dealt(label) {
  let a = parseInt(hash(label).slice(0, 8), 16);
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** what is known of the target without its body */
export function know(ctx, target) {
  const text = readRel(ctx, target.file), span = bodySpan(target, text); if (!span) return null;
  const tests = testTexts(ctx), used = usedNames(tests, target.name), exs = examples(tests, target.name);
  const source = ts.createSourceFile(target.file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  let node = null;
  const visit = (n) => { if (node) return; if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) && n.body && n.getStart(source) >= target.start && n.getEnd() <= target.end) node = n; else ts.forEachChild(n, visit); };
  visit(source);
  if (!node) return null;
  const params = [], patterns = new Set();
  const take = (x) => { if (ts.isIdentifier(x)) params.push(x.text); else x.elements?.forEach((e) => { if (e.name) { take(e.name); if (ts.isIdentifier(e.name)) patterns.add(e.name.text); } }); };
  node.parameters.forEach((p) => take(p.name));
  const shapes = params.map((p, i) => { if (patterns.has(p) || patterns.size) return null; const m = new Map(used.argShapes?.[i] ?? []); for (const e of exs) if (i < e.args.length) { const s = shapeOf(e.args[i]); m.set(s, (m.get(s) ?? 0) + 1); } return m.size ? [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] : null; });
  const comment = (ts.getLeadingCommentRanges(text, source.statements.find((s) => s.getStart(source) <= target.start && s.getEnd() >= target.end)?.pos ?? target.start) ?? []).map((r) => text.slice(r.pos, r.end)).join(' ').slice(-1200);
  const want = new Map(); const add = (s, w) => { for (const x of wordsOf(s)) want.set(x, Math.max(want.get(x) ?? 0, w)); };
  add(comment, 0.7); for (const p of params) add(p, 0.6); for (const s of used.strings) add(s, 1.5); for (const p of used.props) add(p, 1.5); add(target.name, 2);
  const scope = readFns(text, target.file).scope;
  const gives = new Set(exs.map((e) => shapeOf(e.value)));
  return { text, span, params, shapes, scope, want, gives, said: new Set([...used.props, 'length']), props: [...used.props].filter((p) => /^[A-Za-z_$][\w$]*$/.test(p) && !['equal', 'ok', 'deepEqual', 'strictEqual', 'deepStrictEqual', 'length', 'map', 'filter', 'join', 'throws', 'rejects', 'match'].includes(p)).sort(),
    async: !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword), current: text.slice(span.start, span.end) };
}

/** how much each step is about the target: rare words shared count for more; the target's own file counts a little */
function relevance(steps, K, file) {
  const df = new Map(); for (const s of steps) for (const w of new Set(s.parts.flatMap((p) => p.words))) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w) => Math.log((steps.length + 1) / ((df.get(w) ?? 0) + 1)) / Math.log(steps.length + 2);
  for (const s of steps) {
    let v = 0; for (const w of new Set(s.parts.flatMap((p) => p.words))) v += (K.want.get(w) ?? 0) * idf(w);
    for (const w of new Set(wordsOf(s.parts[0].owner))) v += 0.5 * (K.want.get(w) ?? 0) * idf(w);
    s.chars = s.parts.reduce((n, p) => n + p.code.length, 0);
    // property names the tests never say count against a step, when the tests say any
    s.unknown = K.props.length ? new Set(s.parts.flatMap((p) => [...p.code.matchAll(/(?<=[\w$\])]\??\.)([A-Za-z_$][\w$]*)(?![\w$]*\()/g)].map((m) => m[1])).filter((x) => !K.said.has(x))).size : 0;
    s.rel = v / Math.sqrt(s.parts.length) / Math.sqrt(1 + new Set(s.parts.flatMap((p) => p.words)).size / 8) * 1.5 + (s.parts[0].file === file ? 0.25 : 0) + 0.15 * Math.log1p(s.count);
  }
}

/** can this step be written in the target's file at all */
const fits = (step, K, name) => step.parts.every((p) => p.outer.every((n) => K.scope.has(n) && n !== name) && (!p.await || K.async) && p.defs.every((d) => !K.scope.has(d)));

/** the names a step needs from outside itself, with how and where each is first taken in */
function needs(step) {
  const made = new Set(), need = new Map();
  for (const p of step.parts) {
    for (const r of p.refs) if (!r.def && !made.has(r.name)) { const n = need.get(r.name) ?? need.set(r.name, { roles: [], shapes: [], mutated: false }).get(r.name); n.roles.push([p.cls, r.role]); if (r.shape) n.shapes.push(r.shape); if (p.mutates.includes(r.name)) n.mutated = true; }
    for (const d of p.defs) made.add(d);
  }
  return [...need];
}

const support = (counts, from, to, role) => { const c = counts.full.get(edgeKey(from, to, role)) ?? 0; return c ? Math.log1p(c) : -1.5 + 0.2 * Math.log1p(counts.back.get(backKey(from, role)) ?? 0); };

/** the best few ways to give each needed name a value in scope */
function bindings(need, env, K, counts, keep = 3) {
  let ways = [{ map: [], v: 0, used: new Set() }];
  for (const [name, n] of need) {
    const next = [];
    for (const way of ways) for (let i = 0; i < env.length; i++) {
      const val = env[i]; if (n.shapes.includes('fn') && val.shape !== 'fn') continue; // only what was passed as a function is called
      if (way.used.has(i) || (n.mutated && val.frozen && n.shapes.every((s) => s !== 'seq' && s !== 'obj'))) continue;
      let v = 0; for (const [cls, role] of n.roles) v += support(counts, val.cls, cls, role);
      v /= n.roles.length;
      const link = v;
      if (val.name === name) v += 0.6; else if (wordsOf(val.name).some((w) => wordsOf(name).includes(w))) v += 0.3;
      if (val.shape && n.shapes.length) v += n.shapes.includes(val.shape) || (val.shape === 'str' && n.shapes.includes('seq')) ? 0.4 : -1.2;
      if (!val.used) v += 1;
      next.push({ map: [...way.map, [name, i, link]], v: way.v + v, used: new Set([...way.used, i]) });
    }
    ways = next.sort((a, b) => b.v - a.v).slice(0, keep);
    if (!ways.length) return [];
  }
  return ways;
}

/** the step's code with its names replaced */
function render(part, map) {
  let code = part.code;
  for (const r of [...part.refs].sort((a, b) => b.start - a.start)) {
    const to = map.get(r.name); if (to === undefined || to === r.name) continue;
    code = code.slice(0, r.start) + (r.short ? `${r.name}: ${to}` : to) + code.slice(r.end);
  }
  return code.split('\n').map((l, i) => (i && part.pad && l.startsWith(part.pad) ? l.slice(part.pad.length) : l)).join('\n');
}

const shapeOfCls = (cls) => (/\.(map|filter|split|slice|flatMap|flat|concat)\(\)$|\[\.?\.?\]$/.test(cls) ? 'seq' : /(template|str|\.join\(\))$/.test(cls) ? 'str' : /\{\.?\.?\}$/.test(cls) ? 'obj' : null);

/** put one step on a state, bound one way */
function apply(state, step, way, K) {
  const env = state.env.map((v) => ({ ...v })), map = new Map(), lines = [...state.lines];
  let links = state.links, nlinks = state.nlinks;
  for (const [name, i, link] of way.map) { map.set(name, env[i].name); env[i].used = true; links += link; nlinks++; }
  const taken = new Set([...env.map((v) => v.name), ...K.scope]);
  let done = false;
  for (const part of step.parts) {
    for (const d of part.defs) {
      let fresh = d; for (let n = 2; taken.has(fresh); n++) fresh = `${d}${n}`;
      taken.add(fresh); map.set(d, fresh);
    }
    lines.push(render(part, map));
    for (const r of part.refs) if (!r.def) { const v = env.find((x) => x.name === map.get(r.name)); if (v) v.used = true; }
    for (const m of part.ret || part.defs.length ? [] : part.mutates) { const v = env.find((x) => x.name === map.get(m)); if (v) { v.cls = part.cls; if (!v.param) v.used = false; if (v.param) done = true; } }
    for (const d of part.defs) env.push({ name: map.get(d), cls: part.cls, used: false, shape: shapeOfCls(part.cls), frozen: part.isConst });
  }
  const last = step.parts.at(-1);
  return { env, lines, links, nlinks, rel: state.rel + step.rel, unknown: (state.unknown ?? 0) + step.unknown, chars: (state.chars ?? 0) + step.chars, steps: state.steps + 1, ret: last.ret, mutatedParam: state.mutatedParam || done, keys: [...state.keys, step.key], last: lines.at(-1) };
}

function scoreOf(s, K) {
  const unusedParams = s.env.filter((v) => v.param && !v.used).length, dead = s.env.filter((v) => !v.param && !v.used).length;
  return s.rel / Math.max(1, s.steps) + 0.25 * s.rel / Math.sqrt(s.lines.length || 1) + (s.nlinks ? s.links / s.nlinks : 0) - 0.12 * s.lines.length - (s.chars ?? 0) / 500 - 0.4 * (s.unknown ?? 0) - 1.5 * unusedParams - 0.4 * dead;
}

/** the body with every name it declares put as v0, v1 ...: two spellings of one body are one candidate */
export function alpha(code) {
  const source = ts.createSourceFile('a.mjs', `async function __a__() {\n${code}\n}`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), names = new Map(), spans = [];
  const decl = (n) => { if (ts.isIdentifier(n) && (ts.isVariableDeclaration(n.parent) || ts.isParameter(n.parent) || ts.isBindingElement(n.parent)) && n.parent.name === n && !names.has(n.text)) names.set(n.text, `v${names.size}`); ts.forEachChild(n, decl); };
  decl(source.statements[0].body);
  const use = (n) => { if (ts.isIdentifier(n) && names.has(n.text) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) spans.push([n.getStart(source), n.getEnd(), names.get(n.text)]); ts.forEachChild(n, use); };
  use(source.statements[0].body);
  let text = source.text; for (const [a, b, to] of spans.sort((x, y) => y[0] - x[0])) text = text.slice(0, a) + to + text.slice(b);
  return normal(text);
}
/** a statement's work, whatever it is applied to */
const work = (line) => normal(line).replace(/^(const|let|var) [\w$]+=/, '').replace(/^[A-Za-z_$][\w$]*(?=[.[])/, '_');

/** the shape of what a return statement gives back, where its spelling shows it */
const returned = (line) => (/^return [^;]*\.length;?$/.test(line) ? 'num' : /^return [^;]*\.(map|filter|sort|slice|concat|flatMap|flat|split)\([^;]*\);?$/.test(line) || /^return \[/.test(line) ? 'seq' : /^return [^;]*\.join\([^;]*\);?$|^return [`'"]/.test(line) ? 'str' : /^return \{/.test(line) ? 'obj' : /^return (true|false|!)/.test(line) ? 'bool' : null);

/** complete bodies, best first */
export function build(steps, counts, K, name, seed) {
  const usable = steps.filter((s) => fits(s, K, name) && s.parts.slice(0, -1).every((p) => !p.ret) && s.parts.reduce((n, p) => n + p.free.length, 0) <= 8).map((s) => ({ ...s, need: needs(s), tie: hash(`${seed}|${s.key}`) }));
  const best = (list, n) => list.sort((a, b) => b.rel - a.rel || (a.tie < b.tie ? -1 : 1)).slice(0, n);
  const rets = best(usable.filter((s) => s.parts.at(-1).ret && !s.chain), 70);
  const retChains = best(usable.filter((s) => s.parts.at(-1).ret && s.chain), 40);
  const makes = best(usable.filter((s) => !s.parts.at(-1).ret && !s.chain), POOL - 60);
  const chains = best(usable.filter((s) => !s.parts.at(-1).ret && s.chain), 40);
  const terminals = [...rets, ...retChains], mid = [...makes, ...chains];
  const start = { env: K.params.map((p, i) => ({ name: p, cls: PARAM, used: false, shape: K.shapes[i], param: true })), lines: [], links: 0, nlinks: 0, rel: 0, steps: 0, keys: [], mutatedParam: false };
  const complete = [], seen = new Set();
  const finish = (s) => {
    if (s.env.some((v) => !v.param && !v.used)) return;
    if (new Set(s.lines.map(work)).size < s.lines.length) return; // the same work twice over
    if (K.params.length && s.env.every((v) => !v.param || !v.used)) return;
    const key = normal(s.lines.join('\n')); if (seen.has(key)) return; seen.add(key);
    const given = returned(s.last), misses = given && K.gives.size && !K.gives.has(given) ? 2 : 0;
    complete.push({ lines: s.lines, score: scoreOf(s, K) - misses, key, ret: normal(s.last).replace(/\b\d+\b/g, 'N'), tie: hash(`${seed}|${key}`), steps: s.steps });
  };
  let beam = [start];
  for (let depth = 0; depth < MAX_STATEMENTS && beam.length; depth++) {
    const next = new Map();
    for (const s of beam) {
      for (const step of terminals) {
        if (s.lines.length + step.parts.length > MAX_STATEMENTS) continue;
        for (const way of bindings(step.need, s.env, K, counts, 2)) finish(apply(s, step, way, K));
      }
      for (const step of mid) {
        if (s.lines.length + step.parts.length >= MAX_STATEMENTS || s.keys.includes(step.key)) continue;
        for (const way of bindings(step.need, s.env, K, counts, 2)) {
          const t = apply(s, step, way, K);
          if (t.env.filter((v) => !v.param && !v.used).length > 2) continue;
          if (t.mutatedParam) finish(t); // a body that only changes what it was given needs no return
          if (new Set(t.lines.map(work)).size < t.lines.length) continue;
          const key = normal(t.lines.join('\n')); t.score = scoreOf(t, K);
          if (!next.has(key)) next.set(key, t);
        }
      }
    }
    // keep the beam varied: at most a few states ending in the same step
    const by = new Map(), kept = [];
    for (const t of [...next.values()].sort((a, b) => b.score - a.score || (a.last < b.last ? -1 : 1))) {
      const k = t.keys.at(-1), n = by.get(k) ?? 0; if (n >= 12) continue; by.set(k, n + 1); kept.push(t); if (kept.length >= BEAM) break;
    }
    beam = kept;
  }
  return complete.sort((a, b) => b.score - a.score || (a.tie < b.tie ? -1 : 1));
}

/** best first, but no return statement takes more than a few places, and lengths take turns */
function varied(list, n) {
  const by = new Map(), lists = new Map(), seenStem = new Map(), shapes = new Set();
  let taken = 0;
  for (const c of list) {
    if (taken >= n * 3) break;
    const ret = `${c.lines.length}|${c.ret}`, k = by.get(ret) ?? 0, stem = `${c.lines.length}|${c.lines[0]}`, m = seenStem.get(stem) ?? 0;
    if (k >= PER_RETURN || m >= 16) continue;
    const shape = alpha(c.lines.join('\n')); if (shapes.has(shape)) continue; shapes.add(shape); taken++;
    by.set(ret, k + 1); seenStem.set(stem, m + 1);
    const size = Math.min(c.lines.length, 4); (lists.get(size) ?? lists.set(size, []).get(size)).push(c);
  }
  return interleave([...lists.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l)).slice(0, n);
}

/** the same body with a property the tests never say put as one they do */
function reworded(lines, K) {
  const code = lines.join('\n'), out = [];
  const have = [...new Set([...code.matchAll(/(?<=[\w$\])]\??\.)([A-Za-z_$][\w$]*)(?![\w$]*\()/g)].map((m) => m[1]))].filter((p) => p !== 'length' && !K.props.includes(p));
  for (const from of have.slice(0, 2)) for (const to of K.props.filter((p) => !new RegExp(`\\.${p}\\b`).test(code)).sort((a, b) => (K.want.get(wordsOf(b)[0]) ?? 0) - (K.want.get(wordsOf(a)[0]) ?? 0) || (a < b ? -1 : 1)).slice(0, 2))
    out.push(code.replace(new RegExp(`(?<=\\.)${from.replace('$', '\\$')}(?![\\w$])`, 'g'), to).split('\n'));
  return out;
}

/** a kept body, with one step added before its end or put in place of one of its statements */
function extensions(steps, counts, K, name, seed) {
  const fnText = `function __t__(${K.params.join(', ')}) ${K.current}`, got = readFns(fnText, '__kept__.mjs').fns.find((f) => f.owner === '__t__');
  if (!got || got.pieces.some((p) => !p)) return [];
  const source = ts.createSourceFile('k.mjs', fnText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const stmts = source.statements[0].body.statements.map((s) => s.getText(source));
  if (!stmts.length || stmts.length >= MAX_STATEMENTS || /not implemented/.test(K.current)) return [];
  const usable = steps.filter((s) => !s.chain && fits(s, K, name)).map((s) => ({ ...s, need: needs(s) })).sort((a, b) => b.rel - a.rel || (a.key < b.key ? -1 : 1)).slice(0, POOL);
  const out = [];
  for (let at = 0; at < stmts.length; at++) {
    const env = K.params.map((p, i) => ({ name: p, cls: PARAM, used: true, shape: K.shapes[i], param: true }));
    for (const p of got.pieces.slice(0, at)) for (const d of p.defs) env.push({ name: d, cls: p.cls, used: true, shape: shapeOfCls(p.cls) });
    for (const step of usable) {
      for (const way of bindings(step.need, env, K, counts, 1)) {
        const t = apply({ env, lines: [], links: 0, nlinks: 0, rel: 0, steps: 0, keys: [], mutatedParam: false }, step, way, K), line = t.lines[0], v = step.rel + (t.nlinks ? t.links / t.nlinks : 0);
        if (step.parts[0].ret) { if (at === stmts.length - 1) out.push({ lines: [...stmts.slice(0, at), line], score: v - 0.3 }); continue; }
        out.push({ lines: [...stmts.slice(0, at), line, ...stmts.slice(at)], score: v - (step.parts[0].defs.length ? 1 : 0) });
        if (!step.parts[0].defs.length || step.parts[0].defs.some((d) => got.pieces[at].defs.includes(d))) out.push({ lines: [...stmts.slice(0, at), line, ...stmts.slice(at + 1)], score: v - 0.2 });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score || (a.lines.join() < b.lines.join() ? -1 : 1));
}

/** candidates for one target -> { edits, info }. control: links and paths dealt at random */
export function composeTarget(ctx, target, { cap = ctx.cap ?? (ctx.budget?.runs ? Math.ceil(ctx.budget.runs / 4) : CAP), control = false } = {}) {
  const K = know(ctx, target); if (!K) return { edits: [], info: { why: 'no body found' } };
  const C = learn(ctx, target);
  let counts = count(C.edges), steps = stepsOf(C, counts);
  if (control) {
    const rng = dealt(`${ctx.seed}|${target.file}|${target.name}|shuffle`);
    counts = count(shuffleEdges(C.edges, rng)); steps = shuffleChains(steps, rng);
  }
  relevance(steps, K, target.file);
  const extended = extensions(steps, counts, K, target.name, ctx.seed);
  const built = build(steps, counts, K, target.name, ctx.seed);
  const picked = varied(built, cap * 2);
  const ordered = [];
  picked.forEach((c, i) => { ordered.push(c); if (i % 4 === 3) ordered.push(...reworded(picked[i - 3].lines, K).map((lines) => ({ ...picked[i - 3], lines }))); });
  const first = extended.length ? interleave([extended.slice(0, cap), ordered]) : ordered;
  const edits = [], seen = new Set([normal(K.current)]), base = lacking(K.text, target, target.file);
  let checks = 0;
  for (const c of first) {
    if (edits.length >= cap || checks >= MAX_CHECKS) break;
    const who = control ? 'composeRandom' : 'compose';
    const edit = bodyEdit(target, K.text, c.lines.join('\n'), { proposer: who, target: target.name, why: `${who}: ${c.lines.length} statements for ${target.name}, path score ${c.score.toFixed(2)}` });
    if (!edit) continue;
    const key = normal(edit.text); if (seen.has(key)) continue; seen.add(key);
    checks++; if (accept(K.text, edit, target.file, base)) edits.push(edit);
  }
  return { edits, info: { fns: C.fns.length, links: C.edges.length, steps: steps.length, paths: steps.filter((s) => s.chain).length, built: built.length, extended: extended.length } };
}

/** the first few targets that are functions with a body; one that a kept edit wrote comes first */
function targetsOf(ctx) {
  const ok = (ctx.targets ?? []).filter((t) => { try { return !!t.name && !!bodySpan(t, readRel(ctx, t.file)); } catch { return false; } });
  const wrote = (t) => { const text = readRel(ctx, t.file), span = bodySpan(t, text); const body = text.slice(span.start, span.end); return (ctx.kept ?? []).some((k) => (k.edit.edits ?? [k.edit]).some((e) => e.file === t.file && e.text === body)); };
  const mine = ok.filter(wrote);
  return mine.length ? mine.slice(0, 1) : ok.slice(0, MAX_TARGETS);
}

export async function compose(ctx) {
  const lists = [];
  for (const t of targetsOf(ctx)) { try { lists.push(composeTarget(ctx, t).edits); } catch (e) { if (ctx.strict) throw e; } }
  return interleave(lists).slice(0, ctx.cap ?? CAP);
}
/** the control: as many candidates as compose would offer here, from shuffled links and paths */
export async function composeRandom(ctx) {
  const lists = [];
  for (const t of targetsOf(ctx)) {
    try { const n = composeTarget(ctx, t).edits.length; lists.push(composeTarget(ctx, t, { control: true, cap: n }).edits); } catch (e) { if (ctx.strict) throw e; }
  }
  return interleave(lists).slice(0, ctx.cap ?? CAP);
}
export default compose;
