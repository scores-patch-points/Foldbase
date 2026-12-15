// slot-reader2.mjs: round 2 (slot-PREREG-2.md). The Pāṇini role reader gives the marks, a slot word is tied to a request
// word only by a witness (same lemma, or one hyperlexicon node), a local embedder only NOMINATES, Penelope judges, and
// every step is one entry in the shared pharos log. node slot-reader2.mjs <cases.json> [...] (prints round 2, then round 3 with mined witnesses)
// Typed gaps: the hyperlexicon holds forms and translations but no gloss and no synonym link; no web search door was
// found on this machine, so nothing is looked up online.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const HOME = os.homedir();
const AT = {
  zenodotus: path.join(HOME, 'Downloads/workspace/Zenodotus'),
  priors: path.join(HOME, 'nexus/priors-data/janus'),
  penelope: path.join(HOME, 'Documents/khora-cast/penelope'),
  pharos: path.join(HOME, 'Downloads/workspace/pharos'),
  hyperlexicon: path.join(HOME, 'Downloads/workspace/fold-live/janus/native/organs/hyperlexicon/bin.mjs'),
  store: path.join(HOME, 'hyperlexicon/v2'),
};
for (const [name, at] of Object.entries(AT)) if (!fs.existsSync(at)) throw new Error(`${name}_absent: ${at}`);
process.env.KHORA_PRIORS_DIR = AT.priors;

const { rowsOfWithPaniniRoles } = await import(path.join(AT.zenodotus, 'native/reading.js'));
const parser = await rowsOfWithPaniniRoles('eng', { wiktionary: false });
if (parser.gap || parser.paniniGap) throw new Error(`reader gap: ${JSON.stringify(parser.gap ?? parser.paniniGap)}`);
const { openHyperlexiconBin } = await import(AT.hyperlexicon);
const hyper = openHyperlexiconBin(AT.store);
const penelope = await import(path.join(AT.penelope, 'organs/equivalence.mjs'));
const pharos = await import(path.join(AT.pharos, 'lib/pharos.mjs'));
const log = pharos.open('default', { writer: 'schoolyard-slot' });
const KINDS = { 'slot-reading': 'SEG·Figure', 'slot-nomination': 'SIG·Figure', 'slot-witness': 'CON·Figure', 'slot-verdict': 'EVA·Figure' };
for (const [name, cell] of Object.entries(KINDS)) {
  if (!pharos.hasKind(log, name)) pharos.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
}
const put = (kind, addr, body, of = []) => pharos.weave(log, { cell: KINDS[kind], kind, addr, body, of }).id;

const ladder = penelope.declareLadder({ rungs: ['takes-a-day', 'time-of-an-act', 'time-of-this-act', 'page-answers'], by: 'claude (draft, unratified)', why: 'each rung asks one more whole of the slot' });
const CONTENT = new Set(['NOUN', 'PROPN', 'VERB', 'ADJ']);
const NOMINAL = new Set(['NOUN', 'PROPN', 'VERB']);
const lower = (s) => String(s).toLocaleLowerCase('en');
const read = (text) => (text ? [parser.rowsOf(text)].flat(3).filter(Boolean) : []);
const words = (rows, keep) => rows.filter((r) => keep.has(r.upos)).map((r) => ({ lemma: lower(r.lemma), form: lower(r.form), role: r.karaka ?? null }));
const negated = (rows) => rows.some((r) => String(r.feats ?? '').includes('Polarity=Neg'));

const nodeCache = new Map();
const nodes = (surface) => {
  if (!nodeCache.has(surface)) nodeCache.set(surface, (hyper.answer({ op: 'names', surfaces: [surface], lang: 'en' }).surfaces?.[surface]?.here ?? []).map((x) => x.node));
  return nodeCache.get(surface);
};
function witness(a, b) {
  if (a.lemma === b.lemma) return { by: 'same-lemma' };
  const mine = new Set([...nodes(a.lemma), ...nodes(a.form)]);
  const node = [...nodes(b.lemma), ...nodes(b.form)].find((n) => mine.has(n));
  if (node) return { by: 'hyperlexicon-node', node };
  const found = mined.get(`${a.lemma} ${b.lemma}`);
  return found ? { by: found.link, sentence: found.sentence, file: found.file } : null;
}

// ── round 3 (slot-PREREG-3.md): sentences of Zenodotus that LINK two words, by the reader's arcs ──────────────────────
const mined = new Map();
const CAP = 40; // sentences read per pair: typed, a declared gap
const sentenceCut = new Intl.Segmenter('en', { granularity: 'sentence' });
const wordCut = new Intl.Segmenter('en', { granularity: 'word' });
const tokens = (text) => new Set([...wordCut.segment(text)].filter((x) => x.isWordLike).map((x) => lower(x.segment)));

