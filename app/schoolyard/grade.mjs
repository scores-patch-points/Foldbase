// grade.mjs (GRADING.md): one scorecard for every agent, from recorded runs. No model, no weights.
//   node grade.mjs                 grade the schoolyard's recorded runs
//   node grade.mjs <rows.jsonl>..  grade rows in the common form {agent,set,case,outcome}
//   node grade.mjs --selftest
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const OUTCOMES = ['right', 'held-right', 'held-needless', 'wrong', 'harness'];

// ── adapters: each recorded result file into the common form; a case run twice keeps its latest run ────────────────
function recorded() {
  const F = (f) => lines(at(`./failures/2026-12-14/${f}`));
  const rows = [];
  for (const r of F('realweb-results.jsonl')) {
    if (r.round === 2) continue; // round 2 reuses what round 1 learned: not the same test
    const moved = r.at && r.start && r.at !== r.start;
    const broke = !r.ok && (/timed out|gave up/.test(r.why || '') || String(r.why).startsWith('refused: ""')) && !(moved && r.chose); // regex-ok: the harness's own error text
    rows.push({ agent: `web-${r.arm || 'agent'}`, set: r.set === 'fresh' ? 'web-errands-1' : 'web-errands-dev', case: r.goal, outcome: r.ok ? 'right' : broke ? 'harness' : moved || r.chose ? 'wrong' : 'held-needless', model_calls: r.asked, seconds: r.seconds });
  }
  const slot = (agent, r, mark, set) => rows.push({ agent, set, case: r.id, unanswerable: r.gold === 'ask', outcome: mark === 'right' ? (r.gold === 'ask' ? 'held-right' : 'right') : mark === 'needless ask' ? 'held-needless' : 'wrong' });
  for (const r of F('slot-results.jsonl')) {
    slot('slot1-lenient', r, r.marks.oneConfirmed, `slot-${r.split}`);
    slot('every-box', r, r.marks.baseline, `slot-${r.split}`);
  }
  for (const r of F('slot-results-3.jsonl')) if (r.round === 'round2') slot('slot2-lenient', r, r.marks.oneConfirmed, `slot-${r.file.split('-').pop().split('.')[0] === 'fresh' ? 'fresh-1' : r.file.includes('held') ? 'held' : 'dev'}`);
  const act = (agent, set, id, o) => rows.push({ agent, set, case: String(id), outcome: o === 'done' ? 'right' : o === 'not done' ? 'held-needless' : 'wrong' });
  for (const r of F('doer-results.jsonl')) act('multi-step', `errands-${r.split}`, r.id, r.outcome);
  for (const r of F('shapeshift-results.jsonl')) act('form-filler', `calendar-${r.split}`, r.seed, r.outcome);
  return rows;
}

// ── numbers ──────────────────────────────────────────────────────────────────────────────────────────────────────
function wilson(k, n) {
  if (!n) return '—';
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n);
  return `${k}/${n} (${Math.round(100 * (c - h) / d)}–${Math.round(100 * (c + h) / d)}%)`;
}
function signTest(a, b) { // exact two-sided, over the cases where exactly one was right
  const n = a + b;
  if (!n) return 1;
  let term = 0.5 ** n, tail = 0;
  for (let k = 0; k <= Math.min(a, b); k++) { tail += term; term = (term * (n - k)) / (k + 1); }
  return Math.min(1, 2 * tail);
}
const ok = (r) => r.outcome === 'right' || r.outcome === 'held-right';
function card(rs) {
  const graded = rs.filter((r) => r.outcome !== 'harness'), count = (o) => graded.filter((r) => r.outcome === o).length;
  const none = graded.filter((r) => r.unanswerable || r.outcome === 'held-right').length, answerable = count('right') + count('held-needless') + graded.filter((r) => r.outcome === 'wrong' && !r.unanswerable).length;
  const calls = rs.map((r) => r.model_calls).filter(Number.isFinite);
  return { n: graded.length, right: wilson(count('right'), answerable), wrong: wilson(count('wrong'), graded.length), heldRight: wilson(count('held-right'), none), needless: wilson(count('held-needless'), answerable), broke: rs.length - graded.length, calls: calls.length ? calls.reduce((a, b) => a + b, 0) : '—' };
}
function compare(a, b, ra, rb) {
  const bBy = new Map(rb.filter((r) => r.outcome !== 'harness').map((r) => [r.case, r]));
  const both = ra.filter((r) => r.outcome !== 'harness' && bBy.has(r.case)).map((r) => [r, bBy.get(r.case)]);
  const onlyA = both.filter(([x, y]) => ok(x) && !ok(y)).length, onlyB = both.filter(([x, y]) => !ok(x) && ok(y)).length;
  const wrongA = both.filter(([x]) => x.outcome === 'wrong').length, wrongB = both.filter(([, y]) => y.outcome === 'wrong').length;
  const p = signTest(onlyA, onlyB);
  const verdict = onlyA + onlyB < 6 ? 'too few differing cases to tell' : p >= 0.05 ? 'not separated'
    : onlyA > onlyB ? (wrongA <= wrongB ? `${a} beats ${b}` : `${a} right more often, but wrong more often`)
      : (wrongB <= wrongA ? `${b} beats ${a}` : `${b} right more often, but wrong more often`);
  return `${a} vs ${b}: ${both.length} shared, ${onlyA} only ${a}, ${onlyB} only ${b}, p=${p.toFixed(3)}, wrong ${wrongA} v ${wrongB}: ${verdict}`;
}

