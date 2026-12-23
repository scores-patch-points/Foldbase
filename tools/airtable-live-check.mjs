// airtable-live-check.mjs: the round trip against the real Airtable, on a DUMMY base. It changes only records it makes itself, and removes them after.
//   node tools/airtable-live-check.mjs --key ~/airtable-dummy.key [--base app…] [--log]
// The token is read from the file at run time, sent only to api.airtable.com, and never printed. --log also writes the change log table (which the API cannot
// remove again). About 40 API calls of the workspace's monthly allowance.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../app/engine.mjs';
import * as B from '../app/vendor/pharos/browser-store.mjs';
import { airtable } from '../app/source-airtable.mjs';
import { bringIn, plan, apply, schemaOf } from '../app/airtable-sync.mjs';
import { changeLog } from '../app/airtable-log.mjs';

const args = process.argv.slice(2), flag = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args[i + 1] || true; };
const keyFile = String(flag('key') || '').replace(/^~/, os.homedir());   // regex-ok: a home path
if (!keyFile) { console.error('--key FILE'); process.exit(2); }
const token = fs.readFileSync(keyFile, 'utf8').trim();
const say = (s) => console.log(String(s).split(token).join('***'));
let failed = 0;
const ok = (name, pass, detail = '') => { if (!pass) failed++; say(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
let sp = null, client = null, table = null;
const made = [];
try {
  const bases = await airtable({ token, base: 'appnone' }).bases();
  say(`bases: ${bases.map((b) => `${b.id} "${b.name}" ${b.permissionLevel}`).join(', ')}`);
  const base = flag('base') || (bases.length === 1 ? bases[0].id : null);
  if (!base || !bases.some((b) => b.id === base)) throw new Error('say which of these with --base');
  client = airtable({ token, base });
  sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  const { access, report } = await bringIn(sp, client);
  ok('brought in and read back', !report.missing.length, `${report.datasets.map((d) => `${d.name}: ${d.records}`).join(', ')}; level ${access.level}; ${report.missing.length} missing`);
  const d = Object.entries(schemaOf(sp, base)).map(([id, t]) => ({ id, ...t })).find((t) => t.fields.find((f) => f.id === t.primary && f.type === 'singleLineText'));
  if (!d) throw new Error('no table whose first field is single line text: nothing safe to try on');
  table = d.id;
  const tb = `src-airtable-${base}-${d.id}`, stamp = `foldbase-check-${Date.now()}`;
  const send = async (choices) => { const p = await plan(sp, client); return apply(sp, client, p, { choices }); };
  const remote = async (id) => (await client.datasets()).find((x) => x.id === table).records.filter((r) => String(r.values[d.primary] || '').startsWith(stamp) && (!id || r.id === id));
  sp.append('row+', { tb, id: 'rcheck1', v: { [d.primary]: `${stamp} a` } });
  let r = await send(); made.push(...(await remote()).map((x) => x.id));
  ok('a new record is created', r.sent.length === 1 && made.length === 1, r.refused.map((x) => x.why).join(' ') || r.interrupted || '');
  const id = made[0];
  r = await send(); ok('sending again creates nothing', r.sent.length === 0 && (await remote()).length === 1);
  sp.append('cell=', { tb, rid: 'rcheck1', fid: d.primary, v: `${stamp} mine` });
  r = await send(); ok('a change is written', r.sent.length === 1 && (await remote(id))[0].values[d.primary] === `${stamp} mine`);
  sp.append('cell=', { tb, rid: 'rcheck1', fid: d.primary, v: `${stamp} here` });
  await client.update(table, [{ id, fields: { [d.primary]: `${stamp} there` } }]);
  const p = await plan(sp, client);
  ok('a change on both sides is asked, not written', p.conflicts.length === 1 && !p.send.length);
  await apply(sp, client, p, { choices: { [p.conflicts[0]?.key]: 'mine:0' } });
  ok('the chosen value is written', (await remote(id))[0].values[d.primary] === `${stamp} here`);
  sp.append('cell=', { tb, rid: 'rcheck1', fid: d.primary, v: `${stamp} lost-answer` });
  const q = await plan(sp, client);
  await apply(sp, { ...client, update: async (...a) => { await client.update(...a); throw new Error('answer dropped on purpose'); } }, q);
  r = await send(); ok('after a lost answer nothing is written twice', r.sent.length === 0 && !r.conflicts.length);
  if (flag('log')) {
    sp.append('cell=', { tb, rid: 'rcheck1', fid: d.primary, v: `${stamp} logged` });
    const log = changeLog(sp, base, { who: access.email || access.user, schema: schemaOf(sp, base) }), lp = await plan(sp, client);
    await apply(sp, client, lp, { before: log.before, after: log.after, arrived: log.arrived });
    const out = await log.finish(client, lp.all); ok('the change log is written', out.written === 1, out.note);
  }
  sp.append('retract', { of: sp.view().find((e) => e.op === 'row+' && e.body.id === 'rcheck1').id });
  r = await send(); ok('a deletion is sent', r.sent.length === 1 && !(await remote(id)).length, r.refused.map((x) => x.why).join(' '));
  // rate: with no pause between calls, a 429 must be waited out rather than lose anything
  const fast = airtable({ token, base, everyMs: 0 }), t0 = Date.now();
  await Promise.all(Array.from({ length: 12 }, () => fast.access()));
  ok('a burst gets through', true, `${Math.round((Date.now() - t0) / 1000)} s for 24 calls`);
  say(`API calls by the main client: ${client.calls()}`);
} catch (e) { failed++; say(`FAIL ${e.message}`); }
finally {
  try { if (client && table && made.length) { const left = (await client.datasets()).find((x) => x.id === table).records.filter((r) => made.includes(r.id)).map((r) => r.id); if (left.length) await client.remove(table, left); } } catch (e) { say(`could not clean up ${made.join(', ')}: ${e.message}`); }
  if (sp) sp.close();
  process.exit(failed ? 1 : 0);
}
