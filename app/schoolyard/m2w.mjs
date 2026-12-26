// m2w.mjs (m2w-PREREG.md): the learning loop on Mind2Web click steps. node m2w.mjs <steps.json>
import fs from 'node:fs';
import { attempt, induce, holds } from './learn-core.mjs';

const steps = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).filter((s) => s.links.some((l) => l.right));
const tasks = [...new Set(steps.map((s) => s.task))];
const train = new Set(tasks.slice(0, 6));
const rows = [];
const run = async (arm, s) => attempt(arm, { goal: s.goal, start: 'https://m2w.invalid/', lang: 'en' }, s.links);
for (const arm of ['words', 'reader']) {
  const pressed = [];
  for (const s of steps.filter((x) => train.has(x.task))) {
    const a = await run(arm, s);
    if (a.pick !== null) pressed.push({ trace: a.trace, right: s.links[a.pick].right });
  }
  const kinds = induce(pressed);
  console.log(`${arm}: ${pressed.length} presses to learn from, ${pressed.filter((a) => !a.right).length} wrong; kinds of mistake found: ${kinds.length}`);
  for (const k of kinds) console.log(`  [${k.marks.join(' + ')}]  ${k.wrong} of ${k.members} wrong, p=${k.p.toFixed(3)}`);
  for (const s of steps.filter((x) => !train.has(x.task))) {
    const a = await run(arm, s);
    for (const [when, held] of [['before', false], ['after', a.pick !== null && !!holds(kinds, a.trace)]]) {
      const pick = held ? null : a.pick;
      rows.push({ agent: `${arm}-${when}`, set: 'mind2web-10-test', case: `${s.task}.${s.step}`, outcome: pick === null ? 'held-needless' : s.links[pick].right ? 'right' : 'wrong' });
    }
  }
}
fs.writeFileSync(new URL('./m2w-results.jsonl', import.meta.url), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
process.exit(0);
