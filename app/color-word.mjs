// color-word.mjs — the colour word a device node reads as, said in the app's own language. The node's deeper,
// truly-unique name stays the hexcode it carries (the `_HEXCODE` suffix); what a person sees is the colour word
// nearest that hex, drawn from the colour names speakers of that language actually gave (vendor/color-names.mjs).
import { MLMC } from './vendor/color-names.mjs';

// A BCP-47 primary subtag -> the MLMC language that lists it. A language with no list reads English.
const BY_TAG = { en: 'en', ko: 'ko', zh: 'zh', es: 'es', de: 'de', fr: 'fr', fa: 'fa', ru: 'ru', pt: 'pt', nl: 'nl', sv: 'sv', pl: 'pl', fi: 'fi', ro: 'ro' };

const rgbOf = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

const INDEX = {};
for (const [lang, list] of Object.entries(MLMC)) INDEX[lang] = list.map(({ name, hex }) => ({ name, hex, rgb: rgbOf(hex) }));

/** the app's language as an MLMC key, from a BCP-47 tag (navigator.language, or a stored choice). */
export const langOf = (bcp) => BY_TAG[String(bcp || 'en').toLowerCase().split('-')[0]] || 'en';

/** the app's language right now: the browser's own, English when there is none (a node test, an install without one). */
export const appLang = () => langOf(typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en');

/** the colour word nearest `hex` in `lang`'s own list, with that word's perceptual-centre hex. */
export function colorWordFor(hex, lang = 'en') {
  const list = INDEX[lang] || INDEX.en;
  const c = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#666666';
  const [r, g, b] = rgbOf(c);
  let best = list[0]; let bestD = Infinity;
  for (const e of list) { const dr = e.rgb[0] - r, dg = e.rgb[1] - g, db = e.rgb[2] - b; const d = dr * dr + dg * dg + db * db; if (d < bestD) { bestD = d; best = e; } }
  return best;
}

/** a device node's readable name: its noun, its own hex (if it has one), and the colour word nearest that hex,
 *  said in `lang` (the app's language by default), with that word's own hex to colour the chip. */
export function nodeColor(name, lang = appLang()) {
  const s = String(name || '');
  const i = s.lastIndexOf('_');
  const tail = i > 0 ? s.slice(i + 1) : '';
  const word = i > 0 ? s.slice(0, i) : s;
  const hex = /^[0-9A-Fa-f]{6}$/.test(tail) ? '#' + tail : undefined;
  const cw = colorWordFor(hex, lang);
  return { word, hex, colorWord: cw.name, colorHex: cw.hex };
}
