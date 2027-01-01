// node app/codenode/learn.mjs <project>: how far the local answers were from the frontier's, then one diagnostic call.
import { makeWork } from './work.mjs';
import { apiEngine, cliEngine } from './engine.mjs';
import { diagnose, shadowsOf } from './diagnose.mjs';

const work = makeWork(), project = process.argv[2];
if (!project) { console.log(`node app/codenode/learn.mjs <${work.list().join('|') || 'project'}>`); process.exit(1); }
const list = await shadowsOf(work, project), by = {};
for (const s of list) for (const [who, d] of Object.entries(s.delta)) {
  const t = (by[who] ||= { n: 0, failed: 0, needed: 0, found: 0, lines: 0, of: 0, within: 0, edits: 0, applies: 0 });
  t.edits += d.edits || 0; t.passes = (t.passes || 0) + (s.arms[who].passes ? 1 : 0); t.applies += d.applies || 0;
  t.n++; t.failed += !!s.arms[who].failed; t.needed += d.needed; t.found += d.needed - d.missed.length; t.lines += d.lines; t.of += d.of; t.within += d.within;
}
console.log(`${list.length} asks answered both ways`);
for (const [who, t] of Object.entries(by)) console.log(`${who.padEnd(13)} files ${t.found}/${t.needed}  lines ${t.lines}/${t.of}  edits that apply ${t.applies}/${t.edits}  no difference ${t.within}/${t.n}${who === 'audrey' ? `  all tests pass ${t.passes}/${t.n}` : ''}${t.failed ? `  failed ${t.failed}` : ''}`);

const engine = process.env.EODB_CODE_ENGINE === 'cli' ? cliEngine() : apiEngine(new (await import('@anthropic-ai/sdk')).default());
console.log(JSON.stringify(await diagnose({ work, project, engine }), null, 2));