function linked(rows, a, b) {
  const is = (r, w) => [lower(r.lemma), lower(r.form)].some((x) => x === w.lemma || x === w.form);
  // ids restart at each sentence the reader cuts, so a head is looked up inside its own sentence
  const up = new Map();
  let ids = new Map(), group = [], last = 0;
  const close = () => { for (const r of group) up.set(r, ids.get(r.head)); ids = new Map(); group = []; };
  for (const r of rows) { if (r.id <= last) close(); ids.set(r.id, r); group.push(r); last = r.id; }
  close();
  const headOf = (r) => up.get(r);
  // a word, or the noun "date" that carries it ("date of birth")
  const carries = (r, w) => is(r, w) || (lower(r.lemma) === 'date' && rows.some((c) => headOf(c) === r && (c.deprel === 'nmod' || c.deprel === 'compound') && is(c, w)));
  for (const r of rows) {
    const h = headOf(r);
    if (!h) continue;
    if (r.deprel === 'appos' && ((carries(r, a) && carries(h, b)) || (carries(r, b) && carries(h, a)))) return 'appos';
    if (r.deprel.startsWith('nsubj') && rows.some((c) => headOf(c) === h && c.deprel === 'cop') && !negated(rows)
      && ((is(r, a) && is(h, b)) || (is(r, b) && is(h, a)))) return 'copula';
  }
  return null;
}

function mine(pairs) {
  const found = new Map(pairs.map((p) => [p.key, []]));
  const root = AT.zenodotus;
  let files = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.isFile() && e.name.endsWith('.txt')) {
        files += 1;
        if (files % 1000 === 0) console.log(`  searched ${files} files, ${new Date().toISOString().slice(11, 19)}`);
        const text = fs.readFileSync(at, 'utf8'), low = lower(text);
        const here = pairs.filter((p) => [p.a.lemma, p.a.form].some((x) => low.includes(x)) && [p.b.lemma, p.b.form].some((x) => low.includes(x)));
        if (!here.length) continue;
        // hard-wrapped books: a single line break is a space, a blank line stays a break
        for (const block of text.split('\n\n')) { // regex-ok: paragraph breaks of a file format
          const b = lower(block);
          const near = here.filter((p) => (b.includes(p.a.lemma) || b.includes(p.a.form)) && (b.includes(p.b.lemma) || b.includes(p.b.form)));
          if (!near.length) continue;
          // the segmenter slows badly on a very long string, so a long block is cut in slices (a sentence on a seam is lost)
          const flat = block.split('\n').join(' ');
          const slices = Array.from({ length: Math.ceil(flat.length / 4000) }, (_, k) => flat.slice(k * 4000, (k + 1) * 4000));
          for (const { segment } of slices.flatMap((x) => [...sentenceCut.segment(x)])) {
            const t = tokens(segment);
            for (const p of near) if ((t.has(p.a.lemma) || t.has(p.a.form)) && (t.has(p.b.lemma) || t.has(p.b.form))) {
              const list = found.get(p.key);
              list.push({ sentence: segment.trim(), file: path.relative(root, at) });
              if (list.length > CAP * 4) { list.sort((x, y) => x.sentence.length - y.sentence.length); list.length = CAP; }
            }
          }
        }
      }
    }
  };
  for (const d of fs.readdirSync(root)) if (d[0] >= '0' && d[0] <= '9') walk(path.join(root, d));
  let read_ = 0, together = 0;
  for (const p of pairs) {
    const list = found.get(p.key).sort((x, y) => x.sentence.length - y.sentence.length).slice(0, CAP);
    if (list.length) together += 1;
    for (const c of list) {
      read_ += 1;
      const link = linked(read(c.sentence), p.a, p.b);
      if (link) {
        mined.set(p.key, { link, ...c });
        put('slot-witness', `pair:${p.a.lemma}:${p.b.lemma}`, { slot: p.a.lemma, request: p.b.lemma, by: link, sentence: c.sentence, file: c.file });
        break;
      }
    }
  }
  console.log(`mined: ${files} files, ${pairs.length} pairs, ${together} found together, ${read_} sentences read, ${mined.size} linked`);
  for (const [k, w] of mined) console.log(`  ${k} [${w.link}] ${w.file}: ${w.sentence.slice(0, 160)}`);
}

function pairsOf(cases) {
  const pairs = new Map();
  for (const c of cases) {
    const asked = words(read(c.request), CONTENT);
    for (const slot of c.slots) for (const a of nearest(slot, c).named) for (const b of asked) {
      if (!witness(a, b)) pairs.set(`${a.lemma} ${b.lemma}`, { key: `${a.lemma} ${b.lemma}`, a, b });
    }
  }
  return [...pairs.values()];
}

