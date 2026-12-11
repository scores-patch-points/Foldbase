// scan-eyes.mjs: a scanned page read by several eyes, and where the eyes disagree. Pure: plain data in, plain data out, no files, no processes and no page; the bridge (scan-bridge.mjs) runs the tools and
// hands their answers here, and the page draws what comes back.
//
// ONE PAGE, SEVERAL LOOKS. A scan has no text, so a page is looked at more than once, each look a different way, and each look is read by the same outside OCR engine (tesseract; Alhazen has none, by design):
//   raw      the page as it is
//   otsu     Alhazen's binarize (grayscale and Otsu), the optics that recovered a faded form
//   up3      the page enlarged three times (bilinear), the enlargement Alhazen's README measured on a faint letter
//   up3otsu  enlarged, then binarized
// A reading is a hypothesis (Alhazen's rule): the eyes are not averaged. For every word the eye that found most words (up3) gave, the other eyes are asked what they read in the same place; the number that agree
// is kept, and so is what each read, so a word the eyes split on is shown as split and never as settled.
//
// THE TEXT IS THE EYES' VOTE, AND SAYS SO. Each word's text is the reading most eyes gave there; a tie goes to the base eye. Two eyes can share a misreading (Alhazen's own note on its first run), so a word every eye
// agrees on can still be wrong: `agree` counts agreement, never truth.
//
// THE TEXT IS LAID OUT BY THE PAGE'S OWN LAYOUT. Lines are joined into paragraphs by the engine's own block, paragraph and line numbers (never by a pattern over the words), so a sentence the page broke across
// lines is one sentence again for the reader. Every word keeps where it stands in that text (o, e) and where it stands on the page (a box as fractions of the page), which is what lets a name the reader found be
// drawn on the original: boxesFor(words, start, end).
//
// TYPED GAPS: the language is not detected (it is given); a word hyphenated at a line's end is not joined (`line_end_hyphen` says how many); the eyes are chosen from one exploratory first run, not tuned.
export const SCHEMA = 'ScanEyes@1';
export const EYES = Object.freeze({ raw: 1, otsu: 1, up3: 3, up3otsu: 3 });   // eye -> how many times the page is enlarged for it (typed gap: three is the enlargement Alhazen's README measured, not tuned here)
export const BASE_EYE = 'up3';         // the eye whose words are the page's words (typed gap: the one that found the most words in Alhazen's first look, 4,218 of 4,253 against 3,012 for raw; one exploratory run)
export const IOU_MIN = 0.25;           // typed gap: how much two eyes' boxes must overlap to be the same word
export const DISSENT_AT = 2;           // typed gap: a word that this many eyes or fewer agree on is shown as disputed

/** a binary PGM (P5, 8 bits) read into { w, h, g }: a file format, nothing of language */
export function readPgm(buf) {
  let p = 0;
  const word = () => {
    while (buf[p] === 10 || buf[p] === 13 || buf[p] === 32 || buf[p] === 9) p++;
    if (buf[p] === 35) { while (p < buf.length && buf[p] !== 10) p++; return word(); }   // a comment line
    let s = ''; while (p < buf.length && buf[p] > 32) s += String.fromCharCode(buf[p++]); return s;
  };
  if (word() !== 'P5') throw new Error('not a binary PGM (P5)');
  const w = Number(word()), h = Number(word()), max = Number(word());
  if (!(w > 0 && h > 0) || max !== 255) throw new Error('a PGM of 8 bits and a size is needed');
  p++;   // the one white-space byte after the maximum
  if (buf.length - p < w * h) throw new Error('the PGM is shorter than its size');
  return { w, h, g: buf.subarray(p, p + w * h) };
}
/** a PGM as bytes: the one function here that is for the server only, so it uses node's Buffer where it runs and the page never calls it */
export function writePgm({ w, h, g }) { return Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), Buffer.from(g)]); }

/** the page enlarged k times, bilinear */
export function upscale({ w, h, g }, k) {
  const W = w * k, H = h * k, o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, (y + 0.5) / k - 0.5), y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(h - 1, y0 + 1), ty = Math.max(0, fy - y0);
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, (x + 0.5) / k - 0.5), x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(w - 1, x0 + 1), tx = Math.max(0, fx - x0);
      o[y * W + x] = (g[y0 * w + x0] * (1 - tx) + g[y0 * w + x1] * tx) * (1 - ty) + (g[y1 * w + x0] * (1 - tx) + g[y1 * w + x1] * tx) * ty;
    }
  }
  return { w: W, h: H, g: o };
}
/** the page binarized by Alhazen's own binarizeData (handed in, so this file holds no copy of it) */
export function binarize({ w, h, g }, binarizeData) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g[i]; d[i * 4 + 3] = 255; }
  binarizeData(d, w, h);
  const o = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) o[i] = d[i * 4];
  return { w, h, g: o };
}
/** the page as one eye sees it */
export function eyeImage(name, im, binarizeData) {
  if (!(name in EYES)) throw new Error(`no eye called ${name}`);
  const big = EYES[name] === 1 ? im : upscale(im, EYES[name]);
  return name === 'otsu' || name === 'up3otsu' ? binarize(big, binarizeData) : big;
}

