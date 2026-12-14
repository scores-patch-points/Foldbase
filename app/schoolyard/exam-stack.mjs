// exam-stack.mjs: experiment 2, as written in stack-massive-PREREG.md. Model answers are kept on disk, so a run that is
// stopped carries on. SMALL=1 is a few cases, to see that it runs.
//
//   node app/schoolyard/exam-stack.mjs <results-dir>
import fs from 'node:fs';
import { HOME, DATA, LABELS, rng, shuffle, locales, probe, measures, typos } from './massive-items.mjs';
import { createLearner } from './traces.mjs';

const OUT = process.argv[2], SMALL = !!process.env.SMALL;
if (!OUT) { console.error('usage: exam-stack.mjs <results-dir>'); process.exit(2); }
const CACHE = `${HOME}/.foldbase/exams/runs/model-direct.jsonl`;
fs.mkdirSync(`${HOME}/.foldbase/exams/runs`, { recursive: true });
const ALL = Object.values(LABELS);

// ---- the model, asked directly; every answer kept -------------------------------------------------------------------
const cache = new Map();
try { for (const l of fs.readFileSync(CACHE, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); cache.set(x.key, x.got); } } catch { /* first run */ }
let calls = 0, failed = 0;
async function ask(sent, buttons) {
  const key = JSON.stringify([sent, buttons]);
  if (cache.has(key)) return cache.get(key);
  const prompt = `Someone asks, in any language and maybe misspelled:\n${sent}\n\nButtons:\n${buttons.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n${buttons.length + 1}. none of these\n\nWhich one does what they ask? Answer with only the number.`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, stream: false, options: { temperature: 0, num_predict: 4 } }), signal: AbortSignal.timeout(120000) })).json();
      const got = buttons[parseInt(r.response, 10) - 1] ?? null;
      calls++; cache.set(key, got); fs.appendFileSync(CACHE, JSON.stringify({ key, got }) + '\n');
      return got;
    } catch { /* try once more */ }
  }
  failed++; return null;
}

const byLocale = {};
for (const l of locales()) byLocale[l] = fs.readFileSync(`${DATA}/${l}.jsonl`, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => (x.partition === 'train' || x.partition === 'dev') && LABELS[x.intent]).map((x) => ({ p: x.partition, utt: x.utt, right: LABELS[x.intent], locale: l }));
const pageFor = (right, seed, present = true) => { const r = rng(seed); return shuffle(present ? [right, ...shuffle(ALL.filter((x) => x !== right), r).slice(0, 7)] : shuffle(ALL.filter((x) => x !== right), r).slice(0, 8), r); };

// ---- part A ----------------------------------------------------------------------------------------------------------
const KS = [1, 2, 3, 4, 5, 6, 8, 10, Infinity];
async function partA() {
  const order = shuffle(Object.values(byLocale).flat().filter((x) => x.p === 'train'), rng(20261215));
  const taught = SMALL ? 3000 : 100000, learner = createLearner();
  for (const x of order.slice(0, taught)) learner.learn(x.utt, x.right);
  const selection = order.slice(100000, SMALL ? 100040 : 101500).map((x, i) => { const present = i % 4 !== 3; return { sent: i % 2 ? typos(x.utt, i) : x.utt, want: present ? x.right : null, buttons: pageFor(x.right, i, present) }; });
  const cases = SMALL ? probe().slice(0, 40) : probe();
  const read = async (x) => { const rank = learner.rank(x.sent), alone = x.buttons.includes(rank[0]) ? rank[0] : null; return { ...x, rank, alone, model: alone ? null : await ask(x.sent, x.buttons) }; };
  const press = (x, k) => x.alone ?? (x.model && (k === Infinity || (x.rank.indexOf(x.model) >= 0 && x.rank.indexOf(x.model) < k)) ? x.model : null);
  const picked = []; for (const x of selection) picked.push(await read(x));
  const net = (k) => picked.reduce((n, x) => { const got = press(x, k); return n + (got ? (got === x.want ? 1 : -1) : 0); }, 0);
  const k = KS.reduce((best, c) => (net(c) > net(best) ? c : best), KS[0]);
  console.log(`A: k chosen on ${picked.length} untaught lessons: ${k} (right minus wrong: ${KS.map((c) => `${c === Infinity ? 'any' : c}:${net(c)}`).join(' ')})`);
  const rows = []; for (const x of cases) rows.push(await read(x));
  const table = [];
  const line = (name, got) => { const r = rows.map((x) => ({ ...x, got: got(x) })); const all = measures(r), c = measures(r.filter((x) => !x.typo)), t = measures(r.filter((x) => x.typo)); table.push({ name, all, clean: c, typo: t }); console.log(`A: ${name.padEnd(30)} found ${all.found.toFixed(3)} (clean ${c.found.toFixed(3)}, typos ${t.found.toFixed(3)})  wrong ${all.wrong.toFixed(3)}  held ${all.held.toFixed(3)}`); };
  line('learner alone', (x) => x.alone);
  for (const c of KS) line(`with model, top ${c === Infinity ? 'any' : c}${c === k ? '  <- chosen' : ''}`, (x) => press(x, c));
  fs.writeFileSync(`${OUT}/massive-stack-cases.jsonl`, rows.map((x) => { const got = press(x, k); return JSON.stringify({ locale: x.locale, id: x.id, typo: x.typo, sent: x.sent, want: x.want, alone: x.alone, learnerTop3: x.rank.slice(0, 3), model: x.model, got, verdict: got === x.want ? 'right' : got ? 'wrong' : 'missed' }); }).join('\n') + '\n');
  fs.writeFileSync(`${OUT}/massive-stack-table.json`, JSON.stringify({ label: 'DEV', k: k === Infinity ? 'any' : k, table }, null, 1) + '\n');
}

