// kind-wire.mjs (kind-wire-PREREG.md): what she learned from pressing, as kinds, and the choice that uses it.
// Kinds are induced by Penelope's organs/terrain (induceFor) from what pressing did, for the errand "get this event saved";
// the goal kinds are the ones whose signature says the event was stored. A button is scored by what she could SEE of it.
import fs from 'node:fs';
import { home } from './env.mjs';
import { colorWordFor } from '../color-word.mjs';

export const FOR_WHOM = Object.freeze({ who: 'a person who has filled the form in', errand: 'get this event saved', relevant: ['stored', 'window', 'error', 'buttons', 'afterbuttons'] });
/** the look as relations among the buttons of one window: buttons = [{ text, rankEnd, of, bg, weight, widthRank }] -> Map text -> look. No label, no absolute colour. */
/** the colour category of a CSS background: the perceptual centre (hex) of the nearest entry in `lang`'s list of colour names speakers gave
 *  (app/color-word.mjs); an unfilled background is 'none'. The centre is a language-neutral id for the category. */
export function colourCategory(bg, lang = 'en') {
  const parts = String(bg || '').slice(String(bg || '').indexOf('(') + 1, String(bg || '').indexOf(')')).split(',').map((x) => Number(x.trim()));
  if (parts.length < 3 || parts.some((x) => !Number.isFinite(x)) || (parts[3] !== undefined && parts[3] === 0)) return 'none';
  const hex = `#${parts.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;
  return colorWordFor(hex, lang).hex;
}
export function relLooks(buttons, { colour = false, lang = 'en' } = {}) {
  const n = buttons.length;
  return new Map(buttons.map((b) => [b.text, `last${b.rankEnd === 0 ? 1 : 0}|alone${buttons.some((o) => o !== b && o.bg === b.bg) ? 0 : 1}|bold${buttons.some((o) => o !== b && Number(o.weight) < Number(b.weight)) ? 1 : 0}|widest${b.widthRank === 0 ? 1 : 0}|n${Math.min(n, 4)}${colour ? `|col${colourCategory(b.bg, lang)}` : ''}`]));
}
/** what she can perceive of a button before pressing it: no label (the absolute look of the first run) */
export const lookOf = (p) => (p ? `end${p.rankEnd}|bg${p.bg}|w${p.weight}|wr${p.widthRank}` : null);
const matches = (kind, feats) => kind.signatures.every((sig) => { const at = sig.indexOf('='); return JSON.stringify(feats[sig.slice(0, at)] ?? null) === sig.slice(at + 1); });

/** presses -> { kinds, goalKinds, table: Map look -> { goal, n } } */
export async function learnKinds(presses, { look = 'abs' } = {}) {
  const { induceFor } = await import(`${home('PENELOPE_TERRAIN', "Penelope's organs/terrain folder")}/for-whom.mjs`);
  const feats = (o) => Object.fromEntries(o.V.map((f) => { const [, k, v] = f.split(':'); return [k, v]; }));
  const rows = presses.map((o, i) => ({ entity: `${o.label}@${o.phase}#${o.seed}`, at: i + 1, witness: `probe:${o.seed}`, features: feats(o) }));
  const out = induceFor(FOR_WHOM, rows);
  const goalKinds = out.kinds.filter((k) => k.signatures.includes('stored="1"'));
  // the relational look needs the buttons of the press's own page: the presses of that seed
  const pageOf = new Map(); for (const o of presses) { const list = pageOf.get(o.seed) ?? pageOf.set(o.seed, new Map()).get(o.seed); if (o.percept && !list.has(o.label)) list.set(o.label, { text: o.label, ...o.percept }); }
  const relOf = new Map([...pageOf].map(([seed, list]) => [seed, relLooks([...list.values()], { colour: look === 'word' })]));
  const table = new Map();
  for (const o of presses) {
    const key = look === 'rel' || look === 'word' ? relOf.get(o.seed)?.get(o.label) : lookOf(o.percept); if (!key) continue;
    const e = table.get(key) ?? table.set(key, { goal: 0, n: 0 }).get(key);
    e.n++; if (goalKinds.some((k) => matches(k, feats(o)))) e.goal++;
  }
  return { kinds: out.kinds, goalKinds, table, forWhom: out.forWhom };
}

/** the ground she stands on, by kind: nothing is ruled out and no label is consulted.
 *  perceive(buttons) -> Map text -> look, supplied by whoever can see the page. */
export function kindGround({ table, perceive, otherwise }) {
  const score = (look) => { const e = look && table.get(look); return e ? (1 + e.goal) / (2 + e.n) : 0.5; };
  return {
    belief: () => null,
    pickBox: otherwise,
    retest: false,
    met() {},
    perceive,
    choose(texts, percepts) {
      if (!percepts) return null;
      const s = texts.map((t) => score(percepts.get(t))), top = Math.max(...s);
      const tied = texts.filter((_t, i) => Math.abs(s[i] - top) < 1e-12);
      return tied.length === 1 ? tied[0] : tied;
    },
  };
}
export const trainingPresses = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.occurrence && r.percept);
