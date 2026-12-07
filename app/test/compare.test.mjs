// Two documents about the same transactions: what matches, what differs, what is missing, and where each came from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, readRows, auditCsv, money, WEIGHTS } from '../compare.mjs';

const bank = `First National Bank — Statement
Date        Description                      Amount     Balance
03/02/2026  ACH TIDEWATER MARINE INV-10442   12,500.00  80,000.00
03/05/2026  CHECK #5512 PELHAM SUPPLY          842.17   79,157.83
03/09/2026  WIRE DELTA WORKS REF 88231904    4,000.00   75,157.83
03/11/2026  CARD OFFICE DEPOT                    63.40   75,094.43
\fPage 2
03/20/2026  FEE MONTHLY SERVICE                  15.00   75,079.43`;
const ledger = `General ledger export
2026-03-02, Tidewater Marine, INV-10442, 12500.00
2026-03-06, Pelham Supply check #5512, 842.17
2026-03-09, Delta Works wire 88231904, 4,100.00
2026-03-11, Office Depot card, 63.40
2026-03-11, Office Depot card, 63.40
2026-03-15, Harbor Catering, 310.00`;

test('a row is a line with a money figure, kept with its page and line', () => {
  const { rows } = readRows(bank);
  assert.equal(rows.length, 5);
  assert.deepEqual([rows[0].page, rows[0].line, rows[0].date, rows[0].cents[0]], [1, 3, '2026-03-02', 1250000]);
  assert.deepEqual([rows[4].page, rows[4].line], [2, 2]);
  assert.equal(money(rows[1].cents[0]), '842.17');
});

test('rows are paired by what they share, and each pair says why', () => {
  const r = compare(bank, ledger);
  const t = r.pairs.find((p) => p.a.refs.includes('INV10442'));
  assert.equal(t.verdict, 'same');
  assert.ok(t.reasons.includes('same reference INV10442') && t.reasons.includes('same amount 12,500.00'));
});

test('a changed date or amount is named, with both values', () => {
  const r = compare(bank, ledger);
  const check = r.pairs.find((p) => p.a.raw.includes('PELHAM'));
  assert.equal(check.verdict, 'differs');
  assert.deepEqual(check.diff.find((d) => d.field === 'date'), { field: 'date', a: '2026-03-05', b: '2026-03-06' });
  const wire = r.pairs.find((p) => p.a.raw.includes('DELTA'));
  assert.deepEqual(wire.diff.find((d) => d.field === 'amount'), { field: 'amount', a: '4,000.00', b: '4,100.00', by: '100.00' });
});

test('what is in one document only is listed, a repeated line is flagged, and totals are the rows added up', () => {
  const r = compare(bank, ledger);
  assert.deepEqual(r.onlyA.map((x) => x.raw.includes('FEE')), [true]);
  assert.equal(r.onlyB.length, 2, 'the second Office Depot line and the catering');
  assert.equal(r.repeatsB.length, 1);
  assert.equal(r.totals.difference, r.totals.b - r.totals.a);
});

test('one row is never paired twice', () => {
  const r = compare(bank, ledger);
  assert.equal(new Set(r.pairs.map((p) => p.b.line)).size, r.pairs.length);
});

test('rows that share nothing are not forced together', () => {
  const r = compare('01/01/2026 alpha 10.00', '02/02/2026 beta 20.00');
  assert.equal(r.pairs.length, 0); assert.equal(r.onlyA.length, 1); assert.equal(r.onlyB.length, 1);
});

test('day-first dates are read from the document itself; when nothing settles it, the assumption is stated', () => {
  assert.equal(readRows('25/03/2026 x 5.00\n02/03/2026 y 6.00').rows[1].date, '2026-03-02');
  assert.match(readRows('02/03/2026 y 6.00').assumed[0], /month first/);
});

test('brackets and a minus sign are negative, and the audit table carries both places', () => {
  assert.equal(readRows('refund ($12.50)').rows[0].cents[0], -1250);
  assert.equal(readRows('refund -12.50').rows[0].cents[0], -1250);
  const csv = auditCsv(compare(bank, ledger), 'bank', 'ledger');
  assert.match(csv, /^"verdict","why paired"/); assert.match(csv, /only in first/); assert.match(csv, /"1","3"/);
  assert.ok(WEIGHTS.need > 0);
});