/** tesseract's tab-separated answer: the page's size (its level 1 row) and every word (level 5) with its box in pixels */
export function parseTsv(tsv) {
  const out = { page: null, words: [] };
  for (const line of String(tsv).split('\n').slice(1)) {
    const c = line.split('\t'); if (c.length < 12) continue;
    if (c[0] === '1') out.page = { w: Number(c[8]), h: Number(c[9]) };
    else if (c[0] === '5' && c[11].trim()) out.words.push({ blk: Number(c[2]), par: Number(c[3]), line: Number(c[4]), n: Number(c[5]), x: Number(c[6]), y: Number(c[7]), w: Number(c[8]), h: Number(c[9]), conf: Number(c[10]), t: c[11].trim() });
  }
  return out;
}
/** the words with their boxes as fractions of the page, so eyes that saw the page at different sizes can be laid on one another */
export function toFractions(parsed) {
  if (!parsed.page || !(parsed.page.w > 0 && parsed.page.h > 0)) throw new Error('the engine did not say how large the page was');
  const { w: W, h: H } = parsed.page;
  return parsed.words.map((q) => ({ ...q, x: q.x / W, y: q.y / H, w: q.w / W, h: q.h / H }));
}

/** a word with its edge punctuation taken off and its case folded: what two eyes are compared by */
export const tokenOf = (t) => String(t).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');   // regex-ok: a character class (what is a letter or a digit), not a reading of language
export function iou(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), i = ix * iy;
  return i / (a.w * a.h + b.w * b.h - i || 1);
}

/**
 * agreeAcross(eyes) -> the base eye's words, each with: reads (what every eye that found a word there read), votes (the reading -> how many eyes gave it), read (the reading most eyes gave, a tie to the base eye),
 * agree (how many eyes read the same word as the base eye, edge punctuation and case aside) and eyes (how many found a word there at all).
 * eyes: { eyeName: words as fractions }
 */
export function agreeAcross(eyes, base = BASE_EYE) {
  if (!eyes[base]) throw new Error(`the base eye ${base} did not look`);
  return eyes[base].map((w) => {
    const reads = { [base]: w.t };
    for (const [name, list] of Object.entries(eyes)) {
      if (name === base) continue;
      let best = null, at = IOU_MIN;
      for (const v of list) { const o = iou(w, v); if (o > at) { at = o; best = v; } }
      if (best) reads[name] = best.t;
    }
    const votes = {}; for (const t of Object.values(reads)) votes[t] = (votes[t] || 0) + 1;
    const top = Math.max(...Object.values(votes)), read = votes[w.t] === top ? w.t : Object.keys(votes).find((t) => votes[t] === top);
    const agree = Object.values(reads).filter((t) => tokenOf(t) === tokenOf(w.t)).length;
    return { ...w, read, reads, votes, agree, eyes: Object.keys(reads).length };
  });
}
/** how many words have each number of agreeing eyes: [none, one, two, ...] */
export function agreeDist(words, nEyes = Object.keys(EYES).length) {
  const d = new Array(nEyes + 1).fill(0); for (const w of words) d[Math.min(nEyes, w.agree)]++; return d;
}

/**
 * reflow(words) -> { text, words, gaps }: the words' read text laid out by the engine's own blocks, paragraphs and lines. Words in one paragraph are one line of text joined by single spaces; paragraphs are
 * separated by a blank line. Every word gets o and e, where it stands in the text. A word hyphenated at the end of a line is not joined to the next (that would be reading the language): it is counted as a gap.
 */
export function reflow(words) {
  const paras = new Map();
  words.forEach((w, i) => { const k = `${w.blk}.${w.par}`; (paras.get(k) || paras.set(k, []).get(k)).push(i); });
  let text = '', hyph = 0; const out = words.map((w) => ({ ...w }));
  for (const idx of paras.values()) {
    idx.forEach((i, j) => {
      const w = out[i], last = j === idx.length - 1, endOfLine = last || out[idx[j + 1]].line !== w.line;
      if (j) text += ' ';
      w.o = text.length; text += w.read; w.e = text.length;
      if (endOfLine && !last && w.read.endsWith('-')) hyph++;
    });
    text += '\n\n';
  }
  return { text, words: out, gaps: hyph ? [{ reason: 'line_end_hyphen', detail: `${hyph} words end a line with a hyphen and are not joined to the next line` }] : [] };
}

/** the words the eyes split on: [{ i, t, agree, reads, box }], i being the word's place in `words` */
export function dissentOf(words, at = DISSENT_AT) {
  const out = [];
  words.forEach((w, i) => { if (w.agree <= at && Object.keys(w.votes).length > 1) out.push({ i, t: w.read, agree: w.agree, reads: w.votes, box: [w.x, w.y, w.w, w.h] }); });
  return out;
}

/** where a stretch of the reflowed text stands on the page: one box per line it touches, as fractions of the page */
export function boxesFor(words, start, end) {
  const by = new Map();
  for (const w of words) {
    if (!(w.e > w.o) || w.e <= start || w.o >= end) continue;
    const k = `${w.blk}.${w.par}.${w.line}`, b = by.get(k);
    if (!b) by.set(k, { x0: w.x, y0: w.y, x1: w.x + w.w, y1: w.y + w.h });
    else { b.x0 = Math.min(b.x0, w.x); b.y0 = Math.min(b.y0, w.y); b.x1 = Math.max(b.x1, w.x + w.w); b.y1 = Math.max(b.y1, w.y + w.h); }
  }
  return [...by.values()].map((b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }));
}
/** every mark ({ name, start, end, ... } in the reflowed text) with the boxes it has on the page */
export const markBoxes = (words, marks) => marks.map((m) => ({ ...m, rects: boxesFor(words, m.start, m.end) })).filter((m) => m.rects.length);
