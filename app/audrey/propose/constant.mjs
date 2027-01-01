// Proposer `constant`: a written-in number or text that the failing assertion gives away. The assertion says
// what was expected and what came; if one literal in the code pointed at, changed, would turn the one into
// the other, that change is offered.
//   numbers   the literal is what came; or is off by the same difference; or by the same ratio
//   text      what came, cut at each place the literal shows, becomes what was expected with one other
//             joiner in those places; or one place alone; or a joiner that is missing altogether
//   a constant with no value (`const X = undefined`, a stub's) takes the expected value
// Ordered by how many failing assertions ask for the very same change.
// "It fits" is not enough: one assertion can be met by changing almost any number. So a number changed on the
// word of one assertion alone is a weak guess: `constant` leaves it out and `constantGuess`, asked after the
// other proposers, offers it, saying so. A 0 or 1 written inside a function is its structure (where a count
// starts, a step), not a setting, and is never changed here.
// Does NOT: write the expected value itself where a function with parameters returns a value (`return 'none'`
// made `return 'gold'`), unless two different inputs in the tests have that very answer: that is copying it.
// (A value put in a table or a variable is not caught by this.)
// Does not read expected values that are lists or objects.
import { ts } from '../threads.mjs';
import { examples, testTexts, canon } from './common.mjs';

const num = (s) => (typeof s === 'string' && /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s.trim()) ? Number(s) : null);
const round = (x) => Number(x.toPrecision(12));
const writeNumber = (x) => (x < 0 ? `(${x})` : String(x));
const quote = (s, q = "'") => { const body = JSON.stringify(s).slice(1, -1); return q === '"' ? `"${body}"` : `'${body.replace(/\\"/g, '"').replace(/'/g, "\\'")}'`; };

