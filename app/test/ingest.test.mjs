// Bringing a dataset in from another service: all of it, checked, with stand-ins for Airtable and a plain JSON service. Each test names what would show
// it wrong: a record or value that does not arrive, a second copy on a second run, a key sent where it should not go, or a shortfall not reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { materialize } from '../relational.mjs';
import { ingest } from '../ingest.mjs';
import { airtable } from '../source-airtable.mjs';
import { rest } from '../source-rest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
test.after(async () => { for (const c of closers) await c(); });
const space = async () => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); closers.push(() => sp.close()); return sp; };
const serve = async (handler) => { const s = http.createServer(handler); await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); })); return `http://127.0.0.1:${s.address().port}`; };
const json = (res, body, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

// Airtable as documented: a schema, 100 records a page with an offset, empty values left out, one 429, attachments at their own addresses
async function pretendAirtable() {
  const files = new Map([['att1', Buffer.from('photo one'.repeat(50))], ['att2', Buffer.from('photo two')], ['att3', Buffer.from('plan')]]);
  const seen = { fileAuth: [], limited: 0, pages: 0, run: 0 };
  const tables = [
    { id: 'tblCo', name: 'Companies', primaryFieldId: 'fldCoName', fields: [{ id: 'fldCoName', name: 'Name', type: 'singleLineText' }, { id: 'fldCity', name: 'City', type: 'singleSelect' }] },
    { id: 'tblPe', name: 'People', primaryFieldId: 'fldName', fields: [['fldName', 'Name', 'singleLineText'], ['fldMail', 'Email', 'email'], ['fldOn', 'Active', 'checkbox'], ['fldScore', 'Score', 'number'], ['fldTags', 'Tags', 'multipleSelects'], ['fldCo', 'Company', 'multipleRecordLinks'], ['fldFiles', 'Files', 'multipleAttachments'], ['fldWho', 'Owner', 'singleCollaborator'], ['fldCode', 'Code', 'barcode'], ['fldNew', 'Something new', 'aTypeNobodyHasSeen']].map(([id, name, type]) => ({ id, name, type })) },
  ];
  const data = {
    tblCo: Array.from({ length: 3 }, (_, i) => ({ id: `recCo${i}`, fields: { fldCoName: `Company ${i}`, fldCity: 'Porto' } })),
    tblPe: Array.from({ length: 250 }, (_, i) => ({ id: `rec${String(i).padStart(3, '0')}`, fields: { fldName: `Person ${i}`, fldMail: `p${i}@example.com`, ...(i % 2 ? { fldOn: true } : {}), fldScore: i * 1.5, fldTags: ['a', 'b'], fldCo: [`recCo${i % 3}`], fldWho: { id: 'usr1', email: 'o@example.com', name: 'Owner One' }, fldCode: { text: `X${i}` }, fldNew: { anything: [i, 'kept'] } } })),
  };
  data.tblPe[0].fields.fldFiles = ['att1', 'att2'].map((id) => ({ id, filename: `${id}.jpg`, type: 'image/jpeg', size: files.get(id).length }));
  data.tblPe[7].fields.fldFiles = [{ id: 'att3', filename: 'plan.pdf', type: 'application/pdf', size: files.get('att3').length }];
  let url;
  url = await serve((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/files/')) { seen.fileAuth.push(req.headers.authorization || null); res.writeHead(200); return res.end(files.get(u.pathname.split('/')[2])); }
    if (req.headers.authorization !== 'Bearer pat-test') return json(res, { error: 'AUTHENTICATION_REQUIRED' }, 401);
    if (u.pathname === '/v0/meta/bases/appT/tables') return json(res, { tables });
    const table = u.pathname.split('/')[3];
    if (!data[table]) return json(res, {}, 404);
    if (table === 'tblPe' && !seen.limited) { seen.limited++; return json(res, {}, 429); }
    const from = Number(u.searchParams.get('offset') || 0), size = Number(u.searchParams.get('pageSize')); seen.pages++;
    const records = data[table].slice(from, from + size).map((r) => ({ id: r.id, createdTime: '2026-01-01T00:00:00.000Z', fields: r.fields.fldFiles ? { ...r.fields, fldFiles: r.fields.fldFiles.map((a) => ({ ...a, url: `${url}/files/${a.id}?signed=${seen.run}` })) } : r.fields }));
    return json(res, { records, ...(from + size < data[table].length ? { offset: String(from + size) } : {}) });
  });
  return { url, data, files, seen };
}
const source = (at, token = 'pat-test') => airtable({ token, base: 'appT', name: 'Test base', api: at.url, everyMs: 0, waitMs: 10 });

test('1. every table, record, value and file of an Airtable base arrives and is read back', async () => {
  const at = await pretendAirtable(), sp = await space();
  const report = await ingest(sp, source(at));
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.datasets.map((d) => [d.name, d.records]), [['Companies', 3], ['People', 250]]);
  assert.equal(report.files, 3); assert.equal(at.seen.limited, 1, 'a 429 was waited out'); assert.ok(at.seen.pages >= 4);
  assert.deepEqual(at.seen.fileAuth, [null, null, null], 'the token is not sent to where files are downloaded from');
  const people = materialize(sp.view()).tables.find((t) => t.name === 'People'), row = (id) => people.rows.find((r) => r.id === id).v;
  assert.equal(people.rows.length, 250);
  assert.equal(row('rec003').fldName, 'Person 3'); assert.equal(row('rec003').fldOn, true); assert.equal(row('rec002').fldOn, undefined); assert.equal(row('rec003').fldScore, 4.5);
  assert.equal(row('rec003').fldTags, 'a, b'); assert.equal(row('rec004').fldCo, 'Company 1', 'a linked record by its name'); assert.equal(row('rec000').fldWho, 'Owner One <o@example.com>');
  assert.equal(row('rec005').fldNew, '{"anything":[5,"kept"]}', 'a type nobody has seen is kept exactly');
  assert.equal(row('rec000').fldFiles, sha(new Uint8Array(at.files.get('att1')))); assert.ok(sp.blobs.has(row('rec000').fldFiles));
  const answers = sp.view().find((e) => e.op === 'file+' && e.body.name === 'People.source.jsonl');
  assert.ok(new TextDecoder().decode(sp.blobs.get(answers.body.hash).bytes).includes('"createdTime"'), 'the service answers are kept word for word');
});

