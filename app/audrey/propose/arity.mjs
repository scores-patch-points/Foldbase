// Proposer `arity`: a function given more or fewer arguments than it takes.
//   1. callers give more than it has parameters for: a parameter is added. It is a name the body already uses
//      and nothing declares; or it takes the place of a value written into the body, which stays its default.
//   2. a call inside the code pointed at gives fewer than the function called takes: a name in scope is put in
//      the missing place, one with the parameter's own name first.
//   3. a call gives more than it takes: one argument is dropped. 4. two arguments of a call change places.
// Does NOT: invent what a new parameter should do, or change a function nobody calls with another count.
import { ts } from '../threads.mjs';
import { needTs } from '../deps.mjs';
import { resolveSpec } from '../look.mjs';
import { usage } from './mechanical.mjs';

const parse = (text, file) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const fnOf = (s) => (ts.isFunctionDeclaration(s) ? s : ts.isVariableDeclaration(s) && s.initializer && (ts.isArrowFunction(s.initializer) || ts.isFunctionExpression(s.initializer)) ? s.initializer : null);
/** top-level functions of a file: name -> node */
function functionsOf(source) {
  const out = new Map();
  for (const s of source.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) out.set(s.name.text, s);
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && fnOf(d)) out.set(d.name.text, fnOf(d));
  }
  return out;
}
const paramName = (p) => (ts.isIdentifier(p.name) ? p.name.text : null);

export async function arity(ctx) {
  const { tools, look } = ctx, codec = needTs(), more = [], fewer = [], trees = new Map();
  const open = (file) => { if (!trees.has(file)) { const text = tools.read(file); const source = text == null ? null : parse(text, file); trees.set(file, source ? { text, source, fns: functionsOf(source) } : null); } return trees.get(file); };
  const callers = [...look.testFiles, ...look.files.map((f) => f.file)];
  const signature = (file, name) => { // the parameters of a function known in `file` as `name`
    const here = open(file); if (!here) return null;
    if (here.fns.has(name)) return here.fns.get(name).parameters;
    const imp = codec.statements(here.text, file).imports.get(name), from = imp && imp.how === 'named' ? resolveSpec(tools, file, imp.spec) : null;
    return from ? open(from)?.fns.get(imp.from)?.parameters ?? null : null;
  };
  for (const target of ctx.targets.filter((t) => t.score > 1)) {
    const here = open(target.file), fn = here?.fns.get(target.name);
    if (!fn || fn.getEnd() > target.end || !fn.body) continue;
    const { text } = here, params = [...fn.parameters];

    // 1. a parameter to add
    const given = Math.max(-1, ...callers.map((f) => { const t = tools.read(f) ?? ''; const locals = new Set([target.name, ...look.imports.filter((i) => i.test === f && i.name === target.name).map((i) => (i.ns ? `${i.ns}.${i.local}` : i.local))]); return Math.max(...[...locals].map((l) => usage(t, l).args)); }));
    if (given === params.length + 1 && !params.some((p) => p.dotDotDotToken)) {
      const closing = params.length ? params.at(-1).getEnd() : text.indexOf('(', fn.name ? fn.name.getEnd() : fn.getStart()) + 1;
      const bare = params.length === 1 && text[fn.getStart()] !== '(' && ts.isArrowFunction(fn) && !/^async\s*\(/.test(text.slice(fn.getStart(), params[0].getStart())); // x => ...
      const plus = (decl) => (bare ? [{ file: target.file, start: params[0].getStart(), end: params[0].getEnd(), text: `(${params[0].getText()}, ${decl})` }] : [{ file: target.file, start: closing, end: closing, text: `${params.length ? ', ' : ''}${decl}` }]);
      const used = new Set(); const words = (n) => { if (ts.isIdentifier(n)) used.add(n.text); ts.forEachChild(n, words); }; words(fn);
      for (const name of codec.undefinedNames(text, target.file).sort()) if (used.has(name)) { const [e] = plus(name); more.push({ ...e, why: `arity: ${target.name} is called with ${given} arguments and uses ${name}, declared nowhere: make it a parameter` }); }
      const fresh = ['value', 'option', 'extra', 'more'].find((w) => !used.has(w)) ?? 'extraValue', spots = new Map();
      const visit = (n) => {
        if (ts.isNumericLiteral(n) || ts.isStringLiteral(n) || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword) {
          if (!(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) { const k = n.getText(); spots.set(k, [...(spots.get(k) ?? []), n]); }
        }
        ts.forEachChild(n, visit);
      };
      visit(fn.body);
      for (const [lit, nodes] of spots) for (const set of nodes.length > 1 ? [nodes, ...nodes.map((n) => [n])] : [nodes]) {
        const edits = [...set].reverse().map((n) => ({ file: target.file, start: n.getStart(), end: n.getEnd(), text: fresh }));
        more.push({ edits: [...edits, ...plus(`${fresh} = ${lit}`)], why: `arity: ${target.name} is called with ${given} arguments: ${lit}, written into it, becomes a parameter with that default` });
      }
    }

    // 2, 3, 4. calls inside it
    const calls = [];
    const find = (n) => { if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) calls.push(n); ts.forEachChild(n, find); };
    find(fn.body);
    const inScope = params.map(paramName).filter(Boolean);
    const locals = (n) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) inScope.push(n.name.text); ts.forEachChild(n, locals); };
    locals(fn.body);
    const usedIn = new Set(); const refs = (n) => { if (ts.isIdentifier(n)) usedIn.add(n.text); ts.forEachChild(n, refs); }; refs(fn.body);
    for (const call of calls) {
      const takes = signature(target.file, call.expression.text); if (!takes || takes.some((p) => p.dotDotDotToken) || call.arguments.some((a) => ts.isSpreadElement(a))) continue;
      const need = takes.filter((p) => !p.initializer && !p.questionToken).length, args = [...call.arguments], who = call.expression.text;
      const put = (list, why, score) => fewer.push({ score, edit: { file: target.file, start: call.getStart(), end: call.getEnd(), text: `${who}(${list.join(', ')})`, why: `arity: in ${target.name}, ${why}` } });
      const texts = args.map((a) => a.getText());
      if (args.length === need - 1 || (args.length < takes.length && args.length >= need)) {
        for (let at = args.length; at >= 0; at--) for (const name of new Set(inScope)) {
          if (texts.includes(name)) continue;
          const score = (paramName(takes[at]) === name ? 4 : 0) + (at === args.length ? 1 : 0) + (usedIn.has(name) ? 0 : 2) + (args.length < need ? 2 : -3);
          put([...texts.slice(0, at), name, ...texts.slice(at)], `${who} takes ${takes.length} and was given ${args.length}: ${name} added`, score);
        }
      }
      if (args.length > takes.length) for (let i = args.length - 1; i >= 0; i--) put(texts.filter((_, j) => j !== i), `${who} takes ${takes.length} and was given ${args.length}: ${texts[i]} dropped`, 1);
      for (let i = 0; i < args.length; i++) for (let j = i + 1; j < args.length; j++) {
        const swapped = [...texts]; [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
        const fits = (list) => list.filter((x, k) => takes[k] && x === paramName(takes[k])).length;
        if (texts[i] !== texts[j]) put(swapped, `${who}: arguments ${i + 1} and ${j + 1} change places`, fits(swapped) - fits(texts));
      }
    }
  }
  return [...more, ...fewer.sort((a, b) => b.score - a.score).map((x) => x.edit)];
}
