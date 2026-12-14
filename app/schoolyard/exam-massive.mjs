// exam-massive.mjs: exam 1, as written in exam-massive-PREREG.md. Requests in 52 locales (Amazon MASSIVE 1.1, CC BY 4.0),
// a page of buttons, and two readers: the agent as it is (a small model reads), or the hyperlexicon alone.
// Every case is written down, right or wrong, and a run that is stopped carries on where it left off.
//
//   node app/schoolyard/exam-massive.mjs model|lexicon <results.jsonl> [--locales en-US,es-ES] [--report]
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOME = process.env.HOME;
const DATA = process.env.MASSIVE_DIR || `${HOME}/.foldbase/exams/massive-1.1/data/1.1/data`;
const LABELS = JSON.parse(fs.readFileSync(new URL('./massive-labels.json', import.meta.url), 'utf8'));
const SEED = 20261214, PER = 20, PRESENT = 15, PARTITION = 'dev';   // the test partition is sealed: there is no way to ask for it here

const [arm, out] = process.argv.slice(2);
const only = process.argv.includes('--locales') ? process.argv[process.argv.indexOf('--locales') + 1].split(',') : null;
if (!['model', 'lexicon'].includes(arm) || !out) { console.error('usage: exam-massive.mjs model|lexicon <results.jsonl>'); process.exit(2); }
if (!fs.existsSync(DATA)) { console.error(`MASSIVE is not at ${DATA}. It is at https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz (40 MB); unpack it there or set MASSIVE_DIR.`); process.exit(2); }

