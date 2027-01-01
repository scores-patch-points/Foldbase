// Proposer `token`: one-token changes inside the declarations LOOK points at, taken from ts.mjs
// `mutations` (an operator swapped, a number one up or down, a boolean flipped, an `if` negated).
// Targets are walked best first; inside a target, changes come in source order. A change whose result
// does not parse is dropped. The order is fixed, so the seed plays no part here.
// Does NOT: invent code, change two tokens at once, or look at what the test expected.
import { needTs } from '../deps.mjs';

export async function token(ctx) {
  const ts = needTs(), out = [], seen = new Set();
  const max = ctx.budget?.offers ?? 400;
  const pointed = ctx.targets.filter((t) => t.score > 1), rest = ctx.targets.filter((t) => t.score <= 1);
  for (const target of [...pointed, ...rest]) {
    const text = ctx.tools.read(target.file);
    if (text == null) continue;
    let changes; try { changes = ts.mutations(text, target.file, target.start, target.end); } catch { continue; }
    for (const c of changes) {
      if (c.start < target.start || c.end > target.end) continue;
      const key = `${target.file}:${c.start}:${c.end}:${c.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!ts.parses(text.slice(0, c.start) + c.text + text.slice(c.end), target.file)) continue;
      out.push({ file: target.file, start: c.start, end: c.end, text: c.text, why: `token in ${target.name}: ${text.slice(c.start, c.end).slice(0, 40)} -> ${c.text.slice(0, 40)}` });
      if (out.length >= max) return out;
    }
  }
  return out;
}