test('2. a second run appends nothing; after changes at the source it appends only those, and marks what is gone', async () => {
  const at = await pretendAirtable(), sp = await space();
  await ingest(sp, source(at)); at.seen.run = 1;
  const again = await ingest(sp, source(at));
  assert.equal(again.appended, 0, 'nothing changed (only the file addresses did)'); assert.deepEqual(again.missing, []);
  at.data.tblPe[3].fields.fldScore = 999; at.data.tblPe.splice(10, 1); at.data.tblPe.push({ id: 'recNew', fields: { fldName: 'Newcomer' } });
  const third = await ingest(sp, source(at));
  assert.deepEqual(third.missing, []);
  const people = materialize(sp.view()).tables.find((t) => t.name === 'People'), row = (id) => people.rows.find((r) => r.id === id).v;
  assert.equal(people.rows.length, 251, 'no second copies'); assert.equal(row('rec003').fldScore, 999); assert.equal(row('recNew').fldName, 'Newcomer');
  assert.ok(row('rec010')['removed-at-source']); assert.ok(third.appended <= 5, `only the differences (${third.appended})`);
});

test('3. what does not arrive is reported, and a refused token says so', async () => {
  const at = await pretendAirtable(), sp = await space();
  at.data.tblPe[7].fields.fldFiles[0].size += 5;
  const report = await ingest(sp, source(at));
  assert.equal(report.missing.length, 1); assert.equal(report.missing[0].record, 'rec007');
  await assert.rejects(() => ingest(sp, source(at, 'wrong')), /the token was refused/);   // regex-ok: an error message of this program
});

test('4. a plain JSON service, described: every page by cursor, the key from the environment and never sent elsewhere', async () => {
  const items = Array.from({ length: 45 }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}`, price: i, live: i % 2 === 0, meta: i === 3 ? { a: 1 } : null }));
  const url = await serve((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.headers.authorization !== 'Bearer s3cret') return json(res, {}, 401);
    const from = Number(u.searchParams.get('cursor') || 0);
    if (u.pathname === '/v1/away') return json(res, { data: items.slice(0, 1), next: 'http://127.0.0.1:1/steal' });
    return json(res, { data: items.slice(from, from + 20), next: from + 20 < items.length ? from + 20 : null });
  });
  const describe = (p, extra) => ({ name: 'Shop', base: `${url}/v1`, headers: { authorization: 'Bearer ${SHOP_TOKEN}' }, datasets: [{ name: 'Items', path: p, records: 'data', primary: 'name', next: 'next', ...extra }] });
  const sp = await space(), report = await ingest(sp, rest(describe('/items', { param: 'cursor' }), { env: { SHOP_TOKEN: 's3cret' } }));
  assert.deepEqual(report.missing, []); assert.equal(report.datasets[0].records, 45);
  const t = materialize(sp.view()).tables.find((x) => x.name === 'Items');
  assert.equal(t.rows.length, 45); assert.equal(t.rows.find((r) => r.id === '4').v.meta, '{"a":1}');
  await assert.rejects(() => ingest(sp, rest(describe('/away'), { env: { SHOP_TOKEN: 's3cret' } })), /pointed somewhere else/);   // regex-ok: an error message of this program
  assert.throws(() => rest(describe('/items'), { env: {} }), /set SHOP_TOKEN/);   // regex-ok: an error message of this program
});
