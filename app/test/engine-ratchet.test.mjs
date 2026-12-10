// The engine split, as a ratchet (the suite's "red may not grow" rule, after nexus/guards and gym/house-ratchet): the number of lines in engine.mjs that name an entry kind, outside the kind tables, may only go DOWN.
// Each cut of the split lowers it (SEAM.md says what is left); this test makes the lowering stick, so a later change cannot quietly put the engine back to knowing what a table or a file is.
//   - more lines than BASELINE: red. A line was added that names a kind. Put the knowledge in the kind's descriptor (kinds.mjs, hyphae/kinds.mjs) or in a wrapper (space-app.mjs), not in the engine.
//   - fewer lines than BASELINE: also red, once: it says to lower BASELINE, so that the gain is kept.
// The baseline is a typed number, not a measured one: it is the count at the commit that set it (the history of this file is the append-only record, and each change says why).
//   42  at 577c68f, after the first cut (the table of kinds and the address function left the engine). SEAM.md said 43 then: a hand count one line off; these are all counted by this file's counter.
//   34  after the second cut (which entries hold bytes, and where: hyphae/bulk.mjs)
//   20  after the third cut (the table and automation methods: space-app.mjs)
// What is counted: a line, not a comment line, with a quoted operation of the table (`'file+'`, `'keep='`) or `op === 'read'`/`'map'`/`'retract'` (words that are also ordinary strings). Whether a line is the app's or Hyphae's is not
// decided here: Hyphae's own kinds (retract, keep=, dev=, sinv+, tomb+) are counted too, and are the part that is meant to stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HYPHAE_KINDS } from '../hyphae/kinds.mjs';
import { APP_KINDS } from '../kinds.mjs';

const BASELINE = 20;

const src = readFileSync(new URL('../engine.mjs', import.meta.url), 'utf8').split('\n');
const OPS = new Set([...HYPHAE_KINDS, ...APP_KINDS].map((k) => k.op));
const WORD_OPS = new Set(['read', 'map', 'retract']);
const quoted = /'([a-z][a-z-]*[+=])'/g;                     // regex-ok: our own source text, not language
const wordOp = /\bop\s*===?\s*'(read|map|retract)'/;      // regex-ok: our own source text, not language

export function linesNamingAKind(lines) {
  const out = [];
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//')) return;
    const code = l.replace(/\s\/\/ .*$/, '');   // a trailing comment is not code
    const hits = [...code.matchAll(quoted)].map((m) => m[1]).filter((op) => OPS.has(op));
    const w = code.match(wordOp);
    if (w && WORD_OPS.has(w[1])) hits.push(w[1]);
    if (hits.length) out.push({ line: i + 1, ops: [...new Set(hits)] });
  });
  return out;
}

test('1. the ratchet counts what it says it counts (a comment is not code; `read` as a right is not an operation)', () => {
  const f = (s) => linesNamingAKind(s.split('\n')).length;
  assert.equal(f("space.append('tb+', {})"), 1);
  assert.equal(f("// space.append('tb+', {})"), 0, 'a comment line');
  assert.equal(f("x(); // was 'tb+' before"), 0, 'a trailing comment');
  assert.equal(f("rights: ['read', 'write']"), 0, "'read' is an ordinary word unless it is the op");
  assert.equal(f("if (e.op === 'read') x();"), 1);
  assert.equal(f("const a = 'not-an-op+';"), 0, 'a name that is not in the table');
  assert.equal(f("a('file+'); b('keep=');"), 1, 'one line, however many');
});

test('2. the engine names no more kinds than the last cut left it (and says so when it names fewer)', () => {
  const now = linesNamingAKind(src);
  assert.ok(now.length > 0, 'the counter finds something at all: an engine that names no kind would make this test vacuous');
  if (now.length > BASELINE) assert.fail(`engine.mjs names a kind on ${now.length} lines; the baseline is ${BASELINE}. Lines: ${now.map((x) => `${x.line}(${x.ops.join(',')})`).join(' ')}. Put the knowledge in a descriptor or in space-app.mjs.`);
  if (now.length < BASELINE) assert.fail(`engine.mjs now names a kind on ${now.length} lines, fewer than the baseline ${BASELINE}: lower BASELINE to ${now.length} in this file, so the gain is kept.`);
});