// ---- part B ----------------------------------------------------------------------------------------------------------
async function partB() {
  const curves = {};
  for (const lang of ['es-ES', 'sw-KE']) {
    const lessons = shuffle(byLocale[lang].filter((x) => x.p === 'train'), rng(31)).slice(0, SMALL ? 20 : 1000);
    const dev = byLocale[lang].filter((x) => x.p === 'dev').slice(0, SMALL ? 40 : undefined).map((x, i) => ({ ...x, buttons: pageFor(x.right, i + 5) }));
    const arms = { 'A learner only': createLearner(), 'B learner then model': createLearner(), 'C model then learner': createLearner(), 'T told the answer': createLearner() };
    const reached = Object.fromEntries(Object.keys(arms).map((a) => [a, 0])), marks = SMALL ? [10, 20] : [100, 300, 1000];
    for (const [i, x] of lessons.entries()) {
      const buttons = pageFor(x.right, 1000 + i);
      for (const [name, learner] of Object.entries(arms)) {
        if (name[0] === 'T') { learner.learn(x.utt, x.right); continue; }
        const ranked = learner.rank(x.utt).filter((b) => buttons.includes(b));
        const own = [...ranked, ...shuffle(buttons.filter((b) => !ranked.includes(b)), rng(5000 + i))];
        const tries = [];
        const add = (b) => { if (b && tries.length < 3 && !tries.includes(b)) tries.push(b); };
        if (name[0] === 'A') own.forEach(add);
        else if (name[0] === 'B') { add(ranked[0]); if (tries[0] !== x.right) add(await ask(x.utt, buttons)); own.forEach(add); }
        else { add(await ask(x.utt, buttons)); own.forEach(add); }
        if (tries.includes(x.right)) { reached[name]++; learner.learn(x.utt, x.right); }
      }
      if (marks.includes(i + 1)) {
        for (const [name, learner] of Object.entries(arms)) {
          const found = dev.filter((d) => learner.read(d.utt, d.buttons).got === d.right).length / dev.length;
          ((curves[lang] ??= {})[name] ??= []).push({ lessons: i + 1, found, taught: name[0] === 'T' ? i + 1 : learner.lessons, within3: name[0] === 'T' ? 1 : reached[name] / (i + 1) });
        }
        console.log(`B: ${lang} after ${i + 1}: ${Object.keys(arms).map((a) => `${a.slice(0, 1)} ${(100 * curves[lang][a].at(-1).found).toFixed(1)}%`).join('  ')}  | got right within 3 tries: ${['A', 'B', 'C'].map((k) => { const a = Object.keys(arms).find((n) => n[0] === k); return `${k} ${(100 * curves[lang][a].at(-1).within3).toFixed(0)}%`; }).join(' ')}`);
        fs.writeFileSync(`${OUT}/massive-feedback-curves.json`, JSON.stringify({ label: 'DEV', curves }, null, 1) + '\n');
      }
    }
  }
}

await partA();
await partB();
console.log(`done: ${calls} model calls, ${failed} failed`);
