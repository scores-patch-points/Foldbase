// The place an entry is given when it is written (`seq`): the number of app entries the log holds. The engine counts them in one pass over the entries the log holds, each once (it used to re-read every stream and keep a
// Set of every id: 39% of the time of a write at 4,000 entries, measured). The count must not change, and it must not count what is not the app's: the engine's own entries (frames, kind declarations) and
// entries of a kind the app does not know.
// What would show it wrong: a place that is off by one, that counts a kind declaration or a foreign entry, or that differs from the place the entry has in the page's log (viewAll).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const open = () => openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 });

test('1. each write is placed after the app entries already held, whatever else is in the log', async () => {
  const s = await open();
  try {
    s.weaveRaw({ cell: 'DEF·Figure', kind: 'kind', addr: 'kind:foreign', body: { name: 'foreign', cell: 'INS·Figure' } });   // a kind the app does not know: its entries are not the app's
    let held = 0;
    for (let i = 0; i < 60; i++) {
      if (i % 7 === 3) s.weaveRaw({ cell: 'INS·Figure', kind: 'foreign', addr: `foreign:${i}`, body: { i } });            // not an app entry
      if (i % 11 === 5) s.weaveRaw({ cell: 'DEF·Figure', kind: 'kind', addr: `kind:extra${i}`, body: { name: `extra${i}`, cell: 'INS·Figure' } });   // an engine entry
      const e = s.append('cell=', { tb: 't1', rid: 'r1', fid: `f${i}`, v: i });
      held++;
      assert.equal(e.seq, held, `write ${i}`);
    }
    assert.equal(s.viewAll().length, held, 'and the page\'s log holds exactly those');
    assert.equal(s.viewAll().at(-1).seq, held, 'with the last one in the place the write was given');
  } finally { s.close(); }
});
