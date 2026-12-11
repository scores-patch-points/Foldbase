// A write on the app's OWN space costs the same however much has already been written, including to ONE cell edited again and again. This is the case a mini one-kind space cannot show (it writes a fresh address
// every time): weave used to re-read and re-serialize every earlier entry at the address, so a write cost the length of that history. Measured (CPU time, the real default space, a loaded machine): 0.8 ms a write at
// 250 edits of one cell and 9.9 ms at 4,000, 83% of it in that check. The kept view's content index (vendored core, tools/upstream/kept-view) makes it flat: 0.11 to 0.24 ms at every size from 250 to 16,000.
// What would show it wrong: the later writes costing several times the early ones. The bar is typed in (a gap, not a measure): 4 times, where the broken code gave about 10.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const cpu = (fn) => { const c0 = process.cpuUsage(); fn(); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };

test('1. editing one cell 3,300 times: the last 300 edits cost about what the first 300 did, on the app\'s own space', async () => {
  const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 });
  try {
    s.append('ws+', { id: 'w1', name: 'W' }); s.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); s.append('fld+', { tb: 't1', id: 'f1', n: 'N', t: 'text' }); s.append('row+', { tb: 't1', id: 'r1', v: {} });
    let n = 0; const edit = (k) => { for (let i = 0; i < k; i++) s.append('cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: `v${n++}` }); };
    edit(50);                                                         // warm up: the first writes pay for loading code
    const early = cpu(() => edit(300)) / 300;
    edit(2650);
    const late = cpu(() => edit(300)) / 300;
    assert.ok(late < early * 4, `a write cost ${early.toFixed(3)} ms at 350 edits of one cell and ${late.toFixed(3)} ms at 3,300 edits: ${(late / early).toFixed(1)} times (the bar is 4)`);
    assert.equal(s.viewAll().filter((e) => e.op === 'cell=').length, n, 'and every edit is in the log');
  } finally { s.close(); }
});
