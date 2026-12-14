// massive-room.mjs: training on MASSIVE, watched. The learner (traces.mjs) takes lessons from the train partition and
// is probed on exam 1's dev cases, which it is never taught. The page shows each lesson, the curve, and what it got
// wrong; every wrong lesson and every wrong probe case is also written down.
//
//   node app/schoolyard/massive-room.mjs [port]     then open the address it prints
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { HOME, LABELS, rng, shuffle, rowsOf, locales, probe, measures } from './massive-items.mjs';
import { createLearner } from './traces.mjs';

const { conceptOf } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const PORT = Number(process.argv[2]) || 8912, TOTAL = 100000, MARKS = [0, 100, 300, 1000, 3000, 10000, 30000, 100000];
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const RUNS = `${HOME}/.foldbase/exams/runs`;
fs.mkdirSync(RUNS, { recursive: true });

console.log('reading MASSIVE…');
const PROBE = probe();
const LESSONS = shuffle(locales().flatMap((locale) => rowsOf(locale, 'train').filter((x) => LABELS[x.intent]).map((x) => ({ locale, utt: x.utt, intent: x.intent }))), rng(20261215)).slice(0, TOTAL);
const ALL = Object.values(LABELS);

// the other readers, on the same cases, for the lines on the chart
const earlier = (name) => {
  try {
    const rows = fs.readFileSync(here(`failures/2026-12-14/massive-dev-${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return rows.length >= PROBE.length ? { clean: measures(rows.filter((x) => !x.typo)), typo: measures(rows.filter((x) => x.typo)) } : null;
  } catch { return null; }
};

let learner, recall, state, run = 0, paused = false, speed = 'normal';
function reset() {
  run++;
  learner = createLearner(); recall = new Map();
  const log = `${RUNS}/${new Date().toISOString().split(':').join('-')}-lessons-wrong.jsonl`;
  state = { run, total: LESSONS.length, lessons: 0, phase: 'lessons', current: null, curve: [], byLocale: [], mistakes: [], log, wrongSoFar: 0, features: 0 };
  score();
}
/** the probe: the learner as it now is, on cases it has never been taught; nothing is learned from them */
function score() {
  const rows = PROBE.map((x) => ({ ...x, ...learner.read(x.sent, x.buttons) }));
  const kept = PROBE.map((x) => { const b = recall.get(conceptOf(x.sent)); return { ...x, got: b && x.buttons.includes(b) ? b : null }; });
  state.curve.push({ lessons: learner.lessons, clean: measures(rows.filter((x) => !x.typo)), typo: measures(rows.filter((x) => x.typo)), recall: measures(kept.filter((x) => !x.typo)) });
  state.byLocale = locales().map((l) => ({ locale: l, ...measures(rows.filter((x) => x.locale === l && !x.typo)) })).sort((a, b) => a.found - b.found);
  if (learner.lessons === LESSONS.length) {
    fs.writeFileSync(here('failures/2026-12-14/massive-train-probe-wrong.jsonl'), rows.filter((x) => x.got !== x.want).map((x) => JSON.stringify({ ...x, buttons: undefined, lessons: learner.lessons })).join('\n') + '\n');
    fs.writeFileSync(here('failures/2026-12-14/massive-train-curve.json'), JSON.stringify({ label: 'DEV', curve: state.curve, byLocale: state.byLocale }, null, 1) + '\n');
  }
}
function lesson() {
  const n = learner.lessons, row = LESSONS[n], right = LABELS[row.intent], r = rng(31 * n + 7);
  const page = shuffle([right, ...shuffle(ALL.filter((x) => x !== right), r).slice(0, 7)], r);
  const { got, means } = learner.read(row.utt, page);
  learner.learn(row.utt, right); recall.set(conceptOf(row.utt), right);
  state.current = { n: n + 1, locale: row.locale, sent: row.utt, buttons: page, got, means, want: right };
  if (got !== right) {
    const miss = state.current;
    state.wrongSoFar++; state.mistakes = [miss, ...state.mistakes].slice(0, 8);
    fs.appendFileSync(state.log, JSON.stringify({ n: miss.n, locale: miss.locale, sent: miss.sent, want: right, got, means }) + '\n');
  }
}
async function teach() {
  for (;;) {
    const mine = run, n = learner.lessons;
    if (paused || n >= LESSONS.length) { state.phase = n >= LESSONS.length ? 'done' : 'paused'; await new Promise((r) => setTimeout(r, 300)); continue; }
    state.phase = 'lessons';
    // slowly enough to watch at first, then more lessons between looks
    const size = speed === 'watch' || n < 20 ? 1 : speed === 'fast' ? 2000 : n < 300 ? 10 : n < 3000 ? 100 : 1000;
    const next = MARKS.find((m) => m > n) || LESSONS.length;
    for (let i = Math.min(size, next - n); i > 0; i--) lesson();
    if (MARKS.includes(learner.lessons)) score();
    state.lessons = learner.lessons; state.features = learner.size;
    await new Promise((r) => setTimeout(r, speed === 'watch' || n < 20 ? 900 : 300));
    if (mine !== run) continue;
  }
}

const server = http.createServer((req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }); res.end(text); };
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'not here');
  const url = new URL(req.url, 'http://room'), path = url.pathname;
  if (req.method === 'GET' && path === '/') return send(200, 'text/html', fs.readFileSync(here('massive-room.html'), 'utf8'));
  if (req.method === 'GET' && path === '/state') return send(200, 'application/json', JSON.stringify({ ...state, paused, speed, refs: { random: 0.125, lexicon: earlier('lexicon'), model: earlier('model') } }));
  if (req.method === 'POST' && path === '/control') {
    if (req.headers['x-room'] !== '1') return send(403, 'text/plain', 'not from the room');
    const what = url.searchParams.get('do');
    if (what === 'restart') { paused = false; reset(); } else if (what === 'pause') paused = !paused; else if (['watch', 'normal', 'fast'].includes(what)) speed = what;
    return send(200, 'application/json', '{"ok":true}');
  }
  return send(404, 'text/plain', 'nothing here');
});
reset();
server.listen(PORT, '127.0.0.1', () => { console.log(`the training room is at http://127.0.0.1:${PORT}/  (${PROBE.length} probe cases, ${LESSONS.length} lessons)`); teach(); });