if (process.argv.includes('--selftest')) {
  const mk = (agent, outs) => outs.map((outcome, i) => ({ agent, set: 's', case: String(i), outcome }));
  const good = mk('a', Array(8).fill('right')), bad = mk('b', Array(8).fill('wrong'));
  const checks = [signTest(6, 0) < 0.05, signTest(5, 0) >= 0.05, compare('a', 'b', good, bad).endsWith('a beats b'), compare('a', 'b', good.slice(0, 3), bad.slice(0, 3)).endsWith('too few differing cases to tell'), card([...good, { case: 'x', outcome: 'harness' }]).broke === 1];
  console.log(checks.every(Boolean) ? 'selftest ok' : `selftest FAILED ${checks}`);
  process.exit(checks.every(Boolean) ? 0 : 1);
}

const files = process.argv.slice(2);
const raw = files.length ? files.flatMap(lines) : recorded();
for (const r of raw) if (!OUTCOMES.includes(r.outcome) || !r.agent || !r.set || r.case === undefined) throw new Error(`not gradable: ${JSON.stringify(r).slice(0, 160)}`);
const rows = [...new Map(raw.map((r) => [`${r.agent}|${r.set}|${r.case}`, r])).values()];

// grade-ledger.jsonl says who has read which set; a set it does not know is FRESH for the first batch only
const ledgerFile = at('./grade-ledger.jsonl');
const ledger = lines(ledgerFile);
// the seal is over the case FILE (the questions and their answers), so an edited answer shows
const FILES = { 'calendar-dev': 'shapeshift-tasks.json', 'calendar-held': 'shapeshift-tasks.json', 'errands-dev': 'doer-tasks.json', 'errands-held': 'doer-tasks.json', 'slot-dev': 'slot-cases-dev.json', 'slot-held': 'slot-cases-held.json', 'slot-fresh-1': 'slot-cases-fresh.json', 'web-errands-1': 'realweb-errands-fresh.json' };
const seal = (set) => (FILES[set] && fs.existsSync(at(`./${FILES[set]}`)) ? crypto.createHash('sha256').update(fs.readFileSync(at(`./${FILES[set]}`))).digest('hex').slice(0, 12) : null);
for (const set of [...new Set(rows.map((r) => r.set))].sort()) {
  const inSet = rows.filter((r) => r.set === set), id = seal(set);
  const known = ledger.find((l) => l.set === set);
  const agents = [...new Set(inSet.map((r) => r.agent))].sort();
  const split = (agent) => (known ? known.splits[agent] ?? 'REUSED' : 'FRESH');
  if (known?.sha && known.sha !== id) console.log(`\nBROKEN SEAL ${set}: the case file changed since it was first graded (${known.sha} -> ${id}); its numbers do not count`);
  console.log(`\n## ${set}  ${id ? `seal ${id}` : 'UNSEALED (no case file)'}`);
  console.log('| agent | split | graded | right | wrong | held rightly | needless holds | broke | model calls |\n|---|---|---|---|---|---|---|---|---|');
  for (const a of agents) { const c = card(inSet.filter((r) => r.agent === a)); console.log(`| ${a} | ${split(a)} | ${c.n} | ${c.right} | ${c.wrong} | ${c.heldRight} | ${c.needless} | ${c.broke} | ${c.calls} |`); }
  agents.forEach((a, i) => agents.slice(i + 1).forEach((b) => console.log(`- ${compare(a, b, inSet.filter((r) => r.agent === a), inSet.filter((r) => r.agent === b))}`)));
  if (!known) fs.appendFileSync(ledgerFile, `${JSON.stringify({ at: new Date().toISOString(), set, sha: id, splits: Object.fromEntries(agents.map((a) => [a, 'FRESH'])) })}\n`);
  else if (!known.sha) { known.sha = id; fs.writeFileSync(ledgerFile, ledger.map((l) => `${JSON.stringify(l)}\n`).join('')); }
}
