// account.mjs: no reply goes out that the system cannot account for. Every part of a reply has one standing, and the record is made before anything is shown.
//   stated     a whole sentence or line of a file    (with the address)
//   excerpt    part of a sentence of a file          (with the address; the rest of the sentence may change what it means)
//   follows    worked out from stated things         (with the premises and the step)
//   gap        the files do not say                  (with what is missing)
//   lie        asked for, and untrue                 (with the address of the truth underneath)
//   invented   asked for, neither said nor denied    (with who asked)
// Anything else is unaccounted: it is not shown, in any mode, and the words refused are kept in the record. The mode is the person's choice, never the model's.
// A reworded sentence is not "stated": it is shown only beside the files' own sentences, marked not verified.
import { reflow, sentences } from './extract.mjs';

export const MODES = ['tell', 'lie', 'invent'];
const flat = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const ADDRS = /\[(?:doc|tb|file|mail|cal|ct):[\w.-]+\]/g;   // regex-ok: address format
const SEG = /\n+|(?<=[^\d\s][.!?])\s+(?=["“(]?[A-Z0-9])/;   // regex-ok: layout, not language

/** the lines of a reply that name things rather than say them */
const isLabel = (l) => (l.startsWith('**') && l.includes('**', 2)) || l.startsWith('Also in:') || l.startsWith('Also:') || l === 'Closest text:';

/** the claims in a reply, labels and addresses left out */
export function partsOf(answer) {
  return String(answer).replace(ADDRS, ' ').replace(/^(Not found: [^\n]*?)\. Closest text:/gm, '$1\nClosest text:').split('\n')   // regex-ok: our own labels
    .map((l) => l.trim()).filter((l) => l && !isLabel(l)).flatMap((l) => (l.startsWith('Not found:') ? [l] : l.split(SEG))).map((x) => x.replace(/^•\s*/, '').trim()).filter(Boolean);
}

// a whole sentence is compared without the stop that ends it
const whole = (s) => flat(s).replace(/[.!?]+["”)]?$/, '');   // regex-ok: end punctuation
/** every whole line and whole sentence a passage holds */
const wholesOf = (chunk) => [...String(chunk).split('\n'), ...reflow(chunk), ...reflow(chunk).flatMap(sentences)].map(whole).filter(Boolean);

/** a composed reply, part by part: stated (a whole sentence or line of a passage), excerpt (only part of one), gap, or unaccounted */
export function accountFor(answer, hits) {
  const where = hits.map((h) => ({ addr: h.addr, text: flat([h.title, h.head || '', ...(h.paras || [])].join(' ')), chunks: (h.paras || []).map(flat), wholes: (h.paras || []).map((p) => new Set(wholesOf(p))) }));
  return partsOf(answer).map((text) => {
    if (text.startsWith('Not found:') || text.startsWith('Nothing in this space') || (text.startsWith('The ') && text.endsWith(' is empty.'))) return { text, standing: 'gap', missing: text.startsWith('Not found:') ? text.slice(10).trim() : '' };
    const cut = text.endsWith('…'), x = flat(cut ? text.slice(0, -1) : text);
    const y = whole(text);
    if (!cut) for (const w of where) { const i = w.wholes.findIndex((set) => set.has(y)); if (i >= 0) return { text, standing: 'stated', at: w.addr, passage: i + 1 }; }
    const at = where.find((w) => w.text.includes(x));
    if (x && at) return { text, standing: 'excerpt', at: at.addr, passage: at.chunks.findIndex((c) => c.includes(x)) + 1 || undefined, ...(cut ? { cut: true } : {}) };
    return { text, standing: 'unaccounted' };
  });
}

/** keep only what may be said: unaccounted parts leave the reply and are listed as refused */
export function allowed(answer, parts) {
  const refused = parts.filter((p) => p.standing === 'unaccounted').map((p) => p.text);
  let out = String(answer);
  for (const r of refused) out = out.split(r).join('');
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return { answer: parts.some((p) => p.standing !== 'unaccounted') ? out : 'Nothing in this space bears on that.', parts: parts.filter((p) => p.standing !== 'unaccounted'), refused };
}

/** a result worked out from the files (a count, a sum, a listing): the whole reply follows from the premises by the step named */
export const follows = (answer, premises, step) => ({ mode: 'tell', asked: 'person', parts: [{ text: String(answer), standing: 'follows', premises, step }], refused: [] });

/** text a model made up because the person asked it to: a lie when there is a truth in the files underneath, otherwise an invention */
export function asked(mode, text, truth) {
  const standing = mode === 'lie' && truth.length ? 'lie' : 'invented';
  return { mode, asked: 'person', parts: [{ text, standing, ...(standing === 'lie' ? { truth: truth.map((p) => ({ text: p.text, at: p.at })) } : {}) }], refused: [] };
}
