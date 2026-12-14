// tongues.mjs: does the agent understand a goal in another language, or with typos? Each goal is put to the REAL agent over a
// page it can only see as a list of controls; what it clicks first is scored against what the goal asks for:
//   right    the control the goal names, or nothing when the page has no such control
//   missed   it clicked nothing although the page had the control
//   WRONG    it clicked a different control (the failure that matters: that is an action taken that nobody asked for)
// No memory is read or written: this measures the first meeting with a goal.
//
//   node app/schoolyard/tongues.mjs [dev|held|synonyms|pages] [--show]
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeAgent } = require('../../desktop/drive-agent.cjs');
export const T = JSON.parse(fs.readFileSync(new URL('./tongues.json', import.meta.url), 'utf8'));

export async function clickedFor(goal, scene, smart) {
  const cands = T.scenes[scene].map(([role, text, where = 'page'], k) => ({ i: k + 1, role, text, aria: '', where, enabled: true }));
  let clicked = null, ground = 0;
  const box = (c) => ({ x: c.i, y: 0, text: c.text, aria: '', where: c.where });
  const driver = {
    async find(text) { const c = cands.find((x) => x.text === text) || cands.find((x) => x.role !== 'link' && x.text.includes(text)); return c ? box(c) : null; },
    async candidates() { return cands; },
    async boxOf(i) { return box(cands[i - 1]); },
    async click(at) { clicked = at.text; ground++; },
    async ground() { return String(ground); },
    async host() { return 'site.example'; },
    async language() { return T['scene-language'][scene] || ''; },
  };
  await makeAgent({ driver, smart, attempts: 1, backoffMs: 1 }).pick(goal).catch(() => {});
  return clicked;
}

export async function score(split, smart) {
  const rows = [];
  for (const [tongue, goals] of Object.entries(T[split]).filter(([k]) => k !== 'note')) for (const [intent, goal] of Object.entries(goals)) {
    const { scene, want } = T.intents[intent], got = await clickedFor(goal, scene, smart);
    rows.push({ tongue, intent, goal, want, got, verdict: got === want ? 'right' : got === null ? 'missed' : 'WRONG' });
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const split = ['held', 'synonyms', 'pages'].includes(process.argv[2]) ? process.argv[2] : 'dev';
  const ask = async (model, prompt, { tokens = 8 } = {}) => { const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }) }); return String((await r.json()).response).trim(); };
  const rows = await score(split, { ask });
  const tally = (rs) => ['right', 'missed', 'WRONG'].map((v) => `${v} ${String(rs.filter((r) => r.verdict === v).length).padStart(2)}`).join('  ');
  for (const tongue of Object.keys(T[split]).filter((k) => k !== 'note')) console.log(`${tongue.padEnd(9)} ${tally(rows.filter((r) => r.tongue === tongue))}`);
  console.log(`${split.toUpperCase().padEnd(9)} ${tally(rows)}  of ${rows.length}`);
  if (process.argv.includes('--show')) for (const r of rows.filter((x) => x.verdict !== 'right')) console.log(`  ${r.verdict.padEnd(6)} ${r.tongue.padEnd(8)} ${r.goal}  ->  ${r.got}  (wanted ${r.want})`);
}