// ---- the items -------------------------------------------------------------------------------------------------------
const rng = (seed) => () => { let t = (seed += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffle = (list, r) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rowsOf = (locale) => fs.readFileSync(`${DATA}/${locale}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.partition === PARTITION);
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function typos(text, seed) {
  const r = rng(seed), g = [...graphemes.segment(text)].map((x) => x.segment);
  for (let k = Math.max(1, Math.round(g.length / 12)); k > 0; k--) {
    const at = g.map((c, i) => [c, i]).filter(([c, i]) => c.trim() && i + 1 < g.length && g[i + 1].trim()).map(([, i]) => i);
    if (!at.length) break;
    const i = at[Math.floor(r() * at.length)], how = Math.floor(r() * 3);
    if (how === 0) [g[i], g[i + 1]] = [g[i + 1], g[i]]; else if (how === 1) g.splice(i, 1); else g.splice(i, 0, g[i]);
  }
  return g.join('');
}
const locales = fs.readdirSync(DATA).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)).sort();
const ids = shuffle(rowsOf('en-US').filter((x) => x.intent !== 'general_quirky' && LABELS[x.intent]).map((x) => x.id), rng(SEED));
function itemsOf(locale) {
  const k = locales.indexOf(locale), byId = new Map(rowsOf(locale).map((x) => [x.id, x]));
  return ids.slice(k * PER, k * PER + PER).map((id, n) => {
    const row = byId.get(id), r = rng(SEED + Number(id)), present = n < PRESENT;
    const others = shuffle(Object.entries(LABELS).filter(([intent]) => intent !== row.intent).map(([, words]) => words), r).slice(0, present ? 7 : 8);
    return { id, intent: row.intent, utt: row.utt, want: present ? LABELS[row.intent] : null, buttons: shuffle(present ? [...others, LABELS[row.intent]] : others, r) };
  });
}

// ---- reader 1: the agent as it is ------------------------------------------------------------------------------------
function modelReader() {
  const { makeAgent } = require('../../desktop/drive-agent.cjs');
  const generate = async (model, prompt, tokens) => { const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }), signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`the model answered ${r.status}`); return String((await r.json()).response).trim(); };
  return async (goal, buttons) => {
    const cands = buttons.map((text, k) => ({ i: k + 1, role: 'button', text, aria: '', where: 'page', enabled: true }));
    let got = null, reading, error, clicks = 0;
    const box = (c) => ({ x: c.i, y: 0, text: c.text, aria: '', where: 'page' });
    const driver = {
      async find(text) { const c = cands.find((x) => x.text === text) || cands.find((x) => x.text.includes(text)); return c ? box(c) : null; },
      async candidates() { return cands; }, async boxOf(i) { return box(cands[i - 1]); },
      async click(at) { got = at.text; clicks++; }, async ground() { return String(clicks); },
      async host() { return 'exam.example'; }, async language() { return 'en'; },
    };
    const ask = async (model, prompt, { tokens = 8 } = {}) => { try { const a = await generate(model, prompt, tokens); if (tokens === 16) reading = a.split('\n')[0]; return a; } catch (e) { error = e.message; throw e; } };
    await makeAgent({ driver, smart: { ask }, attempts: 1, backoffMs: 1 }).pick(goal).catch(() => {});
    return { got, reading, error };
  };
}

// ---- reader 2: the hyperlexicon alone --------------------------------------------------------------------------------
async function lexiconReader() {
  const reader = process.env.HL_READER || `${HOME}/Downloads/workspace/fold-live/janus/native/organs/hyperlexicon/bin.mjs`, dir = process.env.HL_DIR || `${HOME}/hyperlexicon/v2`;
  if (!fs.existsSync(reader) || !fs.existsSync(dir)) { console.error(`the hyperlexicon is needed: its reader (janus native/organs/hyperlexicon/bin.mjs, HL_READER) and its store (HL_DIR). Looked at ${reader} and ${dir}.`); process.exit(2); }
  const { openHyperlexiconBin } = await import(reader);
  const hl = openHyperlexiconBin(dir);
  const breaker = new Intl.Segmenter(undefined, { granularity: 'word' });
  const words = (s) => [...breaker.segment(String(s).normalize('NFC'))].filter((x) => x.isWordLike).map((x) => x.segment.toLowerCase());
  const CODES = { zh: ['zh', 'cmn'], nb: ['nb', 'no'], fa: ['fa', 'fa-ira'] };
  const seen = new Map();
  const rows = (word, lang) => { const key = `${lang} ${word}`; if (!seen.has(key)) seen.set(key, hl.answer({ op: 'names', surfaces: [word], lang }).surfaces?.[word]?.here || []); return seen.get(key); };
  const meanings = (word, codes) => { const nodes = new Set(); for (const lang of codes) for (const x of rows(word, lang)) { nodes.add(x.node); for (const lemma of [x.of].flat().filter((v) => typeof v === 'string')) for (const y of rows(lemma, lang)) nodes.add(y.node); } return nodes; };
  const reach = new Map();   // an English button word: its own meanings and everything they are translated to
  const reachOf = (word) => { if (!reach.has(word)) { const all = meanings(word, ['en']); for (const n of [...all]) for (const l of hl.answer({ op: 'relations', id: n }).links || []) all.add(l.to); reach.set(word, all); } return reach.get(word); };
  const SKIP = new Set(['to', 'from', 'and', 'up', 'a']);
  return async (goal, buttons, locale) => {
    const sub = locale.split('-')[0], codes = CODES[sub] || [sub], said = words(goal);
    const known = said.map((w) => [w, meanings(w, codes)]), nodes = new Set(known.flatMap(([, n]) => [...n]));
    const scored = buttons.map((text) => { const mine = words(text).filter((w) => !SKIP.has(w) || words(text).length === 1); const hit = mine.filter((w) => [...reachOf(w)].some((n) => nodes.has(n))).length; return { text, hit, share: hit / Math.max(1, mine.length) }; })
      .sort((a, b) => b.share - a.share || b.hit - a.hit);
    const top = scored[0], tie = scored[1] && scored[1].share === top.share && scored[1].hit === top.hit;
    return { got: top.hit > 0 && !tie ? top.text : null, reading: `knew ${known.filter(([, n]) => n.size).length} of ${said.length} words; unknown: ${known.filter(([, n]) => !n.size).map(([w]) => w).join(' ')}` };
  };
}

// ---- run and report ---------------------------------------------------------------------------------------------------
function report(rows) {
  const share = (rs, test) => (rs.length ? rs.filter(test).length / rs.length : 0);
  const line = (name, rs) => {
    const there = rs.filter((x) => x.want), gone = rs.filter((x) => !x.want), found = share(there, (x) => x.got === x.want);
    const half = 1.96 * Math.sqrt((found * (1 - found)) / Math.max(1, there.length));
    console.log(`${name.padEnd(12)} found ${found.toFixed(3)} ±${half.toFixed(3)}   wrong ${share(rs, (x) => x.got && x.got !== x.want).toFixed(3)}   held back ${share(gone, (x) => !x.got).toFixed(3)}   n=${rs.length}`);
  };
  line('DEV clean', rows.filter((x) => !x.typo)); line('DEV typo', rows.filter((x) => x.typo));
  const by = locales.map((l) => [l, rows.filter((x) => x.locale === l && !x.typo && x.want)]).filter(([, rs]) => rs.length).map(([l, rs]) => [l, share(rs, (x) => x.got === x.want), share(rs, (x) => x.got && x.got !== x.want)]).sort((a, b) => a[1] - b[1]);
  console.log('by locale, clean (found/wrong), weakest first:\n  ' + by.map(([l, f, w]) => `${l} ${f.toFixed(2)}/${w.toFixed(2)}`).join('  '));
  console.log(`not above a random press (0.125): ${by.filter(([, f]) => f <= 0.125).map(([l]) => l).join(' ') || 'none'}`);
}

const have = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
if (!process.argv.includes('--report')) {
  const read = arm === 'model' ? modelReader() : await lexiconReader();
  const done = new Set(have.filter((x) => !x.error).map((x) => `${x.locale} ${x.id} ${x.typo}`));
  for (const locale of only || locales) {
    for (const item of itemsOf(locale)) for (const typo of [false, true]) {
      if (done.has(`${locale} ${item.id} ${typo}`)) continue;
      const sent = typo ? typos(item.utt, SEED + Number(item.id)) : item.utt;
      const { got, reading, error } = await read(sent, item.buttons, locale);
      const verdict = got === item.want ? 'right' : got === null ? 'missed' : 'wrong';
      const x = { arm, partition: PARTITION, locale, id: item.id, typo, sent, intent: item.intent, want: item.want, got, verdict, reading, ...(error ? { error } : {}), buttons: item.buttons };
      have.push(x); fs.appendFileSync(out, JSON.stringify(x) + '\n');
    }
    console.log(`${locale} done`);
  }
}
report(have);
