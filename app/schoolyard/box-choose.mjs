// box-choose.mjs: which box takes a value. Panini's reading of each box's label first; the model only where the reading
// holds back. The reader is the newest Panini (PANINI_READER), a copy outside the checkout: absent, it is a typed gap.
import fs from 'node:fs';
import { whichField } from './doer.mjs';

const P = process.env.PANINI_READER || '/private/tmp/claude-501/s/716082822614/scratchpad/panini-new/reader/';
if (!fs.existsSync(`${P}reading.js`)) throw new Error(`panini_reader_absent: ${P}`);
const { rowsOfWithPaniniRoles } = await import(`${P}reading.js`);
const { paniniPriors, nounClassOfLemma } = await import(`${P}adapters/text/panini-roles.mjs`);
const parser = await rowsOfWithPaniniRoles('eng', { wiktionary: false });
const priors = paniniPriors();
if (parser.gap || parser.paniniGap || priors.gap) throw new Error(JSON.stringify(parser.gap || parser.paniniGap || priors.gap));
const zlib = await import('node:zlib');
const WH = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${P}../tables/ud-whslots-eng.json.gz`))).words;

const marks = (text) => {
  const out = new Set();
  if (!text) return out;
  for (const r of [parser.rowsOf(text)].flat(3).filter(Boolean)) {
    const lemma = String(r.lemma).toLocaleLowerCase('en');
    out.add(`lemma:${lemma}`);
    if (r.upos === 'NOUN' || r.upos === 'PROPN') { const c = nounClassOfLemma(lemma, priors.nouns); for (const x of [c].flat().filter(Boolean)) out.add(`class:${typeof x === 'string' ? x : JSON.stringify(x)}`); }
    const wh = WH[`${lemma}|${r.upos}`];
    if (wh) out.add(`slot:${wh.slot}`);
  }
  return out;
};
// what the value's place in the request asks a box to be (declared in the protocol)
const SOUGHT = { place: ['class:location', 'slot:adhikaraṇa'], guest: ['class:person', 'shape:@'], name: ['class:communication', 'lemma:event'] };
const fits = (set, part) => SOUGHT[part].filter((s) => [...set].some((m) => m === s || (s.startsWith('class:') && m.includes(s.slice(6))))).length;
const only = (scores) => { const top = Math.max(...scores); return top > 0 && scores.filter((s) => s === top).length === 1 ? scores.indexOf(top) : -1; };

export const WHAT = { name: 'the name of the event', place: 'the place', guest: "the guest's e-mail address" };
/** the box the reading picks, as an index, or -1 */
export function read(part, boxes) {
  const own = boxes.map((b) => { const s = new Set([...marks(b.label), ...marks(b.placeholder && !b.placeholder.includes('@') ? b.placeholder : '')]); if (String(b.placeholder || '').includes('@')) s.add('shape:@'); return s; });
  return only(own.map((s) => fits(s, part)));
}
/** reading first, then the model */
export async function choose(part, boxes, ask) {
  const r = read(part, boxes);
  return r >= 0 ? r : boxes.indexOf(await whichField(ask, WHAT[part], boxes));
}
export { marks, fits, only };
