// ai-wall.mjs: free text on its way to an AI. Nothing here looks for names: a word goes out only if it is on a short list that cannot name anyone
// (ai-cleared.mjs), and everything else is replaced by a stand-in. So capitals, spelling and language do not decide.
//   1 plainForm + shapes (ai-shapes.mjs)   secrets are removed one way; addresses and numbers get a stand-in
//   2 words                                every word not cleared gets a stand-in; so does every script and language with no list
//   3 the judge                            a name reader on this computer (ai-judge.mjs) may seal more, never less. No judge: free text is withheld
//   4 read again                           the sealed text is checked by code that does not know what was sealed; anything left: withheld
// A stand-in is ⟦kind.12hex⟧, under the key it is given, one for each lease (connect/keeper.mjs): the same word is the same stand-in within a lease and a different one in any other. The way back is kept in memory only.
import { hmac } from '../vendor/pharos/vendor/noble-pq/hashes/hmac.js';
import { sha256 } from '../vendor/pharos/vendor/noble-pq/hashes/sha2.js';
import { shapesIn, disjoint, plainForm } from './ai-shapes.mjs';
import { CLEARED } from './ai-cleared.mjs';

const te = new TextEncoder(), LISTS = Object.entries(CLEARED).map(([lang, words]) => [lang, new Set(words.split(' '))]);
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const TOKEN = /⟦[a-z]+(?:\.[0-9a-f]{12})?⟧/g;   // regex-ok: our own stand-ins
const WORD = /[\p{L}\p{M}\p{N}\p{S}\p{C}]+/gu;   // regex-ok: anything that is not a space or punctuation
const low = (w) => w.toLowerCase();

const OTHERS = 2;   // typed gap: how many other cleared words show that a text is in a language. "Ben" alone is a person; Turkish needs more than that one word
/** which of these words may go out: those on the list of the one language that covers most of the text. Two that tie: only words on both. */
export function clearedFor(words) {
  const lw = words.map(low), scored = LISTS.map(([, set]) => ({ set, n: new Set(lw.filter((w) => set.has(w))).size })), best = Math.max(...scored.map((s) => s.n));
  if (best <= OTHERS) return () => false;
  const top = scored.filter((s) => s.n === best);
  return (w) => top.every((s) => s.set.has(low(w)));
}

export function makeWall({ key, judge = null, log = () => {} } = {}) {
  if (!(key instanceof Uint8Array) || key.length < 32) throw new Error('the wall needs a key of 32 bytes');
  const back = new Map(), done = new Map();
  /** the stand-in for a value; the same value always gets the same one in this space */
  const standIn = (kind, value) => { const t = `⟦${kind}.${hex(hmac(sha256, key, te.encode(low(String(value).normalize('NFKC'))))).slice(0, 12)}⟧`; if (!back.has(t)) back.set(t, String(value)); return t; };
  const put = (text, spans) => { let out = '', at = 0; for (const s of spans) { out += text.slice(at, s.start) + (s.once ? `⟦${s.kind}⟧` : standIn(s.kind, text.slice(s.start, s.end))); at = s.end; } return out + text.slice(at); };

  function spansOf(text, judged) {
    const shapes = shapesIn(text), inShape = (a, b) => shapes.some((s) => a >= s.start && b <= s.end);   // "5th": the word is wider than the number, so both go
    const words = [...text.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length, w: m[0] })).filter((x) => !inShape(x.start, x.end));
    const clear = clearedFor(words.map((x) => x.w)), one = (x) => x && [...x.w].length === 1;
    const sealed = words.filter((x, i) => !clear(x.w) || shapes.some((s) => x.start < s.end && x.end > s.start) || (one(x) && (one(words[i - 1]) || one(words[i + 1]))) || judged.some((j) => x.start < j.end && x.end > j.start));   // letters in a row spell something
    return disjoint([...shapes, ...sealed.map((x) => ({ start: x.start, end: x.end, kind: 'word', once: false, rank: 99 }))]);
  }
  /** what is left outside the stand-ins must be cleared words, spaces and punctuation, and nothing with a shape */
  function left(sealed) {
    const outside = sealed.replace(TOKEN, ' ');
    const words = [...outside.matchAll(WORD)].map((m) => m[0]), all = LISTS.map(([, s]) => s);
    return shapesIn(outside).length > 0 || words.some((w) => !all.some((s) => s.has(low(w))));
  }

  /** seal these texts, ready for sealedOf(). It never throws: a text that could not be sealed is withheld. */
  async function prepare(texts) {
    const need = [...new Set(texts)].filter((t) => typeof t === 'string' && t && !done.has(t));
    if (done.size > 5000) done.clear();   // typed gap: a hand-set size
    if (!need.length) return;
    for (const t of need) done.set(t, null);
    if (!judge) return;
    try {
      const plain = need.map((t) => plainForm(t).replace(/[⟦⟧]/g, ' '));   // regex-ok: a stand-in planted in the data is not one of ours
      const judged = await judge(plain);
      if (!Array.isArray(judged) || judged.length !== plain.length) throw new Error('the judge gave no answer');
      let out = plain.map((t, i) => put(t, spansOf(t, judged[i])));
      const again = await judge(out);   // the judge reads what would leave
      if (!Array.isArray(again) || again.length !== out.length) throw new Error('the judge gave no answer');
      out = out.map((t, i) => {
        const tokens = [...t.matchAll(TOKEN)].map((m) => [m.index, m.index + m[0].length]);
        const more = [...t.matchAll(WORD)].filter((m) => !tokens.some(([a, b]) => m.index < b && m.index + m[0].length > a) && again[i].some((j) => m.index < j.end && m.index + m[0].length > j.start));
        return put(t, more.map((m) => ({ start: m.index, end: m.index + m[0].length, kind: 'word', once: false })));
      });
      need.forEach((t, i) => { if (!left(out[i])) done.set(t, out[i]); });
    } catch (e) { log(`free text withheld: ${e && e.message}`); }
  }
  return {
    prepare, standIn,
    /** the sealed text, or null: withheld */
    sealedOf: (t) => done.get(t) ?? null,
    /** the person's words back in an answer, on this computer only. A removed secret has no way back. */
    restore: (text) => String(text).replace(TOKEN, (t) => back.get(t) ?? t),
    forget: () => { back.clear(); done.clear(); },
  };
}
