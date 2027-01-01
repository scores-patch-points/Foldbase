// propose/weave.mjs: the neuron route (completion from part). A proposer: async (ctx) -> edits[].
// Every statement of the repo (and of donor repos in ctx.donors) is a THREAD (threads.mjs); the loom's one
// pass (vendor/loom.mjs, unchanged) forms MOTIFS. For a target function the PART that is known is: the
// sub-words of its name, its parameters, its file's imports and sibling declarations, and the property names
// its tests and callers use. A motif SHOWS on the part when the part carries one or more of its sheds; its
// weight is the telling (rarity) of the sheds carried. Every statement that is a member of such a motif gets
// that weight; statements are ranked by the sum. Offered as bodies: (a) single return statements, (b) whole
// short bodies of one donor function, in order. The donor's names are re-bound to the target's parameters by
// role and shape, and the word by which the donor's name differs from the target's is carried over
// (sumPrices -> sumAges: price -> age); each binding is a separate candidate. Every candidate parses and
// uses no undefined name. Order: score, then id. At most ctx.cap (60) per target.
// The target function's own span is never read: not as a thread, not as a donor.
// Does NOT: run anything, bring imports along, compose statements from two donors, or know it is right.
import { pass, telling, dealer } from '../vendor/loom.mjs';
import { repoThreads, subwords, ts, hash, isRef } from '../threads.mjs';
import { testTexts, examples, usedNames, shapeOf, bodyEdit, bodySpan, accept, lacking, normal, readRel, interleave } from './common.mjs';

export const CAP = 60, PER_DONOR = 4, MAX_BODY = 8, SHED_TERM = 0.05, MAX_CHECKS = 400;
const formed = new Map(); // corpus key -> { sheds, motifs, info, byName }

/** threads of the repo and donors, without the target's span; and the loom's pass over them (kept per corpus and seed) */
export function corpus(ctx, target) {
  const repos = [repoThreads(ctx.root, { label: '', read: ctx.read || ctx.tools?.read ? (rel) => readRel(ctx, rel) : null })];
  for (const d of ctx.donors ?? []) { const root = typeof d === 'string' ? d : d.root; repos.push(repoThreads(root, { label: (typeof d === 'string' ? null : d.label) ?? 'd' + hash(root).slice(0, 6) })); }
  const threads = [], fns = [], keys = [];
  for (const r of repos) {
    const t0 = threads.length, f0 = fns.length;
    for (const f of r.fns) fns.push({ ...f, body: f.body.map((i) => i + t0) });
    for (const t of r.threads) threads.push({ ...t, fn: t.fn < 0 ? -1 : t.fn + f0 });
    for (const [rel, f] of r.files) keys.push(`${r.label}/${rel}:${f.key}`);
  }
  const inTarget = (t) => t.label === '' && t.file === target.file && t.start < target.end && t.end > target.start;
  const live = []; threads.forEach((t, i) => { if (!inTarget(t)) live.push(i); });
  const key = hash(`${ctx.seed}|${target.file}|${target.start}|${target.end}|${keys.join(',')}`);
  let got = formed.get(key);
  if (!got) {
    const t0 = performance.now(), r = pass(live.map((i) => threads[i]), { seed: String(ctx.seed ?? 'weave'), label: 'coding-agent' });
    const byName = new Map(); r.sheds.forEach((s, i) => { for (const n of s.names) byName.set(n, i); });
    got = { ...r, byName, passMs: Math.round(performance.now() - t0) };
    formed.set(key, got); if (formed.size > 8) formed.delete(formed.keys().next().value);
  }
  return { repos, threads, fns, live, ...got };
}

/** the features the known part of a target carries, whatever its body turns out to be */
export function partOf(ctx, target, C, text, params) {
  const part = new Set(['depth:0', `np:${params.length}`]);
  for (const w of subwords(target.name ?? '')) part.add(`fw:${w}`);
  for (const p of params) for (const w of subwords(p ?? '')) part.add(`pw:${w}`);
  const scope = C.repos[0].files.get(target.file)?.scope;
  if (scope) {
    for (const s of scope.specs) part.add(`fimp:${s}`);
    for (const n of scope.module) if (n !== target.name) { part.add(`r:module:${n}`); part.add(`callee:${n}`); }
    for (const n of scope.imports.keys()) { part.add(`r:import:${n}`); part.add(`callee:${n}`); }
  }
  const others = [...testTexts(ctx)]; for (const [rel, f] of C.repos[0].files) if (rel !== target.file && target.name && f.text.includes(target.name)) others.push({ file: rel, text: f.text });
  const used = target.name ? usedNames(others, target.name) : { props: new Set(), argShapes: [] };
  for (const p of used.props) { part.add(`prop:${p}`); part.add(`wprop:${p}`); }
  return { part, used };
}

