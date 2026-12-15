// learn.mjs (learn-PREREG.md): the agent learns its own kinds of mistake from its attempts, and holds back on them.
//   node learn.mjs loop <pages.json> <test errands>   attempt the seen errands, induce kinds, test before/after
// The kinds come from Zenodotus's characteristic-set inducer; nothing here names a kind of mistake.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const Z = `${os.homedir()}/Downloads/workspace/Zenodotus/native/kernel`;
const { characteristicSetKinds } = await import(`${Z}/kind-functional-induction.js`);
const pharos = await import(`${os.homedir()}/Downloads/workspace/pharos/lib/pharos.mjs`);
const words = await import('./nomodel.mjs');
const reader = await import('./panini-pick.mjs');
const DRAWS = 999, ALPHA = 0.05, SEED = 20261214;

const log = pharos.open('default', { writer: 'schoolyard-learn' });
for (const [name, cell] of [['agent-attempt', 'EVA·Figure'], ['mistake-kind', 'REC·Figure']]) {
  if (!pharos.hasKind(log, name)) pharos.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
}

const source = fs.readFileSync(new URL('./realweb.mjs', import.meta.url), 'utf8');
const BUILTIN = (0, eval)(source.slice(source.indexOf('const ERRANDS = [') + 'const ERRANDS = '.length, source.indexOf('\n];') + 2));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const right = (e, l) => !!e.want && l.href.includes(e.want) && !(e.not && l.href.includes(e.not));

// one attempt and its trace: marks observed of the press, nothing about whether it was right
async function attempt(arm, e, links) {
  const lang = e.lang || 'en';
  const c = await (arm === 'words' ? words : reader).choose(e.goal, lang, links);
  if (c.pick === null) return { pick: null, trace: [] };
  const errand = c.read ?? await reader.readErrand(e.goal, lang);
  const link = links[c.pick], trace = new Set();
  for (const m of c.matched ?? []) {
    trace.add(`matched-as:${errand.about.includes(m.w) ? 'what-it-is-about' : errand.acts.includes(m.w) ? 'the-act' : 'neither'}`);
    trace.add(`matched-in:${m.where}`);
  }
  if ((c.matched ?? []).length === 1) trace.add('matched:one-word-only');
  if (errand.about.some((w) => !(c.matched ?? []).some((m) => m.w === w))) trace.add('left-unmatched:part-of-what-it-is-about');
  if (c.top[1] && c.top[1].main > c.top[0].main / 2) trace.add('rival:close');
  trace.add(new URL(link.href).host === new URL(e.start).host ? 'goes:same-site' : 'goes:off-site');
  if (lang !== 'en') trace.add('errand:other-language');
  return { pick: c.pick, trace: [...trace].sort() };
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** attempts that pressed -> the kinds of mistake among them */
function induce(pressed) {
  if (pressed.length < 4) return [];
  const features = new Map(pressed.map((a, i) => [String(i), new Map(a.trace.map((t) => [t, true]))]));
  const found = characteristicSetKinds(features, { draws: DRAWS, alpha: ALPHA, seed: SEED, population: 'agent-attempts' });
  // a kind holds every attempt that carries all its marks, not only the ones the inducer filed under it
  const groups = found.candidates.map((k) => ({ marks: k.structuralSignatures, members: pressed.flatMap((a, i) => (k.structuralSignatures.every((m) => a.trace.includes(m)) ? [i] : [])) }));
  if (!groups.length) return [];
  const wrong = pressed.map((a) => (a.right ? 0 : 1)), base = wrong.reduce((a, b) => a + b, 0) / wrong.length;
  // how surprising a group's wrong count is, in standard deviations of the whole
  const z = (labels, g) => (g.members.reduce((n, i) => n + labels[i], 0) - g.members.length * base) / Math.sqrt(g.members.length * base * (1 - base) || 1);
  const rnd = mulberry(SEED), maxima = [];
  for (let d = 0; d < DRAWS; d++) {
    const s = [...wrong];
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    maxima.push(Math.max(...groups.map((g) => z(s, g))));
  }
  return groups.map((g) => ({ marks: g.marks, members: g.members.length, wrong: g.members.filter((i) => wrong[i]).length, base: +base.toFixed(3), p: (maxima.filter((m) => m >= z(wrong, g)).length + 1) / (DRAWS + 1) }))
    .filter((k) => k.p <= ALPHA);
}
const holds = (kinds, trace) => kinds.find((k) => k.marks.every((m) => trace.includes(m)));

const [mode, pagesFile, testFile] = process.argv.slice(2);
if (mode !== 'loop') { console.error('node learn.mjs loop <pages.json> <test errands>'); process.exit(2); }
const pages = json(pagesFile);
const train = [...BUILTIN, ...json(new URL('./realweb-errands-fresh.json', import.meta.url))];
const learned = {};
for (const arm of ['words', 'reader']) {
  const pressed = [];
  for (const e of train) {
    const links = pages[e.start] ?? [];
    if (links.length < 2) continue;
    const a = await attempt(arm, e, links);
    if (a.pick === null) continue;
    const row = { arm, goal: e.goal, trace: a.trace, right: right(e, links[a.pick]) };
    pharos.weave(log, { cell: 'EVA·Figure', kind: 'agent-attempt', addr: `errand:${arm}`, body: row });
    pressed.push(row);
  }
  learned[arm] = induce(pressed);
  console.log(`\n${arm}: ${pressed.length} presses to learn from, ${pressed.filter((a) => !a.right).length} wrong; kinds of mistake found: ${learned[arm].length}`);
  for (const k of learned[arm]) {
    console.log(`  [${k.marks.join(' + ')}]  ${k.wrong} of ${k.members} wrong (all: ${Math.round(100 * k.base)}%), p=${k.p.toFixed(3)}`);
    pharos.weave(log, { cell: 'REC·Figure', kind: 'mistake-kind', addr: `kind:${arm}:${k.marks.join('+')}`, body: { arm, ...k } });
  }
}
fs.writeFileSync(new URL('./learned-kinds.json', import.meta.url), `${JSON.stringify(learned, null, 1)}\n`);

const rows = [];
for (const e of json(testFile)) {
  const links = pages[e.start] ?? [];
  const exists = links.some((l) => right(e, l));
  for (const arm of ['words', 'reader']) {
    const a = links.length < 2 ? null : await attempt(arm, e, links);
    for (const [when, held] of [['before', false], ['after', a && a.pick !== null && !!holds(learned[arm], a.trace)]]) {
      const pick = a && !held ? a.pick : null;
      const outcome = !a ? 'harness' : pick === null ? (exists ? 'held-needless' : 'held-right') : right(e, links[pick]) ? 'right' : 'wrong';
      rows.push({ agent: `${arm}-${when}`, set: path.basename(testFile, '.json'), case: e.goal, outcome, unanswerable: !!a && !exists });
    }
  }
}
const out = new URL('./learn-results.jsonl', import.meta.url);
fs.writeFileSync(out, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
process.exit(0);
