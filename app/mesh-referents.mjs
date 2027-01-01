// mesh-referents.mjs: a thing already said is not spelled again: the message points at where it was said. A referent is a stretch of words in a message both sides
// hold, and a pointer says which message (by its sum) and which words. No list of names is kept, which two sides could hold in two orders after a lost message.
// A pointer never gives a wrong thing quietly: the message carries a sum of its whole text, and one that does not fit is refused.
const sum = (s, seed) => { let h = seed; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); return ((h ^ (h >>> 12)) >>> 0) % 256; };
export const tagOf = (text) => sum(text, 2166136261);                    // which message: 1 in 256
const checkOf = (text) => sum(text, 0x5bd1e995);                          // the whole text, once in a message that points
/* the sum of a talk is a chain: each text is added to the sum of all before it, so the whole talk is in it however long it is, and one more message costs one step */
export const START = 0x1b873593;
export function link(h, text) { for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return Math.imul(h ^ (h >>> 15) ^ 0x110000, 0x2c1b3c6d); }
export const sumOf = (h) => ((h ^ (h >>> 13)) >>> 0) % 4096;               // as it is sent: 1 in 4096
/** `from`: where it begins */
export const talkSum = (texts, from = START) => sumOf(texts.reduce((h, x) => link(h, x), from));
export const MOST = 3;                       // typed gap: pointers in one message
const mark = (c) => (c > 32 && c < 48) || (c > 57 && c < 65) || (c > 90 && c < 97) || (c > 122 && c < 127), single = (c) => c >= 0x2e80;     // from there on, writing mostly has no spaces: each letter is a piece
/** where the pieces of a text are, [from, to]: words, and the marks around them. By numbers alone, as a browser's own idea of a word changes with its version */
export function pieces(text) {
  const out = []; let i = 0;
  while (i < text.length) {
    let c = text.codePointAt(i); if (c <= 32) { i++; continue; } if (single(c)) { const n = c > 0xffff ? 2 : 1; out.push([i, i + n]); i += n; continue; }
    let e = i; while (e < text.length && (c = text.codePointAt(e)) > 32 && !single(c)) e++;
    while (i < e && mark(text.charCodeAt(i))) out.push([i, ++i]); let z = e; while (z > i && mark(text.charCodeAt(z - 1))) z--; if (z > i) out.push([i, z]); for (i = z; i < e;) out.push([i, ++i]);
  }
  return out;
}
/** a thing put back before piece `at` of what is left; `tight`: with no space */
function putBack(rest, thing, at, tight) {
  const p = pieces(rest); if (at > p.length) return null; if (!at) return rest ? thing + (tight ? '' : ' ') + rest : thing;
  const i = p[at - 1][1]; return rest.slice(0, i) + (tight ? '' : ' ') + thing + rest.slice(i);
}
/** the longest things in `text` that were said in one of `held` (newest last): [{ rest, digits }], what is left to say and the pointer, longest first */
export function things(text, held) {
  const P = pieces(text), words = P.map(([a, b]) => text.slice(a, b)), at = new Map(), best = []; words.forEach((w) => at.set(w, []));
  held.forEach((h, m) => { const q = pieces(h); q.forEach(([a, b], k) => { const l = at.get(h.slice(a, b)); if (l) l.push([m, k, q]); }); });
  for (let i = 0; i < P.length; i++) {
    let top = null; for (const [m, k, q] of at.get(words[i])) {
      let n = 0; while (n < 64 && i + n < P.length && k + n < q.length && text.slice(P[i][0], P[i + n][1]) === held[m].slice(q[k][0], q[k + n][1])) n++;
      if (n && k < 512 && (!top || n >= top.n)) top = { m, k, n };
    }
    if (!top) continue; const from = P[i][0], to = P[i + top.n - 1][1], thing = text.slice(from, to);
    const cut = [[text.slice(0, from).replace(/ $/, '') + text.slice(to), 0], [text.slice(0, from) + text.slice(to), 1]]; if (!i) cut[0][0] = text.slice(to).replace(/^ /, '');      // regex-ok: one space, a letter form
    const hit = cut.find(([rest, tight]) => i < 512 && putBack(rest, thing, i, tight) === text); if (hit) best.push({ thing, rest: hit[0], digits: { tag: tagOf(held[top.m]), k: top.k, n: top.n, at: i, tight: hit[1] } });
  }
  return best.sort((a, b) => b.thing.length - a.thing.length);
}
/* as numbers, [value, of how many], in the order they are read */
const some = (v, few, many) => (v < few ? [[0, 2], [v, few]] : [[1, 2], [v, many]]);
const readSome = (take, few, many) => (take(2) ? take(many) : take(few));
/** points: in the order they are put back */
export const write = (text, points) => [[checkOf(text), 256], [points.length - 1, MOST], ...points.flatMap((p) => [[p.tag, 256], ...(p.k < 16 && p.n <= 8 ? [[0, 2], [p.k, 16], [p.n - 1, 8]] : [[1, 2], [p.k, 512], [p.n - 1, 64]]), ...some(p.at, 16, 512), [p.tight, 2]])];
export function read(take) {
  const check = take(256), n = take(MOST) + 1, points = []; for (let i = 0; i < n; i++) { const tag = take(256), big = take(2), k = take(big ? 512 : 16), len = take(big ? 64 : 8) + 1, at = readSome(take, 16, 512), tight = take(2); points.push({ tag, k, n: len, at, tight }); }
  return { check, points };
}
/** the whole text again: { text, used: the places in `held` that were pointed at }. null: what it points at is not here, or it is not certain which was meant */
export function whole(rest, { check, points }, held) {
  const tags = new Map(); held.forEach((h, i) => { const t = tagOf(h); (tags.get(t) || tags.set(t, []).get(t)).push(i); }); const found = new Map(); let tries = 0;
  const go = (x, i, used) => {
    if (i === points.length) { if (checkOf(x) === check && !found.has(x)) found.set(x, used); return; } const p = points[i];
    for (const m of tags.get(p.tag) || []) { if (++tries > 4096) return; const q = pieces(held[m]); if (p.k + p.n > q.length) continue; const y = putBack(x, held[m].slice(q[p.k][0], q[p.k + p.n - 1][1]), p.at, p.tight); if (y !== null) go(y, i + 1, [...used, m]); }
  };
  go(rest, 0, []); return found.size === 1 ? { text: [...found.keys()][0], used: [...found.values()][0] } : null;
}
