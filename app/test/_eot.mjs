// _eot.mjs: what an AI was answered, read back from its EOT lines, for the tests. A line that is not one of ours fails the test.
import assert from 'node:assert/strict';
import { readLine } from '../hyphae/ai-eot.mjs';
/** { lines, tables: [{ name, rows, fields: [{ name, type }] }], rows: [{ id, v: { field: value } }] } */
export function shape(answer) {
  assert.equal(typeof answer.eot, 'string'); assert.deepEqual(Object.keys(answer).filter((k) => !['mode', 'eot', 'total', 'next_offset'].includes(k)), [], 'nothing goes beside the EOT but how many rows there are');
  const lines = answer.eot.split('\n').map((s) => { const l = readLine(s); assert.ok(l, `not EOT: ${s}`); return l; }), of = (kind, within) => lines.filter((l) => l.kind === kind && l.in === within);
  return { lines, tables: lines.filter((l) => l.kind === 'tb').map((t) => ({ name: t.ref, rows: of('count', t.ref)[0].value, fields: of('fld', t.ref).map((f) => ({ name: f.ref, type: f.type })) })),
    rows: lines.filter((l) => l.kind === 'row').map((r) => ({ id: r.ref, v: Object.fromEntries(of('cell', r.ref).map((c) => [c.ref, c.value])) })) };
}
