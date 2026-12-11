// The page's fold(): the state the whole screen is drawn from, rebuilt from the log on every action. It used to find a table, a row, a field, a document or a block by scanning an array, so a cell edit cost the
// number of rows in its table: 518 ms for a fold of 80,000 entries with 10 tables of 3,000 rows (measured, generated log, a loaded machine). It now finds them by id in maps kept BESIDE the state (never in it), the way
// relational.mjs materialize() already does (commit 2ca304f). The first one added is the one a scan would have found, and where block ids repeat the scan is still used, so the answer is the same in every case.
// THE ORACLE: the old fold is kept verbatim in fixtures/page-fold-before.js. Both are run over the same random logs, every op the fold handles, with repeated ids, retractions and deletions for good, and the whole
// state is compared. What would show the new fold wrong: any difference in the state, or a state that is different when asked for only part of the log (history views fold a prefix).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = page.indexOf('function fold(upto){'), endMark = ' return S;}', to = page.indexOf(endMark, from) + endMark.length;
const NEW = page.slice(from, to), OLD = fs.readFileSync(new URL('./fixtures/page-fold-before.js', import.meta.url), 'utf8');
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

const foldOf = (src, LOG, upto) => { const cx = vm.createContext({ LOG: JSON.parse(JSON.stringify(LOG)), window: {}, Chat: { foldEntry: (S, e) => S.chats.push(e.id) } }); vm.runInContext(`${src}; globalThis.out = fold(${upto === undefined ? '' : upto});`, cx); return JSON.parse(JSON.stringify(cx.out)); };

function randomLog(seed, n = 140) {
  const R = seeded(seed), int = (k) => Math.floor(R() * k), pick = (a) => a[int(a.length)], L = [];
  const push = (op, body) => L.push({ id: `e${L.length}`, op, body, ts: 1_700_000_000_000 + L.length * 1000, writer: R() < 0.1 ? 'guest.x' : 'w', seq: L.length + 1 });
  const T = () => `t${int(4)}`, F = () => `f${int(5)}`, Rw = () => `r${int(7)}`, D = () => `d${int(4)}`, Bk = () => `b${int(6)}`;
  push('ws+', { id: 'w1', name: 'W' }); push('ws+', { id: 'w2', name: 'W2' });
  while (L.length < n) {
    const r = R();
    if (r < 0.06) push('tb+', { id: T(), ws: pick(['w1', 'w2', 'w9']), name: 'T' + int(9), std: null });         // ids repeat: a second table of the same id
    else if (r < 0.12) push('fld+', { tb: T(), id: F(), n: 'N' + int(9), t: 'text' });
    else if (r < 0.19) push('row+', { tb: T(), id: R() < 0.3 ? `rsub_${int(3)}` : Rw(), v: { a: int(9) } });
    else if (r < 0.24) push('rows+', { tb: T(), rows: Array.from({ length: 1 + int(3) }, () => ({ id: Rw(), v: { a: int(9) } })), src: { name: 's' } });
    else if (r < 0.40) push('cell=', { tb: T(), rid: Rw(), fid: F(), v: 'v' + L.length });
    else if (r < 0.43) push('fld=', { tb: T(), id: F(), set: { n: 'R' + int(9) } });
    else if (r < 0.45) push('tb=', { id: T(), name: 'Renamed' + int(9) });
    else if (r < 0.47) push('ws=', { id: pick(['w1', 'w2']), name: 'Ws' + int(9) });
    else if (r < 0.50) push('doc+', { id: D(), ws: 'w1', title: 'Doc' + int(9), kind: pick(['doc', 'note', 'sheet']) });
    else if (r < 0.53) push('doc=', { id: D(), title: 'Title' + int(9), pinned: R() < 0.5, labels: ['x'] });
    else if (r < 0.62) { const b = { doc: D(), id: R() < 0.2 ? 'b0' : `b${int(60)}`, t: 'p', x: 'text' + int(9) }; if (R() < 0.6) b.after = pick([Bk(), 'zz']); push('blk+', b); }   // some ids repeat, some `after` is missing
    else if (r < 0.72) push('blk=', { doc: D(), id: R() < 0.5 ? 'b0' : `b${int(60)}`, x: 'edit' + L.length, ...(R() < 0.3 ? { done: true } : {}) });
    else if (r < 0.75) push('blkm=', { doc: D(), id: `b${int(60)}`, after: R() < 0.5 ? `b${int(60)}` : undefined });
    else if (r < 0.77) push('cmt+', { doc: D(), id: 'c' + int(3), text: 'hi' });
    else if (r < 0.79) push('cmt=', { doc: D(), id: 'c' + int(3), resolved: true });
    else if (r < 0.80) push('share+', { doc: D(), who: 'x', role: 'view' });
    else if (r < 0.82) push('voice+', { doc: D(), hash: 'h' + int(3), secs: 3, mime: 'audio/webm' });
    else if (r < 0.83) push('voice-t=', { doc: D(), hash: 'h' + int(3), words: ['a'], model: 'm' });
    else if (r < 0.84) push('shs=', { doc: D(), tabs: [{ id: 's' + int(2), name: 'S' }], resources: [1] });
    else if (r < 0.85) push('shc=', { doc: D(), cells: [['s0', int(3), int(3), 'v']] });
    else if (r < 0.86) push('form+', { id: 'fm' + int(3), tb: T(), json: '{}' });
    else if (r < 0.87) push('form=', { id: 'fm' + int(3), json: '{"x":1}' });
    else if (r < 0.88) push('file+', { ws: 'w1', hash: 'h' + int(9), name: 'f', size: 1 });
    else if (r < 0.89) push('media+', { id: 'v' + int(3), title: 'V' });
    else if (r < 0.90) push('project+', { id: 'p' + int(2), name: 'P' });
    else if (r < 0.91) push(pick(['space=', 'filen=', 'gscript=']), { name: 'N', json: '{}' });
    else if (r < 0.92) push('ice=', { urls: ['stun:x'], username: 'u', credential: 'c' });
    else if (r < 0.93) push('read', { hash: 'h' + int(3), textHash: 'x' });
    else if (r < 0.94) push('map', { src: 's' + int(2), col: 'c' + int(2) });
    else if (r < 0.95) push('chat+', { id: 'ch' + int(2) });
    else if (L.length > 10) { const target = L[int(L.length)]; if (target.op !== 'retract') push(R() < 0.8 ? 'retract' : 'tomb+', { of: target.id }); }   // withdrawals and deletions for good, of anything earlier
  }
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
