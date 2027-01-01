// project.mjs: converting the log into any database/file format — and recording the projection as a vfile entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { PROJECTORS } from '../project.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

async function open() {
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  sp.landTable({ name: 'Contracts', columns: ['vendor', 'amount'], rows: [{ vendor: 'Acme', amount: 1500 }, { vendor: 'Dell', amount: 86250 }], ws: 'w1' });
  return sp;
}

test('PROJECTORS covers the database family plus flat formats', () => {
  assert.deepEqual(Object.keys(PROJECTORS).sort(), ['csv', 'json', 'jsonl', 'markdown', 'mysql', 'postgres', 'sqlite'].sort());
});

test('convert emits loadable SQL for sqlite, postgres and mysql, with the right types', async () => {
  const sp = await open();
  const s = sp.convert({ format: 'sqlite' });
  assert.match(s.text, /CREATE TABLE "Contracts"/);
  assert.match(s.text, /INSERT INTO "Contracts" \("vendor", "amount"\) VALUES \('Acme', 1500\);/);
  assert.match(s.text, /"amount" REAL/);
  const pg = sp.convert({ format: 'postgres' });
  assert.match(pg.text, /"amount" DOUBLE PRECISION/);
  const my = sp.convert({ format: 'mysql' });
  assert.match(my.text, /"amount" DOUBLE/);
  sp.close();
});

test('convert emits csv, json, jsonl and markdown', async () => {
  const sp = await open();
  const c = sp.convert({ format: 'csv', table: 'Contracts' });
  assert.match(c.text, /^vendor,amount\nAcme,1500\nDell,86250\n$/);
  const j = sp.convert({ format: 'json', table: 'Contracts' });
  const parsed = JSON.parse(j.text);
  assert.equal(parsed.tables.Contracts.rows.length, 2);
  const l = sp.convert({ format: 'jsonl', table: 'Contracts' });
  assert.equal(l.text.trim().split('\n').length, 2);
  const m = sp.convert({ format: 'markdown' });
  assert.match(m.text, /## Contracts/);
  sp.close();
});

test('every conversion is recorded as a vfile entry with a content hash and cited inputs', async () => {
  const sp = await open();
  const r = sp.convert({ format: 'sqlite', table: 'Contracts' });
  assert.equal(r.sha256, sp.sha(r.bytes), 'the recorded hash matches the bytes');
  const vf = sp.view().filter((e) => e.op === 'vfile+');
  assert.equal(vf.length, 1);
  assert.equal(vf[0].body.projector, 'sqlite');
  assert.equal(vf[0].body.size, r.bytes.length);
  assert.ok(vf[0].of.length >= 1, 'the vfile cites the table it was made from');
  // a second conversion is a new entry (sequence increments), never an overwrite
  sp.convert({ format: 'csv', table: 'Contracts' });
  assert.equal(sp.view().filter((e) => e.op === 'vfile+').length, 2);
  sp.close();
});

test('an exported file is made again as it was, and nothing of it is stored', async () => {
  const { makeAgain, madeFiles } = await import('../made.mjs'), { MAKERS } = await import('../project.mjs'), sp = await open();
  const first = Object.keys(PROJECTORS).map((format) => sp.convert({ format })), t = sp.materialize().tables[0];
  sp.append('cell=', { tb: t.id, rid: t.rows[0].id, fid: t.columns[0].id, v: 'Changed since' }); sp.append('tb=', { id: t.id, name: 'Renamed' });
  assert.match(sp.convert({ format: 'csv' }).text, /Changed since/, 'the change is in an export made now');
  for (const f of first) { const r = await makeAgain(sp, f.vfileId, MAKERS); assert.equal(r.result, 'identical', f.name); assert.deepEqual(r.bytes, f.bytes); assert.equal(sp.blobs.has(f.sha256), false, 'no bytes are kept'); }
  await makeAgain(sp, first[0].vfileId, MAKERS); assert.equal(sp.view().filter((e) => e.op === 'vfile-check+').length, first.length, 'the same answer is not written twice');
  const n = madeFiles(sp.view()).length; sp.convert({ format: 'csv' }); assert.equal(madeFiles(sp.view()).length, n, 'made twice with nothing changed is one'); sp.close();
});

test('a made file that cannot come out the same says so', async () => {
  const { makeAgain } = await import('../made.mjs'), sp = await open(), f = sp.convert({ format: 'csv' }), last = () => sp.view().filter((e) => e.op === 'vfile-check+').at(-1);
  assert.equal((await makeAgain(sp, f.vfileId, { csv: async () => new Uint8Array([1]) })).result, 'differs'); assert.equal(last().body.result, 'differs');
  const r = await makeAgain(sp, f.vfileId, {}); assert.equal(r.bytes, null); assert.equal(last().body.result, 'unavailable'); assert.equal(last().of.length, 2, 'an update of the check before it'); sp.close();
});

test('an app saves only what changed', async () => {
  const { changedKeeps } = await import('../made.mjs');
  assert.deepEqual(changedKeeps({ a: '1', b: '2' }, { a: '1', b: '3', c: '4' }), [['b', '3'], ['c', '4']]); assert.deepEqual(changedKeeps({ a: '1' }, {}), [['a', null]]); assert.deepEqual(changedKeeps({ a: '1' }, { a: '1' }), []);
});

test('the log is taken back through entries a screen is not shown, and never further than was seen', async () => {
  const { logAt } = await import('../made.mjs'), e = (id, writer, seq, seen) => ({ id, writer, seq, seen, of: [] }), ids = (l) => l.map((x) => x.id).join('');
  const all = [e('a', 'A', 1, []), e('h', 'A', 2, ['a']), e('b', 'B', 1, ['h']), e('x', 'B', 2, ['b']), e('c', 'A', 3, ['b']), e('v', 'A', 4, ['c']), e('z', 'A', 5, ['v'])], shown = all.filter((x) => x.id !== 'h'), v = all[5];
  assert.equal(ids(logAt(shown, v, all)), 'abc', 'not x, which A had not seen, nor z, which came after'); assert.equal(ids(logAt(shown, v)), 'abc', 'and where the hidden one is not held at all');
});
