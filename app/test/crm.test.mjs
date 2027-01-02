// Foldbase CRM (crm.js): five ordinary tables that point at each other. Its mechanics are plain functions, run here without a page; the screens are checked in a real browser by e2e/crm.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { materialize, select } from '../relational.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const cx = vm.createContext({ localStorage: { getItem: () => null, setItem: () => {} } });
vm.runInContext(read('tableviews.js') + read('crm.js') + '\n;globalThis.TV = TV; globalThis.CRM = CRM;', cx);
const { TV, CRM } = cx, plain = (x) => JSON.parse(JSON.stringify(x)), WS = 'crm-1';
let n = 0; const log = (l) => plain(l).map(([op, body]) => ({ id: 'e' + (++n), op, body }));
const made = () => log(CRM.entries(WS)), tables = (l) => materialize(l).tables.map((t) => ({ id: t.id, ws: t.ws, name: t.name, r: t.rows.map((r) => ({ id: r.id, v: r.v })), f: l.filter((e) => e.op === 'fld+' && e.body.tb === t.id).map((e) => e.body) }));
const F = (k, name) => CRM.fieldId(WS, k, name), T = (k) => CRM.tableId(WS, k);

test('what one press makes: five tables, every link to a table that is made, every view over fields that are, and the database last', () => {
  const l = made(), t = tables(l), fields = new Map(t.map((x) => [x.id, new Set(x.f.map((f) => f.id))]));
  assert.deepEqual(t.map((x) => x.name), ['Deals', 'People', 'Companies', 'To do', 'Talks']);
  assert.equal(l.at(-1).op, 'ws+'); assert.ok(l.at(-1).body.id.startsWith('crm-'));
  assert.equal(new Set(l.filter((e) => e.body.id).map((e) => e.body.id)).size, l.length, 'no id is used twice');
  for (const x of t) for (const f of x.f) { assert.ok(!String(f.id).endsWith('--1')); if (f.t === 'link') assert.ok(fields.has(f.to), f.n); }
  for (const e of l.filter((x) => x.op === 'view+')) { const v = TV.parseSaved(e.body.json), has = fields.get(e.body.tb); assert.ok(v && v.spec.type, e.body.json); for (const id of [v.spec.group, v.spec.sort && v.spec.sort.f, ...v.spec.filters.map((c) => c.f)]) if (id) assert.ok(has.has(id), id); }
});

test('the stages are there before any deal is, in their order; a deal begins in the first, a talk today', () => {
  const t = tables(made()), deals = t[0], stage = deals.f.find((f) => f.n === 'Stage');
  assert.deepEqual(plain(TV.groups(deals, stage, [], new Map()).map((g) => g.label)), ['New', 'Talking', 'Offer sent', 'Won', 'Lost']);
  assert.deepEqual(plain(TV.begin(deals, '2027-01-01')), { [stage.id]: 'New' });
  assert.deepEqual(plain(TV.begin(t[4], '2027-01-01')), { [F('talks', 'When')]: '2027-01-01', [F('talks', 'How')]: 'Call' });
  deals.r = [{ id: 'a', v: { [stage.id]: 'Paused' } }, { id: 'b', v: {} }]; const vals = new Map(deals.r.map((r) => [r.id, deals.f.map((f) => r.v[f.id])]));
  assert.deepEqual(plain(TV.groups(deals, stage, deals.r, vals).map((g) => [g.label, g.rows.length])), [['No Stage', 1], ['New', 0], ['Talking', 0], ['Offer sent', 0], ['Won', 0], ['Lost', 0], ['Paused', 1]], 'one of their own, and one with none, are still seen');
});

test('a linked record is that record and not its name: renamed it follows, two of one name stay two, and a deleted one reads as empty', () => {
  const l = [...made(), ...log([['row+', { tb: T('companies'), id: 'c1', v: { [F('companies', 'Name')]: 'Oak' } }], ['row+', { tb: T('companies'), id: 'c2', v: { [F('companies', 'Name')]: 'Oak' } }],
    ['row+', { tb: T('people'), id: 'p1', v: { [F('people', 'Name')]: 'Ana', [F('people', 'Company')]: 'row:c1' } }], ['row+', { tb: T('people'), id: 'p2', v: { [F('people', 'Name')]: 'Ben', [F('people', 'Company')]: 'typed by an import' } }], ['cell=', { tb: T('companies'), rid: 'c1', fid: F('companies', 'Name'), v: 'Oak and Ash' }]])];
  const firm = (log) => materialize(log).tables.find((t) => t.name === 'People').rows.map((r) => r.v[F('people', 'Company')]);
  assert.deepEqual(firm(l), ['Oak and Ash', 'typed by an import']);
  assert.deepEqual(select(materialize(l), "SELECT Name FROM People WHERE Company = 'Oak and Ash'").rows.length, 1);
  assert.deepEqual(firm([...l, ...log([['retract', { of: l.find((e) => e.body.id === 'c1').id, why: 'delete' }]])]), ['', 'typed by an import']);
  const raw = tables(made()); raw[1].r = [{ id: 'p1', v: { [F('people', 'Company')]: 'row:c1' } }];
  assert.deepEqual(plain(TV.pointing(raw, raw[2], 'c1').map((x) => [x.t.name, x.rows.length])), [['Deals', 0], ['People', 1]]);
  assert.deepEqual(plain(TV.pointing(raw, raw[2], 'c2').map((x) => x.rows.length)), [0, 0]);
});

test('an address book brought in: each person once, companies made once and linked, and a second time nothing', () => {
  let i = 0; const id = () => 'r' + (++i), book = [{ name: 'Ana', emails: ['ana@oak.example'], phones: ['1'], org: 'Oak' }, { name: 'Ben', emails: ['ben@oak.example'], org: 'oak ' }, { name: 'Ana again', emails: ['ANA@oak.example'] }, { name: '', emails: [] }, { emails: ['only@mail.example'] }];
  const l = made(), one = log(CRM.bring(WS, tables(l), book, id)), t = tables([...l, ...one]);
  assert.deepEqual(t[2].r.map((r) => r.v[F('companies', 'Name')]), ['Oak']);
  assert.deepEqual(t[1].r.map((r) => [r.v[F('people', 'Name')], r.v[F('people', 'Company')] || '']), [['Ana', 'Oak'], ['Ben', 'Oak'], ['only@mail.example', '']]);
  assert.equal(CRM.bring(WS, t, book, id).length, 0);
});

test('the first page: what is due, soonest first, what is later, and each stage with its count and its money', () => {
  const t = tables(made()), todo = t[3], deals = t[0], w = (id, due, done) => ({ id, v: { [F('todo', 'Due')]: due, [F('todo', 'Done')]: done } });
  todo.r = [w('today', '2027-01-01'), w('late', '2026-12-30'), w('done', '2026-12-01', true), w('later', '2027-02-01'), w('none')];
  deals.r = [['New', 100], ['New', '50'], ['Won', undefined]].map(([s, v], i) => ({ id: 'd' + i, v: { [F('deals', 'Stage')]: s, [F('deals', 'Value')]: v } }));
  const S = plain(CRM.sums(WS, t, '2027-01-01'));
  assert.deepEqual(S.due.map((r) => r.id), ['late', 'today']); assert.equal(S.later, 2);
  assert.deepEqual(S.stages.map((s) => [s.name, s.count, s.value]), [['New', 2, 150], ['Talking', 0, 0], ['Offer sent', 0, 0], ['Won', 1, 0], ['Lost', 0, 0]]);
  assert.doesNotThrow(() => CRM.sums(WS, [], '2027-01-01'), 'its tables deleted, the page still opens');
});
