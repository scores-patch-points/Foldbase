// learn.mjs (learn-PREREG.md): the agent learns its own kinds of mistake from its attempts, and holds back on them.
//   node learn.mjs loop <pages.json> <test errands>   attempt the seen errands, induce kinds, test before/after
// The kinds come from Zenodotus's characteristic-set inducer; nothing here names a kind of mistake.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pharos = await import('./log.mjs');
const { attempt, induce, holds } = await import('./learn-core.mjs');

const log = pharos.open('default', { writer: 'schoolyard-learn' });
for (const [name, cell] of [['agent-attempt', 'EVA·Figure'], ['mistake-kind', 'REC·Figure']]) {
  if (!pharos.hasKind(log, name)) pharos.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${name}`, body: { name, cell } });
}

const source = fs.readFileSync(new URL('./realweb.mjs', import.meta.url), 'utf8');
const BUILTIN = (0, eval)(source.slice(source.indexOf('const ERRANDS = [') + 'const ERRANDS = '.length, source.indexOf('\n];') + 2));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const right = (e, l) => !!e.want && l.href.includes(e.want) && !(e.not && l.href.includes(e.not));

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
