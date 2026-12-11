// The page's fold(): the state the whole screen is drawn from, rebuilt from the log on every action. It used to find a table, a row, a field, a document or a block by scanning an array, so a cell edit cost the
// number of rows in its table: 518 ms for a fold of 80,000 entries with 10 tables of 3,000 rows (measured, generated log, a loaded machine). It now finds them by id in maps kept BESIDE the state (never in it), the way
// relational.mjs materialize() already does (commit 2ca304f). The first one added is the one a scan would have found, and where block ids repeat the scan is still used, so the answer is the same in every case.
// THE ORACLE: the old fold is kept verbatim in fixtures/page-fold-before.js. Both are run over the same random logs, every op the fold handles, with repeated ids, retractions and deletions for good, and the whole
// state is compared. What would show the new fold wrong: any difference in the state, or a state that is different when asked for only part of the log (history views fold a prefix).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { seeded, randomOp } from './fixtures/page-fold-ops.mjs';   // the ops drawn at random: shared with the incremental fold's oracle

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('/* ================= FOLD: state = fold(log)'), to = page.indexOf('/* ================= SEED', from);   // the whole fold section: the fold, and what it keeps (test/page-fold-incremental.test.mjs holds the oracle for that)
const NEW = page.slice(from, to), OLD = fs.readFileSync(new URL('./fixtures/page-fold-before.js', import.meta.url), 'utf8');

const foldOf = (src, LOG, upto) => { const cx = vm.createContext({ LOG: JSON.parse(JSON.stringify(LOG)), window: {}, Chat: { foldEntry: (S, e) => S.chats.push(e.id) } }); vm.runInContext(`${src}; globalThis.out = fold(${upto === undefined ? '' : upto});`, cx); return JSON.parse(JSON.stringify(cx.out)); };

function randomLog(seed, n = 140) {
  const R = seeded(seed), L = [];
  const push = (op, body) => L.push({ id: `e${L.length}`, op, body, ts: 1_700_000_000_000 + L.length * 1000, writer: R() < 0.1 ? 'guest.x' : 'w', seq: L.length + 1 });
  push('ws+', { id: 'w1', name: 'W' }); push('ws+', { id: 'w2', name: 'W2' });
  while (L.length < n) { const o = randomOp(R, L); if (o) push(o[0], o[1]); }
  return L;
}

test('1. the by-id fold and the scanning fold give the same state on 120 random logs, whole and as every history prefix asked for', () => {
  let tables = 0, rows = 0, docs = 0, blocks = 0, dupBlocks = 0, dead = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const log = randomLog(seed), a = foldOf(NEW, log), b = foldOf(OLD, log);
    assert.deepEqual(a, b, `seed ${seed}`);
    for (const upto of [0, 1, 7, Math.floor(log.length / 2), log.length - 1]) assert.deepEqual(foldOf(NEW, log, upto), foldOf(OLD, log, upto), `seed ${seed}, history up to ${upto}`);
    tables += a.tb.length; rows += a.tb.reduce((n, t) => n + t.r.length, 0); docs += a.docs.length; blocks += a.docs.reduce((n, d) => n + d.blocks.length, 0);
    dupBlocks += a.docs.filter((d) => new Set(d.blocks.map((x) => x.id)).size < d.blocks.length).length; dead += log.filter((e) => e.op === 'retract' || e.op === 'tomb+').length;
  }
  assert.ok(tables > 300 && rows > 600 && docs > 300 && blocks > 300, `the logs build real state (${tables} tables, ${rows} rows, ${docs} documents, ${blocks} blocks; the floors are typed in, chosen below what the first run built, 564, 846, 459 and 490: a declared gap, not a measure): comparing empty states proves nothing`);
  assert.ok(dupBlocks > 10, `some documents have blocks whose ids repeat (${dupBlocks}), so the scanning fallback is exercised`);
  assert.ok(dead > 300, `and there are withdrawals (${dead})`);
});