/** score every live thread: the summed weight of the motifs that show on the part and that it is a member of */
export function weigh(C, part) {
  const N = C.live.length, on = new Set(); for (const f of part) { const i = C.byName.get(f); if (i !== undefined) on.add(i); }
  const score = new Float64Array(C.threads.length), shown = [];
  for (const m of C.motifs) {
    let w = 0; for (const s of m.sheds) if (on.has(s)) w += telling(C.sheds[s].threads.length, N);
    if (w <= 0) continue; shown.push({ id: m.id, weight: w, members: m.members.length });
    for (const u of m.members) score[C.live[u]] += w;
  }
  for (const s of on) { const w = SHED_TERM * telling(C.sheds[s].threads.length, N); for (const u of C.sheds[s].threads) score[C.live[u]] += w; } // a small term so ties and motif-less parts still have an order
  return { score, shown, shedsOn: on.size };
}

/** donor pieces: single returns, and whole short bodies of named functions. Unordered. */
export function pieces(C, score) {
  const out = [], alive = new Set(C.live);
  for (const i of C.live) { const t = C.threads[i]; if (t.kind === 'ReturnStatement' && t.fn >= 0 && (t.synthetic || t.end - t.start > 8)) out.push({ kind: 'return', threads: [i], score: score ? score[i] : 0, id: t.id }); }
  C.fns.forEach((f) => {
    if (!f.block || !f.name || f.body.length < 1 || f.body.length > MAX_BODY || !f.body.every((i) => alive.has(i))) return;
    if (f.body.length === 1 && C.threads[f.body[0]].kind === 'ReturnStatement') return; // already a single return
    out.push({ kind: 'body', threads: f.body, score: score ? f.body.reduce((s, i) => s + score[i], 0) / f.body.length : 0, id: C.threads[f.body[0]].id });
  });
  return out;
}

