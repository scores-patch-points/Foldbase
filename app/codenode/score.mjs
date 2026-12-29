// node app/codenode/score.mjs <project>: how well each predictor did, and the files the surf most often failed to give.
import { makeWork } from './work.mjs';
import { outcomes, score, K } from './predict.mjs';

const work = makeWork(), project = process.argv[2];
if (!project) { console.log(`node app/codenode/score.mjs <${work.list().join('|') || 'project'}>`); process.exit(1); }
const list = await outcomes(work, project), { by, missed } = score(list);
console.log(`${list.filter((o) => o.ok).length} asks, up to ${K} files a prediction, ${list.at(-1)?.files ?? 0} files in the project`);
for (const [who, what] of Object.entries(by)) for (const [w, s] of Object.entries(what)) console.log(`${who.padEnd(7)}${w.padEnd(8)}n=${s.n}  hit ${s.hit.toFixed(2)}  recall ${s.recall.toFixed(2)}  named ${s.named.toFixed(1)}`);
for (const [f, n] of missed.slice(0, 10)) console.log(`missed ${n}×  ${f}`);
