// exam-buttons.mjs: exam 4, as written in exam-buttons-PREREG.md.   node app/schoolyard/exam-buttons.mjs <results-dir>
import fs from 'node:fs';
import { HOME, DATA, LABELS, rng, shuffle, locales, probe, measures } from './massive-items.mjs';
import { createLearner } from './traces.mjs';

const OUT = process.argv[2];
if (!OUT) { console.error('usage: exam-buttons.mjs <results-dir>'); process.exit(2); }
const INTENTS = Object.keys(LABELS), EN = Object.values(LABELS);
const TONGUES = JSON.parse(fs.readFileSync(new URL('./massive-labels-tongues.json', import.meta.url), 'utf8'));
const words = { en: EN, ...Object.fromEntries(Object.entries(TONGUES).filter(([k]) => k !== 'note')) };
const worded = (label, lang) => words[lang][EN.indexOf(label)];   // the same button, written in another language

const train = locales().flatMap((l) => fs.readFileSync(`${DATA}/${l}.jsonl`, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.partition === 'train' && LABELS[x.intent]).map((x) => [x.utt, LABELS[x.intent]]));
const learner = createLearner();
for (const [u, b] of shuffle(train, rng(20261215)).slice(0, 100000)) learner.learn(u, b);
const cases = probe(), table = [], kept = [];
const pct = (x) => `${(100 * x).toFixed(1)}%`;

for (const lang of Object.keys(words)) {
  const readings = new Map(words[lang].map((w) => { const j = learner.judge(w); return [w, { as: j.order[0] || null, margin: j.margin }]; }));
  const labelsRight = words[lang].filter((w, i) => readings.get(w).as === EN[i]).length;
  const rows = cases.map((x) => {
    const want = x.want && worded(x.want, lang), buttons = x.buttons.map((b) => worded(b, lang));
    const order = learner.judge(x.sent).order, place = (w) => { const i = order.indexOf(readings.get(w).as); return i < 0 ? Infinity : i; };
    const ranked = [...buttons].sort((a, b) => place(a) - place(b) || readings.get(b).margin - readings.get(a).margin);
    const got = order.length && place(ranked[0]) === 0 ? ranked[0] : null;
    return { locale: x.locale, id: x.id, typo: x.typo, sent: x.sent, want, got, offered: ranked.slice(0, 3) };
  });
  const all = measures(rows), there = rows.filter((x) => x.want);
  const row = { buttons: lang, labelsReadRight: `${labelsRight}/${EN.length}`, found: all.found, wrong: all.wrong, held: all.held, inThree: there.filter((x) => x.offered.includes(x.want)).length / there.length, clean: measures(rows.filter((x) => !x.typo)).found, typo: measures(rows.filter((x) => x.typo)).found };
  table.push(row);
  console.log(`read both   buttons ${lang}: names read right ${row.labelsReadRight}  found ${pct(row.found)}  wrong ${pct(row.wrong)}  held ${pct(row.held)}  in its three ${pct(row.inThree)}`);
  kept.push(...rows.filter((x) => x.got !== x.want).map((x) => ({ reader: 'read both', buttons: lang, ...x })));
}

// ---- the model, asked directly -----------------------------------------------------------------------------------------
const present = shuffle(cases.filter((x) => x.want), rng(5)).slice(0, 150), absent = shuffle(cases.filter((x) => !x.want), rng(6)).slice(0, 50);
for (const lang of ['en', 'es', 'zh', 'ar', 'hi']) {
  const rows = [];
  for (const x of [...present, ...absent]) {
    const want = x.want && worded(x.want, lang), buttons = x.buttons.map((b) => worded(b, lang));
    const prompt = `Someone asks, in any language and maybe misspelled:\n${x.sent}\n\nButtons:\n${buttons.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n${buttons.length + 1}. none of these\n\nWhich one does what they ask? Answer with only the number.`;
    const r = await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, stream: false, options: { temperature: 0, num_predict: 4 } }), signal: AbortSignal.timeout(120000) })).json();
    rows.push({ locale: x.locale, id: x.id, typo: x.typo, sent: x.sent, want, got: buttons[parseInt(r.response, 10) - 1] ?? null });
  }
  const m = measures(rows);
  table.push({ reader: 'model', buttons: lang, found: m.found, wrong: m.wrong, held: m.held, n: rows.length });
  console.log(`model       buttons ${lang}: found ${pct(m.found)}  wrong ${pct(m.wrong)}  held ${pct(m.held)}   (${rows.length} sampled)`);
  kept.push(...rows.filter((x) => x.got !== x.want).map((x) => ({ reader: 'model', buttons: lang, ...x })));
}
fs.writeFileSync(`${OUT}/massive-buttons-table.json`, JSON.stringify({ label: 'DEV', table }, null, 1) + '\n');
fs.writeFileSync(`${OUT}/massive-buttons-wrong.jsonl`, kept.map((x) => JSON.stringify(x)).join('\n') + '\n');