const SEQ = new Set(['map', 'filter', 'reduce', 'forEach', 'push', 'pop', 'join', 'some', 'every', 'find', 'findIndex', 'flat', 'flatMap', 'sort', 'reverse', 'concat', 'length', 'slice', 'includes', 'indexOf', 'at', 'entries', 'keys', 'values', 'shift', 'unshift', 'splice']);
const STR = new Set(['trim', 'split', 'toUpperCase', 'toLowerCase', 'startsWith', 'endsWith', 'replace', 'replaceAll', 'padStart', 'padEnd', 'charAt', 'charCodeAt', 'match', 'repeat', 'substring', 'localeCompare']);
const KNOWN = new Set(['require', 'module', 'exports', '__dirname', '__filename', 'arguments', 'undefined', 'NaN', 'Infinity']);
const isGlobal = (n) => KNOWN.has(n) || n in globalThis;
const singular = (w) => (/ies$/.test(w) ? w.slice(0, -3) + 'y' : /(ch|sh|x|ss|z)es$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const plural = (w) => (/[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : /(ch|sh|x|s|z)$/.test(w) ? w + 'es' : w + 's');
/** the words by which the donor's name differs from the target's, in every number: [[from, to]] */
export function wordMap(donorName, targetName) {
  let d = subwords(donorName ?? ''), t = subwords(targetName ?? '');
  while (d.length && t.length && d[0] === t[0]) { d = d.slice(1); t = t.slice(1); }
  while (d.length && t.length && d.at(-1) === t.at(-1)) { d = d.slice(0, -1); t = t.slice(0, -1); }
  if (!d.length || d.length !== t.length || d.length > 2) return [];
  const out = new Map();
  d.forEach((w, i) => { for (const [a, b] of [[w, t[i]], [singular(w), singular(t[i])], [plural(singular(w)), plural(singular(t[i]))]]) if (!out.has(a)) out.set(a, b); });
  return [...out];
}
const likeCase = (model, w) => (model === model.toUpperCase() && model.length > 1 ? w.toUpperCase() : /^[A-Z]/.test(model) ? w[0].toUpperCase() + w.slice(1) : w);
/** replace sub-words of one identifier or string by the map; null when nothing changes */
function reword(text, map) {
  let changed = false;
  const out = text.replace(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g, (seg) => { const hit = map.find(([a]) => a === seg.toLowerCase()); if (!hit) return seg; changed = true; return likeCase(seg, hit[1]); });
  return changed ? out : null;
}

/**
 * bind(piece text, donor, target) -> [statements text], most plausible first, at most PER_DONOR.
 *   donor: { params, outer: names in scope of the donor's file, sameFile, name }   target: { params, shapes, scope: Set of names in scope, name }
 */
export function bind(code, donor, target) {
  const pre = 'function __donor__() {\n', source = ts.createSourceFile('p.mjs', `${pre}${code}\n}`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (source.parseDiagnostics.length) return [];
  const own = new Set(), refs = [], words = [], shapes = new Map(); let usesThis = false;
  const body = source.statements[0].body;
  const decl = (n) => { if (ts.isIdentifier(n)) { const p = n.parent; if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p)) && p.name === n) own.add(n.text); } ts.forEachChild(n, decl); };
  decl(body);
  const note = (name, shape) => { const m = shapes.get(name) ?? shapes.set(name, new Map()).get(name); m.set(shape, (m.get(shape) ?? 0) + 1); };
  const visit = (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword) usesThis = true;
    if (ts.isIdentifier(n)) {
      const p = n.parent, span = { start: n.getStart(source), end: n.getEnd(), text: n.text, short: ts.isShorthandPropertyAssignment(p) };
      if (ts.isPropertyAccessExpression(p) && p.name === n) words.push(span);
      else if (ts.isPropertyAssignment(p) && p.name === n) words.push(span);
      else if (isRef(n) || own.has(n.text)) {
        refs.push(span);
        if (ts.isCallExpression(p) && p.expression === n) note(n.text, 'fn');
        else if (ts.isPropertyAccessExpression(p) && p.expression === n) note(n.text, SEQ.has(p.name.text) ? 'seq' : STR.has(p.name.text) ? 'str' : 'obj');
        else if (ts.isElementAccessExpression(p) && p.expression === n) note(n.text, 'seq');
        else if ((ts.isForOfStatement(p) && p.expression === n) || ts.isSpreadElement(p)) note(n.text, 'seq');
        else if (ts.isBinaryExpression(p) && ['-', '*', '/', '%', '**'].includes(p.operatorToken.getText(source))) note(n.text, 'num');
      }
    } else if (ts.isStringLiteral(n)) words.push({ start: n.getStart(source) + 1, end: n.getEnd() - 1, text: n.text, string: true });
    ts.forEachChild(n, visit);
  };
  visit(body);
  if (usesThis) return [];
  const slots = [];
  for (const r of refs) {
    if (own.has(r.text) || slots.includes(r.text)) continue;
    if (donor.params.includes(r.text)) slots.push(r.text);
    else if (donor.outer.has(r.text)) { if (!donor.sameFile && !target.scope.has(r.text)) return []; }
    else if (!isGlobal(r.text)) slots.push(r.text); // a local of the donor declared outside the piece
  }
  const tp = target.params.filter(Boolean);
  if (slots.length > tp.length || tp.length > 6) return [];
  const shapeOfSlot = (s) => { const m = shapes.get(s); return m ? [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] : null; };
  const fit = (slot, pi) => {
    let v = 0; const name = target.params[pi], ds = shapeOfSlot(slot), tsh = target.shapes[pi];
    if (slot === name) v += 2;
    if (donor.params.indexOf(slot) === pi) v += 1;
    if (ds && tsh) v += ds === tsh || (ds === 'seq' && tsh === 'str' ) ? 1 : -1;
    return v;
  };
  const maps = [];
  const go = (i, usedP, map, v) => {
    if (maps.length > 200) return;
    if (i === slots.length) { maps.push({ map: new Map(map), v }); return; }
    target.params.forEach((p, pi) => { if (!p || usedP.has(pi)) return; usedP.add(pi); map.set(slots[i], p); go(i + 1, usedP, map, v + fit(slots[i], pi)); map.delete(slots[i]); usedP.delete(pi); });
  };
  go(0, new Set(), new Map(), 0);
  maps.sort((a, b) => b.v - a.v || (JSON.stringify([...a.map]) < JSON.stringify([...b.map]) ? -1 : 1));
  const wm = wordMap(donor.name, target.name), out = [], seen = new Set();
  const render = (map, withWords) => {
    const edits = [];
    for (const r of refs) {
      const to = map.get(r.text);
      if (to && !own.has(r.text)) { if (to !== r.text) edits.push({ ...r, to: r.short ? `${r.text}: ${to}` : to }); }
      else if (withWords && own.has(r.text) && !r.short) { const w = reword(r.text, wm); if (w && !target.params.includes(w)) edits.push({ ...r, to: w }); }
    }
    if (withWords) for (const w of words) { const to = reword(w.text, wm); if (to) edits.push({ ...w, to }); }
    if (withWords && !edits.some((e) => e.to !== map.get(e.text))) return null; // the word made no difference
    let text = source.text; for (const e of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.to + text.slice(e.end);
    return text.slice(pre.length, text.length - 2);
  };
  for (const { map } of maps.slice(0, 3)) for (const withWords of wm.length ? [true, false] : [false]) {
    const text = render(map, withWords); if (text == null) continue;
    const key = normal(text); if (seen.has(key)) continue; seen.add(key);
    out.push(text); if (out.length >= PER_DONOR) return out;
  }
  return out;
}

