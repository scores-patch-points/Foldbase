// ingest.mjs: bring a whole dataset into a space kept on this node.
//
//   AIRTABLE_TOKEN=…  FOLDBASE_PASSPHRASE=…  node tools/ingest.mjs --airtable appXXXXXXXXXXXXXX --dir ./spaces/sales [--name "Sales"] [--join LINK]
//   FOLDBASE_PASSPHRASE=…  node tools/ingest.mjs --rest source.json --dir ./spaces/crm
//
// One folder is one space, so each base or service can have its own, or several can share one. Run it again to bring in what changed. With --join the
// space is one another device made, and what is brought in is sent there. It ends with an error unless every record and value was read back and matched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../app/engine.mjs';
import { fsBackend } from '../app/fs-backend.mjs';
import { ingest } from '../app/ingest.mjs';
import { airtable } from '../app/source-airtable.mjs';
import { rest } from '../app/source-rest.mjs';

const args = process.argv.slice(2), flags = {};
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[i + 1] === undefined || args[i + 1].startsWith('--') ? true : args[++i];
const stop = (why) => { console.error(why); process.exit(2); };
const dir = flags.dir || stop('where should the space be kept? --dir FOLDER');
const passphrase = process.env.FOLDBASE_PASSPHRASE || stop('set FOLDBASE_PASSPHRASE: the space is sealed on this disk with it');
const source = flags.airtable ? airtable({ token: process.env.AIRTABLE_TOKEN || stop('set AIRTABLE_TOKEN (a personal access token that can read the base)'), base: flags.airtable, name: flags.name })
  : flags.rest ? rest(JSON.parse(fs.readFileSync(flags.rest, 'utf8'))) : stop('from where? --airtable BASE_ID, or --rest DESCRIPTION.json');

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const space = await openSpace({ name: 'foldbase', backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells, passphrase, join: flags.join || undefined, autosync: false });
try {
  if (flags.join) await space.syncOnce();
  const report = await ingest(space, source, { log: (line) => console.log(`  ${line}`) });
  await space.settle();
  if (space.report().share) for (let i = 0; i < 3; i++) await space.syncOnce();
  const total = (k) => report.datasets.reduce((n, d) => n + d[k], 0);
  console.log(`${report.source}: ${report.datasets.length} datasets, ${total('records')} records, ${total('values')} values read back; ${report.files} files (${(report.fileBytes / 1e6).toFixed(1)} MB); ${report.appended} entries appended`);
  if (report.missing.length) {
    console.error(`NOT COMPLETE: ${report.missing.length} things did not arrive, for example:`);
    for (const m of report.missing.slice(0, 10)) console.error(`  ${m.dataset} ${m.record || ''} ${m.field || ''}: ${m.why}`);
    process.exitCode = 1;
  } else console.log('complete: nothing missing');
} finally { space.close(); }
