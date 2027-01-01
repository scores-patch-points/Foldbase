// propose/writer.mjs: asks the writer that `nexus/coding` owns (../writer.mjs) for a whole function body.
// DOES: for each target (best first, at most 2) reads examples `fn(literals) equals literal` from the repo's
// tests (the reader search.mjs uses, common.mjs), asks the connector, and offers what comes back as one edit of
// that function's body. `writer` offers only what the writer calls an OFFER. `writerGuess` offers its GUESSES,
// labelled as such: register it LAST, so it is asked only when nothing else is left.
// Does NOT: search for programs itself, run tests, or touch a function it can read no example for, or one
// whose parameters are not plain names.
import { testTexts, examples, readRel, bodyEdit, bodySpan, accept, lacking } from './common.mjs';
import { ts } from '../threads.mjs';
import { write } from '../writer.mjs';

/** the plain parameter names of the function `name` inside the target's span, or null */
export function paramsOf(text, target) {
  let found;
  const visit = (n) => {
    if (found !== undefined) return;
    const named = ts.isFunctionDeclaration(n) ? n.name?.text : ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) ? n.name.text : null;
    const fn = ts.isFunctionDeclaration(n) ? n : n.initializer;
    if (named === target.name && fn.body && ts.isBlock(fn.body)) {
      found = !fn.asteriskToken && fn.parameters.every((p) => ts.isIdentifier(p.name) && !p.initializer && !p.dotDotDotToken) ? fn.parameters.map((p) => p.name.text) : null;
    } else ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(target.file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
  return found ?? null;
}

export function makeWriter({ maxTargets = 2, ...options } = {}) {
  const offers = async (ctx, wanted) => {
    const tests = testTexts(ctx), edits = []; let asked = 0;
    for (const target of ctx.targets ?? []) {
      if (!target.name || asked >= maxTargets) continue;
      const exs = examples(tests, target.name);
      if (!exs.length) continue;
      let text; try { text = readRel(ctx, target.file); } catch { continue; }
      const params = paramsOf(text, target);
      if (!params?.length || !bodySpan(target, text)) continue;
      const fitting = exs.filter((e) => e.args.length === params.length).map((e) => ({ args: e.args, want: e.value }));
      if (!fitting.length) continue;
      asked++;
      const got = await write({ name: target.name, params, examples: fitting }, options);
      if (got.status !== wanted || !got.source) continue;
      const head = `function ${target.name}(${params.join(', ')}) `;
      if (!got.source.startsWith(head)) continue;
      const statements = got.source.slice(head.length).trim().slice(1, -1);
      const label = wanted === 'offer' ? 'an offer' : `a GUESS the writer does not trust (${got.why})`;
      const edit = bodyEdit(target, text, statements, { proposer: wanted === 'offer' ? 'writer' : 'writerGuess', target: target.name, why: `writer (generation ${got.generation}): ${target.name} from ${fitting.length} example(s), ${label}` });
      if (edit && accept(text, edit, target.file, lacking(text, target, target.file))) edits.push(edit);
    }
    return edits;
  };
  return { writer: async function writer(ctx) { return offers(ctx, 'offer'); }, writerGuess: async function writerGuess(ctx) { return offers(ctx, 'guess'); } };
}

export const { writer, writerGuess } = makeWriter();