/** what is known of a target: text, params, shapes of its arguments in the tests, names in scope */
export function know(ctx, target, C) {
  const text = readRel(ctx, target.file), span = bodySpan(target, text); if (!span) return null;
  const params = (target.params?.length ? target.params.map((p) => (typeof p === 'string' ? p : p?.name ?? null)) : span.params) ?? [];
  const { part, used } = partOf(ctx, target, C, text, params);
  const exs = target.name ? examples(testTexts(ctx), target.name) : [];
  const shapes = params.map((_, i) => { const m = new Map(used.argShapes?.[i] ?? []); for (const e of exs) if (i < e.args.length) { const s = shapeOf(e.args[i]); m.set(s, (m.get(s) ?? 0) + 1); } return m.size ? [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] : null; });
  const sc = C.repos[0].files.get(target.file)?.scope, scope = new Set([...(sc?.module ?? []), ...(sc?.imports.keys() ?? [])]);
  return { text, span, params, part, shapes, scope, current: normal(text.slice(span.start, span.end)) };
}

/** candidates for one target, from donor pieces in the order given */
export function offer(ctx, target, C, K, ordered, proposer, cap) {
  const edits = [], seen = new Set([K.current]), base = lacking(K.text, target, target.file);
  let checks = 0;
  for (const piece of ordered) {
    if (edits.length >= cap || checks >= MAX_CHECKS) break;
    const first = C.threads[piece.threads[0]], last = C.threads[piece.threads.at(-1)], repo = C.repos.find((r) => r.label === first.label), file = repo?.files.get(first.file); if (!file) continue;
    const pad = file.text.slice(file.text.lastIndexOf('\n', first.start) + 1, first.start).match(/^[ \t]*/)[0]; // the donor's own indent is taken off
    const raw = first.synthetic ? `return ${file.text.slice(first.start, first.end)};` : file.text.slice(first.start, last.end);
    const code = raw.split('\n').map((l, i) => (i && pad && l.startsWith(pad) ? l.slice(pad.length) : l)).join('\n');
    const fn = C.fns[first.fn];
    const donor = { params: fn.params.filter(Boolean), outer: new Set([...file.scope.module, ...file.scope.imports.keys()]), sameFile: first.label === '' && first.file === target.file, name: first.owner };
    for (const statements of bind(code, donor, { params: K.params, shapes: K.shapes, scope: K.scope, name: target.name })) {
      if (edits.length >= cap) break;
      const from = `${first.label ? first.label + ':' : ''}${first.file}:${first.start}`;
      const edit = bodyEdit(target, K.text, statements, { proposer, target: target.name, kind: piece.kind, score: +piece.score.toFixed(4), donor: from, thread: piece.id, why: `${proposer}: ${piece.kind} for ${target.name} from ${from}${first.owner ? ` (${first.owner})` : ''}, weight ${piece.score.toFixed(2)}` });
      if (!edit) continue;
      const key = normal(edit.text); if (seen.has(key)) continue; seen.add(key);
      checks++; if (accept(K.text, edit, target.file, base)) edits.push(edit);
    }
  }
  return edits;
}

/** weave for one target -> { edits, info } */
export function weaveTarget(ctx, target, cap = ctx.cap ?? CAP) {
  const C = corpus(ctx, target), K = know(ctx, target, C); if (!K) return { edits: [], info: { why: 'no body found' } };
  const W = weigh(C, K.part);
  const ordered = pieces(C, W.score).filter((p) => p.score > 0).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const edits = offer(ctx, target, C, K, ordered, 'weave', cap);
  return { edits, info: { threads: C.live.length, sheds: C.sheds.length, motifs: C.motifs.length, motifsShown: W.shown.length, shedsOnPart: W.shedsOn, pieces: ordered.length, passMs: C.passMs } };
}

export const MAX_TARGETS = 3;
/** which targets a proposer works on: the first few (LOOK gives them best first) that are functions with a body */
export const targetsOf = (ctx, max = MAX_TARGETS) => (ctx.targets ?? []).filter((t) => { try { return !!t.name && !!bodySpan(t, readRel(ctx, t.file)); } catch { return false; } }).slice(0, max);
/** a weave proposer with its own donors, cap and number of targets */
export function makeWeave({ donors = null, cap = null, maxTargets = MAX_TARGETS } = {}) {
  return async function weave(ctx) {
    const c = { ...ctx, donors: donors ?? ctx.donors, cap: cap ?? ctx.cap }, lists = [];
    for (const target of targetsOf(c, ctx.maxTargets ?? maxTargets)) { try { lists.push(weaveTarget(c, target).edits); } catch (e) { if (ctx.strict) throw e; } }
    return interleave(lists);
  };
}
/** the proposer: async (ctx) -> edits[] (agent.mjs: { file, start, end, text, why }, best first) */
export default makeWeave();
export { dealer };
