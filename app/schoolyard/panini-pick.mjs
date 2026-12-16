// panini-pick.mjs: the no-model picker, reading the errand through the reader's door (readDocument, written to pharos)
// and matching on its marks. What the errand is ABOUT (its nominal and adjective nodes, with the role the arc gives them)
// is matched first; its verb only breaks ties. A link that matches the verb alone is not pressed: it asks.
import { home } from './env.mjs';
import os from 'node:os';
import { pathWords, rankLinks } from './link-rank.mjs';
import { wordsOf, same } from './nomodel.mjs';

const Z = `${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native`;
process.env.KHORA_PRIORS_DIR ||= `${os.homedir()}/nexus/priors-data/janus`;
process.env.KHORA_JANUS_HOME ||= `${os.homedir()}/nexus/janus`;
const { readDocument, rowsOfFor } = await import(`${Z}/reading.js`);

const ABOUT = new Set(['NOUN', 'PROPN', 'ADJ', 'NUM']);
const low = (s) => String(s).toLocaleLowerCase();
export async function readErrand(goal, lang) {
  const r = await readDocument(goal, { language: lang, rows: true });
  const about = [], acts = [], roles = [];
  for (const s of r.eot ?? []) {
    const byKey = new Map(s.meaning.nodes.map((n) => [n.key, n]));
    for (const n of s.meaning.nodes) {
      if (ABOUT.has(n.upos)) about.push(low(n.lemma));
      else if (n.upos === 'VERB') acts.push(low(n.lemma));
    }
    for (const a of s.meaning.arcs) if (a.karaka) roles.push(`${a.karaka}:${byKey.get(a.to)?.lemma ?? '?'}`);
  }
  return { about, acts, roles, gaps: (r.gaps ?? []).map((g) => g.gap) };
}

const parsers = new Map();
const seen = new Map();   // a label read once: pages repeat them by the thousand
async function lemmasOf(text) {
  if (seen.has(text)) return seen.get(text);
  if (!parsers.has('eng')) parsers.set('eng', await rowsOfFor('eng'));
  const out = [parsers.get('eng').rowsOf(text)].flat(3).filter(Boolean).map((r) => low(r.lemma));
  seen.set(text, out);
  return out;
}

export async function choose(goal, lang, links) {
  const read = await readErrand(goal, lang);
  const marks = [];
  for (const l of links) {
    const words = wordsOf(l.text);
    marks.push({ words, label: [...new Set([...words, ...(l.text ? await lemmasOf(l.text) : [])])], where: pathWords(l.href, wordsOf) });
  }
  return { ...rankLinks(links, marks, [...read.about, ...read.acts], read.about.length, (a, b) => same(a, lang, b)), read };
}