const vectors = new Map();
async function vector(word) {
  if (!vectors.has(word)) {
    const r = await fetch('http://127.0.0.1:11434/api/embed', { method: 'POST', body: JSON.stringify({ model: 'nomic-embed-text', input: [word] }) });
    const v = (await r.json()).embeddings[0];
    const n = Math.hypot(...v);
    vectors.set(word, v.map((x) => x / n));
  }
  return vectors.get(word);
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

function nearest(slot, form) {
  for (const [whole, text] of [['label', slot.label], ['section', slot.section]]) {
    const rows = read(text), named = words(rows, CONTENT).filter((w) => w.lemma !== 'date');
    if (named.length) return { whole, named, all: true, negated: negated(rows) };
  }
  const rows = [...read(form.window), ...read(form.button)];
  return { whole: 'window', named: words(rows, NOMINAL), all: false, negated: negated(rows) };
}

async function judgeForm(id, request, form) {
  const asked = words(read(request), CONTENT);
  const reading = put('slot-reading', `case:${id}`, { request, asked, form });
  const said = (value) => (value ? { verdict4: { value } } : { verdict4: { unsaid: true } });
  const slots = [];
  for (const [i, slot] of form.slots.entries()) {
    const near = nearest(slot, form);
    const ties = [];
    for (const mine of near.named) {
      let tie = null;
      for (const theirs of asked) {
        const w = witness(mine, theirs);
        if (w) { tie = { slot: mine.lemma, request: theirs.lemma, ...w }; break; }
      }
      if (tie) ties.push({ ...tie, id: put('slot-witness', `case:${id}:slot:${i}`, tie, [reading]) });
      else if (asked.length) {
        // nomination only: what to look up next, never a verdict
        const v = await vector(mine.lemma);
        const ranked = [];
        for (const theirs of asked) ranked.push({ request: theirs.lemma, near: dot(v, await vector(theirs.lemma)) });
        ranked.sort((a, b) => b.near - a.near);
        put('slot-nomination', `case:${id}:slot:${i}`, { slot: mine.lemma, nominated: ranked[0].request, giver: 'model:nomic-embed-text', witnessed: false }, [reading]);
      }
    }
    const confirms = ties.length > 0 && !near.negated;
    const stops = {
      'takes-a-day': said('is'),
      'time-of-an-act': said(confirms ? 'is' : null),
      'time-of-this-act': said(confirms && (!near.all || ties.length === near.named.length) ? 'is' : null),
      'page-answers': said(null),
    };
    const j = penelope.judge({ pid: `${id}|slot ${i}`, ladder, stops });
    slots.push({ i, label: slot.label, whole: near.whole, ties: ties.map(({ id: _, ...t }) => t), negated: near.negated, sameUpTo: j.sameUpTo, differentFrom: j.differentFrom });
  }
  const mine = slots.filter((s) => s.sameUpTo === 'time-of-this-act');
  const oneConfirmed = mine.length === 1 ? mine[0].i : 'ask';
  const strict = mine.length === 1 && slots.every((s) => s === mine[0] || s.differentFrom) ? mine[0].i : 'ask';
  put('slot-verdict', `case:${id}`, { oneConfirmed, strict, slots, gaps: ['no_web_door', 'no_gloss', 'no_synonym_link'] }, [reading]);
  return { oneConfirmed, strict, slots };
}

const files = process.argv.slice(2);
const loaded = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const arms = [['round2', () => {}], ['round3', () => mine(pairsOf(loaded.flat()))]];
for (const [round, prepare] of arms) {
  prepare();
  for (const [n, file] of files.entries()) {
  const rows = [];
  for (const c of loaded[n]) {
    const r = await judgeForm(c.id, c.request, c);
    const mark = (w) => (w === c.gold ? 'right' : w === 'ask' ? 'needless ask' : 'wrong write');
    rows.push({ id: c.id, request: c.request, gold: c.gold, ...r, marks: { strict: mark(r.strict), oneConfirmed: mark(r.oneConfirmed) } });
  }
  const count = (arm) => ['right', 'wrong write', 'needless ask'].map((m) => `${m} ${rows.filter((r) => r.marks[arm] === m).length}`).join(', ');
  console.log(`${round} ${path.basename(file)} n=${rows.length}\n  one-confirmed: ${count('oneConfirmed')}\n  strict: ${count('strict')}`);
  for (const r of rows) {
    const ties = r.slots.flatMap((s) => s.ties.map((t) => `${s.label}: ${t.slot}~${t.request} (${t.by})${s.negated ? ' NEGATED' : ''}`));
    console.log(`  ${r.id} gold ${r.gold} got ${r.oneConfirmed} [${r.marks.oneConfirmed}] ${ties.join('; ')}`);
  }
  const out = new URL('./failures/2026-12-14/slot-results-3.jsonl', import.meta.url);
  for (const r of rows) fs.appendFileSync(out, `${JSON.stringify({ round, file: path.basename(file), ...r, at: new Date().toISOString() })}\n`);
}
}
