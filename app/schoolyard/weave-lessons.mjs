// weave-lessons.mjs: lessons (one JSON line each) into the pharos binary log of lessons, apart from the shared log
// so that hundreds of thousands of lessons never slow another program's reads.
import fs from 'node:fs';
import os from 'node:os';
const P = await import('./log.mjs');
const log = P.open('default', { writer: 'schoolyard-lessons' });
if (!P.hasKind(log, 'lesson')) P.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:lesson', body: { name: 'lesson', cell: 'EVA·Figure' } });
const rows = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => ({ cell: 'EVA·Figure', kind: 'lesson', ...JSON.parse(l) }));
for (let i = 0; i < rows.length; i += 2000) P.weaveMany(log, rows.slice(i, i + 2000));
