// The place an entry is given when it is written (`seq`): the number of app entries the log holds. The engine counts them in one pass over the entries the log holds, each once (it used to re-read every stream and keep a
// Set of every id: 39% of the time of a write at 4,000 entries, measured). The count must not change, and it must not count what is not the app's: the engine's own entries (frames, kind declarations) and
// entries of a kind the app does not know.
// What would show it wrong: a place that is off by one, that counts a kind declaration or a foreign entry, or that differs from the place the entry has in the page's log (viewAll).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';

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

test('2. with another device writing, merging and signing in between, the place is still the number of app entries the log holds', async () => {
  const r = await startRelay({ port: 0 });
  const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
  const A = await openSpace({ name: 'Foldbase', ...mk(), cells, autosync: false, syncMs: 3_600_000 });
  let Bee;
  try {
    Bee = await openSpace({ name: 'Foldbase', ...mk(), cells, autosync: false, syncMs: 3_600_000, join: await A.share({ routes: [`relay:${r.url}`] }) });
    const sync = async () => { for (let i = 0; i < 3; i++) { await A.syncOnce(); await Bee.syncOnce(); } };
    await sync();
    for (let i = 0; i < 40; i++) {
      const who = i % 3 === 0 ? Bee : A;                       // the other device writes too: its entries arrive in streams that are not ours
      const e = who.append('cell=', { tb: 't1', rid: 'r1', fid: `f${i}`, v: i });
      assert.equal(e.seq, who.viewAll().length, `write ${i} by ${who === A ? 'A' : 'B'}: its place is the number of app entries it holds`);
      if (i % 4 === 3) await sync();                           // entries cross; the engine's own signatures are written as it goes
      if (i % 9 === 8) who.append('cell=', { tb: 't1', rid: 'r1', fid: `f${i}`, v: i });   // the same write again: a no-op, and the place must not move
    }
    await sync();
    const last = A.append('cell=', { tb: 't1', rid: 'r2', fid: 'z', v: 'end' });
    assert.equal(last.seq, A.viewAll().length); assert.equal(A.viewAll().length, Bee.viewAll().length + 1, 'and both hold the same entries, the last one aside');
  } finally { if (Bee) Bee.close(); A.close(); await r.close().catch(() => {}); }
});

test('3. two tabs on one device, each with a stream of its own: the place counts both streams, and an entry only once', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend();
  const tab = (t) => openSpace({ name: 'Foldbase', backend, blobBackend, cells, tab: t, autosync: false, syncMs: 3_600_000 });
  const a = await tab('a'); let c;
  try {
    await a.settle(); c = await tab('b'); await c._store.refresh();
    for (let i = 0; i < 30; i++) {
      const who = i % 2 ? c : a;
      const e = who.append('cell=', { tb: 't1', rid: 'r1', fid: `f${i}`, v: i });
      assert.equal(e.seq, who.viewAll().length, `write ${i}: its place is the number of app entries this tab holds`);
      if (i % 5 === 4) { await a.settle(); await c.settle(); await a._store.refresh(); await c._store.refresh(); }   // the other tab's bytes arrive
    }
    await a.settle(); await c.settle(); await a._store.refresh(); await c._store.refresh();
    assert.equal(a.viewAll().length, c.viewAll().length, 'both tabs hold the same entries');
    assert.equal(a.append('cell=', { tb: 't1', rid: 'r1', fid: 'end', v: 1 }).seq, a.viewAll().length);
  } finally { if (c) c.close(); a.close(); }
});

test('4. an entry that two streams of one device both carry (the other tab wrote it, this one received it by sync) is one entry, and the place counts it once', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend();
  const tab = (t) => openSpace({ name: 'Foldbase', backend, blobBackend, cells, tab: t, autosync: false, syncMs: 3_600_000 });
  const a = await tab('a'); let c;
  try {
    await a.settle(); c = await tab('b'); await c._store.refresh();
    for (let i = 0; i < 6; i++) c.append('cell=', { tb: 't1', rid: 'r1', fid: `b${i}`, v: i });
    await c.settle(); await a._store.refresh();
    a.append('cell=', { tb: 't1', rid: 'r1', fid: 'first', v: 0 });                  // a counts everything it holds now, including b's six
    const theirs = core.entries(c._handle).filter((e) => e.kind === 'cell-set');
    core.appendTo(a._handle, `${a._handle.writer}.phr`, theirs);                       // the same six entries again, in a's own stream, as intake would write them
    const e = a.append('cell=', { tb: 't1', rid: 'r1', fid: 'second', v: 1 });
    assert.equal(e.seq, a.viewAll().length, 'the six are counted once, not twice');
    assert.equal(a.viewAll().length, 8);
  } finally { if (c) c.close(); a.close(); }
});
