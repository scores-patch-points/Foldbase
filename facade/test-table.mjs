import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLog } from './db.mjs';
import * as S from './sovereign.mjs';
import { table, aggregate, summarize, toCsv, toMarkdown } from './table.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TMP = process.env.TEST_TMP || path.join(here, '.test-tmp-table');

// one space per owner; the same holder 'acme' holds a lease in each
async function owner(name, rows, { lease = true, fields } = {}) {
  const dir = path.join(TMP, name, 'db'), keys = path.join(TMP, name, 'keys');
  const o = await openLog({ dir, writer: name, store: 'lazy' });
  await S.createSpace(o);
  for (const [i, r] of rows.entries()) await S.putRecord(o, `metric:${i + 1}`, r, { keysDir: keys });
  const h = await openLog({ dir, writer: 'acme', store: 'lazy' });
  const hk = path.join(TMP, name, 'acme-keys');
  if (lease) {
    await S.consent(o, { to: 'acme', scope: { kind: 'metric', ...(fields ? { fields } : {}) }, purpose: 'service', for: '30d' });
    for (let i = 1; i <= rows.length; i++) await S.deliverKeys(o, { to: 'acme', addr: `metric:${i}`, ownerKeysDir: keys, toKeysDir: hk, purpose: 'service' });
  }
  return { o, h, keysDir: hk, dir };
}

test('table: one call gives rows, columns and the denominator; cells obey the lease fields', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const a = await owner('ann', [{ region: 'n', value: 10, secret: 'x' }, { region: 's', value: 20, secret: 'y' }], { fields: ['region', 'value'] });
  const t = await table(a.h, { kind: 'metric', purpose: 'service', keysDir: a.keysDir });
  assert.deepEqual(t.columns, ['_owner', '_addr', 'region', 'value']);
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[0]._owner, 'ann');
  assert.ok(!t.rows.some((r) => 'secret' in r), 'a field outside the lease never reaches the table');
  assert.match(t.answer.text, /2 of 2 record\(s\) readable/);
});

test('table: needs a purpose; with no lease it is empty and says why; every record read is audited', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const a = await owner('ann', [{ region: 'n', value: 1 }], { lease: false });
  await assert.rejects(() => table(a.h, { kind: 'metric' }), /purpose/);
  const t = await table(a.h, { kind: 'metric', purpose: 'service', keysDir: a.keysDir });
  assert.equal(t.rows.length, 0);
  assert.equal(t.answer.denied['no-lease'], 1);
  assert.match(t.answer.text, /0 of 1 record\(s\) readable; 1 not \(1 no-lease\)/);
  const rep = await S.auditReport(a.dir, { reader: 'acme' });
  assert.equal(rep.byReader.acme.denied, 1);
});

test('aggregate: many owners in one table; a column one lease withholds is reported, not silently blank', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const a = await owner('ann', [{ region: 'n', value: 10 }]);
  const b = await owner('bob', [{ region: 'n', value: 30 }], { fields: ['region'] });
  const c = await owner('cy', [{ region: 's', value: 5 }], { lease: false });
  const t = await aggregate([a, b, c], { kind: 'metric', purpose: 'service' });
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows.map((r) => r._owner).sort(), ['ann', 'bob']);
  assert.equal(t.answer.sources, 3);
  assert.equal(t.answer.denied['no-lease'], 1);
  assert.deepEqual(t.answer.blank, { value: 1 });
  assert.match(t.answer.text, /columns the leases do not give for some rows: value \(1\)/);
});

test('summarize: group, count, sum, avg; minGroup suppresses groups that would single out one owner', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const a = await owner('ann', [{ region: 'n', value: 10 }, { region: 's', value: 7 }]);
  const b = await owner('bob', [{ region: 'n', value: 30 }]);
  const t = await aggregate([a, b], { kind: 'metric', purpose: 'service' });
  const s = summarize(t, { by: 'region', sum: ['value'], avg: ['value'] });
  const n = s.rows.find((r) => r.region === 'n');
  assert.deepEqual([n.count, n.sum_value, n.avg_value], [2, 40, 20]);
  const k = summarize(t, { by: 'region', sum: ['value'], minGroup: 2 });
  assert.deepEqual(k.rows.map((r) => r.region), ['n'], 'region s has one owner, so it is suppressed');
  assert.equal(k.answer.suppressedGroups, 1);
});

test('toCsv and toMarkdown: quoting, and a formula-looking cell is defused', async () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  const a = await owner('ann', [{ region: 'a,"b"', value: '=1+1' }]);
  const t = await table(a.h, { kind: 'metric', purpose: 'service', keysDir: a.keysDir });
  const csv = toCsv(t, { meta: false });
  assert.equal(csv, 'region,value\n"a,""b""",\'=1+1\n');
  assert.match(toMarkdown(t), /^\| region \| value \|\n\| --- \| --- \|\n\| a,"b" \| =1\+1 \|/);
});