/** is this literal what a function with parameters gives back? */
function givenBack(n) {
  let c = n;
  if (ts.isPrefixUnaryExpression(c.parent)) c = c.parent;
  while (ts.isParenthesizedExpression(c.parent) || (ts.isConditionalExpression(c.parent) && c.parent.condition !== c) || (ts.isBinaryExpression(c.parent) && /^(\|\||\?\?|&&)$/.test(c.parent.operatorToken.getText()) && c.parent.right === c)) c = c.parent;
  if (!(ts.isReturnStatement(c.parent) || (ts.isArrowFunction(c.parent) && c.parent.body === c))) return false;
  for (let p = c.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return p.parameters.length > 0;
  return false;
}
const inFunction = (n) => { for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true; return false; };
/** Values a number literal could have been, given what came and what was wanted. */
export function numbersFor(L, came, want) {
  const out = [];
  if (L === came) out.push(want);
  out.push(round(L + (want - came)));
  if (came !== 0 && want !== 0) out.push(round((L * want) / came), round((L * came) / want));
  return [...new Set(out)].filter((x) => Number.isFinite(x) && x !== L);
}
/** Values a text literal could have been. */
export function textsFor(S, came, want) {
  const out = [];
  if (S === '') { // a joiner that is missing
    let i = 0; while (i < came.length && came[i] === want[i]) i++;
    for (let n = 1; n <= 3; n++) { const sep = want.slice(i, i + n); if (sep.length === n && want.split(sep).join('') === came) out.push(sep); }
    return out;
  }
  const parts = came.split(S), k = parts.length - 1;
  if (!k) return out;
  const len = (want.length - parts.reduce((n, p) => n + p.length, 0)) / k;
  if (Number.isInteger(len) && len >= 0) { const sep = want.substr(parts[0].length, len); if (parts.join(sep) === want) out.push(sep); }
  if (k > 1) for (let i = came.indexOf(S); i >= 0; i = came.indexOf(S, i + 1)) {
    const head = came.slice(0, i), tail = came.slice(i + S.length);
    if (want.startsWith(head) && want.endsWith(tail) && want.length >= head.length + tail.length) out.push(want.slice(head.length, want.length - tail.length));
  }
  return [...new Set(out)].filter((x) => x !== S);
}

export async function constant(ctx) { return offers(ctx, false); }
export async function constantGuess(ctx) { return offers(ctx, true); }
function offers(ctx, weak) {
  const votes = new Map();
  const said = ctx.failing.filter((f) => typeof f.expected === 'string' && typeof f.actual === 'string' && !/^\s*\d+: /.test(f.expected));
  if (!said.length) return [];
  const targets = ctx.targets.filter((t) => t.score > 1);
  const trees = new Map();
  const tests = testTexts(ctx);
  const inputsWith = (name, value) => new Set(examples(tests, name).filter((e) => String(e.value) === value).map((e) => canon(e.args))).size;
  targets.forEach((target, rank) => {
    const text = ctx.tools.read(target.file); if (text == null) return;
    if (!trees.has(target.file)) trees.set(target.file, ts.createSourceFile(target.file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
    const give = (start, end, now, place, sure = false) => {
      const key = `${target.file}:${start}:${end}:${now}`;
      if (text.slice(start, end) === now) return;
      if (!votes.has(key)) votes.set(key, { n: 0, sure, rank, place, edit: { file: target.file, start, end, text: now, why: `constant in ${target.name}: ${text.slice(start, end).slice(0, 40)} -> ${now.slice(0, 40)}, as the assertion's expected and actual give away` } });
      votes.get(key).n++;
    };
    const copies = (n, v, f) => v === f.expected && givenBack(n) && inputsWith(target.name, f.expected) < 2;
    const visit = (n) => {
      if (n.getEnd() <= target.start || n.getStart() >= target.end) return;
      const at = [n.getStart(), n.getEnd()];
      for (const f of said) {
        const want = num(f.expected), came = num(f.actual);
        if (ts.isNumericLiteral(n) && (Number(n.text) > 1 || !Number.isInteger(Number(n.text)) || !inFunction(n)) && want != null && came != null) {
          const minus = ts.isPrefixUnaryExpression(n.parent) && n.parent.operator === ts.SyntaxKind.MinusToken;
          const where = minus ? [n.parent.getStart(), at[1]] : at;
          numbersFor(minus ? -Number(n.text) : Number(n.text), came, want).forEach((v, i) => { if (!(v === want && (minus ? -Number(n.text) : Number(n.text)) === came && copies(n, f.expected, f))) give(...where, writeNumber(v), i); });
        } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
          textsFor(n.text, f.actual, f.expected).forEach((v, i) => { if (!(n.text === f.actual && copies(n, v, f))) give(...at, quote(v, text[at[0]]), i, true); });
        } else if (n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) {
          const close = n.kind === ts.SyntaxKind.TemplateTail ? 1 : 2; // ` or ${
          textsFor(n.text, f.actual, f.expected).forEach((v, i) => give(at[0] + 1, at[1] - close, v.replace(/[\\`]|\$\{/g, '\\$&').replace(/\n/g, '\\n'), i, true));
        } else if (ts.isIdentifier(n) && n.text === 'undefined' && ts.isVariableDeclaration(n.parent) && n.parent.initializer === n && f.actual === 'undefined') {
          if (want != null) give(...at, writeNumber(want), 0, true);
          if (/^(true|false|null)$/.test(f.expected)) give(...at, f.expected, 0, true);
          give(...at, quote(f.expected), 1, true);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(trees.get(target.file));
  });
  const picked = [...votes.values()].filter((v) => (v.sure || v.n > 1) !== weak);
  if (weak) for (const v of picked) v.edit.why += '; a guess, asked for by one assertion alone';
  return picked.sort((a, b) => b.n - a.n || a.rank - b.rank || a.place - b.place || a.edit.start - b.edit.start).map((v) => v.edit).slice(0, ctx.budget?.offers ?? 400);
}
