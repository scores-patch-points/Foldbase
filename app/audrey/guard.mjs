// Two checks the loop makes on an edit the tests liked, before it is kept.
//   ignores   a named function that has parameters and uses none of them, and still gives an answer, is an
//             expected value copied, not a function. Refused, unless the tests hold two or more different
//             inputs with that very answer and none with another.
//   lost      tests that passed before and do not now: a gain that breaks something else is not a gain.
// Does NOT: run anything, or know whether the code is right. A body that gives nothing back (a stub) is let
// through: it is scaffolding, and session.mjs says so in its report.
import { ts } from './threads.mjs';
import { examples, literal, canon } from './propose/common.mjs';

const parse = (text, file) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n);
const nameOf = (n) => (n.name && ts.isIdentifier(n.name) ? n.name.text : ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text
  : ts.isPropertyAssignment(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text
  : ts.isBinaryExpression(n.parent) && ts.isPropertyAccessExpression(n.parent.left) ? n.parent.left.name.text : null);
const bound = (n, out) => { if (ts.isIdentifier(n)) out.push(n.text); else n.elements?.forEach((e) => e.name && bound(e.name, out)); return out; };

/** Every named function: { name, text, params, start, end, bodyStart, bodyEnd, uses, returns: [node], empty } */
export function namedFunctions(text, file) {
  const out = [];
  const visit = (n) => {
    if (isFn(n) && n.body && nameOf(n)) {
      const params = n.parameters.flatMap((p) => bound(p.name, [])), returns = [];
      let uses = false;
      const inBody = (m) => {
        if (ts.isIdentifier(m) && (params.includes(m.text) || m.text === 'arguments')
          && !(ts.isPropertyAccessExpression(m.parent) && m.parent.name === m) && !(ts.isPropertyAssignment(m.parent) && m.parent.name === m)) uses = true;
        ts.forEachChild(m, inBody);
      };
      inBody(n.body);
      if (ts.isBlock(n.body)) {
        const back = (m) => { if (isFn(m)) return; if (ts.isReturnStatement(m) && m.expression) returns.push(m.expression); ts.forEachChild(m, back); };
        ts.forEachChild(n.body, back);
      } else returns.push(n.body);
      const nothing = (e) => (ts.isIdentifier(e) && e.text === 'undefined') || ts.isVoidExpression(e);
      out.push({ name: nameOf(n), text: n.getText(), params, start: n.getStart(), end: n.getEnd(), bodyStart: n.body.getStart(), bodyEnd: n.body.getEnd(), uses, returns, empty: returns.every(nothing) });
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(text, file));
  return out;
}

/** A reason to refuse the change of `file` from `before` to `after`, or null. `tests` is [{ file, text }]. */
export function ignores(before, after, file, tests) {
  const was = before == null ? [] : namedFunctions(before, file);
  for (const f of namedFunctions(after, file)) {
    if (!f.params.length || f.uses || f.empty) continue;
    const old = was.find((w) => w.name === f.name);
    if (old && old.text === f.text) continue;
    const plain = f.returns.every((e) => literal(e) !== NONE);
    if (old && old.params.length && !old.uses && !old.empty && !plain) continue; // it ignored them already, and this edit is about something else
    const seen = examples(tests, f.name), answers = new Set(seen.map((e) => canon(e.value))), inputs = new Set(seen.map((e) => canon(e.args)));
    if (inputs.size >= 2 && answers.size === 1 && (!plain || f.returns.every((e) => answers.has(canon(literal(e)))))) continue;
    return `${f.name} would give the same answer whatever it is given; the tests do not show two inputs with only that answer`;
  }
  return null;
}
const NONE = literal(parse('f()', 'a.mjs').statements[0].expression); // what literal() gives for something that is not one

/** How often each test name passed, read from the TAP text. */
export function passed(text) {
  const out = new Map();
  for (const m of String(text).matchAll(/^\s*ok \d+ - (.*)$/gm)) if (!/\s# (SKIP|TODO)\b/i.test(m[1])) out.set(m[1], (out.get(m[1]) ?? 0) + 1);
  return out;
}
/** Names that passed in `before` and pass fewer times in `after` (both TAP text). */
export const lost = (before, after) => { const now = passed(after); return [...passed(before)].filter(([name, n]) => (now.get(name) ?? 0) < n).map(([name]) => name); };
