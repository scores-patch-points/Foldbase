// text.mjs: where a paragraph and a sentence end, read from layout. Both the reply's account and the word matcher use it, so neither depends on the other.
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// a line that opens "Key: value" (a short first word, a colon, a space); several in a row are a header block (mail headers, front matter, a form's fields)
const KEYVAL = /^[^\s:]{1,30}:\s+\S/;   // regex-ok: line shape, not language

/**
 * hard-wrapped text -> paragraphs [{ text, header }]. Lines that run to the text's common line width were wrapped by layout and join the next line; a shorter line ends
 * the paragraph. "Common width" is the width most long lines stop at, and "to" means within the spread of those lines (their median absolute deviation).
 * header: the paragraph is a run of two or more Key: value lines.
 */
export function paragraphs(text) {
  const lines = String(text).split('\n').map((l) => l.replace(/\s+$/, ''));
  const lens = lines.map((l) => l.trim().length).filter((n) => n > 0), med = median(lens);
  const count = new Map(); for (const n of lens) if (n >= med) count.set(n, (count.get(n) || 0) + 1);
  let full = 0, best = 0; for (const [n, c] of count) if (c > best || (c === best && n > full)) { best = c; full = n; }
  const near = lens.filter((n) => n >= med), tol = median(near.map((n) => Math.abs(n - full)));
  // a header block is two or more Key: value lines in a row (marked before lines are joined, because each such line is short and would otherwise stand alone)
  const kvLine = lines.map((l) => KEYVAL.test(l.trim())), inRun = lines.map(() => false);
  for (let i = 0; i < lines.length;) { if (!kvLine[i]) { i++; continue; } let j = i; while (j < lines.length && kvLine[j]) j++; if (j - i >= 2) for (let k = i; k < j; k++) inRun[k] = true; i = j; }
  const out = []; let cur = '', allHeader = true;
  const flush = () => { if (cur) out.push({ text: cur, header: allHeader }); cur = ''; allHeader = true; };
  lines.forEach((l, i) => {
    const t = l.trim();
    if (!t) { flush(); return; }
    cur = cur ? cur + ' ' + t : t; if (!inRun[i]) allHeader = false;
    if (t.length < full - tol) flush();
  });
  flush();
  return out;
}
export const reflow = (text) => paragraphs(text).map((p) => p.text);

// a sentence ends at . ! ? followed by a space and a capital or digit, unless the dot is a number's own ("8. This")
const SPLIT = /(?<=[^\d\s][.!?])["”)]?\s+(?=["“(]?[A-Z0-9])/;   // regex-ok: layout, not language
export const sentences = (para) => para.split(SPLIT).map((s) => s.trim()).filter(Boolean);
