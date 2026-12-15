// nomodel.mjs: which link does an errand mean, with NO model. Every visible link on the page is ranked by the errand's
// words: the same word, or one hyperlexicon node (an inflected form, or a translation). A word's weight is how rare it
// is among this page's links, so no list of small words is typed in. One clear winner is pressed; otherwise it asks.
import os from 'node:os';
import { pathWords, rankLinks } from './link-rank.mjs';

const { openHyperlexiconBin } = await import(`${os.homedir()}/Downloads/workspace/fold-live/janus/native/organs/hyperlexicon/bin.mjs`);
const hyper = openHyperlexiconBin(`${os.homedir()}/hyperlexicon/v2`);
const cut = new Intl.Segmenter(undefined, { granularity: 'word' });
export const wordsOf = (s) => [...cut.segment(String(s).normalize('NFC'))].filter((x) => x.isWordLike).map((x) => x.segment.toLocaleLowerCase());

const cache = new Map();
function meanings(word, lang) {
  const key = `${lang} ${word}`;
  if (!cache.has(key)) {
    const nodes = new Set((hyper.answer({ op: 'names', surfaces: [word], lang }).surfaces?.[word]?.here ?? []).map((x) => x.node));
    // an errand in another language reaches the page's words through the store's translation links
    if (lang !== 'en') for (const n of [...nodes]) for (const l of hyper.answer({ op: 'relations', id: n }).links ?? []) nodes.add(l.to);
    cache.set(key, nodes);
  }
  return cache.get(key);
}
export const same = (a, lang, b) => a === b || [...meanings(b, 'en')].some((n) => meanings(a, lang).has(n));

/** links: [{ text, href }] -> { pick: index | null, top: [..] } */
export function choose(goal, lang, links) {
  const marks = links.map((l) => { const words = wordsOf(l.text); return { words, label: words, where: pathWords(l.href, wordsOf) }; });
  const said = [...new Set(wordsOf(goal))];
  return rankLinks(links, marks, said, said.length, (a, b) => same(a, lang, b));
}
