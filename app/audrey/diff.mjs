// Unified diffs, as `git apply` and `patch -p1` read them, from two versions of some files.
//   unified(file, before, after)    null for a file that is not there; '' when nothing changed
//   unifiedAll({ file: text|null }, { file: text|null })
// Lines are matched by the longest common run of lines after equal heads and tails are cut off; a middle too
// large to compare (over 4 million pairs) is shown as taken out and put in whole, which is still correct.
// Does NOT: read or write files, or show renames.
const CONTEXT = 3, MOST = 4e6;

function script(a, b) { // [[' '|'-'|'+', line]]
  let head = 0; while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0; while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail), mid = [];
  if (x.length * y.length > MOST) { for (const l of x) mid.push(['-', l]); for (const l of y) mid.push(['+', l]); }
  else {
    const w = y.length + 1, best = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { mid.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || best[(i + 1) * w + j] >= best[i * w + j + 1])) mid.push(['-', x[i++]]);
      else mid.push(['+', y[j++]]);
    }
  }
  return [...a.slice(0, head).map((l) => [' ', l]), ...mid, ...a.slice(a.length - tail).map((l) => [' ', l])];
}

export function unified(file, before, after) {
  if (before === after) return '';
  const lines = (t) => (t == null || t === '' ? [] : t.match(/[^\n]*\n|[^\n]+$/g)); // each with its own line end, so a missing last one shows
  const ops = script(lines(before), lines(after)), out = [`--- ${before == null ? '/dev/null' : `a/${file}`}`, `+++ ${after == null ? '/dev/null' : `b/${file}`}`];
  if (before == null || after == null) out.unshift(`diff --git a/${file} b/${file}`, before == null ? 'new file mode 100644' : 'deleted file mode 100644');
  const changed = ops.flatMap((o, i) => (o[0] === ' ' ? [] : [i]));
  let a = 1, b = 1, at = 0;
  for (let c = 0; c < changed.length;) {
    let last = c; while (last + 1 < changed.length && changed[last + 1] - changed[last] <= CONTEXT * 2) last++;
    const from = Math.max(0, changed[c] - CONTEXT), to = Math.min(ops.length, changed[last] + CONTEXT + 1);
    for (; at < from; at++) { a++; b++; } // only unchanged lines lie between hunks
    const hunk = ops.slice(from, to), na = hunk.filter((o) => o[0] !== '+').length, nb = hunk.filter((o) => o[0] !== '-').length;
    out.push(`@@ -${na ? a : a - 1},${na} +${nb ? b : b - 1},${nb} @@`);
    for (const [sign, line] of hunk) { if (line.endsWith('\n')) out.push(sign + line.slice(0, -1)); else out.push(sign + line, '\\ No newline at end of file'); }
    a += na; b += nb; at = to; c = last + 1;
  }
  return out.join('\n') + '\n';
}
export const unifiedAll = (before, after) => Object.keys(after).sort().map((f) => unified(f, before[f] ?? null, after[f])).join('');
