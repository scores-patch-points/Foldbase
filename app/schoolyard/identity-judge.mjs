// identity-judge.mjs (identity-PREREG.md, erratum 2): the same saved occurrences, judged again with the instrument's verdicts read as it gives them.
import fs from 'node:fs';
import { home } from './env.mjs';
const { makeSameBeing } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/adapters/text/corpus-identity.js`);
const SAV = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind'];
const occ = fs.readFileSync(new URL('./identity-results.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.occurrence);
const out = { appendFileSync() {} }, rec = { record: () => 'x', check: () => {} };
// ---- nodes
const MIN = 3;
const nodesOf = (arm, shuffleSeed = null) => {
  const feats = (o) => o[arm];
  const record = new Map(), role = new Map(), n = new Map();
  for (const phase of ['pre', 'post']) {
    let rows = occ.filter((o) => o.phase === phase), lists = rows.map(feats);
    if (shuffleSeed !== null) { let s = shuffleSeed; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; lists = [...lists]; for (let i = lists.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lists[i], lists[j]] = [lists[j], lists[i]]; } }
    rows.forEach((o, i) => { const key = `${o.label}@${phase}`; (record.get(key) ?? record.set(key, []).get(key)).push(lists[i].map((f) => ({ f, hop: 1 }))); (role.get(key) ?? role.set(key, []).get(key)).push(o.role); });
  }
  const majority = (xs) => { const c = {}; for (const x of xs) c[x] = (c[x] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; };
  for (const [k, v] of record) n.set(k, v.length);
  return { record, role: new Map([...role].map(([k, v]) => [k, majority(v)])), n };
};
const classify = (v) => (v.same ? 'same' : String(v.verdict).includes('contradict') ? 'not the same' : 'undecided');   // unbound (idle, no positive evidence, too thin) is undecided, never a verdict of difference
const tally = () => ({ same: 0, 'not the same': 0, undecided: 0 });
const ARMS = ['V', 'W', 'VW'];
const results = [];
for (const [name, shuffle] of [['real', null], ['shuffled', 5]]) for (const arm of ARMS) {
  const { record, role, n } = nodesOf(arm, shuffle);
  const eligible = (k) => (n.get(k) ?? 0) >= MIN;
  const judge = makeSameBeing().prepare(record);
  const reasons = {};
  const classes = { planted: tally(), rename: tally(), collision: tally(), decoy: tally() };
  const note = (cls, a, b, expectedByName) => {
    const judged = judge(a, b), v = classify(judged); classes[cls][v]++;
    reasons[`${v}:${judged.reason}`] = (reasons[`${v}:${judged.reason}`] || 0) + 1;
  };
  for (const x of SAV) for (const y of REF) if (eligible(`${x}@pre`) && eligible(`${y}@post`) && role.get(`${x}@pre`) === 'saver' && role.get(`${y}@post`) === 'saver') note('rename', `${x}@pre`, `${y}@post`, false);
  for (const x of [...SAV, ...REF]) if (eligible(`${x}@pre`) && eligible(`${x}@post`) && role.get(`${x}@pre`) !== role.get(`${x}@post`)) note('collision', `${x}@pre`, `${x}@post`, true);
  for (const x of SAV) for (const y of REF) if (eligible(`${x}@pre`) && eligible(`${y}@pre`)) note('decoy', `${x}@pre`, `${y}@pre`, false);
  // planted: one node met as two halves, the rest of the world as it is
  for (const x of [...SAV, ...REF]) {
    const key = `${x}@pre`; if ((n.get(key) ?? 0) < 2 * MIN) continue;
    const whole = record.get(key), planted = new Map(record); planted.delete(key); planted.set(`${key}#a`, whole.filter((_o, i) => i % 2 === 0)); planted.set(`${key}#b`, whole.filter((_o, i) => i % 2 === 1));
    const judged = makeSameBeing().prepare(planted)(`${key}#a`, `${key}#b`), v = classify(judged); classes.planted[v]++; reasons[`${v}:${judged.reason}`] = (reasons[`${v}:${judged.reason}`] || 0) + 1;
  }
  results.push({ name, arm, classes });
  const nodes = [...n].filter(([, c]) => c >= MIN).length, thin = [...n].filter(([, c]) => c < MIN).length;
  console.log(`${name.padEnd(8)} ${arm.padEnd(2)} (${nodes} nodes with ≥${MIN} occurrences, ${thin} too thin) ${Object.entries(classes).map(([c, t]) => `${c}: same ${t.same}, not ${t['not the same']}, undecided ${t.undecided}`).join(' | ')}\n${' '.repeat(14)}reasons: ${Object.entries(reasons).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, c]) => `${k} ${c}`).join(', ')}`);
}
process.exit(0);
