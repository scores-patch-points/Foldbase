// massive-items.mjs: exam 1's items, made the same way exam-massive.mjs makes them (that file is fingerprinted and is
// left as it was), so that training is probed on exactly the cases the other readers were scored on.
import fs from 'node:fs';

export const HOME = process.env.HOME;
export const DATA = process.env.MASSIVE_DIR || `${HOME}/.foldbase/exams/massive-1.1/data/1.1/data`;
export const LABELS = JSON.parse(fs.readFileSync(new URL('./massive-labels.json', import.meta.url), 'utf8'));
const SEED = 20261214, PER = 20, PRESENT = 15;
export const rng = (seed) => () => { let t = (seed += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const shuffle = (list, r) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** the rows of one partition of one locale. `test` is sealed. */
export function rowsOf(locale, partition) {
  if (partition === 'test') throw new Error('the test partition is sealed');
  return fs.readFileSync(`${DATA}/${locale}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.partition === partition);
}
export const locales = () => fs.readdirSync(DATA).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)).sort();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export function typos(text, seed) {
  const r = rng(seed), g = [...graphemes.segment(text)].map((x) => x.segment);
  for (let k = Math.max(1, Math.round(g.length / 12)); k > 0; k--) {
    const at = g.map((c, i) => [c, i]).filter(([c, i]) => c.trim() && i + 1 < g.length && g[i + 1].trim()).map(([, i]) => i);
    if (!at.length) break;
    const i = at[Math.floor(r() * at.length)], how = Math.floor(r() * 3);
    if (how === 0) [g[i], g[i + 1]] = [g[i + 1], g[i]]; else if (how === 1) g.splice(i, 1); else g.splice(i, 0, g[i]);
  }
  return g.join('');
}
/** every probe case: { locale, id, typo, sent, intent, want, buttons } */
export function probe() {
  const all = locales(), ids = shuffle(rowsOf('en-US', 'dev').filter((x) => x.intent !== 'general_quirky' && LABELS[x.intent]).map((x) => x.id), rng(SEED));
  return all.flatMap((locale, k) => {
    const byId = new Map(rowsOf(locale, 'dev').map((x) => [x.id, x]));
    return ids.slice(k * PER, k * PER + PER).flatMap((id, n) => {
      const row = byId.get(id), r = rng(SEED + Number(id)), present = n < PRESENT;
      const others = shuffle(Object.entries(LABELS).filter(([intent]) => intent !== row.intent).map(([, words]) => words), r).slice(0, present ? 7 : 8);
      const item = { locale, id, intent: row.intent, want: present ? LABELS[row.intent] : null, buttons: shuffle(present ? [...others, LABELS[row.intent]] : others, r) };
      return [{ ...item, typo: false, sent: row.utt }, { ...item, typo: true, sent: typos(row.utt, SEED + Number(id)) }];
    });
  });
}
export function measures(rows) {
  const share = (rs, test) => (rs.length ? rs.filter(test).length / rs.length : 0);
  const there = rows.filter((x) => x.want), gone = rows.filter((x) => !x.want);
  return { found: share(there, (x) => x.got === x.want), wrong: share(rows, (x) => x.got && x.got !== x.want), held: share(gone, (x) => !x.got), n: rows.length };
}
