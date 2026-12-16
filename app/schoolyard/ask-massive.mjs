// ask-massive.mjs: experiment 3, as written in ask-massive-PREREG.md.
//   node app/schoolyard/ask-massive.mjs <results-dir>
import fs from 'node:fs';
import { HOME, DATA, LABELS, rng, shuffle, locales, probe, measures } from './massive-items.mjs';
import { createLearner } from './traces.mjs';
import { cutFor, decide } from './unsure.mjs';

const OUT = process.argv[2];
if (!OUT) { console.error('usage: ask-massive.mjs <results-dir>'); process.exit(2); }
const ALL = Object.values(LABELS), CACHE = `${HOME}/.foldbase/exams/runs/model-direct.jsonl`;
const cache = new Map();
try { for (const l of fs.readFileSync(CACHE, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); cache.set(x.key, x.got); } } catch { /* none kept yet */ }
async function model(sent, buttons) {   // the same words as experiment 2, so its answers are reused
  const key = JSON.stringify([sent, buttons]);
  if (cache.has(key)) return cache.get(key);
  const prompt = `Someone asks, in any language and maybe misspelled:\n${sent}\n\nButtons:\n${buttons.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n${buttons.length + 1}. none of these\n\nWhich one does what they ask? Answer with only the number.`;
  const r = await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, stream: false, options: { temperature: 0, num_predict: 4 } }), signal: AbortSignal.timeout(120000) })).json();
  const got = buttons[parseInt(r.response, 10) - 1] ?? null;
  cache.set(key, got); fs.appendFileSync(CACHE, JSON.stringify({ key, got }) + '\n');
  return got;
}

const byLocale = {};
for (const l of locales()) byLocale[l] = fs.readFileSync(`${DATA}/${l}.jsonl`, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => (x.partition === 'train' || x.partition === 'dev') && LABELS[x.intent]).map((x) => ({ p: x.partition, utt: x.utt, right: LABELS[x.intent] }));
const pct = (x) => `${(100 * x).toFixed(1)}%`;

// ---- part A ----------------------------------------------------------------------------------------------------------
const order = shuffle(Object.values(byLocale).flat().filter((x) => x.p === 'train'), rng(20261215)), learner = createLearner();
for (const x of order.slice(0, 100000)) learner.learn(x.utt, x.right);
const cut = cutFor(order.slice(101500, 104500).map((x) => { const j = learner.judge(x.utt); return { margin: j.margin, right: j.order[0] === x.right }; }));
const cases = probe();
const rows = [];
for (const x of cases) {
  const plain = decide(learner, cut, x.sent, x.buttons);
  const withModel = plain.ask ? decide(learner, cut, x.sent, x.buttons, await model(x.sent, x.buttons)) : plain;
  rows.push({ ...x, plain, withModel });
}
const share = rows.filter((x) => x.plain.ask).length / rows.length;
const table = [];
const line = (name, gotOf, askedOf) => {
  const r = rows.map((x, i) => ({ ...x, got: gotOf(x, i) })), all = measures(r);
  const row = { name, asked: rows.filter((x, i) => askedOf(x, i)).length / rows.length, all, clean: measures(r.filter((x) => !x.typo)), typo: measures(r.filter((x) => x.typo)) };
  table.push(row);
  console.log(`A: ${name.padEnd(44)} asked ${pct(row.asked).padStart(6)}  found ${pct(all.found)} (typos ${pct(row.typo.found)})  wrong ${pct(all.wrong)}  held ${pct(all.held)}`);
};
const answer = (x, offered) => (x.want && offered.includes(x.want) ? x.want : null);
const alone = (x) => (x.buttons.includes(x.plain.means) ? x.plain.means : null);
console.log(`A: the cut is at a margin of ${cut.toFixed(4)}`);
line('never asks', alone, () => false);
line('asks when unsure: its own three', (x) => (x.plain.ask ? answer(x, x.plain.offered) : x.plain.got), (x) => x.plain.ask);
line('asks when unsure: two and the model\'s', (x) => (x.withModel.ask ? answer(x, x.withModel.offered) : x.withModel.got), (x) => x.withModel.ask);
const atRandom = new Set(shuffle(rows.map((_x, i) => i), rng(99)).slice(0, Math.round(share * rows.length)));
line('asks the same share at random', (x, i) => (atRandom.has(i) ? answer(x, learner.rank(x.sent).filter((b) => x.buttons.includes(b)).slice(0, 3)) : alone(x)), (_x, i) => atRandom.has(i));
const said = rows.filter((x) => x.plain.ask);
console.log(`A: of ${said.length} questions, the answer was "none of these" ${pct(said.filter((x) => !answer(x, x.plain.offered)).length / said.length)} of the time`);
fs.writeFileSync(`${OUT}/massive-ask-table.json`, JSON.stringify({ label: 'DEV', cut, table }, null, 1) + '\n');
fs.writeFileSync(`${OUT}/massive-ask-cases.jsonl`, rows.map((x) => { const got = x.plain.ask ? answer(x, x.plain.offered) : x.plain.got; return JSON.stringify({ locale: x.locale, id: x.id, typo: x.typo, sent: x.sent, want: x.want, asked: x.plain.ask, offered: x.plain.offered, got, verdict: got === x.want ? 'right' : got ? 'wrong' : 'missed' }); }).join('\n') + '\n');

// ---- part B ----------------------------------------------------------------------------------------------------------
const curves = {};
for (const lang of ['es-ES', 'sw-KE']) {
  const stream = shuffle(byLocale[lang].filter((x) => x.p === 'train'), rng(41)).slice(0, 3000);
  const dev = byLocale[lang].filter((x) => x.p === 'dev');
  const right = (l) => dev.filter((d) => l.rank(d.utt)[0] === d.right).length / dev.length;
  const asker = createLearner(), record = [], askedAt = [], sureWrong = [];
  let asks = 0, at = Infinity;
  for (const [i, x] of stream.entries()) {
    const j = asker.judge(x.utt), known = j.order.length > 0, asking = !known || j.margin < at, ok = j.order[0] === x.right;
    if (known) record.push({ margin: j.margin, right: ok });
    if (asking) { asks++; asker.learn(x.utt, x.right); } else if (ok) asker.learn(x.utt, x.right);
    askedAt.push(asking); sureWrong.push(!asking && !ok);
    if ((i + 1) % 25 === 0) at = cutFor(record.slice(-1000));
    if ([300, 1000, 3000].includes(i + 1)) {
      const told = createLearner(); for (const y of stream.slice(0, asks)) told.learn(y.utt, y.right);
      const last = askedAt.slice(-100).filter(Boolean).length / 100, sure = askedAt.slice(-100).filter((a) => !a).length;
      const row = { requests: i + 1, asks, askedLast100: last, wrongWhenSure: sure ? sureWrong.slice(-100).filter(Boolean).length / sure : 0, found: right(asker), told: right(told) };
      (curves[lang] ??= []).push(row);
      console.log(`B: ${lang} after ${String(row.requests).padStart(4)} requests: asked ${String(asks).padStart(4)} times (${pct(last)} of the last 100), wrong when sure ${pct(row.wrongWhenSure)}; first guess right ${pct(row.found)}, told the same number ${pct(row.told)}`);
    }
  }
}
fs.writeFileSync(`${OUT}/massive-ask-curves.json`, JSON.stringify({ label: 'DEV', curves }, null, 1) + '\n');
