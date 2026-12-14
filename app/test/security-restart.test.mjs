// What the immune organ was given must still be there after a restart: the vaccines taken, the objects held back, and the receptors a vaccine
// brought. Found 2026-12-14 by reopening a real store: nothing was saved (the save encoded with a TextDecoder and the error was swallowed), and once it
// was, the vaccine and the quarantine came back but the receptor did not (only its id was kept, and nothing adopted it again).
// Falsifiers: after a reopen of the same store, vaccines() lists the batch, the quarantine lists the object, and the repertoire carries the
// vaccine's receptor; control: the reopen reads the same log (a true reopen, not a new space), and a space that was never vaccinated carries none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as V from '../commons-vaccine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
I.usePure();
const maker = I.generateKey();
const opened = [];
test.after(() => { for (const sp of opened) { try { sp.close(); } catch (e) { /* closed by the test */ } } });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (b) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...b, cells, autosync: false, vaccineMakers: [maker.pub] }); opened.push(sp); return sp; };
const bundle = () => V.makeVaccine({ maker, batch: 'restart-1', issued: new Date().toISOString(), note: 'restart test',
  receptors: [{ id: 'restart-evil', kind: 'sw', all: [{ fact: 'name', eq: 'evil-pkg' }] }] });

test('a vaccine, its receptor and a quarantine survive a restart of the same store', async () => {
  const b = mk();
  const a = await open(b);
  const took = await a.vaccinate(bundle());
  assert.equal(took.ok, true, 'control: the vaccine is accepted');
  assert.ok(a.oversight().repertoire.includes('restart-evil'), 'control: the receptor is carried before the restart');
  await a.quarantineObject('some-object', 'restart test');
  const entries = a.report().entries;
  a.close();

  const c = await open(b);
  assert.equal(c.report().entries, entries, 'control: the reopen reads the same log');
  assert.deepEqual(c.vaccines().map((v) => v.batch), ['restart-1'], 'the vaccine taken is still listed');
  assert.deepEqual(c.oversight().quarantine.map((q) => q.subject), ['some-object'], 'the object held back is still held back');
  assert.ok(c.oversight().repertoire.includes('restart-evil'), 'the receptor the vaccine brought is carried again');
});

test('control: a store that was never vaccinated carries no vaccine after a restart', async () => {
  const b = mk();
  const a = await open(b); a.close();
  const c = await open(b);
  assert.equal(c.vaccines().length, 0);
  assert.ok(!c.oversight().repertoire.includes('restart-evil'));
});
