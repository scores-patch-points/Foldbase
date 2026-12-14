// What the engine adds to a space for Foldbase and what it leaves to the app (space-app.mjs): the third cut of the engine split. Until it, engine.mjs held the methods that turn a file into a table, query it,
// export it, and run and record automations, and imported the four modules they need (tabular, relational, automation, project). Those methods only ever used the space's own `append` and `view`, so they
// moved out verbatim into `withApp(space)`, which the engine applies by default and an app of its own may leave out (`extend`).
// What would show it wrong: a default space missing a method the page or a test calls; a space of another app that has them; the engine still importing or naming them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openSpace } from '../engine.mjs';
import { withApp } from '../space-app.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));

const METHODS = ['importTable', 'landTable', 'materialize', 'sql', 'convert', 'runAutomation', 'registerTrigger', 'automationLog'];
const NOTE = { op: 'note+', kind: 'note', cell: 'INS·Figure', addr: (b, n) => `note:${b.id}:${n()}` };
const mem = (extra = {}) => openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra });
/** open a space for one test and ALWAYS close it: an assertion that fails with a space left open keeps the test runner alive for ever (it did, once) */
const using = async (extra, fn) => { const s = await mem(extra); try { return await fn(s); } finally { s.close(); } };

test('1. a default space has every table and automation method, and they work', () => using({}, (s) => {
  for (const m of METHODS) assert.equal(typeof s[m], 'function', m);
  const made = s.importTable({ name: 'people', bytes: new TextEncoder().encode('name,age\nAda,36\nGrace,45\n'), type: 'text/csv' });
  assert.equal(made.rows, 2); assert.equal(made.fields, 2);
  assert.equal(s.materialize().tables.length, 1, 'the table is in the log and folds back out');
  assert.deepEqual(s.sql('select name from people order by age desc').rows.map((r) => r.name), ['Grace', 'Ada']);
  const t = s.registerTrigger({ auto: 'a', type: 'manual' });
  assert.ok(t.eid && s.automationLog().some((e) => e.op === 'auto-trigger+'), 'a trigger is an entry any peer can read');
}));

test('2. a space of another app (its own kinds) has none of them, and still writes its own kinds', () => using({ kinds: [NOTE] }, (s) => {
  for (const m of METHODS) assert.equal(s[m], undefined, `${m} is Foldbase's`);
  s.append('note+', { id: 'n1' });
  assert.equal(s.view().filter((e) => e.op === 'note+').length, 1);
  assert.throws(() => s.append('tb+', { id: 't', ws: 'w1', name: 'x', std: null }), 'and Foldbase\'s kinds are not its kinds');
}));

test('3. `extend` says what to add: nothing, or the app\'s own, and withApp is the Foldbase set for any space', async () => {
  await using({ extend: [] }, (bare) => { for (const m of METHODS) assert.equal(bare[m], undefined, `${m} left out`); });
  let seen = null;
  await using({ kinds: [NOTE], extend: [(sp) => { seen = sp; sp.notes = () => sp.view().filter((e) => e.op === 'note+').length; }] }, (mine) => {
    assert.equal(seen, mine, 'it is handed the finished space');
    mine.append('note+', { id: 'n1' }); assert.equal(mine.notes(), 1);
    assert.equal(mine.landTable, undefined);
  });
  await using({ extend: [withApp] }, (both) => assert.equal(typeof both.landTable, 'function'));   // asking for it twice is harmless
});

test('4. the engine no longer imports the modules those methods need, nor names the kinds they write', () => {
  const src = readFileSync(new URL('../engine.mjs', import.meta.url), 'utf8');
  for (const m of ['tabular', 'relational', 'automation', 'project']) assert.ok(!new RegExp(`^import .* from '\\./${m}\\.mjs';`, 'm').test(src), `engine.mjs imports ${m}.mjs`);   // regex-ok: matching our own import lines
  for (const op of ["'tb+'", "'fld+'", "'rows+'", "'auto-run+'", "'auto-node+'", "'auto-trigger+'"]) assert.ok(!src.includes(op), `engine.mjs names ${op}`);
  const app = readFileSync(new URL('../space-app.mjs', import.meta.url), 'utf8');
  assert.ok(app.includes("'rows+'") && app.includes("'auto-run+'"), 'they are named in space-app.mjs, where the app is');
});

// What a narrowed link keeps is named in databases, and a database is Foldbase's (a `ws+` with its `tb+` tables and `file+` files): which addresses a
// scope covers is the app's to say, not the engine's (4924e1a had put it in engine.mjs, which the ratchet in engine-ratchet.test.mjs then counted).
// What would show it wrong: a space of another app that offers a database scope, or a default space that lost it.
test('5. a scope in databases is the app\'s: a default space expands it, a space of another app refuses one rather than guess', () => using({}, async (s) => {
  for (const m of ['normScope', 'expandScope', 'keptWhere']) assert.equal(typeof s[m], 'function', m);
  s.append('ws+', { id: 'w1', name: 'One' });
  s.append('tb+', { id: 't1', ws: 'w1', name: 'x', std: null });
  assert.deepEqual(s.normScope({ dbs: ['w1'] }).prefixes, ['cell:t1:', 'fld:t1:', 'form:t1:', 'map:t1:', 'row:t1:', 'rows:t1:', 'tb:t1', 'ws:w1']);
  assert.equal(s.keptWhere(), 'the whole space');
  await using({ kinds: [NOTE] }, async (other) => {
    for (const m of ['normScope', 'expandScope', 'keptWhere']) assert.equal(other[m], undefined, `${m} is Foldbase's`);
    await assert.rejects(other.share({ routes: [], scope: { dbs: ['w1'] } }), (e) => e.code === 'BAD_SCOPE', 'a scope this app cannot name is refused, not widened to the whole space');
  });
}));
